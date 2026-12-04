import test from "node:test";
import assert from "node:assert/strict";
import { SHELL_DOCTRINE, describeShell } from "../packages/api-client/src/shell";
import {
  buildApiUrl,
  createApiClient,
  fetchJson,
  GREENFIELD_API_ORIGIN,
} from "../packages/api-client/src/client";
import { renderShellMarkup } from "../apps/web/src/main";

test("shell doctrine is the seven shared lines", () => {
  assert.equal(SHELL_DOCTRINE.length, 7);
  assert.ok(SHELL_DOCTRINE.includes("The shell owns the platform."));
  assert.ok(SHELL_DOCTRINE.includes("The Greenfield backend owns product truth."));
  assert.ok(describeShell().includes("The runtime owns module rendering."));
});

test("api client builds the public Greenfield URLs", () => {
  assert.equal(GREENFIELD_API_ORIGIN, "https://api.modula.digital");
  assert.equal(
    buildApiUrl(GREENFIELD_API_ORIGIN, "/v1/status"),
    "https://api.modula.digital/v1/status",
  );
  assert.equal(
    buildApiUrl(GREENFIELD_API_ORIGIN, "/v1/version"),
    "https://api.modula.digital/v1/version",
  );
  const client = createApiClient();
  assert.equal(client.statusUrl, "https://api.modula.digital/v1/status");
  assert.equal(client.versionUrl, "https://api.modula.digital/v1/version");
});

test("fetchJson parses through the injected fetch", async () => {
  const body = { ok: true };
  const json = await fetchJson<{ ok: boolean }>(
    async () => ({ ok: true, status: 200, json: async () => body }),
    "https://api.modula.digital/v1/status",
  );
  assert.deepEqual(json, body);
});

test("fetchJson rejects on a failed status", async () => {
  await assert.rejects(
    fetchJson(
      async () => ({ ok: false, status: 500, json: async () => ({}) }),
      "https://api.modula.digital/v1/status",
    ),
    /500/,
  );
});

test("web entry renders the scaffold shell", () => {
  const html = renderShellMarkup();
  assert.match(html, /Modula Web/);
  assert.match(html, /The shell owns the platform\./);
});
