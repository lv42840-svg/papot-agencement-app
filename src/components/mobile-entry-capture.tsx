"use client";

import Link from "next/link";
import { EntryLinkFields, type EntryLink, type EntryLinkContext } from "./entry-link-fields";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  FilePlus2,
  RefreshCw,
  Send,
  WifiOff,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  draftToJsonPayload,
  listOfflineEntries,
  queueOfflineEntry,
  removeOfflineEntry,
  type OfflineEntryDraft,
} from "@/lib/mobile/offline-entry-queue";

type ContextPayload = EntryLinkContext & {
  tags: Array<{ id: string; label: string; active: boolean; sortOrder: number }>;
  error?: string;
};

export function MobileEntryCapture({ userId }: { userId: string }) {
  const [context, setContext] = useState<ContextPayload | null>(null);
  const [rawText, setRawText] = useState("");
  const [priority, setPriority] = useState<"NORMAL" | "URGENT">("NORMAL");
  const [tagIds, setTagIds] = useState<string[]>([]);
  const [link, setLink] = useState<EntryLink>({
    clientId: "",
    commercialCaseId: "",
    chantierId: "",
  });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [online, setOnline] = useState(true);
  const [queuedCount, setQueuedCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);

  const refreshQueuedCount = useCallback(async () => {
    const queued = await listOfflineEntries(userId);
    setQueuedCount(queued.length);
  }, [userId]);

  const syncQueuedEntries = useCallback(async () => {
    if (!navigator.onLine) return;
    setSyncing(true);
    setError(null);
    try {
      const queued = await listOfflineEntries(userId);
      for (const draft of queued) {
        await queueOfflineEntry(draft);
        const response = await fetch("/api/mobile/entries/capture", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(await draftToJsonPayload(draft)),
        });
        if (!response.ok) {
          const body = (await response.json()) as { error?: string };
          throw new Error(body.error ?? "Synchronisation impossible");
        }
        await removeOfflineEntry(draft.id, userId);
      }
      await refreshQueuedCount();
      if (queued.length > 0) setSuccess(true);
    } catch (syncError) {
      setError(syncError instanceof Error ? syncError.message : "Synchronisation impossible");
    } finally {
      setSyncing(false);
    }
  }, [refreshQueuedCount, userId]);

  useEffect(() => {
    setOnline(navigator.onLine);
    void refreshQueuedCount();

    // Remove the legacy shared customer cache; never load it for another account.
    localStorage.removeItem("papot-mobile-entry-context");

    void fetch("/api/mobile/entries/context", { cache: "no-store" })
      .then(async (response) => {
        const body = (await response.json()) as ContextPayload;
        if (!response.ok) throw new Error(body.error ?? "Chargement impossible");
        setContext(body);
      })
      .catch(() => undefined);

    const handleOnline = () => {
      setOnline(true);
      void syncQueuedEntries();
    };
    const handleOffline = () => setOnline(false);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshQueuedCount, syncQueuedEntries]);

  function addFiles(next: File[]) {
    setFiles((current) => [...current, ...next].slice(0, 12));
  }

  function resetForm() {
    setRawText("");
    setPriority("NORMAL");
    setTagIds([]);
    setLink({ clientId: "", commercialCaseId: "", chantierId: "" });
    setFiles([]);
  }

  async function saveOfflineDraft(): Promise<void> {
    const draft: OfflineEntryDraft = {
      ownerUserId: userId,
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      rawText,
      priority,
      tagIds,
      ...link,
      files,
    };
    await queueOfflineEntry(draft);
    await refreshQueuedCount();
    resetForm();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rawText.trim()) return;
    setBusy(true);
    setError(null);
    setSuccess(false);

    try {
      if (!navigator.onLine) {
        await saveOfflineDraft();
        return;
      }

      const draft: OfflineEntryDraft = {
        ownerUserId: userId,
        id: crypto.randomUUID(),
        createdAt: new Date().toISOString(),
        rawText,
        priority,
        tagIds,
        ...link,
        files,
      };
      await queueOfflineEntry(draft);
      const response = await fetch("/api/mobile/entries/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(await draftToJsonPayload(draft)),
      });
      const body = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? "Envoi impossible");
      await removeOfflineEntry(draft.id, userId);
      await refreshQueuedCount();
      resetForm();
      setSuccess(true);
    } catch (submitError) {
      if (!navigator.onLine || submitError instanceof TypeError) {
        await refreshQueuedCount();
        resetForm();
        setOnline(false);
      } else {
        setError(submitError instanceof Error ? submitError.message : "Envoi impossible");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mobileCapturePage">
      <header className="mobileCaptureHeader">
        <div>
          <strong>PAPOT AGENCEMENT</strong>
          <span>Nouvelle entrée</span>
        </div>
        <Link href="/entrees">Entrées</Link>
      </header>

      {!online ? (
        <div className="mobileCaptureMessage isOffline">
          <WifiOff size={18} /> Hors ligne. Les captures restent sur l’iPhone.
        </div>
      ) : null}
      {queuedCount > 0 ? (
        <div className="mobileCaptureQueue">
          <strong>
            {queuedCount} entrée{queuedCount > 1 ? "s" : ""} en attente
          </strong>
          <button
            type="button"
            disabled={!online || syncing}
            onClick={() => void syncQueuedEntries()}
          >
            <RefreshCw size={15} /> {syncing ? "Synchronisation..." : "Synchroniser"}
          </button>
        </div>
      ) : null}
      {error ? <div className="mobileCaptureMessage isError">{error}</div> : null}
      {success ? (
        <div className="mobileCaptureMessage isSuccess">
          <CheckCircle2 size={18} /> Entrée envoyée.
        </div>
      ) : null}

      <form className="mobileCaptureCard" onSubmit={submit}>
        <label className="mobileCaptureField">
          <span>Qu’est-ce qu’il faut noter ? *</span>
          <textarea
            value={rawText}
            onChange={(event) => setRawText(event.target.value)}
            rows={5}
            placeholder="Ex. chantier Dupont, prévoir retour SAV porte meuble..."
            required
          />
        </label>

        <button
          type="button"
          className={`mobileUrgentButton${priority === "URGENT" ? " isActive" : ""}`}
          onClick={() => setPriority((current) => (current === "URGENT" ? "NORMAL" : "URGENT"))}
        >
          <AlertTriangle size={16} /> Urgent
        </button>

        {context ? (
          <EntryLinkFields context={context} value={link} onChange={setLink} disabled={busy} />
        ) : null}

        <div className="mobileCaptureTags">
          {(context?.tags ?? []).map((tag) => (
            <button
              type="button"
              key={tag.id}
              className={tagIds.includes(tag.id) ? "isSelected" : ""}
              onClick={() =>
                setTagIds((current) =>
                  current.includes(tag.id)
                    ? current.filter((id) => id !== tag.id)
                    : [...current, tag.id],
                )
              }
            >
              {tag.label}
            </button>
          ))}
        </div>

        <div className="mobileCaptureFiles">
          <input
            ref={cameraRef}
            hidden
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.currentTarget.value = "";
            }}
          />
          <input
            ref={filesRef}
            hidden
            type="file"
            multiple
            accept="image/*,application/pdf"
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []));
              event.currentTarget.value = "";
            }}
          />
          <button type="button" onClick={() => cameraRef.current?.click()}>
            <Camera size={17} /> Photo
          </button>
          <button type="button" onClick={() => filesRef.current?.click()}>
            <FilePlus2 size={17} /> Fichiers
          </button>
        </div>

        {files.length > 0 ? (
          <div className="mobilePendingFiles">
            {files.map((file, index) => (
              <button
                type="button"
                key={`${file.name}-${index}`}
                onClick={() => setFiles((current) => current.filter((_, i) => i !== index))}
              >
                {file.name} ×
              </button>
            ))}
          </div>
        ) : null}

        <button className="mobileSubmitButton" type="submit" disabled={busy || !rawText.trim()}>
          <Send size={18} />{" "}
          {busy ? "Enregistrement..." : online ? "Envoyer l’entrée" : "Garder hors ligne"}
        </button>
      </form>
    </main>
  );
}
