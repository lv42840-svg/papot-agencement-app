import { safePreviewType, documentSecurityHeaders } from "@/lib/server-files/preview";
import { NextResponse } from "next/server";
import { createCommercialRepository } from "@/lib/commercial/create-repository";
import { createCommercialDocumentTransport } from "@/lib/commercial/document-file-runtime";
import { readCommercialDocument } from "@/lib/commercial/document-storage";
import { requireModuleRequestContext } from "@/lib/desktop/request-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ caseId: string; documentId: string }> };

function contentDisposition(fileName: string, download: boolean): string {
  const safeAscii = fileName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  return `${download ? "attachment" : "inline"}; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

function statusFor(code: string): number {
  if (code === "AUTH_REQUIRED") return 401;
  if (code === "MODULE_FORBIDDEN") return 403;
  if (code === "SERVER_FILE_ROOT_UNAVAILABLE") return 503;
  if (code.includes("INTEGRITY") || code.includes("CUTOVER_VALIDATION")) return 500;
  return 400;
}

export async function GET(request: Request, context: RouteContext) {
  try {
    const { caseId, documentId } = await context.params;
    const requestContext = await requireModuleRequestContext("commercial", "READ");
    const repository = createCommercialRepository();
    const payload = await repository.load();
    const item = payload.cases.find((candidate) => candidate.id === caseId);
    if (!item) {
      return NextResponse.json({ error: "COMMERCIAL_CASE_NOT_FOUND" }, { status: 404 });
    }
    const document =
      item.documents.find((candidate) => candidate.id === documentId) ??
      payload.cases
        .flatMap((affair) => affair.documents)
        .find(
          (candidate) =>
            candidate.id === documentId && candidate.previousCommercialCaseId === item.id,
        );
    if (!document) {
      return NextResponse.json({ error: "COMMERCIAL_DOCUMENT_NOT_FOUND" }, { status: 404 });
    }

    const transport = await createCommercialDocumentTransport({
      displayName: requestContext.user.displayName,
    });
    const bytes = await readCommercialDocument(transport, document);
    const download = new URL(request.url).searchParams.get("download") === "1";
    const previewType = safePreviewType(bytes);
    const canInline = previewType !== null;

    return new NextResponse(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "Content-Type": previewType ?? "application/octet-stream",
        "Content-Length": String(bytes.length),
        "Content-Disposition": contentDisposition(document.fileName, download || !canInline),
        ...documentSecurityHeaders,
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "COMMERCIAL_DOCUMENT_READ_FAILED";
    return NextResponse.json({ error: code }, { status: statusFor(code) });
  }
}
