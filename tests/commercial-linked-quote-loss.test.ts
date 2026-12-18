import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { applyCommercialMutation } from "../src/lib/commercial/mutations";
import { commercialCaseSchema, type CommercialPayload } from "../src/lib/commercial/domain";
import { canCloseAfterLinkedQuoteLoss } from "../src/lib/commercial/linked-quote-loss";

const caseId = randomUUID();
const quoteId = randomUUID();
const linkedChantierId = randomUUID();
const now = new Date("2026-12-18T16:17:00Z");
const actor = { userId: randomUUID(), displayName: "Test" };
const input = { action: "setQuoteLost" as const, caseId, quoteId, linkedChantierId, lost: true };

function fixture(): CommercialPayload {
  return {
    schemaVersion: 2,
    cases: [
      commercialCaseSchema.parse({
        id: caseId,
        name: "Affaire essai",
        clientName: "Client essai",
        siteLabel: null,
        contactName: null,
        contactPhone: null,
        contactEmail: null,
        description: null,
        nextAction: null,
        status: "SENT",
        reviewDate: "2026-12-21",
        expectedConfirmationDate: null,
        plannedInstallDate: null,
        confirmedAt: null,
        closedAt: null,
        closingReason: null,
        documents: [],
        history: [],
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        createdByName: "Test",
        updatedByName: "Test",
        forecastQuoteIds: [quoteId],
        provisionHours: { be: 1, workshop: 2, install: 3 },
      }),
    ],
  };
}

describe("clôture du suivi après un devis rattaché perdu", () => {
  it("archive la même affaire sans effacer l’historique puis la rouvre sur réactivation", () => {
    const source = fixture();
    const disposition = { closeAfterLinkedQuoteLoss: true };
    const lost = applyCommercialMutation(source, input, actor, now, disposition).payload;
    expect(lost.cases[0]).toMatchObject({
      id: caseId,
      status: "LOST",
      linkedQuoteLossClosure: { quoteId, previousStatus: "SENT" },
      lostQuoteIds: [quoteId],
      forecastQuoteIds: [],
      provisionHours: { be: 0, workshop: 0, install: 0 },
    });
    expect(lost.cases[0].history.some((event) => event.type === "CLOSED")).toBe(true);
    const restored = applyCommercialMutation(lost, { ...input, lost: false }, actor, now).payload;
    expect(restored.cases[0]).toMatchObject({
      status: "SENT",
      closedAt: null,
      lostQuoteIds: [],
      forecastQuoteIds: [],
      reviewDate: "2026-12-21",
    });
    expect(restored.cases[0].linkedQuoteLossClosure).toBeUndefined();
  });

  it("ne ferme pas les affaires avec un autre devis, un engagement ou un chantier propre", () => {
    const affair = fixture().cases[0];
    const current = { commercialCaseId: caseId, id: quoteId, status: "SENT" as const };
    const sibling = { ...current, id: randomUUID() };
    expect(canCloseAfterLinkedQuoteLoss(affair, quoteId, [current], [])).toBe(true);
    expect(canCloseAfterLinkedQuoteLoss(affair, quoteId, [current, sibling], [])).toBe(false);
    expect(
      canCloseAfterLinkedQuoteLoss(
        affair,
        quoteId,
        [current, { ...sibling, status: "SUPERSEDED" }],
        [],
      ),
    ).toBe(true);
    expect(
      canCloseAfterLinkedQuoteLoss(
        affair,
        quoteId,
        [current],
        [{ sourceCommercialCaseId: caseId, status: "ACTIVE" }],
      ),
    ).toBe(false);
    expect(
      canCloseAfterLinkedQuoteLoss(
        { ...affair, retainedQuoteIds: [randomUUID()] },
        quoteId,
        [current],
        [],
      ),
    ).toBe(false);
    expect(applyCommercialMutation(fixture(), input, actor, now).payload.cases[0].status).toBe(
      "SENT",
    );
  });
});
