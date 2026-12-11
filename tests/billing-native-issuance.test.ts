import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approveBillingDraft,
  createBillingDraft,
  createDirectBillingDraft,
  parseBillingPayload,
  type BillingPayload,
  type BillingSource,
} from "../src/lib/billing/domain";
import {
  assertNativeInvoiceSequence,
  emptyNativeInvoiceLedger,
  issueNativeInvoice,
  type IssueNativeInvoiceInput,
} from "../src/lib/billing/native-issuance";
import {
  configureNativeInvoiceNumbering,
  FAC_NATIVE_INVOICE_FORMAT,
} from "../src/lib/billing/native-invoice-numbering";
import { issueNativeCreditNote } from "../src/lib/billing/native-credit-notes";
import { simulateBillingTestInvoice } from "../src/lib/billing/test-sandbox";
import { generateNativeInvoicePdf } from "../src/lib/billing/native-invoice-pdf";
import { createEmptyCompanyProfile } from "../src/lib/company-profile/domain";
import type { ClientRecord } from "../src/lib/clients/domain";

const source: BillingSource = {
  quoteId: "11111111-1111-4111-8111-111111111111",
  commercialCaseId: "22222222-2222-4222-8222-222222222222",
  chantierId: "33333333-3333-4333-8333-333333333333",
  clientId: "44444444-4444-4444-8444-444444444444",
  clientName: "Menuiseries client",
  affairName: "Agencement boutique",
  quoteLabel: "DE-2026-48",
  contractHtCents: 100_000,
  contractTaxGroups: [{ ratePercent: 20, baseHtCents: 100_000 }],
};
const company = {
  ...createEmptyCompanyProfile(),
  name: "PAPOT AGENCEMENT",
  legalForm: "SARL",
  addressLine1: "7 rue des Testeurs",
  postalCode: "42190",
  city: "Charlieu",
  siret: "12345678901234",
  rcs: "Roanne 123456789",
  vatNumber: "FR00123456789",
  capital: "10 000 EUR",
  iban: "FR7612345678901234567890123",
  bic: "ABCDEFGH",
  phone: "04 00 00 00 00",
  email: "papot@example.test",
  bankName: "Banque de test",
  paymentMethods: "Virement bancaire",
};
const client = {
  id: source.clientId,
  pennylaneId: undefined,
  type: "ENTREPRISE" as const,
  companyName: "Client test SAS",
  firstName: "",
  lastName: "",
  addressLine1: "1 rue du Projet",
  addressLine2: "",
  postalCode: "69000",
  city: "Lyon",
  phone: "",
  email: "",
  siret: "12345678901234",
  vatNumber: "FR00123456789",
  paymentTerms: "30 jours",
  defaultVatRatePercent: 20,
  notes: "",
  contacts: [],
  isArchived: false,
  archivedAt: null,
  createdAt: "2026-11-20T07:00:00Z",
  createdByName: "Nadia",
  updatedAt: "2026-11-20T07:00:00Z",
  updatedByName: "Nadia",
} satisfies ClientRecord;
const empty = (): BillingPayload => ({ schemaVersion: 1, drafts: [] });
const makeDraft = (src = source) => {
  const draft = createBillingDraft(
    empty(),
    src,
    { requestId: crypto.randomUUID(), type: "STANDARD" },
    "Nadia",
    new Date("2026-11-19T09:00:00Z"),
  );
  return approveBillingDraft(
    { ...empty(), drafts: [draft] },
    draft.id,
    draft.updatedAt,
    "Nadia",
    new Date("2026-11-19T10:00:00Z"),
  );
};
const prepare = (draftId: string, expectedUpdatedAt: string): IssueNativeInvoiceInput => ({
  requestId: crypto.randomUUID(),
  draftId,
  expectedUpdatedAt,
  serviceOn: "2026-11-19",
  dueOn: "2026-12-20",
  operationCategory: "SERVICE",
  vatOnDebits: false,
  buyerPurchaseOrderNumber: "BC-008",
  latePenaltyRatePercent: 12,
});

