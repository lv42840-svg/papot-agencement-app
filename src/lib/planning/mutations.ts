import { z } from "zod";
import { DEFAULT_WEEKLY_SCHEDULE, isoWeekDates, scheduleHoursForDate } from "./capacity";
import { assertCombinedPersonWeekLimit } from "./actual-hours";
import { isoWeekKey } from "./time-markers";
import {
  planningCellMarkKey,
  planningCellMarkSchema,
  planningCellTargetSchema,
} from "./cell-marks";
import {
  actualHoursKey,
  allocationKey,
  parsePlanningPayload,
  provisionalAllocationKey,
  planningAbsenceTypeSchema,
  planningActivitySchema,
  plannedOverheadHoursSchema,
  type PlanningPayload,
} from "./domain";

const weekSchema = z.string().regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/, "PLANNING_WEEK_INVALID");

const weekdayHoursMutationSchema = z.object({
  monday: z.number().finite().nonnegative().max(24),
  tuesday: z.number().finite().nonnegative().max(24),
  wednesday: z.number().finite().nonnegative().max(24),
  thursday: z.number().finite().nonnegative().max(24),
  friday: z.number().finite().nonnegative().max(24),
  saturday: z.number().finite().nonnegative().max(24),
  sunday: z.number().finite().nonnegative().max(24),
});

export const planningMutationSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("setCellMark"),
    target: planningCellTargetSchema,
    mark: planningCellMarkSchema,
  }),
  z.object({
    action: z.literal("setPlannedOverheadHours"),
    week: weekSchema,
    hours: plannedOverheadHoursSchema,
  }),
  z.object({
    action: z.literal("setMacroHours"),
    chantierId: z.string().uuid(),
    activity: planningActivitySchema,
    week: weekSchema,
    hours: z.number().finite().nonnegative().max(10_000),
  }),
  z.object({
    action: z.literal("setHoursBatch"),
    updates: z
      .array(
        z.object({
          kind: z.enum(["firm", "provisional"]),
          id: z.string().uuid(),
          activity: planningActivitySchema,
          week: weekSchema,
          hours: z.number().finite().nonnegative().max(10_000),
        }),
      )
      .min(1)
      .max(200),
  }),
  z.object({
    action: z.literal("setActualHours"),
    chantierId: z.string().uuid(),
    userId: z.string().uuid(),
    activity: planningActivitySchema,
    week: weekSchema,
    hours: z.number().finite().nonnegative().max(168),
  }),
  z.object({
    action: z.literal("setChantierOrder"),
    orderedChantierIds: z.array(z.string().uuid()).max(1000),
  }),
  z.object({
    action: z.literal("setProvisionHours"),
    caseId: z.string().uuid(),
    activity: planningActivitySchema,
    week: weekSchema,
    hours: z.number().finite().nonnegative().max(10_000),
  }),
  z.object({
    action: z.literal("setPotentialOrder"),
    orderedCaseIds: z.array(z.string().uuid()).max(1000),
  }),
  z.object({
    action: z.literal("saveStaff"),
    id: z.string().uuid().optional(),
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
  }),
  z.object({
    action: z.literal("linkStaffAccount"),
    id: z.string().uuid(),
    linkedUserId: z.string().uuid().nullable(),
  }),
  z.object({
    action: z.literal("setPersonHidden"),
    id: z.string().uuid(),
    hidden: z.boolean(),
  }),
  z.object({
    action: z.literal("setStaffEndDate"),
    id: z.string().uuid(),
    endDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
  }),
  z.object({ action: z.literal("deactivateStaff"), id: z.string().uuid() }),
  z.object({ action: z.literal("reactivateStaff"), id: z.string().uuid() }),
  z.object({ action: z.literal("deleteStaff"), id: z.string().uuid() }),
  z.object({
    action: z.literal("setPersonCapacity"),
    userId: z.string().uuid(),
    countsInMacroCapacity: z.boolean(),
    weeklySchedule: weekdayHoursMutationSchema,
  }),
  z.object({
    action: z.literal("setAbsence"),
    id: z.string().uuid().optional(),
    userId: z.string().uuid(),
    type: planningAbsenceTypeSchema,
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "PLANNING_ABSENCE_DATE_INVALID"),
    hours: z.number().finite().positive().max(24),
  }),
  z.object({
    action: z.literal("setAbsenceRange"),
    userId: z.string().uuid(),
    type: planningAbsenceTypeSchema,
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    action: z.literal("setFullWeekAbsence"),
    userId: z.string().uuid(),
    type: planningAbsenceTypeSchema,
    week: weekSchema,
  }),
  z.object({
    action: z.literal("deleteAbsence"),
    absenceId: z.string().uuid(),
  }),
  z.object({
    action: z.literal("deleteAbsenceBatch"),
    absenceIds: z.array(z.string().uuid()).min(1).max(7),
  }),
]);

