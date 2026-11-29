"use client";

import { createContext, useCallback, useContext } from "react";

export const QuoteEditorMode = createContext(false);

export function useQuoteEditorApi() {
  const directInvoice = useContext(QuoteEditorMode);
  return useCallback(
    (url: string) =>
      directInvoice ? url + (url.includes("?") ? "&" : "?") + "mode=facture-directe" : url,
    [directInvoice],
  );
}
