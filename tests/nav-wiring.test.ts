// Navigation wiring: a surface only exists for the person using the web
// app when the shell can actually route to it. In-Mail shipped as a
// surface in #90 but was never added to the shell's view type, hash
// router, render list, navigation or commands, so it was unreachable at
// every viewport; the rail (with the only Audio Rooms link) is hidden at
// phone width with no replacement entry. These tests pin the wiring end
// to end so a surface can never ship unwired again.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMMANDS, filterCommands } from "../apps/web/src/lib/app/workspace";

const read = (name: string) =>
  readFileSync(new URL(`../apps/web/src/lib/app/${name}`, import.meta.url), "utf8");

const shell = read("Shell.svelte");
const surfaces = read("Surfaces.svelte");
const discover = read("Discover.svelte");
const settings = read("Settings.svelte");
const shellCss = read("shell.css");

test("mail is a shell view with a title", () => {
  assert.match(shell, /type View =[^;]*"mail";/);
  assert.match(shell, /mail: "In-Mail",/);
});

test("the hash router accepts #mail", () => {
  assert.match(
    shell,
    /\["home","discover","activity","identity","moliboo","settings","channels","communities","reels","saved","drafts","feeds","packs","rooms","stories","creator","topics","mail"\] as string\[\]/,
  );
});

test("the shell renders the surfaces branch for mail, and surfaces render Mail", () => {
  assert.match(
    shell,
    /\["channels","communities","reels","saved","drafts","feeds","packs","rooms","stories","creator","topics","mail"\]\.includes\(view\)/,
  );
  assert.match(surfaces, /view==="mail"/);
  assert.match(surfaces, /<Mail \{v3\}\/>/);
});

test("one shared Explore list drives the rail and the mobile sheet", () => {
  assert.match(shell, /const exploreLinks: \[View, string\]\[\] = \[/);
  assert.match(shell, /\["rooms", "Audio Rooms"\]/);
  assert.match(shell, /\["mail", "In-Mail"\]/);
  // Rail and sheet iterate the same list — no second list to drift.
  assert.match(shell, /\{#each exploreLinks as \[id,label\]\}/);
  assert.match(shell, /\{#each exploreLinks as \[id, label\]\}/);
});

test("the mobile header carries an Explore button and the sheet exists", () => {
  assert.match(shell, /class="icon-button mobile-explore" aria-label="Explore"/);
  assert.match(shell, /aria-expanded=\{exploreOpen\}/);
  assert.match(shell, /class="explore-sheet"/);
  assert.match(shell, /aria-label="Explore"/);
  // Hidden with the other mobile-only chrome by default, shown at phone width.
  assert.match(shellCss, /\.mobile-wordmark, \.mobile-search, \.mobile-explore \{ display: none; \}/);
  assert.match(shellCss, /\.mobile-search, \.mobile-explore \{ display: grid; \}/);
});

test("In-Mail is a command, findable by its own words", () => {
  const mail = COMMANDS.find((c) => c.id === "mail");
  assert.ok(mail, "COMMANDS names a mail command");
  assert.equal(mail.label, "Go to In-Mail");
  assert.deepEqual(filterCommands("in-mail").map((c) => c.id), ["mail"]);
  // "email" also names the notification-settings command (its keywords
  // say so); In-Mail must be among the matches, not the only one.
  assert.ok(filterCommands("email").some((c) => c.id === "mail"));
});

test("discover doors include Audio Rooms and In-Mail", () => {
  assert.match(discover, /\["rooms", "Audio Rooms", "Live and scheduled"\]/);
  assert.match(discover, /\["mail", "In-Mail", "Read-only"\]/);
});

test("the stale not-on-the-web claims are gone", () => {
  assert.doesNotMatch(settings, /Chats, In-Mail and calls/);
  assert.match(settings, /<li>Chats and calls<\/li>/);
  assert.doesNotMatch(shell, /staying signed in after a reload are not on the web yet/);
  // The lines that are still true stay said, plainly.
  assert.match(settings, /<li>Creating an account<\/li>/);
  assert.match(settings, /<li>Staying signed in after this tab is closed<\/li>/);
  assert.match(settings, /<li>Payments and Premium checkout<\/li>/);
});
