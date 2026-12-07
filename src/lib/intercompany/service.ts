import "server-only";
import { z } from "zod";
import { isLocalStorageMode, mutateLocalSnapshot, readLocalSnapshot } from "@/lib/local-db/runtime";
import { getServerDbPool, runServerDbMigrations, withServerDbTransaction } from "@/lib/server-db";
import {
  applyIntercompanyCommand,
  intercompanyActorSchema,
  intercompanyCommandSchema,
  intercompanyProjectSchema,
  intercompanySnapshot,
  parseIntercompanyEntries,
  type Actor,
  type ProjectRef,
} from "./domain";

const RESOURCE = "intercompany-v1";
const errorStatus: Record<string, number> = {
  INTERCOMPANY_INVALID: 400,
  INTERCOMPANY_FORBIDDEN: 403,
  INTERCOMPANY_NOT_FOUND: 404,
  INTERCOMPANY_PROJECT_NOT_FOUND: 404,
  INTERCOMPANY_CONFLICT: 409,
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
    return intercompanySnapshot(readLocalSnapshot(RESOURCE, parseIntercompanyEntries).payload);
  }
  const pool = await getReadyPool();
  const result = await pool.query<{ entries: unknown }>(
    "SELECT entries FROM papot_intercompany_state WHERE scope = 'global'",
  );
  if (!result.rows[0]) throw new Error("INTERCOMPANY_UNAVAILABLE");
  return intercompanySnapshot(parseIntercompanyEntries(result.rows[0].entries));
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
  const mutate = (entries: ReturnType<typeof parseIntercompanyEntries>) => {
    const next = applyIntercompanyCommand(entries, command, actor, project);
    intercompanySnapshot(next);
    return next;
  };

  if (isLocalStorageMode()) {
    await mutateLocalSnapshot(RESOURCE, parseIntercompanyEntries, ({ payload }) => ({
      payload: mutate(payload),
      result: undefined,
    }));
    return;
  }
  const pool = await getReadyPool();
  await withServerDbTransaction(async (client) => {
    const result = await client.query<{ entries: unknown }>(
      "SELECT entries FROM papot_intercompany_state WHERE scope = 'global' FOR UPDATE",
    );
    if (!result.rows[0]) throw new Error("INTERCOMPANY_UNAVAILABLE");
    const entries = parseIntercompanyEntries(result.rows[0].entries);
    const next = mutate(entries);
    if (next !== entries) {
      await client.query(
        "UPDATE papot_intercompany_state SET entries = $1::jsonb WHERE scope = 'global'",
        [JSON.stringify(next)],
      );
    }
  }, pool);
}
