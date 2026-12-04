import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";

const actor = { userId: "11111111-1111-4111-8111-111111111111", displayName: "Essai" };
vi.mock("server-only", () => ({}));
vi.mock("@/lib/local-db/runtime", () => ({ isLocalStorageMode: () => false }));
vi.mock("@/lib/auth/permissions", () => ({ requireSpecialPermission: vi.fn() }));
vi.mock("@/lib/desktop/request-context", () => ({
  requireModuleRequestContext: vi.fn(async () => ({
    user: { id: actor.userId, displayName: actor.displayName },
  })),
  desktopRequestErrorStatus: vi.fn(),
}));

import { POST } from "../src/app/api/desktop/chantiers/launch/route";
import {
  chantierStorageFolder,
  commercialStorageFolder,
} from "../src/lib/chantiers/folder-lifecycle";
import { createInitialCommercialPayload } from "../src/lib/commercial/domain";
import { applyCommercialMutation } from "../src/lib/commercial/mutations";
import { applyQuotesMutation, quotesMutationSchema } from "../src/lib/quotes/mutations";
import {
  createInitialNativeQuotesPayload,
  parseNativeQuotesPayload,
} from "../src/lib/quotes/store";
import { runServerDbMigrations } from "../src/lib/server-db/migrations";
import { closeServerDbPool } from "../src/lib/server-db/pool";
import { getServerFileStore } from "../src/lib/server-files/runtime";

const describeWithPostgres = process.env.PAPOT_DATABASE_URL ? describe : describe.skip;

describeWithPostgres("Lancer chantier avec un devis PDF final dans PostgreSQL", () => {
  it.each([false, true])(
    "transfère le devis sans demander de deuxième connexion (dossier déjà déplacé : %s)",
    async (alreadyMoved) => {
      const database = new Pool({ connectionString: process.env.PAPOT_DATABASE_URL });
      const schema = "launch_test_" + randomUUID().replaceAll("-", "");
      const filesDir = await mkdtemp(join(tmpdir(), "papot-test-launch-"));
      await database.query(`CREATE SCHEMA "${schema}"`);
      const pool = new Pool({
        connectionString: process.env.PAPOT_DATABASE_URL,
        options: `-c search_path=${schema}`,
        max: 1,
        connectionTimeoutMillis: 1000,
      });
      try {
        // All requests share the same pool, as in production. One available slot
        // simulates concurrent work already using the other connections.
        Object.assign(globalThis, { __papotServerDbPool: pool });
        vi.stubEnv("PAPOT_STORAGE_MODE", "postgres");
        vi.stubEnv("PAPOT_POSTGRES_BOOTSTRAP_MODE", "fresh");
        vi.stubEnv("PAPOT_SERVER_FILES_ROOT", filesDir);
        await runServerDbMigrations(pool);

        const now = new Date();
        const date = now.toISOString().slice(0, 10);
        const commercial = applyCommercialMutation(
          createInitialCommercialPayload(),
          {
            action: "create",
            name: "Affaire essai",
            clientName: "Client essai",
            siteLabel: "",
            description: "",
            nextAction: "",
            reviewDate: date,
          },
          actor,
          now,
        ).payload;
        const affair = commercial.cases[0];
        const quotes = parseNativeQuotesPayload(
          applyQuotesMutation(
            createInitialNativeQuotesPayload(),
            quotesMutationSchema.parse({
              action: "createDraft",
              commercialCaseId: affair.id,
              subject: "Devis essai",
              issueDate: date,
              variantName: "Base",
              paymentTerms: "30 jours",
            }),
            actor,
            randomUUID(),
            now,
          ).payload,
        );
        const quote = quotes.quotes[0];
        const pdf = Buffer.from("%PDF-1.4\nDevis essai\n%%EOF");
        const store = getServerFileStore();
        const oldPath = `${commercialStorageFolder(affair)}/Devis/devis.pdf`;
        const saved = await store.writeBytes(oldPath, pdf);
        const documentId = randomUUID();
        quote.status = "SENT";
        quote.finalPdf = {
          commercialDocumentId: documentId,
          quoteNumber: `D-${date.slice(0, 4)}-0001`,
          variantName: quote.variantName,
          version: quote.version,
          fileName: "devis.pdf",
          storagePath: oldPath,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          archivedAt: now.toISOString(),
          archivedByName: actor.displayName,
        };
        affair.status = "CONFIRMED";
        affair.plannedInstallDate = date;
        affair.retainedQuoteIds = [quote.id];
        affair.documents.push({
          id: documentId,
          fileName: "devis.pdf",
          contentType: "application/pdf",
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          storagePath: oldPath,
          category: "QUOTE",
          versionLabel: "V1",
          variantLabel: "Base",
          isCurrent: true,
          isSignedQuote: false,
          uploadedAt: now.toISOString(),
          uploadedByName: actor.displayName,
        });
        await pool.query("UPDATE papot_quotes_state SET payload = $1 WHERE scope = 'global'", [
          quotes,
        ]);
        await pool.query("UPDATE papot_commercial_state SET payload = $1 WHERE scope = 'global'", [
          commercial,
        ]);

        if (alreadyMoved) {
          const target = chantierStorageFolder({
            id: affair.id,
            launchYear: now.getFullYear(),
            number: `${now.getFullYear()}-001`,
            clientName: affair.clientName,
            name: affair.name,
            status: "ACTIVE",
          });
          await store.moveDirectory(commercialStorageFolder(affair), target);
        }

        const launch = () =>
          POST(
            new Request("http://localhost/api/desktop/chantiers/launch", {
              method: "POST",
              body: JSON.stringify({ commercialCaseId: affair.id, be: 0, workshop: 0, install: 0 }),
            }),
          );
        const response = await launch();
        expect(response.status, await response.clone().text()).toBe(200);
        expect((await response.json()).focusChantierId).toBe(affair.id);
        const quoteRow = await pool.query(
          "SELECT payload FROM papot_quotes_state WHERE scope = 'global'",
        );
        const after = parseNativeQuotesPayload(quoteRow.rows[0].payload).quotes[0];
        const path = after.finalPdf!.storagePath;
        expect(path).toMatch(/^Chantier\//);
        expect(await store.readBytes(path, saved.sha256)).toEqual(pdf);
        const commercialRow = await pool.query(
          "SELECT payload FROM papot_commercial_state WHERE scope = 'global'",
        );
        expect(commercialRow.rows[0].payload.cases[0].documents[0].storagePath).toBe(path);

        const repeat = await launch();
        expect(repeat.status).toBe(200);
        const repeated = await repeat.json();
        expect(repeated.focusChantierId).toBe(affair.id);
        expect(repeated.payload.chantiers).toHaveLength(1);
      } finally {
        vi.unstubAllEnvs();
        await closeServerDbPool();
        await database.query(`DROP SCHEMA "${schema}" CASCADE`);
        await database.end();
        await rm(filesDir, { recursive: true, force: true });
      }
    },
    20_000,
  );
});
