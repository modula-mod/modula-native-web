// Static QA gate: contrast, RTL, motion and (when a build exists) budgets.
//
//   node scripts/qa/static.mjs [--build apps/web/build] [--strict] [--json]
//
// Default: fails on a NEW contrast failure, a known one worsening below
// its measured floor, a system-dark/dark token drift,
// or a blown budget. Known contrast failures (lib.mjs, measured 2026-12-15,
// owned by the token/design-contract owners) are printed every run so they
// are never forgotten, and --strict fails on those too — that is the mode to
// switch CI to once the token fix lands. RTL and motion gaps are reported,
// not gated: shell.css has several owners in the v4 train and a gate that
// fails on another slice's centring would only teach people to skip it.
import { existsSync, readFileSync } from "node:fs";
import { auditBoot, auditBundle, auditContrast, auditMotion, auditPhysical, classifyContrastFailures, KNOWN_CONTRAST_FAILURES } from "./lib.mjs";

const args = process.argv.slice(2);
const strict = args.includes("--strict");
const json = args.includes("--json");
const buildAt = args.indexOf("--build");
const buildDir = buildAt >= 0 ? args[buildAt + 1] : "apps/web/build";
const cssPath = "apps/web/src/lib/app/shell.css";

// R0 tokens, then shell, then surfaces: the cascade the app imports.
// Surfaces joined the audit when the component <style> blocks consolidated
// into styles/surfaces.css -- their RTL and motion rules are measured now,
// not invisible in scoped blocks.
const css = readFileSync("apps/web/src/lib/app/styles/tokens.css", "utf8") + readFileSync(cssPath, "utf8")
  + readFileSync("apps/web/src/lib/app/styles/surfaces.css", "utf8");
const contrast = auditContrast(css);
const { known, fresh, worsened } = classifyContrastFailures(contrast.failures);
const fixed = [...KNOWN_CONTRAST_FAILURES.keys()].filter((k) => !contrast.failures.some((f) => f.key === k));
const physical = auditPhysical(css);
const motion = auditMotion(css);
const boot = auditBoot(readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8"));
const bundle = existsSync(`${buildDir}/index.html`) ? auditBundle(buildDir) : null;

const failures = [
  ...fresh.map((f) => `new contrast failure: ${f.key} ${f.ratio}:1 < ${f.min}:1`),
  ...worsened.map((f) => `known contrast failure worsened: ${f.key} ${f.ratio}:1, floor ${f.floor}:1 (needs ${f.min}:1)`),
  ...(strict ? known.map((f) => `known contrast failure: ${f.key} ${f.ratio}:1 < ${f.min}:1`) : []),
  ...contrast.mirror.map((m) => `system dark drift: ${m}`),
  ...(bundle?.failures ?? []),
];

if (json) {
  console.log(JSON.stringify({ contrast: { rows: contrast.rows.length, known, fresh, worsened, fixed },
    physical: { directional: physical.directional.length, centring: physical.centring.length, logical: physical.logical },
    motion, boot, bundle, failures }, null, 2));
} else {
  console.log(`contrast: ${contrast.rows.length} pairs (8 themes), ${known.length} known failures, ${fresh.length} new, ${worsened.length} worsened, ${fixed.length} fixed since baseline`);
  for (const f of known) console.log(`  known  ${f.key}  ${f.ratio}:1 (needs ${f.min}:1)`);
  for (const k of fixed) console.log(`  fixed  ${k} — remove it from KNOWN_CONTRAST_FAILURES`);
  console.log(`rtl: ${physical.directional.length} directional physical properties, ${physical.centring.length} centring, ${physical.logical} logical uses (shell.css)`);
  for (const d of physical.directional) console.log(`  ${cssPath}:${d.line} ${d.prop}: ${d.value}`);
  console.log(`motion: ${motion.checks.filter((c) => c.ok).length}/${motion.checks.length} checks; missing: ${motion.missing.join(", ") || "none"}`);
  console.log(`boot: Shell onMount fires ${boot.loaders.length} loaders (${boot.loaders.join(", ")}); eager views ${boot.eager.join(", ")}; lazy ${boot.lazy.join(", ") || "none"}${boot.discoverOnBoot ? "; DISCOVER ON HOME BOOT (D5 gate: zero)" : ""}`);
  if (bundle) {
    console.log(`bundle: initial ${bundle.initialGzip} gzip (${bundle.initialFiles} files, budget ${bundle.budgets.initialGzip}), ` +
      `css ${bundle.cssGzip} (budget ${bundle.budgets.cssGzip}), ${bundle.lazyChunks} lazy chunks, ` +
      `largest lazy ${bundle.largestLazy?.gzip ?? 0} (budget ${bundle.budgets.chunkGzip}), total ${bundle.totalGzip}, webfonts ${bundle.webfonts.length}`);
  } else {
    console.log(`bundle: no build at ${buildDir} — run npm run build:app first (budgets not checked)`);
  }
  for (const f of failures) console.error(`FAIL ${f}`);
  console.log(failures.length ? `qa static: ${failures.length} failure(s)` : "qa static: ok (known gaps above are filed, not hidden)");
}
process.exit(failures.length ? 1 : 0);
