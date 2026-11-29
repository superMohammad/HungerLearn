/** Pure helpers for inbox messages (no I/O), shared by the inbox page and the unit tests. */

/** A procedure of a document changed on a new upload; the learner re-learns it ("What changed"). */
export type ProcedureUpdated = {
  kind: "procedure_updated";
  documentId: string;
  /** Null on messages written before the inbox, which did not record the procedure. */
  procedureKey: string | null;
  versionId: string;
};

export type InboxPayload = ProcedureUpdated;

/** Where a message leads: the changed procedure's "What changed" lesson, or the learner's training list. */
export function inboxLink(message: InboxPayload): string {
  if (message.procedureKey === null) return "/learn";
  return `/learn/${encodeURIComponent(message.documentId)}/${encodeURIComponent(message.procedureKey)}?changes=1`;
}
