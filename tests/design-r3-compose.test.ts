import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// R3 compose + post detail: native borderless composer, frameless replies.
// Source pins only; the real API behaviour stays covered by v4-compose and
// v4-post, and nothing here is visual or phone proof.
const compose = readFileSync("apps/web/src/lib/app/domains/compose/Compose.svelte", "utf8");
const detail = readFileSync("apps/web/src/lib/app/domains/post/PostDetail.svelte", "utf8");
const style = (s: string) => s.slice(s.indexOf("<style>"));

test("composer editor is borderless glass, sections are hairlines not cards", () => {
  assert.match(compose, /class="field editor"/);
  assert.match(style(compose), /\.editor \{[^}]*border-radius: var\(--radius-panel\)/);
  assert.match(style(compose), /\.editor textarea \{ border: 0; background: none;/);
  assert.match(style(compose), /\.domain-card \{[^}]*border-block-start: 1px solid var\(--separator\)/);
  assert.doesNotMatch(style(compose), /border: 1px|border-color: var\(--accent\)|var\(--tint\)|#[0-9a-f]{3,6}\b/i);
  // Prefixed first, standard last (R2 minifier lesson); opaque fallbacks.
  const css = style(compose);
  assert.ok(css.indexOf("-webkit-backdrop-filter") < css.indexOf("\n    backdrop-filter"));
  assert.match(css, /prefers-reduced-transparency/);
  assert.match(css, /data-increase-contrast/);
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
  assert.doesNotMatch(style(detail), /border: 1px solid var\(--separator\)|3px solid var\(--accent\)|var\(--tint\)|#[0-9a-f]{3,6}\b/i);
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
