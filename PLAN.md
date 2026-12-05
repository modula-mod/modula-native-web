# Modula Native Web — Plan

Status: scaffold (M0) landed 2026-12-04. This plan is the map, not the
build. Everything marked **decided** is already true; everything marked
**proposed** is a recommendation awaiting Andrei's call.

## 1. What the web client is

Modula in the browser. The same platform, the same doctrine, a different
shell host:

- The **shell** is the browser tab. It owns the platform: navigation,
  accounts, the module list, the composer, the Moliboo.
- **Modules** are hosted applications. On iOS they run in WKWebViews; on
  the web they run in sandboxed iframes with a `postMessage` bridge — the
  web analogue of the native host (see §4).
- The **Greenfield backend owns product truth**. The web client talks to
  the same API as the native app — `https://api.modula.digital`
  (production, verified live 2026-12-04: migration
  `139_composer_panel_contributions`, all components operational; the M1
  agent probed `/v1/status`, `/v1/version`, `/v1/accounts/me` (401
  without a token) and `POST /v1/sessions` with bogus credentials (401
  `INVALID_CREDENTIALS`, exact envelope) before coding the client).
  It never invents product state locally.
- The web app is served from **`app.modula.digital`** (D-W2: hostname
  decided by Andrei 2026-12-04). The landing page is a separate site on
  `modula.digital` (separate repo, separate agent) — the web app never
  targets `modula.digital`. The hosting platform is still open.
- A module may request platform behaviour. A module may never silently
  take ownership of the platform application.

### Relationship to the other clients

- `modula-native` — the iOS client (SwiftUI first, React Native modules).
  iOS-first and still canonical for the native experience. Its README
  states plainly that "Android, web, and N2 shell work are outside this
  phase" (N1 is frozen) — this repo is the web track starting outside N1,
  not a fork of the native app.
- `modula-native-android` — the Android client (Jetpack Compose track),
  started in parallel with this repo.
- The three clients share one backend, one module standard (MPS 1.0),
  one registry, and one doctrine. They do not share UI code: the web
  client is Svelte (see §2), the iOS client is React Native, the
  Android client is Jetpack Compose. TypeScript is the shared language.
  Parity is a milestone goal, not a day-one requirement.

### What the web client talks to (Greenfield API)

- **Auth** — Modula accounts are handle-based (e.g. `@modula.digital`,
  `@muse`). Sessions are a 15-minute access token plus a 30-day refresh
  token, single-use with rotation. The web client must implement refresh
  exactly like the native app; where the tokens live in the browser is an
  open decision (D-W3) — there is no keychain in a browser.
- **Modules** — the MPS 1.0 registry: signed releases, manifests,
  install plans. The web shell fetches manifests and install plans from
  the API and hosts the module frontends.
- **Feeds** — the feed/product surface the native home renders.
- **Gubic** — games are HTML5 / Phaser / PlayCanvas packages; the
  browser is their natural runtime. The production catalogue is currently
  empty (verified 2026-12-04: no game has ever reached a user); Moliboo
  Hop is merged server-side, Orbit Arena 3D is in review. The web player
  is milestone M4, not M1.
- **Moliboos** — personal agents. The web shell must host Moliboo UI;
  the model side (Nodus) is Mac-only today, so the web Moliboo talks to
  the server intelligence routes until that changes (open, M5).
- **Signing** — releases are signed Ed25519 via the online Vault Transit
  key through a ceremony; the server never signs. The web client verifies
  like the native app does. It never signs anything itself.

## 2. Stack — decided: Svelte (Andrei 2026-12-04)

**Decided:** Svelte. D-W1 is DECIDED (Andrei, 2026-12-04, in reply to
the web scaffold). SvelteKit is CONFIRMED in M1 (2026-12-04): the app is
SvelteKit 2 with `@sveltejs/adapter-static` — a static build, because the
Greenfield API is the backend and the client needs no server. Svelte 5
runes throughout.

