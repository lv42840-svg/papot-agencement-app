import type { ProductionActivity } from "../production-activity";
import {
  calculateQuoteAdjustedPricing,
  type QuoteOptionStatus,
  type QuotePricingConfig,
} from "./adjustments";
import {
  quoteOuvrageComponentCostPriceCents,
  type QuoteItem,
  type QuoteLine,
  type QuoteOuvrageComponent,
} from "./model";
import { buildQuoteItemNumbers } from "./numbering";

export type QuoteComponentCheckRow = {
  key: string;
  name: string;
  unit: string;
  activity: ProductionActivity | null;
  plannedQuantity: number;
  plannedCostCents: number | null;
  plannedUnitCostCents: number | null;
  variableUnitCost: boolean;
  pendingOptionQuantity: number;
  rejectedOptionQuantity: number;
  ouvrageCount: number;
};

export type QuoteHoursCheck = {
  be: number;
  atelier: number;
  pose: number;
  total: number;
};

export type QuoteDisbursementComponent = {
  id: string;
  name: string;
  unit: string;
  quantity: number;
  activity: ProductionActivity | null;
  unitCostCents: number | null;
  totalCostCents: number | null;
};

export type QuoteDisbursementLine = {
  components: QuoteDisbursementComponent[];
  id: string;
  number: string;
  description: string;
  parentLabel: string | null;
  quantity: number;
  unit: string;
  retainedOptionLabel: string | null;
  hours: QuoteHoursCheck;
  poseAdjustmentHours: number;
  baseCostCents: number | null;
  adjustmentCostCents: number | null;
  totalCostCents: number | null;
};

export type QuoteDisbursementUnallocated = {
  id: string;
  label: string;
  optionLabel: string | null;
  knownCostCents: number | null;
};

export type QuoteComponentCheck = {
  rows: QuoteComponentCheckRow[];
  plannedHours: QuoteHoursCheck;
  pendingOptionHours: QuoteHoursCheck;
  rejectedOptionHours: QuoteHoursCheck;
  lines: QuoteDisbursementLine[];
  totalCostCents: number | null;
  knownLinesCostCents: number;
  knownAdjustmentCostCents: number;
  missingCostCount: number;
  retainedLineCount: number;
  pendingLineCount: number;
  rejectedLineCount: number;
  unallocated: QuoteDisbursementUnallocated[];
};

type MutableComponentRow = QuoteComponentCheckRow & {
  ouvrageIds: Set<string>;
};

type QuantityBucket =
  | "plannedQuantity"
  | "pendingOptionQuantity"
  | "rejectedOptionQuantity";

