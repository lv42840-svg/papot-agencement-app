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
  Trash2,
  WifiOff,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  draftToJsonPayload,
  isOfflineEntryExpired,
  readOfflineEntryQueue,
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
  const [queued, setQueued] = useState<OfflineEntryDraft[]>([]);
  const [expiredCount, setExpiredCount] = useState(0);
  const [showQueue, setShowQueue] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const queueBusy = useRef(false);
  const cameraRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<HTMLInputElement>(null);

  const refreshQueue = useCallback(async () => {
    const state = await readOfflineEntryQueue(userId);
    setQueued(state.pending);
    if (state.expiredCount) setExpiredCount((count) => count + state.expiredCount);
    return state.pending;
  }, [userId]);

  const syncQueuedEntries = useCallback(async () => {
    if (!navigator.onLine || queueBusy.current) return;
    queueBusy.current = true;
    setSyncing(true);
    setError(null);
    setSuccess(false);
    try {
      const pending = await refreshQueue();
      let pushed = 0;
      let failed = 0;
      for (const draft of pending) {
        if (isOfflineEntryExpired(draft.createdAt, Date.now())) continue;
        try {
          await sendDraft(draft);
          await removeOfflineEntry(draft.id, userId);
          pushed++;
        } catch {
          failed++;
        }
      }
      await refreshQueue();
      if (failed) {
        setError("Des entrées restent en attente. Tu peux réessayer ou les retirer de la file.");
      } else if (pushed) {
        setSuccess(true);
      }
    } catch {
      setError("Impossible de lire la file des entrées en attente.");
    } finally {
      queueBusy.current = false;
      setSyncing(false);
    }
  }, [refreshQueue, userId]);

  useEffect(() => {
    setOnline(navigator.onLine);
    const refresh = () => {
      if (queueBusy.current || document.visibilityState === "hidden") return;
      void refreshQueue().catch(() =>
        setError("Impossible de lire la file des entrées en attente."),
      );
    };
    refresh();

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
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [refreshQueue, syncQueuedEntries]);

  async function discardDraft(draft: OfflineEntryDraft) {
    if (queueBusy.current) return;
    if (
      !window.confirm("Supprimer définitivement cette entrée non envoyée et ses pièces jointes ?")
    ) {
      return;
    }
    queueBusy.current = true;
    setRemovingId(draft.id);
    try {
      await removeOfflineEntry(draft.id, userId);
      await refreshQueue();
      setError(null);
    } catch {
      setError("Impossible de retirer cette entrée pour le moment.");
    } finally {
      setRemovingId(null);
      queueBusy.current = false;
    }
  }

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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rawText.trim() || queueBusy.current) return;
    queueBusy.current = true;
    setBusy(true);
    setError(null);
    setSuccess(false);

    let savedLocally = false;
    try {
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
      savedLocally = true;
      resetForm();
      if (navigator.onLine) {
        await sendDraft(draft);
        await removeOfflineEntry(draft.id, userId);
        setSuccess(true);
      }
    } catch {
      setError(
        savedLocally
          ? "L’entrée est en attente sur cet appareil. Tu peux réessayer depuis la file."
          : "Impossible d’enregistrer l’entrée sur cet appareil. Le formulaire est conservé.",
      );
    } finally {
      setOnline(navigator.onLine);
      await refreshQueue().catch(() => undefined);
      setBusy(false);
      queueBusy.current = false;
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
      {queued.length > 0 ? (
        <section className="mobileCaptureQueue" aria-label="Entrées en attente">
          <div className="mobileCaptureQueueHeader">
            <strong>
              {queued.length} entrée{queued.length > 1 ? "s" : ""} en attente
            </strong>
            <div className="mobileCaptureQueueActions">
              <button
                type="button"
                aria-expanded={showQueue}
                onClick={() => setShowQueue((current) => !current)}
              >
                Gérer
              </button>
              <button
                type="button"
                disabled={!online || busy || syncing || !!removingId}
                onClick={() => void syncQueuedEntries()}
              >
                <RefreshCw size={15} /> {syncing ? "Synchronisation..." : "Synchroniser"}
              </button>
            </div>
          </div>
          <span>Les entrées non envoyées sont supprimées au bout de 7 jours.</span>
          {showQueue ? (
            <ul className="mobileCaptureQueueList">
              {queued.map((draft) => (
                <li key={draft.id}>
                  <span>{draft.rawText}</span>
                  <button
                    type="button"
                    disabled={busy || syncing || !!removingId}
                    aria-label={`Retirer l’entrée : ${draft.rawText}`}
                    onClick={() => void discardDraft(draft)}
                  >
                    <Trash2 size={15} /> Retirer
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
      {expiredCount ? (
        <div className="mobileCaptureMessage isOffline" role="status">
          {expiredCount === 1
            ? "1 entrée non envoyée a été supprimée après 7 jours."
            : `${expiredCount} entrées non envoyées ont été supprimées après 7 jours.`}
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

        <button
          className="mobileSubmitButton"
          type="submit"
          disabled={busy || syncing || !!removingId || !rawText.trim()}
        >
          <Send size={18} />{" "}
          {busy ? "Enregistrement..." : online ? "Envoyer l’entrée" : "Garder hors ligne"}
        </button>
      </form>
    </main>
  );
}

async function sendDraft(draft: OfflineEntryDraft): Promise<void> {
  const response = await fetch("/api/mobile/entries/capture", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(await draftToJsonPayload(draft)),
  });
  const result = (await response.json()) as { focusEntryId?: string };
  if (!response.ok || !result.focusEntryId) throw new Error("CAPTURE_NOT_CONFIRMED");
}
