import assert from "node:assert/strict";
import { test } from "node:test";
import { badgesFor, composeQuestion, composeScreen, examRounds, roundJustEnded, isAnswerable, levelFor, nextStep, nextStepForLayout, orderForLayout, passMark, preferredLayout, skipsLessonInAuto, type ScreenSpec } from "./compose";
import { parseDocprocIssues, zeroClausesError } from "./docproc-issues";
import { checkQuestionShape, gradeAgainstKey, questionRuleText, repeatedExamFormats, shuffledSteps } from "./question-rules";
import { actorLabel, answerCell, DICTIONARIES } from "./i18n";
import { inboxLink } from "./inbox-links";
import { homeFor, mayStreamItem } from "./home";
import { carriesToken } from "./share-headers";
import { inviteExpiry, inviteStatus, LinkInviteSchema } from "./invite-rules";
import { videoWait } from "./video-waiting";
import { NEEDS_TRAINING_SHOWN, needsTrainingShown, showAllHref } from "./needs-training";
import { reasonLabel } from "./reasons";
import { RENDER_BASE_MS, renderTimeoutMs, VIDEO_JOB_MAX_MS } from "./render-timeout";
import { checkReadonlySql } from "./sql-guard";
import { feedbackHasQuote, joinOptionTexts, joinOrderedSteps, normalizeText, stripClauseIds, numbersInText, numbersNotInSource, quoteInClause, quoteTooShort, textDirection } from "./text";
import type { QuestionPayload } from "./types";

const ID = "00000000-0000-4000-8000-000000000001";
const LESSON: ScreenSpec = { kind: "lesson", title: "t", keyPoints: ["k"], videoUrl: null, orientation: "portrait" };

function question(over: Partial<QuestionPayload>): QuestionPayload {
  return {
    format: "mcq", prompt: "p", scene: null, time_limit_seconds: null,
    options: [
      { text: "right", correct: true, misconception: null },
      { text: "wrong", correct: false, misconception: "thinks so" },
    ],
    correct_order: [], feedback: "f", confidence_tap: true, ...over,
  };
}

test("normalizeText folds tashkeel, alef forms and Arabic-Indic digits but keeps numbers", () => {
  assert.equal(normalizeText("بعد ١٠ دقائقٍ إلى"), "بعد 10 دقائق الي");
  assert.notEqual(normalizeText("بعد ١٠ دقائق"), normalizeText("بعد ١٥ دقائق"));
});

test("quoteInClause accepts exact sub-quotes and rejects invented ones", () => {
  const clause = "إذا بقي الطلب قيد التجهيز بعد ١٠ دقائق من تسجيل الوصول، أرسل بلاغ «تأخر الاستلام».";
  assert.ok(quoteInClause("بعد 10 دقائق من تسجيل الوصول", clause));
  assert.ok(!quoteInClause("بعد 15 دقيقة من تسجيل الوصول", clause));
});

test("quoteTooShort: a quote needs at least three words; quoteInClause refuses a one-word quote even when present", () => {
  assert.ok(quoteTooShort(""));
  assert.ok(quoteTooShort("استلم"));
  assert.ok(quoteTooShort("استلم الطلب"));
  assert.ok(!quoteTooShort("استلم الطلب من"));
  assert.ok(!quoteTooShort("بعد ١٠ دقائق"));
  const clause = "استلم الطلب من الفرع ثم سلّمه للعميل.";
  assert.ok(!quoteInClause("استلم", clause), "a one-word quote is too short even though it is in the clause");
  assert.ok(quoteInClause("استلم الطلب من", clause));
});

test("numbersInText folds Arabic-Indic digits and reads integers, decimals and times, but skips letter-digit tokens", () => {
  assert.deepEqual(numbersInText("بعد ١٥ دقيقة"), ["15"]);
  assert.deepEqual(numbersInText("المبلغ 10.5 ريال"), ["10.5"]);
  assert.deepEqual(numbersInText("الساعة 10:30"), ["10:30"]);
  assert.deepEqual(numbersInText("١٠:٣٠"), ["10:30"]);
  assert.deepEqual(numbersInText("البند B7 والقسم CW02"), [], "digits inside letter-digit tokens are not numbers");
  assert.deepEqual(numbersInText("انتظر 15 ثم 15"), ["15", "15"], "every occurrence is listed");
});

test("numbersNotInSource lists the item's numbers missing from the source, once each, after folding digits", () => {
  assert.deepEqual(numbersNotInSource("انتظر 30 دقيقة", "انتظر ١٥ دقيقة"), ["30"]);
  assert.deepEqual(numbersNotInSource("انتظر ١٥ دقيقة", "انتظر 15 دقيقة"), [], "folding digits makes them match");
  assert.deepEqual(numbersNotInSource("الساعة 10:30", "الساعة ١٠:٣٠"), []);
  assert.deepEqual(numbersNotInSource("انتظر 15 ثم 15 دقيقة", "انتظر ١٠ دقائق"), ["15"], "a duplicated missing number is listed once");
  assert.deepEqual(numbersNotInSource("150 ريال", "15 ريال"), ["150"], "15 does not stand in for 150");
  assert.deepEqual(numbersNotInSource("البند CW02", "البند CW01"), [], "letter-digit tokens are ignored on both sides");
});

test("numbersInText skips list markers (1. / 2) / #3) but keeps decimals and times", () => {
  assert.deepEqual(numbersInText("1. Request status"), []);
  assert.deepEqual(numbersInText("2) Wait"), []);
  assert.deepEqual(numbersInText("#3"), []);
  assert.deepEqual(numbersInText("1. Request status\n  2) Wait\n#3"), []);
  assert.deepEqual(numbersInText("Wait 10."), ["10"], "a number ending a sentence is not a list marker");
  assert.deepEqual(numbersInText("(within 10)"), ["10"], "a number closing a parenthesis is not a list marker");
  assert.deepEqual(numbersInText("انتظر ١٠."), ["10"]);
  assert.deepEqual(numbersInText("1."), [], "a trailing dot at end of text is a list marker");
  assert.deepEqual(numbersInText("1. Wait 15 minutes"), ["15"], "the real number after a list marker is kept");
  assert.deepEqual(numbersInText("10.5"), ["10.5"], "a decimal is not a list marker");
  assert.deepEqual(numbersInText("10:30"), ["10:30"], "a time is not a list marker");
});

