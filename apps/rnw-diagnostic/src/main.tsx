// Contribution entry harness. A real contribution build is this shape on
// every platform: register exactly ModulaContributionRoot, wait for the
// shell's surface context, render the React Native tree, then say
// diagnostics.ready — never before the tree is up, because the shell's
// watchdog trusts that signal. Native runs a full Metro plain-JS bundle
// (application/vnd.modula.react-native+javascript, React/RN runtime
// included, NativeModulaHost the only native seam); the web runs this
// separately built RNW bundle (application/vnd.modula.react-native-web+javascript)
// from the contribution's own origin, with the same root name and bridge
// envelope.
import { AppRegistry } from "react-native";
import { CONTRIBUTION_ROOT } from "../../../packages/rn-host/src/contract";
import { connectToHost } from "../../../packages/rn-host/src/client";
import Diagnostic from "./Diagnostic";

const container = document.getElementById("root");
if (!container) throw new Error("No root element");

AppRegistry.registerComponent(CONTRIBUTION_ROOT, () => Diagnostic);

connectToHost()
  .then(async (host) => {
    AppRegistry.runApplication(CONTRIBUTION_ROOT, {
      rootTag: container,
      initialProps: { host },
    });
    await host.request("diagnostics.ready");
  })
  .catch(() => {
    container.textContent = "This contribution only runs inside modula.";
  });
