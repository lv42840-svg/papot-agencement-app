import "server-only";

import { ZodError } from "zod";

export function settingsJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function requireSettingsJsonMutation(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  const url = origin ? URL.parse(origin) : null;
  if (
    !url ||
    url.origin !== origin ||
    !host ||
    url.host.toLowerCase() !== host.toLowerCase() ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  ) {
    throw new Error("SETTINGS_ORIGIN_FORBIDDEN");
  }
  if (
    request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
    "application/json"
  ) {
    throw new Error("SETTINGS_REQUEST_INVALID");
  }
}

export function settingsFailure(error: unknown) {
  const code = error instanceof Error ? error.message : "";
  if (code === "AUTH_REQUIRED") return settingsJson({ error: code }, 401);
  if (["ADMIN_FORBIDDEN", "PASSWORD_CHANGE_REQUIRED", "SETTINGS_ORIGIN_FORBIDDEN"].includes(code)) {
    return settingsJson({ error: code }, 403);
  }
  if (code === "TAG_NOT_FOUND") return settingsJson({ error: code }, 404);
  if (code === "TAG_LABEL_EXISTS") return settingsJson({ error: code }, 409);
  if (code === "INTERCOMPANY_UNAVAILABLE") return settingsJson({ error: code }, 503);
  if (error instanceof ZodError || code === "SETTINGS_REQUEST_INVALID")
    return settingsJson({ error: "SETTINGS_REQUEST_INVALID" }, 400);
  return settingsJson({ error: "SETTINGS_REQUEST_FAILED" }, 500);
}
