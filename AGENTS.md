# AGENTS.md — modula-native-web

## What this repo is

Modula in the browser. The shell owns the platform, the runtime owns module
rendering, the Greenfield backend owns product truth — same doctrine as
`modula-native`, running in a browser tab. See `PLAN.md` for the full plan
and `README.md` for the repo relationships.

## State

Scaffold (M0, 2026-12-04). Shell doctrine as code, a typed API seam, a
stub browser entry, tests, CI. No UI, no auth, no module runtime yet.

## Conventions

- TypeScript strict, `moduleResolution: Bundler` (the app will be bundled;
  extensionless relative imports are fine).
- Node `>=22.13.0 <23`, npm workspaces (`apps/*`, `packages/*`) — same
  pins as `modula-native` (typescript 6.0.3, tsx 4.20.6, @types/node
  22.18.6). Keep the pins in step with `modula-native` unless there is a
  reason to diverge; note the reason in the PR.
- Tests are `node:test` suites under `tests/`, run with
  `tsx --test tests/*.test.ts`. No network in unit tests — the API client
  takes its fetch implementation as a parameter; inject a stub.
- CI mirrors `modula-native`'s `native-boundaries.yml`: ubuntu-latest,
  Node 22, `npm ci`, `npm run typecheck`, `npm test`.
- Never commit secrets. Never invent, print, or commit credentials. The
  Greenfield API origin is public (`https://api.modula.digital`); session
  tokens are never stored in the repo.
- A module may request platform behaviour; a module may never silently
  take ownership of the platform application. That rule constrains every
  runtime decision in this repo — when in doubt, the shell wins.
