import { withBusinessTransaction } from "@/lib/server-db/business-transaction";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { requireSpecialPermission } from "@/lib/auth/permissions";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import {
  launchChantierFromAffair,
  launchChantierFromAffairSchema,
} from "@/lib/chantiers/launch-from-affair";
import { deriveChantierLaunchHours } from "@/lib/chantiers/launch-hours";
import { chantierCapabilities } from "@/lib/chantiers/mutations";
import { ChantiersRepositoryError } from "@/lib/chantiers/repository";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { createPlanningRepository } from "@/lib/planning/create-repository";
import { convertPlanningProvisionToFirm } from "@/lib/planning/mutations";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import {
  prepareChantierFolder,
  type PreparedChantierFolder,
} from "@/lib/chantiers/folder-lifecycle";
import { getServerFileStore } from "@/lib/server-files/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function noStoreJson(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function statusFor(code: string): number {
  const requestStatus = desktopRequestErrorStatus(code);
  if (requestStatus) return requestStatus;
  if (code === "CHANTIERS_LOCKED") return 423;
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code.endsWith("_FORBIDDEN")) return 403;
  if (code.includes("ALREADY") || code.includes("CONFLICT")) return 409;
  return 400;
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let stage = "parse-request";

  try {
    const input = launchChantierFromAffairSchema.parse(await request.json());
    stage = "create-runtime";
    const context = await requireModuleRequestContext("chantiers", "WRITE");
    await requireSpecialPermission(context.user, "commercial.confirm_launch");
    const commercialRepository = createCommercialRepository();
    const chantiersRepository = createChantiersRepository(context);
    const actor = { userId: context.user.id, displayName: context.user.displayName };

    stage = "read-affair";
    const commercial = await commercialRepository.load();
    const affair = commercial.cases.find((item) => item.id === input.commercialCaseId);
    if (!affair) throw new Error("CHANTIER_COMMERCIAL_CASE_NOT_FOUND");

    stage = "derive-launch-hours";
    // Initialize the quotation repository before acquiring the launch transaction.
    // Reinitializing it inside the transaction takes another pool connection for migrations.
    const quotesRepository = createQuotesRepository();
    const quotes = await quotesRepository.load();
    const launchHours = deriveChantierLaunchHours(affair, quotes);

    const planningRepository = createPlanningRepository();
    await Promise.all([chantiersRepository.load(), planningRepository.load()]);
    stage = "apply-and-save-launch";
    const store = getServerFileStore();
    const state: { prepared: PreparedChantierFolder | null } = { prepared: null };
    let launched = false;
    let mutation: Awaited<ReturnType<typeof chantiersRepository.mutate>>;
    try {
      mutation = await withBusinessTransaction(async () => {
        const result = await chantiersRepository.mutate(async (payload) => {
          const existing = payload.chantiers.find(
            (site) => site.sourceCommercialCaseId === affair.id,
          );
          if (existing) return { payload, focusChantierId: existing.id, shouldPersist: false };
          const launch = launchChantierFromAffair(
            payload,
            affair,
            {
              ...input,
              be: launchHours.hours.be,
              workshop: launchHours.hours.workshop,
              install: launchHours.hours.install,
            },
            actor,
          );
          const chantier = launch.payload.chantiers.find(
            (item) => item.id === launch.focusChantierId,
          );
          if (!chantier) throw new Error("CHANTIER_LAUNCH_FOCUS_MISSING");
          state.prepared = await prepareChantierFolder(
            store,
            affair,
            chantier,
            commercial.cases,
            quotes.quotes
              .filter((quote) => quote.commercialCaseId === affair.id && quote.finalPdf)
              .map((quote) => quote.finalPdf!.storagePath),
          );
          return launch;
        });
        if (!result.focusChantierId) throw new Error("CHANTIER_LAUNCH_FOCUS_MISSING");
        await planningRepository.mutate((payload) =>
          convertPlanningProvisionToFirm(payload, affair.id, result.focusChantierId!),
        );
        if (state.prepared) {
          // Keep commercial document references valid after physically moving the dossier.
          const folder = state.prepared;
          await commercialRepository.mutate((payload) => {
            const item = payload.cases.find((candidate) => candidate.id === affair.id);
            if (!item) throw new Error("CHANTIER_COMMERCIAL_CASE_NOT_FOUND");
            item.documents = item.documents.map((document) => ({
              ...document,
              storagePath: folder.remap(document.storagePath),
            }));
            return { payload, focusCaseId: item.id };
          });
          // A final quote PDF is also referenced separately by the native quotes store.
          const changedQuotes = quotes.quotes.filter(
            (quote) =>
              quote.commercialCaseId === affair.id &&
              quote.finalPdf &&
              folder.remap(quote.finalPdf.storagePath) !== quote.finalPdf.storagePath,
          );
          if (changedQuotes.length > 0) {
            await quotesRepository.mutate((payload) => {
              for (const quote of payload.quotes) {
                if (quote.commercialCaseId === affair.id && quote.finalPdf) {
                  quote.finalPdf.storagePath = folder.remap(quote.finalPdf.storagePath);
                }
              }
              return { payload, focusQuoteId: changedQuotes[0].id };
            });
          }
        }
        return result;
      });
      launched = true;
    } catch (error) {
      if (state.prepared && !launched) {
        try {
          await state.prepared.rollback();
        } catch (rollbackError) {
          console.error("[PAPOT][Chantiers] folder rollback failed", rollbackError);
        }
      }
      throw error;
    }

    console.info("[PAPOT][Chantiers] launch from affair saved", { ms: Date.now() - startedAt });
    return noStoreJson({
      payload: mutation.payload,
      actor,
      capabilities: {
        ...chantierCapabilities(actor),
        canRead: true,
        canModify: true,
        canLaunch: true,
        canArchive: true,
      },
      focusChantierId: mutation.focusChantierId,
      serverNow: new Date().toISOString(),
    });
  } catch (error) {
    const code =
      error instanceof ZodError
        ? "CHANTIER_LAUNCH_REQUEST_INVALID"
        : error instanceof Error
          ? error.message
          : "CHANTIER_LAUNCH_FAILED";
    console.error("[PAPOT][Chantiers] launch failed", { stage, code, ms: Date.now() - startedAt });
    const body =
      error instanceof ChantiersRepositoryError && error.details?.lockedBy
        ? { error: code, lockedBy: error.details.lockedBy }
        : { error: code };
    return noStoreJson(body, { status: statusFor(code) });
  }
}
