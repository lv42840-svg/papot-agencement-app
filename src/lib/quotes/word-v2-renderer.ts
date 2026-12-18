import { defaultPdfTypography, pdfTypographyFontNames } from "../documents/pdf-typography";
import { cloneZipEntryWithData, readZipArchive, writeZipArchive } from "../documents/zip-archive";
import type { QuoteDocumentData, QuoteDocumentItem, QuoteWordV2ScalarData } from "./document-data";
import type { QuoteRichTextRunStyle } from "./model";
import {
  privateB2BCollectionFeeCents,
  privateB2BLatePenaltyFormula,
} from "../billing/private-b2b-payment";

const WORD_PARAGRAPH_PATTERN = /<w:p\b[\s\S]*?<\/w:p>/g;
const WORD_TEXT_PATTERN = /<w:t\b[^>]*>[\s\S]*?<\/w:t>/g;
const WORD_TABLE_CELL_PATTERN = /<w:tc\b[\s\S]*?<\/w:tc>/g;
const QUOTE_BODY_ANCHOR = "{{PAPOT_QUOTE_BODY}}";
const QUOTE_OPTIONS_ANCHOR = "{{PAPOT_OPTIONS_BLOCK}}";

const moneyFormatter = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const quantityFormatter = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 6,
});

const percentFormatter = new Intl.NumberFormat("fr-FR", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export type WordScalarReplacementResult = {
  xml: string;
  replacementCounts: ReadonlyMap<string, number>;
};

type WordTextNode = {
  textStart: number;
  textEnd: number;
  joinedStart: number;
  joinedEnd: number;
  text: string;
};

type ParagraphOptions = {
  align?: "left" | "center" | "right";
  bold?: boolean;
  italic?: boolean;
  keepNext?: boolean;
  spacingBeforeTwips?: number;
  spacingAfterTwips?: number;
  fontSizePx?: number;
  fontName?: string;
};

function escapeXmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function wordTextNodes(paragraph: string): WordTextNode[] {
  const nodes: WordTextNode[] = [];
  let joinedOffset = 0;

  for (const match of paragraph.matchAll(WORD_TEXT_PATTERN)) {
    if (match.index === undefined) continue;
    const full = match[0];
    const openingEnd = full.indexOf(">");
    const closingStart = full.lastIndexOf("</w:t>");
    if (openingEnd < 0 || closingStart < 0) continue;

    const text = full.slice(openingEnd + 1, closingStart);
    const textStart = match.index + openingEnd + 1;
    const textEnd = match.index + closingStart;
    nodes.push({
      textStart,
      textEnd,
      joinedStart: joinedOffset,
      joinedEnd: joinedOffset + text.length,
      text,
    });
    joinedOffset += text.length;
  }

  return nodes;
}

function replaceFirstTokenInParagraph(
  paragraph: string,
  token: string,
  replacement: string,
): { paragraph: string; replaced: boolean } {
  const nodes = wordTextNodes(paragraph);
  const joinedText = nodes.map((node) => node.text).join("");
  const tokenStart = joinedText.indexOf(token);
  if (tokenStart < 0) return { paragraph, replaced: false };

  const tokenEnd = tokenStart + token.length;
  const escapedReplacement = escapeXmlText(replacement)
    .replaceAll("\r\n", "&#10;")
    .replaceAll("\n", "&#10;");
  let replacementInserted = false;
  const nodeReplacements: Array<{ start: number; end: number; text: string }> = [];

  for (const node of nodes) {
    const overlapStart = Math.max(tokenStart, node.joinedStart);
    const overlapEnd = Math.min(tokenEnd, node.joinedEnd);
    if (overlapStart >= overlapEnd) continue;

    const localStart = overlapStart - node.joinedStart;
    const localEnd = overlapEnd - node.joinedStart;
    const before = node.text.slice(0, localStart);
    const after = node.text.slice(localEnd);
    const inserted = replacementInserted ? "" : escapedReplacement;
    replacementInserted = true;

    nodeReplacements.push({
      start: node.textStart,
      end: node.textEnd,
      text: `${before}${inserted}${after}`,
    });
  }

  let next = paragraph;
  for (const nodeReplacement of nodeReplacements.reverse()) {
    next = `${next.slice(0, nodeReplacement.start)}${nodeReplacement.text}${next.slice(nodeReplacement.end)}`;
  }

  return { paragraph: next, replaced: true };
}

export function replaceWordXmlScalarTokens(
  xml: string,
  values: Readonly<Record<string, string>>,
  finalizeParagraph?: (original: string, filled: string) => string,
): WordScalarReplacementResult {
  const replacementCounts = new Map<string, number>();
  for (const key of Object.keys(values)) replacementCounts.set(key, 0);

  const nextXml = xml.replace(WORD_PARAGRAPH_PATTERN, (originalParagraph) => {
    let paragraph = originalParagraph;

    for (const [key, value] of Object.entries(values)) {
      const token = `{{${key}}}`;
      let guard = 0;
      while (guard < 100) {
        const result = replaceFirstTokenInParagraph(paragraph, token, value);
        if (!result.replaced) break;
        paragraph = result.paragraph;
        replacementCounts.set(key, (replacementCounts.get(key) ?? 0) + 1);
        guard += 1;
      }
      if (guard >= 100) throw new Error(`QUOTE_WORD_V2_SCALAR_REPLACEMENT_LOOP:${key}`);
    }

    return finalizeParagraph ? finalizeParagraph(originalParagraph, paragraph) : paragraph;
  });

  return { xml: nextXml, replacementCounts };
}

function isWordXmlEntry(name: string): boolean {
  return name.startsWith("word/") && name.endsWith(".xml");
}

function formatMoneyCents(cents: number): string {
  return moneyFormatter.format(cents / 100);
}

function formatMoneyEuros(euros: number): string {
  return moneyFormatter.format(euros);
}

function formatQuantity(quantity: number): string {
  return quantityFormatter.format(quantity);
}

function formatVat(ratePercent: number): string {
  return `${percentFormatter.format(ratePercent)} %`;
}

function wordHalfPointsFromPixels(fontSizePx: number): number {
  return Math.max(2, Math.round(fontSizePx * 1.5));
}

function hexWithoutHash(value: string): string {
  return value.replace(/^#/, "").toUpperCase();
}

function runProperties(style: QuoteRichTextRunStyle | null, defaults: ParagraphOptions): string {
  const properties: string[] = [];
  const bold = style ? style.bold : (defaults.bold ?? false);
  const italic = style ? style.italic : (defaults.italic ?? false);
  const fontSizePx = style?.fontSizePx ?? defaults.fontSizePx ?? null;

  if (defaults.fontName)
    properties.push(`<w:rFonts w:ascii="${defaults.fontName}" w:hAnsi="${defaults.fontName}"/>`);
  if (bold) properties.push("<w:b/>");
  if (italic) properties.push("<w:i/>");
  if (style?.underline) properties.push('<w:u w:val="single"/>');
  if (style?.textColor) properties.push(`<w:color w:val="${hexWithoutHash(style.textColor)}"/>`);
  if (style?.highlightColor) {
    properties.push(
      `<w:shd w:val="clear" w:color="auto" w:fill="${hexWithoutHash(style.highlightColor)}"/>`,
    );
  }
  if (fontSizePx !== null) {
    const halfPoints = wordHalfPointsFromPixels(fontSizePx);
    properties.push(`<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`);
  }

  return properties.length > 0 ? `<w:rPr>${properties.join("")}</w:rPr>` : "";
}

function textToWordRuns(text: string, properties: string): string {
  const normalized = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  const parts = normalized.split("\n");
  const runs: string[] = [];

  parts.forEach((part, index) => {
    if (part.length > 0) {
      runs.push(`<w:r>${properties}<w:t xml:space="preserve">${escapeXmlText(part)}</w:t></w:r>`);
    }
    if (index < parts.length - 1) runs.push(`<w:r>${properties}<w:br/></w:r>`);
  });

  if (runs.length === 0) runs.push(`<w:r>${properties}<w:t></w:t></w:r>`);
  return runs.join("");
}

function itemWordRuns(item: QuoteDocumentItem, defaults: ParagraphOptions): string {
  const richText = item.richText;
  if (!richText || richText.runs.length === 0) {
    return textToWordRuns(item.text, runProperties(null, defaults));
  }

  return richText.runs
    .map((run) => textToWordRuns(run.text, runProperties(run.style, defaults)))
    .join("");
}

function paragraphXml(runs: string, options: ParagraphOptions = {}): string {
  const paragraphProperties: string[] = [];
  if (options.align) paragraphProperties.push(`<w:jc w:val="${options.align}"/>`);
  if (options.keepNext) paragraphProperties.push("<w:keepNext/><w:keepLines/>");
  if (options.spacingBeforeTwips !== undefined || options.spacingAfterTwips !== undefined) {
    paragraphProperties.push(
      `<w:spacing w:before="${options.spacingBeforeTwips ?? 0}" w:after="${options.spacingAfterTwips ?? 0}"/>`,
    );
  }
  const pPr =
    paragraphProperties.length > 0 ? `<w:pPr>${paragraphProperties.join("")}</w:pPr>` : "";
  return `<w:p>${pPr}${runs}</w:p>`;
}

function plainParagraphXml(value: string, options: ParagraphOptions = {}): string {
  return paragraphXml(textToWordRuns(value, runProperties(null, options)), options);
}

function cellProperties(cellXml: string): string {
  return cellXml.match(/<w:tcPr>[\s\S]*?<\/w:tcPr>/)?.[0] ?? "";
}

function addBottomBorderToCellProperties(properties: string): string {
  const bottom = '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>';
  if (/<w:tcBorders>[\s\S]*?<\/w:tcBorders>/.test(properties)) {
    return properties.replace(
      /<w:tcBorders>([\s\S]*?)<\/w:tcBorders>/,
      (_match, body: string) =>
        `<w:tcBorders>${body.replace(/<w:bottom\b[^>]*\/>/, "")}${bottom}</w:tcBorders>`,
    );
  }
  return properties.replace("</w:tcPr>", `<w:tcBorders>${bottom}</w:tcBorders></w:tcPr>`);
}

function addCellShadingToProperties(properties: string, fill: string): string {
  const shading = `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>`;
  if (/<w:shd\b[^>]*\/>/.test(properties)) {
    return properties.replace(/<w:shd\b[^>]*\/>/, shading);
  }
  return properties.replace("</w:tcPr>", `${shading}</w:tcPr>`);
}

type CellRenderOptions = {
  bottomBorder?: boolean;
  fill?: string;
  noWrap?: boolean;
  width?: number;
};

function addNoWrapToCellProperties(properties: string): string {
  if (/<w:noWrap\b[^>]*\/>/.test(properties)) return properties;
  return properties.replace("</w:tcPr>", "<w:noWrap/></w:tcPr>");
}

function makeCell(
  templateCell: string,
  paragraph: string,
  options: CellRenderOptions = {},
): string {
  let properties = cellProperties(templateCell);
  if (options.bottomBorder) properties = addBottomBorderToCellProperties(properties);
  if (options.fill) properties = addCellShadingToProperties(properties, options.fill);
  if (options.noWrap) properties = addNoWrapToCellProperties(properties);
  const cell = `<w:tc>${properties}${paragraph}</w:tc>`;
  return options.width === undefined ? cell : setCellWidth(cell, options.width);
}

function findOpeningTagStart(xml: string, tagName: string, beforeIndex: number): number {
  const openingTagPattern = new RegExp(`<${tagName}(?:\\s[^>]*)?>`, "g");
  let lastStart = -1;
  for (const match of xml.slice(0, beforeIndex + 1).matchAll(openingTagPattern)) {
    if (match.index !== undefined) lastStart = match.index;
  }
  return lastStart;
}

const QUOTE_TABLE_WIDTHS = [850, 4933, 1134, 1417, 1077, 1587] as const;
const QUOTE_TABLE_TOTAL_WIDTH = QUOTE_TABLE_WIDTHS.reduce((sum, width) => sum + width, 0);
const FINANCIAL_TABLE_WIDTHS = [6314, 4572] as const;
const SEPARATE_TABLES =
  '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="40" w:lineRule="exact"/></w:pPr></w:p>';
const FINANCIAL_TOTALS_WIDTHS = [2900, 1672] as const;

function paragraphVisibleText(paragraph: string): string {
  return wordTextNodes(paragraph)
    .map((node) => node.text)
    .join("")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .trim();
}

function tableRangeAroundAnchor(
  xml: string,
  anchor: string,
): { start: number; end: number; table: string } {
  const anchorIndex = xml.indexOf(anchor);
  if (anchorIndex < 0) throw new Error(`QUOTE_WORD_V2_LAYOUT_ANCHOR_MISSING:${anchor}`);
  const start = findOpeningTagStart(xml, "w:tbl", anchorIndex);
  const closeStart = xml.indexOf("</w:tbl>", anchorIndex);
  if (start < 0 || closeStart < 0) {
    throw new Error(`QUOTE_WORD_V2_LAYOUT_TABLE_MISSING:${anchor}`);
  }
  const end = closeStart + "</w:tbl>".length;
  return { start, end, table: xml.slice(start, end) };
}

function fixedTableGrid(widths: readonly number[]): string {
  return `<w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>`;
}

function normalizeTableProperties(
  table: string,
  widths: readonly number[],
  options: { removeRepeatingHeader?: boolean } = {},
): string {
  const totalWidth = widths.reduce((sum, width) => sum + width, 0);
  let next = table.replace(/<w:tblGrid>[\s\S]*?<\/w:tblGrid>/, fixedTableGrid(widths));

  next = next.replace(/<w:tblPr>([\s\S]*?)<\/w:tblPr>/, (_match, body: string) => {
    let properties = body;
    if (/<w:tblW\b[^>]*\/>/.test(properties)) {
      properties = properties.replace(
        /<w:tblW\b[^>]*\/>/,
        `<w:tblW w:w="${totalWidth}" w:type="dxa"/>`,
      );
    } else {
      properties = `<w:tblW w:w="${totalWidth}" w:type="dxa"/>${properties}`;
    }
    if (/<w:tblLayout\b[^>]*\/>/.test(properties)) {
      properties = properties.replace(/<w:tblLayout\b[^>]*\/>/, '<w:tblLayout w:type="fixed"/>');
    } else {
      properties += '<w:tblLayout w:type="fixed"/>';
    }
    return `<w:tblPr>${properties}</w:tblPr>`;
  });

  if (options.removeRepeatingHeader) {
    next = next.replace(/<w:tblHeader\b[^>]*\/?\s*>/g, "");
  }
  return next;
}

function replaceTableAroundAnchor(
  xml: string,
  anchor: string,
  transform: (table: string) => string,
): string {
  const range = tableRangeAroundAnchor(xml, anchor);
  return `${xml.slice(0, range.start)}${transform(range.table)}${xml.slice(range.end)}`;
}

function matchingTagRangeFromStart(
  xml: string,
  tagName: string,
  start: number,
): { start: number; end: number; xml: string } | null {
  const pattern = new RegExp(`<(/?)${tagName}\\b[^>]*?(\\/?)>`, "g");
  pattern.lastIndex = start;
  let depth = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(xml)) !== null) {
    const closing = match[1] === "/";
    const selfClosing = match[2] === "/";
    if (!closing && !selfClosing) {
      depth += 1;
      continue;
    }
    if (!closing) continue;
    depth -= 1;
    if (depth === 0) {
      return { start, end: pattern.lastIndex, xml: xml.slice(start, pattern.lastIndex) };
    }
  }
  return null;
}

