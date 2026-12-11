import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const routeSource = readFileSync(
  new URL("../src/app/api/desktop/planning/route.ts", import.meta.url),
  "utf-8",
);

describe("planning API past-week lock", () => {
  it("guards firm, provisional and planned overhead hours server-side", () => {
    expect(routeSource).toContain("assertPlanningWeekEditable");
    expect(routeSource).toContain("isPlanningWeekCurrentOrPast");
    expect(routeSource.split("assertPlanningWeekEditable(input.week);")).toHaveLength(4);
    expect(routeSource).toMatch(
      /if \(input\.action === "setPlannedOverheadHours"\) \{[^}]*assertPlanningWeekEditable\(input\.week\);/,
    );
  });
});
