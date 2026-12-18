import { isCommercialSignedQuote, type CommercialCase } from "./domain";
import type { NativeQuoteRecord } from "../quotes/store";

export function isCommercialQuoteLost(
  item: Pick<CommercialCase, "lostQuoteIds"> | null | undefined,
  quoteId: string,
): boolean {
  return item?.lostQuoteIds?.includes(quoteId) ?? false;
}

export function isCommercialQuoteCommitted(
  item: Pick<CommercialCase, "retainedQuoteIds" | "documents">,
  quote: Pick<NativeQuoteRecord, "id" | "status">,
): boolean {
  return (
    quote.status === "ACCEPTED" ||
    item.retainedQuoteIds.includes(quote.id) ||
    item.documents.some(
      (document) => document.signedQuoteId === quote.id && isCommercialSignedQuote(document),
    )
  );
}
