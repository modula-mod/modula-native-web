// Exercise the built, hydrated site with an isolated API transport. No request
// leaves the browser. The backend suite covers authorization and real writes.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { test } from "node:test";
import { resolve, sep } from "node:path";
import { chromium } from "playwright-core";

const packHash = createHash("sha256").update("sample").digest("hex");
const installation = {moduleId: "test.sample", version: "1.0.0", installationId: "i1"};
const origin = "https://signing.test";
const build = resolve("apps/web/build");
const product = { productId: "test.sample", publisherId: "example", displayName: "Sample", state: "ACTIVE" };
const expiresAt = new Date(Date.now() + 3_600_000).toISOString();

async function openSite(t, width, operator = true, { programmeEntry = false, noHistory = false, changeCandidate = false, proofPending = false, verifiedMain = false } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || "/usr/bin/google-chrome" });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  const writes = [];
  let lookups = 0;
  let confirmed = false;
  let approved = false;
  let jobState = "ready_for_signing";
  let jobReads = 0;
  let samples = 0;
  const account = {
    account: { accountId: "target", handle: "builder", status: "active" },
    programme: { state: "PENDING" }, profile: null, organisations: [], products: [],
    signingGrants: [], publisherOwnership: [], entitlements: [], modulePermissions: [],
    installedModules: [], truncated: {},
  };
  const codes = [];
  let profile = operator ? { displayName: "Operator", biography: "", website: null, status: "ACTIVE" } : null;
  let programme = operator ? { state: "ACTIVE" } : null;
  const publishers = [{ publisherId: "example", displayName: "Example", status: "verified", namespaces: [] }];
  const organisations = [{ displayName: "Invite", slug: "invite", organisationId: "team", role: "MEMBER", state: "INVITED" }];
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
      case "/v1/modules/test.sample/package-install-plan": {
        const input = request.postDataJSON();
        assert.equal(request.method(), "POST");
        assert.deepEqual(Object.keys(input).sort(), ["hostVersion", "platform", "version"]);
        assert.equal(input.version, "1.0.0");
        assert.equal(input.hostVersion, "1.1.0");
        if (input.platform === "android") return route.fulfill({ status: 409,
          json: { ok: false, error: { code: "CONFLICT", message: "No compatible package for this platform" } } });
        const packages = ["test.engine", "test.sample"].map(packageId => ({
          packageId, version: "1.0.0", platforms: ["ios"], releaseId: "module-release:" + packageId + ":1.0.0",
          schemaVersion: "modula.package.1", dependencies: packageId === "test.sample" ? [{ packageId: "test.engine" }] : [],
          trust: {verified: true, publisherVerified: true, revoked: false},
          signature: {algorithm: "Ed25519", keyId: "key", signature: "test"},
          artifact: {compressedSizeBytes: 120, sha256: packageId === "test.engine" ? "b".repeat(64) : "c".repeat(64)},
        }));
        const lock = {schemaVersion: "modula.package-lock.1", requested: ["test.sample"], packages,
          aggregateCompressedBytes: 240, aggregateInstalledEstimateBytes: 510};
        const canonical = JSON.stringify(lock, (_, v) => v && typeof v === "object" && !Array.isArray(v)
          ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v);
        return ok({lock, lockSha256: createHash("sha256").update(canonical).digest("hex")});
      }
      case "/v1/registry/releases/module-release%3Atest.sample%3A1.0.0/descriptor":
        return ok({
          moduleId: "test.sample", version: "1.0.0", releaseId: "module-release:test.sample:1.0.0", revoked: false,
          trust: {verified: true, signatureState: "verified", publisherVerified: true, signerRevoked: false},
          packageDigest: packHash, signature: {algorithm: "Ed25519", keyId: "key", signature: "test"},
          artifacts: [{digest: "c".repeat(64), size: 120, immutable: true}],
          provenance: {repository: "test/sample", commit: "a".repeat(40), releaseTag: "sample-v1"},
        });
      case "/v1/accounts/me":
        return ok({ accountId: "signed-in", primaryHandle: operator ? "modula.digital" : "member", status: "active" });
      case "/v1/developer/board":
        return ok({ profile, programme, organisations, products: [product], counts: { products: 1, builds: 0, releases: 0, pendingReviews: 0 } });
      case "/v1/developer/profile":
        writes.push([request.method(), path, request.postDataJSON()]);
        profile = { ...request.postDataJSON(), status: "ACTIVE" };
        return ok(profile);
      case "/v1/developer/programme/enrol":
        writes.push([request.method(), path, request.postDataJSON()]);
        programme = { state: "PENDING" };
        return ok(programme);
      case "/v1/developer/publishers":
        if (request.method() === "GET") return ok(publishers);
        writes.push([request.method(), path, request.postDataJSON()]);
        publishers.push({ ...request.postDataJSON(), status: "pending", namespaces: [] });
        return ok(publishers.at(-1));
      case "/v1/developer/publishers/sample-team/namespaces":
        writes.push([request.method(), path, request.postDataJSON()]);
        publishers.at(-1).namespaces.push({ ...request.postDataJSON(), verified: false });
        return ok({ verified: false });
      case "/v1/developer/organisations":
        writes.push([request.method(), path, request.postDataJSON()]);
        organisations.push({ ...request.postDataJSON(), role: "OWNER", state: "ACTIVE", organisationId: "my-team" });
        return ok(organisations.at(-1));
      case "/v1/developer/organisations/team/invitations/accept":
        writes.push([request.method(), path, request.postDataJSON()]);
        organisations[0].state = "ACTIVE";
        return ok(organisations[0]);
      case "/v1/modules/installed": return ok([{...installation, status: "enabled", permissionReviewRequired: false}]);
      case "/v1/modules/test.sample/installation-descriptor":
        return ok({ ...installation, enabled: true, launchEligible: true, permissionReview: { releaseId: "rel", status: "approved" },
          currentRelease: { ...installation, releaseId: "rel", packageDigest: packHash, revoked: false,
            signature: { algorithm: "Ed25519" }, trust: { verified: true, signatureState: "verified", signerRevoked: false },
            artifacts: [{ kind: "module-package", access: "installation", immutable: true, digestAlgorithm: "sha256", digest: packHash, size: 6 }] } });
      case "/v1/registry/artifacts/" + packHash:
        if (!request.headers().authorization) errors.push("No authenticated download");
        return route.fulfill({ contentType: "application/octet-stream", body: "sample" });
      case "/v1/admin/developer/programme":
        return ok({items: ["target", "signed-in"].map(accountId => ({programmeMembershipId: accountId, accountId, state: "PENDING", createdAt: expiresAt}))});
      case "/v1/admin/developer/publishers":
      case "/v1/admin/developer/products": return ok({items: []});
      case "/v1/admin/developer/product-governance": return ok({requests: []});
      case "/v1/admin/signing/grants":
        if (request.method() === "GET") return ok({grants: [], events: []});
        if (!confirmed) errors.push("Missing step-up");
        writes.push(request.postDataJSON());
        return ok({});
      case "/v1/admin/developer/programme/target":
        if (!confirmed) errors.push("Missing step-up");
        writes.push(request.postDataJSON());
        return ok({});
      case "/v1/admin/signing/approval-candidates/job":
        return ok({job_id: "job", module_id: "test.sample", state: approved ? "ready_for_signing" : "awaiting_approval",
          source_repository: "example/sample", approval_candidate_sha256: packHash, release_tag: "sample-v1", approval_sha256: approved ? packHash : null});
      case "/v1/admin/signing/approval-candidates/job/approve":
        if (!confirmed) errors.push("Missing step-up");
        writes.push(request.postDataJSON());
        approved = true;
        return ok({});
      case "/v1/publisher/release-jobs/test-job":
      case "/v1/publisher/release-jobs/test-job/sign":
      case "/v1/publisher/release-jobs/test-job/publish": {
        if (request.method() === "POST") {
          writes.push([path, request.postDataJSON()]);
          jobState = path.endsWith("/sign") ? "ready_for_review" : "published";
        }
        const signed = jobState !== "ready_for_signing";
        if (request.method() === "GET") jobReads++;
        return ok({jobId:"test-job", publisherId:"example", moduleId: "test.sample", sourceRepository:"example/sample", state:jobState,
          releaseTag:"sample-v1", sourceCommit:"a".repeat(40), version:"1.0.0", channel:"beta", revision:1,
          artifactSha256: changeCandidate && jobReads > 1 ? "0".repeat(64) : packHash, validation:{passed:true},
          preview:{permissions:[{permission:"records.read", reason:"Show saved records", risk:"low"}]},
          signature:{state:signed ? "verified" : "unsigned"}, signing:{requestId:signed ? "request" : null, approval:{sha256:packHash},
            receipt:signed ? {provider:"fixture",identityId:"example",statementSha256:packHash,approvalSha256:packHash,verifiedAt:expiresAt} : null},
          logSummary:[], actions:{canRequestSigning:!signed,canPublish:jobState==="ready_for_review"}});
      }
      case "/v1/developer/signing-grants":
        if (noHistory) return route.fulfill({ status: 503, json: { ok: false, error: { code: "UNAVAILABLE", message: "Unavailable" } } });
        return ok([]);
      case "/v1/developer/products/test.sample": return ok({ product: verifiedMain ? {...product, visibility: "BETA"} : product, sources: verifiedMain ? [
        {source_connection_id:"src1", product_id:product.productId, state:"ACTIVE", repository:"example/sample",
          signing_verified_at:"2026-01-01T00:00:00.000Z", default_branch:"main"},
      ] : proofPending ? [
        {source_connection_id:"src1", product_id:product.productId, state:"ACTIVE", repository:"example/sample",
          signing_challenge:"fixture-challenge", signing_verified_at:null, default_branch:"main"},
      ] : [] });
      case "/v1/publisher/studio/prepare":
        writes.push(request.postDataJSON());
        return ok({ archive: "AA==", sha256: "a".repeat(64) });
      case "/v1/publisher/modules/test.sample/github-releases":
        return ok([
          { releaseTag: "draft-v1", repository: "example/sample", draft: true, valid: false, invalidReason: "Draft releases cannot be ingested" },
          { releaseTag: "test.sample-v1.0.0", repository: "example/sample", draft: false, valid: true, packageAssetName: "sample.tgz" },
        ]);
      case "/v1/auth/step-up/totp":
        confirmed = request.postDataJSON().code === "123456";
        return ok({ stepUp: confirmed });
      case "/v1/admin/developer/signing-recovery":
        if (request.method() !== "GET" || !operator) errors.push("Invalid recovery request");
        if (!confirmed) return route.fulfill({ status: 401,
          json: { ok: false, error: { code: "STEP_UP_REQUIRED", message: "Recent authentication required" } } });
        samples++;
        return ok({ observedAt: Date.now() - (samples === 4 ? 120000 : 1000),
          vault: samples === 1 ? "sealed" : "active", credential: samples < 3 ? "unavailable" : "present" });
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
  if (programmeEntry) {
    await page.getByRole("link", { name: "Join the Builder Programme" }).click();
    await page.getByRole("link", { name: "Return to signing" }).waitFor();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
  }
  await page.fill("#auth-email", "sample@example.invalid");
  await page.fill("#auth-password", "fixture");
  await button("Sign in").click();
  await page.getByRole("heading", { name: programmeEntry ? "Builder Programme" : "Overview", level: 1 }).waitFor();
  assert.equal(page.url(), origin + (programmeEntry ? "/?tab=programme" : "/"));
  if (!programmeEntry) {
    const review = page.getByRole("link", { name: "Open verification review" });
    if (operator) {
      assert.equal(await review.getAttribute("href"), "https://verify.modula.digital/");
      assert.equal(await review.getAttribute("rel"), "noopener noreferrer");
    } else {
      assert.equal(await review.count(), 0);
    }
  }
  return { page, open, button, writes, errors, lookups: () => lookups };
}

