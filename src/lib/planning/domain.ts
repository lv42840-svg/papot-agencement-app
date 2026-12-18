import { editHistorySchema } from "../edit-history";
import { z } from "zod";
import {
  COMMERCIAL_STATUS_LABELS,
  isCommercialActive,
  type CommercialPayload,
  type CommercialStatus,
} from "../commercial/domain";
import type { ChantierRecord, ChantiersPayload } from "@/lib/chantiers/domain";
import { effectiveCommercialForecastHours } from "../commercial/forecast-quotes";
import type { NativeQuoteRecord } from "../quotes/store";
import { planningPersonCapacitySchema } from "./capacity";
import { planningCellMarkSchema } from "./cell-marks";

export const planningActivitySchema = z.enum(["BE", "WORKSHOP", "INSTALL"]);
export type PlanningActivity = z.infer<typeof planningActivitySchema>;

export const PLANNING_ACTIVITY_LABELS: Record<PlanningActivity, string> = {
  BE: "BE",
  WORKSHOP: "Atelier",
  INSTALL: "Pose",
};

const isoWeekSchema = z
  .string()
  .regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/, "PLANNING_WEEK_INVALID");

export const plannedOverheadHoursSchema = z.number().finite().nonnegative().max(10_000);

export const planningMacroAllocationSchema = z.object({
  chantierId: z.string().uuid(),
  activity: planningActivitySchema,
  week: isoWeekSchema,
  hours: z.number().finite().nonnegative(),
});

export const planningProvisionalAllocationSchema = z.object({
  caseId: z.string().uuid(),
  activity: planningActivitySchema,
  week: isoWeekSchema,
  hours: z.number().finite().nonnegative(),
});

// Day-by-day team board is distinct from sold/allocated weekly activity hours.
// A blank assignment is represented by no record.
export const planningDailyActivitySchema = z.enum(["BE", "WORKSHOP", "INSTALL", "NOTE"]);
export type PlanningDailyActivity = z.infer<typeof planningDailyActivitySchema>;

export const planningDailyAssignmentSchema = z.object({
  // Old saved lines have no id or activity. They remain readable and editable.
  id: z.string().uuid().optional(),
  userId: z.string().uuid(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "PLANNING_DAY_INVALID"),
  chantierId: z.string().uuid().nullable(),
  activity: planningDailyActivitySchema.default("NOTE"),
  label: z.string().trim().min(1).max(160),
});
export type PlanningDailyAssignment = z.infer<typeof planningDailyAssignmentSchema>;

export const planningActualHoursSchema = z.object({
  chantierId: z.string().uuid(),
  userId: z.string().uuid(),
  activity: planningActivitySchema,
  week: isoWeekSchema,
  hours: z.number().finite().nonnegative(),
});

/** Actual worked hours that do not belong to any chantier. */
export const indirectHoursCategorySchema = z.enum(["SAV", "GENERAL"]);
export type IndirectHoursCategory = z.infer<typeof indirectHoursCategorySchema>;
export const planningIndirectHoursSchema = z.object({
  userId: z.string().uuid(),
  category: indirectHoursCategorySchema,
  week: isoWeekSchema,
  hours: z.number().finite().positive().max(168),
});
export type PlanningIndirectHours = z.infer<typeof planningIndirectHoursSchema>;

export const planningAbsenceTypeSchema = z.enum(["VACATION", "SICK", "OTHER"]);
export type PlanningAbsenceType = z.infer<typeof planningAbsenceTypeSchema>;

export const planningAbsenceSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  type: planningAbsenceTypeSchema,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "PLANNING_ABSENCE_DATE_INVALID"),
  hours: z.number().finite().positive().max(24),
  weekGroupId: z.string().uuid().optional(),
});
export type PlanningAbsence = z.infer<typeof planningAbsenceSchema>;

export const PLANNING_ABSENCE_TYPE_LABELS: Record<PlanningAbsenceType, string> = {
  VACATION: "Congés",
  SICK: "Arrêt",
  OTHER: "Autre",
};

