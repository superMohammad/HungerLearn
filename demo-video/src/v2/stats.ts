/**
 * Numbers shown in the 90 s v2 demo.
 *
 * MEASURED: from -/docproc/out/eval_dev_real.json (docproc eval --real, dev split, run 2026-11-26):
 * 12 documents (3 of them scans), 126 gold rules, all found, none invented, v1->v2 sorting 33/33.
 * V2_*: from the app's "What changed in this version?" panel of courier-pickup-wait (upload 2 of 2).
 * DEMO_READINESS: illustrative values chosen for the demo (the local dev database has too few exam
 * attempts to chart); the video labels them as demo numbers.
 */

/** One evaluated document: its id and whether it was a scanned copy. */
export type EvalDocument = { readonly id: string; readonly scan: boolean; readonly found: number; readonly gold: number };

export const EVAL_DOCUMENTS: readonly EvalDocument[] = [
  { id: "courier-failed-handoff-v1", scan: false, found: 10, gold: 10 },
  { id: "courier-pickup-wait-v1", scan: false, found: 11, gold: 11 },
  { id: "courier-pickup-wait-v1-scan", scan: true, found: 11, gold: 11 },
  { id: "courier-pickup-wait-v2", scan: false, found: 11, gold: 11 },
  { id: "employee-delayed-order-v1", scan: false, found: 11, gold: 11 },
  { id: "employee-delayed-order-v1-scan", scan: true, found: 11, gold: 11 },
  { id: "employee-delayed-order-v2", scan: false, found: 10, gold: 10 },
  { id: "employee-duplicate-charge-v1", scan: false, found: 10, gold: 10 },
  { id: "partner-item-substitution-v1", scan: false, found: 10, gold: 10 },
  { id: "partner-packing-sealing-v1", scan: false, found: 10, gold: 10 },
  { id: "partner-packing-sealing-v1-scan", scan: true, found: 10, gold: 10 },
  { id: "partner-packing-sealing-v2", scan: false, found: 11, gold: 11 },
];

export const MEASURED = {
  documents: 12,
  scans: 3,
  rulesGold: 126,
  rulesFound: 126,
  rulesInvented: 0,
  diffCorrect: 33,
  diffTotal: 33,
  source: "eval_dev_real.json · 2026-11-26",
} as const;

export const V2_CHANGE = { kept: 10, changed: 1, removed: 0, total: 11 } as const;

/** Readiness per branch, demo values (see the file comment). */
export type BranchReadiness = { readonly branch: string; readonly percent: number };

export const DEMO_READINESS: readonly BranchReadiness[] = [
  { branch: "مركز العمليات – العليا", percent: 91 },
  { branch: "فرع حي الملقا", percent: 84 },
  { branch: "فرع حي النرجس", percent: 72 },
  { branch: "فرع حي الياسمين", percent: 58 },
];

export const DEMO_CONFIDENT_WRONG: readonly string[] = ["هيا الزهراني", "ماجد الحربي", "ريان الشهري"];
