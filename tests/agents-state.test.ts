import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// AGENTS.md §State once described a repo that no longer exists: it
// reported the first two slices as the present and said there was no
// module runtime. These stale strings must not return; the section is
// rewritten to the verifiable present instead, with no bare test count
// pinned (a pinned count goes stale silently).
const agents = readFileSync("AGENTS.md", "utf8");

test("AGENTS.md state section carries no stale M1/M2-era strings", () => {
  assert.ok(!agents.includes("No module runtime yet"));
  assert.ok(!agents.includes("M1 done (2026-12-04"));
  assert.ok(!agents.includes("44 tests"));
});
