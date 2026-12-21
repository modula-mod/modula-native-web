import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Package metadata guard, in the repo's read-the-source style.
// The web package description and the root layout comment once described
// the M1 shell long after the package had grown past it; these assertions
// keep the stale framing from returning, and pin the one fact in the
// layout file that must not change: every default-site page prerenders.

const pkg = JSON.parse(readFileSync("apps/web/package.json", "utf8")) as {
  description?: string;
};
const layout = readFileSync("apps/web/src/routes/+layout.js", "utf8");

test("the web package description does not claim the M1 shell", () => {
  assert.equal(typeof pkg.description, "string");
  assert.ok(pkg.description && pkg.description.length > 0);
  assert.ok(!pkg.description?.includes("(M1: shell + auth)"));
  assert.ok(!pkg.description?.includes("M1"));
});

test("the root layout comment does not claim M1 pages", () => {
  assert.ok(!layout.includes("All M1 pages"));
  assert.ok(!layout.includes("M1"));
});

test("the root layout still prerenders every page", () => {
  assert.ok(layout.includes("export const prerender = true;"));
});
