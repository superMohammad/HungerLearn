import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { cache } from "react";
import { sql } from "@/lib/db";
import type { PersonName } from "@/lib/names";

/**
 * Email + password sign-in with server-side sessions (stands in for Supabase Auth in this local MVP).
 * The cookie holds a random token; the database stores only its SHA-256. Every server action re-checks it.
 */
export type Session =
  | { kind: "admin"; accountId: string; actor: string; displayName: PersonName }
  | { kind: "supervisor"; accountId: string; displayName: PersonName }
  | { kind: "learner"; accountId: string; learnerId: string; displayName: PersonName };

const COOKIE = "hl_session";
const SESSION_DAYS = 30;

function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Per-request lookup (React.cache dedupes the header, guards and actions in one render). */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (token === undefined || token === "") return null;
  const rows = await sql()<{ account_id: string; email: string; display_name: string; display_name_ar: string | null; kind: "admin" | "supervisor" | "learner"; learner_id: string | null }[]>`
    SELECT a.account_id, a.email, a.kind, a.learner_id,
           -- A learner's name lives on the learner profile; an admin's or supervisor's on the account.
           CASE WHEN a.kind = 'learner' THEN l.name ELSE a.display_name END AS display_name,
           CASE WHEN a.kind = 'learner' THEN l.name_ar ELSE a.display_name_ar END AS display_name_ar
    FROM sessions s JOIN accounts a ON a.account_id = s.account_id
    LEFT JOIN learners l ON l.learner_id = a.learner_id
    WHERE s.token_hash = ${tokenHash(token)} AND s.expires_at > now()`;
  if (rows.length === 0) return null;
  const a = rows[0];
  if (a.kind === "admin") return { kind: "admin", accountId: a.account_id, actor: `admin:${a.email}`, displayName: { en: a.display_name, ar: a.display_name_ar } };
  if (a.kind === "supervisor") return { kind: "supervisor", accountId: a.account_id, displayName: { en: a.display_name, ar: a.display_name_ar } };
  if (a.learner_id === null) throw new Error(`Learner account ${a.account_id} has no learner_id`);
  return { kind: "learner", accountId: a.account_id, learnerId: a.learner_id, displayName: { en: a.display_name, ar: a.display_name_ar } };
});

export async function startSession(accountId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await sql()`INSERT INTO sessions (token_hash, account_id, expires_at) VALUES (${tokenHash(token)}, ${accountId}, ${expires})`;
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires,
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token !== undefined && token !== "") await sql()`DELETE FROM sessions WHERE token_hash = ${tokenHash(token)}`;
  jar.delete(COOKIE);
}

export async function requireAdmin(): Promise<{ actor: string }> {
  const session = await getSession();
  if (session === null || session.kind !== "admin") throw new Error("Forbidden: admin account required");
  return { actor: session.actor };
}

/** A supervisor account: every group, member and invite query filters by this account id. */
export async function requireSupervisor(): Promise<{ supervisorAccountId: string }> {
  const session = await getSession();
  if (session === null || session.kind !== "supervisor") throw new Error("Forbidden: supervisor account required");
  return { supervisorAccountId: session.accountId };
}

/** Any signed-in account (admin, supervisor or learner): for what every account has, such as its own inbox. */
export async function requireAccount(): Promise<{ accountId: string }> {
  const session = await getSession();
  if (session === null) throw new Error("Forbidden: sign in required");
  return { accountId: session.accountId };
}

export async function requireLearner(): Promise<{ learnerId: string }> {
  const session = await getSession();
  if (session === null || session.kind !== "learner") throw new Error("Forbidden: learner account required");
  return { learnerId: session.learnerId };
}
