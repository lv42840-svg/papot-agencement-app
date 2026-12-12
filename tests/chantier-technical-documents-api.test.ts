import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChantiersPayload } from "../src/lib/chantiers/domain";

const mocks = vi.hoisted(() => ({
  authorize: vi.fn(),
  load: vi.fn(),
  mutate: vi.fn(),
  fileStore: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("../src/lib/desktop/request-context", () => ({
  requireModuleRequestContext: mocks.authorize,
  desktopRequestErrorStatus: (code: string) =>
    code === "AUTH_REQUIRED" ? 401 : code === "MODULE_FORBIDDEN" ? 403 : null,
}));
vi.mock("../src/lib/chantiers/create-repository", () => ({
  createChantiersRepository: () => ({ load: mocks.load, mutate: mocks.mutate }),
}));
vi.mock("../src/lib/server-files/runtime", () => ({ getServerFileStore: mocks.fileStore }));

import {
  GET,
  POST,
} from "../src/app/api/desktop/chantiers/[chantierId]/technique/[space]/[itemId]/documents/route";
import { ServerFileStore } from "../src/lib/server-files/storage";
import { parseChantiersPayload, createInitialChantiersPayload } from "../src/lib/chantiers/domain";
import type { ChantiersMutationTransform } from "../src/lib/chantiers/repository";

const chantierId = "11111111-1111-4111-8111-111111111111";
const beId = "22222222-2222-4222-8222-222222222222";
const workshopId = "33333333-3333-4333-8333-333333333333";
const quoteId = "44444444-4444-4444-8444-444444444444";
const quoteLineId = "55555555-5555-4555-8555-555555555555";
const timestamp = "2026-12-11T12:00:00.000Z";
const emptyHours = { be: 0, workshop: 0, install: 0 };
const requestFor = (id?: string) =>
  new Request(`http://localhost/documents${id ? `?documentId=${id}` : ""}`);
const ctx = (space = "be", itemId = beId) => ({
  params: Promise.resolve({ chantierId, space, itemId }),
});
function uploadRequest(fileName: string, value: string) {
  const form = new FormData();
  form.set("files", new File([value], fileName));
  return new Request("http://localhost/documents", { method: "POST", body: form });
}

function fixture() {
  const core = {
    originKind: "QUOTE_LINE",
    name: "Meuble d’accueil",
    originLabel: "D-2026-0001",
    sourceQuoteId: quoteId,
    sourceQuoteLineId: quoteLineId,
    installedByUs: false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
  return parseChantiersPayload({
    ...createInitialChantiersPayload(),
    chantiers: [
      {
        id: chantierId,
        name: "Chantier test",
        sourceCommercialCaseId: null,
        sourceEntryId: null,
        number: null,
        reference: null,
        clientName: null,
        companyName: null,
        siteLabel: null,
        contactName: null,
        contactPhone: null,
        contactEmail: null,
        description: null,
        nextAction: null,
        status: "ACTIVE",
        plannedInstallDate: null,
        launchYear: 2026,
        launchDocuments: {
          quote: "PRESENT",
          signedQuote: "PRESENT",
          costing: "PRESENT",
        },
        signedQuoteReminder: false,
        plannedHours: emptyHours,
        actualHours: emptyHours,
        operational: {
          beItems: [{ ...core, id: beId, status: "TODO" }],
          workshopItems: [{ ...core, id: workshopId, sourceBeItemId: beId, status: "PREPARE" }],
        },
        completedAt: null,
        archivedAt: null,
        launchedAt: timestamp,
        launchedByName: "Test",
        createdAt: timestamp,
        updatedAt: timestamp,
        updatedByName: "Test",
        history: [],
      },
    ],
  });
}

describe("dépôt de pièces sur une ligne technique", () => {
  let payload: ChantiersPayload;
  let root: string;

  beforeEach(async () => {
    payload = fixture();
    root = await mkdtemp(join(tmpdir(), "papot-test-pieces-"));
    mocks.authorize.mockReset().mockResolvedValue({ user: { displayName: "Test" } });
    mocks.load.mockReset().mockImplementation(async () => structuredClone(payload));
    mocks.mutate.mockReset().mockImplementation(async (transform: ChantiersMutationTransform) => {
      const result = await transform(structuredClone(payload), false);
      payload = parseChantiersPayload(result.payload);
      return result;
    });
    mocks.fileStore.mockReset().mockReturnValue(new ServerFileStore(root));
  });

  afterEach(async () => {
    if (root) await rm(root, { force: true, recursive: true });
  });

  it("retrouve le fichier sur sa ligne, sans le mélanger à celui de l’Atelier", async () => {
    const saved = await POST(uploadRequest("plan côté.pdf", "contenu test BE"), ctx());
    expect(saved.status, await saved.clone().text()).toBe(201);
    const be = (await saved.json()).documents[0];
    expect(be).toMatchObject({ fileName: "plan côté.pdf", uploadedByName: "Test" });
    expect(be).not.toHaveProperty("sha256");

    const workshop = ctx("workshop", workshopId);
    expect((await GET(requestFor(be.id), workshop)).status).toBe(404);
    expect((await POST(uploadRequest("debit.xlsx", "atelier"), workshop)).status).toBe(201);
    const listed = await GET(requestFor(), workshop);
    expect(
      (await listed.json()).documents.map((doc: { fileName: string }) => doc.fileName),
    ).toEqual(["debit.xlsx"]);

    const download = await GET(requestFor(be.id), ctx());
    expect(download.headers.get("content-disposition")).toContain("attachment;");
    expect(download.headers.get("content-type")).toBe("application/octet-stream");
    expect(await download.text()).toBe("contenu test BE");
    expect(payload.chantiers[0].operational.beItems[0]).toMatchObject({
      sourceQuoteId: quoteId,
      sourceQuoteLineId: quoteLineId,
      status: "TODO",
      updatedAt: timestamp,
    });
  });

  it("sert uniquement les PDF intègres en aperçu, sur la ligne et avec les droits de lecture", async () => {
    const pdf = "%PDF-1.7\nDonnées de test";
    for (const scope of [ctx(), ctx("workshop", workshopId)]) {
      const upload = await POST(uploadRequest("plan.PDF", pdf), scope);
      expect(upload.status).toBe(201);
      const id = (await upload.json()).documents[0].id;
      const preview = new Request(`http://localhost/documents?documentId=${id}&preview=1`);
      const result = await GET(preview, scope);
      expect(result.headers.get("content-type")).toBe("application/pdf");
      expect(result.headers.get("content-disposition")).toMatch(/^inline;/);
      expect(result.headers.get("cache-control")).toBe("private, no-store");
      expect(result.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await result.text()).toBe(pdf);
      expect((await GET(preview, ctx("be", workshopId))).status).toBe(404);
      mocks.authorize.mockRejectedValueOnce(new Error("AUTH_REQUIRED"));
      expect((await GET(preview, scope)).status).toBe(401);
      expect(mocks.authorize).toHaveBeenLastCalledWith("chantiers", "READ");
    }
    for (const [fileName, bytes] of [
      ["faux.pdf", "pas un PDF"],
      ["tableau.csv", pdf],
    ]) {
      const upload = await POST(uploadRequest(fileName, bytes), ctx());
      expect(upload.status).toBe(201);
      const id = (await upload.json()).documents.at(-1).id;
      const request = new Request(`http://localhost/documents?documentId=${id}&preview=1`);
      expect((await GET(request, ctx())).status).toBe(400);
      expect((await GET(requestFor(id), ctx())).headers.get("content-type")).toBe(
        "application/octet-stream",
      );
    }
  });

  it("ne stocke rien sans droit ni sur un chantier archivé", async () => {
    mocks.authorize.mockRejectedValueOnce(new Error("MODULE_FORBIDDEN"));
    expect((await POST(uploadRequest("plan.pdf", "contenu"), ctx())).status).toBe(403);
    expect(mocks.authorize).toHaveBeenLastCalledWith("chantiers", "WRITE");

    payload.chantiers[0].status = "ARCHIVED";
    expect((await POST(uploadRequest("plan.pdf", "contenu"), ctx())).status).toBe(409);
    expect((await GET(requestFor(), ctx())).status).toBe(200);
    expect(mocks.authorize).toHaveBeenLastCalledWith("chantiers", "READ");
    expect(await readdir(root)).toEqual([]);
  });

  it("refuse les formats non admis et les dépôts trop grands avant l’écriture", async () => {
    expect((await POST(uploadRequest("page.html", "<p>Exemple</p>"), ctx())).status).toBe(400);
    const tooBig = new Request("http://localhost/documents", {
      method: "POST",
      body: new FormData(),
      headers: { "Content-Length": String(60 * 1024 * 1024) },
    });
    expect((await POST(tooBig, ctx())).status).toBe(413);
    expect(await readdir(root)).toEqual([]);
  });
});