export const planningStaffSchema = z.object({
  id: z.string().uuid(),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  linkedUserId: z.string().uuid().nullable(),
  // End date is inclusive: a future date can be added later during notice.
  endDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
  // Deactivation takes effect on this date, without erasing past weeks.
  inactiveSince: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .default(null),
});

export type PlanningStaff = z.infer<typeof planningStaffSchema>;

export const planningPayloadSchema = z
  .object({
    schemaVersion: z.literal(1),
    payrollWeekConfirmations: z.record(z.string()).optional(),
    editRevisions: z.record(z.number().int().nonnegative()).optional(),
    editHistory: z.array(editHistorySchema).optional(),
    macroAllocations: z.array(planningMacroAllocationSchema),
    plannedOverheadHours: z.record(isoWeekSchema, plannedOverheadHoursSchema).default({}),
    cellMarks: z.record(planningCellMarkSchema).optional(),
    provisionalAllocations: z.array(planningProvisionalAllocationSchema).default([]),
    actualHours: z.array(planningActualHoursSchema).default([]),
    indirectHours: z.array(planningIndirectHoursSchema).default([]),
    chantierOrder: z.array(z.string().uuid()),
    provisionalOrder: z.array(z.string().uuid()).default([]),
    peopleCapacity: z.array(planningPersonCapacitySchema).default([]),
    dailyAssignments: z.array(planningDailyAssignmentSchema).default([]),
    staff: z.array(planningStaffSchema).default([]),
    hiddenPersonIds: z.array(z.string().uuid()).default([]),
    absences: z.array(planningAbsenceSchema).default([]),
  })
  .superRefine((value, context) => {
    const seen = new Set<string>();
    value.macroAllocations.forEach((allocation, index) => {
      const key = allocationKey(allocation.chantierId, allocation.activity, allocation.week);
      if (seen.has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["macroAllocations", index],
          message: "PLANNING_ALLOCATION_DUPLICATE",
        });
      }
      seen.add(key);
    });

    const provisionalSeen = new Set<string>();
    value.provisionalAllocations.forEach((allocation, index) => {
      const key = provisionalAllocationKey(allocation.caseId, allocation.activity, allocation.week);
      if (provisionalSeen.has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["provisionalAllocations", index],
          message: "PLANNING_PROVISIONAL_ALLOCATION_DUPLICATE",
        });
      }
      provisionalSeen.add(key);
    });

    const actualHoursSeen = new Set<string>();
    value.actualHours.forEach((entry, index) => {
      const key = actualHoursKey(entry.chantierId, entry.userId, entry.activity, entry.week);
      if (actualHoursSeen.has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["actualHours", index],
          message: "PLANNING_ACTUAL_HOURS_DUPLICATE",
        });
      }
      actualHoursSeen.add(key);
    });

    const indirectSeen = new Set<string>();
    value.indirectHours.forEach((entry, index) => {
      const key = `${entry.userId}:${entry.category}:${entry.week}`;
      if (indirectSeen.has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["indirectHours", index],
          message: "PLANNING_INDIRECT_HOURS_DUPLICATE",
        });
      }
      indirectSeen.add(key);
    });

    const staffIds = new Set<string>();
    const linkedUsers = new Set<string>();
    value.staff.forEach((person, index) => {
      if (staffIds.has(person.id)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["staff", index, "id"],
          message: "PLANNING_STAFF_DUPLICATE",
        });
      }
      staffIds.add(person.id);
      if (person.linkedUserId) {
        if (linkedUsers.has(person.linkedUserId)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["staff", index, "linkedUserId"],
            message: "PLANNING_STAFF_ACCOUNT_ALREADY_LINKED",
          });
        }
        linkedUsers.add(person.linkedUserId);
      }
    });

    const dailyIds = new Set<string>();
    const legacyDayKeys = new Set<string>();
    value.dailyAssignments.forEach((assignment, index) => {
      if (assignment.id) {
        if (dailyIds.has(assignment.id)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["dailyAssignments", index, "id"],
            message: "PLANNING_DAILY_DUPLICATE",
          });
        }
        dailyIds.add(assignment.id);
      } else {
        const key = `${assignment.userId}:${assignment.date}`;
        if (legacyDayKeys.has(key)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["dailyAssignments", index],
            message: "PLANNING_DAILY_DUPLICATE",
          });
        }
        legacyDayKeys.add(key);
      }
    });

    const absenceKeys = new Set<string>();
    value.absences.forEach((absence, index) => {
      const key = `${absence.userId}:${absence.date}`;
      if (absenceKeys.has(key)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["absences", index],
          message: "PLANNING_ABSENCE_DUPLICATE_DATE",
        });
      }
      absenceKeys.add(key);
    });

    if (new Set(value.chantierOrder).size !== value.chantierOrder.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["chantierOrder"],
        message: "PLANNING_CHANTIER_ORDER_DUPLICATE",
      });
    }

    if (new Set(value.provisionalOrder).size !== value.provisionalOrder.length) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["provisionalOrder"],
        message: "PLANNING_PROVISIONAL_ORDER_DUPLICATE",
      });
    }
  });

