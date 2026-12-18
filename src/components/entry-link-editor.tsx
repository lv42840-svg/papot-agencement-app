"use client";

import { useEffect, useState } from "react";
import { EntryLinkFields, type EntryLink, type EntryLinkContext } from "./entry-link-fields";
import type { EntryRecord } from "@/lib/entries/domain";

export function EntryLinkEditor({
  entry,
  busy,
  onSave,
}: {
  entry: EntryRecord;
  busy: boolean;
  onSave: (link: EntryLink) => void;
}) {
  const [context, setContext] = useState<EntryLinkContext>();
  const [error, setError] = useState(false);
  const initial = {
    clientId: entry.clientId ?? "",
    commercialCaseId: entry.commercialCaseId ?? "",
    chantierId: entry.chantierId ?? "",
  };
  const [value, setValue] = useState<EntryLink>(initial);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/mobile/entries/context", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        setContext((await response.json()) as EntryLinkContext);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, []);
  const changed =
    value.clientId !== initial.clientId ||
    value.commercialCaseId !== initial.commercialCaseId ||
    value.chantierId !== initial.chantierId;
  return (
    <section className="entriesDetailSection" aria-label="Rattachement de la tâche">
      <strong>Rattachement client / chantier</strong>
      {context ? (
        <>
          <EntryLinkFields context={context} value={value} onChange={setValue} disabled={busy} />
          <button
            type="button"
            className="secondaryButton"
            disabled={busy || !changed}
            onClick={() => onSave(value)}
          >
            Enregistrer le rattachement
          </button>
        </>
      ) : (
        <p>
          {error
            ? "Impossible de charger les clients et chantiers."
            : "Chargement des clients et chantiers…"}
        </p>
      )}
    </section>
  );
}
