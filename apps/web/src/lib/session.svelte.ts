// Svelte-facing session store: a thin runes wrapper around the plain-TS
// SessionManager (./session-manager.ts), which node:test covers. The
// singleton is the web shell's session; components read `session.snapshot`.
import { createApiClient, GREENFIELD_API_ORIGIN } from "../../../../packages/api-client/src/client";
import { memoryTokenStorage, SessionManager, type SessionSnapshot } from "./session-manager";

const manager = new SessionManager(
  createApiClient(GREENFIELD_API_ORIGIN),
  // D-W3 interim: in-memory only. No token ever touches localStorage,
  // sessionStorage, or a cookie in M1. See session-manager.ts.
  memoryTokenStorage(),
);

class SessionStore {
  snapshot = $state<SessionSnapshot>(manager.snapshot);

  constructor() {
    manager.subscribe((next) => {
      this.snapshot = next;
    });
  }

  get status() {
    return this.snapshot.status;
  }

  get account() {
    return this.snapshot.account;
  }

  get error() {
    return this.snapshot.error;
  }

  get busy() {
    return this.snapshot.busy;
  }

  rateLimitWait(): number {
    return manager.rateLimitWait();
  }

  restore(): Promise<void> {
    return manager.restore();
  }

  signIn(email: string, password: string): Promise<boolean> {
    return manager.signIn(email, password);
  }

  signOut(): Promise<void> {
    return manager.signOut();
  }

  requestPasswordReset(email: string): Promise<boolean> {
    return manager.requestPasswordReset(email);
  }

  authedFetch(path: string, init?: { method?: string; body?: string }): Promise<unknown> {
    return manager.authedFetch(path, init);
  }

  authedJson<T>(path: string): Promise<T> {
    return manager.authedJson<T>(path);
  }

  /** Authenticated media as a Blob; API-origin only, token never exposed. */
  authedBlob(url: string): Promise<Blob> {
    return manager.authedBlob(url);
  }
}

export const session = new SessionStore();
