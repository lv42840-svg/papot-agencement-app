import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { chantierEntrySummaries } from "../src/lib/entries/chantier-entries";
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
