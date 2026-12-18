import { randomUUID } from "node:crypto";
import type { BillingPayload } from "@/lib/billing/domain";
import {
  commercialCaseSchema,
  isCommercialClosed,
  isCommercialSignedQuote,
  type CommercialDocument,
  type CommercialPayload,
} from "@/lib/commercial/domain";
import { isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import { assertQuoteRevision } from "@/lib/quotes/concurrency";
import { quoteIsCurrentVersion } from "@/lib/quotes/lifecycle";
import type { NativeQuotesPayload } from "@/lib/quotes/store";
import type { ChantiersPayload } from "./domain";
import { resolveExternalQuoteReference } from "./external-quote-references";

export function prepareLinkedQuoteAcceptance(input: {
  chantiers: ChantiersPayload;
  commercial: CommercialPayload;
  quotes: NativeQuotesPayload;
  billing: BillingPayload;
  provisionalCaseIds: readonly string[];
  chantierId: string;
  quoteId: string;
  expectedUpdatedAt: string;
  actorName: string;
  now?: Date;
}) {
  const chantiers = structuredClone(input.chantiers);
  const commercial = structuredClone(input.commercial);
  const quotes = structuredClone(input.quotes);
  const target = chantiers.chantiers.find((item) => item.id === input.chantierId);
  if (!target) throw new Error("CHANTIER_LINKED_QUOTE_CHANTIER_NOT_FOUND");
  if (target.status !== "ACTIVE") throw new Error("CHANTIER_LINKED_QUOTE_READ_ONLY");
  const link = target.externalQuoteRefs?.find((item) => item.quoteId === input.quoteId);
  if (!link) throw new Error("CHANTIER_LINKED_QUOTE_LINK_REQUIRED");
  const quote = assertQuoteRevision(quotes, input.quoteId, input.expectedUpdatedAt);
  const linked = resolveExternalQuoteReference(
    target,
    { cases: commercial.cases, quotes: quotes.quotes },
    input.quoteId,
    link.commercialCaseId,
  );
  if (!linked) throw new Error("CHANTIER_LINKED_QUOTE_CLIENT_OR_AFFAIR_INVALID");
  const source = linked.affair;
  const sourceSites = chantiers.chantiers.filter(
    (item) => item.sourceCommercialCaseId === source.id,
  );
  if (isCommercialClosed(source) || sourceSites.some((item) => item.status !== "ACTIVE"))
    throw new Error("CHANTIER_LINKED_QUOTE_SOURCE_READ_ONLY");
  if (isCommercialQuoteLost(source, quote.id)) throw new Error("CHANTIER_LINKED_QUOTE_LOST");
  if (
    quote.transferredFromCommercialCaseId ||
    commercial.cases.some((item) => item.retainedQuoteIds.includes(quote.id))
  )
    throw new Error("CHANTIER_LINKED_QUOTE_ALREADY_RETAINED");
  // A prior native acceptance in the source is itself a commitment. Signed-PDF
  // filing alone (#317) is not native acceptance and does not prevent transfer.
  if (quote.status === "ACCEPTED") throw new Error("CHANTIER_LINKED_QUOTE_ALREADY_ACCEPTED");
  if (
    !quote.finalPdf ||
    (quote.status !== "SENT" && quote.status !== "FROZEN") ||
    !quoteIsCurrentVersion(quotes, quote.id)
  )
    throw new Error("CHANTIER_LINKED_QUOTE_NOT_FINAL");
  if (
    Boolean(quote.isTest) !== Boolean(target.isTest) ||
    Boolean(source.isTest) !== Boolean(target.isTest)
  )
    throw new Error("CHANTIER_LINKED_QUOTE_TEST_MISMATCH");

  const sourceSiteIds = new Set(sourceSites.map((item) => item.id));
  const affectedSite = (id: string | null) =>
    id !== null && (id === target.id || sourceSiteIds.has(id));
  if (
    chantiers.chantiers.some(
      (item) =>
        item.initialRetainedQuoteIds.includes(quote.id) ||
        item.operational.quoteLineProgress.some((line) => line.quoteId === quote.id) ||
        [
          ...item.operational.beItems,
          ...item.operational.workshopItems,
          ...item.operational.installItems,
        ].some((line) => line.sourceQuoteId === quote.id),
    ) ||
    (input.provisionalCaseIds.includes(source.id) &&
      (source.forecastQuoteIds == null || source.forecastQuoteIds.includes(quote.id)))
  )
    throw new Error("CHANTIER_LINKED_QUOTE_COMMITTED");
  if (
    input.billing.drafts.some(
      (item) =>
        affectedSite(item.chantierId) ||
        item.quoteId === quote.id ||
        item.sourceQuoteIds?.includes(quote.id),
    ) ||
    input.billing.nativeInvoiceLedger?.invoices.some(
      (item) => affectedSite(item.chantierId) || item.sourceQuoteId === quote.id,
    ) ||
    input.billing.financialLedger?.invoices.some((item) => affectedSite(item.chantierId)) ||
    input.billing.manualMarkets?.some((item) => affectedSite(item.chantierId))
  )
    throw new Error("CHANTIER_LINKED_QUOTE_BILLING_CONFLICT");

  const at = (input.now ?? new Date()).toISOString();
  const clientId = quote.model.clientId;
  let destination = commercial.cases.find((item) => item.id === target.sourceCommercialCaseId);
  if (target.sourceCommercialCaseId) {
    if (
      !destination ||
      destination.status !== "CONFIRMED" ||
      destination.clientId !== clientId ||
      Boolean(destination.isTest) !== Boolean(target.isTest) ||
      chantiers.chantiers.some(
        (item) => item.id !== target.id && item.sourceCommercialCaseId === destination?.id,
      )
    )
      throw new Error("CHANTIER_LINKED_QUOTE_DESTINATION_INVALID");
  } else {
    if (
      target.clientId !== clientId ||
      commercial.cases.some((item) => item.id === target.id) ||
      chantiers.chantiers.some((item) => item.sourceCommercialCaseId === target.id)
    )
      throw new Error("CHANTIER_LINKED_QUOTE_DESTINATION_INVALID");
    destination = commercialCaseSchema.parse({
      id: target.id,
      clientId,
      isTest: target.isTest,
      name: target.name,
      clientName: target.clientName,
      siteLabel: target.siteLabel,
      contactName: target.contactName,
      contactPhone: target.contactPhone,
      contactEmail: target.contactEmail,
      description: target.description,
      nextAction: null,
      status: "CONFIRMED",
      reviewDate: null,
      expectedConfirmationDate: null,
      plannedInstallDate: target.plannedInstallDate,
      confirmedAt: at,
      closedAt: null,
      closingReason: null,
      documents: [],
      forecastQuoteIds: [],
      createdAt: at,
      createdByName: input.actorName,
      updatedAt: at,
      updatedByName: input.actorName,
      history: [
        {
          id: randomUUID(),
          at,
          actorName: input.actorName,
          type: "CREATED",
          summary: "Dossier commercial du chantier existant initialisé pour son devis signé.",
        },
      ],
    });
    commercial.cases.push(destination);
    target.sourceCommercialCaseId = destination.id;
  }

  const finalPdf = quote.finalPdf;
  const docs = source.documents.filter(
    (item) =>
      item.id === finalPdf.commercialDocumentId ||
      (isCommercialSignedQuote(item) && item.signedQuoteId === quote.id),
  );
  const official = docs.find((doc) => doc.id === finalPdf.commercialDocumentId);
  if (
    !official ||
    official.category !== "QUOTE" ||
    isCommercialSignedQuote(official) ||
    official.sha256 !== finalPdf.sha256 ||
    official.storagePath !== finalPdf.storagePath ||
    official.sizeBytes !== finalPdf.sizeBytes
  )
    throw new Error("CHANTIER_LINKED_QUOTE_DOCUMENT_MISMATCH");
  const docIds = new Set(docs.map((item) => item.id));
  const paths = new Set(docs.map((item) => item.storagePath));
  if (
    docIds.size !== docs.length ||
    paths.size !== docs.length ||
    commercial.cases.some((item) =>
      item.documents.some(
        (doc) =>
          (docIds.has(doc.id) || paths.has(doc.storagePath)) &&
          (item.id !== source.id || !docs.includes(doc)),
      ),
    ) ||
    quotes.quotes.some(
      (item) =>
        item.id !== quote.id &&
        item.finalPdf &&
        (docIds.has(item.finalPdf.commercialDocumentId) || paths.has(item.finalPdf.storagePath)),
    )
  )
    throw new Error("CHANTIER_LINKED_QUOTE_DOCUMENT_CONFLICT");

  if (destination.retainedQuoteIds.length >= 1000)
    throw new Error("CHANTIER_LINKED_QUOTE_RETAINED_LIMIT");
  // Quote lines are durable IDs. Two versions/related copies with shared line
  // IDs cannot coexist in the same billing source without a real migration.
  const existingLines = new Set(
    quotes.quotes
      .filter((item) => destination!.retainedQuoteIds.includes(item.id))
      .flatMap((item) =>
        item.model.items.filter((line) => line.kind === "LINE").map((line) => line.id),
      ),
  );
  if (quote.model.items.some((line) => line.kind === "LINE" && existingLines.has(line.id)))
    throw new Error("CHANTIER_LINKED_QUOTE_LINE_CONFLICT");

  source.documents = source.documents.filter((item) => !docIds.has(item.id));
  const hadForecast = source.status !== "CONFIRMED" && source.forecastQuoteIds?.includes(quote.id);
  if (source.forecastQuoteIds)
    source.forecastQuoteIds = source.forecastQuoteIds.filter((id) => id !== quote.id);
  destination.documents.push(...docs);
  destination.retainedQuoteIds.push(quote.id);
  quote.commercialCaseId = destination.id;
  quote.transferredFromCommercialCaseId = source.id;
  quote.status = "ACCEPTED";
  quote.updatedAt = at;
  quote.updatedByName = input.actorName;

  for (const [affair, summary] of [
    [
      source,
      `Devis ${finalPdf.quoteNumber} transféré et déclaré signé dans le chantier « ${target.name} ».`,
    ],
    [
      destination,
      `Devis ${finalPdf.quoteNumber} déclaré signé et retenu (affaire d’origine « ${source.name} »).`,
    ],
  ] as const) {
    affair.updatedAt = at;
    affair.updatedByName = input.actorName;
    affair.history.push({
      id: randomUUID(),
      type: "QUOTES_RETAINED",
      at,
      actorName: input.actorName,
      summary,
    });
  }
  // Only retire the source affair if this was its last live commercial item.
  // Historical versions and lost quotes are preserved but do not keep it open.
  const sourceArchived =
    sourceSites.every((site) => site.status === "CANCELLED") &&
    source.retainedQuoteIds.length === 0 &&
    !source.documents.some(isCommercialSignedQuote) &&
    !quotes.quotes.some(
      (other) =>
        other.commercialCaseId === source.id &&
        (other.status === "ACCEPTED" ||
          ((other.status === "DRAFT" || other.status === "FROZEN" || other.status === "SENT") &&
            !isCommercialQuoteLost(source, other.id))),
    );
  if (sourceArchived) {
    const reason = `Devis ${finalPdf.quoteNumber} déclaré signé et transféré au chantier « ${target.name} ». Aucun autre devis actif dans l’affaire d’origine.`;
    source.status = "ABANDONED";
    source.closedAt = at;
    source.closingReason = reason;
    source.provisionHours = { be: 0, workshop: 0, install: 0 };
    source.forecastQuoteIds = [];
    source.reviewDate = null;
    source.expectedConfirmationDate = null;
    source.history.push({
      id: randomUUID(),
      at,
      actorName: input.actorName,
      type: "CLOSED",
      summary: reason,
    });
  }

  for (const chantier of chantiers.chantiers) {
    const linkedRefs = chantier.externalQuoteRefs;
    if (!linkedRefs?.some((ref) => ref.quoteId === quote.id)) continue;
    chantier.externalQuoteRefs = linkedRefs.filter((ref) => ref.quoteId !== quote.id);
    chantier.updatedAt = at;
    chantier.updatedByName = input.actorName;
    chantier.history.push({
      id: randomUUID(),
      type: chantier.id === target.id ? "EXTERNAL_QUOTE_ACCEPTED" : "EXTERNAL_QUOTE_UNLINKED",
      at,
      actorName: input.actorName,
      summary: `Devis ${finalPdf.quoteNumber} déclaré signé et affecté au chantier « ${target.name} ».`,
    });
  }
  target.launchDocuments.quote = "PRESENT";
  const signedFiles = destination.documents.some(isCommercialSignedQuote);
  if (signedFiles) target.launchDocuments.signedQuote = "PRESENT";
  target.signedQuoteReminder = !signedFiles;

  function applyStoragePaths(relocations: ReadonlyMap<string, string>) {
    for (const doc of docs) {
      const storagePath = relocations.get(doc.id);
      if (!storagePath) throw new Error("CHANTIER_LINKED_QUOTE_DOCUMENT_MISMATCH");
      doc.storagePath = storagePath;
      doc.previousCommercialCaseId = source.id;
    }
    finalPdf.storagePath = official!.storagePath;
  }
  return {
    chantiers,
    commercial,
    quotes,
    target,
    destination,
    source,
    hadForecast,
    sourceArchived,
    quoteNumber: finalPdf.quoteNumber,
    docs: docs as CommercialDocument[],
    applyStoragePaths,
  };
}
