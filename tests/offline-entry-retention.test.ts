import { describe, expect, it } from "vitest";
import {
  OFFLINE_ENTRY_RETENTION_MS,
  isOfflineEntryExpired,
} from "../src/lib/mobile/offline-entry-queue";

describe("expiration des captures non envoyées", () => {
  const birth = Date.UTC(2026, 11, 14, 8, 0, 0);
  const createdAt = new Date(birth).toISOString();
  const exactlySevenDays = birth + 7 * 24 * 60 * 60 * 1000;

  it("conserve l’entrée jusqu’à 7 jours et la fait expirer à partir de cette échéance", () => {
    expect(OFFLINE_ENTRY_RETENTION_MS).toBe(exactlySevenDays - birth);
    expect(isOfflineEntryExpired(createdAt, exactlySevenDays - 1)).toBe(false);
    expect(isOfflineEntryExpired(createdAt, exactlySevenDays)).toBe(true);
    expect(isOfflineEntryExpired(createdAt, exactlySevenDays + 1)).toBe(true);
  });

  it("n’efface pas une entrée sur la base d’une date illisible ou future", () => {
    expect(isOfflineEntryExpired("inconnue", exactlySevenDays)).toBe(false);
    expect(isOfflineEntryExpired(createdAt, birth - 1)).toBe(false);
  });
});
