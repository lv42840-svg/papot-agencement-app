import "server-only";
import { z } from "zod";
import {
  isLocalStorageMode,
  mutateLocalSnapshot,
  readLocalSnapshot,
  withLocalDatabaseWrite,
} from "@/lib/local-db/runtime";
import { getServerDbPool, runServerDbMigrations, withServerDbTransaction } from "@/lib/server-db";
import {
  applyIntercompanyCommand,
  hourlyRateCentsSchema,
  intercompanyActorSchema,
  intercompanyCommandSchema,
  intercompanyProjectSchema,
  intercompanySnapshot,
  parseIntercompanyEntries,
  type Actor,
  type ProjectRef,
} from "./domain";

const RESOURCE = "intercompany-v1";
const RATE_RESOURCE = "intercompany-hourly-rate-v1";
const parseRate = (value: unknown) => hourlyRateCentsSchema.nullable().parse(value);
const errorStatus: Record<string, number> = {
  INTERCOMPANY_INVALID: 400,
  INTERCOMPANY_FORBIDDEN: 403,
  INTERCOMPANY_NOT_FOUND: 404,
  INTERCOMPANY_PROJECT_NOT_FOUND: 404,
  INTERCOMPANY_CONFLICT: 409,
  INTERCOMPANY_RATE_CHANGED: 409,
  INTERCOMPANY_UNAVAILABLE: 503,
};
export function intercompanyErrorStatus(error: unknown): { error: string; status: number } {
  const code =
    error instanceof z.ZodError
      ? "INTERCOMPANY_INVALID"
      : error instanceof Error
        ? error.message
        : "";
  return Object.hasOwn(errorStatus, code)
    ? { error: code, status: errorStatus[code] }
    : { error: "INTERCOMPANY_UNAVAILABLE", status: 503 };
}

let storageReady: Promise<void> | undefined;
async function getReadyPool() {
  const pool = getServerDbPool();
  storageReady ??= runServerDbMigrations(pool).catch((error) => {
    storageReady = undefined;
    throw error;
  });
  await storageReady;
  return pool;
}

export async function listIntercompany() {
  if (isLocalStorageMode()) {
    return {
      ...intercompanySnapshot(readLocalSnapshot(RESOURCE, parseIntercompanyEntries).payload),
      hourlyRateCents: readLocalSnapshot(RATE_RESOURCE, parseRate).payload,
    };
  }
  const pool = await getReadyPool();
  const result = await pool.query<{ entries: unknown; hourly_rate_cents: number | null }>(
    "SELECT entries, hourly_rate_cents FROM papot_intercompany_state WHERE scope = 'global'",
  );
  if (!result.rows[0]) throw new Error("INTERCOMPANY_UNAVAILABLE");
  return {
    ...intercompanySnapshot(parseIntercompanyEntries(result.rows[0].entries)),
    hourlyRateCents: parseRate(result.rows[0].hourly_rate_cents),
  };
}

export async function readIntercompanyHourlyRate() {
  if (isLocalStorageMode()) return readLocalSnapshot(RATE_RESOURCE, parseRate).payload;
  const pool = await getReadyPool();
  const result = await pool.query<{ hourly_rate_cents: number | null }>(
    "SELECT hourly_rate_cents FROM papot_intercompany_state WHERE scope = 'global'",
  );
  if (!result.rows[0]) throw new Error("INTERCOMPANY_UNAVAILABLE");
  return parseRate(result.rows[0].hourly_rate_cents);
}

export async function setIntercompanyHourlyRate(value: number) {
  const rate = hourlyRateCentsSchema.parse(value);
  if (isLocalStorageMode()) {
    await mutateLocalSnapshot(RATE_RESOURCE, parseRate, () => ({
      payload: rate,
      result: undefined,
    }));
    return;
  }
  const pool = await getReadyPool();
  const result = await pool.query(
    "UPDATE papot_intercompany_state SET hourly_rate_cents = $1 WHERE scope = 'global'",
    [rate],
  );
  if (result.rowCount !== 1) throw new Error("INTERCOMPANY_UNAVAILABLE");
}

export async function mutateIntercompany(
  body: unknown,
  identity: Actor,
  resolveProject: (id: string) => Promise<ProjectRef | null>,
): Promise<void> {
  const command = intercompanyCommandSchema.parse(body);
  const actor = intercompanyActorSchema.parse(identity);
  let project: ProjectRef | null | undefined;
  if ("projectId" in command) {
    if (command.projectId === null) project = null;
    else if (typeof command.projectId === "string") {
      const match = await resolveProject(command.projectId);
      if (!match || match.id !== command.projectId)
        throw new Error("INTERCOMPANY_PROJECT_NOT_FOUND");
      project = intercompanyProjectSchema.parse(match);
    }
  }
  const mutate = (entries: ReturnType<typeof parseIntercompanyEntries>, rate: number | null) => {
    const next = applyIntercompanyCommand(entries, command, actor, project, new Date(), rate);
    intercompanySnapshot(next);
    return next;
  };

  if (isLocalStorageMode()) {
    await withLocalDatabaseWrite(async () => {
      const rate = readLocalSnapshot(RATE_RESOURCE, parseRate).payload;
      await mutateLocalSnapshot(RESOURCE, parseIntercompanyEntries, ({ payload }) => ({
        payload: mutate(payload, rate),
        result: undefined,
      }));
    });
    return;
  }
  const pool = await getReadyPool();
  await withServerDbTransaction(async (client) => {
    const result = await client.query<{ entries: unknown; hourly_rate_cents: number | null }>(
      "SELECT entries, hourly_rate_cents FROM papot_intercompany_state WHERE scope = 'global' FOR UPDATE",
    );
    if (!result.rows[0]) throw new Error("INTERCOMPANY_UNAVAILABLE");
    const entries = parseIntercompanyEntries(result.rows[0].entries);
    const next = mutate(entries, parseRate(result.rows[0].hourly_rate_cents));
    if (next !== entries) {
      await client.query(
        "UPDATE papot_intercompany_state SET entries = $1::jsonb WHERE scope = 'global'",
        [JSON.stringify(next)],
      );
    }
  }, pool);
}
