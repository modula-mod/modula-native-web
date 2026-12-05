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
  verified live 2026-12-04: release `6df0a003`, version `1.1.0`, migration
  `139_composer_panel_contributions`, all components operational).
- `modula-product-standard` — MPS 1.0, the canonical product contract for
  everything installable in Modula, including the modules this shell hosts.

## Status

M1 done (2026-12-04). M2 done (2026-12-04, branch `web/m2-signed-in-home`):
the signed-in home — account view, the account's Moliboo card (live from
`GET /v1/me/moliboo/genesis`), the account's installed modules (live from
`GET /v1/modules/installed`, read-only) and the public catalogue (live from
`GET /v1/registry/modules`; verified 2026-12-04: Vault Notes 2.0.2 published
and installable, CRM / GAIA Atlas / Tasks planned). M3a done
(2026-12-05): module runtime spec (`docs/module-runtime.md`) + core
(`packages/module-runtime`: typed bridge, host, module client), 12 tests —
57 tests total. Mounting the host in the app and the first rendered module
(Vault Notes read path) are M3b; see `docs/module-runtime.md` §8 for the
open item (resolving a module's frontend URL from the registry/install
data). Live sign-in proof is still open — see `docs/e2e-sign-in-proof.md`.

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
  `/sign-in`, `/forgot-password`; `src/lib/` session manager + error copy +
  home data loader).
- `packages/api-client/` — typed seam for the Greenfield API
  (`src/client.ts`: envelope, `ApiError`, auth, Moliboo, installed modules,
  public catalogue; `src/shell.ts`: doctrine).
- `packages/module-runtime/` — web module runtime (M3a): typed `postMessage`
  bridge, sandboxed iframe host, module client. No DOM in this package.
- `docs/` — architecture notes: the module runtime spec, the web audit, and
  the E2E sign-in proof status.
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
