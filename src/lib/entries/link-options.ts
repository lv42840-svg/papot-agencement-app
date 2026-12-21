export type EntryLinkOption = { id: string; label: string };
export type EntryProjectOption = EntryLinkOption & {
  clientId: string | null;
  clientName: string;
  historicalClientName?: string;
  chantierId: string | null;
  commercialCaseId: string | null;
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function searchEntryOptions(options: EntryLinkOption[], query: string) {
  const tokens = normalize(query).trim().split(/\s+/).filter(Boolean);
  return options.filter((option) => {
    const label = normalize(option.label);
    return tokens.every((token) => label.includes(token));
  });
}
