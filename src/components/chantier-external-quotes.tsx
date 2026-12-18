"use client";

import { useMemo, useState } from "react";
import { Link2, X } from "lucide-react";
import { EntrySearchPicker } from "./entry-search-picker";
import type { ChantierRecord } from "@/lib/chantiers/domain";
import {
  eligibleExternalQuoteReferences,
  externalQuoteChantierClientId,
  resolveExternalQuoteReference,
  type ExternalQuoteData,
} from "@/lib/chantiers/external-quote-references";
import { isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import { quoteDocumentStatusLabel } from "@/lib/quotes/domain";
import { quoteHref } from "@/lib/quotes/navigation";

export function ChantierExternalQuotes({
  chantier,
  data,
  canModify,
  busy,
  mutate,
}: {
  chantier: ChantierRecord;
  data: ExternalQuoteData;
  canModify: boolean;
  busy: boolean;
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
        "Devis rattaché comme référence. Le devis reste dans son affaire d’origine.",
      )
    ) {
      setPickerOpen(false);
      setSelectedId("");
    }
  }

  return (
    <section className="chantierAdminBlock" aria-label="Devis de référence d’autres affaires">
      <div className="chantierAdminBlockTitle">
        <div>
          <strong>Devis de référence d’autres affaires</strong>
          <span>
            Le devis reste dans son affaire. Ce lien ne modifie ni la facturation ni le suivi de
            production.
          </span>
        </div>
        {canModify && !pickerOpen && sameClientAvailable && options.length ? (
          <button type="button" disabled={busy} onClick={() => setPickerOpen(true)}>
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
            <button type="button" disabled={busy || !selectedId} onClick={() => void linkQuote()}>
              Rattacher
            </button>
            <button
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
            return (
              <article key={link.quoteId}>
                <div>
                  <strong>{quoteName ?? "Devis de référence indisponible"}</strong>
                  {quote && affair ? (
                    <>
                      <span>
                        {quote.model.subject} · {quote.variantName} · V{quote.version}
                      </span>
                      <small>
                        Affaire d’origine : {affair.name} ·{" "}
                        {isCommercialQuoteLost(affair, quote.id)
                          ? "Perdu"
                          : quoteDocumentStatusLabel(quote.status)}
                      </small>
                    </>
                  ) : null}
                </div>
                <div className="chantierAdminQuoteActions">
                  {quote && affair && quote.finalPdf ? (
                    <a
                      href={`/api/desktop/commercial/${affair.id}/documents/${quote.finalPdf.commercialDocumentId}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      Voir le PDF d’origine
                    </a>
                  ) : null}
                  {quote ? <a href={quoteHref(quote.id)}>Ouvrir le devis d’origine</a> : null}
                  {canModify ? (
                    <button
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
        .externalQuotePicker {
          display: grid;
          gap: 0.6rem;
        }
        .externalQuoteActions {
          display: flex;
          gap: 0.5rem;
        }
      `}</style>
    </section>
  );
}
