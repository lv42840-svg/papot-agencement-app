import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  new URL("../src/components/quote-structured-lines-editor.tsx", import.meta.url),
  "utf-8",
);

describe("quote table layout", () => {
  it("keeps inline quote editing styled as a table without hiding Total HT", () => {
    expect(source).toContain("<style jsx global>");
    expect(source).toContain(
      "grid-template-columns: 44px minmax(250px, 1fr) 64px 56px 104px 100px 126px 220px;",
    );
    expect(source).toContain("<span>Total HT</span>");
    expect(source).toContain("quoteLineTotal");
    expect(source).toContain("headingTotalsById");
    expect(source).toContain("quoteHeadingTitle");
    expect(source).toContain("quoteHeadingTotal");
    expect(source).toContain("grid-column: 2;");
    expect(source).toContain("grid-column: 7;");
    expect(source).toContain("d’ajustements");
    expect(source).toContain(".quoteLineTotalCell small span");
    expect(source).toContain(".miniOptionButton");
  });

  it("uses four arrow controls for quote lines and keeps component drag-and-drop", () => {
    expect(source).toContain('direction: "LEFT", label: "Sortir du titre", Icon: ArrowLeft');
    expect(source).toContain(
      'direction: "RIGHT", label: "Rattacher au titre précédent", Icon: ArrowRight',
    );
    expect(source).toContain('direction: "UP", label: "Monter", Icon: ArrowUp');
    expect(source).toContain('direction: "DOWN", label: "Descendre", Icon: ArrowDown');
    const lineDragGuards = source.match(/draggable=\{\s*Boolean\(invoice\) &&/g);
    expect(lineDragGuards).toHaveLength(3);
    expect(source).toContain("Glisser-déposer pour déplacer le composant");
  });

  it("uses the requested hierarchy font sizes", () => {
    expect(source).toContain(".quoteHeadingRow.isSection .quoteHeadingTitle");
    expect(source).toContain("font-size: 18px;");
    expect(source).toContain(".quoteHeadingRow.isSubsection .quoteHeadingTitle");
    expect(source).toContain("font-size: 15px;");
    expect(source).toContain(".quoteComponentRow");
    expect(source).toContain("font-size: 13px;");
  });
});