export const planningMacroMutationSchema = planningMutationSchema.options[0];
export type PlanningMutation = z.infer<typeof planningMutationSchema>;
export type PlanningMacroMutation = Extract<PlanningMutation, { action: "setMacroHours" }>;
export type PlanningHoursBatchMutation = Extract<PlanningMutation, { action: "setHoursBatch" }>;
export type PlanningActualHoursMutation = Extract<PlanningMutation, { action: "setActualHours" }>;
export type PlanningChantierOrderMutation = Extract<
  PlanningMutation,
  { action: "setChantierOrder" }
>;
export type PlanningProvisionalMutation = Extract<
  PlanningMutation,
  { action: "setProvisionHours" }
>;
export type PlanningPotentialOrderMutation = Extract<
  PlanningMutation,
  { action: "setPotentialOrder" }
>;
export type PlanningPersonCapacityMutation = Extract<
  PlanningMutation,
  { action: "setPersonCapacity" }
>;
export type PlanningAbsenceMutation = Extract<PlanningMutation, { action: "setAbsence" }>;
export type PlanningAbsenceRangeMutation = Extract<PlanningMutation, { action: "setAbsenceRange" }>;
export type PlanningFullWeekAbsenceMutation = Extract<
  PlanningMutation,
  { action: "setFullWeekAbsence" }
>;
export type PlanningDeleteAbsenceMutation = Extract<PlanningMutation, { action: "deleteAbsence" }>;
export type PlanningDeleteAbsenceBatchMutation = Extract<
  PlanningMutation,
  { action: "deleteAbsenceBatch" }
>;

export function applyPlanningMacroMutation(
  source: PlanningPayload,
  input: PlanningMacroMutation,
  activeChantierIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeChantierIds.has(input.chantierId)) {
    throw new Error("PLANNING_CHANTIER_NOT_ACTIVE");
  }

  const payload = structuredClone(parsePlanningPayload(source));
  const key = allocationKey(input.chantierId, input.activity, input.week);
  const index = payload.macroAllocations.findIndex(
    (allocation) =>
      allocationKey(allocation.chantierId, allocation.activity, allocation.week) === key,
  );

  if (input.hours === 0) {
    if (index >= 0) payload.macroAllocations.splice(index, 1);
    return parsePlanningPayload(payload);
  }

  const next = {
    chantierId: input.chantierId,
    activity: input.activity,
    week: input.week,
    hours: input.hours,
  };

  if (index >= 0) payload.macroAllocations[index] = next;
  else payload.macroAllocations.push(next);

  return parsePlanningPayload(payload);
}

export function applyPlanningHoursBatchMutation(
  source: PlanningPayload,
  input: PlanningHoursBatchMutation,
  activeChantierIds: ReadonlySet<string>,
  activeCommercialCaseIds: ReadonlySet<string>,
): PlanningPayload {
  // Check every cell before changing anything. The repository commits this payload atomically.
  const seen = new Set<string>();
  for (const update of input.updates) {
    const key = [update.kind, update.id, update.activity, update.week].join(":");
    if (seen.has(key)) throw new Error("PLANNING_BATCH_DUPLICATE_INVALID");
    seen.add(key);
    if (update.kind === "firm" && !activeChantierIds.has(update.id)) {
      throw new Error("PLANNING_CHANTIER_NOT_ACTIVE");
    }
    if (update.kind === "provisional" && !activeCommercialCaseIds.has(update.id)) {
      throw new Error("PLANNING_COMMERCIAL_CASE_NOT_ACTIVE");
    }
  }

  const payload = structuredClone(parsePlanningPayload(source));
  const firm = new Map<string, PlanningPayload["macroAllocations"][number]>(
    payload.macroAllocations.map((item) => [
      allocationKey(item.chantierId, item.activity, item.week),
      item,
    ]),
  );
  const provisional = new Map<string, PlanningPayload["provisionalAllocations"][number]>(
    payload.provisionalAllocations.map((item) => [
      provisionalAllocationKey(item.caseId, item.activity, item.week),
      item,
    ]),
  );

  for (const update of input.updates) {
    if (update.kind === "firm") {
      const key = allocationKey(update.id, update.activity, update.week);
      if (update.hours === 0) firm.delete(key);
      else
        firm.set(key, {
          chantierId: update.id,
          activity: update.activity,
          week: update.week,
          hours: update.hours,
        });
    } else {
      const key = provisionalAllocationKey(update.id, update.activity, update.week);
      if (update.hours === 0) provisional.delete(key);
      else {
        provisional.set(key, {
          caseId: update.id,
          activity: update.activity,
          week: update.week,
          hours: update.hours,
        });
        if (!payload.provisionalOrder.includes(update.id)) {
          payload.provisionalOrder.unshift(update.id);
        }
      }
    }
  }

  payload.macroAllocations = [...firm.values()];
  payload.provisionalAllocations = [...provisional.values()];
  return parsePlanningPayload(payload);
}

