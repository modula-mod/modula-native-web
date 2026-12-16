import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// CSS consolidation gate (2026-12-16). Eighteen Svelte <style> blocks
// shipped as fifteen CSS files, fourteen of them initial, and the gzip
// fragmentation alone put QA static at 21,150 against the unchanged
// 18,000 budget. The styles now live root-scoped in styles/surfaces.css
// (16,506 gzip, one file, JavaScript still lazy per domain). A fresh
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
    ".settings-families .policy", ".hub-review-select", ".setting-anchor", ".auth-check"]) {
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
  assert.ok(surfaces.includes(
    ".search-panel .search-field input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }"));
});
