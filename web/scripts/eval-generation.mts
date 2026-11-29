/**
 * Generation eval (A2a): runs the app's real groupProcedures + buildPackage on the dev originals' gold
 * clauses and scores citation accuracy and items publishable with a failed check.
 *   pnpm eval:generation [--documents id1,id2] [--out file.json] [--keep-db] [--runs N]
 *   pnpm eval:generation --judge [--documents id1,id2] [--out file.json]
 * --judge scores the app's real judge on labelled cases (each gold quote supported, plus number,
 * negation and actor mutations unsupported) and writes precision/recall/accuracy per kind and language.
 * --runs N repeats the generation eval N times and reports mean ± 95% CI (Student-t) for the headline
 * metrics. Needs a real LLM (web/.env.local). AI calls are logged in a throwaway database hl_eval_<random>
 * on DATABASE_URL's server, created here and dropped at the end; the app's own database is never written.
 * Output: -/docproc/out/eval_generation_dev.json (next to docproc eval's output).
 */
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import postgres from "postgres";
import { buildReport, loadDevOriginals, meanCi, scoreProcedure, summarize, type DocumentResult, type MeanCi, type ProcedureOutcome, type Summary } from "../src/lib/generation-eval";
import { judgeCases, scoreJudge, type JudgeCase } from "../src/lib/judge-eval";

const WEB = path.resolve(import.meta.dirname, "..");
const REPO = path.resolve(WEB, "..");
const DATASET = path.join(REPO, "data", "synthetic_sops");

const { values } = parseArgs({
  options: {
    documents: { type: "string" },
    out: { type: "string", default: path.join(REPO, "-", "docproc", "out", "eval_generation_dev.json") },
    "keep-db": { type: "boolean", default: false },
    judge: { type: "boolean", default: false },
    runs: { type: "string", default: "1" },
  },
});

function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set (see web/.env.example)`);
  return value;
}

function gitCommit(): string {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: REPO, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git rev-parse HEAD failed (the report must name the commit it scored): ${r.stderr.trim() || r.error?.message}`);
  return r.stdout.trim();
}

