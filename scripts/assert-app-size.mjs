#!/usr/bin/env node
// Built-asset size budget gate for the app-only build.
//
// scripts/assert-app-build.mjs proves the app build contains the right
// pages and no other-site markers; this script proves it has not quietly
// grown past the budgets recorded in scripts/app-size.mjs (which also
// records the measured main baseline those budgets were set from and
// why). It reports per-file and total JS/CSS sizes, raw and gzip, and
// exits 1 over budget.
//
// Standalone, intentionally NOT wired into root package.json in this
// slice: draft PR #39 already edits that file, so wiring
// (e.g. adding this to the verify:app-build chain) is a follow-up once
// #39's disposition is settled. Run it by hand after a build:
//
//   npm run build:app
//   node scripts/assert-app-size.mjs [build-dir]
//        (default: apps/web/build, relative to the repo root)

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUDGETS,
  evaluateSizeReport,
  formatSizeReport,
  measureBuildDir,
} from "./app-size.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = resolve(process.argv[2] ?? join(repoRoot, "apps/web/build"));

let report;
try {
  report = measureBuildDir(buildDir);
} catch {
  console.error(`assert-app-size: no build directory at ${buildDir}`);
  console.error("Run `npm run build:app` first.");
  process.exit(1);
}

console.log(`assert-app-size: ${buildDir}`);
console.log(formatSizeReport(report, BUDGETS));

const failures = evaluateSizeReport(report, BUDGETS);
if (failures.length > 0) {
  console.error(`assert-app-size: FAILED (${failures.length} over budget)`);
  for (const failure of failures) console.error(`  - ${failure}`);
  console.error(
    "If this growth is intended, re-measure, state the new baseline in the PR, " +
      "and raise the budget deliberately in scripts/app-size.mjs.",
  );
  process.exit(1);
}

console.log("assert-app-size: ok — built JS/CSS within the recorded budgets");
