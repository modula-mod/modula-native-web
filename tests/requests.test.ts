import test from "node:test";
import assert from "node:assert/strict";
import { createRequestSequencer, runLatest } from "../apps/web/src/lib/app/requests";

// Per-surface stale-response guards. A slow earlier request must never
// overwrite — or error over — the view the person is looking at now.
// These tests pin the generation arithmetic behind that promise: begin()
// stales every earlier token, capture() belongs to the generation that
// produced it, and runLatest turns staled outcomes (success and failure
// alike) into { stale: true } while a current failure still throws.

/** A promise whose settlement the test controls by hand. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("begin returns a current check and stales every earlier token", () => {
  const sequencer = createRequestSequencer();
  const first = sequencer.begin();
  assert.equal(first(), true);
  const second = sequencer.begin();
  assert.equal(first(), false);
  assert.equal(second(), true);
});

test("capture belongs to the current generation and dies with it", () => {
  const sequencer = createRequestSequencer();
  const isCurrent = sequencer.begin();
  // Load-more work captures: it must not stale the load it extends, and
  // it must not outlive it either.
  const loadMore = sequencer.capture();
  assert.equal(isCurrent(), true);
  assert.equal(loadMore(), true);
  sequencer.begin();
  assert.equal(isCurrent(), false);
  assert.equal(loadMore(), false);
});

test("capture before any begin is staled by the first begin", () => {
  const sequencer = createRequestSequencer();
  const early = sequencer.capture();
  assert.equal(early(), true);
  sequencer.begin();
  assert.equal(early(), false);
});

test("sequencers are independent of each other", () => {
  const feed = createRequestSequencer();
  const search = createRequestSequencer();
  const feedCheck = feed.begin();
  const searchCheck = search.begin();
  feed.begin();
  assert.equal(feedCheck(), false);
  assert.equal(searchCheck(), true);
});

test("runLatest returns the value while it is still the latest load", async () => {
  const sequencer = createRequestSequencer();
  const result = await runLatest(sequencer, async () => "page-1");
  assert.deepEqual(result, { stale: false, value: "page-1" });
});

test("runLatest reports a staled success as stale, never the value", async () => {
  const sequencer = createRequestSequencer();
  const work = deferred<string>();
  const pending = runLatest(sequencer, () => work.promise);
  sequencer.begin(); // a newer load starts before the slow one lands
  work.resolve("old-page");
  assert.deepEqual(await pending, { stale: true });
});

test("runLatest swallows a staled failure the same way", async () => {
  const sequencer = createRequestSequencer();
  const work = deferred<string>();
  const pending = runLatest(sequencer, () => work.promise);
  sequencer.begin();
  work.reject(new Error("the slow request failed"));
  assert.deepEqual(await pending, { stale: true });
});

test("runLatest throws a failure that is still current", async () => {
  const sequencer = createRequestSequencer();
  const failure = new Error("the current request failed");
  await assert.rejects(
    runLatest(sequencer, async () => {
      throw failure;
    }),
    (e: unknown) => e === failure,
  );
});

test("a second runLatest stales the first, and the second wins", async () => {
  const sequencer = createRequestSequencer();
  const first = deferred<string>();
  const second = deferred<string>();
  const firstPending = runLatest(sequencer, () => first.promise);
  const secondPending = runLatest(sequencer, () => second.promise);
  second.resolve("new-page");
  assert.deepEqual(await secondPending, { stale: false, value: "new-page" });
  first.resolve("old-page");
  assert.deepEqual(await firstPending, { stale: true });
});

test("runLatest begins a new generation, staling captured load-more tokens", async () => {
  const sequencer = createRequestSequencer();
  sequencer.begin();
  const loadMore = sequencer.capture();
  assert.equal(loadMore(), true);
  await runLatest(sequencer, async () => "fresh-load");
  assert.equal(loadMore(), false);
});
