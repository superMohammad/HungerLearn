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

/** A supervisor invites an existing learner into a group; the learner accepts on the invite page. */
export type GroupInvite = { kind: "group_invite"; inviteId: string; groupId: string };

export type InboxPayload = ProcedureUpdated | VideosWaiting | GroupInvite;

/**
 * Where a message leads: the first lesson still waiting for its video (the review panel opens any item by id), the
 * document's whole review queue once none waits, a group invite's accept page, the changed procedure's "What changed"
 * lesson, or /learn.
 */
export function inboxLink(message: InboxPayload, firstWaitingItemId: string | null): string {
  if (message.kind === "videos_waiting") {
    return firstWaitingItemId !== null
      ? `/admin/review?item=${encodeURIComponent(firstWaitingItemId)}`
      : `/admin/review?doc=${encodeURIComponent(message.documentId)}&filter=all`;
  }
  if (message.kind === "group_invite") return `/learn/invite/${encodeURIComponent(message.inviteId)}`;
  if (message.procedureKey === null) return "/learn";
  return `/learn/${encodeURIComponent(message.documentId)}/${encodeURIComponent(message.procedureKey)}?changes=1`;
}
