import { describe, expect, it } from "vitest";
import { chantierRecordSchema } from "../src/lib/chantiers/domain";
import {
  eligibleExternalQuoteReferences,
  resolveExternalQuoteReference,
} from "../src/lib/chantiers/external-quote-references";
import { applyChantierMutation } from "../src/lib/chantiers/mutations";
import { commercialCaseSchema } from "../src/lib/commercial/domain";
import { nativeQuoteRecordSchema } from "../src/lib/quotes/store";

const clientId = crypto.randomUUID();
const otherClientId = crypto.randomUUID();
const ownAffairId = crypto.randomUUID();
const otherAffairId = crypto.randomUUID();
const outsiderAffairId = crypto.randomUUID();
const siteId = crypto.randomUUID();
const now = "2026-12-18T12:00:00.000Z";
const actor = { userId: crypto.randomUUID(), displayName: "Papot Test" };
const hours = { be: 1, workshop: 2, install: 3 };

function affair(id: string, linkedClientId = clientId) {
  return commercialCaseSchema.parse({
    id,
    name: id === ownAffairId ? "Travaux principaux" : "Complément client",
    clientId: linkedClientId,
    clientName: "Client de test",
    siteLabel: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    description: null,
    nextAction: null,
    status: "CHIFFRAGE",
    reviewDate: null,
    expectedConfirmationDate: null,
    plannedInstallDate: null,
    confirmedAt: null,
    closedAt: null,
    closingReason: null,
    documents: [],
    createdAt: now,
    updatedAt: now,
    createdByName: actor.displayName,
    updatedByName: actor.displayName,
    history: [],
  });
}

function quote(affairId: string, billedClientId = clientId, status = "DRAFT") {
  const id = crypto.randomUUID();
  return nativeQuoteRecordSchema.parse({
    id,
    commercialCaseId: affairId,
    variantName: "Base",
    version: 1,
    status,
    model: {
      id,
      clientId: billedClientId,
      subject: "Complément du même client",
      issueDate: "2026-12-18",
      validityDays: 30,
      paymentTerms: "30 jours",
      items: [],
    },
    createdAt: now,
    updatedAt: now,
    createdByName: actor.displayName,
    updatedByName: actor.displayName,
  });
}

function site(sourceCommercialCaseId: string | null = ownAffairId) {
  return chantierRecordSchema.parse({
    id: siteId,
    ...(sourceCommercialCaseId === null ? { clientId } : {}),
    sourceCommercialCaseId,
    sourceEntryId: null,
    name: "Chantier de test",
    clientName: "Client de test",
    number: "2026-001",
    reference: null,
    companyName: null,
    siteLabel: null,
    contactName: null,
    contactPhone: null,
    contactEmail: null,
    description: null,
    nextAction: null,
    status: "ACTIVE",
    plannedInstallDate: null,
    launchYear: 2026,
    launchDocuments: {
      quote: "PRESENT",
      signedQuote: "MISSING_DECLARED",
      costing: "MISSING_DECLARED",
    },
    signedQuoteReminder: true,
    plannedHours: hours,
    actualHours: { be: 0, workshop: 0, install: 0 },
    launchedAt: now,
    launchedByName: actor.displayName,
    completedAt: null,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    updatedByName: actor.displayName,
    history: [],
  });
}

describe("devis d’une autre affaire comme référence documentaire", () => {
  const ownAffair = affair(ownAffairId);
  const externalAffair = affair(otherAffairId);
  const outsiderAffair = affair(outsiderAffairId, otherClientId);
  const external = quote(otherAffairId);
  const own = quote(ownAffairId);
  const otherClient = quote(outsiderAffairId, otherClientId);
  const cancelled = quote(otherAffairId, clientId, "CANCELLED");
  const lost = quote(otherAffairId);
  const data = {
    cases: [ownAffair, { ...externalAffair, lostQuoteIds: [lost.id] }, outsiderAffair],
    quotes: [own, external, otherClient, cancelled, lost],
  };

  it("offre les devis d’une autre affaire du même client, même pour un chantier direct", () => {
    expect(eligibleExternalQuoteReferences(site(), data).map((item) => item.quote.id)).toEqual([
      external.id,
    ]);
    expect(eligibleExternalQuoteReferences(site(null), data).map((item) => item.quote.id)).toEqual([
      own.id,
      external.id,
    ]);
  });

  it("enregistre une seule référence, ne touche ni le devis ni les données financières", () => {
    const original = site();
    const source = { schemaVersion: 1 as const, chantiers: [original] };
    const sourceDocuments = structuredClone(data);
    const input = {
      action: "linkExternalQuote" as const,
      chantierId: siteId,
      quoteId: external.id,
    };
    const added = applyChantierMutation(source, input, actor, undefined, data).payload;
    const updated = added.chantiers[0];
    expect(updated).toMatchObject({
      externalQuoteRefs: [{ quoteId: external.id, commercialCaseId: otherAffairId }],
      sourceCommercialCaseId: ownAffairId,
      initialRetainedQuoteIds: [],
      plannedHours: hours,
      operational: original.operational,
      launchDocuments: original.launchDocuments,
      signedQuoteReminder: true,
    });
    expect(data).toEqual(sourceDocuments);
    expect(updated.history.at(-1)?.type).toBe("EXTERNAL_QUOTE_LINKED");
    expect(eligibleExternalQuoteReferences(updated, data)).toEqual([]);
    expect(applyChantierMutation(added, input, actor, undefined, data).payload).toEqual(added);

    const removed = applyChantierMutation(
      added,
      { action: "unlinkExternalQuote", chantierId: siteId, quoteId: external.id },
      actor,
    ).payload;
    expect(removed.chantiers[0].externalQuoteRefs).toEqual([]);
    expect(removed.chantiers[0].history.at(-1)?.type).toBe("EXTERNAL_QUOTE_UNLINKED");
    expect(data).toEqual(sourceDocuments);
  });

  it("applique les garde-fous sur le serveur et aux liens devenus incohérents", () => {
    const link = (quoteId: string, ch = site()) =>
      applyChantierMutation(
        { schemaVersion: 1, chantiers: [ch] },
        { action: "linkExternalQuote", chantierId: siteId, quoteId },
        actor,
        undefined,
        data,
      );
    expect(() => link(otherClient.id)).toThrow("CHANTIER_EXTERNAL_QUOTE_CLIENT_OR_AFFAIR_INVALID");
    expect(() => link(own.id)).toThrow("CHANTIER_EXTERNAL_QUOTE_CLIENT_OR_AFFAIR_INVALID");
    expect(() => link(cancelled.id)).toThrow("CHANTIER_EXTERNAL_QUOTE_INACTIVE");
    expect(() => link(lost.id)).toThrow("CHANTIER_EXTERNAL_QUOTE_INACTIVE");
    expect(() => link(crypto.randomUUID())).toThrow("CHANTIER_EXTERNAL_QUOTE_NOT_FOUND");
    expect(() => link(external.id, { ...site(), status: "ARCHIVED" })).toThrow(
      "CHANTIER_ARCHIVED_READ_ONLY",
    );
    expect(() => link(external.id, { ...site(), status: "CANCELLED" })).toThrow(
      "CHANTIER_CANCELLED_READ_ONLY",
    );
    expect(resolveExternalQuoteReference(site(), data, external.id, outsiderAffairId)).toBeNull();
    expect(resolveExternalQuoteReference(site(null), data, otherClient.id)).toBeNull();
  });
});
