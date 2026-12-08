import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { userAdminErrorStatus } from "@/lib/auth/user-admin";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { intercompanyAccess } from "@/lib/intercompany/access";
import { hourlyRateUpdateSchema } from "@/lib/intercompany/domain";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import {
  intercompanyErrorStatus,
  listIntercompany,
  mutateIntercompany,
  setIntercompanyHourlyRate,
} from "@/lib/intercompany/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const entity = "LIBERAL" as const;

function json(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function failure(cause: unknown) {
  if (
    cause instanceof Error &&
    ["AUTH_REQUIRED", "PASSWORD_CHANGE_REQUIRED", "ADMIN_FORBIDDEN"].includes(cause.message)
  ) {
    return json({ error: cause.message }, userAdminErrorStatus(cause.message));
  }
  const { error, status } = intercompanyErrorStatus(cause);
  return json({ error }, status);
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return false;
  try {
    const url = new URL(origin);
    const allowedProtocol =
      url.protocol === "https:" ||
      (process.env.NODE_ENV !== "production" && url.protocol === "http:");
    return (
      allowedProtocol && url.origin === origin && url.host.toLowerCase() === host.toLowerCase()
    );
  } catch {
    return false;
  }
}

/** Only the local chantier id and a display label cross the ledger boundary. */
async function listProjects() {
  const { chantiers } = await createChantiersRepository().load();
  return chantiers
    .map(({ id, reference, number, name }) => {
      const prefix = (reference || number || "").slice(0, 297 - name.length).trimEnd();
      return { id, label: prefix && prefix !== name ? `${prefix} · ${name}` : name };
    })
    .sort((a, b) => a.label.localeCompare(b.label, "fr-FR"));
}

async function snapshot(canWrite: boolean, projects?: Awaited<ReturnType<typeof listProjects>>) {
  const [ledger, effectiveProjects] = await Promise.all([
    listIntercompany(),
    projects ? Promise.resolve(projects) : listProjects(),
  ]);
  return { ...ledger, projects: effectiveProjects, entity, canWrite };
}

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user) return json({ error: "AUTH_REQUIRED" }, 401);
    if (user.mustChangePassword) return json({ error: "PASSWORD_CHANGE_REQUIRED" }, 403);
    const access = await intercompanyAccess(user);
    if (!access.canRead) return json({ error: "INTERCOMPANY_FORBIDDEN" }, 403);
    if (!sharedIntercompanyAvailable()) return json({ error: "INTERCOMPANY_UNAVAILABLE" }, 503);
    return json(await snapshot(access.canWrite));
  } catch (cause) {
    return failure(cause);
  }
}

export async function POST(request: Request) {
  try {
    const user = await getCurrentUser();
    if (!user) return json({ error: "AUTH_REQUIRED" }, 401);
    if (user.mustChangePassword) return json({ error: "PASSWORD_CHANGE_REQUIRED" }, 403);
    if (!(await intercompanyAccess(user)).canWrite)
      return json({ error: "INTERCOMPANY_FORBIDDEN" }, 403);
    if (!sharedIntercompanyAvailable()) return json({ error: "INTERCOMPANY_UNAVAILABLE" }, 503);
    if (!sameOrigin(request)) return json({ error: "INTERCOMPANY_FORBIDDEN" }, 403);
    if (
      request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
      "application/json"
    ) {
      return json({ error: "INTERCOMPANY_INVALID" }, 400);
    }
    const body: unknown = await request.json().catch(() => null);
    if (body === null) return json({ error: "INTERCOMPANY_INVALID" }, 400);
    if (typeof body === "object" && "action" in body && body.action === "SET_HOURLY_RATE") {
      if (!user.canManagePermissions) return json({ error: "ADMIN_FORBIDDEN" }, 403);
      const { hourlyRateCents } = hourlyRateUpdateSchema.parse(body);
      await setIntercompanyHourlyRate(hourlyRateCents);
      return json({ hourlyRateCents });
    }
    // Lazy and cached: validate the operation before loading names; never hold a
    // ledger DB lock while reading the local chantier repository.
    let projects: Awaited<ReturnType<typeof listProjects>> | undefined;
    await mutateIntercompany(body, { entity, name: user.displayName }, async (id) => {
      projects ??= await listProjects();
      return projects.find((project) => project.id === id) ?? null;
    });
    return json(await snapshot(true, projects));
  } catch (cause) {
    return failure(cause);
  }
}
