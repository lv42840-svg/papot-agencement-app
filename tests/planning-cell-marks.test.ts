import { describe, expect, it } from "vitest";
import { createInitialPlanningPayload, parsePlanningPayload } from "../src/lib/planning/domain";
import {
  applyPlanningCellMarkMutation,
  applyPlanningMacroMutation,
  planningMutationSchema,
} from "../src/lib/planning/mutations";
import {
  planningCellMarkKey,
  visiblePlanningCellMarks,
  type PlanningCellMark,
} from "../src/lib/planning/cell-marks";

const id = "0176f010-12aa-418a-ae93-827b8a706012";
const week = "2026-W52";
const target = { kind: "firm", id, activity: "INSTALL", week } as const;
const initial = createInitialPlanningPayload();

describe("Grand planning — repères de cellule", () => {
  it("enregistre une note et une couleur sur une case sans heures", () => {
    const next = applyPlanningCellMarkMutation(initial, {
      action: "setCellMark",
      target,
      mark: { color: "green", note: " Pose mardi " },
    });
    expect(parsePlanningPayload(JSON.parse(JSON.stringify(next))).cellMarks).toEqual({
      [planningCellMarkKey(target)]: { color: "green", note: "Pose mardi" },
    });
    expect(next.macroAllocations).toEqual([]);
    expect(next.chantierOrder).toEqual(initial.chantierOrder);
    expect(initial.cellMarks).toBeUndefined();
  });

  it("ne touche ni aux heures ni aux autres cases et retire un repère vide", () => {
    const noteOnly = { color: null, note: "Réception avec le client" } as const;
    const reception = { ...target, week: "2027-W01" };
    const plan = applyPlanningMacroMutation(
      initial,
      { action: "setMacroHours", chantierId: id, activity: "INSTALL", week, hours: 12 },
      new Set([id]),
    );
    const marked = applyPlanningCellMarkMutation(plan, {
      action: "setCellMark",
      target,
      mark: { color: "green", note: "" },
    });
    const withReception = applyPlanningCellMarkMutation(marked, {
      action: "setCellMark",
      target: reception,
      mark: noteOnly,
    });
    const cleared = applyPlanningCellMarkMutation(withReception, {
      action: "setCellMark",
      target,
      mark: { color: null, note: " " },
    });
    expect(cleared.cellMarks).toEqual({ [planningCellMarkKey(reception)]: noteOnly });
    expect(cleared.macroAllocations).toEqual(plan.macroAllocations);
    expect(
      applyPlanningMacroMutation(
        marked,
        {
          action: "setMacroHours",
          chantierId: id,
          activity: "INSTALL",
          week,
          hours: 16,
        },
        new Set([id]),
      ).cellMarks,
    ).toEqual(marked.cellMarks);
  });

  it("distingue chantier, affaire, activité, semaine et frais généraux", () => {
    const mark: PlanningCellMark = { color: "red", note: "" };
    const provision = { ...target, kind: "provisional" } as const;
    const overhead = { kind: "overhead", week } as const;
    const marks = Object.fromEntries(
      [
        target,
        provision,
        overhead,
        { ...target, activity: "BE" } as const,
        { ...target, week: "2027-W02" },
      ].map((cell) => [planningCellMarkKey(cell), mark]),
    );
    expect(Object.keys(marks)).toHaveLength(5);
    expect(visiblePlanningCellMarks(marks, new Set([week]), new Set(), new Set([id]))).toEqual({
      [planningCellMarkKey(provision)]: mark,
      [planningCellMarkKey(overhead)]: mark,
    });
  });

  it("refuse une couleur libre, une note trop longue et une semaine non valide", () => {
    const valid = { action: "setCellMark", target, mark: { color: "red", note: "" } };
    expect(planningMutationSchema.safeParse(valid).success).toBe(true);
    expect(
      planningMutationSchema.safeParse({ ...valid, mark: { color: "yellow", note: "" } }).success,
    ).toBe(false);
    expect(
      planningMutationSchema.safeParse({ ...valid, mark: { color: null, note: "a".repeat(241) } })
        .success,
    ).toBe(false);
    expect(
      planningMutationSchema.safeParse({ ...valid, target: { ...target, week: "2026-W54" } })
        .success,
    ).toBe(false);
  });
});
