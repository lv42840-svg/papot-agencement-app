"use client";

import { Download, Eye, Paperclip, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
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
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const pdfDialog = useRef<HTMLDialogElement>(null);
  const previewRequest = useRef<AbortController | null>(null);
  const previewUrl = useRef("");
  const dragDepth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<{ fileName: string; url: string } | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const savingRef = useRef(false);
  const requestGeneration = useRef(0);
  const [documents, setDocuments] = useState(initialDocuments);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/desktop/chantiers/${target.chantierId}/technique/${target.space}/${target.itemId}/documents`;

  useEffect(
    () => () => {
      previewRequest.current?.abort();
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    },
    [],
  );

  useEffect(() => {
    if (preview && !pdfDialog.current?.open) pdfDialog.current?.showModal();
  }, [preview]);

  function documentUrl(document: DocumentView) {
    return `${endpoint}?documentId=${encodeURIComponent(document.id)}`;
  }

  async function openPdf(document: DocumentView) {
    if (previewRequest.current) return;
    const controller = new AbortController();
    previewRequest.current = controller;
    setPreviewing(true);
    setError(null);
    try {
      const response = await fetch(`${documentUrl(document)}&preview=1`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (!response.ok || response.headers.get("content-type") !== "application/pdf") {
        throw new Error("PDF_PREVIEW_FAILED");
      }
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      previewUrl.current = URL.createObjectURL(blob);
      setPreview({ fileName: document.fileName, url: previewUrl.current });
    } catch {
      if (!controller.signal.aborted) {
        setError("Impossible d’afficher ce PDF. Essaie de le télécharger.");
      }
    } finally {
      if (!controller.signal.aborted) setPreviewing(false);
      previewRequest.current = null;
    }
  }

  function closePdf() {
    if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    previewUrl.current = "";
    setPreview(null);
  }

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
      if (detailsRef.current) detailsRef.current.open = true;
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
    <div className="chantierTechDocuments">
      {canModify ? (
        <div
          className={`chantierTechDropZone${dragging ? " isDragging" : ""}`}
          onDragEnter={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            dragDepth.current += 1;
            if (!savingRef.current) setDragging(true);
          }}
          onDragOver={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = savingRef.current ? "none" : "copy";
          }}
          onDragLeave={() => {
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (!dragDepth.current) setDragging(false);
          }}
          onDrop={(event) => {
            if (!Array.from(event.dataTransfer.types).includes("Files")) return;
            event.preventDefault();
            event.stopPropagation();
            dragDepth.current = 0;
            setDragging(false);
            void upload(Array.from(event.dataTransfer.files));
          }}
        >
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
          <button
            type="button"
            aria-label={`Ajouter des fichiers à ${itemName}`}
            disabled={saving}
            onClick={() => inputRef.current?.click()}
          >
            <Upload size={15} aria-hidden="true" />
            <span>
              {saving ? "Dépôt en cours…" : "Glisser les fichiers ici ou cliquer pour les choisir"}
            </span>
          </button>
        </div>
      ) : null}
      <details
        ref={detailsRef}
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
          <Paperclip size={14} aria-hidden="true" /> Fichiers
          {documents.length > 0 ? <small>{documents.length}</small> : null}
        </summary>
        <section aria-labelledby={titleId} className="chantierTechDocumentBody">
          {documents.length ? (
            <ul>
              {documents.map((document) => (
                <li key={document.id}>
                  {/\.pdf$/i.test(document.fileName) ? (
                    <button
                      type="button"
                      className="chantierTechPdf"
                      title={document.fileName}
                      disabled={previewing}
                      aria-label={`Afficher le PDF ${document.fileName}`}
                      onClick={() => void openPdf(document)}
                    >
                      <Eye size={15} aria-hidden="true" /> <span>{document.fileName}</span>
                    </button>
                  ) : (
                    <span title={document.fileName}>{document.fileName}</span>
                  )}
                  <a href={documentUrl(document)} aria-label={`Télécharger ${document.fileName}`}>
                    <Download size={15} aria-hidden="true" /> Télécharger
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <small>Aucun fichier sur cette ligne.</small>
          )}
        </section>
      </details>
      {status ? <p role="status">{status}</p> : null}
      {previewing ? <p role="status">Ouverture du PDF…</p> : null}
      {error ? <p role="alert">{error}</p> : null}
      <dialog ref={pdfDialog} onClose={closePdf} aria-label="Aperçu du PDF">
        {preview ? (
          <>
            <header>
              <strong>{preview.fileName}</strong>
              <button type="button" onClick={() => pdfDialog.current?.close()}>
                Fermer
              </button>
            </header>
            <iframe src={preview.url} title={`PDF : ${preview.fileName}`} />
          </>
        ) : null}
      </dialog>
      <style jsx>{`
        .chantierTechDocuments {
          grid-column: 1 / -1;
          min-width: 0;
        }
        summary,
        .chantierTechPdf,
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
        .chantierTechDropZone {
          margin-bottom: 4px;
          border: 1px dashed #9c8bce;
          border-radius: 8px;
          background: #faf8fd;
        }
        .chantierTechDropZone.isDragging {
          border-color: #6351bf;
          background: #eae3fb;
        }
        .chantierTechDropZone button {
          display: flex;
          align-items: center;
          gap: 8px;
          width: 100%;
          padding: 8px 10px;
          border: 0;
          background: transparent;
          color: #51409d;
          font: inherit;
          font-size: 12px;
          text-align: left;
          cursor: pointer;
        }
        .chantierTechPdf {
          min-width: 0;
          padding: 0;
          border: 0;
          background: transparent;
          color: #51409d;
          font: inherit;
          cursor: pointer;
        }
        .chantierTechPdf svg {
          flex-shrink: 0;
        }
        dialog {
          width: min(94vw, 1100px);
          max-width: none;
          padding: 12px;
          border-radius: 9px;
        }
        dialog::backdrop {
          background: rgb(0 0 0 / 55%);
        }
        header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          margin-bottom: 8px;
          overflow-wrap: anywhere;
        }
        iframe {
          display: block;
          width: 100%;
          height: 75dvh;
          border: 0;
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
          flex-shrink: 0;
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
    </div>
  );
}