describe("numérotation légale PAPOT sans liaison d'émission Pennylane", () => {
  it("numérote l'émission après validation, fige les identités et fournit un PDF", () => {
    const draft = makeDraft();
    const original = { ...empty(), drafts: [draft] };
    const input = prepare(draft.id, draft.updatedAt);
    const issued = issueNativeInvoice(
      original,
      input,
      company,
      client,
      "Lucien",
      new Date("2026-11-20T10:00:00Z"),
    );
    expect(issued.nativeInvoiceLedger?.lastOrdinal).toBe(1);
    const record = issued.nativeInvoiceLedger!.invoices[0];
    expect(record.number).toBe("PA-2026-000001");
    expect(record.status).toBe("ISSUED");
    expect(record.buyer.name).toBe("Client test SAS");
    expect(record.totalTtcCents).toBe(120_000);
    expect(original.nativeInvoiceLedger).toBeUndefined();
    const pdf = Buffer.from(generateNativeInvoicePdf(record)).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("PA-2026-000001");
    expect(pdf).toContain("TOTAL TTC");
    expect(pdf).toContain("Client test SAS");
    expect(pdf).toContain("1200,00 EUR");
    expect(pdf).not.toContain("PROVISOIRE - NON FACTURE");
    expect(pdf).toContain("/Logo Do");
    expect(pdf).toContain("NET À PAYER");
    expect(pdf).toContain(record.seller.iban);
    expect(pdf).toContain("Virement bancaire");
    expect(pdf).toContain("Échéance au : 20/12/2026");
    expect(pdf).not.toContain("Télécharger");
    expect(pdf).not.toContain("Partager");
    expect(pdf).toContain("CONDITIONS GÉNÉRALES DE VENTE");
    expect(pdf).toContain("Clause de réserve de propriété");
    expect(pdf).toContain("Page 2/2");

    const rowCount = 85;
    const many = {
      ...record,
      amountHtCents: record.amountHtCents * rowCount,
      vatCents: record.vatCents * rowCount,
      totalTtcCents: record.totalTtcCents * rowCount,
      taxGroups: record.taxGroups.map((entry) => ({
        ...entry,
        baseHtCents: entry.baseHtCents * rowCount,
        vatCents: entry.vatCents * rowCount,
      })),
      documentLines: Array.from({ length: rowCount }, (_, index) => ({
        ...record.documentLines[0],
        id: crypto.randomUUID(),
        description: "Ouvrage de test " + (index + 1) + "\nDésignation multiligne.",
      })),
    };
    const longPdf = generateNativeInvoicePdf(many, { testOnly: true });
    const longText = Buffer.from(longPdf).toString("latin1");
    expect(longText).toContain("Ouvrage de test 85");
    expect(longText.match(/DÉSIGNATION/g)!.length).toBeGreaterThan(1);
    expect(longText.match(/SPECIMEN - TEST - NON VALABLE/g)!.length).toBeGreaterThan(1);
    const retained = Buffer.from(
      generateNativeInvoicePdf({ ...record, retentionTtcCents: 6_000 }),
    ).toString("latin1");
    expect(retained).toContain("Retenue de garantie TTC");
    expect(retained).toContain("1140,00 EUR");
    const dir = process.env.PAPOT_PDF_ARTIFACT_DIR?.trim();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "facture-papot-apercu.pdf"),
        generateNativeInvoicePdf(record, { testOnly: true }),
      );
      writeFileSync(join(dir, "facture-papot-multipage.pdf"), longPdf);
    }
  });

  it("archive le règlement et la remise de l’éditeur partagé sans les remplacer par la fiche client", () => {
    const draft = {
      ...makeDraft(),
      directWithoutMarket: true as const,
      directEditorPaymentTerms: "45 jours fin de mois",
      directEditorDiscountCents: 800,
    };
    const record = issueNativeInvoice(
      { ...empty(), drafts: [draft] },
      prepare(draft.id, draft.updatedAt),
      company,
      client,
      "Lucien",
      new Date("2026-11-20T10:00:00Z"),
    ).nativeInvoiceLedger!.invoices[0];
    expect(client.paymentTerms).toBe("30 jours");
    expect(record.paymentTerms).toBe("45 jours fin de mois");
    expect(record.directEditorDiscountCents).toBe(800);
    expect(record.amountHtCents).toBe(draft.amountHtCents);
    const pdf = Buffer.from(generateNativeInvoicePdf(record)).toString("latin1");
    expect(pdf.match(/45 jours fin de mois/g)).toHaveLength(2);
    expect(pdf).toContain("Remise HT déjà déduite : 8,00 EUR");
  });

  it("reprend les mêmes conditions particulières sur la facture et dans les CGDV", () => {
    const draft = makeDraft();
    const customClient = { ...client, paymentTerms: "45 jours fin de mois" };
    const input = {
      ...prepare(draft.id, draft.updatedAt),
      dueOn: "2027-01-31",
      latePenaltyRatePercent: 12.5,
    };
    const record = issueNativeInvoice(
      { ...empty(), drafts: [draft] },
      input,
      company,
      customClient,
      "Lucien",
      new Date("2026-11-20T10:00:00Z"),
    ).nativeInvoiceLedger!.invoices[0];
    const render = (collectionFeeCents: number) =>
      Buffer.from(generateNativeInvoicePdf({ ...record, collectionFeeCents })).toString("latin1");
    const actual = render(4000);
    const annex = actual.split("CONDITIONS GÉNÉRALES DE VENTE")[1]!;
    const front = actual.split("CONDITIONS GÉNÉRALES DE VENTE")[0]!;
    for (const text of [
      "45 jours fin de mois",
      "Échéance au : 31/01/2027",
      "taux annuel 12,5 %",
      "Indemnité forfaitaire de recouvrement : 40,00 EUR",
    ]) {
      expect(front).toContain(text);
      expect(annex).toContain(text);
    }
    expect(annex).not.toContain("1,5 fois le taux");
    expect(annex).not.toContain("sous 30 jours après leur réception");
    expect(render(0)).not.toContain("Indemnité forfaitaire de recouvrement");
    const dir = process.env.PAPOT_PDF_ARTIFACT_DIR?.trim();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "facture-papot-cgdv-alignees.pdf"),
        generateNativeInvoicePdf(record, { testOnly: true }),
      );
    }
  });

  it.each([
    ["30 jours", "2026-11-19", "2026-11-19T10:00:00Z", "2026-12-19", "19/12/2026"],
    ["45 jours fin de mois", "2026-11-19", "2026-11-20T10:00:00Z", "2027-01-14", "14/01/2027"],
  ])(
    "fige le taux BCE lors de l’émission, sans modifier le délai %s",
    (terms, service, issue, due, frenchDue) => {
      const draft = makeDraft();
      const original = { ...empty(), drafts: [draft] };
      const record = issueNativeInvoice(
        original,
        {
          ...prepare(draft.id, draft.updatedAt),
          serviceOn: service,
          dueOn: due,
          latePenaltyRatePercent: "BCE_PLUS_10",
        },
        company,
        { ...client, paymentTerms: terms },
        "Lucien",
        new Date(issue),
      ).nativeInvoiceLedger!.invoices[0];
      expect(record.latePenaltyRatePercent).toBe(12.4);
      expect(record.latePenaltyBasis).toBe("BCE_PLUS_10");
      expect(record.collectionFeeCents).toBe(4000);
      expect(record.dueOn).toBe(due);
      const pdf = generateNativeInvoicePdf(record, { testOnly: true });
      const pdfText = Buffer.from(pdf).toString("latin1");
      const annexStart = pdfText.indexOf("CONDITIONS GÉNÉRALES DE VENTE");
      expect(annexStart).toBeGreaterThan(0);
      for (const part of [pdfText.slice(0, annexStart), pdfText.slice(annexStart)]) {
        const page = [...part.matchAll(/\((.*)\) Tj ET/g)].map((match) => match[1]).join(" ");
        expect(page).toContain(terms);
        expect(page).toContain(frenchDue);
        expect(page).toContain("majoré de 10 points");
        expect(page).toContain("12,40 %");
        expect(page).toContain("40,00 EUR");
      }
      const dir = process.env.PAPOT_PDF_ARTIFACT_DIR?.trim();
      if (dir) {
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, "facture-taux-bce-" + due + ".pdf"), pdf);
      }
    },
  );

  it("n'impose ni un taux non vérifié ni la règle B2B à un autre profil", () => {
    const draft = makeDraft();
    const original = { ...empty(), drafts: [draft] };
    const input = {
      ...prepare(draft.id, draft.updatedAt),
      latePenaltyRatePercent: "BCE_PLUS_10",
    } as const;
    const individual = {
      ...client,
      type: "PARTICULIER" as const,
      lastName: "Client test",
      paymentTerms: "À réception",
    };
    for (const other of [individual, { ...client, type: "COLLECTIVITE" as const }]) {
      expect(() =>
        issueNativeInvoice(
          original,
          input,
          company,
          other,
          "Lucien",
          new Date("2026-11-20T10:00:00Z"),
        ),
      ).toThrow("BILLING_NATIVE_BCE_RATE_REQUIRES_PRIVATE_B2B");
    }
    expect(() =>
      issueNativeInvoice(
        original,
        { ...input, dueOn: "2027-02-01" },
        company,
        client,
        "Lucien",
        new Date("2027-01-01T10:00:00Z"),
      ),
    ).toThrow("BILLING_NATIVE_BCE_RATE_NOT_AVAILABLE");
    const existingFlow = issueNativeInvoice(
      original,
      { ...input, latePenaltyRatePercent: 12 },
      company,
      individual,
      "Lucien",
      new Date("2026-11-20T10:00:00Z"),
    ).nativeInvoiceLedger!.invoices[0];
    expect(existingFlow.latePenaltyBasis).toBeUndefined();
    expect(existingFlow.paymentTerms).toBe("À réception");
    expect(existingFlow.collectionFeeCents).toBe(0);
  });

  it("fige l'avancement cumulé d'une situation et affiche le montant propre à la période", () => {
    const lineId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const market = {
      ...source,
      lines: [
        {
          lineId,
          description: "Claustra test",
          amountHtCents: 100000,
          vatRatePercent: 20,
          quantity: 1,
          unit: "ens",
        },
      ],
    };
    let payload = empty();
    function issueProgress(
      progress:
        | { cumulativePercent: number }
        | { linePercentages: { lineId: string; percent: number }[] },
    ) {
      const draft = createBillingDraft(
        payload,
        market,
        { requestId: crypto.randomUUID(), type: "PROGRESS", ...progress },
        "Nadia",
        new Date("2026-11-19T09:00:00Z"),
      );
      const drafts = [...payload.drafts, draft];
      const approved = approveBillingDraft(
        { ...payload, drafts },
        draft.id,
        draft.updatedAt,
        "Nadia",
        new Date("2026-11-19T10:00:00Z"),
      );
      payload = issueNativeInvoice(
        { ...payload, drafts: [...payload.drafts, approved] },
        prepare(approved.id, approved.updatedAt),
        company,
        client,
        "Nadia",
        new Date("2026-11-20T12:00:00Z"),
      );
      return payload.nativeInvoiceLedger!.invoices.at(-1)!;
    }
    const first = issueProgress({ cumulativePercent: 25 });
    expect(first.cumulativeProgressPercent).toBe(25);
    expect(first.amountHtCents).toBe(25000);
    const second = issueProgress({ linePercentages: [{ lineId, percent: 70 }] });
    expect(second.cumulativeProgressPercent).toBeUndefined();
    expect(
      second.documentLines.find((line) => line.origin === "QUOTE")?.cumulativeProgressPercent,
    ).toBe(70);
    expect(second.amountHtCents).toBe(45000);
    expect(
      second.documentLines.find((line) => line.origin === "QUOTE")?.progressDisplay,
    ).toMatchObject({
      plannedQuantity: 1,
      plannedUnit: "ens",
      billedHtPercent: 45,
      equivalentBilledQuantity: 0.45,
      contractUnitPriceCents: 100000,
    });
    expect(second.marketDisplay).toMatchObject({
      situationNumber: 2,
      contractHtCents: 100000,
      previouslyBilledHtCents: 25000,
      remainingHtCents: 30000,
    });
    const pdf = Buffer.from(generateNativeInvoicePdf(second)).toString("latin1");
    expect(pdf).toContain("Avancement cumulé : 70 %");
    expect(pdf).toContain("Situation du jour HT");
    expect(pdf).toContain("CONDITIONS GÉNÉRALES DE VENTE");
    expect(pdf).toContain("450,00 EUR");
    expect(pdf).toContain("QTÉ PRÉVUE");
    expect(pdf).toContain("QTÉ FACT.");
    expect(pdf).toContain("45 %");
    expect(pdf).toContain("0,45 ens");
    expect(pdf).toContain("1000,00 EUR");
    expect(pdf).toContain("Reste à facturer HT");
    const dir = process.env.PAPOT_PDF_ARTIFACT_DIR?.trim();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "situation-papot-apercu.pdf"),
        generateNativeInvoicePdf(second, { testOnly: true }),
      );
    }
  });

  it("n’expose les éléments internes ni dans le registre officiel ni dans le PDF", () => {
    const draft = createDirectBillingDraft(
      source,
      {
        requestId: crypto.randomUUID(),
        documentLines: [
          {
            id: crypto.randomUUID(),
            origin: "FREE",
            sourceLineId: null,
            description: "Meuble accueil",
            quantity: 2,
            unit: "u",
            unitPriceCents: 12500,
            vatRatePercent: 20,
            workElements: [
              {
                id: crypto.randomUUID(),
                description: "Panneaux information interne",
                quantity: 1,
                unitPriceCents: 12500,
              },
            ],
          },
        ],
      },
      "Nadia",
      new Date("2026-11-19T09:00:00Z"),
    );
    const prepared = { ...empty(), drafts: [draft] };
    const approved = approveBillingDraft(
      prepared,
      draft.id,
      draft.updatedAt,
      "Nadia",
      new Date("2026-11-19T10:00:00Z"),
    );
    const result = issueNativeInvoice(
      { ...prepared, drafts: [approved] },
      prepare(approved.id, approved.updatedAt),
      company,
      client,
      "Nadia",
      new Date("2026-11-20T10:00:00Z"),
    );
    const [invoice] = result.nativeInvoiceLedger!.invoices;
    expect(invoice.documentLines).toHaveLength(1);
    expect(invoice.documentLines[0]).not.toHaveProperty("workElements");
    expect(JSON.stringify(invoice)).not.toContain("Panneaux information interne");
    const pdf = Buffer.from(generateNativeInvoicePdf(invoice)).toString("latin1");
    expect(pdf).toContain("Meuble accueil");
    expect(pdf).not.toContain("Panneaux information interne");
  });

  it("numérote aussi un devis retenu sans chantier sans utiliser une autre série", () => {
    const quoteOnly = makeDraft({
      ...source,
      chantierId: null,
      quoteId: "77777777-7777-4777-8777-777777777777",
    });
    const generated = issueNativeInvoice(
      { ...empty(), drafts: [quoteOnly] },
      prepare(quoteOnly.id, quoteOnly.updatedAt),
      company,
      client,
      "Lucien",
      new Date("2026-11-20T11:00:00Z"),
    );
    const record = generated.nativeInvoiceLedger!.invoices[0];
    expect(record.chantierId).toBeNull();
    expect(record.sourceQuoteId).toBe("77777777-7777-4777-8777-777777777777");
    expect(record.number).toBe("PA-2026-000001");
  });

  it("le même identifiant de demande n'attribue pas un second numéro", () => {
    const draft = makeDraft();
    const input = prepare(draft.id, draft.updatedAt);
    const one = issueNativeInvoice(
      { ...empty(), drafts: [draft] },
      input,
      company,
      client,
      "Nadia",
      new Date("2026-11-20T10:00:00Z"),
    );
    const replay = issueNativeInvoice(
      one,
      input,
      company,
      client,
      "Nadia",
      new Date("2026-11-20T10:00:05Z"),
    );
    expect(replay).toBe(one);
    expect(replay.nativeInvoiceLedger?.invoices).toHaveLength(1);
    expect(() =>
      issueNativeInvoice(
        one,
        { ...input, requestId: crypto.randomUUID() },
        company,
        client,
        "Lucien",
        new Date("2026-11-20T10:00:10Z"),
      ),
    ).toThrow("BILLING_NATIVE_ALREADY_ISSUED");
  });

  it("conserve une suite croissante entre deux années, sans réinitialisation", () => {
    const a = makeDraft();
    const b = makeDraft({
      ...source,
      quoteId: "55555555-5555-4555-8555-555555555555",
      chantierId: "66666666-6666-4666-8666-666666666666",
    });
    const p = { ...empty(), drafts: [a, b] };
    const first = issueNativeInvoice(
      p,
      { ...prepare(a.id, a.updatedAt), dueOn: "2027-01-30" },
      company,
      client,
      "Nadia",
      new Date("2026-12-31T12:00:00Z"),
    );
    const second = issueNativeInvoice(
      first,
      { ...prepare(b.id, b.updatedAt), serviceOn: "2026-12-31", dueOn: "2027-02-01" },
      company,
      client,
      "Nadia",
      new Date("2027-01-01T12:00:00Z"),
    );
    expect(second.nativeInvoiceLedger?.invoices.map((item) => item.number)).toEqual([
      "PA-2026-000001",
      "PA-2027-000002",
    ]);
    expect(second.nativeInvoiceLedger?.lastOrdinal).toBe(2);
  });

  it("reprend le format historique validé sans toucher au mode TEST et traverse janvier sans remise à zéro", () => {
    const a = makeDraft();
    const b = makeDraft({
      ...source,
      quoteId: "55555555-5555-4555-8555-555555555555",
      chantierId: "66666666-6666-4666-8666-666666666666",
    });
    const inputA = { ...prepare(a.id, a.updatedAt), dueOn: "2027-01-30" };
    const inputB = { ...prepare(b.id, b.updatedAt), dueOn: "2027-01-30" };
    const cutover = {
      numbering: {
        format: FAC_NATIVE_INVOICE_FORMAT,
        firstCounter: 12266,
        lastExternalIssuedOn: "2026-12-30",
      },
      expectedNumbering: null,
      expectedFirstNumber: "FAC20261212266",
      confirmed: true as const,
    };
    const p = parseBillingPayload(
      configureNativeInvoiceNumbering({ ...empty(), drafts: [a, b] }, cutover, "2026-12-31"),
    );
    const dec = new Date("2026-12-31T22:59:59Z");
    const jan = new Date("2026-12-31T23:00:00Z");
    const test = simulateBillingTestInvoice(p, inputA, company, client, "Nadia", dec);
    expect(test.nativeInvoiceLedger).toEqual(p.nativeInvoiceLedger);
    expect(test.testSandbox?.invoiceLedger.invoices[0]?.number).toBe("PA-2026-000001");
    expect(() =>
      issueNativeInvoice(p, inputA, company, client, "Nadia", new Date("2026-12-29T10:00:00Z")),
    ).toThrow("BILLING_NATIVE_DATE_BACKWARDS");
    const first = issueNativeInvoice(test, inputA, company, client, "Nadia", dec);
    const second = issueNativeInvoice(first, inputB, company, client, "Nadia", jan);
    const ledger = second.nativeInvoiceLedger!;
    expect(ledger.lastOrdinal).toBe(2);
    expect(ledger.invoices.map((i) => i.number)).toEqual(["FAC20261212266", "FAC20270112267"]);
    expect(Buffer.from(generateNativeInvoicePdf(ledger.invoices[0])).toString("latin1")).toContain(
      "FAC20261212266",
    );
    expect(() => assertNativeInvoiceSequence(ledger)).not.toThrow();
    expect(() =>
      assertNativeInvoiceSequence({
        ...ledger,
        numbering: { ...cutover.numbering, firstCounter: 12267 },
      }),
    ).toThrow("BILLING_NATIVE_SEQUENCE_CORRUPT");
    expect(() => configureNativeInvoiceNumbering(second, cutover, "2027-01-01")).toThrow(
      "BILLING_NATIVE_NUMBERING_LOCKED",
    );
    expect(issueNativeInvoice(second, inputA, company, client, "Nadia", jan)).toEqual(second);
    const withCredit = issueNativeCreditNote(
      second,
      {
        requestId: crypto.randomUUID(),
        originalInvoiceId: ledger.invoices[0].id,
        mode: "FULL",
        reason: "Annulation pour test",
        amounts: ledger.invoices[0].taxGroups.map(({ ratePercent, baseHtCents }) => ({
          ratePercent,
          baseHtCents,
        })),
      },
      "Nadia",
      jan,
    );
    expect(withCredit.nativeCreditNoteLedger?.creditNotes[0]).toMatchObject({
      number: "AV-2027-000001",
      originalInvoiceNumber: "FAC20261212266",
    });
  });

  it("bloque brouillon non approuvé, identité vendeur incomplète et antédate", () => {
    const approved = makeDraft();
    const input = prepare(approved.id, approved.updatedAt);
    expect(() =>
      issueNativeInvoice(
        { ...empty(), drafts: [{ ...approved, status: "DRAFT" }] },
        input,
        company,
        client,
        "Lucien",
        new Date("2026-11-20T10:00:00Z"),
      ),
    ).toThrow("BILLING_NATIVE_APPROVAL_REQUIRED");
    expect(() =>
      issueNativeInvoice(
        { ...empty(), drafts: [approved] },
        input,
        { ...company, siret: "" },
        client,
        "Lucien",
        new Date("2026-11-20T10:00:00Z"),
      ),
    ).toThrow("BILLING_NATIVE_SELLER_PROFILE_INCOMPLETE");
    expect(() =>
      issueNativeInvoice(
        { ...empty(), drafts: [approved] },
        { ...input, serviceOn: "2026-11-25" },
        company,
        client,
        "Lucien",
        new Date("2026-11-20T10:00:00Z"),
      ),
    ).toThrow("BILLING_NATIVE_DATES_INVALID");
  });

  it("refuse les trous de numérotation et les doubles références avant une nouvelle émission", () => {
    const draft = makeDraft();
    const saved = issueNativeInvoice(
      { ...empty(), drafts: [draft] },
      prepare(draft.id, draft.updatedAt),
      company,
      client,
      "Lucien",
      new Date("2026-11-20T10:00:00Z"),
    );
    const state = saved.nativeInvoiceLedger!;
    expect(() => assertNativeInvoiceSequence(state)).not.toThrow();
    for (const corrupt of [
      { ...state, lastOrdinal: 10 },
      { ...state, invoices: [{ ...state.invoices[0], number: "PA-2026-000003" }] },
      { ...state, invoices: [state.invoices[0], state.invoices[0]], lastOrdinal: 2 },
    ]) {
      expect(() => assertNativeInvoiceSequence(corrupt)).toThrow("BILLING_NATIVE_SEQUENCE_CORRUPT");
      expect(() =>
        issueNativeInvoice(
          { ...saved, nativeInvoiceLedger: corrupt },
          prepare(draft.id, draft.updatedAt),
          company,
          client,
          "Lucien",
          new Date("2026-11-20T11:00:00Z"),
        ),
      ).toThrow("BILLING_NATIVE_SEQUENCE_CORRUPT");
    }
  });

  it("garde les compteurs vides avant la première émission", () => {
    expect(emptyNativeInvoiceLedger()).toEqual({ lastOrdinal: 0, invoices: [] });
  });
});

