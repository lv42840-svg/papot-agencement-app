import { describe, expect, it } from "vitest";

import { createInitialEntriesPayload } from "./domain";
import { applyEntriesMutation, listRecoverableEntryIds, type EntriesActor } from "./mutations";

const actor: EntriesActor = {
  userId: "11111111-1111-4111-8111-111111111111",
  displayName: "Lucien",
  canQualify: true,
  assignmentCandidates: ["Lucien", "Nadia", "Stéphane"],
};

describe("entries assigned actions and reassignment", () => {
  it("creates several linked actions without completing the assigned entry", () => {
    const created = applyEntriesMutation(
      createInitialEntriesPayload(),
      {
        action: "create",
        entryId: "22222222-2222-4222-8222-222222222222",
        rawText: "Préparer dossier client",
        priority: "NORMAL",
        tagIds: [],
      },
      actor,
      new Date("2026-10-03T18:00:00.000Z"),
    );

    const assigned = applyEntriesMutation(
      created.payload,
      {
        action: "qualifyAssign",
        entryId: "22222222-2222-4222-8222-222222222222",
        description: "Dossier à préparer",
        nextAction: "Préparer les éléments",
        assigneeName: "Lucien",
        dueDate: "2026-10-06",
        tagIds: [],
      },
      actor,
      new Date("2026-10-03T18:05:00.000Z"),
    );

    const result = applyEntriesMutation(
      assigned.payload,
      {
        action: "assignedActions",
        entryId: "22222222-2222-4222-8222-222222222222",
        actions: [
          {
            text: "Appeler le client",
            assigneeName: "Nadia",
            dueDate: "2026-10-05",
          },
          {
            text: "Préparer le devis",
            assigneeName: "Lucien",
            dueDate: "2026-10-07",
          },
        ],
      },
      actor,
      new Date("2026-10-03T18:10:00.000Z"),
    );

    const parent = result.payload.entries.find(
      (entry) => entry.id === "22222222-2222-4222-8222-222222222222",
    );

    expect(parent?.status).toBe("ASSIGNED");
    expect(parent?.completedAt).toBeNull();
    expect(parent?.derivedEntryIds).toHaveLength(2);

    const children = result.payload.entries.filter((entry) => entry.parentEntryId === parent?.id);
    expect(children).toHaveLength(2);
    expect(children.map((entry) => entry.rawText)).toEqual(
      expect.arrayContaining(["Appeler le client", "Préparer le devis"]),
    );
  });

  it("keeps the reassignment reason in the entry history", () => {
    const created = applyEntriesMutation(
      createInitialEntriesPayload(),
      {
        action: "create",
        entryId: "33333333-3333-4333-8333-333333333333",
        rawText: "Relancer le client",
        priority: "NORMAL",
        tagIds: [],
      },
      actor,
      new Date("2026-10-03T18:00:00.000Z"),
    );

    const assigned = applyEntriesMutation(
      created.payload,
      {
        action: "qualifyAssign",
        entryId: "33333333-3333-4333-8333-333333333333",
        description: "Relance commerciale",
        nextAction: "Téléphoner",
        assigneeName: "Lucien",
        dueDate: "2026-10-06",
        tagIds: [],
      },
      actor,
      new Date("2026-10-03T18:05:00.000Z"),
    );

    const result = applyEntriesMutation(
      assigned.payload,
      {
        action: "reassign",
        entryId: "33333333-3333-4333-8333-333333333333",
        assigneeName: "Nadia",
        reason: "Nadia reprend le suivi client",
      },
      actor,
      new Date("2026-10-03T18:10:00.000Z"),
    );

    const entry = result.payload.entries.find(
      (item) => item.id === "33333333-3333-4333-8333-333333333333",
    );
    const event = entry?.history.find((item) => item.type === "REASSIGNED");

    expect(entry?.assigneeName).toBe("Nadia");
    expect(event?.summary).toContain("Motif : Nadia reprend le suivi client");
  });
});

