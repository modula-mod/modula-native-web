# M3 — Module runtime on the web (spec)

Status: **spec + runtime core landed (M3a)** — `packages/module-runtime`
(typed bridge, host, module client) with 12 `node:test` cases. Mounting the
host in the app and the first rendered module (Vault Notes read path) are
M3b. This document is the spec the code implements; where the code and this
document disagree, the code is wrong.

## 1. Goal

A signed-in user can open an installed module in the browser and the module
runs — sandboxed, bridged, and unable to take over the shell. The first
module is Vault Notes (read path), because it is the flagship and already
published. The runtime is the web analogue of the native host: on iOS a
module runs in a WKWebView plus a native bridge; on the web it runs in a
sandboxed iframe plus a `postMessage` bridge.

## 2. Non-goals (M3a)

- Rendering a module in the app (mounting + route) — M3b.
- Installing a module from the web — a later milestone; the home stays
  read-only until then.
- Games — Gubic is M5 and has its own contract (`window.gubic`); the
  module bridge does not carry game traffic.
- Persistence of module storage — the store interface is ready; the shell
  provides an in-memory store first (D-W3 interim default) and a durable
  store when D-W3 is answered.
- Any widening of CSP or trust: per-module-class only, never global.

## 3. The bridge

One versioned envelope over `postMessage`:

```ts
{ version: "modula.bridge/v1", id: string, kind: BridgeKind, payload: object }
```

Kinds and direction (a message travelling the wrong way is dropped):

| kind | direction | meaning |
| --- | --- | --- |
| `hello` | module → host | Module identifies itself: `{ moduleId, version, capabilities }`. |
| `ready` | host → module | Handshake accepted; host info in the payload. |
| `lifecycle` | host → module | `{ state: foreground \| background \| terminated }`. |
| `storage.get` / `storage.set` / `storage.delete` | module → host | Namespaced storage; see §5. |
| `navigation.request` | module → host | Module asks to navigate; the shell decides. |
| `response` | host → module | Answer to a request id: `{ ok, result? }` or `{ ok: false, error }`. |
| `error` | host → module | The hello was rejected, or a request failed without a response. |

Rules:

- **Exact origins only.** The host is built with an allow-list of exact
  origins; `"*"` anywhere is refused at construction. The client accepts
  messages from exactly one host origin. The shell resolves the allowed
  origin from the module's frontend URL (install data) — the runtime never
  guesses it.
- **Validate, then act.** Every inbound message is parsed strictly
  (version, non-empty id, known kind, object payload). Malformed messages
  are dropped and counted; they never produce a side effect.
- **Handshake or nothing.** A module must say hello within the timeout
  (default 5 s) or the session fails. No hello, no bridge. A hello that
  does not identify the expected module is rejected with `BAD_HELLO` and
  the session fails.
- **No silent waits.** Every request carries an id and a timeout; a
  request that is never answered rejects instead of hanging.

## 4. Lifecycle

`idle → waiting-hello → ready → error | terminated`. The host tells the
module its lifecycle state (`foreground` / `background` / `terminated`);
the module applies it and does not answer. Terminating a ready module
sends `terminated` first, then the host stops listening. A failed session
(`error`) never accepts further messages — the shell creates a new host
for a retry.

## 5. Storage

Storage is namespaced **by the host**: the module sends a bare key, the
host prefixes it (`<moduleId>:<key>`) before touching the store. A module
can only ever read, write or delete its own keys — two modules sharing one
store cannot see each other (covered by test). Keys must be non-empty
strings; values are JSON values. The store is an interface the shell
provides; the runtime does not decide where data lives.

## 6. Navigation

A module asks with `navigation.request { target }`. The host validates the
shape (non-empty string; never a `javascript:` or `data:` target) and
emits a `navigation-request` event for the shell. The host never navigates
the top frame itself. The module is told only that its request was
received — what the shell does with it is the shell's decision.

## 7. Trust and CSP

Per-module-class, never a global widening — the same rule the
wasm-adapter programme follows on native. The iframe is sandboxed; the
default is the strictest policy and a module that needs more capability
declares it in its manifest for the shell to decide. Module frontends are
validated against the MPS schema server-side before they reach the
registry: a frontend artifact that does not conform is not importable
(observed 2026-12-05 on the Newsroom 1.0.1 sync — 10 schema errors, sync
refused). The runtime trusts the registry's say-so, not the module.

## 8. Resolving a module's frontend URL (open item for M3b)

The host takes the module's frontend origin and URL as inputs; it does not
invent them. The shell must resolve them from the registry release /
install data for the installed module. The exact endpoint shape was not
verified against the server in M3a (no `installPlan` identifier exists in
`modula-latest` under that name), so M3b verifies it against the live API
and adds the typed method to `packages/api-client` before mounting. Until
then the home's installed list stays read-only — a module with no resolved
frontend is never rendered from a guessed URL.

Verified 2026-12-05 (read-only probes of the live API, release `c7a1203c`):
the public catalogue item for Vault Notes 2.0.2 (`registryReleaseId`
`module-release:digital.modula.vault-notes:2.0.2`, platforms include `web`)
carries **no frontend URL** — no `frontend`, `entry`, `bundle`, `iframe` or
`cdn` field anywhere in the item; the only URLs are release asset URLs
(icon/cover) under `/v1/registry/releases/<id>/assets/<assetId>`. The
public release-detail routes do not exist either
(`GET /v1/registry/releases/<id>` and `.../assets` both 404). So M3b's
resolution step needs an authed endpoint (which needs a test account —
none exists yet) or a server-side answer (server paused while Codex builds
the signing-issuance path); the public catalogue alone cannot resolve a
frontend URL.

## 9. Vault Notes first

Vault Notes is the first module rendered (read path) because it is the
flagship and already published. Its settings and write paths stay out of
M3b until the runtime proves the read path. A module that needs capability
beyond the bridge declares it in its manifest; the shell decides.

## 10. Decisions this spec depends on

- **D-W5 (module hosting model)** — this spec is the proposal:
  sandboxed iframes + `postMessage` bridge, per §3–§7. Confirming D-W5
  confirms this spec; the runtime core is written so the envelope and the
  host survive a D-W5 answer either way.
- **D-W3 (session storage)** — the storage interface is ready for the
  answer; M3a uses an in-memory store. Nothing in the runtime assumes a
  durable store.
