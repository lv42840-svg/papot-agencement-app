import type { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createPostgresPlanningRepository } from "../src/lib/planning/postgres-repository";
import { runServerDbMigrations } from "../src/lib/server-db/migrations";
import { closeServerDbPool, getServerDbPool } from "../src/lib/server-db/pool";

const describeWithPostgres = process.env.PAPOT_DATABASE_URL ? describe : describe.skip;
const chantierId = "11111111-1111-4111-8111-111111111111";

describeWithPostgres("Planning PostgreSQL storage", () => {
  let pool: Pool;

  beforeAll(async () => {
    pool = getServerDbPool();
    await runServerDbMigrations(pool);
  });

  beforeEach(async () => {
    await pool.query(
      `
        UPDATE papot_planning_state
        SET version = 1,
            payload = '{"schemaVersion":1,"macroAllocations":[],"chantierOrder":[]}'::jsonb,
            updated_at = NOW()
        WHERE scope = 'global'
      `,
    );
  });

  afterAll(async () => {
    await closeServerDbPool();
  });

  it("installs and initializes planning storage", async () => {
    const migration = await pool.query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM papot_schema_migrations WHERE version = 10",
    );
    const table = await pool.query<{ planning_state: string | null }>(
      "SELECT to_regclass('papot_planning_state')::text AS planning_state",
    );

    expect(migration.rows[0]?.count).toBe("1");
    expect(table.rows[0]?.planning_state).toBe("papot_planning_state");
    await expect(createPostgresPlanningRepository(pool).load()).resolves.toEqual({
      schemaVersion: 1,
      macroAllocations: [],
      plannedOverheadHours: {},
      provisionalAllocations: [],
      actualHours: [],
      indirectHours: [],
      chantierOrder: [],
      provisionalOrder: [],
      peopleCapacity: [],
      staff: [],
      dailyAssignments: [],
      hiddenPersonIds: [],
      absences: [],
    });
  });

  it("persists actual hours without requiring a storage migration", async () => {
    const repository = createPostgresPlanningRepository(pool);
    const userId = "33333333-3333-4333-8333-333333333333";

    await repository.mutate((payload) => ({
      ...payload,
      actualHours: [
        ...payload.actualHours,
        { chantierId, userId, activity: "INSTALL" as const, week: "2026-W39", hours: 12 },
      ],
    }));

    await expect(repository.load()).resolves.toMatchObject({
      actualHours: [{ chantierId, userId, activity: "INSTALL", week: "2026-W39", hours: 12 }],
    });
  });

  it("keeps planned and actual SAV and overhead hours separate without a chantier link", async () => {
    const repository = createPostgresPlanningRepository(pool);
    const userId = "33333333-3333-4333-8333-333333333333";
    await repository.mutate((payload) => ({
      ...payload,
      plannedOverheadHours: { "2026-W39": 12.5 },
      indirectHours: [
        { userId, week: "2026-W39", category: "SAV" as const, hours: 6 },
        { userId, week: "2026-W39", category: "GENERAL" as const, hours: 4.5 },
      ],
    }));

    await expect(repository.load()).resolves.toMatchObject({
      indirectHours: [
        { userId, week: "2026-W39", category: "SAV", hours: 6 },
        { userId, week: "2026-W39", category: "GENERAL", hours: 4.5 },
      ],
    });
  });

  it("persists provisional weekly allocations without requiring a storage migration", async () => {
    const repository = createPostgresPlanningRepository(pool);

    await repository.mutate((payload) => ({
      ...payload,
      provisionalAllocations: [
        ...payload.provisionalAllocations,
        {
          caseId: "22222222-2222-4222-8222-222222222222",
          activity: "INSTALL" as const,
          week: "2026-W42",
          hours: 16,
        },
      ],
    }));

    await expect(repository.load()).resolves.toMatchObject({
      provisionalAllocations: [
        {
          caseId: "22222222-2222-4222-8222-222222222222",
          activity: "INSTALL",
          week: "2026-W42",
          hours: 16,
        },
      ],
    });
  });

  it("serializes concurrent weekly edits without losing either cell", async () => {
    const repositoryA = createPostgresPlanningRepository(pool);
    const repositoryB = createPostgresPlanningRepository(pool);

    await Promise.all([
      repositoryA.mutate((payload) => ({
        ...payload,
        macroAllocations: [
          ...payload.macroAllocations,
          { chantierId, activity: "BE" as const, week: "2026-W40", hours: 8 },
        ],
      })),
      repositoryB.mutate((payload) => ({
        ...payload,
        macroAllocations: [
          ...payload.macroAllocations,
          { chantierId, activity: "WORKSHOP" as const, week: "2026-W40", hours: 20 },
        ],
      })),
    ]);

    const loaded = await repositoryA.load();
    expect(loaded.macroAllocations).toHaveLength(2);
    expect(loaded.macroAllocations).toEqual(
      expect.arrayContaining([
        { chantierId, activity: "BE", week: "2026-W40", hours: 8 },
        { chantierId, activity: "WORKSHOP", week: "2026-W40", hours: 20 },
      ]),
    );

    const row = await pool.query<{ version: number }>(
      "SELECT version FROM papot_planning_state WHERE scope = 'global'",
    );
    expect(row.rows[0]?.version).toBe(3);
  });
});
