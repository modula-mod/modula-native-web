// The shell doctrine, shared with modula-native (see its README).
// The shell owns the platform. The runtime owns module rendering.
// The Greenfield backend owns product truth.
// On the web the shell runs in the browser tab; the doctrine is unchanged.
export const SHELL_DOCTRINE: readonly string[] = [
  "Modula is a native application.",
  "Modules are hosted applications.",
  "The shell owns the platform.",
  "The runtime owns module rendering.",
  "The Greenfield backend owns product truth.",
  "A module may request platform behaviour.",
  "A module may never silently take ownership of the platform application.",
];

export function describeShell(): string {
  return SHELL_DOCTRINE.join("\n");
}
