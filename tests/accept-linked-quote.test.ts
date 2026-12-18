import { beforeEach, describe, expect, it } from "vitest";
import { prepareLinkedQuoteAcceptance } from "@/lib/chantiers/accept-linked-quote";
import { commercialCaseSchema, type CommercialDocument } from "@/lib/commercial/domain";
import { chantierRecordSchema } from "@/lib/chantiers/domain";
import type { NativeQuoteRecord } from "@/lib/quotes/store";

const id = (n: number) => `12345678-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = "2026-12-18T12:00:00.000Z";
const who = "Test";
const sha256 = "a".repeat(64);
const official: CommercialDocument = {
  id: id(7),
  category: "QUOTE",
  fileName: "D-2026-0001.pdf",
  contentType: "application/pdf",
  sizeBytes: 1200,
  sha256,
  storagePath: "Commercial/2026/Source/Devis/D-2026-0001.pdf",
  versionLabel: "V2",
  variantLabel: "Base",
  isCurrent: true,
  isSignedQuote: false,
  uploadedAt: at,
  uploadedByName: who,
};
const signed: CommercialDocument = {
  ...official,
  id: id(8),
  storagePath: "Commercial/2026/Source/Devis/signed.pdf",
  isCurrent: false,
  isSignedQuote: true,
  signedQuoteId: id(9),
};
function affair(n: number) {
  return commercialCaseSchema.parse({
    id: id(n),
    name: `Affaire ${n}`,
    clientId: id(1),
    clientName: "Client",
    siteLabel: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    description: null,
    nextAction: null,
    status: n === 3 ? "CONFIRMED" : "SENT",
    reviewDate: null,
    expectedConfirmationDate: null,
    plannedInstallDate: null,
    confirmedAt: null,
    closedAt: null,
    closingReason: null,
    documents: n === 2 ? [official, signed] : [],
    createdAt: at,
    createdByName: who,
    updatedAt: at,
    updatedByName: who,
    history: [],
  });
}
function chantier(n: number, commercialCaseId: string | null) {
  return chantierRecordSchema.parse({
    id: id(n),
    sourceCommercialCaseId: commercialCaseId,
    clientId: id(1),
    sourceEntryId: null,
    name: `Chantier ${n}`,
    clientName: "Client",
    companyName: null,
    siteLabel: null,
    number: null,
    reference: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    description: null,
    nextAction: null,
    status: "ACTIVE",
    plannedInstallDate: null,
    launchYear: 2026,
    launchDocuments: {
      quote: "MISSING_DECLARED",
      signedQuote: "MISSING_DECLARED",
      costing: "MISSING_DECLARED",
    },
    plannedHours: { be: 1, workshop: 2, install: 3 },
    actualHours: { be: 0, workshop: 0, install: 0 },
    signedQuoteReminder: false,
    launchedAt: at,
    launchedByName: who,
    completedAt: null,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
    updatedByName: who,
    history: [],
    externalQuoteRefs: [{ quoteId: id(9), commercialCaseId: id(2) }],
  });
}
function makeQuote(): NativeQuoteRecord {
  return {
    id: id(9),
    commercialCaseId: id(2),
    variantName: "Base",
    version: 2,
    status: "SENT",
    quoteKind: "STANDARD",
    sentAt: at,
    followUpDate: null,
    internalNotes: "note",
    pricingConfig: { adjustments: [], options: [] },
    workSchedule: { startDate: null, duration: "", endDate: null },
    taxConfig: { defaultRatePercent: 20, lineOverrides: [] },
    finalPdf: {
      quoteNumber: "D-2026-0001",
      variantName: "Base",
      version: 2,
      commercialDocumentId: official.id,
      storagePath: official.storagePath,
      fileName: official.fileName,
      sha256,
      sizeBytes: 1200,
      archivedAt: at,
      archivedByName: who,
    },
    model: {
      id: id(9),
      clientId: id(1),
      subject: "Complément",
      issueDate: "2026-12-18",
      validityDays: 60,
      paymentTerms: "30 jours",
      items: [],
    },
    createdAt: at,
    createdByName: who,
    updatedAt: at,
    updatedByName: who,
  };
}

describe("recording acceptance on a linked chantier", () => {
  let input: Parameters<typeof prepareLinkedQuoteAcceptance>[0];
  beforeEach(() => {
    input = {
      chantierId: id(4),
      quoteId: id(9),
      expectedUpdatedAt: at,
      actorName: who,
      now: new Date("2026-12-18T13:00:00.000Z"),
      chantiers: { schemaVersion: 1, chantiers: [chantier(4, id(3)), chantier(5, null)] },
      commercial: { schemaVersion: 2, cases: [affair(2), affair(3)] },
      quotes: { schemaVersion: 1, quotes: [makeQuote()] },
      billing: { schemaVersion: 1, drafts: [] },
      provisionalCaseIds: [],
    };
  });

  it("transfers one native quote and exact documents, retaining provenance and leaving amounts/hours alone", () => {
    input.commercial.cases[0].forecastQuoteIds = [id(9), id(12)];
    const original = input.quotes.quotes[0];
    const archivedVersion = {
      ...original,
      id: id(11),
      status: "SUPERSEDED" as const,
      model: { ...original.model, id: id(11) },
      version: 1,
      finalPdf: null,
    };
    const otherQuote = {
      ...original,
      id: id(12),
      status: "DRAFT" as const,
      model: { ...original.model, id: id(12) },
      variantName: "Variante A",
      version: 1,
      finalPdf: null,
    };
    input.quotes.quotes.push(archivedVersion, otherQuote);
    const out = prepareLinkedQuoteAcceptance(input);
    out.applyStoragePaths(
      new Map([
        [id(7), "Chantier/official.pdf"],
        [id(8), "Chantier/signed.pdf"],
      ]),
    );
    expect(out.quotes.quotes).toHaveLength(3);
    expect(out.quotes.quotes[0]).toMatchObject({
      id: original.id,
      status: "ACCEPTED",
      commercialCaseId: id(3),
      transferredFromCommercialCaseId: id(2),
      finalPdf: { ...original.finalPdf, storagePath: "Chantier/official.pdf" },
      model: original.model,
    });
    expect(out.quotes.quotes[1]).toEqual(archivedVersion);
    expect(out.commercial.cases[0]).toMatchObject({
      documents: [],
      retainedQuoteIds: [],
      forecastQuoteIds: [id(12)],
    });
    expect(out.destination.retainedQuoteIds).toEqual([id(9)]);
    expect(out.destination.documents).toEqual([
      { ...official, previousCommercialCaseId: id(2), storagePath: "Chantier/official.pdf" },
      { ...signed, previousCommercialCaseId: id(2), storagePath: "Chantier/signed.pdf" },
    ]);
    expect(out.chantiers.chantiers.flatMap((item) => item.externalQuoteRefs ?? [])).toEqual([]);
    expect(out.target.plannedHours).toEqual(input.chantiers.chantiers[0].plannedHours);
    expect(out.target.launchDocuments.signedQuote).toBe("PRESENT");
    expect(out.target.signedQuoteReminder).toBe(false);
    expect(input.quotes.quotes[0]).toEqual(original);
  });

  it("closes a bare source affair after transferring its only live quote without deleting the record", () => {
    input.commercial.cases[0].forecastQuoteIds = [id(9)];
    const out = prepareLinkedQuoteAcceptance(input);
    expect(out.sourceArchived).toBe(true);
    expect(out.source).toMatchObject({
      id: id(2),
      status: "ABANDONED",
      closingReason: expect.stringContaining("D-2026-0001"),
      closedAt: "2026-12-18T13:00:00.000Z",
      forecastQuoteIds: [],
      provisionHours: { be: 0, workshop: 0, install: 0 },
      history: expect.arrayContaining([expect.objectContaining({ type: "CLOSED" })]),
    });
    expect(out.destination.status).toBe("CONFIRMED");
    expect(input.commercial.cases[0].status).toBe("SENT");
  });

  it("keeps the original affair with independent signed documents", () => {
    input.commercial.cases[0].documents.push({
      ...signed,
      id: id(20),
      storagePath: "Commercial/2026/Source/Devis/other-signed.pdf",
      signedQuoteId: undefined,
      legacySignedQuote: true,
    });
    const out = prepareLinkedQuoteAcceptance(input);
    expect(out.sourceArchived).toBe(false);
    expect(out.source.status).toBe("SENT");
    expect(out.source.documents).toHaveLength(1);
  });

  it("keeps the original affair when it has its own existing active chantier", () => {
    input.chantiers.chantiers.push(chantier(6, id(2)));
    const out = prepareLinkedQuoteAcceptance(input);
    expect(out.sourceArchived).toBe(false);
    expect(out.source.status).toBe("SENT");
  });

  it("allows explicit acceptance without falsely marking a signed PDF present", () => {
    input.commercial.cases[0].documents = [official];
    const out = prepareLinkedQuoteAcceptance(input);
    expect(out.quotes.quotes[0].status).toBe("ACCEPTED");
    expect(out.target.launchDocuments.signedQuote).toBe("MISSING_DECLARED");
    expect(out.target.signedQuoteReminder).toBe(true);
  });

  it("can establish the backing affair of the same direct chantier without creating a chantier or quote", () => {
    input.chantierId = id(5);
    const out = prepareLinkedQuoteAcceptance(input);
    expect(out.destination.id).toBe(id(5));
    expect(out.destination.retainedQuoteIds).toEqual([id(9)]);
    expect(out.target.sourceCommercialCaseId).toBe(id(5));
    expect(out.chantiers.chantiers).toHaveLength(2);
    expect(out.quotes.quotes).toHaveLength(1);
  });

  it.each([
    [
      (i: typeof input) => {
        i.chantiers.chantiers[0].externalQuoteRefs = [];
      },
      "LINK_REQUIRED",
    ],
    [
      (i: typeof input) => {
        i.chantiers.chantiers[0].status = "ARCHIVED";
      },
      "READ_ONLY",
    ],
    [
      (i: typeof input) => {
        i.commercial.cases[1].clientId = id(99);
      },
      "CLIENT_OR_AFFAIR_INVALID",
    ],
    [
      (i: typeof input) => {
        i.commercial.cases[0].retainedQuoteIds = [id(9)];
      },
      "ALREADY_RETAINED",
    ],
    [
      (i: typeof input) => {
        i.commercial.cases[0].lostQuoteIds = [id(9)];
      },
      "LOST",
    ],
    [
      (i: typeof input) => {
        i.quotes.quotes[0].status = "ACCEPTED";
      },
      "ALREADY_ACCEPTED",
    ],
    [
      (i: typeof input) => {
        i.quotes.quotes[0].status = "DRAFT";
        i.quotes.quotes[0].finalPdf = null;
      },
      "NOT_FINAL",
    ],
    [
      (i: typeof input) => {
        i.commercial.cases[0].documents = [signed];
      },
      "DOCUMENT_MISMATCH",
    ],
    [
      (i: typeof input) => {
        i.provisionalCaseIds = [id(2)];
      },
      "COMMITTED",
    ],
    [
      (i: typeof input) => {
        i.billing.manualMarkets = [{ chantierId: id(4) } as never];
      },
      "BILLING_CONFLICT",
    ],
    [
      (i: typeof input) => {
        i.billing.drafts = [{ quoteId: id(9) } as never];
      },
      "BILLING_CONFLICT",
    ],
  ])("rejects unsafe mutation %#", (mutate, error) => {
    mutate(input);
    expect(() => prepareLinkedQuoteAcceptance(input)).toThrow(`CHANTIER_LINKED_QUOTE_${error}`);
  });

  it("rejects a stale quote revision", () => {
    input.expectedUpdatedAt = "2026-12-18T00:00:00.000Z";
    expect(() => prepareLinkedQuoteAcceptance(input)).toThrow("QUOTE_VERSION_CONFLICT");
  });
});
