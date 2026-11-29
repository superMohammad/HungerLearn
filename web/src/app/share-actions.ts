"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseShareDays } from "@/lib/share-link-rules";
import { createShareLink, revokeShareLink } from "@/lib/share-links";
import { requireAdmin } from "@/lib/session";

/** Expected failures of the share form, as keys of `share.errors` in the UI dictionaries. */
export type ShareErrorKey = "fields" | "notPublished";
/** `path` is `/s/<token>`, returned once right after creation; the database keeps only the token's hash. */
export type ShareFormState = { error: ShareErrorKey | null; path: string | null };

const ItemIdSchema = z.string().uuid();

/** Admin: creates a link to one published lesson for 1, 7 or 30 days. */
export async function createShareLinkAction(_previous: ShareFormState, formData: FormData): Promise<ShareFormState> {
  const { actor } = await requireAdmin();
  const itemId = ItemIdSchema.safeParse(formData.get("itemId"));
  const rawDays = formData.get("days");
  const days = typeof rawDays === "string" ? parseShareDays(rawDays) : null;
  if (!itemId.success || days === null) return { error: "fields", path: null };
  const created = await createShareLink({ itemId: itemId.data, days, createdBy: actor });
  if (created === null) return { error: "notPublished", path: null };
  revalidatePath("/admin/share");
  return { error: null, path: `/s/${created.token}` };
}

/** Admin: revokes a link at once; revoking twice changes nothing. */
export async function revokeShareLinkAction(tokenHash: string): Promise<void> {
  const { actor } = await requireAdmin();
  await revokeShareLink(tokenHash, actor);
  revalidatePath("/admin/share");
}