test("numbersInText known limits: a number glued to an Arabic letter is skipped; a comma splits runs; . and : differ", () => {
  assert.deepEqual(numbersInText("و15"), [], "known limit: و15 reads as a letter-digit token and is skipped");
  assert.deepEqual(numbersInText("1,000"), ["1", "000"], "a comma is not a decimal separator; the two runs are read apart");
  assert.deepEqual(numbersInText("10.30"), ["10.30"]);
  assert.deepEqual(numbersInText("10:30"), ["10:30"]);
  assert.deepEqual(numbersNotInSource("10.30", "10:30"), ["10.30"], "a decimal and a time are different numbers");
});

test("questionRuleText checks only the rule the question teaches: correct options, order and feedback, not distractors or scene", () => {
  const payload = question({
    scene: "You waited 12 minutes.",
    prompt: "What do you do after 12 minutes?",
    options: [
      { text: "wait 15 minutes", correct: true, misconception: null },
      { text: "wait 5 minutes", correct: false, misconception: "thinks it is shorter" },
    ],
    feedback: "The clause sets the wait.",
  });
  const ruleText = questionRuleText(payload);
  assert.ok(!ruleText.includes("wait 5 minutes"), "a distractor's number is not the rule");
  assert.ok(!ruleText.includes("12"), "scene and prompt numbers are not the rule");
  assert.deepEqual(numbersNotInSource(ruleText, "wait 10 minutes"), ["15"], "the correct option's 15 against the clause's 10 is caught");
});

test("textDirection follows the first strong character: Arabic/Hebrew rtl, other letters ltr, digits and punctuation skipped", () => {
  assert.equal(textDirection("استلم الطلب من الفرع"), "rtl");
  assert.equal(textDirection("Pick up the order"), "ltr");
  assert.equal(textDirection("123 استلم"), "rtl");
  assert.equal(textDirection("١٢٣ استلم"), "rtl");
  assert.equal(textDirection("123 pick"), "ltr");
  assert.equal(textDirection("«استلم»"), "rtl");
  assert.equal(textDirection("בדיקה"), "rtl");
  assert.equal(textDirection(""), "ltr");
  assert.equal(textDirection("123 ١٢٣"), "ltr");
});

test("joinOrderedSteps arrows follow the content's direction, not the UI language", () => {
  assert.equal(joinOrderedSteps(["استلم الطلب", "تحقّق من الرقم", "سلّم الطلب"]), "استلم الطلب ← تحقّق من الرقم ← سلّم الطلب");
  assert.equal(joinOrderedSteps(["Pick up", "Check the number", "Hand over"]), "Pick up → Check the number → Hand over");
  assert.equal(joinOrderedSteps(["123 استلم", "سلّم"]), "123 استلم ← سلّم");
  assert.equal(joinOrderedSteps(["واحد"]), "واحد");
  assert.equal(joinOrderedSteps([]), "");
});

test("joinOptionTexts separators follow the content's direction: Arabic comma for RTL, comma for LTR", () => {
  assert.equal(joinOptionTexts(["استلم الطلب", "تحقّق من الرقم"]), "استلم الطلب، تحقّق من الرقم");
  assert.equal(joinOptionTexts(["Pick up", "Check the number"]), "Pick up, Check the number");
  assert.equal(joinOptionTexts(["123 استلم", "سلّم"]), "123 استلم، سلّم");
  assert.equal(joinOptionTexts(["واحد"]), "واحد");
  assert.equal(joinOptionTexts([]), "");
});

test("actorLabel translates system actors, shows an admin's email, and keeps legacy actors as stored", () => {
  const en = DICTIONARIES.en.admin.review.actor;
  assert.equal(actorLabel("ai:generator", en), "Training generator (AI)");
  assert.equal(actorLabel("ai:pipeline", en), "Processing pipeline (AI)");
  assert.equal(actorLabel("admin:sara@example.com", en), "sara@example.com");
  assert.equal(actorLabel("trainer:demo", en), "trainer:demo");
  const ar = DICTIONARIES.ar.admin.review.actor;
  assert.equal(actorLabel("ai:generator", ar), "مولّد التدريب الآلي");
  assert.equal(actorLabel("trainer:demo", ar), "trainer:demo");
});

test("grading follows the approved key for every format", () => {
  assert.ok(gradeAgainstKey(question({}), { format: "mcq", choice: 0 }));
  assert.ok(!gradeAgainstKey(question({}), { format: "mcq", choice: 1 }));
  assert.ok(!gradeAgainstKey(question({ format: "timed_decision", time_limit_seconds: 12 }), { format: "timed_decision", choice: -1 }));
  const checklist = question({ format: "checklist", options: [
    { text: "a", correct: true, misconception: null }, { text: "b", correct: true, misconception: null }, { text: "c", correct: false, misconception: "x" },
  ] });
  assert.ok(gradeAgainstKey(checklist, { format: "checklist", selected: [1, 0] }));
  assert.ok(!gradeAgainstKey(checklist, { format: "checklist", selected: [0] }));
  const order = question({ format: "order_steps", options: [], correct_order: ["one", "two", "three"] });
  assert.ok(gradeAgainstKey(order, { format: "order_steps", order: ["one", "two", "three"] }));
  assert.ok(!gradeAgainstKey(order, { format: "order_steps", order: ["two", "one", "three"] }));
  assert.throws(() => gradeAgainstKey(question({}), { format: "checklist", selected: [0] }));
});

test("shape rules enforce one correct option, misconceptions and format needs", () => {
  assert.deepEqual(checkQuestionShape(question({})), []);
  assert.ok(checkQuestionShape(question({ options: [{ text: "a", correct: true, misconception: null }, { text: "b", correct: true, misconception: null }] }))
    .includes("needs_exactly_one_correct_option"));
  assert.ok(checkQuestionShape(question({ options: [{ text: "a", correct: true, misconception: null }, { text: "b", correct: false, misconception: null }] }))
    .includes("missing_misconception"));
  assert.ok(checkQuestionShape(question({ format: "order_steps", options: [], correct_order: ["one"] })).includes("order_steps_needs_two_steps"));
  assert.deepEqual(repeatedExamFormats(["mcq", "order_steps"], ["checklist", "order_steps"]), ["order_steps"]);
});

