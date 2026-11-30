import "server-only";
import postgres from "postgres";
import { z } from "zod";
import { sql } from "@/lib/db";
import { lockLinkInvite, useInvite } from "@/lib/groups";
import { ArabicNameSchema, EnglishNameSchema } from "@/lib/names";
import { hashPassword, verifyPassword } from "@/lib/password";
import { BRANCHES, DEVICE_FOR_ROLE, ROLES, type Language, type Role } from "@/lib/types";

/** Validation messages are keys of `auth.errors` in the UI dictionaries; the form shows them in the page language. */
export const AUTH_ERROR_KEYS = [
  "emailInvalid", "passwordMissing", "nameEnglish", "nameArabic", "nameLong", "passwordShort", "passwordLong", "roleMissing", "branchMissing", "badCredentials", "emailTaken", "inviteClosed",
] as const;
export type AuthErrorKey = (typeof AUTH_ERROR_KEYS)[number];

export function isAuthErrorKey(value: string): value is AuthErrorKey {
  return (AUTH_ERROR_KEYS as readonly string[]).includes(value);
}

/** A form's validation issues as `auth.errors` keys per field; an issue without a dictionary key is a bug. */
export function authFieldErrors(error: z.ZodError): Partial<Record<string, AuthErrorKey>> {
  return Object.fromEntries(
    error.issues.map((i) => {
      if (!isAuthErrorKey(i.message)) throw new Error(`Validation issue without a dictionary key: ${JSON.stringify(i)}`);
      return [String(i.path[0]), i.message];
    }),
  );
}

export const SignInSchema = z.object({
  email: z.string({ error: "emailInvalid" }).trim().toLowerCase().pipe(z.email({ error: "emailInvalid" })),
  password: z.string({ error: "passwordMissing" }).min(1, { error: "passwordMissing" }),
});
export type SignInInput = z.infer<typeof SignInSchema>;

/** Names, email and password of a new account. The English name is required and primary; the Arabic name is optional (lib/names.ts). */
const PersonFields = {
  nameEn: EnglishNameSchema,
  nameAr: ArabicNameSchema,
  email: z.string({ error: "emailInvalid" }).trim().toLowerCase().pipe(z.email({ error: "emailInvalid" })),
  password: z.string({ error: "passwordShort" }).min(8, { error: "passwordShort" }).max(128, { error: "passwordLong" }),
};

/**
 * Sign-up without an invite: the person picks their role and branch. Sign-up only ever creates learner accounts;
 * the admin account is provisioned by the platform (pnpm db:seed) and supervisors by the admin.
 */
export const SignUpSchema = z.object({ ...PersonFields, role: z.enum(ROLES, { error: "roleMissing" }), branch: z.enum(BRANCHES, { error: "branchMissing" }) });
export type SignUpInput = z.infer<typeof SignUpSchema>;

/** Sign-up with an invite: no role or branch; both come from the invite row on the server. */
export const InviteSignUpSchema = z.object(PersonFields);
export type InviteSignUpInput = z.infer<typeof InviteSignUpSchema>;

/** A supervisor account the admin creates (names, email, first password). */
export const SupervisorSchema = z.object(PersonFields);
export type SupervisorInput = z.infer<typeof SupervisorSchema>;

/** Returns the account id when the credentials match, null otherwise (no hint which part was wrong). */
export async function checkCredentials(input: SignInInput): Promise<string | null> {
  const rows = await sql()<{ account_id: string; password_hash: string }[]>`
    SELECT account_id, password_hash FROM accounts WHERE email = ${input.email}`;
  if (rows.length === 0) return null;
  return (await verifyPassword(input.password, rows[0].password_hash)) ? rows[0].account_id : null;
}

export async function emailTaken(email: string): Promise<boolean> {
  const rows = await sql()`SELECT 1 FROM accounts WHERE email = ${email}`;
  return rows.length > 0;
}

/** Postgres unique_violation on the accounts email key: two sign-ups raced for the same email. */
function isEmailTakenRace(error: unknown): boolean {
  return error instanceof postgres.PostgresError && error.code === "23505" && error.constraint_name === "accounts_email_key";
}

/**
 * Creates the learner profile (in the language they signed up in) and its account in one transaction.
 * Returns the account id, or null when another sign-up took the email between the check and the insert.
 */
export async function createLearnerAccount(input: SignUpInput, language: Language): Promise<string | null> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await sql().begin(async (tx) => (await insertLearnerRows(tx, input, { role: input.role, branch: input.branch }, language, passwordHash)).accountId);
  } catch (error) {
    if (isEmailTakenRace(error)) return null;
    throw error;
  }
}

export type InvitedSignUpOutcome = { kind: "created"; accountId: string } | { kind: "email_taken" } | { kind: "invite_closed" };

/**
 * Sign-up through a link invite, in one transaction: the invite row is locked, must be open (unexpired, not used up),
 * gives the role and branch, counts the use and puts the new learner in its group. Nothing from the form decides the
 * role, branch or group. "invite_closed" also covers an unknown token.
 */
export async function createInvitedLearnerAccount(input: InviteSignUpInput, token: string, language: Language, now: Date): Promise<InvitedSignUpOutcome> {
  const passwordHash = await hashPassword(input.password);
  try {
    return await sql().begin(async (tx): Promise<InvitedSignUpOutcome> => {
      const invite = await lockLinkInvite(tx, token, now);
      if (invite === null || invite.status !== "open") return { kind: "invite_closed" };
      const created = await insertLearnerRows(tx, input, { role: invite.role, branch: invite.branch }, language, passwordHash);
      await useInvite(tx, invite, created.learnerId);
      return { kind: "created", accountId: created.accountId };
    });
  } catch (error) {
    if (isEmailTakenRace(error)) return { kind: "email_taken" };
    throw error;
  }
}

/** A supervisor account (admin only). Returns its id, or null when another account took the email meanwhile. */
export async function createSupervisorAccount(input: SupervisorInput): Promise<string | null> {
  const passwordHash = await hashPassword(input.password);
  try {
    const [row] = await sql()<{ account_id: string }[]>`
      INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
      VALUES (${input.email}, ${passwordHash}, ${input.nameEn}, ${input.nameAr}, 'supervisor', NULL)
      RETURNING account_id`;
    return row.account_id;
  } catch (error) {
    if (isEmailTakenRace(error)) return null;
    throw error;
  }
}

type Tx = postgres.TransactionSql<Record<string, never>>;

/** The learner profile and its account rows; the account's display names mirror the learner's (the session reads the learner's). */
async function insertLearnerRows(tx: Tx, person: InviteSignUpInput, placement: { role: Role; branch: string }, language: Language, passwordHash: string): Promise<{ learnerId: string; accountId: string }> {
  const [{ learner_id }] = await tx<{ learner_id: string }[]>`
    INSERT INTO learners (learner_id, name, name_ar, role, branch, language, device)
    VALUES ('HL-' || nextval('learner_number_seq'), ${person.nameEn}, ${person.nameAr}, ${placement.role}, ${placement.branch}, ${language}, ${DEVICE_FOR_ROLE[placement.role]})
    RETURNING learner_id`;
  const [{ account_id }] = await tx<{ account_id: string }[]>`
    INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
    VALUES (${person.email}, ${passwordHash}, ${person.nameEn}, ${person.nameAr}, 'learner', ${learner_id})
    RETURNING account_id`;
  return { learnerId: learner_id, accountId: account_id };
}
