// Copy for the app-level error boundary (routes-app/+error.svelte).
// Plain TypeScript so node:test covers every rule. The copy only ever says
// what the client can actually know: for a 404, that the address did not
// match a page in the app — never that a page was deleted or moved, which
// the client cannot know — and for anything else, that the page could not
// be opened, with no invented cause.

export interface ErrorPageCopy {
  title: string;
  message: string;
  /** Label for the way back to the app root. */
  homeLabel: string;
  /** The app root always exists, so this link always works. */
  homePath: string;
}

export const ERROR_HOME_LABEL = "Back to the start";
export const ERROR_HOME_PATH = "/";

const NOT_FOUND_COPY: ErrorPageCopy = {
  title: "No page at this address",
  message:
    "This address did not match a page in the modula app. Check the address and try again, or head back to the start.",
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
