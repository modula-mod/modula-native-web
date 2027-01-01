# AGENTS.md — modula-native-web

## What this repo is

Modula in the browser. The shell owns the platform, the runtime owns module
rendering, the Greenfield backend owns product truth — same doctrine as
`modula-native`, running in a browser tab. See `PLAN.md` for the full plan
and `README.md` for the repo relationships.

## State

The tree at the current main contains more than the first shell and
signed-in home slices; this section describes only what the tree itself
proves, and nothing here is a claim that anything is deployed, live or
downloadable.

- `apps/web` is the SvelteKit app. Its default site (`src/routes`) is the
  platform and studio shell: sign-in, forgot password, accounts, guide
  and the studio/signing site under `src/routes/signing`, with the studio
  components in `src/lib` (for example `StudioShell.svelte` and the
  `Signing*.svelte` surfaces).
- The signed-in app lives in `src/routes-app` with its library in
  `src/lib/app`. The app-only build is `npm run build:app` at the repo
  root: it sets `MODULA_APP_ONLY=1`, so SvelteKit builds from
  `src/routes-app` alone, and `scripts/assert-app-build.mjs` verifies
  the resulting artifact afterwards. `npm run check:app` runs
  svelte-check for the app build against the app tsconfig.
- Contributions are hosted by the React Native Web host in
  `packages/rn-host/` (`@modula/rn-host`): a sandboxed per-contribution
  host speaking bridge 0.1.0, with its contract, bridge, backend,
  iframe host, artifact gate and mount gate in `packages/rn-host/src`
  and shared vectors in `packages/rn-host/test-vectors`. The web app
  mounts contributions through `apps/web/src/lib/contribution-mount.ts`.
- `packages/api-client` carries the typed Greenfield API client
  (`src/client.ts`) and the shared shell doctrine (`src/shell.ts`).
- Root test suites live under `tests/` and run with
  `tsx --test tests/*.test.ts` (`npm test`); the signing browser suite
  is separate (`npm run test:signing`). No test count is pinned here on
  purpose: the suites change as slices land, and a pinned count in this
  file goes stale silently. Run the suites to get the current count.

## Conventions

- TypeScript strict, `moduleResolution: Bundler` (the app will be bundled;
  extensionless relative imports are fine).
- Node `>=22.13.0 <25`, npm workspaces (`apps/*`, `packages/*`) — same
  pins as `modula-native` (typescript 6.0.3, tsx 4.20.6, @types/node
  22.18.6). Keep the pins in step with `modula-native` unless there is a
  reason to diverge; note the reason in the PR. (M1 note: SvelteKit 2.70
  needs Vite 8 — Vite 6's peer range no longer resolves against the
  current Kit; Vite 8 supports Node 22. Local builds ran on Node 24, so
  the engines range covers 22 and 24; CI pins Node 22.)
- Tests are `node:test` suites under `tests/`, run with
  `tsx --test tests/*.test.ts`. No network in unit tests — the API client
  takes its fetch implementation as a parameter; inject a stub.
- CI mirrors `modula-native`'s `native-boundaries.yml`: ubuntu-latest,
  Node 22, `npm ci`, `npm run typecheck`, `npm test`, plus
  `npm run check:web` (svelte-check) and `npm run build` (static build).
- In `apps/web/src`, use relative imports only: the root `tsc` cannot
  resolve SvelteKit `$lib` / `$app` aliases, and no `.ts` file may import
  a `.svelte` file. Page options (`prerender`) live in `+layout.js` /
  `+page.js`, never in a `.svelte` file (SvelteKit ignores them there).
  `.svelte.ts` files use Svelte 5 runes; plain `tsc` cannot parse them,
  so the root tsconfig excludes them and `svelte-check` is their gate.
- Never commit secrets. Never invent, print, or commit credentials. The
  Greenfield API origin is public (`https://api.modula.digital`); session
  tokens are never stored in the repo. Tokens live in memory only in M1
  (D-W3 interim default); the `TokenStorage` seam in
  `apps/web/src/lib/session-manager.ts` is ready for the D-W3 answer.
- The web app is served from `app.modula.digital` (D-W2 hostname decided
  2026-12-04). The landing page is a separate site on `modula.digital` —
  the web app never targets it.
- A module may request platform behaviour; a module may never silently
  take ownership of the platform application. That rule constrains every
  runtime decision in this repo — when in doubt, the shell wins.
