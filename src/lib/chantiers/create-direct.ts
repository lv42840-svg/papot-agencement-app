import { randomUUID } from "node:crypto";
import { z } from "zod";
import { clientDisplayName, type ClientRecord } from "@/lib/clients/domain";
import { chantierRecordSchema, type ChantiersPayload } from "./domain";

export const createDirectChantierSchema = z.object({
  requestId: z.string().uuid(),
  clientId: z.string().uuid(),
  name: z.string().trim().min(1).max(240),
});

export function createDirectChantier(
  payload: ChantiersPayload,
  input: z.infer<typeof createDirectChantierSchema>,
  client: ClientRecord,
  actorName: string,
  now = new Date(),
) {
  if (client.id !== input.clientId || client.isArchived)
    throw new Error("CHANTIER_CLIENT_NOT_FOUND");
  const existing = payload.chantiers.find((site) => site.id === input.requestId);
  if (existing) {
    if (
      existing.sourceCommercialCaseId ||
      existing.clientId !== client.id ||
      existing.name !== input.name
    )
      throw new Error("CHANTIER_CREATE_CONFLICT");
    return { payload, focusChantierId: existing.id, shouldPersist: false };
  }
  const launchYear = now.getFullYear();
  const sequence =
    payload.chantiers.reduce((max, site) => {
      if (site.launchYear !== launchYear) return max;
      const number = Number(site.number?.split("-").at(-1));
      return Number.isSafeInteger(number) ? Math.max(max, number) : max;
    }, 0) + 1;
  const at = now.toISOString();
  const contact = client.contacts.find((item) => item.isPrimary);
  const emptyHours = { be: 0, workshop: 0, install: 0 };
  const chantier = chantierRecordSchema.parse({
    id: input.requestId,
    sourceCommercialCaseId: null,
    sourceEntryId: null,
    clientId: client.id,
    number: `${launchYear}-${String(sequence).padStart(3, "0")}`,
    name: input.name,
    reference: input.name,
    clientName: clientDisplayName(client),
    companyName: client.companyName || null,
    siteLabel: null,
    contactName: contact ? [contact.firstName, contact.lastName].filter(Boolean).join(" ") : null,
    contactPhone: contact?.phone || client.phone || null,
    contactEmail: contact?.email || client.email || null,
    description: null,
    nextAction: null,
    status: "ACTIVE",
    plannedInstallDate: null,
    launchYear,
    launchDocuments: {
      quote: "MISSING_DECLARED",
      signedQuote: "MISSING_DECLARED",
      costing: "MISSING_DECLARED",
    },
    signedQuoteReminder: false,
    plannedHours: emptyHours,
    actualHours: emptyHours,
    launchedAt: at,
    launchedByName: actorName,
    completedAt: null,
    archivedAt: null,
    createdAt: at,
    updatedAt: at,
    updatedByName: actorName,
    history: [
      {
        id: randomUUID(),
        type: "LAUNCHED",
        at,
        actorName,
        summary: "Chantier créé directement, sans affaire ni devis.",
      },
    ],
  });
  return {
    payload: { ...payload, chantiers: [chantier, ...payload.chantiers] },
    focusChantierId: chantier.id,
  };
}