test("order steps are never shown already in order, and the shuffle is stable", () => {
  const steps = ["a", "b", "c", "d"];
  const s1 = shuffledSteps(steps, ID);
  assert.notDeepEqual(s1, steps);
  assert.deepEqual([...s1].sort(), steps);
  assert.deepEqual(shuffledSteps(steps, ID), s1);
});

test("flow: practice first, then the exam; a failed round shows the result, and a retake practises then re-asks", () => {
  const p = [{ id: "p1", format: "mcq" }, { id: "p2", format: "mcq" }] as const, e = [{ id: "e1", format: "mcq" }] as const;
  assert.deepEqual(nextStep(p, e, [], false), { kind: "practice", itemId: "p1" });
  const practiced = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: false, at: 2 }];
  assert.deepEqual(nextStep(p, e, practiced, false), { kind: "exam", itemId: "e1" });
  const failed = [...practiced, { itemId: "e1", correct: false, at: 3 }];
  assert.deepEqual(nextStep(p, e, failed, false), { kind: "result", correct: 0, total: 1, passed: false }, "the result screen waits for the learner");
  assert.deepEqual(nextStep(p, e, failed, true), { kind: "practice", itemId: "p1" });
  const repracticed = [...failed, { itemId: "p1", correct: true, at: 4 }, { itemId: "p2", correct: true, at: 5 }];
  assert.deepEqual(nextStep(p, e, repracticed, false), { kind: "exam", itemId: "e1" }, "a started retake goes on without the flag");
  assert.deepEqual(nextStep(p, e, [...repracticed, { itemId: "e1", correct: true, at: 6 }], false), { kind: "result", correct: 1, total: 1, passed: true });
});

test("exam round: a wrong answer does not interrupt it; 2 of 3 passes, 1 of 3 shows the result with a retake", () => {
  const p = [{ id: "p1", format: "mcq", rule: "r1" }, { id: "p2", format: "mcq", rule: "r2" }, { id: "p3", format: "mcq", rule: "r3" }] as const;
  const e = [{ id: "e1", format: "mcq", rule: "r1" }, { id: "e2", format: "mcq", rule: "r2" }, { id: "e3", format: "mcq", rule: "r3" }] as const;
  const practiced = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: true, at: 2 }, { itemId: "p3", correct: true, at: 3 }];
  const oneWrong = [...practiced, { itemId: "e1", correct: false, at: 4 }];
  assert.deepEqual(nextStep(p, e, oneWrong, false), { kind: "exam", itemId: "e2" }, "the round goes on after a wrong answer");
  const twoOfThree = [...oneWrong, { itemId: "e2", correct: true, at: 5 }, { itemId: "e3", correct: true, at: 6 }];
  assert.deepEqual(nextStep(p, e, twoOfThree, false), { kind: "result", correct: 2, total: 3, passed: true });
  // 1 of 3: below the pass mark. The retake practises only the missed rules (r2, r3), then re-asks e2 and e3.
  const oneOfThree = [...practiced, { itemId: "e1", correct: true, at: 4 }, { itemId: "e2", correct: false, at: 5 }, { itemId: "e3", correct: false, at: 6 }];
  assert.deepEqual(nextStep(p, e, oneOfThree, false), { kind: "result", correct: 1, total: 3, passed: false });
  assert.deepEqual(nextStep(p, e, oneOfThree, true), { kind: "practice", itemId: "p2" });
  const retaking = [...oneOfThree, { itemId: "p2", correct: true, at: 7 }, { itemId: "p3", correct: true, at: 8 }];
  assert.deepEqual(nextStep(p, e, retaking, false), { kind: "exam", itemId: "e2" }, "e1 was right: it is not asked again");
  const halfway = [...retaking, { itemId: "e2", correct: true, at: 9 }];
  assert.deepEqual(nextStep(p, e, halfway, false), { kind: "exam", itemId: "e3" });
  assert.deepEqual(nextStep(p, e, [...halfway, { itemId: "e3", correct: false, at: 10 }], false), { kind: "result", correct: 2, total: 3, passed: true });
});

test("passMark: at least two thirds of the exam questions", () => {
  assert.deepEqual([[1, 1], [0, 1], [2, 2], [1, 2], [2, 3], [1, 3], [3, 4], [2, 4], [4, 5], [3, 5]].map(([c, t]) => passMark(c, t)),
    [true, false, true, false, true, false, true, false, true, false]);
  assert.equal(passMark(0, 0), false, "no exam question, no pass");
});

test("examRounds: rounds, score and the final pass from the attempt timeline", () => {
  const e = [{ id: "e1" }, { id: "e2" }, { id: "e3" }];
  assert.deepEqual(examRounds(e, []), { rounds: 0, correct: 0, total: 3, passed: false, due: ["e1", "e2", "e3"], missed: [], roundEndIndex: -1 });
  const failed = [{ itemId: "p", correct: true, at: 1 }, { itemId: "e1", correct: false, at: 2 }, { itemId: "e2", correct: false, at: 3 }, { itemId: "e3", correct: true, at: 4 }];
  assert.deepEqual(examRounds(e, failed), { rounds: 1, correct: 1, total: 3, passed: false, due: ["e1", "e2"], missed: ["e1", "e2"], roundEndIndex: 3 });
  // During the retake `due` shrinks, `missed` stays what the round ended with.
  assert.deepEqual(examRounds(e, [...failed, { itemId: "e1", correct: true, at: 5 }]).missed, ["e1", "e2"]);
  // A passed round is final: a later wrong answer (not possible in the app) does not take the pass away.
  const passed = [{ itemId: "e1", correct: true, at: 1 }, { itemId: "e2", correct: true, at: 2 }, { itemId: "e3", correct: false, at: 3 }, { itemId: "e1", correct: false, at: 4 }];
  assert.deepEqual(examRounds(e, passed), { rounds: 1, correct: 2, total: 3, passed: true, due: [], missed: [], roundEndIndex: 2 });
});

