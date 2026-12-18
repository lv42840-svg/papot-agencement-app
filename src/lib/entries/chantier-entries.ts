import type { ChantierRecord } from "@/lib/chantiers/domain";
import type { EntryRecord } from "@/lib/entries/domain";

export function chantierEntrySummaries(
  chantier: Pick<ChantierRecord, "id" | "sourceEntryId" | "sourceCommercialCaseId">,
  entries: EntryRecord[],
  sourceEntryId?: string | null,
) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  function isLinked(entry: EntryRecord) {
    const visited = new Set<string>();
    let current: EntryRecord | undefined = entry;
    while (current && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.chantierId) return current.chantierId === chantier.id;
      if (current.commercialCaseId)
        return current.commercialCaseId === chantier.sourceCommercialCaseId;
      if (current.history.some((event) => event.type === "LINK_UPDATED")) return false;
      if (current.id === chantier.sourceEntryId || current.id === sourceEntryId) return true;
      current = current.parentEntryId ? byId.get(current.parentEntryId) : undefined;
    }
    return false;
  }

  return entries
    .filter(isLinked)
    .map((entry) => ({
      id: entry.id,
      label: entry.nextAction || entry.structuredDescription || entry.rawText,
      assignee: entry.assigneeName,
      dueDate: entry.dueDate,
      priority: entry.priority,
      status: entry.status,
    }))
    .sort(
      (a, b) =>
        Number(a.status === "DONE") - Number(b.status === "DONE") ||
        Number(b.priority === "URGENT") - Number(a.priority === "URGENT") ||
        (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999"),
    );
}

export type ChantierEntrySummary = ReturnType<typeof chantierEntrySummaries>[number];
