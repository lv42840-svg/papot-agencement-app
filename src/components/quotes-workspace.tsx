"use client";

import Link from "next/link";
import { FileText } from "lucide-react";
import { useState } from "react";
import { quoteHref } from "@/lib/quotes/navigation";

export type QuoteAffairOption = {
  id: string;
  name: string;
  siteLabel: string;
  clientName: string;
  paymentTerms: string;
};

type PendingQuoteRow = {
  id: string;
  subject: string;
  affairName: string;
  clientName: string;
  date: string;
  variantName: string;
  version: number;
  statusLabel: string;
  isTest: boolean;
};

export function QuotesWorkspace({ rows }: { rows: PendingQuoteRow[] }) {
  const [showTestsOnly, setShowTestsOnly] = useState(false);
  const testCount = rows.filter((quote) => quote.isTest).length;
  const visibleRows = showTestsOnly ? rows.filter((quote) => quote.isTest) : rows;

  return (
    <div className="quoteWorkspace">
      <section className="panel quoteListShell" aria-label="Liste des devis à valider">
        <div className="panelHeader quoteListHeader">
          <div>
            <h1>Devis à valider</h1>
            <p className="muted">Brouillons et devis envoyés qui n’ont pas encore été retenus.</p>
          </div>
          <span className="countBadge">{visibleRows.length}</span>
        </div>

        {testCount > 0 ? (
          <label className="testDataFilter">
            <input
              type="checkbox"
              checked={showTestsOnly}
              onChange={(event) => setShowTestsOnly(event.target.checked)}
            />
            Afficher uniquement les devis TEST ({testCount})
          </label>
        ) : null}

        {visibleRows.length === 0 ? (
          <div className="quoteEmptyState">
            <FileText size={28} aria-hidden="true" />
            <strong>Aucun devis à valider</strong>
          </div>
        ) : (
          <div className="quoteDraftList">
            {visibleRows.map((quote) => (
              <Link className="quoteDraftRow" key={quote.id} href={quoteHref(quote.id)}>
                <div className="quoteDraftMain">
                  <FileText size={17} aria-hidden="true" />
                  <div>
                    <strong>
                      {quote.subject} {quote.isTest && <span className="testDataBadge">TEST</span>}
                    </strong>
                    <span>
                      {quote.clientName} · {quote.affairName}
                    </span>
                  </div>
                </div>
                <div className="quoteDraftMeta">
                  <span>{quote.variantName}</span>
                  <span>V{quote.version}</span>
                  <span>{quote.date}</span>
                  <strong>{quote.statusLabel}</strong>
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>

      <style jsx>{`
        .quoteWorkspace {
          display: grid;
          gap: 18px;
        }
        .quoteListHeader,
        .quoteDraftMain,
        .quoteDraftMeta {
          display: flex;
          align-items: center;
        }
        .quoteListHeader {
          justify-content: space-between;
          gap: 16px;
        }
        .quoteDraftMain,
        .quoteDraftMeta {
          gap: 10px;
        }
        .quoteListHeader h1,
        .quoteListHeader p {
          margin-bottom: 0;
        }
        .quoteDraftList {
          display: grid;
          border-top: 1px solid var(--border);
        }
        .quoteDraftRow {
          width: 100%;
          min-height: 68px;
          padding: 12px 18px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 16px;
          border-bottom: 1px solid var(--border);
          background: #fff;
          color: inherit;
          text-align: left;
          text-decoration: none;
        }
        .quoteDraftRow:hover {
          background: #faf8ff;
          box-shadow: inset 3px 0 0 var(--accent);
        }
        .quoteDraftRow:last-child {
          border-bottom: 0;
        }
        .quoteDraftMain {
          min-width: 0;
          align-items: flex-start;
        }
        .quoteDraftMain > :global(svg) {
          flex: 0 0 auto;
          margin-top: 2px;
          color: var(--accent);
        }
        .quoteDraftMain strong,
        .quoteDraftMain span {
          display: block;
        }
        .quoteDraftMain strong {
          margin-bottom: 3px;
          font-size: 13px;
        }
        .quoteDraftMain span {
          color: var(--muted);
          font-size: 11px;
        }
        .quoteDraftMeta {
          flex: 0 0 auto;
          color: var(--muted);
          font-size: 11px;
        }
        .quoteDraftMeta strong {
          padding: 4px 7px;
          border-radius: 999px;
          font-style: normal;
          font-weight: 800;
          background: #eee9fb;
          color: #6654be;
        }
        .quoteEmptyState {
          min-height: 180px;
          display: grid;
          place-items: center;
          align-content: center;
          gap: 7px;
          padding: 28px;
          text-align: center;
          color: var(--muted);
        }
        .quoteEmptyState > :global(svg) {
          color: color-mix(in srgb, var(--accent) 65%, var(--muted));
        }
        .quoteEmptyState strong {
          color: var(--text);
          font-size: 14px;
        }
        .quoteEmptyState span {
          max-width: 560px;
          font-size: 12px;
          line-height: 1.5;
        }
        @media (max-width: 900px) {
          .quoteDraftRow,
          .quoteListHeader {
            align-items: flex-start;
            flex-direction: column;
          }
          .quoteDraftMeta {
            flex-wrap: wrap;
          }
        }
      `}</style>
    </div>
  );
}
