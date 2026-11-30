/** Pure invite rules (no I/O), shared by groups.ts, the sign-up page and the unit tests. */
import { z } from "zod";

export const INVITE_MAX_USES = 200;
export const INVITE_MAX_DAYS = 30;

/** What an invite allows right now: only "open" lets someone join. */
export type InviteStatus = "open" | "expired" | "used_up";

export function inviteStatus(invite: { uses: number; maxUses: number; expiresAt: Date }, now: Date): InviteStatus {
  if (invite.expiresAt.getTime() <= now.getTime()) return "expired";
  if (invite.uses >= invite.maxUses) return "used_up";
  return "open";
}

/** The supervisor's link-invite form; messages are keys of `supervisor.errors`. */
export const LinkInviteSchema = z.object({
  maxUses: z.coerce.number({ error: "maxUses" }).int({ error: "maxUses" }).min(1, { error: "maxUses" }).max(INVITE_MAX_USES, { error: "maxUses" }),
  days: z.coerce.number({ error: "days" }).int({ error: "days" }).min(1, { error: "days" }).max(INVITE_MAX_DAYS, { error: "days" }),
});
export type LinkInviteInput = z.infer<typeof LinkInviteSchema>;

/** When an invite made at `now` for `days` days stops working. */
export function inviteExpiry(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}
