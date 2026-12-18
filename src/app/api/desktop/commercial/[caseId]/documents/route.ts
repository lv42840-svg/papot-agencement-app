import { NextResponse } from "next/server";
import { z } from "zod";
import type { ChantierRecord } from "@/lib/chantiers/domain";
import { hasEffectiveSpecialPermission } from "@/lib/auth/permissions";
import { createClientsRepository } from "@/lib/clients/create-repository";
import type { ClientsRepository } from "@/lib/clients/repository";
import {
  hydrateCommercialPayloadWithCanonicalClients,
  listCanonicalCommercialClients,
} from "@/lib/commercial/client-integration";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { requireLinkedChantierSignedQuote, requireSignedQuote } from "@/lib/quotes/signed-document";
import { isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { chantierStorageFolder } from "@/lib/chantiers/folder-lifecycle";
import type { CommercialDocumentUploadOptions } from "@/lib/commercial/document-storage";
import { createCommercialDocumentTransport } from "@/lib/commercial/document-file-runtime";
import {
  cleanupCommercialDocuments,
  uploadCommercialDocuments,
} from "@/lib/commercial/document-storage";
import { commercialDocumentCategorySchema, type CommercialPayload } from "@/lib/commercial/domain";
import {
  assertCommercialRevision,
  listCommercialPeople,
  registerCommercialDocuments,
} from "@/lib/commercial/mutations";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";

import { withBusinessTransaction } from "@/lib/server-db/business-transaction";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ caseId: string }> };
type Owner = { userId: string; deviceId: string; displayName: string };

const linkedChantierIdSchema = z.string().uuid();

async function snapshot(
  payload: CommercialPayload,
  owner: Owner,
  user: { id: string },
  clients: ClientsRepository,
  focusCaseId?: string,
) {
  const actor = { userId: owner.userId, displayName: owner.displayName };
  const [canCreate, canProvision, canConfirm, canonicalClients] = await Promise.all([
    hasEffectiveSpecialPermission(user, "commercial.create"),
    hasEffectiveSpecialPermission(user, "commercial.provision"),
    hasEffectiveSpecialPermission(user, "commercial.confirm_launch"),
    listCanonicalCommercialClients(clients),
  ]);
  const payloadForUi = hydrateCommercialPayloadWithCanonicalClients(payload, canonicalClients);
  return {
    payload: payloadForUi,
    actor,
    capabilities: {
      canCreate,
      canRead: true,
      canModify: true,
      canProvision,
      canConfirm,
    },
    suggestedPeople: listCommercialPeople(payloadForUi, actor),
    focusCaseId,
    serverNow: new Date().toISOString(),
  };
}

