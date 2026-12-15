// A diagnostic contribution written as ordinary React Native source: the
// same component the iOS host would bundle, rendered here through React
// Native Web. It has no network client, no URL, no token but its surface
// token, and no storage — everything it can do is a bridge action the
// shell granted, and refusals are shown as the host wrote them.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { HostError, type Host } from "../../../packages/rn-host/src/client";

export default function Diagnostic({ host }: { host: Host }) {
  const [count, setCount] = useState<number | null>(null);
  const [note, setNote] = useState("Asking the host for my settings…");
  const dark = host.context.environment.colorScheme === "dark";

  const describe = (error: unknown) =>
    error instanceof HostError ? `${error.code} — ${error.message}` : "The host did not answer.";

  useEffect(() => {
    void (async () => {
      try {
        const { values } = await host.request<{ values: Record<string, unknown> }>("settings.own", {
          operation: "get",
        });
        setCount(typeof values["count"] === "number" ? values["count"] : 0);
        setNote("Settings loaded from the shell.");
        await host.request("diagnostics.dataReady");
      } catch (error) {
        setNote(describe(error));
      }
    })();
  }, [host]);

  const bump = async () => {
    const next = (count ?? 0) + 1;
    try {
      await host.request("settings.own", { operation: "set", values: { count: next } });
      setCount(next);
      setNote("Saved through settings.own.");
    } catch (error) {
      setNote(describe(error));
    }
  };

  const listRecords = async () => {
    try {
      const data = await host.request("backend.records.list", { collection: "note" });
      setNote(`Records answered: ${JSON.stringify(data).slice(0, 160)}`);
    } catch (error) {
      setNote(describe(error));
    }
  };

  const act = (run: () => Promise<unknown>) => () => {
    void run().catch((error: unknown) => setNote(describe(error)));
  };

  return (
    <View style={[styles.root, dark ? styles.dark : styles.light]}>
      <Text style={[styles.title, dark && styles.darkText]}>Host diagnostic</Text>
      <Text style={[styles.body, dark && styles.darkText]}>
        {host.context.moduleID} · bridge {host.context.bridgeVersion} ·{" "}
        {host.context.signedIn ? "signed in" : "signed out"}
      </Text>
      <Text style={[styles.body, dark && styles.darkText]}>
        Count kept by the shell: {count ?? "…"}
      </Text>
      <Text style={[styles.note, dark && styles.darkText]}>{note}</Text>
      <Pressable style={styles.button} onPress={() => void bump()}>
        <Text style={styles.buttonText}>Add one and save</Text>
      </Pressable>
      <Pressable style={styles.button} onPress={() => void listRecords()}>
        <Text style={styles.buttonText}>List my records</Text>
      </Pressable>
      <Pressable
        style={styles.button}
        onPress={act(() => host.request("navigation.open", { route: "home" }))}
      >
        <Text style={styles.buttonText}>Ask the shell for home</Text>
      </Pressable>
      <Pressable style={styles.button} onPress={act(() => host.request("surface.close"))}>
        <Text style={styles.buttonText}>Close this surface</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, padding: 24, gap: 12 },
  light: { backgroundColor: "#ffffff" },
  dark: { backgroundColor: "#111111" },
  darkText: { color: "#f2f2f2" },
  title: { fontSize: 22, fontWeight: "600" },
  body: { fontSize: 15 },
  note: { fontSize: 13, opacity: 0.75 },
  button: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, backgroundColor: "#2f6fed" },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
});
