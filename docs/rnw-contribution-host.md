# RNW per-contribution host

Downloaded React Native contributions on the web, one sandboxed iframe per
surface, speaking the native bridge 0.1.0 wire. This replaces the divergent
`modula.bridge/v1` vocabulary in unmerged PR #5 — nothing here builds on it.

## What exists in this slice

- `packages/rn-host/src/contract.ts` — bridge 0.1.0 envelope, error codes
  and host text, limits, closed routes. Identical shapes to
  `modula-native/packages/module-contracts`.
- `bridge.ts` — `BridgeSession`: exact keys, surface token, grant check,
  quotas (240/10 s, 8 in-flight backend, share 3 and log 30 per window,
  300 kB request, 8 MB reply, 15 min idle), `diagnostics.*`, closed
  `navigation.open`, `backend.records.*` ported from
  `ModuleBackendRequest.swift`, and bridge v1 dispatch. `finance.*` and
  `haptics.*` answer `UNSUPPORTED_ACTION`.
- `bridge-v1.ts` — the rn-host-v1 §4 actions, rule for rule from iOS
  `RNBridgeV1.swift` (#806): `records.query`, `function.invoke`,
  `settings.own`, `surface.close`, `surface.resizeRequest`, `share.host`,
  `diagnostics.log`, behind one validator the session dispatches from.
  `packages/rn-host/test-vectors/rn-bridge-v1.json` is the shared vector
  file Swift runs, byte for byte, executed through that validator in
  `tests/rn-host.test.ts`.
- `backend.ts` — the shell-authenticated fetch. The bearer token and API
  origin exist only in shell code; the iframe names a declared collection
  and values. Failures map by status to stable codes; backend text never
  crosses.
- `iframe-host.ts` — mount, sandbox, exact-origin + exact-window message
  checks, 20 s ready watchdog, revoke-before-teardown, production CSP.
- `client.ts` — contribution side. One transferred `MessagePort` per
  request, so the envelope stays exactly the native one (no request id).
- `apps/web/src/lib/ContributionHost.svelte` — shell chrome. No route
  renders it yet, and nothing here claims a contribution is installable.
- `packages/rn-host/src/mount-gate.ts` — the shell-side mount gate chain
  and the caller that consumes it (`apps/web/src/lib/contribution-mount.ts`,
  with placement handlers in `contribution-placement.svelte.ts`). See
  "Mount contract" below.
- The signing site's local `rn-package.ts` checker reuses
  `validateRnwArtifact` on archive bytes chosen by the user. It also checks
  the two native bundles and the file inventory in memory. The app-only
  build excludes this tool. No controller, iframe or installation is
  created by the check.
- `apps/rnw-diagnostic` — a diagnostic contribution written as React
  Native source, built with React Native Web (`react-native` aliased).
  A real module's source was not copied across repos: existing modules
  bind to their own SDK packages, and vendoring one would fork it. The
  diagnostic exercises settings, records, navigation and close, and shows
  host refusals as written.

## One contribution contract (2026-12-15)

Each native platform gets its own full Metro plain-JavaScript bundle,
including the React/React Native runtime, with no host JavaScript
externals — the only native seam is the `NativeModulaHost` TurboModule.
That artifact is `application/vnd.modula.react-native+javascript`. The web
is a separately built React Native Web bundle served per contribution
origin under its own media type,
`application/vnd.modula.react-native-web+javascript`, never labelled with the native
media type (and native hosts refuse the web type), but registering
exactly the same root, `ModulaContributionRoot` (host-owned; a package
never supplies a component name), and speaking the same bridge envelope.
Pins: React 19.2.3, React Native 0.87.1 (native), React Native Web 0.22.0;
`contract.ts` holds them and a test holds the diagnostic package to the
web pins.

`settings.own` matches iOS #806 exactly: `get` / `set{values}` / `clear`,
exact keys, set replaces the whole object, at most 65,536 encoded bytes
and 64 property-name keys, a cap-breaking write refused whole, and the
reply data is the settings object itself (`{}` after clear), not a
`{values}` wrapper. Settings live in the shell, namespaced per account
scope and module. `surface.close` is carried in the same envelope,
gated by grant, and replies exactly iOS #806's shape: data
`{closed: boolean}` — true only when a placement handler existed and
was called, false when nothing can close the surface, never null.

## Bridge v1 parity (2026-12-16)

Every §4 action iOS speaks is spoken here, in the same envelope, gate
order and reply shapes: `records.query` builds the governed list path
(declared collection, bounded limit/cursor, property-name sort, at most
six scalar `filter.<field>` filters, at most four `mediaRoles`,
`continueWatching` only true with roles and no sort) and strips governed
media ids/URLs from replies; `function.invoke` takes the governed-id
rule, exact semver, at most 24 property-name inputs, a host-generated
mutation id per attempt, and only a `completed` output reaches JS — a
host dispatch is a failure, never a poll. Both hold in-flight slots and
discard replies that arrive after revocation or an account change.
`surface.resizeRequest` answers `{height}` as the placement decided it,
null when nothing will resize; `share.host` is text alone to the shell's
own sheet (`webShareHandler`: `navigator.share` where it exists, false
where it does not or refuses, a cancelled sheet was still presented);
`diagnostics.log` is a bounded code, never free text. Every shell-built
module path (`backend.records.*`, `records.query`, `function.invoke`)
checks the shell-resolved module id with iOS `GreenfieldClient.modulePath`'s
exact rule, `^[a-z][a-z0-9.-]{1,127}$` (2-128 characters), then strictly
percent-encodes it; the envelope must name that same session module before
dispatch, so iframe JavaScript cannot choose it. Record, collection, user
and post ids keep their existing rule.

Honest limits. Server main checked 2026-12-16: the function invoke
endpoint is real, and records filters/sort/limit/cursor are real, but the
records route does not reserve `mediaRoles` or `continueWatching` yet —
a query naming them is refused by the server as an unsupported filter
field, exactly as the same query from iOS is today. They are forwarded
as declared, never dropped into a wider query. `haptics.*` stays
`UNSUPPORTED_ACTION`: `navigator.vibrate` is a motor buzz where it exists
at all, not a selection haptic. No route mounts this host yet, so the
placement handlers (close, resize, share) are seams the caller that
resolves the manifest and grant supplies; absent handlers answer false
or null, never an echo. Nothing here makes a contribution downloadable
or installable.

## Mount contract

The shell-side gates before mount now exist as a chain and a caller,
with their external sources supplied as injected ports — the ports are
not wired to any real registry, installation record, revocation source
or MPS verdict source yet, so nothing is installable through them today.

- **Order and short-circuit.** `mount-gate.ts` runs compatibility →
  installation → registry resolution → revocation → the artifact gate →
  the MPS verdict → the effective grant, in the iOS order, sequentially:
  a step runs only if every earlier step passed, and a refusal ends the
  chain with exactly that step's refusals. Revocation is checked twice —
  the installed release before the artifact gate, the resolved release
  after it — and an installed release that is not the resolved release
  is refused (`RNW-MOUNT-005`): the shell never silently upgrades an
  installation.
- **The artifact gate is consumed, not duplicated.** The chain calls
  `validateRnwArtifact` with expectations always supplied and carries
  its refusals through verbatim; no MPS-RN rule is re-checked here.
- **A gate pass is not a review.** The MPS verdict is a separate step
  accepted only from the named `getMpsVerdict` port, bound to the exact
  descriptor sha256 and frontend sha256 of this resolution — a verdict
  about any other bytes, including an earlier release of the same
  product, refuses. No verdict port is wired, so every real mount
  attempt refuses at that step (`RNW-MOUNT-006`) rather than treating
  the artifact gate as a review.
- **Effective grant.** Manifest ∩ host-supported ∩ installation grant,
  translated from `name@major` to bare session action names only through
  the `HOST_SUPPORTED_CAPABILITIES` table in `mount-gate.ts`. A required
  capability with no table entry refuses the mount (`RNW-MOUNT-007`);
  `records.own@1` is explicitly unmapped today — it appears in the
  artifact gate's fixture, but no merged source maps it to
  `backend.records.*` grants. Optional capabilities that fall out of
  the intersection are simply not granted.
- **Placement handlers are real.** Close closes through the placement
  host exactly once; resize returns the height the placement actually
  applied, never the request echoed back; share is `webShareHandler`,
  the shell's own sheet or false. Navigation answers false in this
  slice: no route wiring exists for it to answer true about.
- **Settings persistence, honestly.** Settings live in the browser's
  local storage for the shell origin (`localSettingsStorage`), keyed by
  the session per account scope and module. They are not synced, and
  clearing browser storage clears them.
- **Still open, not provided by this slice:** gap 6 (`versions.host`
  satisfaction against a web host version — a separate decision-gated
  change inside the artifact gate), and gap 7 (production
  per-contribution origins and CSP-as-header provisioning). Gap 1 —
  the first route mounting `ContributionHost` — is provided as a
  development-only route by the "First mounted route (gap 1)" section
  below; its production form still waits on gap 7.

## First mounted route (gap 1)

`apps/web/src/routes-app/contributions/diagnostic/+page.svelte` is the
first route that renders `ContributionHost` — URL
`/contributions/diagnostic`. It lives in `routes-app`, not `routes`,
because the app-only build (`MODULA_APP_ONLY=1`) is built from
`routes-app` alone and `scripts/assert-app-build.mjs` exists to prove
the other site's routes never leak into it; the assertion now also
proves this route shipped. The route is direct-URL only — no shell
navigation entry points at it in this slice, and it is not a
marketplace, a module list or a generic contribution browser.

The route consumes the mount contract above unchanged: it passes the
real shell session, a full-page placement host (close navigates to
`/`; height requests answer `null` — a page does not resize) and a
`ModuleEnvironment` read from the shell's actual appearance facts to
`prepareContributionMount`, renders `ContributionHost` on success, and
renders the chain's refusals verbatim on failure, labelled with the
identity state the mount was resolved under.

**Development-only.** The route's one port provider,
`apps/web/src/lib/contribution-diagnostic.ts`, returns "unavailable"
in a production build — no URL, no ports, the caller never invoked —
and the page renders that not-available state. In a development build
it supplies dev-fixture ports for the PR #54 diagnostic: the registry
port fetches the diagnostic's built web bundle bytes from the
diagnostic origin (`http://localhost:5174/`) and constructs the
fixture descriptor at runtime around exactly those bytes; the
installation, revocation and verdict ports answer only about that
fixture release. The verdict's source is exactly `dev-fixture
(self-attested, not an MPS review)`, carried through to the page's
status line and displayed there; a self-attested dev verdict must
never be relabelled, in code, copy, tests or docs, as reviewed,
verified or approved. The fixture replaces only the four external
sources that do not exist yet; every chain step still runs against
the real merged code, and the artifact gate validates the real
fetched bytes.

**Records stay refused.** The shell session exposes no access-token
source, so no `backend` handler is built for the mount and the
diagnostic's `backend.records.list` refuses inside the session, shown
as the host wrote it. Wiring a token source is a separate slice with
its own authorisation.

**Production precondition.** Nothing about this route is live,
visible or downloadable: contributions are not installable from any
registry today, and no contribution is reviewed today. A production
mount waits on gap 7 in full (see "Origin isolation" below): one
https origin per contribution, ideally per release; cookieless
serving evidenced by a real capture; `contributionContentSecurityPolicy()`
served as a real Content-Security-Policy header on the contribution
origin; and immutable release assets — each needing its own specific
go. Gaps 4 (governed media display), 5 (server `records.query` media
fields), 6 and 7 remain open.

## Origin isolation — development vs production

The boundary is the origin. `allow-scripts allow-same-origin` is only safe
because the host refuses a contribution URL on the shell's own origin; on a
distinct origin the frame can reach none of the shell's DOM, storage or
tokens, and everything else (top navigation, popups, forms, downloads,
modals, permissions) stays denied.

- **Development:** shell on `localhost:5173`, contribution on
  `localhost:5174`. Different port = genuinely different origin, so the
  real boundary is exercised. A same-origin path is not isolation and the
  host will not mount it. The dev CSP is looser (Vite HMR websocket and
  inline preamble); `vite preview` serves the production CSP.
- **Production needs, none of which this slice provides:** one https origin
  per contribution (ideally per release), served cookieless, with
  `contributionContentSecurityPolicy()` as a response header
  (`frame-ancestors` works only as a header, and it is what guarantees
  only the real shell can embed and speak first), and immutable release
  assets. (The shell-side gates before mount — compatibility,
  installation, descriptor integrity/revocation, effective grant, in the
  iOS order — now exist as the mount gate chain above; what production
  still needs is wiring their ports to real sources, not the chain.)
  `connect-src 'none'` means the bridge is the only way out;
  media therefore needs the host-component actions from rn-host-v1 §4,
  not URLs.

## Run the diagnostic

```sh
npm run dev --workspace=@modula/rnw-diagnostic   # :5174, its own origin
npm run build:diagnostic                          # static RNW build
```

It only answers inside a shell that sends it a surface context; opened
directly it says so.
