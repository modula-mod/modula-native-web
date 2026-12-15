# RNW per-contribution host

Downloaded React Native contributions on the web, one sandboxed iframe per
surface, speaking the native bridge 0.1.0 wire. This replaces the divergent
`modula.bridge/v1` vocabulary in unmerged PR #5 — nothing here builds on it.

## What exists in this slice

- `packages/rn-host/src/contract.ts` — bridge 0.1.0 envelope, error codes
  and host text, limits, closed routes. Identical shapes to
  `modula-native/packages/module-contracts`.
- `bridge.ts` — `BridgeSession`: exact keys, surface token, grant check,
  quotas (240/10 s, 8 in-flight backend, 300 kB request, 8 MB reply,
  15 min idle), `diagnostics.*`, closed `navigation.open`,
  `backend.records.*` ported from `ModuleBackendRequest.swift`,
  `settings.own`, `surface.close`. `finance.*` and `haptics.*` answer
  `UNSUPPORTED_ACTION`.
- `backend.ts` — the shell-authenticated fetch. The bearer token and API
  origin exist only in shell code; the iframe names a declared collection
  and values. Failures map by status to stable codes; backend text never
  crosses.
- `iframe-host.ts` — mount, sandbox, exact-origin + exact-window message
  checks, 20 s ready watchdog, revoke-before-teardown, production CSP.
- `client.ts` — contribution side. One transferred `MessagePort` per
  request, so the envelope stays exactly the native one (no request id).
- `apps/web/src/lib/ContributionHost.svelte` — shell chrome. No route
  renders it yet: installation, integrity and registry resolution are not
  in this slice, and nothing here claims a contribution is installable.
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
  only the real shell can embed and speak first), immutable release
  assets, and the shell-side gates before mount — compatibility,
  installation, descriptor integrity/revocation, effective grant — in the
  iOS order. `connect-src 'none'` means the bridge is the only way out;
  media therefore needs the host-component actions from rn-host-v1 §4,
  not URLs.

## Run the diagnostic

```sh
npm run dev --workspace=@modula/rnw-diagnostic   # :5174, its own origin
npm run build:diagnostic                          # static RNW build
```

It only answers inside a shell that sends it a surface context; opened
directly it says so.
