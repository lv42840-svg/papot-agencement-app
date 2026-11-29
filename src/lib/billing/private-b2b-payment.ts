// Code de commerce L. 441-10 and D. 441-5 (private French B2B only).
export const privateB2BLatePenaltyFormula =
  "taux de refinancement de la BCE en vigueur au 1er janvier ou au 1er juillet du semestre concerné, majoré de 10 points";
export const privateB2BCollectionFeeCents = 4_000;

/** Verified figures from https://entreprendre.service-public.gouv.fr/vosdroits/F23211.
 * Do not guess the rate for a semester not covered by the table. */
export function privateB2BStandardPenaltyRate(isoDate: string): number | undefined {
  if (isoDate >= "2026-01-01" && isoDate < "2026-07-01") return 12.15;
  if (isoDate >= "2026-07-01" && isoDate < "2027-01-01") return 12.4;
  return undefined;
}
