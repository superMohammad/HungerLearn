import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeCases, mutateClaim, scoreJudge, type JudgeCase } from "./judge-eval";
import type { Clause } from "./types";

function clause(quote: string, stableId: string): Clause {
  return { recordId: stableId, stableId, ordinal: 0, quote, statement: "", heading: null, clauseNumber: null, page: null };
}

// ---------------------------------------------------------------- mutateClaim: number

test("number mutation changes the first number to a different one (+5)", () => {
  assert.equal(mutateClaim("Wait 10 minutes after arrival.", "number"), "Wait 15 minutes after arrival.");
});

test("number mutation folds Arabic-Indic digits before changing the first number", () => {
  assert.equal(mutateClaim("انتظر ١٥ دقيقة.", "number"), "انتظر 20 دقيقة.");
});

test("number mutation keeps a time's minutes and changes its hour", () => {
  assert.equal(mutateClaim("At 10:30 call the branch.", "number"), "At 15:30 call the branch.");
});

test("number mutation returns null when the quote prints no number", () => {
  assert.equal(mutateClaim("No numbers here.", "number"), null);
});

// ---------------------------------------------------------------- mutateClaim: negation

test("negation mutation inserts 'not' after 'must'", () => {
  assert.equal(mutateClaim("The courier must wait.", "negation"), "The courier must not wait.");
});

test("negation mutation removes 'not' from 'must not'", () => {
  assert.equal(mutateClaim("The courier must not leave.", "negation"), "The courier must leave.");
});

test("negation mutation turns 'do not' into 'do'", () => {
  assert.equal(mutateClaim("Do not open the bag.", "negation"), "do open the bag.");
});

test("negation mutation inserts 'لا' before 'يجب'", () => {
  assert.equal(mutateClaim("يجب على المندوب الانتظار.", "negation"), "لا يجب على المندوب الانتظار.");
});

test("negation mutation removes 'لا' from 'لا يجب'", () => {
  assert.equal(mutateClaim("لا يجب مغادرة الفرع.", "negation"), "يجب مغادرة الفرع.");
});

test("negation mutation turns 'لا ت' into 'ت'", () => {
  assert.equal(mutateClaim("لا تغادر الفرع قبل الرد.", "negation"), "تغادر الفرع قبل الرد.");
});

test("negation mutation returns null when there is no negation to flip", () => {
  assert.equal(mutateClaim("The courier waits.", "negation"), null);
});

// ---------------------------------------------------------------- mutateClaim: actor

test("actor mutation swaps the first actor for a different one", () => {
  assert.equal(mutateClaim("The courier must wait.", "actor"), "The dispatcher must wait.");
});

test("actor mutation swaps the actor that appears first in the text, not first in the list", () => {
  assert.equal(mutateClaim("The customer told the courier.", "actor"), "The partner told the courier.");
});

test("actor mutation swaps an Arabic actor", () => {
  assert.equal(mutateClaim("المندوب ينتظر.", "actor"), "مسؤول التوزيع ينتظر.");
});

test("actor mutation swaps a multi-word Arabic actor", () => {
  assert.equal(mutateClaim("أبلغ مسؤول التوزيع فورا.", "actor"), "أبلغ العميل فورا.");
});

test("actor mutation returns null when the quote names no actor from the list", () => {
  assert.equal(mutateClaim("Wait here.", "actor"), null);
});

// ---------------------------------------------------------------- judgeCases

test("judgeCases labels each gold quote supported and each applicable mutation unsupported, tagged by kind and language", () => {
  const cases = judgeCases([clause("The courier must wait 10 minutes.", "EN-1")]);
  assert.equal(cases.length, 4);
  const gold = cases.find((c) => c.kind === "gold");
  assert.deepEqual(gold, { clauseId: "EN-1", claim: "The courier must wait 10 minutes.", sourceText: "The courier must wait 10 minutes.", supported: true, kind: "gold", language: "en" });
  for (const kind of ["number", "negation", "actor"] as const) {
    const mutated = cases.find((c) => c.kind === kind);
    assert.ok(mutated, kind);
    assert.equal(mutated.supported, false);
    assert.equal(mutated.language, "en");
    assert.equal(mutated.sourceText, "The courier must wait 10 minutes.");
    assert.notEqual(mutated.claim, mutated.sourceText);
  }
});

