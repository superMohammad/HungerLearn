/**
 * Pure rules for lesson share links (W7 part 2): token shape, its stored hash, and the allowed lifetimes.
 * The token is 32 random bytes in base64url (43 characters); only its SHA-256 is stored (migration 008).
 */
import { createHash } from "node:crypto";

/** Lifetimes an admin can pick, in days. The CHECK in migration 008 caps any link at 30 days. */
export const SHARE_DAYS = [1, 7, 30] as const;
export type ShareDays = (typeof SHARE_DAYS)[number];
export const DEFAULT_SHARE_DAYS: ShareDays = 7;

const TOKEN_BYTES = 32;
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** A share token from 32 random bytes (the caller passes crypto.randomBytes(32)). */
export function shareTokenFrom(bytes: Uint8Array): string {
  if (bytes.length !== TOKEN_BYTES) throw new Error(`A share token needs ${TOKEN_BYTES} random bytes, got ${bytes.length}`);
  return Buffer.from(bytes).toString("base64url");
}

/** True when the text could be a share token; anything else is refused before any database lookup. */
export function isShareTokenShape(token: string): boolean {
  return TOKEN_SHAPE.test(token);
}

/** The stored form of a token (lower-case hex SHA-256). */
export function shareTokenHash(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A form's lifetime choice as one of SHARE_DAYS, or null when it is anything else. */
export function parseShareDays(raw: string): ShareDays | null {
  return SHARE_DAYS.find((d) => String(d) === raw) ?? null;
}

/** The first characters of a hash, safe to show and log in place of the token. */
export function hashPrefix(tokenHash: string): string {
  return tokenHash.slice(0, 8);
}
