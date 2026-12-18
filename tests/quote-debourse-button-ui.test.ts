import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const checkSource = readFileSync(
  new URL("../src/components/quote-component-check.tsx", import.meta.url),
  "utf-8",
);
const editorSource = readFileSync(
  new URL("../src/components/quote-direct-editor.tsx", import.meta.url),
  "utf-8",
);

describe("quote debourse button", () => {
  it("labels the component control as Debourse", () => {
    expect(checkSource).toContain("Déboursé");
    expect(checkSource).not.toContain("Σ Composants");
  });

  it("places Debourse after the back action while final PDF freeze remains available", () => {
    const debourseIndex = editorSource.indexOf("<QuoteComponentCheck quote={quote} />");
    const backIndex = editorSource.indexOf('className="secondaryButton quoteDirectBack"');

    expect(backIndex).toBeGreaterThanOrEqual(0);
    expect(debourseIndex).toBeGreaterThan(backIndex);
    expect(editorSource).toContain("QuoteSendAction");
  });
});
