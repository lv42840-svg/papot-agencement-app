import "server-only";
import { canonicalFolderPath } from "@/lib/chantiers/folder-template";
import { loadChantierFolderTemplate } from "@/lib/chantiers/folder-template-storage";

import { randomUUID } from "node:crypto";
import { assertSignedQuotePdf } from "@/lib/quotes/signed-document";
import type { ServerFileStore } from "@/lib/server-files/storage";
import {
  commercialDocumentCategorySchema,
  type CommercialDocument,
  type CommercialDocumentCategory,
} from "./domain";
import { commercialDocumentFileName, commercialDocumentFolderName } from "./document-path";
import { commercialDocumentStoragePath } from "./document-path";

export const MAX_COMMERCIAL_DOCUMENTS_PER_UPLOAD = 12;
export const MAX_COMMERCIAL_DOCUMENT_BYTES = 100 * 1024 * 1024;

export type CommercialDocumentTransport = {
  store: ServerFileStore;
  displayName: string;
};

export type CommercialDocumentUploadOptions = {
  category: CommercialDocumentCategory;
  versionLabel?: string | null;
  variantLabel?: string | null;
  isCurrent?: boolean;
  isSignedQuote?: boolean;
  signedQuote?: { id?: string; storageLabel: string };
};

function validateFiles(files: File[]): void {
  if (files.length === 0) throw new Error("COMMERCIAL_DOCUMENTS_REQUIRED");
  if (files.length > MAX_COMMERCIAL_DOCUMENTS_PER_UPLOAD) {
    throw new Error("COMMERCIAL_DOCUMENTS_TOO_MANY");
  }
  for (const file of files) {
    if (!file.name.trim()) throw new Error("COMMERCIAL_DOCUMENT_NAME_REQUIRED");
    if (file.size > MAX_COMMERCIAL_DOCUMENT_BYTES) {
      throw new Error("COMMERCIAL_DOCUMENT_TOO_LARGE");
    }
  }
}

function validateDocumentPath(document: CommercialDocument): string[] {
  const isCurrentPath = document.storagePath.startsWith("Commercial/");
  const isLegacyPath = document.storagePath.startsWith("documents/commercial/");
  const isChantierPath = document.storagePath.startsWith("Chantier/");
  if (!isCurrentPath && !isLegacyPath && !isChantierPath) {
    throw new Error("COMMERCIAL_DOCUMENT_PATH_INVALID");
  }
  const segments = document.storagePath.split("/").filter(Boolean);
  if (segments.some((segment) => segment === "." || segment === "..")) {
    throw new Error("COMMERCIAL_DOCUMENT_PATH_INVALID");
  }
  return segments;
}

export async function uploadCommercialDocuments(
  transport: CommercialDocumentTransport,
  params: {
    creationYear: number;
    clientName: string | null;
    caseName: string;
    files: File[];
    options: CommercialDocumentUploadOptions;
    now?: Date;
    businessFolder?: string;
  },
): Promise<CommercialDocument[]> {
  validateFiles(params.files);
  const category = commercialDocumentCategorySchema.parse(params.options.category);
  const now = params.now ?? new Date();
  const uploaded: CommercialDocument[] = [];
  const template = params.businessFolder ? await loadChantierFolderTemplate() : null;

  if ((params.options.isSignedQuote || params.options.signedQuote) && category !== "QUOTE") {
    throw new Error("COMMERCIAL_SIGNED_QUOTE_CATEGORY_INVALID");
  }

  try {
    for (const file of params.files) {
      const id = randomUUID();
      const signedQuote = params.options.signedQuote;
      const storageFileName = signedQuote
        ? `${commercialDocumentFileName(signedQuote.storageLabel).slice(0, 130)} - signé - ${id.slice(0, 8)}.pdf`
        : file.name;
      const storagePath = params.businessFolder
        ? [
            params.businessFolder,
            canonicalFolderPath(
              template!,
              "Devis-Chiffrage/" + commercialDocumentFolderName(category),
            ),
            commercialDocumentFileName(storageFileName),
          ].join("/")
        : commercialDocumentStoragePath({
            creationYear: params.creationYear,
            clientName: params.clientName,
            caseName: params.caseName,
            category,
            fileName: storageFileName,
          });
      const bytes = Buffer.from(await file.arrayBuffer());
      if (signedQuote) assertSignedQuotePdf(bytes);
      const written = await transport.store.writeBytes(storagePath, bytes);

      uploaded.push({
        id,
        fileName: file.name,
        contentType: signedQuote ? "application/pdf" : file.type || "application/octet-stream",
        sizeBytes: written.sizeBytes,
        sha256: written.sha256,
        storagePath: written.storagePath,
        category,
        versionLabel: params.options.versionLabel?.trim() || null,
        variantLabel: params.options.variantLabel?.trim() || null,
        isCurrent: params.options.isCurrent ?? true,
        isSignedQuote: !!signedQuote || (params.options.isSignedQuote ?? false),
        ...(signedQuote?.id ? { signedQuoteId: signedQuote.id } : {}),
        uploadedAt: now.toISOString(),
        uploadedByName: transport.displayName,
      });
    }

    return uploaded;
  } catch (error) {
    await cleanupCommercialDocuments(transport, uploaded);
    throw error;
  }
}

export async function readCommercialDocument(
  transport: Pick<CommercialDocumentTransport, "store">,
  document: CommercialDocument,
): Promise<Buffer> {
  validateDocumentPath(document);
  const bytes = await transport.store.readBytes(document.storagePath, document.sha256);
  if (bytes.length !== document.sizeBytes) {
    throw new Error("COMMERCIAL_DOCUMENT_INTEGRITY_MISMATCH");
  }
  return bytes;
}

export async function cleanupCommercialDocuments(
  transport: Pick<CommercialDocumentTransport, "store">,
  documents: CommercialDocument[],
): Promise<void> {
  await Promise.all(
    documents.map((document) =>
      transport.store.deleteFile(document.storagePath).catch(() => undefined),
    ),
  );
}
