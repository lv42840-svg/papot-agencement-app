import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { createChantiersRepository } from "@/lib/chantiers/create-repository";
import type { TechnicalDocument } from "@/lib/chantiers/domain";
import {
  appendTechnicalDocuments,
  assertTechnicalDocumentLimit,
  findTechnicalDocumentItem,
  TECHNICAL_DOCUMENT_UPLOAD_BYTES,
  technicalDocumentPath,
  technicalDocumentTargetSchema,
  technicalDocumentView,
  validatedTechnicalFiles,
} from "@/lib/chantiers/technical-documents";
import {
  desktopRequestErrorStatus,
  requireModuleRequestContext,
} from "@/lib/desktop/request-context";
import { getServerFileStore } from "@/lib/server-files/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ chantierId: string; space: string; itemId: string }> };
const noStore = { "Cache-Control": "private, no-store" };
const multipartLimit = TECHNICAL_DOCUMENT_UPLOAD_BYTES + 1024 * 1024;

function failure(error: unknown) {
  const code =
    error instanceof z.ZodError
      ? "TECHNICAL_DOCUMENT_REQUEST_INVALID"
      : error instanceof Error
        ? error.message
        : "TECHNICAL_DOCUMENT_FAILED";
  const status =
    desktopRequestErrorStatus(code) ??
    (code.endsWith("_NOT_FOUND")
      ? 404
      : code === "TECHNICAL_ITEM_READ_ONLY" || code === "TECHNICAL_ITEM_DOCUMENT_LIMIT"
        ? 409
        : code === "TECHNICAL_DOCUMENT_TOO_LARGE"
          ? 413
          : code === "SERVER_FILE_ROOT_UNAVAILABLE"
            ? 503
            : code.startsWith("TECHNICAL_") && code !== "TECHNICAL_DOCUMENT_FAILED"
              ? 400
              : 500);
  return NextResponse.json(
    { error: status === 500 ? "TECHNICAL_DOCUMENT_FAILED" : code },
    { status, headers: noStore },
  );
}

async function boundedMultipart(request: Request) {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().startsWith("multipart/form-data;") || !request.body) {
    throw new Error("TECHNICAL_DOCUMENT_REQUEST_INVALID");
  }
  if (Number(request.headers.get("content-length")) > multipartLimit)
    throw new Error("TECHNICAL_DOCUMENT_TOO_LARGE");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > multipartLimit) {
        await reader.cancel().catch(() => undefined);
        throw new Error("TECHNICAL_DOCUMENT_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = Buffer.concat(chunks, size);
  try {
    return await new Response(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), {
      headers: { "Content-Type": contentType },
    }).formData();
  } catch {
    throw new Error("TECHNICAL_DOCUMENT_REQUEST_INVALID");
  }
}

export async function GET(request: Request, { params }: RouteContext) {
  try {
    const context = await requireModuleRequestContext("chantiers", "READ");
    const target = technicalDocumentTargetSchema.parse(await params);
    const repository = createChantiersRepository(context);
    const item = findTechnicalDocumentItem(await repository.load(), target, "READ");
    const query = new URL(request.url).searchParams;
    const id = query.get("documentId");
    const preview = query.get("preview") === "1";
    if (id === null)
      return NextResponse.json(
        { documents: (item.documents ?? []).map(technicalDocumentView) },
        { headers: noStore },
      );
    const documentId = z.string().uuid().parse(id);
    const document = item.documents?.find((candidate) => candidate.id === documentId);
    if (!document) throw new Error("TECHNICAL_DOCUMENT_NOT_FOUND");
    const bytes = await getServerFileStore().readBytes(
      technicalDocumentPath(target, document.id),
      document.sha256,
    );
    if (bytes.length !== document.sizeBytes) throw new Error("SERVER_FILE_INTEGRITY_MISMATCH");
    if (
      preview &&
      (!/\.pdf$/i.test(document.fileName) ||
        Buffer.from(bytes.subarray(0, 5)).toString("latin1") !== "%PDF-")
    ) {
      throw new Error("TECHNICAL_DOCUMENT_PREVIEW_UNSUPPORTED");
    }
    const name = encodeURIComponent(document.fileName).replace(
      /[!'()*]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    );
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        ...noStore,
        "Content-Type": preview ? "application/pdf" : "application/octet-stream",
        "Content-Disposition": `${preview ? "inline" : "attachment"}; filename="document"; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Length": String(bytes.length),
      },
    });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request, { params }: RouteContext) {
  try {
    const context = await requireModuleRequestContext("chantiers", "WRITE");
    const target = technicalDocumentTargetSchema.parse(await params);
    const repository = createChantiersRepository(context);
    const item = findTechnicalDocumentItem(await repository.load(), target, "WRITE");
    const files = validatedTechnicalFiles((await boundedMultipart(request)).getAll("files"));
    assertTechnicalDocumentLimit(item.documents?.length ?? 0, files.length);
    const store = getServerFileStore();
    await store.assertReady();
    const documents: TechnicalDocument[] = [];
    const uploadedAt = new Date().toISOString();
    try {
      for (const { file, fileName } of files) {
        const id = randomUUID();
        const saved = await store.writeBytes(
          technicalDocumentPath(target, id),
          new Uint8Array(await file.arrayBuffer()),
        );
        documents.push({
          id,
          fileName,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          uploadedAt,
          uploadedByName: context.user.displayName,
        });
      }
      const result = await repository.mutate((payload) =>
        appendTechnicalDocuments(payload, target, documents),
      );
      const saved = findTechnicalDocumentItem(result.payload, target, "READ");
      return NextResponse.json(
        { documents: (saved.documents ?? []).map(technicalDocumentView) },
        { status: 201, headers: noStore },
      );
    } catch (error) {
      // A retry can append a different batch; clean only this upload's objects.
      // If the commit's outcome is unknown, prefer preserving possible live files.
      if (
        error instanceof Error &&
        (error.message.startsWith("TECHNICAL_ITEM_") || documents.length < files.length)
      ) {
        await Promise.all(
          documents.map((document) =>
            store.deleteFile(technicalDocumentPath(target, document.id)).catch(() => undefined),
          ),
        );
      }
      throw error;
    }
  } catch (error) {
    return failure(error);
  }
}
