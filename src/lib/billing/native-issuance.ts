import { z } from "zod";
import { pdfTypographySchema } from "../documents/pdf-typography";
import {
  nativeInvoiceMarketDisplaySchema,
  nativeProgressLineDisplaySchema,
  snapshotNativeInvoicePresentation,
} from "./native-invoice-presentation";
import { calculateInvoiceDocumentTotals } from "./document-lines";
import { allocatedBillingLineId } from "./line-ledger";
import {
  assertNativeInvoiceNumberAvailable,
  nativeInvoiceCounter,
  nativeInvoiceNumber,
  nativeInvoiceNumberingSchema,
  nativeInvoiceParisDate,
} from "./native-invoice-numbering";
import type { BillingDraft, BillingPayload } from "./domain";
import { clientDisplayName, type ClientRecord } from "../clients/domain";
import type { CompanyProfile } from "../company-profile/domain";
import { privateB2BCollectionFeeCents, privateB2BStandardPenaltyRate } from "./private-b2b-payment";

const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((text) => {
    const date = new Date(text + "T00:00:00Z");
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === text;
  }, "BILLING_NATIVE_DATE_INVALID");
const progressPercent = z.number().finite().min(0).max(100);
const cents = z.number().int().nonnegative().safe();
const taxGroup = z.object({
  ratePercent: z.number().finite().min(0).max(100),
  baseHtCents: cents,
  vatCents: cents,
});
const documentLine = z.object({
  id: z.string().uuid(),
  origin: z.enum(["QUOTE", "FREE", "TITLE"]),
  headingLevel: z.enum(["SECTION", "SUBSECTION"]).optional(),
  sourceLineId: z.string().uuid().nullable(),
  allocationLineId: z.string().uuid().nullable().optional(),
  description: z.string().trim().min(1).max(4000),
  quantity: z.number().finite().nonnegative(),
  unit: z.string().trim().max(40),
  unitPriceCents: cents,
  vatRatePercent: z.number().finite().min(0).max(100),
  cumulativeProgressPercent: progressPercent.optional(),
  progressDisplay: nativeProgressLineDisplaySchema.optional(),
});
const seller = z.object({
  name: z.string().trim().min(1),
  legalForm: z.string().trim().min(1),
  address: z.string().trim().min(1),
  postalCode: z.string().trim().min(1),
  city: z.string().trim().min(1),
  siret: z.string().regex(/^\d{14}$/),
  rcs: z.string().trim().min(1),
  capital: z.string(),
  vatNumber: z.string().trim().min(1),
  iban: z.string(),
  bic: z.string(),
  phone: z.string().optional(),
  email: z.string().optional(),
  ape: z.string().optional(),
  bankName: z.string().optional(),
  bankAccountHolder: z.string().optional(),
  paymentMethods: z.string().optional(),
  chequePayee: z.string().optional(),
  insurerName: z.string(),
  insurerAddress: z.string(),
  insuranceCoverage: z.string(),
});
const buyer = z.object({
  name: z.string().trim().min(1),
  address: z.string().trim().min(1),
  addressLine2: z.string(),
  postalCode: z.string().trim().min(1),
  city: z.string().trim().min(1),
  siret: z.string(),
  vatNumber: z.string(),
  type: z.enum(["PARTICULIER", "ENTREPRISE", "COLLECTIVITE", "AUTRE"]),
});

