import "server-only";

import { isLocalStorageMode } from "@/lib/local-db/runtime";
import { getServerDbPool, runServerDbMigrations } from "@/lib/server-db";
import { ensureQuotesPostgresCutover } from "./cutover";
import { createLocalQuotesRepository, loadLocalQuotesPayload } from "./local-repository";
import { createPostgresQuotesRepository } from "./postgres-repository";
import { normalizeQuotePricingAfterModelMutation } from "./pricing-integrity";
import type { QuotesRepository } from "./repository";

function normalizedRepository(repository: QuotesRepository): QuotesRepository {
  return {
    load: () => repository.load(),
    mutate: (transform) =>
      repository.mutate(async (payload) => {
        const mutation = await transform(payload);
        return {
          ...mutation,
          payload:
            mutation.focusQuoteId && !mutation.preservePricing
              ? normalizeQuotePricingAfterModelMutation(mutation.payload, mutation.focusQuoteId)
              : mutation.payload,
        };
      }),
  };
}

export function createQuotesRepository(
  scope: "quotes" | "direct-invoice" = "quotes",
): QuotesRepository {
  if (isLocalStorageMode()) return normalizedRepository(createLocalQuotesRepository(scope));

  let repositoryPromise: Promise<QuotesRepository> | null = null;
  const initialize = () => {
    repositoryPromise ??= (async () => {
      const pool = getServerDbPool();
      await runServerDbMigrations(pool);
      if (scope === "direct-invoice") {
        return normalizedRepository(
          createPostgresQuotesRepository(pool, "papot_direct_invoice_editors_state"),
        );
      }
      await ensureQuotesPostgresCutover({
        pool,
        acquireSource: async () => loadLocalQuotesPayload(),
      });
      return normalizedRepository(createPostgresQuotesRepository(pool));
    })();
    return repositoryPromise;
  };

  return {
    async load() {
      return (await initialize()).load();
    },
    async mutate(transform) {
      return (await initialize()).mutate(transform);
    },
  };
}
