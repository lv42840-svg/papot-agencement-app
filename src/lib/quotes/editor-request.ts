import "server-only";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";
import { createQuotesRepository } from "./create-repository";

export function isDirectInvoiceEditor(request: Request) {
  return new URL(request.url).searchParams.get("mode") === "facture-directe";
}

export async function quoteEditorRequest(request: Request, access: "READ" | "WRITE") {
  const direct = isDirectInvoiceEditor(request);
  const context = await requireModuleRequestContext("quotes", access);
  if (direct) await requireModuleRequestContext("billing", access);
  return { context, repository: createQuotesRepository(direct ? "direct-invoice" : "quotes") };
}
