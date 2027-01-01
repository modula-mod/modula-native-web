// Built-asset size budgets for the app-only build (modula web).
//
// Why this exists: scripts/assert-app-build.mjs proves an app-only build
// contains the right pages and none of the other site's markers, but it
// never measures a byte. A JS or CSS regression could therefore grow the
// app silently. This module is the measurement + budget logic behind
// scripts/assert-app-size.mjs; the CLI there is a thin wrapper so the
// logic stays importable and unit-tested (tests/app-size.test.ts).
//
// Measured baseline (do not change these numbers without re-measuring):
//   Build:  `npm run build:app` on main
//           c4b02994c50597f7e65e54161636fc40f97b4c86, 2026-12-20,
//           run under modula-agent-run on the VPS.
//   Output: apps/web/build — 17 JS files, 1 CSS file.
//     JS   total  289,484 bytes raw /  99,943 bytes gzip
//     CSS  total   55,043 bytes raw /  11,148 bytes gzip
//     JS+CSS      344,527 bytes raw / 111,091 bytes gzip
//     Largest single file: 92,827 bytes raw
//       (_app/immutable/nodes/2.*.js, the app home page chunk)
//     CSS file: 55,043 bytes raw / 11,148 bytes gzip
//       (_app/immutable/assets/0.*.css)
//
// Budget reasoning: each budget is the measured baseline plus roughly
// 15% headroom, rounded up. That is enough for ordinary feature work in
// one PR; anything bigger must re-measure, state the new baseline in the
// PR, and raise the budget deliberately here — never silently. Gzip is
// budgeted on the combined JS+CSS total because that is what the network
// actually transfers; raw totals and per-file caps catch the cases gzip
// would hide (one ballooning chunk, CSS growth masked by JS shrinkage).

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gzipSync } from "node:zlib";

export const MEASURED_BASELINE = Object.freeze({
  base: "c4b02994c50597f7e65e54161636fc40f97b4c86",
  date: "2026-12-20",
  jsFiles: 17,
  cssFiles: 1,
  jsBytes: 289484,
  jsGzipBytes: 99943,
  cssBytes: 55043,
  cssGzipBytes: 11148,
  totalBytes: 344527,
  totalGzipBytes: 111091,
  largestFileBytes: 92827,
});

export const BUDGETS = Object.freeze({
  // Measured 289,484 raw JS; +~15% headroom.
  jsBytes: 332000,
  // Measured 55,043 raw CSS; +~15% headroom.
  cssBytes: 63000,
  // Measured 344,527 raw JS+CSS; sum of the two caps above.
  totalBytes: 395000,
  // Measured 111,091 gzip JS+CSS; +~15% headroom.
  totalGzipBytes: 127000,
  // Measured largest file 92,827 raw; +~15% headroom. Applies to any
  // single JS or CSS file, so one chunk cannot balloon unnoticed.
  perFileBytes: 107000,
});

function kindOf(path) {
  if (path.endsWith(".js")) return "js";
  if (path.endsWith(".css")) return "css";
  return null;
}

/** Summarise [{ path, bytes, gzipBytes }] into per-kind and total sizes. */
export function summariseFiles(files) {
  const report = {
    files: files.filter((f) => kindOf(f.path) !== null).sort((a, b) => b.bytes - a.bytes),
    jsFiles: 0,
    cssFiles: 0,
    jsBytes: 0,
    jsGzipBytes: 0,
    cssBytes: 0,
    cssGzipBytes: 0,
    totalBytes: 0,
    totalGzipBytes: 0,
    largestFileBytes: 0,
  };
  for (const file of files) {
    const kind = kindOf(file.path);
    if (!kind) continue;
    report.totalBytes += file.bytes;
    report.totalGzipBytes += file.gzipBytes;
    report.largestFileBytes = Math.max(report.largestFileBytes, file.bytes);
    if (kind === "js") {
      report.jsFiles += 1;
      report.jsBytes += file.bytes;
      report.jsGzipBytes += file.gzipBytes;
    } else {
      report.cssFiles += 1;
      report.cssBytes += file.bytes;
      report.cssGzipBytes += file.gzipBytes;
    }
  }
  return report;
}

/** Return a list of human-readable budget failures (empty = within budget). */
export function evaluateSizeReport(report, budgets = BUDGETS) {
  const failures = [];
  if (report.jsFiles + report.cssFiles === 0) {
    failures.push("no JS or CSS files measured — is this a real app build?");
    return failures;
  }
  if (report.jsBytes > budgets.jsBytes) {
    failures.push(`JS total ${report.jsBytes} bytes exceeds budget ${budgets.jsBytes}`);
  }
  if (report.cssBytes > budgets.cssBytes) {
    failures.push(`CSS total ${report.cssBytes} bytes exceeds budget ${budgets.cssBytes}`);
  }
  if (report.totalBytes > budgets.totalBytes) {
    failures.push(`JS+CSS total ${report.totalBytes} bytes exceeds budget ${budgets.totalBytes}`);
  }
  if (report.totalGzipBytes > budgets.totalGzipBytes) {
    failures.push(
      `JS+CSS gzip total ${report.totalGzipBytes} bytes exceeds budget ${budgets.totalGzipBytes}`,
    );
  }
  for (const file of report.files) {
    if (file.bytes > budgets.perFileBytes) {
      failures.push(
        `file ${file.path} is ${file.bytes} bytes, over the per-file budget ${budgets.perFileBytes}`,
      );
    }
  }
  return failures;
}

function walk(dir) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walk(full));
    else if (entry.isFile()) files.push(full);
  }
  return files;
}

/** Measure every .js/.css file under a build directory (raw + gzip bytes). */
export function measureBuildDir(buildDir) {
  if (!existsSync(buildDir) || !statSync(buildDir).isDirectory()) {
    throw new Error(`no build directory at ${buildDir}`);
  }
  const files = walk(buildDir)
    .filter((file) => kindOf(file) !== null)
    .map((file) => {
      const bytes = readFileSync(file);
      return {
        path: relative(buildDir, file),
        bytes: bytes.length,
        gzipBytes: gzipSync(bytes, { level: 9 }).length,
      };
    });
  return summariseFiles(files);
}

/** Render the per-file + totals report printed by the CLI. */
export function formatSizeReport(report, budgets = BUDGETS) {
  const lines = ["file bytes (raw / gzip):"];
  for (const file of report.files) {
    lines.push(`  ${file.path}  ${file.bytes} / ${file.gzipBytes}`);
  }
  lines.push(
    `JS:  ${report.jsFiles} files, ${report.jsBytes} raw / ${report.jsGzipBytes} gzip (budget ${budgets.jsBytes} raw)`,
    `CSS: ${report.cssFiles} files, ${report.cssBytes} raw / ${report.cssGzipBytes} gzip (budget ${budgets.cssBytes} raw)`,
    `Total JS+CSS: ${report.totalBytes} raw / ${report.totalGzipBytes} gzip (budgets ${budgets.totalBytes} raw / ${budgets.totalGzipBytes} gzip)`,
    `Per-file budget: ${budgets.perFileBytes} raw (largest measured ${report.largestFileBytes})`,
  );
  return lines.join("\n");
}
