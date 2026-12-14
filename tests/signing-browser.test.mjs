// Exercise the built, hydrated site with an isolated API transport. No request
// leaves the browser. The backend suite covers authorization and real writes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve, sep } from "node:path";
import { chromium } from "playwright-core";

const origin = "https://signing.test";
const build = resolve("apps/web/build");
const product = { productId: "test.sample", displayName: "Sample", state: "ACTIVE" };
const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

async function openSite(t, width, operator = true) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  const writes = [];
  let lookups = 0;
  let confirmed = false;
  const account = {
    account: { accountId: "target", handle: "builder", status: "active" },
    programme: { state: "PENDING" }, profile: null, organisations: [], products: [],
    signingGrants: [], publisherOwnership: [], entitlements: [], modulePermissions: [],
    installedModules: [], truncated: {},
  };
  const codes = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("dialog", dialog => dialog.accept());
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (url.origin === origin) {
      const file = resolve(build, path === "/" ? "index.html" :
        path.includes(".") ? "." + path : "." + path + ".html");
      if (file.startsWith(build + sep)) return route.fulfill({ path: file });
    }
    const ok = data => route.fulfill({ json: { ok: true, data } });
    if (url.origin !== "https://api.modula.digital") {
      errors.push("Unexpected request");
      return route.abort();
    }
    switch (path) {
      case "/v1/sessions":
        return ok({ accessToken: "fixture", refreshToken: "fixture", sessionId: "session",
          accessExpiresAt: expiresAt, refreshExpiresAt: expiresAt });
      case "/v1/accounts/me":
        return ok({ accountId: "signed-in", primaryHandle: operator ? "modula.digital" : "member", status: "active" });
      case "/v1/developer/board":
        return ok({ profile: null, programme: null, products: [product], counts: { products: 1, builds: 0, releases: 0, pendingReviews: 0 } });
      case "/v1/developer/publishers":
        return ok([{ publisherId: "example", displayName: "Example", namespaces: [] }]);
      case "/v1/developer/signing-grants": return ok([]);
      case "/v1/developer/products/test.sample": return ok({ product, sources: [] });
      case "/v1/publisher/modules/test.sample/github-releases":
        return ok([
          { releaseTag: "draft-v1", repository: "example/sample", draft: true, valid: false, invalidReason: "Draft releases cannot be ingested" },
          { releaseTag: "test.sample-v1.0.0", repository: "example/sample", draft: false, valid: true, packageAssetName: "sample.tgz" },
        ]);
      case "/v1/auth/step-up/totp":
        confirmed = request.postDataJSON().code === "123456";
        return ok({ stepUp: confirmed });
      case "/v1/admin/developer/accounts/lookup":
        lookups++;
        if (!confirmed) return route.fulfill({ status: 401,
          json: { ok: false, error: { code: "STEP_UP_REQUIRED", message: "Recent authentication required" } } });
        return ok(account);
      case "/v1/admin/developer/accounts/target/profile":
        writes.push(request.postDataJSON());
        account.profile = { displayName: writes[0].displayName, status: "ACTIVE" };
        return ok(account.profile);
      case "/v1/developer/products": return ok([product]);
      case "/v1/developer/products/test.sample/codes":
        if (request.method() === "GET") return ok({ items: codes, nextCursor: null });
        writes.push(request.postDataJSON());
        codes.push({ installCodeId: "sample-code", uses: 0, maxUses: 3, status: "active", expiresAt });
        return ok({ code: "PREVIEW-ONLY", expiresAt });
      case "/v1/developer/products/test.sample/codes/sample-code":
        if (request.method() !== "DELETE") errors.push("Incorrect revoke method");
        codes[0].status = "revoked";
        return ok(codes[0]);
      default:
        errors.push(request.method() + " " + path);
        return route.abort();
    }
  });
  const button = name => page.getByRole("button", { name, exact: true });
  async function open(name) {
    if (width <= 900) await button("Workspace menu").click();
    await page.locator("aside").getByRole("link", { name, exact: true }).click();
    await page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
  }
  await page.goto(origin + "/", { waitUntil: "networkidle" });
  await page.fill("#auth-email", "sample@example.invalid");
  await page.fill("#auth-password", "fixture");
  await button("Sign in").click();
  await page.getByRole("heading", { name: "Overview" }).waitFor();
  assert.equal(page.url(), origin + "/");
  return { page, open, button, writes, errors, lookups: () => lookups };
}

