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
};

const ProcedureUpdatedSchema = z.object({
  document_id: z.string().min(1),
  version_id: z.string().min(1),
  procedure_key: z.string().min(1).nullable(),
});

function parsePayload(id: number, kind: string, payload: unknown): InboxPayload {
  if (kind !== "procedure_updated") throw new Error(`Inbox message ${id} has an unknown kind "${kind}"`);
  const p = ProcedureUpdatedSchema.parse(payload);
  return { kind, documentId: p.document_id, procedureKey: p.procedure_key, versionId: p.version_id };
}

/** The account's messages, newest first. Only this account's rows are ever read. */
export async function listInbox(accountId: string): Promise<InboxMessage[]> {
  const rows = await sql()<{ id: string; created_at: Date; read_at: Date | null; kind: string; payload: unknown; document_title: string | null; document_language: Language | null; procedure_title: string | null; title_translation: string | null }[]>`
    SELECT n.id, n.created_at, n.read_at, n.kind, n.payload, d.title AS document_title, d.language AS document_language, p.title AS procedure_title, p.title_translation
    FROM notifications n
    LEFT JOIN hl_documents d ON d.document_id = n.payload->>'document_id'
    LEFT JOIN procedures p ON p.document_id = n.payload->>'document_id' AND p.version_id = n.payload->>'version_id'
                          AND p.procedure_key = n.payload->>'procedure_key'
    WHERE n.recipient_account_id = ${accountId}
    ORDER BY n.created_at DESC, n.id DESC`;
  return rows.map((r) => {
    const id = Number(r.id);
    return {
      id, createdAt: r.created_at, read: r.read_at !== null, payload: parsePayload(id, r.kind, r.payload),
      documentTitle: r.document_title, documentLanguage: r.document_language, procedureTitle: r.procedure_title, procedureTitleTranslation: r.title_translation,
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
