import { isCommercialClosed, type CommercialCase } from "../commercial/domain";
import { isCommercialQuoteCommitted, isCommercialQuoteLost } from "../commercial/lost-quotes";
import type { NativeQuoteRecord } from "./store";

export function quoteIsPendingReview(
  quote: Pick<NativeQuoteRecord, "id" | "commercialCaseId" | "status">,
  affair: CommercialCase | undefined,
): boolean {
  return (
    (quote.status === "DRAFT" || quote.status === "SENT") &&
    Boolean(
      affair &&
        affair.id === quote.commercialCaseId &&
        !isCommercialClosed(affair) &&
        !isCommercialQuoteCommitted(affair, quote) &&
        !isCommercialQuoteLost(affair, quote.id),
    )
  );
}
