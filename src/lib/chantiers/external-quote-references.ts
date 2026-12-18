import type { ChantierRecord } from "./domain";
import type { CommercialCase } from "../commercial/domain";
import { isCommercialQuoteLost } from "../commercial/lost-quotes";
import type { NativeQuoteRecord } from "../quotes/store";

export const MAX_EXTERNAL_QUOTE_REFERENCES = 200;

export type ExternalQuoteCandidate = { quote: NativeQuoteRecord; affair: CommercialCase };
export type ExternalQuoteData = {
  cases: readonly CommercialCase[];
  quotes: readonly NativeQuoteRecord[];
};

export function externalQuoteChantierClientId(
  chantier: ChantierRecord,
  cases: readonly CommercialCase[],
): string | null {
  return (
    cases.find((affair) => affair.id === chantier.sourceCommercialCaseId)?.clientId ??
    chantier.clientId ??
    null
  );
}

function isDifferentAffairOfSameClient(
  chantier: ChantierRecord,
  clientId: string,
  quote: NativeQuoteRecord,
  affair: CommercialCase,
) {
  return (
    affair.id === quote.commercialCaseId &&
    affair.id !== chantier.sourceCommercialCaseId &&
    quote.model.clientId === clientId &&
    (!affair.clientId || affair.clientId === clientId)
  );
}

function availableToLink(quote: NativeQuoteRecord, affair: CommercialCase): boolean {
  return (
    (quote.status === "DRAFT" ||
      quote.status === "FROZEN" ||
      quote.status === "SENT" ||
      quote.status === "ACCEPTED") &&
    !isCommercialQuoteLost(affair, quote.id)
  );
}

export function eligibleExternalQuoteReferences(
  chantier: ChantierRecord,
  data: ExternalQuoteData,
): ExternalQuoteCandidate[] {
  const clientId = externalQuoteChantierClientId(chantier, data.cases);
  if (!clientId) return [];
  const existing = new Set(chantier.externalQuoteRefs?.map((link) => link.quoteId));
  const affairsById = new Map(data.cases.map((affair) => [affair.id, affair]));
  return data.quotes
    .flatMap((quote) => {
      const affair = affairsById.get(quote.commercialCaseId);
      return affair &&
        !existing.has(quote.id) &&
        isDifferentAffairOfSameClient(chantier, clientId, quote, affair) &&
        availableToLink(quote, affair)
        ? [{ quote, affair }]
        : [];
    })
    .sort((left, right) => right.quote.updatedAt.localeCompare(left.quote.updatedAt));
}

export function resolveExternalQuoteReference(
  chantier: ChantierRecord,
  data: ExternalQuoteData,
  quoteId: string,
  sourceAffairId?: string,
): ExternalQuoteCandidate | null {
  const clientId = externalQuoteChantierClientId(chantier, data.cases);
  const quote = data.quotes.find((candidate) => candidate.id === quoteId);
  const affair = quote && data.cases.find((candidate) => candidate.id === quote.commercialCaseId);
  if (
    !clientId ||
    !quote ||
    !affair ||
    (sourceAffairId !== undefined && affair.id !== sourceAffairId) ||
    !isDifferentAffairOfSameClient(chantier, clientId, quote, affair)
  ) {
    return null;
  }
  return { quote, affair };
}

export function validateExternalQuoteReference(
  chantier: ChantierRecord,
  data: ExternalQuoteData,
  quoteId: string,
): ExternalQuoteCandidate {
  if (!data.quotes.some((quote) => quote.id === quoteId))
    throw new Error("CHANTIER_EXTERNAL_QUOTE_NOT_FOUND");
  const candidate = resolveExternalQuoteReference(chantier, data, quoteId);
  if (!candidate) throw new Error("CHANTIER_EXTERNAL_QUOTE_CLIENT_OR_AFFAIR_INVALID");
  if (!availableToLink(candidate.quote, candidate.affair))
    throw new Error("CHANTIER_EXTERNAL_QUOTE_INACTIVE");
  return candidate;
}
