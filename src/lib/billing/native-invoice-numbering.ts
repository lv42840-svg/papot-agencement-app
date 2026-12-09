import { z } from "zod";
import type { BillingPayload } from "./domain";

export const DEFAULT_NATIVE_INVOICE_FORMAT = "PA-{AAAA}-{N:6}";
export const FAC_NATIVE_INVOICE_FORMAT = "FAC{AAAA}{MM}{N}";

// A fixed textual prefix, year, optional month and exactly one trailing counter.
const formatParts =
  /^[A-Z][A-Z0-9]{0,15}[-_]?\{AAAA\}(?:[-_]?\{MM\})?[-_]?\{N(?::(?:[1-9]|1[0-2]))?\}$/;
const formatSchema = z
  .string()
  .trim()
  .max(48)
  .refine((value) => formatParts.test(value) && !value.startsWith("AV"));
const realDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const date = new Date(value + "T00:00:00.000Z");
    return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
  });
export const nativeInvoiceNumberingSchema = z
  .object({
    format: formatSchema,
    firstCounter: z.number().int().positive().safe(),
    lastExternalIssuedOn: realDateSchema.optional(),
  })
  .strict();
export type NativeInvoiceNumbering = z.infer<typeof nativeInvoiceNumberingSchema>;

export const updateNativeInvoiceNumberingSchema = z
  .object({
    numbering: nativeInvoiceNumberingSchema,
    expectedNumbering: nativeInvoiceNumberingSchema.nullable(),
    expectedFirstNumber: z.string().min(1).max(64),
    confirmed: z.literal(true),
  })
  .strict();
export type UpdateNativeInvoiceNumbering = z.infer<typeof updateNativeInvoiceNumberingSchema>;

export function nativeInvoiceParisDate(now = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Paris",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return [parts.year, parts.month, parts.day].join("-");
}

export function nativeInvoiceCounter(ordinal: number, numbering?: NativeInvoiceNumbering): number {
  const counter = (numbering?.firstCounter ?? 1) + (ordinal - 1);
  if (!Number.isSafeInteger(counter) || counter <= 0) {
    throw new Error("BILLING_NATIVE_SEQUENCE_EXHAUSTED");
  }
  return counter;
}

export function formatNativeInvoiceNumber(
  format: string,
  issuedOn: string,
  counter: number,
): string {
  if (!formatSchema.safeParse(format).success || !Number.isSafeInteger(counter) || counter <= 0) {
    throw new Error("BILLING_NATIVE_NUMBERING_INVALID");
  }
  return format
    .trim()
    .replace("{AAAA}", issuedOn.slice(0, 4))
    .replace("{MM}", issuedOn.slice(5, 7))
    .replace(/{N(?::(\d+))?}$/, (_, width) => String(counter).padStart(Number(width ?? 1), "0"));
}

export function nativeInvoiceNumber(
  ordinal: number,
  issuedOn: string,
  numbering?: NativeInvoiceNumbering,
): string {
  return formatNativeInvoiceNumber(
    numbering?.format ?? DEFAULT_NATIVE_INVOICE_FORMAT,
    issuedOn,
    nativeInvoiceCounter(ordinal, numbering),
  );
}

export function assertNativeInvoiceNumberAvailable(
  payload: BillingPayload,
  number: string,
  issuedOn: string,
  numbering?: NativeInvoiceNumbering,
  nextCounter?: number,
): void {
  if (numbering?.lastExternalIssuedOn && issuedOn < numbering.lastExternalIssuedOn) {
    throw new Error("BILLING_NATIVE_DATE_BACKWARDS");
  }
  const exactMatch = (value: string) => value.trim().toUpperCase() === number;
  if (
    payload.financialLedger?.invoices.some((item) => exactMatch(item.number)) ||
    payload.financialLedger?.creditNotes.some((item) => exactMatch(item.number)) ||
    payload.nativeCreditNoteLedger?.creditNotes.some((item) => exactMatch(item.number))
  ) {
    throw new Error("BILLING_NATIVE_NUMBER_ALREADY_USED");
  }
  if (!numbering || nextCounter === undefined) return;
  // Imported records may be partial, so never require them to attest that the
  // chosen counter is the exact next external counter, but reject known backward steps.
  const relevant = payload.financialLedger?.invoices ?? [];
  for (const invoice of relevant) {
    const format = numbering.format;
    const prefix = formatNativeInvoiceNumber(format, invoice.issuedOn, 1).slice(
      0,
      -Number(format.match(/{N(?::(\d+))?}$/)?.[1] ?? 1),
    );
    const historicalNumber = invoice.number.trim().toUpperCase();
    if (!historicalNumber.startsWith(prefix)) continue;
    const suffix = historicalNumber.slice(prefix.length);
    if (!/^\d+$/.test(suffix)) continue;
    const historicalCounter = Number(suffix);
    if (
      !Number.isSafeInteger(historicalCounter) ||
      historicalCounter <= 0 ||
      formatNativeInvoiceNumber(format, invoice.issuedOn, historicalCounter) !== historicalNumber
    )
      continue;
    if (invoice.issuedOn > issuedOn) throw new Error("BILLING_NATIVE_DATE_BACKWARDS");
    if (historicalCounter >= nextCounter) throw new Error("BILLING_NATIVE_COUNTER_NOT_AHEAD");
  }
}

function sameNumbering(left: NativeInvoiceNumbering | null, right: NativeInvoiceNumbering | null) {
  return (
    left?.format === right?.format &&
    left?.firstCounter === right?.firstCounter &&
    left?.lastExternalIssuedOn === right?.lastExternalIssuedOn
  );
}

export function configureNativeInvoiceNumbering(
  payload: BillingPayload,
  input: UpdateNativeInvoiceNumbering,
  issuedOn: string,
): BillingPayload {
  const ledger = payload.nativeInvoiceLedger ?? { lastOrdinal: 0, invoices: [] };
  if (ledger.lastOrdinal !== 0 || ledger.invoices.length > 0) {
    throw new Error("BILLING_NATIVE_NUMBERING_LOCKED");
  }
  if (!sameNumbering(ledger.numbering ?? null, input.expectedNumbering)) {
    throw new Error("BILLING_NATIVE_NUMBERING_CHANGED");
  }
  const firstNumber = nativeInvoiceNumber(1, issuedOn, input.numbering);
  if (firstNumber !== input.expectedFirstNumber) {
    throw new Error("BILLING_NATIVE_NUMBERING_PREVIEW_CHANGED");
  }
  assertNativeInvoiceNumberAvailable(
    payload,
    firstNumber,
    issuedOn,
    input.numbering,
    input.numbering.firstCounter,
  );
  return { ...payload, nativeInvoiceLedger: { ...ledger, numbering: input.numbering } };
}

export function nativeInvoiceNumberingSnapshot(payload: BillingPayload, now = new Date()) {
  const ledger = payload.nativeInvoiceLedger;
  const issuedOn = nativeInvoiceParisDate(now);
  const numbering = ledger?.numbering ?? null;
  const ordinal = (ledger?.lastOrdinal ?? 0) + 1;
  return {
    numbering,
    issuedOn,
    locked: (ledger?.lastOrdinal ?? 0) > 0 || Boolean(ledger?.invoices.length),
    nextNumber: nativeInvoiceNumber(ordinal, issuedOn, numbering ?? undefined),
  };
}