test("retake: the targeted practice stays on the rules missed when the round ended (no drift to a rule answered right)", () => {
  // e3's rule rX has no practice. Retaking e2 must not fall back to all practice and ask p1 (a rule answered right).
  const p = [{ id: "p1", format: "mcq", rule: "r1" }, { id: "p2", format: "mcq", rule: "r2" }] as const;
  const e = [{ id: "e1", format: "mcq", rule: "r1" }, { id: "e2", format: "mcq", rule: "r2" }, { id: "e3", format: "mcq", rule: "rX" }] as const;
  const oneOfThree = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: true, at: 2 },
    { itemId: "e1", correct: true, at: 3 }, { itemId: "e2", correct: false, at: 4 }, { itemId: "e3", correct: false, at: 5 }];
  assert.deepEqual(nextStep(p, e, oneOfThree, true), { kind: "practice", itemId: "p2" });
  const retaking = [...oneOfThree, { itemId: "p2", correct: true, at: 6 }, { itemId: "e2", correct: true, at: 7 }];
  assert.deepEqual(nextStep(p, e, retaking, false), { kind: "exam", itemId: "e3" });
});

test("retry after Not yet: the next question uses a different published format when one exists", () => {
  const p = [{ id: "p1", format: "mcq" }, { id: "p2", format: "checklist" }] as const;
  const e = [{ id: "e1", format: "mcq" }] as const;
  const failed = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: true, at: 2 }, { itemId: "e1", correct: false, at: 3 }];
  assert.deepEqual(nextStep(p, e, failed, true), { kind: "practice", itemId: "p2" });
  // After that one, the existing order resumes: remaining practice, then the failed exam item.
  const next = [...failed, { itemId: "p2", correct: true, at: 4 }];
  assert.deepEqual(nextStep(p, e, next, false), { kind: "practice", itemId: "p1" });
  assert.deepEqual(nextStep(p, e, [...next, { itemId: "p1", correct: true, at: 5 }], false), { kind: "exam", itemId: "e1" });
  // Practice all in the failed format: another due exam item in a different format comes first.
  const p2 = [{ id: "p1", format: "mcq" }] as const;
  const e2 = [{ id: "e1", format: "mcq" }, { id: "e2", format: "order_steps" }] as const;
  const failed2 = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "e1", correct: false, at: 2 }];
  assert.deepEqual(nextStep(p2, e2, failed2, false), { kind: "exam", itemId: "e2" });
});

test("retry after Not yet: edge cases keep the grading and mastery rules", () => {
  const p = [{ id: "p1", format: "mcq" }, { id: "p2", format: "checklist" }] as const;
  const e = [{ id: "e1", format: "mcq" }, { id: "e2", format: "order_steps" }] as const;
  // A wrong practice answer is not "Not yet": no switch, the usual order.
  assert.deepEqual(nextStep(p, e, [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: false, at: 2 }], false), { kind: "exam", itemId: "e1" });
  // An attempt on an item that is no longer published is ignored; the round goes on to the unanswered exam item.
  const failed = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: true, at: 2 }, { itemId: "e1", correct: false, at: 3 }, { itemId: "old", correct: true, at: 4 }];
  assert.deepEqual(nextStep(p, e, failed, false), { kind: "exam", itemId: "e2" });
  // 1 of 2 is below the pass mark: result, then a retake asks the practice again and only the wrong exam item.
  const roundOver = [...failed, { itemId: "e2", correct: true, at: 5 }];
  assert.deepEqual(nextStep(p, e, roundOver, false), { kind: "result", correct: 1, total: 2, passed: false });
  assert.deepEqual(nextStep(p, e, roundOver, true), { kind: "practice", itemId: "p1" });
  const redone = [...roundOver, { itemId: "p1", correct: true, at: 6 }, { itemId: "p2", correct: true, at: 7 }];
  assert.deepEqual(nextStep(p, e, redone, false), { kind: "exam", itemId: "e1" });
  assert.deepEqual(nextStep(p, e, [...redone, { itemId: "e1", correct: true, at: 8 }], false), { kind: "result", correct: 2, total: 2, passed: true });
});

test("flow: attempts with the same timestamp count in the given order (latest = last listed)", () => {
  const p = [{ id: "p1", format: "mcq" }] as const, e = [{ id: "e1", format: "mcq" }] as const;
  const base = [{ itemId: "p1", correct: true, at: 1 }];
  // Wrong then right: round 1 fails, the second answer is the retake and passes it.
  assert.deepEqual(nextStep(p, e, [...base, { itemId: "e1", correct: false, at: 2 }, { itemId: "e1", correct: true, at: 2 }], false), { kind: "result", correct: 1, total: 1, passed: true });
  // Right then wrong: round 1 already passed, and a pass is final.
  assert.deepEqual(nextStep(p, e, [...base, { itemId: "e1", correct: true, at: 2 }, { itemId: "e1", correct: false, at: 2 }], false), { kind: "result", correct: 1, total: 1, passed: true });
});

test("retry after Not yet: with a single published format the existing retry flow is kept", () => {
  const p = [{ id: "p1", format: "timed_decision" }, { id: "p2", format: "timed_decision" }] as const;
  const e = [{ id: "e1", format: "timed_decision" }, { id: "e2", format: "timed_decision" }] as const;
  const failed = [{ itemId: "p1", correct: true, at: 1 }, { itemId: "p2", correct: true, at: 2 },
    { itemId: "e1", correct: true, at: 3 }, { itemId: "e2", correct: false, at: 4 }];
  assert.deepEqual(nextStep(p, e, failed, true), { kind: "practice", itemId: "p1" });
  const redone = [...failed, { itemId: "p1", correct: true, at: 5 }, { itemId: "p2", correct: true, at: 6 }];
  assert.deepEqual(nextStep(p, e, redone, false), { kind: "exam", itemId: "e2" });
});

test("composeQuestion hides the key and falls back to the lesson when the spec is invalid", () => {
  const spec = composeQuestion(ID, "practice", question({}), LESSON);
  assert.equal(spec.kind, "question");
  assert.ok(!JSON.stringify(spec).includes("correct"));
  const broken = composeQuestion(ID, "exam", question({ format: "order_steps", options: [], correct_order: ["only one"] }), LESSON);
  assert.equal(broken.kind, "lesson");
});

