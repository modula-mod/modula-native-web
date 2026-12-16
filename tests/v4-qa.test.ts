// B15 QA/speed/a11y. These import the real scripts/qa maths and read the
// real shell.css / Shell.svelte / primitives — a re-implementation in the
// test, or a copied token table, would stay green while the app drifted.
// Known contrast failures are baselined in lib.mjs with their measured
// ratios; this suite fails on a NEW failure and never on a fix.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BUDGETS, KNOWN_CONTRAST_FAILURES, THEMES, auditBoot, auditBundle,
  auditContrast, auditMotion, auditPhysical, classifyContrastFailures, contrastRatio, parseColour,
  parseTokens,
} from "../scripts/qa/lib.mjs";

// R0 moved the tokens out of shell.css; the audit reads the cascade shell
// actually imports, or the combination silently measures no themes at all.
const css = readFileSync("apps/web/src/lib/app/styles/tokens.css", "utf8")
  + readFileSync("apps/web/src/lib/app/shell.css", "utf8")
  + readFileSync("apps/web/src/lib/app/styles/surfaces.css", "utf8");
const shell = readFileSync("apps/web/src/lib/app/Shell.svelte", "utf8");
const sectionState = readFileSync("apps/web/src/lib/app/SectionState.svelte", "utf8");
const brand = readFileSync("apps/web/src/lib/app/Brand.svelte", "utf8");

