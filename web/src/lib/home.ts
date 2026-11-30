/** Each account kind's start page (pure), used after sign-in and by the header. */
export type AccountKind = "admin" | "supervisor" | "learner";

export function homeFor(kind: AccountKind): "/admin" | "/supervisor" | "/learn" {
  if (kind === "admin") return "/admin";
  if (kind === "supervisor") return "/supervisor";
  return "/learn";
}
