import { calculateLineProgress } from "./progress";
import { assertBillingVisaEditable, assertBillingVisaAllowsApproval } from "./visa-policy";
import { buildInvoiceDocumentLines, calculateInvoiceDocumentTotals } from "./document-lines";
import {
  allocatedBillingLineId,
  allocatedDocumentAmounts,
  reconcileDocumentLineProgress,
} from "./line-ledger";
import { z } from "zod";
import { billingDraftRetentionSchema, rebaseBillingDraftRetention } from "./draft-retention";
import { billingFinancialLedgerSchema } from "./financial-ledger";
import { nativeInvoiceLedgerSchema } from "./native-issuance";
import { nativeCreditNoteLedgerSchema } from "./native-credit-notes";
import { billingTestSandboxSchema } from "./test-sandbox";

const centsSchema = z.number().int().nonnegative().safe();
const dateTimeSchema = z.string().datetime({ offset: true });

export const billingTypeSchema = z.enum(["STANDARD", "DEPOSIT", "PROGRESS", "FINAL"]);
export type BillingType = z.infer<typeof billingTypeSchema>;

export const billingTaxGroupSchema = z.object({
  ratePercent: z.number().finite().min(0).max(100),
  baseHtCents: centsSchema,
});
export type BillingTaxGroup = z.infer<typeof billingTaxGroupSchema>;

export const billingSourceLineSchema = z.object({
  lineId: z.string().uuid(),
  description: z.string().min(1).max(4000),
  amountHtCents: centsSchema,
  vatRatePercent: z.number().finite().min(0).max(100),
  quantity: z.number().finite().positive().optional(),
  unit: z.string().trim().max(40).optional(),
  sourceQuoteId: z.string().uuid().optional(),
});
export type BillingSourceLine = z.infer<typeof billingSourceLineSchema>;

export const billingLineProgressSchema = z.object({
  lineId: z.string().uuid(),
  percent: z.number().finite().min(0).max(100),
  cumulativeHtCents: centsSchema,
});
export type BillingLineProgress = z.infer<typeof billingLineProgressSchema>;

export const billingWorkElementSchema = z.object({
  id: z.string().uuid(),
  description: z.string().trim().min(1).max(500),
  quantity: z.number().finite().positive().max(1000000),
  unitPriceCents: centsSchema,
});
export type BillingWorkElement = z.infer<typeof billingWorkElementSchema>;

export function billingWorkUnitPrice(elements: readonly BillingWorkElement[]): number {
  return elements.reduce(
    (total, element) => total + Math.round(element.quantity * element.unitPriceCents),
    0,
  );
}

export const billingDocumentLineSchema = z
  .object({
    id: z.string().uuid(),
    origin: z.enum(["QUOTE", "FREE", "TITLE"]),
    headingLevel: z.enum(["SECTION", "SUBSECTION"]).optional(),
    sourceLineId: z.string().uuid().nullable(),
    // FREE rows on cumulative situations are charged against a named contract work line.
    allocationLineId: z.string().uuid().nullable().optional(),
    description: z.string().trim().min(1).max(4000),
    quantity: z.number().finite().min(0).max(1000000),
    unit: z.string().trim().max(40),
    unitPriceCents: centsSchema,
    vatRatePercent: z.number().finite().min(0).max(100),
    workElements: z.array(billingWorkElementSchema).min(1).max(50).optional(),
  })
  .superRefine((line, ctx) => {
    if (
      line.workElements &&
      (line.origin !== "FREE" ||
        new Set(line.workElements.map((element) => element.id)).size !== line.workElements.length ||
        billingWorkUnitPrice(line.workElements) !== line.unitPriceCents)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BILLING_WORK_ELEMENTS_INVALID" });
    }
    if (line.origin !== "FREE" && line.allocationLineId != null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BILLING_DOCUMENT_ALLOCATION_INVALID" });
    }
    if (line.origin === "TITLE") {
      if (line.quantity !== 0 || line.unitPriceCents !== 0 || line.sourceLineId !== null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BILLING_TITLE_INVALID" });
      }
    } else if (
      line.quantity <= 0 ||
      (line.origin === "QUOTE" && !line.sourceLineId) ||
      (line.origin === "FREE" && line.sourceLineId !== null)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BILLING_DOCUMENT_LINE_INVALID" });
    }
  });
export type BillingDocumentLine = z.infer<typeof billingDocumentLineSchema>;

export const billingSourceStructureItemSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("TITLE"),
    title: z.string().trim().min(1).max(500),
    level: z.enum(["SECTION", "SUBSECTION"]).optional(),
  }),
  z.object({ kind: z.literal("LINE"), lineId: z.string().uuid() }),
]);
export type BillingSourceStructureItem = z.infer<typeof billingSourceStructureItemSchema>;

