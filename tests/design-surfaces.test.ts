import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// CSS consolidation gate (2026-12-16). Eighteen Svelte <style> blocks
// shipped as fifteen CSS files, fourteen of them initial, and the gzip
// fragmentation alone put QA static at 21,150 against the unchanged
// 18,000 budget. The styles now live root-scoped in styles/surfaces.css
// (16,498 gzip, one file, JavaScript still lazy per domain). A fresh
// <style> block in the app re-creates a split CSS file, so it fails here
// with the reason instead of failing the budget three slices later.
const app = "apps/web/src/lib/app";
const surfaces = readFileSync(`${app}/styles/surfaces.css`, "utf8");
const layout = readFileSync("apps/web/src/routes-app/+layout.svelte", "utf8");

function svelteFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? svelteFiles(join(dir, e.name)) : e.name.endsWith(".svelte") ? [join(dir, e.name)] : []);
}

test("no app component carries a <style> block; surfaces.css is the one home", () => {
  for (const file of svelteFiles(app)) {
    assert.doesNotMatch(readFileSync(file, "utf8"), /<style[\s>]/,
      `${file}: put the rule root-scoped in styles/surfaces.css, not a scoped block`);
  }
  // Imported after the shell: the cascade order the split files had.
  assert.ok(layout.indexOf("shell.css") < layout.indexOf("styles/surfaces.css"));
});

test("every consolidated surface keeps its root scope and wrapper", () => {
  for (const scope of [".rail .skip", ".chats .row", ".compose .domain-card", ".extra .chip",
    ".in-mail .thread", ".goals progress", ".care > h3", ".moliboo-shelf .block > h3",
    ".detail .poll-option", ".search-panel .card", ".security .codes",
    ".settings-families .policy", ".hub-review-select", ".setting-anchor", ".auth-hint"]) {
    assert.ok(surfaces.includes(scope), scope);
  }
  // The four rootless surfaces scope through a boxless wrapper, so grid
  // items and margins are exactly what they were.
  assert.match(surfaces, /\.in-mail, \.moliboo-shelf, \.security, \.settings-families \{ display: contents; \}/);
  const wrappers: Record<string, string> = {
    "domains/inmail/InMail.svelte": "in-mail",
    "domains/moliboo/MolibooShelf.svelte": "moliboo-shelf",
    "domains/settings-core/Security.svelte": "security",
    "domains/settings-families/SettingsFamilies.svelte": "settings-families",
  };
  for (const [file, cls] of Object.entries(wrappers)) {
    assert.ok(readFileSync(`${app}/${file}`, "utf8").includes(`<div class="${cls}">`), file);
  }
  // Duplicates consolidated, not carried: one anchor rule, no broad focus restatement.
  assert.equal(surfaces.match(/^\.setting-anchor \{/gm)?.length, 1);
  assert.doesNotMatch(surfaces, /button:focus-visible, select:focus-visible/);
});

test("review 6362838403 parity: centred-row outside its root, field focus rings", () => {
  // Compose renders p.centred-row in the already-published draft branch,
  // outside section.compose, so the rule must stay unscoped. The class is
  // Compose-only, which is what makes unscoping safe.
  assert.match(surfaces, /^\.centred-row \{ display: flex; justify-content: center; \}$/m);
  assert.doesNotMatch(surfaces, /\.compose \.centred-row/);
  const users = svelteFiles(app).filter((f) => readFileSync(f, "utf8").includes("centred-row"));
  assert.deepEqual(users, [join(app, "domains/compose/Compose.svelte")]);
  assert.equal(readFileSync(users[0], "utf8").match(/class="centred-row"/g)?.length, 2);
  // Base :focus-visible (0,1,0) loses to the shell outline:none rules on
  // .field input/textarea (0,2,1) and .search-field input (0,1,1), so the
  // three real fields need explicit root-scoped 3px rules. String pins
  // only: this proves the selectors exist, not the computed cascade.
  const shell = readFileSync(join(app, "shell.css"), "utf8");
  assert.match(shell, /\.field input:focus, \.field textarea:focus \{\s+outline: none;/);
  assert.match(shell, /\.search-field input \{[^}]*outline: none;/);
  assert.ok(surfaces.includes(
    ".extra .field input:focus-visible, .extra .field textarea:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }"));
  // #42 search: the capsule itself carries the focus ring
  // (focus-within, 2px accent), the inner input outline is off at higher
  // root-scoped specificity, and the panel general rule is 2px.
  assert.ok(surfaces.includes(
    ".search-panel .search-form .search-field:focus-within { box-shadow: 0 0 0 2px var(--accent); }"));
  assert.ok(surfaces.includes(
    ".search-panel .search-form .search-field input:focus-visible { outline: none; }"));
});

test("identical within-surface rules stay consolidated, cascade-checked", () => {
  // No surfaces.css class is dead at this head (143 classes, every one
  // literal in non-CSS source), so nothing was deleted as unused. These
  // four pairs had byte-identical declarations in source and in the built
  // CSS and share a surface section, so no selector crosses a section
  // owner. Each moved selector was checked against every intervening
  // rule: the Chats, shelf and search-form elements carry that one class
  // only and no intervening rule can match them; for the search intro
  // the only intervening margin rules are the same margin: 0 on cards
  // and previews and a lower-specificity margin-top on .actions.
  // String pins only, like the parity pins above: they prove the
  // consolidated selectors exist, not the computed cascade.
  for (const rule of [
    ".chats .row-main, .chats .conv-who { flex: 1; min-inline-size: 0; }",
    ".moliboo-shelf .quests, .moliboo-shelf .outfits { display: grid; }",
    ".search-panel .save-form { display: flex; gap: 10px; flex-wrap: wrap; }",
    ".search-panel .list-head h3, .search-panel .count { margin: 0; }",
    ".search-panel .intro h2, .search-panel .intro p { margin: 0; }",
  ]) {
    assert.ok(surfaces.includes(rule), rule);
  }
  assert.doesNotMatch(surfaces, /^\.chats \.conv-who \{/m);
  assert.doesNotMatch(surfaces, /^\.moliboo-shelf \.outfits \{/m);
  // #42 search form is nowrap capsule, so save-form/intro are no longer
  // identical to it; the exact rules above are the integrated pins.
  const chats = readFileSync(`${app}/domains/chats/Chats.svelte`, "utf8");
  const shelf = readFileSync(`${app}/domains/moliboo/MolibooShelf.svelte`, "utf8");
  const search = readFileSync(`${app}/domains/search/SearchPanel.svelte`, "utf8");
  assert.equal(chats.match(/class="conv-who"/g)?.length, 1);
  assert.equal(shelf.match(/class="outfits"/g)?.length, 1);
  assert.equal(search.match(/class="save-form"/g)?.length, 1);
  assert.equal(search.match(/class="intro"/g)?.length, 1);
});

// Minimal stylesheet census for the care/shelf pins below. It strips
// comments (string-aware), walks blocks at any depth, recurses into
// conditional at-rules such as @media/@supports, and splits selector
// lists on top-level commas only, so an indented, grouped or
// media-wrapped reintroduction of a pinned selector is counted where
// an anchored line regex missed it. It is deliberately not a CSS
// engine: it matches selectors as normalised text, so a different
// selector reaching the same element (extra specificity, :where(),
// a nested & rule, a new class in markup) is NOT caught, and nothing
// here proves the computed cascade, non-nesting, or visual parity.
type StyleRule = { selectors: string[]; declarations: string };

function stripCssComments(css: string): string {
  let out = "";
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < css.length && css[j] !== c) j += css[j] === "\\" ? 2 : 1;
      out += css.slice(i, j + 1);
      i = j;
    } else if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      i = end === -1 ? css.length : end + 1;
      out += " ";
    } else out += c;
  }
  return out;
}

