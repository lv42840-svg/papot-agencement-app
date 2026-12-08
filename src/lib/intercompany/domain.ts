import { z } from "zod";
import { hourlyAmountCents, MAX_HOURS_HUNDREDTHS, MAX_HOURLY_RATE_CENTS } from "./hourly";

export const entitySchema = z.enum(["CONCEPT", "LIBERAL"]);
export type Entity = z.infer<typeof entitySchema>;
const idSchema = z.string().uuid();
const dateTime = z.string().datetime({ offset: true });
const text = (max: number) => z.string().trim().min(1).max(max);
const projectId = text(160);
const kind = z.enum(["ADVANCE", "SETTLEMENT"]);
const amount = z.number().int().safe().min(1).max(10_000_000_00);
const date = z.string().date();
const actionFields = { id: idSchema, expectedUpdatedAt: dateTime };
const hoursHundredths = z.number().int().min(1).max(MAX_HOURS_HUNDREDTHS);
export const hourlyRateCentsSchema = z.number().int().min(1).max(MAX_HOURLY_RATE_CENTS);
export const hourlyRateUpdateSchema = z
  .object({ action: z.literal("SET_HOURLY_RATE"), hourlyRateCents: hourlyRateCentsSchema })
  .strict();
const work = z.object({ hoursHundredths, hourlyRateCents: hourlyRateCentsSchema }).strict();

export const intercompanyCommandSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("CREATE_HOURS"),
      id: idSchema,
      date,
      payer: entitySchema,
      hoursHundredths,
      expectedRateCents: hourlyRateCentsSchema,
      label: text(300),
      reference: z.string().trim().max(500).optional(),
      projectId: projectId.nullable().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("CREATE"),
      id: idSchema,
      date,
      kind,
      payer: entitySchema,
      amountCents: amount,
      label: text(300),
      reference: z.string().trim().max(500).optional(),
      projectId: projectId.nullable().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("CONFIRM"),
      ...actionFields,
      projectId: projectId.nullable().optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("REJECT"),
      ...actionFields,
      note: text(500),
    })
    .strict(),
  z.object({ action: z.literal("CANCEL"), ...actionFields }).strict(),
  z
    .object({
      action: z.literal("SET_PROJECT"),
      ...actionFields,
      projectId: projectId.nullable(),
    })
    .strict(),
]);

export const intercompanyProjectSchema = z.object({ id: projectId, label: text(500) }).strict();
export type ProjectRef = z.infer<typeof intercompanyProjectSchema>;
export const intercompanyActorSchema = z.object({ entity: entitySchema, name: text(160) }).strict();
export type Actor = z.infer<typeof intercompanyActorSchema>;
export type Command = z.infer<typeof intercompanyCommandSchema>;

const projectHistory = z
  .object({
    entity: entitySchema,
    oldProject: intercompanyProjectSchema.nullable(),
    newProject: intercompanyProjectSchema.nullable(),
    actorName: text(160),
    at: dateTime,
  })
  .strict();

const entrySchema = z.object({
  id: idSchema,
  date,
  kind,
  payer: entitySchema,
  amountCents: amount,
  label: text(300),
  reference: z.string().max(500),
  createdByEntity: entitySchema,
  createdBy: text(160),
  createdAt: dateTime,
  status: z.enum(["PENDING", "CONFIRMED", "REJECTED", "CANCELLED"]),
  conceptProject: intercompanyProjectSchema.nullable(),
  liberalProject: intercompanyProjectSchema.nullable(),
  decisionNote: z.string().max(500).nullable(),
  decidedBy: text(160).nullable(),
  decidedAt: dateTime.nullable(),
  updatedAt: dateTime,
  projectHistory: z.array(projectHistory),
  work: work.optional(),
});
export type IntercompanyEntry = z.infer<typeof entrySchema>;
const storedEntries = z.array(entrySchema);

export function parseIntercompanyEntries(value: unknown): IntercompanyEntry[] {
  return storedEntries.parse(value ?? []);
}

function signedAmount(entry: IntercompanyEntry): number {
  // Any advance on behalf of the other entity or any settlement paid creates
  // a positive movement on the payer's side. Positive net = Libéral owes Concept.
  return entry.payer === "CONCEPT" ? entry.amountCents : -entry.amountCents;
}

