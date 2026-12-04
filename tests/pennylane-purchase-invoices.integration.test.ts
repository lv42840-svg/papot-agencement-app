import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { runServerDbMigrations } from "../src/lib/server-db/migrations";
import { closeServerDbPool, getServerDbPool } from "../src/lib/server-db/pool";
import {
  readPurchaseInvoiceWorkspace,
  readPendingPurchaseInvoiceSummary,
  readValidatedPurchaseCosts,
  writePurchaseInvoiceAllocation,
  writePurchaseInvoiceDisposition,
  autoAllocateImportedGeneralExpensesInvoices,
} from "../src/lib/pennylane/purchase-invoice-store";
import {
  sourceRevision,
  type InvoiceAllocationDraft,
} from "../src/lib/pennylane/purchase-allocations";
import { publishPennylaneSnapshots } from "../src/lib/pennylane/store";

const describeIfPostgres = process.env.PAPOT_DATABASE_URL ? describe : describe.skip;
const id = "987654321012";
const otherId = "987654321013";
const supplier = "987654321014";
const basePayload = {
  id: Number(id),
  supplier: { id: Number(supplier) },
  invoice_number: "TEST-BC-2026-11-16",
  date: "2026-11-16",
  currency: "EUR",
  currency_amount_before_tax: "100.00",
  filename: "test.pdf",
  accounting_status: "complete",
};

function draft(): InvoiceAllocationDraft {
  return {
    mode: "GLOBAL",
    rows: [
      {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        sourceLineId: null,
        destination: { kind: "GENERAL_EXPENSES", chantierId: null },
        amountHtCents: 10000,
      },
    ],
    charges: [],
    orderLinks: [],
    note: "",
  };
}

