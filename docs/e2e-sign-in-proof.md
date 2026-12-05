# E2E browser sign-in proof — status

Status: **NOT completed.** This file records the honest result and the
exact conditions under which the proof can run. It is not a pass.

## What the proof is

A real browser, a real test account, against the live API
(`https://api.modula.digital`): open the web app, sign in through the
sign-in page, and land on the signed-in home (Moliboo card, installed
modules, catalogue) with the session live from the API. No stubbed fetch,
no mocked session — the tokens must come from `POST /v1/sessions`.

## Why it is not done (three blockers, all verified)

1. **The app is not deployed anywhere a browser can reach.**
   `https://app.modula.digital` (the decided hostname, D-W2) serves a
   placeholder page — "Your new web server is ready to use" — not the
   Modula web app (verified 2026-12-05 11:03). There is no URL for a
   browser to sign in against. Deploying it is a separate decision
   (D-W2 platform still open); this PR does not deploy.
2. **No test account exists.** The plan records this as the open item
   since M1 ("Live sign-in verification still needs a test account").
   No test credentials exist in this repo (and none may be committed).
3. **A live browser run needs a browser-capable agent.** This track runs
   as a subagent with no live-browser access; the browser step itself has
   not been attempted, and no browser visit is claimed here.

## What was verified instead (2026-12-05 11:05)

- The live API is up: `GET /v1/status` → `operational`, release
  `c7a1203c`, built 2026-12-05 02:16:01Z; `GET /v1/version` → `1.1.0`,
  migration `141_forge_draft_assets`.
- The negative control was already done in M1: `POST /v1/sessions` with
  bogus credentials returns 401 `INVALID_CREDENTIALS` in the exact
  envelope the client expects.
- The sign-in page and session manager are the M1 code, reviewed and
  merged (PR #1); the client posts real credentials to the live API and
  keeps tokens in memory only.

## How to run the proof once the blockers clear

1. Deploy the app to `app.modula.digital` (or a preview URL the browser
   can reach) from a merged main.
2. Create a dedicated test account (handle + password) and keep its
   credentials out of the repo.
3. In a real browser: open the app URL → `/sign-in` → sign in with the
   test account → expect the signed-in home with the account's real
   Moliboo, its real installed modules, and the public catalogue.
4. Also sign in with a wrong password and expect the
   `INVALID_CREDENTIALS` copy, not a crash or a silent failure.
5. Record the result here (date, URL, account handle, build commit) and
   only then mark this proof complete.