test("isAnswerable: an empty order question or a choice question with under two options cannot be answered (#38)", () => {
  assert.equal(isAnswerable(ID, question({})), true);
  assert.equal(isAnswerable(ID, question({ format: "order_steps", options: [], correct_order: ["first", "second"] })), true);
  assert.equal(isAnswerable(ID, question({ format: "order_steps", options: [], correct_order: [] })), false);
  assert.equal(isAnswerable(ID, question({ format: "order_steps", options: [], correct_order: ["only one"] })), false);
  assert.equal(isAnswerable(ID, question({ options: [{ text: "only", correct: true, misconception: null }] })), false);
  assert.equal(isAnswerable(ID, question({ format: "checklist", options: [] })), false);
});

const VIDEO = { url: "/api/media/v1", orientation: "portrait" as const };

test("preferredLayout: courier+phone, employee+laptop, partner+tablet; every other pair is standard", () => {
  assert.equal(preferredLayout("courier", "phone"), "video_question");
  assert.equal(preferredLayout("employee", "laptop"), "scenario");
  assert.equal(preferredLayout("partner", "tablet"), "checklist");
  assert.equal(preferredLayout("courier", "laptop"), "standard");
  assert.equal(preferredLayout("employee", "phone"), "standard");
  assert.equal(preferredLayout("partner", "laptop"), "standard");
});

test("composeScreen: courier on a phone gets the lesson video plus one question", () => {
  const spec = composeScreen({ role: "courier", device: "phone", itemId: ID, phase: "practice", question: question({}), video: VIDEO, fallback: LESSON });
  assert.equal(spec.kind, "question");
  assert.ok(spec.kind === "question" && spec.layout === "video_question");
  assert.deepEqual(spec.kind === "question" ? spec.video : null, VIDEO);
  assert.ok(!JSON.stringify(spec).includes("correct"));
});

test("composeScreen: employee on a laptop gets a scenario question", () => {
  const spec = composeScreen({ role: "employee", device: "laptop", itemId: ID, phase: "exam", question: question({ scene: "A customer calls…" }), video: null, fallback: LESSON });
  assert.ok(spec.kind === "question" && spec.layout === "scenario" && spec.scene === "A customer calls…" && spec.video === null);
});

test("composeScreen: partner on a tablet gets a checklist question", () => {
  const checklist = question({ format: "checklist", options: [
    { text: "a", correct: true, misconception: null }, { text: "b", correct: false, misconception: "x" },
  ] });
  const spec = composeScreen({ role: "partner", device: "tablet", itemId: ID, phase: "practice", question: checklist, video: VIDEO, fallback: LESSON });
  assert.ok(spec.kind === "question" && spec.layout === "checklist" && spec.format === "checklist" && spec.video === null);
});

test("composeScreen: other pairs and missing preferred content use the standard layout", () => {
  const std = (s: ScreenSpec) => s.kind === "question" && s.layout === "standard" && s.video === null;
  // other role/device pairs
  assert.ok(std(composeScreen({ role: "courier", device: "laptop", itemId: ID, phase: "practice", question: question({}), video: VIDEO, fallback: LESSON })));
  assert.ok(std(composeScreen({ role: "partner", device: "phone", itemId: ID, phase: "practice", question: question({ format: "checklist" }), video: null, fallback: LESSON })));
  // preferred content unavailable: no ready video, no scene, not a checklist
  assert.ok(std(composeScreen({ role: "courier", device: "phone", itemId: ID, phase: "practice", question: question({}), video: null, fallback: LESSON })));
  assert.ok(std(composeScreen({ role: "employee", device: "laptop", itemId: ID, phase: "practice", question: question({ scene: null }), video: null, fallback: LESSON })));
  assert.ok(std(composeScreen({ role: "partner", device: "tablet", itemId: ID, phase: "exam", question: question({}), video: null, fallback: LESSON })));
});

test("composeScreen keeps the Zod fallback: an invalid spec becomes the lesson screen in every layout", () => {
  const broken = question({ format: "order_steps", options: [], correct_order: ["only one"] });
  for (const [role, device] of [["courier", "phone"], ["employee", "laptop"], ["partner", "tablet"], ["courier", "tablet"]] as const) {
    assert.deepEqual(composeScreen({ role, device, itemId: ID, phase: "exam", question: broken, video: VIDEO, fallback: LESSON }), LESSON);
  }
  const badVideo = composeScreen({ role: "courier", device: "phone", itemId: ID, phase: "practice", question: question({}), video: { url: "", orientation: "portrait" }, fallback: LESSON });
  assert.deepEqual(badVideo, LESSON);
  assert.deepEqual(composeScreen({ role: "courier", device: "phone", itemId: "not-a-uuid", phase: "practice", question: question({}), video: VIDEO, fallback: LESSON }), LESSON);
});

test("orderForLayout puts fitting items first, keeps order otherwise, and leaves mastery to nextStep", () => {
  const items = [{ id: "a", ok: false }, { id: "b", ok: true }, { id: "c", ok: false }, { id: "d", ok: true }];
  assert.deepEqual(orderForLayout(items, (i) => i.ok).map((i) => i.id), ["b", "d", "a", "c"]);
  assert.deepEqual(orderForLayout(items, () => false).map((i) => i.id), ["a", "b", "c", "d"]);
  // Reordering inside a phase never changes when the learner is mastered.
  const exam = orderForLayout(["e1", "e2"].map((id) => ({ id, format: "mcq" as const, ok: id === "e2" })), (i) => i.ok);
  assert.deepEqual(nextStep([], exam, [], false), { kind: "exam", itemId: "e2" });
  assert.deepEqual(nextStep([], exam, [{ itemId: "e2", correct: true, at: 1 }], false), { kind: "exam", itemId: "e1" });
  assert.deepEqual(nextStep([], exam, [{ itemId: "e2", correct: true, at: 1 }, { itemId: "e1", correct: true, at: 2 }], false), { kind: "result", correct: 2, total: 2, passed: true });
});