describeIfPostgres("Pennylane purchase invoice workflow in isolated PostgreSQL", () => {
  let pool: Pool;
  let revision = "";

  beforeAll(async () => {
    pool = getServerDbPool();
    await runServerDbMigrations(pool);
    await pool.query(
      "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('suppliers',$1,$2::jsonb,NOW()),('supplier_invoices',$3,$4::jsonb,NOW()) ON CONFLICT (resource, external_id) DO UPDATE SET payload=EXCLUDED.payload, synced_at=NOW()",
      [
        supplier,
        JSON.stringify({ id: Number(supplier), name: "Fournisseur de test" }),
        id,
        JSON.stringify(basePayload),
      ],
    );
    await pool.query(
      "INSERT INTO papot_pennylane_sync_state (resource, company_name, synced_at, item_count) VALUES ('supplier_invoices','PAPOT LIBERAL',NOW(),1) ON CONFLICT (resource) DO UPDATE SET synced_at=NOW(), item_count=1",
    );
  });

  afterAll(async () => {
    if (!pool) return;
    await pool.query(
      "DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id IN ($1, $2)",
      [id, otherId],
    );
    await pool.query(
      "DELETE FROM papot_pennylane_supplier_invoice_archive WHERE invoice_id IN ($1, $2, $3)",
      [id, otherId, "987654321017"],
    );
    await pool.query("DELETE FROM papot_pennylane_staging WHERE external_id IN ($1, $2, $3)", [
      id,
      otherId,
      supplier,
    ]);
    await pool.query("DELETE FROM papot_pennylane_sync_state WHERE resource = 'supplier_invoices'");
    await closeServerDbPool();
  });

  it("reads a real V2 EUR amount and stores a draft without real costs", async () => {
    const data = await readPurchaseInvoiceWorkspace(pool);
    const invoice = data.invoices.find((item) => item.id === id)!;
    expect(invoice).toBeTruthy();
    expect(invoice.amountHtCents).toBe(10000);
    expect(invoice.supplierName).toBe("Fournisseur de test");
    revision = invoice.sourceRevision;
    const incomplete = { ...draft(), rows: [] };
    const result = await writePurchaseInvoiceAllocation(
      "SAVE",
      id,
      0,
      revision,
      incomplete,
      "Nadia",
      pool,
    );
    expect(result.version).toBe(1);
    expect(result.approved).toBeNull();
    const costs = await readValidatedPurchaseCosts(pool);
    expect(costs.imported).toBe(true);
    expect(costs.byChantier).toEqual({});
  });

  it("refuses an incomplete validation and protects against outdated versions", async () => {
    await expect(
      writePurchaseInvoiceAllocation(
        "VALIDATE",
        id,
        1,
        revision,
        {
          ...draft(),
          rows: [],
        },
        "Nadia",
        pool,
      ),
    ).rejects.toThrow("INVOICE_ALLOCATION_INCOMPLETE");
    await expect(
      writePurchaseInvoiceAllocation("SAVE", id, 0, revision, draft(), "Nadia", pool),
    ).rejects.toThrow("INVOICE_VERSION_CONFLICT");
  });

  it("validates the complete bill and retains a full audit trail", async () => {
    const result = await writePurchaseInvoiceAllocation(
      "VALIDATE",
      id,
      1,
      revision,
      draft(),
      "Nadia",
      pool,
    );
    expect(result.version).toBe(2);
    expect(result.approved?.amountHtCents).toBe(10000);
    expect(result.history).toHaveLength(2);
    const record = await pool.query<{ approved: { validatedBy: string }; history: unknown[] }>(
      "SELECT approved, history FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1",
      [id],
    );
    expect(record.rows[0]?.approved.validatedBy).toBe("Nadia");
    expect(record.rows[0]?.history).toHaveLength(2);
  });

  it("blocks potential duplicates and stale invoice revisions", async () => {
    await pool.query(
      "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW())",
      [otherId, JSON.stringify({ ...basePayload, id: Number(otherId) })],
    );
    await expect(
      writePurchaseInvoiceAllocation("VALIDATE", id, 2, revision, draft(), "Nadia", pool),
    ).rejects.toThrow("INVOICE_POSSIBLE_DUPLICATE");
    await pool.query("DELETE FROM papot_pennylane_staging WHERE external_id=$1", [otherId]);
    await pool.query(
      "UPDATE papot_pennylane_staging SET payload = jsonb_set(payload, '{currency_amount_before_tax}', '\"101.00\"'::jsonb) WHERE resource='supplier_invoices' AND external_id=$1",
      [id],
    );
    await expect(
      writePurchaseInvoiceAllocation("VALIDATE", id, 2, revision, draft(), "Nadia", pool),
    ).rejects.toThrow("INVOICE_SOURCE_CHANGED");
  });
  it("accepte deux factures du même montant si leurs numéros sont distincts", async () => {
    const payload = {
      ...basePayload,
      id: Number(otherId),
      invoice_number: "AUTRE-FACTURE-VALIDABLE",
      currency_amount_before_tax: "101.00",
    };
    await pool.query(
      "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW())",
      [otherId, JSON.stringify(payload)],
    );
    try {
      const workspace = await readPurchaseInvoiceWorkspace(pool);
      const candidate = workspace.invoices.find((item) => item.id === otherId)!;
      expect(candidate.duplicateIds).toEqual([]);
      const result = await writePurchaseInvoiceAllocation(
        "VALIDATE",
        otherId,
        0,
        candidate.sourceRevision,
        { ...draft(), rows: draft().rows.map((row) => ({ ...row, amountHtCents: 10100 })) },
        "Nadia",
        pool,
      );
      expect(result.approved?.amountHtCents).toBe(10100);
      expect(result.approved?.duplicateOverrideReason).toBeUndefined();
    } finally {
      await pool.query("DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1", [
        otherId,
      ]);
      await pool.query("DELETE FROM papot_pennylane_staging WHERE external_id=$1", [otherId]);
    }
  });

  it("bloque le même numéro malgré un montant différent, sauf exception motivée et auditée", async () => {
    const payload = {
      ...basePayload,
      id: Number(otherId),
      currency_amount_before_tax: "99.00",
      invoice_number: basePayload.invoice_number,
    };
    await pool.query(
      "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW())",
      [otherId, JSON.stringify(payload)],
    );
    try {
      const workspace = await readPurchaseInvoiceWorkspace(pool);
      const candidate = workspace.invoices.find((item) => item.id === otherId)!;
      expect(candidate.duplicateIds).toContain(id);
      const allocated = {
        ...draft(),
        rows: draft().rows.map((row) => ({ ...row, amountHtCents: 9900 })),
      };
      await expect(
        writePurchaseInvoiceAllocation(
          "VALIDATE",
          otherId,
          0,
          candidate.sourceRevision,
          allocated,
          "Nadia",
          pool,
        ),
      ).rejects.toThrow("INVOICE_POSSIBLE_DUPLICATE");
      await expect(
        writePurchaseInvoiceAllocation(
          "VALIDATE",
          otherId,
          0,
          candidate.sourceRevision,
          allocated,
          "Nadia",
          pool,
          "trop court",
        ),
      ).rejects.toThrow("INVOICE_POSSIBLE_DUPLICATE");
      const reason = "Factures comparées : livraisons réellement différentes";
      const accepted = await writePurchaseInvoiceAllocation(
        "VALIDATE",
        otherId,
        0,
        candidate.sourceRevision,
        allocated,
        "Nadia",
        pool,
        reason,
      );
      expect(accepted.approved?.duplicateOverrideReason).toBe(reason);
      expect(accepted.history[0].duplicateOverrideReason).toBe(reason);
      const record = await pool.query<{ history: Array<{ duplicateOverrideReason: string }> }>(
        "SELECT history FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1",
        [otherId],
      );
      expect(record.rows[0].history[0].duplicateOverrideReason).toBe(reason);
    } finally {
      await pool.query("DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1", [
        otherId,
      ]);
      await pool.query("DELETE FROM papot_pennylane_staging WHERE external_id=$1", [otherId]);
    }
  });

  it("valide immédiatement les FG éligibles dans PAPOT une seule fois, même avant Pennylane", async () => {
    const { parsePurchaseOrdersPayload } = await import("../src/lib/purchases/domain");
    const saved = await pool.query<{ payload: unknown }>(
      "SELECT payload FROM papot_purchase_orders_state WHERE scope = 'global'",
    );
    const original = saved.rows[0]?.payload;
    const preferences = {
      ...parsePurchaseOrdersPayload(original),
      supplierPreferences: [
        { supplierPennylaneId: supplier, defaultDestination: "GENERAL_EXPENSES" },
      ],
    };
    await pool.query(
      "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
      [JSON.stringify(preferences)],
    );
    try {
      await pool.query(
        "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW())",
        [
          otherId,
          JSON.stringify({
            ...basePayload,
            id: Number(otherId),
            invoice_number: "FG-AUTO-UNIQUE-2026",
            accounting_status: "pending",
            currency_amount_before_tax: "49.15",
          }),
        ],
      );
      const first = await autoAllocateImportedGeneralExpensesInvoices("Lucien", pool);
      expect(first.supplierCount).toBe(1);
      expect(first.assigned).toBe(1);
      expect(first.skippedExisting).toBeGreaterThanOrEqual(1);
      const read = await pool.query<{
        version: number;
        draft: InvoiceAllocationDraft;
        approved: { validatedBy: string; amountHtCents: number; sourceRevision: string } | null;
        history: Array<{ action: string; actor: string }>;
      }>(
        "SELECT version, draft, approved, history FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1",
        [otherId],
      );
      expect(read.rows[0].version).toBe(1);
      expect(read.rows[0].draft.rows[0].destination).toEqual({
        kind: "GENERAL_EXPENSES",
        chantierId: null,
      });
      expect(read.rows[0].draft.rows[0].amountHtCents).toBe(4915);
      expect(read.rows[0].approved).toMatchObject({
        validatedBy: "Lucien",
        amountHtCents: 4915,
      });
      const imported = await readPurchaseInvoiceWorkspace(pool);
      expect(imported.invoices.find((item) => item.id === otherId)?.workflow).toBe(
        "AWAITING_PENNYLANE",
      );
      expect(read.rows[0].history[0]).toMatchObject({ actor: "Lucien", action: "VALIDATE" });
      const second = await autoAllocateImportedGeneralExpensesInvoices("Nadia", pool);
      expect(second.assigned).toBe(0);
      expect(second.skippedExisting).toBeGreaterThanOrEqual(2);
      const after = await pool.query<{ version: number; history: unknown[] }>(
        "SELECT version, history FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1",
        [otherId],
      );
      expect(after.rows[0]).toMatchObject({ version: 1 });
      expect(after.rows[0].history).toHaveLength(1);
    } finally {
      await pool.query("DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1", [
        otherId,
      ]);
      await pool.query(
        "DELETE FROM papot_pennylane_staging WHERE resource='supplier_invoices' AND external_id=$1",
        [otherId],
      );
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [JSON.stringify(original)],
      );
    }
  });
  it("ne valide jamais automatiquement une facture d'un fournisseur FG ayant un BC chantier à rapprocher", async () => {
    const { addPurchaseOrder, parsePurchaseOrdersPayload } = await import(
      "../src/lib/purchases/domain"
    );
    const thirdId = "987654321015";
    const otherSupplier = "987654321016";
    const chantierId = "77777777-7777-4777-8777-777777777777";
    const original = (
      await pool.query<{ payload: unknown }>(
        "SELECT payload FROM papot_purchase_orders_state WHERE scope = 'global'",
      )
    ).rows[0]?.payload;
    const purchase = addPurchaseOrder(
      parsePurchaseOrdersPayload(original),
      "88888888-8888-4888-8888-888888888888",
      {
        mode: "QUICK",
        allocations: [{ chantierId, destinationType: "CHANTIER", amountHtCents: 2500 }],
        supplierName: "Fournisseur chantiers",
        supplierPennylaneId: otherSupplier,
        description: "BC à rapprocher manuellement",
      },
      new Map([[chantierId, "Chantier essai"]]),
      "Lucien",
    );
    await pool.query(
      "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
      [
        JSON.stringify({
          ...purchase,
          supplierPreferences: [
            { supplierPennylaneId: otherSupplier, defaultDestination: "GENERAL_EXPENSES" },
          ],
        }),
      ],
    );
    try {
      await pool.query(
        "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW())",
        [
          thirdId,
          JSON.stringify({
            ...basePayload,
            id: Number(thirdId),
            supplier: { id: Number(otherSupplier) },
            invoice_number: "FC-CHANTIER-INCERTAIN",
            currency_amount_before_tax: "25.00",
          }),
        ],
      );
      const batch = await autoAllocateImportedGeneralExpensesInvoices(
        "PAPOT · synchronisation",
        pool,
      );
      expect(batch.skippedChantierOrder).toBe(1);
      expect(batch.assigned).toBe(0);
      const state = await pool.query(
        "SELECT approved FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1",
        [thirdId],
      );
      expect(state.rows).toHaveLength(0);
    } finally {
      await pool.query(
        "DELETE FROM papot_pennylane_staging WHERE resource='supplier_invoices' AND external_id=$1",
        [thirdId],
      );
      await pool.query("DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1", [
        thirdId,
      ]);
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [JSON.stringify(original)],
      );
    }
  });
  it("compte les affectations PAPOT à valider, mais pas les validations en attente Pennylane", async () => {
    const pendingId = "987654321080";
    const approvedId = "987654321081";
    const pendingPayload = {
      ...basePayload,
      id: Number(pendingId),
      invoice_number: "TEST-DASHBOARD-PENDING",
    };
    const approvedPayload = {
      ...basePayload,
      id: Number(approvedId),
      invoice_number: "TEST-DASHBOARD-APPROVED",
      accounting_status: "validation_needed",
    };
    const approvedDraft = draft();
    const approval = {
      draft: approvedDraft,
      amountHtCents: 10000,
      sourceRevision: sourceRevision({
        invoiceNumber: approvedPayload.invoice_number,
        supplierId: supplier,
        amountHtCents: 10000,
        invoiceDate: approvedPayload.date,
        filename: approvedPayload.filename,
      }),
      validatedAt: new Date().toISOString(),
      validatedBy: "Nadia",
    };
    const before = await readPendingPurchaseInvoiceSummary(pool);
    expect(before.imported).toBe(true);
    try {
      await pool.query(
        "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices',$1,$2::jsonb,NOW()),('supplier_invoices',$3,$4::jsonb,NOW())",
        [pendingId, JSON.stringify(pendingPayload), approvedId, JSON.stringify(approvedPayload)],
      );
      const pending = await readPendingPurchaseInvoiceSummary(pool);
      expect(pending.pending).toBe(before.pending + 2);

      await pool.query(
        "INSERT INTO papot_pennylane_purchase_allocations (invoice_id, version, draft, approved, history) VALUES ($1,1,$2::jsonb,$3::jsonb,'[]'::jsonb)",
        [approvedId, JSON.stringify(approvedDraft), JSON.stringify(approval)],
      );
      const approved = await readPendingPurchaseInvoiceSummary(pool);
      expect(approved.pending).toBe(before.pending + 1);

      await pool.query(
        "UPDATE papot_pennylane_purchase_allocations SET draft=$2::jsonb WHERE invoice_id=$1",
        [approvedId, JSON.stringify({ ...approvedDraft, note: "À revalider" })],
      );
      const needsReview = await readPendingPurchaseInvoiceSummary(pool);
      expect(needsReview.pending).toBe(before.pending + 2);
    } finally {
      await pool.query(
        "DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id IN ($1,$2)",
        [pendingId, approvedId],
      );
      await pool.query(
        "DELETE FROM papot_pennylane_staging WHERE resource='supplier_invoices' AND external_id IN ($1,$2)",
        [pendingId, approvedId],
      );
    }
  });

  it("conserve le coût d'une facture validée après disparition de la liste Pennylane, sans doublon", async () => {
    const archivedId = "987654321017";
    const chantierId = "99999999-9999-4999-8999-999999999999";
    const payload = {
      ...basePayload,
      id: Number(archivedId),
      invoice_number: "TEST-HISTORIQUE-CHANTIER",
    };
    const allocation: InvoiceAllocationDraft = {
      ...draft(),
      rows: [
        {
          ...draft().rows[0],
          destination: { kind: "CHANTIER", chantierId },
        },
      ],
    };
    const approved = {
      draft: allocation,
      amountHtCents: 10000,
      sourceRevision: sourceRevision({
        invoiceNumber: payload.invoice_number,
        supplierId: supplier,
        amountHtCents: 10000,
        invoiceDate: payload.date,
        filename: payload.filename,
      }),
      validatedAt: new Date().toISOString(),
      validatedBy: "Nadia",
    };
    await pool.query(
      "INSERT INTO papot_pennylane_staging (resource, external_id, payload, synced_at) VALUES ('supplier_invoices', $1, $2::jsonb, NOW())",
      [archivedId, JSON.stringify(payload)],
    );
    await pool.query(
      "INSERT INTO papot_pennylane_purchase_allocations (invoice_id, version, draft, approved, history) VALUES ($1, 1, $2::jsonb, $3::jsonb, '[]'::jsonb)",
      [archivedId, JSON.stringify(allocation), JSON.stringify(approved)],
    );
    try {
      const before = await readValidatedPurchaseCosts(pool);
      expect(before.byChantier[chantierId]).toBe(10000);
      expect(before.provisionalByChantier[chantierId]).toBe(false);

      await publishPennylaneSnapshots(
        "PAPOT LIBERAL",
        { suppliers: [], supplier_invoices: [], customers: [], customer_invoices: [] },
        pool,
      );
      const source = await pool.query(
        "SELECT external_id FROM papot_pennylane_staging WHERE resource='supplier_invoices' AND external_id=$1",
        [archivedId],
      );
      expect(source.rows).toHaveLength(0);
      const archive = await pool.query(
        "SELECT payload FROM papot_pennylane_supplier_invoice_archive WHERE invoice_id=$1",
        [archivedId],
      );
      expect(archive.rows).toHaveLength(1);

      const after = await readValidatedPurchaseCosts(pool);
      expect(after.byChantier[chantierId]).toBe(10000);
      expect(after.provisionalByChantier[chantierId]).toBe(true);
      const workspace = await readPurchaseInvoiceWorkspace(pool);
      expect(workspace.validatedInvoices.find((row) => row.id === archivedId)).toMatchObject({
        availableInPennylane: false,
        workflow: "VALIDATED",
      });

      await publishPennylaneSnapshots(
        "PAPOT LIBERAL",
        { suppliers: [], supplier_invoices: [], customers: [], customer_invoices: [] },
        pool,
      );
      expect((await readValidatedPurchaseCosts(pool)).byChantier[chantierId]).toBe(10000);
    } finally {
      await pool.query("DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id=$1", [
        archivedId,
      ]);
      await pool.query("DELETE FROM papot_pennylane_supplier_invoice_archive WHERE invoice_id=$1", [
        archivedId,
      ]);
    }
  });
  it("écarte une erreur Pennylane des coûts, des BC et des doublons, même après resynchronisation", async () => {
    const { addPurchaseOrder, parsePurchaseOrdersPayload } = await import(
      "../src/lib/purchases/domain"
    );
    const ignoredId = "987654321092";
    const originalId = "987654321093";
    const chantierId = "99999999-9999-4999-8999-999999999991";
    const orderRequestId = "88888888-8888-4888-8888-888888888891";
    const invoiceNumber = "TEST-ORIGINAL-ET-DOUBLON";
    const invoices = [ignoredId, originalId].map((id) => ({
      ...basePayload,
      invoice_number: invoiceNumber,
      id: Number(id),
    }));
    const snapshots = {
      suppliers: [{ id: Number(supplier), name: "Fournisseur de test" }],
      supplier_invoices: invoices,
      customers: [],
      customer_invoices: [],
    };
    const sourceRev = sourceRevision({
      invoiceNumber,
      supplierId: supplier,
      amountHtCents: 10000,
      invoiceDate: basePayload.date,
      filename: basePayload.filename,
    });
    const previousOrders = (
      await pool.query<{ payload: unknown }>(
        "SELECT payload FROM papot_purchase_orders_state WHERE scope = 'global'",
      )
    ).rows[0].payload;
    const orders = addPurchaseOrder(
      parsePurchaseOrdersPayload(previousOrders),
      orderRequestId,
      {
        mode: "QUICK",
        allocations: [{ chantierId, destinationType: "CHANTIER", amountHtCents: 10000 }],
        supplierName: "Fournisseur de test",
        supplierPennylaneId: supplier,
        description: "Test facture écartée",
      },
      new Map([[chantierId, "Chantier essai"]]),
      "Lucien",
    );
    const orderId = orders.orders.at(-1)!.id;
    const approvedDraft: InvoiceAllocationDraft = {
      ...draft(),
      rows: [{ ...draft().rows[0], destination: { kind: "CHANTIER", chantierId } }],
      orderLinks: [{ orderId, appliedHtCents: 10000, settle: true }],
    };
    const approval = {
      draft: approvedDraft,
      amountHtCents: 10000,
      sourceRevision: sourceRev,
      validatedAt: new Date().toISOString(),
      validatedBy: "Nadia",
    };
    try {
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [JSON.stringify(orders)],
      );
      await publishPennylaneSnapshots("PAPOT LIBERAL", snapshots, pool);
      await pool.query(
        "INSERT INTO papot_pennylane_purchase_allocations (invoice_id, version, draft, approved) VALUES ($1,1,$2::jsonb,$3::jsonb)",
        [ignoredId, JSON.stringify(approvedDraft), JSON.stringify(approval)],
      );
      const before = await readPurchaseInvoiceWorkspace(pool);
      expect(before.orderBalances[orderId]).toMatchObject({ billedHtCents: 10000, settled: true });
      expect(before.invoices.find((row) => row.id === originalId)?.duplicateIds).toContain(
        ignoredId,
      );
      expect((await readValidatedPurchaseCosts(pool)).byChantier[chantierId]).toBe(10000);
      await expect(
        writePurchaseInvoiceDisposition(
          { action: "IGNORE", reason: "DUPLICATE" },
          ignoredId,
          0,
          sourceRev,
          "Nadia",
          pool,
        ),
      ).rejects.toThrow("INVOICE_VERSION_CONFLICT");
      await expect(
        writePurchaseInvoiceDisposition(
          { action: "IGNORE", reason: "DUPLICATE" },
          ignoredId,
          1,
          "stale",
          "Nadia",
          pool,
        ),
      ).rejects.toThrow("INVOICE_SOURCE_CHANGED");
      await writePurchaseInvoiceDisposition(
        { action: "IGNORE", reason: "DUPLICATE" },
        ignoredId,
        1,
        sourceRev,
        "Nadia",
        pool,
      );
      await expect(
        writePurchaseInvoiceAllocation(
          "SAVE",
          ignoredId,
          2,
          sourceRev,
          approvedDraft,
          "Nadia",
          pool,
        ),
      ).rejects.toThrow("INVOICE_IGNORED");

      const excluded = await readPurchaseInvoiceWorkspace(pool);
      expect(excluded.orderBalances[orderId]).toMatchObject({ billedHtCents: 0, settled: false });
      expect(excluded.validatedInvoices.some((row) => row.id === ignoredId)).toBe(false);
      expect(excluded.invoices.find((row) => row.id === originalId)?.duplicateIds).toEqual([]);
      expect((await readValidatedPurchaseCosts(pool)).byChantier[chantierId]).toBeUndefined();

      await publishPennylaneSnapshots(
        "PAPOT LIBERAL",
        { ...snapshots, supplier_invoices: [invoices[1]] },
        pool,
      );
      expect((await readPurchaseInvoiceWorkspace(pool)).ignoredInvoices).toContainEqual(
        expect.objectContaining({
          id: ignoredId,
          workflow: "IGNORED",
          availableInPennylane: false,
        }),
      );
      await publishPennylaneSnapshots("PAPOT LIBERAL", snapshots, pool);
      expect((await readPurchaseInvoiceWorkspace(pool)).ignoredInvoices).toContainEqual(
        expect.objectContaining({ id: ignoredId, workflow: "IGNORED", availableInPennylane: true }),
      );
      const staged = await pool.query(
        "SELECT payload FROM papot_pennylane_staging WHERE resource = 'supplier_invoices' AND external_id = $1",
        [ignoredId],
      );
      expect(staged.rows[0].payload).toEqual(invoices[0]);

      await expect(
        writePurchaseInvoiceAllocation(
          "VALIDATE",
          originalId,
          0,
          sourceRev,
          draft(),
          "Nadia",
          pool,
        ),
      ).resolves.toMatchObject({ approved: { amountHtCents: 10000 } });
      expect((await readPendingPurchaseInvoiceSummary(pool)).pending).toBe(0);
      await writePurchaseInvoiceDisposition(
        { action: "RESTORE" },
        ignoredId,
        2,
        sourceRev,
        "Nadia",
        pool,
      );
      const restored = await readPurchaseInvoiceWorkspace(pool);
      expect(restored.ignoredInvoices.some((row) => row.id === ignoredId)).toBe(false);
      expect(restored.invoices.find((row) => row.id === ignoredId)).toMatchObject({
        workflow: "DRAFT",
        state: {
          draft: approvedDraft,
          approved: null,
          history: [
            { action: "IGNORE", actor: "Nadia", ignoreReason: "DUPLICATE" },
            { action: "RESTORE", previousApproved: approval },
          ],
        },
      });
      expect((await readPendingPurchaseInvoiceSummary(pool)).pending).toBe(1);
      expect((await readValidatedPurchaseCosts(pool)).byChantier[chantierId]).toBeUndefined();
    } finally {
      await pool.query(
        "DELETE FROM papot_pennylane_purchase_allocations WHERE invoice_id IN ($1, $2)",
        [ignoredId, originalId],
      );
      await pool.query(
        "DELETE FROM papot_pennylane_supplier_invoice_archive WHERE invoice_id IN ($1, $2)",
        [ignoredId, originalId],
      );
      await pool.query(
        "DELETE FROM papot_pennylane_staging WHERE resource = 'supplier_invoices' AND external_id IN ($1, $2)",
        [ignoredId, originalId],
      );
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [JSON.stringify(previousOrders)],
      );
    }
  });
  it("n'affecte pas automatiquement un import écarté, même si les montants des deux imports diffèrent", async () => {
    const ignoredId = "987654321094";
    const originalId = "987654321095";
    const common = { ...basePayload, invoice_number: "TEST-IGNORE-APRES-SYNCHRO" };
    const invoices = [
      { ...common, id: Number(ignoredId), currency_amount_before_tax: "88.00" },
      { ...common, id: Number(originalId) },
    ];
    const snapshots = {
      suppliers: [{ id: Number(supplier), name: "Fournisseur de test" }],
      supplier_invoices: invoices,
      customers: [],
      customer_invoices: [],
    };
    const previousOrders = (
      await pool.query<{ payload: object }>(
        "SELECT payload FROM papot_purchase_orders_state WHERE scope = 'global'",
      )
    ).rows[0].payload;
    try {
      await publishPennylaneSnapshots("PAPOT LIBERAL", snapshots, pool);
      const originalSource = (await readPurchaseInvoiceWorkspace(pool)).invoices.find(
        (row) => row.id === ignoredId,
      )!;
      await writePurchaseInvoiceDisposition(
        { action: "IGNORE", reason: "IMPORT_ERROR" },
        ignoredId,
        0,
        originalSource.sourceRevision,
        "Nadia",
        pool,
      );
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [
          JSON.stringify({
            ...previousOrders,
            orders: [],
            supplierPreferences: [
              { supplierPennylaneId: supplier, defaultDestination: "GENERAL_EXPENSES" },
            ],
          }),
        ],
      );
      await publishPennylaneSnapshots("PAPOT LIBERAL", snapshots, pool);
      expect(
        await autoAllocateImportedGeneralExpensesInvoices("PAPOT · Synchronisation", pool),
      ).toMatchObject({ assigned: 1, matchingSupplierInvoices: 1 });
      const workspace = await readPurchaseInvoiceWorkspace(pool);
      expect(workspace.ignoredInvoices.find((row) => row.id === ignoredId)).toMatchObject({
        amountHtCents: 8800,
        state: { approved: null, ignoreReason: "IMPORT_ERROR" },
      });
      expect(workspace.validatedInvoices.some((row) => row.id === originalId)).toBe(true);
      await writePurchaseInvoiceDisposition(
        { action: "RESTORE" },
        ignoredId,
        1,
        originalSource.sourceRevision,
        "Nadia",
        pool,
      );
      expect(
        await autoAllocateImportedGeneralExpensesInvoices("PAPOT · Synchronisation", pool),
      ).toMatchObject({ assigned: 0 });
      expect(
        (await readPurchaseInvoiceWorkspace(pool)).invoices.find((row) => row.id === ignoredId),
      ).toMatchObject({ workflow: "TO_ALLOCATE", duplicateIds: [originalId] });
    } finally {
      for (const table of [
        "papot_pennylane_purchase_allocations",
        "papot_pennylane_supplier_invoice_archive",
      ]) {
        await pool.query(`DELETE FROM ${table} WHERE invoice_id IN ($1, $2)`, [
          ignoredId,
          originalId,
        ]);
      }
      await pool.query(
        "DELETE FROM papot_pennylane_staging WHERE resource = 'supplier_invoices' AND external_id IN ($1, $2)",
        [ignoredId, originalId],
      );
      await pool.query(
        "UPDATE papot_purchase_orders_state SET payload=$1::jsonb WHERE scope='global'",
        [JSON.stringify(previousOrders)],
      );
    }
  });
});
