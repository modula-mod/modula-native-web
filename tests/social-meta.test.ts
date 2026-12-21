// Social/Open Graph meta guard for the shared site shell. app.html is the
// one shell shared by the default and app-only builds, so the card a link
// unfurls with comes from here. The card reuses the description the site
// already makes about itself and the flower asset that already ships —
// no new copy, and deliberately no og:url/canonical: which host serves
// which build is a deployment fact this file does not decide.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appHtml = readFileSync(join(root, "apps/web/src/app.html"), "utf8");

function metaContent(pattern: RegExp): string | null {
  const match = appHtml.match(pattern);
  return match ? match[1] : null;
}

const description = metaContent(
  /<meta\s+name="description"\s+content="([^"]*)"\s*\/?>/,
);
const ogTitle = metaContent(
  /<meta\s+property="og:title"\s+content="([^"]*)"\s*\/?>/,
);
const ogDescription = metaContent(
  /<meta\s+property="og:description"\s+content="([^"]*)"\s*\/?>/,
);
const ogType = metaContent(
  /<meta\s+property="og:type"\s+content="([^"]*)"\s*\/?>/,
);
const ogImage = metaContent(
  /<meta\s+property="og:image"\s+content="([^"]*)"\s*\/?>/,
);

test("app.html carries the four Open Graph properties", () => {
  assert.ok(description, "meta description must exist");
  assert.equal(ogTitle, "modula");
  assert.ok(ogDescription, "og:description must exist");
  assert.equal(ogType, "website");
  assert.ok(ogImage, "og:image must exist");
});

test("og:description reuses the meta description verbatim", () => {
  assert.equal(ogDescription, description);
});

test("og:image names a file that exists under apps/web/static", () => {
  assert.ok(ogImage);
  assert.ok(
    ogImage.startsWith("%sveltekit.assets%/"),
    "og:image must resolve through %sveltekit.assets%",
  );
  const fileName = ogImage.slice("%sveltekit.assets%/".length);
  assert.ok(fileName.length > 0);
  assert.ok(
    existsSync(join(root, "apps/web/static", fileName)),
    `apps/web/static/${fileName} must exist`,
  );
});

test("no invented og:url, canonical or twitter handle", () => {
  assert.ok(!appHtml.includes('property="og:url"'));
  assert.ok(!appHtml.includes('rel="canonical"'));
  assert.ok(!appHtml.includes("twitter:"));
});