export const billingSourceSchema = z.object({
  quoteId: z.string().uuid(),
  commercialCaseId: z.string().uuid(),
  chantierId: z.string().uuid().nullable(),
  clientId: z.string().uuid(),
  clientName: z.string().min(1),
  affairName: z.string().min(1),
  quoteLabel: z.string().min(1),
  contractHtCents: centsSchema.positive(),
  contractTaxGroups: z.array(billingTaxGroupSchema).min(1),
  lines: z.array(billingSourceLineSchema).max(1000).optional(),
  structure: z.array(billingSourceStructureItemSchema).max(1000).optional(),
  sourceMode: z.enum(["CHANTIER", "QUOTE"]).optional(),
  sourceQuoteIds: z.array(z.string().uuid()).max(1000).optional(),
});
export type BillingSource = z.infer<typeof billingSourceSchema>;

export const billingDraftSchema = billingSourceSchema.extend({
  commercialCaseId: z.string().uuid().nullable(),
  id: z.string().uuid(),
  requestId: z.string().uuid(),
  directWithoutMarket: z.literal(true).optional(),
  directEditorPaymentTerms: z.string().trim().min(1).max(1000).optional(),
  directEditorDiscountCents: centsSchema.positive().optional(),
  status: z.enum(["DRAFT", "APPROVED"]),
  approvedAt: dateTimeSchema.optional(),
  approvedByName: z.string().trim().min(1).optional(),
  type: billingTypeSchema,
  label: z.string().trim().min(1).max(240),
  notes: z.string().trim().max(4000),
  amountHtCents: centsSchema.positive(),
  taxGroups: z.array(billingTaxGroupSchema.extend({ vatCents: centsSchema })).min(1),
  vatCents: centsSchema,
  totalTtcCents: centsSchema.positive(),
  cumulativePercent: z.number().finite().min(0).max(100).nullable(),
  lineProgress: z.array(billingLineProgressSchema).max(1000).optional(),
  documentLines: z.array(billingDocumentLineSchema).max(1000).optional(),
  retention: billingDraftRetentionSchema.optional(),
  createdAt: dateTimeSchema,
  createdByName: z.string().trim().min(1),
  updatedAt: dateTimeSchema,
  updatedByName: z.string().trim().min(1),
});
export type BillingDraft = z.infer<typeof billingDraftSchema>;

export const DEFAULT_BILLING_TITLES = [
  "Facture de travaux",
  "Facture d'acompte",
  "Situation de travaux",
  "Facture de solde",
  "Travaux supplémentaires",
] as const;

export const billingTitlesSchema = z
  .array(z.string().trim().min(1).max(240))
  .min(1)
  .max(50)
  .refine(
    (items) => new Set(items.map((item) => item.toLocaleLowerCase("fr-FR"))).size === items.length,
    "BILLING_TITLES_DUPLICATE",
  );

/** Manual contract for a chantier launched without a retained quote. */
export const billingManualMarketSchema = z.object({
  chantierId: z.string().uuid(),
  commercialCaseId: z.string().uuid(),
  clientId: z.string().uuid(),
  clientName: z.string().trim().min(1).max(240),
  description: z.string().trim().min(1).max(4000),
  lineId: z.string().uuid(),
  amountHtCents: centsSchema.positive(),
  vatRatePercent: z.number().finite().min(0).max(100),
  createdAt: dateTimeSchema,
  createdByName: z.string().trim().min(1).max(160),
});
export type BillingManualMarket = z.infer<typeof billingManualMarketSchema>;

/** Extras are segregated from signed market until a named agreement is recorded. */
export const billingExtraSchema = z
  .object({
    id: z.string().uuid(),
    chantierId: z.string().uuid(),
    lineId: z.string().uuid(),
    description: z.string().trim().min(1).max(4000),
    amountHtCents: centsSchema.positive(),
    vatRatePercent: z.number().finite().min(0).max(100),
    agreementStatus: z.enum(["TO_CONFIRM", "CONFIRMED"]),
    agreementEvidence: z.string().trim().min(1).max(1000).nullable(),
    confirmedAt: dateTimeSchema.nullable(),
    confirmedByName: z.string().trim().min(1).max(160).nullable(),
    createdAt: dateTimeSchema,
    createdByName: z.string().trim().min(1).max(160),
  })
  .superRefine((item, ctx) => {
    if (
      item.agreementStatus === "CONFIRMED" &&
      (!item.agreementEvidence || !item.confirmedAt || !item.confirmedByName)
    ) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "BILLING_EXTRA_AGREEMENT_REQUIRED" });
    }
    if (
      item.agreementStatus === "TO_CONFIRM" &&
      (item.agreementEvidence || item.confirmedAt || item.confirmedByName)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "BILLING_EXTRA_AGREEMENT_INCONSISTENT",
      });
    }
  });
