import { NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { chantierStorageFolder } from "@/lib/chantiers/folder-lifecycle";
import { canonicalFolderPath } from "@/lib/chantiers/folder-template";
import { loadChantierFolderTemplate } from "@/lib/chantiers/folder-template-storage";
import { createCommercialDocumentTransport } from "@/lib/commercial/document-file-runtime";
import { applyCommercialMutation, registerCommercialDocuments } from "@/lib/commercial/mutations";
import { createCompanyProfileRepository } from "@/lib/company-profile/create-repository";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { quoteWorkflowMayChangeCommercialStatus } from "@/lib/quotes/chantier";
import {
  assertQuoteRevision,
  expectedQuoteRevision,
  quoteConcurrencyStatus,
} from "@/lib/quotes/concurrency";
import { archiveFinalQuotePdf, nextFinalQuoteNumber } from "@/lib/quotes/final-pdf-archive";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { createQuoteEmailSettingsRepository } from "@/lib/quote-email-settings/create-repository";
import { sendQuoteEmail } from "@/lib/quotes/email";
import { normalizeQuotePricingAfterModelMutation } from "@/lib/quotes/pricing-integrity";
import {
  markFrozenNativeQuoteSent,
  markNativeQuoteSentWithFinalPdf,
  markNativeQuoteValidatedWithFinalPdf,
} from "@/lib/quotes/send";
import type { NativeQuotesPayload } from "@/lib/quotes/store";
import { renderCustomerQuotePdf } from "@/lib/quotes/render-document-pdf";
import { loadQuoteWordV2Template } from "@/lib/quotes/word-v2-template-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sendQuoteSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("VALIDATE"),
  }),
  z.object({
    mode: z.literal("EXTERNAL_SENT"),
    followUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
  z.object({
    mode: z.literal("SEND"),
    followUpDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    email: z.object({
      to: z.string().trim().email().max(240),
      subject: z.string().trim().min(1).max(500),
      body: z.string().trim().min(1).max(10_000),
    }),
  }),
]);