Superseded proposal (kept for context): TypeScript + React, built
with Vite, was proposed because the org's stack is already
TypeScript + React — `modula-native` is TypeScript 6.0.3, React 19,
npm workspaces, Node `>=22.13.0 <23` — so the web client would have
kept the same language and component model, and Vite (not a server
framework, since the Greenfield API is the backend) would have served
a static build with client-side routing. The scaffold already pins
the same toolchain versions as `modula-native` (typescript 6.0.3,
tsx 4.20.6, @types/node 22.18.6) so the two repos stay in step on
tooling even though the UI framework differs.

Alternatives considered and set aside (reopen if Andrei disagrees):

- **Next.js** — adds a server framework the project does not need; the
  API already exists. Only worth it if server rendering or an API route
  layer becomes a requirement.
- **Plain TypeScript, no React** — loses the shared component model
  with React Native for no gain at this size.

## 3. What the repo will contain

```
apps/web/            the browser shell app (SvelteKit: routing, screens,
                     session store; entry is the SvelteKit app, not main.ts)
packages/api-client/ typed Greenfield API client (auth, modules, feeds, Gubic)
packages/module-runtime/  sandboxed iframe host + postMessage bridge (M2)
packages/design/     shared design contracts (M3, mirrors native verify:design)
tests/               node:test suites (tsx)
docs/                architecture notes as they are written
```

M1 landed the SvelteKit app (`apps/web/`: routes `/`, `/sign-in`,
`/forgot-password`; `src/lib/` session manager + error copy mirroring
the iOS client), the auth client (`packages/api-client/src/client.ts`:
envelope, `ApiError`, sign-in / refresh / me / sign-out / forgot-password),
and 32 tests. M2 landed the signed-in home (`src/lib/home.ts` loader +
`src/routes/+page.svelte` sections): the account's Moliboo
(`GET /v1/me/moliboo/genesis`), its installed modules
(`GET /v1/modules/installed`, read-only) and the public catalogue
(`GET /v1/registry/modules`), each section loading and failing on its own;
the client gained the three matching typed methods and the session manager
gained `authedJson`. `module-runtime` and `design` land with their
milestones; the workflow already reserves the shape
(`web-boundaries.yml` mirrors `native-boundaries.yml` — boundary/design
verification scripts arrive with M3).

## 4. Module runtime on the web (design sketch, M3)

The native host is a WKWebView plus a native bridge (`window.gubic` for
games, the host bridge for modules). The web host is the same shape with
browser primitives:

