import type { NativeQuoteRecord } from "./store";

export function canAttachSignedQuote(quote: Pick<NativeQuoteRecord, "status" | "finalPdf">) {
  return (
    !!quote.finalPdf &&
    (quote.status === "FROZEN" || quote.status === "SENT" || quote.status === "ACCEPTED")
  );
}
