/** Pure rules per account kind: its start page (after sign-in, the header) and what it may stream. */
import type { Session } from "@/lib/session";

export type AccountKind = Session["kind"];

export function homeFor(kind: AccountKind): "/admin" | "/supervisor" | "/learn" {
  if (kind === "admin") return "/admin";
  if (kind === "supervisor") return "/supervisor";
  return "/learn";
}

/** Lesson media before publication is for the admin's review only; every other account streams published lessons. */
export function mayStreamItem(kind: AccountKind, itemPublished: boolean): boolean {
  return itemPublished || kind === "admin";
}
