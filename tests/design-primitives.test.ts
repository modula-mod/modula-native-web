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
const surfaces = readFileSync("apps/web/src/lib/app/Surfaces.svelte", "utf8");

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

// A small cascade evaluator for this one stylesheet, because string
// presence is exactly what let reduced transparency lose to increased
// contrast: the rules were all there, in the wrong order at the wrong
// specificity. It parses the rules in source order with their media or
// supports condition, matches selectors against an element whose only
// modelled ancestor is the root, and applies declarations by specificity
// with later source winning a tie. :where() contributes nothing, :not()
// contributes its argument, pseudo-elements and unmodelled states (hover,
// focus, disabled) never match, and a background shorthand resets the
// image layer as CSS does. An unknown condition or combinator throws
// rather than being quietly treated as inactive.
type Env = Record<string, boolean | undefined>;
type El = { tag: string; classes: string[]; attrs: Record<string, string>; root?: boolean };
type Rule = { condition: string | null; selectors: string[]; declarations: [string, string][] };

function splitTop(input: string, separator: string): string[] {
  const parts: string[] = [];
  let depth = 0, quote = "", start = 0;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    else if (ch === separator && depth === 0) { parts.push(input.slice(start, i)); start = i + 1; }
  }
  parts.push(input.slice(start));
  return parts;
}

function balanced(input: string, open: number): [string, number] {
  const close = input[open] === "{" ? "}" : ")";
  let depth = 0, quote = "";
  for (let i = open; i < input.length; i++) {
    const ch = input[i];
    if (quote) { if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === input[open]) depth++;
    else if (ch === close && --depth === 0) return [input.slice(open + 1, i), i];
  }
  throw new Error("unbalanced " + input[open] + " in " + input.slice(0, 80));
}

