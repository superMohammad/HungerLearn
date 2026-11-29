import "server-only";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { sql } from "@/lib/db";
import { buildBoard, joinCodeFrom, normalizeJoinCode, type Board } from "@/lib/live-session-rules";
import { getDocument, listProcedures } from "@/lib/repo";
import type { Learner, MasteryState } from "@/lib/types";

/**
 * Live training sessions (W7 part 1, migration 007): an admin opens a session on procedures of one document and
 * gets a join code; learners of that document's role join with it; the admin watches the live board; closing
 * freezes the board into readiness_snapshot. Only admins reach the board (actions and pages call requireAdmin /
 * ensureAdmin); a learner only ever sees their own sessions.
 */

export type TrainingSession = {
  id: string;
  title: string;
  documentId: string;
  procedureKeys: string[];
  joinCode: string;
  createdBy: string;
  status: "open" | "closed";
  openedAt: Date;
  closedAt: Date | null;
  snapshot: Board | null;
};

type SessionRow = {
  id: string; title: string; document_id: string; procedure_keys: string[]; join_code: string; created_by: string;
  status: "open" | "closed"; opened_at: Date; closed_at: Date | null; readiness_snapshot: Board | null;
};

function toSession(r: SessionRow): TrainingSession {
  return {
    id: r.id, title: r.title, documentId: r.document_id, procedureKeys: r.procedure_keys, joinCode: r.join_code, createdBy: r.created_by,
    status: r.status, openedAt: r.opened_at, closedAt: r.closed_at, snapshot: r.readiness_snapshot,
  };
}

const SESSION_COLUMNS = "id, title, document_id, procedure_keys, join_code, created_by, status, opened_at, closed_at, readiness_snapshot";
const CODE_ATTEMPTS = 3;

/** A fresh random join code (draws more bytes until 6 unbiased characters are found). */
function newJoinCode(): string {
  for (;;) {
    const code = joinCodeFrom([...randomBytes(16)]);
    if (code !== null) return code;
  }
}

function isOpenCodeTaken(error: unknown): boolean {
  return error instanceof postgres.PostgresError && error.code === "23505" && error.constraint_name === "ux_training_sessions_open_code";
}

export type CreateSessionInput = { title: string; documentId: string; procedureKeys: string[]; createdBy: string };

/**
 * Opens a session. Every procedure key must belong to the document's current version (throws otherwise: the
 * form only offers those). A join code that collides with another open session is redrawn, at most 3 times.
 */
export async function createTrainingSession(input: CreateSessionInput): Promise<TrainingSession> {
  const doc = await getDocument(input.documentId);
  if (doc.currentVersionId === null) throw new Error(`Document ${input.documentId} has no current version`);
  const known = new Set((await listProcedures(doc.documentId, doc.currentVersionId)).map((p) => p.procedureKey));
  const unknown = input.procedureKeys.filter((k) => !known.has(k));
  if (unknown.length > 0) throw new Error(`Procedures ${unknown.join(", ")} are not in ${input.documentId} ${doc.currentVersionId}`);
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= CODE_ATTEMPTS; attempt += 1) {
    try {
      const [row] = await sql()<SessionRow[]>`
        INSERT INTO training_sessions (title, document_id, procedure_keys, join_code, created_by)
        VALUES (${input.title}, ${input.documentId}, ${input.procedureKeys}, ${newJoinCode()}, ${input.createdBy})
        RETURNING ${sql().unsafe(SESSION_COLUMNS)}`;
      return toSession(row);
    } catch (error) {
      if (!isOpenCodeTaken(error)) throw error;
      lastError = error;
      console.warn("join code collided with an open session, drawing another", { attempt });
    }
  }
  throw new Error(`Could not draw a free join code after ${CODE_ATTEMPTS} attempts`, { cause: lastError });
}

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the text can be a session id; anything else is refused before it reaches Postgres. */
export function isSessionId(text: string): boolean {
  return UUID_SHAPE.test(text);
}

/** The session with this id, or null when the id is malformed or unknown (the page shows not-found). */
export async function findTrainingSession(sessionId: string): Promise<TrainingSession | null> {
  if (!isSessionId(sessionId)) return null;
  const rows = await sql()<SessionRow[]>`SELECT ${sql().unsafe(SESSION_COLUMNS)} FROM training_sessions WHERE id = ${sessionId}`;
  return rows.length === 0 ? null : toSession(rows[0]);
}

export async function getTrainingSession(sessionId: string): Promise<TrainingSession> {
  const session = await findTrainingSession(sessionId);
  if (session === null) throw new Error(`Unknown training session id=${sessionId}`);
  return session;
}

export type SessionSummary = TrainingSession & { documentTitle: string; members: number };

/** Every session, open ones first, newest first (admin list). */
export async function listTrainingSessions(): Promise<SessionSummary[]> {
  const rows = await sql()<(SessionRow & { document_title: string; members: number })[]>`
    SELECT ${sql().unsafe(SESSION_COLUMNS.split(", ").map((c) => `s.${c}`).join(", "))}, d.title AS document_title,
           (SELECT COUNT(*)::int FROM session_members m WHERE m.session_id = s.id) AS members
    FROM training_sessions s JOIN hl_documents d ON d.document_id = s.document_id
    ORDER BY (s.status = 'open') DESC, s.opened_at DESC`;
  return rows.map((r) => ({ ...toSession(r), documentTitle: r.document_title, members: r.members }));
}

export type JoinOutcome = { ok: true; sessionId: string } | { ok: false; key: "code" | "role" };

/**
 * Joins a learner to the open session with this code. A code that is malformed, unknown or closed is "code";
 * a session on another role's document is "role" (the learner could not train on it). Joining twice is a no-op.
 */
