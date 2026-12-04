import { createClientsRepository } from "@/lib/clients/create-repository";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { createCommercialDocumentTransport } from "@/lib/commercial/document-file-runtime";
import { createCompanyProfileRepository } from "@/lib/company-profile/create-repository";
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
import { normalizeQuotePricingAfterModelMutation } from "@/lib/quotes/pricing-integrity";
import { renderCustomerQuotePdf } from "@/lib/quotes/render-document-pdf";
import { loadQuoteWordV2Template } from "@/lib/quotes/word-v2-template-runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const cacheHeaders = { "Cache-Control": "private, no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ quoteId: string }> }) {
  try {
    const { user } = await requireModuleRequestContext("quotes", "READ");
    await requireModuleRequestContext("commercial", "READ");
    const { quoteId } = await params;
    const quotes = await createQuotesRepository().load();
    const quote = assertQuoteRevision(quotes, quoteId, expectedQuoteRevision(request));
    if (quote.status !== "DRAFT" && !quote.finalPdf) throw new Error("QUOTE_PDF_NOT_AVAILABLE");

    const { store } = await createCommercialDocumentTransport({ displayName: user.displayName });
    let pdf: Uint8Array;
    if (quote.status !== "DRAFT" && quote.finalPdf) {
      // Preserve the actual client document, even if the template or client has changed.
      pdf = await store.readBytes(quote.finalPdf.storagePath, quote.finalPdf.sha256);
    } else {
      const clientsRepository = await createClientsRepository();
      const [clients, commercial, companyProfile, template] = await Promise.all([
        clientsRepository.load(),
        createCommercialRepository().load(),
        createCompanyProfileRepository().load(),
        loadQuoteWordV2Template(),
      ]);
      const snapshot = structuredClone(quotes);
      normalizeQuotePricingAfterModelMutation(snapshot, quoteId);
      ({ pdf } = await renderCustomerQuotePdf(
        quoteId,
        "BROUILLON",
        { quotes: snapshot, clients, commercial, companyProfile },
        template,
        (photo) => store.readBytes(photo.storagePath, photo.sha256),
      ));
    }

    return new Response(new Uint8Array(pdf), {
      headers: {
        ...cacheHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="apercu-devis.pdf"',
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const status =
      desktopRequestErrorStatus(code) ??
      quoteConcurrencyStatus(code) ??
      (code === "QUOTE_NOT_FOUND" || code === "QUOTE_PDF_NOT_AVAILABLE" ? 404 : null);
    if (status) return Response.json({ error: code }, { status, headers: cacheHeaders });
    const incomplete =
      code.startsWith("QUOTE_WORD_V2_PDF_REQUIRED_FIELDS:") ||
      code.startsWith("QUOTE_DOCUMENT_WORK_") ||
      code === "QUOTE_DOCUMENT_DATE_INVALID" ||
      code === "QUOTE_DOCUMENT_COMPANY_REQUIRED";
    const pricing =
      code === "QUOTE_DOCUMENT_PRICING_WARNING" ||
      code === "QUOTE_OPTION_TARGET_DUPLICATE" ||
      code === "QUOTE_OPTION_TARGET_INVALID";
    return Response.json(
      {
        error: incomplete
          ? "QUOTE_PREVIEW_INCOMPLETE"
          : pricing
            ? "QUOTE_PREVIEW_PRICING"
            : "QUOTE_PREVIEW_FAILED",
      },
      { status: incomplete || pricing ? 422 : 500, headers: cacheHeaders },
    );
  }
}
