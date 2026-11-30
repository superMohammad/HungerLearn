import "server-only";
import { z } from "zod";
import { sql } from "@/lib/db";
import type { InboxPayload } from "@/lib/inbox-links";
import type { Language } from "@/lib/types";

/** One inbox message as the page shows it; titles are looked up at read time so they follow the procedure. */
export type InboxMessage = {
  id: number;
  createdAt: Date;
  read: boolean;
  payload: InboxPayload;
  documentTitle: string | null;
  /** The document's language, so the page can add the procedure title's translation in the other UI language. */
  documentLanguage: Language | null;
  procedureTitle: string | null;
  procedureTitleTranslation: string | null;
  /** videos_waiting: live lessons (not rejected or outdated) of that document version whose video still waits. */
  waitingVideos: number;
  /** videos_waiting: the first of those lessons, which the message opens; null once none waits. */
  firstWaitingItemId: string | null;
  /** group_invite: the group's name (null for other kinds; invites into deleted groups are not listed). */
  groupName: string | null;
};

const ProcedureUpdatedSchema = z.object({
  document_id: z.string().min(1),
  version_id: z.string().min(1),
  procedure_key: z.string().min(1).nullable(),
});

const VideosWaitingSchema = z.object({ document_id: z.string().min(1), version_id: z.string().min(1) });
const GroupInviteSchema = z.object({ invite_id: z.uuid(), group_id: z.uuid() });

function parsePayload(id: number, kind: string, payload: unknown): InboxPayload {
  if (kind === "procedure_updated") {
    const p = ProcedureUpdatedSchema.parse(payload);
    return { kind, documentId: p.document_id, procedureKey: p.procedure_key, versionId: p.version_id };
  }
  if (kind === "videos_waiting") {
    const p = VideosWaitingSchema.parse(payload);
    return { kind, documentId: p.document_id, versionId: p.version_id };
  }
  if (kind === "group_invite") {
    const p = GroupInviteSchema.parse(payload);
    return { kind, inviteId: p.invite_id, groupId: p.group_id };
  }
  throw new Error(`Inbox message ${id} has an unknown kind "${kind}"`);
}

/** The account's messages, newest first. Only this account's rows are ever read. */
export async function listInbox(accountId: string): Promise<InboxMessage[]> {
  const rows = await sql()<{ id: string; created_at: Date; read_at: Date | null; kind: string; payload: unknown; document_title: string | null; document_language: Language | null; procedure_title: string | null; title_translation: string | null; waiting_videos: number; first_waiting_item: string | null; group_name: string | null }[]>`
    SELECT n.id, n.created_at, n.read_at, n.kind, n.payload, d.title AS document_title, d.language AS document_language, p.title AS procedure_title, p.title_translation,
           w.waiting_videos, w.first_waiting_item, g.name AS group_name
    FROM notifications n
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS waiting_videos, (array_agg(i.id::text ORDER BY i.ordinal, i.id))[1] AS first_waiting_item
      FROM lesson_videos v JOIN training_items i ON i.id = v.item_id
      WHERE n.kind = 'videos_waiting' AND v.status = 'waiting' AND i.status NOT IN ('rejected', 'outdated')
        AND i.document_id = n.payload->>'document_id' AND i.version_id = n.payload->>'version_id'
    ) w ON true
    LEFT JOIN hl_documents d ON d.document_id = n.payload->>'document_id'
    LEFT JOIN procedures p ON p.document_id = n.payload->>'document_id' AND p.version_id = n.payload->>'version_id'
                          AND p.procedure_key = n.payload->>'procedure_key'
    LEFT JOIN supervisor_groups g ON n.kind = 'group_invite' AND g.group_id::text = n.payload->>'group_id'
    WHERE n.recipient_account_id = ${accountId}
      -- An invite into a group that was deleted since is gone with it (its invite rows cascaded).
      AND NOT (n.kind = 'group_invite' AND g.group_id IS NULL)
    ORDER BY n.created_at DESC, n.id DESC`;
  return rows.map((r) => {
    const id = Number(r.id);
    return {
      id, createdAt: r.created_at, read: r.read_at !== null, payload: parsePayload(id, r.kind, r.payload),
      documentTitle: r.document_title, documentLanguage: r.document_language, procedureTitle: r.procedure_title, procedureTitleTranslation: r.title_translation,
      waitingVideos: r.waiting_videos, firstWaitingItemId: r.first_waiting_item, groupName: r.group_name,
    };
  });
}

export async function unreadCount(accountId: string): Promise<number> {
  const [row] = await sql()<{ n: number }[]>`
    SELECT count(*)::int AS n FROM notifications WHERE recipient_account_id = ${accountId} AND read_at IS NULL`;
  return row.n;
}

/** Marks every unread message of this account read; returns how many changed. Never touches other accounts. */
export async function markAllRead(accountId: string): Promise<number> {
  const rows = await sql()`
    UPDATE notifications SET read_at = now() WHERE recipient_account_id = ${accountId} AND read_at IS NULL RETURNING id`;
  return rows.length;
}

/**
 * A lesson video is waiting (media.ts renderNow): every admin gets one message per document version, however many of
 * its lessons wait; the inbox counts them when it is read. Re-running for the same version adds nothing.
 */
export async function notifyAdminsVideosWaiting(itemId: string): Promise<void> {
  await sql()`
    INSERT INTO notifications (recipient_account_id, kind, payload)
    SELECT a.account_id, 'videos_waiting', jsonb_build_object('document_id', i.document_id, 'version_id', i.version_id)
    FROM training_items i CROSS JOIN accounts a
    WHERE i.id = ${itemId} AND a.kind = 'admin'
      AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.recipient_account_id = a.account_id AND n.kind = 'videos_waiting'
                        AND n.payload->>'document_id' = i.document_id AND n.payload->>'version_id' = i.version_id)`;
}
