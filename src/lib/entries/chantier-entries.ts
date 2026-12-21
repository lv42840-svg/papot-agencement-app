import type { ChantierRecord } from "@/lib/chantiers/domain";
import type { EntryAttachment, EntryRecord } from "@/lib/entries/domain";

type ChantierEntryScope = Pick<ChantierRecord, "id" | "sourceEntryId" | "sourceCommercialCaseId">;

function linkedChantierEntries(
  chantier: ChantierEntryScope,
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

  return entries.filter(isLinked);
}

function entryLabel(entry: EntryRecord) {
  return entry.nextAction || entry.structuredDescription || entry.rawText;
}

export function chantierEntrySummaries(
  chantier: ChantierEntryScope,
  entries: EntryRecord[],
  sourceEntryId?: string | null,
) {
  return linkedChantierEntries(chantier, entries, sourceEntryId)
    .map((entry) => ({
      id: entry.id,
      label: entryLabel(entry),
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

export type ChantierTaskDocument = Pick<
  EntryAttachment,
  "id" | "fileName" | "contentType" | "sizeBytes" | "uploadedAt" | "uploadedByName"
> & {
  entryId: string;
  entryLabel: string;
};

export function chantierTaskDocuments(
  chantier: ChantierEntryScope,
  entries: EntryRecord[],
  sourceEntryId?: string | null,
): ChantierTaskDocument[] {
  return linkedChantierEntries(chantier, entries, sourceEntryId)
    .flatMap((entry) =>
      entry.attachments.map(
        ({ id, fileName, contentType, sizeBytes, uploadedAt, uploadedByName }) => ({
          id,
          fileName,
          contentType,
          sizeBytes,
          uploadedAt,
          uploadedByName,
          entryId: entry.id,
          entryLabel: entryLabel(entry),
        }),
      ),
    )
    .sort(
      (a, b) =>
        Date.parse(b.uploadedAt) - Date.parse(a.uploadedAt) ||
        a.fileName.localeCompare(b.fileName, "fr") ||
        a.id.localeCompare(b.id),
    );
}
