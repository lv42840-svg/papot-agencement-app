import {
  buildQuoteDocumentDataFromPayloads,
  type QuoteDocumentDataPayloads,
} from "./document-data-mapping";
import type { QuoteWordV2PhotoLoader } from "./word-v2-photo-renderer";
import { renderQuoteWordV2PdfWithPhotos } from "./word-v2-pdf";

export function renderCustomerQuotePdf(
  quoteId: string,
  quoteNumber: string,
  payloads: QuoteDocumentDataPayloads,
  template: Uint8Array,
  loadPhoto: QuoteWordV2PhotoLoader,
) {
  const document = buildQuoteDocumentDataFromPayloads({ quoteId, quoteNumber }, payloads);
  return renderQuoteWordV2PdfWithPhotos(template, document, loadPhoto);
}
