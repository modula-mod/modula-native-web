import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

// CSS consolidation gate (2026-12-16). Eighteen Svelte <style> blocks
// shipped as fifteen CSS files, fourteen of them initial, and the gzip
// fragmentation alone put QA static at 21,150 against the unchanged
// 18,000 budget. The styles now live root-scoped in styles/surfaces.css
// (16,475 gzip, one file, JavaScript still lazy per domain). A fresh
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
  // Duplicates consolidated, not carried: one anchor rule, base focus ring.
  assert.equal(surfaces.match(/^\.setting-anchor \{/gm)?.length, 1);
  assert.doesNotMatch(surfaces, /button:focus-visible, select:focus-visible/);
});
