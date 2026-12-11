import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  defaultPdfTypography,
  pdfTypographySchema,
  type PdfTypography,
} from "../documents/pdf-typography";
import { lineHtCents } from "./document-lines";
import { invoiceSalesTerms } from "./invoice-sales-terms";
import type { NativeIssuedInvoice } from "./native-issuance";
import { privateB2BLatePenaltyFormula } from "./private-b2b-payment";

/** Legal PDF rendered only from the immutable numbered snapshot, never from draft data. */
const PAGE_HEIGHT = 842;
const CONTENT_BOTTOM = 735;
const money = (cents: number) => (cents / 100).toFixed(2).replace(".", ",") + " EUR";
const dateFR = (iso: string) => iso.slice(8, 10) + "/" + iso.slice(5, 7) + "/" + iso.slice(0, 4);

function escaped(text: string): string {
  return text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u20ac/g, "EUR")
    .replace(/[\u0152\u0153]/g, "oe")
    .replace(/[^\x20-\xFF]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrap(text: string, limit: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    let rest = word;
    while (rest.length > limit) {
      if (current) {
        lines.push(current);
        current = "";
      }
      lines.push(rest.slice(0, limit));
      rest = rest.slice(limit);
    }
    if (!rest) continue;
    if (current && current.length + rest.length + 1 > limit) {
      lines.push(current);
      current = rest;
    } else {
      current = current ? current + " " + rest : rest;
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

export function generateNativeInvoicePdf(
  invoice: NativeIssuedInvoice,
  options: { testOnly?: boolean; typography?: PdfTypography } = {},
): Uint8Array {
  const pages: string[][] = [];
  let current: string[] = [];
  let y = 0;
  let index = 0;
  const typography = pdfTypographySchema.safeParse(options.typography ?? invoice.pdfTypography);
  const { family, lineSizePt } = typography.success ? typography.data : defaultPdfTypography;
  const [normalFont, boldFont] = {
    sans: ["Helvetica", "Helvetica-Bold"],
    serif: ["Times-Roman", "Times-Bold"],
    mono: ["Courier", "Courier-Bold"],
  }[family];
  const left = 20;
  const right = 575;
  const middle = 298;
  const ink = "0.13 0.16 0.20";
  const blue = "0.22 0.40 0.70";
  const tableBlue = "0.32 0.45 0.66";
  const gray = "0.937 0.937 0.937";
  const sectionBlue = "0.91 0.886 0.969";
  const lightSectionBlue = "0.96 0.945 0.98";
  const white = "1 1 1";
  const logo = readFileSync(join(process.cwd(), "public", "logo papot.jpg"));
  const add = (value: string) => current.push(value);
  const width = (value: string, size: number) =>
    family === "mono"
      ? [...value].length * size * 0.6
      : [...value].reduce(
          (sum, char) =>
            sum +
            (/[ilI .,:;!'|]/.test(char)
              ? 0.27
              : /[mwMW@%]/.test(char)
                ? 0.86
                : /[A-Z]/.test(char)
                  ? 0.64
                  : /[0-9]/.test(char)
                    ? 0.556
                    : 0.52),
          0,
        ) * size;
  const wrapTo = (value: string, max: number, size: number) =>
    value.split(/\r?\n/).flatMap((paragraph) => {
      const lines: string[] = [];
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const joined = line ? line + " " + word : word;
        if (width(joined, size) <= max) {
          line = joined;
          continue;
        }
        if (line) lines.push(line);
        line = "";
        for (const char of word) {
          if (width(line + char, size) > max) {
            lines.push(line);
            line = "";
          }
          line += char;
        }
      }
      lines.push(line);
      return lines;
    });
  const text = (
    value: string,
    x: number,
    top: number,
    size = 9,
    bold = false,
    color = ink,
    alignRight = false,
  ) =>
    add(
      `${color} rg BT /${bold ? "F2" : "F1"} ${size} Tf ${(alignRight ? x - width(value, size) : x).toFixed(2)} ${(PAGE_HEIGHT - top).toFixed(2)} Td (${escaped(value)}) Tj ET`,
    );
  const numeric = (value: string, x: number, top: number, max: number, size = lineSizePt) =>
    text(
      value,
      x,
      top,
      Math.min(size, (max * size) / Math.max(1, width(value, size))),
      false,
      ink,
      true,
    );
  const box = (x: number, top: number, w: number, h: number, color: string) =>
    add(`${color} rg ${x} ${PAGE_HEIGHT - top - h} ${w} ${h} re f`);
  const rule = (top: number) =>
    add(`0.83 G 0.5 w ${left} ${PAGE_HEIGHT - top} m ${right} ${PAGE_HEIGHT - top} l S`);
  const subdivide = (value: string, limit: number) =>
    value.split(/\r?\n/).flatMap((paragraph) => wrap(paragraph, limit));
  const formatPercent = (value: number) =>
    new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 6 }).format(value) + " %";
  const isDeposit = invoice.type === "DEPOSIT";
  const isSituation = invoice.type === "PROGRESS";
  const market = invoice.marketDisplay;
  const typeLabel = {
    STANDARD: "Facture",
    DEPOSIT: "Facture d'acompte",
    PROGRESS:
      "Facture de situation" + (market?.situationNumber ? " #" + market.situationNumber : ""),
    FINAL: "Facture de solde",
  }[invoice.type];
  const quantityFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 6 });
  const quantityLabel = (quantity: number, unit?: string) =>
    quantityFormat.format(quantity).replace(/[\u202f\u00a0]/g, " ") + (unit ? " " + unit : "");
  const numbers = isSituation
    ? [
        { label: "QTÉ PRÉVUE", end: 302, max: 65 },
        { label: "QTÉ FACT.", end: 369, max: 63 },
        { label: "% HT FACT.", end: 428, max: 55 },
        { label: "PRIX U. HT", end: 483, max: 50 },
        { label: "TVA", end: 520, max: 33 },
        { label: "TOTAL HT", end: 570, max: 48 },
      ]
    : isDeposit
      ? [{ label: "TOTAL HT", end: 570, max: 98 }]
      : [
          { label: "QTÉ", end: 388, max: 75 },
          { label: "PRIX U. HT", end: 454, max: 62 },
          { label: "TVA", end: 502, max: 44 },
          { label: "TOTAL HT", end: 570, max: 64 },
        ];

  function nextPage() {
    if (pages.length >= 200) throw new Error("BILLING_NATIVE_PDF_PAGE_LIMIT");
    current = [];
    pages.push(current);
    if (options.testOnly) text("DOCUMENT TEST / SANS VALEUR FISCALE", left, 15, 9, true, blue);
    if (pages.length === 1) {
      add(`q 80 0 0 80 ${left} ${PAGE_HEIGHT - 102} cm /Logo Do Q`);
      text(typeLabel, right, 40, 24, false, blue, true);
      text("N° " + invoice.number, right, 56, 9, false, ink, true);
      text("En date du : " + dateFR(invoice.issuedOn), right, 70, 9, false, ink, true);
      text("Échéance au : " + dateFR(invoice.dueOn), right, 84, 9, false, ink, true);
      if (invoice.quoteLabel !== "Facture sans devis") {
        const wording = "Sur devis n° " + invoice.quoteLabel;
        numeric(wording, right, 98, 253, 9);
      }
      let sellerTop = 113;
      for (const [i, line] of [
        invoice.seller.name,
        invoice.seller.address,
        invoice.seller.postalCode + " " + invoice.seller.city,
        "TVA N° " + invoice.seller.vatNumber,
        invoice.seller.phone ? "Tél : " + invoice.seller.phone : "",
        invoice.seller.email ? "Email : " + invoice.seller.email : "",
      ]
        .filter(Boolean)
        .entries()) {
        for (const part of wrapTo(line, middle - left - 15, 9)) {
          text(part, left, sellerTop, 9, i === 0);
          sellerTop += 13;
        }
      }
      const buyer = [
        ...wrapTo(invoice.buyer.name, right - middle - 28, 9.5).map((line) => ({
          line,
          bold: true,
        })),
        ...[
          invoice.buyer.address,
          invoice.buyer.addressLine2,
          invoice.buyer.postalCode + " " + invoice.buyer.city,
          invoice.buyer.siret ? "SIRET : " + invoice.buyer.siret : "",
          invoice.buyer.vatNumber ? "TVA : " + invoice.buyer.vatNumber : "",
        ]
          .filter(Boolean)
          .flatMap((line) =>
            wrapTo(line, right - middle - 28, 9.5).map((part) => ({ line: part, bold: false })),
          ),
      ];
      const buyerTop = 113;
      const buyerHeight = Math.max(70, buyer.length * 13 + 17);
      box(middle, buyerTop, right - middle, buyerHeight, gray);
      buyer.forEach(({ line, bold }, i) =>
        text(line, middle + 11, buyerTop + 16 + i * 13, 9.5, bold),
      );
      y = Math.max(sellerTop + 20, buyerTop + buyerHeight + 23);
      for (const part of subdivide(invoice.affairName + " · " + invoice.label, 90)) {
        if (y > CONTENT_BOTTOM - 38) nextPage();
        text(part, left, y, 9.5);
        y += 13;
      }
      if (invoice.type === "PROGRESS" && invoice.cumulativeProgressPercent !== undefined) {
        text(
          "Avancement cumulé global : " + formatPercent(invoice.cumulativeProgressPercent),
          left,
          y + 4,
          9.2,
          true,
          blue,
        );
        y += 17;
      }
      y += 5;
    } else {
      text("Facture n° " + invoice.number, left, 40, 13, true, blue);
      y = 56;
    }
  }

  function header() {
    box(left, y, right - left, 22, tableBlue);
    text("N°", left + 4, y + 14, 8, true, white);
    text("DÉSIGNATION", 57, y + 14, 9, true, white);
    for (const { label, end } of numbers) text(label, end, y + 14, 8, true, white, true);
    y += 22;
  }
  function write(values: string[], bold = false) {
    for (const line of values)
      for (const part of subdivide(line, 92)) {
        if (y > CONTENT_BOTTOM - 13) nextPage();
        text(part, left, y + 10, 8.5, bold);
        y += 13;
      }
  }

  function ensureRowSpace() {
    if (y + rowLineHeight + 8 > CONTENT_BOTTOM) {
      nextPage();
      header();
    }
  }

  function writeTableRow(
    descriptions: readonly string[],
    cells: readonly string[],
    heading?: "SECTION" | "SUBSECTION",
  ) {
    ensureRowSpace();
    if (heading) {
      const rowSize = Math.max(13, rowLineHeight);
      if (y + rowSize * (descriptions.length + 2) > CONTENT_BOTTOM) {
        nextPage();
        header();
      }
      for (const [i, line] of descriptions.entries()) {
        ensureRowSpace();
        box(left, y, right - left, rowSize, heading === "SECTION" ? sectionBlue : lightSectionBlue);
        text(line, 57, y + rowSize - 3, lineSizePt, true);
        if (i === 0 && cells.length) numeric(cells[0]!, 570, y + rowSize - 3, 73);
        y += rowSize;
      }
      return;
    }
    index++;
    descriptions.forEach((description, i) => {
      ensureRowSpace();
      const lineY = y + rowLineHeight - 3;
      text(description, 57, lineY, lineSizePt);
      if (i === 0) {
        text(String(index), left + 4, lineY, Math.min(9, lineSizePt));
        cells.forEach((value, j) => {
          const column = numbers[j]!;
          numeric(value, column.end, lineY, column.max);
        });
      }
      y += rowLineHeight;
    });
    y += 4;
    rule(y);
  }

  const rowLineHeight = Math.ceil(lineSizePt * 1.28) + 1;
  nextPage();
  header();
  if (isDeposit) {
    const depositText = ["Acompte sur devis " + invoice.quoteLabel];
    if (market?.depositPercent !== undefined && market.depositPercentBasis) {
      depositText.push(
        formatPercent(market.depositPercent) +
          " du montant du marché : " +
          money(
            market.depositPercentBasis === "TTC" ? market.contractTtcCents : market.contractHtCents,
          ) +
          " " +
          market.depositPercentBasis,
      );
    }
    // Preserve edited invoice wording without presenting each distribution row as a sale.
    for (const description of new Set(invoice.documentLines.map((line) => line.description))) {
      if (description === "Prestation selon devis " + invoice.quoteLabel) continue;
      depositText.push(description);
    }
    writeTableRow(
      depositText.flatMap((line) => wrapTo(line, 410, lineSizePt)),
      [money(invoice.amountHtCents)],
    );
  } else {
    for (const [i, line] of invoice.documentLines.entries()) {
      if (line.origin === "TITLE") {
        const heading = line.headingLevel ?? "SECTION";
        let subtotal = 0;
        for (const next of invoice.documentLines.slice(i + 1)) {
          if (
            next.origin === "TITLE" &&
            (heading === "SUBSECTION" || next.headingLevel !== "SUBSECTION")
          )
            break;
          subtotal += lineHtCents(next);
        }
        writeTableRow(
          wrapTo(line.description, 420, lineSizePt),
          subtotal ? [money(subtotal)] : [],
          heading,
        );
        continue;
      }
      const pieces = wrapTo(line.description, isSituation ? 177 : 249, lineSizePt);
      if (
        isSituation &&
        line.cumulativeProgressPercent !== undefined &&
        invoice.cumulativeProgressPercent === undefined
      ) {
        pieces.push(
          ...wrapTo(
            "Avancement cumulé : " + formatPercent(line.cumulativeProgressPercent),
            177,
            lineSizePt,
          ),
        );
      }
      const display = line.progressDisplay;
      const normalized =
        display?.equivalentBilledQuantity !== undefined &&
        display.contractUnitPriceCents !== undefined &&
        Math.round(display.equivalentBilledQuantity * display.contractUnitPriceCents) ===
          lineHtCents(line);
      const billed = normalized
        ? quantityLabel(display.equivalentBilledQuantity!, display.plannedUnit)
        : quantityLabel(line.quantity, line.unit);
      const amounts = [
        money(normalized ? display.contractUnitPriceCents! : line.unitPriceCents),
        formatPercent(line.vatRatePercent),
        money(lineHtCents(line)),
      ];
      writeTableRow(
        pieces,
        isSituation
          ? [
              display?.plannedQuantity !== undefined
                ? quantityLabel(display.plannedQuantity, display.plannedUnit)
                : "-",
              billed,
              display ? formatPercent(display.billedHtPercent) : "-",
              ...amounts,
            ]
          : [billed, ...amounts],
      );
    }
  }
  y += 20;
  const taxRows = invoice.taxGroups.map((g) => ({
    label: "TVA " + g.ratePercent + " % sur " + money(g.baseHtCents),
    amount: g.vatCents,
    bold: false,
  }));
  if (taxRows.length > 12) {
    write(["Détail par taux de TVA"], true);
    write(taxRows.map((row) => row.label + " : " + money(row.amount)));
    y += 18;
  }
  const totalRows = [
    ...(market
      ? [{ label: "Montant du marché HT", amount: market.contractHtCents, bold: true }]
      : []),
    ...(market?.previouslyBilledHtCents
      ? [
          {
            label: "Déjà facturé HT",
            amount: market.previouslyBilledHtCents,
            bold: false,
          },
        ]
      : []),
    {
      label: invoice.type === "PROGRESS" ? "Situation du jour HT" : "Total net HT",
      amount: invoice.amountHtCents,
      bold: true,
    },
    ...(taxRows.length <= 12 ? taxRows : []),
    { label: "TOTAL TTC", amount: invoice.totalTtcCents, bold: true },
    ...(invoice.retentionTtcCents > 0
      ? [{ label: "Retenue de garantie TTC", amount: invoice.retentionTtcCents, bold: false }]
      : []),
  ];
  // Use exactly the same snapshot and wording in the invoice and its annex.
  const paymentTerms = [
    invoice.paymentTerms,
    ...(invoice.seller.paymentMethods
      ? ["Modes de paiement : " + invoice.seller.paymentMethods]
      : []),
    invoice.latePenaltyBasis === "BCE_PLUS_10"
      ? "Pénalités de retard : " +
        privateB2BLatePenaltyFormula +
        " (taux à l’émission : " +
        invoice.latePenaltyRatePercent.toFixed(2).replace(".", ",") +
        " %)."
      : "Pénalités de retard : taux annuel " + formatPercent(invoice.latePenaltyRatePercent) + ".",
    ...(invoice.collectionFeeCents > 0
      ? ["Indemnité forfaitaire de recouvrement : " + money(invoice.collectionFeeCents)]
      : []),
  ];
  const terms = [
    ...(invoice.directEditorDiscountCents
      ? ["Remise HT déjà déduite : " + money(invoice.directEditorDiscountCents)]
      : []),
    ...paymentTerms,
    ...(invoice.seller.chequePayee ? ["Libellé des chèques : " + invoice.seller.chequePayee] : []),
    ...[
      invoice.seller.bankName,
      invoice.seller.bankAccountHolder
        ? "Titulaire du compte : " + invoice.seller.bankAccountHolder
        : "",
      invoice.seller.iban ? "IBAN : " + invoice.seller.iban : "",
      invoice.seller.bic ? "BIC : " + invoice.seller.bic : "",
    ].filter((value): value is string => Boolean(value)),
    ...(invoice.vatOnDebits ? ["TVA acquittée sur les débits."] : []),
  ].flatMap((line) => wrapTo(line, middle - left - 14, 8.4));
  const balances = [
    ...(market?.remainingHtCents !== undefined
      ? [{ label: "Reste à facturer HT", amount: market.remainingHtCents }]
      : []),
    ...(isDeposit && market?.remainingTtcCents !== undefined
      ? [{ label: "Reste à facturer TTC", amount: market.remainingTtcCents }]
      : []),
  ];
  const panelHeight = totalRows.length * 14 + 7;
  const settlementHeight = panelHeight + 25 + balances.length * 14;
  // A normal closing block stays together, without restarting the table header.
  const termHeight = 24 + terms.length * 12;
  if (
    y + Math.max(settlementHeight + 6, Math.min(termHeight, CONTENT_BOTTOM - 56)) >
    CONTENT_BOTTOM
  )
    nextPage();
  const panelTop = y;
  const totalPage = current;
  box(middle, y, right - middle, panelHeight, gray);
  totalRows.forEach(({ label, amount, bold }, i) => {
    text(label, middle + 9, y + 14 + i * 14, 8.5, bold);
    text(money(amount), right - 9, y + 14 + i * 14, 9, bold, ink, true);
  });
  box(middle, y + panelHeight, right - middle, 25, tableBlue);
  text("NET À PAYER", middle + 9, y + panelHeight + 16, 10, true, white);
  text(
    money(invoice.totalTtcCents - invoice.retentionTtcCents),
    right - 9,
    y + panelHeight + 16,
    10,
    true,
    white,
    true,
  );
  balances.forEach(({ label, amount }, i) => {
    const rowY = y + panelHeight + 25 + i * 14;
    box(middle, rowY, right - middle, 14, gray);
    text(label, middle + 9, rowY + 10, 8.5);
    text(money(amount), right - 9, rowY + 10, 8.5, false, ink, true);
  });
  text("Conditions de paiement", left, y + 11, 9, true);
  y += 24;
  for (const part of terms) {
    if (y > CONTENT_BOTTOM - 12) nextPage();
    text(part, left, y, 8.4);
    y += 12;
  }
  if (current === totalPage) y = Math.max(y, panelTop + settlementHeight + 3);
  y += 9;
  write([
    "Document : " + typeLabel,
    "Référence devis : " + invoice.quoteLabel,
    "Date de prestation : " + dateFR(invoice.serviceOn),
    "Nature : " +
      {
        SERVICE: "Prestations de services",
        GOODS: "Livraison de biens",
        MIXED: "Biens et services",
      }[invoice.operationCategory],
    ...(invoice.buyerPurchaseOrderNumber
      ? ["Bon de commande client : " + invoice.buyerPurchaseOrderNumber]
      : []),
    ...(invoice.priorDepositNumbers.length
      ? ["Acomptes précédents : " + invoice.priorDepositNumbers.join(", ")]
      : []),
    ...(invoice.notes.trim() ? ["Observations : " + invoice.notes] : []),
    ...(invoice.seller.insurerName
      ? [
          "Assurance professionnelle : " + invoice.seller.insurerName,
          ...(invoice.seller.insurerAddress ? ["Assureur : " + invoice.seller.insurerAddress] : []),
          ...(invoice.seller.insuranceCoverage
            ? ["Couverture : " + invoice.seller.insuranceCoverage]
            : []),
        ]
      : []),
    ...(invoice.seller.capital ? ["Capital social : " + invoice.seller.capital] : []),
    invoice.seller.legalForm +
      " · SIRET " +
      invoice.seller.siret +
      " · RCS : " +
      invoice.seller.rcs +
      (invoice.seller.ape ? " · APE : " + invoice.seller.ape : ""),
  ]);

  // Append the supplied sales terms only during generation of a new invoice.
  // Archived invoices are served from their saved PDF bytes, not from this renderer.
  const termsBottom = 760;
  function nextSalesTermsPage() {
    nextPage();
    text("CONDITIONS GÉNÉRALES DE VENTE", left + 12, 61, 11, true);
    y = 76;
  }
  nextSalesTermsPage();
  for (const section of invoiceSalesTerms) {
    if (y > termsBottom - 27) nextSalesTermsPage();
    text(section.heading, left + 12, y, 8.3, true);
    y += 12;
    const paragraphs =
      section.heading === "Paiements"
        ? [
            ...section.paragraphs,
            "Échéance au : " + dateFR(invoice.dueOn),
            ...paymentTerms,
            "En cas de non-paiement à l’échéance, l’entrepreneur pourra suspendre les travaux dans un délai de 3 jours, après mise en demeure préalable au client restée infructueuse.",
          ]
        : section.paragraphs;
    for (const paragraph of paragraphs) {
      for (const line of wrapTo(paragraph, 525, 7.7)) {
        if (y > termsBottom - 11) nextSalesTermsPage();
        text(line, left + 12, y, 7.7);
        y += 9.8;
      }
    }
    y += 5;
  }

  const total = pages.length;
  for (const [i, page] of pages.entries()) {
    current = page;
    if (options.testOnly) text("SPECIMEN - TEST - NON VALABLE", left, 773, 9, true, blue);
    rule(781);
    const footer = [
      invoice.seller.name +
        " - " +
        invoice.seller.address +
        ", " +
        invoice.seller.postalCode +
        " " +
        invoice.seller.city,
      [invoice.seller.legalForm, "SIRET " + invoice.seller.siret, "RCS " + invoice.seller.rcs]
        .filter(Boolean)
        .join(" - "),
    ]
      .flatMap((line) => wrapTo(line, 356, 7))
      .slice(0, 4);
    footer.forEach((line, n) => text(line, (left + right - width(line, 7)) / 2, 794 + n * 9, 7));
    numeric(invoice.number, right, 794, 87, 7.5);
    text(`Page ${i + 1}/${total}`, right, 805, 7.5, false, ink, true);
  }

  const objects: Buffer[] = [];
  function append(input: string | Buffer): number {
    objects.push(typeof input === "string" ? Buffer.from(input, "latin1") : input);
    return objects.length;
  }
  append("<< /Type /Catalog /Pages 2 0 R >>");
  append("");
  append(`<< /Type /Font /Subtype /Type1 /BaseFont /${normalFont} /Encoding /WinAnsiEncoding >>`);
  append(`<< /Type /Font /Subtype /Type1 /BaseFont /${boldFont} /Encoding /WinAnsiEncoding >>`);
  const logoId = append(
    Buffer.concat([
      Buffer.from(
        `<< /Type /XObject /Subtype /Image /Width 1563 /Height 1563 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logo.length} >>\nstream\n`,
        "ascii",
      ),
      logo,
      Buffer.from("\nendstream", "ascii"),
    ]),
  );
  const pageIds: number[] = [];
  for (const page of pages) {
    const bytes = Buffer.from(page.join("\n") + "\n", "latin1");
    const streamId = append(
      Buffer.concat([
        Buffer.from("<< /Length " + bytes.length + " >>\nstream\n", "ascii"),
        bytes,
        Buffer.from("endstream", "ascii"),
      ]),
    );
    pageIds.push(
      append(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources " +
          `<< /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Logo ${logoId} 0 R >> >> /Contents ` +
          streamId +
          " 0 R >>",
      ),
    );
  }
  objects[1] = Buffer.from(
    "<< /Type /Pages /Count " +
      pageIds.length +
      " /Kids [" +
      pageIds.map((id) => id + " 0 R").join(" ") +
      "] >>",
    "ascii",
  );
  const output: Buffer[] = [Buffer.from("%PDF-1.4\n%PAPOT\n", "ascii")];
  const offsets: number[] = [0];
  let offset = output[0].length;
  for (const [index, obj] of objects.entries()) {
    const bytes = Buffer.concat([
      Buffer.from(index + 1 + " 0 obj\n", "ascii"),
      obj,
      Buffer.from("\nendobj\n", "ascii"),
    ]);
    offsets.push(offset);
    output.push(bytes);
    offset += bytes.length;
  }
  output.push(
    Buffer.from(
      "xref\n0 " +
        (objects.length + 1) +
        "\n0000000000 65535 f \n" +
        offsets
          .slice(1)
          .map((value) => String(value).padStart(10, "0") + " 00000 n \n")
          .join("") +
        "trailer\n<< /Size " +
        (objects.length + 1) +
        " /Root 1 0 R >>\nstartxref\n" +
        offset +
        "\n%%EOF\n",
      "ascii",
    ),
  );
  return new Uint8Array(Buffer.concat(output));
}
