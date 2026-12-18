import { z } from "zod";

export const PLANNING_CELL_COLORS = {
  green: { label: "Vert", background: "#bbf7d0" },
  red: { label: "Rouge", background: "#fecaca" },
  amber: { label: "Orange", background: "#fed7aa" },
  blue: { label: "Bleu", background: "#bfdbfe" },
  purple: { label: "Violet", background: "#e9d5ff" },
} as const;

export const planningCellColorSchema = z.enum(["green", "red", "amber", "blue", "purple"]);
export const MAX_PLANNING_CELL_NOTE = 240;
export const planningCellMarkSchema = z.object({
  color: planningCellColorSchema.nullable(),
  note: z.string().trim().max(MAX_PLANNING_CELL_NOTE),
});

const week = z.string().regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/);
export const planningCellTargetSchema = z.union([
  z.object({
    kind: z.enum(["firm", "provisional"]),
    id: z.string().uuid(),
    activity: z.enum(["BE", "WORKSHOP", "INSTALL"]),
    week,
  }),
  z.object({ kind: z.literal("overhead"), week }),
]);
export type PlanningCellTarget = z.infer<typeof planningCellTargetSchema>;
export type PlanningCellMark = z.infer<typeof planningCellMarkSchema>;

export function planningCellMarkKey(target: PlanningCellTarget) {
  return target.kind === "overhead"
    ? `overhead:${target.week}`
    : `${target.kind}:${target.id}:${target.activity}:${target.week}`;
}

export function visiblePlanningCellMarks(
  marks: Record<string, PlanningCellMark> = {},
  weeks: ReadonlySet<string>,
  firmIds: ReadonlySet<string>,
  provisionIds: ReadonlySet<string>,
) {
  return Object.fromEntries(
    Object.entries(marks).filter(([key]) => {
      const [kind, id, activity, week] = key.split(":");
      if (kind === "overhead") return weeks.has(id) && activity === undefined;
      return (
        weeks.has(week) &&
        ["BE", "WORKSHOP", "INSTALL"].includes(activity) &&
        ((kind === "firm" && firmIds.has(id)) || (kind === "provisional" && provisionIds.has(id)))
      );
    }),
  );
}
