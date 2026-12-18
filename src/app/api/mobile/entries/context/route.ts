import { NextResponse } from "next/server";
import { requireModuleRequestContext } from "@/lib/auth/module-request-context";
import { hasModuleAccess } from "@/lib/auth/permissions";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { isCommercialClosed } from "@/lib/commercial/domain";
import { createEntriesRepository } from "@/lib/entries/create-repository";
import { activeTags } from "@/lib/entries/domain";
import type { EntryProjectOption } from "@/lib/entries/link-options";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { user } = await requireModuleRequestContext("capture", "READ");
    const canReadChantiers = await hasModuleAccess(user.id, "chantiers", "READ");
    const [clientsPayload, commercialPayload, entriesPayload, chantiersPayload] = await Promise.all(
      [
        createClientsRepository().then((repository) => repository.load()),
        createCommercialRepository().load(),
        createEntriesRepository().then((repository) => repository.load()),
        canReadChantiers ? createChantiersRepository().load() : null,
      ],
    );

    const clients = clientsPayload.clients
      .filter((client) => !client.isArchived)
      .map((client) => ({ id: client.id, name: clientDisplayName(client) }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr-FR", { sensitivity: "base" }));

    const cases = commercialPayload.cases
      .filter((item) => !isCommercialClosed(item))
      .map((item) => ({
        id: item.id,
        name: item.name,
        clientId: item.clientId ?? null,
        clientName: item.clientName ?? "",
        status: item.status,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, "fr-FR", { sensitivity: "base" }));

    const chantiers = (chantiersPayload?.chantiers ?? []).filter(
      (item) => item.status === "ACTIVE",
    );
    const launchedCases = new Set(chantiers.map((item) => item.sourceCommercialCaseId));
    const affairsById = new Map(commercialPayload.cases.map((item) => [item.id, item]));
    const projects: EntryProjectOption[] = [
      ...chantiers.map((item) => {
        const affair = item.sourceCommercialCaseId
          ? affairsById.get(item.sourceCommercialCaseId)
          : undefined;
        const clientName = item.clientName || affair?.clientName || "";
        return {
          id: `chantier:${item.id}`,
          label: [item.number, item.name, clientName, item.siteLabel].filter(Boolean).join(" · "),
          clientId: item.clientId ?? affair?.clientId ?? null,
          clientName,
          chantierId: item.id,
          commercialCaseId: item.sourceCommercialCaseId,
        };
      }),
      ...cases
        .filter((item) => !launchedCases.has(item.id))
        .map((item) => ({
          id: `affaire:${item.id}`,
          label: [item.name, item.clientName, "Affaire"].filter(Boolean).join(" · "),
          clientId: item.clientId,
          clientName: item.clientName,
          chantierId: null,
          commercialCaseId: item.id,
        })),
    ].sort((a, b) =>
      a.label.localeCompare(b.label, "fr-FR", { sensitivity: "base", numeric: true }),
    );

    return NextResponse.json(
      { clients, cases, projects, tags: activeTags(entriesPayload) },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "MOBILE_ENTRY_CONTEXT_FAILED";
    return NextResponse.json({ error: code }, { status: 400 });
  }
}
