import "server-only";

import type { Pool } from "pg";
import { getServerDbPool } from "../server-db/pool";
import { withServerDbTransaction } from "../server-db/transaction";
import { parseCompanyProfile, type CompanyProfile } from "./domain";
import type { CompanyProfileRepository } from "./repository";

type CompanyProfileRow = {
  payload: unknown;
};

export function createPostgresCompanyProfileRepository(
  pool: Pool = getServerDbPool(),
): CompanyProfileRepository {
  return {
    async load() {
      const result = await pool.query<CompanyProfileRow>(
        "SELECT payload FROM papot_company_profile WHERE scope = 'global'",
      );
      const row = result.rows[0];
      if (!row) throw new Error("COMPANY_PROFILE_STORAGE_NOT_INITIALIZED");
      return parseCompanyProfile(row.payload);
    },

    async replace(profile: CompanyProfile) {
      const parsed = parseCompanyProfile(profile);
      return withServerDbTransaction(async (client) => {
        const result = await client.query<CompanyProfileRow>(
          `
            UPDATE papot_company_profile
            SET version = version + 1,
                payload = ($1::jsonb - 'pdfTypography') ||
                          CASE WHEN payload ? 'pdfTypography'
                          THEN jsonb_build_object('pdfTypography', payload->'pdfTypography')
                          ELSE '{}'::jsonb END,
                updated_at = NOW()
            WHERE scope = 'global'
            RETURNING payload
          `,
          [parsed],
        );
        const row = result.rows[0];
        if (!row) throw new Error("COMPANY_PROFILE_STORAGE_NOT_INITIALIZED");
        return parseCompanyProfile(row.payload);
      }, pool);
    },
    async setPdfTypography(typography) {
      return withServerDbTransaction(async (client) => {
        const result = await client.query<CompanyProfileRow>(
          `UPDATE papot_company_profile
           SET version = version + 1,
               payload = jsonb_set(payload, '{pdfTypography}', $1::jsonb),
               updated_at = NOW()
           WHERE scope = 'global'
           RETURNING payload`,
          [typography],
        );
        const row = result.rows[0];
        if (!row) throw new Error("COMPANY_PROFILE_STORAGE_NOT_INITIALIZED");
        return parseCompanyProfile(row.payload);
      }, pool);
    },
  };
}
