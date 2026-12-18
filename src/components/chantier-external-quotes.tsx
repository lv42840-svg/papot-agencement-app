"use client";

import { useMemo, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, FileText, Link2, Upload, X } from "lucide-react";
import { EntrySearchPicker } from "./entry-search-picker";
import type { ChantierRecord } from "@/lib/chantiers/domain";
import {
  eligibleExternalQuoteReferences,
  externalQuoteChantierClientId,
  resolveExternalQuoteReference,
  type ExternalQuoteData,
} from "@/lib/chantiers/external-quote-references";
import {
  isCommercialClosed,
  isCommercialSignedQuote,
  type CommercialCase,
} from "@/lib/commercial/domain";
import { canAttachSignedQuote } from "@/lib/quotes/signed-document-status";
import { isCommercialQuoteCommitted, isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import { quoteDocumentStatusLabel } from "@/lib/quotes/domain";
import { quoteHref } from "@/lib/quotes/navigation";

export function ChantierExternalQuotes({
  chantier,
  data,
  canModify,
  canManageSignature,
  canDecideLost,
  canRetainSigned,
  busy,
  mutate,
  onSignedPdf,
  onSetLost,
  onRetainSigned,
}: {
  chantier: ChantierRecord;
  data: ExternalQuoteData;
  canModify: boolean;
  canManageSignature: boolean;
  canDecideLost: boolean;
  canRetainSigned: boolean;
  busy: boolean;
  onSignedPdf: (affair: CommercialCase, quoteId: string, file: File) => Promise<void>;
  onSetLost: (affair: CommercialCase, quoteId: string, lost: boolean) => Promise<boolean>;
  onRetainSigned: (quoteId: string) => Promise<boolean>;
  mutate: (
    body: {
      action: "linkExternalQuote" | "unlinkExternalQuote";
      chantierId: string;
      quoteId: string;
    },
    success: string,
  ) => Promise<boolean>;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [confirmSignedId, setConfirmSignedId] = useState<string | null>(null);
  const sameClientAvailable = externalQuoteChantierClientId(chantier, data.cases) !== null;
  const options = useMemo(
    () =>
      eligibleExternalQuoteReferences(chantier, data).map(({ quote, affair }) => ({
        id: quote.id,
        label: [
          quote.finalPdf?.quoteNumber,
          quote.model.subject,
          affair.name,
          `${quote.variantName} V${quote.version}`,
        ]
          .filter(Boolean)
          .join(" · "),
      })),
    [chantier, data],
  );
  const links = chantier.externalQuoteRefs ?? [];

  async function linkQuote() {
    if (busy || !options.some((option) => option.id === selectedId)) return;
    if (
      await mutate(
        { action: "linkExternalQuote", chantierId: chantier.id, quoteId: selectedId },
        "Devis existant rattaché. Tu peux maintenant le classer signé ou perdu.",
      )
    ) {
      setPickerOpen(false);
      setSelectedId("");
    }
  }

  return (
    <section className="chantierAdminBlock" aria-label="Devis de référence d’autres affaires">
      <div className="externalQuoteHeading">
        <div>
          <strong>Devis de référence d’autres affaires</strong>
          <small>
            Retenir le devis comme signé ou le classer perdu, sans créer de nouveau devis.
          </small>
        </div>
        {canModify && !pickerOpen && sameClientAvailable && options.length ? (
          <button
            className="primaryButton"
            type="button"
            disabled={busy}
            onClick={() => setPickerOpen(true)}
          >
            <Link2 size={16} /> Rattacher un devis d’une autre affaire
          </button>
        ) : null}
      </div>
      {pickerOpen && canModify ? (
        <div className="externalQuotePicker">
          <EntrySearchPicker
            label="Devis d’une autre affaire du même client"
            placeholder="Rechercher un numéro, un objet ou une affaire…"
            value={selectedId}
            options={options}
            disabled={busy}
            onChange={setSelectedId}
          />
          <div className="externalQuoteActions">
            <button
              className="primaryButton"
              type="button"
              disabled={busy || !selectedId}
              onClick={() => void linkQuote()}
            >
              Rattacher
            </button>
            <button
              className="secondaryButton"
              type="button"
              disabled={busy}
              onClick={() => {
                setPickerOpen(false);
                setSelectedId("");
              }}
            >
              Annuler
            </button>
          </div>
        </div>
      ) : null}
      {links.length ? (
        <div className="chantierAdminQuotes">
          {links.map((link) => {
            const candidate = resolveExternalQuoteReference(
              chantier,
              data,
              link.quoteId,
              link.commercialCaseId,
            );
            const quote = candidate?.quote;
            const affair = candidate?.affair;
            const quoteName = quote?.finalPdf?.quoteNumber ?? quote?.model.subject;
            const lost = isCommercialQuoteLost(affair, link.quoteId);
            const canToggleLost =
              !!affair &&
              !!quote &&
              (!isCommercialClosed(affair) ||
                (lost && affair.linkedQuoteLossClosure?.quoteId === quote.id)) &&
              (lost || !isCommercialQuoteCommitted(affair, quote));
            const signable = !!quote && !lost && canAttachSignedQuote(quote);
            const signedDocs = (affair?.documents ?? []).filter(
              (doc) => doc.signedQuoteId === link.quoteId && isCommercialSignedQuote(doc),
            );
            return (
              <article key={link.quoteId} className="externalQuoteRow">
                <div className="externalQuoteMeta">
                  <strong>{quoteName ?? "Devis de référence indisponible"}</strong>
                  {quote && affair ? (
                    <>
                      <span>
                        {quote.model.subject} · {quote.variantName} · V{quote.version}
                      </span>
                      <small>
                        Affaire d’origine : {affair.name} ·{" "}
                        {lost ? "Perdu" : quoteDocumentStatusLabel(quote.status)}
                      </small>
                      {signedDocs.length > 0 ? (
                        <span className="externalQuoteSigned">
                          <CheckCircle2 size={14} /> PDF signé déposé
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </div>
                <div className="externalQuoteActions">
                  {canModify && canRetainSigned && quote ? (
                    <button
                      className="primaryButton"
                      type="button"
                      disabled={busy || !signable}
                      title={
                        !signable ? "Le devis doit être validé et ne pas être perdu." : undefined
                      }
                      onClick={() => setConfirmSignedId(quote.id)}
                    >
                      <CheckCircle2 size={14} /> Marquer signé
                    </button>
                  ) : null}
                  {canModify && canDecideLost && quote && affair ? (
                    <button
                      className="secondaryButton"
                      type="button"
                      disabled={busy || !canToggleLost}
                      title={
                        !canToggleLost
                          ? "Un devis déjà retenu, accepté ou signé ne peut pas être marqué perdu."
                          : undefined
                      }
                      onClick={() => void onSetLost(affair, quote.id, !lost)}
                    >
                      <X size={14} /> {lost ? "Réactiver le devis" : "Marquer perdu"}
                    </button>
                  ) : null}
                  {quote ? (
                    <a className="secondaryButton" href={quoteHref(quote.id)}>
                      <ExternalLink size={14} /> Ouvrir le devis d’origine
                    </a>
                  ) : null}
                  {quote && affair && quote.finalPdf ? (
                    <a
                      className="secondaryButton"
                      href={`/api/desktop/commercial/${affair.id}/documents/${quote.finalPdf.commercialDocumentId}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <FileText size={14} /> Voir le PDF d’origine
                    </a>
                  ) : null}
                  {affair
                    ? signedDocs.map((doc, index) => (
                        <a
                          key={doc.id}
                          className="secondaryButton"
                          href={`/api/desktop/commercial/${affair.id}/documents/${doc.id}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <CheckCircle2 size={14} /> PDF signé
                          {signedDocs.length > 1 ? ` (${index + 1})` : ""}
                        </a>
                      ))
                    : null}
                  {canModify &&
                  canManageSignature &&
                  quote &&
                  affair &&
                  !lost &&
                  canAttachSignedQuote(quote) ? (
                    <SignedQuotePicker
                      label={quoteName ?? quote.model.subject}
                      busy={busy}
                      onFile={(file) => onSignedPdf(affair, quote.id, file)}
                    />
                  ) : null}
                  {canModify ? (
                    <button
                      className="secondaryButton"
                      type="button"
                      aria-label={quoteName ? `Retirer le lien : ${quoteName}` : "Retirer le lien"}
                      disabled={busy}
                      onClick={() =>
                        void mutate(
                          {
                            action: "unlinkExternalQuote",
                            chantierId: chantier.id,
                            quoteId: link.quoteId,
                          },
                          "Lien retiré. Le devis d’origine n’a pas été modifié.",
                        )
                      }
                    >
                      <X size={14} /> Retirer le lien
                    </button>
                  ) : null}
                </div>
                {canModify &&
                canRetainSigned &&
                quote &&
                confirmSignedId === quote.id &&
                signable ? (
                  <section className="externalQuoteConfirm" aria-label="Confirmer la signature">
                    <p>
                      Confirme que le client a signé. Le devis rejoint l’affaire de ce chantier :
                      son numéro et ses PDF sont conservés, sans créer un autre devis.
                    </p>
                    <div className="externalQuoteActions">
                      <button
                        className="primaryButton"
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          if (await onRetainSigned(quote.id)) setConfirmSignedId(null);
                        }}
                      >
                        Confirmer la signature
                      </button>
                      <button
                        className="secondaryButton"
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmSignedId(null)}
                      >
                        Annuler
                      </button>
                    </div>
                  </section>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <p>
          {sameClientAvailable
            ? "Aucun devis de référence rattaché."
            : "Identifie d’abord le client du chantier pour rattacher un autre devis."}
        </p>
      )}
      {!options.length && canModify && sameClientAvailable && !pickerOpen ? (
        <small>Aucun autre devis disponible pour ce client.</small>
      ) : null}
      <style jsx>{`
        section {
          display: grid;
          gap: 10px;
          border: 1px solid #e8e3ed;
          border-radius: 10px;
          padding: 12px;
          background: #fbfafc;
        }
        .externalQuoteHeading,
        .externalQuoteRow {
          display: flex;
          justify-content: space-between;
          align-items: center;
          flex-wrap: wrap;
          gap: 8px;
        }
        .externalQuoteHeading > div,
        .externalQuoteMeta {
          display: grid;
          gap: 3px;
        }
        .externalQuoteRow {
          margin-top: 6px;
          padding: 10px;
          background: white;
          border: 1px solid #e8e3ed;
          border-radius: 8px;
        }
        .externalQuoteSigned {
          display: flex;
          align-items: center;
          gap: 5px;
          color: #236043;
          font-weight: 650;
        }
        small {
          color: #6d6275;
        }
        .externalQuoteConfirm {
          flex: 1 0 100%;
        }
        .externalQuoteConfirm p {
          margin: 0;
        }
        .externalQuotePicker {
          display: grid;
          gap: 0.6rem;
        }
        .externalQuoteActions {
          display: flex;
          flex-wrap: wrap;
          gap: 0.5rem;
        }
      `}</style>
    </section>
  );
}

function SignedQuotePicker({
  label,
  busy,
  onFile,
}: {
  label: string;
  busy: boolean;
  onFile: (file: File) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept=".pdf,application/pdf"
        hidden
        disabled={busy}
        aria-label={`Déposer le PDF signé : ${label}`}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void onFile(file);
        }}
      />
      <button
        className="secondaryButton"
        type="button"
        disabled={busy}
        onClick={() => inputRef.current?.click()}
      >
        <Upload size={14} /> Déposer le devis signé
      </button>
    </>
  );
}