test("contrast maths is WCAG, checked against known ratios", () => {
  assert.equal(Math.round(contrastRatio("#000000", "#ffffff")!), 21);
  assert.equal(contrastRatio("#369caa", "#369caa"), 1);
  // The filled-accent failure the design map measured by hand.
  assert.equal(Math.round(contrastRatio("#ffffff", "#369caa")! * 100) / 100, 3.23);
  assert.equal(Math.round(contrastRatio("#ffffff", "#2b7f8c")! * 100) / 100, 4.65);
  assert.equal(contrastRatio("not-a-colour", "#fff"), null);
  assert.deepEqual(parseColour("#fff"), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(parseColour("rgb(54 156 170 / 0.12)"), { r: 54, g: 156, b: 170, a: 0.12 });
  // A translucent tint composites over its backdrop instead of pretending
  // to be the opaque accent.
  assert.ok(contrastRatio("rgb(0 0 0 / 0.5)", "#ffffff")! < 5);
});

test("all eight themes parse from shell.css and define the tokens text needs", () => {
  const { themes } = parseTokens(css);
  assert.deepEqual(Object.keys(themes), THEMES);
  for (const name of THEMES) {
    for (const token of ["--canvas", "--surface", "--elevated", "--text-1", "--text-2",
      "--text-3", "--accent", "--accent-strong", "--on-accent", "--danger"]) {
      assert.ok(themes[name][token], `${name} ${token}`);
    }
    // The brand accent is the design contract's, in every theme.
    assert.equal(themes[name]["--accent"], "#369caa", name);
  }
  assert.equal(themes.oled["--canvas"], "#000000");
});

test("body text passes 4.5:1 everywhere; no new contrast failure appears", () => {
  const { rows, failures, mirror } = auditContrast(css);
  assert.equal(rows.length, 8 * 18);
  assert.deepEqual(mirror, [], "prefers-color-scheme dark must mirror the dark theme");
  const body = rows.filter((r) => r.fg.startsWith("--text-"));
  assert.deepEqual(body.filter((r) => !r.pass), []);
  const fresh = failures.filter((f) => !KNOWN_CONTRAST_FAILURES.has(f.key));
  assert.deepEqual(fresh, [], `new contrast failures: ${fresh.map((f) => `${f.key} ${f.ratio}`).join(", ")}`);
  // The baseline is honest, not padded: every entry is a pair we measure.
  for (const key of KNOWN_CONTRAST_FAILURES.keys()) assert.ok(rows.some((r) => r.key === key), key);
});

test("a fixed token leaves the baseline quietly, a broken one is caught", () => {
  const fixed = css.replace("--accent-strong: #2b7f8c;", "--accent-strong: #14525c;");
  assert.ok(auditContrast(fixed).failures.length < auditContrast(css).failures.length);
  const broken = css.replace("--text-1: #11161b;", "--text-1: #c9d2d9;");
  const fresh = auditContrast(broken).failures.filter((f) => !KNOWN_CONTRAST_FAILURES.has(f.key));
  assert.ok(fresh.some((f) => f.key === "light --text-1 on --canvas"));
});

test("RTL audit separates directional properties from centring", () => {
  const sample = [
    ".a { margin-left: auto; }",
    ".b { left: 50%; }",
    ".c { left: 0; right: 0; }",
    ".d { padding-inline-start: 8px; text-align: start; }",
    ".e { text-align: left; }",
    ".f { right: 4px; } /* qa: physical-ok */",
    ".g { border-inline-end: 1px solid red; }",
    ".h { left: 0; }", // a lone physical edge: directional, not centring
    ".i { right: 0; }",
  ].join("\n");
  const audit = auditPhysical(sample);
  assert.deepEqual(audit.directional.map((d) => d.prop), ["margin-left", "text-align", "left", "right"]);
  assert.equal(audit.centring.length, 3);
  assert.ok(audit.logical >= 3);
  // The real file: reported with line numbers, and logical properties exist.
  const real = auditPhysical(css);
  assert.ok(real.logical > 0);
  assert.ok(real.directional.every((d) => d.line > 0 && d.prop));
});

test("motion audit names what the account setting does not yet stop", () => {
  const { checks, missing } = auditMotion(css);
  assert.equal(checks.find((c) => c.id === "os-reduced-motion")?.ok, true);
  assert.equal(checks.find((c) => c.id === "account-reduce-transparency")?.ok, true);
  assert.ok(Array.isArray(missing));
  const complete = `${css}
:root[data-reduce-motion] .skeleton-line, :root[data-reduce-motion] .tab-bar { animation: none; }
:root[data-reduce-motion] { scroll-behavior: auto; }
@media (forced-colors: active) { .rail { border: 1px solid CanvasText; } }`;
  assert.deepEqual(auditMotion(complete).missing, []);
});

test("boot audit reads Shell's real mount loaders and eager views", () => {
  const boot = auditBoot(shell);
  assert.ok(boot.loaders.length > 0, JSON.stringify(boot));
  assert.ok(boot.eager.includes("Brand"));
  assert.ok(boot.lazy.length > 0, "Dispatch/Surfaces lazy imports should be visible");
  const quiet = auditBoot('  import Brand from "./Brand.svelte";\n  onMount(() => {\n    void loadMe();\n  });');
  assert.deepEqual(quiet.loaders, ["loadMe"]);
  assert.equal(quiet.discoverOnBoot, false);
});

test("bundle budgets count what index.html references, not the whole build", () => {
  const dir = mkdtempSync(join(tmpdir(), "qa-bundle-"));
  mkdirSync(join(dir, "_app/immutable/chunks"), { recursive: true });
  mkdirSync(join(dir, "_app/immutable/assets"), { recursive: true });
  writeFileSync(join(dir, "_app/immutable/chunks/main.js"), "export const a=1;".repeat(50));
  writeFileSync(join(dir, "_app/immutable/chunks/lazy.js"), "export const b=2;".repeat(50));
  writeFileSync(join(dir, "_app/immutable/assets/0.css"), ":root{--canvas:#fff}");
  // Referenced twice on purpose: modulepreload plus the import list.
  writeFileSync(join(dir, "index.html"),
    '<link href="/_app/immutable/chunks/main.js"><link href="/_app/immutable/assets/0.css">' +
    '<script>import("/_app/immutable/chunks/main.js")</script>');
  const report = auditBundle(dir);
  assert.equal(report.initialFiles, 2);
  assert.equal(report.lazyChunks, 1);
  assert.ok(report.initialGzip < report.totalGzip);
  assert.deepEqual(report.failures, []);
  assert.ok(auditBundle(dir, { ...BUDGETS, initialGzip: 10 }).failures.length > 0);
  writeFileSync(join(dir, "font.woff2"), "x");
  assert.ok(auditBundle(dir).failures.some((f) => f.includes("webfont")));
});

test("budgets are the design map's, not whatever the build happens to be", () => {
  assert.deepEqual(BUDGETS, { initialGzip: 130_000, chunkGzip: 45_000, cssGzip: 18_000 });
});

test("SectionState: skeleton is announced once, motion stops, errors wrap", () => {
  assert.match(sectionState, /role="status" aria-busy="true"/);
  assert.match(sectionState, /aria-hidden="true"/);
  // Its styles live in styles/surfaces.css now (one CSS file, not fifteen).
  assert.match(css, /:root\[data-reduce-motion\] \.skeleton-dot/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.match(css, /forced-colors: active/);
  assert.match(css, /overflow-wrap: anywhere/);
  assert.match(sectionState, /dir="auto"/);
  // Error is an alert, empty is not; retry stays a real 44px button.
  assert.match(sectionState, /kind === "error" \? "alert" : "status"/);
  assert.match(sectionState, /class="button secondary"/);
  assert.doesNotMatch(sectionState, /\{@html\}/);
});

test("Brand: real assets, never mirrored, box reserved before it loads", () => {
  assert.match(brand, /dir="ltr"/);
  assert.match(brand, /modula-flower\.png/);
  assert.match(brand, /modula-wordmark\.svg/);
  assert.match(brand, /modula-wordmark-dark\.svg/);
  assert.match(brand, /width="297" height="83"/);
  assert.match(brand, /decoding="async"/);
  assert.doesNotMatch(brand, /scaleX\(-1\)/);
  // No HTML-text logo sneaking back in.
  assert.doesNotMatch(brand, />\s*modula\s*</);
});

test("the screenshot harness intercepts the API and labels itself fixture", () => {
  const harness = readFileSync("scripts/qa/screenshots.mjs", "utf8");
  assert.match(harness, /api\.modula\.digital/);
  assert.match(harness, /FIXTURE PROOF ONLY/);
  assert.match(harness, /QA_UNHANDLED/);
  assert.match(harness, /320/);
  assert.match(harness, /reducedMotion/);
  // It must never be able to reach production data by falling through.
  assert.doesNotMatch(harness, /route\.continue\(\)/);
});

test("a known contrast failure has a floor: worsening gates, rounding does not", () => {
  const row = (ratio: number | null) => ({ theme: "light", fg: "--on-accent", bg: "--accent",
    min: 4.5, ratio, pass: false, key: "light --on-accent on --accent" });
  // The real baseline floors are the measured ratios, exactly.
  for (const f of auditContrast(css).failures)
    assert.equal(KNOWN_CONTRAST_FAILURES.get(f.key), f.ratio, f.key);
  assert.equal(classifyContrastFailures([row(3.23)]).known.length, 1);
  assert.equal(classifyContrastFailures([row(3.22)]).known.length, 1); // one rounding step
  assert.equal(classifyContrastFailures([row(4.4)]).known.length, 1); // better, still known
  const worse = classifyContrastFailures([row(3.21)]);
  assert.deepEqual([worse.known.length, worse.worsened.length, worse.worsened[0]?.floor], [0, 1, 3.23]);
  assert.equal(classifyContrastFailures([row(1.05)]).worsened.length, 1); // near 1:1 never passes
  assert.equal(classifyContrastFailures([row(null)]).worsened.length, 1); // unmeasurable never passes
  // End to end: recoloured tokens that worsen a listed pair are caught.
  const regressed = css.replaceAll("--accent: #369caa;", "--accent: #9fd3dc;");
  assert.ok(classifyContrastFailures(auditContrast(regressed).failures).worsened.length > 0);
});

test("the bundle gate fails when it cannot see the initial load", () => {
  const make = (html: string, files: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), "qa-bundle-empty-"));
    mkdirSync(join(dir, "_app/immutable/chunks"), { recursive: true });
    mkdirSync(join(dir, "_app/immutable/assets"), { recursive: true });
    for (const f of files) writeFileSync(join(dir, f), "x".repeat(40));
    writeFileSync(join(dir, "index.html"), html);
    return auditBundle(dir);
  };
  const js = "_app/immutable/chunks/main.js", cssFile = "_app/immutable/assets/0.css";
  // No references at all (asset pattern changed): 0 initial bytes must fail.
  const none = make("<html><script src='/assets/main.js'></script></html>", [js, cssFile]);
  assert.equal(none.initialGzip, 0);
  assert.ok(none.failures.some((f) => f.includes("cannot be measured")), JSON.stringify(none.failures));
  // A referenced file that is not in the build.
  const missing = make(`<link href="/${js}"><link href="/${cssFile}">`, [js]);
  assert.deepEqual(missing.missingInitial, [cssFile]);
  assert.ok(missing.failures.some((f) => f.includes("missing")));
  // JS without CSS, and CSS without JS, are both unmeasurable initial loads.
  assert.ok(make(`<link href="/${js}">`, [js, cssFile]).failures.some((f) => f.includes("no initial CSS")));
  assert.ok(make(`<link href="/${cssFile}">`, [js, cssFile]).failures.some((f) => f.includes("no initial JS")));
  assert.deepEqual(make(`<link href="/${js}"><link href="/${cssFile}">`, [js, cssFile]).failures, []);
});