describe("classement administrateur", () => {
  const entryId = "44444444-4444-4444-8444-444444444444";
  const created = applyEntriesMutation(
    createInitialEntriesPayload(),
    {
      action: "create",
      entryId,
      rawText: "Vérifier la réception",
      priority: "NORMAL",
      tagIds: [],
    },
    { ...actor, displayName: "Auteur" },
  );
  const assigned = applyEntriesMutation(
    created.payload,
    {
      action: "qualifyAssign",
      entryId,
      description: "Vérifier",
      nextAction: "Vérifier la réception",
      assigneeName: "Nadia",
      dueDate: "2026-12-29",
      tagIds: ["sav"],
    },
    actor,
  );
  const close = { action: "adminComplete" as const, entryId, result: "Réception confirmée" };
  const admin = { ...actor, canCompleteOthers: true };

  it("réserve le classement d’une tâche tierce aux administrateurs autorisés à écrire", () => {
    expect(() => applyEntriesMutation(assigned.payload, close, actor)).toThrow(
      "ENTRY_ADMIN_COMPLETE_FORBIDDEN",
    );
    expect(() =>
      applyEntriesMutation(assigned.payload, close, { ...admin, canQualify: false }),
    ).toThrow("ENTRY_ADMIN_COMPLETE_FORBIDDEN");
    expect(() =>
      applyEntriesMutation(assigned.payload, { action: "complete", entryId, result: "" }, admin),
    ).toThrow("ENTRY_NOT_ASSIGNED_TO_ACTOR");
    expect(() =>
      applyEntriesMutation(
        assigned.payload,
        {
          action: "reassign",
          entryId,
          assigneeName: "Lucien",
          reason: "Reprise",
        },
        admin,
      ),
    ).toThrow("ENTRY_NOT_ASSIGNED_TO_ACTOR");
  });

  it("autorise seulement la reprise admin d’une attribution sans compte", () => {
    const payload = structuredClone(assigned.payload);
    payload.entries[0].assigneeName = "Ancien nom";
    const recovery = {
      action: "adminReassignOrphan" as const,
      entryId,
      previousAssigneeName: "Ancien nom",
      assigneeName: "lucien",
      reason: "Correction du responsable",
    };
    expect(listRecoverableEntryIds(payload, actor)).toEqual([]);
    expect(listRecoverableEntryIds(payload, admin)).toEqual([entryId]);
    expect(() => applyEntriesMutation(payload, recovery, actor)).toThrow(
      "ENTRY_ADMIN_REASSIGN_FORBIDDEN",
    );
    expect(() => applyEntriesMutation(payload, recovery, { ...admin, canQualify: false })).toThrow(
      "ENTRY_ADMIN_REASSIGN_FORBIDDEN",
    );
    expect(() =>
      applyEntriesMutation(payload, recovery, {
        ...admin,
        knownAccountNames: ["Ancien nom"],
      }),
    ).toThrow("ENTRY_ORPHAN_CONFLICT");
    expect(() =>
      applyEntriesMutation(
        payload,
        {
          ...recovery,
          previousAssigneeName: "Un autre nom",
        },
        admin,
      ),
    ).toThrow("ENTRY_ORPHAN_CONFLICT");
    expect(() =>
      applyEntriesMutation(
        payload,
        {
          ...recovery,
          assigneeName: "Aucun compte",
        },
        admin,
      ),
    ).toThrow("ENTRY_ASSIGNEE_UNKNOWN");
    const result = applyEntriesMutation(payload, recovery, admin);
    expect(result.payload.entries[0]).toMatchObject({
      id: entryId,
      status: "ASSIGNED",
      assigneeName: "Lucien",
      dueDate: "2026-12-29",
    });
    expect(result.payload.entries[0].history.at(-1)).toMatchObject({
      type: "REASSIGNED",
      actorName: "Lucien",
    });
    expect(result.payload.notifications.at(-1)).toMatchObject({ entryId, recipientName: "Lucien" });
    expect(() => applyEntriesMutation(result.payload, recovery, admin)).toThrow(
      "ENTRY_ORPHAN_CONFLICT",
    );
  });

  it("conserve l’attribution et trace l’admin qui classe", () => {
    const result = applyEntriesMutation(assigned.payload, close, admin);
    const saved = result.payload.entries[0];
    expect(saved).toMatchObject({
      status: "DONE",
      assigneeName: "Nadia",
      createdByName: "Auteur",
      dueDate: "2026-12-29",
      tagIds: ["sav"],
      result: "Réception confirmée",
    });
    expect(saved.history.at(-1)).toMatchObject({
      type: "COMPLETED",
      actorName: "Lucien",
      summary: "Classée par un administrateur : Réception confirmée",
    });
    expect(() => applyEntriesMutation(result.payload, close, admin)).toThrow("ENTRY_NOT_ASSIGNED");
    expect(assigned.payload.entries[0].status).toBe("ASSIGNED");
  });
});

it("refuse les noms libres à l’affectation ou la réaffectation", () => {
  const created = applyEntriesMutation(
    createInitialEntriesPayload(),
    {
      action: "create",
      rawText: "Vérifier",
      priority: "NORMAL",
      tagIds: [],
    },
    actor,
  );
  const entryId = created.payload.entries[0].id;
  const assignment = {
    action: "qualifyAssign" as const,
    entryId,
    description: "Vérifier",
    nextAction: "Contrôler",
    assigneeName: "personne inconnue",
    dueDate: "2026-12-29",
    tagIds: [],
  };
  expect(() => applyEntriesMutation(created.payload, assignment, actor)).toThrow(
    "ENTRY_ASSIGNEE_UNKNOWN",
  );
  expect(() =>
    applyEntriesMutation(
      created.payload,
      {
        action: "qualifyActions",
        entryId,
        description: "Vérifier",
        tagIds: [],
        actions: [{ text: "Contrôler", assigneeName: "Inconnu", dueDate: "2026-12-29" }],
      },
      actor,
    ),
  ).toThrow("ENTRY_ASSIGNEE_UNKNOWN");
  const assigned = applyEntriesMutation(
    created.payload,
    { ...assignment, assigneeName: "lucien" },
    actor,
  );
  expect(assigned.payload.entries[0].assigneeName).toBe("Lucien");
  expect(() =>
    applyEntriesMutation(
      assigned.payload,
      {
        action: "reassign",
        entryId,
        assigneeName: "Inconnu",
        reason: "Reprise",
      },
      actor,
    ),
  ).toThrow("ENTRY_ASSIGNEE_UNKNOWN");
  expect(() =>
    applyEntriesMutation(
      assigned.payload,
      {
        action: "assignedActions",
        entryId,
        actions: [{ text: "Contrôler", assigneeName: "Inconnu", dueDate: "2026-12-29" }],
      },
      actor,
    ),
  ).toThrow("ENTRY_ASSIGNEE_UNKNOWN");
  expect(() =>
    applyEntriesMutation(
      created.payload,
      { ...assignment, assigneeName: "Nadia" },
      {
        ...actor,
        assignmentCandidates: ["Nadia", "Nádia"],
      },
    ),
  ).toThrow("ENTRY_ASSIGNEE_UNKNOWN");
});
