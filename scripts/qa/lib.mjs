// Shared, dependency-free QA maths for the web app (B15, web v4).
//
// Everything here is pure and unit-tested (tests/v4-qa.test.ts): WCAG 2.2
// contrast from the real design tokens in shell.css, physical-property
// (RTL) and motion audits of that same file, and gzip bundle budgets over a
// built app directory. No network, no fixtures, no invented numbers — the
// CLIs in this directory only read files the caller points them at.
import { gzipSync } from "node:zlib";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

export const THEMES = ["light", "paper", "dark", "dim", "oled", "midnight", "forest", "plum"];

/** Budgets from the v4 design map (D5 gates). Bytes are gzip bytes. */
export const BUDGETS = {
  // JS+CSS referenced by index.html. Scaffold 988b2d9 measured ~97 KB.
  initialGzip: 130_000,
  // Any single lazy chunk. Heavy views must stay lazy and stay small.
  chunkGzip: 45_000,
  // All CSS in the build; one design system, no webfont.
  cssGzip: 18_000,
};

/** Parse `#rgb`, `#rrggbb` and `rgb(r g b / a)` / `rgb(r,g,b)`. Null otherwise. */
export function parseColour(value) {
  if (!value) return null;
  const v = String(value).trim().toLowerCase();
  const hex = v.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
  if (hex) {
    const h = hex[1].length === 3 ? [...hex[1]].map((c) => c + c).join("") : hex[1];
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  const rgb = v.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[/,]\s*([\d.]+%?))?\s*\)$/);
  if (rgb) {
    let a = rgb[4] === undefined ? 1 : parseFloat(rgb[4]);
    if (rgb[4]?.endsWith("%")) a /= 100;
    return { r: +rgb[1], g: +rgb[2], b: +rgb[3], a };
  }
  return null;
}

/** Composite a possibly-translucent colour over an opaque backdrop. */
export function over(fg, bg) {
  if (!fg || !bg) return null;
  if (fg.a >= 1) return { ...fg, a: 1 };
  const mix = (f, b) => Math.round(f * fg.a + b * (1 - fg.a));
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 };
}