function roundQuantity(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function normalizeKeyPart(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("fr-FR");
}

function componentActivity(
  component: QuoteOuvrageComponent,
): ProductionActivity | null {
  return (
    component.activity ?? component.librarySource?.component.activity ?? null
  );
}

function componentKey(component: QuoteOuvrageComponent): string {
  const unit = normalizeKeyPart(
    component.unit || component.librarySource?.component.unit || "u",
  );
  const activity = componentActivity(component) ?? "NONE";
  const libraryId = component.librarySource?.component.sourceComponentId;
  if (libraryId) return `library:${libraryId}:${unit}:${activity}`;
  return `free:${normalizeKeyPart(component.description)}:${unit}:${activity}`;
}

function componentName(component: QuoteOuvrageComponent): string {
  return component.librarySource?.component.name ?? component.description;
}

function bucketForStatus(status: QuoteOptionStatus | null): QuantityBucket {
  if (status === "PENDING") return "pendingOptionQuantity";
  if (status === "REJECTED") return "rejectedOptionQuantity";
  return "plannedQuantity";
}

function emptyHours(): QuoteHoursCheck {
  return { be: 0, atelier: 0, pose: 0, total: 0 };
}

function finalizeHours(hours: QuoteHoursCheck): QuoteHoursCheck {
  const be = roundQuantity(hours.be);
  const atelier = roundQuantity(hours.atelier);
  const pose = roundQuantity(hours.pose);
  return { be, atelier, pose, total: roundQuantity(be + atelier + pose) };
}

function hoursBucketForStatus(
  status: QuoteOptionStatus | null,
  planned: QuoteHoursCheck,
  pending: QuoteHoursCheck,
  rejected: QuoteHoursCheck,
): QuoteHoursCheck {
  if (status === "PENDING") return pending;
  if (status === "REJECTED") return rejected;
  return planned;
}

export function calculateQuoteComponentCheck(
  items: QuoteItem[],
  pricingConfig: QuotePricingConfig,
): QuoteComponentCheck {
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const rowsByKey = new Map<string, MutableComponentRow>();
  const numbers = buildQuoteItemNumbers(items);
  const adjustedPricing = calculateQuoteAdjustedPricing(items, pricingConfig);
  const adjustedByLine = new Map(
    adjustedPricing.lines.map((line) => [line.lineId, line]),
  );
  const optionById = new Map(
    pricingConfig.options.map((option) => [option.id, option]),
  );
  const details: QuoteDisbursementLine[] = [];
  let pendingLineCount = 0;
  let rejectedLineCount = 0;
  const plannedHours = emptyHours();
  const pendingOptionHours = emptyHours();
  const rejectedOptionHours = emptyHours();

  for (const item of items) {
    if (item.kind !== "LINE") continue;
    const adjusted = adjustedByLine.get(item.id)!;
    const status = adjusted.optionStatus;
    if (status === "PENDING") pendingLineCount++;
    if (status === "REJECTED") rejectedLineCount++;
    const lineHours = emptyHours();
    const quantityBucket = bucketForStatus(status);
    const hoursBucket = hoursBucketForStatus(
      status,
      plannedHours,
      pendingOptionHours,
      rejectedOptionHours,
    );

    const lineComponents: QuoteDisbursementComponent[] = [];
    let runningUnitCostCents = 0;
    for (const component of item.components ?? []) {
      const quantity = roundQuantity(item.quantity * component.quantity);
      const unitCostCents = quoteOuvrageComponentCostPriceCents(component);
      // Match the pricing engine: round each component for one ouvrage, then
      // scale the total by ouvrage quantity. Distribute any cent between rows
      // rather than displaying component amounts that disagree with the line.
      const priorCostCents = Math.round(runningUnitCostCents * item.quantity);
      if (unitCostCents !== null)
        runningUnitCostCents += Math.round(component.quantity * unitCostCents);
      const totalCostCents =
        unitCostCents === null
          ? null
          : Math.round(runningUnitCostCents * item.quantity) - priorCostCents;
      const name = componentName(component);
      const unit =
        component.unit || component.librarySource?.component.unit || "u";
      const activity = componentActivity(component);
      lineComponents.push({
        id: component.id,
        name,
        unit,
        quantity,
        activity,
        unitCostCents,
        totalCostCents,
      });
      const key = componentKey(component);
      const current = rowsByKey.get(key) ?? {
        key,
        name: componentName(component),
        unit: component.unit || component.librarySource?.component.unit || "u",
        activity: componentActivity(component),
        plannedQuantity: 0,
        plannedCostCents: 0,
        plannedUnitCostCents: null,
        variableUnitCost: false,
        pendingOptionQuantity: 0,
        rejectedOptionQuantity: 0,
        ouvrageCount: 0,
        ouvrageIds: new Set<string>(),
      };

      if (quantityBucket === "plannedQuantity" && quantity > 0) {
        if (current.plannedQuantity === 0)
          current.plannedUnitCostCents = unitCostCents;
        else if (current.plannedUnitCostCents !== unitCostCents)
          current.variableUnitCost = true;
        current.plannedCostCents =
          current.plannedCostCents !== null && totalCostCents !== null
            ? current.plannedCostCents + totalCostCents
            : null;
      }
      current[quantityBucket] = roundQuantity(
        current[quantityBucket] + quantity,
      );
      current.ouvrageIds.add(item.id);
      rowsByKey.set(key, current);

      if (activity === "BE") {
        hoursBucket.be += quantity;
        lineHours.be += quantity;
      }
      if (activity === "ATELIER") {
        hoursBucket.atelier += quantity;
        lineHours.atelier += quantity;
      }
    }
    hoursBucket.pose += adjusted.poseHours;
    lineHours.pose = adjusted.poseHours;

    if (status === "PENDING" || status === "REJECTED") continue;
    const parent = item.parentId ? itemsById.get(item.parentId) : undefined;
    const section =
      parent?.kind === "SUBSECTION"
        ? itemsById.get(parent.parentId)
        : undefined;
    const parentLabel = [section, parent]
      .flatMap((node) =>
        node?.kind === "SECTION" || node?.kind === "SUBSECTION"
          ? [node.title]
          : [],
      )
      .join(" / ");
    details.push({
      components: lineComponents,
      id: item.id,
      number: numbers.get(item.id) ?? "",
      description: item.description,
      parentLabel: parentLabel || null,
      unit: item.unit,
      quantity: item.quantity,
      retainedOptionLabel:
        status === "RETAINED"
          ? (optionById.get(adjusted.optionId ?? "")?.label ?? null)
          : null,
      hours: finalizeHours(lineHours),
      poseAdjustmentHours: roundQuantity(
        adjusted.poseHours - adjusted.basePoseHours,
      ),
      baseCostCents: adjusted.baseCostCents,
      adjustmentCostCents:
        adjusted.baseCostCents === null || adjusted.costCents === null
          ? null
          : adjusted.costCents - adjusted.baseCostCents,
      totalCostCents: adjusted.costCents,
    });
  }

  const adjustmentsById = new Map(
    pricingConfig.adjustments.map((entry) => [entry.id, entry]),
  );
  const unallocated = adjustedPricing.warnings.flatMap((warning) => {
    const [reason, id, scope] = warning.split(":");
    if (
      reason !== "QUOTE_POSE_HOURS_NO_BASE" &&
      reason !== "QUOTE_HOTEL_NO_POSE_HOURS"
    )
      return [];
    const adjustment = adjustmentsById.get(id ?? "");
    const option = optionById.get(scope ?? "");
    if (
      !adjustment ||
      !adjustment.active ||
      (scope !== "MAIN" && option?.status !== "RETAINED")
    )
      return [];
    const knownCostCents =
      adjustment.kind === "HOTEL"
        ? adjustment.nights * adjustment.pricePerNightCents
        : adjustment.kind === "POSE_HOURS" &&
            adjustment.hourlyCostCents !== undefined
          ? Math.round(adjustment.hours * adjustment.hourlyCostCents)
          : null;
    return [
      {
        id: [id, scope].join(":"),
        label: adjustment.label,
        optionLabel: option?.label ?? null,
        knownCostCents,
      },
    ];
  });

  const rows = Array.from(rowsByKey.values())
    .map(({ ouvrageIds, ...row }) => ({
      ...row,
      ouvrageCount: ouvrageIds.size,
    }))
    .sort((left, right) =>
      left.name.localeCompare(right.name, "fr", { sensitivity: "base" }),
    );

  return {
    rows,
    plannedHours: finalizeHours(plannedHours),
    pendingOptionHours: finalizeHours(pendingOptionHours),
    rejectedOptionHours: finalizeHours(rejectedOptionHours),
    lines: details,
    totalCostCents: adjustedPricing.totalCostCents,
    knownLinesCostCents: details.reduce(
      (sum, line) => sum + (line.totalCostCents ?? 0),
      0,
    ),
    knownAdjustmentCostCents: details.reduce(
      (sum, line) => sum + (line.adjustmentCostCents ?? 0),
      0,
    ),
    missingCostCount: details.filter((line) => line.totalCostCents === null)
      .length,
    retainedLineCount: details.filter(
      (line) => line.retainedOptionLabel !== null,
    ).length,
    pendingLineCount,
    rejectedLineCount,
    unallocated,
  };
}
