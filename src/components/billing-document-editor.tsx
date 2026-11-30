"use client";

import Link from "next/link";
import { BillingWorkElements, invoiceVatRates } from "@/components/billing-work-elements";
import { InvoiceOuvragesNavigator } from "@/components/invoice-ouvrages-navigator";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowDown, ArrowUp, Copy, FileText, Plus, Save, Trash2 } from "lucide-react";
import {
  buildInvoiceDocumentLines,
  calculateInvoiceDocumentTotals,
} from "@/lib/billing/document-lines";
import {
  DEFAULT_BILLING_TITLES,
  billingWorkUnitPrice,
  billingDocumentLineSchema,
  type BillingDocumentLine,
  type BillingDraft,
  type BillingPayload,
} from "@/lib/billing/domain";
import { calculateLineProgress, type LineProgressInput } from "@/lib/billing/progress";
import { moveInvoiceEditorRow } from "@/lib/billing/ouvrage-structure";
import { belongsToBillingSource } from "@/lib/billing/domain";
import { BillingVisaPanel } from "@/components/billing-visa-panel";
import { latestBillingVisa, visaRequiredForChantier } from "@/lib/billing/visa-policy";
import { calculateBillingDraftRetention } from "@/lib/billing/draft-retention";
import { previewNativeCreditNote } from "@/lib/billing/native-credit-preview";

import { billingMarketIssueMessage, type BillingMarketIssue } from "@/lib/billing/market-sources";

type IssuedReference = {
  id: string;
  draftId: string;
  number: string;
  issuedAt: string;
  deliveryStatus?: "PENDING" | "SENT" | "UNKNOWN";
};
type IssuedCreditReference = {
  id: string;
  originalInvoiceId: string;
  number: string;
  issuedOn: string;
  reason: string;
  totalTtcCents: number;
};
type CreditAllowance = {
  ratePercent: number;
  remainingHtCents: number;
  remainingVatCents: number;
  originalHtCents: number;
};
type CreditPosition = {
  originalInvoiceId: string;
  originalTtcCents: number;
  creditedTtcCents: number;
  remainingTtcCents: number;
  allowances: CreditAllowance[];
};
type ApiSnapshot = {
  payload: BillingPayload;
  canWrite: boolean;
  canIssue?: boolean;
  marketIssues?: BillingMarketIssue[];
  issuedInvoices?: IssuedReference[];
  canIssueCredits?: boolean;
  issuedCreditNotes?: IssuedCreditReference[];
  creditPositions?: CreditPosition[];
  error?: string;
};
type EditableRow = BillingDocumentLine & { quantityInput: string; priceInput: string };

