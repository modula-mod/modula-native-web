# @modula/module-runtime — web module runtime (M3)

The shell end (`ModuleHost`) and the module end (`ModuleBridgeClient`) of
the web module bridge. One versioned envelope (`modula.bridge/v1`) over
`postMessage`, across a sandboxed iframe. See `docs/module-runtime.md`
for the spec.

## Rules

- **Exact origins only.** The host is constructed with an allow-list of
  exact origins; a `"*"` anywhere is refused. The client accepts messages
  from exactly one host origin.
- **Validate, then act.** Every inbound message is parsed strictly; a
  malformed message is dropped and counted, never trusted.
- **The host owns the platform.** Storage keys are namespaced by the host
  (`<moduleId>:<key>`); a module can only ever touch its own keys. A
  navigation request is an event for the shell — the host never navigates
  the top frame, and never forwards a `javascript:` or `data:` target.
- **Handshake or nothing.** A module must say hello (identifying itself)
  within the timeout or the session fails. No hello, no bridge.
- **No DOM in this package.** The app adapts a real window/iframe to the
  `HostTransport` / `ModuleTransport` interfaces (M3b). Everything here
  is covered by `node:test` with stub transports — no network.

## Use

```ts
import { ModuleHost, type ModuleStorage } from "@modula/module-runtime";

const store: ModuleStorage = { /* provided by the shell */ };
const host = new ModuleHost({
  moduleId: "digital.modula.vault-notes",
  allowedOrigins: ["https://modules.modula.digital"],
  transport: { /* window/iframe adapter */ },
  storage: store,
  onEvent: (event) => { /* ready, navigation-request, error */ },
});
host.start("https://modules.modula.digital");
```