export function applyPlanningActualHoursMutation(
  source: PlanningPayload,
  input: PlanningActualHoursMutation,
  activeChantierIds: ReadonlySet<string>,
  activeUserIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeChantierIds.has(input.chantierId)) {
    throw new Error("PLANNING_CHANTIER_NOT_ACTIVE");
  }
  if (!activeUserIds.has(input.userId)) {
    throw new Error("PLANNING_USER_NOT_ACTIVE");
  }

  const payload = structuredClone(parsePlanningPayload(source));
  const key = actualHoursKey(input.chantierId, input.userId, input.activity, input.week);
  const index = payload.actualHours.findIndex(
    (entry) => actualHoursKey(entry.chantierId, entry.userId, entry.activity, entry.week) === key,
  );

  if (input.hours === 0) {
    if (index >= 0) payload.actualHours.splice(index, 1);
    return parsePlanningPayload(payload);
  }

  const next = {
    chantierId: input.chantierId,
    userId: input.userId,
    activity: input.activity,
    week: input.week,
    hours: input.hours,
  };

  if (index >= 0) payload.actualHours[index] = next;
  else payload.actualHours.push(next);
  assertCombinedPersonWeekLimit(payload, input.userId, input.week);

  return parsePlanningPayload(payload);
}

export function applyPlanningChantierOrderMutation(
  source: PlanningPayload,
  input: PlanningChantierOrderMutation,
  activeChantierIds: ReadonlySet<string>,
): PlanningPayload {
  if (new Set(input.orderedChantierIds).size !== input.orderedChantierIds.length) {
    throw new Error("PLANNING_CHANTIER_ORDER_DUPLICATE");
  }
  if (
    input.orderedChantierIds.length !== activeChantierIds.size ||
    input.orderedChantierIds.some((chantierId) => !activeChantierIds.has(chantierId))
  ) {
    throw new Error("PLANNING_CHANTIER_ORDER_INVALID");
  }

  const payload = structuredClone(parsePlanningPayload(source));
  payload.chantierOrder = [...input.orderedChantierIds];
  return parsePlanningPayload(payload);
}

export function applyPlanningProvisionalMutation(
  source: PlanningPayload,
  input: PlanningProvisionalMutation,
  activeCommercialCaseIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeCommercialCaseIds.has(input.caseId)) {
    throw new Error("PLANNING_COMMERCIAL_CASE_NOT_ACTIVE");
  }

  const payload = structuredClone(parsePlanningPayload(source));
  const key = provisionalAllocationKey(input.caseId, input.activity, input.week);
  const index = payload.provisionalAllocations.findIndex(
    (allocation) =>
      provisionalAllocationKey(allocation.caseId, allocation.activity, allocation.week) === key,
  );

  if (input.hours === 0) {
    if (index >= 0) payload.provisionalAllocations.splice(index, 1);
    return parsePlanningPayload(payload);
  }

  const next = {
    caseId: input.caseId,
    activity: input.activity,
    week: input.week,
    hours: input.hours,
  };

  if (index >= 0) payload.provisionalAllocations[index] = next;
  else payload.provisionalAllocations.push(next);

  if (!payload.provisionalOrder.includes(input.caseId)) {
    payload.provisionalOrder = [
      input.caseId,
      ...payload.provisionalOrder.filter((candidate) => candidate !== input.caseId),
    ];
  }

  return parsePlanningPayload(payload);
}