export type BillingExtra = z.infer<typeof billingExtraSchema>;

export const billingVisaRequirementSchema = z.object({
  chantierId: z.string().uuid(),
  required: z.boolean(),
  updatedAt: dateTimeSchema,
  updatedByName: z.string().trim().min(1).max(160),
});
export type BillingVisaRequirement = z.infer<typeof billingVisaRequirementSchema>;

export const billingVisaMethodSchema = z.enum(["EMAIL", "SIGNATURE", "MEETING", "PHONE", "OTHER"]);
export type BillingVisaMethod = z.infer<typeof billingVisaMethodSchema>;

export const billingVisaLineDecisionSchema = z
  .object({
    documentLineId: z.string().uuid(),
    acceptedHtCents: centsSchema,
    reason: z.string().trim().max(1000),
  })
  .strict();
export type BillingVisaLineDecision = z.infer<typeof billingVisaLineDecisionSchema>;

export const billingVisaVersionSchema = z
  .object({
    id: z.string().uuid(),
    draftId: z.string().uuid(),
    version: z.number().int().positive().max(100),
    draftUpdatedAt: dateTimeSchema,
    clientName: z.string().trim().min(1).max(240),
    chantierName: z.string().trim().min(1).max(240),
    documentLabel: z.string().trim().min(1).max(240),
    documentNotes: z.string().max(4000),
    documentLines: z.array(billingDocumentLineSchema).min(1).max(1000),
    cumulativeProgressPercent: z.number().finite().min(0).max(100).optional(),
    cumulativeProgressByDocumentLine: z
      .record(z.string().uuid(), z.number().finite().min(0).max(100))
      .optional(),
    amountHtCents: centsSchema.positive(),
    vatCents: centsSchema,
    totalTtcCents: centsSchema.positive(),
    retention: billingDraftRetentionSchema.optional(),
    submittedTo: z.string().trim().min(1).max(240),
    submittedNotes: z.string().trim().max(2000),
    submittedAt: dateTimeSchema,
    submittedByName: z.string().trim().min(1).max(160),
    status: z.enum(["SUBMITTED", "ACCEPTED", "PARTIAL", "REFUSED", "WITHDRAWN"]),
    acceptedHtCents: centsSchema.nullable(),
    lineDecisions: z.array(billingVisaLineDecisionSchema).max(1000).optional(),
    appliedAt: dateTimeSchema.optional(),
    appliedByName: z.string().trim().min(1).max(160).optional(),
    reviewMethod: billingVisaMethodSchema.nullable(),
    externalContact: z.string().trim().min(1).max(240).nullable(),
    evidence: z.string().trim().min(1).max(2000).nullable(),
    reason: z.string().trim().max(2000).nullable(),
    reviewedAt: dateTimeSchema.nullable(),
    reviewedByName: z.string().trim().min(1).max(160).nullable(),
  })
  .superRefine((visa, ctx) => {
    const invalid = (message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message });
    const decisions = visa.lineDecisions;
    if (
      Boolean(visa.appliedAt) !== Boolean(visa.appliedByName) ||
      (visa.appliedAt && (visa.status !== "PARTIAL" || !decisions?.length))
    ) {
      invalid("BILLING_VISA_APPLICATION_INVALID");
    }
    if (visa.status === "PARTIAL" && !decisions?.length) {
      invalid("BILLING_VISA_LINE_DECISIONS_REQUIRED");
    }
    if (decisions?.length) {
      if (visa.status !== "PARTIAL") {
        invalid("BILLING_VISA_LINE_DECISIONS_NOT_PARTIAL");
      } else {
        const billable = visa.documentLines.filter((line) => line.origin !== "TITLE");
        const lookup = new Map(billable.map((line) => [line.id, line]));
        const seen = new Set<string>();
        let acceptedSum = 0;
        for (const decision of decisions) {
          const original = lookup.get(decision.documentLineId);
          if (!original || seen.has(decision.documentLineId)) {
            invalid("BILLING_VISA_LINE_DECISION_INVALID");
            continue;
          }
          seen.add(decision.documentLineId);
          const originalHt = Math.round(original.quantity * original.unitPriceCents);
          if (!Number.isSafeInteger(originalHt) || decision.acceptedHtCents > originalHt) {
            invalid("BILLING_VISA_LINE_AMOUNT_INVALID");
          }
          if (decision.acceptedHtCents < originalHt && !decision.reason.trim()) {
            invalid("BILLING_VISA_LINE_REASON_REQUIRED");
          }
          acceptedSum += decision.acceptedHtCents;
        }
        if (
          seen.size !== billable.length ||
          !Number.isSafeInteger(acceptedSum) ||
          acceptedSum !== visa.acceptedHtCents
        )
          invalid("BILLING_VISA_LINE_TOTAL_MISMATCH");
      }
    }
    if (visa.status === "SUBMITTED") {
      if (
        visa.acceptedHtCents !== null ||
        visa.reviewMethod !== null ||
        visa.externalContact !== null ||
        visa.evidence !== null ||
        visa.reason !== null ||
        visa.reviewedAt !== null ||
        visa.reviewedByName !== null
      )
        invalid("BILLING_VISA_PENDING_FIELDS_INVALID");
      return;
    }
    if (!visa.reviewedAt || !visa.reviewedByName || !visa.reason) {
      invalid("BILLING_VISA_DECISION_INCOMPLETE");
      return;
    }
    if (visa.status === "WITHDRAWN") {
      if (
        visa.acceptedHtCents !== null ||
        visa.reviewMethod !== null ||
        visa.externalContact !== null ||
        visa.evidence !== null
      )
        invalid("BILLING_VISA_WITHDRAWAL_INVALID");
      return;
    }
    if (!visa.reviewMethod || !visa.externalContact || !visa.evidence) {
      invalid("BILLING_VISA_EVIDENCE_REQUIRED");
    }
    if (
      (visa.status === "ACCEPTED" && visa.acceptedHtCents !== visa.amountHtCents) ||
      (visa.status === "PARTIAL" &&
        (visa.acceptedHtCents === null ||
          visa.acceptedHtCents <= 0 ||
          visa.acceptedHtCents >= visa.amountHtCents)) ||
      (visa.status === "REFUSED" && visa.acceptedHtCents !== 0)
    )
      invalid("BILLING_VISA_ACCEPTED_AMOUNT_INVALID");
  });
