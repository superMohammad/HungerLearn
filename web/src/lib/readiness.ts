import "server-only";
import { z } from "zod";
import { generateStructured } from "@/lib/ai";
import { readonlySql, sql } from "@/lib/db";
import postgres from "postgres";
import { askRetryPrompt, checkReadonlySql, redactDbError, RejectedSqlError, visibleColumns } from "@/lib/sql-guard";
import type { MasteryState, Role } from "@/lib/types";

export type ReadinessRow = {
  learnerId: string;
  name: string;
  role: Role;
  branch: string;
  documentId: string;
  procedureKey: string;
  procedureTitle: string;
  state: MasteryState;
  /** Answers given with "sure" that were wrong: the highest-risk signal. */
  confidentWrong: number;
};

export type ReadinessFilter = { role: Role | null; branch: string | null; learnerId: string | null };

export async function readinessRows(filter: ReadinessFilter): Promise<ReadinessRow[]> {
  const rows = await sql()<{
    learner_id: string; name: string; role: Role; branch: string; document_id: string; procedure_key: string;
    procedure_title: string; state: MasteryState; confident_wrong: number;
  }[]>`
    SELECT learner_id, name, role, branch, document_id, procedure_key, procedure_title, state, confident_wrong
    FROM readiness_v
    WHERE (${filter.role}::text IS NULL OR role = ${filter.role})
      AND (${filter.branch}::text IS NULL OR branch = ${filter.branch})
      AND (${filter.learnerId}::text IS NULL OR learner_id = ${filter.learnerId})
    ORDER BY confident_wrong DESC, procedure_title, branch, name`;
  return rows.map((r) => ({
    learnerId: r.learner_id, name: r.name, role: r.role, branch: r.branch, documentId: r.document_id, procedureKey: r.procedure_key,
    procedureTitle: r.procedure_title, state: r.state, confidentWrong: r.confident_wrong,
  }));
}

export type ProcedureReadiness = { procedureKey: string; title: string; mastered: number; total: number };
export type BranchReadiness = { branch: string; mastered: number; total: number };

/** Pure aggregation: % mastered per procedure and per branch. */
export function summarize(rows: ReadinessRow[]): { procedures: ProcedureReadiness[]; branches: BranchReadiness[] } {
  const procedures = new Map<string, ProcedureReadiness>();
  const branches = new Map<string, BranchReadiness>();
  for (const r of rows) {
    const p = procedures.get(r.procedureKey) ?? { procedureKey: r.procedureKey, title: r.procedureTitle, mastered: 0, total: 0 };
    const b = branches.get(r.branch) ?? { branch: r.branch, mastered: 0, total: 0 };
    const mastered = r.state === "mastered" ? 1 : 0;
    procedures.set(r.procedureKey, { ...p, mastered: p.mastered + mastered, total: p.total + 1 });
    branches.set(r.branch, { ...b, mastered: b.mastered + mastered, total: b.total + 1 });
  }
  return { procedures: [...procedures.values()], branches: [...branches.values()] };
}

// ---------------------------------------------------------------- ask in plain Arabic

const PROMPT_VERSION = "ask-v4";
const MAX_ROWS = 50;
const SqlSchema = z.object({ sql: z.string(), answer_intro: z.string() });

const VIEW_DOC = `View readiness_v (one row per learner × trained procedure of their role):
  learner_id text, name text (the learner's name in English, Latin letters), role text ('courier'|'partner'|'employee'), branch text,
  document_id text, procedure_key text, procedure_title text,
  state text ('not_started'|'in_progress'|'mastered'|'needs_refresh'),
  confident_wrong int (items of the current version whose first answer was marked "sure" and was wrong: highest risk), updated_at timestamptz`;

export type AskResult = { question: string; sql: string; intro: string; columns: string[]; rows: string[][] };

/**
 * LLM → SQL over the read-only view, executed as `hl_readonly` inside a READ ONLY transaction.
 * The AI can never change data: the role has SELECT on one view and nothing else.
 */
export async function askReadiness(question: string): Promise<AskResult> {
  const first = await draftSql(question);
  try {
    return await runDraft(question, first);
  } catch (error) {
    const reason = fixableReason(error);
    if (reason === null) throw error;
    // One retry, e.g. after a nested aggregate the model wrote; a second failure is raised with the first as cause.
    console.warn("readiness query refused, retrying once", { question, sql: first.sql, reason });
    try {
      return await runDraft(question, await draftSql(askRetryPrompt(question, first.sql, reason)));
    } catch (second) {
      throw new Error(`Readiness question failed twice: ${second instanceof Error ? second.message : String(second)}`, { cause: error });
    }
  }
}

/**
 * What the model may correct, as text it may see: the guard's refusal, or a database error about the query itself
 * (SQLSTATE class 42 syntax/undefined object except 42501 permission, 22 data, 21 cardinality) with every quoted
 * value removed, so no learner data reaches the model. Null for anything else (connection, timeout, permission,
 * configuration): those are raised at once.
 */
function fixableReason(error: unknown): string | null {
  if (error instanceof RejectedSqlError) return error.message;
  if (error instanceof postgres.PostgresError && /^(42|22|21)/.test(error.code) && error.code !== "42501") {
    return redactDbError(error.code, error.message);
  }
  return null;
}

type SqlDraft = z.infer<typeof SqlSchema>;

async function draftSql(prompt: string): Promise<SqlDraft> {
  return generateStructured({
    purpose: "readiness.text_to_sql",
    // An admin is waiting on the page: never queued behind a v2 regeneration's judges.
    lane: "interactive",
    promptVersion: PROMPT_VERSION,
    // About learners, not a document: no scope.
    scope: null,
    schema: SqlSchema,
    system: `You translate a supervisor's question (Arabic or English) into one PostgreSQL SELECT.
${VIEW_DOC}
Rules: query only readiness_v; one SELECT statement (WITH … AS (…) common table expressions over readiness_v are fine,
and are the way to aggregate twice); no semicolons; LIMIT ${MAX_ROWS} at most.
Never select ids (learner_id, document_id, procedure_key): show procedure_title, name and branch instead.
"Mastered/أتقن/اجتاز" means state = 'mastered'; "has not mastered/لم يتقن/لم يجتز" means state <> 'mastered'.
Match procedure names with ILIKE on procedure_title or document_id using the key word(s) from the question.
Always include name and branch when listing people.
name is written in English letters: when the question names a person in Arabic, transliterate it and match with ILIKE on the given name (e.g. «فهد» → name ILIKE '%fahad%').
answer_intro: one short sentence in the question's language introducing the result.`,
    prompt,
  });
}

/** Runs a draft as hl_readonly in a READ ONLY transaction; the static guard refuses it first when it is not allowed. */
async function runDraft(question: string, draft: SqlDraft): Promise<AskResult> {
  const query = checkReadonlySql(draft.sql);
  // Positional values, so two columns with the same name (e.g. two count(*)) keep their own cells.
  const rows = await readonlySql().begin("read only", async (tx) => tx.unsafe(query).values());
  // From the result's own column list, so an answer with no rows still shows what it asked for.
  const allColumns = rows.columns.map((c) => c.name);
  const cell = (v: unknown): string => (v === null ? "—" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
  const allRows = rows.slice(0, MAX_ROWS).map((r) => (r as unknown[]).map(cell));
  // Internal ids never reach the admin, even when the model selected one.
  const shown = visibleColumns(allColumns, allRows);
  return {
    question,
    sql: query,
    intro: draft.answer_intro,
    columns: shown.map((i) => allColumns[i]),
    rows: allRows.map((row) => shown.map((i) => row[i])),
  };
}