test("B5 retry beats the B6 layout: after a failed checklist exam the partner tablet gets another format, in the standard layout", () => {
  const practice = [
    { id: "p-check", format: "checklist" as const, scene: null },
    { id: "p-mcq", format: "mcq" as const, scene: null },
  ];
  const exam = [{ id: "e-check", format: "checklist" as const, scene: null }];
  // Without a failure the layout preference picks the checklist first.
  assert.deepEqual(nextStepForLayout("checklist", null, practice, exam, [], false), { kind: "practice", itemId: "p-check" });
  // After "Not yet" on the checklist exam, B5 needs a different format, even though the layout prefers checklists.
  const failed = [
    { itemId: "p-check", correct: true, at: 1 }, { itemId: "p-mcq", correct: true, at: 2 }, { itemId: "e-check", correct: false, at: 3 },
  ];
  const step = nextStepForLayout("checklist", null, practice, exam, failed, true);
  assert.deepEqual(step, { kind: "practice", itemId: "p-mcq" });
  // The picked item (an mcq) is shown in the standard layout, not forced into the checklist layout.
  const pickedId = "itemId" in step ? step.itemId : null;
  const picked = practice.find((i) => i.id === pickedId);
  assert.ok(picked !== undefined);
  const spec = composeScreen({ role: "partner", device: "tablet", itemId: ID, phase: "practice", question: question({ format: picked.format, scene: picked.scene }), video: null, fallback: LESSON });
  assert.ok(spec.kind === "question" && spec.layout === "standard" && spec.format === "mcq");
  // With several other-format items due, the layout still orders among them (scenario first for the employee).
  const ePractice = [
    { id: "p-mcq", format: "mcq" as const, scene: null },
    { id: "p-order", format: "order_steps" as const, scene: "A rider is waiting" },
    { id: "p-spot", format: "spot_the_mistake" as const, scene: null },
  ];
  const eExam = [{ id: "e-spot", format: "spot_the_mistake" as const, scene: "A late order" }];
  const eFailed = [
    { itemId: "p-mcq", correct: true, at: 1 }, { itemId: "p-order", correct: true, at: 2 }, { itemId: "p-spot", correct: true, at: 3 },
    { itemId: "e-spot", correct: false, at: 4 },
  ];
  assert.deepEqual(nextStepForLayout("scenario", null, ePractice, eExam, eFailed, true), { kind: "practice", itemId: "p-order" });
  // The layout never revives the failed format first: spot_the_mistake (p-spot) is not picked.
  assert.deepEqual(nextStepForLayout("standard", null, ePractice, eExam, eFailed, true), { kind: "practice", itemId: "p-mcq" });
});

test("skipsLessonInAuto: only courier on a phone with a ready video and questions skips the separate lesson", () => {
  assert.equal(skipsLessonInAuto("video_question", VIDEO, 2), true);
  assert.equal(skipsLessonInAuto("video_question", null, 2), false);
  assert.equal(skipsLessonInAuto("video_question", VIDEO, 0), false);
  for (const layout of ["standard", "scenario", "checklist"] as const) assert.equal(skipsLessonInAuto(layout, VIDEO, 2), false);
  assert.equal(skipsLessonInAuto(preferredLayout("courier", "laptop"), VIDEO, 2), false);
});

test("levels: beginner → certified → expert", () => {
  assert.equal(levelFor(0, 3), "beginner");
  assert.equal(levelFor(1, 3), "certified");
  assert.equal(levelFor(3, 3), "expert");
});

test("badgesFor: one badge per mastered procedure, none while in training or needing a refresher", () => {
  const progress = [
    { procedureKey: "a", state: "mastered" as const },
    { procedureKey: "b", state: "needs_refresh" as const },
    { procedureKey: "c", state: "in_progress" as const },
    { procedureKey: "d", state: "not_started" as const },
    { procedureKey: "e", state: "mastered" as const },
  ];
  assert.deepEqual(badgesFor(progress).map((p) => p.procedureKey), ["a", "e"]);
  assert.equal(badgesFor(progress)[0], progress[0], "the same objects, not copies");
  assert.deepEqual(badgesFor([]), []);
});

test("checkReadonlySql allows one SELECT on readiness_v only", () => {
  assert.equal(checkReadonlySql("SELECT name FROM readiness_v WHERE state <> 'mastered';"), "SELECT name FROM readiness_v WHERE state <> 'mastered'");
  assert.throws(() => checkReadonlySql("DELETE FROM mastery"));
  assert.throws(() => checkReadonlySql("SELECT * FROM learners"));
  assert.throws(() => checkReadonlySql("SELECT 1 FROM readiness_v; DROP TABLE mastery"));
  assert.throws(() => checkReadonlySql("SELECT pg_sleep(10) FROM readiness_v"));
});

test("reasonLabel translates docproc change reasons in each UI language", () => {
  assert.equal(reasonLabel("numbers: 15 -> 10", DICTIONARIES.ar.reasons), "الأرقام: 15 ← 10");
  assert.equal(reasonLabel("wording changed", DICTIONARIES.ar.reasons), "تغيّرت الصياغة");
  assert.equal(reasonLabel("numbers: 15 -> 10", DICTIONARIES.en.reasons), "Numbers: 15 → 10");
  assert.equal(reasonLabel("audience changed somehow", DICTIONARIES.en.reasons), "audience changed somehow");
  // Change-judge kinds ("<kind>: <old words> -> <new words>")
  assert.equal(reasonLabel("actor: courier -> dispatcher", DICTIONARIES.en.reasons), "Who does it: courier → dispatcher");
  assert.equal(reasonLabel("actor: المندوب -> مسؤول التوزيع", DICTIONARIES.ar.reasons), "المسؤول عن التنفيذ: المندوب ← مسؤول التوزيع");
  for (const kind of ["threshold", "negation", "modality", "actor", "condition", "order", "audience", "wording"]) {
    for (const lang of ["ar", "en"] as const) {
      assert.notEqual(reasonLabel(`${kind}: a -> b`, DICTIONARIES[lang].reasons), `${kind}: a -> b`, `${lang} label for ${kind}`);
    }
  }
});