export type BillingVisaVersion = z.infer<typeof billingVisaVersionSchema>;

export const billingPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  drafts: z.array(billingDraftSchema),
  manualMarkets: z.array(billingManualMarketSchema).optional(),
  extras: z.array(billingExtraSchema).optional(),
  visaRequirements: z.array(billingVisaRequirementSchema).optional(),
  visaVersions: z.array(billingVisaVersionSchema).optional(),
  invoiceTitles: billingTitlesSchema.optional(),
  financialLedger: billingFinancialLedgerSchema.optional(),
  nativeInvoiceLedger: nativeInvoiceLedgerSchema.optional(),
  invoiceDeliveries: z
    .array(
      z.object({
        invoiceId: z.string().uuid(),
        attemptId: z.string().uuid(),
        to: z.string().email().max(240),
        at: dateTimeSchema,
        by: z.string().trim().min(1),
        status: z.enum(["PENDING", "SENT", "UNKNOWN"]),
      }),
    )
    .optional(),
  nativeCreditNoteLedger: nativeCreditNoteLedgerSchema.optional(),
  testSandbox: billingTestSandboxSchema.optional(),
});
export type BillingPayload = z.infer<typeof billingPayloadSchema>;

export function parseBillingPayload(value: unknown): BillingPayload {
  if (value === null || value === undefined) return { schemaVersion: 1, drafts: [] };
  return billingPayloadSchema.parse(value);
}

export function preparedHtCents(
  payload: BillingPayload,
  quoteId: string,
  excludingId?: string,
): number {
  return payload.drafts
    .filter((draft) => draft.quoteId === quoteId && draft.id !== excludingId)
    .reduce((sum, draft) => sum + draft.amountHtCents, 0);
}

type BillingSourceIdentity = Pick<BillingSource, "quoteId" | "chantierId" | "sourceMode">;

export function belongsToBillingSource(
  draft: BillingDraft,
  source: BillingSourceIdentity,
): boolean {
  if (draft.directWithoutMarket) return draft.quoteId === source.quoteId;
  if (source.sourceMode === "CHANTIER") {
    return Boolean(source.chantierId && draft.chantierId === source.chantierId);
  }
  return draft.quoteId === source.quoteId;
}

export function preparedForBillingSource(
  payload: BillingPayload,
  source: BillingSourceIdentity,
  excludingId?: string,
): number {
  const total = payload.drafts
    .filter((draft) => draft.id !== excludingId && belongsToBillingSource(draft, source))
    .reduce((amount, draft) => amount + draft.amountHtCents, 0);
  if (!Number.isSafeInteger(total)) throw new Error("BILLING_AMOUNT_INVALID");
  return total;
}