export function applyPlanningPotentialOrderMutation(
  source: PlanningPayload,
  input: PlanningPotentialOrderMutation,
  activePotentialCaseIds: ReadonlySet<string>,
): PlanningPayload {
  if (new Set(input.orderedCaseIds).size !== input.orderedCaseIds.length) {
    throw new Error("PLANNING_POTENTIAL_ORDER_DUPLICATE");
  }
  if (
    input.orderedCaseIds.length !== activePotentialCaseIds.size ||
    input.orderedCaseIds.some((caseId) => !activePotentialCaseIds.has(caseId))
  ) {
    throw new Error("PLANNING_POTENTIAL_ORDER_INVALID");
  }

  const payload = structuredClone(parsePlanningPayload(source));
  payload.provisionalOrder = [...input.orderedCaseIds];
  return parsePlanningPayload(payload);
}

export function convertPlanningProvisionToFirm(
  source: PlanningPayload,
  commercialCaseId: string,
  chantierId: string,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  const matching = payload.provisionalAllocations.filter(
    (allocation) => allocation.caseId === commercialCaseId,
  );

  for (const allocation of matching) {
    const key = allocationKey(chantierId, allocation.activity, allocation.week);
    const existingIndex = payload.macroAllocations.findIndex(
      (candidate) =>
        allocationKey(candidate.chantierId, candidate.activity, candidate.week) === key,
    );
    const firmAllocation = {
      chantierId,
      activity: allocation.activity,
      week: allocation.week,
      hours: allocation.hours,
    };

    if (existingIndex >= 0) payload.macroAllocations[existingIndex] = firmAllocation;
    else payload.macroAllocations.push(firmAllocation);
  }

  payload.provisionalAllocations = payload.provisionalAllocations.filter(
    (allocation) => allocation.caseId !== commercialCaseId,
  );
  payload.provisionalOrder = payload.provisionalOrder.filter(
    (candidate) => candidate !== commercialCaseId,
  );
  payload.chantierOrder = [
    chantierId,
    ...payload.chantierOrder.filter((candidate) => candidate !== chantierId),
  ];

  return parsePlanningPayload(payload);
}

export function clearPlanningProvisionForCommercialCase(
  source: PlanningPayload,
  commercialCaseId: string,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  payload.provisionalAllocations = payload.provisionalAllocations.filter(
    (allocation) => allocation.caseId !== commercialCaseId,
  );
  payload.provisionalOrder = payload.provisionalOrder.filter(
    (candidate) => candidate !== commercialCaseId,
  );
  return parsePlanningPayload(payload);
}

export function syncPlanningPotentialOrderForCommercialCase(
  source: PlanningPayload,
  commercialCaseId: string,
  hasProvisionReference: boolean,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  const isKnown = payload.provisionalOrder.includes(commercialCaseId);
  const hasWeeklyAllocation = payload.provisionalAllocations.some(
    (allocation) => allocation.caseId === commercialCaseId,
  );

  if (hasProvisionReference) {
    if (!isKnown) {
      payload.provisionalOrder = [
        commercialCaseId,
        ...payload.provisionalOrder.filter((candidate) => candidate !== commercialCaseId),
      ];
    }
  } else if (!hasWeeklyAllocation) {
    payload.provisionalOrder = payload.provisionalOrder.filter(
      (candidate) => candidate !== commercialCaseId,
    );
  }

  return parsePlanningPayload(payload);
}

export function removeFirmPlanningForChantier(
  source: PlanningPayload,
  chantierId: string,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  payload.macroAllocations = payload.macroAllocations.filter(
    (allocation) => allocation.chantierId !== chantierId,
  );
  payload.chantierOrder = payload.chantierOrder.filter((candidate) => candidate !== chantierId);
  return parsePlanningPayload(payload);
}

export function restoreFirmPlanningOrderForChantier(
  source: PlanningPayload,
  chantierId: string,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  payload.macroAllocations = payload.macroAllocations.filter(
    (allocation) => allocation.chantierId !== chantierId,
  );
  payload.chantierOrder = [
    chantierId,
    ...payload.chantierOrder.filter((candidate) => candidate !== chantierId),
  ];
  return parsePlanningPayload(payload);
}