for (const width of [390, 1440]) {
  test("self-enrolment from sign-in stays pending and cannot repeat at " + width + "px", async t => {
    const { page, open, button, writes, errors } = await openSite(t, width, false,
      { programmeEntry: true, noHistory: width === 390 });
    const enrol = button("Enrol in Builder Programme");
    await enrol.waitFor();
    assert.equal(await enrol.isDisabled(), true);
    if (width === 390) await page.getByText("Unavailable", { exact: true }).waitFor();
    await page.fill("#profile-name", " Builder ");
    await page.fill("#profile-site", "https://example.org");
    await button("Create my profile").click();
    await button("Save my profile").waitFor();
    await enrol.click();
    await page.getByText("Application pending").waitFor();
    assert.equal(await enrol.count(), 0);
    assert.equal(await page.getByText("Manage other builders").count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await open("My publishing");
    await page.getByRole("link", { name: "Developer profile and enrolment" }).click();
    await page.getByText("Application pending").waitFor();
    assert.deepEqual(writes, [
      ["PUT", "/v1/developer/profile", { displayName: "Builder", biography: "", website: "https://example.org" }],
      ["POST", "/v1/developer/programme/enrol", {}],
    ]);
    assert.deepEqual(errors, []);
  });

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

test("enrolled founder can open administration and request separate publisher and organisation access", async t => {
  const { page, open, button, writes, errors } = await openSite(t, 1440);
  await open("Builder Programme");
  await page.getByText("Membership active").waitFor();
  assert.equal(await button("Enrol in Builder Programme").count(), 0);
  const admin = page.getByRole("region", { name: "Programme administration" });
  for (const [name, path] of [["Accounts", "/accounts"], ["Builder governance", "/?tab=builders"], ["Signing grants", "/?tab=grants"]]) {
    assert.equal(await admin.getByRole("link", { name }).getAttribute("href"), path);
  }
  await page.getByText("Register a publisher", { exact: true }).click();
  await page.fill("#publisher-name", "Sample team");
  await page.fill("#publisher-id", "sample-team");
  await button("Register publisher").click();
  await page.getByText("Publisher registered for review.").waitFor();
  await page.getByText("Request a namespace", { exact: true }).click();
  assert.equal(await page.inputValue("#claim-for"), "sample-team");
  await page.fill("#namespace", "org.sample");
  await button("Request verification").click();
  await page.getByText("org.sample · Unverified").waitFor();
  await button("Accept invitation").click();
  await page.getByText("MEMBER · ACTIVE").waitFor();
  await page.getByText("Create an organisation", { exact: true }).click();
  await page.fill("#org-name", "Sample studio");
  await page.fill("#org-slug", "sample-studio");
  await button("Create organisation").click();
  await page.getByText("OWNER · ACTIVE").waitFor();
  assert.deepEqual(writes, [
    ["POST", "/v1/developer/publishers", { publisherId: "sample-team", displayName: "Sample team" }],
    ["POST", "/v1/developer/publishers/sample-team/namespaces", { namespace: "org.sample" }],
    ["POST", "/v1/developer/organisations/team/invitations/accept", {}],
    ["POST", "/v1/developer/organisations", { displayName: "Sample studio", slug: "sample-studio" }],
  ]);
  assert.deepEqual(errors, []);
});

test("ordinary account receives no operator actions on direct navigation", async t => {
  const { page, errors, lookups } = await openSite(t, 1280, false);
  assert.equal(await page.getByRole("link", { name: "Accounts", exact: true }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Vault recovery", exact: true }).count(), 0);
  // Restored session: sessionStorage survives this navigation, so restore()
  // brings the ordinary session back on /accounts — it must still receive
  // no operator actions (no sign-in form, no account lookup controls).
  await page.goto(origin + "/accounts", { waitUntil: "networkidle" });
  await page.getByText(/Only the configured founder/).waitFor();
  assert.equal(await page.locator("#auth-email").count(), 0);
  assert.equal(await page.locator("#account-handle").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Find account" }).count(), 0);
  assert.equal(lookups(), 0);
  // Cleared session: with the persisted session removed, direct navigation
  // to /accounts starts signed out, so the sign-in form appears; signing in
  // as the ordinary account still receives no operator actions.
  await page.evaluate(() => sessionStorage.clear());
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
  await page.getByText("Ask another grantor for a current signing grant under example.").waitFor();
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
  assert.equal(await button("Find GitHub releases").count(), 0);
  await page.selectOption("#product-select", "test.sample");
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

for (const width of [390, 1440]) {
  test("founder checks recovery after step-up at " + width + "px", async t => {
    const { page, open, button, errors, writes } = await openSite(t, width);
    await open("Vault recovery");
    await button("Check status").click();
    await page.getByText("Confirm your identity above to check Vault.").waitFor();
    await page.fill("#totp-code", "123456");
    await button("Confirm identity").click();
    await page.getByRole("heading", { name: "Unseal the existing Vault" }).waitFor();
    assert.equal(await page.inputValue("#totp-code"), "");
    assert.equal(await page.locator("input").count(), 1);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    for (const name of ["Restore the runner’s access", "Check the release prerequisites", "Check the signing runner"]) {
      await button("Check status").click();
      await page.getByRole("heading", { name }).waitFor();
    }
    await page.getByText("No fresh report").waitFor();
    assert.equal(await page.getByText("Active", { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  });
}

for (const width of [390, 1440]) {
  test("load, check and save an installed package at " + width + "px", async t => {
    const { page, open, button, errors, writes } = await openSite(t, width, false);
    await open("Packages");
    await page.setInputFiles("#package-tgz", { name: "sample.tgz", mimeType: "application/gzip", buffer: Buffer.from("sample") });
    await page.setInputFiles("#package-proof", { name: "sample-v1.provenance.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ productId: "test.sample", version: "1.0.0", repository: "test/sample",
        releaseCommit: "a".repeat(40), releaseTag: "sample-v1", packageFile: "sample.tgz", packageChecksum: packHash })) });
    await button("Check files").click();
    await page.getByText(/Package and provenance match/).waitFor();
    await button("Load installations").click();
    const [download] = await Promise.all([page.waitForEvent("download"), button("Download .tgz").click()]);
    assert.equal(download.suggestedFilename(), "test.sample-1.0.0.tgz");
    assert.equal(await readFile(await download.path(), "utf8"), "sample");
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await page.locator("header.mast").getByRole("link", {name: "Step-by-step guide"}).click();
    await button("Panel").click();
    await page.getByText(/panel picker/).waitFor();
    await button("Tester").click();
    assert.equal(await page.getByRole("link", {name: "Download a package"}).getAttribute("href"), "/?tab=packages");
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  });
}

test("operator membership, grant and exact-candidate controls send the reviewed values", async t => {
  const { page, open, button, errors, writes } = await openSite(t, 1440);
  await open("Builder governance");
  await page.fill("#totp-code", "123456");
  await button("Confirm identity").click();
  await page.getByText("Self review blocked").waitFor();
  await page.fill("#governance-reason", "Reviewed this application");
  await button("Activate").click();
  await page.getByText("Membership moved to ACTIVE.").waitFor();
  await open("Signing grants");
  await page.fill("#grantee-id", "target");
  await page.getByLabel("Explicit first-party authority").check();
  await page.fill("#grant-reason", "Access after review");
  await button("Issue bounded grant").click();
  await page.getByText("The bounded grant episode was recorded.").waitFor();
  await open("Release approval");
  await page.fill("#job-id", "job");
  await button("Load candidate").click();
  await page.fill("#evidence-reference", "review:sample");
  assert.ok(await button("Approve exact candidate").isDisabled());
  await page.getByLabel(/independently reviewed/).check();
  await button("Approve exact candidate").click();
  await page.getByText("The exact release candidate was approved and audited.").waitFor();
  assert.deepEqual(writes, [
    {state:"ACTIVE", reason:"Reviewed this application"},
    {publisherId:"modula", accountId:"target", firstPartyAuthorized:true, probationary:false, reason:"Access after review"},
    {candidateSha256:packHash, evidenceReference:"review:sample"},
  ]);
  assert.deepEqual(errors, []);
});

test("builder acknowledges signing and publication separately", async t => {
  const { page, open, button, errors, writes } = await openSite(t, 390, false);
  await open("My publishing");
  await page.getByLabel("Job ID", {exact: true}).fill("test-job");
  await button("Refresh job").click();
  const review = page.getByLabel(/I reviewed this exact release/);
  await review.waitFor();
  await page.getByText("Show saved records", {exact: true}).waitFor();
  assert.ok(await button("Request online signature").isDisabled());
  await review.check();
  await button("Request online signature").click();
  await page.getByText(/Verified receipt/).waitFor();
  assert.ok(await button("Request publication").isDisabled());
  await review.check();
  await button("Request publication").click();
  await page.getByText("published", {exact:true}).waitFor();
  assert.deepEqual(writes, ["sign","publish"].map(action => ["/v1/publisher/release-jobs/test-job/" + action, {permissionChangeAcknowledged:true}]));
  assert.deepEqual(errors, []);
});

for (const width of [390, 1440]) {
  test("device plan and dependencies match local bytes and clear on target change at " + width + "px", async t => {
    const { page, open, button, errors, writes } = await openSite(t, width, false);
    await open("Packages");
    await page.fill("#plan-product", "test.sample");
    await page.fill("#plan-version", "1.0.0");
    await page.selectOption("#plan-platform", "ios");
    await page.fill("#plan-host", "1.1.0");
    await button("Check package plan").click();
    await page.getByText(/Package plan found/).waitFor();
    await page.getByText("test.engine", {exact: true}).first().waitFor();
    await page.selectOption("#plan-platform", "android");
    assert.equal(await page.getByText(/Package plan found/).count(), 0);
    await button("Check package plan").click();
    await page.getByText(/No compatible package/).waitFor();
    assert.equal(await page.getByText("Dependency", {exact: true}).count(), 0);
    await page.setInputFiles("#package-tgz", { name: "sample.tgz", mimeType: "application/gzip", buffer: Buffer.from("sample") });
    await page.setInputFiles("#package-proof", { name: "sample-v1.provenance.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ productId: "test.sample", version: "1.0.0", repository: "test/sample",
        releaseCommit: "a".repeat(40), releaseTag: "sample-v1", packageFile: "sample.tgz", packageChecksum: packHash })) });
    await button("Check files").click();
    await page.getByText(/Package and provenance match/).waitFor();
    await page.selectOption("#plan-platform", "ios");
    await page.fill("#plan-host", "1.1.0");
    await button("Check package plan").click();
    await page.getByText(/Published archive and source match/).waitFor();
    await page.getByText("Plan and file checksums", {exact: true}).click();
    await page.getByText("c".repeat(64), {exact: true}).waitFor();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    await button("Clear files").click();
    assert.equal(await page.inputValue("#package-tgz"), "");
    assert.equal(await page.inputValue("#package-proof"), "");
    await page.locator("#plan-product").waitFor();
    assert.equal(await page.getByText(/Published archive and source match/).count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  });
}

for (const width of [390, 1280]) {
  test("load a product list without writes and isolate drafts, products and proofs at " + width, async t => {
    const { page, open, button, errors, writes } = await openSite(t, width, true, { proofPending: true });
    await open("My publishing");
    const hint = id => ({
      schema: "modula.product.1.0", publisher: { id: "example" }, visibility: "PUBLIC",
      identity: { id, kind: "game", displayName: "Game " + id, version: "2.0.1" },
      source: { provider: "github", repository: "example/my-game" },
    });
    const load = products => page.locator("#import-product").setInputFiles({
      name: "products.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ schema: "modula.product-list.1", products })),
    });
    await load([hint("test.first"), hint("test.second"), hint("test.sample")]);
    await page.getByText("Review the draft", {exact:true}).waitFor();
    assert.equal(await page.inputValue("#new-product-id"), "test.first");
    assert.equal(await page.inputValue("#new-product-visibility"), "PRIVATE");
    await page.selectOption("#new-product-visibility", "PUBLIC");
    await page.selectOption("#queue-item", "test.second");
    assert.equal(await page.inputValue("#new-product-id"), "test.second");
    assert.equal(await page.inputValue("#new-product-visibility"), "PRIVATE");
    await load([hint("test.first"), { ...hint("test.other"), publisher: { id: "unlinked" } }]);
    await page.getByText(/This publisher is not linked/).waitFor();
    assert.equal(await page.inputValue("#new-product-id"), "test.second");
    await page.selectOption("#queue-item", "test.sample");
    await button("Show proof").click();
    const [download] = await Promise.all([page.waitForEvent("download"), button("Download proof file").click()]);
    assert.equal(download.suggestedFilename(), "modula-signing-source.json");
    assert.deepEqual(JSON.parse(await readFile(await download.path(), "utf8")),
      { productId: "test.sample", sourceConnectionId: "src1", challenge: "fixture-challenge" });
    await page.selectOption("#queue-item", "test.first");
    assert.equal(await button("Download proof file").count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    assert.deepEqual(writes, []);
    assert.deepEqual(errors, []);
  });
}

test("a package change during review invalidates consent and sends no signature request", async t => {
  const { page, open, button, errors, writes } = await openSite(t, 390, false, { changeCandidate: true });
  await open("My publishing");
  await page.fill("#job-id-input", "test-job");
  await button("Refresh job").click();
  await page.getByLabel(/I reviewed this exact release/).check();
  await button("Request online signature").click();
  await page.getByText(/Release or access changed/).waitFor();
  assert.equal(await button("Request online signature").count(), 0);
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
});

for (const width of [390, 1440]) {
  test("runtime hints keep development builds private at " + width + "px", async t => {
    const { page, open, button, errors, writes } = await openSite(t, width, false);
    await open("My publishing");
    const declared = platform => ({
      path: "frontend/react-native/bundles/" + platform + ".js",
      sha256: "a".repeat(64), sizeBytes: 12345,
      mediaType: "application/vnd.modula.react-native" + (platform === "web" ? "-web" : "") + "+javascript",
    });
    const data = {
      schema: "modula.product.1.1", productStandard: "1.1", publisher: { id: "example" },
      identity: { id: "test.clock", version: "3.1.0", kind: "module", displayName: "Clock", visibility: "PUBLIC" },
      source: { provider: "github", repository: "example/clock" },
      frontend: { mode: "react-native", reactNative: {
        contractVersion: "1.0.0", kind: "module", network: "none", nativeCode: "none",
        entry: { rootComponent: "ModulaContributionRoot" },
        versions: { bridge: "0.1.0", react: "19.2.3", reactNative: "0.87.1", reactNativeWeb: "0.22.0", moduleSdk: "0.2.0" },
        bundles: { ios: declared("ios"), android: declared("android"), web: declared("web") },
      } },
    };
    const load = manifest => page.setInputFiles("#import-product", {
      name: "modula.product.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(manifest)),
    });
    await load(data);
    await page.getByText("React Native · MPS 1.1").waitFor();
    await page.getByText("module · SDK 0.2.0").waitFor();
    assert.equal(await page.inputValue("#new-product-visibility"), "PRIVATE");
    assert.equal(await page.isDisabled("#new-product-visibility"), true);
    assert.equal(await page.locator("#release-jobs").count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    data.identity.kind = data.frontend.reactNative.kind = "tab";
    await load(data);
    await page.getByText(/standalone tab/).waitFor();
    assert.equal(await button("Create draft product").count(), 0);
    await load({ ...data, identity: { ...data.identity, kind: "game" }, schema: "modula.product.1.0",
      productStandard: "1.0", frontend: {mode: "declarative"} });
    await page.getByText(/Declarative · MPS 1.0/).waitFor();
    assert.equal(await page.isDisabled("#new-product-visibility"), true);
    await load({ ...data, identity: { ...data.identity, kind: "engine" }, schema: "modula.product.1.0",
      productStandard: "1.0", frontend: {mode: "none"} });
    await page.getByText(/Engine · MPS 1.0/).waitFor();
    assert.equal(await page.isDisabled("#new-product-visibility"), true);
    await button("Clear import").click();
    assert.equal(await page.isDisabled("#new-product-visibility"), false);
    assert.equal(await page.inputValue("#new-product-id"), "");
    await open("Packages");
    await page.setInputFiles("#rn-package", {name: "clock.modula", mimeType: "application/gzip", buffer: Buffer.from("invalid")});
    await page.getByText(/Unreadable gzip archive/).waitFor();
    assert.equal(await page.getByText(/All three bundles match/).count(), 0);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= window.innerWidth));
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, []);
  });
}

for (const width of [390, 1440]) test("Studio prepares a private panel and blocks a damaged download at " + width, async t => {
  const {page, open, button, writes, errors} = await openSite(t, width);
  await open("My publishing");
  await page.getByText("Create a module or panel", {exact: true}).click();
  await page.selectOption("#studio-kind", "panel");
  await page.fill("#studio-title", "My list");
  await page.fill("#studio-id", "test.sample");
  await page.fill("#studio-repo", "example/sample");
  await page.fill("#studio-rows", "One\nTwo");
  await button("Build private package").click();
  await page.locator(".creator [role=alert]").waitFor();
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0], {recipe: {kind: "panel", productId: "test.sample", publisherId: "example",
    title: "My list", version: "0.1.0-beta.1", repository: "example/sample", items: ["One", "Two"], contact: "", notes: ""}, beta: false});
  await page.fill("#studio-version", "0.2.0-beta.5");
  const device = page.getByRole("checkbox", { name: "iPhone test build" });
  await device.check();
  assert.equal(await button("Check beta candidate").count(), 0);
  await button("Build private package").click();
  await page.locator(".creator [role=alert]").waitFor();
  assert.equal(writes.length, 2);
  assert.deepEqual(writes[1], {recipe: {...writes[0].recipe, version: "0.0.0"}, beta: false});
  await device.uncheck();
  assert.equal(await page.inputValue("#studio-version"), "0.2.0-beta.5");
  assert.equal(await button("Submit for review").count(), 0);
  assert.equal(await button("Download .modula").count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});

for (const width of [390, 1440]) test("Studio rejects an unbound main build at " + width, async t => {
  const { page, open, button, writes, errors } = await openSite(t, width, true, {verifiedMain: true});
  await open("My publishing");
  await button("Check beta from main").click();
  await page.locator("#build-main [role=alert]").waitFor();
  assert.deepEqual(writes, [{mainProductId: "test.sample", beta: true}]);
  assert.equal(await button("Submit this build for review").count(), 0);
  assert.equal(await button("Download unsigned .modula").count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
});
