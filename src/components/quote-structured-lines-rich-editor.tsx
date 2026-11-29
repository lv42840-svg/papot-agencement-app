"use client";

import { useQuoteEditorApi } from "./quote-editor-mode";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { QuoteRichTextEditor } from "@/components/quote-rich-text-editor";
import { QuoteStructuredLinesEditor } from "@/components/quote-structured-lines-editor";
import { quoteRevisionHeaders } from "@/lib/quotes/concurrency";
import type { QuoteItem, QuoteRichText } from "@/lib/quotes/model";
import { buildQuoteItemNumbers } from "@/lib/quotes/numbering";
import {
  normalizeQuoteRichText,
  quoteRichTextFromPlainText,
  quoteRichTextToPlainText,
  resolveQuoteRichText,
} from "@/lib/quotes/rich-text";
import type { NativeQuoteRecord, NativeQuotesPayload } from "@/lib/quotes/store";

type Props = {
  quote: NativeQuoteRecord | null;
  canWrite: boolean;
  onSaved: (payload: NativeQuotesPayload) => void;
  headerActions?: ReactNode;
};

type RichEditableKind = "SECTION" | "SUBSECTION" | "LINE" | "COMMENT";

type RichSession = {
  key: string;
  kind: RichEditableKind;
  itemId?: string;
  richText: QuoteRichText;
};

type PendingRichSave = {
  kind: RichEditableKind;
  itemId?: string;
  richText: QuoteRichText;
  beforeItemIds: ReadonlySet<string>;
};

type RichSaveResponse = {
  payload?: NativeQuotesPayload;
  error?: string;
};

function itemText(item: QuoteItem): string | null {
  if (item.kind === "SECTION" || item.kind === "SUBSECTION") return item.title;
  if (item.kind === "LINE") return item.description;
  if (item.kind === "COMMENT") return item.text;
  return null;
}

function trimmedRichText(value: QuoteRichText): QuoteRichText {
  const plain = quoteRichTextToPlainText(value);
  const trimmed = plain.trim();
  if (!trimmed) return { runs: [] };

  const start = plain.indexOf(trimmed);
  const end = start + trimmed.length;
  const runs: QuoteRichText["runs"] = [];
  let cursor = 0;

  for (const run of value.runs) {
    const runStart = cursor;
    const runEnd = cursor + run.text.length;
    cursor = runEnd;
    if (runEnd <= start || runStart >= end) continue;

    const localStart = Math.max(0, start - runStart);
    const localEnd = Math.min(run.text.length, end - runStart);
    const text = run.text.slice(localStart, localEnd);
    if (text) runs.push({ text, style: { ...run.style } });
  }

  return normalizeQuoteRichText({ runs });
}

function plainTextForNativeInput(value: string): string {
  return value.replace(/\r\n?|\n/g, " ");
}

function setNativeInputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const isTextArea = input instanceof HTMLTextAreaElement;
  const prototype = isTextArea ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  const nativeValue = isTextArea ? value.replace(/\r\n?/g, "\n") : plainTextForNativeInput(value);
  if (setter) setter.call(input, nativeValue);
  else input.value = nativeValue;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function editableKind(input: HTMLInputElement | HTMLTextAreaElement): RichEditableKind | null {
  if (input.closest(".quoteCommentEditing")) return "COMMENT";
  if (input.closest(".quoteOuvrageEditing")) return "LINE";
  if (!input.closest(".quoteHeadingEditing")) return null;
  return input.placeholder === "Sous-titre" ? "SUBSECTION" : "SECTION";
}

function itemMatchesKind(item: QuoteItem, kind: RichEditableKind): boolean {
  return item.kind === kind;
}

