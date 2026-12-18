import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSpecialPermission } from "@/lib/auth/permissions";
import { createBillingRepository } from "@/lib/billing/repository";
import { prepareLinkedQuoteAcceptance } from "@/lib/chantiers/accept-linked-quote";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { chantierStorageFolder } from "@/lib/chantiers/folder-lifecycle";
import { canonicalFolderPath } from "@/lib/chantiers/folder-template";
import { loadChantierFolderTemplate } from "@/lib/chantiers/folder-template-storage";
import { effectiveCommercialForecastHours } from "@/lib/commercial/forecast-quotes";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { readCommercialDocument } from "@/lib/commercial/document-storage";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import {
  clearPlanningProvisionForCommercialCase,
  syncPlanningPotentialOrderForCommercialCase,
} from "@/lib/planning/mutations";
import { createPlanningRepository } from "@/lib/planning/create-repository";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { quoteConcurrencyStatus } from "@/lib/quotes/concurrency";
import { withBusinessTransaction } from "@/lib/server-db/business-transaction";
import { getServerFileStore } from "@/lib/server-files/runtime";

export const runtime = "nodejs";
const schema = z
  .object({
    quoteId: z.string().uuid(),
    expectedUpdatedAt: z.string().datetime({ offset: true }),
  })
  .strict();

export async function POST(
  request: Request,
  { params }: { params: Promise<{ chantierId: string }> },
) {
  const staged: Array<{ from: string; to: string }> = [];
  let store: ReturnType<typeof getServerFileStore> | undefined;
  let committed = false;
  try {
    const { user } = await requireModuleRequestContext("chantiers", "WRITE");
    await requireModuleRequestContext("commercial", "WRITE");
    await requireModuleRequestContext("quotes", "WRITE");
    await requireSpecialPermission(user, "commercial.confirm_launch");
    const chantierId = z
      .string()
      .uuid()
      .parse((await params).chantierId);
    const input = schema.parse(await request.json());
    const chantiersRepo = createChantiersRepository();
    const commercialRepo = createCommercialRepository();
    const quotesRepo = createQuotesRepository();
    const billingRepo = createBillingRepository();
    const planningRepo = createPlanningRepository();
    // Initialize quote cutover before taking other transaction locks.
    await quotesRepo.load();
    const activeStore = (store = getServerFileStore());
    await activeStore.assertReady();
    const folderTemplate = await loadChantierFolderTemplate(activeStore);

    let signed: { quoteId: string; chantierId: string; commercialCaseId: string } | undefined;
    await withBusinessTransaction(async () => {
      // Quote finalization uses quotes → commercial; don't invert that lock order.
      await quotesRepo.mutate(async (quotes) => {
        let nextQuotes = quotes;
        await chantiersRepo.mutate(async (chantiers) => {
          let nextChantiers = chantiers;
          await commercialRepo.mutate(async (commercial) => {
            const nextCommercial = await billingRepo.withLockedSnapshot(async (billing) => {
              let result: ReturnType<typeof prepareLinkedQuoteAcceptance> | undefined;
              await planningRepo.mutate((planning) => {
                result = prepareLinkedQuoteAcceptance({
                  chantiers,
                  commercial,
                  quotes,
                  billing,
                  provisionalCaseIds: planning.provisionalAllocations.map(
                    (allocation) => allocation.caseId,
                  ),
                  ...input,
                  chantierId,
                  actorName: user.displayName,
                });
                if (result.sourceArchived)
                  return clearPlanningProvisionForCommercialCase(planning, result.source.id);
                if (!result.hadForecast) return planning;
                const hours = effectiveCommercialForecastHours(result.source, result.quotes.quotes);
                return syncPlanningPotentialOrderForCommercialCase(
                  planning,
                  result.source.id,
                  hours.be > 0 || hours.workshop > 0 || hours.install > 0,
                );
              });
              if (!result) throw new Error("CHANTIER_LINKED_QUOTE_FAILED");
              const folder = `${chantierStorageFolder(result.target)}/${canonicalFolderPath(folderTemplate, "Devis-Chiffrage/Devis")}`;
              const relocations = new Map<string, string>();
              for (const doc of result.docs) {
                const to = `${folder}/${result.quoteNumber}${doc.isSignedQuote ? " - signé" : ""} - ${doc.id}.pdf`;
                if (doc.storagePath === to) {
                  relocations.set(doc.id, to);
                  continue;
                }
                const bytes = await readCommercialDocument({ store: activeStore }, doc);
                const saved = await activeStore.writeBytes(to, bytes);
                staged.push({ from: doc.storagePath, to: saved.storagePath });
                relocations.set(doc.id, saved.storagePath);
              }
              result.applyStoragePaths(relocations);
              nextQuotes = result.quotes;
              nextChantiers = result.chantiers;
              signed = {
                chantierId,
                quoteId: input.quoteId,
                commercialCaseId: result.destination.id,
              };
              return result.commercial;
            });
            return { payload: nextCommercial, focusCaseId: signed?.commercialCaseId };
          });
          return { payload: nextChantiers, focusChantierId: chantierId };
        });
        // Same finalized quote; don't recalculate prices or change archived bytes.
        return { payload: nextQuotes, focusQuoteId: input.quoteId, preservePricing: true };
      });
    });
    committed = true;
    // Keep source files present until the DB commit; remove only known originals.
    const committedStore = store;
    await Promise.all(
      staged.map(({ from }) =>
        committedStore
          .deleteFile(from)
          .catch((error) =>
            console.error("[PAPOT] linked quote transfer: original file cleanup failed", error),
          ),
      ),
    );
    return NextResponse.json(signed, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (!committed && store) {
      const rollbackStore = store;
      await Promise.all(
        staged.map(({ to }) =>
          rollbackStore
            .deleteFile(to)
            .catch((cleanupError) =>
              console.error(
                "[PAPOT] linked quote transfer: staged file cleanup failed",
                cleanupError,
              ),
            ),
        ),
      );
    }
    const transactionRetry =
      (error as { code?: string } | null)?.code === "40P01" ||
      (error as { code?: string } | null)?.code === "40001";
    const code = transactionRetry
      ? "CHANTIER_LINKED_QUOTE_CONFLICT"
      : error instanceof z.ZodError || error instanceof SyntaxError
        ? "CHANTIER_LINKED_QUOTE_REQUEST_INVALID"
        : error instanceof Error
          ? error.message
          : "CHANTIER_LINKED_QUOTE_FAILED";
    const status =
      desktopRequestErrorStatus(code) ??
      quoteConcurrencyStatus(code) ??
      (code.endsWith("_NOT_FOUND") && !code.startsWith("SERVER_")
        ? 404
        : code === "CHANTIER_LINKED_QUOTE_REQUEST_INVALID"
          ? 400
          : code === "SERVER_FILE_ROOT_UNAVAILABLE"
            ? 503
            : code.startsWith("CHANTIER_LINKED_QUOTE_") && code !== "CHANTIER_LINKED_QUOTE_FAILED"
              ? 409
              : 500);
    if (status === 500) console.error("[PAPOT] linked quote transfer failed", error);
    return NextResponse.json(
      { error: status === 500 ? "CHANTIER_LINKED_QUOTE_FAILED" : code },
      { status },
    );
  }
}
