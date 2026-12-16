# Verification review console — verify.modula.digital

PR-only. Nothing here is deployed, and no DNS, TLS or production change is
part of this work.

## What it is

A third static target in this repo (`apps/verify`), one page, no router, for
the people the server allows to review verification applications. It talks
to `https://api.modula.digital` and to nothing else:

- `POST /v1/sessions`, `POST /v1/sessions/refresh`,
  `DELETE /v1/sessions/current`, `GET /v1/accounts/me`
- `POST /v1/auth/step-up/totp`
- `GET /v1/admin/verification/applications`
- `GET /v1/admin/verification/applications/:applicationId`
- `POST /v1/admin/verification/applications/:applicationId/transitions`

The review contract is server draft PR `modula-mod/modula-latest#550`, read
live on 2026-12-16 at `b44a2cff`. Until that merges and deploys, the three
review routes do not exist in production and this console can only say so.

## Why it has no router

The app-only target selects a SvelteKit routes tree. This one does not, for
one reason: SvelteKit's client keeps scroll positions and snapshots in
browser session storage
(`node_modules/@sveltejs/kit/src/runtime/client/session-storage.js`), so a
`routes-verify` tree could never honestly assert that the artifact contains
no storage API. A single router-free page can, `scripts/assert-verify-build.mjs`
proves it on the built output, and there is no route for an application id to
enter the URL, the history or a referrer.

The cost is a second Vite config and a declared
`@sveltejs/vite-plugin-svelte` dev dependency (already in the lockfile as a
SvelteKit dependency, same version). The brand assets are the web app's own
static tree, so the flower and traced lowercase wordmarks exist once; the
build assertion names every file allowed out, so a future static asset fails
this build rather than shipping to the console.

## Security properties

- **The server decides access.** Every review route requires the dedicated
  `verification:review` capability server-side. This page grants nothing, and
  a 403 wipes the session and the screen.
- **Memory only.** Sign in fresh on every visit; tokens live in private
  fields, applications in component state. No web storage, cookies, service
  worker, cache or history API appears in the source or the artifact — both
  are asserted (a test for the source, the build script for the artifact). A
  reload is a sign-out.
- **Short session.** 10 idle minutes or 60 minutes from sign-in, whichever
  comes first, then the screen clears and the server session is revoked
  best-effort. The refresh token is kept in memory so reading survives the
  15-minute access token; it extends neither the console clock nor the
  server's recent-authentication time. Activity never revives an expired
  session: the first input after sleep or a throttled background tab clears
  the screen. Wheel scrolling counts as activity; reading with no input at
  all still ends at 10 minutes, on purpose.
- **One identity at a time.** Every session boundary bumps a generation
  counter in the client, and the screen sequences its own async work, so a
  slow refresh, revocation, read, decision or step-up from a dead session
  can never overwrite, wipe or paint over the session that replaced it.
  Selection is disabled while a decision or step-up is in flight.
- **Decisions need recent authentication.** The server wants medium
  authentication within 15 minutes (`verification_review`). It has exactly
  one step-up endpoint, `POST /v1/auth/step-up/totp` — there is no password
  step-up — so a closed window offers an authenticator code when the account
  has one, or signing in again. A decision is never replayed automatically:
  after step-up the reviewer reads it and confirms it themselves, and the
  self-review tick is cleared.
