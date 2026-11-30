/** Each account kind's start page (pure), used after sign-in and by the header. */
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
