// R3 settings + search + auth: native list system, word scopes and the
// honest memory-only session. Source guards only — behaviour suites for
// the real APIs live in v4-settings-*, v4-search and v4-auth.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name: string) =>
  readFileSync(new URL(`../apps/web/src/${name}`, import.meta.url), "utf8");
const settings = read("lib/app/Settings.svelte");
const families = read("lib/app/domains/settings-families/SettingsFamilies.svelte");
const search = read("lib/app/domains/search/SearchPanel.svelte");
const signIn = read("lib/app/SignIn.svelte");
// Integration: styles re-expressed root-scoped in surfaces.css (#43 model);
// CSS pins read the matching section, markup pins stay on the component.
const surfaces = read("lib/app/styles/surfaces.css");
const section = (a: string, b: string) => surfaces.slice(surfaces.indexOf(a), surfaces.indexOf(b));
const settingsCss = section("/* Settings search", "/* Chats (");
const searchCss = section("/* Search panel (", "/* Security (");
const signInCss = section("/* Sign in (", "/* Legal drafts");

test("settings: one native list system across core and every family", () => {
  // Every family header carries the same 30px tile; the CSS lives once,
  // in Settings, and reaches mounted families/security rows.
  assert.equal((families.match(/class="tile /g) ?? []).length, 7);
  assert.ok((settings.match(/class="tile /g) ?? []).length >= 8);
  assert.match(settingsCss, /width: 30px; height: 30px/);
  assert.match(settingsCss, /\.settings \.settings-group \{/);
  assert.doesNotMatch(families, /\.tile \{/);
  // Real identity only: handle/email props, a real door, no invented avatar.
  assert.match(settings, /surface\.onIdentity\(handle\)/);
  assert.doesNotMatch(settings, /avatarUrl|displayName \?\?/);
  // 44px targets: nav words, clear, and the switch hit area over its track.
  assert.match(settingsCss, /nav a \{[^}]*min-height: 44px/);
  assert.match(settingsCss, /\.settings \.switch::after \{[^}]*inset: -6px 0/);
  // Search stays real: Enter opens the first registry result, counts live.
  assert.match(settings, /e\.key === "Enter" && results\[0\]/);
  assert.match(settings, /aria-live="polite"/);
  // Glass search capsule degrades opaque; groups are never glass.
  assert.match(settingsCss, /data-reduce-transparency/);
  assert.doesNotMatch(settingsCss, /\.settings-group \{[^}]*backdrop-filter/);
});

test("search: word scopes, list rows, no scope the API cannot serve", () => {
  assert.match(search, /class="scope"/);
  assert.match(searchCss, /height: 3\.5px/);
  assert.doesNotMatch(searchCss, /\.card, \.search-panel \.preview \{/); // rows, not result cards
  assert.match(search, /placeholder="Search identities, posts, modules…"/);
  assert.doesNotMatch(search, /placeholder="[^"]*Moliboo/);
  assert.match(search, /aria-label="Clear search"/);
  // The lazy body never restyles Shell's panel travel or frost.
  assert.doesNotMatch(search + searchCss, /panel-search|panel-body|translateY/);
  // Prefixed backdrop-filter first, standard last (R2 minifier lesson).
  for (const m of searchCss.matchAll(/-webkit-backdrop-filter: ([^;]+);\s*backdrop-filter: ([^;]+);/g))
    assert.equal(m[1], m[2]);
  assert.ok(searchCss.includes("-webkit-backdrop-filter"));
});

test("auth: real brand door, memory-only session said plainly", () => {
  const page = read("routes-app/sign-in/+page.svelte");
  assert.match(page, /<AuthPage label="Sign in to modula">/);
  assert.match(read("lib/app/domains/auth/AuthPage.svelte"), /<Brand flower=\{40\} \/>/);
  assert.match(signIn, /reloading signs you out/);
  assert.match(signIn, /not kept in browser storage; layout preferences may be/);
  assert.doesNotMatch(signIn, /localStorage|sessionStorage|document\.cookie|remember/i);
  assert.match(signInCss, /min-height: 54px/);
  for (const s of [settings, families, search, signIn, settingsCss, searchCss, signInCss]) {
    assert.doesNotMatch(s, /#[0-9a-fA-F]{3,8}\b/); // tokens only
    assert.doesNotMatch(s, /\{@html/);
  }
});
