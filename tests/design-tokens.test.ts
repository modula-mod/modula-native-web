import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// R0 drift gate: the web analogue of native verify:design. Contract values
// below are design contract v3 at native main
// cc4e921976bbd89cb420a010fd6b9c51f2709747, embedded so CI never fetches
// another repo. Changing a token means changing the contract first.
const tokens = readFileSync("apps/web/src/lib/app/styles/tokens.css", "utf8");
const base = readFileSync("apps/web/src/lib/app/styles/base.css", "utf8");
const shell = readFileSync("apps/web/src/lib/app/shell.css", "utf8");

type Theme = Record<string, string>;
const contract: Record<string, Theme> = {
  light: { canvas: "#f6f8fa", surface: "#ffffff", elevated: "#e9eef2", "text-1": "#11161b", "text-2": "#4e5a63", "text-2-hc": "#333e47", "text-3": "#5f6d78", separator: "rgb(0 0 0 / 0.08)", "separator-hc": "rgb(0 0 0 / 0.2)" },
  paper: { canvas: "#faf6ee", surface: "#fffcf5", elevated: "#f0e7d8", "text-1": "#221c13", "text-2": "#5c5140", "text-2-hc": "#403727", "text-3": "#6e624d", separator: "rgb(0 0 0 / 0.09)", "separator-hc": "rgb(0 0 0 / 0.2)" },
  dark: { canvas: "#16181d", surface: "#1e2128", elevated: "#282d36", "text-1": "#f2f4f7", "text-2": "#b7bfc9", "text-2-hc": "#d3dae2", "text-3": "#929dab", separator: "rgb(255 255 255 / 0.1)", "separator-hc": "rgb(255 255 255 / 0.26)" },
  dim: { canvas: "#1d242e", surface: "#26303c", elevated: "#313d4b", "text-1": "#eef2f6", "text-2": "#c0cad5", "text-2-hc": "#dce4ec", "text-3": "#a2b1bf", separator: "rgb(255 255 255 / 0.1)", "separator-hc": "rgb(255 255 255 / 0.26)" },
  oled: { canvas: "#000000", surface: "#0d0e10", elevated: "#17191d", "text-1": "#ffffff", "text-2": "#b9bec6", "text-2-hc": "#d8dce2", "text-3": "#8e959f", separator: "rgb(255 255 255 / 0.14)", "separator-hc": "rgb(255 255 255 / 0.26)" },
  midnight: { canvas: "#0b1220", surface: "#121c30", elevated: "#1a2740", "text-1": "#eef3ff", "text-2": "#b2c2e0", "text-2-hc": "#d6e0f2", "text-3": "#8a9cc0", separator: "rgb(255 255 255 / 0.1)", "separator-hc": "rgb(255 255 255 / 0.26)" },
  forest: { canvas: "#0d1712", surface: "#14211a", elevated: "#1c2e23", "text-1": "#edf5ee", "text-2": "#b1c6b5", "text-2-hc": "#d7e6da", "text-3": "#879d8c", separator: "rgb(255 255 255 / 0.1)", "separator-hc": "rgb(255 255 255 / 0.26)" },
  plum: { canvas: "#191118", surface: "#221822", elevated: "#2e2130", "text-1": "#f7eef4", "text-2": "#cfb6c8", "text-2-hc": "#e8d7e3", "text-3": "#a68ba0", separator: "rgb(255 255 255 / 0.1)", "separator-hc": "rgb(255 255 255 / 0.26)" },
};

function block(selector: string): string {
  const at = tokens.indexOf(selector);
  assert.notEqual(at, -1, selector + " block exists");
  return tokens.slice(at, tokens.indexOf("}", at));
}

function value(css: string, name: string): string {
  const match = css.match(new RegExp("--" + name + ":\\s*([^;]+);"));
  assert.ok(match, "--" + name + " is set");
  return match[1].trim();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function braced(css: string, marker: string): string {
  const at = css.indexOf(marker);
  assert.notEqual(at, -1, marker + " exists");
  const open = css.indexOf("{", at);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error("unbalanced braces after " + marker);
}

function declarations(css: string): Record<string, string> {
  const body = css.slice(css.indexOf("{") + 1);
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[\w-]+|color-scheme)\s*:\s*([^;]+);/g)) {
    out[m[1]] = m[2].trim();
  }
  return out;
}