function parseRules(css: string, condition: string | null, out: Rule[]): Rule[] {
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf("{", i);
    if (open === -1) break;
    const prelude = css.slice(i, open).trim();
    const [body, end] = balanced(css, open);
    if (prelude.startsWith("@media") || prelude.startsWith("@supports")) {
      parseRules(body, prelude, out);
    } else if (!prelude.startsWith("@")) {
      out.push({
        condition,
        selectors: splitTop(prelude, ",").map((s) => s.trim()).filter(Boolean),
        declarations: splitTop(body, ";").map((d) => d.trim()).filter(Boolean).map((d) => {
          const at = d.indexOf(":");
          return [d.slice(0, at).trim(), d.slice(at + 1).trim().replace(/\s+/g, " ")] as [string, string];
        }),
      });
    }
    i = end + 1;
  }
  return out;
}
const rules = parseRules(primitives.replace(/\/\*[\s\S]*?\*\//g, ""), null, []);

function compareSpec(a: number[], b: number[]): number {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}

function specificity(selector: string): number[] {
  const spec = [0, 0, 0];
  let i = 0;
  const ident = () => { const m = /^[\w-]+/.exec(selector.slice(i)); i += m ? m[0].length : 1; return m?.[0] ?? ""; };
  while (i < selector.length) {
    const ch = selector[i];
    if (ch === ":") {
      if (selector[i + 1] === ":") { spec[2]++; i += 2; ident(); continue; }
      i++;
      const name = ident();
      if (selector[i] === "(") {
        const [inside, end] = balanced(selector, i);
        if (name !== "where") {
          const best = splitTop(inside, ",").map(specificity)
            .reduce((a, b) => (compareSpec(a, b) >= 0 ? a : b));
          for (let k = 0; k < 3; k++) spec[k] += best[k];
        }
        i = end + 1;
      } else spec[1]++;
    } else if (ch === ".") { spec[1]++; i++; ident(); }
    else if (ch === "#") { spec[0]++; i++; ident(); }
    else if (ch === "[") { spec[1]++; i = selector.indexOf("]", i) + 1; }
    else if (/[a-zA-Z]/.test(ch)) { spec[2]++; ident(); }
    else i++;
  }
  return spec;
}

function matchesCompound(compound: string, el: El): boolean {
  let i = 0;
  const ident = () => { const m = /^[\w-]+/.exec(compound.slice(i)); i += m ? m[0].length : 1; return m?.[0] ?? ""; };
  while (i < compound.length) {
    const ch = compound[i];
    if (ch === ":") {
      if (compound[i + 1] === ":") return false;
      i++;
      const name = ident();
      if (compound[i] === "(") {
        const [inside, end] = balanced(compound, i);
        i = end + 1;
        if (name === "where" && !matchesCompound(inside.trim(), el)) return false;
        if (name === "not" && matchesCompound(inside.trim(), el)) return false;
        if (name !== "where" && name !== "not") throw new Error("unmodelled pseudo :" + name);
      } else if (name === "root") { if (!el.root) return false; }
      else return false;
    } else if (ch === ".") { i++; if (!el.classes.includes(ident())) return false; }
    else if (ch === "#") { i++; if (el.attrs.id !== ident()) return false; }
    else if (ch === "[") {
      const end = compound.indexOf("]", i);
      const m = /^([\w-]+)(?:="([^"]*)")?$/.exec(compound.slice(i + 1, end));
      assert.ok(m, "attribute selector " + compound.slice(i, end + 1));
      if (!(m[1] in el.attrs) || (m[2] !== undefined && el.attrs[m[1]] !== m[2])) return false;
      i = end + 1;
    } else if (ch === "*") i++;
    else if (/[a-zA-Z]/.test(ch)) { if (el.tag !== ident()) return false; }
    else throw new Error("unmodelled selector " + compound);
  }
  return true;
}

function conditionActive(condition: string | null, env: Env): boolean {
  if (!condition) return true;
  const known: [string, string][] = [
    ["prefers-reduced-motion", "reducedMotion"],
    ["prefers-reduced-transparency", "deviceReduced"],
    ["prefers-contrast", "deviceContrast"],
    ["forced-colors", "forced"],
    ["hover: hover", "hover"],
    ["@supports not", "noBackdrop"],
  ];
  const hit = known.find(([text]) => condition.includes(text));
  assert.ok(hit, "modelled condition: " + condition);
  return Boolean(env[hit[1]]);
}

function computed(element: El, env: Env = {}): Record<string, string> {
  const rootAttrs: Record<string, string> = {};
  if (env.appReduced) rootAttrs["data-reduce-transparency"] = "";
  if (env.appContrast) rootAttrs["data-increase-contrast"] = "";
  if (env.appMotion) rootAttrs["data-reduce-motion"] = "";
  const root: El = { tag: "html", classes: [], attrs: rootAttrs, root: true };
  const winners = new Map<string, { spec: number[]; value: string }>();
  const apply = (spec: number[], property: string, value: string) => {
    const expanded: [string, string][] = property !== "background" ? [[property, value]]
      : value.includes("gradient(") ? [["background-color", "transparent"], ["background-image", value]]
      : [["background-color", value === "none" ? "transparent" : value], ["background-image", "none"]];
    for (const [name, v] of expanded) {
      const current = winners.get(name);
      if (!current || compareSpec(spec, current.spec) >= 0) winners.set(name, { spec, value: v });
    }
  };
  for (const rule of rules) {
    if (!conditionActive(rule.condition, env)) continue;
    for (const selector of rule.selectors) {
      assert.ok(!/[>+~]/.test(selector), "descendant selectors only: " + selector);
      const compounds = splitTop(selector, " ").map((s) => s.trim()).filter(Boolean);
      if (!matchesCompound(compounds[compounds.length - 1], element)) continue;
      if (!compounds.slice(0, -1).every((c) => matchesCompound(c, root))) continue;
      for (const [property, value] of rule.declarations) apply(specificity(selector), property, value);
    }
  }
  return Object.fromEntries([...winners].map(([name, w]) => [name, w.value]));
}

const el = (tag: string, classes: string[], attrs: Record<string, string> = {}): El =>
  ({ tag, classes, attrs });
type Source = { name: string; device?: boolean; app?: boolean };
const sources: Source[] = [
  { name: "neither" }, { name: "device", device: true },
  { name: "in-app", app: true }, { name: "device+in-app", device: true, app: true },
];
const envFor = (reduced: Source, contrast: Source, extra: Env = {}): Env => ({
  deviceReduced: reduced.device, appReduced: reduced.app,
  deviceContrast: contrast.device, appContrast: contrast.app, ...extra,
});
const surfaceAt = (percent: number) =>
  "color-mix(in srgb, var(--surface) " + percent + "%, transparent)";
const contrastBorder = "1px solid color-mix(in srgb, var(--text-1) 40%, transparent)";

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
  assert.match(braced(primitives, "@supports not"), /--glass-background: var\(--surface\)/);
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
  // The one current interactive chip consumer, computed rather than
  // claimed: Surfaces renders collection choices as button.chip, so that
  // chip is a target and carries the floor, while a label chip stays 26.
  // --target is the 44 R0 token, pinned in the token test.
  assert.match(surfaces, /<button class="chip" onclick=/, "collection choices are button.chip");
  assert.match(tokens, /--target: 44px;/);
  assert.equal(computed(el("button", ["chip"]))["min-height"], "var(--target)");
  assert.equal(computed(el("a", ["chip"], { href: "#x" }))["min-height"], "var(--target)");
  assert.equal(computed(el("span", ["chip"]))["min-height"], "26px");
  assert.equal(computed(el("span", ["chip", "quiet"]))["min-height"], "26px");
  assert.ok(compareSpec(specificity("button.chip"), specificity(".chip")) > 0);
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
    braced(primitives, ":where(:root[data-reduce-transparency]) .glass"),
  ]) {
    assert.match(block, /backdrop-filter: none/);
    assert.match(block, /var\(--surface\)/);
  }
  const contrast = braced(primitives, "@media (prefers-contrast: more)");
  assert.match(contrast, /border: 1px solid color-mix\(in srgb, var\(--text-1\) 40%/);
  assert.match(contrast, /box-shadow: none/);
  assert.match(primitives, /:where\(:root\[data-increase-contrast\]\) \.glass/);
  const forced = braced(primitives, "@media (forced-colors: active)");
  assert.match(forced, /CanvasText/);
  assert.match(forced, /\.edge-blur \{ display: none; \}/);
  assert.match(braced(primitives, ".search-field:focus-within"), /outline: 3px solid var\(--focus-ring\)/);
  assert.match(primitives, /@media \(hover: hover\)/);
});

