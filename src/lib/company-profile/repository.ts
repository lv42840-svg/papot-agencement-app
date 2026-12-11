import type { PdfTypography } from "../documents/pdf-typography";
import type { CompanyProfile } from "./domain";

export interface CompanyProfileRepository {
  load(): Promise<CompanyProfile>;
  setPdfTypography(typography: PdfTypography): Promise<CompanyProfile>;
  replace(profile: CompanyProfile): Promise<CompanyProfile>;
}
