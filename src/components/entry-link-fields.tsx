"use client";

import { EntrySearchPicker } from "./entry-search-picker";
import type { EntryProjectOption } from "@/lib/entries/link-options";

export type EntryLink = { clientId: string; commercialCaseId: string; chantierId: string };
export type EntryLinkContext = {
  clients: Array<{ id: string; name: string }>;
  projects: EntryProjectOption[];
};

export function EntryLinkFields({
  context,
  value,
  onChange,
  disabled,
}: {
  context: EntryLinkContext;
  value: EntryLink;
  onChange: (link: EntryLink) => void;
  disabled?: boolean;
}) {
  const activeProject = context.projects.find((item) =>
    value.chantierId
      ? item.chantierId === value.chantierId
      : value.commercialCaseId && item.commercialCaseId === value.commercialCaseId,
  );
  const projects = context.projects.filter(
    (item) => !value.clientId || item.clientId === value.clientId || item.id === activeProject?.id,
  );

  return (
    <>
      <EntrySearchPicker
        label="Client"
        value={value.clientId}
        options={context.clients.map((client) => ({ id: client.id, label: client.name }))}
        placeholder="Rechercher un client…"
        disabled={disabled}
        onChange={(clientId) => onChange({ clientId, commercialCaseId: "", chantierId: "" })}
      />
      <EntrySearchPicker
        label="Chantier ou affaire"
        value={activeProject?.id ?? (value.chantierId || value.commercialCaseId)}
        options={projects}
        placeholder="Rechercher par nom ou numéro…"
        disabled={disabled}
        onChange={(id) => {
          const selected = context.projects.find((item) => item.id === id);
          onChange({
            clientId: selected?.clientId ?? (selected ? "" : value.clientId),
            commercialCaseId: selected?.commercialCaseId ?? "",
            chantierId: selected?.chantierId ?? "",
          });
        }}
      />
      {activeProject?.historicalClientName ? (
        <p role="status">
          Client à vérifier : le dossier indique « {activeProject.historicalClientName} », mais la
          fiche rattachée est « {activeProject.clientName} ».
        </p>
      ) : null}
    </>
  );
}