- Each module renders in a **sandboxed iframe** (`sandbox` attribute,
  no `allow-same-origin` unless the module's trust level requires it).
- The **bridge is `postMessage`** with a typed envelope, origin-checked
  both ways. The bridge surface mirrors the native one (ready, lifecycle,
  storage namespaced per module, navigation requests) so a module
  written for the native host needs an adapter, not a rewrite.
- **CSP** is per-module-class, never a global widening — the same rule
  the wasm-adapter programme follows on native (GBA first, per-package
  CSP only). A module that needs more capability declares it in its
  manifest and the shell decides; the default is the strictest policy.
- Games reuse the Gubic contract (`gameRuntime`, signed `game.tgz`);
  the web player is the same package executed in the browser instead of
  a WKWebView.

This is a sketch, not a spec. M3 writes the spec against the real
native bridge and the MPS contract before any runtime code lands.

## 5. Milestones

- **M0 — Scaffold (done, 2026-12-04).** Repo created, README, LICENSE,
  doctrine as code, typed API seam, stub entry, 5 tests, CI green.
  Nothing user-facing.
- **M1 — Shell + auth (done, 2026-12-04).** SvelteKit app (D-W1 decided;
  SvelteKit confirmed in M1), routing, sign-in against the Greenfield API,
  session refresh, account view. First screen a user can open in a browser.
  D-W3 interim default: in-memory access token, no persistence (see below);
  the decision itself is still open.
- **M2 — Signed-in home (done, 2026-12-04).** The home a signed-in user
  sees: account view, the account's Moliboo card, its installed modules
  (read-only) and the public catalogue — all live from the API, each
  section loading and failing on its own. No install action yet (that
  arrives with the runtime); no fabricated modules, ratings, or data.
  Live sign-in verification still needs a test account (same open item
  as M1) — see `docs/e2e-sign-in-proof.md` for the status and procedure.
- **M3 — Module runtime.** M3a done (2026-12-05): spec
  (`docs/module-runtime.md`) + runtime core (`packages/module-runtime`:
  typed bridge, host, module client) with tests. M3b next: mount the
  host in the app and render the first module (Vault Notes read path
  first — it is the flagship module and already published); M3b first
  verifies how the shell resolves a module's frontend URL from the
  registry/install data. Depends on D-W5.
- **M4 — Feeds + home.** Feeds, composer, profile — parity with the
  native home surface.
- **M5 — Gubic on the web.** Catalogue, install, play in the browser
  shell; `window.gubic` over the bridge. The browser is the natural
  home for these games, so this milestone is expected to be cheaper
  than the native player work.
- **M6 — Moliboos on the web.** Moliboo UI in the shell; model side
  via the server intelligence routes until a web Nodus story exists.

## 6. Open decisions (Andrei)

- **D-W1 — Stack.** DECIDED: Svelte (Andrei 2026-12-04). React + Vite
  proposal superseded; SvelteKit is the natural app framework for M1
  to confirm.
- **D-W2 — Hosting.** Hostname DECIDED: `app.modula.digital` (Andrei
  2026-12-04). The landing page lives separately on `modula.digital`
  (separate repo, separate agent). The hosting *platform* (VPS nginx vs
  other) is still open. Affects cookies, CSP, and the deploy story.
- **D-W3 — Session storage.** Where tokens live in the browser
  (in-memory access token + refresh handling, `httpOnly` cookie, or
  another shape). Security-sensitive; needs a deliberate answer. M1's
  interim default is in-memory only — closing the tab ends the session;
  no token ever touches `localStorage`, `sessionStorage`, or a cookie.
  The storage seam (`TokenStorage` in `apps/web/src/lib/session-manager.ts`)
  is ready for the answer; M1 does not decide it.
- **D-W4 — License.** The repo ships the Modula First-Party Web Client
  License (adapted from the Vault Notes first-party license). The org
  is inconsistent today: server MIT, Vault Notes custom first-party,
  native unlicensed. Confirm this choice, or pick MIT / none.
- **D-W5 — Module hosting model.** Sandboxed iframes + `postMessage`
  bridge (proposed, §4). Confirm before M3 spec work.
- **D-W6 — PWA / offline scope.** Service worker and offline shell in
  v1, or later?
- **D-W7 — Parity scope.** Which native surfaces come first after auth
  (feeds? Vault Notes?).

## 7. Decided vs proposed

| Item | Status |
| --- | --- |
| Repo exists, public, `modula-mod/modula-native-web` | Decided (done) |
| Doctrine (shell owns platform, backend owns truth) | Decided (shared with native) |
| API origin `https://api.modula.digital` | Decided (same backend) |
| Toolchain pins (TS 6.0.3, tsx, Node 22) | Decided (matches native) |
| License wording | Proposed (D-W4) |
| Stack Svelte (SvelteKit confirmed in M1) | Decided (D-W1, Andrei 2026-12-04) |
| Hosting hostname `app.modula.digital` | Decided (D-W2, Andrei 2026-12-04) |
| Hosting platform | Open (D-W2) |
| Session storage (M1 interim: in-memory only) | Open (D-W3) |
| Iframe + postMessage runtime | Proposed (D-W5) |
| PWA / offline | Open (D-W6) |
| Parity order | Open (D-W7) |

## 8. Next steps

1. Andrei decides D-W4 (license) — cheap now and expensive later.
2. M1 is done (2026-12-04) and M2 is done (2026-12-04). M3a is done
   (2026-12-05): module runtime spec + core. M3b next: mount the host
   and render Vault Notes (read path first). Depends on D-W5.
3. D-W2 (platform) / D-W3 answered before M1 ships to a real URL — auth
   storage and hosting shape the M1 implementation (M1 runs today on the
   in-memory interim default; the deploy setup for `app.modula.digital`
   comes after M1).
