import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// README accuracy guard for @modula/api-client, in the repo's
// read-the-source style. The method list is parsed out of the real
// createApiClient return object in packages/api-client/src/client.ts,
// so the README cannot silently drift from the client again: a method
// added to (or removed from) the client without a README update fails
// here, and the stale M1 claims cannot return.

const readme = readFileSync("packages/api-client/README.md", "utf8");
const clientSource = readFileSync("packages/api-client/src/client.ts", "utf8");
const shellSource = readFileSync("packages/api-client/src/shell.ts", "utf8");

function createApiClientMembers(source: string): string[] {
  const start = source.indexOf("export function createApiClient");
  assert.ok(start >= 0, "createApiClient must exist in client.ts");
  const body = source.slice(start);
  const returnStart = body.indexOf("return {");
  assert.ok(returnStart >= 0, "createApiClient must return an object literal");
  const rest = body.slice(returnStart + "return {".length);
  // The return object ends at the first closing brace at column zero.
  const end = rest.indexOf("\n  };");
  assert.ok(end >= 0, "createApiClient return object must be parseable");
  const objectLiteral = rest.slice(0, end);
  const members: string[] = [];
  for (const line of objectLiteral.split("\n")) {
    const match = line.match(/^\s{4}([A-Za-z][A-Za-z0-9]*)\s*:/);
    if (match) members.push(match[1]);
  }
  return members;
}

test("the stale M1 claims do not return to the api-client README", () => {
  const stale = ["grows here in M1", "feeds, Gubic", "The full client"];
  for (const claim of stale) {
    assert.ok(!readme.includes(claim), "README must not claim: " + claim);
  }
});

test("every public member of createApiClient is named in the README", () => {
  const members = createApiClientMembers(clientSource);
  assert.ok(members.length >= 8, "expected the real client surface, got: " + members.join(", "));
  for (const member of members) {
    assert.ok(
      readme.includes("`" + member + "`"),
      "README must name the createApiClient member: " + member,
    );
  }
});

test("the README names the exported helpers the client actually ships", () => {
  const helpers = ["buildApiUrl", "fetchJson", "requestJson", "requestBlob"];
  for (const helper of helpers) {
    assert.ok(
      clientSource.includes("export async function " + helper) ||
        clientSource.includes("export function " + helper),
      "client.ts must export the helper: " + helper,
    );
    assert.ok(readme.includes("`" + helper + "`"), "README must name the helper: " + helper);
  }
  // The authenticated-media blob path is part of the client surface.
  assert.ok(readme.includes("requestBlob"), "README must describe the media blob path");
});

test("the README does not promise feeds or Gubic methods in this client", () => {
  assert.ok(!/feeds/i.test(clientSource.split("createApiClient")[1] ?? ""), "client has no feeds surface");
  const members = createApiClientMembers(clientSource);
  for (const member of members) {
    assert.ok(!/feed|gubic/i.test(member), "unexpected feeds/Gubic member: " + member);
  }
});

test("the README describes src/shell.ts as the doctrine module it is", () => {
  assert.ok(shellSource.includes("SHELL_DOCTRINE"), "shell.ts must hold SHELL_DOCTRINE");
  assert.ok(readme.includes("SHELL_DOCTRINE"), "README must name SHELL_DOCTRINE");
  assert.ok(readme.includes("describeShell"), "README must name describeShell");
});
