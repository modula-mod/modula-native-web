import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BUDGETS } from "../scripts/app-size.mjs";

// Behavioural tests for the assert-app-size CLI wrapper
// (scripts/assert-app-size.mjs). tests/app-size.test.ts covers the
// budget logic in scripts/app-size.mjs by importing it directly; this
// file covers the wrapper itself — argv build-dir resolution, the
// missing-build path, printing the formatted report, and the exit
// codes — by running the real CLI as a child process against fixture
// directories. The CLI is standalone: it is intentionally not wired
// into package.json (that wiring waits on draft PR #39's disposition),
// and these tests do not change that.

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(root, "scripts", "assert-app-size.mjs");

function runCli(buildDir: string) {
  return spawnSync(process.execPath, [cli, buildDir], {
    encoding: "utf8",
  });
}

function fixtureDir() {
  return mkdtempSync(join(tmpdir(), "app-size-cli-"));
}

test("a missing build directory exits 1 and names the remedy", () => {
  const missing = join(tmpdir(), "app-size-cli-does-not-exist-1221");
  const result = runCli(missing);
  assert.equal(result.status, 1);
  const output = `${result.stdout}\n${result.stderr}`;
  assert.ok(output.includes("no build directory at"));
  assert.ok(output.includes(missing));
  assert.ok(output.includes("Run `npm run build:app` first."));
});

test("a tiny within-budget build dir exits 0 and prints the report", () => {
  const dir = fixtureDir();
  try {
    mkdirSync(join(dir, "_app"), { recursive: true });
    writeFileSync(join(dir, "_app", "a.js"), "x".repeat(1000));
    writeFileSync(join(dir, "_app", "b.css"), "y".repeat(200));
    const result = runCli(dir);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`assert-app-size: ${dir}`));
    assert.ok(result.stdout.includes("file bytes (raw / gzip):"));
    assert.ok(result.stdout.includes("_app/a.js"));
    assert.ok(result.stdout.includes("Total JS+CSS: 1200 raw"));
    assert.ok(
      result.stdout.includes(
        "assert-app-size: ok — built JS/CSS within the recorded budgets",
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a file over the per-file budget exits 1 and prints the failure", () => {
  const dir = fixtureDir();
  try {
    writeFileSync(join(dir, "huge.js"), "x".repeat(BUDGETS.perFileBytes + 1));
    const result = runCli(dir);
    assert.equal(result.status, 1);
    const output = `${result.stdout}\n${result.stderr}`;
    assert.ok(output.includes("Total JS+CSS:"));
    assert.ok(output.includes("assert-app-size: FAILED"));
    assert.ok(output.includes("huge.js"));
    assert.ok(output.includes("over the per-file budget"));
    assert.ok(
      output.includes(
        "If this growth is intended, re-measure, state the new baseline in the PR, " +
          "and raise the budget deliberately in scripts/app-size.mjs.",
      ),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