export function applyPlanningPersonCapacityMutation(
  source: PlanningPayload,
  input: PlanningPersonCapacityMutation,
  activeUserIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeUserIds.has(input.userId)) throw new Error("PLANNING_USER_NOT_ACTIVE");

  const payload = structuredClone(parsePlanningPayload(source));
  const index = payload.peopleCapacity.findIndex((person) => person.userId === input.userId);
  const next = {
    userId: input.userId,
    countsInMacroCapacity: input.countsInMacroCapacity,
    weeklySchedule: input.weeklySchedule ?? DEFAULT_WEEKLY_SCHEDULE,
  };

  if (index >= 0) payload.peopleCapacity[index] = next;
  else payload.peopleCapacity.push(next);

  return parsePlanningPayload(payload);
}

function effectiveSchedule(payload: PlanningPayload, userId: string) {
  return (
    payload.peopleCapacity.find((person) => person.userId === userId)?.weeklySchedule ??
    DEFAULT_WEEKLY_SCHEDULE
  );
}

export function applyPlanningAbsenceMutation(
  source: PlanningPayload,
  input: PlanningAbsenceMutation,
  activeUserIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeUserIds.has(input.userId)) throw new Error("PLANNING_USER_NOT_ACTIVE");

  const payload = structuredClone(parsePlanningPayload(source));
  const sameDateIndex = payload.absences.findIndex(
    (absence) => absence.userId === input.userId && absence.date === input.date,
  );
  const byIdIndex = input.id
    ? payload.absences.findIndex((absence) => absence.id === input.id)
    : -1;
  const index = byIdIndex >= 0 ? byIdIndex : sameDateIndex;
  // Editing a day in a generated week breaks that original group into
  // individual dates. No remaining day is mislabeled as a whole week.
  const oldGroup = index >= 0 ? payload.absences[index].weekGroupId : undefined;
  if (oldGroup) {
    payload.absences = payload.absences.map((absence) =>
      absence.weekGroupId === oldGroup ? { ...absence, weekGroupId: undefined } : absence,
    );
  }
  const next = {
    id: index >= 0 ? payload.absences[index].id : crypto.randomUUID(),
    userId: input.userId,
    type: input.type,
    date: input.date,
    hours: input.hours,
  };

  if (index >= 0) payload.absences[index] = next;
  else payload.absences.push(next);

  return parsePlanningPayload(payload);
}

/** Enregistre une plage calendaire incluse, sans doublon ni heures de jours fériés. */
export function applyPlanningAbsenceRangeMutation(
  source: PlanningPayload,
  input: PlanningAbsenceRangeMutation,
  activeUserIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeUserIds.has(input.userId)) throw new Error("PLANNING_USER_NOT_ACTIVE");
  const date = (value: string) => {
    const parsed = new Date(value + "T12:00:00Z");
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value)
      throw new Error("PLANNING_ABSENCE_DATE_INVALID");
    return parsed;
  };
  const start = date(input.startDate);
  const end = date(input.endDate);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (days < 1 || days > 366) throw new Error("PLANNING_ABSENCE_RANGE_INVALID");
  const payload = structuredClone(parsePlanningPayload(source));
  const schedule = effectiveSchedule(payload, input.userId);
  const affectedDates = new Set<string>();
  const replacement = [];
  const existing = new Map(
    payload.absences.filter((row) => row.userId === input.userId).map((row) => [row.date, row]),
  );
  for (let index = 0; index < days; index += 1) {
    const day = new Date(start);
    day.setUTCDate(start.getUTCDate() + index);
    const dayId = day.toISOString().slice(0, 10);
    affectedDates.add(dayId);
    const hours = scheduleHoursForDate(schedule, day);
    if (hours > 0)
      replacement.push({
        id: existing.get(dayId)?.id ?? crypto.randomUUID(),
        userId: input.userId,
        type: input.type,
        date: dayId,
        hours,
      });
  }
  const touchedGroups = new Set(
    payload.absences
      .filter((row) => row.userId === input.userId && affectedDates.has(row.date))
      .map((row) => row.weekGroupId)
      .filter((value): value is string => !!value),
  );
  payload.absences = [
    ...payload.absences
      .filter((row) => row.userId !== input.userId || !affectedDates.has(row.date))
      .map((row) =>
        row.weekGroupId && touchedGroups.has(row.weekGroupId)
          ? { ...row, weekGroupId: undefined }
          : row,
      ),
    ...replacement,
  ];
  return parsePlanningPayload(payload);
}

