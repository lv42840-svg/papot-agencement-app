import "server-only";

import { isLocalStorageMode } from "@/lib/local-db/runtime";

/** The packaged offline desktop must not present a separate, unsynchronised ledger. */
export function sharedIntercompanyAvailable() {
  return process.env.NODE_ENV !== "production" || !isLocalStorageMode();
}
