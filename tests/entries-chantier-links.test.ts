import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chantierEntrySummaries, chantierTaskDocuments } from "../src/lib/entries/chantier-entries";
import { createInitialEntriesPayload, parseEntriesPayload } from "../src/lib/entries/domain";
import { searchEntryOptions } from "../src/lib/entries/link-options";
import { applyEntriesMutation } from "../src/lib/entries/mutations";
import { draftToJsonPayload } from "../src/lib/mobile/offline-entry-queue";

const actor = { userId: randomUUID(), displayName: "Admin test", canQualify: true };
const chantier = { id: randomUUID(), sourceEntryId: null, sourceCommercialCaseId: randomUUID() };
const otherId = randomUUID();
const clientId = randomUUID();

function created(link: { clientId?: string; chantierId?: string; commercialCaseId?: string } = {}) {
  return applyEntriesMutation(
    createInitialEntriesPayload(),
    { action: "create", rawText: "Vérifier la pose", priority: "NORMAL", tagIds: [], ...link },
    actor,
  ).payload;
}

describe("Rattachement chantier des entrées", () => {
  it("recherche plusieurs mots, sans tenir compte de la casse et des accents", () => {
    const target = { id: "1", label: "2026-061 · Église · Société ABC" };
    expect(
      searchEntryOptions([target, { id: "2", label: "Autre église" }], "abc EGLISE 061"),
    ).toEqual([target]);
    expect(searchEntryOptions([target], "non trouvé")).toEqual([]);
  });

  it("retrouve le chantier direct, l'ancienne affaire et la source initiale, sans mélanger les chantiers d'un client", () => {
    const direct = created({ chantierId: chantier.id, clientId }).entries[0];
    const legacy = created({ commercialCaseId: chantier.sourceCommercialCaseId, clientId })
      .entries[0];
    const other = created({
      chantierId: otherId,
      commercialCaseId: chantier.sourceCommercialCaseId,
      clientId,
    }).entries[0];
    const source = created({ clientId }).entries[0];
    const onlyClient = created({ clientId }).entries[0];
    expect(
      chantierEntrySummaries(chantier, [direct, legacy, other, source, onlyClient], source.id).map(
        (item) => item.id,
      ),
    ).toEqual([direct.id, legacy.id, source.id]);
  });

  it("conserve le chantier sur les tâches issues de la qualification", () => {
    const payload = created({ chantierId: chantier.id, clientId });
    const updated = applyEntriesMutation(
      payload,
      {
        action: "qualifyActions",
        entryId: payload.entries[0].id,
        description: "Préparer",
        tagIds: [],
        actions: [{ text: "Contrôler", assigneeName: actor.displayName, dueDate: "2026-12-22" }],
      },
      actor,
    ).payload;
    const entries = chantierEntrySummaries(chantier, parseEntriesPayload(updated).entries);
    expect(entries[0]).toMatchObject({
      label: "Contrôler",
      status: "ASSIGNED",
      dueDate: "2026-12-22",
    });
  });

  it("change seulement le rattachement et refuse la modification par un autre utilisateur", () => {
    const payload = created({ chantierId: chantier.id, clientId });
    const entry = payload.entries[0];
    const update = {
      action: "updateLink" as const,
      entryId: entry.id,
      clientId,
      commercialCaseId: null,
      chantierId: otherId,
    };
    expect(() => applyEntriesMutation(payload, update, { ...actor, canQualify: false })).toThrow();
    const updated = applyEntriesMutation(payload, update, actor).payload;
    expect(updated.entries[0]).toMatchObject({
      rawText: entry.rawText,
      status: entry.status,
      chantierId: otherId,
    });
    expect(chantierEntrySummaries(chantier, updated.entries)).toEqual([]);
    expect(chantierEntrySummaries({ ...chantier, id: otherId }, updated.entries)).toHaveLength(1);
  });

  it("référence les fichiers déjà déposés, sans copie ni fuite du chemin de stockage", () => {
    const current = created({ chantierId: chantier.id }).entries[0];
    const other = created({ chantierId: otherId, clientId }).entries[0];
    const old = created({ commercialCaseId: chantier.sourceCommercialCaseId }).entries[0];
    const plain = created({ clientId }).entries[0];
    const file = {
      id: randomUUID(),
      fileName: "Plan.pdf",
      contentType: "application/pdf",
      sizeBytes: 36,
      storagePath: "documents/entries/private/Plan.pdf",
      sha256: "f".repeat(64),
      uploadedAt: "2026-12-21T11:00:00Z",
      uploadedByName: actor.displayName,
    };
    current.attachments = [file];
    old.attachments = [{ ...file, id: randomUUID(), uploadedAt: "2026-12-21T11:02:00Z" }];
    other.attachments = [{ ...file, id: randomUUID() }];
    plain.attachments = [{ ...file, id: randomUUID() }];
    current.status = "DONE";
    const documents = chantierTaskDocuments(chantier, [current, other, old, plain]);
    expect(documents.map(({ entryId }) => entryId)).toEqual([old.id, current.id]);
    expect(documents[1]).toEqual({
      id: file.id,
      entryId: current.id,
      entryLabel: current.rawText,
      fileName: file.fileName,
      contentType: file.contentType,
      sizeBytes: file.sizeBytes,
      uploadedAt: file.uploadedAt,
      uploadedByName: file.uploadedByName,
    });
    expect(current.attachments[0]).toEqual(file);
  });

  it("suit le rattachement courant et retire la référence en cas de détachement", () => {
    const initial = created({ chantierId: chantier.id });
    const [entry] = initial.entries;
    const id = randomUUID();
    entry.attachments = [
      {
        id,
        fileName: "rapport.txt",
        contentType: "text/plain",
        sizeBytes: 2,
        storagePath: "documents/entries/rapport.txt",
        sha256: "f".repeat(64),
        uploadedAt: "2026-12-21T11:00:00Z",
        uploadedByName: actor.displayName,
      },
    ];
    const reassign = (payload: typeof initial, chantierId: string | null) =>
      applyEntriesMutation(
        payload,
        {
          action: "updateLink",
          entryId: entry.id,
          clientId: null,
          commercialCaseId: null,
          chantierId,
        },
        actor,
      ).payload;
    const moved = reassign(initial, otherId);
    const target = { ...chantier, id: otherId };
    expect(chantierTaskDocuments(chantier, moved.entries)).toEqual([]);
    expect(chantierTaskDocuments(target, moved.entries)).toMatchObject([{ id, entryId: entry.id }]);
    expect(chantierTaskDocuments(target, reassign(moved, null).entries, entry.id)).toEqual([]);
  });

  it("synchronise le lien hors connexion et accepte les anciens brouillons", async () => {
    const draft = {
      id: randomUUID(),
      ownerUserId: actor.userId,
      rawText: "Une action",
      createdAt: new Date().toISOString(),
      priority: "NORMAL" as const,
      tagIds: [],
      clientId,
      commercialCaseId: "",
      files: [],
    };
    expect((await draftToJsonPayload(draft)).chantierId).toBeNull();
    expect((await draftToJsonPayload({ ...draft, chantierId: chantier.id })).chantierId).toBe(
      chantier.id,
    );
  });
});
