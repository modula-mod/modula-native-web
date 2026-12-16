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

test("settings: one native list system across core and every family", () => {
  // Every family header carries the same 30px tile; the CSS lives once,
  // in Settings, and reaches mounted families/security rows.
  assert.equal((families.match(/class="tile /g) ?? []).length, 7);
  assert.ok((settings.match(/class="tile /g) ?? []).length >= 8);
  assert.match(settings, /width: 30px; height: 30px/);
  assert.match(settings, /:global\(\.settings-group\)/);
  assert.doesNotMatch(families, /\.tile \{/);
  // Real identity only: handle/email props, a real door, no invented avatar.
  assert.match(settings, /surface\.onIdentity\(handle\)/);
  assert.doesNotMatch(settings, /avatarUrl|displayName \?\?/);
  // 44px targets: nav words, clear, and the switch hit area over its track.
  assert.match(settings, /nav a \{[^}]*min-height: 44px/);
  assert.match(settings, /:global\(\.switch\)::after \{[^}]*inset: -6px 0/);
  // Search stays real: Enter opens the first registry result, counts live.
  assert.match(settings, /e\.key === "Enter" && results\[0\]/);
  assert.match(settings, /aria-live="polite"/);
  // Glass search capsule degrades opaque; groups are never glass.
  assert.match(settings, /data-reduce-transparency/);
  assert.doesNotMatch(settings, /settings-group\) \{[^}]*backdrop-filter/);
});

test("search: word scopes, list rows, no scope the API cannot serve", () => {
  assert.match(search, /class="scope"/);
  assert.match(search, /height: 3\.5px/);
  assert.doesNotMatch(search, /\.card, \.preview \{/); // rows, not result cards
  assert.match(search, /placeholder="Search identities, posts, modules…"/);
  assert.doesNotMatch(search, /placeholder="[^"]*Moliboo/);
  assert.match(search, /aria-label="Clear search"/);
  // The lazy body never restyles Shell's panel travel or frost.
  assert.doesNotMatch(search, /panel-search|panel-body|translateY/);
  // Prefixed backdrop-filter first, standard last (R2 minifier lesson).
  for (const m of search.matchAll(/-webkit-backdrop-filter: ([^;]+);\s*\n\s*backdrop-filter: ([^;]+);/g))
    assert.equal(m[1], m[2]);
  assert.ok(search.includes("-webkit-backdrop-filter"));
});

test("auth: real brand door, memory-only session said plainly", () => {
  const page = read("routes-app/sign-in/+page.svelte");
  assert.match(page, /<AuthPage label="Sign in to modula">/);
  assert.match(read("lib/app/domains/auth/AuthPage.svelte"), /<Brand flower=\{40\} \/>/);
  assert.match(signIn, /reloading signs you out/);
  assert.match(signIn, /not kept in browser storage; layout preferences may be/);
  assert.doesNotMatch(signIn, /localStorage|sessionStorage|document\.cookie|remember/i);
  assert.match(signIn, /min-height: 54px/);
  for (const s of [settings, families, search, signIn]) {
    assert.doesNotMatch(s, /#[0-9a-fA-F]{3,8}\b/); // tokens only
    assert.doesNotMatch(s, /\{@html/);
  }
});