function noStoreJson(body: unknown, init?: ResponseInit) {
  const response = NextResponse.json(body, init);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

function publicSnapshot(payload: NativeQuotesPayload, canWrite: boolean, focusQuoteId: string) {
  return { payload, canWrite, focusQuoteId };
}

function errorStatus(code: string): number {
  const requestStatus = desktopRequestErrorStatus(code);
  if (requestStatus) return requestStatus;
  const concurrencyStatus = quoteConcurrencyStatus(code);
  if (concurrencyStatus) return concurrencyStatus;
  if (code === "QUOTE_NOT_FOUND" || code === "COMMERCIAL_CASE_NOT_FOUND") return 404;
  if (
    code === "QUOTE_NOT_EDITABLE" ||
    code === "QUOTE_NOT_FROZEN" ||
    code === "COMMERCIAL_CASE_CLOSED"
  )
    return 409;
  if (code === "QUOTE_FINAL_PDF_ARCHIVE_CONFLICT") return 409;
  if (code === "SERVER_FILE_ROOT_UNAVAILABLE" || code === "QUOTE_EMAIL_NOT_CONFIGURED") return 503;
  if (code === "QUOTE_EMAIL_SEND_FAILED") return 502;
  if (code === "QUOTE_RECIPIENT_EMAIL_REQUIRED" || code === "QUOTE_EMAIL_CONTENT_REQUIRED") {
    return 400;
  }
  if (
    code.startsWith("PDF_") ||
    code.startsWith("QUOTE_WORD_V2_TEMPLATE_") ||
    code.includes("INTEGRITY")
  ) {
    return 500;
  }
  return 400;
}

type PendingArchiveCleanup = {
  storagePath: string;
  deleteFile: (storagePath: string) => Promise<boolean>;
};

export async function POST(request: Request, { params }: { params: Promise<{ quoteId: string }> }) {
  const cleanupState: { archive: PendingArchiveCleanup | null } = { archive: null };
  let committed = false;

  try {
    const { quoteId } = await params;
    const expectedRevision = expectedQuoteRevision(request);
    const input = sendQuoteSchema.parse(await request.json());
    const quoteContext = await requireModuleRequestContext("quotes", "WRITE");
    await requireModuleRequestContext("commercial", "WRITE");
    const actor = {
      userId: quoteContext.user.id,
      displayName: quoteContext.user.displayName,
    };
    const now = new Date();
    const quotesRepository = createQuotesRepository();
    const commercialRepository = createCommercialRepository();
    const emailSettings =
      input.mode === "SEND" ? await createQuoteEmailSettingsRepository().load() : null;

    const mutation = await quotesRepository.mutate(async (payload) => {
      assertQuoteRevision(payload, quoteId, expectedRevision);
      normalizeQuotePricingAfterModelMutation(payload, quoteId);
      const quote = payload.quotes.find((candidate) => candidate.id === quoteId);
      if (!quote) throw new Error("QUOTE_NOT_FOUND");

      const commercial = await commercialRepository.load();
      const commercialCase = commercial.cases.find(
        (candidate) => candidate.id === quote.commercialCaseId,
      );
      if (!commercialCase) throw new Error("COMMERCIAL_CASE_NOT_FOUND");

      if (quote.status === "FROZEN") {
        if (input.mode === "VALIDATE") throw new Error("QUOTE_NOT_EDITABLE");
        if (!quote.finalPdf) throw new Error("QUOTE_NOT_FROZEN");
        if (input.mode === "SEND" && emailSettings) {
          const transport = await createCommercialDocumentTransport({
            displayName: quoteContext.user.displayName,
          });
          const pdfBytes = await transport.store.readBytes(
            quote.finalPdf.storagePath,
            quote.finalPdf.sha256,
          );
          await sendQuoteEmail(
            {
              to: input.email.to,
              subject: input.email.subject,
              body: input.email.body,
              pdfFileName: quote.finalPdf.fileName,
              pdfBytes,
            },
            {
              fromEmail: emailSettings.fromEmail,
              ccEmail: emailSettings.ccEmail,
              replyToEmail: emailSettings.replyToEmail,
            },
          );
        }
        const sent = markFrozenNativeQuoteSent(payload, quoteId, input.followUpDate, actor, now);

        await commercialRepository.mutate((commercialPayload) => {
          const affair = commercialPayload.cases.find(
            (candidate) => candidate.id === sent.commercialCaseId,
          );
          if (!affair) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
          if (!quoteWorkflowMayChangeCommercialStatus(affair.status)) {
            return { payload: commercialPayload, focusCaseId: affair.id };
          }
          return applyCommercialMutation(
            commercialPayload,
            {
              action: "markQuoteSent",
              caseId: sent.commercialCaseId,
              followUpDate: input.followUpDate,
            },
            actor,
            now,
          );
        });

        return {
          payload: sent.payload,
          focusQuoteId: sent.focusQuoteId,
        };
      }

      if (quote.status !== "DRAFT") throw new Error("QUOTE_NOT_EDITABLE");
      if (input.mode === "EXTERNAL_SENT") throw new Error("QUOTE_NOT_FROZEN");

      const clientsRepository = await createClientsRepository();
      const [clients, companyProfile, template, transport] = await Promise.all([
        clientsRepository.load(),
        createCompanyProfileRepository().load(),
        loadQuoteWordV2Template(),
        createCommercialDocumentTransport({ displayName: quoteContext.user.displayName }),
      ]);

      const issueYear = Number(quote.model.issueDate.slice(0, 4));
      const quoteNumber = nextFinalQuoteNumber(payload, issueYear);
      const generated = await renderCustomerQuotePdf(
        quoteId,
        quoteNumber,
        { quotes: payload, clients, commercial, companyProfile },
        template,
        (photo) => transport.store.readBytes(photo.storagePath, photo.sha256),
      );
      const linkedChantier = (await createChantiersRepository().load()).chantiers.find(
        (item) => item.sourceCommercialCaseId === commercialCase.id,
      );
      const linkedTemplate = linkedChantier ? await loadChantierFolderTemplate() : null;
      const archive = await archiveFinalQuotePdf(transport.store, {
        quote,
        quoteNumber,
        context: {
          creationYear: new Date(commercialCase.createdAt).getFullYear(),
          businessFolder: linkedChantier ? chantierStorageFolder(linkedChantier) : undefined,
          businessQuoteFolder: linkedTemplate
            ? canonicalFolderPath(linkedTemplate, "Devis-Chiffrage/Devis")
            : undefined,
          clientName: commercialCase.clientName,
          caseName: commercialCase.name,
        },
        pdf: generated.pdf,
        actorName: actor.displayName,
        now,
      });
      if (archive.created) {
        cleanupState.archive = {
          storagePath: archive.finalPdf.storagePath,
          deleteFile: (storagePath) => transport.store.deleteFile(storagePath),
        };
      }

      if (input.mode === "SEND" && emailSettings) {
        await sendQuoteEmail(
          {
            to: input.email.to,
            subject: input.email.subject,
            body: input.email.body,
            pdfFileName: archive.finalPdf.fileName,
            pdfBytes: generated.pdf,
          },
          {
            fromEmail: emailSettings.fromEmail,
            ccEmail: emailSettings.ccEmail,
            replyToEmail: emailSettings.replyToEmail,
          },
        );
      }

      const finalized =
        input.mode === "VALIDATE"
          ? markNativeQuoteValidatedWithFinalPdf(payload, quoteId, archive.finalPdf, actor, now)
          : markNativeQuoteSentWithFinalPdf(
              payload,
              quoteId,
              input.followUpDate,
              archive.finalPdf,
              actor,
              now,
            );

      await commercialRepository.mutate((commercialPayload) => {
        const registered = registerCommercialDocuments(
          commercialPayload,
          finalized.commercialCaseId,
          [archive.commercialDocument],
          actor,
          now,
        );
        if (input.mode === "VALIDATE") return registered;

        const affair = registered.payload.cases.find(
          (candidate) => candidate.id === finalized.commercialCaseId,
        );
        if (!affair) throw new Error("COMMERCIAL_CASE_NOT_FOUND");
        if (!quoteWorkflowMayChangeCommercialStatus(affair.status)) return registered;
        return applyCommercialMutation(
          registered.payload,
          {
            action: "markQuoteSent",
            caseId: finalized.commercialCaseId,
            followUpDate: input.followUpDate,
          },
          actor,
          now,
        );
      });

      return {
        payload: finalized.payload,
        focusQuoteId: finalized.focusQuoteId,
      };
    });

    committed = true;
    return noStoreJson(
      publicSnapshot(mutation.payload, quoteContext.moduleAccess.canWrite, mutation.focusQuoteId),
    );
  } catch (error) {
    const pendingArchive = cleanupState.archive;
    if (!committed && pendingArchive) {
      await pendingArchive.deleteFile(pendingArchive.storagePath).catch(() => undefined);
    }
    const code =
      error instanceof ZodError
        ? "QUOTE_SEND_REQUEST_INVALID"
        : error instanceof Error
          ? error.message
          : "QUOTE_SEND_FAILED";
    return noStoreJson({ error: code }, { status: errorStatus(code) });
  }
}
