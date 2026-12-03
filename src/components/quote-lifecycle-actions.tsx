"use client";

import { Copy, GitBranch, History, Trash2 } from "lucide-react";
import { useState } from "react";
import type { ClientType } from "@/lib/clients/domain";
import { quoteHref } from "@/lib/quotes/navigation";
import { quoteRevisionHeaders } from "@/lib/quotes/concurrency";
import type { NativeQuoteRecord, NativeQuotesPayload } from "@/lib/quotes/store";

export type QuoteDuplicationClient = {
  id: string;
  name: string;
  type: ClientType;
  location: string;
};

const CLIENT_TYPE_LABELS: Record<ClientType, string> = {
  PARTICULIER: "Particulier",
  ENTREPRISE: "Entreprise",
  COLLECTIVITE: "Collectivité",
  AUTRE: "Autre",
};

type LifecycleAction = "createVersion" | "createVariant" | "duplicateQuote";

type LifecycleResponse = {
  payload?: NativeQuotesPayload;
  focusQuoteId?: string;
  error?: string;
};

function errorLabel(code: string): string {
  if (code === "QUOTE_VERSION_CONFLICT")
    return "Ce devis a été modifié ailleurs. Recharge-le avant de recommencer.";
  if (code === "QUOTE_VERSION_SOURCE_OUTDATED") {
    return "Cette version n’est plus la version courante. Ouvre la dernière version pour continuer.";
  }
  if (code === "QUOTE_VERSION_SOURCE_CLOSED") {
    return "Un devis accepté ou annulé ne peut pas être remplacé par une nouvelle version.";
  }
  if (code === "SPECIAL_PERMISSION_FORBIDDEN")
    return "Ton profil ne permet pas de créer une affaire pour cette copie.";
  if (code === "QUOTE_CLIENT_UNAVAILABLE")
    return "Ce client n’est plus disponible. Recharge le devis et sélectionne un autre client.";
  if (code === "MODULE_FORBIDDEN") return "Ton profil n’autorise pas la modification des devis.";
  return "La nouvelle copie du devis n’a pas pu être créée.";
}

