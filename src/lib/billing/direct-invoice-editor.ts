import { calculateQuoteAdjustedPricing } from "../quotes/adjustments";
import type { NativeQuoteRecord } from "../quotes/store";
import { billingDocumentLineSchema, type BillingDocumentLine } from "./domain";
import { calculateInvoiceDocumentTotals } from "./document-lines";

/** Convert the same priced ouvrages the quote editor displays, not their internal components. */
export function prepareDirectInvoiceDocument(source: NativeQuoteRecord) {
  const pricing = calculateQuoteAdjustedPricing(source.model.items, source.pricingConfig);
  if (pricing.warnings.length > 0) throw new Error("BILLING_QUOTE_PRICING_REVIEW_REQUIRED");
  const prices = new Map(pricing.lines.map((line) => [line.lineId, line]));
  const included = new Set(
    pricing.lines
      .filter((line) => line.optionStatus !== "PENDING" && line.optionStatus !== "REJECTED")
      .map((line) => line.lineId),
  );
  const items = new Map(source.model.items.map((item) => [item.id, item]));
  const usedHeadings = new Set<string>();
  for (const id of included) {
    let parentId = items.get(id)?.parentId;
    while (parentId) {
      const parent = items.get(parentId);
      if (!parent || (parent.kind !== "SECTION" && parent.kind !== "SUBSECTION")) break;
      usedHeadings.add(parentId);
      parentId = parent.parentId;
    }
  }
  const rates = new Map(source.taxConfig.lineOverrides.map((row) => [row.lineId, row.ratePercent]));
  const documentLines: BillingDocumentLine[] = [];
  for (const item of source.model.items) {
    const base = { id: item.id, sourceLineId: null };
    if ((item.kind === "SECTION" || item.kind === "SUBSECTION") && usedHeadings.has(item.id)) {
      documentLines.push(
        billingDocumentLineSchema.parse({
          ...base,
          origin: "TITLE",
          headingLevel: item.kind,
          description: item.title,
          quantity: 0,
          unit: "",
          unitPriceCents: 0,
          vatRatePercent: 0,
        }),
      );
    }
    if (item.kind !== "LINE" || !included.has(item.id)) continue;
    const amount = prices.get(item.id)!.saleCents;
    const unitCents = Math.round(amount / item.quantity);
    // At a cent-denominated unit price not every adjusted line can be represented
    // by its original quantity; keep the exact paid amount and the original quantity in the label.
    const exact = item.quantity > 0 && Math.round(unitCents * item.quantity) === amount;
    const description = item.description.trim() || "Ouvrage";
    documentLines.push(
      billingDocumentLineSchema.parse({
        ...base,
        origin: "FREE",
        description: exact ? description : `${description} (${item.quantity} ${item.unit})`,
        quantity: exact ? item.quantity : 1,
        unit: exact ? item.unit : "forfait",
        unitPriceCents: exact ? unitCents : amount,
        vatRatePercent: rates.get(item.id) ?? source.taxConfig.defaultRatePercent,
      }),
    );
  }
  const totals = calculateInvoiceDocumentTotals(documentLines);
  if (totals.amountHtCents !== pricing.totalSaleCents)
    throw new Error("BILLING_QUOTE_PRICING_MISMATCH");
  return {
    documentLines,
    paymentTerms: source.model.paymentTerms,
    customerDiscountCents: pricing.customerDiscountCents,
    label: source.model.subject,
  };
}
