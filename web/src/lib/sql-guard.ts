/** Pure static gate for LLM-generated SQL (the database role is the second gate). */

const FORBIDDEN = /\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|call|do|set|reset|lock|vacuum|analyze|comment|execute|prepare|listen|notify)\b|pg_|;\s*\S/i;
const CTE_HEAD = /^\s*([a-z_][a-z0-9_]*)\s*(\([^()]*\))?\s+as\s+(not\s+)?(materialized\s+)?\(/i;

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

/**
 * The names a leading WITH clause defines ("WITH a AS (…), b (n) AS (…) SELECT …"), read with parentheses balanced, so
 * only real CTE names count. Their bodies are still checked like the rest: they may only read readiness_v.
 */
export function cteNames(query: string): string[] {
  const head = /^\s*with\s+(recursive\s+)?/i.exec(query);
  if (head === null) return [];
  const names: string[] = [];
  let rest = query.slice(head[0].length);
  for (;;) {
    const m = CTE_HEAD.exec(rest);
    if (m === null) throw new Error(`Rejected generated SQL (unreadable WITH clause): ${query}`);
    const end = closingParen(rest, m[0].length - 1);
    if (end === -1) throw new Error(`Rejected generated SQL (unbalanced WITH clause): ${query}`);
    names.push(m[1].toLowerCase());
    rest = rest.slice(end);
    const comma = /^\s*,/.exec(rest);
    if (comma === null) return names;
    rest = rest.slice(comma[0].length);
  }
}

/** Static gate before the database's own gate: one SELECT that reads readiness_v only (directly or through its own CTEs). */
export function checkReadonlySql(query: string): string {
  const q = query.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(q)) throw new Error(`Rejected generated SQL (not a SELECT): ${q}`);
  if (FORBIDDEN.test(q)) throw new Error(`Rejected generated SQL (forbidden keyword or multiple statements): ${q}`);
  const allowed = new Set(["readiness_v", "public.readiness_v", ...cteNames(q)]);
  const tables = [...q.matchAll(/\b(?:from|join)\s+([a-z_."]+)/gi)].map((m) => m[1].replaceAll('"', "").toLowerCase());
  const foreign = tables.filter((t) => !allowed.has(t));
  if (foreign.length > 0) throw new Error(`Rejected generated SQL (only readiness_v is allowed, got ${foreign.join(", ")}): ${q}`);
  return q;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Indexes of the result columns an admin sees: a column holding any uuid-shaped value is an internal id and is hidden. */
export function visibleColumns(columns: readonly string[], rows: readonly (readonly string[])[]): number[] {
  return columns.flatMap((_, i) => (rows.some((r) => UUID.test(r[i] ?? "")) ? [] : [i]));
}

/** The one retry after the database refused the first query: the question, the failed SQL and the database's error. */
export function askRetryPrompt(question: string, failedSql: string, error: string): string {
  return `${question}

Your previous query failed. Write a corrected query.
Previous query:
${failedSql}
Database error:
${error}`;
}