test("judgeCases tags Arabic clauses ar and only emits the mutations that apply", () => {
  const cases = judgeCases([clause("يجب على المندوب الانتظار ١٥ دقيقة.", "AR-1"), clause("Wait here.", "EN-2")]);
  const ar = cases.filter((c) => c.clauseId === "AR-1");
  assert.equal(ar.length, 4);
  assert.ok(ar.every((c) => c.language === "ar"));
  const en2 = cases.filter((c) => c.clauseId === "EN-2");
  assert.deepEqual(en2.map((c) => c.kind), ["gold"], "no number, negation or actor applies to 'Wait here.'");
});

// ---------------------------------------------------------------- scoreJudge (positive = unsupported)

function c(kind: JudgeCase["kind"], language: JudgeCase["language"], supported: boolean): JudgeCase {
  return { clauseId: "X", claim: "claim", sourceText: "source", supported, kind, language };
}

test("scoreJudge computes precision, recall and accuracy for unsupported, overall and per kind and language", () => {
  const cases: JudgeCase[] = [
    c("gold", "en", true), // verdict supported -> TN
    c("gold", "en", true), // verdict unsupported -> FP
    c("number", "en", false), // verdict unsupported -> TP
    c("number", "ar", false), // verdict supported -> FN
    c("negation", "ar", false), // verdict unsupported -> TP
    c("actor", "ar", false), // verdict unsupported -> TP
  ];
  const verdicts = [{ supported: true }, { supported: false }, { supported: false }, { supported: true }, { supported: false }, { supported: false }];
  const score = scoreJudge(cases, verdicts);
  assert.deepEqual(score.overall, { total: 6, tp: 3, fp: 1, fn: 1, tn: 1, precision: 0.75, recall: 0.75, accuracy: 4 / 6 });
  assert.deepEqual(score.by_kind.gold, { total: 2, tp: 0, fp: 1, fn: 0, tn: 1, precision: 0, recall: null, accuracy: 0.5 });
  assert.deepEqual(score.by_kind.number, { total: 2, tp: 1, fp: 0, fn: 1, tn: 0, precision: 1, recall: 0.5, accuracy: 0.5 });
  assert.deepEqual(score.by_kind.negation, { total: 1, tp: 1, fp: 0, fn: 0, tn: 0, precision: 1, recall: 1, accuracy: 1 });
  assert.deepEqual(score.by_kind.actor, { total: 1, tp: 1, fp: 0, fn: 0, tn: 0, precision: 1, recall: 1, accuracy: 1 });
  assert.deepEqual(score.by_language.en, { total: 3, tp: 1, fp: 1, fn: 0, tn: 1, precision: 0.5, recall: 1, accuracy: 2 / 3 });
  assert.deepEqual(score.by_language.ar, { total: 3, tp: 2, fp: 0, fn: 1, tn: 0, precision: 1, recall: 2 / 3, accuracy: 2 / 3 });
});

test("scoreJudge rejects verdicts that do not align one-to-one with the cases", () => {
  assert.throws(() => scoreJudge([c("gold", "en", true)], []), /1 cases but 0 verdicts/);
});

test("scoreJudge reports empty groups as null rates, not 0 or NaN", () => {
  const score = scoreJudge([], []);
  assert.deepEqual(score.overall, { total: 0, tp: 0, fp: 0, fn: 0, tn: 0, precision: null, recall: null, accuracy: null });
  assert.equal(score.by_kind.number.total, 0);
  assert.equal(score.by_language.ar.accuracy, null);
});
