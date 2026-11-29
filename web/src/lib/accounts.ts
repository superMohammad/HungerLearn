import "server-only";
import postgres from "postgres";
import { z } from "zod";
import { sql } from "@/lib/db";
import { ArabicNameSchema, EnglishNameSchema } from "@/lib/names";
import { hashPassword, verifyPassword } from "@/lib/password";
import { BRANCHES, DEVICE_FOR_ROLE, ROLES, type Language } from "@/lib/types";

/** Validation messages are keys of `auth.errors` in the UI dictionaries; the form shows them in the page language. */
export const AUTH_ERROR_KEYS = [
  "emailInvalid", "passwordMissing", "nameEnglish", "nameArabic", "nameLong", "passwordShort", "passwordLong", "roleMissing", "branchMissing", "badCredentials", "emailTaken",
] as const;
export type AuthErrorKey = (typeof AUTH_ERROR_KEYS)[number];

export function isAuthErrorKey(value: string): value is AuthErrorKey {
  return (AUTH_ERROR_KEYS as readonly string[]).includes(value);
}

export const SignInSchema = z.object({
  email: z.string({ error: "emailInvalid" }).trim().toLowerCase().pipe(z.email({ error: "emailInvalid" })),
  password: z.string({ error: "passwordMissing" }).min(1, { error: "passwordMissing" }),
});
export type SignInInput = z.infer<typeof SignInSchema>;

/**
 * Self sign-up creates learner accounts only; admin accounts are provisioned by the platform (pnpm db:seed).
 * The English name is required and primary; the Arabic name is optional (lib/names.ts).
 */
export const SignUpSchema = z.object({
  nameEn: EnglishNameSchema,
  nameAr: ArabicNameSchema,
  email: z.string({ error: "emailInvalid" }).trim().toLowerCase().pipe(z.email({ error: "emailInvalid" })),
  password: z.string({ error: "passwordShort" }).min(8, { error: "passwordShort" }).max(128, { error: "passwordLong" }),
  role: z.enum(ROLES, { error: "roleMissing" }),
  branch: z.enum(BRANCHES, { error: "branchMissing" }),
});
export type SignUpInput = z.infer<typeof SignUpSchema>;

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
    return await createLearnerRows(input, language, passwordHash);
  } catch (error) {
    if (isEmailTakenRace(error)) return null;
    throw error;
  }
}

/** The learner profile and its account rows; the account's display names mirror the learner's (the session reads the learner's). */
async function createLearnerRows(input: SignUpInput, language: Language, passwordHash: string): Promise<string> {
  return sql().begin(async (tx) => {
    const [{ learner_id }] = await tx<{ learner_id: string }[]>`
      INSERT INTO learners (learner_id, name, name_ar, role, branch, language, device)
      VALUES ('HL-' || nextval('learner_number_seq'), ${input.nameEn}, ${input.nameAr}, ${input.role}, ${input.branch}, ${language}, ${DEVICE_FOR_ROLE[input.role]})
      RETURNING learner_id`;
    const [{ account_id }] = await tx<{ account_id: string }[]>`
      INSERT INTO accounts (email, password_hash, display_name, display_name_ar, kind, learner_id)
      VALUES (${input.email}, ${passwordHash}, ${input.nameEn}, ${input.nameAr}, 'learner', ${learner_id})
      RETURNING account_id`;
    return account_id;
  });
}