export type PlanningMacroAllocation = z.infer<typeof planningMacroAllocationSchema>;
export type PlanningProvisionalAllocation = z.infer<typeof planningProvisionalAllocationSchema>;
export type PlanningActualHours = z.infer<typeof planningActualHoursSchema>;
export type PlanningPayload = z.infer<typeof planningPayloadSchema>;

export type GrandPlanningActivityRow = {
  activity: PlanningActivity;
  label: string;
  plannedHours: number;
  actualHours: number;
  allocatedHours: number;
  remainingHours: number;
  weeklyHours: Record<string, number>;
};

export type GrandPlanningChantierRow = {
  chantierId: string;
  name: string;
  reference: string | null;
  plannedInstallDate: string | null;
  activities: GrandPlanningActivityRow[];
};

export type GrandPlanningProvisionActivityRow = {
  activity: PlanningActivity;
  label: string;
  provisionHours: number;
  allocatedHours: number;
  remainingHours: number;
  weeklyHours: Record<string, number>;
};

export type GrandPlanningProvisionRow = {
  caseId: string;
  name: string;
  status: CommercialStatus;
  statusLabel: string;
  expectedConfirmationDate: string | null;
  activities: GrandPlanningProvisionActivityRow[];
};

export type ChantierPlanningCloseWarning = {
  futureAllocatedHours: number;
  remainingToAllocateHours: number;
  hasRemainingCharge: boolean;
};

export function createInitialPlanningPayload(): PlanningPayload {
  return {
    schemaVersion: 1,
    macroAllocations: [],
    plannedOverheadHours: {},
    provisionalAllocations: [],
    actualHours: [],
    indirectHours: [],
    chantierOrder: [],
    provisionalOrder: [],
    peopleCapacity: [],
    dailyAssignments: [],
    staff: [],
    hiddenPersonIds: [],
    absences: [],
  };
}

export function parsePlanningPayload(value: unknown): PlanningPayload {
  if (value == null) return createInitialPlanningPayload();
  return planningPayloadSchema.parse(value);
}

export function allocationKey(
  chantierId: string,
  activity: PlanningActivity,
  week: string,
): string {
  return `${chantierId}:${activity}:${week}`;
}

export function provisionalAllocationKey(
  caseId: string,
  activity: PlanningActivity,
  week: string,
): string {
  return `${caseId}:${activity}:${week}`;
}

export function actualHoursKey(
  chantierId: string,
  userId: string,
  activity: PlanningActivity,
  week: string,
): string {
  return `${chantierId}:${userId}:${activity}:${week}`;
}

export function plannedHoursForActivity(
  chantier: Pick<ChantierRecord, "plannedHours">,
  activity: PlanningActivity,
): number {
  if (activity === "BE") return chantier.plannedHours.be;
  if (activity === "WORKSHOP") return chantier.plannedHours.workshop;
  return chantier.plannedHours.install;
}

