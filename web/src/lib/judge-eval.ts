/**
 * Judge eval (plan docs/plans/2026-11-29-trusted-evaluation.md, PR 2): labelled cases that score the
 * app's own judge. Each gold clause quote is a "supported" claim; three pure mutations turn it into an
 * "unsupported" one (a changed number, a flipped negation, a swapped actor). Pure: no DB, no LLM, no
 * server-only, so `pnpm test` covers it. The run itself is web/scripts/eval-generation.mts --judge.
 */
import { foldDigits } from "@/lib/text";
import type { Clause, Language } from "@/lib/types";

export type MutationKind = "number" | "negation" | "actor";
export type JudgeCaseKind = "gold" | MutationKind;
const MUTATION_KINDS: readonly MutationKind[] = ["number", "negation", "actor"];

/** One labelled claim for the judge: `claim` is judged against `sourceText`; `supported` is the truth. */
export type JudgeCase = {
  clauseId: string;
  claim: string;
  sourceText: string;
  supported: boolean;
  kind: JudgeCaseKind;
  language: Language;
};

const ARABIC_SCRIPT = /\p{Script=Arabic}/u;
function languageOf(text: string): Language {
  return ARABIC_SCRIPT.test(text) ? "ar" : "en";
}

// ---------------------------------------------------------------- mutations

const NUMBER_RUN = /\d+(?:[.:]\d+)*/;

/**
 * Changes the first number to a different one (+5 on its leading integer). foldDigits maps each
 * Arabic-Indic digit to one ASCII digit, so the match index still points into the original quote and
 * the rest of the text (and its digit script) is preserved. A time keeps its minutes (10:30 -> 15:30).
 */
function mutateNumber(quote: string): string | null {
  const match = NUMBER_RUN.exec(foldDigits(quote));
  if (match === null) return null;
  const lead = /^\d+/.exec(match[0]);
  if (lead === null) return null;
  const changed = String(Number(lead[0]) + 5) + match[0].slice(lead[0].length);
  return quote.slice(0, match.index) + changed + quote.slice(match.index + match[0].length);
}

/** Ordered so the negated form is matched before the bare one ("must not" before "must", "لا يجب" before "يجب"). */
const NEGATIONS: readonly (readonly [string, string])[] = [
  ["must not", "must"],
  ["must", "must not"],
  ["do not", "do"],
  ["لا يجب", "يجب"],
  ["يجب", "لا يجب"],
  ["لا ت", "ت"],
];

function mutateNegation(quote: string): string | null {
  const lower = quote.toLowerCase();
  for (const [from, to] of NEGATIONS) {
    const at = lower.indexOf(from);
    if (at >= 0) return quote.slice(0, at) + to + quote.slice(at + from.length);
  }
  return null;
}

const EN_ACTORS = ["courier", "dispatcher", "customer", "partner", "agent"] as const;
const AR_ACTORS = ["المندوب", "مسؤول التوزيع", "العميل", "الشريك", "الموظف"] as const;

/** Swaps the actor that appears first in the text for the next one in its list (so it always differs). */
function mutateActor(quote: string): string | null {
  let best: { at: number; len: number; next: string } | null = null;
  for (const [i, actor] of EN_ACTORS.entries()) {
    const match = new RegExp(`\\b${actor}\\b`, "i").exec(quote);
    if (match !== null && (best === null || match.index < best.at)) {
      best = { at: match.index, len: match[0].length, next: EN_ACTORS[(i + 1) % EN_ACTORS.length] };
    }
  }
  for (const [i, actor] of AR_ACTORS.entries()) {
    const at = quote.indexOf(actor);
    if (at >= 0 && (best === null || at < best.at)) {
      best = { at, len: actor.length, next: AR_ACTORS[(i + 1) % AR_ACTORS.length] };
    }
  }
  if (best === null) return null;
  return quote.slice(0, best.at) + best.next + quote.slice(best.at + best.len);
}

/** An UNSUPPORTED version of a gold quote, or null when the mutation does not apply to it. */
export function mutateClaim(quote: string, kind: MutationKind): string | null {
  switch (kind) {
    case "number":
      return mutateNumber(quote);
    case "negation":
      return mutateNegation(quote);
    case "actor":
      return mutateActor(quote);
  }
}

// ---------------------------------------------------------------- cases

/** Each gold quote as a supported case, plus every applicable mutation as an unsupported case. */
export function judgeCases(clauses: readonly Clause[]): JudgeCase[] {
  const cases: JudgeCase[] = [];
  for (const clause of clauses) {
    const language = languageOf(clause.quote);
    cases.push({ clauseId: clause.stableId, claim: clause.quote, sourceText: clause.quote, supported: true, kind: "gold", language });
    for (const kind of MUTATION_KINDS) {
      const claim = mutateClaim(clause.quote, kind);
      if (claim !== null) cases.push({ clauseId: clause.stableId, claim, sourceText: clause.quote, supported: false, kind, language });
    }
  }
  return cases;
}

// ---------------------------------------------------------------- scoring (positive = unsupported)

export type JudgeMetrics = {
  total: number;
  tp: number;
  fp: number;
  fn: number;
  tn: number;
  precision: number | null;
  recall: number | null;
  accuracy: number | null;
};

export type JudgeScore = {
  overall: JudgeMetrics;
  by_kind: Record<JudgeCaseKind, JudgeMetrics>;
  by_language: Record<Language, JudgeMetrics>;
};

function metrics(pairs: readonly { truth: boolean; predicted: boolean }[]): JudgeMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const { truth, predicted } of pairs) {
    const truthUnsupported = !truth;
    const predictedUnsupported = !predicted;
    if (truthUnsupported && predictedUnsupported) tp += 1;
    else if (!truthUnsupported && predictedUnsupported) fp += 1;
    else if (truthUnsupported && !predictedUnsupported) fn += 1;
    else tn += 1;
  }
  const total = pairs.length;
  return {
    total,
    tp,
    fp,
    fn,
    tn,
    precision: tp + fp === 0 ? null : tp / (tp + fp),
    recall: tp + fn === 0 ? null : tp / (tp + fn),
    accuracy: total === 0 ? null : (tp + tn) / total,
  };
}

/**
 * Precision, recall and accuracy for "unsupported" (the positive class), overall and per case kind and
 * language. `verdicts` aligns one-to-one with `cases`. Per-kind groups hold only that kind's cases, so
 * the gold group's accuracy is its specificity and a mutation group's recall is its catch rate; a group
 * with no positive truth or no positive prediction reports null for that rate, never 0 or NaN.
 */
export function scoreJudge(cases: readonly JudgeCase[], verdicts: readonly { supported: boolean }[]): JudgeScore {
  if (cases.length !== verdicts.length) {
    throw new Error(`scoreJudge: ${cases.length} cases but ${verdicts.length} verdicts; they must align one-to-one`);
  }
  const pairs = cases.map((c, i) => ({ truth: c.supported, predicted: verdicts[i].supported }));
  const byKind = {} as Record<JudgeCaseKind, JudgeMetrics>;
  for (const kind of ["gold", "number", "negation", "actor"] as const) {
    byKind[kind] = metrics(pairs.filter((_, i) => cases[i].kind === kind));
  }
  const byLanguage = {} as Record<Language, JudgeMetrics>;
  for (const language of ["ar", "en"] as const) {
    byLanguage[language] = metrics(pairs.filter((_, i) => cases[i].language === language));
  }
  return { overall: metrics(pairs), by_kind: byKind, by_language: byLanguage };
}
