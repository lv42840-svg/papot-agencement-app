"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { ChantierEntrySummary } from "@/lib/entries/chantier-entries";

const labels = { TO_QUALIFY: "À qualifier", ASSIGNED: "En cours", DONE: "Terminée" };

export function ChantierEntryTasks({ chantierId }: { chantierId: string }) {
  const [entries, setEntries] = useState<ChantierEntrySummary[]>();
  const [error, setError] = useState(false);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/desktop/chantiers/${encodeURIComponent(chantierId)}/entries`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          setHidden(true);
          return;
        }
        if (!response.ok) throw new Error();
        const result = (await response.json()) as { entries: ChantierEntrySummary[] };
        setEntries(result.entries);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError(true);
      });
    return () => controller.abort();
  }, [chantierId]);
  if (hidden) return null;
  const open = entries?.filter((entry) => entry.status !== "DONE");
  const done = entries?.filter((entry) => entry.status === "DONE");
  const render = (items: ChantierEntrySummary[]) => (
    <div className="chantierAdminQuotes">
      {items.map((entry) => (
        <article key={entry.id}>
          <div>
            <Link href={`/entrees?entree=${entry.id}`}>
              <strong>{entry.label}</strong>
            </Link>
            <small>
              {[
                labels[entry.status],
                entry.priority === "URGENT" ? "Urgente" : null,
                entry.assignee,
                entry.dueDate?.split("-").reverse().join("/"),
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </div>
        </article>
      ))}
    </div>
  );
  return (
    <section className="chantierAdminBlock" aria-label="Tâches du chantier">
      <div className="chantierAdminBlockTitle">
        <strong>Tâches du chantier{open?.length ? ` (${open.length})` : ""}</strong>
      </div>
      {error ? (
        <p>Impossible de charger les tâches.</p>
      ) : !entries ? (
        <p>Chargement…</p>
      ) : !entries.length ? (
        <p>Aucune tâche rattachée.</p>
      ) : (
        <>
          {open?.length ? render(open) : <p>Aucune tâche ouverte.</p>}
          {done?.length ? (
            <details>
              <summary>Tâches terminées ({done.length})</summary>
              {render(done)}
            </details>
          ) : null}
        </>
      )}
      <style jsx>{`
        section {
          margin: 0.75rem 0;
          border: 1px solid #d5dce5;
          border-radius: 0.55rem;
          padding: 0.8rem 1rem;
        }
        section > p {
          margin: 0.45rem 0 0;
        }
        article {
          display: flex;
          padding: 0.45rem 0.15rem;
          border-top: 1px solid #d5dce5;
          overflow-wrap: anywhere;
        }
        article > div {
          display: grid;
          gap: 0.25rem;
        }
        details {
          margin-top: 0.55rem;
        }
        summary {
          cursor: pointer;
        }
      `}</style>
    </section>
  );
}
