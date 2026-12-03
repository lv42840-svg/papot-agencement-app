import { notFound } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { QuoteDirectEditor } from "@/components/quote-direct-editor";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { PAYMENT_TERM_OPTIONS } from "@/lib/clients/payment-terms";
import { isCommercialActive } from "@/lib/commercial/domain";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";
import { createQuoteEmailSettingsRepository } from "@/lib/quote-email-settings/create-repository";
import { createQuotesRepository } from "@/lib/quotes/create-repository";
import { resolveQuoteRecipient } from "@/lib/quotes/recipient";
import { quoteContractSelectionState } from "@/lib/quotes/retention";

export const dynamic = "force-dynamic";

export default async function QuotePage({ params }: { params: Promise<{ quoteId: string }> }) {
  const { quoteId } = await params;
  const context = await requireModuleRequestContext("quotes", "READ");
  const commercialRepository = createCommercialRepository();
  const clientsRepository = await createClientsRepository();
  const [payload, commercial, clients, emailSettings] = await Promise.all([
    createQuotesRepository().load(),
    commercialRepository.load(),
    clientsRepository.load(),
    createQuoteEmailSettingsRepository().load(),
  ]);

  const quote = payload.quotes.find((candidate) => candidate.id === quoteId);
  if (!quote) notFound();

  const affair = commercial.cases.find((candidate) => candidate.id === quote.commercialCaseId);
  const client = clients.clients.find((candidate) => candidate.id === quote.model.clientId);
  const affairName = affair
    ? `${affair.name}${affair.siteLabel ? ` · ${affair.siteLabel}` : ""}`
    : "Affaire introuvable";
  const clientName = client ? clientDisplayName(client) : "Client introuvable";
  const recipient = resolveQuoteRecipient(client, affair);
  const contractState = quoteContractSelectionState(quote, affair);
  const paymentTermOptions = Array.from(
    new Set(
      [quote.model.paymentTerms, client?.paymentTerms ?? "", ...PAYMENT_TERM_OPTIONS]
        .map((value) => value.trim())
        .filter((value) => value.length > 0),
    ),
  );

  return (
    <DesktopAppShell>
      <QuoteDirectEditor
        initialPayload={payload}
        quoteId={quoteId}
        canWrite={context.moduleAccess.canWrite}
        clientName={clientName}
        affairName={affairName}
        recipientEmail={recipient.email}
        recipientName={recipient.name}
        emailSettings={emailSettings}
        paymentTermOptions={paymentTermOptions}
        contractState={contractState}
        duplicationClients={
          context.moduleAccess.canWrite
            ? clients.clients
                .filter((item) => !item.isArchived)
                .map((item) => ({
                  id: item.id,
                  name: clientDisplayName(item),
                  type: item.type,
                  location: [item.postalCode, item.city].filter(Boolean).join(" "),
                }))
            : []
        }
        currentAffairClientId={affair?.clientId ?? null}
        currentAffairIsActive={Boolean(affair && isCommercialActive(affair))}
      />
    </DesktopAppShell>
  );
}