function assertSource(source: BillingSource): BillingSource {
  const valid = billingSourceSchema.parse(source);
  if (
    valid.contractTaxGroups.reduce((sum, group) => sum + group.baseHtCents, 0) !==
    valid.contractHtCents
  ) {
    throw new Error("BILLING_SOURCE_TOTAL_MISMATCH");
  }
  if (valid.lines?.length) {
    const lineTotal = valid.lines.reduce((sum, line) => sum + line.amountHtCents, 0);
    if (lineTotal !== valid.contractHtCents) throw new Error("BILLING_SOURCE_LINES_MISMATCH");
    if (new Set(valid.lines.map((line) => line.lineId)).size !== valid.lines.length) {
      throw new Error("BILLING_SOURCE_LINES_DUPLICATE");
    }
    for (const group of valid.contractTaxGroups) {
      const fromLines = valid.lines
        .filter((line) => line.vatRatePercent === group.ratePercent)
        .reduce((sum, line) => sum + line.amountHtCents, 0);
      if (fromLines !== group.baseHtCents) throw new Error("BILLING_SOURCE_TAX_MISMATCH");
    }
  }
  return valid;
}

export function distributeBillingTax(
  groups: BillingTaxGroup[],
  amountHtCents: number,
): { groups: BillingDraft["taxGroups"]; vatCents: number; ttcCents: number } {
  if (!Number.isSafeInteger(amountHtCents) || amountHtCents <= 0) {
    throw new Error("BILLING_AMOUNT_INVALID");
  }
  const contractHtCents = groups.reduce((sum, group) => sum + group.baseHtCents, 0);
  if (!Number.isSafeInteger(contractHtCents) || amountHtCents > contractHtCents) {
    throw new Error("BILLING_AMOUNT_EXCEEDS_CONTRACT");
  }
  // Largest remainder keeps the total at exactly the requested cent, across VAT rates.
  const allocations = groups.map((group, index) => {
    const raw = (amountHtCents * group.baseHtCents) / contractHtCents;
    return {
      index,
      ratePercent: group.ratePercent,
      baseHtCents: Math.floor(raw),
      fraction: raw % 1,
    };
  });
  let remaining = amountHtCents - allocations.reduce((sum, row) => sum + row.baseHtCents, 0);
  for (const row of [...allocations].sort((a, b) => b.fraction - a.fraction || a.index - b.index)) {
    if (remaining <= 0) break;
    row.baseHtCents += 1;
    remaining -= 1;
  }
  const taxGroups = allocations.map((row) => ({
    ratePercent: row.ratePercent,
    baseHtCents: row.baseHtCents,
    vatCents: Math.round((row.baseHtCents * row.ratePercent) / 100),
  }));
  const vatCents = taxGroups.reduce((sum, group) => sum + group.vatCents, 0);
  return { groups: taxGroups, vatCents, ttcCents: amountHtCents + vatCents };
}

export function resolveBillingAmount(input: {
  type: BillingType;
  contractHtCents: number;
  alreadyPreparedCents: number;
  amountHtCents?: number;
  cumulativePercent?: number;
}): number {
  const { type, contractHtCents, alreadyPreparedCents } = input;
  const remaining = contractHtCents - alreadyPreparedCents;
  if (remaining <= 0) throw new Error("BILLING_CONTRACT_ALREADY_PREPARED");
  let amountHtCents: number;
  if (type === "STANDARD" || type === "FINAL") {
    amountHtCents = remaining;
  } else if (input.cumulativePercent !== undefined) {
    if (
      !Number.isFinite(input.cumulativePercent) ||
      input.cumulativePercent <= 0 ||
      input.cumulativePercent > 100
    )
      throw new Error("BILLING_PERCENT_INVALID");
    const percentTarget = Math.round((contractHtCents * input.cumulativePercent) / 100);
    // Situation = cumulative advancement, from which previous invoices/deposits are deducted.
    // Deposit = percentage of the contract, not cumulative advancement.
    amountHtCents = type === "PROGRESS" ? percentTarget - alreadyPreparedCents : percentTarget;
  } else {
    amountHtCents = input.amountHtCents ?? 0;
  }
  if (!Number.isSafeInteger(amountHtCents) || amountHtCents <= 0) {
    throw new Error("BILLING_AMOUNT_INVALID");
  }
  if (amountHtCents > remaining) throw new Error("BILLING_AMOUNT_EXCEEDS_CONTRACT");
  return amountHtCents;
}

