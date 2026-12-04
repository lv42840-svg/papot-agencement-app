"use client";

import Link from "next/link";
import { BillingDocumentEditor } from "@/components/billing-document-editor";
import { QuoteEditorMode } from "./quote-editor-mode";
import { ArrowLeft } from "lucide-react";
import { useMemo, useState } from "react";
import { quoteRevisionHeaders } from "@/lib/quotes/concurrency";
import { TestDataMarker } from "@/components/test-data-marker";
import { QuoteComponentCheck } from "@/components/quote-component-check";
import { QuoteFixedSummary } from "@/components/quote-fixed-summary";
import { QuoteGeneralInfoEditor } from "@/components/quote-general-info-editor";
import { QuoteInternalNotesEditor } from "@/components/quote-internal-notes-editor";
import { QuoteLegalDetailsEditor } from "@/components/quote-legal-details-editor";
import {
  QuoteLifecycleActions,
  type QuoteDuplicationClient,
} from "@/components/quote-lifecycle-actions";
import { QuotePricingAdjustmentsEditor } from "@/components/quote-pricing-adjustments-editor";
import { QuoteRichTextLayer } from "@/components/quote-rich-text-layer";
import { QuotePdfPreview } from "@/components/quote-pdf-preview";
import { QuoteSendAction } from "@/components/quote-send-action";
import { QuoteStructuredLinesRichEditor } from "@/components/quote-structured-lines-rich-editor";
import { calculateQuoteAdjustedPricing } from "@/lib/quotes/adjustments";
import {
  quoteContractSelectionLabel,
  type QuoteContractSelectionState,
} from "@/lib/quotes/retention";
import type { QuoteEmailSettings } from "@/lib/quote-email-settings/domain";
import type { NativeQuoteRecord, NativeQuotesPayload } from "@/lib/quotes/store";

function quoteWithAdjustedDisplayPrices(quote: NativeQuoteRecord): NativeQuoteRecord {
  const pricing = calculateQuoteAdjustedPricing(quote.model.items, quote.pricingConfig);
  const adjustedByLineId = new Map(pricing.lines.map((line) => [line.lineId, line]));

  return {
    ...quote,
    model: {
      ...quote.model,
      items: quote.model.items.map((item) => {
        if (item.kind !== "LINE") return item;
        const adjusted = adjustedByLineId.get(item.id);
        if (!adjusted || item.quantity <= 0) return item;
        return {
          ...item,
          // Vue uniquement : conserve le total de ligne exact, y compris les centimes
          // distribués par le moteur. Les composants et prix de base restent inchangés
          // et sont réutilisés dès qu'on ouvre l'édition de l'ouvrage.
          unitPriceCents: adjusted.saleCents / item.quantity,
        };
      }),
    },
  };
}

