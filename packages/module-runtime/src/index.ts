// Web module runtime (M3): typed postMessage bridge + sandboxed iframe host.
//
// The shell (host) and the module (client) speak one versioned envelope
// across the iframe boundary. Nothing here touches the DOM: the app adapts
// a real window/iframe to the transport interfaces (M3b).

export {
  BRIDGE_KINDS,
  BRIDGE_VERSION,
  isAllowedOrigin,
  makeBridgeError,
  makeBridgeMessage,
  makeBridgeResponse,
  parseBridgeMessage,
  type BridgeErrorBody,
  type BridgeKind,
  type BridgeMessage,
  type BridgeResponsePayload,
} from "./bridge";
export {
  ModuleHost,
  namespacedKey,
  type HostEvent,
  type HostState,
  type HostStats,
  type HostTransport,
  type ModuleHostOptions,
  type ModuleStorage,
} from "./host";
export {
  ModuleBridgeClient,
  type ModuleBridgeClientOptions,
  type ModuleTransport,
} from "./module-client";
