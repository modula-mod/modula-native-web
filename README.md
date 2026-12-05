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
  this client talks to is `https://api.modula.digital` (production,
  verified live 2026-12-04: release `6f3065fd`, migration
  `136_custom_feeds`, all components operational).
- `modula-product-standard` — MPS 1.0, the canonical product contract for
  everything installable in Modula, including the modules this shell hosts.

## Status

M1 done (2026-12-04). The repo holds a SvelteKit app shell with sign-in
against the Greenfield API (session refresh, account view, forgot
password), a typed auth client, and 32 tests — see `PLAN.md`. No module
runtime yet — that is M2.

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

- `apps/web/` — the browser shell app (SvelteKit: `src/routes/` for `/`,
  `/sign-in`, `/forgot-password`; `src/lib/` session manager + error copy).
- `packages/api-client/` — typed seam for the Greenfield API
  (`src/client.ts`: envelope, `ApiError`, auth; `src/shell.ts`: doctrine).
- `tests/` — node:test suites run with `tsx`.
- `.github/workflows/web-boundaries.yml` — CI, mirroring
  `modula-native`'s `native-boundaries.yml`.

## Commands

```sh
npm ci
npm run typecheck
npm test
npm run check:web   # svelte-check over the SvelteKit app
npm run build       # static build into apps/web/build
npm run dev --workspace=@modula/web   # local dev server
```

Node `>=22.13.0 <23` (same pin as `modula-native`).

## License

Modula First-Party Web Client License — see `LICENSE`. Note: the org's
repos are inconsistent here (server MIT, Vault Notes custom first-party,
native unlicensed). This repo uses the first-party wording; the choice is
Andrei's to confirm — see `PLAN.md` §5.