function containingTableWithTexts(
  xml: string,
  anchor: string,
  requiredTexts: readonly string[],
): { start: number; end: number; table: string } {
  const anchorIndex = xml.indexOf(anchor);
  if (anchorIndex < 0) throw new Error(`QUOTE_WORD_V2_LAYOUT_ANCHOR_MISSING:${anchor}`);

  const openingPattern = /<w:tbl(?:\s[^>]*)?>/g;
  const starts = Array.from(xml.slice(0, anchorIndex + 1).matchAll(openingPattern))
    .map((match) => match.index)
    .filter((index): index is number => index !== undefined)
    .reverse();

  for (const start of starts) {
    const range = matchingTagRangeFromStart(xml, "w:tbl", start);
    if (!range || range.end <= anchorIndex) continue;
    if (requiredTexts.every((text) => range.xml.includes(text))) {
      return { start: range.start, end: range.end, table: range.xml };
    }
  }

  throw new Error("QUOTE_WORD_V2_LAYOUT_PARENT_TABLE_MISSING");
}

function replaceFinancialTable(documentXml: string): string {
  const range = containingTableWithTexts(documentXml, "{{total_ht}}", ["Pour le client"]);
  return `${documentXml.slice(0, range.start)}${SEPARATE_TABLES}${keepFinancialBlockTogether(range.table)}${documentXml.slice(range.end)}`;
}

