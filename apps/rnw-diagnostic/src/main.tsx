// Contribution entry harness. A real contribution build is this shape:
// wait for the shell's surface context, render the React Native tree,
// then say diagnostics.ready — never before the tree is up, because the
// shell's watchdog trusts that signal.
import { createRoot } from "react-dom/client";
import { connectToHost } from "../../../packages/rn-host/src/client";
import Diagnostic from "./Diagnostic";

const container = document.getElementById("root");
if (!container) throw new Error("No root element");

connectToHost()
  .then(async (host) => {
    createRoot(container).render(<Diagnostic host={host} />);
    await host.request("diagnostics.ready");
  })
  .catch(() => {
    container.textContent = "This contribution only runs inside Modula.";
  });
