import { NextResponse } from "next/server";
import { requireModuleRequestContext } from "@/lib/auth/module-request-context";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { createEntriesRepository } from "@/lib/entries/create-repository";
import { chantierEntrySummaries, chantierTaskDocuments } from "@/lib/entries/chantier-entries";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ chantierId: string }> },
) {
  const headers = { "Cache-Control": "no-store" };
  try {
    await requireModuleRequestContext("chantiers", "READ");
    await requireModuleRequestContext("capture", "READ");
    const { chantierId } = await params;
    const { chantiers } = await createChantiersRepository().load();
    const chantier = chantiers.find((item) => item.id === chantierId);
    if (!chantier)
      return NextResponse.json({ error: "CHANTIER_NOT_FOUND" }, { status: 404, headers });
    const [payload, commercial] = await Promise.all([
      createEntriesRepository().then((repo) => repo.load()),
      chantier.sourceCommercialCaseId ? createCommercialRepository().load() : null,
    ]);
    const sourceEntryId = commercial?.cases.find(
      (item) => item.id === chantier.sourceCommercialCaseId,
    )?.sourceEntryId;
    const documentsOnly = new URL(request.url).searchParams.get("view") === "documents";
    return NextResponse.json(
      documentsOnly
        ? { documents: chantierTaskDocuments(chantier, payload.entries, sourceEntryId) }
        : { entries: chantierEntrySummaries(chantier, payload.entries, sourceEntryId) },
      { headers },
    );
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    const status =
      code === "AUTH_REQUIRED"
        ? 401
        : ["MODULE_FORBIDDEN", "PASSWORD_CHANGE_REQUIRED"].includes(code)
          ? 403
          : 500;
    return NextResponse.json({ error: "CHANTIER_ENTRIES_UNAVAILABLE" }, { status, headers });
  }
}
