import { notFound } from "next/navigation";

/**
 * Catch-all for unmatched paths under a language: notFound() renders the translated
 * [lang]/not-found.tsx inside the normal layout (correct lang/dir) with a 404 status.
 * Static and dynamic segments always outrank a catch-all, so no existing route is shadowed.
 */
export default function UnknownPage(): never {
  notFound();
}
