import { z } from "zod";
import { createBillingRepository } from "@/lib/billing/repository";
import { createDirectBillingDraft } from "@/lib/billing/domain";
import { prepareDirectInvoiceDocument } from "@/lib/billing/direct-invoice-editor";
import { loadBillingSources } from "@/lib/billing/sources";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { assertQuoteRevision, expectedQuoteRevision } from "@/lib/quotes/concurrency";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { initializeQuoteVatFromClient } from "@/lib/quotes/legal-details";
import { applyQuotesMutation } from "@/lib/quotes/mutations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const inputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), chantierId: z.string().uuid() }).strict(),
  z.object({ action: z.literal("prepare"), editorId: z.string().uuid() }).strict(),
]);

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const { user } = await requireModuleRequestContext("billing", "WRITE");
    await requireModuleRequestContext("quotes", "WRITE");
    const input = inputSchema.parse(await request.json());
    const editor = createQuotesRepository("direct-invoice");
    const billing = createBillingRepository();
    const source =
      input.action === "prepare"
        ? (await editor.load()).quotes.find((row) => row.id === input.editorId)
        : null;
    const chantierId = input.action === "open" ? input.chantierId : source?.commercialCaseId;
    if (!chantierId) throw new Error("BILLING_DIRECT_EDITOR_NOT_FOUND");
    const [sites, cases, clients, quotes] = await Promise.all([
      createChantiersRepository().load(),
      createCommercialRepository().load(),
      (await createClientsRepository()).load(),
      loadBillingSources(),
    ]);
    const chantier = sites.chantiers.find((row) => row.id === chantierId);
    if (!chantier) throw new Error("BILLING_DIRECT_EDITOR_NOT_FOUND");
    const affair = cases.cases.find((row) => row.id === chantier.sourceCommercialCaseId);
    const clientId = chantier.sourceCommercialCaseId ? affair?.clientId : chantier.clientId;
    const client = clients.clients.find((row) => row.id === clientId && !row.isArchived);
    if (!client || (source && source.model.clientId !== client.id)) {
      throw new Error("BILLING_MARKET_WITHOUT_CLIENT");
    }
    const assertNoMarket = (state: Awaited<ReturnType<typeof billing.load>>) => {
      if (
        quotes.some((row) => row.chantierId === chantier.id) ||
        (affair?.retainedQuoteIds.length ?? 0) > 0 ||
        (state.manualMarkets ?? []).some((row) => row.chantierId === chantier.id) ||
        (state.extras ?? []).some(
          (row) => row.chantierId === chantier.id && row.agreementStatus === "CONFIRMED",
        ) ||
        state.drafts.some((row) => row.chantierId === chantier.id && !row.directWithoutMarket)
      ) {
        throw new Error("BILLING_MARKET_SOURCE_CONFLICT");
      }
    };
    const initialBilling = await billing.load();
    if (input.action === "open") {
      assertNoMarket(initialBilling);
      const transferredIds = new Set(initialBilling.drafts.map((row) => row.requestId));
      const mutation = await editor.mutate((payload) => {
        const existing = payload.quotes.find(
          (row) =>
            row.commercialCaseId === chantier.id &&
            (row.status === "DRAFT" || row.status === "FROZEN") &&
            row.model.clientId === client.id &&
            !transferredIds.has(row.id),
        );
        if (existing) return { payload, focusQuoteId: existing.id, shouldPersist: false };
        const now = new Date();
        const issueDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris" }).format(
          now,
        );
        const actor = { userId: user.id, displayName: user.displayName };
        const created = applyQuotesMutation(
          payload,
          {
            action: "createDraft",
            commercialCaseId: chantier.id,
            quoteKind: "STANDARD",
            variantName: "Facture directe",
            issueDate,
            subject: "Facture de travaux",
            paymentTerms:
              client.paymentTerms.trim() ||
              (client.type === "PARTICULIER" ? "À réception" : "30 jours"),
          },
          actor,
          client.id,
          now,
          undefined,
          undefined,
          chantier.isTest === true,
        );
        return initializeQuoteVatFromClient(
          created.payload,
          created.focusQuoteId,
          client.defaultVatRatePercent,
          actor,
          now,
        );
      });
      const opened = mutation.payload.quotes.find((row) => row.id === mutation.focusQuoteId)!;
      return json({ editorId: opened.id, revision: opened.updatedAt });
    }

    if (!source) throw new Error("BILLING_DIRECT_EDITOR_NOT_FOUND");
    const alreadyPrepared = initialBilling.drafts.find(
      (row) => row.requestId === source.id && row.directEditorPaymentTerms,
    );
    if (alreadyPrepared) return json({ draftId: alreadyPrepared.id });
    assertNoMarket(initialBilling);
    const revision = expectedQuoteRevision(request);
    // Freeze the checked revision before transferring. Retry uses that exact
    // revision and a deterministic request ID; it cannot duplicate an invoice.
    const frozen = await editor.mutate((payload) => {
      const position = payload.quotes.findIndex((row) => row.id === source.id);
      if (position < 0) throw new Error("BILLING_DIRECT_EDITOR_NOT_FOUND");
      assertQuoteRevision(payload, source.id, revision);
      const row = payload.quotes[position];
      if (row.status !== "DRAFT" && row.status !== "FROZEN") throw new Error("QUOTE_NOT_EDITABLE");
      prepareDirectInvoiceDocument(row);
      if (row.status === "FROZEN")
        return { payload, focusQuoteId: source.id, shouldPersist: false };
      payload.quotes[position] = { ...row, status: "FROZEN" };
      return { payload, focusQuoteId: source.id };
    });
    const document = prepareDirectInvoiceDocument(
      frozen.payload.quotes.find((row) => row.id === source.id)!,
    );
    const saved = await billing.mutate((state) => {
      if (state.drafts.some((row) => row.requestId === source.id)) return state;
      assertNoMarket(state);
      const draft = createDirectBillingDraft(
        {
          chantierId: chantier.id,
          commercialCaseId: chantier.sourceCommercialCaseId,
          clientId: client.id,
          clientName: clientDisplayName(client),
          affairName: chantier.name,
        },
        { requestId: source.id, documentLines: document.documentLines },
        user.displayName,
      );
      return {
        ...state,
        drafts: [
          ...state.drafts,
          {
            ...draft,
            label: document.label,
            directEditorPaymentTerms: document.paymentTerms,
            ...(document.customerDiscountCents
              ? { directEditorDiscountCents: document.customerDiscountCents }
              : {}),
          },
        ],
      };
    });
    const draft = saved.drafts.find(
      (row) => row.requestId === source.id && row.directEditorPaymentTerms,
    );
    if (!draft) throw new Error("BILLING_DIRECT_EDITOR_NOT_FOUND");
    return json({ draftId: draft.id });
  } catch (error) {
    const code =
      error instanceof z.ZodError
        ? "BILLING_DOCUMENT_INVALID"
        : error instanceof Error
          ? error.message
          : "BILLING_DIRECT_EDITOR_FAILED";
    return json(
      { error: code },
      desktopRequestErrorStatus(code) ?? (code.endsWith("NOT_FOUND") ? 404 : 409),
    );
  }
}