function migrate(url: string): void {
  const tsx = path.join(WEB, "node_modules", "tsx", "dist", "cli.mjs");
  const r = spawnSync(process.execPath, [tsx, "scripts/migrate.mts"], { cwd: WEB, env: { ...process.env, DATABASE_URL: url }, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`migrations failed on the eval database:\n${r.stdout}\n${r.stderr}`);
}

function pct(x: number | null): string {
  return x === null ? "n/a" : `${(x * 100).toFixed(1)}%`;
}

function line(label: string, s: Summary): string {
  return `${label.padEnd(8)} items ${String(s.items).padStart(4)}  citation accuracy ${pct(s.citation_accuracy.normalized)} (exact ${pct(s.citation_accuracy.exact)})  `
    + `silent failures ${s.silent_failures} (digits ${s.silent_failures_by_check.quote_digits_differ ?? 0})  publishable with failed check ${s.publishable_with_failed_check}  `
    + `publishable with advisory flag ${s.publishable_with_advisory_flag}  procedures ${s.procedures} (failed ${s.procedures_failed}, skipped ${s.packages_skipped})`;
}

/** mean ± 95% CI for a rate (percentage points), or n/a when no run produced a value. */
function ciRate(m: MeanCi | null): string {
  return m === null ? "n/a" : `${(m.mean * 100).toFixed(1)}% ± ${(m.halfWidth * 100).toFixed(1)}pp (n=${m.n})`;
}

/** mean ± 95% CI for a count. */
function ciCount(m: MeanCi): string {
  return `${m.mean.toFixed(2)} ± ${m.halfWidth.toFixed(2)} (n=${m.n})`;
}

/** CI over the runs that produced a number; null when every run's rate was null (no items). */
function ciOf(values: (number | null)[]): MeanCi | null {
  const nums = values.filter((v): v is number => v !== null);
  return nums.length === 0 ? null : meanCi(nums);
}

async function main(): Promise<void> {
  const runs = Number(values.runs);
  if (!Number.isInteger(runs) || runs < 1) throw new Error(`--runs must be a positive integer, got "${values.runs}"`);
  const only = values.documents?.split(",").map((s) => s.trim()).filter((s) => s !== "");
  const documents = await loadDevOriginals(DATASET, { only });
  if (documents.length === 0) throw new Error("no dev originals selected");

  // Fails before any database or LLM call, so a missing commit never throws away a paid run.
  const commit = gitCommit();
  const adminUrl = requiredEnv("DATABASE_URL");
  const dbName = `hl_eval_${randomBytes(6).toString("hex")}`;
  // Everything that can fail on configuration is computed before CREATE DATABASE, so a config mistake
  // never leaves an hl_eval_* database behind.
  const evalUrl = withDatabase(adminUrl, dbName);
  const evalReadonlyUrl = withDatabase(requiredEnv("READONLY_DATABASE_URL"), dbName);
  const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
  console.log(`eval database ${dbName} (${values["keep-db"] ? "kept" : "dropped"} at the end)`);
  await admin.unsafe(`CREATE DATABASE ${dbName}`);
  // The app code reads its pools from these; set before the first query so nothing touches the app database.
  process.env.DATABASE_URL = evalUrl;
  process.env.READONLY_DATABASE_URL = evalReadonlyUrl;

  let closeAppPool: (() => Promise<void>) | null = null;
  try {
    migrate(evalUrl);
    const { buildPackage, groupProcedures, judgeClaim } = await import("../src/lib/generation");
    const { sql } = await import("../src/lib/db");
    const { serverEnv } = await import("../src/lib/env");
    const { canPublishWithFlags } = await import("../src/lib/publication-rules");
    const env = serverEnv();
    const pool = sql();
    closeAppPool = () => pool.end();
    const judgeIndependent = env.judgeEndpoint.model !== env.llmModel;

    // Document rows for the ai_calls foreign key, inserted once (repeated runs reuse them).
    for (const d of documents) {
      await sql()`INSERT INTO hl_documents (document_id, title, role, partner_type, language)
                  VALUES (${d.documentId}, ${d.doc.title}, ${d.doc.role}, ${d.doc.partnerType}, ${d.doc.language})`;
    }

    if (values.judge) {
      // The app's real judge on every labelled case of the selected dev documents, sequentially.
      const cases: JudgeCase[] = [];
      const verdicts: { supported: boolean }[] = [];
      for (const d of documents) {
        for (const c of judgeCases(d.clauses)) {
          const verdict = await judgeClaim(d.doc, d.versionId, c.claim, c.sourceText);
          cases.push(c);
          verdicts.push({ supported: verdict.supported });
          console.log(`  judge ${cases.length} ${d.documentId} ${c.clauseId} ${c.kind}/${c.language} -> ${verdict.supported ? "supported" : "unsupported"}`);
        }
      }
      const score = scoreJudge(cases, verdicts);
      const report = {
        run: {
          date: new Date().toISOString(),
          commit,
          generator_model: env.llmModel,
          judge_model: env.judgeEndpoint.model,
          judge_independent: judgeIndependent,
          llm_host: new URL(env.judgeEndpoint.baseUrl).host,
          reasoning_effort: env.llmReasoningEffort,
          input: "dev originals' gold clauses + number/negation/actor mutations (data/synthetic_sops/dev/gold/extraction.json); held_out never read",
          documents: documents.map((d) => d.documentId),
        },
        judge: {
          judge_model: env.judgeEndpoint.model,
          generator_model: env.llmModel,
          judge_independent: judgeIndependent,
          cases: cases.length,
          overall: score.overall,
          by_kind: score.by_kind,
          by_language: score.by_language,
        },
      };
      await mkdir(path.dirname(values.out), { recursive: true });
      await writeFile(values.out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
      console.log(`\njudge ${env.judgeEndpoint.model} (independent: ${judgeIndependent})  cases ${cases.length}  unsupported precision ${pct(score.overall.precision)}  recall ${pct(score.overall.recall)}  accuracy ${pct(score.overall.accuracy)}`);
      console.log(`-> ${values.out}`);
    } else {
      const runSummaries: Summary[] = [];
      let lastResults: DocumentResult[] = [];
      for (let run = 1; run <= runs; run += 1) {
        // Per-run tokens: only the calls logged after this run's watermark, not the accumulated log.
        const [wm] = await sql()<{ m: number }[]>`SELECT COALESCE(max(id), 0)::int AS m FROM ai_calls`;
        const watermark = wm.m;
        const results: DocumentResult[] = [];
        for (const d of documents) {
          const scored: DocumentResult["procedures"] = [];
          let error: string | null = null;
          try {
            const drafts = await groupProcedures(d.doc, d.versionId, d.clauses);
            for (const [ordinal, draft] of drafts.entries()) {
              const procedure = {
                id: randomUUID(),
                documentId: d.documentId,
                versionId: d.versionId,
                procedureKey: `P${ordinal + 1}`,
                ordinal,
                ...draft,
                titleTranslation: null,
              };
              const clauses = d.clauses.filter((c) => draft.stableIds.includes(c.stableId));
              let outcome: ProcedureOutcome;
              try {
                const pkg = await buildPackage(d.doc, procedure, d.clauses, "");
                outcome = { procedureKey: procedure.procedureKey, title: draft.title, clauses, result: { kind: "package", status: pkg.status, items: pkg.items } };
              } catch (e) {
                outcome = { procedureKey: procedure.procedureKey, title: draft.title, clauses, result: { kind: "error", message: e instanceof Error ? e.message : String(e) } };
              }
              scored.push(scoreProcedure(outcome, canPublishWithFlags));
              console.log(`  run ${run}/${runs} ${d.documentId} ${procedure.procedureKey}/${drafts.length} ${outcome.result.kind === "error" ? `ERROR ${outcome.result.message}` : `${outcome.result.status}, ${outcome.result.items.length} items`}`);
            }
          } catch (e) {
            error = e instanceof Error ? e.message : String(e);
            console.log(`  run ${run}/${runs} ${d.documentId} ERROR ${error}`);
          }
          const [t] = await sql()<{ calls: number; input: number; output: number }[]>`
            SELECT count(*)::int AS calls, COALESCE(sum(input_tokens), 0)::int AS input, COALESCE(sum(output_tokens), 0)::int AS output
            FROM ai_calls WHERE document_id = ${d.documentId} AND id > ${watermark}`;
          results.push({ document: d, procedures: scored, error, tokens: { calls: t.calls, input: t.input, output: t.output } });
        }
        lastResults = results;
        const summary = summarize(results.flatMap((r) => r.procedures));
        runSummaries.push(summary);
        console.log(`run ${run}/${runs} ${line("total", summary)}`);
      }

      const promptVersions = (await sql()<{ v: string }[]>`SELECT DISTINCT prompt_version AS v FROM ai_calls ORDER BY 1`).map((r) => r.v);
      const repeated = runs > 1 ? {
        runs,
        citation_accuracy_normalized: ciOf(runSummaries.map((s) => s.citation_accuracy.normalized)),
        silent_failures: meanCi(runSummaries.map((s) => s.silent_failures)),
        publishable_with_failed_check: meanCi(runSummaries.map((s) => s.publishable_with_failed_check)),
      } : null;
      const report = {
        ...buildReport(
          {
            date: new Date().toISOString(),
            commit,
            model: env.llmModel,
            judge_model: env.judgeEndpoint.model,
            judge_independent: judgeIndependent,
            llm_host: new URL(env.llmBaseUrl).host,
            reasoning_effort: env.llmReasoningEffort,
            prompt_versions: promptVersions,
            runs,
            input: "dev originals' gold clauses (data/synthetic_sops/dev/gold/extraction.json); held_out never read",
            publication_rule: "publication-rules.ts canPublishWithFlags (the app's approve rule)",
            documents: documents.map((d) => d.documentId),
          },
          lastResults,
        ),
        repeated,
      };
      await mkdir(path.dirname(values.out), { recursive: true });
      await writeFile(values.out, `${JSON.stringify(report, null, 2)}\n`, "utf8");

      console.log(`\n${line("total", report.totals)}`);
      for (const [k, s] of Object.entries(report.by_generation)) console.log(line(k, s));
      if (repeated !== null) {
        console.log(`mean ± 95% CI over ${runs} runs: citation accuracy ${ciRate(repeated.citation_accuracy_normalized)}  silent failures ${ciCount(repeated.silent_failures)}  publishable with failed check ${ciCount(repeated.publishable_with_failed_check)}`);
      }
      console.log(`-> ${values.out}`);
      const failures = report.totals.documents_failed + report.totals.procedures_failed;
      if (failures > 0) {
        // The JSON is still written, but a run with failed procedures (e.g. the LLM was unreachable) is not a clean result.
        console.error(`${failures} document(s)/procedure(s) failed; see "error" in the JSON. Exit code 1.`);
        process.exitCode = 1;
      }
    }
  } finally {
    try {
      await closeAppPool?.();
    } finally {
      try {
        if (!values["keep-db"]) await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      } finally {
        await admin.end();
      }
    }
  }
}

await main();