function splitSelectorList(list: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c === '"' || c === "'") {
      i++;
      while (i < list.length && list[i] !== c) i += list[i] === "\\" ? 2 : 1;
    } else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) { parts.push(list.slice(start, i)); start = i + 1; }
  }
  parts.push(list.slice(start));
  return parts.map((x) => x.trim().replace(/\s+/g, " ").replace(/\s*>\s*/g, " > ")).filter(Boolean);
}

function styleRules(css: string): StyleRule[] {
  const rules: StyleRule[] = [];
  const walk = (text: string): void => {
    let i = 0;
    while (i < text.length) {
      let open = -1;
      for (let k = i; k < text.length; k++) {
        const c = text[k];
        if (c === '"' || c === "'") {
          k++;
          while (k < text.length && text[k] !== c) k += text[k] === "\\" ? 2 : 1;
        } else if (c === "{") { open = k; break; }
      }
      if (open === -1) return;
      // Prelude is whatever follows the last statement end, so an
      // @import or declarations before a nested block cannot join it.
      const prelude = text.slice(i, open).split(";").pop()!.trim();
      let depth = 1;
      let j = open + 1;
      while (j < text.length && depth > 0) {
        const c = text[j];
        if (c === '"' || c === "'") {
          j++;
          while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
        } else if (c === "{") depth++;
        else if (c === "}") depth--;
        j++;
      }
      const body = text.slice(open + 1, j - 1);
      if (prelude.startsWith("@")) {
        // Conditional groups hold real rules; keyframes/font faces do not.
        if (!/^@(-webkit-)?keyframes\b/.test(prelude) && body.includes("{")) walk(body);
      } else if (prelude) {
        rules.push({
          selectors: splitSelectorList(prelude),
          declarations: body.trim().replace(/\s+/g, " ").replace(/\s*:\s*/g, ": ").replace(/\s*;\s*/g, "; ").trim(),
        });
        if (body.includes("{")) walk(body);
      }
      i = j;
    }
  };
  walk(stripCssComments(css));
  return rules;
}

