"use client";

import Link from "next/link";
import {
  Archive,
  BadgeEuro,
  Ban,
  BriefcaseBusiness,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileText,
  FolderOpen,
  History,
  Image as ImageIcon,
  Paperclip,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  ShoppingCart,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChantierOperationalWorkspace } from "@/components/chantier-operational-workspace";
import { ChantierExternalQuotes } from "@/components/chantier-external-quotes";
import { EntrySearchPicker } from "@/components/entry-search-picker";
import { chantierClientId, hasDifferentClientLabel } from "@/lib/chantiers/client-link";
import { TestDataMarker } from "@/components/test-data-marker";
import { ChantierProfitabilityPanel } from "@/components/chantier-profitability-panel";
import { ChantierBillingTab } from "@/components/chantier-billing-tab";
import { ChantierCommandesTab } from "@/components/chantier-commandes-tab";
import {
  CHANTIER_STATUS_LABELS,
  chantierRemainingHours,
  type ChantierRecord,
  type ChantiersPayload,
} from "@/lib/chantiers/domain";
import type { ChantierCapabilities } from "@/lib/chantiers/mutations";
import { clientDisplayName, type ClientRecord, type ClientsPayload } from "@/lib/clients/domain";
import {
  commercialHasSignedQuote,
  isCommercialSignedQuote,
  type CommercialCase,
  type CommercialDocument,
  type CommercialPayload,
} from "@/lib/commercial/domain";
import type { ChantierTaskDocument } from "@/lib/entries/chantier-entries";
import type { ChantierPlanningCloseWarning } from "@/lib/planning/domain";
import { quoteHref } from "@/lib/quotes/navigation";
import { quoteDocumentStatusLabel } from "@/lib/quotes/domain";
import { canAttachSignedQuote } from "@/lib/quotes/signed-document-status";
import { isCommercialQuoteLost } from "@/lib/commercial/lost-quotes";
import type { NativeQuoteRecord, NativeQuotesPayload } from "@/lib/quotes/store";

type ChantiersSnapshot = {
  payload: ChantiersPayload;
  actualLaborCostsByChantier: Record<string, number | null>;
  actualPurchaseCostsByChantier: Record<string, number | null>;
  provisionalPurchaseCostsByChantier: Record<string, boolean>;
  provisionalLaborCostsByChantier: Record<string, boolean>;
  actor: { userId: string; displayName: string };
  capabilities: ChantierCapabilities;
  focusChantierId?: string;
  planningCloseWarnings: Record<string, ChantierPlanningCloseWarning>;
  committedPurchasesByChantier: Record<string, number> | null;
  canRemovePurchaseCommitments: boolean;
  purchaseCloseWarnings: Record<string, PurchaseCloseWarning> | null;
  serverNow: string;
};

type PurchaseCloseWarning = {
  orders: Array<{
    orderId: string;
    reference: string;
    supplierName: string;
    amountHtCents: number;
    updatedAt: string;
  }>;
  count: number;
  amountHtCents: number;
  token: string;
};
type CommercialSnapshot = {
  payload: CommercialPayload;
  capabilities?: { canModify: boolean; canProvision?: boolean; canConfirm?: boolean };
};
type ClientsSnapshot = { payload: ClientsPayload; canWrite: boolean };
type QuotesSnapshot = { payload: NativeQuotesPayload; canWrite: boolean };
type MutationBody = Record<string, unknown> & { action: string };
type ChantierTab =
  | "client"
  | "lifecycle"
  | "follow"
  | "documents"
  | "capacity"
  | "profitability"
  | "billing"
  | "commandes"
  | "history";

const errorMessages: Record<string, string> = {
  DESKTOP_RUNTIME_NOT_CONFIGURED: "Le poste PAPOT n'est pas configuré.",
  CHANTIERS_LOCKED: "Le chantier est modifié sur un autre poste. Réessaie dans quelques secondes.",
  CHANTIERS_VERSION_CONFLICT: "Le chantier a changé sur un autre poste. Actualise puis réessaie.",
  CHANTIER_CLIENT_NOT_FOUND: "La fiche client n’existe plus ou est archivée.",
  CHANTIER_NOT_FOUND: "Ce chantier n'existe plus.",
  CHANTIER_ARCHIVED_READ_ONLY:
    "Ce chantier est archivé. Réactive-le avant de modifier ses données.",
  CHANTIER_HOURS_UNCHANGED: "Aucune heure prévisionnelle n'a changé.",
  CHANTIER_NOT_ACTIVE: "Seul un chantier actif peut être marqué Terminé.",
  CHANTIER_PURCHASE_REVIEW_REQUIRED:
    "Vérifie les bons de commande non rapprochés et choisis de les conserver ou de retirer leurs engagements.",
  CHANTIER_PURCHASE_REVIEW_CONFLICT:
    "Les bons de commande ont changé. Actualise le chantier et recommence la revue.",
  CHANTIER_PURCHASE_REMOVE_CONFIRMATION_REQUIRED:
    "Confirme explicitement le retrait des engagements avant de clôturer.",
  CHANTIER_PURCHASE_REMOVE_FORBIDDEN:
    "Tu n'as pas les droits Achats nécessaires pour retirer ces engagements. Choisis de les conserver ou demande l'autorisation.",
  CHANTIER_NOT_DONE: "Cette action nécessite un chantier terminé ou annulé.",
  CHANTIER_CANCELLED_READ_ONLY: "Ce chantier est annulé. Rouvre-le avant de modifier ses données.",
  CHANTIERS_VERSION_REQUIRED:
    "La version du chantier manque. Actualise la fiche avant de réessayer.",
  CHANTIERS_REQUEST_INVALID: "Vérifie le motif et la confirmation de l’action.",
  CHANTIER_NOT_ARCHIVED: "Ce chantier n'est pas archivé.",
  CHANTIER_BE_ITEM_NOT_FOUND: "L'élément BE n'existe plus.",
  CHANTIER_WORKSHOP_ITEM_NOT_FOUND: "L'élément Atelier n'existe plus.",
  CHANTIER_INSTALL_ITEM_NOT_FOUND: "L'élément Pose n'existe plus.",
  CHANTIER_TS_NOT_FOUND: "Ce TS n'existe plus.",
  CHANTIER_TS_REQUIRED: "Choisis un TS existant.",
  CHANTIER_TS_ALREADY_LINKED: "Ce TS est déjà rattaché à un devis.",
  CHANTIER_QUOTE_LINE_REQUIRED: "Choisis une vraie ligne d'un devis accepté.",
  CHANTIER_EXTERNAL_QUOTE_NOT_FOUND: "Ce devis n’est plus disponible.",
  CHANTIER_EXTERNAL_QUOTE_CLIENT_OR_AFFAIR_INVALID:
    "Choisis un devis d’une autre affaire du même client que le chantier.",
  CHANTIER_EXTERNAL_QUOTE_INACTIVE:
    "Ce devis est perdu, annulé, refusé ou remplacé. Choisis un devis encore utilisable.",
  CHANTIER_EXTERNAL_QUOTE_LIMIT: "Trop de devis de référence sont déjà rattachés.",
  CHANTIER_QUOTE_LINE_INVALID: "Cette ligne n'appartient pas aux devis acceptés du chantier.",
  COMMERCIAL_QUOTE_COMMITTED_CONFLICT:
    "Ce devis est déjà retenu, signé ou accepté. Il ne peut pas être marqué perdu.",
  CHANTIER_LINKED_QUOTE_ALREADY_ACCEPTED: "Ce devis est déjà accepté dans son affaire d’origine.",
  CHANTIER_LINKED_QUOTE_ALREADY_RETAINED: "Ce devis est déjà retenu dans un marché.",
  CHANTIER_LINKED_QUOTE_COMMITTED:
    "Ce devis est déjà engagé ailleurs (prévision planifiée ou production). Il n’a pas été transféré.",
  CHANTIER_LINKED_QUOTE_BILLING_CONFLICT:
    "Un marché ou une facture est déjà lié à ce devis ou à ce chantier. Aucun transfert n’a été fait.",
  CHANTIER_LINKED_QUOTE_DESTINATION_INVALID:
    "Ce chantier n’a pas d’affaire compatible pour retenir le devis.",
  CHANTIER_LINKED_QUOTE_LINK_REQUIRED: "Le lien avec ce devis a changé. Actualise le chantier.",
  CHANTIER_LINKED_QUOTE_LOST: "Réactive d’abord ce devis marqué perdu.",
  CHANTIER_LINKED_QUOTE_NOT_FINAL: "Valide d’abord le devis avant de le marquer signé.",
  CHANTIER_LINKED_QUOTE_DOCUMENT_MISMATCH:
    "Le PDF d’origine n’a pas pu être vérifié. Aucun transfert n’a été fait.",
  CHANTIER_LINKED_QUOTE_CLIENT_OR_AFFAIR_INVALID:
    "Le devis doit appartenir à une autre affaire du même client.",
  CHANTIER_LINKED_QUOTE_SOURCE_READ_ONLY:
    "L’affaire ou le chantier d’origine ne peut plus être modifié.",
  CHANTIER_LINKED_QUOTE_READ_ONLY: "Seul un chantier actif peut retenir le devis.",
  QUOTE_VERSION_CONFLICT: "Le devis a changé. Actualise la fiche et réessaie.",
  COMMERCIAL_RETAINED_QUOTE_INVALID: "Ce devis complémentaire ne peut pas être retenu.",
  COMMERCIAL_QUOTE_ALREADY_RETAINED: "Ce devis est déjà retenu pour le chantier.",
  COMMERCIAL_SIGNED_QUOTE_LOST: "Décoche Perdu dans l’affaire avant d’associer un PDF signé.",
  COMMERCIAL_SIGNED_QUOTE_LINK_REQUIRED:
    "Recharge la fiche : ce devis n’est plus rattaché à ce chantier.",
  COMMERCIAL_SIGNED_QUOTE_NOT_FOUND: "Ce devis n’appartient pas à ce chantier.",
  COMMERCIAL_SIGNED_QUOTE_NOT_FINAL: "Valide d’abord le devis avant de déposer sa version signée.",
  COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED: "Choisis un fichier PDF valide.",
  COMMERCIAL_SIGNED_QUOTE_CHANTIER_READ_ONLY: "Ce chantier n’accepte plus de dépôt de documents.",
  COMMERCIAL_DOCUMENT_TOO_LARGE: "Le PDF est trop volumineux.",
  COMMERCIAL_VERSION_CONFLICT: "L’affaire a changé. Actualise le chantier et réessaie.",
  MODULE_FORBIDDEN: "Tu n’as pas les droits nécessaires pour déposer ce document.",
  COMMERCIAL_NOT_CONFIRMED:
    "L'affaire doit être confirmée avant d'ajouter un devis complémentaire.",
};

