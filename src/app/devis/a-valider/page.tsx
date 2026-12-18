import { DesktopAppShell } from "@/components/desktop-app-shell";
import { QuoteModuleNav } from "@/components/quote-module-nav";
import { QuotesWorkspace } from "@/components/quotes-workspace";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { quoteDocumentStatusLabel } from "@/lib/quotes/domain";
import { quoteIsPendingReview } from "@/lib/quotes/pending-review";

export const dynamic = "force-dynamic";

export default async function PendingQuotesPage() {
  await requireModuleRequestContext("quotes", "READ");
  const clientsRepository = await createClientsRepository();
  const [quotes, commercial, clients] = await Promise.all([
    createQuotesRepository().load(),
    createCommercialRepository().load(),
    clientsRepository.load(),
  ]);
  const affairsById = new Map(commercial.cases.map((affair) => [affair.id, affair]));
  const clientsById = new Map(clients.clients.map((client) => [client.id, client]));
  const rows = [...quotes.quotes]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .flatMap((quote) => {
      const affair = affairsById.get(quote.commercialCaseId);
      if (!affair || !quoteIsPendingReview(quote, affair)) return [];
      const client = clientsById.get(quote.model.clientId);
      return [
        {
          id: quote.id,
          subject: quote.model.subject,
          affairName: affair.name,
          clientName: client ? clientDisplayName(client) : (affair.clientName ?? "Client"),
          date: quote.model.issueDate,
          variantName: quote.variantName,
          version: quote.version,
          statusLabel: quoteDocumentStatusLabel(quote.status),
          isTest: quote.isTest === true,
        },
      ];
    });

  return (
    <DesktopAppShell>
      <QuoteModuleNav active="pending" />
      <QuotesWorkspace rows={rows} />
    </DesktopAppShell>
  );
}
