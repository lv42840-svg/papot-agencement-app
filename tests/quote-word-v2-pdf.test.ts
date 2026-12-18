import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  cloneZipEntryWithData,
  readZipArchive,
  writeZipArchive,
} from "../src/lib/documents/zip-archive";
import { assertQuoteWordV2PdfReady, renderQuoteWordV2Pdf } from "../src/lib/quotes/word-v2-pdf";
import { makeQuoteWordV2TestDocument } from "./fixtures/quote-word-v2-document";

const templatePath = new URL("../docs/templates/PAPOT_Template_Devis_V2.docx", import.meta.url);
const validPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n", "ascii");

describe("quote Word V2 PDF", () => {
  it("refuse encore un document sans numéro", () => {
    const document = makeQuoteWordV2TestDocument();
    document.quote.number = "";
    expect(() => assertQuoteWordV2PdfReady(document)).toThrow(
      "QUOTE_WORD_V2_PDF_REQUIRED_FIELDS:devis_numero",
    );
  });

  async function renderDocumentXml(
    document: ReturnType<typeof makeQuoteWordV2TestDocument>,
    template = readFileSync(templatePath),
  ) {
    const generated = await renderQuoteWordV2Pdf(template, document, async () => validPdf);
    return Buffer.from(
      readZipArchive(generated.docx).find(({ name }) => name === "word/document.xml")!.data,
    ).toString("utf8");
  }

  it("génère et convertit un devis sans délais ni libellés de dates orphelins", async () => {
    const document = makeQuoteWordV2TestDocument();
    Object.assign(document.quote, { workStartDate: "", workDuration: "", workEndDate: "" });
    const xml = await renderDocumentXml(document);
    expect(xml).not.toContain("Début des travaux le :");
    expect(xml).not.toContain("Durée estimée à :");
    expect(xml).not.toContain("Date limite de fin de chantier le :");
    expect(xml).not.toContain("Délais d’exécution :");
  });

  it("imprime le délai libre à la place des anciens champs et permet de tout effacer", async () => {
    const document = makeQuoteWordV2TestDocument();
    document.quote.executionTerms = "Pose avant le 18/01/2027 & accès confirmé";
    const text = await renderDocumentXml(document);
    expect(text).toContain("Délais d’exécution : Pose avant le 18/01/2027 &amp; accès confirmé");
    expect(text).not.toContain("Date limite de fin de chantier le :");
    expect(text).not.toContain("16/10/2026");
    document.quote.executionTerms = "";
    expect(await renderDocumentXml(document)).not.toContain("05/10/2026");
  });

  it("imprime une seule fois le délai libre dans un modèle aux libellés différents", async () => {
    const document = makeQuoteWordV2TestDocument();
    document.quote.executionTerms = "Intervention sous 3 semaines";
    const template = Buffer.from(
      writeZipArchive(
        readZipArchive(readFileSync(templatePath)).map((entry) =>
          entry.name === "word/document.xml"
            ? cloneZipEntryWithData(
                entry,
                Buffer.from(
                  Buffer.from(entry.data)
                    .toString("utf8")
                    .replace("Début des travaux le :", "Démarrage :")
                    .replace("Durée estimée à :", "Durée :")
                    .replace("Date limite de fin de chantier le :", "Achèvement :"),
                ),
              )
            : entry,
        ),
      ),
    );
    const xml = await renderDocumentXml(document, template);
    expect(xml.match(/Délais d’exécution : Intervention sous 3 semaines/g)).toHaveLength(1);
    expect(xml).not.toContain("Démarrage :");
    expect(xml).not.toContain("Achèvement :");
  });

  it("imprime les anciennes dates partielles sans inventer le début ni la durée", async () => {
    const document = makeQuoteWordV2TestDocument();
    Object.assign(document.quote, { workStartDate: "", workDuration: "" });
    const xml = await renderDocumentXml(document);
    expect(xml).toContain("Date limite de fin de chantier le :");
    expect(xml).toContain("16/10/2026");
    expect(xml).not.toContain("Début des travaux le :");
  });

  it("produit le DOCX rempli avant de le transmettre au convertisseur PDF", async () => {
    const document = makeQuoteWordV2TestDocument();
    let convertedDocx: Uint8Array | null = null;

    const generated = await renderQuoteWordV2Pdf(
      readFileSync(templatePath),
      document,
      async (docx) => {
        convertedDocx = docx;
        return validPdf;
      },
    );

    expect(convertedDocx).not.toBeNull();
    expect(
      Buffer.from(convertedDocx ?? [])
        .subarray(0, 2)
        .toString("ascii"),
    ).toBe("PK");
    expect(Buffer.from(generated.pdf)).toEqual(validPdf);
    expect(generated.document.quote.number).toBe("D-2026-0042");
  });
});