function luminance({ r, g, b }) {
  const lin = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG 2.2 contrast ratio, 1..21. Translucent foregrounds composite first. */
export function contrastRatio(fgValue, bgValue) {
  const bg = parseColour(bgValue);
  const fg = over(parseColour(fgValue), bg);
  if (!fg || !bg) return null;
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
}

function declarations(block) {
  const out = {};
  for (const m of block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

/**
 * Design tokens per theme, read from shell.css itself so the audit can never
 * drift from what ships. `:root` is the light base; each
 * `:root[data-theme="x"]` block overlays it. The `prefers-color-scheme`
 * block is deliberately not a theme — it must mirror `dark`, and
 * `systemDarkMirrorsDark` checks that instead of assuming it.
 */
export function parseTokens(css) {
  const base = css.match(/(?:^|\n):root\s*\{([^}]*)\}/);
  if (!base) throw new Error("shell.css: no :root token block found");
  const root = declarations(base[1]);
  const themes = {};
  for (const name of THEMES) {
    const m = css.match(new RegExp(`:root\\[data-theme="${name}"\\]\\s*\\{([^}]*)\\}`));
    themes[name] = { ...root, ...(m ? declarations(m[1]) : {}) };
  }
  const sys = css.match(/:root:not\(\[data-theme\]\)\s*\{([^}]*)\}/);
  return { root, themes, systemDark: sys ? { ...root, ...declarations(sys[1]) } : null };
}

export function systemDarkMirrorsDark(tokens) {
  if (!tokens.systemDark) return ["no prefers-color-scheme :root block"];
  const keys = ["--canvas", "--surface", "--elevated", "--text-1", "--text-2", "--text-3"];
  return keys.filter((k) => tokens.systemDark[k] !== tokens.themes.dark[k])
    .map((k) => `${k}: system ${tokens.systemDark[k]} != dark ${tokens.themes.dark[k]}`);
}

/**
 * The pairs people actually read. Text is 4.5:1; the focus ring is a UI
 * component at 3:1. `--accent` as a *fill* under white text is included on
 * purpose: it is the known 3.23:1 failure the design contract has to settle
 * (see docs/web-qa.md), not something to hide by not measuring it.
 */
export const CONTRAST_PAIRS = [
  ...["--text-1", "--text-2", "--text-3"].flatMap((fg) =>
    ["--canvas", "--surface", "--elevated"].map((bg) => ({ fg, bg, min: 4.5 }))),
  { fg: "--accent-strong", bg: "--canvas", min: 4.5 },
  { fg: "--accent-strong", bg: "--surface", min: 4.5 },
  { fg: "--on-accent", bg: "--accent", min: 4.5 },
  { fg: "--on-accent", bg: "--accent-strong", min: 4.5 },
  { fg: "--lavender-deep", bg: "--lavender-stage", min: 4.5 },
  { fg: "--danger", bg: "--canvas", min: 4.5 },
  { fg: "--success", bg: "--canvas", min: 4.5 },
  { fg: "--warning", bg: "--canvas", min: 4.5 },
  { fg: "--accent", bg: "--canvas", min: 3, note: "focus ring" },
];

export function auditContrast(css) {
  const tokens = parseTokens(css);
  const rows = [];
  for (const theme of THEMES) {
    for (const pair of CONTRAST_PAIRS) {
      const t = tokens.themes[theme];
      // A semantic accessible token, once the token owner adds one, is what
      // text should be measured against — prefer it without code changes.
      const fgToken = pair.fg === "--accent-strong" && t["--accent-text"] ? "--accent-text" : pair.fg;
      const ratio = contrastRatio(t[fgToken], t[pair.bg]);
      rows.push({
        theme, fg: fgToken, bg: pair.bg, min: pair.min,
        ratio: ratio === null ? null : Math.round(ratio * 100) / 100,
        pass: ratio !== null && ratio >= pair.min,
        key: `${theme} ${pair.fg} on ${pair.bg}`,
      });
    }
  }
  return { rows, failures: rows.filter((r) => !r.pass), mirror: systemDarkMirrorsDark(tokens) };
}

/**
 * Contrast failures measured on scaffold 988b2d9 (2026-12-15). shell.css is
 * not B15's file in this train (B2 owns shell chrome; the filled-accent shade
 * is a design-contract decision for Andrei), so these are filed, not silently
 * recoloured. Each key carries its measured ratio as a FLOOR: the gate
 * fails on any failure NOT in this list and on a listed pair getting worse
 * than its floor (beyond 2-decimal rounding), so "known" can never become
 * a licence to regress toward 1:1. It shrinks happily when an owner fixes
 * one — fixing a row never breaks the gate.
 * Filled in from the real audit; see docs/web-qa.md for the table.
 */
export const KNOWN_CONTRAST_FAILURES = new Map([
  ["light --accent-strong on --canvas", 4.37], // needs 4.5:1
  ["light --on-accent on --accent", 3.23], // needs 4.5:1
  ["light --lavender-deep on --lavender-stage", 3.09], // needs 4.5:1
  ["light --success on --canvas", 4.13], // needs 4.5:1
  ["light --warning on --canvas", 4.39], // needs 4.5:1
  ["paper --accent-strong on --canvas", 4.31], // needs 4.5:1
  ["paper --on-accent on --accent", 3.23], // needs 4.5:1
  ["paper --lavender-deep on --lavender-stage", 3.09], // needs 4.5:1
  ["paper --success on --canvas", 4.08], // needs 4.5:1
  ["paper --warning on --canvas", 4.33], // needs 4.5:1
  ["dark --accent-strong on --canvas", 3.82], // needs 4.5:1
  ["dark --accent-strong on --surface", 3.47], // needs 4.5:1
  ["dark --on-accent on --accent", 3.23], // needs 4.5:1
  ["dark --lavender-deep on --lavender-stage", 4.43], // needs 4.5:1
  ["dim --accent-strong on --canvas", 3.36], // needs 4.5:1
  ["dim --accent-strong on --surface", 2.88], // needs 4.5:1
  ["dim --on-accent on --accent", 3.23], // needs 4.5:1
  ["dim --lavender-deep on --lavender-stage", 4.04], // needs 4.5:1
  ["oled --accent-strong on --surface", 4.15], // needs 4.5:1
  ["oled --on-accent on --accent", 3.23], // needs 4.5:1
  ["midnight --accent-strong on --canvas", 4.03], // needs 4.5:1
  ["midnight --accent-strong on --surface", 3.66], // needs 4.5:1
  ["midnight --on-accent on --accent", 3.23], // needs 4.5:1
  ["forest --accent-strong on --canvas", 3.93], // needs 4.5:1
  ["forest --accent-strong on --surface", 3.58], // needs 4.5:1
  ["forest --on-accent on --accent", 3.23], // needs 4.5:1
  ["plum --accent-strong on --canvas", 3.98], // needs 4.5:1
  ["plum --accent-strong on --surface", 3.7], // needs 4.5:1
  ["plum --on-accent on --accent", 3.23], // needs 4.5:1
  ["plum --lavender-deep on --lavender-stage", 4.31], // needs 4.5:1
]);

/** Ratios are rounded to 2 decimals, so a floor may be missed by one step. */
export const CONTRAST_ROUNDING_TOLERANCE = 0.01;

/**
 * Split measured failures against the floored baseline. A listed pair at or
 * above its floor (within rounding) is known; below it — or unmeasurable —
 * is worsened and gates exactly like a new failure.
 */
export function classifyContrastFailures(failures, baseline = KNOWN_CONTRAST_FAILURES) {
  const known = [], fresh = [], worsened = [];
  for (const f of failures) {
    const floor = baseline.get(f.key);
    if (floor === undefined) fresh.push(f);
    else if (f.ratio === null || f.ratio < floor - CONTRAST_ROUNDING_TOLERANCE - 1e-9)
      worsened.push({ ...f, floor });
    else known.push({ ...f, floor });
  }
  return { known, fresh, worsened };
}

const PHYSICAL = [
  "margin-left", "margin-right", "padding-left", "padding-right",
  "border-left", "border-right", "left", "right",
];

/**
 * RTL audit: physical inline properties that will not mirror under dir=rtl.
 * Centring (`left: 50%`, `left: 0; right: 0`) is reported separately from
 * genuinely directional uses, because lumping them together is how audits
 * get ignored. A `/* qa: physical-ok *\/` comment on the line exempts it.
 */
export function auditPhysical(css) {
  const directional = [];
  const centring = [];
  css.split("\n").forEach((line, i) => {
    if (line.includes("qa: physical-ok")) return;
    for (const prop of PHYSICAL) {
      const m = line.match(new RegExp(`(?<![-\\w])${prop}\\s*:\\s*([^;]+);`));
      if (!m) continue;
      const value = m[1].trim();
      const row = { line: i + 1, prop, value, text: line.trim().slice(0, 120) };
      // A lone left:0 / right:0 pins one physical edge and does NOT mirror;
      // only 50%, or both edges at 0 on the same line, is centring.
      const isCentring = (prop === "left" || prop === "right") &&
        (value === "50%" ||
          (value === "0" && /(?<![-\w])left\s*:\s*0\s*;/.test(line) && /(?<![-\w])right\s*:\s*0\s*;/.test(line)));
      (isCentring ? centring : directional).push(row);
    }
    if (/text-align\s*:\s*(left|right)\b/.test(line)) {
      directional.push({ line: i + 1, prop: "text-align", value: line.match(/text-align\s*:\s*(\w+)/)[1], text: line.trim().slice(0, 120) });
    }
  });
  const logical = (css.match(/-(inline|block)(-|:)/g) ?? []).length +
    (css.match(/text-align\s*:\s*(start|end)/g) ?? []).length;
  return { directional, centring, logical };
}

/**
 * Motion / transparency audit. OS reduced motion and the account setting
 * (`data-reduce-motion`) must cover the same things; today they do not, and
 * this names the gap instead of asserting a comfort nobody has.
 */
export function auditMotion(css) {
  const has = (re) => re.test(css);
  const account = [...css.matchAll(/:root\[data-reduce-motion\][^{]*\{[^}]*\}/g)].map((m) => m[0]).join("\n");
  const checks = [
    { id: "os-reduced-motion", ok: has(/@media\s*\(prefers-reduced-motion:\s*reduce\)/) },
    { id: "os-reduced-transparency", ok: has(/prefers-reduced-transparency:\s*reduce/) },
    { id: "account-reduce-motion", ok: account.length > 0 },
    { id: "account-reduce-transparency", ok: has(/data-reduce-transparency/) },
    { id: "forced-colors", ok: has(/forced-colors:\s*active/) },
    // The account setting must stop shimmer, smooth scroll and scale too,
    // not only Moliboo/panels. Scoped component styles (SectionState) cover
    // their own skeleton; shell.css still owes the global half.
    { id: "account-motion-stops-skeleton", ok: /skeleton/.test(account) },
    { id: "account-motion-stops-smooth-scroll", ok: /scroll-behavior/.test(account) },
    { id: "account-motion-stops-tab-bar", ok: /tab-bar/.test(account) },
  ];
  return { checks, missing: checks.filter((c) => !c.ok).map((c) => c.id) };
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [p];
  });
}

