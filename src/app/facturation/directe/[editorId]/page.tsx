import { notFound } from "next/navigation";
import { DesktopAppShell } from "@/components/desktop-app-shell";
import { QuoteDirectEditor } from "@/components/quote-direct-editor";
import { createBillingRepository } from "@/lib/billing/repository";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createClientsRepository } from "@/lib/clients/create-repository";
import { clientDisplayName } from "@/lib/clients/domain";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";
import { createQuotesRepository } from "@/lib/quotes/create-repository";

export const dynamic = "force-dynamic";

export default async function DirectInvoicePage({
  params,
}: {
  params: Promise<{ editorId: string }>;
}) {
  const { editorId } = await params;
  const billingAccess = await requireModuleRequestContext("billing", "READ");
  const quoteAccess = await requireModuleRequestContext("quotes", "READ");
  const [payload, billing, sites, clients] = await Promise.all([
    createQuotesRepository("direct-invoice").load(),
    createBillingRepository().load(),
    createChantiersRepository().load(),
    (await createClientsRepository()).load(),
  ]);
  const source = payload.quotes.find((row) => row.id === editorId);
  if (!source) notFound();
  const existing = billing.drafts.find(
    (row) => row.requestId === source.id && row.directEditorPaymentTerms,
  );
  const chantier = sites.chantiers.find((row) => row.id === source.commercialCaseId);
  const client = clients.clients.find((row) => row.id === source.model.clientId);
  if (!chantier || !client) notFound();
  return (
    <DesktopAppShell>
      <QuoteDirectEditor
        directInvoice
        preparedDraftId={existing?.id}
        initialPayload={{ ...payload, quotes: [source] }}
        quoteId={source.id}
        canWrite={billingAccess.moduleAccess.canWrite && quoteAccess.moduleAccess.canWrite}
        clientName={clientDisplayName(client)}
        affairName={chantier.name}
        recipientEmail=""
        recipientName=""
        paymentTermOptions={[
          ...new Set(
            [
              source.model.paymentTerms,
              client.paymentTerms,
              "30 jours",
              "45 jours fin de mois",
              "À réception",
            ].filter(Boolean),
          ),
        ]}
        contractState={null}
      />
    </DesktopAppShell>
  );
}
