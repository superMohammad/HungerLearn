/** Pages whose URL carries a secret token: a shared lesson (/s/<token>) and an invite sign-up (/signup?invite=<token>). */
export function carriesToken(pathname: string, search: URLSearchParams): boolean {
  return pathname.startsWith("/s/") || (pathname === "/signup" && search.has("invite"));
}

/**
 * Response headers for everything served under a token (/s/<token> and its video, /signup?invite=<token>): never
 * cached by a shared cache, never indexed, and the token-bearing URL is never sent on as a Referer.
 */
export const SHARE_HEADERS: Readonly<Record<string, string>> = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex, nofollow",
};