function statusFor(code: string): number {
  const requestStatus = desktopRequestErrorStatus(code);
  if (requestStatus) return requestStatus;
  if (code === "COMMERCIAL_CASE_NOT_FOUND" || code === "COMMERCIAL_SIGNED_QUOTE_NOT_FOUND")
    return 404;
  if (
    code === "COMMERCIAL_SIGNED_QUOTE_NOT_FINAL" ||
    code === "COMMERCIAL_SIGNED_QUOTE_LOST" ||
    code === "COMMERCIAL_SIGNED_QUOTE_CHANTIER_READ_ONLY" ||
    code === "COMMERCIAL_SIGNED_QUOTE_LAUNCH_UNAVAILABLE" ||
    code === "COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED"
  )
    return 409;
  if (code === "COMMERCIAL_LOCKED") return 423;
  if (code === "SERVER_FILE_ROOT_UNAVAILABLE") return 503;
  if (code.includes("INTEGRITY") || code.includes("CUTOVER_VALIDATION")) return 500;
  if (code.includes("CONFLICT")) return 409;
  if (code.includes("TOO_LARGE")) return 413;
  return 400;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { caseId } = await context.params;
    const requestContext = await requireModuleRequestContext("commercial", "WRITE");
    const { user } = requestContext;
    const owner = {
      userId: user.id,
      deviceId: user.id,
      displayName: user.displayName,
    };
    const repository = createCommercialRepository();
    const clients = await createClientsRepository();
    const form = await request.formData();
    const files = form.getAll("files").filter((value): value is File => value instanceof File);
    const category = commercialDocumentCategorySchema.parse(form.get("category"));
    const versionLabel = String(form.get("versionLabel") ?? "").trim();
    const variantLabel = String(form.get("variantLabel") ?? "").trim();
    const isCurrent = String(form.get("isCurrent") ?? "1") !== "0";
    const isSignedQuote = String(form.get("isSignedQuote") ?? "0") === "1";
    const signedQuoteId = String(form.get("signedQuoteId") ?? "").trim();
    const launchSignedQuote = String(form.get("launchSignedQuote") ?? "0") === "1";
    const linkedChantierId = String(form.get("linkedChantierId") ?? "").trim();
    if (
      linkedChantierId &&
      (!linkedChantierIdSchema.safeParse(linkedChantierId).success ||
        !signedQuoteId ||
        launchSignedQuote)
    ) {
      throw new Error("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
    }
    const expectedUpdatedAt = String(form.get("expectedUpdatedAt") ?? "").trim();
    if (!expectedUpdatedAt) throw new Error("COMMERCIAL_VERSION_REQUIRED");

    const currentPayload = await repository.load();
    const item = currentPayload.cases.find((candidate) => candidate.id === caseId);
    if (!item) {
      return NextResponse.json({ error: "COMMERCIAL_CASE_NOT_FOUND" }, { status: 404 });
    }
    assertCommercialRevision(item, expectedUpdatedAt);

    const creationYear = new Date(item.createdAt).getFullYear();
    const chantiersRepository = createChantiersRepository();
    const chantiers = (await chantiersRepository.load()).chantiers;
    const chantier = chantiers.find((candidate) => candidate.sourceCommercialCaseId === item.id);
    // Always use the source dossier, never the linked chantier's folder.
    const businessFolder = chantier ? chantierStorageFolder(chantier) : undefined;
    const quotesRepository = signedQuoteId ? createQuotesRepository() : null;
    const options: CommercialDocumentUploadOptions = {
      category,
      versionLabel,
      variantLabel,
      isCurrent,
      isSignedQuote,
    };
    if (launchSignedQuote) {
      await requireModuleRequestContext("chantiers", "READ");
      if (chantier || item.status !== "CONFIRMED" || signedQuoteId) {
        throw new Error("COMMERCIAL_SIGNED_QUOTE_LAUNCH_UNAVAILABLE");
      }
      if (files.length !== 1 || category !== "QUOTE") {
        throw new Error("COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED");
      }
      options.signedQuote = { storageLabel: "Devis" };
      options.isCurrent = false;
      options.isSignedQuote = true;
    } else if (quotesRepository) {
      await requireModuleRequestContext("chantiers", linkedChantierId ? "WRITE" : "READ");
      await requireModuleRequestContext("quotes", "READ");
      if (
        !linkedChantierId &&
        (!chantier || chantier.status === "ARCHIVED" || chantier.status === "CANCELLED")
      ) {
        throw new Error("COMMERCIAL_SIGNED_QUOTE_CHANTIER_READ_ONLY");
      }
      if (files.length !== 1 || category !== "QUOTE") {
        throw new Error("COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED");
      }
      if (isCommercialQuoteLost(item, signedQuoteId)) {
        throw new Error("COMMERCIAL_SIGNED_QUOTE_LOST");
      }
      const quotes = await quotesRepository.load();
      const candidate = quotes.quotes.find((record) => record.id === signedQuoteId);
      const quote = linkedChantierId
        ? requireLinkedChantierSignedQuote({
            chantiers,
            linkedChantierId,
            cases: currentPayload.cases,
            source: item,
            quote: candidate,
            quoteId: signedQuoteId,
          })
        : requireSignedQuote(candidate, caseId);
      options.signedQuote = {
        id: quote.id,
        storageLabel: `Devis ${quote.finalPdf?.quoteNumber} - ${quote.variantName} - V${quote.version}`,
      };
      options.variantLabel = quote.variantName.slice(0, 80);
      options.versionLabel = `V${quote.version}`;
      options.isCurrent = false;
      options.isSignedQuote = true;
    }
    const actor = { userId: owner.userId, displayName: owner.displayName };
    const transport = await createCommercialDocumentTransport({
      displayName: user.displayName,
    });

    let uploaded = [] as Awaited<ReturnType<typeof uploadCommercialDocuments>>;
    let committed = false;
    try {
      uploaded = await uploadCommercialDocuments(transport, {
        creationYear,
        businessFolder,
        clientName: item.clientName,
        caseName: item.name,
        files,
        options,
      });

      // Refresh outside the transaction: this read does not need to hold a second database
      // connection while the chantier and commercial rows are locked.
      const latestLinkedQuote =
        linkedChantierId && quotesRepository
          ? (await quotesRepository.load()).quotes.find((record) => record.id === signedQuoteId)
          : undefined;
      const registerUpload = (lockedChantiers?: readonly ChantierRecord[]) =>
        repository.mutate(async (payload) => {
          const current = payload.cases.find((candidate) => candidate.id === caseId);
          if (!current) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
          assertCommercialRevision(current, expectedUpdatedAt);
          if (launchSignedQuote && current.status !== "CONFIRMED") {
            throw new Error("COMMERCIAL_SIGNED_QUOTE_LAUNCH_UNAVAILABLE");
          }
          if (lockedChantiers && quotesRepository) {
            // Revalidate after file transfer, holding the chantier row lock until registration.
            // Compare source folder as a concurrent launch must not file into an outdated location.
            const sourceChantier = lockedChantiers.find(
              (site) => site.sourceCommercialCaseId === caseId,
            );
            if (
              (sourceChantier ? chantierStorageFolder(sourceChantier) : undefined) !==
              businessFolder
            )
              throw new Error("COMMERCIAL_VERSION_CONFLICT");
            requireLinkedChantierSignedQuote({
              chantiers: lockedChantiers,
              linkedChantierId,
              cases: payload.cases,
              source: current,
              quote: latestLinkedQuote,
              quoteId: signedQuoteId,
            });
          }
          return registerCommercialDocuments(payload, caseId, uploaded, actor);
        });

      const mutation = linkedChantierId
        ? await withBusinessTransaction(async () => {
            // Same lock order as chantier launch; no chantier state is modified.
            const { payload } = await chantiersRepository.mutate((payload) => ({
              payload,
              shouldPersist: false,
            }));
            return registerUpload(payload.chantiers);
          })
        : await registerUpload();
      committed = true;

      return NextResponse.json(await snapshot(mutation.payload, owner, user, clients, caseId), {
        headers: { "Cache-Control": "no-store" },
      });
    } catch (error) {
      if (!committed && uploaded.length > 0) await cleanupCommercialDocuments(transport, uploaded);
      throw error;
    }
  } catch (error) {
    const code = error instanceof Error ? error.message : "COMMERCIAL_DOCUMENT_UPLOAD_FAILED";
    return NextResponse.json(
      { error: code },
      { status: statusFor(code), headers: { "Cache-Control": "no-store" } },
    );
  }
}
