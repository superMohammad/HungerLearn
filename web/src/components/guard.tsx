import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";

/** Page-level guards: visitors without the right account go to the sign-in page. */
export async function ensureAdmin(): Promise<void> {
  const session = await getSession();
  if (session === null || session.kind !== "admin") redirect("/signin");
}

/** Returns the supervisor's account id, which every supervisor page filters by. */
export async function ensureSupervisor(): Promise<string> {
  const session = await getSession();
  if (session === null || session.kind !== "supervisor") redirect("/signin");
  return session.accountId;
}

export async function ensureLearner(): Promise<string> {
  const session = await getSession();
  if (session === null || session.kind !== "learner") redirect("/signin");
  return session.learnerId;
}