export const nativeIssuedInvoiceSchema = z.object({
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  draftId: z.string().uuid(),
  chantierId: z.string().uuid().nullable(),
  sourceQuoteId: z.string().uuid(),
  clientId: z.string().uuid(),
  ordinal: z.number().int().positive().safe(),
  number: z
    .string()
    .max(64)
    .regex(/^[A-Z][A-Z0-9_-]*[0-9]$/),
  issuedAt: z.string().datetime({ offset: true }),
  issuedOn: dateSchema,
  serviceOn: dateSchema,
  dueOn: dateSchema,
  operationCategory: z.enum(["SERVICE", "GOODS", "MIXED"]),
  vatOnDebits: z.boolean(),
  buyerPurchaseOrderNumber: z.string().trim().max(160),
  latePenaltyRatePercent: z.number().finite().positive().max(100),
  latePenaltyBasis: z.literal("BCE_PLUS_10").optional(),
  collectionFeeCents: cents,
  seller,
  buyer,
  type: z.enum(["STANDARD", "DEPOSIT", "PROGRESS", "FINAL"]),
  label: z.string().trim().min(1),
  affairName: z.string().trim().min(1),
  quoteLabel: z.string().trim().min(1),
  notes: z.string(),
  paymentTerms: z.string().trim().min(1),
  directEditorDiscountCents: cents.positive().optional(),
  cumulativeProgressPercent: progressPercent.optional(),
  pdfTypography: pdfTypographySchema.optional(),
  marketDisplay: nativeInvoiceMarketDisplaySchema.optional(),
  documentLines: z.array(documentLine).min(1),
  taxGroups: z.array(taxGroup).min(1),
  amountHtCents: cents.positive(),
  vatCents: cents,
  totalTtcCents: cents.positive(),
  retentionTtcCents: cents,
  priorDepositNumbers: z.array(z.string()),
  issuedByName: z.string().trim().min(1),
  status: z.literal("ISSUED"),
});
export type NativeIssuedInvoice = z.infer<typeof nativeIssuedInvoiceSchema>;
export const nativeInvoiceLedgerSchema = z.object({
  lastOrdinal: z.number().int().nonnegative().safe(),
  numbering: nativeInvoiceNumberingSchema.optional(),
  invoices: z.array(nativeIssuedInvoiceSchema),
});
export type NativeInvoiceLedger = z.infer<typeof nativeInvoiceLedgerSchema>;

export function emptyNativeInvoiceLedger(): NativeInvoiceLedger {
  return { lastOrdinal: 0, invoices: [] };
}

/** Fail closed if a restored or manually modified ledger contains a number gap. */
export function assertNativeInvoiceSequence(state: NativeInvoiceLedger): void {
  if (state.lastOrdinal !== state.invoices.length) {
    throw new Error("BILLING_NATIVE_SEQUENCE_CORRUPT");
  }
  const requestIds = new Set<string>();
  const draftIds = new Set<string>();
  const invoiceIds = new Set<string>();
  let previousDate = "";
  state.invoices.forEach((invoice, index) => {
    const ordinal = index + 1;
    const number = nativeInvoiceNumber(ordinal, invoice.issuedOn, state.numbering);
    if (
      invoice.ordinal !== ordinal ||
      invoice.number !== number ||
      (state.numbering?.lastExternalIssuedOn !== undefined &&
        invoice.issuedOn < state.numbering.lastExternalIssuedOn) ||
      (previousDate && invoice.issuedAt < previousDate) ||
      requestIds.has(invoice.requestId) ||
      draftIds.has(invoice.draftId) ||
      invoiceIds.has(invoice.id)
    ) {
      throw new Error("BILLING_NATIVE_SEQUENCE_CORRUPT");
    }
    requestIds.add(invoice.requestId);
    draftIds.add(invoice.draftId);
    invoiceIds.add(invoice.id);
    previousDate = invoice.issuedAt;
  });
}

export const issueNativeInvoiceInputSchema = z.object({
  requestId: z.string().uuid(),
  draftId: z.string().uuid(),
  expectedUpdatedAt: z.string().datetime({ offset: true }),
  serviceOn: dateSchema,
  dueOn: dateSchema,
  operationCategory: z.enum(["SERVICE", "GOODS", "MIXED"]),
  vatOnDebits: z.boolean(),
  buyerPurchaseOrderNumber: z.string().trim().max(160),
  latePenaltyRatePercent: z.union([
    z.number().finite().positive().max(100),
    z.literal("BCE_PLUS_10"),
  ]),
});
export type IssueNativeInvoiceInput = z.infer<typeof issueNativeInvoiceInputSchema>;

function assertProfiles(profile: CompanyProfile, client: ClientRecord, paymentTerms: string): void {
  if (
    !profile.name.trim() ||
    !profile.legalForm.trim() ||
    !profile.addressLine1.trim() ||
    !profile.postalCode.trim() ||
    !profile.city.trim() ||
    !/^\d{14}$/.test(profile.siret.replace(/\s/g, "")) ||
    !profile.vatNumber.trim() ||
    !profile.rcs.trim()
  ) {
    throw new Error("BILLING_NATIVE_SELLER_PROFILE_INCOMPLETE");
  }
  if (
    client.isArchived ||
    !clientDisplayName(client).trim() ||
    !client.addressLine1.trim() ||
    !client.postalCode.trim() ||
    !client.city.trim() ||
    (client.type !== "PARTICULIER" && !/^\d{14}$/.test(client.siret)) ||
    !paymentTerms.trim()
  ) {
    throw new Error("BILLING_NATIVE_BUYER_PROFILE_INCOMPLETE");
  }
}

