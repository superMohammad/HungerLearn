/**
 * The app's version id (`v1`, `v2`, … from `nextVersionId` in repo.ts) counts uploads of a document
 * in the app. It is not the version printed in the document, so the UI shows it as "Upload N".
 */
export function uploadNumber(versionId: string): number {
  const match = /^v([1-9]\d*)$/.exec(versionId);
  if (match === null) throw new RangeError(`not an app version id (expected v1, v2, …): ${JSON.stringify(versionId)}`);
  return Number(match[1]);
}

/** The shape `NewDocumentSchema` accepts for a document id (3–61 chars). */
const ID_MAX_LENGTH = 61;
const SLUG_MAX_LENGTH = 60;

/** Lowercase ASCII slug of a file's base name: letters/digits/dashes, collapsed and trimmed. */
function fileNameSlug(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const baseName = dot > 0 ? fileName.slice(0, dot) : fileName;
  return baseName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LENGTH)
    .replace(/-+$/g, "");
}

/** `manual-<yyyymmdd-hhmm>` in UTC, for names with no Latin letter or digit. */
function manualStamp(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0");
  const day = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  return `manual-${day}-${time}`;
}

/**
 * Derives a unique document id from an uploaded file's name. Pure: the caller supplies the existing
 * ids and the clock. The result always matches `^[a-z0-9][a-z0-9-]{2,60}$`: short slugs are padded
 * with `-manual`, names without Latin letters/digits fall back to a UTC timestamp, and a clash gets
 * `-2`, `-3`, … (trimming the base so the suffix still fits the shape).
 */
export function documentIdFromFileName(fileName: string, existingIds: readonly string[], now: Date): string {
  const slug = fileNameSlug(fileName);
  const base = slug === "" ? manualStamp(now) : slug.length < 3 ? `${slug}-manual` : slug;
  if (!existingIds.includes(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `-${n}`;
    const room = ID_MAX_LENGTH - suffix.length;
    const stem = base.length > room ? base.slice(0, room).replace(/-+$/g, "") : base;
    const candidate = `${stem}${suffix}`;
    if (!existingIds.includes(candidate)) return candidate;
  }
}
