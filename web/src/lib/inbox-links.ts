/** Pure helpers for inbox messages (no I/O), shared by the inbox page and the unit tests. */

/** A procedure of a document changed on a new upload; the learner re-learns it ("What changed"). */
export type ProcedureUpdated = {
  kind: "procedure_updated";
  documentId: string;
  /** Null on messages written before the inbox, which did not record the procedure. */
  procedureKey: string | null;
  versionId: string;
};

/** Lesson videos of a document version that cannot be made yet (admins); the page lists what each waits for. */
export type VideosWaiting = { kind: "videos_waiting"; documentId: string; versionId: string };

export type InboxPayload = ProcedureUpdated | VideosWaiting;

/** Where a message leads: a document's review queue, the changed procedure's "What changed" lesson, or /learn. */
export function inboxLink(message: InboxPayload): string {
  if (message.kind === "videos_waiting") return `/admin/review?doc=${encodeURIComponent(message.documentId)}`;
  if (message.procedureKey === null) return "/learn";
  return `/learn/${encodeURIComponent(message.documentId)}/${encodeURIComponent(message.procedureKey)}?changes=1`;
}
