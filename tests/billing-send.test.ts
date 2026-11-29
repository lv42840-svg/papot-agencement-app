import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/desktop/billing/issued/[invoiceId]/send/route";
import type { BillingPayload } from "@/lib/billing/domain";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  permission: vi.fn(),
  pdf: vi.fn(),
  mail: vi.fn(),
  load: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock("@/lib/desktop/request-context", () => ({
  requireModuleRequestContext: mocks.auth,
  desktopRequestErrorStatus: (code: string) => (code === "FORBIDDEN" ? 403 : null),
}));
vi.mock("@/lib/auth/permissions", () => ({ requireSpecialPermission: mocks.permission }));
vi.mock("@/lib/billing/repository", () => ({
  createBillingRepository: () => ({ load: mocks.load, mutate: mocks.mutate }),
}));
vi.mock("@/lib/billing/native-pdf-archive", () => ({ loadOriginalNativeInvoicePdf: mocks.pdf }));
vi.mock("@/lib/quote-email-settings/create-repository", () => ({
  createQuoteEmailSettingsRepository: () => ({
    load: async () => ({
      fromEmail: "from@example.test",
      ccEmail: "cc@example.test",
      replyToEmail: "reply@example.test",
    }),
  }),
}));
vi.mock("@/lib/quotes/email", () => ({ sendQuoteEmail: mocks.mail }));

const invoiceId = crypto.randomUUID();
const invoice = { id: invoiceId, number: "PA-2026-000001" };
const pdf = new Uint8Array([1, 3, 7]);
let deliveries: BillingPayload["invoiceDeliveries"];
const action = (body: unknown = { to: "client@example.test", confirmed: true }) =>
  POST(new Request("http://localhost/send", { method: "POST", body: JSON.stringify(body) }), {
    params: Promise.resolve({ invoiceId }),
  });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("PAPOT_NATIVE_BILLING_ISSUANCE_ENABLED", "true");
  deliveries = [];
  mocks.auth.mockResolvedValue({ user: { displayName: "Test" } });
  mocks.pdf.mockResolvedValue({ bytes: pdf });
  mocks.load.mockResolvedValue({ nativeInvoiceLedger: { invoices: [invoice] } });
  mocks.mutate.mockImplementation(async (transform) => {
    const next = transform({ schemaVersion: 1, drafts: [], invoiceDeliveries: deliveries });
    deliveries = next.invoiceDeliveries;
    return next;
  });
});

describe("envoi du PDF officiel dans PAPOT", () => {
  it("exige le droit d'émission et un clic de confirmation", async () => {
    expect((await action({ to: "client@example.test" })).status).toBe(400);
    mocks.permission.mockRejectedValueOnce(new Error("FORBIDDEN"));
    expect((await action()).status).toBe(403);
    expect(mocks.mail).not.toHaveBeenCalled();
  });
  it("envoie les octets archivés exactement une fois", async () => {
    expect((await action()).status).toBe(200);
    expect(mocks.pdf).toHaveBeenCalledWith(invoice);
    expect(mocks.mail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "client@example.test",
        pdfBytes: pdf,
        pdfFileName: "papot-facture-PA-2026-000001.pdf",
      }),
      expect.any(Object),
    );
    expect(deliveries?.[0].status).toBe("SENT");
    expect((await action()).status).toBe(409);
    expect(mocks.mail).toHaveBeenCalledTimes(1);
  });
  it("interdit un deuxième envoi lorsque le retour SMTP est incertain", async () => {
    mocks.mail.mockRejectedValueOnce(new Error("QUOTE_EMAIL_SEND_FAILED"));
    expect((await action()).status).toBe(502);
    expect(deliveries?.[0].status).toBe("UNKNOWN");
    expect((await action()).status).toBe(409);
    expect(mocks.mail).toHaveBeenCalledTimes(1);
  });
});
