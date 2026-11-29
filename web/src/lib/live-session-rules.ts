/**
 * Live training sessions (W7 part 1), the pure part: join codes, the join rate limit, and the live board.
 * No I/O; live-sessions.ts does the database work.
 */
import type { PersonName } from "@/lib/names";
import type { MasteryState } from "@/lib/types";

/** 31 characters without look-alikes (no 0/O, 1/I/L): easy to read aloud and type on a phone. */
export const JOIN_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const JOIN_CODE_LENGTH = 6;
/** Largest multiple of the alphabet size below 256: bytes at or above it are skipped so every character is equally likely. */
const UNBIASED_LIMIT = Math.floor(256 / JOIN_CODE_ALPHABET.length) * JOIN_CODE_ALPHABET.length;

/** A join code from random bytes, or null when the bytes run out before 6 usable ones (the caller draws more). */
export function joinCodeFrom(bytes: readonly number[]): string | null {
  const chars: string[] = [];
  for (const b of bytes) {
    if (b >= UNBIASED_LIMIT) continue;
    chars.push(JOIN_CODE_ALPHABET[b % JOIN_CODE_ALPHABET.length]);
    if (chars.length === JOIN_CODE_LENGTH) return chars.join("");
  }
  return null;
}

/** A typed code in canonical form (upper case, no spaces or dashes), or null when it can't be a join code. */
export function normalizeJoinCode(input: string): string | null {
  const code = input.toUpperCase().replace(/[\s-]/g, "");
  if (code.length !== JOIN_CODE_LENGTH) return null;
  return [...code].every((ch) => JOIN_CODE_ALPHABET.includes(ch)) ? code : null;
}

export const JOIN_ATTEMPTS_PER_MINUTE = 5;
const JOIN_WINDOW_MS = 60_000;

/** Whether one more join attempt is allowed, given this account's attempt times; returns the history to keep. */
export function allowJoinAttempt(history: readonly number[], now: number): { allowed: boolean; history: number[] } {
  const recent = history.filter((t) => now - t < JOIN_WINDOW_MS);
  if (recent.length >= JOIN_ATTEMPTS_PER_MINUTE) return { allowed: false, history: recent };
  return { allowed: true, history: [...recent, now] };
}

export type BoardInput = {
  procedureKeys: readonly string[];
  members: readonly { learnerId: string; name: PersonName }[];
  mastery: readonly { learnerId: string; procedureKey: string; state: MasteryState }[];
  confidentWrong: readonly { learnerId: string; procedureKey: string; count: number }[];
};
export type BoardCell = { procedureKey: string; state: MasteryState; confidentWrong: number };
export type BoardRow = { learnerId: string; name: PersonName; cells: BoardCell[]; mastered: number };
export type Board = { rows: BoardRow[]; totals: { members: number; cells: number; mastered: number; confidentWrong: number } };

/** The live board: one row per member (sorted by name), one cell per session procedure in session order. */
export function buildBoard(input: BoardInput): Board {
  const key = (learnerId: string, procedureKey: string): string => `${learnerId}\u0000${procedureKey}`;
  const states = new Map(input.mastery.map((m) => [key(m.learnerId, m.procedureKey), m.state]));
  const wrong = new Map(input.confidentWrong.map((w) => [key(w.learnerId, w.procedureKey), w.count]));
  const rows = [...input.members]
    .sort((a, b) => a.name.en.localeCompare(b.name.en) || a.learnerId.localeCompare(b.learnerId))
    .map((m) => {
      const cells = input.procedureKeys.map((p) => ({
        procedureKey: p,
        state: states.get(key(m.learnerId, p)) ?? "not_started",
        confidentWrong: wrong.get(key(m.learnerId, p)) ?? 0,
      }));
      return { learnerId: m.learnerId, name: m.name, cells, mastered: cells.filter((c) => c.state === "mastered").length };
    });
  return {
    rows,
    totals: {
      members: rows.length,
      cells: rows.length * input.procedureKeys.length,
      mastered: rows.reduce((n, r) => n + r.mastered, 0),
      confidentWrong: rows.reduce((n, r) => n + r.cells.reduce((m, c) => m + c.confidentWrong, 0), 0),
    },
  };
}