describe("présentation commune des trois factures", () => {
  it("fige le pourcentage réel de l’acompte et le reste HT/TTC, sans remapper ses montants", () => {
    const market = {
      ...source,
      contractHtCents: 2_312_551,
      contractTaxGroups: [{ ratePercent: 20, baseHtCents: 2_312_551 }],
    };
    const draft = createBillingDraft(
      empty(),
      market,
      {
        requestId: crypto.randomUUID(),
        type: "DEPOSIT",
        cumulativePercent: 30,
      },
      "Nadia",
      new Date("2026-11-19T09:00:00Z"),
    );
    const approved = approveBillingDraft(
      { ...empty(), drafts: [draft] },
      draft.id,
      draft.updatedAt,
      "Nadia",
      new Date("2026-11-19T10:00:00Z"),
    );
    const profile = { ...company, pdfTypography: { family: "serif" as const, lineSizePt: 11 } };
    const record = issueNativeInvoice(
      { ...empty(), drafts: [approved] },
      prepare(approved.id, approved.updatedAt),
      profile,
      client,
      "Nadia",
      new Date("2026-11-20T12:00:00Z"),
    ).nativeInvoiceLedger!.invoices[0]!;
    expect(record.totalTtcCents).toBe(832518);
    expect(record.marketDisplay).toMatchObject({
      depositPercent: 30,
      depositPercentBasis: "TTC",
      contractTtcCents: 2775061,
      remainingTtcCents: 1942543,
      remainingHtCents: 1618786,
    });
    profile.pdfTypography.lineSizePt = 9;
    expect(record.pdfTypography).toEqual({ family: "serif", lineSizePt: 11 });
    const pdf = Buffer.from(generateNativeInvoicePdf(record, { testOnly: true }));
    const text = pdf.toString("latin1");
    expect(text).toContain("Facture d'acompte");
    expect(text).toContain("Acompte sur devis DE-2026-48");
    expect(text).toContain("30 %");
    expect(text).toContain("27750,61 EUR TTC");
    expect(text).toContain("19425,43 EUR");
    expect(text).not.toContain("QTÉ FACT.");
    expect(text).toContain("/BaseFont /Times-Roman");
    expect(text).toContain("/F1 11 Tf");
    const dir = process.env.PAPOT_PDF_ARTIFACT_DIR?.trim();
    if (dir) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "acompte-papot-apercu.pdf"),
        generateNativeInvoicePdf(record, {
          testOnly: true,
          typography: { family: "sans", lineSizePt: 10 },
        }),
      );
    }
  });

  it("ne donne pas de reste client si un dossier précédent n’est pas confirmé comme émis", () => {
    const previous = createBillingDraft(
      empty(),
      source,
      {
        requestId: crypto.randomUUID(),
        type: "DEPOSIT",
        cumulativePercent: 10,
      },
      "Nadia",
      new Date("2026-11-19T08:00:00Z"),
    );
    const pending = { ...empty(), drafts: [previous] };
    const draft = createBillingDraft(
      pending,
      source,
      {
        requestId: crypto.randomUUID(),
        type: "DEPOSIT",
        amountHtCents: 24000,
      },
      "Nadia",
      new Date("2026-11-19T09:00:00Z"),
    );
    const approved = approveBillingDraft(
      { ...pending, drafts: [...pending.drafts, draft] },
      draft.id,
      draft.updatedAt,
      "Nadia",
      new Date("2026-11-19T10:00:00Z"),
    );
    const record = issueNativeInvoice(
      { ...pending, drafts: [...pending.drafts, approved] },
      prepare(approved.id, approved.updatedAt),
      company,
      client,
      "Nadia",
      new Date("2026-11-20T12:00:00Z"),
    ).nativeInvoiceLedger!.invoices[0]!;
    expect(record.marketDisplay).toEqual({ contractHtCents: 100000, contractTtcCents: 120000 });
    const pdf = Buffer.from(generateNativeInvoicePdf(record)).toString("latin1");
    expect(pdf).not.toContain("Reste à facturer");
    expect(pdf).not.toContain("du montant du marché");
  });
});