export function createBillingDraft(
  payload: BillingPayload,
  source: BillingSource,
  input: {
    requestId: string;
    type: BillingType;
    amountHtCents?: number;
    cumulativePercent?: number;
    linePercentages?: Array<{ lineId: string; percent: number }>;
  },
  actorName: string,
  now = new Date(),
): BillingDraft {
  const validSource = assertSource(source);
  const alreadyPreparedCents = preparedForBillingSource(payload, validSource);
  if (
    input.linePercentages &&
    (input.type !== "PROGRESS" ||
      input.amountHtCents !== undefined ||
      input.cumulativePercent !== undefined)
  ) {
    throw new Error("BILLING_PROGRESS_INPUT_CONFLICT");
  }
  const hasLineHistory = payload.drafts.some(
    (draft) =>
      belongsToBillingSource(draft, validSource) &&
      draft.type === "PROGRESS" &&
      Boolean(draft.lineProgress?.length),
  );
  if (hasLineHistory && input.type === "PROGRESS" && input.amountHtCents !== undefined) {
    throw new Error("BILLING_PROGRESS_AMOUNT_AFTER_LINES_FORBIDDEN");
  }
  const linePercentages =
    input.type === "PROGRESS"
      ? (input.linePercentages ??
        (input.cumulativePercent !== undefined && validSource.lines?.length
          ? validSource.lines.map((line) => ({
              lineId: line.lineId,
              percent: input.cumulativePercent!,
            }))
          : null))
      : null;
  const lineResult = linePercentages
    ? calculateLineProgress(payload, validSource, linePercentages)
    : null;
  const amountHtCents =
    lineResult?.amountHtCents ??
    resolveBillingAmount({
      ...input,
      contractHtCents: validSource.contractHtCents,
      alreadyPreparedCents,
    });
  const tax = lineResult?.tax ?? distributeBillingTax(validSource.contractTaxGroups, amountHtCents);
  const typeLabel: Record<BillingType, string> = {
    STANDARD: "Facture classique",
    DEPOSIT: "Facture d'acompte",
    PROGRESS: "Facture de situation",
    FINAL: "Facture de solde",
  };
  const draft = billingDraftSchema.parse({
    ...validSource,
    id: globalThis.crypto.randomUUID(),
    requestId: input.requestId,
    status: "DRAFT",
    type: input.type,
    label: typeLabel[input.type],
    notes: "",
    amountHtCents,
    taxGroups: tax.groups,
    vatCents: tax.vatCents,
    totalTtcCents: tax.ttcCents,
    cumulativePercent: input.cumulativePercent ?? null,
    ...(lineResult ? { lineProgress: lineResult.lineProgress } : {}),
    createdAt: now.toISOString(),
    createdByName: actorName,
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  });
  return billingDraftSchema.parse({
    ...draft,
    documentLines: buildInvoiceDocumentLines(draft, payload),
  });
}

/** A standalone invoice does not create or change a chantier market. */
export function createDirectBillingDraft(
  context: Pick<
    BillingDraft,
    "commercialCaseId" | "chantierId" | "clientId" | "clientName" | "affairName"
  >,
  input: { requestId: string; documentLines: BillingDocumentLine[] },
  actorName: string,
  now = new Date(),
): BillingDraft {
  const totals = calculateInvoiceDocumentTotals(input.documentLines);
  const id = globalThis.crypto.randomUUID();
  return billingDraftSchema.parse({
    ...context,
    ...totals,
    id,
    quoteId: id,
    requestId: input.requestId,
    directWithoutMarket: true,
    quoteLabel: "Facture sans devis",
    sourceQuoteIds: [],
    contractHtCents: totals.amountHtCents,
    contractTaxGroups: totals.taxGroups,
    documentLines: input.documentLines,
    status: "DRAFT",
    type: "STANDARD",
    label: "Facture de travaux",
    notes: "",
    cumulativePercent: null,
    createdAt: now.toISOString(),
    createdByName: actorName,
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  });
}

export function updateBillingDraft(
  payload: BillingPayload,
  draftId: string,
  input: {
    expectedUpdatedAt: string;
    label: string;
    notes: string;
    amountHtCents?: number;
  },
  actorName: string,
  now = new Date(),
): BillingDraft {
  const draft = payload.drafts.find((item) => item.id === draftId);
  if (!draft) throw new Error("BILLING_DRAFT_NOT_FOUND");
  if (draft.directEditorPaymentTerms) throw new Error("BILLING_DRAFT_LOCKED");
  if (draft.status !== "DRAFT") throw new Error("BILLING_DRAFT_LOCKED");
  if (draft.updatedAt !== input.expectedUpdatedAt) throw new Error("BILLING_VERSION_CONFLICT");
  assertBillingVisaEditable(payload, draftId);
  const alreadyPreparedCents = preparedForBillingSource(payload, draft, draft.id);
  const amountHtCents =
    draft.type === "STANDARD" || draft.type === "FINAL"
      ? draft.amountHtCents
      : (input.amountHtCents ?? draft.amountHtCents);
  if (amountHtCents + alreadyPreparedCents > draft.contractHtCents) {
    throw new Error("BILLING_AMOUNT_EXCEEDS_CONTRACT");
  }
  if (draft.lineProgress?.length && amountHtCents !== draft.amountHtCents) {
    throw new Error("BILLING_LINE_PROGRESS_EDIT_FORBIDDEN");
  }
  if (amountHtCents !== draft.amountHtCents) {
    const draftIndex = payload.drafts.findIndex((item) => item.id === draftId);
    if (payload.drafts.slice(draftIndex + 1).some((item) => item.chantierId === draft.chantierId)) {
      throw new Error("BILLING_DRAFT_HAS_DEPENDENTS");
    }
  }
  const tax = distributeBillingTax(draft.contractTaxGroups, amountHtCents);
  const documentLines =
    draft.documentLines && amountHtCents !== draft.amountHtCents
      ? buildInvoiceDocumentLines(
          {
            ...draft,
            amountHtCents,
            taxGroups: tax.groups,
            vatCents: tax.vatCents,
            totalTtcCents: tax.ttcCents,
          },
          payload,
        )
      : draft.documentLines;
  return billingDraftSchema.parse({
    ...draft,
    ...(documentLines ? { documentLines } : {}),
    label: input.label,
    notes: input.notes,
    amountHtCents,
    taxGroups: tax.groups,
    vatCents: tax.vatCents,
    totalTtcCents: tax.ttcCents,
    ...(draft.retention
      ? { retention: rebaseBillingDraftRetention(draft.retention, tax.ttcCents) }
      : {}),
    // Editing the amount explicitly switches the draft away from a cumulative percentage.
    cumulativePercent: amountHtCents !== draft.amountHtCents ? null : draft.cumulativePercent,
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  });
}

