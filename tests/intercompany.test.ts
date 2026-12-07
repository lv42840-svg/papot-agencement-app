import { describe, expect, it } from "vitest";
import {
  applyIntercompanyCommand,
  intercompanyCommandSchema,
  intercompanySnapshot,
  parseIntercompanyEntries,
  type Actor,
  type Command,
} from "../src/lib/intercompany/domain";

const concept: Actor = { entity: "CONCEPT", name: "Compte Concept test" };
const liberal: Actor = { entity: "LIBERAL", name: "Compte Libéral test" };
const conceptProject = { id: "c1", label: "Chantier Concept" };
const liberalProject = { id: "l1", label: "Chantier Libéral" };
const time = new Date("2026-12-07T10:00:00.000Z");
const base = {
  action: "CREATE",
  id: "bc070000-0000-4000-8000-000000000001",
  date: "2026-12-07",
  kind: "ADVANCE",
  payer: "CONCEPT",
  amountCents: 50000,
  label: "Avance matériaux",
} satisfies Command;
const apply = (...args: Parameters<typeof applyIntercompanyCommand>) =>
  applyIntercompanyCommand(...args);
const decision = (action: "CONFIRM" | "REJECT" | "CANCEL", updatedAt: string) =>
  ({
    action,
    id: base.id,
    expectedUpdatedAt: updatedAt,
    ...(action === "REJECT" ? { note: "Montant à vérifier" } : {}),
  }) as Command;

describe("Compte partagé Concept / Libéral", () => {
  it("sépare en attente et validé, rattache séparément les chantiers et déduit les règlements", () => {
    let list = apply([], base, concept, conceptProject, time);
    expect(intercompanySnapshot(list)).toMatchObject({
      confirmedBalanceCents: 0,
      pendingBalanceCents: 50000,
    });
    list = apply(list, decision("CONFIRM", list[0].updatedAt), liberal, liberalProject, time);
    expect(list[0]).toMatchObject({
      status: "CONFIRMED",
      conceptProject,
      liberalProject,
      decidedBy: liberal.name,
    });
    const payment = {
      ...base,
      id: "bc070000-0000-4000-8000-000000000002",
      kind: "SETTLEMENT",
      payer: "LIBERAL",
      amountCents: 20000,
    } satisfies Command;
    list = apply(list, payment, liberal, undefined, time);
    list = apply(
      list,
      { action: "CONFIRM", id: payment.id, expectedUpdatedAt: list[1].updatedAt },
      concept,
      undefined,
      time,
    );
    expect(intercompanySnapshot(parseIntercompanyEntries(list))).toMatchObject({
      confirmedBalanceCents: 30000,
      pendingBalanceCents: 0,
    });
  });

  it("ne donne la validation qu’à l’autre société et ne change jamais l’autre rattachement", () => {
    const list = apply([], base, concept, conceptProject, time);
    expect(() =>
      apply(list, decision("CONFIRM", list[0].updatedAt), concept, undefined, time),
    ).toThrow("INTERCOMPANY_FORBIDDEN");
    expect(() =>
      apply(list, decision("CANCEL", list[0].updatedAt), liberal, undefined, time),
    ).toThrow("INTERCOMPANY_FORBIDDEN");
    const tagged = apply(
      list,
      {
        action: "SET_PROJECT",
        id: base.id,
        expectedUpdatedAt: list[0].updatedAt,
        projectId: liberalProject.id,
      },
      liberal,
      liberalProject,
      time,
    );
    expect(tagged[0]).toMatchObject({
      conceptProject,
      liberalProject,
      projectHistory: [{ entity: "LIBERAL", oldProject: null, newProject: liberalProject }],
    });
    expect(() =>
      apply(tagged, decision("CONFIRM", list[0].updatedAt), liberal, undefined, time),
    ).toThrow("INTERCOMPANY_CONFLICT");
  });

  it("garde les annulations et rejets sans les compter ; les retries ne doublonnent pas", () => {
    const list = apply([], base, concept, null, time);
    expect(apply(list, base, concept, null, time)).toBe(list);
    expect(() => apply(list, { ...base, amountCents: 4 }, concept, null, time)).toThrow(
      "INTERCOMPANY_CONFLICT",
    );
    for (const [action, actor, status] of [
      ["REJECT", liberal, "REJECTED"],
      ["CANCEL", concept, "CANCELLED"],
    ] as const) {
      const dropped = apply(list, decision(action, list[0].updatedAt), actor, undefined, time);
      expect(dropped[0].status).toBe(status);
      expect(intercompanySnapshot(dropped)).toMatchObject({
        confirmedBalanceCents: 0,
        pendingBalanceCents: 0,
      });
    }
  });

  it("refuse les dates ou centimes invalides et les champs étrangers", () => {
    for (const invalid of [
      { date: "2026-02-31" },
      { amountCents: 10.1 },
      { amountCents: -1 },
      { entity: "LIBERAL" },
      { conceptProject: conceptProject },
    ]) {
      expect(intercompanyCommandSchema.safeParse({ ...base, ...invalid }).success).toBe(false);
    }
    expect(
      intercompanyCommandSchema.safeParse({
        action: "REJECT",
        id: base.id,
        expectedUpdatedAt: time.toISOString(),
      }).success,
    ).toBe(false);
  });
});
