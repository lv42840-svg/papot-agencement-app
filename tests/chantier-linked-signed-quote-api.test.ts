import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ChantierRecord, ChantiersPayload } from "@/lib/chantiers/domain";
import type {
  CommercialCase,
  CommercialDocument,
  CommercialPayload,
} from "@/lib/commercial/domain";
import type { NativeQuoteRecord, NativeQuotesPayload } from "@/lib/quotes/store";
import type { CommercialMutationTransform } from "@/lib/commercial/repository";
import type { ChantiersMutationTransform } from "@/lib/chantiers/repository";
import type { uploadCommercialDocuments } from "@/lib/commercial/document-storage";
import { POST } from "@/app/api/desktop/commercial/[caseId]/documents/route";

const mock = vi.hoisted(() => ({
  forbidden: null as string | null,
  removeLinkDuringUpload: false,
  commercial: null as unknown as CommercialPayload,
  chantiers: null as unknown as ChantiersPayload,
  quotes: null as unknown as NativeQuotesPayload,
  authorize: vi.fn(),
  commercialWrite: vi.fn(),
  chantierLock: vi.fn(),
  upload: vi.fn<typeof uploadCommercialDocuments>(),
  cleanup: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/request-context", () => ({
  requireModuleRequestContext: mock.authorize,
  desktopRequestErrorStatus: (code: string) => (code === "MODULE_FORBIDDEN" ? 403 : null),
}));
vi.mock("@/lib/chantiers/folder-lifecycle", () => ({
  chantierStorageFolder: (site: ChantierRecord) =>
    `Chantier/${site.launchYear}/${site.number} - ${site.name}`,
}));
vi.mock("@/lib/auth/permissions", () => ({ hasEffectiveSpecialPermission: async () => true }));
vi.mock("@/lib/clients/create-repository", () => ({ createClientsRepository: async () => ({}) }));
vi.mock("@/lib/commercial/client-integration", () => ({
  listCanonicalCommercialClients: async () => [],
  hydrateCommercialPayloadWithCanonicalClients: (payload: CommercialPayload) => payload,
}));
vi.mock("@/lib/commercial/create-repository", () => ({
  createCommercialRepository: () => ({
    load: async () => mock.commercial,
    mutate: mock.commercialWrite,
  }),
}));
vi.mock("@/lib/chantiers/create-repository", () => ({
  createChantiersRepository: () => ({
    load: async () => mock.chantiers,
    mutate: mock.chantierLock,
  }),
}));
vi.mock("@/lib/quotes/create-repository", () => ({
  createQuotesRepository: () => ({ load: async () => mock.quotes }),
}));
vi.mock("@/lib/server-db/business-transaction", () => ({
  withBusinessTransaction: async (run: () => Promise<unknown>) => run(),
}));
vi.mock("@/lib/commercial/document-file-runtime", () => ({
  createCommercialDocumentTransport: async () => ({}),
}));
vi.mock("@/lib/commercial/document-storage", () => ({
  uploadCommercialDocuments: mock.upload,
  cleanupCommercialDocuments: mock.cleanup,
}));

const sourceId = "11111111-1111-4111-8111-111111111111";
const quoteId = "22222222-2222-4222-8222-222222222222";
const targetId = "33333333-3333-4333-8333-333333333333";
const sourceChantierId = "44444444-4444-4444-8444-444444444444";
const clientId = "55555555-5555-4555-8555-555555555555";
const existingDocumentId = "66666666-6666-4666-8666-666666666666";
const uploadedId = "77777777-7777-4777-8777-777777777777";
const now = "2026-12-18T12:00:00.000Z";
const originalDocument = {
  id: existingDocumentId,
  isCurrent: true,
  category: "QUOTE",
} as CommercialDocument;

function sourceCase(): CommercialCase {
  return {
    id: sourceId,
    clientId,
    clientName: "Client test",
    name: "Affaire de référence",
    createdAt: now,
    updatedAt: now,
    createdByName: "Test",
    updatedByName: "Test",
    status: "SENT",
    retainedQuoteIds: [],
    documents: [originalDocument],
    history: [],
  } as unknown as CommercialCase;
}

