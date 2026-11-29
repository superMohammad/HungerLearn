import "server-only";
import { randomBytes } from "node:crypto";
import { sql } from "@/lib/db";
import { hashPrefix, isShareTokenShape, shareTokenFrom, shareTokenHash, type ShareDays } from "@/lib/share-link-rules";
import { LessonPayloadSchema, type Language, type LessonPayload, type Role } from "@/lib/types";

/**
 * Share one published lesson by link (W7 part 2, migration 008). The admin gets the token once; the database
 * keeps only its SHA-256. Every read re-checks in SQL that the link is neither revoked nor expired and that the
 * item is still a published lesson, so retiring the lesson (a new version) ends its links too. The token itself
 * is never logged: logs carry the hash prefix.
 */

const HASH_SHAPE = /^[0-9a-f]{64}$/;

export type CreatedShareLink = { token: string; tokenHash: string; expiresAt: Date };

/** Creates a link to a published lesson; null when the item is not (or no longer) a published lesson. */
export async function createShareLink(input: { itemId: string; days: ShareDays; createdBy: string }): Promise<CreatedShareLink | null> {
  const token = shareTokenFrom(randomBytes(32));
  const tokenHash = shareTokenHash(token);
  const rows = await sql()<{ expires_at: Date }[]>`
    INSERT INTO share_links (token_hash, item_id, created_by, expires_at)
    SELECT ${tokenHash}, i.id, ${input.createdBy}, now() + make_interval(days => ${input.days})
    FROM training_items i WHERE i.id = ${input.itemId} AND i.kind = 'lesson' AND i.status = 'published'
    RETURNING expires_at`;
  if (rows.length === 0) return null;
  console.info("share link created", { hash: hashPrefix(tokenHash), itemId: input.itemId, days: input.days, by: input.createdBy });
  return { token, tokenHash, expiresAt: rows[0].expires_at };
}

/** What the public page shows: the lesson only, never learner data or other items. */
export type SharedLesson = {
  itemId: string;
  payload: LessonPayload;
  quote: string;
  documentLanguage: Language;
  role: Role;
  expiresAt: Date;
  /** True when the lesson's video is rendered; the page then plays it from /api/share/<token>/video. */
  hasVideo: boolean;
};

type SharedRow = { item_id: string; payload: unknown; quote: string; language: Language; role: Role; expires_at: Date; has_video: boolean };

/** The lesson behind a live link, counting one view; null for a malformed, unknown, expired or revoked token. */
export async function openSharedLesson(token: string): Promise<SharedLesson | null> {
  if (!isShareTokenShape(token)) return null;
  const rows = await sql()<SharedRow[]>`
    UPDATE share_links s SET view_count = s.view_count + 1
    FROM training_items i JOIN hl_documents d ON d.document_id = i.document_id
    WHERE s.token_hash = ${shareTokenHash(token)} AND s.item_id = i.id
      AND s.revoked_at IS NULL AND s.expires_at > now() AND i.kind = 'lesson' AND i.status = 'published'
    RETURNING i.id AS item_id, i.payload, i.quote, d.language, d.role, s.expires_at,
      EXISTS (SELECT 1 FROM lesson_videos v WHERE v.item_id = i.id AND v.status = 'ready' AND v.video_path IS NOT NULL) AS has_video`;
  if (rows.length === 0) return null;
  const r = rows[0];
  return { itemId: r.item_id, payload: LessonPayloadSchema.parse(r.payload), quote: r.quote, documentLanguage: r.language, role: r.role, expiresAt: r.expires_at, hasVideo: r.has_video };
}

/** The ready video file of a live link's lesson (no view counted: players fetch it in many ranges), or null. */
export async function sharedLessonVideoPath(token: string): Promise<string | null> {
  if (!isShareTokenShape(token)) return null;
  const rows = await sql()<{ video_path: string }[]>`
    SELECT v.video_path FROM share_links s
    JOIN training_items i ON i.id = s.item_id
    JOIN lesson_videos v ON v.item_id = i.id
    WHERE s.token_hash = ${shareTokenHash(token)} AND s.revoked_at IS NULL AND s.expires_at > now()
      AND i.kind = 'lesson' AND i.status = 'published' AND v.status = 'ready' AND v.video_path IS NOT NULL`;
  return rows.length === 0 ? null : rows[0].video_path;
}

export type ShareLinkState = "active" | "expired" | "revoked";
export type ShareLinkSummary = { tokenHash: string; createdAt: Date; expiresAt: Date; views: number; state: ShareLinkState };
export type ShareableLesson = { itemId: string; title: string; documentId: string; documentTitle: string; role: Role; links: ShareLinkSummary[] };

/** Every published lesson with the links made for it, newest manual first (admin page). */
export async function listShareableLessons(): Promise<ShareableLesson[]> {
  const lessons = await sql()<{ id: string; title: string; document_id: string; doc_title: string; role: Role }[]>`
    SELECT i.id, i.payload->>'title' AS title, d.document_id, d.title AS doc_title, d.role
    FROM training_items i JOIN hl_documents d ON d.document_id = i.document_id
    WHERE i.kind = 'lesson' AND i.status = 'published'
    ORDER BY d.created_at DESC, i.procedure_key`;
  const ids = lessons.map((l) => l.id);
  const links = ids.length === 0 ? [] : await sql()<{ token_hash: string; item_id: string; created_at: Date; expires_at: Date; view_count: number; revoked: boolean; expired: boolean }[]>`
    SELECT token_hash, item_id, created_at, expires_at, view_count, revoked_at IS NOT NULL AS revoked, expires_at <= now() AS expired
    FROM share_links WHERE item_id = ANY(${ids}::uuid[]) ORDER BY created_at DESC`;
  return lessons.map((l) => ({
    itemId: l.id,
    title: l.title,
    documentId: l.document_id,
    documentTitle: l.doc_title,
    role: l.role,
    links: links.filter((k) => k.item_id === l.id).map((k) => ({
      tokenHash: k.token_hash,
      createdAt: k.created_at,
      expiresAt: k.expires_at,
      views: k.view_count,
      state: k.revoked ? "revoked" : k.expired ? "expired" : "active",
    })),
  }));
}

/** Revokes a link by its hash; false when it was already revoked or does not exist. */
export async function revokeShareLink(tokenHash: string, revokedBy: string): Promise<boolean> {
  if (!HASH_SHAPE.test(tokenHash)) throw new Error(`revokeShareLink: malformed token hash ${JSON.stringify(tokenHash)}`);
  const rows = await sql()`UPDATE share_links SET revoked_at = now() WHERE token_hash = ${tokenHash} AND revoked_at IS NULL RETURNING token_hash`;
  if (rows.length > 0) console.info("share link revoked", { hash: hashPrefix(tokenHash), by: revokedBy });
  return rows.length > 0;
}
