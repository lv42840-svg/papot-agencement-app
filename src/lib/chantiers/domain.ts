import { MAX_EXTERNAL_QUOTE_REFERENCES } from "./external-quote-references";
import { z } from "zod";

const isoDateTimeSchema = z.string().datetime({ offset: true });
const dateOnlySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nullableText = (max: number) => z.string().trim().max(max).nullable();

export const chantierStatusSchema = z.enum(["ACTIVE", "DONE", "CANCELLED", "ARCHIVED"]);
export const launchDocumentStateSchema = z.enum(["PRESENT", "MISSING_DECLARED"]);
export const technicalOriginSchema = z.enum(["QUOTE_LINE", "TS"]);
export const beItemStatusSchema = z.enum(["TODO", "DRAW", "VALIDATION", "VALIDATED"]);
export const workshopItemStatusSchema = z.enum(["PREPARE", "READY", "IN_PROGRESS", "DONE"]);
export const installItemStatusSchema = z.enum(["TODO", "IN_PROGRESS", "DONE"]);
export const quoteLineProgressStatusSchema = z.enum(["TODO", "DONE"]);
export const operationalSpaceIdSchema = z.enum([
  "admin",
  "be",
  "workshop",
  "install",
  "meeting",
  "mail",
  "reception",
]);
export const operationalSpaceStateSchema = z.enum(["APPLICABLE", "NOT_APPLICABLE"]);

const defaultOperationalSpaceStates = {
  admin: "APPLICABLE",
  be: "APPLICABLE",
  workshop: "APPLICABLE",
  install: "APPLICABLE",
  meeting: "APPLICABLE",
  mail: "APPLICABLE",
  reception: "APPLICABLE",
} as const;

export const operationalSpaceStatesSchema = z
  .object({
    admin: operationalSpaceStateSchema,
    be: operationalSpaceStateSchema,
    workshop: operationalSpaceStateSchema,
    install: operationalSpaceStateSchema,
    meeting: operationalSpaceStateSchema,
    mail: operationalSpaceStateSchema,
    reception: operationalSpaceStateSchema,
  })
  .default(defaultOperationalSpaceStates);

export const chantierHoursSchema = z.object({
  be: z.number().nonnegative(),
  workshop: z.number().nonnegative(),
  install: z.number().nonnegative(),
});

export const technicalDocumentSchema = z.object({
  id: z.string().uuid(),
  fileName: z.string().trim().min(1).max(200),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  uploadedAt: isoDateTimeSchema,
  uploadedByName: z.string().trim().min(1).max(120),
});
export type TechnicalDocument = z.infer<typeof technicalDocumentSchema>;

const technicalBaseSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(240),
  originKind: technicalOriginSchema,
  originLabel: nullableText(500),
  installedByUs: z.boolean(),
  sourceQuoteId: z.string().uuid().nullable().default(null),
  sourceQuoteLineId: z.string().uuid().nullable().default(null),
  documents: z.array(technicalDocumentSchema).max(100).optional(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const beItemSchema = technicalBaseSchema.extend({
  status: beItemStatusSchema,
});

export const workshopItemSchema = technicalBaseSchema.extend({
  sourceBeItemId: z.string().uuid().nullable(),
  status: workshopItemStatusSchema,
});

export const installItemSchema = z.object({
  id: z.string().uuid(),
  sourceBeItemId: z.string().uuid().nullable(),
  sourceWorkshopItemId: z.string().uuid().nullable(),
  name: z.string().trim().min(1).max(240),
  originKind: technicalOriginSchema,
  originLabel: nullableText(500),
  sourceQuoteId: z.string().uuid().nullable().default(null),
  sourceQuoteLineId: z.string().uuid().nullable().default(null),
  status: installItemStatusSchema,
  note: nullableText(2000),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const quoteLineProgressItemSchema = z.object({
  quoteId: z.string().uuid(),
  quoteLineId: z.string().uuid(),
  status: quoteLineProgressStatusSchema,
  updatedAt: isoDateTimeSchema,
  updatedByName: z.string().trim().min(1).max(120),
});

export const chantierOperationalSchema = z
  .object({
    spaces: operationalSpaceStatesSchema,
    beItems: z.array(beItemSchema).default([]),
    workshopItems: z.array(workshopItemSchema).default([]),
    installItems: z.array(installItemSchema).default([]),
    quoteLineProgress: z.array(quoteLineProgressItemSchema).default([]),
  })
  .default({
    spaces: defaultOperationalSpaceStates,
    beItems: [],
    workshopItems: [],
    installItems: [],
    quoteLineProgress: [],
  });

export const chantierHistoryEventSchema = z.object({
  id: z.string().uuid(),
  type: z.enum([
    "LAUNCHED",
    "DETAILS_UPDATED",
    "PLANNED_HOURS_UPDATED",
    "OPERATIONAL_ITEM_CREATED",
    "OPERATIONAL_STATUS_UPDATED",
    "OPERATIONAL_SPACE_STATE_UPDATED",
    "MARKED_DONE",
    "CANCELLED",
    "REACTIVATED",
    "ARCHIVED",
    "UNARCHIVED",
    "TEST_MARKER_UPDATED",
    "EXTERNAL_QUOTE_LINKED",
    "EXTERNAL_QUOTE_UNLINKED",
    "EXTERNAL_QUOTE_ACCEPTED",
  ]),
  at: isoDateTimeSchema,
  actorName: z.string().trim().min(1).max(120),
  summary: z.string().trim().min(1).max(1500),
});

export const chantierRecordSchema = z.object({
  id: z.string().uuid(),
  sourceCommercialCaseId: z.string().uuid().nullable(),
  clientId: z.string().uuid().optional(),
  sourceEntryId: z.string().uuid().nullable(),
  initialRetainedQuoteIds: z.array(z.string().uuid()).max(1000).default([]),
  // Consultative references only. Never include these in contractual or production totals.
  externalQuoteRefs: z
    .array(z.object({ quoteId: z.string().uuid(), commercialCaseId: z.string().uuid() }))
    .max(MAX_EXTERNAL_QUOTE_REFERENCES)
    .optional(),
  number: nullableText(80),
  reference: nullableText(160),
  name: z.string().trim().min(1).max(240),
  clientName: nullableText(240),
  companyName: nullableText(240),
  siteLabel: nullableText(240),
  contactName: nullableText(160),
  contactPhone: nullableText(80),
  contactEmail: nullableText(240),
  description: nullableText(4000),
  nextAction: nullableText(2000),
  status: chantierStatusSchema,
  isTest: z.boolean().optional(),
  plannedInstallDate: dateOnlySchema.nullable(),
  launchYear: z.number().int().min(2020).max(2100),
  launchDocuments: z.object({
    quote: launchDocumentStateSchema,
    signedQuote: launchDocumentStateSchema,
    costing: launchDocumentStateSchema,
  }),
  signedQuoteReminder: z.boolean(),
  plannedHours: chantierHoursSchema,
  actualHours: chantierHoursSchema,
  operational: chantierOperationalSchema,
  launchedAt: isoDateTimeSchema,
  launchedByName: z.string().trim().min(1).max(120),
  completedAt: isoDateTimeSchema.nullable(),
  archivedAt: isoDateTimeSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
  updatedByName: z.string().trim().min(1).max(120),
  history: z.array(chantierHistoryEventSchema),
});

export const chantiersPayloadSchema = z.object({
  schemaVersion: z.literal(1),
  chantiers: z.array(chantierRecordSchema),
});

export type ChantierStatus = z.infer<typeof chantierStatusSchema>;
export type ChantierHours = z.infer<typeof chantierHoursSchema>;
export type TechnicalOrigin = z.infer<typeof technicalOriginSchema>;
export type BeItemStatus = z.infer<typeof beItemStatusSchema>;
export type WorkshopItemStatus = z.infer<typeof workshopItemStatusSchema>;
export type InstallItemStatus = z.infer<typeof installItemStatusSchema>;
export type QuoteLineProgressStatus = z.infer<typeof quoteLineProgressStatusSchema>;
export type OperationalSpaceId = z.infer<typeof operationalSpaceIdSchema>;
export type OperationalSpaceState = z.infer<typeof operationalSpaceStateSchema>;
export type BeItem = z.infer<typeof beItemSchema>;
export type WorkshopItem = z.infer<typeof workshopItemSchema>;
export type InstallItem = z.infer<typeof installItemSchema>;
export type QuoteLineProgressItem = z.infer<typeof quoteLineProgressItemSchema>;
export type ChantierOperational = z.infer<typeof chantierOperationalSchema>;
export type ChantierHistoryEvent = z.infer<typeof chantierHistoryEventSchema>;
export type ChantierRecord = z.infer<typeof chantierRecordSchema>;
export type ChantiersPayload = z.infer<typeof chantiersPayloadSchema>;

export const CHANTIER_STATUS_LABELS: Record<ChantierStatus, string> = {
  ACTIVE: "Actif",
  DONE: "Terminé",
  CANCELLED: "Annulé",
  ARCHIVED: "Archivé",
};

export const BE_STATUS_LABELS: Record<BeItemStatus, string> = {
  TODO: "À faire",
  DRAW: "À dessiner",
  VALIDATION: "En validation",
  VALIDATED: "Validé",
};

export const WORKSHOP_STATUS_LABELS: Record<WorkshopItemStatus, string> = {
  PREPARE: "À préparer",
  READY: "Prêt à fabriquer",
  IN_PROGRESS: "En fabrication",
  DONE: "Terminé",
};

export const INSTALL_STATUS_LABELS: Record<InstallItemStatus, string> = {
  TODO: "À faire",
  IN_PROGRESS: "En cours",
  DONE: "Terminé",
};

export const CHANTIER_OPERATIONAL_SPACES = [
  { id: "admin", label: "Admin" },
  { id: "be", label: "BE" },
  { id: "workshop", label: "Atelier" },
  { id: "install", label: "Pose" },
  { id: "meeting", label: "Réunion de chantier" },
  { id: "mail", label: "Mail" },
  { id: "reception", label: "Réception" },
] as const;

export function createInitialChantiersPayload(): ChantiersPayload {
  return { schemaVersion: 1, chantiers: [] };
}

export function parseChantiersPayload(value: unknown): ChantiersPayload {
  if (value == null) return createInitialChantiersPayload();
  const payload = chantiersPayloadSchema.parse(value);

  const byYear = new Map<number, ChantierRecord[]>();
  for (const chantier of payload.chantiers) {
    const group = byYear.get(chantier.launchYear) ?? [];
    group.push(chantier);
    byYear.set(chantier.launchYear, group);
    if (!chantier.reference) chantier.reference = chantier.name;
  }

  for (const [year, chantiers] of byYear) {
    const used = new Set(
      chantiers
        .map((chantier) => chantier.number)
        .filter((number): number is string => Boolean(number))
        .map((number) => Number(number.split("-").at(-1)))
        .filter((number) => Number.isInteger(number) && number > 0),
    );
    let next = 1;
    for (const chantier of [...chantiers].sort((left, right) =>
      left.launchedAt.localeCompare(right.launchedAt),
    )) {
      if (chantier.number) continue;
      while (used.has(next)) next += 1;
      chantier.number = `${year}-${String(next).padStart(3, "0")}`;
      used.add(next);
      next += 1;
    }
  }

  return payload;
}

export function chantierRemainingHours(item: ChantierRecord): ChantierHours {
  return {
    be: item.plannedHours.be - item.actualHours.be,
    workshop: item.plannedHours.workshop - item.actualHours.workshop,
    install: item.plannedHours.install - item.actualHours.install,
  };
}

export function findChantierByCommercialCase(
  payload: ChantiersPayload,
  commercialCaseId: string,
): ChantierRecord | undefined {
  return payload.chantiers.find((item) => item.sourceCommercialCaseId === commercialCaseId);
}
