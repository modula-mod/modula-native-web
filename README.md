# Modula Native Web

Modula in the browser — the web client.

> Modula is a native application.
> Modules are hosted applications.
> The shell owns the platform.
> The runtime owns module rendering.
> The Greenfield backend owns product truth.
> A module may request platform behaviour.
> A module may never silently take ownership
> of the platform application.

The doctrine is the same as in `modula-native`. On the web the shell runs
in the browser tab instead of on the phone — the ownership rules do not change.

## Relationship to the other repos

- `modula-native` — the iOS client (SwiftUI first, React Native modules).
  iOS-first; this repo is the parallel web track, not a replacement.
- `modula-native-android` — the Android client (Jetpack Compose track).
- `modula-latest` — the Greenfield server. It owns product truth: the API
  this client talks to is `https://api.modula.digital`. The 2026-12-15 web
  overhaul was built only against the deployed production surface inspected
  that day (`f6b3c33e`, migration 187) — nothing from undeployed server
  `main`, and no endpoint invented.
- `modula-product-standard` — MPS 1.1, the canonical product contract for
  everything installable in Modula, including the modules this shell hosts.

## Status

Web overhaul (2026-12-15), merged to main and **not deployed**: the app-only
shell in `apps/web/src/routes-app/` + `apps/web/src/lib/app/`, built alone
with `MODULA_APP_ONLY=1` (`npm run build:app`, then
`scripts/assert-app-build.mjs` proves the expected app pages exist and no
other site's routes or markers are in the artifact). `npm run check:app`
type-checks exactly that tree — routes-app, lib/app and the shared
session/auth files (`apps/web/tsconfig.app.json`); `npm run check:web`
re-syncs and checks the default tree. Tests run with `npm test` (the
suite count is not pinned here, so this line cannot rot as suites are
added); the app API
tests pin the deployed request/response shapes, including the awkward ones
(snake_case comments, index-shaped search, object location/website, the
app-preferences wrapper that rejects any extra key).

What the web app does, against real deployed routes only:

- Signed out: the entry page with the live public catalogue, sign-in, and
  forgot-password.
- Home: the three feeds (For You / Following / Modules, opening on the
  saved default), text posts with an audience, like / save / repost,
  comments, deleting your own post, and authenticated media through a
  bearer-token blob loader (never a plain tag for API media).
- Discover: trending topics, suggested identities with follow, and Explore.
- Search as a full-body panel over the deployed index results.
- Activity: notifications, mark read / mark all read. There is no
  unread-count endpoint, so unread is derived from the loaded page.
- Identity: your own and other people's, affiliations and badges as the
  server gates them, Focus, posts, follow, your identities listed, and
  editing your primary identity (name, bio, location, website).
- Modules as a full-body panel: the Product Hub catalogue by the kinds
  really present (games are Gubic), trust and availability said plainly,
  and what is already yours — browsing and installed state only.
- Your Moliboo from their real Genesis DNA, including naming them. The API
  returns no artwork URL, so no stock character is dressed up as yours.
- Settings: appearance (the cross-device theme), the home-feed default,
  the notification switches the server really returns, and your sessions
  read-only.

What it does not do — Settings lists most of this plainly, and nothing
pretends otherwise:
create an account; chats, In-Mail or calls (the realtime socket cannot be
authenticated from a browser today); install, open or run modules and games
(no web host has proved load-use-persist-uninstall); talk with your Moliboo
(there is no companion chat endpoint); act as a company or secondary
identity (CORS does not allow the acting-actor header); upload media;
payments or Premium checkout; start a data export or account deletion
(they need an idempotency header CORS does not allow); or stay signed in
after a reload.

**The session is memory-only.** Tokens live in the tab's memory and never
touch localStorage, sessionStorage or a cookie, so reloading the page signs
you out. Views inside the shell are state plus the hash for exactly that
reason. Where tokens should live in the browser is still Andrei's decision.

Earlier milestones: M1 shell + auth and M2 signed-in home (both
2026-12-04). The default `src/routes/` tree is unchanged by the overhaul
except for the shared session fixes; the app artifact never contains it.

## Tech direction (decided: Svelte)

Svelte — decided by Andrei 2026-12-04 (D-W1). SvelteKit confirmed in M1:
the app is SvelteKit 2 with `@sveltejs/adapter-static` (a static build —
the Greenfield API is the backend, so the client needs no server). The
React + Vite proposal is superseded — see `PLAN.md` §2 for the reasons it
was proposed and what is still open.

## Hosting

The web app is served from `app.modula.digital` (D-W2: hostname decided
2026-12-04; the hosting platform is still open). The landing page is a
separate site on `modula.digital`. The app never targets `modula.digital`.

## Layout

- `apps/web/` — the browser shell app (SvelteKit). `src/routes-app/` +
  `src/lib/app/` are the Modula web app (the app-only build); `src/routes/`
  is the default tree; `src/lib/` also holds the shared session manager and
  error copy. `tsconfig.app.json` is the app-only check.
- `packages/api-client/` — typed seam for the Greenfield API
  (`src/client.ts`: envelope, `ApiError`, auth, Moliboo, installed modules,
  public catalogue; `src/shell.ts`: doctrine).
- `tests/` — node:test suites run with `tsx`.
- `.github/workflows/web-boundaries.yml` — CI, mirroring
  `modula-native`'s `native-boundaries.yml`.

## Commands

```sh
npm ci
npm run typecheck
npm test
npm run check:web   # svelte-check over the default SvelteKit tree
npm run build       # static build into apps/web/build
npm run check:app   # svelte-check over routes-app + lib/app + shared session
                    # (MODULA_APP_ONLY=1, apps/web/tsconfig.app.json)
npm run build:app   # reproducible app-only artifact for app.modula.digital:
                    # builds src/routes-app alone, then asserts the expected
                    # app pages exist and no other site's routes or markers
                    # are present (scripts/assert-app-build.mjs)
npm run dev --workspace=@modula/web   # local dev server
```

Node `>=22.13.0 <25` (the `engines` pin in `package.json`).

## License

Modula First-Party Web Client License — see `LICENSE`. Note: the org's
repos are inconsistent here (server MIT, Vault Notes custom first-party,
native unlicensed). This repo uses the first-party wording; the choice is
Andrei's to confirm — see `PLAN.md` §5.
