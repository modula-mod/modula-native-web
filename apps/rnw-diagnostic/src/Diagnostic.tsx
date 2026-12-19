// A diagnostic contribution written as ordinary React Native source: the
// same component the iOS host would bundle, rendered here through React
// Native Web. It has no network client, no URL, no token but its surface
// token, and no storage — everything it can do is a bridge action the
// shell granted, and refusals are shown as the host wrote them.
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { HostError, type Host } from "../../../packages/rn-host/src/client";
import { V1_ACTIONS, runV1Action, type V1Action } from "./v1-actions";

export default function Diagnostic({ host }: { host: Host }) {
  const [count, setCount] = useState<number | null>(null);
  const [note, setNote] = useState("Asking the host for my settings…");
  const [v1Results, setV1Results] = useState<Partial<Record<V1Action["id"], string>>>({});
  const dark = host.context.environment.colorScheme === "dark";

  const describe = (error: unknown) =>
    error instanceof HostError ? `${error.code} — ${error.message}` : "The host did not answer.";

  useEffect(() => {
    void (async () => {
      try {
        const values = await host.request<Record<string, unknown>>("settings.own", {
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

  // One button per rn-host-v1 action: the outcome words come back from
  // runV1Action exactly as the host answered — a refusal, an
  // unsupported answer or a placement that decided nothing is shown as
  // that, under the button that asked, never folded into success.
  const exerciseV1 = (action: V1Action) => () => {
    setV1Results((current) => ({ ...current, [action.id]: "Asking the host…" }));
    void runV1Action(host, action).then((words) =>
      setV1Results((current) => ({ ...current, [action.id]: words })),
    );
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
      <Text style={[styles.section, dark && styles.darkText]}>Bridge v1 actions</Text>
      {V1_ACTIONS.map((action) => (
        <View key={action.id} style={styles.v1Block}>
          <Pressable style={styles.button} onPress={exerciseV1(action)}>
            <Text style={styles.buttonText}>{action.label}</Text>
          </Pressable>
          <Text style={[styles.note, dark && styles.darkText]}>
            {v1Results[action.id] ?? "Not asked yet."}
          </Text>
        </View>
      ))}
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
  section: { fontSize: 17, fontWeight: "600", marginTop: 8 },
  v1Block: { gap: 6 },
  button: { paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, backgroundColor: "#2f6fed" },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
});