function setCellWidth(cell: string, width: number): string {
  return cell.replace(/<w:tcPr>([\s\S]*?)<\/w:tcPr>/, (_match, body: string) => {
    let properties = body;
    if (/<w:tcW\b[^>]*\/>/.test(properties)) {
      properties = properties.replace(/<w:tcW\b[^>]*\/>/, `<w:tcW w:w="${width}" w:type="dxa"/>`);
    } else {
      properties = `<w:tcW w:w="${width}" w:type="dxa"/>${properties}`;
    }
    return `<w:tcPr>${properties}</w:tcPr>`;
  });
}

type DirectTagRange = { start: number; end: number };

function directTagRanges(xml: string, tagName: string): DirectTagRange[] {
  const pattern = new RegExp(`<(/?)${tagName}\\b[^>]*?(\\/?)>`, "g");
  const ranges: DirectTagRange[] = [];
  let depth = 0;
  let directStart = -1;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(xml)) !== null) {
    const closing = match[1] === "/";
    const selfClosing = match[2] === "/";

    if (!closing && !selfClosing) {
      depth += 1;
      if (depth === 1) directStart = match.index;
      continue;
    }

    if (closing) {
      if (depth === 1 && directStart >= 0) {
        ranges.push({ start: directStart, end: pattern.lastIndex });
        directStart = -1;
      }
      depth -= 1;
    }
  }

  return ranges;
}

function normalizeTwoColumnTable(table: string, widths: readonly [number, number]): string {
  let next = normalizeTableProperties(table, widths).replace(/<w:tblInd\b[^>]*\/>/g, "");
  const rows = directTagRanges(next, "w:tr").reverse();

  for (const rowRange of rows) {
    let row = next.slice(rowRange.start, rowRange.end);
    const cells = directTagRanges(row, "w:tc");
    if (cells.length !== 2) continue;

    for (let index = cells.length - 1; index >= 0; index -= 1) {
      const cellRange = cells[index]!;
      const cell = row.slice(cellRange.start, cellRange.end);
      row =
        row.slice(0, cellRange.start) +
        setCellWidth(cell, widths[index]!) +
        row.slice(cellRange.end);
    }

    next = next.slice(0, rowRange.start) + row + next.slice(rowRange.end);
  }

  return next;
}

