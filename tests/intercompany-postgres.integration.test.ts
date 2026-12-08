import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/local-db/runtime", () => ({ isLocalStorageMode: () => false }));

import {
  listIntercompany,
  mutateIntercompany,
  setIntercompanyHourlyRate,
} from "../src/lib/intercompany/service";
import { closeServerDbPool, getServerDbPool } from "../src/lib/server-db/pool";

const describeWithPostgres = process.env.PAPOT_DATABASE_URL ? describe : describe.skip;
const id = randomUUID();
const hoursId = randomUUID();

describeWithPostgres("Registre inter-sociétés dans PostgreSQL isolé", () => {
  afterAll(async () => {
    await getServerDbPool().query(
      `UPDATE papot_intercompany_state
       SET entries = COALESCE(
         (SELECT jsonb_agg(entry) FROM jsonb_array_elements(entries) AS entry WHERE entry->>'id' NOT IN ($1, $2)),
         '[]'::jsonb
       )
       WHERE scope = 'global'`,
      [id, hoursId],
    );
    await closeServerDbPool();
  });

  it("sérialise les doublons et les décisions concurrentes", async () => {
    const initial = await listIntercompany();
    const concept = { entity: "CONCEPT", name: "Test Concept" } as const;
    const liberal = { entity: "LIBERAL", name: "Test Libéral" } as const;
    const findProject = async () => null;
    const create = {
      action: "CREATE",
      id,
      date: "2026-12-07",
      kind: "ADVANCE",
      payer: "CONCEPT",
      amountCents: 50000,
      label: "Test registre PostgreSQL",
    };
    await Promise.all([
      mutateIntercompany(create, concept, findProject),
      mutateIntercompany(create, concept, findProject),
    ]);
    const pending = await listIntercompany();
    const created = pending.entries.filter((entry) => entry.id === id);
    expect(created).toHaveLength(1);
    expect(pending.pendingBalanceCents - initial.pendingBalanceCents).toBe(50000);
    const command = { action: "CONFIRM", id, expectedUpdatedAt: created[0].updatedAt };
    const responses = await Promise.allSettled([
      mutateIntercompany(command, liberal, findProject),
      mutateIntercompany(command, liberal, findProject),
    ]);
    expect(responses.filter((response) => response.status === "fulfilled")).toHaveLength(1);
    expect(responses).toContainEqual({
      status: "rejected",
      reason: new Error("INTERCOMPANY_CONFLICT"),
    });
    const confirmed = await listIntercompany();
    expect(confirmed.confirmedBalanceCents - initial.confirmedBalanceCents).toBe(50000);
    expect(confirmed.pendingBalanceCents).toBe(initial.pendingBalanceCents);
  });

  it("enregistre les heures et fige le taux dans le registre PostgreSQL", async () => {
    const initial = await listIntercompany();
    const actor = { entity: "CONCEPT", name: "Test Concept" } as const;
    const findProject = async () => null;
    const command = {
      action: "CREATE_HOURS",
      id: hoursId,
      date: "2026-12-07",
      payer: "CONCEPT",
      hoursHundredths: 250,
      expectedRateCents: 4800,
      label: "Heures de test PostgreSQL",
    };
    try {
      await setIntercompanyHourlyRate(4800);
      await mutateIntercompany(command, actor, findProject);
      await setIntercompanyHourlyRate(5500);
      await expect(mutateIntercompany(command, actor, findProject)).resolves.toBeUndefined();
      await expect(
        mutateIntercompany({ ...command, id: randomUUID() }, actor, findProject),
      ).rejects.toThrow("INTERCOMPANY_RATE_CHANGED");
      const state = await listIntercompany();
      expect(state.hourlyRateCents).toBe(5500);
      expect(state.entries.find((row) => row.id === hoursId)).toMatchObject({
        amountCents: 12000,
        work: { hoursHundredths: 250, hourlyRateCents: 4800 },
      });
    } finally {
      await getServerDbPool().query(
        "UPDATE papot_intercompany_state SET hourly_rate_cents = $1 WHERE scope = 'global'",
        [initial.hourlyRateCents],
      );
    }
  });
});
