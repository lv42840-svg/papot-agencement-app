import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { commercialSpecialPermissionForMutation } from "@/lib/auth/action-permissions";
import { hasEffectiveSpecialPermission, requireSpecialPermission } from "@/lib/auth/permissions";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { resolveExternalQuoteReference } from "@/lib/chantiers/external-quote-references";
import type { ChantiersPayload } from "@/lib/chantiers/domain";
import { withBusinessTransaction } from "@/lib/server-db/business-transaction";
import { canCloseAfterLinkedQuoteLoss } from "@/lib/commercial/linked-quote-loss";
import type { ClientsRepository } from "@/lib/clients/repository";
import {
  hydrateCommercialPayloadWithCanonicalClients,
  listCanonicalCommercialClients,
  resolveCommercialClient,
  type ResolvedCommercialClient,
} from "@/lib/commercial/client-integration";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import {
  applyCommercialAutomaticTransitions,
  type CommercialPayload,
} from "@/lib/commercial/domain";
import {
  applyCommercialMutation,
  assertCommercialRevision,
  commercialMutationSchema,
  listCommercialPeople,
  type CommercialMutation,
  type CommercialMutationResult,
} from "@/lib/commercial/mutations";
import { isCommercialQuoteCommitted } from "@/lib/commercial/lost-quotes";
import { CommercialRepositoryError, type CommercialRepository } from "@/lib/commercial/repository";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { createPlanningRepository } from "@/lib/planning/create-repository";
import {
  clearPlanningProvisionForCommercialCase,
  syncPlanningPotentialOrderForCommercialCase,
} from "@/lib/planning/mutations";
import {
  assertForecastQuoteSelection,
  effectiveCommercialForecastHours,
} from "@/lib/commercial/forecast-quotes";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import {
  validateAdditionalRetainedQuote,
  validateRetainedQuoteSelection,
} from "@/lib/quotes/retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Owner = { userId: string; deviceId: string; displayName: string };
type RawRequest = Record<string, unknown>;

