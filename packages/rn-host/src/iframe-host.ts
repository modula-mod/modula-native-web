// Mounting one contribution surface in a sandboxed iframe.
//
// Isolation is the origin, not the sandbox attribute alone. The host
// refuses a contribution URL on the shell's own origin, because
// allow-scripts + allow-same-origin on the embedder's origin would let the
// frame remove its own sandbox. On a distinct origin that pair is the
// ordinary arrangement: the frame runs its scripts, keeps its own (empty,
// cookieless) origin, and can reach nothing of the shell's — no DOM, no
// storage, no token. Everything else stays denied: no top navigation, no
// popups, no forms, no downloads, no modals, no pointer lock, and an empty
// Permissions Policy (`allow=""`).
//
// Production needs one origin per contribution (ideally per release),
// served cookieless with the CSP below as a header — frame-ancestors only
// works as a header. In development a second localhost port is a genuinely
// distinct origin, so the same boundary is exercised; a same-origin path
// is not isolation and this code will not mount it.

import { LIMITS, errorWire } from "./contract";
import type { BridgeSession, SettingsStorage } from "./bridge";

export const SANDBOX = "allow-scripts allow-same-origin";
export const CONTEXT_MESSAGE = "modula.host.context";

/** Production CSP for a contribution document, sent as a header by
 *  whatever serves the contribution origin. connect-src 'none' is the
 *  point: the bridge is the only way out. style-src keeps 'unsafe-inline'
 *  because React Native Web injects its stylesheet; scripts get no such
 *  allowance. */
export function contributionContentSecurityPolicy(shellOrigin: string): string {
  // The origin is interpolated into a response header, so it must be one
  // canonical trustworthy origin and nothing else: a wildcard, a second
  // source, a path, credentials, or an injected directive would widen
  // frame-ancestors beyond the one shell that may embed this surface.
  // Https, or http only on loopback for development, exactly as
  // validateContributionUrl requires of the contribution itself.
  let shell: URL;
  try {
    shell = new URL(shellOrigin);
  } catch {
    throw new Error("Shell origin must be one valid origin");
  }
  if (
    !canonicalHostname(shell.hostname) ||
    shell.username ||
    shell.password ||
    shell.pathname !== "/" ||
    shell.search ||
    shell.hash ||
    (shell.protocol !== "https:" && !(shell.protocol === "http:" && isLoopback(shell.hostname)))
  ) {
    throw new Error("Shell origin must be one https origin (http only on loopback, for development)");
  }
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'none'",
    "worker-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${shell.origin}`,
  ].join("; ");
}

/** URL parsing alone is not enough: it accepts an asterisk or a quote in
 *  a hostname, and an asterisk in a CSP host-source is a wildcard
 *  matching many hosts, not one shell or one contribution. The canonical
 *  hostname must be host characters (punycode included) or a bracketed
 *  IP literal. */
function canonicalHostname(hostname: string): boolean {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/i.test(hostname) || /^\[[0-9a-f:.]+\]$/i.test(hostname);
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/** Fail closed on anything that is not a distinct, trustworthy origin. */
export function validateContributionUrl(raw: string, shellOrigin: string): URL {
  const url = new URL(raw);
  if (!canonicalHostname(url.hostname)) {
    throw new Error("Contribution URL must name one host");
  }
  if (url.username || url.password) throw new Error("Contribution URL must not carry credentials");
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) {
    throw new Error("Contribution URL must be https (http only on loopback, for development)");
  }
  if (url.origin === new URL(shellOrigin).origin) {
    throw new Error("Contribution must be served from a different origin than the shell");
  }
  return url;
}

export function localSettingsStorage(): SettingsStorage {
  return {
    read: (key) => localStorage.getItem(key),
    write: (key, value) => localStorage.setItem(key, value),
    remove: (key) => localStorage.removeItem(key),
  };
}

/** share.host for the browser: the shell's own share sheet, text alone.
 *  navigator.share does not exist on much of the desktop web and needs a
 *  user gesture where it does, so absence and refusal answer false —
 *  never a clipboard write or a copied-link pretend. A person cancelling
 *  the sheet (AbortError) still had it presented, which is what the
 *  bridge asks. Injectable for tests. */
export function webShareHandler(
  share: ((data: { text: string }) => Promise<void>) | undefined =
    typeof navigator !== "undefined" && typeof navigator.share === "function"
      ? (data) => navigator.share(data)
      : undefined,
): (text: string) => Promise<boolean> {
  return async (text) => {
    if (!share) return false;
    try {
      await share({ text });
      return true;
    } catch (error) {
      // A DOMException is not an Error in every browser; the name is the
      // fact. It is read guarded: a throwing name getter, or a revoked
      // proxy, from untyped shell code confirms no sheet was presented,
      // so it answers the same false an ordinary refusal does instead
      // of escaping as a raw throw, its text included.
      try {
        return (
          typeof error === "object" &&
          error !== null &&
          (error as { name?: unknown }).name === "AbortError"
        );
      } catch {
        return false;
      }
    }
  };
}

export interface MountOptions {
  url: string;
  session: BridgeSession;
  title: string;
  /** The surface never said diagnostics.ready inside the watchdog. */
  onWatchdog?: () => void;
  readyWatchdogMs?: number;
}

export interface MountedSurface {
  iframe: HTMLIFrameElement;
  /** Revoke first, then remove: no reply is delivered to a dead surface. */
  teardown: () => void;
}

