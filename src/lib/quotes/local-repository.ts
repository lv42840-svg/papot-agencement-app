import "server-only";

import { mutateLocalSnapshot, readLocalSnapshot } from "@/lib/local-db/runtime";
import type { QuotesRepository } from "./repository";
import { parseNativeQuotesPayload, type NativeQuotesPayload } from "./store";

const RESOURCE_KEY = "quotes";

export function loadLocalQuotesPayload(): NativeQuotesPayload {
  return readLocalSnapshot(RESOURCE_KEY, parseNativeQuotesPayload).payload;
}

export function createLocalQuotesRepository(resourceKey = RESOURCE_KEY): QuotesRepository {
  return {
    async load() {
      return readLocalSnapshot(resourceKey, parseNativeQuotesPayload).payload;
    },

    async mutate(transform) {
      return mutateLocalSnapshot(resourceKey, parseNativeQuotesPayload, async ({ payload }) => {
        const mutation = await transform(structuredClone(payload));
        const result = {
          payload: parseNativeQuotesPayload(mutation.payload),
          focusQuoteId: mutation.focusQuoteId,
        };
        return {
          payload: result.payload,
          result,
          persist: mutation.shouldPersist !== false,
        };
      });
    },
  };
}