/** Persists an editable invoice document, independently of the signed quote. */
export function updateBillingDocument(
  payload: BillingPayload,
  draftId: string,
  input: {
    expectedUpdatedAt: string;
    label: string;
    notes: string;
    documentLines: BillingDocumentLine[];
    linePercentages?: Array<{ lineId: string; percent: number }>;
  },
  actorName: string,
  now = new Date(),
): BillingDraft {
  const index = payload.drafts.findIndex((candidate) => candidate.id === draftId);
  if (index < 0) throw new Error("BILLING_DRAFT_NOT_FOUND");
  const draft = payload.drafts[index];
  if (draft.directEditorPaymentTerms) throw new Error("BILLING_DRAFT_LOCKED");
  if (draft.status !== "DRAFT") throw new Error("BILLING_DRAFT_LOCKED");
  if (draft.updatedAt !== input.expectedUpdatedAt) throw new Error("BILLING_VERSION_CONFLICT");
  assertBillingVisaEditable(payload, draftId);
  const documentLines = z
    .array(billingDocumentLineSchema)
    .min(1)
    .max(1000)
    .parse(input.documentLines);
  if (new Set(documentLines.map((line) => line.id)).size !== documentLines.length) {
    throw new Error("BILLING_DOCUMENT_DUPLICATE_LINE");
  }
  const quoteIds = new Set((draft.lines ?? []).map((line) => line.lineId));
  const sourceByLineId = new Map((draft.lines ?? []).map((line) => [line.lineId, line]));
  const seenQuoteIds = new Set<string>();
  const allowedRates = new Set(draft.contractTaxGroups.map((group) => group.ratePercent));
  for (const line of documentLines) {
    if (line.origin === "QUOTE") {
      if (
        !line.sourceLineId ||
        !quoteIds.has(line.sourceLineId) ||
        seenQuoteIds.has(line.sourceLineId)
      ) {
        throw new Error("BILLING_DOCUMENT_SOURCE_LINE_INVALID");
      }
      seenQuoteIds.add(line.sourceLineId);
    }
    if (
      !draft.directWithoutMarket &&
      line.origin !== "TITLE" &&
      !allowedRates.has(line.vatRatePercent)
    ) {
      throw new Error("BILLING_DOCUMENT_VAT_OUTSIDE_CONTRACT");
    }
    const allocationId = allocatedBillingLineId(line);
    if (allocationId) {
      const contractLine = sourceByLineId.get(allocationId);
      if (!contractLine) throw new Error("BILLING_DOCUMENT_ALLOCATION_UNKNOWN");
      if (line.vatRatePercent !== contractLine.vatRatePercent) {
        throw new Error("BILLING_DOCUMENT_ALLOCATION_VAT_MISMATCH");
      }
    }
  }
  const totals = calculateInvoiceDocumentTotals(documentLines);
  const priorDrafts = payload.drafts.slice(0, index);
  const recalculatedProgress = input.linePercentages
    ? calculateLineProgress({ schemaVersion: 1, drafts: priorDrafts }, draft, input.linePercentages)
    : null;
  if (recalculatedProgress && draft.type !== "PROGRESS") {
    throw new Error("BILLING_PROGRESS_INPUT_CONFLICT");
  }
  // A progress correction must not save a document whose amounts disagree
  // with the cumulative progress ledger. This also protects VAT by rate.
  if (recalculatedProgress) {
    const expected = recalculatedProgress.tax.groups;
    const actual = totals.taxGroups;
    if (
      totals.amountHtCents !== recalculatedProgress.amountHtCents ||
      expected.some(
        (group) =>
          (actual.find((row) => row.ratePercent === group.ratePercent)?.baseHtCents ?? 0) !==
          group.baseHtCents,
      ) ||
      actual.some(
        (group) =>
          (expected.find((row) => row.ratePercent === group.ratePercent)?.baseHtCents ?? 0) !==
          group.baseHtCents,
      )
    ) {
      throw new Error("BILLING_PROGRESS_DOCUMENT_MISMATCH");
    }
  }
  const progressChanged =
    recalculatedProgress?.lineProgress.some(
      (row) =>
        row.cumulativeHtCents !==
        draft.lineProgress?.find((previous) => previous.lineId === row.lineId)?.cumulativeHtCents,
    ) ?? false;
  const priorCents = preparedForBillingSource(payload, draft, draft.id);
  if (!draft.directWithoutMarket && totals.amountHtCents + priorCents > draft.contractHtCents) {
    throw new Error("BILLING_AMOUNT_EXCEEDS_CONTRACT");
  }
  const financialChange =
    totals.amountHtCents !== draft.amountHtCents ||
    draft.taxGroups.some(
      (group) =>
        (totals.taxGroups.find((value) => value.ratePercent === group.ratePercent)?.baseHtCents ??
          0) !== group.baseHtCents,
    );
  // A silent transfer between ouvrages can change the next situation even
  // when HT and VAT totals are identical. Only harmless text edits remain allowed.
  let sourceAllocationChanged = false;
  if (draft.type === "PROGRESS" && draft.lines?.length && draft.documentLines) {
    const previous = allocatedDocumentAmounts(draft.documentLines, draft.lines);
    const proposed = allocatedDocumentAmounts(documentLines, draft.lines);
    sourceAllocationChanged = draft.lines.some(
      (line) => (previous.get(line.lineId) ?? 0) !== (proposed.get(line.lineId) ?? 0),
    );
  }
  if (
    !draft.directWithoutMarket &&
    (financialChange || progressChanged || sourceAllocationChanged) &&
    payload.drafts
      .slice(index + 1)
      .some(
        (candidate) => candidate.chantierId !== null && candidate.chantierId === draft.chantierId,
      )
  ) {
    throw new Error("BILLING_DRAFT_HAS_DEPENDENTS");
  }
  if (draft.type === "PROGRESS" && draft.lines?.length) {
    reconcileDocumentLineProgress(
      payload,
      draft,
      documentLines,
      recalculatedProgress?.lineProgress,
    );
  }
  return billingDraftSchema.parse({
    ...draft,
    label: input.label,
    notes: input.notes,
    documentLines,
    ...(draft.directWithoutMarket
      ? { contractHtCents: totals.amountHtCents, contractTaxGroups: totals.taxGroups }
      : {}),
    ...(recalculatedProgress
      ? { lineProgress: recalculatedProgress.lineProgress, cumulativePercent: null }
      : {}),
    amountHtCents: totals.amountHtCents,
    taxGroups: totals.taxGroups,
    vatCents: totals.vatCents,
    totalTtcCents: totals.totalTtcCents,
    ...(draft.retention
      ? { retention: rebaseBillingDraftRetention(draft.retention, totals.totalTtcCents) }
      : {}),
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  });
}

