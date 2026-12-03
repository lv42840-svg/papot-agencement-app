import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireSpecialPermission } from "@/lib/auth/permissions";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { commercialParisDateKey, isCommercialActive } from "@/lib/commercial/domain";
import { applyCommercialMutation } from "@/lib/commercial/mutations";
import { startQuoteCommercialWorkflow } from "@/lib/quotes/commercial-bridge";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import {
  assertQuoteRevision,
  expectedQuoteRevision,
  quoteConcurrencyStatus,
} from "@/lib/quotes/concurrency";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { createQuoteVariant, createQuoteVersion, duplicateQuote } from "@/lib/quotes/lifecycle";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ quoteId: string }> };

const lifecycleSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("createVersion") }).strict(),
  z.object({ action: z.literal("createVariant") }).strict(),
  z
    .object({
      action: z.literal("duplicateQuote"),
      clientId: z.string().uuid(),
      draftId: z.string().uuid(),
    })
    .strict(),
]);

// Scope the retry identifier to this source, target and actor. It cannot pick an existing affair.
function duplicationId(sourceId: string, clientId: string, actorId: string, requestId: string) {
  const hex = createHash("sha256")
    .update([sourceId, clientId, actorId, requestId].join(":"))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function statusFor(code: string): number {
  const requestStatus = desktopRequestErrorStatus(code);
  if (requestStatus) return requestStatus;
  const concurrencyStatus = quoteConcurrencyStatus(code);
  if (concurrencyStatus) return concurrencyStatus;
  if (code === "QUOTE_NOT_FOUND" || code === "QUOTE_AFFAIR_NOT_FOUND") return 404;
  if (code === "SPECIAL_PERMISSION_FORBIDDEN") return 403;
  if (
    code === "QUOTE_VERSION_SOURCE_OUTDATED" ||
    code === "QUOTE_VERSION_SOURCE_CLOSED" ||
    code === "QUOTE_DUPLICATION_CONFLICT" ||
    code === "QUOTE_VARIANT_NAME_UNAVAILABLE"
  ) {
    return 409;
  }
  return 400;
}

export async function POST(request: Request, context: RouteContext) {
  try {
    const { quoteId } = await context.params;
    const requestContext = await requireModuleRequestContext("quotes", "WRITE");
    const input = lifecycleSchema.parse(await request.json());
    const actor = {
      userId: requestContext.user.id,
      displayName: requestContext.user.displayName,
    };
    const repository = createQuotesRepository();
    const expectedRevision = expectedQuoteRevision(request);
    let destination: Parameters<typeof duplicateQuote>[4];
    if (input.action === "duplicateQuote") {
      const commercial = createCommercialRepository();
      const clients = await createClientsRepository();
      const [quotes, affairs, customerData] = await Promise.all([
        repository.load(),
        commercial.load(),
        clients.load(),
      ]);
      const source = assertQuoteRevision(quotes, quoteId, expectedRevision);
      const affair = affairs.cases.find((item) => item.id === source.commercialCaseId);
      if (!affair) throw new Error("QUOTE_AFFAIR_NOT_FOUND");
      const client = customerData.clients.find(
        (item) => item.id === input.clientId && !item.isArchived,
      );
      if (!client) throw new Error("QUOTE_CLIENT_UNAVAILABLE");
      const draftId = duplicationId(quoteId, client.id, actor.userId, input.draftId);
      const clientChanged = client.id !== source.model.clientId;
      const newAffair =
        clientChanged || client.id !== affair.clientId || !isCommercialActive(affair);
      const now = new Date();
      let commercialCaseId = affair.id;
      if (newAffair) {
        const commercialContext = await requireModuleRequestContext("commercial", "WRITE");
        await requireSpecialPermission(commercialContext.user, "commercial.create");
        const originalCustomer = customerData.clients.find(
          (item) => item.id === source.model.clientId,
        );
        const siteAddress =
          affair.siteAddressOverride ??
          (originalCustomer
            ? {
                addressLine1: originalCustomer.addressLine1,
                addressLine2: originalCustomer.addressLine2,
                postalCode: originalCustomer.postalCode,
                city: originalCustomer.city,
              }
            : null);
        const expectedCaseId = draftId;
        await commercial.mutate((payload) => {
          const existing = payload.cases.find((item) => item.id === expectedCaseId);
          if (existing) {
            if (existing.clientId !== client.id || !isCommercialActive(existing)) {
              throw new Error("QUOTE_DUPLICATION_CONFLICT");
            }
            return { payload, focusCaseId: expectedCaseId, shouldPersist: false };
          }
          const created = applyCommercialMutation(
            payload,
            {
              action: "create",
              name: affair.name,
              clientName: clientDisplayName(client),
              siteLabel: affair.siteLabel ?? "",
              siteAddressOverride: siteAddress,
              reviewDate: commercialParisDateKey(now),
              description: "",
              nextAction: "",
              isTest: source.isTest === true || affair.isTest === true,
            },
            actor,
            now,
          );
          const createdAffair = created.payload.cases.find(
            (item) => item.id === created.focusCaseId,
          );
          if (!createdAffair) throw new Error("QUOTE_DUPLICATION_CONFLICT");
          createdAffair.id = expectedCaseId;
          createdAffair.clientId = client.id;
          const started = startQuoteCommercialWorkflow(
            created.payload,
            expectedCaseId,
            actor.displayName,
            commercialParisDateKey(now),
            actor,
            now,
          ).payload.cases.find((item) => item.id === expectedCaseId);
          if (!started) throw new Error("QUOTE_DUPLICATION_CONFLICT");
          return {
            payload: { ...payload, cases: [started, ...payload.cases] },
            focusCaseId: expectedCaseId,
          };
        });
        commercialCaseId = expectedCaseId;
      }
      destination = {
        commercialCaseId,
        clientId: client.id,
        draftId,
        paymentTerms: clientChanged
          ? client.paymentTerms ||
            (client.type === "PARTICULIER" ? "À réception de facture" : "30 jours date de facture")
          : undefined,
      };
    }
    const mutation = await repository.mutate((payload) => {
      assertQuoteRevision(payload, quoteId, expectedRevision);
      if (destination) {
        const existing = payload.quotes.find((item) => item.id === destination?.draftId);
        if (existing) {
          if (
            existing.commercialCaseId !== destination.commercialCaseId ||
            existing.model.clientId !== destination.clientId ||
            existing.status !== "DRAFT" ||
            existing.createdByName !== actor.displayName
          ) {
            throw new Error("QUOTE_DUPLICATION_CONFLICT");
          }
          return { payload, focusQuoteId: existing.id, shouldPersist: false };
        }
      }
      if (input.action === "createVersion") return createQuoteVersion(payload, quoteId, actor);
      if (input.action === "createVariant") return createQuoteVariant(payload, quoteId, actor);
      return duplicateQuote(payload, quoteId, actor, new Date(), destination);
    });
    return NextResponse.json(
      { payload: mutation.payload, focusQuoteId: mutation.focusQuoteId },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "QUOTE_LIFECYCLE_FAILED";
    return NextResponse.json({ error: code }, { status: statusFor(code) });
  }
}
