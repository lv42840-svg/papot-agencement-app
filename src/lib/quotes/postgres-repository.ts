import "server-only";

import type { Pool, PoolClient } from "pg";

import { getServerDbPool } from "../server-db/pool";
import { withServerDbTransaction } from "../server-db/transaction";
import {
  QuotesRepositoryError,
  type QuotesMutationTransform,
  type QuotesRepository,
} from "./repository";
import { parseNativeQuotesPayload } from "./store";

type QuotesStateRow = {
  version: number;
  payload: unknown;
};

type Queryable = Pick<Pool, "query"> | Pick<PoolClient, "query">;

type QuoteStateTable = "papot_quotes_state" | "papot_direct_invoice_editors_state";

async function loadState(queryable: Queryable, table: QuoteStateTable): Promise<QuotesStateRow> {
  const result = await queryable.query<QuotesStateRow>(
    `SELECT version, payload FROM ${table} WHERE scope = 'global'`,
  );
  const row = result.rows[0];
  if (!row) throw new Error("QUOTES_STORAGE_NOT_INITIALIZED");
  return row;
}

export function createPostgresQuotesRepository(
  pool: Pool = getServerDbPool(),
  table: QuoteStateTable = "papot_quotes_state",
): QuotesRepository {
  return {
    async load() {
      const row = await loadState(pool, table);
      return parseNativeQuotesPayload(row.payload);
    },

    async mutate(transform: QuotesMutationTransform) {
      return withServerDbTransaction(async (client) => {
        const locked = await client.query<QuotesStateRow>(
          `
            SELECT version, payload
            FROM ${table}
            WHERE scope = 'global'
            FOR UPDATE
          `,
        );
        const row = locked.rows[0];
        if (!row) throw new Error("QUOTES_STORAGE_NOT_INITIALIZED");

        const mutation = await transform(parseNativeQuotesPayload(row.payload));
        if (mutation.shouldPersist === false) {
          return {
            payload: parseNativeQuotesPayload(mutation.payload),
            focusQuoteId: mutation.focusQuoteId,
          };
        }

        const saved = await client.query<{ payload: unknown }>(
          `
            UPDATE ${table}
            SET version = version + 1,
                payload = $1,
                updated_at = NOW()
            WHERE scope = 'global' AND version = $2
            RETURNING payload
          `,
          [mutation.payload, row.version],
        );
        if (saved.rowCount === 0) {
          throw new QuotesRepositoryError("QUOTES_VERSION_CONFLICT");
        }

        return {
          payload: parseNativeQuotesPayload(saved.rows[0]?.payload),
          focusQuoteId: mutation.focusQuoteId,
        };
      }, pool);
    },
  };
}