test("both UI dictionaries have the same keys", () => {
  const shape = (value: unknown): unknown =>
    Array.isArray(value) ? value.length
    : typeof value === "object" && value !== null ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]))
    : typeof value;
  assert.deepEqual(shape(DICTIONARIES.en), shape(DICTIONARIES.ar));
});

test("procedures follow section numbers; every clause lands in exactly one", async () => {
  const { groupBySection, sectionKey } = await import("./procedures");
  const clause = (ordinal: number, clauseNumber: string | null, heading: string | null) => ({
    recordId: `r${ordinal}`, stableId: `s${ordinal}`, ordinal, quote: "q", statement: "s", heading, clauseNumber, page: null,
  });
  assert.equal(sectionKey(clause(0, "٢.", null)), "n:2");
  assert.equal(sectionKey(clause(0, "2.3", null)), "n:2");
  const groups = groupBySection([clause(0, "1.", "H"), clause(1, "2.1", "H"), clause(2, "2.2", "H"), clause(3, null, "Other")]);
  assert.deepEqual(groups.map((g) => g.map((c) => c.stableId)), [["s0"], ["s1", "s2"], ["s3"]]);
});

test("zero clauses: OCR failures name the pages and how to enable OCR", () => {
  const message = zeroClausesError([
    { kind: "ocr_failed", page: 1, detail: "null: OCR not configured" },
    { kind: "ocr_failed", page: 2, detail: "null: OCR not configured" },
    { kind: "quote_not_found", page: 2, detail: "q" },
  ]);
  assert.match(message, /pages 1, 2/);
  assert.match(message, /DOCPROC_OCR=ovis/);
});

test("zero clauses: a configured OCR engine that fails lists each page instead of advising to enable OCR", () => {
  const message = zeroClausesError([
    { kind: "ocr_failed", page: 1, detail: "ATH-MaaS/OvisOCR3: OutOfMemoryError: CUDA out of memory" },
    { kind: "ocr_failed", page: 2, detail: "ATH-MaaS/OvisOCR3: empty" },
  ]);
  assert.doesNotMatch(message, /DOCPROC_OCR/);
  assert.match(message, /page 1: ATH-MaaS\/OvisOCR3: OutOfMemoryError/);
  assert.match(message, /page 2: ATH-MaaS\/OvisOCR3: empty/);
});

test("zero clauses: long issue lists are capped", () => {
  const many = Array.from({ length: 12 }, (_, n) => ({ kind: "llm_error" as const, page: n + 1, detail: "timeout" }));
  assert.match(zeroClausesError(many), /\+7 more$/);
});

test("zero clauses: without OCR failures the docproc issue kinds are listed", () => {
  const message = zeroClausesError([{ kind: "llm_error", page: null, detail: "timeout" }]);
  assert.doesNotMatch(message, /DOCPROC_OCR/);
  assert.match(message, /llm_error page \?: timeout/);
  assert.match(zeroClausesError([]), /recorded no issues/);
});

test("zero clauses: issues besides the missing OCR engine are listed too", () => {
  const message = zeroClausesError([
    { kind: "ocr_failed", page: 1, detail: "null: OCR not configured" },
    { kind: "llm_error", page: 2, detail: "timeout" },
  ]);
  assert.match(message, /DOCPROC_OCR=ovis/);
  assert.match(message, /llm_error page 2: timeout/);
});

test("zero clauses: each issue detail is shortened so every listed page fits", () => {
  const message = zeroClausesError([{ kind: "ocr_failed", page: 1, detail: `engine: ${"x".repeat(500)}` }]);
  assert.ok(message.length < 300, `message is ${message.length} chars`);
  assert.match(message, /…/);
});

test("docproc issues: the stored JSONB is validated; a missing page becomes null, an unknown kind is refused", () => {
  assert.deepEqual(parseDocprocIssues([{ kind: "ocr_failed", detail: "d", section_id: null, blocking: true }]), [
    { kind: "ocr_failed", page: null, detail: "d" },
  ]);
  assert.deepEqual(parseDocprocIssues(null), []);
  assert.throws(() => parseDocprocIssues([{ kind: "made_up", detail: "d" }]));
});

test("answerCell: readiness answers show states, roles and branches in the UI language, renamed columns too (#39)", () => {
  assert.equal(answerCell(DICTIONARIES.ar, "mastered"), DICTIONARIES.ar.labels.mastery.mastered);
  assert.equal(answerCell(DICTIONARIES.en, "not_started"), "Not started");
  assert.equal(answerCell(DICTIONARIES.en, "courier"), "Delivery courier");
  assert.equal(answerCell(DICTIONARIES.ar, "partner"), DICTIONARIES.ar.labels.role.partner);
  assert.equal(answerCell(DICTIONARIES.en, "فرع حي الملقا"), "Al Malqa branch");
  // Names, numbers, unknown codes and inherited object keys stay as stored.
  assert.equal(answerCell(DICTIONARIES.en, "فرع جديد"), "فرع جديد");
  assert.equal(answerCell(DICTIONARIES.en, "Fahad Alotaibi"), "Fahad Alotaibi");
  assert.equal(answerCell(DICTIONARIES.en, "3"), "3");
  assert.equal(answerCell(DICTIONARIES.en, "toString"), "toString");
});

test("renderTimeoutMs: video mode adds one full video-job wait per shot; off and image keep the base budget", () => {
  assert.equal(renderTimeoutMs("off", 5), RENDER_BASE_MS);
  assert.equal(renderTimeoutMs("image", 5), RENDER_BASE_MS);
  assert.equal(renderTimeoutMs("video", 5), RENDER_BASE_MS + 5 * VIDEO_JOB_MAX_MS);
});

test("stripClauseIds removes clause ids such as (C1) or (C2، C3) from learner-facing feedback", () => {
  assert.equal(stripClauseIds("Wait 10 minutes (C1)."), "Wait 10 minutes.");
  assert.equal(stripClauseIds("انتظر عشر دقائق (C2، C3) ثم اتصل"), "انتظر عشر دقائق ثم اتصل");
  assert.equal(stripClauseIds("Call (C12, C4) the store"), "Call the store");
  assert.equal(stripClauseIds("Keep (Cold) items apart"), "Keep (Cold) items apart", "only clause ids, not words");
  for (const ref of ["[C2]", "(C1-C3)", "(C1 و C2)", "(البند C4)", "(clause C5)", "( C6 )"]) {
    assert.equal(stripClauseIds(`بلّغ الدعم ${ref} فوراً`), "بلّغ الدعم فوراً", ref);
  }
  const plain = "Ratio : 3 , then\nwait.";
  assert.equal(stripClauseIds(plain), plain, "text without a clause id is returned unchanged");
});

