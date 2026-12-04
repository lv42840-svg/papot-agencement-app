import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  readCommercialDocument,
  uploadCommercialDocuments,
} from "@/lib/commercial/document-storage";
import {
  commercialDocumentSchema,
  commercialHasSignedQuote,
  isCommercialSignedQuote,
  type CommercialCase,
} from "@/lib/commercial/domain";
import { requireSignedQuote } from "@/lib/quotes/signed-document";
import { canAttachSignedQuote } from "@/lib/quotes/signed-document-status";
import type { NativeQuoteRecord } from "@/lib/quotes/store";
import { ServerFileStore } from "@/lib/server-files/storage";

vi.mock("server-only", () => ({}));

const caseId = "11111111-1111-4111-8111-111111111111";
const quoteId = "22222222-2222-4222-8222-222222222222";
const pdf = "%PDF-1.7\ncontenu de test\n%%EOF\n";
const quote = {
  id: quoteId,
  commercialCaseId: caseId,
  status: "FROZEN",
  finalPdf: { quoteNumber: "D-2026-001" },
} as NativeQuoteRecord;

describe("archive du devis signé depuis le chantier", () => {
  it("autorise un devis validé, envoyé ou accepté de cette affaire, jamais un brouillon", () => {
    for (const status of ["FROZEN", "SENT", "ACCEPTED"] as const) {
      expect(requireSignedQuote({ ...quote, status }, caseId)).toMatchObject({ status });
    }
    const draft = { ...quote, status: "DRAFT" as const, finalPdf: null };
    expect(canAttachSignedQuote(draft)).toBe(false);
    expect(() => requireSignedQuote(draft, caseId)).toThrow("COMMERCIAL_SIGNED_QUOTE_NOT_FINAL");
    expect(() => requireSignedQuote(quote, quoteId)).toThrow("COMMERCIAL_SIGNED_QUOTE_NOT_FOUND");
  });

  it("conserve l’original, relit la pièce jointe et garde la compatibilité des anciens dépôts", async () => {
    const root = await mkdtemp(join(tmpdir(), "papot-signed-"));
    try {
      const transport = { store: new ServerFileStore(root), displayName: "Atelier test" };
      const base = {
        caseName: "Chantier test",
        clientName: "Client test",
        creationYear: 2026,
      };
      const file = (text: string) => new File([text], "Devis.pdf", { type: "application/pdf" });
      const [original] = await uploadCommercialDocuments(transport, {
        ...base,
        files: [file(pdf)],
        options: { category: "QUOTE", isCurrent: true },
      });
      const opts = {
        category: "QUOTE" as const,
        isCurrent: false,
        signedQuote: { id: quoteId, storageLabel: "Devis D-2026-001 - Base - V1" },
      };
      const signedPdf = pdf.replace("contenu", "signature");
      const [signed] = await uploadCommercialDocuments(transport, {
        ...base,
        files: [file(signedPdf)],
        options: opts,
      });
      expect(signed.storagePath).not.toBe(original.storagePath);
      expect(commercialDocumentSchema.parse(signed)).toMatchObject({
        signedQuoteId: quoteId,
        isSignedQuote: true,
        isCurrent: false,
      });
      expect(commercialHasSignedQuote({ documents: [original, signed] } as CommercialCase)).toBe(
        true,
      );
      expect(isCommercialSignedQuote({ ...original, legacySignedQuote: true })).toBe(true);
      expect(commercialDocumentSchema.parse(original)).not.toHaveProperty("signedQuoteId");
      expect((await readCommercialDocument(transport, original)).toString()).toBe(pdf);
      expect((await readCommercialDocument(transport, signed)).toString()).toBe(signedPdf);
      await expect(
        uploadCommercialDocuments(transport, {
          ...base,
          files: [file("Pas un PDF")],
          options: opts,
        }),
      ).rejects.toThrow("COMMERCIAL_SIGNED_QUOTE_PDF_REQUIRED");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
