import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { sharedIntercompanyAvailable } from "@/lib/intercompany/availability";
import { intercompanyProjectSchema } from "@/lib/intercompany/domain";
import {
  intercompanyErrorStatus,
  listIntercompany,
  mutateIntercompany,
} from "@/lib/intercompany/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const bridgeRequest = z
  .object({
    command: z.record(z.unknown()),
    actorName: z.string().trim().min(1).max(160),
    project: intercompanyProjectSchema.nullable().optional(),
  })
  .strict();

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

function authorized(request: Request) {
  const secret = process.env.PAPOT_INTERCOMPANY_TOKEN?.trim();
  if (!secret || secret.length < 32) return false;
  const header = request.headers.get("authorization") ?? "";
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(header), digest("Bearer " + secret));
}

async function bridgeSnapshot(request: Request) {
  const snapshot = await listIntercompany();
  if (request.headers.get("x-papot-intercompany-hours") === "1") return snapshot;
  // Older Concept builds accept only the two original kinds; keep an hours line
  // readable there without changing its stored amount, type or original reference.
  const quantity = new Intl.NumberFormat("fr-FR");
  const currency = new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" });
  return {
    entries: snapshot.entries.map(({ work, ...entry }) =>
      work
        ? {
            ...entry,
            reference: [
              `Heures réalisées : ${quantity.format(work.hoursHundredths / 100)} h × ${currency.format(work.hourlyRateCents / 100)}/h`,
              entry.reference,
            ]
              .filter(Boolean)
              .join(" · "),
          }
        : entry,
    ),
    confirmedBalanceCents: snapshot.confirmedBalanceCents,
    pendingBalanceCents: snapshot.pendingBalanceCents,
  };
}

export async function GET(request: Request) {
  if (!authorized(request)) return json({ error: "INTERCOMPANY_FORBIDDEN" }, 403);
  if (!sharedIntercompanyAvailable()) return json({ error: "INTERCOMPANY_UNAVAILABLE" }, 503);
  try {
    return json(await bridgeSnapshot(request));
  } catch (cause) {
    const { error, status } = intercompanyErrorStatus(cause);
    return json({ error }, status);
  }
}

export async function POST(request: Request) {
  if (!authorized(request)) return json({ error: "INTERCOMPANY_FORBIDDEN" }, 403);
  if (!sharedIntercompanyAvailable()) return json({ error: "INTERCOMPANY_UNAVAILABLE" }, 503);
  if (
    request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase() !==
    "application/json"
  ) {
    return json({ error: "INTERCOMPANY_INVALID" }, 400);
  }
  try {
    const raw = await request.text();
    if (raw.length > 12_000) return json({ error: "INTERCOMPANY_INVALID" }, 400);
    const { command, actorName, project } = bridgeRequest.parse(JSON.parse(raw));
    if (command.projectId !== project?.id && !(command.projectId === null && project === null)) {
      return json({ error: "INTERCOMPANY_INVALID" }, 400);
    }
    // This credential represents Concept only; caller cannot set or override an entity.
    await mutateIntercompany(
      command,
      { entity: "CONCEPT", name: actorName },
      async () => project ?? null,
    );
    return json(await bridgeSnapshot(request));
  } catch (cause) {
    if (cause instanceof SyntaxError) return json({ error: "INTERCOMPANY_INVALID" }, 400);
    const { error, status } = intercompanyErrorStatus(cause);
    return json({ error }, status);
  }
}
