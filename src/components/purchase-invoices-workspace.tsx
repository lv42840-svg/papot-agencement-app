"use client";

import Link from "next/link";
import { CalculatedAmountInput } from "@/components/calculated-amount-input";
import { CheckboxChoiceList } from "@/components/checkbox-choice-list";
import { useEffect, useMemo, useState } from "react";
import { purchaseOrderAllocations, type PurchaseOrder } from "@/lib/purchases/domain";
import {
  calculateInvoiceAllocation,
  distributeCharge,
  destinationKey,
  invoiceNeedsPapotValidation,
  type InvoiceAllocationDraft,
  type InvoiceDestination,
  type InvoiceIgnoreReason,
} from "@/lib/pennylane/purchase-allocations";
import type { PurchaseInvoiceWorkspaceData } from "@/lib/pennylane/purchase-invoice-store";
import { chantierMatchesSearch } from "@/lib/ui/chantier-search";

type InvoiceTab = "ALL" | "PENDING" | "APPROVED" | "IGNORED";
const ignoreLabels: Record<InvoiceIgnoreReason, string> = {
  DUPLICATE: "Doublon",
  IMPORT_ERROR: "Erreur d’import",
};

type ResponseBody = PurchaseInvoiceWorkspaceData & { canWrite: boolean; error?: string };
type FgAssignmentResult = {
  assigned: number;
  supplierCount: number;
  matchingSupplierInvoices: number;
  skippedExisting: number;
  skippedChantierOrder: number;
  skippedDuplicate: number;
  skippedInvalid: number;
};
function fgAssignmentSummary(result: FgAssignmentResult): string {
  return (
    `${result.assigned} facture(s) validée(s) en frais généraux dans PAPOT sur ${result.matchingSupplierInvoices} facture(s) de ${result.supplierCount} fournisseur(s) FG. ` +
    `${result.skippedExisting} déjà affectée(s), ${result.skippedChantierOrder} rapprochement(s) BC chantier/SAV à vérifier, ${result.skippedDuplicate} doublon(s), ${result.skippedInvalid} autre(s) anomalie(s). ` +
    "Les factures non validées dans Pennylane restent provisoires."
  );
}

