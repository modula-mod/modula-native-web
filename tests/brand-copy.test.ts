import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The brand is always lowercase "modula" in the default site's own system
// copy. This guard covers only the five default-site files fixed in this
// slice; it does not police people's names, handles or post text, the
// signing division's components (StudioShell and the Signing components),
// or the shared doctrine line in packages/api-client/src/shell.ts.
const files = [
  "apps/web/src/lib/PlatformHome.svelte",
  "apps/web/src/routes/+layout.svelte",
  "apps/web/src/routes/sign-in/+page.svelte",
  "apps/web/src/routes/forgot-password/+page.svelte",
  "apps/web/src/lib/SignInForm.svelte",
];

test("no capitalised brand word in the default site's own copy", () => {
  const offenders: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (/\b(Modula|MODULA)\b/.test(line)) offenders.push(file + ":" + (i + 1));
    });
  }
  assert.deepEqual(offenders, []);
});

test("the default site still names modula in lowercase", () => {
  for (const file of files) {
    assert.match(readFileSync(file, "utf8"), /\bmodula\b/, file);
  }
});
