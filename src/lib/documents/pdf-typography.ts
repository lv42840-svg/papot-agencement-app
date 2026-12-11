import { z } from "zod";

export const pdfTypographySchema = z
  .object({
    family: z.enum(["sans", "serif", "mono"]),
    lineSizePt: z.number().int().min(8).max(14),
  })
  .strict();

export type PdfTypography = z.infer<typeof pdfTypographySchema>;

export const defaultPdfTypography: PdfTypography = { family: "sans", lineSizePt: 10 };

export const pdfTypographyFontNames = {
  sans: "Arial",
  serif: "Times New Roman",
  mono: "Courier New",
} satisfies Record<PdfTypography["family"], string>;