const money = (value: number | null) =>
  value === null
    ? "Indisponible"
    : (value / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
function asGlobalDraft(value: InvoiceAllocationDraft): InvoiceAllocationDraft {
  if (value.mode === "GLOBAL") return value;
  return {
    ...value,
    mode: "GLOBAL",
    rows: value.rows.map((row) => ({ ...row, sourceLineId: null })),
  };
}
function emptyDraft(): InvoiceAllocationDraft {
  return { mode: "GLOBAL", rows: [], charges: [], orderLinks: [], note: "" };
}
function rowDestination(choice: string): InvoiceDestination {
  return choice === "SAV" || choice === "GENERAL_EXPENSES"
    ? { kind: choice, chantierId: null }
    : { kind: "CHANTIER", chantierId: choice };
}
function description(code: string) {
  const text: Record<string, string> = {
    INVOICE_ALLOCATION_INCOMPLETE:
      "Le total réparti doit correspondre exactement au montant HT de la facture.",
    INVOICE_VERSION_CONFLICT:
      "Cette facture a été modifiée par un autre utilisateur. Recharge la page.",
    INVOICE_SOURCE_CHANGED:
      "La facture a changé dans Pennylane. Actualise les factures avant de reprendre.",
    INVOICE_IGNORED: "Cette facture est à ne pas traiter. Rétablis-la avant de l’affecter.",
    INVOICE_NOT_IMPORTED: "Cette facture est absente du dernier import Pennylane.",
    INVOICE_POSSIBLE_DUPLICATE:
      "Doublon potentiel : vérifie cette facture dans Pennylane avant de valider.",
    INVOICE_CHANTIER_NOT_FOUND: "Un chantier de cette ventilation n'existe plus.",
    INVOICE_ORDER_NOT_FOUND: "Un bon de commande sélectionné n'est plus disponible.",
    PENNYLANE_DISABLED: "L'import Pennylane n'est pas encore activé sur le serveur.",
    PENNYLANE_SYNC_IN_PROGRESS:
      "Une actualisation Pennylane est déjà en cours. Réessaie après sa fin.",
  };
  return text[code] ?? "Opération impossible (" + code + ").";
}

type DestinationOption = {
  id: string;
  name: string;
  status?: string;
  reference?: string | null;
  clientName?: string | null;
};

function destinationLabel(option: DestinationOption) {
  return (
    [option.reference, option.name, option.clientName].filter(Boolean).join(" · ") +
    (option.status && option.status !== "ACTIVE" ? " (chantier clôturé)" : "")
  );
}

function InvoiceDestinationPicker({
  options,
  selectedIds,
  onChange,
  disabled,
  multiple = true,
}: {
  options: DestinationOption[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  disabled: boolean;
  multiple?: boolean;
}) {
  const [query, setQuery] = useState("");
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <label>
        Rechercher par chantier, référence ou client
        <input
          type="search"
          placeholder="Tape une partie du nom ou de la référence"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          disabled={disabled}
        />
      </label>
      <CheckboxChoiceList
        label="Chantiers, SAV et frais généraux"
        options={options
          .filter((option) => chantierMatchesSearch(option, query))
          .map((option) => ({ id: option.id, label: destinationLabel(option) }))}
        selectedIds={selectedIds}
        onChange={onChange}
        disabled={disabled}
        multiple={multiple}
      />
    </div>
  );
}

function InvoiceDestinationEditor({
  destination,
  options,
  open,
  disabled,
  onToggle,
  onChange,
}: {
  destination: InvoiceDestination;
  options: DestinationOption[];
  open: boolean;
  disabled: boolean;
  onToggle: () => void;
  onChange: (destination: InvoiceDestination) => void;
}) {
  const id = destination.kind === "CHANTIER" ? (destination.chantierId ?? "") : destination.kind;
  const option = options.find((item) => item.id === id);
  return (
    <>
      <button
        type="button"
        className="secondaryButton"
        aria-expanded={open}
        disabled={disabled}
        onClick={onToggle}
      >
        Destination : {option ? destinationLabel(option) : "Chantier indisponible"}
      </button>
      {open ? (
        <InvoiceDestinationPicker
          options={options}
          selectedIds={id ? [id] : []}
          disabled={disabled}
          multiple={false}
          onChange={([choice]) => {
            if (choice && options.some((item) => item.id === choice)) {
              onChange(rowDestination(choice));
            }
          }}
        />
      ) : null}
    </>
  );
}

function SupplierReferenceField({
  order,
  disabled,
  onSave,
}: {
  order: PurchaseOrder;
  disabled: boolean;
  onSave: (value: string) => void;
}) {
  const [value, setValue] = useState(order.supplierReference ?? "");
  return (
    <div style={{ display: "flex", gap: 6, alignItems: "end", flexWrap: "wrap" }}>
      <label style={{ display: "grid", gap: 4 }}>
        N° fournisseur
        <input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          disabled={disabled}
          maxLength={120}
          placeholder="N° du BC chez le fournisseur"
        />
      </label>
      <button
        type="button"
        className="secondaryButton"
        disabled={disabled || value.trim() === (order.supplierReference ?? "")}
        onClick={() => onSave(value.trim())}
      >
        Enregistrer le n° fournisseur
      </button>
    </div>
  );
}

export function PurchaseInvoicesWorkspace({ initialTab = "ALL" }: { initialTab?: InvoiceTab }) {
  const [data, setData] = useState<ResponseBody | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [invoiceTab, setInvoiceTab] = useState<InvoiceTab>(initialTab);
  const [draft, setDraft] = useState<InvoiceAllocationDraft>(emptyDraft);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [destinationPicker, setDestinationPicker] = useState<string | null>(null);
  const [destinationChoices, setDestinationChoices] = useState<string[]>([]);
  const [orderFrom, setOrderFrom] = useState("");
  const [orderTo, setOrderTo] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [ignoreReason, setIgnoreReason] = useState<InvoiceIgnoreReason | "">("");
  const [duplicateReason, setDuplicateReason] = useState("");
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);

  async function load() {
    const response = await fetch("/api/desktop/purchase-invoices", { cache: "no-store" });
    const body = (await response.json()) as ResponseBody;
    if (!response.ok) throw new Error(body.error ?? "INVOICE_LOAD_FAILED");
    setData(body);
    setSelectedId((id) => {
      const current =
        invoiceTab === "APPROVED"
          ? body.validatedInvoices
          : invoiceTab === "IGNORED"
            ? body.ignoredInvoices
            : invoiceTab === "PENDING"
              ? body.invoices.filter((invoice) => invoiceNeedsPapotValidation(invoice.workflow))
              : body.invoices;
      return current.some((item) => item.id === id) ? id : (current[0]?.id ?? "");
    });
  }
  useEffect(() => {
    void load().catch(() => setError("Impossible de charger les factures fournisseurs."));
  }, []);

  const currentTabInvoices =
    invoiceTab === "APPROVED"
      ? (data?.validatedInvoices ?? [])
      : invoiceTab === "IGNORED"
        ? (data?.ignoredInvoices ?? [])
        : (data?.invoices ?? []);
  const visibleInvoices = currentTabInvoices.filter(
    (invoice) =>
      (invoiceTab === "ALL" ||
        invoiceTab === "IGNORED" ||
        (invoiceTab === "PENDING"
          ? invoiceNeedsPapotValidation(invoice.workflow)
          : Boolean(invoice.state?.approved))) &&
      [invoice.supplierName, invoice.invoiceNumber, invoice.invoiceDate ?? ""]
        .join(" ")
        .toLocaleLowerCase("fr-FR")
        .includes(search.toLocaleLowerCase("fr-FR")),
  );
  const selected =
    visibleInvoices.find((item) => item.id === selectedId) ?? visibleInvoices[0] ?? null;
  const isIgnored = selected?.workflow === "IGNORED";
  const canEditSelected = Boolean(data?.canWrite && selected?.availableInPennylane && !isIgnored);

  useEffect(() => {
    const current = selected?.state?.draft ?? selected?.state?.approved?.draft ?? emptyDraft();
    setDraft(asGlobalDraft(current));
    setIgnoreReason("");
    setDestinationPicker(null);
    setDestinationChoices([]);
    setDuplicateReason("");
    setDuplicateConfirmed(false);
  }, [selected?.id, selected?.state?.version]);

  const ordersById = new Map((data?.orders ?? []).map((order) => [order.id, order]));
  const linkedOrderIds = new Set(draft.orderLinks.map((link) => link.orderId));
  const pendingOrderProposals = (selected?.proposedOrders ?? []).filter((order) => {
    const balance = data?.orderBalances[order.id];
    return (
      !linkedOrderIds.has(order.id) &&
      !balance?.settled &&
      (balance?.remainingHtCents ?? order.amountHtCents) > 0
    );
  });
  const visibleProposedOrders = pendingOrderProposals.filter((order) => {
    const text = [
      order.reference,
      order.chantierName,
      order.clientName,
      ordersById.get(order.id)?.supplierReference,
    ]
      .join(" ")
      .toLocaleLowerCase("fr-FR");
    const date = order.createdAt.slice(0, 10);
    return (
      text.includes(orderSearch.trim().toLocaleLowerCase("fr-FR")) &&
      (!orderFrom || date >= orderFrom) &&
      (!orderTo || date <= orderTo)
    );
  });
  const linkedOrderProposals = (selected?.proposedOrders ?? []).filter((order) =>
    linkedOrderIds.has(order.id),
  );

  const destinationOptions: DestinationOption[] = [
    ...(data?.chantiers ?? []),
    { id: "SAV", name: "SAV" },
    { id: "GENERAL_EXPENSES", name: "Frais généraux" },
  ];
  const destinationById = new Map(destinationOptions.map((option) => [option.id, option]));
  const calculation = useMemo(() => {
    try {
      return calculateInvoiceAllocation(draft);
    } catch {
      return null;
    }
  }, [draft]);
  const complete =
    selected?.amountHtCents !== null &&
    calculation !== null &&
    calculation.destinations.length > 0 &&
    calculation.totalHtCents === selected?.amountHtCents;

  function editRow(id: string, update: Partial<InvoiceAllocationDraft["rows"][number]>) {
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) => (row.id === id ? { ...row, ...update } : row)),
    }));
  }
  function openDestinationPicker(picker: string | null) {
    setDestinationPicker(picker);
    setDestinationChoices([]);
  }
  function addRows() {
    const choices = destinationChoices.filter((id) => destinationById.has(id));
    if (!choices.length || choices.length + draft.rows.length > 1000) return;
    const rows = choices.map((id) => ({
      id: crypto.randomUUID(),
      sourceLineId: null,
      destination: rowDestination(id),
      amountHtCents: 0,
    }));
    setDraft((current) => ({ ...current, rows: [...current.rows, ...rows] }));
    openDestinationPicker(null);
  }
  function applyOrder(order: PurchaseOrder) {
    if (draft.orderLinks.some((link) => link.orderId === order.id)) return;
    const links = purchaseOrderAllocations(order);
    const balance = data?.orderBalances[order.id];
    if (balance?.settled) {
      setError("Ce bon de commande est soldé. Corrige d'abord le rapprochement précédent.");
      return;
    }
    const toApply = balance ? balance.remainingHtCents : order.amountHtCents;
    if (toApply <= 0) {
      setError("Ce bon de commande est déjà intégralement facturé.");
      return;
    }
    const shares = distributeCharge(
      toApply,
      links.map((link, index) => ({ key: String(index), weight: link.amountHtCents })),
    );
    setDraft((current) => ({
      ...current,
      rows: [
        ...current.rows,
        ...links.map((link, index) => ({
          id: crypto.randomUUID(),
          sourceLineId: null,
          destination: {
            kind: link.destinationType ?? "CHANTIER",
            chantierId: link.chantierId,
          } as InvoiceDestination,
          amountHtCents: shares.get(String(index)) ?? 0,
        })),
      ],
      orderLinks: [
        ...current.orderLinks,
        {
          orderId: order.id,
          appliedHtCents: toApply,
          settle: false,
        },
      ],
    }));
    setNotice("Répartition du BC reprise. Vérifie les montants et les éventuels frais.");
  }
  async function saveSupplierReference(order: PurchaseOrder, supplierReference: string) {
    if (!canEditSelected || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desktop/purchases", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_SUPPLIER_REFERENCE",
          orderId: order.id,
          expectedUpdatedAt: order.updatedAt,
          supplierReference,
        }),
      });
      const result = (await response.json()) as { order?: PurchaseOrder; error?: string };
      if (!response.ok || !result.order) {
        if (result.error === "PURCHASE_ORDER_VERSION_CONFLICT") {
          throw new Error("Ce BC a changé entre-temps. Actualise les factures avant de réessayer.");
        }
        throw new Error("Impossible d’enregistrer le numéro fournisseur.");
      }
      const updated = result.order;
      setData((current) =>
        current
          ? {
              ...current,
              orders: current.orders.map((item) => (item.id === updated.id ? updated : item)),
            }
          : current,
      );
      setNotice("Numéro fournisseur enregistré sur le bon de commande.");
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message.startsWith("Ce BC a changé")
          ? cause.message
          : "Impossible d’enregistrer le numéro fournisseur.",
      );
    } finally {
      setBusy(false);
    }
  }
  async function setDisposition(action: "IGNORE" | "RESTORE", reason?: InvoiceIgnoreReason) {
    if (!selected || !data?.canWrite || busy) return;
    if (
      action === "IGNORE" &&
      selected.state?.approved &&
      !window.confirm(
        "Cette facture a déjà été validée dans PAPOT. L’écarter la retirera des coûts " +
          "et des rapprochements PAPOT. Pennylane ne sera pas modifié. Continuer ?",
      )
    )
      return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desktop/purchase-invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          action,
          invoiceId: selected.id,
          expectedVersion: selected.state?.version ?? 0,
          expectedRevision: selected.sourceRevision,
          ...(action === "IGNORE" ? { reason } : {}),
        }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error ?? "INVOICE_SAVE_FAILED");
      await load();
      setNotice(
        action === "IGNORE"
          ? "Facture classée « À ne pas traiter ». Pennylane n’a pas été modifié."
          : "Facture rétablie dans « Factures à valider ».",
      );
    } catch (cause) {
      setError(description(cause instanceof Error ? cause.message : "INVOICE_SAVE_FAILED"));
    } finally {
      setBusy(false);
    }
  }

  async function mutate(action: "SAVE" | "VALIDATE" | "REFRESH" | "AUTO_ASSIGN_FG") {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const body =
        action === "REFRESH" || action === "AUTO_ASSIGN_FG"
          ? { action }
          : {
              action,
              invoiceId: selected?.id,
              expectedVersion: selected?.state?.version ?? 0,
              expectedRevision: selected?.sourceRevision,
              draft,
              ...(action === "VALIDATE" && selected?.duplicateIds.length && duplicateConfirmed
                ? { duplicateOverrideReason: duplicateReason.trim() }
                : {}),
            };
      const response = await fetch("/api/desktop/purchase-invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify(body),
      });
      const result = (await response.json()) as {
        error?: string;
        result?: FgAssignmentResult;
        refreshed?: { generalExpenses: FgAssignmentResult };
      };
      if (!response.ok) throw new Error(result.error ?? "INVOICE_SAVE_FAILED");
      await load();
      setNotice(
        action === "REFRESH" || action === "AUTO_ASSIGN_FG"
          ? (action === "REFRESH" ? "Pennylane actualisé. " : "Rattrapage FG terminé. ") +
              (result.result || result.refreshed?.generalExpenses
                ? fgAssignmentSummary(result.result ?? result.refreshed!.generalExpenses)
                : "Aucune affectation automatique à signaler.")
          : action === "SAVE"
            ? "Brouillon enregistré. L'affectation peut être reprise plus tard."
            : "Affectation PAPOT validée. Le coût réel attend aussi la validation comptable Pennylane.",
      );
    } catch (cause) {
      setError(description(cause instanceof Error ? cause.message : "INVOICE_SAVE_FAILED"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ padding: 20, maxWidth: 1740, margin: "0 auto", display: "grid", gap: 16 }}>
      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "center",
        }}
      >
        <div>
          <h1>Achats · Factures fournisseurs</h1>
          <p>Rapprocher la facture aux commandes, répartir les frais et valider les coûts HT.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Link className="secondaryButton" href="/achats">
            Bons de commande
          </Link>
          <button
            type="button"
            className="secondaryButton"
            disabled={busy || !data?.canWrite || !data?.importEnabled}
            onClick={() => void mutate("REFRESH")}
          >
            Actualiser Pennylane
          </button>
          <button
            type="button"
            className="primaryButton"
            disabled={busy || !data?.canWrite || !data?.importEnabled || !data?.fgSupplierCount}
            title="Rattraper les factures des fournisseurs FG et valider leur affectation dans PAPOT"
            onClick={() => {
              if (
                window.confirm(
                  "Actualiser Pennylane et valider dans PAPOT les factures non affectées des fournisseurs FG ? " +
                    "Les factures avec BC chantier/SAV possible et les affectations existantes ne seront pas modifiées.",
                )
              ) {
                void mutate("AUTO_ASSIGN_FG");
              }
            }}
          >
            Affecter les factures FG
          </button>
        </div>
      </header>
      {error ? (
        <p role="alert" style={{ color: "#ac293b" }}>
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" style={{ color: "#256c49" }}>
          {notice}
        </p>
      ) : null}
      {data?.canWrite && data?.importEnabled && data.fgSupplierCount === 0 ? (
        <small>
          Aucun fournisseur programmé FG. Configure-les dans Bons de commande → Fournisseurs · Frais
          généraux.
        </small>
      ) : null}
      <p style={{ fontSize: 13, color: "#615976" }}>
        Dernier import :{" "}
        {data?.lastImportedAt ? new Date(data.lastImportedAt).toLocaleString("fr-FR") : "Aucun"}.
        {!data?.importEnabled
          ? " Synchronisation désactivée : activation serveur nécessaire après tests de la clé."
          : ""}
        {data?.truncated && (invoiceTab === "ALL" || invoiceTab === "PENDING")
          ? " Affichage des 500 dernières factures (les coûts validés restent conservés)."
          : ""}
        {data?.validatedTruncated && invoiceTab === "APPROVED"
          ? " Affichage limité aux 500 affectations validées les plus récentes."
          : ""}
        {data?.ignoredTruncated && invoiceTab === "IGNORED"
          ? " Affichage limité aux 500 factures écartées les plus récentes."
          : ""}
      </p>
      {data &&
      (data.invoices.length > 0 ||
        data.validatedInvoices.length > 0 ||
        data.ignoredInvoices.length > 0) ? (
        <div
          role="tablist"
          aria-label="Vue des factures fournisseurs"
          style={{ display: "flex", gap: 8, flexWrap: "wrap" }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={invoiceTab === "ALL"}
            className={invoiceTab === "ALL" ? "primaryButton" : "secondaryButton"}
            onClick={() => {
              setInvoiceTab("ALL");
              setSelectedId("");
            }}
          >
            Toutes les factures ({data.invoices.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={invoiceTab === "PENDING"}
            className={invoiceTab === "PENDING" ? "primaryButton" : "secondaryButton"}
            onClick={() => {
              setInvoiceTab("PENDING");
              setSelectedId("");
            }}
          >
            Factures à valider (
            {
              data.invoices.filter((invoice) => invoiceNeedsPapotValidation(invoice.workflow))
                .length
            }
            )
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={invoiceTab === "APPROVED"}
            className={invoiceTab === "APPROVED" ? "primaryButton" : "secondaryButton"}
            onClick={() => {
              setInvoiceTab("APPROVED");
              setSelectedId("");
            }}
          >
            Factures validées ({data.validatedInvoices.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={invoiceTab === "IGNORED"}
            className={invoiceTab === "IGNORED" ? "primaryButton" : "secondaryButton"}
            onClick={() => {
              setInvoiceTab("IGNORED");
              setSelectedId("");
            }}
          >
            À ne pas traiter ({data.ignoredInvoices.length})
          </button>
        </div>
      ) : null}
      {!data ? (
        <p>Chargement…</p>
      ) : data.invoices.length === 0 &&
        data.validatedInvoices.length === 0 &&
        data.ignoredInvoices.length === 0 ? (
        <section style={{ background: "white", padding: 24, borderRadius: 12 }}>
          <h2>Aucune facture importée</h2>
          <p>
            Après configuration de la nouvelle clé dans Paramètres → Pennylane, l&apos;import en
            lecture seule pourra alimenter cette liste.
          </p>
          <Link href="/settings/pennylane" className="secondaryButton">
            Paramètres Pennylane
          </Link>
        </section>
      ) : (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "minmax(215px, 0.65fr) minmax(340px, 1.2fr) minmax(355px, 1.35fr)",
            gap: 12,
            alignItems: "start",
            overflowX: "auto",
          }}
        >
          <section
            style={{
              background: "white",
              borderRadius: 12,
              padding: 12,
              display: "grid",
              gap: 9,
              minWidth: 215,
            }}
          >
            <h2>
              {invoiceTab === "ALL"
                ? "Toutes les factures"
                : invoiceTab === "PENDING"
                  ? "Factures à valider"
                  : invoiceTab === "IGNORED"
                    ? "À ne pas traiter"
                    : "Factures validées"}{" "}
              ({visibleInvoices.length})
            </h2>
            <input
              aria-label="Rechercher une facture"
              placeholder="Fournisseur, numéro, date…"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {visibleInvoices.length === 0 ? (
              <p style={{ fontSize: 13 }}>Aucune facture dans cette vue.</p>
            ) : null}
            <div style={{ maxHeight: "75vh", overflow: "auto", display: "grid", gap: 6 }}>
              {visibleInvoices.map((invoice) => (
                <button
                  key={invoice.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(invoice.id);
                    setNotice("");
                    setError("");
                  }}
                  style={{
                    textAlign: "left",
                    background: selected?.id === invoice.id ? "#eee8fb" : "#faf9fd",
                    border: selected?.id === invoice.id ? "1px solid #a999e4" : "1px solid #e6e0ef",
                    borderRadius: 8,
                    padding: 10,
                    cursor: "pointer",
                    display: "grid",
                    gap: 3,
                  }}
                >
                  <strong>{invoice.supplierName}</strong>
                  <small>
                    {invoice.invoiceNumber || "Sans numéro"} · {money(invoice.amountHtCents)} HT
                  </small>
                  <small>
                    {invoice.workflow === "IGNORED" && invoice.state?.ignoreReason
                      ? ignoreLabels[invoice.state.ignoreReason]
                      : invoice.workflow === "VALIDATED"
                        ? "✓ Validée"
                        : invoice.workflow === "AWAITING_PENNYLANE"
                          ? "En attente de Pennylane"
                          : invoice.workflow === "REVALIDATION"
                            ? "⚠ À revalider"
                            : invoice.workflow === "DRAFT"
                              ? "Brouillon"
                              : "À affecter"}
                    {invoice.duplicateIds.length ? " · Doublon suspect" : ""}
                    {!invoice.availableInPennylane ? " · Historique PAPOT" : ""}
                  </small>
                </button>
              ))}
            </div>
          </section>
          <section
            style={{
              background: "white",
              borderRadius: 12,
              padding: 14,
              display: "grid",
              gap: 10,
              minWidth: 340,
            }}
          >
            {selected ? (
              <>
                <h2>Facture {selected.invoiceNumber || selected.id}</h2>
                <div>
                  {selected.supplierName} · {selected.invoiceDate ?? "Sans date"}
                </div>
                <div>
                  <strong>{money(selected.amountHtCents)} HT</strong> · Pennylane :{" "}
                  {selected.accountingStatus}
                </div>
                {!selected.availableInPennylane && !isIgnored ? (
                  <p role="status" style={{ color: "#8a5d26" }}>
                    Facture historisée dans PAPOT, absente du dernier import Pennylane. Son coût est
                    conservé dans le suivi du chantier comme provisoire. Cette affectation est en
                    lecture seule.
                  </p>
                ) : null}
                {!isIgnored && selected.duplicateIds.length ? (
                  <div style={{ color: "#a43a26", display: "grid", gap: 10 }}>
                    <p>
                      Même fournisseur et même numéro de facture que :{" "}
                      {selected.duplicateIds.join(", ")}. Vérifie les PDF avant validation : il peut
                      s&apos;agir d&apos;une véritable facture en double.
                    </p>
                    <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={duplicateConfirmed}
                        disabled={busy || !canEditSelected}
                        onChange={(event) => setDuplicateConfirmed(event.target.checked)}
                      />
                      J&apos;ai comparé les factures : ce sont des achats distincts.
                    </label>
                    {duplicateConfirmed ? (
                      <label style={{ display: "grid", gap: 4 }}>
                        Motif obligatoire de l&apos;exception (15 caractères minimum)
                        <textarea
                          aria-label="Justification de facture avec numéro en doublon"
                          value={duplicateReason}
                          maxLength={1000}
                          rows={3}
                          disabled={busy || !canEditSelected}
                          onChange={(event) => setDuplicateReason(event.target.value)}
                          placeholder="Ex. Même référence imprimée, mais livraison du 3 novembre distincte"
                        />
                      </label>
                    ) : null}
                  </div>
                ) : null}
                {selected.hasPdf && selected.availableInPennylane ? (
                  <>
                    <a
                      href={"/api/desktop/purchase-invoices/" + selected.id + "/pdf"}
                      target="_blank"
                      rel="noreferrer"
                      className="secondaryButton"
                    >
                      Ouvrir le PDF dans un nouvel onglet
                    </a>
                    <iframe
                      title="Facture fournisseur Pennylane"
                      src={"/api/desktop/purchase-invoices/" + selected.id + "/pdf"}
                      style={{
                        width: "100%",
                        height: "60vh",
                        border: "1px solid #e3dcea",
                        borderRadius: 8,
                      }}
                    />
                  </>
                ) : (
                  <p>Document PDF non disponible dans Pennylane.</p>
                )}
                <small>
                  Le lien PDF est renouvelé lors de chaque ouverture. Si l&apos;aperçu est bloqué
                  par le navigateur, utilise « Ouvrir le PDF ».
                </small>
              </>
            ) : null}
          </section>
          <section
            style={{
              background: "white",
              borderRadius: 12,
              padding: 14,
              display: "grid",
              gap: 12,
              minWidth: 355,
            }}
          >
            <h2>Affectation PAPOT</h2>
            {selected && isIgnored ? (
              <>
                <p>Cette facture est exclue du traitement et des coûts dans PAPOT.</p>
                {!selected.availableInPennylane ? (
                  <p>
                    Absente du dernier import. Elle pourra être rétablie si Pennylane la renvoie.
                  </p>
                ) : data.canWrite ? (
                  <button
                    className="secondaryButton"
                    type="button"
                    disabled={busy}
                    onClick={() => void setDisposition("RESTORE")}
                  >
                    Rétablir dans les factures à valider
                  </button>
                ) : null}
              </>
            ) : selected ? (
              <>
                <p style={{ fontSize: 13 }}>
                  Répartition globale HT, par chantier, SAV ou frais généraux.
                </p>
                {data.canWrite ? (
                  <div style={{ display: "grid", gap: 6 }}>
                    <label>
                      Motif pour écarter la facture
                      <select
                        value={ignoreReason}
                        disabled={busy}
                        onChange={(event) => {
                          const value = event.target.value;
                          setIgnoreReason(
                            value === "DUPLICATE" || value === "IMPORT_ERROR" ? value : "",
                          );
                        }}
                      >
                        <option value="">Choisir un motif…</option>
                        <option value="DUPLICATE">{ignoreLabels.DUPLICATE}</option>
                        <option value="IMPORT_ERROR">{ignoreLabels.IMPORT_ERROR}</option>
                      </select>
                    </label>
                    <button
                      className="secondaryButton"
                      type="button"
                      disabled={busy || !ignoreReason}
                      onClick={() => ignoreReason && void setDisposition("IGNORE", ignoreReason)}
                    >
                      Mettre à ne pas traiter
                    </button>
                  </div>
                ) : null}
                <h3>Bons de commande proposés ({visibleProposedOrders.length})</h3>
                <input
                  aria-label="Filtrer les bons de commande par client, chantier ou numéro fournisseur"
                  placeholder="Rechercher BC, n° fournisseur, client ou chantier…"
                  value={orderSearch}
                  onChange={(event) => setOrderSearch(event.target.value)}
                />
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <label>
                    Date BC du
                    <input
                      type="date"
                      value={orderFrom}
                      onChange={(event) => setOrderFrom(event.target.value)}
                    />
                  </label>
                  <label>
                    Au
                    <input
                      type="date"
                      value={orderTo}
                      onChange={(event) => setOrderTo(event.target.value)}
                    />
                  </label>
                </div>
                {pendingOrderProposals.length === 0 ? (
                  <p>
                    Aucun autre BC à rapprocher pour ce fournisseur. Affectation manuelle possible.
                  </p>
                ) : visibleProposedOrders.length === 0 ? (
                  <p>Aucun BC pour ces critères. Modifie les filtres.</p>
                ) : null}
                {[...visibleProposedOrders, ...linkedOrderProposals].map((proposal) => {
                  const order = ordersById.get(proposal.id);
                  const link = draft.orderLinks.find((item) => item.orderId === proposal.id);
                  return (
                    <div
                      key={proposal.id}
                      style={{
                        border: "1px solid #e8e0ee",
                        borderRadius: 8,
                        padding: 9,
                        display: "grid",
                        gap: 6,
                      }}
                    >
                      <strong>
                        {proposal.reference} · {proposal.chantierName}
                      </strong>
                      <small>
                        BC du {new Date(proposal.createdAt).toLocaleDateString("fr-FR")}
                        {proposal.clientName ? " · Client : " + proposal.clientName : ""}
                      </small>
                      <small>BC : {money(proposal.amountHtCents)} HT</small>
                      <small>
                        Déjà rapproché :{" "}
                        {money(data.orderBalances[proposal.id]?.billedHtCents ?? 0)} · Reste :{" "}
                        {money(
                          data.orderBalances[proposal.id]?.remainingHtCents ??
                            proposal.amountHtCents,
                        )}
                        {data.orderBalances[proposal.id]?.settled ? " · BC soldé" : ""}
                        {link ? " · Lié à cette facture" : ""}
                      </small>
                      {order ? (
                        <SupplierReferenceField
                          key={order.id + order.updatedAt}
                          order={order}
                          disabled={busy || !canEditSelected}
                          onSave={(value) => void saveSupplierReference(order, value)}
                        />
                      ) : null}
                      {link ? (
                        <>
                          <label>
                            Part rapprochée HT (€)
                            <CalculatedAmountInput
                              label="Part rapprochée HT (€)"
                              valueCents={link.appliedHtCents}
                              disabled={busy || !canEditSelected}
                              onCommit={(amountCents) =>
                                setDraft((current) => ({
                                  ...current,
                                  orderLinks: current.orderLinks.map((item) =>
                                    item.orderId === proposal.id
                                      ? { ...item, appliedHtCents: amountCents }
                                      : item,
                                  ),
                                }))
                              }
                            />
                          </label>
                          <label>
                            <input
                              type="checkbox"
                              checked={link.settle}
                              disabled={busy || !canEditSelected}
                              onChange={(event) =>
                                setDraft((current) => ({
                                  ...current,
                                  orderLinks: current.orderLinks.map((item) =>
                                    item.orderId === proposal.id
                                      ? { ...item, settle: event.target.checked }
                                      : item,
                                  ),
                                }))
                              }
                            />{" "}
                            Solder le BC après cette facture
                          </label>
                          <button
                            className="secondaryButton"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setDraft((current) => ({
                                ...current,
                                orderLinks: current.orderLinks.filter(
                                  (item) => item.orderId !== proposal.id,
                                ),
                              }))
                            }
                          >
                            Dissocier ce BC
                          </button>
                        </>
                      ) : (
                        <button
                          className="secondaryButton"
                          type="button"
                          disabled={
                            busy ||
                            !canEditSelected ||
                            !order ||
                            Boolean(data.orderBalances[proposal.id]?.settled)
                          }
                          onClick={() => order && applyOrder(order)}
                        >
                          Reprendre cette commande
                        </button>
                      )}
                    </div>
                  );
                })}
                <h3>Répartition HT</h3>
                {draft.rows.map((row, index) => (
                  <div
                    key={row.id}
                    style={{
                      display: "grid",
                      gap: 5,
                      border: "1px solid #e7e1f0",
                      padding: 9,
                      borderRadius: 8,
                    }}
                  >
                    <strong>Affectation {index + 1}</strong>
                    <InvoiceDestinationEditor
                      destination={row.destination}
                      options={destinationOptions}
                      open={destinationPicker === row.id}
                      disabled={busy || !canEditSelected}
                      onToggle={() =>
                        openDestinationPicker(destinationPicker === row.id ? null : row.id)
                      }
                      onChange={(destination) => {
                        editRow(row.id, { destination });
                        openDestinationPicker(null);
                      }}
                    />
                    <label>
                      Montant achats HT (€)
                      <CalculatedAmountInput
                        label="Montant achats HT (€)"
                        valueCents={row.amountHtCents}
                        allowNegative
                        disabled={busy || !canEditSelected}
                        onCommit={(amountCents) => editRow(row.id, { amountHtCents: amountCents })}
                      />
                    </label>
                    {draft.rows.length === 1 && selected.amountHtCents !== null ? (
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={busy || !canEditSelected}
                        onClick={() => {
                          const chargesHtCents = draft.charges.reduce(
                            (sum, charge) => sum + charge.amountHtCents,
                            0,
                          );
                          const amountHtCents = selected.amountHtCents! - chargesHtCents;
                          if (amountHtCents < 0) {
                            setError("Les frais annexes dépassent le total HT de la facture.");
                            return;
                          }
                          editRow(row.id, { amountHtCents });
                        }}
                      >
                        Reprendre le total HT de la facture
                      </button>
                    ) : null}
                    <button
                      className="secondaryButton"
                      type="button"
                      disabled={busy || !canEditSelected}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          rows: current.rows.filter((item) => item.id !== row.id),
                        }))
                      }
                    >
                      Retirer cette affectation
                    </button>
                  </div>
                ))}
                {destinationPicker === "add" ? (
                  <div style={{ display: "grid", gap: 8 }}>
                    <InvoiceDestinationPicker
                      key="add"
                      options={destinationOptions}
                      selectedIds={destinationChoices}
                      onChange={setDestinationChoices}
                      disabled={busy || !canEditSelected}
                    />
                    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="secondaryButton"
                        disabled={
                          busy ||
                          !canEditSelected ||
                          !destinationChoices.length ||
                          destinationChoices.length + draft.rows.length > 1000
                        }
                        onClick={addRows}
                      >
                        Ajouter {destinationChoices.length} destination(s)
                      </button>
                      <button
                        type="button"
                        className="secondaryButton"
                        onClick={() => openDestinationPicker(null)}
                      >
                        Annuler le choix des destinations
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={busy || !canEditSelected || draft.rows.length >= 1000}
                    onClick={() => openDestinationPicker("add")}
                  >
                    + Ajouter un chantier / SAV / frais généraux
                  </button>
                )}
                <h3>Frais annexes et remises</h3>
                {draft.charges.map((charge) => (
                  <div
                    key={charge.id}
                    style={{
                      display: "grid",
                      gap: 5,
                      border: "1px solid #e7e1f0",
                      borderRadius: 8,
                      padding: 9,
                    }}
                  >
                    <label>
                      Nature du frais ou de la remise
                      <input
                        value={charge.label}
                        maxLength={180}
                        disabled={busy || !canEditSelected}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            charges: current.charges.map((item) =>
                              item.id === charge.id ? { ...item, label: event.target.value } : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label>
                      Montant HT (€), remise en négatif
                      <CalculatedAmountInput
                        label="Montant HT des frais ou remises (€)"
                        valueCents={charge.amountHtCents}
                        allowNegative
                        disabled={busy || !canEditSelected}
                        onCommit={(amountCents) =>
                          setDraft((current) => ({
                            ...current,
                            charges: current.charges.map((item) =>
                              item.id === charge.id
                                ? { ...item, amountHtCents: amountCents }
                                : item,
                            ),
                          }))
                        }
                      />
                    </label>
                    <label>
                      Répartir au prorata sur
                      <select
                        disabled={busy || !canEditSelected}
                        value={charge.destinationKeys[0] ?? ""}
                        onChange={(event) =>
                          setDraft((current) => ({
                            ...current,
                            charges: current.charges.map((item) =>
                              item.id === charge.id
                                ? {
                                    ...item,
                                    destinationKeys: event.target.value ? [event.target.value] : [],
                                  }
                                : item,
                            ),
                          }))
                        }
                      >
                        <option value="">Tous les chantiers concernés</option>
                        {calculation?.destinations.map((item) => (
                          <option
                            key={destinationKey(item.destination)}
                            value={destinationKey(item.destination)}
                          >
                            {item.destination.kind === "CHANTIER"
                              ? (data.chantiers.find(
                                  (site) => site.id === item.destination.chantierId,
                                )?.name ?? "Chantier")
                              : item.destination.kind === "SAV"
                                ? "SAV"
                                : "Frais généraux"}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="secondaryButton"
                      disabled={busy || !canEditSelected}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          charges: current.charges.filter((item) => item.id !== charge.id),
                        }))
                      }
                    >
                      Retirer ce frais
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  className="secondaryButton"
                  disabled={busy || !canEditSelected}
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      charges: [
                        ...current.charges,
                        {
                          id: crypto.randomUUID(),
                          label: "Livraison",
                          amountHtCents: 0,
                          destinationKeys: [],
                        },
                      ],
                    }))
                  }
                >
                  + Livraison / emballage / remise / autre
                </button>
                <label>
                  Note interne
                  <textarea
                    value={draft.note}
                    rows={2}
                    maxLength={2000}
                    disabled={busy || !canEditSelected}
                    onChange={(event) =>
                      setDraft((current) => ({ ...current, note: event.target.value }))
                    }
                  />
                </label>
                <section style={{ background: "#f5f2fb", padding: 12, borderRadius: 9 }}>
                  <div>
                    Total facture : <strong>{money(selected.amountHtCents)}</strong>
                  </div>
                  <div>
                    Total affecté :{" "}
                    <strong>
                      {calculation ? money(calculation.totalHtCents) : "Répartition à corriger"}
                    </strong>
                  </div>
                  <div>
                    Reste :{" "}
                    <strong>
                      {selected.amountHtCents !== null && calculation
                        ? money(selected.amountHtCents - calculation.totalHtCents)
                        : "Indisponible"}
                    </strong>
                  </div>
                  {calculation?.destinations.map((item) => (
                    <small key={destinationKey(item.destination)} style={{ display: "block" }}>
                      {item.destination.kind === "CHANTIER"
                        ? (data.chantiers.find((site) => site.id === item.destination.chantierId)
                            ?.name ?? "Chantier")
                        : item.destination.kind === "SAV"
                          ? "SAV"
                          : "Frais généraux"}{" "}
                      : {money(item.totalHtCents)}
                      {" (dont " + money(item.chargesHtCents) + " de frais/remises)"}
                    </small>
                  ))}
                </section>
                {selected.state?.history.length ? (
                  <details>
                    <summary>Historique des affectations ({selected.state.history.length})</summary>
                    <ul>
                      {selected.state.history.map((event, index) => (
                        <li key={event.version + "-" + index}>
                          {new Date(event.at).toLocaleString("fr-FR")} · {event.actor} ·
                          {event.action === "VALIDATE" ? " Validation" : " Brouillon"}
                          {event.duplicateOverrideReason ? (
                            <small> · Exception doublon : {event.duplicateOverrideReason}</small>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                {selected.workflow === "REVALIDATION" ? (
                  <p role="alert">
                    Facture ou affectation modifiée : la dernière validation reste en référence
                    provisoire jusqu&apos;à nouvelle validation.
                  </p>
                ) : null}
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button
                    type="button"
                    className="secondaryButton"
                    disabled={busy || !canEditSelected}
                    onClick={() => void mutate("SAVE")}
                  >
                    Enregistrer le brouillon
                  </button>
                  <button
                    type="button"
                    className="primaryButton"
                    disabled={
                      busy ||
                      !canEditSelected ||
                      !complete ||
                      (selected.duplicateIds.length > 0 &&
                        (!duplicateConfirmed || duplicateReason.trim().length < 15))
                    }
                    onClick={() => void mutate("VALIDATE")}
                  >
                    Valider l&apos;affectation
                  </button>
                </div>
                {!complete ? (
                  <small>
                    Répartis tout le montant HT pour pouvoir valider. Tu peux enregistrer un
                    brouillon incomplet.
                  </small>
                ) : null}
              </>
            ) : null}
          </section>
        </div>
      )}
    </main>
  );
}
