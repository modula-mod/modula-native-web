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

Scaffold (M0). The repo holds the shell doctrine as code, a typed seam for
the Greenfield API, a stub browser entry, and the plan. No UI, no auth, no
module runtime yet — see `PLAN.md`.

## Tech direction (proposed — Andrei decides)

TypeScript + React, built with Vite. Rationale: the org's stack is already
TypeScript + React (React Native in `modula-native`), so the web client
keeps the same language and component model; Vite is the build tool because
the Greenfield API is the backend and no server framework is needed. This
is a proposal, not a settled fact — see `PLAN.md` §2 for the alternatives
and what is still open.

## Layout

- `apps/web/` — the browser shell app (entry `src/main.ts`, `index.html`).
- `packages/api-client/` — typed seam for the Greenfield API
  (`src/client.ts`, `src/shell.ts`).
- `tests/` — node:test suites run with `tsx`.
- `.github/workflows/web-boundaries.yml` — CI, mirroring
  `modula-native`'s `native-boundaries.yml`.

## Commands

```sh
npm ci
npm run typecheck
npm test
```

Node `>=22.13.0 <23` (same pin as `modula-native`).

## License

Modula First-Party Web Client License — see `LICENSE`. Note: the org's
repos are inconsistent here (server MIT, Vault Notes custom first-party,
native unlicensed). This repo uses the first-party wording; the choice is
Andrei's to confirm — see `PLAN.md` §5.
