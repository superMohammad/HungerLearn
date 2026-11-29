/**
 * One-off after the two-thirds pass mark (plan docs/plans/2026-11-29-exam-score.md): learners whose answers already
 * pass a round under the new rule get their badge now, instead of when they next open the procedure.
 * Run: pnpm mastery:recompute. Safe to re-run: rows already mastered are left alone.
 */
import { sql } from "@/lib/db";
import { reconcilePassedMastery } from "@/lib/learning";

const updated = await reconcilePassedMastery();
console.log(JSON.stringify({ event: "mastery.recomputed", updated }));
await sql().end();
