/**
 * Response headers for everything served under a share token (/s/<token> and its video): never cached by a
 * shared cache, never indexed, and the token-bearing URL is never sent on as a Referer.
 */
export const SHARE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};