test("feedbackHasQuote: the quote block is hidden when the feedback already contains the quote", () => {
  assert.equal(feedbackHasQuote("As the manual says: «اتصل بالمتجر قبل المغادرة» so call.", "اتصل بالمتجر قبل المغادرة"), true);
  assert.equal(feedbackHasQuote("Call the store first.", "Wait ten minutes at the counter"), false);
});

test("roundJustEnded: true only for the answer that completes an exam round, passed or not", () => {
  const exam = [{ id: "e1" }, { id: "e2" }];
  const at = (itemId: string, correct: boolean, n: number) => ({ itemId, correct, at: n });
  assert.equal(roundJustEnded(exam, [at("p1", true, 1)]), false, "practice never ends a round");
  assert.equal(roundJustEnded(exam, [at("e1", false, 1)]), false);
  assert.equal(roundJustEnded(exam, [at("e1", false, 1), at("e2", false, 2)]), true, "failed round");
  assert.equal(roundJustEnded(exam, [at("e1", true, 1), at("e2", true, 2)]), true, "passed round");
  assert.equal(roundJustEnded(exam, [at("e1", false, 1), at("e2", false, 2), at("p1", true, 3)]), false, "retake practice");
});

test("needsTrainingShown: 20 rows until Show all; showAllHref keeps the chosen filters", () => {
  const rows = Array.from({ length: 25 }, (_, i) => i);
  assert.equal(needsTrainingShown(rows, false).length, NEEDS_TRAINING_SHOWN);
  assert.equal(needsTrainingShown(rows, true).length, 25);
  assert.equal(needsTrainingShown(rows.slice(0, 3), false).length, 3);
  assert.equal(showAllHref({ role: "courier", branch: "riyadh", learnerId: null }), "/admin/readiness?role=courier&branch=riyadh&all=1");
  assert.equal(showAllHref({ role: null, branch: null, learnerId: "HL-1" }), "/admin/readiness?learner=HL-1&all=1");
});

test("inboxLink: a procedure update opens its What changed lesson; an old notice without a procedure opens /learn", () => {
  assert.equal(inboxLink({ kind: "procedure_updated", documentId: "courier pickup", procedureKey: "delay", versionId: "v2" }, null), "/learn/courier%20pickup/delay?changes=1");
  assert.equal(inboxLink({ kind: "procedure_updated", documentId: "d", procedureKey: null, versionId: "v2" }, null), "/learn");
  assert.equal(inboxLink({ kind: "videos_waiting", documentId: "d", versionId: "v2" }, "item-1"), "/admin/review?item=item-1");
  assert.equal(inboxLink({ kind: "videos_waiting", documentId: "d", versionId: "v2" }, null), "/admin/review?doc=d&filter=all");
});

test("videoWait: missing clips or slides-only lessons wait while stand-in visuals are off; nothing waits when they are on", () => {
  assert.deepEqual(videoWait(["c1", null], ["c1.mp4"], "off"), { reason: "clips_missing", missingClips: ["c1.mp4"] });
  assert.deepEqual(videoWait([null, null], [], "off"), { reason: "no_visuals", missingClips: [] });
  assert.equal(videoWait(["c1", null], [], "off"), null, "a filmed clip plus slides renders");
  assert.equal(videoWait(["c1"], ["c1.mp4"], "image"), null);
  assert.equal(videoWait([null], [], "video"), null);
});

test("inviteStatus: open until it expires or every use is taken; expiry is counted in whole days", () => {
  const now = new Date("2026-12-01T09:00:00Z");
  const expiresAt = inviteExpiry(now, 7);
  assert.equal(expiresAt.toISOString(), "2026-12-08T09:00:00.000Z");
  assert.equal(inviteStatus({ uses: 0, maxUses: 1, expiresAt }, now), "open");
  assert.equal(inviteStatus({ uses: 1, maxUses: 1, expiresAt }, now), "used_up");
  assert.equal(inviteStatus({ uses: 0, maxUses: 1, expiresAt }, expiresAt), "expired", "the expiry moment itself is closed");
  assert.equal(LinkInviteSchema.safeParse({ maxUses: "0", days: "7" }).success, false);
  assert.equal(LinkInviteSchema.safeParse({ maxUses: "5", days: "31" }).success, false);
  assert.deepEqual(LinkInviteSchema.parse({ maxUses: "5", days: "7" }), { maxUses: 5, days: 7 });
});

test("homeFor: each account kind starts on its own page; a group invite opens its accept page", () => {
  assert.deepEqual((["admin", "supervisor", "learner"] as const).map(homeFor), ["/admin", "/supervisor", "/learn"]);
  assert.equal(inboxLink({ kind: "group_invite", inviteId: "6f1c0a52-0000-4000-8000-000000000001", groupId: "6f1c0a52-0000-4000-8000-000000000002" }, null), "/learn/invite/6f1c0a52-0000-4000-8000-000000000001");
});

test("mayStreamItem: only the admin streams a lesson before it is published; a supervisor is not an admin", () => {
  assert.deepEqual((["admin", "supervisor", "learner"] as const).map((k) => mayStreamItem(k, false)), [true, false, false]);
  assert.deepEqual((["admin", "supervisor", "learner"] as const).map((k) => mayStreamItem(k, true)), [true, true, true]);
});

test("carriesToken: share pages and invite sign-ups get the no-store, no-referrer headers; plain sign-up does not", () => {
  assert.equal(carriesToken("/s/abc", new URLSearchParams()), true);
  assert.equal(carriesToken("/signup", new URLSearchParams("invite=abc")), true);
  assert.equal(carriesToken("/signup", new URLSearchParams()), false);
  assert.equal(carriesToken("/signin", new URLSearchParams("invite=abc")), false);
});
