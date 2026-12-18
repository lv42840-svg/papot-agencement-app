import { describe, expect, it } from "vitest";
import {
  commercialDocumentSchema,
  createInitialCommercialPayload,
} from "../src/lib/commercial/domain";
import { applyCommercialMutation } from "../src/lib/commercial/mutations";
import type { QuoteStatus } from "../src/lib/quotes/domain";
import { quoteIsPendingReview } from "../src/lib/quotes/pending-review";

const now = new Date("2026-12-18T12:00:00Z");
const actor = { userId: crypto.randomUUID(), displayName: "Test" };
const affair = applyCommercialMutation(
  createInitialCommercialPayload(),
  {
    action: "create",
    name: "Affaire de test",
    clientName: "",
    siteLabel: "",
    description: "",
    nextAction: "",
    reviewDate: "2026-12-18",
  },
  actor,
  now,
).payload.cases[0];
const quoteId = crypto.randomUUID();
const otherQuoteId = crypto.randomUUID();
const quote = (status: QuoteStatus = "SENT") => ({
  id: quoteId,
  commercialCaseId: affair.id,
  status,
});

describe("Devis à valider", () => {
  it.each<QuoteStatus>(["DRAFT", "SENT"])("lists a pending %s quote", (status) => {
    expect(quoteIsPendingReview(quote(status), affair)).toBe(true);
  });

  it.each<QuoteStatus>(["FROZEN", "ACCEPTED", "REJECTED", "CANCELLED", "SUPERSEDED"])(
    "does not list a %s quote",
    (status) => {
      expect(quoteIsPendingReview(quote(status), affair)).toBe(false);
    },
  );

  it("uses the affaire's lost and retained quote ids independently of the quote status", () => {
    expect(quoteIsPendingReview(quote(), { ...affair, lostQuoteIds: [quoteId] })).toBe(false);
    expect(quoteIsPendingReview(quote(), { ...affair, retainedQuoteIds: [quoteId] })).toBe(false);
    expect(
      quoteIsPendingReview(quote(), {
        ...affair,
        status: "CONFIRMED",
        lostQuoteIds: [otherQuoteId],
        retainedQuoteIds: [otherQuoteId],
      }),
    ).toBe(true);
  });

  it("excludes a quote linked to a signed copy but not one linked to an unsigned copy", () => {
    const signed = commercialDocumentSchema.parse({
      id: crypto.randomUUID(),
      fileName: "devis.pdf",
      contentType: "application/pdf",
      sizeBytes: 1,
      sha256: "a".repeat(64),
      storagePath: "/test/devis.pdf",
      category: "QUOTE",
      versionLabel: null,
      variantLabel: null,
      isCurrent: true,
      isSignedQuote: true,
      signedQuoteId: quoteId,
      uploadedAt: now.toISOString(),
      uploadedByName: actor.displayName,
    });
    expect(quoteIsPendingReview(quote(), { ...affair, documents: [signed] })).toBe(false);
    expect(
      quoteIsPendingReview(quote(), {
        ...affair,
        documents: [{ ...signed, signedQuoteId: otherQuoteId }],
      }),
    ).toBe(true);
    expect(
      quoteIsPendingReview(quote(), {
        ...affair,
        documents: [{ ...signed, isSignedQuote: false }],
      }),
    ).toBe(true);
  });

  it("does not present quotes from lost, abandoned or unavailable affairs as actionable", () => {
    expect(quoteIsPendingReview(quote(), { ...affair, status: "LOST" })).toBe(false);
    expect(quoteIsPendingReview(quote(), { ...affair, status: "ABANDONED" })).toBe(false);
    expect(quoteIsPendingReview(quote(), { ...affair, id: crypto.randomUUID() })).toBe(false);
    expect(quoteIsPendingReview(quote(), undefined)).toBe(false);
  });
});
