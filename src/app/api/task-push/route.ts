import { NextResponse } from "next/server";
import { requireModuleRequestContext } from "@/lib/auth/module-request-context";
import { taskPushSubscriptionSchema } from "@/lib/task-push/domain";
import {
  activeTaskPushDevice,
  removeTaskPushDevice,
  saveTaskPushDevice,
  taskPushConfiguration,
} from "@/lib/task-push/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function errorResponse(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "AUTH_REQUIRED") return json({ error: code }, 401);
  if (code === "MODULE_FORBIDDEN" || code === "PASSWORD_CHANGE_REQUIRED") {
    return json({ error: code }, 403);
  }
  return json({ error: "TASK_PUSH_UNAVAILABLE" }, 503);
}

function sameOrigin(request: Request) {
  // Reverse proxies may expose an internal host in request.url. Sec-Fetch-Site
  // is set by the browser and cannot be supplied by a cross-origin script.
  const site = request.headers.get("sec-fetch-site");
  return site
    ? site === "same-origin"
    : request.headers.get("origin") === new URL(request.url).origin;
}

export async function GET() {
  try {
    const { user } = await requireModuleRequestContext("capture", "READ");
    const config = taskPushConfiguration();
    return json(
      config
        ? { publicKey: config.publicKey, active: await activeTaskPushDevice(user.id) }
        : { publicKey: null, active: false },
    );
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({ error: "TASK_PUSH_ORIGIN_INVALID" }, 403);
  try {
    const { user } = await requireModuleRequestContext("capture", "READ");
    if (!taskPushConfiguration()) return json({ error: "TASK_PUSH_UNAVAILABLE" }, 503);
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return json({ error: "TASK_PUSH_SUBSCRIPTION_INVALID" }, 400);
    }
    const size = Number(request.headers.get("content-length") ?? 0);
    if (size > 4096) return json({ error: "TASK_PUSH_SUBSCRIPTION_INVALID" }, 413);
    const value = await request.text();
    if (value.length > 4096) return json({ error: "TASK_PUSH_SUBSCRIPTION_INVALID" }, 413);
    const subscription = taskPushSubscriptionSchema.safeParse(JSON.parse(value));
    if (!subscription.success) return json({ error: "TASK_PUSH_SUBSCRIPTION_INVALID" }, 400);
    await saveTaskPushDevice(user.id, subscription.data);
    return json({ active: true });
  } catch (error) {
    return error instanceof SyntaxError
      ? json({ error: "TASK_PUSH_SUBSCRIPTION_INVALID" }, 400)
      : errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return json({ error: "TASK_PUSH_ORIGIN_INVALID" }, 403);
  try {
    const { user } = await requireModuleRequestContext("capture", "READ");
    await removeTaskPushDevice(user.id);
    return json({ active: false });
  } catch (error) {
    return errorResponse(error);
  }
}
