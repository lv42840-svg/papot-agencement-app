"use client";

import { Eye } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { quoteRevisionHeaders } from "@/lib/quotes/concurrency";
import type { NativeQuoteRecord } from "@/lib/quotes/store";

const previewErrors: Record<string, string> = {
  QUOTE_VERSION_CONFLICT: "Ce devis a été modifié ailleurs. Recharge-le avant de rouvrir l’aperçu.",
  QUOTE_PREVIEW_INCOMPLETE:
    "Complète les dates, la durée des travaux et les autres informations requises pour le PDF.",
  QUOTE_PREVIEW_PRICING:
    "Vérifie les options et les ajustements de chiffrage avant de générer le PDF.",
  AUTH_REQUIRED: "Reconnecte-toi pour afficher le PDF.",
  MODULE_FORBIDDEN: "L’accès aux modules Devis et Commercial est requis.",
};

export function QuotePdfPreview({ quote }: { quote: NativeQuoteRecord }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const objectUrl = useRef("");

  useEffect(() => {
    return () => {
      pending.current?.abort();
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, []);

  useEffect(() => {
    if (url) dialog.current?.showModal();
  }, [url]);

  if (quote.status !== "DRAFT" && !quote.finalPdf) return null;

  async function preview() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/desktop/quotes/${encodeURIComponent(quote.id)}/preview`, {
        headers: quoteRevisionHeaders(quote.updatedAt),
        signal: controller.signal,
      });
      if (!response.ok) {
        const { error } = (await response.json()) as { error?: string };
        throw new Error(error);
      }
      if (!response.headers.get("content-type")?.startsWith("application/pdf")) {
        throw new Error("QUOTE_PREVIEW_FAILED");
      }
      const pdf = await response.blob();
      if (controller.signal.aborted) return;
      if (!pdf.size) throw new Error("QUOTE_PREVIEW_FAILED");
      objectUrl.current = URL.createObjectURL(pdf);
      setUrl(objectUrl.current);
    } catch (caught) {
      if (!controller.signal.aborted) {
        setError(
          previewErrors[caught instanceof Error ? caught.message : ""] ??
            "Impossible d’afficher l’aperçu du devis.",
        );
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
      pending.current = null;
    }
  }

  function close() {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    objectUrl.current = "";
    setUrl("");
  }

  return (
    <div className="quoteDirectActions">
      <button
        type="button"
        className="secondaryButton"
        onClick={() => void preview()}
        disabled={loading}
      >
        <Eye size={15} aria-hidden="true" /> {loading ? "Génération de l’aperçu…" : "Aperçu PDF"}
      </button>
      {error && (
        <p role="alert" className="quoteFormError">
          {error}
        </p>
      )}
      <dialog ref={dialog} onClose={close} aria-label="Aperçu PDF du devis">
        {url && (
          <>
            <header>
              <strong>Aperçu PDF du devis</strong>
              {quote.status === "DRAFT" && (
                <span>Brouillon · sans numéro définitif · non envoyé</span>
              )}
              <a className="secondaryButton" href={url} target="_blank" rel="noopener noreferrer">
                Ouvrir dans un onglet
              </a>
              <button
                type="button"
                className="secondaryButton"
                onClick={() => dialog.current?.close()}
              >
                Fermer
              </button>
            </header>
            <iframe src={url} title="PDF du devis" />
          </>
        )}
      </dialog>
      <style jsx>{`
        dialog {
          width: min(94vw, 1100px);
          max-width: none;
          padding: 12px;
        }
        dialog::backdrop {
          background: rgb(0 0 0 / 55%);
        }
        header {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          margin-bottom: 8px;
        }
        iframe {
          display: block;
          width: 100%;
          height: 75dvh;
          border: 0;
        }
      `}</style>
    </div>
  );
}
