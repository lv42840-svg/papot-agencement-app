import { z } from "zod";
import { lineHtCents } from "./document-lines";
import { belongsToBillingSource, type BillingDraft, type BillingPayload } from "./domain";

const cents = z.number().int().nonnegative().safe();
const percent = z.number().finite().min(0).max(100);

export const nativeProgressLineDisplaySchema = z.object({
  plannedQuantity: z.number().finite().positive().optional(),
  plannedUnit: z.string().max(40).optional(),
  billedHtPercent: percent,
  equivalentBilledQuantity: z.number().finite().positive().optional(),
  contractUnitPriceCents: cents.optional(),
});

export type NativeProgressLineDisplay = z.infer<typeof nativeProgressLineDisplaySchema>;

export const nativeInvoiceMarketDisplaySchema = z.object({
  contractHtCents: cents,
  contractTtcCents: cents,
  previouslyBilledHtCents: cents.optional(),
  remainingHtCents: cents.optional(),
  remainingTtcCents: cents.optional(),
  depositPercent: percent.optional(),
  depositPercentBasis: z.enum(["HT", "TTC"]).optional(),
  situationNumber: z.number().int().positive().safe().optional(),
});

export type NativeInvoiceMarketDisplay = z.infer<typeof nativeInvoiceMarketDisplaySchema>;

/** Presentation only: freeze information from the validated draft, never recompute the invoice totals. */
export function snapshotNativeInvoicePresentation(payload: BillingPayload, draft: BillingDraft) {
  const progressByDocumentLine = new Map<string, NativeProgressLineDisplay>();
  if (draft.type === "PROGRESS") {
    const sourceById = new Map((draft.lines ?? []).map((line) => [line.lineId, line]));
    for (const row of draft.documentLines ?? []) {
      if (row.origin !== "QUOTE" || !row.sourceLineId) continue;
      const source = sourceById.get(row.sourceLineId);
      const billed = lineHtCents(row);
      if (!source || source.amountHtCents <= 0 || billed > source.amountHtCents) continue;
      const display: NativeProgressLineDisplay = {
        billedHtPercent: (billed / source.amountHtCents) * 100,
      };
      // A prepared situation can use the full quantity at a reduced unit price. Show
      // the equivalent billable quantity at the contract rate only if it preserves
      // the original result to the cent. No quantity is invented for old sources.
      if (source.quantity !== undefined && source.unit) {
        display.plannedQuantity = source.quantity;
        display.plannedUnit = source.unit;
        const nominal = source.amountHtCents / source.quantity;
        if (Number.isSafeInteger(nominal) && nominal > 0) {
          const equivalent = Math.round((billed / nominal) * 1_000_000) / 1_000_000;
          if (equivalent > 0 && Math.round(equivalent * nominal) === billed) {
            display.equivalentBilledQuantity = equivalent;
            display.contractUnitPriceCents = nominal;
          }
        }
      }
      progressByDocumentLine.set(row.id, display);
    }
  }

  if (draft.type === "STANDARD" || draft.directWithoutMarket) return { progressByDocumentLine };
  const sumBases = draft.contractTaxGroups.reduce((sum, group) => sum + group.baseHtCents, 0);
  const contractTtcCents = draft.contractTaxGroups.reduce(
    (sum, group) =>
      sum + group.baseHtCents + Math.round((group.baseHtCents * group.ratePercent) / 100),
    0,
  );
  if (sumBases !== draft.contractHtCents || !Number.isSafeInteger(contractTtcCents))
    return { progressByDocumentLine };

  const market: NativeInvoiceMarketDisplay = {
    contractHtCents: draft.contractHtCents,
    contractTtcCents,
  };
  if (
    draft.type === "DEPOSIT" &&
    draft.cumulativePercent != null &&
    Math.round((draft.contractHtCents * draft.cumulativePercent) / 100) === draft.amountHtCents
  ) {
    market.depositPercent = draft.cumulativePercent;
    market.depositPercentBasis =
      Math.round((contractTtcCents * draft.cumulativePercent) / 100) === draft.totalTtcCents
        ? "TTC"
        : "HT";
  }

  const native = payload.nativeInvoiceLedger?.invoices ?? [];
  const external = payload.financialLedger?.invoices ?? [];
  const draftsBefore = new Set<string>();
  const allDraftIds = new Set<string>();
  let reachedCurrent = false;
  for (const savedDraft of payload.drafts) {
    allDraftIds.add(savedDraft.id);
    if (savedDraft.id === draft.id) reachedCurrent = true;
    if (!reachedCurrent) draftsBefore.add(savedDraft.id);
  }
  if (!reachedCurrent) return { market, progressByDocumentLine };
  const issuedDraftIds = new Set([...native, ...external].map((invoice) => invoice.draftId));
  const otherDrafts = payload.drafts.filter(
    (candidate) =>
      candidate.id !== draft.id &&
      !candidate.directWithoutMarket &&
      belongsToBillingSource(candidate, draft),
  );
  // If PAPOT has a prepared but unconfirmed entry (including carried-forward
  // invoices without a linked receipt), omit the balance rather than guessing.
  const history = otherDrafts.filter(
    (candidate) => draftsBefore.has(candidate.id) || issuedDraftIds.has(candidate.id),
  );
  const priorIds = new Set(history.map((candidate) => candidate.id));
  const prior = [...native, ...external].filter((invoice) => priorIds.has(invoice.draftId));
  const checks = new Map<string, (typeof prior)[number]>();
  for (const invoice of prior) {
    if (checks.has(invoice.draftId)) return { market, progressByDocumentLine };
    checks.set(invoice.draftId, invoice);
  }
  if (
    history.some((candidate) => {
      const match = checks.get(candidate.id);
      return (
        !match ||
        candidate.clientId !== draft.clientId ||
        match.amountHtCents !== candidate.amountHtCents ||
        match.totalTtcCents !== candidate.totalTtcCents
      );
    }) ||
    native.some(
      (invoice) =>
        (draft.sourceMode === "CHANTIER"
          ? invoice.chantierId === draft.chantierId
          : invoice.sourceQuoteId === draft.quoteId) && !allDraftIds.has(invoice.draftId),
    ) ||
    prior.some(
      (invoice) =>
        payload.nativeCreditNoteLedger?.creditNotes.some(
          (note) => note.originalInvoiceId === invoice.id,
        ) || payload.financialLedger?.creditNotes.some((note) => note.invoiceId === invoice.id),
    )
  )
    return { market, progressByDocumentLine };

  const previousHt = prior.reduce((sum, invoice) => sum + invoice.amountHtCents, 0);
  const previousTtc = prior.reduce((sum, invoice) => sum + invoice.totalTtcCents, 0);
  const remainingHt = draft.contractHtCents - previousHt - draft.amountHtCents;
  const remainingTtc = contractTtcCents - previousTtc - draft.totalTtcCents;
  if (Number.isSafeInteger(previousHt) && Number.isSafeInteger(remainingHt) && remainingHt >= 0) {
    market.previouslyBilledHtCents = previousHt;
    market.remainingHtCents = remainingHt;
  }
  if (Number.isSafeInteger(previousTtc) && Number.isSafeInteger(remainingTtc) && remainingTtc >= 0)
    market.remainingTtcCents = remainingTtc;
  if (draft.type === "PROGRESS")
    market.situationNumber =
      1 + history.filter((candidate) => candidate.type === "PROGRESS").length;
  return { market, progressByDocumentLine };
}