export function intercompanySnapshot(entries: IntercompanyEntry[]) {
  let confirmedBalanceCents = 0;
  let pendingBalanceCents = 0;
  for (const entry of entries) {
    if (entry.status === "CONFIRMED") confirmedBalanceCents += signedAmount(entry);
    if (entry.status === "PENDING") pendingBalanceCents += signedAmount(entry);
  }
  if (![confirmedBalanceCents, pendingBalanceCents].every(Number.isSafeInteger)) {
    throw new Error("INTERCOMPANY_UNAVAILABLE");
  }
  return {
    entries: [...entries].sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.createdAt.localeCompare(a.createdAt) ||
        a.id.localeCompare(b.id),
    ),
    confirmedBalanceCents,
    pendingBalanceCents,
  };
}

export function applyIntercompanyCommand(
  entries: IntercompanyEntry[],
  command: Command,
  actor: Actor,
  project: ProjectRef | null | undefined,
  now = new Date(),
  hourlyRateCents: number | null = null,
): IntercompanyEntry[] {
  const projectKey = actor.entity === "CONCEPT" ? "conceptProject" : "liberalProject";
  const existing = entries.find((entry) => entry.id === command.id);
  if (command.action === "CREATE" || command.action === "CREATE_HOURS") {
    const isHours = command.action === "CREATE_HOURS";
    const details = isHours
      ? { hoursHundredths: command.hoursHundredths, hourlyRateCents: command.expectedRateCents }
      : undefined;
    const entryKind = isHours ? "ADVANCE" : command.kind;
    const amountCents = isHours
      ? hourlyAmountCents(command.hoursHundredths, command.expectedRateCents)
      : command.amountCents;
    if (existing) {
      if (
        existing.createdByEntity !== actor.entity ||
        existing.createdBy !== actor.name ||
        existing.date !== command.date ||
        existing.kind !== entryKind ||
        existing.work?.hoursHundredths !== details?.hoursHundredths ||
        existing.work?.hourlyRateCents !== details?.hourlyRateCents ||
        existing.payer !== command.payer ||
        existing.amountCents !== amountCents ||
        existing.label !== command.label ||
        existing.reference !== (command.reference ?? "")
      )
        throw new Error("INTERCOMPANY_CONFLICT");
      // A repeated submit of the same request never overwrites later decisions or tags.
      return entries;
    }
    if (isHours && (hourlyRateCents === null || hourlyRateCents !== command.expectedRateCents))
      throw new Error("INTERCOMPANY_RATE_CHANGED");
    if (!amount.safeParse(amountCents).success) throw new Error("INTERCOMPANY_INVALID");
    const at = now.toISOString();
    return [
      ...entries,
      {
        id: command.id,
        date: command.date,
        kind: entryKind,
        payer: command.payer,
        amountCents,
        ...(details ? { work: details } : {}),
        label: command.label,
        reference: command.reference ?? "",
        createdByEntity: actor.entity,
        createdBy: actor.name,
        createdAt: at,
        updatedAt: at,
        status: "PENDING",
        conceptProject: null,
        liberalProject: null,
        [projectKey]: project ?? null,
        decisionNote: null,
        decidedBy: null,
        decidedAt: null,
        projectHistory: [],
      },
    ];
  }

  if (!existing) throw new Error("INTERCOMPANY_NOT_FOUND");
  if (command.expectedUpdatedAt !== existing.updatedAt) throw new Error("INTERCOMPANY_CONFLICT");
  if (command.action === "SET_PROJECT") {
    if (!["PENDING", "CONFIRMED"].includes(existing.status))
      throw new Error("INTERCOMPANY_CONFLICT");
  } else {
    if (existing.status !== "PENDING") throw new Error("INTERCOMPANY_CONFLICT");
    const isOrigin = existing.createdByEntity === actor.entity;
    if ((command.action === "CANCEL") !== isOrigin) throw new Error("INTERCOMPANY_FORBIDDEN");
  }

  const at = new Date(Math.max(now.getTime(), Date.parse(existing.updatedAt) + 1)).toISOString();
  const next = { ...existing, updatedAt: at };
  if (command.action !== "SET_PROJECT") {
    next.status =
      command.action === "CONFIRM"
        ? "CONFIRMED"
        : command.action === "REJECT"
          ? "REJECTED"
          : "CANCELLED";
    next.decidedBy = actor.name;
    next.decidedAt = at;
    next.decisionNote = command.action === "REJECT" ? command.note : null;
  }
  if (project !== undefined) {
    const oldProject = existing[projectKey];
    if (oldProject?.id !== project?.id || oldProject?.label !== project?.label) {
      next[projectKey] = project;
      next.projectHistory = [
        ...existing.projectHistory,
        { entity: actor.entity, oldProject, newProject: project, actorName: actor.name, at },
      ];
    } else if (command.action === "SET_PROJECT") {
      return entries;
    }
  }
  return entries.map((entry) => (entry.id === next.id ? next : entry));
}
