import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// R1 gate: primitives consume the R0 tokens and keep the native rules the
// design maps name. These pin the stylesheet contract only; they are not
// visual proof, and nothing counts as right until Andrei sees it.
const primitives = readFileSync("apps/web/src/lib/app/styles/primitives.css", "utf8");
const shell = readFileSync("apps/web/src/lib/app/shell.css", "utf8");
const tokens = readFileSync("apps/web/src/lib/app/styles/tokens.css", "utf8");
const icon = readFileSync("apps/web/src/lib/app/Icon.svelte", "utf8");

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

test("primitives consume R0 tokens and invent no accent shade or shape setting", () => {
  for (const token of [
    "--target", "--cta", "--row-min", "--row-icon", "--row-spacing",
    "--radius-balanced", "--radius-pill", "--glass-blur", "--glass-saturate",
    "--edge-blur-resting", "--edge-blur-pinned", "--edge-blur-panel",
    "--edge-blur-base-alpha", "--motion-calm", "--ease-calm", "--density",
    "--type-callout", "--type-caption", "--type-metric", "--focus-ring",
    "--separator", "--shadow-low", "--shadow-medium",
  ]) {
    assert.ok(tokens.includes(token + ":"), token + " is an R0 token");
    assert.ok(primitives.includes("var(" + token + ")"), token + " is consumed");
  }
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(primitives), "no raw hex");
  assert.ok(!primitives.includes("--action-fill"), "no invented filled-action shade");
  assert.ok(!primitives.includes("data-shape"), "no fake shape setting");
  assert.match(primitives, /3\.23:1/);
  assert.match(primitives, /CSS cannot do Liquid Glass\s+refraction/);
});

test("glass is chrome material with readable never clear and an opaque fallback", () => {
  assert.match(braced(primitives, ".glass {"), /backdrop-filter: blur\(var\(--glass-blur\)\)/);
  const alpha = (marker: string) =>
    Number(braced(primitives, marker).match(/var\(--surface\) (\d+)%/)?.[1]);
  assert.ok(alpha('.glass[data-glass="clear"]') < alpha(".glass {"));
  assert.ok(alpha('.glass[data-glass="readable"]') >= alpha('.glass[data-glass="frosted"]'));
  assert.match(braced(primitives, "@supports not"), /background: var\(--surface\)/);
  // Content cards are stable surfaces: no blur, no shadow.
  const card = braced(primitives, ".card {");
  assert.match(card, /background: var\(--surface\)/);
  assert.ok(!card.includes("backdrop-filter") && !card.includes("box-shadow"));
});

test("edge blur is canvas-based, top by default, bottom only in a panel", () => {
  const edge = braced(primitives, ".edge-blur {");
  assert.match(edge, /--edge-base: var\(--canvas\)/);
  assert.match(edge, /inset-block-start: 0/);
  assert.match(edge, /pointer-events: none/);
  assert.match(edge, /var\(--edge-blur-base-alpha\)/);
  assert.match(edge, /mask-image: linear-gradient\(to bottom/);
  const bottoms = [...primitives.matchAll(/^[^{]*data-side="bottom"[^{]*\{/gm)].map((m) => m[0]);
  assert.equal(bottoms.length, 1);
  assert.match(bottoms[0], /data-edge="panel"/);
});

test("targets never go below 44 and selection is neutral", () => {
  for (const marker of [".button {", ".capsule {", ".icon-button {", ".text-link {", ".segmented button {"]) {
    assert.match(braced(primitives, marker), /var\(--target\)/, marker);
  }
  assert.match(braced(primitives, ".switch {"), /height: var\(--target\)/);
  assert.match(braced(primitives, ".button.cta"), /min-height: var\(--cta\)/);
  assert.match(braced(primitives, ".list-row {"), /min-height: var\(--row-min\)/);
  assert.match(primitives, /--selection: color-mix\(in srgb, var\(--text-1\) 8%/);
  assert.match(primitives, /--selection-rail: color-mix\(in srgb, var\(--text-1\) 7%/);
  // No new white-on-accent text: yours and the badge are primary on a tint.
  for (const marker of [".chip.yours", ".badge {"]) {
    const rule = braced(primitives, marker);
    assert.match(rule, /color: var\(--text-1\)/, marker);
    assert.ok(!rule.includes("var(--on-accent)"), marker);
  }
  // Density moves padding only, never a target.
  for (const line of primitives.split("\n").filter((l) => l.includes("var(--density)"))) {
    assert.ok(!/min-height|width:|height:/.test(line), line.trim());
  }
});

test("device and modula accessibility preferences both reach this layer", () => {
  const motion = braced(primitives, "@media (prefers-reduced-motion: reduce)");
  assert.match(motion, /animation: none/);
  assert.match(motion, /transform: none/);
  assert.match(primitives, /:root\[data-reduce-motion\] \.skeleton-dot/);
  for (const block of [
    braced(primitives, "@media (prefers-reduced-transparency: reduce)"),
    braced(primitives, ":root[data-reduce-transparency] .glass"),
  ]) {
    assert.match(block, /backdrop-filter: none/);
    assert.match(block, /var\(--surface\)/);
  }
  const contrast = braced(primitives, "@media (prefers-contrast: more)");
  assert.match(contrast, /border: 1px solid color-mix\(in srgb, var\(--text-1\) 40%/);
  assert.match(contrast, /box-shadow: none/);
  assert.match(primitives, /:root\[data-increase-contrast\] \.glass/);
  const forced = braced(primitives, "@media (forced-colors: active)");
  assert.match(forced, /CanvasText/);
  assert.match(forced, /\.edge-blur \{ display: none; \}/);
  assert.match(braced(primitives, ".search-field:focus-within"), /outline: 3px solid var\(--focus-ring\)/);
  assert.match(primitives, /@media \(hover: hover\)/);
});

test("extracted primitives are defined once, and only the arrow mirrors", () => {
  for (const selector of ["button", "chip", "field", "skeleton", "switch", "segmented", "search-field", "avatar", "icon-button", "text-link", "section-state"]) {
    assert.ok(!new RegExp("^\\." + selector + "[ ,{.:]", "m").test(shell), selector + " left shell.css");
    assert.ok(new RegExp("^\\." + selector + "[ ,{.:]", "m").test(primitives), selector + " is a primitive");
  }
  assert.match(icon, /stroke-width="1\.75"/);
  assert.match(icon, /viewBox="0 0 24 24"/);
  assert.match(icon, /name === "arrow-right" \? "icon icon-directional"/);
  assert.match(primitives, /\[dir="rtl"\] \.icon-directional \{ transform: scaleX\(-1\); \}/);
});