function sourceChantier(status: ChantierRecord["status"] = "ACTIVE"): ChantierRecord {
  return {
    id: sourceChantierId,
    number: "2026-001",
    launchYear: 2026,
    sourceCommercialCaseId: sourceId,
    status,
    clientName: "Client test",
    name: "Chantier d’origine",
  } as ChantierRecord;
}

function form(overrides: Record<string, string> = {}) {
  const params = new FormData();
  for (const [key, value] of Object.entries({
    category: "QUOTE",
    signedQuoteId: quoteId,
    linkedChantierId: targetId,
    expectedUpdatedAt: now,
    ...overrides,
  }))
    params.set(key, value);
  params.append("files", new File(["%PDF-1.7\ncontenu\n%%EOF\n"], "Exemplaire signé.pdf"));
  return params;
}

async function submit(body = form()) {
  const request = new Request("http://papot.test/api/desktop/commercial/test/documents", {
    method: "POST",
    body,
  });
  const result = await POST(request, { params: Promise.resolve({ caseId: sourceId }) });
  return { status: result.status, body: await result.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  mock.forbidden = null;
  mock.removeLinkDuringUpload = false;
  mock.commercial = { schemaVersion: 1, cases: [sourceCase()], clients: [] };
  mock.chantiers = {
    schemaVersion: 1,
    chantiers: [
      {
        id: targetId,
        name: "Chantier de destination",
        clientId,
        status: "ACTIVE",
        sourceCommercialCaseId: null,
        externalQuoteRefs: [{ quoteId, commercialCaseId: sourceId }],
      } as ChantierRecord,
    ],
  };
  mock.quotes = {
    schemaVersion: 1,
    quotes: [
      {
        id: quoteId,
        commercialCaseId: sourceId,
        model: { clientId },
        status: "FROZEN",
        version: 1,
        variantName: "Base",
        finalPdf: { quoteNumber: "D-2026-0010" },
      } as NativeQuoteRecord,
    ],
  };
  mock.authorize.mockImplementation(async (module, level) => {
    if (mock.forbidden === module || mock.forbidden === `${module}:${level}`)
      throw new Error("MODULE_FORBIDDEN");
    return {
      user: { id: clientId, displayName: "Test" },
      moduleAccess: { canWrite: level === "WRITE" },
    };
  });
  mock.chantierLock.mockImplementation(async (transform: ChantiersMutationTransform) => {
    const result = await transform(mock.chantiers, false);
    expect(result.shouldPersist).toBe(false);
    return result;
  });
  mock.commercialWrite.mockImplementation(async (transform: CommercialMutationTransform) => {
    const mutation = await transform(mock.commercial, false);
    mock.commercial = mutation.payload;
    return mutation;
  });
  mock.upload.mockImplementation(async (_, params) => {
    if (mock.removeLinkDuringUpload) mock.chantiers.chantiers[0].externalQuoteRefs = [];
    return [
      {
        id: mock.commercial.cases[0].documents.some((document) => document.id === uploadedId)
          ? crypto.randomUUID()
          : uploadedId,
        category: "QUOTE",
        isCurrent: params.options.isCurrent,
        isSignedQuote: params.options.isSignedQuote,
        signedQuoteId: params.options.signedQuote?.id,
      } as CommercialDocument,
    ];
  });
});

