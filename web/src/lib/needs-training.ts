/** Pure helpers for the admin "Needs training" list (no I/O). */

/** Rows shown before "Show all (N)": the full list can run to hundreds. */
export const NEEDS_TRAINING_SHOWN = 20;

export type ListFilter = { role: string | null; branch: string | null; learnerId: string | null };

/** The first NEEDS_TRAINING_SHOWN rows, or every row once the admin chose "Show all". */
export function needsTrainingShown<T>(rows: readonly T[], showAll: boolean): T[] {
  return showAll ? [...rows] : rows.slice(0, NEEDS_TRAINING_SHOWN);
}

/** The readiness page with the same filters and ?all=1, so "Show all" keeps the role, branch and learner chosen. */
export function showAllHref(filter: ListFilter): string {
  const query = new URLSearchParams();
  if (filter.role !== null) query.set("role", filter.role);
  if (filter.branch !== null) query.set("branch", filter.branch);
  if (filter.learnerId !== null) query.set("learner", filter.learnerId);
  query.set("all", "1");
  return `/admin/readiness?${query.toString()}`;
}