export function QuoteDirectEditor({
  initialPayload,
  quoteId,
  canWrite,
  clientName,
  affairName,
  recipientEmail,
  recipientName,
  emailSettings,
  paymentTermOptions,
  contractState,
  directInvoice = false,
  preparedDraftId,
  duplicationClients = [],
  currentAffairClientId = null,
  currentAffairIsActive = false,
}: {
  initialPayload: NativeQuotesPayload;
  quoteId: string;
  canWrite: boolean;
  clientName: string;
  affairName: string;
  recipientEmail: string;
  recipientName: string;
  emailSettings?: QuoteEmailSettings;
  directInvoice?: boolean;
  preparedDraftId?: string;
  paymentTermOptions: string[];
  duplicationClients?: QuoteDuplicationClient[];
  currentAffairClientId?: string | null;
  currentAffairIsActive?: boolean;
  contractState: QuoteContractSelectionState;
}) {
  const [reviewId, setReviewId] = useState(preparedDraftId);
  const canEdit = canWrite && !reviewId;
  const [preparing, setPreparing] = useState(false);
  const [prepareError, setPrepareError] = useState("");
  const [payload, setPayload] = useState(initialPayload);
  const [testMarkerError, setTestMarkerError] = useState("");
  const quote = useMemo(
    () => payload.quotes.find((candidate) => candidate.id === quoteId) ?? null,
    [payload.quotes, quoteId],
  );
  const displayQuote = useMemo(
    () => (quote ? quoteWithAdjustedDisplayPrices(quote) : null),
    [quote],
  );

  if (!quote || !displayQuote) return null;

  async function prepareInvoice() {
    if (!quote || preparing || !canWrite) return;
    setPreparing(true);
    setPrepareError("");
    try {
      const response = await fetch("/api/desktop/billing/direct-editor", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...quoteRevisionHeaders(quote.updatedAt) },
        body: JSON.stringify({ action: "prepare", editorId: quote.id }),
      });
      const result = (await response.json()) as { draftId?: string; error?: string };
      if (!response.ok || !result.draftId)
        throw new Error(result.error ?? "BILLING_DIRECT_EDITOR_FAILED");
      setReviewId(result.draftId);
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      const messages: Record<string, string> = {
        BILLING_DOCUMENT_EMPTY: "Ajoute au moins un ouvrage avec un montant positif.",
        BILLING_QUOTE_PRICING_REVIEW_REQUIRED:
          "Vérifie le chiffrage et la remise avant de poursuivre.",
        BILLING_MARKET_SOURCE_CONFLICT:
          "Ce chantier a maintenant un marché. Utilise la facturation depuis le marché.",
        QUOTES_VERSION_CONFLICT: "Une modification est en cours. Recharge la page et réessaie.",
      };
      setPrepareError(
        messages[code] ?? "La facture n’a pas pu être préparée. Recharge la page puis réessaie.",
      );
    } finally {
      setPreparing(false);
    }
  }

  return (
    <QuoteEditorMode.Provider value={directInvoice}>
      <div className="quoteDirectWorkspace">
        {!directInvoice && (
          <TestDataMarker
            isTest={quote.isTest === true}
            disabled={!canWrite}
            onToggle={async (next) => {
              setTestMarkerError("");
              try {
                const response = await fetch("/api/desktop/quotes", {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    ...quoteRevisionHeaders(quote.updatedAt),
                  },
                  body: JSON.stringify({
                    action: "setTestMarker",
                    quoteId: quote.id,
                    isTest: next,
                  }),
                });
                const body = (await response.json()) as {
                  payload?: NativeQuotesPayload;
                  error?: string;
                };
                if (!response.ok || !body.payload)
                  throw new Error(body.error ?? "TEST_MARKER_FAILED");
                setPayload(body.payload);
                return true;
              } catch (error) {
                setTestMarkerError(error instanceof Error ? error.message : "Marquage impossible.");
                return false;
              }
            }}
          />
        )}
        {testMarkerError && (
          <p role="alert" className="testDataMarkerError">
            {testMarkerError}
          </p>
        )}
        {contractState ? (
          <div
            className={`quoteContractState ${
              contractState === "RETAINED" ? "isRetained" : "isClassed"
            }`}
          >
            <strong>{quoteContractSelectionLabel(contractState)}</strong>
            <span>
              {contractState === "RETAINED"
                ? "Ce devis entre dans le contrat de l’affaire."
                : "Ce devis reste dans l’historique mais n’entre pas dans le contrat."}
            </span>
          </div>
        ) : null}
        {contractState === "RETAINED" && quote.status !== "DRAFT" ? (
          <div className="quoteDirectActions">
            <Link
              className="secondaryButton"
              href={`/facturation?quoteId=${encodeURIComponent(quote.id)}`}
            >
              Préparer une facture depuis ce devis
            </Link>
          </div>
        ) : null}
        {directInvoice && reviewId && <BillingDocumentEditor draftId={reviewId} />}
        {directInvoice && !reviewId ? (
          <div className="quoteDirectActions">
            <h2>Facture directe</h2>
            <button
              type="button"
              className="primaryButton"
              onClick={() => void prepareInvoice()}
              disabled={!canWrite || preparing}
            >
              {preparing ? "Préparation…" : "Envoyer la facture"}
            </button>
            {prepareError && <p role="alert">{prepareError}</p>}
          </div>
        ) : !directInvoice ? (
          <>
            <QuoteLifecycleActions
              quote={quote}
              canWrite={canEdit}
              clients={duplicationClients}
              currentAffairClientId={currentAffairClientId}
              currentAffairIsActive={currentAffairIsActive}
            />
            <QuotePdfPreview key={`${quote.id}:${quote.updatedAt}`} quote={quote} />
            {emailSettings && (
              <QuoteSendAction
                quote={quote}
                canWrite={canEdit}
                clientName={clientName}
                affairName={affairName}
                recipientEmail={recipientEmail}
                recipientName={recipientName}
                emailSettings={emailSettings}
                onSaved={setPayload}
              />
            )}
          </>
        ) : null}

        <QuoteGeneralInfoEditor
          quote={quote}
          clientName={clientName}
          affairName={affairName}
          paymentTermOptions={paymentTermOptions}
          canWrite={canEdit}
          onSaved={setPayload}
        />

        <QuoteLegalDetailsEditor quote={quote} canWrite={canEdit} onSaved={setPayload} />

        <QuoteInternalNotesEditor quote={quote} canWrite={canEdit} onSaved={setPayload} />

        <QuoteStructuredLinesRichEditor
          quote={displayQuote}
          canWrite={canEdit}
          onSaved={setPayload}
          headerActions={
            <div className="quoteDirectActions">
              <Link
                href={directInvoice ? "/facturation" : "/devis"}
                className="secondaryButton quoteDirectBack"
              >
                <ArrowLeft size={14} /> {directInvoice ? "Toutes les factures" : "Tous les devis"}
              </Link>
              <QuoteComponentCheck quote={quote} />
            </div>
          }
        />

        <QuoteRichTextLayer quote={displayQuote} />

        <QuotePricingAdjustmentsEditor quote={quote} canWrite={canEdit} onSaved={setPayload} />

        <div className="quoteDirectSummarySpacer" aria-hidden="true" />
        <QuoteFixedSummary quote={quote} />

        <style jsx>{`
          .quoteDirectWorkspace {
            display: grid;
            gap: 14px;
          }
          .quoteContractState {
            padding: 9px 11px;
            display: flex;
            align-items: center;
            gap: 8px;
            border: 1px solid #ddd8e4;
            border-radius: 9px;
            background: #f7f5f8;
            color: #6f6875;
            font-size: 11px;
          }
          .quoteContractState.isRetained {
            border-color: #cfe6d8;
            background: #edf8f1;
            color: #347850;
          }
          .quoteContractState strong {
            flex: 0 0 auto;
          }
          .quoteContractState span {
            color: inherit;
          }
          .quoteDirectActions {
            display: flex;
            align-items: center;
            justify-content: flex-end;
            gap: 8px;
            flex-wrap: wrap;
          }
          .quoteDirectActions :global(.quoteDirectBack) {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            text-decoration: none;
          }
          .quoteDirectSummarySpacer {
            height: 78px;
          }
        `}</style>
      </div>
    </QuoteEditorMode.Provider>
  );
}