export function mountContribution(container: HTMLElement, options: MountOptions): MountedSurface {
  const url = validateContributionUrl(options.url, location.origin);
  // The title is the frame's accessible name, read once here: an empty
  // or whitespace-only string would mount an unnamed surface, and a
  // missing title from untyped shell code would be coerced by the DOM
  // into literal text no person chose. Refuse before any element,
  // listener or watchdog exists. A real title is used as supplied --
  // no format or length is invented for it.
  const title: unknown = options.title;
  if (typeof title !== "string" || title.trim() === "") {
    throw new Error("Contribution surface title must name the surface");
  }
  // setTimeout does not honour every number the type allows: NaN, a
  // negative or infinite duration, and anything past the 32-bit timer
  // maximum all fire almost immediately instead of after the duration
  // the shell asked for, revoking a live surface before it could say
  // ready. Refuse those, and a non-number from untyped shell code,
  // before any element, listener or watchdog exists. An omitted
  // watchdog still takes the contract default; no shorter bound is
  // invented for a real duration.
  const readyWatchdogMs: unknown = options.readyWatchdogMs;
  let watchdogMs: number = LIMITS.readyWatchdogMs;
  if (readyWatchdogMs !== undefined) {
    if (
      typeof readyWatchdogMs !== "number" ||
      !Number.isFinite(readyWatchdogMs) ||
      readyWatchdogMs < 0 ||
      readyWatchdogMs > 2_147_483_647
    ) {
      throw new Error("Contribution ready watchdog must be a timer duration");
    }
    watchdogMs = readyWatchdogMs;
  }
  // Captured at mount, never re-read from the caller's object: the URL
  // and title are consumed here, but the message, load, watchdog and
  // teardown paths run later, so mutating options afterwards must not
  // hand this frame a replacement session's token context, dispatch its
  // requests to that session, or revoke the replacement instead of the
  // mounted surface -- exactly as BridgeSession and the shell backend
  // snapshot what they were built with. The watchdog callback keeps the
  // this a method call gave it, binding through Function.prototype.bind
  // so a custom own bind cannot replace it. Their own state stays live.
  const session = options.session;
  const watchdogHandler = options.onWatchdog;
  const onWatchdog = watchdogHandler
    ? (Function.prototype.bind.call(watchdogHandler, options) as () => void)
    : undefined;
  const iframe = document.createElement("iframe");
  iframe.title = title;
  iframe.setAttribute("sandbox", SANDBOX);
  iframe.setAttribute("allow", "");
  iframe.referrerPolicy = "no-referrer";
  iframe.style.cssText = "border:0;width:100%;height:100%;display:block";

  let torn = false;
  const onMessage = (event: MessageEvent) => {
    // Exact origin, exact window, one transferred port, one wire string.
    // A different window is not this mount's message at all: it may be
    // another mounted surface whose listener has yet to run for this
    // same event, so its ports are left untouched. Once the window is
    // this frame, every rejection path closes every port the message
    // transferred before dropping it.
    if (!iframe.contentWindow || event.source !== iframe.contentWindow) return;
    if (
      torn ||
      event.origin !== url.origin ||
      event.ports.length !== 1 ||
      typeof event.data !== "string"
    ) {
      for (const port of event.ports) port.close();
      return;
    }
    const port = event.ports[0];
    if (!port) return;
    void session
      .handle(event.data)
      .then((wire) => {
        if (!torn) port.postMessage(wire);
      })
      .catch(() => {
        // handle answers executor failures itself; this is the last line
        // so no rejection can leave the request unanswered.
        if (!torn) port.postMessage(errorWire("BACKEND_REQUEST_FAILED"));
      })
      .finally(() => port.close());
  };
  window.addEventListener("message", onMessage);

  iframe.addEventListener("load", () => {
    // The context (and its surface token) goes only to this frame, only
    // at the contribution's exact origin, and only while the surface is
    // live: a load after revocation, an account change, idle expiry,
    // the ready watchdog or teardown is a dead surface, and it is
    // handed no token again. The check does not renew the idle clock.
    // A reload of a live surface still gets its context.
    if (torn || !session.isLive()) return;
    iframe.contentWindow?.postMessage(
      { type: CONTEXT_MESSAGE, context: session.context() },
      url.origin,
    );
  });

  const watchdog = setTimeout(() => {
    // Only a live surface can fail to say ready: one already revoked,
    // account-switched or idle-expired is dead, and reporting it here
    // would present a surface the shell itself ended as a load failure.
    if (!torn && !session.ready && session.isLive()) {
      session.revoke();
      onWatchdog?.();
    }
  }, watchdogMs);

  try {
    iframe.src = url.href;
    container.appendChild(iframe);
  } catch (error) {
    // A mount that never happened leaves nothing behind: without this
    // the watchdog would revoke the unmounted session and report it
    // unready, and the message listener would stay on the window. The
    // session itself is untouched, so the caller can mount it properly,
    // and the original error still reaches them.
    torn = true;
    clearTimeout(watchdog);
    window.removeEventListener("message", onMessage);
    throw error;
  }

  return {
    iframe,
    teardown: () => {
      if (torn) return;
      torn = true;
      clearTimeout(watchdog);
      session.revoke();
      window.removeEventListener("message", onMessage);
      iframe.remove();
    },
  };
}