function normalizeFinancialTotalsContent(content: string): string {
  const range = tableRangeAroundAnchor(content, "{{total_ht}}");
  const normalized = normalizeTwoColumnTable(range.table, FINANCIAL_TOTALS_WIDTHS);
  return `${content.slice(0, range.start)}${normalized}${content.slice(range.end)}`;
}

function keepFinancialBlockTogether(table: string): string {
  const rowRange = directTagRanges(table, "w:tr").find((range) =>
    table.slice(range.start, range.end).includes("{{total_ht}}"),
  );
  if (!rowRange) {
    throw new Error("QUOTE_WORD_V2_LAYOUT_FINANCIAL_ROW_MISSING");
  }

  const row = table.slice(rowRange.start, rowRange.end);
  const cellRanges = directTagRanges(row, "w:tc");
  if (cellRanges.length !== 2) {
    throw new Error("QUOTE_WORD_V2_LAYOUT_FINANCIAL_CELL_COUNT_INVALID");
  }

  const cells = cellRanges.map((range) => row.slice(range.start, range.end));
  const right = cells[1]!;
  const signatureTextIndex = right.indexOf("Pour le client");
  if (signatureTextIndex < 0) {
    throw new Error("QUOTE_WORD_V2_LAYOUT_SIGNATURE_MISSING");
  }
  const signatureStart = findOpeningTagStart(right, "w:p", signatureTextIndex);
  if (signatureStart < 0) {
    throw new Error("QUOTE_WORD_V2_LAYOUT_SIGNATURE_PARAGRAPH_MISSING");
  }

  const rightTcPr = cellProperties(right);
  const contentStart = right.indexOf(rightTcPr) + rightTcPr.length;
  const contentEnd = right.lastIndexOf("</w:tc>");
  const beforeSignature = normalizeFinancialTotalsContent(
    right.slice(contentStart, signatureStart),
  );
  const signatureWidth = FINANCIAL_TABLE_WIDTHS[1];
  const signatureContent = right
    .slice(signatureStart, contentEnd)
    .replace(/<w:tblW\b[^>]*\/>/, `<w:tblW w:type="dxa" w:w="${signatureWidth}"/>`)
    .replace(/<w:gridCol\b[^>]*\/>/, `<w:gridCol w:w="${signatureWidth}"/>`)
    .replace(/<w:tcW\b[^>]*\/>/, `<w:tcW w:type="dxa" w:w="${signatureWidth}"/>`);

  const leftCell = setCellWidth(cells[0]!, FINANCIAL_TABLE_WIDTHS[0]);
  const rightCell = setCellWidth(
    `<w:tc>${rightTcPr}${beforeSignature}${signatureContent}</w:tc>`,
    signatureWidth,
  );
  const rowProperties = (row.match(/<w:trPr>[\s\S]*?<\/w:trPr>/)?.[0] ?? "<w:trPr></w:trPr>")
    .replace(/<w:cantSplit\b[^>]*\/>/g, "")
    .replace("<w:trPr>", "<w:trPr><w:cantSplit/>");
  const financialRow = `<w:tr>${rowProperties}${leftCell}${rightCell}</w:tr>`;
  return normalizeTableProperties(
    `${table.slice(0, rowRange.start)}${financialRow}${table.slice(rowRange.end)}`,
    FINANCIAL_TABLE_WIDTHS,
    { removeRepeatingHeader: true },
  );
}

function moveClientAddressUp(documentXml: string): string {
  const header = containingTableWithTexts(documentXml, "{{travaux_fin_limite}}", [
    "{{societe_nom}}",
  ]);
  const address = containingTableWithTexts(documentXml, "{{client_raison_sociale}}", [
    "{{client_adresse_ligne1}}",
  ]);
  if (address.start < header.end) return documentXml;
  const headerRow = directTagRanges(header.table, "w:tr")[0];
  const addressRow = directTagRanges(address.table, "w:tr")[0];
  if (!headerRow || !addressRow) return documentXml;
  const rawHeaderRow = header.table.slice(headerRow.start, headerRow.end);
  const rawAddressRow = address.table.slice(addressRow.start, addressRow.end);
  const headerRight = directTagRanges(rawHeaderRow, "w:tc")[1];
  const addressCells = directTagRanges(rawAddressRow, "w:tc");
  if (!headerRight || addressCells.length !== 2) return documentXml;
  const addressRight = addressCells[1]!;
  const width = 5220;
  const innerAddressRow =
    rawAddressRow.slice(0, addressCells[0]!.start) +
    setCellWidth(rawAddressRow.slice(addressRight.start, addressRight.end), width) +
    rawAddressRow.slice(addressRight.end);
  const innerAddress = normalizeTableProperties(
    address.table.slice(0, addressRow.start) +
      innerAddressRow +
      address.table.slice(addressRow.end),
    [width],
  ).replace('<w:jc w:val="center"/>', '<w:jc w:val="left"/>');
  const spacer =
    '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="430" w:lineRule="exact"/></w:pPr></w:p>';
  const beforeRightCellClose = headerRow.start + headerRight.end - "</w:tc>".length;
  return (
    documentXml.slice(0, header.start + beforeRightCellClose) +
    spacer +
    innerAddress +
    SEPARATE_TABLES +
    documentXml.slice(header.start + beforeRightCellClose, address.start) +
    documentXml.slice(address.end)
  );
}

export function replaceQuoteWordV2Layout(documentXml: string): string {
  let next = moveClientAddressUp(documentXml).replace(WORD_PARAGRAPH_PATTERN, (paragraph) =>
    paragraphVisibleText(paragraph) === "OPTIONS NON COMPRISES DANS LE TOTAL PRINCIPAL"
      ? ""
      : paragraph,
  );

  next = replaceTableAroundAnchor(next, QUOTE_BODY_ANCHOR, (table) =>
    normalizeTableProperties(table, QUOTE_TABLE_WIDTHS),
  );
  next = replaceTableAroundAnchor(next, QUOTE_OPTIONS_ANCHOR, (table) =>
    normalizeTableProperties(table, QUOTE_TABLE_WIDTHS),
  );
  next = replaceFinancialTable(next);
  return next
    .replaceAll('w:fill="5F88BF"', 'w:fill="5274A9"')
    .replaceAll('w:val="1937B4"', 'w:val="3765B2"');
}

