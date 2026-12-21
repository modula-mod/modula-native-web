# @modula/api-client — typed seam for the Greenfield API

The web client talks to the same backend as the native app
(`https://api.modula.digital`). `src/client.ts` builds URLs and fetches
through an injected fetch implementation (`FetchFn`), so tests inject a
stub and no network happens in tests.

## What `createApiClient` provides

`createApiClient(origin?, fetchFn?)` returns a client with:

- `getStatus` and `getVersion` — the `/v1/status` and `/v1/version`
  reads, plus the `origin`, `statusUrl` and `versionUrl` properties
  they are built from.
- `signIn`, `refreshSession`, `getMe` and `signOut` — the session and
  account calls (`/v1/sessions`, `/v1/sessions/refresh`,
  `/v1/accounts/me`, `/v1/sessions/current`).
- `requestPasswordReset` — `/v1/accounts/forgot-password`.
- `getMyMoliboo` — the account's Personal Moliboo genesis read
  (`/v1/me/moliboo/genesis`).
- `listInstalledModules` — the account's installed modules
  (`/v1/modules/installed`).
- `listRegistryModules` — the public module registry catalogue
  (`/v1/registry/modules`, no auth).

These are typed API seams in this package; this README makes no claim
about which of them any deployed surface currently exercises.

## Helpers in `src/client.ts`

- `buildApiUrl` — joins an origin and an API path.
- `fetchJson` — a bare JSON GET through the injected fetch.
- `requestJson` — a request through the Greenfield envelope, throwing
  `ApiError` (with the server's code, retryability and retry-after
  details) on failure.
- `requestBlob` — the authenticated-media path: one binary request
  whose 2xx response is returned as a `Blob`, with failures thrown as
  `ApiError` exactly as in `requestJson`.
- `isAccessTokenValid` and `isRefreshTokenValid` — token expiry checks
  over the session token shapes the client defines.

There are no feeds or Gubic methods in this client; surfaces for those
live in the app layer, not in this package.

## `src/shell.ts`

`src/shell.ts` holds the shell doctrine as code: the `SHELL_DOCTRINE`
lines and `describeShell()`, shared with modula-native.