/**
 * Number and frozen invoice are saved in one BillingRepository.mutate transaction.
 * An idempotent retry never consumes a second number. No Pennylane request occurs.
 */
export function issueNativeInvoice(
  payload: BillingPayload,
  rawInput: IssueNativeInvoiceInput,
  profile: CompanyProfile,
  client: ClientRecord,
  actor: string,
  now = new Date(),
): BillingPayload {
  const input = issueNativeInvoiceInputSchema.parse(rawInput);
  const state = payload.nativeInvoiceLedger ?? emptyNativeInvoiceLedger();
  assertNativeInvoiceSequence(state);
  const replay = state.invoices.find((item) => item.requestId === input.requestId);
  if (replay) {
    if (replay.draftId !== input.draftId) throw new Error("BILLING_NATIVE_REQUEST_REUSED");
    return payload;
  }
  if (!Number.isFinite(now.valueOf())) throw new Error("BILLING_NATIVE_DATE_INVALID");
  const issuedAt = now.toISOString();
  const issuedOn = nativeInvoiceParisDate(now);
  const draft: BillingDraft | undefined = payload.drafts.find((d) => d.id === input.draftId);
  if (!draft) throw new Error("BILLING_DRAFT_NOT_FOUND");
  if (draft.status !== "APPROVED") throw new Error("BILLING_NATIVE_APPROVAL_REQUIRED");
  if (draft.updatedAt !== input.expectedUpdatedAt) throw new Error("BILLING_VERSION_CONFLICT");
  if (draft.clientId !== client.id) {
    throw new Error("BILLING_NATIVE_SOURCE_INVALID");
  }
  if (state.invoices.some((item) => item.draftId === draft.id)) {
    throw new Error("BILLING_NATIVE_ALREADY_ISSUED");
  }
  if (state.invoices.length && state.invoices.at(-1)!.issuedAt > issuedAt) {
    throw new Error("BILLING_NATIVE_DATE_BACKWARDS");
  }
  if ((draft.type !== "DEPOSIT" && input.serviceOn > issuedOn) || input.dueOn < issuedOn) {
    throw new Error("BILLING_NATIVE_DATES_INVALID");
  }
  const paymentTerms = draft.directEditorPaymentTerms ?? client.paymentTerms;
  assertProfiles(profile, client, paymentTerms);
  const useBceRate = input.latePenaltyRatePercent === "BCE_PLUS_10";
  if (useBceRate && client.type !== "ENTREPRISE") {
    throw new Error("BILLING_NATIVE_BCE_RATE_REQUIRES_PRIVATE_B2B");
  }
  const penaltyRate =
    input.latePenaltyRatePercent === "BCE_PLUS_10"
      ? privateB2BStandardPenaltyRate(issuedOn)
      : input.latePenaltyRatePercent;
  if (penaltyRate === undefined) throw new Error("BILLING_NATIVE_BCE_RATE_NOT_AVAILABLE");
  if (!draft.documentLines?.length) throw new Error("BILLING_DOCUMENT_EDIT_REQUIRED");
  const totals = calculateInvoiceDocumentTotals(draft.documentLines);
  if (
    totals.amountHtCents !== draft.amountHtCents ||
    totals.vatCents !== draft.vatCents ||
    totals.totalTtcCents !== draft.totalTtcCents ||
    totals.taxGroups.length !== draft.taxGroups.length ||
    totals.taxGroups.some(
      (t) =>
        !draft.taxGroups.some(
          (g) =>
            g.ratePercent === t.ratePercent &&
            g.baseHtCents === t.baseHtCents &&
            g.vatCents === t.vatCents,
        ),
    )
  ) {
    throw new Error("BILLING_APPROVAL_TOTALS_MISMATCH");
  }
  const ordinal = state.lastOrdinal + 1;
  if (!Number.isSafeInteger(ordinal)) throw new Error("BILLING_NATIVE_SEQUENCE_EXHAUSTED");
  const number = nativeInvoiceNumber(ordinal, issuedOn, state.numbering);
  if (state.invoices.some((item) => item.ordinal === ordinal || item.number === number)) {
    throw new Error("BILLING_NATIVE_SEQUENCE_CONFLICT");
  }
  assertNativeInvoiceNumberAvailable(
    payload,
    number,
    issuedOn,
    state.numbering,
    nativeInvoiceCounter(ordinal, state.numbering),
  );
  const progressByLine = new Map(
    draft.type === "PROGRESS"
      ? draft.lineProgress?.map((entry) => [entry.lineId, entry.percent])
      : [],
  );
  const presentation = snapshotNativeInvoicePresentation(payload, draft);
  const record = nativeIssuedInvoiceSchema.parse({
    id: globalThis.crypto.randomUUID(),
    requestId: input.requestId,
    draftId: draft.id,
    chantierId: draft.chantierId,
    sourceQuoteId: draft.quoteId,
    clientId: client.id,
    ordinal,
    number,
    issuedAt,
    issuedOn,
    serviceOn: input.serviceOn,
    dueOn: input.dueOn,
    operationCategory: input.operationCategory,
    vatOnDebits: input.vatOnDebits,
    buyerPurchaseOrderNumber: input.buyerPurchaseOrderNumber,
    latePenaltyRatePercent: penaltyRate,
    ...(useBceRate ? { latePenaltyBasis: "BCE_PLUS_10" } : {}),
    collectionFeeCents: client.type === "PARTICULIER" ? 0 : privateB2BCollectionFeeCents,
    seller: {
      name: profile.name,
      legalForm: profile.legalForm,
      address: profile.addressLine1,
      postalCode: profile.postalCode,
      city: profile.city,
      siret: profile.siret.replace(/\s/g, ""),
      rcs: profile.rcs,
      capital: profile.capital,
      vatNumber: profile.vatNumber,
      iban: profile.iban,
      bic: profile.bic,
      phone: profile.phone,
      email: profile.email,
      ape: profile.ape,
      bankName: profile.bankName,
      bankAccountHolder: profile.bankAccountHolder,
      paymentMethods: profile.paymentMethods,
      chequePayee: profile.chequePayee,
      insurerName: profile.insurerName,
      insurerAddress: profile.insurerAddress,
      insuranceCoverage: profile.insuranceCoverage,
    },
    buyer: {
      name: clientDisplayName(client),
      address: client.addressLine1,
      addressLine2: client.addressLine2,
      postalCode: client.postalCode,
      city: client.city,
      siret: client.siret,
      vatNumber: client.vatNumber,
      type: client.type,
    },
    type: draft.type,
    label: draft.label,
    affairName: draft.affairName,
    quoteLabel: draft.quoteLabel,
    notes: draft.notes,
    paymentTerms,
    ...(draft.directEditorDiscountCents
      ? { directEditorDiscountCents: draft.directEditorDiscountCents }
      : {}),
    ...(draft.type === "PROGRESS" && draft.cumulativePercent != null
      ? { cumulativeProgressPercent: draft.cumulativePercent }
      : {}),
    ...(profile.pdfTypography ? { pdfTypography: profile.pdfTypography } : {}),
    ...(presentation.market ? { marketDisplay: presentation.market } : {}),
    documentLines: draft.documentLines.map((line) => {
      const percent = progressByLine.get(allocatedBillingLineId(line) ?? "");
      const progressDisplay = presentation.progressByDocumentLine.get(line.id);
      return {
        id: line.id,
        origin: line.origin,
        ...(line.headingLevel ? { headingLevel: line.headingLevel } : {}),
        sourceLineId: line.sourceLineId,
        ...(line.allocationLineId !== undefined ? { allocationLineId: line.allocationLineId } : {}),
        description: line.description,
        quantity: line.quantity,
        unit: line.unit,
        unitPriceCents: line.unitPriceCents,
        vatRatePercent: line.vatRatePercent,
        ...(percent !== undefined ? { cumulativeProgressPercent: percent } : {}),
        ...(progressDisplay ? { progressDisplay } : {}),
      };
    }),
    taxGroups: draft.taxGroups.map((t) => ({ ...t })),
    amountHtCents: draft.amountHtCents,
    vatCents: draft.vatCents,
    totalTtcCents: draft.totalTtcCents,
    retentionTtcCents: draft.retention?.amountTtcCents ?? 0,
    priorDepositNumbers: state.invoices
      .filter(
        (item) =>
          item.type === "DEPOSIT" &&
          (draft.chantierId
            ? item.chantierId === draft.chantierId
            : item.sourceQuoteId === draft.quoteId),
      )
      .map((item) => item.number),
    issuedByName: actor,
    status: "ISSUED",
  });
  return {
    ...payload,
    nativeInvoiceLedger: {
      ...state,
      lastOrdinal: ordinal,
      invoices: [...state.invoices, record],
    },
  };
}
