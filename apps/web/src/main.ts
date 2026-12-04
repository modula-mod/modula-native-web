// Browser entry point (stub until M1).
// renderShellMarkup is pure so it can be tested in node;
// mount() wires it into the DOM when run in a browser.
import { describeShell } from "../../../packages/api-client/src/shell";

export function renderShellMarkup(): string {
  return `<main><h1>Modula Web</h1><p>Shell scaffold — the browser client starts here.</p><pre>${describeShell()}</pre></main>`;
}

export function mount(root: { innerHTML: string }): void {
  root.innerHTML = renderShellMarkup();
}

if (typeof document !== "undefined") {
  const root = document.getElementById("root");
  if (root) mount(root);
}
