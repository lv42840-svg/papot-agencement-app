import "server-only";

import { readLocalSnapshot, mutateLocalSnapshot } from "@/lib/local-db/runtime";
import { parseCompanyProfile, type CompanyProfile } from "./domain";
import type { CompanyProfileRepository } from "./repository";

const RESOURCE_KEY = "company-profile";

export function createLocalCompanyProfileRepository(): CompanyProfileRepository {
  return {
    async load() {
      return readLocalSnapshot(RESOURCE_KEY, parseCompanyProfile).payload;
    },

    async replace(profile: CompanyProfile) {
      return mutateLocalSnapshot(RESOURCE_KEY, parseCompanyProfile, (current) => {
        const payload = { ...profile, pdfTypography: current.payload.pdfTypography };
        return { payload, result: payload };
      });
    },
    async setPdfTypography(pdfTypography) {
      return mutateLocalSnapshot(RESOURCE_KEY, parseCompanyProfile, (current) => {
        const payload = { ...current.payload, pdfTypography };
        return { payload, result: payload };
      });
    },
  };
}
