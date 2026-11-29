import { describe, expect, it } from "vitest";
import {
  approveBillingDraft,
  billingDocumentLineSchema,
  createDirectBillingDraft,
  updateBillingDocument,
  type BillingDocumentLine,
  type BillingPayload,
} from "@/lib/billing/domain";
import { buildBillingSourceForChantier } from "@/lib/billing/market-sources";

const uuid = () => crypto.randomUUID();
const context = {
  chantierId: uuid(),
  commercialCaseId: uuid(),
  clientId: uuid(),
  clientName: "Client de test",
  affairName: "Chantier de test",
};
const row: BillingDocumentLine = {
  id: uuid(),
  origin: "FREE",
  sourceLineId: null,
  description: "Meuble d’accueil",
  unit: "u",
  quantity: 2,
  unitPriceCents: 12500,
  vatRatePercent: 20,
  workElements: [
    { id: uuid(), description: "Panneaux internes", quantity: 2, unitPriceCents: 2500 },
    { id: uuid(), description: "Pose", quantity: 1.5, unitPriceCents: 5000 },
  ],
};

describe("facture sans devis, composée par ouvrages", () => {
  it("conserve les éléments dans le brouillon et facture l’ouvrage une seule fois", () => {
    const draft = createDirectBillingDraft(
      context,
      { requestId: uuid(), documentLines: [row] },
      "Test",
    );
    expect(draft.directWithoutMarket).toBe(true);
    expect(draft.sourceQuoteIds).toEqual([]);
    expect(draft.documentLines).toEqual([row]);
    expect(draft.amountHtCents).toBe(25000);
    expect(draft.totalTtcCents).toBe(30000);
    const payload: BillingPayload = { schemaVersion: 1, drafts: [draft] };
    const amended = updateBillingDocument(
      payload,
      draft.id,
      {
        expectedUpdatedAt: draft.updatedAt,
        label: draft.label,
        notes: "",
        documentLines: [{ ...row, quantity: 3 }],
      },
      "Test",
    );
    expect(amended.amountHtCents).toBe(37500);
    expect(amended.contractHtCents).toBe(37500);
    expect(
      approveBillingDraft({ ...payload, drafts: [amended] }, amended.id, amended.updatedAt, "Test")
        .status,
    ).toBe("APPROVED");
  });

  it("refuse les éléments avec un prix incohérent et isole un nouveau marché concurrent", () => {
    expect(billingDocumentLineSchema.safeParse({ ...row, unitPriceCents: 1 }).success).toBe(false);
    const draft = createDirectBillingDraft(
      context,
      { requestId: uuid(), documentLines: [row] },
      "Test",
    );
    expect(() =>
      buildBillingSourceForChantier(
        {
          id: context.chantierId,
          sourceCommercialCaseId: context.commercialCaseId,
          clientName: context.clientName,
          name: context.affairName,
        },
        [
          {
            ...context,
            quoteId: uuid(),
            quoteLabel: "Devis retenu plus tard",
            contractHtCents: 50000,
            contractTaxGroups: [{ ratePercent: 20, baseHtCents: 50000 }],
          },
        ],
        [],
        [],
        [draft],
      ),
    ).toThrow("BILLING_MARKET_DIRECT_INVOICE_EXISTS");
  });
});