- **No replay, no stale writes.** Reads retry once after a refresh; a
  transition is sent once with `expectedRevision`. A 409 reloads the
  application and says nothing was applied. An ambiguous decision failure
  — network, 5xx, an unknown answer, or a result the console could not
  read — is reported as outcome unknown, never as not applied, and the
  application and queue are reloaded so the reviewer checks the state and
  history instead of confirming again. A failed reload is said plainly.
  The session ending while a decision outcome is still unsettled gets
  the same honesty on the cleared screen, however it ends — the console
  clock, a server 401 or 403 wiping the session during the reload meant
  to establish the truth, or the reviewer signing out mid-decision:
  outcome unknown, sign in again with verification review access and
  check the application, never a not-applied claim. A 401 or 403
  answering the transition itself still definitively refused it, and
  an ordinary sign-out or a plain read with no decision in flight
  stays plain. The flag behind that honesty lives in a plain tracker
  in `apps/verify/src/domain.ts`, so the suite drives the exact
  begin, settle, clear and session-end transitions the component
  calls, and the session sequence behind the slow-revocation guard —
  the clear advancing it before sign-out captures it, a stale
  revocation writing nothing over a newer session or a present
  reviewer — lives in a plain tracker there too, driven directly the
  same way, and so do the queue and detail sequences — a newer load
  or open superseding only its own captures, a detail capture
  advancing nothing, a not-found invalidating only the detail, a
  clear invalidating both, in their order against the session and
  decision guards, and so do the step-up and sign-in sequences —
  each superseding only its own captures, a data clear invalidating
  only the step-up (so the different-account clear inside a
  re-authentication leaves the sign-in alone), a screen clear
  clearing the data first and only then invalidating the sign-in, in
  their order against the session, detail and clear guards; the
  step-up sequence guards only its finally cleanup, its success and
  error paths staying on the session, detail and reviewer checks.
  There is still no mounted-component seam, so the component's call
  sites themselves are not mounted-component tested.
- **Narrow data.** Response parsers copy only contract fields, so an email or
  account id could not be rendered even if a response one day carried one.
  Requests omit credentials, refuse cache and send no referrer.
- **A policy in the page.** The built HTML carries a CSP allowing its own
  script, style and images and the API origin only, plus `noindex` and
  `no-referrer`. The build assertion compares the whole policy string
  exactly, so a widened `connect-src` fails. No source maps.

## What v1 is, plainly

Statement review. No documents or evidence are collected
(`documentCollection: { enabled: false }`), so no decision here is
document-checked, and the screen says that at the door, in the banner and in
every granting confirmation. If the server ever reports document collection
as enabled, this console disables decisions rather than deciding blind.

States `pending`, `under_review`, `verified`, `paused`, `denied`, `revoked`;
an application must be under review before approval; deny, pause and revoke
require a reason; denied and revoked are terminal. Resume is labelled
"Resume — grants verification" because that is what it does. Self-review is
allowed in v1, flagged in the queue and the detail, and needs an explicit
confirmation that names the audit record. Appeals and notifications are out
of v1; history is shown in full, appeal events included.

## Commands

```text
npm run check:verify   # svelte-check for this target alone
npm run build:verify   # static build + artifact assertion
npm test               # includes tests/verify-console.test.ts
```

CI runs both, between the app-only build and the default web check.

## Deploy gates still owed (none done here)

1. Server #550 merged after the server merge hold lifts, deployed, and the
   `verification:review` capability granted to the reviewer account.
2. `https://verify.modula.digital` added to the API's allowed origins
   (`MODULA_ALLOWED_ORIGINS`), or every request fails CORS.
3. DNS and TLS for the hostname, and a static host serving only
   `apps/verify/build` with no SPA fallback to anything else.
4. Hosting headers: the CSP in `apps/verify/vite.config.ts` **plus**
   `frame-ancestors 'none'` (a meta tag cannot set it), `Referrer-Policy:
   no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
   HSTS, and `Cache-Control: no-store` on `index.html`. Hashed assets may be
   cached; the page may not.
5. A real sign-in by an authorised reviewer against production, a queue read,
   and one decision on a real application — including the step-up path after
   15 minutes. Fixture screenshots prove layout only.
6. Decisions for Andrei: whether the reviewer account should hold TOTP so
   `verification_review` can rise from recent-medium to strong; whether
   self-review stays allowed once a second reviewer exists; and what
   applicants are told, since notifications are not in v1.
