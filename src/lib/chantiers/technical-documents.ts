import { z } from "zod";
import type { ChantiersPayload, TechnicalDocument } from "./domain";

export const TECHNICAL_DOCUMENT_UPLOAD_BYTES = 50 * 1024 * 1024;
export const TECHNICAL_DOCUMENT_UPLOAD_COUNT = 10;
const MAX_DOCUMENTS_PER_LINE = 100;
const fileExtension =
  /\.(pdf|dwg|dxf|dft|top|topdoc|topprt|topasm|topdft|toppkg|topprj|stp|step|igs|iges|png|jpe?g|webp|heic|tiff?|docx?|xlsx?|xlsm|csv|txt)$/i;

export const technicalDocumentTargetSchema = z.object({
  chantierId: z.string().uuid(),
  space: z.enum(["be", "workshop"]),
  itemId: z.string().uuid(),
});

export type TechnicalDocumentTarget = z.infer<typeof technicalDocumentTargetSchema>;

export function findTechnicalDocumentItem(
  payload: ChantiersPayload,
  target: TechnicalDocumentTarget,
  mode: "READ" | "WRITE",
) {
  const chantier = payload.chantiers.find((candidate) => candidate.id === target.chantierId);
  const items =
    target.space === "be" ? chantier?.operational.beItems : chantier?.operational.workshopItems;
  const item = items?.find((candidate) => candidate.id === target.itemId);
  if (!chantier || !item) throw new Error("TECHNICAL_ITEM_NOT_FOUND");
  if (
    mode === "WRITE" &&
    (chantier.status === "ARCHIVED" ||
      chantier.status === "CANCELLED" ||
      chantier.operational.spaces[target.space] === "NOT_APPLICABLE")
  ) {
    throw new Error("TECHNICAL_ITEM_READ_ONLY");
  }
  return item;
}

export function assertTechnicalDocumentLimit(current: number, additional: number) {
  if (current + additional > MAX_DOCUMENTS_PER_LINE)
    throw new Error("TECHNICAL_ITEM_DOCUMENT_LIMIT");
}

export function validatedTechnicalFiles(files: FormDataEntryValue[]) {
  if (files.length === 0 || files.some((file) => !(file instanceof File))) {
    throw new Error("TECHNICAL_FILES_REQUIRED");
  }
  if (files.length > TECHNICAL_DOCUMENT_UPLOAD_COUNT)
    throw new Error("TECHNICAL_DOCUMENTS_TOO_MANY");
  let size = 0;
  return (files as File[]).map((file) => {
    const fileName = file.name.normalize("NFC").trim();
    if (
      fileName.length > 200 ||
      /[<>:"|?*\p{Cc}]/u.test(fileName) ||
      fileName.includes("/") ||
      fileName.includes("\\") ||
      !fileExtension.test(fileName)
    ) {
      throw new Error("TECHNICAL_DOCUMENT_TYPE_INVALID");
    }
    if (file.size === 0) throw new Error("TECHNICAL_DOCUMENT_EMPTY");
    size += file.size;
    if (size > TECHNICAL_DOCUMENT_UPLOAD_BYTES) throw new Error("TECHNICAL_DOCUMENT_TOO_LARGE");
    return { file, fileName };
  });
}

// Identities, never uploaded names, determine access and the filesystem path.
export function technicalDocumentPath(target: TechnicalDocumentTarget, documentId: string) {
  const { chantierId, space, itemId } = technicalDocumentTargetSchema.parse(target);
  const safeId = z.string().uuid().parse(documentId);
  return `documents/chantier-technique/${chantierId}/${space}/${itemId}/${safeId}.bin`;
}

export function appendTechnicalDocuments(
  payload: ChantiersPayload,
  target: TechnicalDocumentTarget,
  documents: TechnicalDocument[],
) {
  const item = findTechnicalDocumentItem(payload, target, "WRITE");
  const existing = item.documents ?? [];
  assertTechnicalDocumentLimit(existing.length, documents.length);
  item.documents = [...existing, ...documents];
  // Pièces jointes are additive; they do not change the operational status,
  // quote link or the revision used to edit the chantier's business fields.
  return { payload, focusChantierId: target.chantierId };
}

export function technicalDocumentView(document: TechnicalDocument) {
  return {
    id: document.id,
    fileName: document.fileName,
    sizeBytes: document.sizeBytes,
    uploadedAt: document.uploadedAt,
    uploadedByName: document.uploadedByName,
  };
}