const currency = (cents: number) =>
  (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const decimal = (value: number) => String(value).replace(".", ",");
const euros = (value: number) => (value / 100).toFixed(2).replace(".", ",");
function centsFromEuros(value: string): number {
  const text = value.replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return NaN;
  return Math.round(Number(text) * 100);
}
function quantityFromText(value: string): number {
  const text = value.replace(/\s/g, "").replace(",", ".");
  return /^\d+(\.\d{1,4})?$/.test(text) ? Number(text) : NaN;
}
function editable(row: BillingDocumentLine): EditableRow {
  return { ...row, quantityInput: decimal(row.quantity), priceInput: euros(row.unitPriceCents) };
}
function serialize(row: EditableRow): BillingDocumentLine | null {
  if (!row.description.trim()) return null;
  const quantity = row.origin === "TITLE" ? 0 : quantityFromText(row.quantityInput);
  const unitPriceCents = row.origin === "TITLE" ? 0 : centsFromEuros(row.priceInput);
  if (
    !Number.isFinite(quantity) ||
    !Number.isSafeInteger(unitPriceCents) ||
    quantity < 0 ||
    unitPriceCents < 0 ||
    (row.origin !== "TITLE" && quantity <= 0)
  )
    return null;
  const line = {
    id: row.id,
    origin: row.origin,
    ...(row.headingLevel ? { headingLevel: row.headingLevel } : {}),
    sourceLineId: row.sourceLineId,
    ...(row.origin === "FREE" && row.allocationLineId
      ? { allocationLineId: row.allocationLineId }
      : {}),
    description: row.description,
    quantity,
    unit: row.unit,
    unitPriceCents,
    vatRatePercent: row.vatRatePercent,
    ...(row.workElements?.length ? { workElements: row.workElements } : {}),
  };
  return billingDocumentLineSchema.safeParse(line).data ?? null;
}
const labels: Record<BillingDraft["type"], string> = {
  STANDARD: "Facture classique",
  DEPOSIT: "Acompte",
  PROGRESS: "Situation",
  FINAL: "Solde",
};
const serverErrors: Record<string, string> = {
  BILLING_DRAFT_LOCKED: "Ce document est validé en interne et verrouillé.",
  BILLING_NATIVE_ISSUANCE_DISABLED: "L'émission officielle est désactivée avant la recette finale.",
  BILLING_NATIVE_CREDIT_ISSUANCE_DISABLED:
    "Les avoirs officiels restent désactivés avant la recette.",
  BILLING_NATIVE_CREDIT_EXCEEDS_ORIGINAL:
    "Le montant de l'avoir dépasse le montant restant sur la facture.",
  BILLING_NATIVE_CREDIT_FULL_AMOUNT_REQUIRED:
    "L'avoir total doit reprendre tous les montants restant à créditer.",
  BILLING_NATIVE_CREDIT_DATE_BACKWARDS:
    "La date d'avoir ne peut pas précéder la facture d'origine.",
  BILLING_NATIVE_CREDIT_SEQUENCE_CORRUPT:
    "La numérotation des avoirs est incohérente. Émission suspendue.",
  BILLING_NATIVE_CREDIT_DUPLICATE_VAT: "Deux montants utilisent le même taux de TVA.",
  BILLING_NATIVE_CREDIT_REQUEST_REUSED:
    "Cette demande d'avoir a déjà été utilisée avec des données différentes.",
  BILLING_NATIVE_SELLER_PROFILE_INCOMPLETE:
    "Complète les mentions légales de PAPOT dans Paramètres.",
  BILLING_NATIVE_BUYER_PROFILE_INCOMPLETE:
    "Complète la fiche client et ses conditions de paiement.",
  BILLING_NATIVE_ALREADY_ISSUED: "Cette facture a déjà un numéro officiel. Recharge la page.",
  BILLING_NATIVE_APPROVAL_REQUIRED: "Le projet doit être validé en interne avant l'émission.",
  BILLING_NATIVE_DATES_INVALID: "Vérifie les dates de prestation et d'échéance.",
  SPECIAL_PERMISSION_FORBIDDEN:
    "Le droit spécifique Émettre les factures doit être attribué par un administrateur.",
  BILLING_RETENTION_EXCEEDS_TTC:
    "La retenue en euros dépasse le TTC recalculé. Réduis son montant avant de poursuivre.",
  BILLING_RETENTION_PERCENT_INVALID:
    "Le pourcentage de retenue doit être compris entre 0 et 100 avec au plus deux décimales.",
  BILLING_APPROVAL_TOTALS_MISMATCH:
    "Les totaux ne correspondent pas. Corrige puis enregistre avant validation.",
  BILLING_PROGRESS_DOCUMENT_MISMATCH:
    "Le montant de la facture ne correspond pas aux avancements par ligne.",
  BILLING_NATIVE_BCE_RATE_REQUIRES_PRIVATE_B2B:
    "La règle BCE + 10 points est réservée aux marchés entre entreprises privées.",
  BILLING_NATIVE_BCE_RATE_NOT_AVAILABLE:
    "Le taux BCE de ce semestre n’est pas renseigné. Saisis le taux applicable vérifié.",
  BILLING_VERSION_CONFLICT:
    "Cette facture a été modifiée depuis l'ouverture. Recharge la page avant de poursuivre.",
  BILLING_DRAFT_HAS_DEPENDENTS:
    "Une facture plus récente dépend de ce projet : son montant ne peut plus changer.",
  BILLING_AMOUNT_EXCEEDS_CONTRACT:
    "Le total dépasse le restant du devis retenu. Un devis complémentaire validé est nécessaire.",
  BILLING_DOCUMENT_EMPTY: "Ajoute au moins une ligne avec un montant HT positif.",
  BILLING_DOCUMENT_DUPLICATE_LINE: "Des lignes sont dupliquées. Actualise puis réessaie.",
  BILLING_DOCUMENT_VAT_OUTSIDE_CONTRACT:
    "Le taux de TVA doit correspondre à un taux du devis retenu.",
  BILLING_DOCUMENT_SOURCE_LINE_INVALID: "La référence à une ligne du devis est incorrecte.",
  BILLING_PROGRESS_CANNOT_DECREASE:
    "Un avancement ne peut pas être inférieur à la situation précédente.",
  BILLING_PROGRESS_TAX_ALLOCATION_UNAVAILABLE:
    "La TVA est incompatible avec les acomptes déjà préparés.",
  BILLING_PROGRESS_FREE_UNALLOCATED:
    "Affecte les prestations libres à un ouvrage du marché pour cette situation.",
  BILLING_DOCUMENT_ALLOCATION_UNKNOWN:
    "La prestation est affectée à un ouvrage inconnu. Choisis un ouvrage du marché.",
  BILLING_DOCUMENT_ALLOCATION_VAT_MISMATCH:
    "Le taux de TVA doit correspondre à l'ouvrage auquel la prestation est affectée.",
  BILLING_PROGRESS_LINE_EXCEEDS_CONTRACT:
    "Le total affecté à un ouvrage dépasse son marché. Vérifie les montants déjà préparés.",
  BILLING_PROGRESS_LINE_BELOW_PREPARED:
    "L'avancement proposé est inférieur aux montants déjà préparés sur un ouvrage.",
  BILLING_PROGRESS_HISTORY_UNDETERMINED:
    "Une ancienne prestation sans affectation empêche le cumul par ouvrage. Régularise-la d'abord.",
  BILLING_VISA_PENDING:
    "Cette version est présentée à un tiers. Enregistre d'abord sa réponse ou retire la présentation.",
  BILLING_VISA_REQUIRED:
    "Le visa extérieur est obligatoire sur ce chantier avant la validation interne.",
  BILLING_VISA_PARTIAL_REWORK_REQUIRED:
    "Accord partiel : corrige le projet et représente une nouvelle version.",
  BILLING_VISA_REFUSED:
    "Le visa a été refusé : corrige le projet et présente une nouvelle version.",
  BILLING_VISA_STALE:
    "Le projet a changé depuis l'accord : présente une nouvelle version pour visa.",
};

export function BillingDocumentEditor({ draftId }: { draftId: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<BillingDraft | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [canIssue, setCanIssue] = useState(false);
  const [marketIssue, setMarketIssue] = useState<BillingMarketIssue>();
  const [issued, setIssued] = useState<IssuedReference | null>(null);
  const [invoiceRecipient, setInvoiceRecipient] = useState("");
  const [canSendInvoice, setCanSendInvoice] = useState(false);
  const [canIssueCredits, setCanIssueCredits] = useState(false);
  const [issuedCredits, setIssuedCredits] = useState<IssuedCreditReference[]>([]);
  const [creditPosition, setCreditPosition] = useState<CreditPosition | null>(null);
  const [creditMode, setCreditMode] = useState<"FULL" | "PARTIAL">("FULL");
  const [creditReason, setCreditReason] = useState("");
  const [creditAmounts, setCreditAmounts] = useState<Record<string, string>>({});
  const [creditRequestId, setCreditRequestId] = useState<string | null>(null);
  const [issueRequestId, setIssueRequestId] = useState<string | null>(null);
  const [serviceOn, setServiceOn] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [operationCategory, setOperationCategory] = useState<"SERVICE" | "GOODS" | "MIXED">(
    "SERVICE",
  );
  const [vatOnDebits, setVatOnDebits] = useState(false);
  const [buyerPurchaseOrderNumber, setBuyerPurchaseOrderNumber] = useState("");
  const [latePenaltyRate, setLatePenaltyRate] = useState("");
  const [usePrivateB2BRate, setUsePrivateB2BRate] = useState(false);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [initialRows, setInitialRows] = useState<EditableRow[]>([]);
  const [payload, setPayload] = useState<BillingPayload | null>(null);
  const [progressValues, setProgressValues] = useState<Record<string, string>>({});
  const [pendingPercentages, setPendingPercentages] = useState<LineProgressInput[] | null>(null);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [retentionMode, setRetentionMode] = useState<"PERCENT" | "AMOUNT">("PERCENT");
  const [retentionValue, setRetentionValue] = useState("0");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function reload() {
    const response = await fetch("/api/desktop/billing", { cache: "no-store" });
    const json = (await response.json()) as ApiSnapshot;
    if (!response.ok) throw new Error(json.error ?? "Impossible de charger la facture");
    const selected = json.payload.drafts.find((item) => item.id === draftId);
    if (!selected) throw new Error("Projet de facture introuvable");
    setDraft(selected);
    setPayload(json.payload);
    setCanWrite(json.canWrite && selected.status === "DRAFT");
    const marketIssue = json.marketIssues?.find(
      (issue) => issue.chantierId === selected.chantierId,
    );
    setMarketIssue(marketIssue);
    setCanIssue(Boolean(json.canIssue) && !marketIssue);
    setCanSendInvoice(Boolean(json.canWrite && json.canIssue));
    const currentIssued = json.issuedInvoices?.find((item) => item.draftId === draftId) ?? null;
    setIssued(currentIssued);
    setCanIssueCredits(Boolean(json.canIssueCredits));
    setIssuedCredits(
      (json.issuedCreditNotes ?? []).filter(
        (credit) => credit.originalInvoiceId === currentIssued?.id,
      ),
    );
    setCreditPosition(
      json.creditPositions?.find((position) => position.originalInvoiceId === currentIssued?.id) ??
        null,
    );
    setProgressValues(
      Object.fromEntries(
        (selected.lines ?? []).map((line) => [
          line.lineId,
          decimal(
            selected.lineProgress?.find((row) => row.lineId === line.lineId)?.percent ??
              selected.cumulativePercent ??
              0,
          ),
        ]),
      ),
    );
    setPendingPercentages(null);
    setLabel(selected.label);
    setNotes(selected.notes);
    setRetentionMode(selected.retention?.mode ?? "PERCENT");
    setRetentionValue(
      selected.retention?.mode === "AMOUNT"
        ? euros(selected.retention.amountTtcCents)
        : decimal(selected.retention?.ratePercent ?? 0),
    );
    const original = (
      selected.documentLines ?? buildInvoiceDocumentLines(selected, json.payload)
    ).map(editable);
    setRows(original);
    setInitialRows(original);
    setDirty(false);
  }
  useEffect(() => {
    void reload()
      .catch((caught) =>
        setError(caught instanceof Error ? caught.message : "Erreur de chargement"),
      )
      .finally(() => setLoading(false));
    // The draft ID is stable for this route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftId]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const parsedRows = useMemo(() => rows.map(serialize), [rows]);
  const invalid = parsedRows.some((row) => row === null);
  const preview = useMemo(() => {
    if (invalid || parsedRows.length === 0) return null;
    try {
      return calculateInvoiceDocumentTotals(parsedRows as BillingDocumentLine[]);
    } catch {
      return null;
    }
  }, [parsedRows, invalid]);
  const retentionPreview = useMemo(() => {
    if (!preview) return null;
    const value =
      retentionMode === "AMOUNT"
        ? centsFromEuros(retentionValue)
        : /^\d{1,3}(?:[,.]\d{1,2})?$/.test(retentionValue.trim())
          ? Number(retentionValue.replace(",", "."))
          : NaN;
    try {
      return calculateBillingDraftRetention(retentionMode, value, preview.totalTtcCents);
    } catch {
      return null;
    }
  }, [preview, retentionMode, retentionValue]);
  const creditPreview = useMemo(
    () =>
      creditPosition
        ? previewNativeCreditNote(creditPosition.allowances, creditMode, creditAmounts)
        : null,
    [creditPosition, creditMode, creditAmounts],
  );
  const navigationRows = rows.map(
    (row, index) => parsedRows[index] ?? { ...row, quantity: 0, unitPriceCents: 0 },
  );
  const rates = [
    ...new Set(
      draft?.directWithoutMarket
        ? [...invoiceVatRates, ...draft.contractTaxGroups.map((rate) => rate.ratePercent)]
        : (draft?.contractTaxGroups.map((rate) => rate.ratePercent) ?? [20]),
    ),
  ].sort((a, b) => a - b);
  const titleChoices = payload?.invoiceTitles ?? [...DEFAULT_BILLING_TITLES];
  const availableTitles = titleChoices.includes(label) ? titleChoices : [label, ...titleChoices];
  const priorProjects =
    draft && payload
      ? payload.drafts
          .slice(
            0,
            payload.drafts.findIndex((item) => item.id === draft.id),
          )
          .filter((item) => belongsToBillingSource(item, draft))
      : [];
  const priorHt = priorProjects.reduce((sum, item) => sum + item.amountHtCents, 0);
  const latestVisa = draft && payload ? latestBillingVisa(payload, draft.id) : null;
  const visaRequired =
    draft && payload ? visaRequiredForChantier(payload, draft.chantierId) : false;
  const editorCanEdit =
    canWrite && !draft?.directEditorPaymentTerms && latestVisa?.status !== "SUBMITTED";
  const visaBlocksApproval =
    latestVisa?.status === "SUBMITTED" ||
    latestVisa?.status === "REFUSED" ||
    latestVisa?.status === "PARTIAL" ||
    (latestVisa?.status === "ACCEPTED" && latestVisa.draftUpdatedAt !== draft?.updatedAt) ||
    (visaRequired && latestVisa?.status !== "ACCEPTED");

  function alter(id: string, patch: Partial<EditableRow>) {
    setRows((old) => old.map((row) => (row.id === id ? { ...row, ...patch } : row)));
    setDirty(true);
    setNotice("");
  }
  function reorder(index: number, direction: -1 | 1) {
    setRows((old) => [...moveInvoiceEditorRow(old, index, direction)]);
    setDirty(true);
    setNotice("");
  }
  function addLine(
    kind: "FREE" | "TITLE",
    insertionIndex = rows.length,
    headingLevel: "SECTION" | "SUBSECTION" = "SECTION",
  ) {
    const row: BillingDocumentLine = {
      id: crypto.randomUUID(),
      origin: kind,
      ...(kind === "TITLE" ? { headingLevel } : {}),
      sourceLineId: null,
      ...(kind === "FREE" ? { allocationLineId: null } : {}),
      description:
        kind === "TITLE"
          ? headingLevel === "SUBSECTION"
            ? "Nouveau sous-titre"
            : "Nouveau titre"
          : "Prestation complémentaire",
      quantity: kind === "TITLE" ? 0 : 1,
      unit: kind === "TITLE" ? "" : "u",
      unitPriceCents: 0,
      vatRatePercent: kind === "TITLE" ? 0 : (rates[0] ?? 20),
    };
    setRows((old) => [
      ...old.slice(0, insertionIndex),
      editable(row),
      ...old.slice(insertionIndex),
    ]);
    setDirty(true);
    setNotice("");
  }
  function duplicate(row: EditableRow, index: number) {
    if (row.origin === "TITLE") return;
    const copy: EditableRow = {
      ...row,
      id: crypto.randomUUID(),
      origin: "FREE",
      sourceLineId: null,
      allocationLineId: null,
      description: `${row.description} (copie)`,
    };
    setRows((old) => [...old.slice(0, index + 1), copy, ...old.slice(index + 1)]);
    setDirty(true);
    setNotice("");
  }
  function remove(id: string) {
    setRows((old) => old.filter((row) => row.id !== id));
    setDirty(true);
    setNotice("");
  }
  function applyProgress() {
    if (!draft || !payload || draft.type !== "PROGRESS" || !draft.lines?.length) return;
    const percentages = draft.lines.map((line) => ({
      lineId: line.lineId,
      percent: Number((progressValues[line.lineId] ?? "").replace(",", ".")),
    }));
    if (
      percentages.some(
        (row) => !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100,
      )
    ) {
      setError("L'avancement de chaque ligne doit être compris entre 0 et 100 %.");
      return;
    }
    if (
      dirty &&
      !window.confirm(
        "Recalculer les lignes du devis ? Les lignes ajoutées restent, mais les prix modifiés sur les lignes du devis seront recalculés.",
      )
    )
      return;
    try {
      const index = payload.drafts.findIndex((row) => row.id === draft.id);
      const previous = { schemaVersion: 1 as const, drafts: payload.drafts.slice(0, index) };
      const result = calculateLineProgress(previous, draft, percentages);
      const recalculated: BillingDraft = {
        ...draft,
        lineProgress: result.lineProgress,
        cumulativePercent: null,
        amountHtCents: result.amountHtCents,
        taxGroups: result.tax.groups,
        vatCents: result.tax.vatCents,
        totalTtcCents: result.tax.ttcCents,
      };
      const refreshed = buildInvoiceDocumentLines(recalculated, previous).map(editable);
      const refreshedBySource = new Map(
        refreshed.filter((row) => row.origin === "QUOTE").map((row) => [row.sourceLineId, row]),
      );
      const existingSources = new Set(
        rows.filter((row) => row.origin === "QUOTE").map((row) => row.sourceLineId),
      );
      // Preserve edited titles, free prestations and their positions when progress is recalculated.
      const kept = rows.map((row) => {
        if (row.origin !== "QUOTE") return row;
        const changed = refreshedBySource.get(row.sourceLineId);
        return changed ? { ...changed, id: row.id, description: row.description } : row;
      });
      setRows([
        ...kept,
        ...refreshed.filter(
          (row) => row.origin === "QUOTE" && !existingSources.has(row.sourceLineId),
        ),
      ]);
      setPendingPercentages(percentages);
      setDirty(true);
      setError("");
      setNotice("");
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Avancement invalide");
    }
  }
  function goBack() {
    if (dirty && !window.confirm("Des modifications ne sont pas enregistrées. Quitter ?")) return;
    router.push("/facturation?tab=PROJECTS");
  }
  async function save() {
    if (!draft || !canWrite || busy) return;
    setError("");
    setNotice("");
    if (!label.trim() || invalid || !preview || !parsedRows.length) {
      setError("Renseigne les désignations, quantités et prix de chaque ligne.");
      return;
    }
    const previous = draft.amountHtCents;
    const exceeds = preview.amountHtCents > draft.contractHtCents;
    if (exceeds) {
      setError("Ce projet dépasse le devis retenu. Crée un devis complémentaire validé.");
      return;
    }
    setBusy(true);
    try {
      const response = await fetch("/api/desktop/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "UPDATE_DOCUMENT",
          draftId: draft.id,
          expectedUpdatedAt: draft.updatedAt,
          label: label.trim(),
          notes,
          documentLines: parsedRows,
          ...(pendingPercentages ? { linePercentages: pendingPercentages } : {}),
        }),
      });
      const json = (await response.json()) as ApiSnapshot;
      if (!response.ok) throw new Error(json.error ?? "Enregistrement impossible");
      const saved = json.payload.drafts.find((item) => item.id === draft.id);
      if (!saved) throw new Error("Projet introuvable après enregistrement");
      setDraft(saved);
      setPayload(json.payload);
      setRetentionMode(saved.retention?.mode ?? "PERCENT");
      setRetentionValue(
        saved.retention?.mode === "AMOUNT"
          ? euros(saved.retention.amountTtcCents)
          : decimal(saved.retention?.ratePercent ?? 0),
      );
      setPendingPercentages(null);
      setProgressValues(
        Object.fromEntries(
          (saved.lines ?? []).map((line) => [
            line.lineId,
            decimal(
              saved.lineProgress?.find((row) => row.lineId === line.lineId)?.percent ??
                saved.cumulativePercent ??
                0,
            ),
          ]),
        ),
      );
      const original = (saved.documentLines ?? []).map(editable);
      setRows(original);
      setInitialRows(original);
      setDirty(false);
      setNotice(
        preview.amountHtCents !== previous
          ? "Projet enregistré et totaux recalculés. Aucune facture officielle émise."
          : "Modifications enregistrées. Aucune facture officielle émise.",
      );
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  }

  async function saveRetention() {
    if (!draft || !editorCanEdit || busy || dirty || !retentionPreview) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desktop/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "SET_DRAFT_RETENTION",
          draftId: draft.id,
          expectedUpdatedAt: draft.updatedAt,
          mode: retentionMode,
          value:
            retentionMode === "AMOUNT"
              ? retentionPreview.amountTtcCents
              : retentionPreview.ratePercent,
        }),
      });
      const result = (await response.json()) as ApiSnapshot;
      if (!response.ok) throw new Error(result.error ?? "Enregistrement impossible");
      await reload();
      setNotice("Conditions de retenue enregistrées sur le projet. Aucune facture émise.");
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Enregistrement impossible");
    } finally {
      setBusy(false);
    }
  }

  async function sendIssuedInvoice() {
    const to = invoiceRecipient.trim();
    if (!issued || issued.deliveryStatus || !canSendInvoice || busy || !to) return;
    if (!window.confirm(`Envoyer le PDF officiel de la facture ${issued.number} à ${to} ?`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/desktop/billing/issued/${encodeURIComponent(issued.id)}/send`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ to, confirmed: true }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        const errors: Record<string, string> = {
          BILLING_EMAIL_REQUEST_INVALID: "Vérifie l’adresse e-mail du destinataire.",
          BILLING_EMAIL_NOT_CONFIGURED: "Le service d’envoi PAPOT n’est pas configuré.",
          BILLING_EMAIL_ATTEMPT_EXISTS: "Un envoi a déjà été tenté pour cette facture.",
        };
        throw new Error(
          errors[result.error] ??
            "Envoi non confirmé. Vérifie la boîte mail avant toute autre tentative.",
        );
      }
      setIssued({ ...issued, deliveryStatus: "SENT" });
      setNotice(`Facture ${issued.number} envoyée à ${to}.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Envoi non confirmé.");
      await reload().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  async function issue() {
    if (
      !draft ||
      draft.status !== "APPROVED" ||
      !canIssue ||
      issued ||
      busy ||
      !serviceOn ||
      !dueOn ||
      (!usePrivateB2BRate && !latePenaltyRate)
    )
      return;
    const rate = Number(latePenaltyRate.replace(",", "."));
    if (!usePrivateB2BRate && (!Number.isFinite(rate) || rate <= 0 || rate > 100)) {
      setError("Saisis un taux annuel valide pour les pénalités de retard.");
      return;
    }
    if (
      !window.confirm(
        "Émettre DÉFINITIVEMENT cette facture ? Un numéro légal unique sera attribué. " +
          "La facture deviendra non modifiable. Une correction devra faire l'objet d'un avoir. " +
          "Aucun envoi automatique à Pennylane ou à une plateforme électronique.",
      )
    )
      return;
    const requestId = issueRequestId ?? crypto.randomUUID();
    setIssueRequestId(requestId);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desktop/billing/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          draftId: draft.id,
          expectedUpdatedAt: draft.updatedAt,
          serviceOn,
          dueOn,
          operationCategory,
          vatOnDebits,
          buyerPurchaseOrderNumber: buyerPurchaseOrderNumber.trim(),
          latePenaltyRatePercent: usePrivateB2BRate ? "BCE_PLUS_10" : rate,
        }),
      });
      const result = (await response.json()) as { issued?: IssuedReference; error?: string };
      if (!response.ok || !result.issued) throw new Error(result.error ?? "Émission impossible");
      setIssued(result.issued);
      await reload();
      setNotice(
        "Facture " +
          result.issued.number +
          " émise dans PAPOT. PDF téléchargeable. Aucun envoi à Pennylane.",
      );
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Émission impossible");
    } finally {
      setBusy(false);
    }
  }

  async function issueCredit() {
    if (
      !issued ||
      !canIssueCredits ||
      !creditPosition ||
      busy ||
      creditPosition.remainingTtcCents <= 0 ||
      creditReason.trim().length < 3
    )
      return;
    if (!creditPreview?.valid) {
      setError(creditPreview?.error ?? "Vérifie les montants de l'avoir.");
      return;
    }
    const amounts = creditPreview.amounts;
    if (
      !window.confirm(
        "Émettre cet AVOIR OFFICIEL ? Un numéro définitif sera attribué et l'avoir " +
          "ne pourra plus être modifié. La facture d'origine reste intacte. " +
          "Aucun transfert automatique vers Pennylane ni remboursement bancaire.",
      )
    )
      return;
    const requestId = creditRequestId ?? crypto.randomUUID();
    setCreditRequestId(requestId);
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/desktop/billing/credits/issue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          originalInvoiceId: issued.id,
          mode: creditMode,
          reason: creditReason.trim(),
          amounts,
        }),
      });
      const result = (await response.json()) as {
        issued?: IssuedCreditReference;
        error?: string;
      };
      if (!response.ok || !result.issued) throw new Error(result.error ?? "Émission impossible");
      await reload();
      setCreditRequestId(null);
      setCreditReason("");
      setCreditAmounts({});
      setNotice(
        "Avoir officiel " + result.issued.number + " émis et archivé. Aucun envoi à Pennylane.",
      );
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Émission d'avoir impossible");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!draft || !canWrite || busy || dirty || marketIssue) return;
    if (
      !window.confirm(
        "Valider et verrouiller ce projet en interne ? Il ne pourra plus être modifié. Aucun numéro légal ni facture officielle ne sera émis.",
      )
    )
      return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/desktop/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "APPROVE",
          draftId: draft.id,
          expectedUpdatedAt: draft.updatedAt,
        }),
      });
      const result = (await response.json()) as ApiSnapshot;
      if (!response.ok) throw new Error(result.error ?? "Validation impossible");
      await reload();
      setNotice("Projet approuvé et verrouillé en interne. Aucune facture officielle émise.");
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : "";
      setError(serverErrors[code] ?? code ?? "Validation impossible");
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main className="invoiceLoading">Chargement du projet de facture…</main>;
  if (!draft)
    return (
      <main className="invoiceLoading" role="alert">
        {error || "Facture introuvable."}
      </main>
    );

  const fromSharedEditor = Boolean(draft.directEditorPaymentTerms);

  return (
    <div className="invoiceEditor">
      <header className="invoiceHeading">
        <div className="invoiceIdentity">
          <button type="button" className="secondaryButton" onClick={goBack}>
            <ArrowLeft size={15} /> Retour aux projets
          </button>
          <span className="invoiceTag">
            {issued
              ? "FACTURE ÉMISE · " + issued.number
              : draft.status === "APPROVED"
                ? "VALIDÉ EN INTERNE · NON ÉMIS"
                : "PROJET · NON ÉMIS"}
          </span>
          <h1>
            <FileText size={25} /> {labels[draft.type]}
          </h1>
          <p>
            {draft.affairName} · {draft.clientName}
          </p>
          <div className="invoiceReferences">
            {draft.directWithoutMarket ? (
              <span>Facture sans devis</span>
            ) : draft.sourceMode === "CHANTIER" ? (
              <>
                <span>{draft.quoteLabel}</span>
                {(draft.sourceQuoteIds ?? []).map((quoteId) => (
                  <Link key={quoteId} href={`/devis/${quoteId}`}>
                    Devis {quoteId.slice(0, 8)}
                  </Link>
                ))}
              </>
            ) : (
              <Link href={`/devis/${draft.quoteId}`}>Devis source : {draft.quoteLabel}</Link>
            )}
            {draft.chantierId && (
              <Link href={`/chantiers/${draft.chantierId}`}>Ouvrir le chantier</Link>
            )}
          </div>
        </div>
        {!fromSharedEditor && (
          <div className="invoiceHeadingActions">
            {dirty && <span className="invoiceModified">Modifications non enregistrées</span>}
            <button
              type="button"
              className="primaryButton"
              disabled={!editorCanEdit || busy || !dirty}
              onClick={() => void save()}
            >
              <Save size={16} /> {busy ? "Enregistrement…" : "Enregistrer le projet"}
            </button>
          </div>
        )}
      </header>

      <ol className="billingProcessSteps" aria-label="Étapes de la facture">
        <li className={draft.status === "DRAFT" ? "billingStepCurrent" : "billingStepDone"}>
          <strong>1. Préparer</strong>
          <span>Vérifier les prestations et les montants.</span>
        </li>
        <li className={draft.status === "APPROVED" ? "billingStepDone" : ""}>
          <strong>2. Valider en interne</strong>
          <span>Contrôler le projet et le visa si nécessaire.</span>
        </li>
        <li className={issued ? "billingStepDone" : canIssue ? "billingStepCurrent" : ""}>
          <strong>3. Émettre</strong>
          <span>
            {issued
              ? "Numéro définitif : " + issued.number
              : canIssue
                ? "Attribuer un numéro officiel après validation."
                : "Émission officielle non autorisée pour cette session."}
          </span>
        </li>
      </ol>
      <aside className="invoiceDraftNotice">
        {issued ? (
          <>
            <strong>Facture officielle {issued.number} :</strong> le document est figé et son PDF
            original peut être téléchargé. Toute correction doit passer par un avoir.
          </>
        ) : (
          <>
            Ceci est un <strong>projet non émis</strong>, établi à partir du marché du chantier. Les
            devis retenus restent inchangés. Aucun numéro officiel ni envoi automatique vers
            Pennylane n&apos;est créé par l&apos;enregistrement ou la validation interne.
          </>
        )}
      </aside>
      {error && (
        <p className="invoiceError" role="alert">
          {error}
        </p>
      )}
      {marketIssue && <p role="alert">{billingMarketIssueMessage(marketIssue.code)}</p>}
      {notice && (
        <p className="invoiceSuccess" role="status">
          {notice}
        </p>
      )}
      {!editorCanEdit && (
        <p className="invoiceDraftNotice">
          {draft.status === "APPROVED"
            ? "Projet verrouillé après validation interne."
            : latestVisa?.status === "SUBMITTED"
              ? "Version provisoire présentée : modification bloquée jusqu'à décision ou retrait."
              : draft.directEditorPaymentTerms
                ? "Prestations et règlement repris de l’éditeur. Vérifie la facture avant de l’émettre."
                : "Lecture seule : droit Facturation en écriture requis."}
        </p>
      )}

      {!fromSharedEditor && (
        <>
          <section className="invoiceCard">
            <h2>Informations de la facture</h2>
            <div className="invoiceMeta">
              <label>
                Intitulé de la facture
                <select
                  value={label}
                  disabled={!editorCanEdit}
                  onChange={(e) => {
                    setLabel(e.target.value);
                    setDirty(true);
                  }}
                >
                  {availableTitles.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
                <Link href="/settings/billing" style={{ fontSize: 12 }}>
                  Gérer les intitulés dans Paramètres
                </Link>
              </label>
              <label>
                Observations / conditions
                <textarea
                  rows={2}
                  value={notes}
                  disabled={!editorCanEdit}
                  maxLength={4000}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setDirty(true);
                  }}
                />
              </label>
            </div>
          </section>

          <section className="invoiceCard">
            <h2>Déjà préparé sur ce chantier</h2>
            <p>
              Ces montants correspondent aux anciens projets, acomptes et situations du chantier,
              même issus de plusieurs devis. Ils ne sont pas des factures officiellement émises.
            </p>
            {priorProjects.length === 0 ? (
              <p>Aucun acompte ni situation précédemment préparé sur ce chantier.</p>
            ) : (
              <div className="invoiceScroll">
                <table className="invoiceTable">
                  <thead>
                    <tr>
                      <th>Projet précédent</th>
                      <th>Date</th>
                      <th>Statut</th>
                      <th>HT</th>
                      <th>TVA</th>
                      <th>TTC</th>
                    </tr>
                  </thead>
                  <tbody>
                    {priorProjects.map((item) => (
                      <tr key={item.id}>
                        <td>
                          <Link href={`/facturation/${item.id}`}>
                            {labels[item.type]} · {item.label}
                          </Link>
                        </td>
                        <td>{new Date(item.createdAt).toLocaleDateString("fr-FR")}</td>
                        <td>
                          {item.status === "APPROVED" ? "Validé en interne" : "Projet non validé"}
                        </td>
                        <td>{currency(item.amountHtCents)}</td>
                        <td>{currency(item.vatCents)}</td>
                        <td>{currency(item.totalTtcCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p>
              <strong>Déjà préparé sur le chantier : {currency(priorHt)} HT</strong> · Projet actuel
              : {currency(preview?.amountHtCents ?? draft.amountHtCents)} HT · Cumul après ce projet
              : {currency(priorHt + (preview?.amountHtCents ?? draft.amountHtCents))} HT sur{" "}
              {currency(draft.contractHtCents)} HT.
            </p>
          </section>

          <section className="invoiceCard invoiceLines">
            <div className="invoiceCardHeader">
              <div>
                <h2>Détail des prestations</h2>
                <p>Modifie les lignes puis enregistre pour recalculer la facture.</p>
              </div>
              <div className="invoiceToolbar">
                <button
                  className="secondaryButton"
                  type="button"
                  disabled={!editorCanEdit || busy}
                  onClick={() => addLine("TITLE")}
                >
                  <Plus size={15} /> Titre / ouvrage
                </button>
                <button
                  className="secondaryButton"
                  type="button"
                  disabled={!editorCanEdit || busy || rows.length >= 1000}
                  onClick={() => addLine("TITLE", rows.length, "SUBSECTION")}
                >
                  <Plus size={15} /> Sous-titre
                </button>
                <button
                  className="primaryButton"
                  type="button"
                  disabled={!editorCanEdit || busy || rows.length >= 1000}
                  onClick={() => addLine("FREE")}
                >
                  <Plus size={15} /> Ajouter une ligne
                </button>
              </div>
            </div>
            <InvoiceOuvragesNavigator
              lines={navigationRows}
              disabled={!editorCanEdit || busy || draft.status !== "DRAFT"}
              onNavigate={(id) =>
                document.getElementById(`invoice-document-row-${id}`)?.scrollIntoView({
                  behavior: "smooth",
                  block: "center",
                })
              }
              onInsertLine={(index) => addLine("FREE", index)}
            />
            <div className="invoiceScroll">
              <table className="invoiceTable">
                <thead>
                  <tr>
                    <th>N°</th>
                    <th>Désignation</th>
                    <th>Qté</th>
                    <th>Unité</th>
                    <th>Prix unit. HT</th>
                    <th>TVA</th>
                    <th>Affectation marché</th>
                    <th>Total HT</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const current = parsedRows[index];
                    const amount = current
                      ? Math.round(current.quantity * current.unitPriceCents)
                      : NaN;
                    return (
                      <tr
                        key={row.id}
                        id={`invoice-document-row-${row.id}`}
                        className={row.origin === "TITLE" ? "invoiceTitleRow" : ""}
                      >
                        <td className="invoiceIndex">{index + 1}</td>
                        <td className="invoiceDescription">
                          <input
                            aria-label={`Désignation ligne ${index + 1}`}
                            disabled={!editorCanEdit}
                            value={row.description}
                            onChange={(e) => alter(row.id, { description: e.target.value })}
                          />
                          {row.origin !== "TITLE" && (
                            <small>
                              {row.origin === "QUOTE"
                                ? "Issu du devis"
                                : "Ligne ajoutée à cette facture"}
                            </small>
                          )}
                          {row.origin === "FREE" &&
                            (editorCanEdit || Boolean(row.workElements?.length)) && (
                              <BillingWorkElements
                                elements={row.workElements ?? []}
                                disabled={!editorCanEdit || busy}
                                onChange={(elements) =>
                                  alter(row.id, {
                                    workElements: elements.length ? elements : undefined,
                                    priceInput: euros(billingWorkUnitPrice(elements)),
                                  })
                                }
                              />
                            )}
                        </td>
                        {row.origin === "TITLE" ? (
                          <td colSpan={6} className="invoiceTitleHint">
                            <select
                              aria-label={`Niveau du titre ligne ${index + 1}`}
                              disabled={!editorCanEdit || busy}
                              value={row.headingLevel ?? "SECTION"}
                              onChange={(event) =>
                                alter(row.id, {
                                  headingLevel: event.target.value as "SECTION" | "SUBSECTION",
                                })
                              }
                            >
                              <option value="SECTION">Titre / ouvrage</option>
                              <option value="SUBSECTION">Sous-titre</option>
                            </select>
                          </td>
                        ) : (
                          <>
                            <td>
                              <input
                                aria-label={`Quantité ligne ${index + 1}`}
                                inputMode="decimal"
                                disabled={!editorCanEdit}
                                value={row.quantityInput}
                                onChange={(e) => alter(row.id, { quantityInput: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`Unité ligne ${index + 1}`}
                                disabled={!editorCanEdit}
                                maxLength={40}
                                value={row.unit}
                                onChange={(e) => alter(row.id, { unit: e.target.value })}
                              />
                            </td>
                            <td>
                              <input
                                aria-label={`Prix unitaire HT ligne ${index + 1}`}
                                inputMode="decimal"
                                disabled={!editorCanEdit}
                                value={row.priceInput}
                                readOnly={Boolean(row.workElements?.length)}
                                onChange={(e) => alter(row.id, { priceInput: e.target.value })}
                              />
                            </td>
                            <td>
                              <select
                                aria-label={`TVA ligne ${index + 1}`}
                                disabled={!editorCanEdit}
                                value={row.vatRatePercent}
                                onChange={(e) =>
                                  alter(row.id, { vatRatePercent: Number(e.target.value) })
                                }
                              >
                                {rates.map((rate) => (
                                  <option key={rate} value={rate}>
                                    {rate} %
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td>
                              {draft.type === "PROGRESS" && row.origin === "FREE" ? (
                                <select
                                  aria-label={`Affectation de ${row.description}`}
                                  disabled={!editorCanEdit}
                                  value={row.allocationLineId ?? ""}
                                  onChange={(event) => {
                                    const chosen = draft.lines?.find(
                                      (line) => line.lineId === event.target.value,
                                    );
                                    alter(row.id, {
                                      allocationLineId: chosen?.lineId ?? null,
                                      ...(chosen ? { vatRatePercent: chosen.vatRatePercent } : {}),
                                    });
                                  }}
                                >
                                  <option value="">À affecter</option>
                                  {(draft.lines ?? []).map((line) => (
                                    <option key={line.lineId} value={line.lineId}>
                                      {line.description}
                                    </option>
                                  ))}
                                </select>
                              ) : row.origin === "FREE" ? (
                                <span>Prestation libre</span>
                              ) : (
                                <span>Ouvrage du marché</span>
                              )}
                            </td>
                            <td className="invoiceLineSum">
                              {Number.isSafeInteger(amount) ? currency(amount) : "À vérifier"}
                            </td>
                          </>
                        )}
                        <td className="invoiceRowTools">
                          {editorCanEdit && (
                            <>
                              <button
                                title="Monter"
                                aria-label={`Monter ligne ${index + 1}`}
                                disabled={moveInvoiceEditorRow(rows, index, -1) === rows || busy}
                                onClick={() => reorder(index, -1)}
                              >
                                <ArrowUp size={14} />
                              </button>
                              <button
                                title="Descendre"
                                aria-label={`Descendre ligne ${index + 1}`}
                                disabled={moveInvoiceEditorRow(rows, index, 1) === rows || busy}
                                onClick={() => reorder(index, 1)}
                              >
                                <ArrowDown size={14} />
                              </button>
                              {row.origin !== "TITLE" && (
                                <button
                                  title="Dupliquer"
                                  aria-label={`Dupliquer ligne ${index + 1}`}
                                  onClick={() => duplicate(row, index)}
                                >
                                  <Copy size={14} />
                                </button>
                              )}
                              <button
                                title="Supprimer"
                                aria-label={`Supprimer ligne ${index + 1}`}
                                onClick={() => remove(row.id)}
                              >
                                <Trash2 size={14} />
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {draft.type === "PROGRESS" && draft.lines?.length ? (
              <details className="invoiceProgress" open>
                <summary>Avancement cumulé par ligne du devis</summary>
                <p>
                  Tu peux corriger les pourcentages de cette situation. Recalcule les lignes puis
                  enregistre le projet. Les avancements antérieurs restent protégés.
                </p>
                <div className="invoiceScroll">
                  <table className="invoiceTable">
                    <thead>
                      <tr>
                        <th>Prestation du devis</th>
                        <th>Avancement cumulé (%)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.lines.map((line) => (
                        <tr key={line.lineId}>
                          <td>{line.description}</td>
                          <td>
                            <input
                              aria-label={`Avancement cumulé de ${line.description}`}
                              inputMode="decimal"
                              disabled={!editorCanEdit || busy}
                              value={progressValues[line.lineId] ?? "0"}
                              onChange={(event) =>
                                setProgressValues((old) => ({
                                  ...old,
                                  [line.lineId]: event.target.value,
                                }))
                              }
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  className="secondaryButton"
                  disabled={!editorCanEdit || busy}
                  onClick={applyProgress}
                >
                  Recalculer les lignes depuis les pourcentages
                </button>
                {pendingPercentages && <p>Avancements recalculés, enregistrement nécessaire.</p>}
              </details>
            ) : null}
            <p className="invoiceHint">
              Pour une situation, affecte chaque prestation ajoutée à l&apos;ouvrage du marché
              qu&apos;elle concerne. Cette affectation consomme son budget, elle ne crée pas un
              nouveau marché. Pour facturer des travaux supplémentaires dépassant le contrat, ajoute
              un supplément au chantier et enregistre son accord.
            </p>
          </section>
        </>
      )}
      {payload && !fromSharedEditor && (
        <BillingVisaPanel
          draft={draft}
          payload={payload}
          canWrite={canWrite}
          dirty={dirty}
          onRefresh={reload}
        />
      )}
      {!fromSharedEditor && (
        <section className="invoiceCard">
          <h2>Retenue de garantie du projet</h2>
          <p className="invoiceHint">
            Cette retenue ne change pas le HT, la TVA ou le TTC du projet. Elle distingue uniquement
            la part hors retenue de celle conservée en garantie. Aucun règlement réel n&apos;est
            créé ici.
          </p>
          <div className="invoiceMeta">
            <label>
              Mode de saisie
              <select
                value={retentionMode}
                disabled={!editorCanEdit || busy}
                onChange={(event) => {
                  const mode = event.target.value as "PERCENT" | "AMOUNT";
                  setRetentionMode(mode);
                  setRetentionValue(
                    mode === "AMOUNT"
                      ? euros(draft.retention?.amountTtcCents ?? 0)
                      : decimal(draft.retention?.ratePercent ?? 0),
                  );
                }}
              >
                <option value="PERCENT">Pourcentage du TTC</option>
                <option value="AMOUNT">Montant TTC en euros</option>
              </select>
            </label>
            <label>
              {retentionMode === "PERCENT" ? "Retenue (%)" : "Retenue TTC (€)"}
              <input
                type="text"
                inputMode="decimal"
                value={retentionValue}
                disabled={!editorCanEdit || busy}
                onChange={(event) => setRetentionValue(event.target.value)}
                aria-label="Saisir la retenue de garantie"
              />
            </label>
          </div>
          {!retentionPreview && (
            <p role="alert" className="invoiceError">
              Saisis une retenue comprise entre 0 et 100 % et ne dépassant pas le TTC du projet.
            </p>
          )}
          {retentionPreview && preview && (
            <div className="invoiceTotals">
              <div>
                <span>Retenue TTC indicative</span>
                <strong>{currency(retentionPreview.amountTtcCents)}</strong>
              </div>
              <div>
                <span>Part TTC hors retenue (indicative)</span>
                <strong>{currency(preview.totalTtcCents - retentionPreview.amountTtcCents)}</strong>
              </div>
            </div>
          )}
          <button
            type="button"
            className="secondaryButton"
            disabled={!editorCanEdit || busy || dirty || !preview || !retentionPreview}
            onClick={() => void saveRetention()}
          >
            Enregistrer la retenue du projet
          </button>
          {dirty && (
            <p className="invoiceHint">Enregistre d&apos;abord les modifications des lignes.</p>
          )}
        </section>
      )}
      {draft.status === "APPROVED" && (
        <section className="invoiceCard">
          <h2>Émission officielle PAPOT</h2>
          {issued ? (
            <div>
              <p role="status">
                <strong>Facture {issued.number} émise</strong>
              </p>
              <p>Le document et ses montants sont figés. Pour corriger, il faudra un avoir.</p>
              <a className="primaryButton" href={`/api/desktop/billing/issued/${issued.id}/pdf`}>
                Télécharger la facture PDF
              </a>
              {issued.deliveryStatus === "SENT" ? (
                <p role="status">Facture envoyée par e-mail.</p>
              ) : issued.deliveryStatus ? (
                <p role="status">Envoi déjà tenté. Vérifie la boîte mail avant de renvoyer.</p>
              ) : (
                canSendInvoice && (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void sendIssuedInvoice();
                    }}
                  >
                    <label>
                      Adresse e-mail du destinataire
                      <input
                        type="email"
                        required
                        maxLength={240}
                        value={invoiceRecipient}
                        onChange={(event) => setInvoiceRecipient(event.target.value)}
                        disabled={busy}
                      />
                    </label>
                    <button className="primaryButton" type="submit" disabled={busy}>
                      Envoyer la facture
                    </button>
                    <p className="invoiceHint">
                      Une copie est envoyée à l’adresse interne configurée pour les devis.
                    </p>
                  </form>
                )
              )}
            </div>
          ) : (
            <>
              <p>
                La validation du projet ne génère pas de numéro. Ce formulaire prépare une émission
                définitive. Aucun transfert automatique vers Pennylane ni transmission électronique
                n&apos;est réalisé.
              </p>
              <div className="invoiceMeta">
                <label>
                  Date de réalisation
                  <input
                    type="date"
                    value={serviceOn}
                    onChange={(event) => setServiceOn(event.target.value)}
                    disabled={busy || !canIssue}
                  />
                </label>
                <label>
                  Échéance de règlement
                  <input
                    type="date"
                    value={dueOn}
                    onChange={(event) => setDueOn(event.target.value)}
                    disabled={busy || !canIssue}
                  />
                </label>
                <label>
                  Nature de l&apos;opération
                  <select
                    value={operationCategory}
                    onChange={(event) =>
                      setOperationCategory(event.target.value as "SERVICE" | "GOODS" | "MIXED")
                    }
                    disabled={busy || !canIssue}
                  >
                    <option value="SERVICE">Prestations de services</option>
                    <option value="GOODS">Livraison de biens</option>
                    <option value="MIXED">Biens et services</option>
                  </select>
                </label>
                <label>
                  Taux annuel des pénalités de retard (%)
                  <input
                    type="text"
                    inputMode="decimal"
                    value={latePenaltyRate}
                    onChange={(event) => setLatePenaltyRate(event.target.value)}
                    placeholder="À renseigner"
                    disabled={busy || !canIssue || usePrivateB2BRate}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={usePrivateB2BRate}
                    onChange={(event) => setUsePrivateB2BRate(event.target.checked)}
                    disabled={busy || !canIssue}
                  />
                  BCE + 10 points (entreprises privées, sauf autre taux convenu)
                </label>
                <label>
                  N° bon de commande du client (si applicable)
                  <input
                    type="text"
                    value={buyerPurchaseOrderNumber}
                    onChange={(event) => setBuyerPurchaseOrderNumber(event.target.value)}
                    maxLength={160}
                    disabled={busy || !canIssue}
                  />
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={vatOnDebits}
                    onChange={(event) => setVatOnDebits(event.target.checked)}
                    disabled={busy || !canIssue}
                  />
                  TVA acquittée sur les débits (si applicable)
                </label>
              </div>
              <button
                className="primaryButton"
                type="button"
                disabled={
                  !canIssue ||
                  busy ||
                  !serviceOn ||
                  !dueOn ||
                  (!usePrivateB2BRate && !latePenaltyRate)
                }
                onClick={() => void issue()}
              >
                Émettre la facture et attribuer son numéro définitif
              </button>
              {!canIssue && (
                <p>
                  Émission verrouillée : activation du module et droit spécifique requis. Aucune
                  facture officielle ne peut être créée pendant les tests.
                </p>
              )}
            </>
          )}
        </section>
      )}
      {issued && (
        <section className="invoiceCard">
          <h2>Avoirs officiels liés à {issued.number}</h2>
          <p className="invoiceHint">
            Les avoirs possèdent leur propre numérotation. La facture d&apos;origine est conservée
            sans modification. Aucun remboursement ou envoi à Pennylane n&apos;est déclenché par
            cette opération.
          </p>
          {creditPosition && (
            <div className="invoiceTotals">
              <div>
                <span>Facture d&apos;origine TTC</span>
                <strong>{currency(creditPosition.originalTtcCents)}</strong>
              </div>
              <div>
                <span>Avoirs déjà émis TTC</span>
                <strong>{currency(creditPosition.creditedTtcCents)}</strong>
              </div>
              <div>
                <span>Reste TTC après avoirs</span>
                <strong>{currency(creditPosition.remainingTtcCents)}</strong>
              </div>
            </div>
          )}
          {issuedCredits.length > 0 && (
            <div>
              <h3>Avoirs émis</h3>
              {issuedCredits.map((credit) => (
                <p key={credit.id}>
                  <strong>{credit.number}</strong> · {currency(credit.totalTtcCents)} ·
                  {credit.reason} ·{" "}
                  <a href={`/api/desktop/billing/credits/issued/${credit.id}/pdf`}>
                    Télécharger l&apos;avoir PDF
                  </a>
                </p>
              ))}
            </div>
          )}
          {creditPosition && creditPosition.remainingTtcCents > 0 && (
            <>
              <h3>Préparer un nouvel avoir</h3>
              <div className="invoiceMeta">
                <label>
                  Type d&apos;avoir
                  <select
                    value={creditMode}
                    disabled={busy || !canIssueCredits}
                    onChange={(event) => {
                      setCreditMode(event.target.value as "FULL" | "PARTIAL");
                      setCreditRequestId(null);
                    }}
                  >
                    <option value="FULL">Total du solde restant</option>
                    <option value="PARTIAL">Partiel par taux de TVA</option>
                  </select>
                </label>
                <label>
                  Motif obligatoire
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={creditReason}
                    disabled={busy || !canIssueCredits}
                    onChange={(event) => {
                      setCreditReason(event.target.value);
                      setCreditRequestId(null);
                    }}
                    placeholder="Ex. correction d'une prestation facturée"
                  />
                </label>
              </div>
              <div>
                {creditPosition.allowances
                  .filter((allowance) => allowance.remainingHtCents > 0)
                  .map((allowance) => (
                    <label key={allowance.ratePercent} className="invoiceCreditRate">
                      TVA {allowance.ratePercent} % · HT encore créditable :{" "}
                      {currency(allowance.remainingHtCents)}
                      {creditMode === "PARTIAL" && (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={creditAmounts[String(allowance.ratePercent)] ?? ""}
                          disabled={busy || !canIssueCredits}
                          onChange={(event) => {
                            setCreditAmounts((old) => ({
                              ...old,
                              [String(allowance.ratePercent)]: event.target.value,
                            }));
                            setCreditRequestId(null);
                          }}
                          aria-label={`Montant HT avoir TVA ${allowance.ratePercent} %`}
                          placeholder="Montant HT à créditer (€)"
                        />
                      )}
                    </label>
                  ))}
              </div>
              {creditPreview?.valid && (
                <div className="invoiceTotals" role="status">
                  <div>
                    <span>Montant HT de l&apos;avoir envisagé</span>
                    <strong>{currency(creditPreview.htCents)}</strong>
                  </div>
                  <div>
                    <span>TVA de l&apos;avoir envisagé</span>
                    <strong>{currency(creditPreview.vatCents)}</strong>
                  </div>
                  <div>
                    <span>Crédit TTC à émettre</span>
                    <strong>{currency(creditPreview.totalTtcCents)}</strong>
                  </div>
                  <div>
                    <span>Reste TTC après émission</span>
                    <strong>
                      {currency(creditPosition.remainingTtcCents - creditPreview.totalTtcCents)}
                    </strong>
                  </div>
                </div>
              )}
              {!creditPreview?.valid && (
                <p className="invoiceHint" role="alert">
                  {creditPreview?.error ?? "Vérifie les montants de l'avoir."}
                </p>
              )}
              <button
                type="button"
                className="primaryButton"
                disabled={
                  busy ||
                  !canIssueCredits ||
                  creditReason.trim().length < 3 ||
                  creditPosition.remainingTtcCents <= 0 ||
                  !creditPreview?.valid
                }
                onClick={() => void issueCredit()}
              >
                Émettre l&apos;avoir officiel et attribuer son numéro
              </button>
              {!canIssueCredits && (
                <p className="invoiceHint">
                  Émission d&apos;avoir désactivée tant que la recette et l&apos;autorisation
                  spécifique ne sont pas validées.
                </p>
              )}
            </>
          )}
        </section>
      )}
      <section className="invoiceCard invoiceSummary">
        <h2>Synthèse du projet</h2>
        <div className="invoiceTotals">
          <div>
            <span>Montant HT</span>
            <strong>{preview ? currency(preview.amountHtCents) : "À vérifier"}</strong>
          </div>
          <div>
            <span>TVA</span>
            <strong>{preview ? currency(preview.vatCents) : "À vérifier"}</strong>
          </div>
          <div className="invoiceTtc">
            <span>Total TTC</span>
            <strong>{preview ? currency(preview.totalTtcCents) : "À vérifier"}</strong>
          </div>
        </div>
        {fromSharedEditor ? (
          <p>
            Règlement : {draft.directEditorPaymentTerms}
            {draft.directEditorDiscountCents
              ? " · Remise HT incluse : " + currency(draft.directEditorDiscountCents)
              : ""}
          </p>
        ) : (
          <div className="invoiceTotals invoiceComparison">
            <div>
              <span>Contrat retenu HT</span>
              <strong>{currency(draft.contractHtCents)}</strong>
            </div>
            <div>
              <span>Montant initial du projet HT</span>
              <strong>{currency(draft.amountHtCents)}</strong>
            </div>
          </div>
        )}
        <div className="invoiceFooterActions">
          {draft.status === "DRAFT" && visaBlocksApproval && (
            <p role="status">
              La validation interne attend la décision de visa externe applicable à cette situation,
              ou une nouvelle présentation après correction.
            </p>
          )}
          {draft.status === "DRAFT" && (
            <button
              className="secondaryButton"
              type="button"
              disabled={
                !canWrite || busy || dirty || !preview || visaBlocksApproval || !!marketIssue
              }
              onClick={() => void approve()}
            >
              Valider en interne et verrouiller
            </button>
          )}
          {!fromSharedEditor && (
            <>
              <button
                className="secondaryButton"
                type="button"
                onClick={() => {
                  if (dirty && !window.confirm("Abandonner les modifications non enregistrées ?"))
                    return;
                  setRows(initialRows.map((row) => ({ ...row })));
                  setLabel(draft.label);
                  setNotes(draft.notes);
                  setProgressValues(
                    Object.fromEntries(
                      (draft.lines ?? []).map((line) => [
                        line.lineId,
                        decimal(
                          draft.lineProgress?.find((row) => row.lineId === line.lineId)?.percent ??
                            draft.cumulativePercent ??
                            0,
                        ),
                      ]),
                    ),
                  );
                  setPendingPercentages(null);
                  setDirty(false);
                  setError("");
                }}
              >
                Annuler les modifications
              </button>
              <button
                className="primaryButton"
                type="button"
                disabled={!editorCanEdit || busy || !dirty || !preview}
                onClick={() => void save()}
              >
                <Save size={16} /> Enregistrer le projet
              </button>
            </>
          )}
        </div>
      </section>
      <style jsx>{`
        .invoiceEditor {
          padding: 18px 22px 32px;
          max-width: 1500px;
          margin: auto;
          display: grid;
          gap: 16px;
          color: #302b3a;
        }
        .invoiceHeading {
          display: flex;
          justify-content: space-between;
          gap: 20px;
          align-items: flex-start;
          flex-wrap: wrap;
        }
        .invoiceIdentity {
          display: grid;
          gap: 9px;
        }
        .invoiceIdentity h1 {
          display: flex;
          align-items: center;
          gap: 9px;
          margin: 2px 0 0;
          font-size: 25px;
        }
        .invoiceIdentity p {
          font-size: 13px;
          color: #726c7d;
          margin: 0;
        }
        .invoiceReferences {
          display: flex;
          gap: 16px;
          font-size: 12px;
        }
        .invoiceReferences :global(a) {
          color: #5740a4;
          text-decoration: underline;
        }
        .invoiceHeadingActions {
          display: flex;
          gap: 13px;
          align-items: center;
          flex-wrap: wrap;
        }
        .invoiceTag {
          background: #fff5d9;
          color: #735000;
          font-size: 11px;
          font-weight: 700;
          border-radius: 6px;
          padding: 5px 8px;
          width: fit-content;
        }
        .invoiceModified {
          color: #8b6113;
          font-size: 12px;
        }
        .invoiceDraftNotice {
          background: #fff8e9;
          padding: 13px;
          border: 1px solid #ead9b0;
          border-radius: 8px;
          font-size: 12px;
        }
        .invoiceError,
        .invoiceSuccess {
          padding: 12px 14px;
          border-radius: 8px;
          font-size: 13px;
          margin: 0;
        }
        .invoiceError {
          background: #fff0f0;
          color: #9e2727;
        }
        .invoiceSuccess {
          background: #edf8ed;
          color: #286d41;
        }
        .invoiceCard {
          background: white;
          border: 1px solid #e5e1eb;
          border-radius: 12px;
          padding: 18px;
          display: grid;
          gap: 13px;
          min-width: 0;
        }
        .invoiceCard h2 {
          margin: 0;
          font-size: 18px;
        }
        .invoiceMeta {
          display: grid;
          grid-template-columns: 1fr 1.6fr;
          gap: 16px;
        }
        .invoiceMeta label {
          display: grid;
          gap: 6px;
          font-size: 12px;
          font-weight: 600;
        }
        .invoiceMeta input,
        .invoiceMeta select,
        .invoiceMeta textarea {
          border: 1px solid #ded9e5;
          border-radius: 7px;
          padding: 10px;
          width: 100%;
          background: #fff;
          color: #2b2735;
        }
        .invoiceCreditRate {
          display: grid;
          gap: 8px;
          max-width: 640px;
          padding: 11px 0;
          border-bottom: 1px solid #ece8f0;
          font-size: 12px;
          font-weight: 600;
        }
        .invoiceCreditRate input {
          max-width: 340px;
          border: 1px solid #ded9e5;
          border-radius: 7px;
          padding: 10px;
          background: #fff;
          color: #2b2735;
        }
        .invoiceCardHeader {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 15px;
          flex-wrap: wrap;
        }
        .invoiceCardHeader p {
          color: #716b79;
          font-size: 12px;
          margin: 4px 0;
        }
        .invoiceToolbar {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
        }
        .invoiceScroll {
          max-width: 100%;
          overflow-x: auto;
        }
        .invoiceTable {
          border-collapse: collapse;
          width: 100%;
          min-width: 970px;
          font-size: 12px;
        }
        .invoiceTable th {
          text-align: left;
          color: #5c5666;
          font-weight: 600;
          font-size: 11px;
          background: #f7f5f9;
          padding: 10px 7px;
          border-bottom: 1px solid #e7e2ea;
        }
        .invoiceTable td {
          border-bottom: 1px solid #efecf2;
          vertical-align: top;
          padding: 7px;
        }
        .invoiceTable input,
        .invoiceTable select {
          width: 100%;
          min-width: 67px;
          border: 1px solid #dcd8e2;
          border-radius: 6px;
          background: #fff;
          padding: 8px;
          color: #292532;
        }
        .invoiceIndex {
          width: 35px;
          color: #9e96a4;
          padding-top: 15px !important;
        }
        .invoiceDescription {
          min-width: 280px;
        }
        .invoiceDescription small {
          display: block;
          color: #77717e;
          margin-top: 4px;
          font-size: 10px;
        }
        .invoiceLineSum {
          text-align: right;
          white-space: nowrap;
          font-weight: 650;
          padding-top: 16px !important;
        }
        .invoiceTitleRow {
          background: #f5f1f9;
        }
        .invoiceTitleRow input {
          font-weight: 700;
        }
        .invoiceTitleHint {
          color: #8a8390;
          padding-top: 15px !important;
        }
        .invoiceRowTools {
          white-space: nowrap;
        }
        .invoiceRowTools button {
          background: transparent;
          border: 1px solid #e6e1e9;
          border-radius: 6px;
          margin: 1px;
          padding: 5px;
          cursor: pointer;
        }
        .invoiceRowTools button:disabled {
          opacity: 0.3;
          cursor: not-allowed;
        }
        .invoiceProgress {
          border-top: 1px solid #eee;
          padding-top: 12px;
          font-size: 12px;
        }
        .invoiceProgress summary {
          cursor: pointer;
          font-weight: 600;
        }
        .invoiceHint {
          margin: 0;
          color: #766b7b;
          font-size: 12px;
        }
        .invoiceTotals {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 10px;
        }
        .invoiceTotals > div {
          display: grid;
          gap: 8px;
          padding: 12px;
          background: #f8f6fa;
          border-radius: 8px;
        }
        .invoiceTotals span {
          font-size: 11px;
          color: #746b7b;
        }
        .invoiceTotals strong {
          font-size: 18px;
        }
        .invoiceTtc {
          background: #eee7f9 !important;
          color: #392969;
        }
        .invoiceComparison {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .invoiceComparison strong {
          font-size: 14px;
        }
        .invoiceFooterActions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          flex-wrap: wrap;
        }
        .invoiceEditor :global(.primaryButton),
        .invoiceEditor :global(.secondaryButton) {
          display: inline-flex;
          gap: 7px;
          align-items: center;
        }
        @media (max-width: 750px) {
          .invoiceEditor {
            padding: 12px;
          }
          .invoiceMeta,
          .invoiceTotals {
            grid-template-columns: 1fr;
          }
        }
      `}</style>
    </div>
  );
}
