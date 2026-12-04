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

export function assertSignedQuotePdf(bytes: Uint8Array) {
  try {
    assertPdfBuffer(bytes);
  } catch {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED");
  }
}
