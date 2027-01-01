import test from "node:test";
import assert from "node:assert/strict";
import { GREENFIELD_API_ORIGIN } from "../packages/api-client/src/client";
import { isApiMedia, resolveMedia } from "../apps/web/src/lib/app/media";

// The media URL allowlist. API-origin media must go through the session's
// authed blob (a plain <img src> gets a 403 for anything non-public), a
// genuinely external URL renders only if it is https:, and everything else
// (data:, javascript:, plain http) is refused.
//
// resolveMedia calls URL.createObjectURL for the API path. Node's global
// URL has no usable object-URL registry for these tests, so the API-path
// tests below STUB URL.createObjectURL / URL.revokeObjectURL with a
// recording fake. That is the stated coverage limit of this file: the
// stub proves resolveMedia asks for an object URL for the fetched blob
// and revokes exactly that URL; it does not prove a browser can load the
// resulting src.

/** An authedBlob stub that records its calls and returns a fixed blob. */
function recordingBlob(fail?: Error) {
  const calls: string[] = [];
  const blob = new Blob(["media-bytes"], { type: "image/png" });
  const fn = async (url: string): Promise<Blob> => {
    calls.push(url);
    if (fail) throw fail;
    return blob;
  };
  return { fn, calls, blob };
}

/** Replace the object-URL functions with recording fakes until restore(). */
function stubObjectUrls() {
  const originalCreate = URL.createObjectURL;
  const originalRevoke = URL.revokeObjectURL;
  const created: unknown[] = [];
  const revoked: string[] = [];
  let n = 0;
  URL.createObjectURL = (obj: Blob | MediaSource): string => {
    created.push(obj);
    n += 1;
    return `blob:stub-${n}`;
  };
  URL.revokeObjectURL = (url: string): void => {
    revoked.push(url);
  };
  return {
    created,
    revoked,
    restore() {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    },
  };
}

test("isApiMedia accepts relative paths", () => {
  assert.equal(isApiMedia("/v1/media/abc"), true);
  assert.equal(isApiMedia("/"), true);
  assert.equal(isApiMedia("/media/x.png"), true);
});

test("isApiMedia accepts absolute URLs on the API origin", () => {
  assert.equal(isApiMedia(`${GREENFIELD_API_ORIGIN}/v1/media/abc`), true);
  assert.equal(isApiMedia(`${GREENFIELD_API_ORIGIN}/`), true);
});

test("isApiMedia refuses look-alike and foreign origins", () => {
  // The prefix check includes the trailing slash, so a host that merely
  // starts with the API origin's text is not API media.
  assert.equal(isApiMedia(`${GREENFIELD_API_ORIGIN}.evil.example/x.png`), false);
  assert.equal(isApiMedia("https://cdn.example.com/x.png"), false);
  // Plain http to the API host is not the API origin either.
  assert.equal(isApiMedia("http://api.modula.digital/x.png"), false);
});

test("isApiMedia refuses non-http schemes and empty input", () => {
  assert.equal(isApiMedia("data:image/png;base64,iVBORw0KGgo="), false);
  assert.equal(isApiMedia("javascript:alert(1)"), false);
  assert.equal(isApiMedia(""), false);
});

test("isApiMedia treats the bare origin with no path as not API media", () => {
  assert.equal(isApiMedia(GREENFIELD_API_ORIGIN), false);
});

test("isApiMedia classifies protocol-relative URLs as API media", () => {
  // Pinned behaviour, not an endorsement: "//host/..." starts with "/",
  // so it takes the authed-blob path. That is safe only because the
  // session's authedBlob re-proves the origin by URL parsing before any
  // credential is sent (see SessionManager.authedBlob / resolveApiUrl);
  // media.ts itself does not parse here.
  assert.equal(isApiMedia("//cdn.example.com/x.png"), true);
});

test("resolveMedia fetches API media through authedBlob and revokes the object URL", async () => {
  const urls = stubObjectUrls();
  try {
    const { fn, calls, blob } = recordingBlob();
    const resolved = await resolveMedia("/v1/media/abc", fn);
    assert.deepEqual(calls, ["/v1/media/abc"]);
    assert.ok(resolved);
    assert.equal(resolved.src, "blob:stub-1");
    assert.deepEqual(urls.created, [blob]);
    resolved.revoke();
    assert.deepEqual(urls.revoked, ["blob:stub-1"]);
  } finally {
    urls.restore();
  }
});

test("resolveMedia fetches absolute API-origin media through authedBlob", async () => {
  const urls = stubObjectUrls();
  try {
    const { fn, calls } = recordingBlob();
    const url = `${GREENFIELD_API_ORIGIN}/v1/media/abc`;
    const resolved = await resolveMedia(url, fn);
    assert.deepEqual(calls, [url]);
    assert.ok(resolved);
    assert.equal(resolved.src, "blob:stub-1");
  } finally {
    urls.restore();
  }
});

test("resolveMedia propagates an authedBlob failure instead of falling back", async () => {
  const urls = stubObjectUrls();
  try {
    const failure = new Error("403 from the API");
    const { fn } = recordingBlob(failure);
    await assert.rejects(resolveMedia("/v1/media/abc", fn), (e: unknown) => e === failure);
    assert.deepEqual(urls.created, []);
  } finally {
    urls.restore();
  }
});

test("resolveMedia passes a genuine external https URL through untouched", async () => {
  const urls = stubObjectUrls();
  try {
    const { fn, calls } = recordingBlob();
    const resolved = await resolveMedia("https://cdn.example.com/pic.png", fn);
    assert.deepEqual(calls, []);
    assert.ok(resolved);
    assert.equal(resolved.src, "https://cdn.example.com/pic.png");
    // The pass-through revoke is a no-op: no object URL was created.
    resolved.revoke();
    assert.deepEqual(urls.revoked, []);
  } finally {
    urls.restore();
  }
});

test("resolveMedia normalises an external https URL through the URL parser", async () => {
  const { fn } = recordingBlob();
  const resolved = await resolveMedia("https://CDN.Example.com/Pic.PNG", fn);
  assert.ok(resolved);
  assert.equal(resolved.src, "https://cdn.example.com/Pic.PNG");
});

test("resolveMedia refuses plain http and non-http schemes without fetching", async () => {
  const { fn, calls } = recordingBlob();
  const refused = [
    "http://example.com/x.png",
    "data:image/png;base64,iVBORw0KGgo=",
    "javascript:alert(1)",
    "blob:https://app.modula.digital/6f9619ff-8b86-4a2b-9d51-2f3f0e0e0e0e",
    "ftp://example.com/x.png",
  ];
  for (const url of refused) {
    assert.equal(await resolveMedia(url, fn), null, url);
  }
  assert.deepEqual(calls, []);
});

test("resolveMedia refuses unparseable input", async () => {
  const { fn, calls } = recordingBlob();
  assert.equal(await resolveMedia("not a url", fn), null);
  assert.equal(await resolveMedia("", fn), null);
  assert.deepEqual(calls, []);
});
