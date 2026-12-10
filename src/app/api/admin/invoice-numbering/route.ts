import { ZodError } from "zod";
import { requireSettingsManager } from "@/lib/auth/settings-access";
import { userAdminErrorStatus } from "@/lib/auth/user-admin";
import { createBillingRepository } from "@/lib/billing/repository";
import {
  configureNativeInvoiceNumbering,
  nativeInvoiceNumberingSnapshot,
  nativeInvoiceParisDate,
  updateNativeInvoiceNumberingSchema,
} from "@/lib/billing/native-invoice-numbering";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

const conflictCodes = new Set([
  "BILLING_NATIVE_NUMBERING_LOCKED",
  "BILLING_NATIVE_NUMBERING_CHANGED",
  "BILLING_NATIVE_NUMBERING_PREVIEW_CHANGED",
  "BILLING_NATIVE_NUMBER_ALREADY_USED",
  "BILLING_NATIVE_COUNTER_NOT_AHEAD",
  "BILLING_NATIVE_DATE_BACKWARDS",
  "BILLING_NATIVE_SEQUENCE_EXHAUSTED",
]);

function failure(error: unknown) {
  if (error instanceof ZodError) return json({ error: "BILLING_NATIVE_NUMBERING_INVALID" }, 400);
  const code = error instanceof Error ? error.message : "";
  if (conflictCodes.has(code)) return json({ error: code }, 409);
  if (/^(AUTH_REQUIRED|PASSWORD_CHANGE_REQUIRED|ADMIN_FORBIDDEN)$/.test(code)) {
    return json({ error: code }, userAdminErrorStatus(code));
  }
  return json({ error: "BILLING_NATIVE_NUMBERING_FAILED" }, 500);
}

function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    const secure = url.protocol === "https:" || (url.protocol === "http:" && loopback);
    return secure && url.origin === origin && url.host.toLowerCase() === host.toLowerCase();
  } catch {
    return false;
  }
}

export async function GET() {
  try {
    await requireSettingsManager();
    return json(nativeInvoiceNumberingSnapshot(await createBillingRepository().load()));
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  try {
    await requireSettingsManager();
    if (!sameOrigin(request)) return json({ error: "BILLING_NATIVE_NUMBERING_FORBIDDEN" }, 403);
    const input = updateNativeInvoiceNumberingSchema.parse(await request.json().catch(() => null));
    let now = new Date();
    const payload = await createBillingRepository().mutate((current) => {
      now = new Date();
      return configureNativeInvoiceNumbering(current, input, nativeInvoiceParisDate(now));
    });
    return json(nativeInvoiceNumberingSnapshot(payload, now));
  } catch (error) {
    return failure(error);
  }
}