/**
 * Bundle budgets over a static build. "Initial" is exactly what index.html
 * references (modulepreload + stylesheet), deduplicated — not everything in
 * the build, which would punish lazy loading, the thing we want more of.
 */
export function auditBundle(buildDir, budgets = BUDGETS) {
  const files = walk(buildDir).filter((f) => /\.(js|css)$/.test(f));
  const sizes = new Map(files.map((f) => {
    const bytes = readFileSync(f);
    return [relative(buildDir, f), { raw: statSync(f).size, gzip: gzipSync(bytes).length }];
  }));
  const html = readFileSync(join(buildDir, "index.html"), "utf8");
  const referenced = [...new Set([...html.matchAll(/(_app\/immutable\/[\w./-]+\.(?:js|css))/g)].map((m) => m[1]))];
  const missingInitial = referenced.filter((p) => !sizes.has(p));
  const initial = referenced.filter((p) => sizes.has(p));
  const sum = (paths) => paths.reduce((n, p) => n + sizes.get(p).gzip, 0);
  const css = [...sizes.keys()].filter((p) => p.endsWith(".css"));
  const chunks = [...sizes.entries()]
    .filter(([p]) => p.endsWith(".js") && !initial.includes(p))
    .map(([path, s]) => ({ path, ...s })).sort((a, b) => b.gzip - a.gzip);
  const report = {
    initialFiles: initial.length,
    missingInitial,
    initialGzip: sum(initial),
    cssGzip: sum(css),
    totalGzip: sum([...sizes.keys()]),
    largestLazy: chunks[0] ?? null,
    lazyChunks: chunks.length,
    webfonts: walk(buildDir).filter((f) => /\.(woff2?|ttf|otf)$/.test(f)).map((f) => relative(buildDir, f)),
    budgets,
    failures: [],
  };
  // A gate that cannot see the initial load must fail, never pass on 0:
  // an asset-path change or a missing reference is exactly when budgets
  // would otherwise go vacuous.
  if (!referenced.length)
    report.failures.push("index.html references no _app/immutable JS or CSS — the initial load cannot be measured");
  if (missingInitial.length)
    report.failures.push(`index.html references missing file(s): ${missingInitial.join(", ")}`);
  if (!initial.some((p) => p.endsWith(".js")))
    report.failures.push("index.html references no initial JS that exists in the build");
  if (!initial.some((p) => p.endsWith(".css")))
    report.failures.push("index.html references no initial CSS that exists in the build");
  if (report.initialGzip > budgets.initialGzip)
    report.failures.push(`initial ${report.initialGzip} > ${budgets.initialGzip} gzip bytes`);
  if (report.cssGzip > budgets.cssGzip)
    report.failures.push(`css ${report.cssGzip} > ${budgets.cssGzip} gzip bytes`);
  for (const c of chunks.filter((c) => c.gzip > budgets.chunkGzip))
    report.failures.push(`lazy chunk ${c.path} ${c.gzip} > ${budgets.chunkGzip} gzip bytes`);
  if (report.webfonts.length) report.failures.push(`webfont in build: ${report.webfonts.join(", ")}`);
  return report;
}

