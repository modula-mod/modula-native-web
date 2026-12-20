import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BUDGETS,
  MEASURED_BASELINE,
  evaluateSizeReport,
  formatSizeReport,
  measureBuildDir,
  summariseFiles,
} from "../scripts/app-size.mjs";

// The measured baseline fixture: the real app-only build of main
// c4b02994c50597f7e65e54161636fc40f97b4c86, measured 2026-12-20 under
// modula-agent-run (see scripts/app-size.mjs for the full breakdown).
// The largest file and the remaining JS are modelled as two files so
// the per-file path is exercised at the real sizes.
function measuredBaselineReport() {
  return summariseFiles([
    { path: "nodes/2.js", bytes: 92827, gzipBytes: 28313 },
    // Remaining JS modelled as three chunks, each below the real
    // largest file, so the fixture does not invent a bigger chunk.
    ...[0, 1, 2].map((i) => ({
      path: `rest-of-js-${i}.js`,
      bytes: Math.floor((MEASURED_BASELINE.jsBytes - 92827) / 3),
      gzipBytes: Math.floor((MEASURED_BASELINE.jsGzipBytes - 28313) / 3),
    })),
    {
      path: "rest-of-js-remainder.js",
      bytes:
        MEASURED_BASELINE.jsBytes -
        92827 -
        3 * Math.floor((MEASURED_BASELINE.jsBytes - 92827) / 3),
      gzipBytes:
        MEASURED_BASELINE.jsGzipBytes -
        28313 -
        3 * Math.floor((MEASURED_BASELINE.jsGzipBytes - 28313) / 3),
    },
    {
      path: "assets/0.css",
      bytes: MEASURED_BASELINE.cssBytes,
      gzipBytes: MEASURED_BASELINE.cssGzipBytes,
    },
  ]);
}

test("budgets sit above the measured baseline, with headroom under 25%", () => {
  for (const [budget, measured] of [
    [BUDGETS.jsBytes, MEASURED_BASELINE.jsBytes],
    [BUDGETS.cssBytes, MEASURED_BASELINE.cssBytes],
    [BUDGETS.totalBytes, MEASURED_BASELINE.totalBytes],
    [BUDGETS.totalGzipBytes, MEASURED_BASELINE.totalGzipBytes],
    [BUDGETS.perFileBytes, MEASURED_BASELINE.largestFileBytes],
  ] as const) {
    assert.ok(budget > measured, `${budget} should exceed measured ${measured}`);
    assert.ok(
      budget < measured * 1.25,
      `${budget} should stay within 25% of measured ${measured}`,
    );
  }
  // The raw total cap is exactly the JS cap plus the CSS cap.
  assert.equal(BUDGETS.totalBytes, BUDGETS.jsBytes + BUDGETS.cssBytes);
});

test("the measured baseline itself passes the gate", () => {
  const report = measuredBaselineReport();
  assert.equal(report.jsBytes, MEASURED_BASELINE.jsBytes);
  assert.equal(report.cssBytes, MEASURED_BASELINE.cssBytes);
  assert.equal(report.totalBytes, MEASURED_BASELINE.totalBytes);
  assert.equal(report.totalGzipBytes, MEASURED_BASELINE.totalGzipBytes);
  assert.equal(report.largestFileBytes, MEASURED_BASELINE.largestFileBytes);
  assert.deepEqual(evaluateSizeReport(report), []);
});

test("summariseFiles ignores non-JS/CSS files and sorts largest first", () => {
  const report = summariseFiles([
    { path: "small.js", bytes: 10, gzipBytes: 8 },
    { path: "page.html", bytes: 99999, gzipBytes: 99999 },
    { path: "big.css", bytes: 500, gzipBytes: 100 },
  ]);
  assert.equal(report.totalBytes, 510);
  assert.equal(report.jsFiles, 1);
  assert.equal(report.cssFiles, 1);
  assert.equal(report.files[0].path, "big.css");
});

test("evaluateSizeReport fails totals, gzip and per-file overruns", () => {
  const over = summariseFiles([
    { path: "huge.js", bytes: BUDGETS.perFileBytes + 1, gzipBytes: 10 },
    { path: "more.js", bytes: BUDGETS.jsBytes, gzipBytes: BUDGETS.totalGzipBytes },
    { path: "style.css", bytes: BUDGETS.cssBytes + 1, gzipBytes: 10 },
  ]);
  const failures = evaluateSizeReport(over);
  assert.ok(failures.some((f) => f.includes("JS total")));
  assert.ok(failures.some((f) => f.includes("CSS total")));
  assert.ok(failures.some((f) => f.includes("JS+CSS total")));
  assert.ok(failures.some((f) => f.includes("gzip total")));
  assert.ok(failures.some((f) => f.includes("huge.js")));
});

test("evaluateSizeReport refuses an empty measurement", () => {
  const failures = evaluateSizeReport(summariseFiles([]));
  assert.equal(failures.length, 1);
  assert.ok(failures[0].includes("no JS or CSS"));
});

test("measureBuildDir measures a real directory tree", () => {
  const dir = mkdtempSync(join(tmpdir(), "app-size-"));
  try {
    mkdirSync(join(dir, "_app"), { recursive: true });
    writeFileSync(join(dir, "_app", "a.js"), "x".repeat(1000));
    writeFileSync(join(dir, "_app", "b.css"), "y".repeat(200));
    writeFileSync(join(dir, "index.html"), "z".repeat(5000));
    const report = measureBuildDir(dir);
    assert.equal(report.jsBytes, 1000);
    assert.equal(report.cssBytes, 200);
    assert.equal(report.totalBytes, 1200);
    assert.ok(report.totalGzipBytes < report.totalBytes);
    assert.deepEqual(evaluateSizeReport(report), []);
    const text = formatSizeReport(report);
    assert.ok(text.includes("_app/a.js"));
    assert.ok(text.includes("Total JS+CSS: 1200 raw"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("measureBuildDir throws on a missing directory", () => {
  assert.throws(() => measureBuildDir(join(tmpdir(), "app-size-does-not-exist-1220")));
});
