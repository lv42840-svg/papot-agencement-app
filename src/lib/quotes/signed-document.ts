import type { ChantierRecord } from "@/lib/chantiers/domain";
import { resolveExternalQuoteReference } from "@/lib/chantiers/external-quote-references";
import type { CommercialCase } from "@/lib/commercial/domain";
import { isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import { assertPdfBuffer } from "@/lib/documents/pdf-runtime";
import { canAttachSignedQuote } from "./signed-document-status";
import type { NativeQuoteRecord } from "./store";

export function requireSignedQuote(
  quote: NativeQuoteRecord | undefined,
  caseId: string,
): NativeQuoteRecord {
  if (!quote || quote.commercialCaseId !== caseId) {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_NOT_FOUND");
  }
  if (!canAttachSignedQuote(quote)) {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_NOT_FINAL");
  }
  return quote;
}

/**
 * A linked chantier gives access to the existing signed-PDF filing flow, not
 * ownership of the quote or permission to write to another client's dossier.
 */
export function requireLinkedChantierSignedQuote({
  chantiers,
  linkedChantierId,
  cases,
  source,
  quote,
  quoteId,
}: {
  chantiers: readonly ChantierRecord[];
  linkedChantierId: string;
  cases: readonly CommercialCase[];
  source: CommercialCase;
  quote: NativeQuoteRecord | undefined;
  quoteId: string;
}): NativeQuoteRecord {
  const linkedChantier = chantiers.find((item) => item.id === linkedChantierId);
  if (!linkedChantier) throw new Error("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
  const sourceChantier = chantiers.find((item) => item.sourceCommercialCaseId === source.id);
  if (
    linkedChantier.status !== "ACTIVE" ||
    sourceChantier?.status === "ARCHIVED" ||
    sourceChantier?.status === "CANCELLED"
  ) {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_CHANTIER_READ_ONLY");
  }
  if (
    !linkedChantier.externalQuoteRefs?.some(
      (ref) => ref.quoteId === quoteId && ref.commercialCaseId === source.id,
    )
  ) {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
  }
  if (isCommercialQuoteLost(source, quoteId)) throw new Error("COMMERCIAL_SIGNED_QUOTE_LOST");
  const signableQuote = requireSignedQuote(quote?.id === quoteId ? quote : undefined, source.id);
  if (
    !resolveExternalQuoteReference(
      linkedChantier,
      { cases, quotes: [signableQuote] },
      quoteId,
      source.id,
    )
  ) {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
  }
  return signableQuote;
}

export function assertSignedQuotePdf(bytes: Uint8Array) {
  try {
    assertPdfBuffer(bytes);
  } catch {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED");
  }
}