for (const width of [390, 1440]) {
  test("founder profile and tester invitations at " + width + "px", async t => {
    const { page, open, button, writes, errors, lookups } = await openSite(t, width);
    await open("Accounts");
    assert.equal(page.url(), origin + "/accounts");
    await page.fill("#account-handle", "@builder");
    await button("Find account").click();
    await page.getByText("Recent authentication required").waitFor();
    assert.equal(lookups(), 1);
    await page.fill("#totp-code", "123456");
    await button("Confirm identity").click();
    await page.getByText(/Identity confirmed/).waitFor();
    assert.equal(await page.inputValue("#totp-code"), "");
    await button("Find account").click();
    await page.fill("#display-name", "Test developer");
    await page.fill("#access-reason", "Developer requested a profile");
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await button("Create developer profile").click();
    await page.getByText("Test developer", { exact: true }).waitFor();
    assert.deepEqual(writes, [{ displayName: "Test developer", handle: "builder", reason: "Developer requested a profile" }]);
    assert.equal(await button("Create developer profile").count(), 0);
    await page.fill("#account-handle", "@different");
    assert.equal(await page.getByText("Test developer").count(), 0);
    await open("Install codes");
    await page.fill("#code-limit", "3");
    await button("Create install code").click();
    await page.getByText("PREVIEW-ONLY").waitFor();
    assert.equal(writes[1].maxAccounts, 3);
    assert.equal(writes[1].maxUses, 3);
    assert.ok(Date.parse(writes[1].expiresAt) > Date.now());
    await button("Hide code").click();
    await button("Revoke").click();
    await page.getByText(/3 uses · revoked/).waitFor();
    await page.locator("header").getByRole("link", { name: /guide/i }).click();
    await page.fill("#guide-search", "someone");
    await page.getByText("Give someone a profile").waitFor();
    assert.deepEqual(errors, []);
  });
}

test("ordinary account receives no operator actions on direct navigation", async t => {
  const { page, errors, lookups } = await openSite(t, 1280, false);
  assert.equal(await page.getByRole("link", { name: "Accounts", exact: true }).count(), 0);
  await page.goto(origin + "/accounts", { waitUntil: "networkidle" });
  await page.fill("#auth-email", "sample@example.invalid");
  await page.fill("#auth-password", "fixture");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.getByText(/Only the configured founder/).waitFor();
  assert.equal(lookups(), 0);
  assert.deepEqual(errors, []);
});

test("import a game manifest locally and select only a non-draft GitHub release", async t => {
  const { page, open, button, writes, errors } = await openSite(t, 390, false);
  await open("My publishing");
  await page.locator("#import-product").setInputFiles({
    name: "modula.product.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({
      schema: "modula.product.1.0", publisher: { id: "example" },
      identity: { id: "org.example.game", kind: "game", displayName: "My Game", version: "2.0.1" },
      source: { provider: "github", repository: "example/my-game" },
    })),
  });
  await page.getByText(/Last import/).waitFor();
  assert.equal(await page.inputValue("#new-product-kind"), "game");
  assert.equal(await page.inputValue("#new-product-id"), "org.example.game");
  assert.equal(await page.inputValue("#new-product-visibility"), "PRIVATE");
  await button("Find GitHub releases").click();
  await page.getByText("Draft releases cannot be ingested").waitFor();
  assert.equal(await button("Use release").count(), 1);
  await button("Use release").click();
  assert.equal(await page.inputValue("#release-tag"), "test.sample-v1.0.0");
  assert.equal(await page.inputValue("#release-repository"), "example/sample");
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});