function noStoreJson(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function rawString(raw: RawRequest, key: string): string | undefined {
  const value = raw[key];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function confirmationRequested(input: CommercialMutation): boolean {
  return (
    (input.action === "setStatus" && input.status === "CONFIRMED") ||
    (input.action === "recordFollowUp" && input.nextStatus === "CONFIRMED")
  );
}

function caseIdForMutation(input: CommercialMutation): string | null {
  if (input.action === "create") return null;
  return "caseId" in input ? input.caseId : null;
}

function closureRequested(input: CommercialMutation): boolean {
  return (
    input.action === "close" ||
    (input.action === "recordFollowUp" &&
      (input.nextStatus === "LOST" || input.nextStatus === "ABANDONED"))
  );
}

function planningProvisionMustBeCleared(input: CommercialMutation): boolean {
  return (
    input.action === "close" ||
    input.action === "reopen" ||
    (input.action === "recordFollowUp" &&
      (input.nextStatus === "LOST" || input.nextStatus === "ABANDONED"))
  );
}

async function validateAdditionalQuoteRetention(input: CommercialMutation): Promise<void> {
  if (input.action !== "retainAdditionalQuote") return;
  const quotes = await createQuotesRepository().load();
  validateAdditionalRetainedQuote(quotes, input.caseId, input.quoteId);
}

async function validateConfirmationQuoteSelection(
  input: CommercialMutation,
  lostQuoteIds?: readonly string[],
): Promise<void> {
  let caseId: string;
  let retainedQuoteIds: string[];
  let confirmWithoutQuote: boolean;

  if (input.action === "setStatus" && input.status === "CONFIRMED") {
    caseId = input.caseId;
    retainedQuoteIds = input.retainedQuoteIds ?? [];
    confirmWithoutQuote = input.confirmWithoutQuote === true;
  } else if (input.action === "recordFollowUp" && input.nextStatus === "CONFIRMED") {
    caseId = input.caseId;
    retainedQuoteIds = input.retainedQuoteIds ?? [];
    confirmWithoutQuote = input.confirmWithoutQuote === true;
  } else {
    return;
  }

  const quotes = await createQuotesRepository().load();
  validateRetainedQuoteSelection(
    quotes,
    caseId,
    retainedQuoteIds,
    confirmWithoutQuote,
    lostQuoteIds,
  );
}

function linkResolvedClient(
  mutation: CommercialMutationResult,
  resolvedClient: ResolvedCommercialClient,
  actorName: string,
): void {
  if (!mutation.focusCaseId) return;
  const item = mutation.payload.cases.find((candidate) => candidate.id === mutation.focusCaseId);
  if (!item) throw new Error("COMMERCIAL_CASE_NOT_FOUND");

  const previousClientId = item.clientId ?? null;
  const previousName = item.clientName ?? null;
  item.clientId = resolvedClient.id;
  item.primaryContactId = null;
  item.clientName = resolvedClient.displayName;

  if (previousClientId !== resolvedClient.id || previousName !== resolvedClient.displayName) {
    item.history.push({
      id: randomUUID(),
      type: "CLIENT_LINKED",
      at: new Date().toISOString(),
      actorName,
      summary: `Client lié : ${resolvedClient.displayName}.`,
    });
  }
}

async function snapshot(
  payload: CommercialPayload,
  owner: Owner,
  canWrite: boolean,
  user: { id: string },
  clients: ClientsRepository,
  focusCaseId?: string,
) {
  const actor = { userId: owner.userId, displayName: owner.displayName };
  const [canCreate, canProvision, canConfirm, canonicalClients] = await Promise.all([
    hasEffectiveSpecialPermission(user, "commercial.create"),
    hasEffectiveSpecialPermission(user, "commercial.provision"),
    hasEffectiveSpecialPermission(user, "commercial.confirm_launch"),
    listCanonicalCommercialClients(clients),
  ]);
  const payloadForUi = hydrateCommercialPayloadWithCanonicalClients(payload, canonicalClients);
  return {
    payload: payloadForUi,
    actor,
    capabilities: {
      canCreate: canWrite && canCreate,
      canRead: true,
      canModify: canWrite,
      canProvision: canWrite && canProvision,
      canConfirm: canWrite && canConfirm,
    },
    suggestedPeople: listCommercialPeople(payloadForUi, actor),
    focusCaseId,
    serverNow: new Date().toISOString(),
  };
}

function statusFor(code: string): number {
  const requestStatus = desktopRequestErrorStatus(code);
  if (requestStatus) return requestStatus;
  if (code === "COMMERCIAL_LOCKED" || code === "CLIENTS_LOCKED") return 423;
  if (code.endsWith("_NOT_FOUND")) return 404;
  if (code.endsWith("_FORBIDDEN")) return 403;
  if (
    code.includes("CONFLICT") ||
    code.includes("CLOSED") ||
    code === "COMMERCIAL_CLIENT_INCOMPLETE"
  ) {
    return 409;
  }
  return 400;
}

async function persistAutomaticTransitions(
  repository: CommercialRepository,
): Promise<CommercialPayload> {
  const mutation = await repository.mutate((source) => {
    const transition = applyCommercialAutomaticTransitions(source);
    return {
      payload: transition.payload,
      shouldPersist: transition.changed,
    };
  });
  return mutation.payload;
}

export async function GET() {
  try {
    const context = await requireModuleRequestContext("commercial", "READ");
    const repository = createCommercialRepository();
    const clients = await createClientsRepository();
    const parsed = await repository.load();
    const transition = applyCommercialAutomaticTransitions(parsed);

    const payload =
      transition.changed && context.moduleAccess.canWrite
        ? await persistAutomaticTransitions(repository)
        : transition.payload;

    const owner = {
      userId: context.user.id,
      deviceId: context.user.id,
      displayName: context.user.displayName,
    };
    return noStoreJson(
      await snapshot(payload, owner, context.moduleAccess.canWrite, context.user, clients),
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "COMMERCIAL_LOAD_FAILED";
    return noStoreJson({ error: code }, { status: statusFor(code) });
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  let stage = "parse-request";

  try {
    const raw = (await request.json()) as RawRequest;
    const input = commercialMutationSchema.parse(raw);
    const expectedUpdatedAt =
      input.action === "create" ? null : rawString(raw, "expectedUpdatedAt");
    if (input.action !== "create" && !expectedUpdatedAt) {
      throw new Error("COMMERCIAL_VERSION_REQUIRED");
    }
    stage = "create-runtime";
    const context = await requireModuleRequestContext("commercial", "WRITE");
    // An accepted affair can still be cancelled before chantier launch, but
    // changing a launched chantier to "Perdu" must never orphan its records.
    const closingCaseId = closureRequested(input) ? caseIdForMutation(input) : null;
    if (closingCaseId) {
      const existing = await createChantiersRepository().load();
      if (
        existing.chantiers.some(
          (site) => site.sourceCommercialCaseId === closingCaseId && site.status !== "CANCELLED",
        )
      ) {
        throw new Error("COMMERCIAL_ACTIVE_CHANTIER_CANNOT_CLOSE_AS_LOST");
      }
    }
    const requiredSpecialPermission = commercialSpecialPermissionForMutation(input);
    if (input.action === "setQuoteLost") {
      await requireModuleRequestContext("quotes", "READ");
    }
    if (requiredSpecialPermission) {
      await requireSpecialPermission(context.user, requiredSpecialPermission);
    }

    const linkedLoss = input.action === "setQuoteLost" ? input.linkedChantierId : undefined;
    if (linkedLoss) {
      await requireModuleRequestContext("chantiers", "WRITE");
      await createQuotesRepository().load();
    }
    const repository = createCommercialRepository();
    const clients = await createClientsRepository();
    const owner = {
      userId: context.user.id,
      deviceId: context.user.id,
      displayName: context.user.displayName,
    };
    const actor = { userId: owner.userId, displayName: owner.displayName };
    let resolvedClient: ResolvedCommercialClient | null = null;
    let linkedChantiers: ChantiersPayload | null = null;

    const buildMutation = async (
      source: CommercialPayload,
      isRetry: boolean,
    ): Promise<CommercialMutationResult> => {
      if (input.action !== "create") {
        const current = source.cases.find((candidate) => candidate.id === input.caseId);
        if (!current) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        assertCommercialRevision(current, expectedUpdatedAt!);
      }

      if (confirmationRequested(input)) {
        const caseId = caseIdForMutation(input);
        const item = caseId ? source.cases.find((candidate) => candidate.id === caseId) : null;
        if (!item) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        await validateConfirmationQuoteSelection(input, item.lostQuoteIds);
      }
      if (input.action === "retainAdditionalQuote") {
        const item = source.cases.find((candidate) => candidate.id === input.caseId);
        if (!item) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        if (item.status !== "CONFIRMED") throw new Error("COMMERCIAL_NOT_CONFIRMED");
        await validateAdditionalQuoteRetention(input);
      }

      let quoteIdentity: string | undefined;
      let closeAfterLinkedQuoteLoss = false;
      if (input.action === "setQuoteLost") {
        const item = source.cases.find((candidate) => candidate.id === input.caseId);
        if (!item) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        const quotes = await createQuotesRepository().load();
        const quote = quotes.quotes.find(
          (q) => q.id === input.quoteId && q.commercialCaseId === item.id,
        );
        if (!quote) throw new Error("COMMERCIAL_QUOTE_NOT_FOUND");
        if (input.lost && isCommercialQuoteCommitted(item, quote)) {
          throw new Error("COMMERCIAL_QUOTE_COMMITTED_CONFLICT");
        }
        if (linkedLoss) {
          const sites = linkedChantiers?.chantiers ?? [];
          const site = sites.find((candidate) => candidate.id === linkedLoss);
          if (
            !site ||
            site.status !== "ACTIVE" ||
            !site.externalQuoteRefs?.some(
              (ref) => ref.quoteId === quote.id && ref.commercialCaseId === item.id,
            ) ||
            !resolveExternalQuoteReference(
              site,
              { cases: source.cases, quotes: quotes.quotes },
              quote.id,
              item.id,
            )
          )
            throw new Error("CHANTIER_LINKED_QUOTE_LINK_REQUIRED");
          closeAfterLinkedQuoteLoss =
            input.lost && canCloseAfterLinkedQuoteLoss(item, quote.id, quotes.quotes, sites);
        }
        quoteIdentity = [
          quote.finalPdf?.quoteNumber,
          `${quote.variantName} V${quote.version}`,
          quote.model.subject.slice(0, 240),
        ]
          .filter(Boolean)
          .join(" · ");
      }

      if (input.action === "setForecastQuotes") {
        const quotes = await createQuotesRepository().load();
        assertForecastQuoteSelection(input.caseId, input.quoteIds, quotes.quotes);
      }

      const result = applyCommercialMutation(source, input, actor, undefined, {
        quoteIdentity,
        closeAfterLinkedQuoteLoss,
      });

      if (input.action === "create" || input.action === "updateDetails") {
        const currentItem =
          input.action === "updateDetails"
            ? source.cases.find((candidate) => candidate.id === input.caseId)
            : null;
        if (input.action === "updateDetails" && !currentItem) {
          throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        }

        if (!resolvedClient) {
          if (isRetry) throw new Error("COMMERCIAL_CLIENT_RESOLUTION_LOST");
          stage = "resolve-client";
          resolvedClient = await resolveCommercialClient({
            clients,
            actor,
            existingClientId: rawString(raw, "existingClientId"),
            newClientName: input.clientName,
            newClientSiret: input.action === "create" ? input.newClientSiret : undefined,
            newClientAddressLine1:
              input.action === "create" ? input.newClientAddressLine1 : undefined,
            newClientPostalCode: input.action === "create" ? input.newClientPostalCode : undefined,
            newClientCity: input.action === "create" ? input.newClientCity : undefined,
            currentClientId: currentItem?.clientId ?? null,
          });
        }
        linkResolvedClient(result, resolvedClient, actor.displayName);
      }

      return result;
    };

    stage = "apply-and-save-mutation";
    let closedFromChantier = false;
    const mutation = linkedLoss
      ? await withBusinessTransaction(async () => {
          let saved: CommercialMutationResult | undefined;
          await createChantiersRepository().mutate(async (sites) => {
            linkedChantiers = sites;
            saved = await repository.mutate(buildMutation);
            if (
              input.action === "setQuoteLost" &&
              input.lost &&
              saved.payload.cases.some(
                (item) =>
                  item.id === input.caseId &&
                  item.status === "LOST" &&
                  item.linkedQuoteLossClosure?.quoteId === input.quoteId,
              )
            ) {
              await createPlanningRepository().mutate((payload) =>
                clearPlanningProvisionForCommercialCase(payload, input.caseId),
              );
              closedFromChantier = true;
            }
            return { payload: sites, focusChantierId: linkedLoss, shouldPersist: false };
          });
          if (!saved) throw new Error("COMMERCIAL_MUTATION_FAILED");
          return saved;
        })
      : await repository.mutate(buildMutation);

    if (planningProvisionMustBeCleared(input)) {
      const caseId = caseIdForMutation(input);
      if (!caseId) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
      stage = "clear-planning-provision";
      await createPlanningRepository().mutate((payload) =>
        clearPlanningProvisionForCommercialCase(payload, caseId),
      );
    } else if (
      input.action === "updateProvision" ||
      input.action === "setForecastQuotes" ||
      input.action === "useManualProvision" ||
      (input.action === "setQuoteLost" &&
        input.lost &&
        !closedFromChantier &&
        mutation.payload.cases.some(
          (item) =>
            item.id === input.caseId &&
            item.status !== "CONFIRMED" &&
            item.forecastQuoteIds != null,
        ))
    ) {
      const item = mutation.payload.cases.find((candidate) => candidate.id === input.caseId);
      if (!item) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
      const quotePayload = await createQuotesRepository().load();
      const hours = effectiveCommercialForecastHours(item, quotePayload.quotes);
      const hasProvisionReference = hours.be > 0 || hours.workshop > 0 || hours.install > 0;
      stage = "sync-planning-potential-order";
      await createPlanningRepository().mutate((payload) =>
        syncPlanningPotentialOrderForCommercialCase(payload, input.caseId, hasProvisionReference),
      );
    }

    console.info("[PAPOT][Commercial] POST saved", { ms: Date.now() - startedAt });
    return noStoreJson(
      await snapshot(mutation.payload, owner, true, context.user, clients, mutation.focusCaseId),
    );
  } catch (error) {
    const code =
      error instanceof ZodError
        ? "COMMERCIAL_REQUEST_INVALID"
        : error instanceof Error
          ? error.message
          : "COMMERCIAL_MUTATION_FAILED";
    console.error("[PAPOT][Commercial] POST failed", {
      stage,
      code,
      ms: Date.now() - startedAt,
    });
    const body =
      error instanceof CommercialRepositoryError && error.details?.lockedBy
        ? { error: code, lockedBy: error.details.lockedBy }
        : { error: code };
    return noStoreJson(body, { status: statusFor(code) });
  }
}