/**
 * Boot audit (report, not gate — Shell.svelte is the integrator's file).
 * Names the loaders Shell fires on mount and the heavy views it still
 * imports eagerly, so "boot is a burst" stays a measured list with an owner
 * rather than a feeling. The D5 gate is <=5 API requests before Home first
 * content and zero Discover/Hub requests on Home boot; the screenshot
 * harness counts real intercepted requests per scenario, this says why.
 */
export function auditBoot(shell) {
  const mount = shell.match(/\bonMount\(\(\) => \{([\s\S]*?)\n  \}\);/);
  const body = mount?.[1] ?? "";
  const loaders = [...new Set([
    ...[...body.matchAll(/\b(load[A-Z]\w*)\(/g)].map((m) => m[1]),
    ...[...body.matchAll(/\bapi\.(\w+)\(/g)].map((m) => `api.${m[1]}`),
    ...[...body.matchAll(/\bv3\.(\w+)\(/g)].map((m) => `v3.${m[1]}`),
  ])];
  const eager = [...shell.matchAll(/^  import (\w+) from "\.\/(\w+)\.svelte";/gm)].map((m) => m[2]);
  const lazy = [...shell.matchAll(/import\("\.\/([\w/]+)\.svelte"\)/g)].map((m) => m[1]);
  return { loaders, eager, lazy, discoverOnBoot: loaders.some((l) => /discover/i.test(l)) };
}
