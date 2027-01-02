import { test } from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { chromium } from "playwright-core";

// Exercise the exact static artifact without reaching a production account.
for (const width of [390, 1440]) {
  test("review queue requires server access and a separate strong decision at " + width + "px", async t => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    page.setDefaultTimeout(5000);
    const origin = "https://review.test";
    const api = "https://api.modula.digital";
    const errors = [];
    const decisions = [];
    const at = Date.now();
    const row = {
      applicationId: "application-fixture-1", handle: "fixture.person", type: "person", state: "pending",
      revision: 1, createdAt: new Date(at).toISOString(), updatedAt: new Date(at).toISOString(),
      selfApplication: false, statement: "My statement.", documentCollection: { enabled: false },
      reviewReason: null, reverificationDueAt: null,
    };
    let allowed = false;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (url.origin === origin && /^(?:\/|\/assets\/[\w.-]+|\/modula-[\w.-]+)$/.test(path)) {
        return route.fulfill({ path: resolve("apps/verify/build", path === "/" ? "index.html" : path.slice(1)) });
      }
      if (url.origin !== api || req.headers().referer || req.headers().cookie) {
        errors.push(path);
        return route.abort();
      }
      const headers = { "access-control-allow-origin": origin, "access-control-allow-headers": "authorization,content-type",
        "access-control-allow-methods": "GET,POST,DELETE,OPTIONS" };
      if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
      const ok = data => route.fulfill({ headers, json: { ok: true, data } });
      const deny = (status, code) => route.fulfill({ headers, status, json: { ok: false, error: { code, message: code } } });
      if (path === "/v1/sessions") return ok({ sessionId: "fixture", accessToken: "fixture", refreshToken: "fixture",
        accessExpiresAt: new Date(at + 900000).toISOString(), refreshExpiresAt: new Date(at + 86400000).toISOString() });
      if (path === "/v1/accounts/me") return ok({ accountId: "fixture", primaryHandle: "modula.digital", status: "active" });
      if (path === "/v1/sessions/current") return ok({});
      if (path === "/v1/admin/verification/applications") {
        return allowed ? ok({ applications: row.revision === 1 ? [row] : [], nextCursor: null }) : deny(403, "FORBIDDEN");
      }
      if (path.endsWith("/" + row.applicationId)) return ok({ application: row, history: [] });
      if (path.endsWith("/transitions")) {
        decisions.push(req.postDataJSON());
        row.revision++;
        row.state = "under_review";
        return ok({ application: row });
      }
      if (path === "/v1/auth/step-up/totp") {
        return req.postDataJSON().code === "123456" ? ok({ stepUp: true, authenticationStrength: "strong" }) : deny(401, "INVALID_CREDENTIALS");
      }
      errors.push(path);
      return route.abort();
    });
    const button = name => page.getByRole("button", { name, exact: true });
    const login = async () => {
      await page.fill("#verify-email", "fixture@example.invalid");
      await page.fill("#verify-password", "fixture");
      await button("Sign in to review").click();
    };
    await page.goto(origin);
    await login();
    await page.locator(".door .alert").waitFor();
    assert.equal(await page.locator(".application").count(), 0);
    allowed = true;
    await login();
    await page.locator(".application").click();
    await button("Start review").click();
    const confirm = button("Confirm — start review");
    assert.ok(await confirm.isDisabled());
    await page.fill("#step-up-code", "000000");
    await button("Use authenticator code").click();
    await page.locator(".step-up .alert").waitFor();
    assert.ok(await confirm.isDisabled());
    await page.fill("#step-up-code", "123456");
    await button("Use authenticator code").click();
    await page.locator("#step-up-code").waitFor({ state: "detached" });
    assert.equal(decisions.length, 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await confirm.click();
    await page.waitForFunction(() => !document.querySelector(".decision"));
    assert.deepEqual(decisions.map(d => [d.action, d.expectedRevision]), [["start_review", 1]]);
    await button("Sign out").click();
    await page.locator("#verify-email").waitFor();
    assert.equal(await page.getByText(row.statement).count(), 0);
    assert.deepEqual(errors, []);
  });
}