export function QuoteStructuredLinesRichEditor({ quote, canWrite, onSaved, headerActions }: Props) {
  const quoteApi = useQuoteEditorApi();
  const rootRef = useRef<HTMLDivElement>(null);
  const activeInputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const activeHostRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<RichSession | null>(null);
  const pendingSaveRef = useRef<PendingRichSave | null>(null);
  const [activeHost, setActiveHost] = useState<HTMLDivElement | null>(null);
  const [session, setSession] = useState<RichSession | null>(null);
  const [richSaveError, setRichSaveError] = useState("");

  const itemByNumber = useMemo(() => {
    const map = new Map<string, QuoteItem>();
    if (!quote) return map;
    const numbers = buildQuoteItemNumbers(quote.model.items);
    for (const item of quote.model.items) {
      const number = numbers.get(item.id);
      if (number) map.set(number, item);
    }
    return map;
  }, [quote]);

  function updateSession(next: RichSession | null) {
    sessionRef.current = next;
    setSession(next);
  }

  useEffect(() => {
    const root = rootRef.current;
    if (!root || !quote || !canWrite) return;

    const detachCurrentInput = () => {
      if (activeInputRef.current) activeInputRef.current.style.display = "";
      activeInputRef.current = null;
      activeHostRef.current?.remove();
      activeHostRef.current = null;
      setActiveHost(null);
    };

    const findEditingInput = () =>
      root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        '.quoteHeadingEditing .quoteDescriptionInput, .quoteOuvrageEditing .quoteDescriptionInput, .quoteCommentEditing textarea[aria-label="Texte libre du devis"]',
      );

    const connect = () => {
      const input = findEditingInput();
      if (!input) {
        if (activeInputRef.current) {
          detachCurrentInput();
          updateSession(null);
        }
        return;
      }

      const kind = editableKind(input);
      if (!kind) return;
      const row = input.closest<HTMLElement>(".quoteMainRow");
      const number = row?.querySelector<HTMLElement>(".quoteNumber")?.textContent?.trim() ?? "+";
      const item = number === "+" ? undefined : itemByNumber.get(number);
      const itemId = item && itemMatchesKind(item, kind) ? item.id : undefined;
      const key = `${kind}:${itemId ?? "new"}:${number}`;

      if (input !== activeInputRef.current) {
        detachCurrentInput();
        const host = input.ownerDocument.createElement("div");
        host.className = "quoteRichInlineHost";
        input.insertAdjacentElement("beforebegin", host);
        input.style.display = "none";
        activeInputRef.current = input;
        activeHostRef.current = host;
        setActiveHost(host);
      }

      const current = sessionRef.current;
      if (current?.key === key) return;

      const text = item ? (itemText(item) ?? input.value) : input.value;
      const richText = item
        ? resolveQuoteRichText(text, item.presentation?.richText, item.presentation?.textStyle)
        : quoteRichTextFromPlainText(text);
      updateSession({ key, kind, itemId, richText });
      setRichSaveError("");
    };

    connect();
    const observer = new MutationObserver(connect);
    observer.observe(root, { childList: true, subtree: true });

    const rememberPendingSave = (event: Event) => {
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (!form.matches(".quoteHeadingEditing, .quoteOuvrageEditing, .quoteCommentEditing")) return;
      const current = sessionRef.current;
      if (!current) return;
      pendingSaveRef.current = {
        kind: current.kind,
        itemId: current.itemId,
        richText: trimmedRichText(current.richText),
        beforeItemIds: new Set(quote.model.items.map((item) => item.id)),
      };
    };
    root.addEventListener("submit", rememberPendingSave, true);

    return () => {
      observer.disconnect();
      root.removeEventListener("submit", rememberPendingSave, true);
      detachCurrentInput();
    };
  }, [canWrite, itemByNumber, quote]);

  const sessionKey = session?.key;

  useEffect(() => {
    if (!sessionKey) return;
    const frame = window.requestAnimationFrame(() => {
      activeHostRef.current?.querySelector<HTMLElement>("[contenteditable='true']")?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sessionKey]);

  async function handleStructuredSaved(payload: NativeQuotesPayload) {
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (!pending || !quote) {
      onSaved(payload);
      return;
    }

    const updatedQuote = payload.quotes.find((candidate) => candidate.id === quote.id);
    const plainText = quoteRichTextToPlainText(pending.richText);
    if (!updatedQuote || !plainText) {
      onSaved(payload);
      return;
    }

    const target = pending.itemId
      ? updatedQuote.model.items.find(
          (item) => item.id === pending.itemId && itemMatchesKind(item, pending.kind),
        )
      : updatedQuote.model.items.find(
          (item) => !pending.beforeItemIds.has(item.id) && itemMatchesKind(item, pending.kind),
        );

    if (!target) {
      setRichSaveError("Le texte est enregistré, mais sa mise en forme n’a pas pu être associée.");
      onSaved(payload);
      return;
    }

    try {
      const response = await fetch(
        quoteApi(`/api/desktop/quotes/${updatedQuote.id}/items/${target.id}/rich-text`),
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...quoteRevisionHeaders(updatedQuote.updatedAt),
          },
          body: JSON.stringify({ text: plainText, richText: pending.richText }),
        },
      );
      const data = (await response.json()) as RichSaveResponse;
      if (!response.ok || !data.payload) {
        throw new Error(data.error ?? "QUOTE_RICH_TEXT_SAVE_FAILED");
      }
      setRichSaveError("");
      onSaved(data.payload);
    } catch {
      setRichSaveError(
        "Le texte est enregistré, mais la mise en forme n’a pas pu être enregistrée.",
      );
      onSaved(payload);
    }
  }

  function changeRichText(next: QuoteRichText) {
    const current = sessionRef.current;
    const input = activeInputRef.current;
    if (!current || !input) return;
    const updated = { ...current, richText: next };
    updateSession(updated);
    setNativeInputValue(input, quoteRichTextToPlainText(next));
  }

  return (
    <div ref={rootRef} className="quoteStructuredRichEditor">
      <QuoteStructuredLinesEditor
        quote={quote}
        canWrite={canWrite}
        onSaved={(payload) => void handleStructuredSaved(payload)}
        headerActions={headerActions}
      />

      {session && activeHost
        ? createPortal(
            <QuoteRichTextEditor
              value={session.richText}
              onChange={changeRichText}
              ariaLabel={
                session.kind === "COMMENT"
                  ? "Texte libre du devis"
                  : session.kind === "LINE"
                    ? "Désignation de l’ouvrage"
                    : "Texte du titre"
              }
              maxLength={session.kind === "LINE" || session.kind === "COMMENT" ? 4000 : 500}
            />,
            activeHost,
          )
        : null}

      {richSaveError ? <div className="quoteRichInlineError">{richSaveError}</div> : null}

      <style jsx global>{`
        .quoteStructuredRichEditor .quoteRowActions button[title="Mise en forme client"] {
          display: none !important;
        }
        .quoteRichInlineHost {
          min-width: 0;
          width: 100%;
          align-self: stretch;
        }
        .quoteRichInlineHost .quoteRichEditorShell {
          height: 100%;
          box-shadow: none;
        }
        .quoteRichInlineHost .quoteRichToolbar {
          min-height: 32px;
          padding: 3px 5px;
          flex-wrap: wrap;
        }
        .quoteRichInlineHost .quoteRichEditable {
          min-height: 34px;
          padding: 7px 9px;
        }
        .quoteRichInlineError {
          margin: 8px 18px;
          padding: 8px 10px;
          border: 1px solid #f0b8b8;
          border-radius: 8px;
          background: #fff4f4;
          color: #9f2525;
          font-size: 12px;
          font-weight: 700;
        }
      `}</style>
    </div>
  );
}
