# @modula/api-client — typed seam for the Greenfield API

The web client talks to the same backend as the native app
(`https://api.modula.digital`). `src/client.ts` builds URLs and fetches
JSON through an injected fetch implementation (no network in tests).
`src/shell.ts` holds the shell doctrine as code. The full client (auth,
modules, feeds, Gubic) grows here in M1 — see the repo `PLAN.md`.