// Specificity for the simple root selectors used here: no type selectors,
// and :not/:is/:has contribute their argument, not themselves. :where would
// zero its argument, so the contrast test refuses it outright.
function specificity(selector: string): number[] {
  const ids = (selector.match(/#/g) ?? []).length;
  const attrs = (selector.match(/\[[^\]]+\]/g) ?? []).length;
  const classes = (selector.match(/\.[A-Za-z_-]/g) ?? []).length;
  const pseudos = [...selector.matchAll(/:([a-z-]+)/g)]
    .filter((m) => !["not", "is", "has", "where"].includes(m[1])).length;
  return [ids, attrs + classes + pseudos, 0];
}

function atLeast(a: number[], b: number[]): boolean {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

test("tokens carry every contract v3 theme exactly, high contrast included", () => {
  const root = block(":root {");
  for (const [theme, fields] of Object.entries(contract)) {
    const css = theme === "light" ? root : block(':root[data-theme="' + theme + '"]');
    for (const [name, expected] of Object.entries(fields)) {
      assert.equal(value(css, name), expected, theme + " --" + name);
    }
  }
  assert.equal(value(root, "accent"), "#369caa");
  assert.equal(value(root, "lavender-mist"), "#f1edff");
  assert.equal(value(root, "lavender"), "#c8bbf6");
  assert.equal(value(root, "lavender-deep"), "#8b78e6");
  // White on accent is 3.23:1. Andrei chose filled-button shade C
  // #29757F on 2026-12-16; the accent above stays #369caa for marks.
  assert.equal(value(root, "action-fill"), "#29757f");
  assert.ok(contrast("#ffffff", "#29757f") >= 4.5, "white on action fill");
  assert.ok(contrast("#ffffff", value(root, "accent-strong")) >= 4.5, "filled hover");
  assert.match(shell, /\.button\.primary \{ background: var\(--action-fill\);/);
  assert.doesNotMatch(shell, /\.button\.primary \{ background: var\(--accent\)/);
});

test("body text passes 4.5 to 1 in all eight themes", () => {
  for (const [theme, f] of Object.entries(contract)) {
    for (const bg of ["canvas", "surface", "elevated"]) {
      assert.ok(contrast(f["text-1"], f[bg]) >= 4.5, theme + " text-1 on " + bg);
      assert.ok(contrast(f["text-2"], f[bg]) >= 4.5, theme + " text-2 on " + bg);
      assert.ok(contrast(f["text-2-hc"], f[bg]) >= 4.5, theme + " text-2-hc on " + bg);
    }
    for (const bg of ["canvas", "surface"]) {
      assert.ok(contrast(f["text-3"], f[bg]) >= 4.5, theme + " text-3 on " + bg);
    }
  }
});

test("spacing, type, shape, density, motion and glass tokens match the contract", () => {
  const root = block(":root {");
  const expected: Record<string, string> = {
    "space-2": "2px", "space-4": "4px", "space-8": "8px", "space-12": "12px",
    "space-16": "16px", "space-24": "24px", "space-32": "32px",
    "type-base": "1.0625rem",
    "type-hero": "calc(var(--type-base) * 2)",
    "type-title": "calc(var(--type-base) * 1.35)",
    "type-callout": "calc(var(--type-base) * 0.94)",
    "type-caption": "calc(var(--type-base) * 0.76)",
    "type-metric": "calc(var(--type-base) * 1.18)",
    "radius-s": "10px", "radius-control": "12px", "radius-tile": "14px",
    "radius-m": "16px", "radius-balanced": "17px", "radius-card": "18px",
    "radius-l": "24px", "radius-xl": "26px", "radius-panel": "22px",
    target: "44px", inset: "18px", "field-pad": "14px", "row-spacing": "14px",
    "row-icon": "28px", "row-min": "48px", "hero-h": "260px", cta: "52px",
    readable: "680px", density: "1",
    "motion-instant": "0.1s", "motion-calm": "0.16s",
    "motion-standard": "0.38s", "motion-expressive": "0.5s",
    "edge-blur-resting": "34px", "edge-blur-panel": "28px",
  };
  for (const [name, want] of Object.entries(expected)) {
    assert.equal(value(root, name), want, "--" + name);
  }
  assert.equal(value(block(':root[data-density="compact"]'), "density"), "0.84");
  assert.equal(value(block(':root[data-density="comfortable"]'), "density"), "1.18");
  // No fake appearance setting: balanced shape only until prefs carry shape.
  assert.ok(!tokens.includes("data-shape"));
});

test("system dark is pinned to the dark contract, not a drifting copy", () => {
  const media = braced(tokens, "@media (prefers-color-scheme: dark)");
  assert.ok(media.includes(":root:not([data-theme])"), "system dark only without a chosen theme");
  const systemDark = declarations(media);
  for (const [name, expected] of Object.entries(contract.dark)) {
    assert.equal(systemDark["--" + name], expected, "system dark --" + name);
  }
  // Every declaration, web mappings included, matches the explicit dark
  // theme block, so the duplicated block cannot drift in any field.
  assert.deepEqual(systemDark, declarations(block(':root[data-theme="dark"]')));
});

test("increased contrast wins the cascade for every theme", () => {
  const themeSelectors = [...new Set(
    tokens.match(/:root(?:\[data-theme="[^"]+"\]|:not\(\[data-theme\]\))/g) ?? [],
  )];
  assert.ok(themeSelectors.length >= 8, "themed and system-dark selectors found");
  const strongest = themeSelectors.map(specificity)
    .reduce((a, b) => (atLeast(a, b) ? a : b));
  assert.deepEqual(strongest, [0, 2, 0], "theme selectors are 0,2,0");
  const pair = {
    "--text-2": "var(--text-2-hc)",
    "--text-3": "var(--text-2-hc)",
    "--separator": "var(--separator-hc)",
  };

  // OS increased contrast: a plain root rule (0,1,0) loses to the theme
  // selectors however late it loads, so assert the selectors themselves,
  // their specificity and that they cover themed and unthemed roots.
  const media = braced(shell, "@media (prefers-contrast: more)");
  const selectors = media.slice(0, media.indexOf("{")).split(",").map((s) => s.trim());
  assert.ok(selectors.every((s) => s.startsWith(":root") && !s.includes(":where")));
  for (const selector of selectors) {
    assert.ok(atLeast(specificity(selector), strongest),
      selector + " at least ties the theme selectors");
  }
  assert.ok(selectors.some((s) => s.includes(":not([data-theme])")), "unthemed root covered");
  assert.ok(selectors.some((s) => s.includes("[data-theme]") && !s.includes(":not(")),
    "themed root covered");
  assert.deepEqual(declarations(media), pair);
  assert.ok(shell.indexOf("@media (prefers-contrast: more)")
    > shell.indexOf('@import "./styles/tokens.css";'), "contrast loads after tokens");

  // The in-app setting carries the same contract pair at tying specificity.
  assert.ok(atLeast(specificity(":root[data-increase-contrast]"), strongest));
  assert.deepEqual(declarations(braced(shell, ":root[data-increase-contrast]")), pair);
});

test("cascade is tokens, then base, then shell, and raw hex lives only in tokens", () => {
  const imports = [...shell.matchAll(/@import "([^"]+)";/g)].map((m) => m[1]);
  assert.deepEqual(imports, ["./styles/tokens.css", "./styles/base.css"]);
  assert.ok(shell.indexOf("@import") < shell.indexOf(".eyebrow"));
  for (const [name, css] of [["base", base], ["shell", shell]] as const) {
    assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), name + " has no raw hex");
  }
  // Increased contrast selectors and the contract pair are pinned by the
  // cascade test above; the old grey collapse must not return.
  assert.ok(!shell.includes("127 127 127"));
  assert.match(base, /:focus-visible/);
  assert.match(base, /font-size: 1\.0625rem/);
});