describe("dépôt du PDF signé d’un devis rattaché", () => {
  it.each(["commercial", "chantiers", "quotes"])(
    "refuse avant tout dépôt si le droit %s manque",
    async (module) => {
      mock.forbidden = module;
      expect(await submit()).toMatchObject({ status: 403, body: { error: "MODULE_FORBIDDEN" } });
      expect(mock.upload).not.toHaveBeenCalled();
      expect(mock.commercialWrite).not.toHaveBeenCalled();
    },
  );

  it("dépose dans l’affaire source, sans retenue ni changement de statut, et garde l’original courant", async () => {
    expect((await submit()).status).toBe(200);
    expect(mock.authorize.mock.calls).toEqual([
      ["commercial", "WRITE"],
      ["chantiers", "WRITE"],
      ["quotes", "READ"],
    ]);
    expect(mock.upload.mock.calls[0][1]).toMatchObject({
      caseName: "Affaire de référence",
      businessFolder: undefined,
      options: {
        category: "QUOTE",
        isCurrent: false,
        isSignedQuote: true,
        signedQuote: { id: quoteId, storageLabel: "Devis D-2026-0010 - Base - V1" },
      },
    });
    expect(mock.commercial.cases[0]).toMatchObject({
      status: "SENT",
      retainedQuoteIds: [],
      documents: [
        originalDocument,
        { id: uploadedId, signedQuoteId: quoteId, isSignedQuote: true, isCurrent: false },
      ],
    });
    expect(mock.chantierLock).toHaveBeenCalledTimes(1);
    expect(mock.quotes.quotes[0].status).toBe("FROZEN");
  });

  it("utilise le dossier chantier d’origine et conserve le chemin normal", async () => {
    mock.chantiers.chantiers.push(sourceChantier());
    expect((await submit()).status).toBe(200);
    expect(mock.upload.mock.calls[0][1].businessFolder).toContain("Chantier/2026/2026-001");
    expect(mock.upload.mock.calls[0][1].businessFolder).not.toContain("destination");
    expect(
      (
        await submit(
          form({
            linkedChantierId: "",
            expectedUpdatedAt: mock.commercial.cases[0].updatedAt,
          }),
        )
      ).status,
    ).toBe(200);
    expect(mock.chantierLock).toHaveBeenCalledTimes(1);
    expect(mock.authorize.mock.calls.slice(-3)).toEqual([
      ["commercial", "WRITE"],
      ["chantiers", "READ"],
      ["quotes", "READ"],
    ]);
  });

  it("ne traite pas un lecteur chantier comme éditeur du rattachement", async () => {
    mock.forbidden = "chantiers:WRITE";
    expect((await submit()).status).toBe(403);
    expect(mock.upload).not.toHaveBeenCalled();
  });

  it.each(["DONE", "CANCELLED", "ARCHIVED"] as const)(
    "refuse le chantier cible %s",
    async (status) => {
      mock.chantiers.chantiers[0].status = status;
      expect(await submit()).toMatchObject({
        status: 409,
        body: { error: "COMMERCIAL_SIGNED_QUOTE_CHANTIER_READ_ONLY" },
      });
      expect(mock.upload).not.toHaveBeenCalled();
    },
  );

  it("refuse un brouillon, une autre origine, un devis perdu ou un lien qui ne correspond plus au client", async () => {
    const quote = mock.quotes.quotes[0];
    mock.quotes.quotes[0] = { ...quote, status: "DRAFT", finalPdf: null };
    expect((await submit()).body.error).toBe("COMMERCIAL_SIGNED_QUOTE_NOT_FINAL");
    mock.quotes.quotes[0] = { ...quote, commercialCaseId: targetId };
    expect((await submit()).body.error).toBe("COMMERCIAL_SIGNED_QUOTE_NOT_FOUND");
    mock.quotes.quotes[0] = quote;
    mock.commercial.cases[0].lostQuoteIds = [quoteId];
    expect((await submit()).body.error).toBe("COMMERCIAL_SIGNED_QUOTE_LOST");
    mock.commercial.cases[0].lostQuoteIds = [];
    mock.chantiers.chantiers[0].clientId = targetId;
    expect((await submit()).body.error).toBe("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
    expect(mock.upload).not.toHaveBeenCalled();
  });

  it("refuse la combinaison avec le lancement ainsi que l’absence de lien", async () => {
    expect((await submit(form({ launchSignedQuote: "1" }))).body.error).toBe(
      "COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED",
    );
    mock.chantiers.chantiers[0].externalQuoteRefs = [];
    expect((await submit()).body.error).toBe("COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED");
    expect(mock.upload).not.toHaveBeenCalled();
  });

  it("nettoie le PDF si le lien est retiré pendant le transfert", async () => {
    mock.removeLinkDuringUpload = true;
    expect(await submit()).toMatchObject({
      status: 409,
      body: { error: "COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED" },
    });
    expect(mock.cleanup).toHaveBeenCalledWith(expect.anything(), [
      expect.objectContaining({ id: uploadedId }),
    ]);
    expect(mock.commercial.cases[0].documents).toEqual([originalDocument]);
  });
});
