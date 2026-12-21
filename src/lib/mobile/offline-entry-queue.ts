export type OfflineEntryDraft = {
  ownerUserId: string;
  id: string;
  createdAt: string;
  rawText: string;
  priority: "NORMAL" | "URGENT";
  tagIds: string[];
  clientId: string;
  commercialCaseId: string;
  chantierId?: string;
  files: File[];
};

const DB_NAME = "papot-agencement-mobile";
const DB_VERSION = 1;
const STORE = "entry-queue";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("OFFLINE_DB_OPEN_FAILED"));
  });
}

export const OFFLINE_ENTRY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export function isOfflineEntryExpired(createdAt: string, now: number): boolean {
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && now - created >= OFFLINE_ENTRY_RETENTION_MS;
}

async function writeQueue<T>(action: (store: IDBObjectStore) => () => T): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error("OFFLINE_DB_WRITE_FAILED"));
      const result = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result());
    });
  } finally {
    db.close();
  }
}

export function queueOfflineEntry(draft: OfflineEntryDraft): Promise<void> {
  return writeQueue((store) => {
    store.put(draft);
    return () => undefined;
  });
}

// Read and purge in the same transaction so an expired draft never enters a sync batch.
export function readOfflineEntryQueue(
  ownerUserId: string,
  now = Date.now(),
): Promise<{ pending: OfflineEntryDraft[]; expiredCount: number }> {
  return writeQueue((store) => {
    const pending: OfflineEntryDraft[] = [];
    let expiredCount = 0;
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      const draft = cursor.value as OfflineEntryDraft;
      if (draft.ownerUserId === ownerUserId) {
        if (isOfflineEntryExpired(draft.createdAt, now)) {
          cursor.delete();
          expiredCount++;
        } else {
          pending.push(draft);
        }
      }
      cursor.continue();
    };
    return () => ({
      pending: pending.sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      expiredCount,
    });
  });
}

export function removeOfflineEntry(id: string, ownerUserId: string): Promise<void> {
  return writeQueue((store) => {
    const current = store.get(id);
    current.onsuccess = () => {
      if (current.result?.ownerUserId === ownerUserId) store.delete(id);
    };
    return () => undefined;
  });
}

export type MobileEntryCapturePayload = {
  requestId: string;
  ownerUserId: string;
  rawText: string;
  priority: "NORMAL" | "URGENT";
  tagIds: string[];
  clientId: string | null;
  commercialCaseId: string | null;
  chantierId: string | null;
  files: Array<{
    name: string;
    type: string;
    base64: string;
  }>;
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

export async function draftToJsonPayload(
  draft: OfflineEntryDraft,
): Promise<MobileEntryCapturePayload> {
  const files = [];
  for (const file of draft.files) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    files.push({
      name: file.name || "piece-jointe",
      type: file.type || "application/octet-stream",
      base64: bytesToBase64(bytes),
    });
  }

  return {
    requestId: draft.id,
    ownerUserId: draft.ownerUserId,
    rawText: draft.rawText,
    priority: draft.priority,
    tagIds: draft.tagIds,
    clientId: draft.clientId || null,
    commercialCaseId: draft.commercialCaseId || null,
    chantierId: draft.chantierId || null,
    files,
  };
}
