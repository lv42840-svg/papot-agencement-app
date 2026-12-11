import { expect, it } from "vitest";
import { parseCompanyProfile } from "../src/lib/company-profile/domain";
import { defaultPdfTypography, pdfTypographySchema } from "../src/lib/documents/pdf-typography";

it("loads older profiles and validates only supported shared PDF settings", () => {
  expect(
    parseCompanyProfile({ name: "Société test" }).pdfTypography ?? defaultPdfTypography,
  ).toEqual({ family: "sans", lineSizePt: 10 });
  const pdfTypography = { family: "serif", lineSizePt: 11 };
  expect(parseCompanyProfile({ name: "Société test", pdfTypography }).pdfTypography).toEqual(
    pdfTypography,
  );
  expect(pdfTypographySchema.safeParse({ family: "external", lineSizePt: 30 }).success).toBe(false);
  expect(pdfTypographySchema.safeParse({ family: "sans", lineSizePt: 9.5 }).success).toBe(false);
});
