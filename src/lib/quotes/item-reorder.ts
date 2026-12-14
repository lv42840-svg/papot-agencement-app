import type { QuoteComment, QuoteItem, QuoteLine, QuoteSection, QuoteSubsection } from "./model";

export type QuoteItemPlacement = "BEFORE" | "AFTER" | "INSIDE";

export type QuoteLineDirection = "UP" | "DOWN" | "LEFT" | "RIGHT";

function isHeading(item: QuoteItem | undefined): item is QuoteSection | QuoteSubsection {
  return item?.kind === "SECTION" || item?.kind === "SUBSECTION";
}

export function quoteHeadingContains(
  item: QuoteItem,
  heading: QuoteSection | QuoteSubsection,
  byId: ReadonlyMap<string, QuoteItem>,
): boolean {
  if (item.kind === "SECTION" || item.parentId === null) return false;
  if (item.parentId === heading.id) return true;
  const parent = byId.get(item.parentId);
  return (
    heading.kind === "SECTION" && parent?.kind === "SUBSECTION" && parent.parentId === heading.id
  );
}

export function quoteItemBlockEnd(items: QuoteItem[], start: number): number {
  const item = items[start];
  if (!isHeading(item)) return start + 1;
  const byId = new Map(items.map((entry) => [entry.id, entry]));
  let end = start + 1;
  while (end < items.length && quoteHeadingContains(items[end], item, byId)) end += 1;
  return end;
}

export function quoteItemMoveDestination(
  items: QuoteItem[],
  lineIndex: number,
  direction: QuoteLineDirection,
): { index: number; parentId: string | null } | null {
  const line = items[lineIndex];
  if (!line) return null;
  if (isHeading(line) && (direction === "LEFT" || direction === "RIGHT")) return null;
  if (direction === "LEFT") {
    const parentIndex = items.findIndex((item) => item.id === line.parentId);
    const parent = items[parentIndex];
    if (!isHeading(parent)) return null;
    return { index: quoteItemBlockEnd(items, parentIndex), parentId: parent.parentId };
  }
  if (direction === "DOWN") {
    const nextIndex = quoteItemBlockEnd(items, lineIndex);
    const next = items[nextIndex];
    if (!next || next.parentId !== line.parentId) return null;
    return { index: quoteItemBlockEnd(items, nextIndex), parentId: line.parentId };
  }
  // Skip the contents of the preceding sibling heading, but not another
  // sibling line or a boundary that would change the current indentation.
  for (let index = lineIndex - 1; index >= 0; index -= 1) {
    const candidate = items[index];
    if (candidate.id === line.parentId) return null;
    if (candidate.parentId !== line.parentId) continue;
    if (quoteItemBlockEnd(items, index) !== lineIndex) return null;
    if (direction === "UP") return { index, parentId: line.parentId };
    return isHeading(candidate) ? { index: lineIndex, parentId: candidate.id } : null;
  }
  return null;
}

function isDraggableItem(
  item: QuoteItem,
): item is QuoteLine | QuoteComment | QuoteSection | QuoteSubsection {
  return (
    item.kind === "LINE" ||
    item.kind === "COMMENT" ||
    item.kind === "SECTION" ||
    item.kind === "SUBSECTION"
  );
}

function reparentSourceBlock(
  block: QuoteItem[],
  source: QuoteLine | QuoteComment | QuoteSection | QuoteSubsection,
  parentId: string | null | undefined,
): QuoteItem[] {
  if (parentId === undefined || source.kind === "SECTION") return block;

  return block.map((item, index) => {
    if (index !== 0) return item;
    if (item.kind === "SUBSECTION") {
      if (parentId === null) throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
      return { ...item, parentId };
    }
    if (item.kind === "LINE" || item.kind === "COMMENT") return { ...item, parentId };
    return item;
  });
}

function findTargetIndex(items: QuoteItem[], targetId: string): number {
  const targetIndex = items.findIndex((item) => item.id === targetId);
  if (targetIndex < 0) throw new Error("QUOTE_ITEM_NOT_FOUND");
  return targetIndex;
}

export function reorderQuoteItems(
  sourceItems: QuoteItem[],
  itemId: string,
  targetId: string,
  placement: QuoteItemPlacement,
): QuoteItem[] {
  if (itemId === targetId) throw new Error("QUOTE_ITEM_REORDER_BLOCKED");

  const sourceIndex = sourceItems.findIndex((item) => item.id === itemId);
  const targetIndex = sourceItems.findIndex((item) => item.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0) throw new Error("QUOTE_ITEM_NOT_FOUND");

  const source = sourceItems[sourceIndex];
  const target = sourceItems[targetIndex];
  if (!isDraggableItem(source)) throw new Error("QUOTE_ITEM_REORDER_BLOCKED");

  const sourceEnd = quoteItemBlockEnd(sourceItems, sourceIndex);
  if (targetIndex >= sourceIndex && targetIndex < sourceEnd) {
    throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
  }

  let nextParentId: string | null | undefined;

  if (source.kind === "SECTION") {
    if (target.kind !== "SECTION" || placement === "INSIDE") {
      throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
    }
  } else if (source.kind === "SUBSECTION") {
    if (target.kind === "SECTION") {
      if (placement !== "INSIDE") throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
      nextParentId = target.id;
    } else if (target.kind === "SUBSECTION") {
      if (placement === "INSIDE") throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
      nextParentId = target.parentId;
    } else {
      throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
    }
  } else {
    if (target.kind === "SECTION" || target.kind === "SUBSECTION") {
      if (placement !== "INSIDE") throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
      nextParentId = target.id;
    } else if (target.kind === "LINE" || target.kind === "COMMENT") {
      if (placement === "INSIDE") throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
      nextParentId = target.parentId;
    } else {
      throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
    }
  }

  const sourceBlock = sourceItems.slice(sourceIndex, sourceEnd);
  const remaining = [...sourceItems.slice(0, sourceIndex), ...sourceItems.slice(sourceEnd)];
  const remainingTargetIndex = findTargetIndex(remaining, targetId);
  const remainingTarget = remaining[remainingTargetIndex];

  let insertionIndex: number;
  if (source.kind === "SECTION") {
    insertionIndex =
      placement === "BEFORE"
        ? remainingTargetIndex
        : quoteItemBlockEnd(remaining, remainingTargetIndex);
  } else if (source.kind === "SUBSECTION") {
    if (remainingTarget.kind === "SECTION") {
      insertionIndex = quoteItemBlockEnd(remaining, remainingTargetIndex);
    } else if (remainingTarget.kind === "SUBSECTION") {
      insertionIndex =
        placement === "BEFORE"
          ? remainingTargetIndex
          : quoteItemBlockEnd(remaining, remainingTargetIndex);
    } else {
      throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
    }
  } else if (remainingTarget.kind === "SECTION") {
    insertionIndex = quoteItemBlockEnd(remaining, remainingTargetIndex);
  } else if (remainingTarget.kind === "SUBSECTION") {
    insertionIndex = quoteItemBlockEnd(remaining, remainingTargetIndex);
  } else if (remainingTarget.kind === "LINE" || remainingTarget.kind === "COMMENT") {
    insertionIndex = placement === "BEFORE" ? remainingTargetIndex : remainingTargetIndex + 1;
  } else {
    throw new Error("QUOTE_ITEM_REORDER_BLOCKED");
  }

  const block = reparentSourceBlock(sourceBlock, source, nextParentId);
  return [...remaining.slice(0, insertionIndex), ...block, ...remaining.slice(insertionIndex)];
}
