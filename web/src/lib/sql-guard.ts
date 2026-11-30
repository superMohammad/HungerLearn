/** Pure static gate for LLM-generated SQL (the database role is the second gate). */

/**
 * Words and tokens generated SQL never needs: writes, session commands, catalog functions, a second statement, and
 * the syntax that could hide text from this scanner (comments, dollar quotes, E'' strings). Quoted identifiers are
 * refused inside the WITH list only (splitWith): answers may quote Arabic column aliases.
 */
const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|call|do|set|reset|lock|vacuum|analyze|comment|execute|prepare|listen|notify|table)\b|pg_|;\s*\S|--|\/\*|\$|\bE'/i;
const CTE_HEAD = /^\s*([a-z_][a-z0-9_]*)\s*(\([^()]*\))?\s*as\s*(not\s+)?(materialized\s*)?\(/i;
const TABLE_REF = /\b(?:from|join)\s+([a-z0-9_."]+)/gi;

/** A query the static gate refuses; the model may correct it once (readiness.ts). */
export class RejectedSqlError extends Error {}

/** Index just past the parenthesis that closes the one at `open` (string literals skipped); -1 when unbalanced. */
function closingParen(q: string, open: number): number {
  let depth = 0;
  for (let i = open; i < q.length; i += 1) {
    const c = q[i];
    if (c === "'") {
      const end = q.indexOf("'", i + 1);
      if (end === -1) return -1;
      i = end;
    } else if (c === "(") depth += 1;
    else if (c === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** One common table expression of the leading WITH list: its name and its body's text. */
export type Cte = { name: string; body: string };

/** The leading WITH list ("WITH a AS (…), b (n) AS (…) SELECT …"), read with balanced parentheses; the rest is the main query. */
export function splitWith(query: string): { recursive: boolean; ctes: Cte[]; main: string } {
  const head = /^\s*with\s+(recursive\s+)?/i.exec(query);
  if (head === null) return { recursive: false, ctes: [], main: query };
  const ctes: Cte[] = [];
  let rest = query.slice(head[0].length);
  for (;;) {
    const m = CTE_HEAD.exec(rest);
    if (m === null) throw new RejectedSqlError(`Rejected generated SQL (unreadable WITH clause): ${query}`);
    const open = m[0].length - 1;
    const end = closingParen(rest, open);
    if (end === -1) throw new RejectedSqlError(`Rejected generated SQL (unbalanced WITH clause): ${query}`);
    ctes.push({ name: m[1].toLowerCase(), body: rest.slice(open + 1, end - 1) });
    rest = rest.slice(end);
    const comma = /^\s*,/.exec(rest);
    if (comma === null) {
      if (ctes.some((c) => c.body.includes('"'))) throw new RejectedSqlError(`Rejected generated SQL (quoted identifier in a WITH clause): ${query}`);
      return { recursive: head[1] !== undefined, ctes, main: rest };
    }
    rest = rest.slice(comma[0].length);
  }
}

function foreignTables(sql: string, allowed: ReadonlySet<string>): string[] {
  return [...sql.matchAll(TABLE_REF)].map((m) => m[1].replaceAll('"', "").toLowerCase()).filter((t) => !allowed.has(t));
}

/**
 * Static gate before the database's own gate: one SELECT that reads readiness_v only. A CTE body may read readiness_v
 * and the CTEs defined before it (itself too under RECURSIVE), never a name defined later: Postgres would resolve that
 * to a real table of the same name. The main query may read readiness_v and every CTE.
 */
export function checkReadonlySql(query: string): string {
  const q = query.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(q)) throw new RejectedSqlError(`Rejected generated SQL (not a SELECT): ${q}`);
  if (FORBIDDEN.test(q)) throw new RejectedSqlError(`Rejected generated SQL (forbidden keyword, syntax or multiple statements): ${q}`);
  const { recursive, ctes, main } = splitWith(q);
  const base = ["readiness_v", "public.readiness_v"];
  const foreign = [
    ...ctes.flatMap((cte, i) => foreignTables(cte.body, new Set([...base, ...ctes.slice(0, i).map((c) => c.name), ...(recursive ? [cte.name] : [])]))),
    ...foreignTables(main, new Set([...base, ...ctes.map((c) => c.name)])),
  ];
  if (foreign.length > 0) throw new RejectedSqlError(`Rejected generated SQL (only readiness_v is allowed, got ${foreign.join(", ")}): ${q}`);
  return q;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID_COLUMN = /(_id|_key)$/i;

/** Indexes of the result columns an admin sees: id-named columns (`…_id`, `…_key`) and any holding a uuid are hidden. */
export function visibleColumns(columns: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return columns.flatMap((c, i) => (ID_COLUMN.test(c) || rows.some((r) => UUID.test(r[i] ?? "")) ? [] : [i]));
}

/** A database error's message with every quoted value removed, so no learner data reaches the model. */
export function redactDbError(code: string, message: string): string {
  return `${code}: ${message.replace(/"[^"]*"/g, '"…"').replace(/'[^']*'/g, "'…'")}`;
}

/** The one retry after the first query was refused: the question, the failed SQL and the (redacted) reason. */
export function askRetryPrompt(question: string, failedSql: string, error: string): string {
  return `${question}

Your previous query failed. Write a corrected query.
Previous query:
${failedSql}
Reason:
${error}`;
}