function centerQuoteFooter(xml: string): string {
  const match = xml.indexOf("{{societe_nom}}");
  if (match < 0 || !xml.includes("{{devis_numero}}")) return xml;
  const table = containingTableWithTexts(xml, "{{societe_nom}}", ["{{devis_numero}}"]);
  const row = directTagRanges(table.table, "w:tr")[0];
  if (!row) return xml;
  const rawRow = table.table.slice(row.start, row.end);
  const cells = directTagRanges(rawRow, "w:tc");
  if (cells.length !== 2) return xml;
  const [company, page] = cells.map((cell) => rawRow.slice(cell.start, cell.end));
  const edge = 1600;
  const center = 10998 - 2 * edge;
  const spacer = `<w:tc><w:tcPr><w:tcW w:w="${edge}" w:type="dxa"/></w:tcPr><w:p/></w:tc>`;
  const replacement =
    rawRow.slice(0, cells[0]!.start) +
    spacer +
    setCellWidth(company!, center) +
    setCellWidth(page!, edge) +
    rawRow.slice(cells[1]!.end);
  const footer = normalizeTableProperties(
    table.table.slice(0, row.start) + replacement + table.table.slice(row.end),
    [edge, center, edge],
  )
    .replace(/<w:tblInd\b[^>]*\/>/g, "")
    .replace(/<w:jc\b[^>]*\/>/, (tag, index: number, content: string) =>
      index < content.indexOf("</w:tblPr>") ? '<w:jc w:val="center"/>' : tag,
    );
  return xml.slice(0, table.start) + footer + xml.slice(table.end);
}

