# Modula Web — the browser shell app

SvelteKit 2 app (M1: shell + auth; M2: signed-in home). Static build via
`@sveltejs/adapter-static` — the Greenfield API is the backend, so the
client needs no server. Served from `app.modula.digital` (D-W2 hostname
decided; hosting platform still open). See the repo `PLAN.md`.

## Routes

- `/` — home: welcome + sign-in, or the signed-in home (account, Moliboo,
  installed modules read-only, public catalogue).
- `/sign-in` — email + password sign-in against the Greenfield API.
- `/forgot-password` — reset-link request.

## Session

`src/lib/session-manager.ts` is the session (plain TypeScript, covered by
`tests/session-manager.test.ts`): sign-in, refresh with single-use
rotation and coalesced in-flight refreshes, restore on launch, sign-out
with bounded server revocation, plus `authedJson` for typed authenticated
reads. `src/lib/session.svelte.ts` is the thin
Svelte runes wrapper the screens read. `src/lib/home.ts` loads the
signed-in home (Moliboo, installed modules, public catalogue — each
section loading and failing on its own; covered by `tests/home.test.ts`). Tokens live in memory only in M1
(D-W3 interim default — no token ever touches `localStorage`,
`sessionStorage`, or a cookie); the `TokenStorage` seam is ready for the
D-W3 answer. Auth copy mirrors the iOS client
(`src/lib/auth-errors.ts`).

## Conventions

- Relative imports only in `apps/web/src` — the root `tsc` cannot resolve
  SvelteKit `$lib` / `$app` aliases, and no `.ts` file here may import a
  `.svelte` file. Page options (`prerender`) live in `+layout.js` /
  `+page.js`, never in a `.svelte` file (SvelteKit ignores them there).
- `.svelte.ts` files use Svelte 5 runes; plain `tsc` cannot parse them,
  so the root tsconfig excludes them and `svelte-check` is their gate
  (`npm run check:web`).

## Commands

```sh
npm run dev --workspace=@modula/web
npm run check --workspace=@modula/web
npm run build --workspace=@modula/web
npm run preview --workspace=@modula/web
```