export function QuoteLifecycleActions({
  quote,
  canWrite,
  clients,
  currentAffairClientId,
  currentAffairIsActive,
}: {
  quote: NativeQuoteRecord;
  canWrite: boolean;
  clients: QuoteDuplicationClient[];
  currentAffairClientId: string | null;
  currentAffairIsActive: boolean;
}) {
  const [working, setWorking] = useState<LifecycleAction | "deleteDraft" | null>(null);
  const [error, setError] = useState("");
  const isPrevious = quote.status === "SUPERSEDED";
  const [duplication, setDuplication] = useState<{ clientId: string; draftId: string } | null>(
    null,
  );
  const [query, setQuery] = useState("");
  const displayedClients = clients.filter(
    (client) =>
      client.id === duplication?.clientId ||
      `${client.name} ${client.location} ${CLIENT_TYPE_LABELS[client.type]}`
        .toLocaleLowerCase("fr")
        .includes(query.trim().toLocaleLowerCase("fr")),
  );

  function openDuplication() {
    setError("");
    setQuery("");
    setDuplication({
      clientId: clients.some((client) => client.id === quote.model.clientId)
        ? quote.model.clientId
        : "",
      draftId: window.crypto.randomUUID(),
    });
  }

  async function run(action: LifecycleAction) {
    if (!canWrite || working || (isPrevious && action !== "duplicateQuote")) return;
    if (action === "duplicateQuote" && !duplication?.clientId) return;
    setWorking(action);
    setError("");
    try {
      const response = await fetch(`/api/desktop/quotes/${quote.id}/lifecycle`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...quoteRevisionHeaders(quote.updatedAt),
        },
        body: JSON.stringify(action === "duplicateQuote" ? { action, ...duplication } : { action }),
      });
      const data = (await response.json()) as LifecycleResponse;
      if (!response.ok || !data.payload || !data.focusQuoteId) {
        setError(errorLabel(data.error ?? "QUOTE_LIFECYCLE_FAILED"));
        return;
      }
      window.location.assign(quoteHref(data.focusQuoteId));
    } catch {
      setError("La nouvelle copie du devis n’a pas pu être créée.");
    } finally {
      setWorking(null);
    }
  }

  async function deleteDraft() {
    if (!canWrite || working || quote.status !== "DRAFT") return;
    if (
      !window.confirm(
        `Supprimer définitivement le brouillon « ${quote.model.subject} » (${quote.variantName}, V${quote.version}) ? Cette action est irréversible.`,
      )
    )
      return;
    setWorking("deleteDraft");
    setError("");
    try {
      const response = await fetch("/api/desktop/quotes", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...quoteRevisionHeaders(quote.updatedAt),
        },
        body: JSON.stringify({ action: "deleteDraft", quoteId: quote.id }),
      });
      const data = (await response.json()) as LifecycleResponse;
      if (!response.ok || !data.payload) {
        setError(
          data.error === "QUOTE_NOT_EDITABLE"
            ? "Ce devis n’est plus un brouillon et ne peut pas être supprimé."
            : data.error === "QUOTE_VERSION_CONFLICT" || data.error === "MODULE_FORBIDDEN"
              ? errorLabel(data.error)
              : "Le brouillon n’a pas pu être supprimé. Recharge la page avant de réessayer.",
        );
        return;
      }
      window.location.assign("/devis");
    } catch {
      setError("La suppression n’a pas pu être confirmée. Recharge la page avant de réessayer.");
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="quoteLifecycleActions">
      <div className="quoteLifecycleIdentity">
        <strong>{quote.variantName}</strong>
        <span>
          V{quote.version} ·{" "}
          {isPrevious ? "Version précédente en lecture seule" : "version courante"}
        </span>
      </div>
      <div className="quoteLifecycleButtons">
        {!isPrevious && (
          <>
            <button
              className="secondaryButton"
              type="button"
              disabled={
                !canWrite ||
                Boolean(working) ||
                quote.status === "ACCEPTED" ||
                quote.status === "CANCELLED"
              }
              onClick={() => void run("createVersion")}
            >
              <History size={14} /> {working === "createVersion" ? "Création…" : "Nouvelle version"}
            </button>
            <button
              className="secondaryButton"
              type="button"
              disabled={!canWrite || Boolean(working)}
              onClick={() => void run("createVariant")}
            >
              <GitBranch size={14} />{" "}
              {working === "createVariant" ? "Création…" : "Nouvelle variante"}
            </button>
          </>
        )}
        <button
          className="secondaryButton"
          type="button"
          disabled={!canWrite || Boolean(working) || clients.length === 0}
          aria-expanded={Boolean(duplication)}
          onClick={openDuplication}
        >
          <Copy size={14} /> {working === "duplicateQuote" ? "Duplication…" : "Dupliquer"}
        </button>
        {canWrite && quote.status === "DRAFT" ? (
          <button
            className="secondaryButton quoteDeleteDraft"
            type="button"
            disabled={Boolean(working)}
            onClick={() => void deleteDraft()}
          >
            <Trash2 size={14} />{" "}
            {working === "deleteDraft" ? "Suppression…" : "Supprimer le brouillon"}
          </button>
        ) : null}
      </div>
      {duplication ? (
        <form
          className="quoteDuplicationForm"
          aria-label="Dupliquer le devis"
          onSubmit={(event) => {
            event.preventDefault();
            void run("duplicateQuote");
          }}
        >
          <label>
            Rechercher un client
            <input value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <label>
            Client du nouveau devis
            <select
              required
              disabled={Boolean(working)}
              value={duplication.clientId}
              onChange={(event) =>
                setDuplication({
                  clientId: event.target.value,
                  draftId: window.crypto.randomUUID(),
                })
              }
            >
              <option value="">Choisir un client</option>
              {displayedClients.map((client) => (
                <option key={client.id} value={client.id}>
                  {[client.name, CLIENT_TYPE_LABELS[client.type], client.location]
                    .filter(Boolean)
                    .join(" · ")}
                </option>
              ))}
            </select>
          </label>
          <p>
            {duplication.clientId &&
            (!currentAffairIsActive ||
              duplication.clientId !== currentAffairClientId ||
              duplication.clientId !== quote.model.clientId)
              ? "Une nouvelle affaire sera créée pour ce brouillon. Le chantier et le devis d’origine resteront inchangés."
              : "Le devis d’origine restera inchangé."}{" "}
            Vérifie la TVA et les conditions de règlement avant envoi.
          </p>
          <div className="quoteLifecycleButtons">
            <button
              type="button"
              className="secondaryButton"
              disabled={Boolean(working)}
              onClick={() => {
                setDuplication(null);
                setError("");
              }}
            >
              Annuler
            </button>
            <button
              type="submit"
              className="primaryButton"
              disabled={Boolean(working) || !duplication.clientId}
            >
              Créer le brouillon
            </button>
          </div>
        </form>
      ) : null}
      {error ? (
        <div className="quoteLifecycleError" role="alert">
          {error}
        </div>
      ) : null}

      <style jsx>{`
        .quoteLifecycleActions {
          display: grid;
          grid-template-columns: minmax(180px, 1fr) auto;
          align-items: center;
          gap: 10px 16px;
          padding: 10px 12px;
          border: 1px solid #ded7ed;
          border-radius: 10px;
          background: #faf8ff;
        }
        .quoteLifecycleIdentity {
          display: grid;
          gap: 2px;
        }
        .quoteLifecycleIdentity strong {
          font-size: 12px;
        }
        .quoteLifecycleIdentity span {
          color: var(--muted);
          font-size: 10px;
        }
        .quoteLifecycleButtons {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 7px;
          flex-wrap: wrap;
        }
        .quoteLifecycleButtons button {
          display: inline-flex;
          align-items: center;
          gap: 5px;
        }
        .quoteLifecycleButtons .quoteDeleteDraft {
          color: #9c3434;
          border-color: #e8bcbc;
        }
        .quoteDuplicationForm {
          grid-column: 1 / -1;
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr));
          gap: 8px;
        }
        .quoteDuplicationForm label {
          display: grid;
          gap: 4px;
        }
        .quoteDuplicationForm input,
        .quoteDuplicationForm select {
          min-width: 0;
          width: 100%;
        }
        .quoteDuplicationForm p,
        .quoteDuplicationForm .quoteLifecycleButtons {
          grid-column: 1 / -1;
        }
        .quoteDuplicationForm p {
          margin: 0;
          font-size: 12px;
        }
        .quoteLifecycleError {
          grid-column: 1 / -1;
          padding: 7px 9px;
          border-radius: 7px;
          background: #fff0f0;
          color: #9c3434;
          font-size: 10px;
          font-weight: 700;
        }
        @media (max-width: 760px) {
          .quoteLifecycleActions {
            grid-template-columns: 1fr;
          }
          .quoteLifecycleButtons {
            justify-content: flex-start;
          }
        }
      `}</style>
    </div>
  );
}
