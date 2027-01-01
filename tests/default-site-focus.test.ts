import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const appCss = readFileSync(
  new URL("../apps/web/src/app.css", import.meta.url),
  "utf8",
);
const studioCss = readFileSync(
  new URL("../apps/web/src/studio.css", import.meta.url),
  "utf8",
);

function ruleBody(css: string, selector: string): string {
  const start = css.indexOf(selector);
  assert.notEqual(start, -1, "missing selector: " + selector);
  const open = css.indexOf("{", start);
  const close = css.indexOf("}", open);
  assert.ok(open !== -1 && close !== -1, "unterminated rule: " + selector);
  return css.slice(open + 1, close);
}

test("default site gives links and buttons a designed keyboard focus", () => {
  const body = ruleBody(appCss, "a:focus-visible");
  assert.ok(
    appCss.includes("button:focus-visible"),
    "buttons must share the :focus-visible rule with links",
  );
  assert.match(body, /outline:\s*3px solid var\(--accent\)/);
  assert.match(body, /outline-offset:\s*3px/);
});

test("default site focus geometry matches the studio shell rule", () => {
  const studio = ruleBody(studioCss, ".studio :focus-visible");
  assert.match(studio, /outline:\s*3px solid var\(--accent\)/);
  assert.match(studio, /outline-offset:\s*3px/);
  const site = ruleBody(appCss, "a:focus-visible");
  assert.match(site, /outline:\s*3px solid var\(--accent\)/);
  assert.match(site, /outline-offset:\s*3px/);
});

test("no outline is removed in app.css outside the .field controls", () => {
  const occurrences = appCss.split("outline: none").length - 1;
  assert.equal(occurrences, 1, "only the .field controls may drop the outline");
  const at = appCss.indexOf("outline: none");
  const open = appCss.lastIndexOf("{", at);
  const prevClose = appCss.lastIndexOf("}", open);
  const selector = appCss.slice(prevClose + 1, open);
  assert.ok(selector.includes(".field input"), "outline: none must stay on .field input");
  assert.ok(selector.includes(".field select"), "outline: none must stay on .field select");
  const focus = ruleBody(appCss, ".field textarea:focus");
  assert.match(focus, /box-shadow:/, ".field controls replace the outline with a ring");
});