export async function joinTrainingSession(learner: Learner, typedCode: string): Promise<JoinOutcome> {
  const code = normalizeJoinCode(typedCode);
  if (code === null) return { ok: false, key: "code" };
  const rows = await sql()<{ id: string; role: Learner["role"] }[]>`
    SELECT s.id, d.role FROM training_sessions s JOIN hl_documents d ON d.document_id = s.document_id
    WHERE s.join_code = ${code} AND s.status = 'open'`;
  if (rows.length === 0) return { ok: false, key: "code" };
  if (rows[0].role !== learner.role) return { ok: false, key: "role" };
  await sql()`
    INSERT INTO session_members (session_id, learner_id) VALUES (${rows[0].id}, ${learner.learnerId})
    ON CONFLICT (session_id, learner_id) DO NOTHING`;
  return { ok: true, sessionId: rows[0].id };
}

/**
 * The live board of a session: each member's mastery state per session procedure, and their confident-wrong
 * count: items of the document's current version whose first answer was "sure" and wrong (the same rule as
 * readiness_v, migration 010).
 */
export async function sessionBoard(session: TrainingSession): Promise<Board> {
  const [members, mastery, wrong] = await Promise.all([
    sql()<{ learner_id: string; name: string; name_ar: string | null }[]>`
      SELECT l.learner_id, l.name, l.name_ar FROM session_members m JOIN learners l ON l.learner_id = m.learner_id WHERE m.session_id = ${session.id}`,
    sql()<{ learner_id: string; procedure_key: string; state: MasteryState }[]>`
      SELECT ma.learner_id, ma.procedure_key, ma.state FROM mastery ma JOIN session_members m ON m.learner_id = ma.learner_id
      WHERE m.session_id = ${session.id} AND ma.document_id = ${session.documentId} AND ma.procedure_key = ANY(${session.procedureKeys})`,
    sql()<{ learner_id: string; procedure_key: string; count: number }[]>`
      SELECT f.learner_id, f.procedure_key, COUNT(*)::int AS count
      FROM (SELECT DISTINCT ON (a.learner_id, a.item_id) a.learner_id, a.procedure_key, a.confidence, a.correct
            FROM attempts a
            JOIN session_members m ON m.learner_id = a.learner_id
            JOIN hl_documents d ON d.document_id = a.document_id AND d.current_version_id = a.version_id
            WHERE m.session_id = ${session.id} AND a.document_id = ${session.documentId} AND a.procedure_key = ANY(${session.procedureKeys})
            ORDER BY a.learner_id, a.item_id, a.created_at, a.id) f
      WHERE f.confidence = 'sure' AND NOT f.correct
      GROUP BY f.learner_id, f.procedure_key`,
  ]);
  return buildBoard({
    procedureKeys: session.procedureKeys,
    members: members.map((m) => ({ learnerId: m.learner_id, name: { en: m.name, ar: m.name_ar } })),
    mastery: mastery.map((m) => ({ learnerId: m.learner_id, procedureKey: m.procedure_key, state: m.state })),
    confidentWrong: wrong.map((w) => ({ learnerId: w.learner_id, procedureKey: w.procedure_key, count: w.count })),
  });
}

/** Closes an open session and freezes its board; false when it was already closed (nothing changes). */
export async function closeTrainingSession(sessionId: string): Promise<boolean> {
  const session = await getTrainingSession(sessionId);
  if (session.status === "closed") return false;
  const board = await sessionBoard(session);
  const rows = await sql()`
    UPDATE training_sessions SET status = 'closed', closed_at = now(), readiness_snapshot = ${sql().json(board)}
    WHERE id = ${sessionId} AND status = 'open' RETURNING id`;
  return rows.length > 0;
}

export type LearnerSession = { id: string; title: string; documentId: string; procedureKeys: string[] };

/** The open sessions this learner joined (their own only), newest first. */
export async function learnerOpenSessions(learnerId: string): Promise<LearnerSession[]> {
  const rows = await sql()<{ id: string; title: string; document_id: string; procedure_keys: string[] }[]>`
    SELECT s.id, s.title, s.document_id, s.procedure_keys FROM training_sessions s
    JOIN session_members m ON m.session_id = s.id
    WHERE m.learner_id = ${learnerId} AND s.status = 'open'
    ORDER BY s.opened_at DESC`;
  return rows.map((r) => ({ id: r.id, title: r.title, documentId: r.document_id, procedureKeys: r.procedure_keys }));
}

export type SessionDocument = { documentId: string; title: string; procedures: { key: string; title: string }[] };

/** Manuals with published training on their current version, with those procedures (the only ones worth a session). */
export async function sessionDocuments(): Promise<SessionDocument[]> {
  const rows = await sql()<{ document_id: string; doc_title: string; procedure_key: string; title: string }[]>`
    SELECT d.document_id, d.title AS doc_title, p.procedure_key, p.title
    FROM hl_documents d JOIN procedures p ON p.document_id = d.document_id AND p.version_id = d.current_version_id
    WHERE EXISTS (SELECT 1 FROM training_items i WHERE i.document_id = p.document_id AND i.version_id = p.version_id
                    AND i.procedure_key = p.procedure_key AND i.status = 'published')
    ORDER BY d.created_at DESC, p.ordinal`;
  const byDoc = new Map<string, SessionDocument>();
  for (const r of rows) {
    const doc = byDoc.get(r.document_id) ?? { documentId: r.document_id, title: r.doc_title, procedures: [] };
    doc.procedures.push({ key: r.procedure_key, title: r.title });
    byDoc.set(r.document_id, doc);
  }
  return [...byDoc.values()];
}
