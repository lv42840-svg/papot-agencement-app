import { z } from "zod";
import { requireSpecialPermission } from "@/lib/auth/permissions";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { createBillingRepository } from "@/lib/billing/repository";
import { loadOriginalNativeInvoicePdf } from "@/lib/billing/native-pdf-archive";
import { createQuoteEmailSettingsRepository } from "@/lib/quote-email-settings/create-repository";
import { sendQuoteEmail } from "@/lib/quotes/email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const mailInput = z
  .object({
    to: z.string().trim().email().max(240),
    confirmed: z.literal(true),
  })
  .strict();

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ invoiceId: string }> },
) {
  try {
    const { user } = await requireModuleRequestContext("billing", "WRITE");
    await requireSpecialPermission(user, "billing.issue_invoices");
    if (process.env.PAPOT_NATIVE_BILLING_ISSUANCE_ENABLED !== "true") {
      return json({ error: "BILLING_NATIVE_ISSUANCE_DISABLED" }, 403);
    }
    const { invoiceId } = await params;
    if (!z.string().uuid().safeParse(invoiceId).success)
      return json({ error: "BILLING_NATIVE_INVOICE_NOT_FOUND" }, 404);
    const parsed = mailInput.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "BILLING_EMAIL_REQUEST_INVALID" }, 400);
    const { to } = parsed.data;
    const repo = createBillingRepository();
    const before = await repo.load();
    const invoice = before.nativeInvoiceLedger?.invoices.find(
      (invoice) => invoice.id === invoiceId,
    );
    if (!invoice) return json({ error: "BILLING_NATIVE_INVOICE_NOT_FOUND" }, 404);
    const attempt = {
      invoiceId,
      to,
      attemptId: crypto.randomUUID(),
      at: new Date().toISOString(),
      by: user.displayName,
      status: "PENDING" as const,
    };
    const [pdf, settings] = await Promise.all([
      loadOriginalNativeInvoicePdf(invoice),
      createQuoteEmailSettingsRepository().load(),
    ]);
    // Reserve the attempt before SMTP. A concurrent request or an uncertain
    // network result must not send a second copy.
    await repo.mutate((payload) => {
      if ((payload.invoiceDeliveries ?? []).some((item) => item.invoiceId === invoiceId)) {
        throw new Error("BILLING_EMAIL_ATTEMPT_EXISTS");
      }
      return { ...payload, invoiceDeliveries: [...(payload.invoiceDeliveries ?? []), attempt] };
    });

    async function finish(status: "SENT" | "UNKNOWN" | "NOT_CONFIGURED") {
      await repo.mutate((payload) => ({
        ...payload,
        invoiceDeliveries: (payload.invoiceDeliveries ?? []).flatMap((item) => {
          if (item.attemptId !== attempt.attemptId) return [item];
          return status === "NOT_CONFIGURED" ? [] : [{ ...item, status }];
        }),
      }));
    }

    try {
      await sendQuoteEmail(
        {
          to,
          subject: `Facture ${invoice.number} · PAPOT AGENCEMENT`,
          body: `Bonjour,\n\nVeuillez trouver ci-joint la facture ${invoice.number}.\n\nCordialement,\nPAPOT AGENCEMENT`,
          pdfFileName: `papot-facture-${invoice.number}.pdf`,
          pdfBytes: pdf.bytes,
        },
        {
          fromEmail: settings.fromEmail,
          ccEmail: settings.ccEmail,
          replyToEmail: settings.replyToEmail,
        },
      );
    } catch (error) {
      const notConfigured =
        error instanceof Error && error.message === "QUOTE_EMAIL_NOT_CONFIGURED";
      await finish(notConfigured ? "NOT_CONFIGURED" : "UNKNOWN");
      return json(
        {
          error: notConfigured
            ? "BILLING_EMAIL_NOT_CONFIGURED"
            : "BILLING_EMAIL_DELIVERY_UNCERTAIN",
        },
        notConfigured ? 503 : 502,
      );
    }
    await finish("SENT");
    return json({ status: "SENT" });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const authStatus = desktopRequestErrorStatus(code);
    if (authStatus) return json({ error: code }, authStatus);
    if (code === "BILLING_EMAIL_ATTEMPT_EXISTS") return json({ error: code }, 409);
    return json({ error: "BILLING_EMAIL_DELIVERY_UNCERTAIN" }, 500);
  }
}
