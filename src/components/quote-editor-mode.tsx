"use client";

import { createContext, useCallback, useContext } from "react";

export const QuoteEditorMode = createContext(false);

export function useDirectInvoiceMode() {
  return useContext(QuoteEditorMode);
}

export function useQuoteEditorApi() {
  const directInvoice = useDirectInvoiceMode();
  return useCallback(
    (url: string) =>
      directInvoice ? url + (url.includes("?") ? "&" : "?") + "mode=facture-directe" : url,
    [directInvoice],
  );
}