export function weeksInIsoYear(year: number): number {
  const date = new Date(Date.UTC(year, 11, 28));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function isoWeekIdForDate(input: Date): string {
  const date = new Date(Date.UTC(input.getUTCFullYear(), input.getUTCMonth(), input.getUTCDate()));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const isoYear = date.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const week = Math.ceil(((date.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

export function buildChantierPlanningCloseWarning(
  chantier: Pick<ChantierRecord, "id" | "plannedHours">,
  planningPayload: PlanningPayload,
  now: Date = new Date(),
): ChantierPlanningCloseWarning {
  const currentWeek = isoWeekIdForDate(now);
  const matching = planningPayload.macroAllocations.filter(
    (allocation) => allocation.chantierId === chantier.id,
  );

  const futureAllocatedHours = matching
    .filter((allocation) => allocation.week >= currentWeek)
    .reduce((sum, allocation) => sum + allocation.hours, 0);

  const allocatedByActivity = new Map<PlanningActivity, number>();
  for (const allocation of matching) {
    allocatedByActivity.set(
      allocation.activity,
      (allocatedByActivity.get(allocation.activity) ?? 0) + allocation.hours,
    );
  }

  const activities: PlanningActivity[] = ["BE", "WORKSHOP", "INSTALL"];
  const remainingToAllocateHours = activities.reduce((sum, activity) => {
    const plannedHours = plannedHoursForActivity(chantier, activity);
    const allocatedHours = allocatedByActivity.get(activity) ?? 0;
    return sum + Math.max(0, plannedHours - allocatedHours);
  }, 0);

  return {
    futureAllocatedHours,
    remainingToAllocateHours,
    hasRemainingCharge: futureAllocatedHours > 0 || remainingToAllocateHours > 0,
  };
}

export function planningYearWeekIds(year: number): string[] {
  if (!Number.isInteger(year) || year < 2020 || year > 2100) {
    throw new Error("PLANNING_YEAR_INVALID");
  }
  return Array.from({ length: weeksInIsoYear(year) }, (_, index) => {
    const number = String(index + 1).padStart(2, "0");
    return `${year}-W${number}`;
  });
}

export function planningYearWeekIdsRange(startYear: number, endYear: number): string[] {
  if (endYear < startYear || endYear - startYear > 2) {
    throw new Error("PLANNING_YEAR_RANGE_INVALID");
  }
  return Array.from({ length: endYear - startYear + 1 }, (_, offset) =>
    planningYearWeekIds(startYear + offset),
  ).flat();
}

function orderActiveChantiers(
  chantiers: ChantierRecord[],
  chantierOrder: string[],
): ChantierRecord[] {
  const active = chantiers.filter((chantier) => chantier.status === "ACTIVE");
  const rank = new Map(chantierOrder.map((id, index) => [id, index]));
  return active
    .map((chantier, inputIndex) => ({ chantier, inputIndex }))
    .sort((left, right) => {
      const leftRank = rank.get(left.chantier.id);
      const rightRank = rank.get(right.chantier.id);
      if (leftRank != null && rightRank != null) return leftRank - rightRank;
      if (leftRank != null) return -1;
      if (rightRank != null) return 1;
      return left.inputIndex - right.inputIndex;
    })
    .map(({ chantier }) => chantier);
}

export function buildFirmGrandPlanningRows(
  chantiersPayload: ChantiersPayload,
  planningPayload: PlanningPayload,
  year: number,
  endYear = year,
): GrandPlanningChantierRow[] {
  const weeks = new Set(planningYearWeekIdsRange(year, endYear));
  const activities: PlanningActivity[] = ["BE", "WORKSHOP", "INSTALL"];

  return orderActiveChantiers(chantiersPayload.chantiers, planningPayload.chantierOrder).map(
    (chantier) => ({
      chantierId: chantier.id,
      name: chantier.name,
      reference: chantier.reference,
      plannedInstallDate: chantier.plannedInstallDate,
      activities: activities.map((activity) => {
        const matching = planningPayload.macroAllocations.filter(
          (allocation) => allocation.chantierId === chantier.id && allocation.activity === activity,
        );
        const weeklyHours = Object.fromEntries(
          matching
            .filter((allocation) => weeks.has(allocation.week))
            .map((allocation) => [allocation.week, allocation.hours]),
        );
        const actualByWeek = new Map<string, number>();
        for (const entry of planningPayload.actualHours) {
          if (
            entry.chantierId === chantier.id &&
            entry.activity === activity &&
            weeks.has(entry.week)
          ) {
            actualByWeek.set(entry.week, (actualByWeek.get(entry.week) ?? 0) + entry.hours);
          }
        }
        for (const [week, hours] of actualByWeek) weeklyHours[week] = hours;
        const allocatedHours = matching.reduce((sum, allocation) => sum + allocation.hours, 0);
        const plannedHours = plannedHoursForActivity(chantier, activity);
        return {
          activity,
          label: PLANNING_ACTIVITY_LABELS[activity],
          plannedHours,
          actualHours: planningPayload.actualHours
            .filter((entry) => entry.chantierId === chantier.id && entry.activity === activity)
            .reduce((sum, entry) => sum + entry.hours, 0),
          allocatedHours,
          remainingHours: plannedHours - allocatedHours,
          weeklyHours,
        };
      }),
    }),
  );
}

function provisionHoursForActivity(
  provisionHours: { be: number; workshop: number; install: number },
  activity: PlanningActivity,
): number {
  if (activity === "BE") return provisionHours.be;
  if (activity === "WORKSHOP") return provisionHours.workshop;
  return provisionHours.install;
}

export function buildCommercialProvisionRows(
  commercialPayload: CommercialPayload,
  planningPayload: PlanningPayload,
  year: number,
  endYear = year,
  quotes: readonly NativeQuoteRecord[] = [],
): GrandPlanningProvisionRow[] {
  const weeks = new Set(planningYearWeekIdsRange(year, endYear));
  const activities: PlanningActivity[] = ["BE", "WORKSHOP", "INSTALL"];

  const rank = new Map(planningPayload.provisionalOrder.map((id, index) => [id, index]));

  return commercialPayload.cases
    .filter(isCommercialActive)
    .map((item, inputIndex) => ({
      inputIndex,
      provisionHours: effectiveCommercialForecastHours(item, quotes),
      item,
    }))
    .map(({ inputIndex, provisionHours, item }) => ({
      inputIndex,
      row: {
        caseId: item.id,
        name: item.name,
        status: item.status,
        statusLabel: COMMERCIAL_STATUS_LABELS[item.status],
        expectedConfirmationDate: item.expectedConfirmationDate,
        activities: activities.map((activity) => {
          const matching = planningPayload.provisionalAllocations.filter(
            (allocation) => allocation.caseId === item.id && allocation.activity === activity,
          );
          const weeklyHours = Object.fromEntries(
            matching
              .filter((allocation) => weeks.has(allocation.week))
              .map((allocation) => [allocation.week, allocation.hours]),
          );
          const allocatedHours = matching.reduce((sum, allocation) => sum + allocation.hours, 0);
          const activityProvisionHours = provisionHoursForActivity(provisionHours, activity);
          return {
            activity,
            label: PLANNING_ACTIVITY_LABELS[activity],
            provisionHours: activityProvisionHours,
            allocatedHours,
            remainingHours: activityProvisionHours - allocatedHours,
            weeklyHours,
          };
        }),
      },
    }))
    .filter(({ row }) =>
      row.activities.some(
        (activity) => activity.provisionHours !== 0 || activity.allocatedHours !== 0,
      ),
    )
    .sort((left, right) => {
      const leftRank = rank.get(left.row.caseId);
      const rightRank = rank.get(right.row.caseId);
      if (leftRank != null && rightRank != null) return leftRank - rightRank;
      if (leftRank != null) return -1;
      if (rightRank != null) return 1;
      return left.inputIndex - right.inputIndex;
    })
    .map(({ row }) => row);
}
