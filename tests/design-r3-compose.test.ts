import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// R3 compose + post detail: native borderless composer, frameless replies.
// Source pins only; the real API behaviour stays covered by v4-compose and
// v4-post, and nothing here is visual or phone proof.
const compose = readFileSync("apps/web/src/lib/app/domains/compose/Compose.svelte", "utf8");
const detail = readFileSync("apps/web/src/lib/app/domains/post/PostDetail.svelte", "utf8");
const shell = readFileSync("apps/web/src/lib/app/shell.css", "utf8");
// Integration: styles re-expressed root-scoped in surfaces.css (#43 model);
 // pins now read that section, same declarations, filled shade via token.
const surfaces = readFileSync("apps/web/src/lib/app/styles/surfaces.css", "utf8");
const section = (a: string, b: string) => surfaces.slice(surfaces.indexOf(a), surfaces.indexOf(b));
const style = (s: string) => s === compose ? section("/* Compose (", "/* Identity extra") : section("/* Post detail (", "/* Search panel");

test("composer is no-card on Home and inside, sections are hairlines", () => {
  assert.match(compose, /class="field editor"/);
  assert.match(style(compose), /\.editor \{ padding: 0; border: 0; border-radius: 0; background: none;/);
  assert.match(style(compose), /\.editor textarea \{ border: 0; background: none;/);
  assert.match(shell, /\.composer-prompt \{[^}]*border: 0; border-radius: 0;[^}]*background: none;/);
  assert.match(style(compose), /\.domain-card \{[^}]*border-block-start: 1px solid var\(--separator\)/);
  assert.doesNotMatch(style(compose), /backdrop-filter|border-color: var\(--accent\)|var\(--tint\)/);
  assert.match(style(compose), /animation: compose-in/);
  assert.match(style(compose), /prefers-reduced-motion: reduce/);
  assert.match(style(compose), /\.button\.primary \{ background: var\(--action-fill\); \}/);
});

test("compose keeps real posting, honest drafts and a labelled editor", () => {
  assert.match(compose, /api\.createPost/);
  assert.match(compose, /api\.publishDraft/);
  assert.match(compose, /class="visually-hidden" for="compose-text"/);
  assert.match(compose, /What\'s on your mind\?/);
  assert.match(compose, /class:over=\{text\.trim\(\)\.length > TEXT_MAX\}/);
  assert.doesNotMatch(compose, /localStorage|sessionStorage/);
});

test("post detail is frameless: hairlines, neutral poll, borderless reply", () => {
  assert.match(style(detail), /\.replies \{[^}]*border-block-start/);
  assert.match(style(detail), /\.poll-option\[aria-pressed="true"\] \{\s*background: color-mix\(in srgb, var\(--text-1\)/);
  assert.match(style(detail), /\.reply-box textarea \{ border: 0;/);
  assert.match(style(detail), /\.reply-box \{[^}]*border: 0; border-radius: 0; background: none;/);
  assert.match(style(detail), /\.button\.primary \{ background: var\(--action-fill\); \}/);
  assert.doesNotMatch(style(detail), /border: 1px solid var\(--separator\)|3px solid var\(--accent\)|var\(--tint\)/);
  // Honest states unchanged: loading is never empty, failure is said.
  assert.match(detail, /No replies yet\./);
  assert.match(detail, /Replies did not load/);
});

test("44px floors and 320px-safe grids", () => {
  assert.match(style(compose), /minmax\(min\(200px, 100%\), 1fr\)/);
  assert.match(style(compose), /\.chip-button \{ min-height: var\(--target\)/);
  assert.match(style(detail), /button\.text-link \{ min-height: var\(--target\)/);
  assert.doesNotMatch(style(compose) + style(detail), /min-height: (?:[0-3]\d|4[0-3])px/);
});
