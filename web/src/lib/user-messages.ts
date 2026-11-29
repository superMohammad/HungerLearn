import type { Dict } from "@/lib/i18n";

/**
 * Pure mapping from expected failure codes to dictionary keys, shared by server actions and the
 * forms that show them. Expected failures travel as keys end to end; only unexpected errors throw,
 * and the server action that catches one logs it with structured fields before returning a key.
 * No DB, no server-only: client components import this too.
 */

/** Expected upload failures: keys under `errors.upload`, plus the shared `errors.fields`. */
export type UploadErrorKey = "fileType" | "fileSize" | "fileMissing" | "processing" | "docIdFormat" | "docIdTaken" | "fields";
/** Expected review failures: keys under `errors.review`, plus the shared `errors.fields`. */
export type ReviewErrorKey = "status" | "flags" | "overrideReason" | "notBlocked" | "lessonEdit" | "optionCount" | "clauseMissing" | "fields";
/** Expected document-action failures shown by ConfirmForm: a generation is already running. */
export type ConfirmErrorKey = "generating";

export const ACCEPTED_EXTENSIONS: ReadonlySet<string> = new Set([".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg"]);
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Which expected upload failure this file has, or null when it is acceptable. */
export function uploadFileError(fileName: string, sizeBytes: number): UploadErrorKey | null {
  const dot = fileName.lastIndexOf(".");
  const ext = dot <= 0 ? "" : fileName.slice(dot).toLowerCase();
  if (!ACCEPTED_EXTENSIONS.has(ext)) return "fileType";
  if (sizeBytes === 0 || sizeBytes > MAX_UPLOAD_BYTES) return "fileSize";
  return null;
}

/** The flag's label in the UI language; an unknown flag code gets the generic reviewer label. */
export function flagLabel(t: Dict, flagType: string): string {
  return t.admin.review.flag[flagType] ?? t.errors.unknownFlag;
}

/** Whether the flag code has a dedicated label; unknown ones also show the raw code in the UI. */
export function isKnownFlag(t: Dict, flagType: string): boolean {
  return t.admin.review.flag[flagType] !== undefined;
}

/** A bad documentId gets its own message; any other invalid field stays generic. */
export function uploadFieldsError(issues: readonly { path: readonly PropertyKey[] }[]): UploadErrorKey {
  return issues.some((issue) => issue.path[0] === "documentId") ? "docIdFormat" : "fields";
}

export function uploadErrorMessage(t: Dict, key: UploadErrorKey): string {
  return key === "fields" ? t.errors.fields : t.errors.upload[key];
}

export function reviewErrorMessage(t: Dict, key: ReviewErrorKey): string {
  return key === "fields" ? t.errors.fields : t.errors.review[key];
}

export function confirmErrorMessage(t: Dict, key: ConfirmErrorKey): string {
  const messages: Record<ConfirmErrorKey, string> = { generating: t.admin.doc.generatingBusy };
  return messages[key];
}
