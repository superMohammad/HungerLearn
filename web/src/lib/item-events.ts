import { z } from "zod";
import { ITEM_EVENT_ACTIONS, ITEM_STATUSES, type ItemEventAction, type ItemStatus } from "@/lib/types";

/** One `item_events` row as stored: the actor, action and status columns are free text. */
export type ItemEventRow = {
  item_id: string;
  actor: string;
  action: string;
  from_status: string | null;
  to_status: string;
  version_id: string;
  note: string;
  created_at: Date;
};

/** A parsed audit-log event: action and statuses are validated enums; the actor stays free text. */
export type ItemEvent = {
  actor: string;
  action: ItemEventAction;
  fromStatus: ItemStatus | null;
  toStatus: ItemStatus;
  versionId: string;
  note: string;
  createdAt: Date;
};

const ItemEventRowSchema = z.object({
  item_id: z.string(),
  actor: z.string(),
  action: z.enum(ITEM_EVENT_ACTIONS),
  from_status: z.enum(ITEM_STATUSES).nullable(),
  to_status: z.enum(ITEM_STATUSES),
  version_id: z.string(),
  note: z.string(),
  created_at: z.date(),
});

/**
 * Parses one `item_events` row at the DB boundary. The columns are free text, so an unexpected action or
 * status throws an error naming the item and the bad value, instead of silently rendering a blank label.
 */
export function parseItemEvent(row: ItemEventRow): ItemEvent {
  const result = ItemEventRowSchema.safeParse(row);
  if (!result.success) {
    const detail = result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
    const values = `action=${JSON.stringify(row.action)}, from_status=${JSON.stringify(row.from_status)}, to_status=${JSON.stringify(row.to_status)}`;
    throw new Error(`invalid item_events row for item ${row.item_id}: ${detail} (${values})`);
  }
  const r = result.data;
  return { actor: r.actor, action: r.action, fromStatus: r.from_status, toStatus: r.to_status, versionId: r.version_id, note: r.note, createdAt: r.created_at };
}