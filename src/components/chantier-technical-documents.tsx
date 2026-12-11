"use client";

import { Download, Paperclip } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  TECHNICAL_DOCUMENT_UPLOAD_BYTES,
  TECHNICAL_DOCUMENT_UPLOAD_COUNT,
  type TechnicalDocumentTarget,
  type technicalDocumentView,
} from "@/lib/chantiers/technical-documents";

type DocumentView = ReturnType<typeof technicalDocumentView>;

const messages: Record<string, string> = {
  TECHNICAL_DOCUMENT_TOO_LARGE: "Le dépôt dépasse 50 Mo au total.",
  TECHNICAL_DOCUMENTS_TOO_MANY: "Choisis au maximum 10 fichiers par dépôt.",
  TECHNICAL_DOCUMENT_TYPE_INVALID: "Le nom ou le format d’un fichier n’est pas accepté.",
  TECHNICAL_DOCUMENT_EMPTY: "Un des fichiers est vide.",
  TECHNICAL_ITEM_DOCUMENT_LIMIT: "Cette ligne a atteint sa limite de 100 fichiers.",
  TECHNICAL_ITEM_READ_ONLY: "Cette ligne est en lecture seule.",
  TECHNICAL_ITEM_NOT_FOUND: "Cette ligne n’existe plus.",
  AUTH_REQUIRED: "Reconnecte-toi pour déposer les fichiers.",
  MODULE_FORBIDDEN: "Ton compte n’a pas les droits de modification du chantier.",
};

export function ChantierTechnicalDocuments({
  target,
  itemName,
  initialDocuments,
  canModify,
}: {
  target: TechnicalDocumentTarget;
  itemName: string;
  initialDocuments: DocumentView[];
  canModify: boolean;
}) {
  const titleId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const requestGeneration = useRef(0);
  const [documents, setDocuments] = useState(initialDocuments);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/desktop/chantiers/${target.chantierId}/technique/${target.space}/${target.itemId}/documents`;

  async function upload(files: File[]) {
    if (!canModify || savingRef.current || files.length === 0) return;
    setError(null);
    setStatus(null);
    if (files.length > TECHNICAL_DOCUMENT_UPLOAD_COUNT) {
      setError(messages.TECHNICAL_DOCUMENTS_TOO_MANY);
      return;
    }
    if (files.reduce((sum, file) => sum + file.size, 0) > TECHNICAL_DOCUMENT_UPLOAD_BYTES) {
      setError(messages.TECHNICAL_DOCUMENT_TOO_LARGE);
      return;
    }
    savingRef.current = true;
    requestGeneration.current += 1;
    setSaving(true);
    try {
      const form = new FormData();
      for (const file of files) form.append("files", file);
      const response = await fetch(endpoint, { method: "POST", body: form });
      if (response.status === 413) throw new Error("TECHNICAL_DOCUMENT_TOO_LARGE");
      const data = (await response.json()) as { documents?: DocumentView[]; error?: string };
      if (!response.ok || !data.documents) throw new Error(data.error ?? "");
      setDocuments(data.documents);
      setStatus(files.length === 1 ? "Fichier déposé." : `${files.length} fichiers déposés.`);
    } catch (cause) {
      const code = cause instanceof Error ? cause.message : "";
      setError(messages[code] ?? "Dépôt impossible. Vérifie la liste puis réessaie si besoin.");
    } finally {
      savingRef.current = false;
      setSaving(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <details
      className="chantierTechDocuments"
      onToggle={(event) => {
        if (!event.currentTarget.open || savingRef.current) return;
        const generation = ++requestGeneration.current;
        void fetch(endpoint, { cache: "no-store" })
          .then(async (response) => {
            if (!response.ok || savingRef.current) return;
            const data = (await response.json()) as { documents?: DocumentView[] };
            if (data.documents && generation === requestGeneration.current) {
              setDocuments(data.documents);
            }
          })
          .catch(() => undefined);
      }}
    >
      <summary aria-label={`Fichiers de ${itemName}`} id={titleId}>
        <Paperclip size={14} /> Fichiers
        {documents.length > 0 ? <small>{documents.length}</small> : null}
      </summary>
      <section
        aria-labelledby={titleId}
        className="chantierTechDocumentBody"
        onDragOver={(event) => {
          if (Array.from(event.dataTransfer.types).includes("Files")) {
            event.preventDefault();
          }
        }}
        onDrop={(event) => {
          if (!Array.from(event.dataTransfer.types).includes("Files")) return;
          event.preventDefault();
          void upload(Array.from(event.dataTransfer.files));
        }}
      >
        {canModify ? (
          <div className="chantierTechDocumentUpload">
            <input
              ref={inputRef}
              type="file"
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.currentTarget.files ?? []);
                event.currentTarget.value = "";
                void upload(files);
              }}
            />
            <button type="button" disabled={saving} onClick={() => inputRef.current?.click()}>
              {saving ? "Dépôt en cours…" : "Ajouter des fichiers"}
            </button>
            <small>Ou glisse-les ici. 10 fichiers et 50 Mo au total par dépôt.</small>
          </div>
        ) : null}
        {documents.length ? (
          <ul>
            {documents.map((document) => (
              <li key={document.id}>
                <span title={document.fileName}>{document.fileName}</span>
                <a
                  href={`${endpoint}?documentId=${encodeURIComponent(document.id)}`}
                  aria-label={`Télécharger ${document.fileName}`}
                >
                  <Download size={15} /> Télécharger
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <small>Aucun fichier sur cette ligne.</small>
        )}
        {status ? <p role="status">{status}</p> : null}
        {error ? <p role="alert">{error}</p> : null}
      </section>
      <style jsx>{`
        .chantierTechDocuments {
          grid-column: 1 / -1;
          min-width: 0;
        }
        summary,
        .chantierTechDocumentUpload,
        li,
        a {
          display: flex;
          align-items: center;
          gap: 7px;
        }
        summary {
          width: fit-content;
          cursor: pointer;
          color: #6351bf;
          font-weight: 750;
          font-size: 12px;
          padding: 3px 0;
        }
        summary small {
          color: #6351bf;
          border-radius: 9px;
          background: #f1ecff;
          padding: 0 5px;
        }
        .chantierTechDocumentBody {
          display: grid;
          gap: 7px;
          margin-top: 5px;
          padding: 8px;
          background: #faf8fd;
          border: 1px solid #e8e3ed;
          border-radius: 8px;
        }
        .chantierTechDocumentUpload {
          flex-wrap: wrap;
        }
        ul {
          display: grid;
          gap: 5px;
          padding: 0;
          margin: 0;
        }
        li {
          min-width: 0;
          justify-content: space-between;
          font-size: 12px;
          padding: 4px 0;
        }
        li span {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        li a {
          color: #6351bf;
          font-weight: 700;
        }
        p {
          margin: 0;
          font-size: 12px;
        }
        p[role="alert"] {
          color: #a1283a;
        }
      `}</style>
    </details>
  );
}
