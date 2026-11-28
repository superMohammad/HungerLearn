/**
 * The document page's progress stepper, computed from the pipeline jobs and the version's counts.
 * Pure: no DB, no server-only, so it is unit-tested and safe to import anywhere.
 */

/** The slice of a pipeline job the stepper needs (a subset of repo's PipelineJob). */
export type StageJob = { step: string; status: "running" | "done" | "failed" };

/**
 * The current stage: 0 Read, 1 Procedures, 2 Training, 3 Review, 4 Done.
 * - Read is done once an understand/procedures job finished, or procedures already exist.
 * - Procedures is done once there is at least one procedure.
 * - Training is done once every procedure has a package.
 * - Review is done once nothing is waiting for a decision.
 * `reviewedCount` is the number of items still awaiting review (draft or verified).
 */
export function pipelineStage(jobs: readonly StageJob[], procedureCount: number, packageCount: number, reviewedCount: number): 0 | 1 | 2 | 3 | 4 {
  const readDone = procedureCount > 0 || jobs.some((j) => (j.step === "understand" || j.step === "procedures") && j.status === "done");
  if (!readDone) return 0;
  if (procedureCount === 0) return 1;
  if (packageCount < procedureCount) return 2;
  if (reviewedCount > 0) return 3;
  return 4;
}