test("identical Moliboo care and shelf rules stay consolidated, cascade-checked", () => {
  // Re-verified at this head, not carried over: the six classes named
  // dead on the old #20 build (feed-tabs, search-count, search-card,
  // palette-hint, command-list, search-intro) are absent from every
  // stylesheet and from non-CSS source here, so that estimate is zero
  // in this fork; all 143 surfaces classes are literal in non-CSS
  // source, and the only shell classes absent literally are the live
  // dynamic count, panel and theme names. Nothing was deleted as
  // unused, and no token, shell or cross-domain rule was touched.
  // These four care/shelf pairs had byte-identical declarations in
  // source and in the built CSS. Care and shelf are siblings in
  // Moliboo.svelte and their roots never nest, so no care rule can
  // match a shelf element. Per moved selector: the shelf block and
  // its child h3 cross only care rules (and the block rule itself,
  // which cannot match its own h3); the shelf meta elements carry
  // that one class and cross only care rules plus the shelf block,
  // h3 and note rules, none of which can match them; a quests p
  // crosses the shelf note and meta rules, which are lower
  // specificity than .moliboo-shelf .quests p, and list and li
  // rules, which cannot match a p. No media, motion, RTL, forced
  // colour or transparency rule sits between the two sections.
  // Parsed text pins only: they prove the selectors, declarations
  // and current roots, not the computed cascade in general.
  // Parsed census, not anchored line regexes: each of the eight
  // selectors occurs exactly once in the whole stylesheet -- a
  // standalone, grouped, indented or @media/@supports duplicate
  // would make it two -- and each rule keeps exactly its pair and
  // its full declarations, the h3 rule included (its declarations
  // were previously unpinned). Formatting and comments may move;
  // selectors and declarations may not, until integration
  // re-expresses these sections and re-proves them on that head.
  // Limits, stated plainly: text-equal selectors only, so a
  // different selector reaching the same element, a future extra
  // class in markup, non-nesting and the computed cascade all
  // remain unproven here, and there is no screenshot check.
  const rules = styleRules(surfaces);
  const pinned: [string[], string][] = [
    [[".care", ".moliboo-shelf .block"], "display: grid; gap: 14px;"],
    [[".care > h3", ".moliboo-shelf .block > h3"],
      "margin: 0; font-size: 1.2rem; letter-spacing: -0.02em;"],
    [[".care .lede", ".moliboo-shelf .quests p"], "margin: 0; color: var(--text-2);"],
    [[".care .note", ".moliboo-shelf .meta"],
      "margin: 0; color: var(--text-3); font-size: 0.88rem;"],
  ];
  for (const [selectors, declarations] of pinned) {
    for (const selector of selectors) {
      assert.equal(rules.filter((r) => r.selectors.includes(selector)).length, 1,
        selector + ": exactly one rule in surfaces.css");
    }
    const rule = rules.find((r) => r.selectors.includes(selectors[0]))!;
    assert.deepEqual(rule.selectors, selectors);
    assert.equal(rule.declarations, declarations, selectors.join(", "));
  }
  const moliboo = readFileSync(`${app}/Moliboo.svelte`, "utf8");
  const care = readFileSync(`${app}/domains/moliboo/MolibooCare.svelte`, "utf8");
  const shelf = readFileSync(`${app}/domains/moliboo/MolibooShelf.svelte`, "utf8");
  assert.equal(care.match(/class="care"/g)?.length, 1);
  assert.equal(shelf.match(/class="moliboo-shelf"/g)?.length, 1);
  assert.ok(!care.includes("MolibooShelf") && !shelf.includes("MolibooCare"));
  assert.ok(moliboo.includes("<MolibooCare") && moliboo.includes("<MolibooShelf"));
});

test("the stylesheet census counts grouped, indented and media duplicates", () => {
  // Synthetic proof of the counter the care/shelf pins rely on, so a
  // parser regression fails here instead of silently passing there.
  const sample = [
    "/* .moliboo-shelf .meta { color: red; } a comment is not a rule */",
    ".care .note, .moliboo-shelf .meta { margin: 0; }",
    "  .moliboo-shelf .meta { color: red; }",
    "@media (max-width: 560px) {",
    "    .other,",
    "    .moliboo-shelf   .meta { color: blue; }",
    "}",
    "@supports (display: grid) { .care>h3 { margin: 0; } }",
    ".moliboo-shelf .meta-extra { color: green; }",
    ".x:is(.a, .moliboo-shelf .meta) { color: pink; }",
    "@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }",
  ].join("\n");
  const rules = styleRules(sample);
  // Consolidated + indented standalone + grouped inside @media = 3.
  // The comment, .meta-extra and the :is() argument are not the
  // pinned selector as a list member, so none of them counts --
  // that :is() gap is exactly the different-selector limit above.
  assert.equal(rules.filter((r) => r.selectors.includes(".moliboo-shelf .meta")).length, 3);
  assert.equal(rules.filter((r) => r.selectors.includes(".care > h3")).length, 1);
  assert.ok(!rules.some((r) => r.selectors.includes("from") || r.selectors.includes("to")));
});