function formatDateOnly(value: string | null): string {
  if (!value) return "Non planifiée";
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(year, month - 1, day, 12));
}

function formatDateTime(value: string): string {
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" }).format(
    new Date(value),
  );
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} o`;
  if (value < 1024 * 1024) return `${Math.round(value / 1024)} Ko`;
  return `${(value / (1024 * 1024)).toFixed(value >= 10 * 1024 * 1024 ? 0 : 1)} Mo`;
}

function documentHref(
  item: CommercialCase,
  document: CommercialDocument,
  download = false,
): string {
  return `/api/desktop/commercial/${item.id}/documents/${document.id}${download ? "?download=1" : ""}`;
}

type TaskDocumentsState =
  | { status: "loading" | "unavailable" | "forbidden" }
  | { status: "ready"; documents: ChantierTaskDocument[] };

function useTaskDocuments(chantierId: string, documentsTabOpen: boolean, refresh: number) {
  const [snapshot, setSnapshot] = useState<{ chantierId: string; state: TaskDocumentsState }>();
  useEffect(() => {
    const controller = new AbortController();
    function publish(state: TaskDocumentsState) {
      if (!controller.signal.aborted) setSnapshot({ chantierId, state });
    }
    fetch(`/api/desktop/chantiers/${encodeURIComponent(chantierId)}/entries?view=documents`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          publish({ status: "forbidden" });
          return;
        }
        if (!response.ok) throw new Error("CHANTIER_TASK_DOCUMENTS_UNAVAILABLE");
        const { documents } = (await response.json()) as { documents: ChantierTaskDocument[] };
        publish({ status: "ready", documents });
      })
      .catch(() => publish({ status: "unavailable" }));
    return () => controller.abort();
    // Refresh on entry/exit of the tab as well as on explicit reload of the chantier.
  }, [chantierId, documentsTabOpen, refresh]);

  return snapshot?.chantierId === chantierId ? snapshot.state : { status: "loading" as const };
}

function statusTone(item: ChantierRecord): string {
  if (item.status === "DONE") return "done";
  if (item.status === "CANCELLED") return "cancelled";
  if (item.status === "ARCHIVED") return "archived";
  return "active";
}

export function ChantierWorkspace({
  chantierId,
  canViewIntercompany = false,
  canViewQuoteDisbursement = false,
}: {
  chantierId: string;
  canViewIntercompany?: boolean;
  canViewQuoteDisbursement?: boolean;
}) {
  const [chantiersSnapshot, setChantiersSnapshot] = useState<ChantiersSnapshot | null>(null);
  const [commercialSnapshot, setCommercialSnapshot] = useState<CommercialSnapshot | null>(null);
  const [clientsSnapshot, setClientsSnapshot] = useState<ClientsSnapshot | null>(null);
  const [quotesSnapshot, setQuotesSnapshot] = useState<QuotesSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showQuoteHistory, setShowQuoteHistory] = useState(false);
  const [activeTab, setActiveTab] = useState<ChantierTab>("client");
  const [documentsRefresh, setDocumentsRefresh] = useState(0);
  const taskDocuments = useTaskDocuments(chantierId, activeTab === "documents", documentsRefresh);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [chantiersResponse, commercialResponse, clientsResponse, quotesResponse] =
        await Promise.all([
          fetch("/api/desktop/chantiers", { cache: "no-store" }),
          fetch("/api/desktop/commercial", { cache: "no-store" }),
          fetch("/api/desktop/clients", { cache: "no-store" }),
          fetch("/api/desktop/quotes", { cache: "no-store" }),
        ]);
      const chantiersBody = (await chantiersResponse.json()) as ChantiersSnapshot & {
        error?: string;
      };
      const commercialBody = (await commercialResponse.json()) as CommercialSnapshot & {
        error?: string;
      };
      const clientsBody = (await clientsResponse.json()) as ClientsSnapshot & { error?: string };
      const quotesBody = (await quotesResponse.json()) as QuotesSnapshot & { error?: string };
      if (!chantiersResponse.ok) throw new Error(chantiersBody.error ?? "CHANTIERS_LOAD_FAILED");
      if (!commercialResponse.ok && ![401, 403].includes(commercialResponse.status))
        throw new Error(commercialBody.error ?? "COMMERCIAL_LOAD_FAILED");
      if (!clientsResponse.ok && ![401, 403].includes(clientsResponse.status))
        throw new Error(clientsBody.error ?? "CLIENTS_LOAD_FAILED");
      if (!quotesResponse.ok && ![401, 403].includes(quotesResponse.status))
        throw new Error(quotesBody.error ?? "QUOTES_LOAD_FAILED");
      setChantiersSnapshot(chantiersBody);
      setCommercialSnapshot(commercialResponse.ok ? commercialBody : null);
      setClientsSnapshot(clientsResponse.ok ? clientsBody : null);
      setQuotesSnapshot(quotesResponse.ok ? quotesBody : null);
    } catch (loadError) {
      const code = loadError instanceof Error ? loadError.message : "CHANTIERS_LOAD_FAILED";
      setError(errorMessages[code] ?? "Impossible de charger le chantier.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const chantier = useMemo(
    () => chantiersSnapshot?.payload.chantiers.find((item) => item.id === chantierId) ?? null,
    [chantiersSnapshot, chantierId],
  );
  const commercialCase = useMemo(
    () =>
      commercialSnapshot?.payload.cases.find(
        (item) => item.id === chantier?.sourceCommercialCaseId,
      ) ?? null,
    [commercialSnapshot, chantier?.sourceCommercialCaseId],
  );
  const clientRecord = useMemo(
    () =>
      clientsSnapshot?.payload.clients.find(
        (client) => client.id === (chantier ? chantierClientId(chantier, commercialCase) : null),
      ) ?? null,
    [clientsSnapshot, commercialCase?.clientId, chantier?.clientId],
  );

  const mutateCommercial = useCallback(async (body: MutationBody, successMessage: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/desktop/commercial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as CommercialSnapshot & { error?: string };
      if (!response.ok) throw new Error(result.error ?? "COMMERCIAL_MUTATION_FAILED");
      setCommercialSnapshot(result);
      setNotice(successMessage);
      return true;
    } catch (mutationError) {
      const code =
        mutationError instanceof Error ? mutationError.message : "COMMERCIAL_MUTATION_FAILED";
      setError(errorMessages[code] ?? "La modification commerciale a échoué.");
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const mutate = useCallback(
    async (body: MutationBody, successMessage: string) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const current = chantiersSnapshot?.payload.chantiers.find(
          (item) => item.id === body.chantierId,
        );
        if (!current) throw new Error("CHANTIER_NOT_FOUND");
        const response = await fetch("/api/desktop/chantiers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...body,
            expectedUpdatedAt: body.expectedUpdatedAt ?? current.updatedAt,
          }),
        });
        const result = (await response.json()) as ChantiersSnapshot & { error?: string };
        if (!response.ok) throw new Error(result.error ?? "CHANTIERS_MUTATION_FAILED");
        setChantiersSnapshot(result);
        setNotice(successMessage);
        return true;
      } catch (mutationError) {
        const code =
          mutationError instanceof Error ? mutationError.message : "CHANTIERS_MUTATION_FAILED";
        setError(errorMessages[code] ?? "La modification du chantier a échoué.");
        return false;
      } finally {
        setBusy(false);
      }
    },
    [chantiersSnapshot],
  );

  async function uploadSignedQuote(
    quoteId: string,
    file: File,
    sourceAffair = commercialCase,
    linkedChantierId?: string,
  ) {
    if (!sourceAffair || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const form = new FormData();
      form.set("files", file);
      form.set("category", "QUOTE");
      form.set("signedQuoteId", quoteId);
      form.set("expectedUpdatedAt", sourceAffair.updatedAt);
      if (linkedChantierId) form.set("linkedChantierId", linkedChantierId);
      const response = await fetch(`/api/desktop/commercial/${sourceAffair.id}/documents`, {
        method: "POST",
        body: form,
      });
      const result = (await response.json()) as CommercialSnapshot & { error?: string };
      if (!response.ok) throw new Error(result.error);
      setCommercialSnapshot(result);
      setNotice("Devis signé déposé.");
    } catch (uploadError) {
      const code = uploadError instanceof Error ? uploadError.message : "";
      setError(errorMessages[code] ?? "Impossible de déposer le devis signé.");
    } finally {
      setBusy(false);
    }
  }

  async function retainLinkedSignedQuote(quoteId: string) {
    const quote = quotesSnapshot?.payload.quotes.find((item) => item.id === quoteId);
    if (!chantier || !quote || busy) return false;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(
        `/api/desktop/chantiers/${encodeURIComponent(chantier.id)}/linked-quote`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ quoteId, expectedUpdatedAt: quote.updatedAt }),
        },
      );
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "CHANTIER_EXTERNAL_QUOTE_SIGN_FAILED");
      await load();
      setNotice("Devis existant marqué signé et retenu pour ce chantier.");
      return true;
    } catch (mutationError) {
      const code = mutationError instanceof Error ? mutationError.message : "";
      setError(errorMessages[code] ?? "Impossible de retenir ce devis comme signé.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (loading && !chantiersSnapshot) {
    return (
      <div className="chantierLoading">
        <RefreshCw className="chantierSpin" size={20} /> Chargement du chantier…
      </div>
    );
  }

  if (!chantier || !chantiersSnapshot) {
    return (
      <div className="chantierLoading">
        <FolderOpen size={31} />
        <strong>Chantier introuvable</strong>
        <Link href="/chantiers">Retour à la liste</Link>
      </div>
    );
  }

  const chantierQuotes = chantier.sourceCommercialCaseId
    ? (quotesSnapshot?.payload.quotes.filter(
        (quote) => quote.commercialCaseId === chantier.sourceCommercialCaseId,
      ) ?? [])
    : [];
  const legacySignedQuotes =
    commercialCase?.documents.filter(
      (document) => isCommercialSignedQuote(document) && !document.signedQuoteId,
    ) ?? [];
  const hasSignableQuote = chantierQuotes.some(
    (quote) => !isCommercialQuoteLost(commercialCase, quote.id) && canAttachSignedQuote(quote),
  );
  const signedQuoteMissing =
    (chantier.signedQuoteReminder || hasSignableQuote) &&
    !(commercialCase && commercialHasSignedQuote(commercialCase));
  const canUploadSignedQuote =
    !!commercialSnapshot?.capabilities?.canModify &&
    chantier.status !== "ARCHIVED" &&
    chantier.status !== "CANCELLED";
  const tabs: Array<{
    id: ChantierTab;
    label: string;
    icon: typeof BriefcaseBusiness;
    badge?: number;
  }> = [
    { id: "client", label: "Client", icon: BriefcaseBusiness },
    { id: "lifecycle", label: "Cycle de vie", icon: RotateCcw },
    { id: "follow", label: "Suivi chantier", icon: Clock3 },
    {
      id: "documents",
      label: "Documents",
      icon: Paperclip,
      badge:
        (commercialCase?.documents.length ?? 0) +
        (taskDocuments.status === "ready" ? taskDocuments.documents.length : 0),
    },
    { id: "capacity", label: "Charge", icon: CalendarClock },
    { id: "profitability", label: "Rentabilité", icon: BadgeEuro },
    { id: "billing", label: "Factures", icon: FileText },
    { id: "commandes", label: "Commandes", icon: ShoppingCart },
    { id: "history", label: "Historique", icon: History, badge: chantier.history.length },
  ];

  return (
    <div className="chantierWorkspace">
      <section className="chantierHeading">
        <div>
          <Link href="/chantiers" className="chantierBack">
            ← Tous les chantiers
          </Link>
          <div className="chantierTitleRow">
            <span className={`chantierLifecycle chantierLifecycle-${statusTone(chantier)}`}>
              {CHANTIER_STATUS_LABELS[chantier.status]}
            </span>
            {signedQuoteMissing ? (
              <span className="chantierWarningPill">Devis signé manquant</span>
            ) : null}
          </div>
          <h1>{chantier.name}</h1>
          <TestDataMarker
            isTest={chantier.isTest === true}
            disabled={busy || !chantiersSnapshot.capabilities.canModify}
            onToggle={(next) =>
              mutate(
                { action: "setTestMarker", chantierId: chantier.id, isTest: next },
                next ? "Chantier marqué comme TEST." : "Marquage TEST retiré.",
              )
            }
          />
          <p>
            {[chantier.clientName, chantier.siteLabel].filter(Boolean).join(" · ") ||
              "Client / lieu à compléter"}
          </p>
        </div>
        <div className="chantierHeadingActions">
          {canViewIntercompany ? (
            <Link
              className="secondaryButton"
              href={`/inter-societes?chantierId=${encodeURIComponent(chantier.id)}`}
            >
              Entre sociétés
            </Link>
          ) : null}
          {!chantier.sourceCommercialCaseId || commercialCase?.retainedQuoteIds.length ? (
            <button type="button" className="primaryButton" onClick={() => setActiveTab("billing")}>
              Factures de ce chantier
            </button>
          ) : null}
          {commercialCase ? (
            <Link className="secondaryButton" href={`/commercial?focus=${commercialCase.id}`}>
              Ouvrir le commercial
            </Link>
          ) : null}
          <button
            type="button"
            className="chantierRefresh"
            onClick={() => {
              setDocumentsRefresh((version) => version + 1);
              void load();
            }}
            disabled={busy}
          >
            <RefreshCw size={14} /> Actualiser
          </button>
        </div>
      </section>

      {error ? <div className="chantierMessage chantierError">{error}</div> : null}
      {notice ? <div className="chantierMessage chantierSuccess">{notice}</div> : null}

      <nav className="chantierTabs" aria-label="Rubriques du chantier">
        {tabs.map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            className={activeTab === id ? "isActive" : undefined}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={16} /> <span>{label}</span>
            {badge !== undefined ? <small>{badge}</small> : null}
          </button>
        ))}
      </nav>

      <section className="chantierTabBody">
        {activeTab === "client" ? (
          <ClientTab
            chantier={chantier}
            clientRecord={clientRecord}
            availableClients={clientsSnapshot?.payload.clients ?? null}
            commercialCase={commercialCase}
            busy={busy}
            canModify={
              chantiersSnapshot.capabilities.canModify &&
              chantier.status !== "ARCHIVED" &&
              chantier.status !== "CANCELLED"
            }
            mutate={mutate}
          />
        ) : null}
        {activeTab === "lifecycle" ? (
          <LifecycleTab
            key={`${chantier.id}:${chantier.updatedAt}`}
            chantier={chantier}
            busy={busy}
            capabilities={chantiersSnapshot.capabilities}
            closeWarning={chantiersSnapshot.planningCloseWarnings[chantier.id] ?? null}
            purchaseWarning={chantiersSnapshot.purchaseCloseWarnings?.[chantier.id] ?? null}
            canRemovePurchases={chantiersSnapshot.canRemovePurchaseCommitments}
            mutate={mutate}
          />
        ) : null}
        {activeTab === "follow" ? (
          <FollowTab
            canViewQuoteDisbursement={canViewQuoteDisbursement}
            chantier={chantier}
            commercialCase={commercialCase}
            quotes={quotesSnapshot?.payload ?? { schemaVersion: 1, quotes: [] }}
            busy={busy}
            capabilities={chantiersSnapshot.capabilities}
            mutate={mutate}
            mutateCommercial={mutateCommercial}
            quoteHistory={
              quotesSnapshot ? (
                <>
                  {commercialSnapshot ? (
                    <ChantierExternalQuotes
                      key={chantier.id}
                      chantier={chantier}
                      data={{
                        cases: commercialSnapshot.payload.cases,
                        quotes: quotesSnapshot.payload.quotes,
                      }}
                      canModify={
                        chantiersSnapshot.capabilities.canModify &&
                        chantier.status !== "ARCHIVED" &&
                        chantier.status !== "CANCELLED"
                      }
                      canManageSignature={!!commercialSnapshot.capabilities?.canModify}
                      canDecideLost={!!commercialSnapshot.capabilities?.canProvision}
                      canRetainSigned={
                        !!commercialSnapshot.capabilities?.canConfirm &&
                        quotesSnapshot.canWrite &&
                        chantier.status === "ACTIVE"
                      }
                      busy={busy}
                      mutate={mutate}
                      onSignedPdf={(affair, quoteId, file) =>
                        uploadSignedQuote(quoteId, file, affair, chantier.id)
                      }
                      onSetLost={(affair, quoteId, lost) =>
                        mutateCommercial(
                          {
                            action: "setQuoteLost",
                            caseId: affair.id,
                            quoteId,
                            lost,
                            expectedUpdatedAt: affair.updatedAt,
                            linkedChantierId: chantier.id,
                          },
                          lost
                            ? "Devis marqué perdu, hors prévisionnel et hors sélection."
                            : "Devis à nouveau disponible.",
                        )
                      }
                      onRetainSigned={retainLinkedSignedQuote}
                    />
                  ) : null}
                  <details className="chantierAdminBlock" open={showQuoteHistory || undefined}>
                    <summary>Tous les devis du chantier</summary>
                    {chantierQuotes.length ? (
                      <div className="chantierDocuments">
                        {[...chantierQuotes]
                          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
                          .map((quote) => (
                            <ChantierQuoteRow
                              key={quote.id}
                              quote={quote}
                              commercialCase={commercialCase}
                              busy={busy}
                              canUploadSignedQuote={canUploadSignedQuote}
                              uploadSignedQuote={uploadSignedQuote}
                            />
                          ))}
                      </div>
                    ) : (
                      <p>Aucun devis créé dans Papot n’est lié à ce chantier.</p>
                    )}
                    {commercialCase && legacySignedQuotes.length > 0 ? (
                      <div className="chantierDocuments">
                        <strong>Devis signés sans version associée</strong>
                        {legacySignedQuotes.map((document) => (
                          <DocumentRow
                            key={document.id}
                            item={commercialCase}
                            document={document}
                          />
                        ))}
                      </div>
                    ) : null}
                  </details>
                </>
              ) : null
            }
          />
        ) : null}
        {activeTab === "documents" ? (
          <DocumentsTab
            chantier={chantier}
            commercialCase={commercialCase}
            taskDocuments={taskDocuments}
            openQuoteUpload={
              canUploadSignedQuote && hasSignableQuote
                ? () => {
                    setShowQuoteHistory(true);
                    setActiveTab("follow");
                  }
                : undefined
            }
          />
        ) : null}
        {activeTab === "capacity" ? (
          <CapacityTab
            chantier={chantier}
            busy={busy}
            canModify={
              chantiersSnapshot.capabilities.canModify &&
              chantier.status !== "ARCHIVED" &&
              chantier.status !== "CANCELLED"
            }
            mutate={mutate}
          />
        ) : null}
        {activeTab === "profitability" ? (
          <ChantierProfitabilityPanel
            chantier={chantier}
            commercialCase={commercialCase}
            quotes={quotesSnapshot?.payload ?? { schemaVersion: 1, quotes: [] }}
            actualCosts={{
              laborCostCents: chantiersSnapshot.actualLaborCostsByChantier?.[chantier.id] ?? null,
              purchaseCostCents:
                chantiersSnapshot.actualPurchaseCostsByChantier?.[chantier.id] ?? null,
            }}
            actualPurchaseCostProvisional={
              chantiersSnapshot.provisionalPurchaseCostsByChantier?.[chantier.id] ?? false
            }
            actualLaborCostProvisional={
              chantiersSnapshot.provisionalLaborCostsByChantier?.[chantier.id] ?? false
            }
            committedPurchasesCents={
              chantiersSnapshot.committedPurchasesByChantier?.[chantier.id] ?? null
            }
          />
        ) : null}
        {activeTab === "billing" ? <ChantierBillingTab chantierId={chantier.id} /> : null}
        {activeTab === "commandes" ? <ChantierCommandesTab chantierId={chantier.id} /> : null}
        {activeTab === "history" ? <HistoryTab chantier={chantier} /> : null}
      </section>

      <ChantierStyles />
    </div>
  );
}

function ClientTab({
  chantier,
  clientRecord,
  availableClients,
  commercialCase,
  busy,
  canModify,
  mutate,
}: {
  chantier: ChantierRecord;
  clientRecord: ClientRecord | null;
  availableClients: ClientRecord[] | null;
  commercialCase: CommercialCase | null;
  busy: boolean;
  canModify: boolean;
  mutate: (body: MutationBody, message: string) => Promise<boolean>;
}) {
  const primaryContact =
    (clientRecord?.id === commercialCase?.clientId
      ? clientRecord?.contacts.find((contact) => contact.id === commercialCase?.primaryContactId)
      : null) ??
    clientRecord?.contacts.find((contact) => contact.isPrimary) ??
    null;
  const sourceClientName = clientRecord
    ? clientDisplayName(clientRecord)
    : (chantier.clientName ?? "");
  const sourceCompanyName =
    clientRecord && clientRecord.type !== "PARTICULIER"
      ? clientRecord.companyName
      : (chantier.companyName ?? "");
  const sourceContactName = primaryContact
    ? [primaryContact.firstName, primaryContact.lastName].filter(Boolean).join(" ")
    : (chantier.contactName ?? "");
  const sourcePhone = primaryContact?.phone || clientRecord?.phone || chantier.contactPhone || "";
  const sourceEmail = primaryContact?.email || clientRecord?.email || chantier.contactEmail || "";

  const [editing, setEditing] = useState(false);
  const [relinking, setRelinking] = useState(false);
  const [newClientId, setNewClientId] = useState("");
  const linkedId = chantierClientId(chantier, commercialCase);
  const clientLabelMismatch =
    clientRecord && hasDifferentClientLabel(chantier.clientName, sourceClientName);
  const canRelink = canModify && availableClients !== null;
  const clientOptions = (availableClients ?? [])
    .filter((client) => !client.isArchived)
    .map((client) => ({
      id: client.id,
      label: [clientDisplayName(client), client.city, client.siret].filter(Boolean).join(" · "),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "fr-FR"));
  const [reference, setReference] = useState(chantier.reference ?? commercialCase?.name ?? "");
  const [name, setName] = useState(chantier.name);
  const [clientName, setClientName] = useState(sourceClientName);
  const [companyName, setCompanyName] = useState(sourceCompanyName);
  const [siteLabel, setSiteLabel] = useState(chantier.siteLabel ?? commercialCase?.siteLabel ?? "");
  const [contactName, setContactName] = useState(sourceContactName);
  const [contactPhone, setContactPhone] = useState(sourcePhone);
  const [contactEmail, setContactEmail] = useState(sourceEmail);
  const [description, setDescription] = useState(
    chantier.description ?? commercialCase?.description ?? "",
  );
  const [nextAction, setNextAction] = useState(
    chantier.nextAction ?? commercialCase?.nextAction ?? "",
  );

  function resetForm() {
    setReference(chantier.reference ?? commercialCase?.name ?? "");
    setName(chantier.name);
    setClientName(sourceClientName);
    setCompanyName(sourceCompanyName);
    setSiteLabel(chantier.siteLabel ?? commercialCase?.siteLabel ?? "");
    setContactName(sourceContactName);
    setContactPhone(sourcePhone);
    setContactEmail(sourceEmail);
    setDescription(chantier.description ?? commercialCase?.description ?? "");
    setNextAction(chantier.nextAction ?? commercialCase?.nextAction ?? "");
  }

  async function save() {
    const saved = await mutate(
      {
        action: "updateDetails",
        chantierId: chantier.id,
        number: chantier.number ?? "",
        reference,
        name,
        clientName,
        companyName,
        siteLabel,
        contactName,
        contactPhone,
        contactEmail,
        description,
        nextAction,
      },
      "Informations du chantier enregistrées.",
    );
    if (saved) setEditing(false);
  }

  return (
    <section className="chantierCard chantierIdentityCard">
      <div className="chantierSectionHeader">
        <div className="chantierSectionTitle">
          <BriefcaseBusiness size={17} /> Client / chantier
        </div>
        {canModify ? (
          editing ? (
            <div className="chantierEditActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => {
                  resetForm();
                  setEditing(false);
                }}
              >
                <X size={14} /> Annuler
              </button>
              <button
                type="button"
                className="primaryButton"
                disabled={busy || !name.trim()}
                onClick={() => void save()}
              >
                <Save size={14} /> Enregistrer
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="secondaryButton chantierEditButton"
              disabled={busy || relinking}
              onClick={() => setEditing(true)}
            >
              <Pencil size={14} /> Modifier
            </button>
          )
        ) : null}
      </div>

      {clientLabelMismatch ? (
        <p className="chantierHint" role="status">
          Client à vérifier : le libellé du chantier est « {chantier.clientName} », mais la fiche
          rattachée est « {sourceClientName} ».
        </p>
      ) : null}
      {!clientLabelMismatch &&
      chantier.clientId &&
      commercialCase?.clientId &&
      chantier.clientId !== commercialCase.clientId ? (
        <p className="chantierHint" role="status">
          L’affaire d’origine a un autre client ({commercialCase.clientName}). Capture utilise le
          client du chantier. L’affaire et ses devis restent inchangés.
        </p>
      ) : null}
      {canRelink && !editing ? (
        relinking ? (
          <div>
            <EntrySearchPicker
              label="Nouvelle fiche client"
              value={newClientId}
              options={clientOptions}
              placeholder="Nom, ville ou SIRET…"
              onChange={setNewClientId}
              disabled={busy}
            />
            <p className="chantierHint">
              Vérifie la fiche avec le devis signé ou le bon de commande. Cette action met à jour le
              client et le contact du chantier, sans modifier l’affaire, les devis ni les factures.
            </p>
            <div className="chantierEditActions">
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => setRelinking(false)}
              >
                Annuler le rattachement
              </button>
              <button
                type="button"
                className="primaryButton"
                disabled={busy || !newClientId}
                onClick={async () => {
                  if (
                    await mutate(
                      { action: "relinkClient", chantierId: chantier.id, clientId: newClientId },
                      "Fiche client du chantier enregistrée.",
                    )
                  )
                    setRelinking(false);
                }}
              >
                Confirmer le rattachement
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="secondaryButton"
            disabled={busy}
            onClick={() => {
              setNewClientId("");
              setRelinking(true);
            }}
          >
            Changer la fiche client
          </button>
        )
      ) : null}
      {editing ? (
        <>
          <div className="chantierGrid2">
            <Field label="N° chantier">
              <input value={chantier.number ?? ""} disabled />
            </Field>
            <Field label="Référence chantier">
              <input value={reference} onChange={(event) => setReference(event.target.value)} />
            </Field>
            <Field label="Nom du chantier">
              <input value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
            <Field label="Client">
              <input
                value={clientName}
                readOnly={Boolean(linkedId || chantier.sourceCommercialCaseId)}
                onChange={(event) => setClientName(event.target.value)}
              />
            </Field>
            <Field label="Société">
              <input
                value={companyName}
                readOnly={Boolean(linkedId || chantier.sourceCommercialCaseId)}
                onChange={(event) => setCompanyName(event.target.value)}
              />
            </Field>
            <Field label="Lieu chantier">
              <input value={siteLabel} onChange={(event) => setSiteLabel(event.target.value)} />
            </Field>
            <Field label="Contact">
              <input value={contactName} onChange={(event) => setContactName(event.target.value)} />
            </Field>
            <Field label="Téléphone">
              <input
                value={contactPhone}
                onChange={(event) => setContactPhone(event.target.value)}
              />
            </Field>
            <Field label="E-mail">
              <input
                type="email"
                value={contactEmail}
                onChange={(event) => setContactEmail(event.target.value)}
              />
            </Field>
            <Field label="Pose prévisionnelle">
              <input value={formatDateOnly(chantier.plannedInstallDate)} disabled />
            </Field>
          </div>
          <Field label="C'est quoi ?">
            <textarea
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </Field>
          <Field label="J'en fais quoi ?">
            <textarea
              rows={2}
              value={nextAction}
              onChange={(event) => setNextAction(event.target.value)}
            />
          </Field>
        </>
      ) : (
        <>
          <div className="chantierIdentityGrid">
            <InfoCell label="N° chantier" value={chantier.number} strong />
            <InfoCell label="Référence" value={chantier.reference} strong />
            <InfoCell label="Nom du chantier" value={chantier.name} />
            <InfoCell label="Client" value={sourceClientName} />
            <InfoCell label="Société" value={sourceCompanyName} />
            <InfoCell
              label="Lieu chantier"
              value={chantier.siteLabel ?? commercialCase?.siteLabel}
            />
            <InfoCell label="Contact" value={sourceContactName} />
            <InfoCell label="Téléphone" value={sourcePhone} />
            <InfoCell label="E-mail" value={sourceEmail} />
            <InfoCell
              label="Pose prévisionnelle"
              value={formatDateOnly(chantier.plannedInstallDate)}
            />
          </div>
          <div className="chantierIdentityNotes">
            <InfoCell
              label="C'est quoi ?"
              value={chantier.description ?? commercialCase?.description}
            />
            <InfoCell
              label="J'en fais quoi ?"
              value={chantier.nextAction ?? commercialCase?.nextAction}
            />
          </div>
          {!canModify ? (
            <p className="chantierHint">
              Consultation uniquement. Les modifications nécessitent les droits adaptés et un
              chantier non annulé, non archivé.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}

function InfoCell({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string | null | undefined;
  strong?: boolean;
}) {
  const display = value?.trim() || "Non renseigné";
  return (
    <div className={`chantierInfoCell${strong ? " isStrong" : ""}`}>
      <span>{label}</span>
      <strong>{display}</strong>
    </div>
  );
}

function LifecycleTab({
  chantier,
  busy,
  capabilities,
  closeWarning,
  purchaseWarning,
  canRemovePurchases,
  mutate,
}: {
  chantier: ChantierRecord;
  busy: boolean;
  capabilities: ChantierCapabilities;
  closeWarning: ChantierPlanningCloseWarning | null;
  purchaseWarning: PurchaseCloseWarning | null;
  canRemovePurchases: boolean;
  mutate: (body: MutationBody, message: string) => Promise<boolean>;
}) {
  const [closingAction, setClosingAction] = useState<"close" | "cancel" | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [closeReason, setCloseReason] = useState("");
  const [purchaseDecision, setPurchaseDecision] = useState<"KEEP" | "REMOVE" | "">("");
  const [removeConfirmed, setRemoveConfirmed] = useState(false);
  const [reactivateReason, setReactivateReason] = useState("");
  const [archiveReviewed, setArchiveReviewed] = useState(false);
  const [unarchiveReason, setUnarchiveReason] = useState("");
  const canManageDoneLifecycle = capabilities.canCloseReopen || capabilities.canArchive;
  const closeWarningParts = closeWarning
    ? [
        closeWarning.futureAllocatedHours > 0
          ? `${closeWarning.futureAllocatedHours} h encore positionnées dans les semaines actuelles ou futures`
          : null,
        closeWarning.remainingToAllocateHours > 0
          ? `${closeWarning.remainingToAllocateHours} h encore à répartir`
          : null,
      ].filter((value): value is string => Boolean(value))
    : [];

  return (
    <section className="chantierCard">
      <div className="chantierSectionTitle">
        <RotateCcw size={17} /> Cycle de vie
      </div>
      <div className="chantierLifecycleSummary">
        <div>
          <span>Statut</span>
          <strong>{CHANTIER_STATUS_LABELS[chantier.status]}</strong>
        </div>
        <div>
          <span>Lancé</span>
          <strong>{formatDateTime(chantier.launchedAt)}</strong>
        </div>
        <div>
          <span>Pose prévue</span>
          <strong>{formatDateOnly(chantier.plannedInstallDate)}</strong>
        </div>
      </div>

      {chantier.status === "ACTIVE" && capabilities.canCloseReopen ? (
        <div className="chantierLifecycleAction">
          <p>
            Clôturer indique que les travaux principaux sont terminés. Annuler indique que le
            chantier est abandonné ou a été lancé par erreur. Aucun dossier n’est supprimé.
          </p>
          <div className="chantierLifecycleChoices">
            <button
              type="button"
              className="secondaryButton"
              aria-pressed={closingAction === "close"}
              disabled={busy}
              onClick={() => {
                setClosingAction("close");
                setCancelConfirmed(false);
              }}
            >
              <CheckCircle2 size={15} /> Clôturer le chantier
            </button>
            <button
              type="button"
              className="chantierArchiveButton"
              aria-pressed={closingAction === "cancel"}
              disabled={busy}
              onClick={() => {
                setClosingAction("cancel");
                setCancelConfirmed(false);
              }}
            >
              <Ban size={15} /> Annuler le chantier
            </button>
          </div>
          {closingAction ? (
            <div className="chantierLifecycleConfirmation">
              <strong>
                {closingAction === "cancel" ? "Confirmer l’annulation" : "Confirmer la clôture"}
              </strong>
              {closeWarning?.hasRemainingCharge ? (
                <div className="chantierLifecycleWarning">
                  <strong>Attention, il reste de la charge dans le Grand planning.</strong>
                  <span>
                    {closeWarningParts.join(" · ")}. Cette action retirera le chantier du planning
                    actif et libérera sa capacité. Les heures déjà réalisées restent conservées.
                  </span>
                </div>
              ) : null}
              {closingAction === "close" ? (
                <>
                  <label className="chantierField">
                    <span>Motif de clôture</span>
                    <input
                      value={closeReason}
                      onChange={(event) => setCloseReason(event.target.value)}
                      maxLength={1000}
                      disabled={busy}
                      placeholder="Motif obligatoire de fermeture"
                    />
                  </label>
                  {purchaseWarning === null ? (
                    <div className="chantierLifecycleWarning" role="alert">
                      Impossible de vérifier les BC. Actualise ou demande l&apos;accès Achats avant
                      de clôturer.
                    </div>
                  ) : purchaseWarning.count > 0 ? (
                    <div className="chantierLifecycleWarning">
                      <strong>
                        {purchaseWarning.count} BC non rapproché(s) ·{" "}
                        {(purchaseWarning.amountHtCents / 100).toLocaleString("fr-FR", {
                          style: "currency",
                          currency: "EUR",
                        })}{" "}
                        HT engagés sur ce chantier.
                      </strong>
                      <p>
                        Le lien entre les BC et les factures Pennylane n&apos;est pas encore
                        opérationnel. Vérifie ces engagements avant de clôturer.
                      </p>
                      <ul>
                        {purchaseWarning.orders.map((order) => (
                          <li key={order.orderId}>
                            {order.reference} · {order.supplierName} ·{" "}
                            {(order.amountHtCents / 100).toLocaleString("fr-FR", {
                              style: "currency",
                              currency: "EUR",
                            })}{" "}
                            HT
                          </li>
                        ))}
                      </ul>
                      <label className="chantierArchiveCheck">
                        <input
                          type="radio"
                          name="purchase-close-review"
                          checked={purchaseDecision === "KEEP"}
                          disabled={busy}
                          onChange={() => {
                            setPurchaseDecision("KEEP");
                            setRemoveConfirmed(false);
                          }}
                        />
                        Conserver les engagements : factures encore possibles ou à vérifier
                      </label>
                      <label className="chantierArchiveCheck">
                        <input
                          type="radio"
                          name="purchase-close-review"
                          checked={purchaseDecision === "REMOVE"}
                          disabled={busy || !canRemovePurchases}
                          onChange={() => setPurchaseDecision("REMOVE")}
                        />
                        Retirer les engagements de ce chantier sans effacer les BC
                        {!canRemovePurchases ? " (droit Achats modification requis)" : ""}
                      </label>
                      {purchaseDecision === "REMOVE" ? (
                        <label className="chantierArchiveCheck">
                          <input
                            type="checkbox"
                            checked={removeConfirmed}
                            disabled={busy}
                            onChange={(event) => setRemoveConfirmed(event.target.checked)}
                          />
                          Je confirme le retrait des engagements sur ce chantier, sans toucher aux
                          éventuelles affectations des autres chantiers.
                        </label>
                      ) : null}
                    </div>
                  ) : (
                    <p>Aucun BC engagé à vérifier pour ce chantier.</p>
                  )}
                  <button
                    type="button"
                    className="primaryButton chantierFitButton"
                    disabled={
                      busy ||
                      !closeReason.trim() ||
                      purchaseWarning === null ||
                      (purchaseWarning.count > 0 &&
                        (!purchaseDecision || (purchaseDecision === "REMOVE" && !removeConfirmed)))
                    }
                    onClick={() =>
                      void mutate(
                        {
                          action: "markDone",
                          chantierId: chantier.id,
                          expectedUpdatedAt: chantier.updatedAt,
                          reason: closeReason,
                          ...(purchaseWarning && purchaseWarning.count > 0
                            ? {
                                purchaseReview: {
                                  decision: purchaseDecision,
                                  token: purchaseWarning.token,
                                  confirmRemove: purchaseDecision === "REMOVE" && removeConfirmed,
                                },
                              }
                            : {}),
                        },
                        "Chantier clôturé : statut Terminé.",
                      )
                    }
                  >
                    <CheckCircle2 size={15} /> Confirmer la clôture
                  </button>
                </>
              ) : (
                <>
                  <p>
                    Les devis, documents, heures réalisées et historique sont conservés. Le chantier
                    sera classé dans « Annulés », pas dans « Terminés ».
                  </p>
                  <label className="chantierField">
                    <span>Motif d’annulation</span>
                    <input
                      value={cancelReason}
                      onChange={(event) => setCancelReason(event.target.value)}
                      maxLength={1000}
                      disabled={busy}
                      placeholder="Ex. abandon du client, chantier de test, lancement par erreur…"
                    />
                  </label>
                  <label className="chantierArchiveCheck">
                    <input
                      type="checkbox"
                      checked={cancelConfirmed}
                      disabled={busy}
                      onChange={(event) => setCancelConfirmed(event.target.checked)}
                    />
                    Je confirme l’annulation de ce chantier et son retrait du planning actif.
                  </label>
                  <button
                    type="button"
                    className="chantierArchiveButton"
                    disabled={busy || !cancelReason.trim() || !cancelConfirmed}
                    onClick={() =>
                      void mutate(
                        {
                          action: "cancel",
                          chantierId: chantier.id,
                          expectedUpdatedAt: chantier.updatedAt,
                          reason: cancelReason,
                          confirmed: true,
                        },
                        "Chantier annulé. Documents et heures réalisées conservés.",
                      )
                    }
                  >
                    <Ban size={15} /> Confirmer l’annulation
                  </button>
                </>
              )}
              <button
                type="button"
                className="secondaryButton chantierFitButton"
                disabled={busy}
                onClick={() => {
                  setClosingAction(null);
                  setCancelConfirmed(false);
                }}
              >
                Retour sans modifier
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {chantier.status === "CANCELLED" ? (
        <div className="chantierLifecycleWarning" role="status">
          <strong>Chantier annulé</strong>
          <span>
            {[...chantier.history].reverse().find((event) => event.type === "CANCELLED")?.summary}
          </span>
          <span>
            Le dossier reste consultable. Une réouverture remettra le chantier en Actif, avec des
            semaines à replanifier.
          </span>
        </div>
      ) : null}

      {(chantier.status === "DONE" || chantier.status === "CANCELLED") && canManageDoneLifecycle ? (
        <div className="chantierLifecycleAction chantierLifecycleSplit">
          {capabilities.canCloseReopen ? (
            <div>
              <strong>Reprendre les travaux</strong>
              <input
                value={reactivateReason}
                onChange={(event) => setReactivateReason(event.target.value)}
                placeholder="Motif obligatoire de réouverture"
              />
              <button
                type="button"
                className="secondaryButton"
                disabled={busy || !reactivateReason.trim()}
                onClick={() =>
                  void mutate(
                    { action: "reactivate", chantierId: chantier.id, reason: reactivateReason },
                    "Chantier remis en Actif.",
                  )
                }
              >
                <RotateCcw size={15} /> Remettre Actif
              </button>
            </div>
          ) : null}
          {capabilities.canArchive ? (
            <div>
              <strong>Archiver</strong>
              <p>
                Le résumé des réserves, SAV, factures et actions sera enrichi à mesure que ces
                modules sont raccordés. L&apos;archivage reste manuel.
              </p>
              <label className="chantierArchiveCheck">
                <input
                  type="checkbox"
                  checked={archiveReviewed}
                  onChange={(event) => setArchiveReviewed(event.target.checked)}
                />{" "}
                J&apos;ai vérifié les éléments encore ouverts
              </label>
              <button
                type="button"
                className="chantierArchiveButton"
                disabled={busy || !archiveReviewed}
                onClick={() =>
                  void mutate(
                    { action: "archive", chantierId: chantier.id, openItemsReviewed: true },
                    "Chantier archivé.",
                  )
                }
              >
                <Archive size={15} /> Archiver
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {chantier.status === "ARCHIVED" && capabilities.canArchive ? (
        <div className="chantierLifecycleAction">
          <strong>Réactivation complète</strong>
          <p>
            Un SAV pourra plus tard être ajouté sans réactiver tout le chantier. Ici, la
            réactivation remet réellement le chantier dans les vues opérationnelles.
          </p>
          <input
            value={unarchiveReason}
            onChange={(event) => setUnarchiveReason(event.target.value)}
            placeholder="Motif obligatoire"
          />
          <button
            type="button"
            className="primaryButton chantierFitButton"
            disabled={busy || !unarchiveReason.trim()}
            onClick={() =>
              void mutate(
                { action: "unarchive", chantierId: chantier.id, reason: unarchiveReason },
                "Chantier réactivé depuis les archives.",
              )
            }
          >
            <RotateCcw size={15} /> Réactiver
          </button>
        </div>
      ) : null}
    </section>
  );
}

function FollowTab({
  canViewQuoteDisbursement,
  chantier,
  commercialCase,
  quotes,
  busy,
  capabilities,
  mutate,
  mutateCommercial,
  quoteHistory,
}: {
  quoteHistory: React.ReactNode;
  chantier: ChantierRecord;
  commercialCase: CommercialCase | null;
  quotes: NativeQuotesPayload;
  busy: boolean;
  capabilities: ChantierCapabilities;
  canViewQuoteDisbursement: boolean;
  mutate: (body: MutationBody, message: string) => Promise<boolean>;
  mutateCommercial: (body: MutationBody, message: string) => Promise<boolean>;
}) {
  return (
    <ChantierOperationalWorkspace
      canViewQuoteDisbursement={canViewQuoteDisbursement}
      chantier={chantier}
      commercialCase={commercialCase}
      quotes={quotes}
      busy={busy}
      canModify={
        capabilities.canModify && chantier.status !== "ARCHIVED" && chantier.status !== "CANCELLED"
      }
      mutate={mutate}
      mutateCommercial={mutateCommercial}
      quoteHistory={quoteHistory}
    />
  );
}

function ChantierQuoteRow({
  quote,
  commercialCase,
  busy,
  canUploadSignedQuote,
  uploadSignedQuote,
}: {
  quote: NativeQuoteRecord;
  commercialCase: CommercialCase | null;
  busy: boolean;
  canUploadSignedQuote: boolean;
  uploadSignedQuote: (quoteId: string, file: File) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const documents =
    commercialCase?.documents.filter(
      (document) => document.signedQuoteId === quote.id && isCommercialSignedQuote(document),
    ) ?? [];
  return (
    <div className="chantierDocuments">
      <div className="chantierDocumentRow">
        <span className="chantierDocumentIcon">
          <FileText size={17} />
        </span>
        <div className="chantierDocumentMeta">
          <strong>{quote.model.subject}</strong>
          <small>
            {[
              quote.finalPdf?.quoteNumber,
              `${quote.variantName} V${quote.version}`,
              isCommercialQuoteLost(commercialCase, quote.id)
                ? "Perdu"
                : quoteDocumentStatusLabel(quote.status),
            ]
              .filter(Boolean)
              .join(" · ")}
          </small>
        </div>
        <div className="chantierDocumentActions">
          <Link
            href={quoteHref(quote.id)}
            className="secondaryButton"
            aria-label={`Ouvrir le devis : ${quote.model.subject}, ${quote.variantName} V${quote.version}`}
          >
            Ouvrir le devis
          </Link>
          {commercialCase &&
          canUploadSignedQuote &&
          !isCommercialQuoteLost(commercialCase, quote.id) &&
          canAttachSignedQuote(quote) ? (
            <>
              <input
                ref={inputRef}
                type="file"
                accept=".pdf,application/pdf"
                aria-label={`PDF signé : ${quote.model.subject}, ${quote.variantName} V${quote.version}`}
                hidden
                disabled={busy}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void uploadSignedQuote(quote.id, file);
                }}
              />
              <button
                type="button"
                className="secondaryButton"
                disabled={busy}
                onClick={() => inputRef.current?.click()}
              >
                <Upload size={14} /> Déposer le devis signé
              </button>
            </>
          ) : null}
        </div>
      </div>
      {commercialCase
        ? documents.map((document) => (
            <DocumentRow key={document.id} item={commercialCase} document={document} />
          ))
        : null}
    </div>
  );
}

function DocumentsTab({
  chantier,
  commercialCase,
  taskDocuments,
  openQuoteUpload,
}: {
  chantier: ChantierRecord;
  commercialCase: CommercialCase | null;
  taskDocuments: TaskDocumentsState;
  openQuoteUpload?: () => void;
}) {
  const documents = commercialCase?.documents ?? [];
  const taskCount = taskDocuments.status === "ready" ? taskDocuments.documents.length : 0;
  return (
    <section className="chantierCard">
      <div className="chantierSectionTitle">
        <Paperclip size={17} /> Documents liés{" "}
        <span className="chantierCountPill">{documents.length + taskCount}</span>
      </div>
      {openQuoteUpload ? (
        <button type="button" className="secondaryButton" onClick={openQuoteUpload}>
          <Upload size={14} /> Déposer le devis signé
        </button>
      ) : null}
      <p className="chantierHint">
        Les documents de l&apos;affaire et les pièces jointes des tâches rattachées sont accessibles
        ici sans copie du fichier d&apos;origine.
      </p>
      {documents.length === 0 ? (
        <div className="chantierDocumentsEmpty">
          <FileText size={28} />
          <strong>Aucun document commercial lié</strong>
        </div>
      ) : (
        <div className="chantierDocuments">
          {documents.map((document) =>
            commercialCase ? (
              <DocumentRow key={document.id} item={commercialCase} document={document} />
            ) : null,
          )}
        </div>
      )}
      {taskDocuments.status !== "forbidden" ? (
        <section className="chantierTaskDocuments" aria-label="Pièces jointes des tâches">
          <div className="chantierSectionTitle">
            <Paperclip size={15} /> Pièces jointes des tâches
            {taskDocuments.status === "ready" ? (
              <span className="chantierCountPill">{taskCount}</span>
            ) : null}
          </div>
          {taskDocuments.status === "loading" ? (
            <p className="chantierHint">Chargement des pièces jointes…</p>
          ) : taskDocuments.status === "unavailable" ? (
            <p className="chantierHint" role="status">
              Impossible de charger les pièces jointes des tâches.
            </p>
          ) : taskDocuments.status === "ready" && taskDocuments.documents.length ? (
            <div className="chantierDocuments">
              {taskDocuments.documents.map((document) => {
                const entry = encodeURIComponent(document.entryId);
                const url = `/api/desktop/entries/${entry}/attachments/${encodeURIComponent(document.id)}`;
                return (
                  <DocumentFileRow
                    key={`${document.entryId}:${document.id}`}
                    document={document}
                    url={url}
                    downloadUrl={`${url}?download=1`}
                    origin={
                      <Link className="chantierDocumentOrigin" href={`/entrees?entree=${entry}`}>
                        Tâche : {document.entryLabel}
                      </Link>
                    }
                  />
                );
              })}
            </div>
          ) : (
            <p className="chantierHint">Aucune pièce jointe dans les tâches rattachées.</p>
          )}
        </section>
      ) : null}
      <div className="chantierLaunchDocState">
        <div>
          <span>Devis</span>
          <strong>
            {chantier.launchDocuments.quote === "PRESENT"
              ? "Présent au lancement"
              : "Déclaré absent"}
          </strong>
        </div>
        <div>
          <span>Devis signé</span>
          <strong>
            {chantier.launchDocuments.signedQuote === "PRESENT"
              ? "Présent au lancement"
              : commercialCase && commercialHasSignedQuote(commercialCase)
                ? "Déposé"
                : "Déclaré absent"}
          </strong>
        </div>
        <div>
          <span>Déboursé</span>
          <strong>
            {chantier.launchDocuments.costing === "PRESENT"
              ? "Présent au lancement"
              : "Déclaré absent"}
          </strong>
        </div>
      </div>
    </section>
  );
}

function DocumentRow({ item, document }: { item: CommercialCase; document: CommercialDocument }) {
  return (
    <DocumentFileRow
      document={document}
      url={documentHref(item, document)}
      downloadUrl={documentHref(item, document, true)}
      signedQuote={isCommercialSignedQuote(document)}
    />
  );
}

function DocumentFileRow({
  document,
  url,
  downloadUrl,
  signedQuote,
  origin,
}: {
  document: Pick<
    ChantierTaskDocument,
    "fileName" | "contentType" | "sizeBytes" | "uploadedAt" | "uploadedByName"
  >;
  url: string;
  downloadUrl: string;
  signedQuote?: boolean;
  origin?: React.ReactNode;
}) {
  const [preview, setPreview] = useState(false);
  const image = document.contentType.startsWith("image/");
  const pdf = document.contentType === "application/pdf";
  const Icon = image ? ImageIcon : FileText;
  return (
    <div className="chantierDocumentRow">
      <span className="chantierDocumentIcon">
        <Icon size={17} />
      </span>
      <div className="chantierDocumentMeta">
        <strong>{document.fileName}</strong>
        <small>
          {signedQuote ? "Devis signé · " : ""}
          {formatBytes(document.sizeBytes)} · {document.uploadedByName} ·{" "}
          {formatDateTime(document.uploadedAt)}
        </small>
        {origin}
      </div>
      <div className="chantierDocumentActions">
        {image || pdf ? (
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setPreview((value) => !value)}
          >
            <Eye size={14} /> {preview ? "Fermer" : "Aperçu"}
          </button>
        ) : null}
        <a className="secondaryButton" href={downloadUrl}>
          <Download size={14} /> Télécharger
        </a>
      </div>
      {preview ? (
        <div className="chantierDocumentPreview">
          {image ? (
            <img src={url} alt={document.fileName} />
          ) : (
            <iframe src={url} title={document.fileName} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function CapacityTab({
  chantier,
  busy,
  canModify,
  mutate,
}: {
  chantier: ChantierRecord;
  busy: boolean;
  canModify: boolean;
  mutate: (body: MutationBody, message: string) => Promise<boolean>;
}) {
  const [be, setBe] = useState(String(chantier.plannedHours.be));
  const [workshop, setWorkshop] = useState(String(chantier.plannedHours.workshop));
  const [install, setInstall] = useState(String(chantier.plannedHours.install));
  const [reason, setReason] = useState("");
  const remaining = chantierRemainingHours(chantier);

  return (
    <section className="chantierCard">
      <div className="chantierSectionTitle">
        <CalendarClock size={17} /> Charge chantier
      </div>
      <div className="chantierHoursSummary">
        <HourMetric
          label="BE"
          planned={chantier.plannedHours.be}
          actual={chantier.actualHours.be}
          remaining={remaining.be}
        />
        <HourMetric
          label="Atelier"
          planned={chantier.plannedHours.workshop}
          actual={chantier.actualHours.workshop}
          remaining={remaining.workshop}
        />
        <HourMetric
          label="Pose"
          planned={chantier.plannedHours.install}
          actual={chantier.actualHours.install}
          remaining={remaining.install}
        />
      </div>
      <p className="chantierHint">
        Le réalisé est à 0 tant que le module Heures n&apos;est pas raccordé. Lorsqu&apos;il le
        sera, les heures réelles alimenteront automatiquement le reste à faire sans masquer un
        éventuel dépassement.
      </p>

      {canModify ? (
        <div className="chantierHoursEdit">
          <div className="chantierGrid3">
            <Field label="BE prévisionnel (h)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={be}
                onChange={(event) => setBe(event.target.value)}
              />
            </Field>
            <Field label="Atelier prévisionnel (h)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={workshop}
                onChange={(event) => setWorkshop(event.target.value)}
              />
            </Field>
            <Field label="Pose prévisionnelle (h)">
              <input
                type="number"
                min="0"
                step="0.5"
                value={install}
                onChange={(event) => setInstall(event.target.value)}
              />
            </Field>
          </div>
          <Field label="Motif obligatoire de modification">
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Ex. complément demandé, réévaluation atelier…"
            />
          </Field>
          <button
            type="button"
            className="primaryButton chantierFitButton"
            disabled={busy || !reason.trim()}
            onClick={() =>
              void mutate(
                {
                  action: "updatePlannedHours",
                  chantierId: chantier.id,
                  be: Number(be || 0),
                  workshop: Number(workshop || 0),
                  install: Number(install || 0),
                  reason,
                },
                "Heures prévisionnelles mises à jour et historisées.",
              )
            }
          >
            <Save size={15} /> Enregistrer la charge
          </button>
        </div>
      ) : null}
    </section>
  );
}

function HourMetric({
  label,
  planned,
  actual,
  remaining,
}: {
  label: string;
  planned: number;
  actual: number;
  remaining: number;
}) {
  return (
    <div className={remaining < 0 ? "isNegative" : undefined}>
      <strong>{label}</strong>
      <span>
        <b>{planned}</b> h prévues
      </span>
      <span>{actual} h réelles</span>
      <span>{remaining} h restantes</span>
    </div>
  );
}

function HistoryTab({ chantier }: { chantier: ChantierRecord }) {
  return (
    <section className="chantierCard">
      <div className="chantierSectionTitle">
        <History size={17} /> Historique
      </div>
      <div className="chantierHistory">
        {[...chantier.history].reverse().map((event) => (
          <div key={event.id} className="chantierHistoryRow">
            <span />
            <div>
              <strong>{event.summary}</strong>
              <small>
                {event.actorName} · {formatDateTime(event.at)}
              </small>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="chantierField">
      <span>{label}</span>
      {children}
    </label>
  );
}

function ChantierStyles() {
  return (
    <style jsx global>{`
      .chantierWorkspace {
        display: grid;
        gap: 14px;
        width: 100%;
      }
      .chantierHeading {
        display: flex;
        justify-content: space-between;
        gap: 18px;
        align-items: flex-start;
      }
      .chantierBack {
        display: inline-block;
        margin-bottom: 7px;
        color: #7564cc;
        font-size: 12px;
        font-weight: 750;
        text-decoration: none;
      }
      .chantierTitleRow {
        display: flex;
        gap: 6px;
        align-items: center;
        flex-wrap: wrap;
      }
      .chantierHeading h1 {
        margin: 6px 0 3px;
        font-size: 28px;
      }
      .chantierHeading p {
        margin: 0;
        color: #8b8692;
        font-size: 13px;
      }
      .chantierHeadingActions {
        display: flex;
        gap: 7px;
      }
      .chantierHeadingActions .secondaryButton,
      .chantierRefresh {
        min-height: 38px;
        padding: 0 12px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        border: 1px solid #ddd9e8;
        border-radius: 8px;
        background: white;
        color: #5c5765;
        font-size: 12px;
        text-decoration: none;
      }
      .chantierLifecycle,
      .chantierWarningPill,
      .chantierCountPill {
        width: max-content;
        padding: 5px 8px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
      }
      .chantierLifecycle-cancelled {
        background: #fff0ec;
        color: #a3493a;
      }
      .chantierLifecycleChoices {
        display: flex;
        flex-wrap: wrap;
        gap: 10px;
      }
      .chantierLifecycleChoices button,
      .chantierLifecycleConfirmation button {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-height: 38px;
      }
      .chantierLifecycleConfirmation {
        display: grid;
        gap: 12px;
        border-top: 1px solid #e9e5f0;
        padding-top: 14px;
      }
      .chantierLifecycleAction .chantierArchiveCheck input {
        width: auto;
        flex: 0 0 auto;
      }
      .chantierLifecycle-active {
        background: #e9f7ee;
        color: #378058;
      }
      .chantierLifecycle-done {
        background: #eef2fa;
        color: #546e9d;
      }
      .chantierLifecycle-archived {
        background: #ece9ed;
        color: #706a74;
      }
      .chantierWarningPill {
        background: #fff0dd;
        color: #a45f18;
      }
      .chantierMessage {
        padding: 10px 12px;
        border-radius: 9px;
        font-size: 12.5px;
      }
      .chantierError {
        border: 1px solid #efc4bc;
        background: #fff5f3;
        color: #a3493a;
      }
      .chantierSuccess {
        border: 1px solid #c4e4cf;
        background: #f1faf4;
        color: #347850;
      }
      .chantierTabs {
        padding: 6px;
        display: flex;
        gap: 5px;
        overflow-x: auto;
        border: 1px solid #e3deed;
        border-radius: 10px;
        background: #faf8ff;
      }
      .chantierTabs button {
        min-height: 40px;
        padding: 0 12px;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        flex: 0 0 auto;
        border: 1px solid transparent;
        border-radius: 8px;
        background: transparent;
        color: #706978;
        font-size: 12.5px;
        font-weight: 750;
      }
      .chantierTabs button:hover {
        background: white;
        color: #5f51a1;
      }
      .chantierTabs button.isActive {
        border-color: #a894ec;
        background: white;
        color: #6551c7;
        box-shadow: 0 2px 8px rgb(87 67 150 / 0.08);
      }
      .chantierTabs small {
        min-width: 20px;
        padding: 2px 6px;
        border-radius: 999px;
        background: #eeeaf6;
        color: #766c86;
        font-size: 10px;
      }
      .chantierTabBody {
        min-height: 420px;
      }
      .chantierCard {
        padding: 15px;
        display: grid;
        gap: 12px;
        border: 1px solid #e9e5f0;
        border-radius: 11px;
        background: white;
      }
      .chantierSectionTitle {
        display: flex;
        align-items: center;
        gap: 7px;
        color: #514c59;
        font-size: 15px;
        font-weight: 800;
      }
      .chantierSectionHeader {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .chantierEditActions {
        display: flex;
        align-items: center;
        gap: 7px;
      }
      .chantierEditButton,
      .chantierEditActions .secondaryButton,
      .chantierEditActions .primaryButton {
        min-height: 34px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .chantierIdentityGrid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .chantierIdentityNotes {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .chantierInfoCell {
        min-height: 62px;
        padding: 10px 12px;
        display: grid;
        align-content: center;
        gap: 4px;
        border: 1px solid #ece8f2;
        border-radius: 9px;
        background: #fbfaff;
      }
      .chantierInfoCell > span {
        color: #81798c;
        font-size: 10px;
        font-weight: 750;
        text-transform: uppercase;
        letter-spacing: 0.02em;
      }
      .chantierInfoCell > strong {
        color: #494452;
        font-size: 13px;
        font-weight: 650;
        white-space: pre-wrap;
      }
      .chantierInfoCell.isStrong {
        border-color: #ddd4f4;
        background: #f7f4ff;
      }
      .chantierInfoCell.isStrong > strong {
        color: #5f4fc3;
        font-size: 14px;
        font-weight: 850;
      }
      .chantierCountPill {
        background: #eeeaf6;
        color: #6c6478;
      }
      .chantierGrid2 {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 9px;
      }
      .chantierGrid3 {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 9px;
      }
      .chantierField {
        display: grid;
        gap: 5px;
      }
      .chantierField > span {
        color: #5e5965;
        font-size: 12px;
        font-weight: 750;
      }
      .chantierField input,
      .chantierField textarea {
        width: 100%;
        padding: 10px 11px;
        border: 1px solid #ddd9e5;
        border-radius: 8px;
        background: white;
        color: var(--text);
        outline: none;
        font: inherit;
        font-size: 13px;
      }
      .chantierField textarea {
        resize: vertical;
      }
      .chantierField input:disabled,
      .chantierField textarea:disabled {
        background: #f7f6f8;
        color: #756f7b;
      }
      .chantierFitButton {
        width: max-content;
      }
      .chantierHint {
        margin: 0;
        color: #8d8794;
        font-size: 12px;
        line-height: 1.45;
      }
      .chantierLifecycleSummary {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      .chantierLifecycleSummary > div {
        padding: 11px 12px;
        display: grid;
        gap: 4px;
        border: 1px solid #eeeaf3;
        border-radius: 8px;
        background: #fdfcff;
      }
      .chantierLifecycleSummary span {
        color: #8c8693;
        font-size: 11px;
      }
      .chantierLifecycleSummary strong {
        font-size: 13px;
      }
      .chantierLifecycleAction {
        padding: 12px;
        display: grid;
        gap: 9px;
        border: 1px solid #eee9f4;
        border-radius: 9px;
        background: #fbfaff;
      }
      .chantierLifecycleAction > p,
      .chantierLifecycleAction div > p {
        margin: 0;
        color: #817b88;
        font-size: 12px;
        line-height: 1.45;
      }
      .chantierLifecycleAction input {
        width: 100%;
        padding: 9px 10px;
        border: 1px solid #ddd9e5;
        border-radius: 7px;
        background: white;
        font-size: 13px;
      }
      .chantierLifecycleWarning {
        padding: 10px 11px;
        display: grid;
        gap: 4px;
        border: 1px solid #e6c88f;
        border-radius: 8px;
        background: #fff9ec;
        color: #8a6220;
      }
      .chantierLifecycleWarning strong {
        font-size: 12px;
      }
      .chantierLifecycleWarning span {
        font-size: 11.5px;
        line-height: 1.45;
      }
      .chantierLifecycleSplit {
        grid-template-columns: 1fr 1fr;
      }
      .chantierLifecycleSplit > div {
        display: grid;
        gap: 8px;
      }
      .chantierArchiveCheck {
        display: flex;
        align-items: center;
        gap: 7px;
        color: #726b77;
        font-size: 12px;
      }
      .chantierArchiveButton {
        width: max-content;
        min-height: 36px;
        padding: 0 11px;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        border: 1px solid #e2c5be;
        border-radius: 8px;
        background: #fff8f6;
        color: #a05243;
        font-size: 12px;
        font-weight: 750;
      }
      .chantierDocuments {
        display: grid;
        gap: 7px;
      }
      .chantierTaskDocuments {
        display: grid;
        gap: 8px;
        padding-top: 12px;
        border-top: 1px solid #eeeaf3;
      }
      .chantierDocumentOrigin {
        color: #604bb5;
        font-size: 11px;
        overflow-wrap: anywhere;
      }
      .chantierDocumentsEmpty {
        min-height: 180px;
        display: grid;
        place-items: center;
        align-content: center;
        gap: 7px;
        color: #938d99;
      }
      .chantierDocumentsEmpty strong {
        font-size: 13px;
      }
      .chantierDocumentRow {
        padding: 9px 10px;
        display: grid;
        grid-template-columns: 34px minmax(0, 1fr) auto;
        gap: 9px;
        align-items: center;
        border: 1px solid #eeeaf3;
        border-radius: 8px;
        background: #fdfcff;
      }
      .chantierDocumentIcon {
        width: 32px;
        height: 32px;
        display: grid;
        place-items: center;
        border-radius: 7px;
        background: #eee9ff;
        color: #6d59c8;
      }
      .chantierDocumentMeta {
        min-width: 0;
        display: grid;
        gap: 3px;
      }
      .chantierDocumentMeta strong {
        overflow: hidden;
        font-size: 12px;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .chantierDocumentMeta small {
        color: #918c99;
        font-size: 10.5px;
      }
      .chantierDocumentActions {
        display: flex;
        flex-wrap: wrap;
        gap: 5px;
      }
      .chantierDocumentActions .secondaryButton {
        min-height: 32px;
        padding: 0 8px;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11.5px;
      }
      .chantierDocumentPreview {
        grid-column: 1/-1;
        max-height: 520px;
        overflow: auto;
        border: 1px solid #e5e0ec;
        border-radius: 7px;
        background: #f5f4f7;
      }
      .chantierDocumentPreview img {
        display: block;
        max-width: 100%;
        margin: auto;
      }
      .chantierDocumentPreview iframe {
        width: 100%;
        height: 480px;
        border: 0;
      }
      .chantierLaunchDocState {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 7px;
      }
      .chantierLaunchDocState > div {
        padding: 10px;
        display: grid;
        gap: 4px;
        border: 1px solid #eeeaf3;
        border-radius: 8px;
      }
      .chantierLaunchDocState span {
        color: #8b8592;
        font-size: 11px;
      }
      .chantierLaunchDocState strong {
        font-size: 12.5px;
      }
      .chantierHoursSummary {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
      }
      .chantierHoursSummary > div {
        padding: 12px;
        display: grid;
        gap: 5px;
        border: 1px solid #e8e4ee;
        border-radius: 9px;
        background: #fdfcff;
      }
      .chantierHoursSummary > div > strong {
        font-size: 13px;
      }
      .chantierHoursSummary span {
        color: #77717e;
        font-size: 11.5px;
      }
      .chantierHoursSummary span b {
        color: #4f4957;
        font-size: 16px;
      }
      .chantierHoursSummary .isNegative {
        border-color: #efc5bc;
        background: #fff6f4;
      }
      .chantierHoursSummary .isNegative span:last-child {
        color: #b34f3d;
        font-weight: 800;
      }
      .chantierHoursEdit {
        padding-top: 4px;
        display: grid;
        gap: 9px;
        border-top: 1px solid #eeeaf3;
      }
      .chantierHistory {
        display: grid;
        gap: 9px;
      }
      .chantierHistoryRow {
        display: grid;
        grid-template-columns: 10px minmax(0, 1fr);
        gap: 8px;
      }
      .chantierHistoryRow > span {
        width: 7px;
        height: 7px;
        margin-top: 6px;
        border-radius: 50%;
        background: #aa9bdd;
      }
      .chantierHistoryRow > div {
        display: grid;
        gap: 3px;
      }
      .chantierHistoryRow strong {
        font-size: 12px;
        font-weight: 650;
      }
      .chantierHistoryRow small {
        color: #98929e;
        font-size: 10.5px;
      }
      .chantierLoading {
        min-height: 420px;
        display: grid;
        place-items: center;
        align-content: center;
        gap: 8px;
        border: 1px solid #e8e4ef;
        border-radius: 12px;
        background: white;
        color: #8a8592;
        font-size: 12px;
      }
      .chantierLoading strong {
        font-size: 15px;
      }
      .chantierLoading a {
        color: #6b58c6;
      }
      .chantierSpin {
        animation: chantierSpin 1s linear infinite;
      }
      @keyframes chantierSpin {
        to {
          transform: rotate(360deg);
        }
      }
      .chantierOperationalHeader strong {
        font-size: 15px;
      }
      .chantierOperationalHeader span {
        font-size: 12px;
        line-height: 1.45;
      }
      .chantierOperationalHeader > button {
        font-size: 11.5px;
        min-height: 35px;
      }
      .chantierOperationalCards strong {
        font-size: 13px;
      }
      .chantierOperationalCards small {
        font-size: 11px;
        line-height: 1.4;
      }
      .chantierOperationalCards em {
        font-size: 10.5px;
      }
      .chantierOpSpaceTitle strong {
        font-size: 15px;
      }
      .chantierOpSpaceTitle small {
        font-size: 11px;
      }
      .chantierOpSpaceTitle > button {
        font-size: 11.5px;
        min-height: 35px;
      }
      .chantierOpHint {
        font-size: 12px;
        line-height: 1.45;
      }
      .chantierOpRowMain strong {
        font-size: 13px;
      }
      .chantierOpRowMain span {
        font-size: 11px;
      }
      .chantierOpRow select,
      .chantierInstallRow select,
      .chantierTechnicalCreate select,
      .chantierTechnicalCreate input,
      .chantierInstallRow textarea {
        font-size: 12px;
      }
      .chantierOpStatus {
        font-size: 10.5px;
      }
      .chantierOpEmpty strong {
        font-size: 12px;
      }
      .chantierTechnicalCreateTitle strong {
        font-size: 14px;
      }
      .chantierTechnicalCreateTitle span {
        font-size: 11px;
      }
      .chantierTechnicalCreate label > span {
        font-size: 11.5px;
      }
      .chantierTechnicalCheck {
        font-size: 12px;
      }
      .chantierTechnicalCreate > p {
        font-size: 11px;
        line-height: 1.4;
      }
      .chantierTechnicalActions button,
      .chantierInstallRow > button {
        font-size: 11.5px;
        min-height: 35px;
      }
      .chantierFutureSpace strong {
        font-size: 14px;
      }
      .chantierFutureSpace p {
        font-size: 12px;
        line-height: 1.45;
      }
      .chantierFutureSpace small {
        font-size: 11px;
      }
      @media (max-width: 900px) {
        .chantierHeading {
          flex-direction: column;
        }
        .chantierGrid2,
        .chantierGrid3,
        .chantierHoursSummary,
        .chantierLaunchDocState,
        .chantierLifecycleSummary {
          grid-template-columns: 1fr 1fr;
        }
        .chantierLifecycleSplit {
          grid-template-columns: 1fr;
        }
      }
      @media (max-width: 620px) {
        .chantierGrid2,
        .chantierGrid3,
        .chantierHoursSummary,
        .chantierLaunchDocState,
        .chantierLifecycleSummary {
          grid-template-columns: 1fr;
        }
        .chantierDocumentRow {
          grid-template-columns: 34px minmax(0, 1fr);
        }
        .chantierDocumentActions,
        .chantierDocumentPreview {
          grid-column: 1/-1;
        }
        .chantierHeadingActions {
          flex-wrap: wrap;
        }
      }
    `}</style>
  );
}
