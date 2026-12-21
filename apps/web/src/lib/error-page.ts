// Copy for the default site's error boundary (routes/+error.svelte).
// Plain TypeScript so node:test covers every rule. The copy only ever says
// what the client can actually know: for a 404, that the address did not
// match a page on this site — never that a page was deleted or moved, which
// the client cannot know — and for anything else, that the page could not
// be opened, with no invented cause.
//
// This helper deliberately does NOT reuse lib/app/error-page.ts (the app
// build's copy): lib/app/* belongs to the app-only build, and
// scripts/assert-app-build.mjs proves that code stays out of this site's
// artifact. Pulling it in here would blur that boundary, so the small
// duplication is intentional.

export interface ErrorPageCopy {
  title: string;
  message: string;
  /** Label for the way back to the site root. */
  homeLabel: string;
  /** The site root always exists, so this link always works. */
  homePath: string;
}

export const ERROR_HOME_LABEL = "Back to the start";
export const ERROR_HOME_PATH = "/";

const NOT_FOUND_COPY: ErrorPageCopy = {
  title: "No page at this address",
  message:
    "This address did not match a page on this site. Check the address and try again, or head back to the start.",
  homeLabel: ERROR_HOME_LABEL,
  homePath: ERROR_HOME_PATH,
};

const GENERIC_COPY: ErrorPageCopy = {
  title: "Something went wrong",
  message:
    "modula could not open that page. Head back to the start and try again from there.",
  homeLabel: ERROR_HOME_LABEL,
  homePath: ERROR_HOME_PATH,
};

/**
 * Status → the honest copy the error boundary shows. Only a clean 404 gets
 * the not-found copy; every other status — including a missing or malformed
 * one — gets the generic copy, which claims nothing about what failed.
 */
export function errorPageCopy(status: number): ErrorPageCopy {
  return status === 404 ? NOT_FOUND_COPY : GENERIC_COPY;
}