export function renderQuoteWordV2Layout(template: Uint8Array): Uint8Array {
  const layout = renderDocumentXml(
    template,
    replaceQuoteWordV2Layout,
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
  return writeZipArchive(
    readZipArchive(layout).map((entry) => {
      if (!/^word\/footer\d+\.xml$/.test(entry.name)) return entry;
      const xml = Buffer.from(entry.data).toString("utf8");
      return cloneZipEntryWithData(entry, Buffer.from(centerQuoteFooter(xml), "utf8"));
    }),
  );
}

export function renderQuoteWordV2Deposit(template: Uint8Array, totalTtcCents: number): Uint8Array {
  const deposit = Math.round((totalTtcCents * 3) / 10);
  return renderDocumentXml(
    template,
    (xml) => {
      const range = containingTableWithTexts(xml, "{{conditions_paiement}}", ["Pour le client"]);
      const block = range.table.replace(WORD_PARAGRAPH_PATTERN, (paragraph) =>
        paragraph.includes("{{conditions_paiement}}")
          ? plainParagraphXml(`Acompte de 30 % à la signature : ${formatMoneyCents(deposit)} TTC`, {
              fontSizePx: 11,
            }) +
            plainParagraphXml(
              `Reste à facturer : ${formatMoneyCents(totalTtcCents - deposit)} TTC`,
              { fontSizePx: 11 },
            ) +
            paragraph
          : paragraph,
      );
      return xml.slice(0, range.start) + block + xml.slice(range.end);
    },
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

function visibleBodyItemIds(items: QuoteDocumentItem[]): Set<string> {
  const itemById = new Map(items.map((item) => [item.id, item]));
  const visible = new Set<string>();
  const leafItems = items.filter(
    (item) =>
      (item.kind === "LINE" || item.kind === "COMMENT") &&
      (item.scope === "MAIN" || item.scope === "RETAINED_OPTION"),
  );

  for (const leaf of leafItems) {
    visible.add(leaf.id);
    let parentId = leaf.parentId;
    let guard = 0;
    while (parentId && guard < 100) {
      const parent = itemById.get(parentId);
      if (!parent) break;
      if (parent.scope === "MAIN" || parent.scope === "RETAINED_OPTION") visible.add(parent.id);
      parentId = parent.parentId;
      guard += 1;
    }
  }

  return visible;
}

function bodyRowXml(
  anchorRow: string,
  templateCells: readonly string[],
  item: QuoteDocumentItem,
  options: {
    bottomBorder?: boolean;
    typography?: QuoteDocumentData["company"]["pdfTypography"];
  } = {},
): string {
  const rowProperties = anchorRow.match(/<w:trPr>[\s\S]*?<\/w:trPr>/)?.[0] ?? "";
  const cells = Array.from({ length: 6 }, (_, index) => templateCells[index]);
  if (cells.some((cell) => !cell)) throw new Error("QUOTE_WORD_V2_BODY_TEMPLATE_CELL_MISSING");

  const isHeading = item.kind === "SECTION" || item.kind === "SUBSECTION";
  const headingFontSize = item.kind === "SECTION" ? 15 : 14;
  const typography = options.typography ?? defaultPdfTypography;
  const rowFontSize = isHeading ? headingFontSize : (typography.lineSizePt * 4) / 3;
  const fontName =
    !isHeading && options.typography ? pdfTypographyFontNames[typography.family] : undefined;
  const headingFill =
    item.kind === "SECTION" ? "E9E2F7" : item.kind === "SUBSECTION" ? "F5F1FB" : undefined;
  const cellOptions: CellRenderOptions = { ...options, fill: headingFill };
  const numberParagraph = plainParagraphXml(item.number, {
    align: "left",
    bold: isHeading,
    fontSizePx: rowFontSize,
    fontName,
    keepNext: isHeading,
  });
  const descriptionParagraph = paragraphXml(
    itemWordRuns(item, {
      bold: isHeading,
      fontSizePx: rowFontSize,
      fontName,
      keepNext: isHeading,
    }),
    { keepNext: isHeading },
  );

  const renderedCells = [
    makeCell(cells[0], numberParagraph, {
      ...cellOptions,
      noWrap: true,
      width: QUOTE_TABLE_WIDTHS[0],
    }),
    makeCell(cells[1], descriptionParagraph, {
      ...cellOptions,
      width: QUOTE_TABLE_WIDTHS[1],
    }),
    makeCell(
      cells[2],
      item.kind === "LINE"
        ? plainParagraphXml(formatQuantity(item.quantity ?? 0), {
            align: "right",
            fontSizePx: rowFontSize,
            fontName,
          })
        : plainParagraphXml(""),
      { ...cellOptions, width: QUOTE_TABLE_WIDTHS[2] },
    ),
    makeCell(
      cells[3],
      item.kind === "LINE" && item.unitPriceHt !== null
        ? plainParagraphXml(formatMoneyEuros(item.unitPriceHt), {
            align: "right",
            fontSizePx: rowFontSize,
            fontName,
          })
        : plainParagraphXml(""),
      { ...cellOptions, width: QUOTE_TABLE_WIDTHS[3] },
    ),
    makeCell(
      cells[4],
      item.kind === "LINE" && item.vatRatePercent !== null
        ? plainParagraphXml(formatVat(item.vatRatePercent), {
            align: "center",
            fontSizePx: rowFontSize,
            fontName,
          })
        : plainParagraphXml(""),
      { ...cellOptions, width: QUOTE_TABLE_WIDTHS[4] },
    ),
    makeCell(
      cells[5],
      item.totalHtCents !== null
        ? plainParagraphXml(formatMoneyCents(item.totalHtCents), {
            align: "right",
            bold: isHeading,
            fontSizePx: rowFontSize,
            fontName,
          })
        : plainParagraphXml(""),
      { ...cellOptions, width: QUOTE_TABLE_WIDTHS[5] },
    ),
  ];

  return `<w:tr>${rowProperties}${renderedCells.join("")}</w:tr>`;
}

function simpleSixColumnRowXml(
  anchorRow: string,
  templateCells: readonly string[],
  designation: string,
  total: string,
  options: { bold?: boolean; fontSizePx?: number; keepNext?: boolean } = {},
): string {
  const rowProperties = anchorRow.match(/<w:trPr>[\s\S]*?<\/w:trPr>/)?.[0] ?? "";
  const cells = Array.from({ length: 6 }, (_, index) => templateCells[index]);
  if (cells.some((cell) => !cell)) {
    throw new Error("QUOTE_WORD_V2_OPTIONS_TEMPLATE_CELL_MISSING");
  }

  return `<w:tr>${rowProperties}${[
    makeCell(cells[0], plainParagraphXml("")),
    makeCell(
      cells[1],
      plainParagraphXml(designation, {
        bold: options.bold,
        fontSizePx: options.fontSizePx,
        keepNext: options.keepNext,
      }),
    ),
    makeCell(cells[2], plainParagraphXml("")),
    makeCell(cells[3], plainParagraphXml("")),
    makeCell(cells[4], plainParagraphXml("")),
    makeCell(
      cells[5],
      plainParagraphXml(total, {
        align: "right",
        bold: options.bold,
      }),
    ),
  ].join("")}</w:tr>`;
}

export function replaceQuoteBodyAnchor(documentXml: string, document: QuoteDocumentData): string {
  const anchorIndex = documentXml.indexOf(QUOTE_BODY_ANCHOR);
  if (anchorIndex < 0) throw new Error("QUOTE_WORD_V2_BODY_ANCHOR_MISSING");
  if (documentXml.indexOf(QUOTE_BODY_ANCHOR, anchorIndex + QUOTE_BODY_ANCHOR.length) >= 0) {
    throw new Error("QUOTE_WORD_V2_BODY_ANCHOR_DUPLICATE");
  }

  const rowStart = findOpeningTagStart(documentXml, "w:tr", anchorIndex);
  const rowCloseStart = documentXml.indexOf("</w:tr>", anchorIndex);
  if (rowStart < 0 || rowCloseStart < 0) throw new Error("QUOTE_WORD_V2_BODY_ROW_MISSING");
  const rowEnd = rowCloseStart + "</w:tr>".length;
  const anchorRow = documentXml.slice(rowStart, rowEnd);
  const templateCells = Array.from(
    anchorRow.matchAll(WORD_TABLE_CELL_PATTERN),
    (match) => match[0],
  );
  if (templateCells.length !== 6) throw new Error("QUOTE_WORD_V2_BODY_COLUMN_COUNT_INVALID");

  const visibleIds = visibleBodyItemIds(document.items);
  const rows = document.items
    .filter((item) => visibleIds.has(item.id))
    .map((item) =>
      bodyRowXml(anchorRow, templateCells, item, { typography: document.company?.pdfTypography }),
    )
    .join("");

  return `${documentXml.slice(0, rowStart)}${rows}${documentXml.slice(rowEnd)}`;
}

export function replaceQuoteOptionsAnchor(
  documentXml: string,
  document: QuoteDocumentData,
): string {
  const anchorIndex = documentXml.indexOf(QUOTE_OPTIONS_ANCHOR);
  if (anchorIndex < 0) throw new Error("QUOTE_WORD_V2_OPTIONS_ANCHOR_MISSING");
  if (documentXml.indexOf(QUOTE_OPTIONS_ANCHOR, anchorIndex + QUOTE_OPTIONS_ANCHOR.length) >= 0) {
    throw new Error("QUOTE_WORD_V2_OPTIONS_ANCHOR_DUPLICATE");
  }

  const tableStart = findOpeningTagStart(documentXml, "w:tbl", anchorIndex);
  const tableCloseStart = documentXml.indexOf("</w:tbl>", anchorIndex);
  if (tableStart < 0 || tableCloseStart < 0) {
    throw new Error("QUOTE_WORD_V2_OPTIONS_TABLE_MISSING");
  }
  const tableEnd = tableCloseStart + "</w:tbl>".length;

  if (document.pendingOptions.length === 0) {
    return `${documentXml.slice(0, tableStart)}${documentXml.slice(tableEnd)}`;
  }

  const rowStart = findOpeningTagStart(documentXml, "w:tr", anchorIndex);
  const rowCloseStart = documentXml.indexOf("</w:tr>", anchorIndex);
  if (rowStart < tableStart || rowCloseStart < 0 || rowCloseStart > tableCloseStart) {
    throw new Error("QUOTE_WORD_V2_OPTIONS_ROW_MISSING");
  }
  const rowEnd = rowCloseStart + "</w:tr>".length;
  const anchorRow = documentXml.slice(rowStart, rowEnd);
  const templateCells = Array.from(
    anchorRow.matchAll(WORD_TABLE_CELL_PATTERN),
    (match) => match[0],
  );
  if (templateCells.length !== 6) {
    throw new Error("QUOTE_WORD_V2_OPTIONS_COLUMN_COUNT_INVALID");
  }

  const title = plainParagraphXml("OPTIONS NON COMPRISES DANS LE TOTAL DU DEVIS", {
    bold: true,
    fontSizePx: 14,
    keepNext: true,
    spacingBeforeTwips: 280,
    spacingAfterTwips: 100,
  });
  const rows: string[] = [];

  for (const option of document.pendingOptions) {
    rows.push(
      simpleSixColumnRowXml(anchorRow, templateCells, option.label, "", {
        bold: true,
        fontSizePx: 12,
        keepNext: true,
      }),
    );

    const optionItems = document.items.filter(
      (item) => item.scope === "PENDING_OPTION" && item.optionId === option.id,
    );
    for (const item of optionItems) {
      rows.push(
        bodyRowXml(anchorRow, templateCells, item, {
          bottomBorder: true,
          typography: document.company?.pdfTypography,
        }),
      );
    }
  }

  const beforeOptionRows = documentXml
    .slice(tableStart, rowStart)
    .replace(WORD_PARAGRAPH_PATTERN, (paragraph) => {
      if (paragraph.includes("<w:keepNext")) return paragraph;
      return paragraph.includes("<w:pPr>")
        ? paragraph.replace("<w:pPr>", "<w:pPr><w:keepNext/>")
        : paragraph.replace(/<w:p(?:\s[^>]*)?>/, "$&<w:pPr><w:keepNext/></w:pPr>");
    });
  return `${documentXml.slice(0, tableStart)}${title}${beforeOptionRows}${rows.join("")}${documentXml.slice(rowEnd)}`;
}

function replaceQuoteOptionsTotals(documentXml: string, document: QuoteDocumentData): string {
  if (document.pendingOptions.length === 0) return documentXml;

  const range = tableRangeAroundAnchor(documentXml, "{{net_a_payer}}");
  const rows = directTagRanges(range.table, "w:tr");
  const net = rows.find((row) => range.table.slice(row.start, row.end).includes("{{net_a_payer}}"));
  const ht = rows.find((row) => range.table.slice(row.start, row.end).includes("{{total_ht}}"));
  if (!net || !ht) throw new Error("QUOTE_WORD_V2_OPTIONS_TOTALS_ROWS_MISSING");

  const template = range.table.slice(ht.start, ht.end);
  const cells = directTagRanges(template, "w:tc").map((cell) =>
    template.slice(cell.start, cell.end),
  );
  if (cells.length !== 2) throw new Error("QUOTE_WORD_V2_OPTIONS_TOTALS_CELLS_INVALID");

  const optionsHt = document.pendingOptions.reduce((sum, option) => sum + option.totalHtCents, 0);
  const optionsTtc = document.pendingOptions.reduce((sum, option) => sum + option.totalTtcCents, 0);
  const optionTotalRow = (label: string, amount: number) =>
    `<w:tr><w:trPr><w:cantSplit/></w:trPr>${makeCell(
      cells[0]!,
      plainParagraphXml(label, { bold: true, fontSizePx: 13 }),
      { fill: "F3F4F7" },
    )}${makeCell(
      cells[1]!,
      plainParagraphXml(formatMoneyCents(amount), { align: "right", bold: true, fontSizePx: 13 }),
      { fill: "F3F4F7" },
    )}</w:tr>`;
  const position = range.start + net.end;
  return (
    documentXml.slice(0, position) +
    optionTotalRow("Total options HT (en sus)", optionsHt) +
    optionTotalRow("Total options TTC (en sus)", optionsTtc) +
    documentXml.slice(position)
  );
}

export function renderQuoteWordV2OptionsTotals(
  template: Uint8Array,
  document: QuoteDocumentData,
): Uint8Array {
  return renderDocumentXml(
    template,
    (xml) => replaceQuoteOptionsTotals(xml, document),
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

function replaceQuoteCustomerDiscountRow(documentXml: string, document: QuoteDocumentData): string {
  const discountCents = document.totals.customerDiscountCents ?? 0;
  if (discountCents <= 0 || !document.totals.customerDiscountLabel) return documentXml;

  const range = tableRangeAroundAnchor(documentXml, "{{total_ht}}");
  const rowRange = directTagRanges(range.table, "w:tr").find((candidate) =>
    range.table.slice(candidate.start, candidate.end).includes("{{total_ht}}"),
  );
  if (!rowRange) throw new Error("QUOTE_WORD_V2_DISCOUNT_TOTAL_ROW_MISSING");

  const totalRow = range.table.slice(rowRange.start, rowRange.end);
  const discountRow = totalRow.replace(WORD_PARAGRAPH_PATTERN, (paragraph) => {
    const text = paragraphVisibleText(paragraph);
    if (text.includes("Total net HT")) {
      return replaceFirstTokenInParagraph(
        paragraph,
        "Total net HT",
        document.totals.customerDiscountLabel ?? "Remise client",
      ).paragraph;
    }
    if (text.includes("{{total_ht}}")) {
      return replaceFirstTokenInParagraph(
        paragraph,
        "{{total_ht}}",
        `−${formatMoneyCents(discountCents)}`,
      ).paragraph;
    }
    return paragraph;
  });

  const nextTable =
    range.table.slice(0, rowRange.start) + discountRow + range.table.slice(rowRange.start);
  return documentXml.slice(0, range.start) + nextTable + documentXml.slice(range.end);
}

export function renderQuoteWordV2CustomerDiscount(
  template: Uint8Array,
  document: QuoteDocumentData,
): Uint8Array {
  return renderDocumentXml(
    template,
    (xml) => replaceQuoteCustomerDiscountRow(xml, document),
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

function renderDocumentXml(
  template: Uint8Array,
  transform: (xml: string) => string,
  missingDocumentError: string,
): Uint8Array {
  const entries = readZipArchive(template);
  let documentXmlFound = false;

  const renderedEntries = entries.map((entry) => {
    if (entry.name !== "word/document.xml") return entry;
    documentXmlFound = true;
    const xml = Buffer.from(entry.data).toString("utf8");
    return cloneZipEntryWithData(entry, Buffer.from(transform(xml), "utf8"));
  });

  if (!documentXmlFound) throw new Error(missingDocumentError);
  return writeZipArchive(renderedEntries);
}

export function renderQuoteWordV2PaymentTerms(
  template: Uint8Array,
  document: QuoteDocumentData,
): Uint8Array {
  if (
    document.client.type !== "ENTREPRISE" ||
    (document.client.country && document.client.country.toLowerCase() !== "france")
  ) {
    return template;
  }
  const clauses = [
    [
      "« En cas de retard de paiement une indemnité forfaitaire de 40 pour frais de recouvrement est due. Mention obligatoire selon article L441 du Code de Commerce »",
      `En cas de retard, une indemnité forfaitaire de ${privateB2BCollectionFeeCents / 100} € pour frais de recouvrement est due (art. D. 441-5 du Code de commerce).`,
    ],
    [
      "Les demandes de paiement et factures seront réglées à l’entreprise par virement sous 30 jours après leur réception. Aucun escompte pour règlement anticipé et pénalités de retard de 1,5 fois le taux de l’intérêt légal, en cas de dépassement du délai de paiement",
      "Les demandes de paiement et factures suivent les conditions de règlement convenues au devis. Aucun escompte pour règlement anticipé. Toute somme non réglée à l’échéance donne lieu, dès le lendemain et sans rappel, à des pénalités au " +
        privateB2BLatePenaltyFormula +
        ", sauf taux différent valablement convenu.",
    ],
  ] as const;

  return renderDocumentXml(
    template,
    (xml) => {
      const counts = clauses.map(() => 0);
      const rendered = xml.replace(WORD_PARAGRAPH_PATTERN, (paragraph) => {
        for (const [index, [legacy, revised]] of clauses.entries()) {
          const result = replaceFirstTokenInParagraph(paragraph, legacy, revised);
          if (result.replaced) {
            counts[index]++;
            return result.paragraph;
          }
        }
        return paragraph;
      });
      if (counts.some((count) => count !== 1)) {
        throw new Error("QUOTE_WORD_V2_PAYMENT_TERMS_TEMPLATE_MISMATCH");
      }
      return rendered;
    },
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

export function renderQuoteWordV2Body(
  template: Uint8Array,
  document: QuoteDocumentData,
): Uint8Array {
  return renderDocumentXml(
    template,
    (xml) => replaceQuoteBodyAnchor(xml, document),
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

export function renderQuoteWordV2Options(
  template: Uint8Array,
  document: QuoteDocumentData,
): Uint8Array {
  return renderDocumentXml(
    template,
    (xml) => replaceQuoteOptionsAnchor(xml, document),
    "QUOTE_WORD_V2_DOCUMENT_XML_MISSING",
  );
}

const WORK_SCHEDULE_START_LINE =
  "Début des travaux le : {{travaux_debut}} - Durée estimée à : {{travaux_duree}}";
const WORK_SCHEDULE_END_LINE = "Date limite de fin de chantier le : {{travaux_fin_limite}}";

const WORK_SCHEDULE_KEYS = ["travaux_debut", "travaux_duree", "travaux_fin_limite"] as const;

function workScheduleParagraphFinalizer(
  values: QuoteWordV2ScalarData,
  executionTerms?: string | null,
) {
  const text = executionTerms?.replace(/\s*\r?\n\s*/g, " ").trim();
  let wroteExecutionTerms = false;

  return (original: string, filled: string) => {
    const raw = wordTextNodes(original)
      .map((node) => node.text)
      .join("");
    const tokens = [...raw.matchAll(/\{\{([A-Za-z0-9_]+)\}\}/g)].map((match) => match[1]);
    const scheduleTokens = WORK_SCHEDULE_KEYS.filter((key) => tokens.includes(key));
    if (scheduleTokens.length === 0) return filled;
    const scheduleOnly = tokens.every((token) => scheduleTokens.some((key) => key === token));
    const isStartLine = raw.trim() === WORK_SCHEDULE_START_LINE;
    const isEndLine = raw.trim() === WORK_SCHEDULE_END_LINE;

    if (text !== undefined) {
      // A custom template may combine date tokens with other fields. Preserve those fields.
      const remaining = scheduleOnly ? (isStartLine || isEndLine ? "" : "<w:p/>") : filled;
      if (!text || wroteExecutionTerms) return remaining;
      wroteExecutionTerms = true;
      const label = `Délais d’exécution : ${text}`;
      return scheduleOnly
        ? replaceFirstTokenInParagraph(original, raw, label).paragraph
        : filled + paragraphXml(textToWordRuns(label, ""), { align: "right" });
    }

    if (isStartLine && (!values.travaux_debut || !values.travaux_duree)) {
      const parts = [
        values.travaux_debut ? `Début des travaux le : ${values.travaux_debut}` : "",
        values.travaux_duree ? `Durée estimée à : ${values.travaux_duree}` : "",
      ].filter(Boolean);
      return parts.length
        ? replaceFirstTokenInParagraph(original, raw, parts.join(" - ")).paragraph
        : "";
    }
    if (isEndLine && !values.travaux_fin_limite) return "";
    if (scheduleOnly && scheduleTokens.every((key) => !values[key])) return "<w:p/>";
    return filled;
  };
}

export function renderQuoteWordV2Scalars(
  template: Uint8Array,
  scalarData: QuoteWordV2ScalarData,
  executionTerms?: string | null,
): Uint8Array {
  const entries = readZipArchive(template);
  const values =
    executionTerms == null
      ? scalarData
      : { ...scalarData, travaux_debut: "", travaux_duree: "", travaux_fin_limite: "" };
  const totalReplacementCounts = new Map<string, number>();
  for (const key of Object.keys(values)) totalReplacementCounts.set(key, 0);

  const renderedEntries = entries.map((entry) => {
    if (!isWordXmlEntry(entry.name)) return entry;

    const xml = Buffer.from(entry.data).toString("utf8");
    const rendered = replaceWordXmlScalarTokens(
      xml,
      values as unknown as Readonly<Record<string, string>>,
      entry.name === "word/document.xml"
        ? workScheduleParagraphFinalizer(values, executionTerms)
        : undefined,
    );
    for (const [key, count] of rendered.replacementCounts) {
      totalReplacementCounts.set(key, (totalReplacementCounts.get(key) ?? 0) + count);
    }
    return cloneZipEntryWithData(entry, Buffer.from(rendered.xml, "utf8"));
  });

  for (const [key, count] of totalReplacementCounts) {
    if (count === 0) throw new Error(`QUOTE_WORD_V2_SCALAR_TOKEN_MISSING:${key}`);
  }

  return writeZipArchive(renderedEntries);
}
