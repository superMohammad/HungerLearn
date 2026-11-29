"use server";

import { revalidatePath } from "next/cache";
import { markAllRead } from "@/lib/inbox";
import { requireAccount } from "@/lib/session";

/** "Mark all as read" on /inbox: the signed-in account's own messages only. */
export async function markAllReadAction(): Promise<void> {
  const { accountId } = await requireAccount();
  await markAllRead(accountId);
  // The unread count sits in every header, so every page is stale, not just /inbox.
  revalidatePath("/", "layout");
}
