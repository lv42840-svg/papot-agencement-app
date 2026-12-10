import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingPayload } from "../src/lib/billing/domain";
import { emptyBillingFinancialLedger } from "../src/lib/billing/financial-ledger";
import {
  configureNativeInvoiceNumbering,
  formatNativeInvoiceNumber,
  nativeInvoiceNumberingSchema,
  nativeInvoiceNumberingSnapshot,
  FAC_NATIVE_INVOICE_FORMAT,
  type UpdateNativeInvoiceNumbering,
} from "../src/lib/billing/native-invoice-numbering";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), load: vi.fn(), mutate: vi.fn() }));
vi.mock("../src/lib/auth/settings-access", () => ({ requireSettingsManager: mocks.authorize }));
vi.mock("../src/lib/auth/user-admin", () => ({
  userAdminErrorStatus: (code: string) => (code === "AUTH_REQUIRED" ? 401 : 403),
}));
vi.mock("../src/lib/billing/repository", () => ({ createBillingRepository: () => mocks }));
import { GET, POST } from "../src/app/api/admin/invoice-numbering/route";

const empty = (): BillingPayload => ({ schemaVersion: 1, drafts: [] });
const input: UpdateNativeInvoiceNumbering = {
  numbering: { format: FAC_NATIVE_INVOICE_FORMAT, firstCounter: 12266 },
  expectedNumbering: null,
  expectedFirstNumber: "FAC20261212266",
  confirmed: true,
};

describe("réglage de reprise historique", () => {
  it("reproduit exactement l’exemple et valide un format borné", () => {
    expect(formatNativeInvoiceNumber(FAC_NATIVE_INVOICE_FORMAT, "2026-12-09", 12265)).toBe(
      "FAC20261212265",
    );
    for (const format of [
      "FAC",
      "FAC/{AAAA}/{N}",
      "FAC{AAAA}{N}{N}",
      "AV-{AAAA}-{N:6}",
      "FAC{AAAA}{N:99}",
    ]) {
      expect(nativeInvoiceNumberingSchema.safeParse({ format, firstCounter: 1 }).success).toBe(
        false,
      );
    }
    expect(formatNativeInvoiceNumber("PA-{AAAA}-{N:6}", "2026-12-09", 12)).toBe("PA-2026-000012");
  });

  it("ne consomme aucun numéro et protège contre une configuration concurrente ou un aperçu périmé", () => {
    const saved = configureNativeInvoiceNumbering(empty(), input, "2026-12-09");
    expect(saved.nativeInvoiceLedger?.invoices).toEqual([]);
    expect(saved.nativeInvoiceLedger?.lastOrdinal).toBe(0);
    expect(nativeInvoiceNumberingSnapshot(saved, new Date("2026-12-09T11:00:00Z")).nextNumber).toBe(
      "FAC20261212266",
    );
    expect(() => configureNativeInvoiceNumbering(saved, input, "2026-12-09")).toThrow(
      "BILLING_NATIVE_NUMBERING_CHANGED",
    );
    expect(() => configureNativeInvoiceNumbering(empty(), input, "2027-01-01")).toThrow(
      "BILLING_NATIVE_NUMBERING_PREVIEW_CHANGED",
    );
  });

  it("refuse un numéro déjà connu, une reprise en arrière et une date antérieure", () => {
    const p = empty();
    p.financialLedger = emptyBillingFinancialLedger();
    const imported = (number: string, issuedOn = "2026-12-09") => ({
      id: crypto.randomUUID(),
      draftId: crypto.randomUUID(),
      clientId: crypto.randomUUID(),
      chantierId: crypto.randomUUID(),
      pennylaneId: "import",
      number,
      issuedOn,
      dueOn: issuedOn,
      taxGroups: [{ ratePercent: 20, baseHtCents: 500, vatCents: 100 }],
      amountHtCents: 500,
      vatCents: 100,
      totalTtcCents: 600,
      retentionTtcCents: 0,
    });
    p.financialLedger.invoices = [imported("FAC20261212266")];
    expect(() => configureNativeInvoiceNumbering(p, input, "2026-12-09")).toThrow(
      "BILLING_NATIVE_NUMBER_ALREADY_USED",
    );
    p.financialLedger.invoices = [imported("FAC20261112267", "2026-11-09")];
    expect(() => configureNativeInvoiceNumbering(p, input, "2026-12-09")).toThrow(
      "BILLING_NATIVE_COUNTER_NOT_AHEAD",
    );
    p.financialLedger.invoices = [imported("FAC20261212264", "2026-12-10")];
    expect(() => configureNativeInvoiceNumbering(p, input, "2026-12-09")).toThrow(
      "BILLING_NATIVE_DATE_BACKWARDS",
    );
  });
});

describe("API de réglage de la numérotation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.authorize.mockResolvedValue({ canManagePermissions: true });
    mocks.load.mockResolvedValue(empty());
  });
  const request = (body: unknown) =>
    new Request("http://localhost/api/admin/invoice-numbering", {
      method: "POST",
      body: JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost",
        Host: "localhost",
      },
    });

  it("ni lecture ni mutation pour un utilisateur non administrateur", async () => {
    mocks.authorize.mockRejectedValue(new Error("ADMIN_FORBIDDEN"));
    expect((await GET()).status).toBe(403);
    expect((await POST(request(input))).status).toBe(403);
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("rejette une mutation provenant d’un autre site sans toucher au registre", async () => {
    const otherOrigin = new Request("http://localhost/api/admin/invoice-numbering", {
      method: "POST",
      body: JSON.stringify(input),
      headers: { "Content-Type": "text/plain", Origin: "https://other.invalid", Host: "localhost" },
    });
    expect((await POST(otherOrigin)).status).toBe(403);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("confirme l’aperçu puis vérifie la persistance dans la mutation du registre", async () => {
    let payload: BillingPayload = empty();
    mocks.load.mockImplementation(() => payload);
    mocks.mutate.mockImplementation(
      async (transform: (current: BillingPayload) => BillingPayload) => {
        payload = transform(payload);
        return payload;
      },
    );
    const preview = nativeInvoiceNumberingSnapshot(payload);
    const actualInput = {
      ...input,
      expectedFirstNumber: formatNativeInvoiceNumber(
        input.numbering.format,
        preview.issuedOn,
        input.numbering.firstCounter,
      ),
    };
    expect((await POST(request({ ...actualInput, confirmed: false }))).status).toBe(400);
    expect(mocks.mutate).not.toHaveBeenCalled();
    expect((await POST(request(actualInput))).status).toBe(200);
    expect(await (await GET()).json()).toMatchObject({
      numbering: input.numbering,
      nextNumber: actualInput.expectedFirstNumber,
      locked: false,
    });
    expect((await POST(request(actualInput))).status).toBe(409);
  });
});