test("reduced transparency and increased contrast compose for every source", () => {
  // Source neutrality first: an in-app setting weighs what the same device
  // preference weighs, so order alone decides between the preferences.
  assert.deepEqual(specificity(":where(:root[data-increase-contrast]) .glass"), specificity(".glass"));
  assert.deepEqual(specificity(":where(:root[data-reduce-transparency]) .glass[data-glass]"),
    specificity(".glass[data-glass]"));
  const order = [
    "@media (prefers-contrast: more)", ":where(:root[data-increase-contrast]) .glass",
    "@media (prefers-reduced-transparency: reduce)", ":where(:root[data-reduce-transparency]) .glass",
    "@supports not", "@media (forced-colors: active)",
  ].map((marker) => primitives.indexOf(marker));
  assert.ok(order.every((at) => at >= 0), "every material block exists");
  assert.deepEqual(order, [...order].sort((a, b) => a - b),
    "contrast, then reduced, then no-backdrop-filter, then forced colours");

  const variants: [string, El, number][] = [
    ["plain", el("div", ["glass"]), 68],
    ["clear", el("div", ["glass"], { "data-glass": "clear" }), 52],
    ["frosted", el("div", ["glass"], { "data-glass": "frosted" }), 84],
    ["readable", el("div", ["glass"], { "data-glass": "readable" }), 88],
  ];
  let combinations = 0;
  for (const reducedSource of sources) for (const contrastSource of sources) {
    combinations++;
    const env = envFor(reducedSource, contrastSource);
    const reduced = Boolean(reducedSource.device || reducedSource.app);
    const contrast = Boolean(contrastSource.device || contrastSource.app);
    const where = "reduced " + reducedSource.name + ", contrast " + contrastSource.name;
    for (const [name, element, alpha] of variants) {
      const style = computed(element, env);
      // Reduced wins the material and the filter in all sixteen source
      // combinations, mixed ones included; contrast alone is 94%.
      assert.equal(style["--glass-background"],
        reduced ? "var(--surface)" : surfaceAt(contrast ? 94 : alpha), name + " material, " + where);
      assert.equal(style["background-color"], "var(--glass-background)", name + ", " + where);
      assert.equal(style["backdrop-filter"],
        reduced ? "none" : "blur(var(--glass-blur)) saturate(var(--glass-saturate))", name + " blur, " + where);
      assert.equal(style["-webkit-backdrop-filter"], style["backdrop-filter"], name + ", " + where);
      // And contrast keeps what is its own even when reduced wins the rest.
      assert.equal(style.border, contrast ? contrastBorder : undefined, name + " border, " + where);
      if (contrast) assert.equal(style["box-shadow"], "none", name + " no rim, " + where);
      else assert.match(style["box-shadow"], /var\(--glass-rim\)/, name + " rim, " + where);
    }
    const edge = computed(el("div", ["edge-blur"]), env);
    assert.equal(edge["background-color"], reduced || contrast ? "var(--edge-base)"
      : "color-mix(in srgb, var(--edge-base) var(--edge-blur-base-alpha), transparent)", "edge base, " + where);
    assert.equal(edge["backdrop-filter"], reduced ? "none"
      : contrast ? "blur(calc(var(--glass-blur) / 2))" : "blur(var(--glass-blur))",
    "edge blur is never restored under reduced transparency, " + where);
    assert.equal(edge["-webkit-backdrop-filter"], edge["backdrop-filter"], "edge, " + where);
  }
  assert.equal(combinations, 16, "device, in-app, both and neither, for both preferences");
});