/** Internal approval only: does not allocate a legal invoice number or issue a document. */
export function approveBillingDraft(
  payload: BillingPayload,
  draftId: string,
  expectedUpdatedAt: string,
  actorName: string,
  now = new Date(),
): BillingDraft {
  const draft = payload.drafts.find((item) => item.id === draftId);
  if (!draft) throw new Error("BILLING_DRAFT_NOT_FOUND");
  if (draft.status !== "DRAFT") throw new Error("BILLING_DRAFT_LOCKED");
  if (draft.updatedAt !== expectedUpdatedAt) throw new Error("BILLING_VERSION_CONFLICT");
  assertBillingVisaAllowsApproval(payload, draft);
  const lines = draft.documentLines ?? buildInvoiceDocumentLines(draft, payload);
  const totals = calculateInvoiceDocumentTotals(lines);
  if (
    totals.amountHtCents !== draft.amountHtCents ||
    totals.vatCents !== draft.vatCents ||
    totals.totalTtcCents !== draft.totalTtcCents ||
    draft.taxGroups.some(
      (group) =>
        (totals.taxGroups.find((row) => row.ratePercent === group.ratePercent)?.baseHtCents ??
          0) !== group.baseHtCents,
    )
  )
    throw new Error("BILLING_APPROVAL_TOTALS_MISMATCH");
  return billingDraftSchema.parse({
    ...draft,
    documentLines: lines,
    status: "APPROVED",
    approvedAt: now.toISOString(),
    approvedByName: actorName,
    updatedAt: now.toISOString(),
    updatedByName: actorName,
  });
}