export function applyPlanningFullWeekAbsenceMutation(
  source: PlanningPayload,
  input: PlanningFullWeekAbsenceMutation,
  activeUserIds: ReadonlySet<string>,
): PlanningPayload {
  if (!activeUserIds.has(input.userId)) throw new Error("PLANNING_USER_NOT_ACTIVE");

  const payload = structuredClone(parsePlanningPayload(source));
  const schedule = effectiveSchedule(payload, input.userId);
  const weekDates = isoWeekDates(input.week);
  const weekDateIds = new Set(weekDates.map((date) => date.toISOString().slice(0, 10)));

  payload.absences = payload.absences.filter(
    (absence) => absence.userId !== input.userId || !weekDateIds.has(absence.date),
  );

  const weekGroupId = crypto.randomUUID();
  for (const date of weekDates) {
    const hours = scheduleHoursForDate(schedule, date);
    if (hours <= 0) continue;
    payload.absences.push({
      id: crypto.randomUUID(),
      userId: input.userId,
      type: input.type,
      date: date.toISOString().slice(0, 10),
      hours,
      weekGroupId,
    });
  }

  return parsePlanningPayload(payload);
}

export function applyPlanningDeleteAbsenceMutation(
  source: PlanningPayload,
  input: PlanningDeleteAbsenceMutation,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  const selected = payload.absences.find((absence) => absence.id === input.absenceId);
  const groupId = selected?.weekGroupId;
  payload.absences = payload.absences
    .filter((absence) => absence.id !== input.absenceId)
    .map((absence) =>
      groupId && absence.weekGroupId === groupId ? { ...absence, weekGroupId: undefined } : absence,
    );
  return parsePlanningPayload(payload);
}

export function applyPlanningDeleteAbsenceBatchMutation(
  source: PlanningPayload,
  input: PlanningDeleteAbsenceBatchMutation,
): PlanningPayload {
  const payload = structuredClone(parsePlanningPayload(source));
  const ids = new Set(input.absenceIds);
  if (ids.size !== input.absenceIds.length) throw new Error("PLANNING_ABSENCE_BATCH_DUPLICATE");
  const selected = payload.absences.filter((absence) => ids.has(absence.id));
  if (selected.length !== ids.size) throw new Error("PLANNING_ABSENCE_NOT_FOUND");
  const first = selected[0];
  const weekDates = new Set(
    isoWeekDates(isoWeekKey(new Date(first.date + "T12:00:00Z"))).map((date) =>
      date.toISOString().slice(0, 10),
    ),
  );
  if (selected.some((absence) => absence.userId !== first.userId || !weekDates.has(absence.date)))
    throw new Error("PLANNING_ABSENCE_BATCH_INVALID");
  payload.absences = payload.absences.filter((absence) => !ids.has(absence.id));
  const orphanGroupIds = new Set(
    selected.map((absence) => absence.weekGroupId).filter((id): id is string => !!id),
  );
  payload.absences = payload.absences.map((absence) =>
    absence.weekGroupId && orphanGroupIds.has(absence.weekGroupId)
      ? { ...absence, weekGroupId: undefined }
      : absence,
  );
  return parsePlanningPayload(payload);
}

export function applyPlanningOverheadMutation(
  payload: PlanningPayload,
  input: Extract<z.infer<typeof planningMutationSchema>, { action: "setPlannedOverheadHours" }>,
): PlanningPayload {
  const plannedOverheadHours = { ...payload.plannedOverheadHours };
  if (input.hours === 0) delete plannedOverheadHours[input.week];
  else plannedOverheadHours[input.week] = input.hours;
  return parsePlanningPayload({ ...payload, plannedOverheadHours });
}

export function applyPlanningCellMarkMutation(
  payload: PlanningPayload,
  input: Extract<z.infer<typeof planningMutationSchema>, { action: "setCellMark" }>,
): PlanningPayload {
  const key = planningCellMarkKey(input.target);
  const mark = planningCellMarkSchema.parse(input.mark);
  const cellMarks = { ...payload.cellMarks };
  if (!mark.color && !mark.note) delete cellMarks[key];
  else cellMarks[key] = mark;
  return parsePlanningPayload({ ...payload, cellMarks });
}