test("a selected glass capsule keeps its material in every fallback", () => {
  assert.deepEqual(specificity('.glass.capsule[aria-pressed="true"]'), [0, 3, 0]);
  assert.ok(compareSpec(specificity('.glass.capsule[aria-pressed="true"]'),
    specificity('.capsule[aria-pressed="true"]')) > 0, "the glass object out-weighs the wash alone");
  // Inside a glass object, selection is the wash on that object's material.
  const inside = computed(el("button", ["capsule"], { "aria-pressed": "true" }));
  assert.equal(inside["background-color"], "var(--selection)");
  assert.equal(inside["background-image"], "none");

  const selected: [string, El, number][] = [
    ["plain pressed", el("button", ["glass", "capsule"], { "aria-pressed": "true" }), 68],
    ["plain selected", el("button", ["glass", "capsule"], { "aria-selected": "true" }), 68],
    ["clear pressed", el("button", ["glass", "capsule"], { "data-glass": "clear", "aria-pressed": "true" }), 52],
    ["readable selected", el("button", ["glass", "capsule"], { "data-glass": "readable", "aria-selected": "true" }), 88],
  ];
  for (const reducedSource of sources) for (const contrastSource of sources) {
    for (const noBackdrop of [false, true]) {
      const reduced = Boolean(reducedSource.device || reducedSource.app);
      const contrast = Boolean(contrastSource.device || contrastSource.app);
      const env = envFor(reducedSource, contrastSource, { noBackdrop });
      const where = "reduced " + reducedSource.name + ", contrast " + contrastSource.name
        + (noBackdrop ? ", no backdrop-filter" : "");
      for (const [name, element, alpha] of selected) {
        const style = computed(element, env);
        // The wash is a layer over the material, so a selected plain
        // capsule is opaque exactly when an unselected one is: reduced
        // transparency from any source, and no backdrop-filter even with
        // increased contrast asking for 94%.
        assert.equal(style["--glass-background"], reduced || noBackdrop ? "var(--surface)"
          : surfaceAt(contrast ? 94 : alpha), name + " material, " + where);
        assert.equal(style["background-color"], "var(--glass-background)", name + ", " + where);
        assert.equal(style["background-image"], "linear-gradient(var(--selection), var(--selection))",
          name + " wash, " + where);
        assert.equal(style["font-weight"], "600", name + ", " + where);
        assert.equal(style.border, contrast ? contrastBorder : "0", name + " border, " + where);
        if (contrast) assert.equal(style["box-shadow"], "none", name + " no rim, " + where);
        if (reduced) assert.equal(style["backdrop-filter"], "none", name + " blur, " + where);
      }
    }
  }
  // Forced colours last, whatever else is on: the selected glass object is
  // Highlight with no wash left over it, unselected glass is Canvas, and
  // the decorative edge is gone.
  for (const extra of [{}, { deviceReduced: true, appContrast: true },
    { appReduced: true, deviceContrast: true, noBackdrop: true }]) {
    const env = { forced: true, ...extra };
    for (const [name, element] of selected) {
      const style = computed(element, env);
      assert.equal(style["background-color"], "Highlight", name + " forced");
      assert.equal(style["background-image"], "none", name + " forced wash");
      assert.equal(style.color, "HighlightText", name + " forced text");
      assert.equal(style.border, "1px solid CanvasText", name + " forced border");
      assert.equal(style["backdrop-filter"], "none", name + " forced blur");
    }
    assert.equal(computed(el("div", ["glass"]), env)["background-color"], "Canvas");
    assert.equal(computed(el("div", ["edge-blur"]), env).display, "none");
  }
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
