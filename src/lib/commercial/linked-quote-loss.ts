import type { ChantierRecord } from "@/lib/chantiers/domain";
import type { NativeQuoteRecord } from "@/lib/quotes/store";
import { isCommercialClosed, isCommercialSignedQuote, type CommercialCase } from "./domain";
import { isCommercialQuoteLost } from "./lost-quotes";

export function canCloseAfterLinkedQuoteLoss(
  affair: CommercialCase,
  lostQuoteId: string,
  quotes: readonly Pick<NativeQuoteRecord, "commercialCaseId" | "id" | "status">[],
  chantiers: readonly Pick<ChantierRecord, "sourceCommercialCaseId" | "status">[],
): boolean {
  if (
    isCommercialClosed(affair) ||
    affair.retainedQuoteIds.length ||
    affair.documents.some(isCommercialSignedQuote) ||
    chantiers.some(
      (site) => site.sourceCommercialCaseId === affair.id && site.status !== "CANCELLED",
    )
  )
    return false;
  return !quotes.some(
    (quote) =>
      quote.commercialCaseId === affair.id &&
      quote.id !== lostQuoteId &&
      !isCommercialQuoteLost(affair, quote.id) &&
      !["SUPERSEDED", "CANCELLED", "REJECTED"].includes(quote.status),
  );
}
