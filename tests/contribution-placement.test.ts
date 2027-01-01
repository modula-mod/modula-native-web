// Dedicated coverage for the RNW contribution placement controller
// (apps/web/src/lib/contribution-placement.svelte.ts).
//
// tests/contribution-mount.test.ts case 16 exercises this controller only
// through the mount caller and only for the basic close / resize / share
// paths. This file pins the controller on its own: the subscribe seam
// ContributionHost.svelte mirrors into its runes, the exact notification
// rules, invalid-resize handling (including non-number values a bridge
// caller could supply), state ordering when a listener throws, share
// delegation details, and independence between controllers.
//
// Nothing here fetches, mounts an iframe, or touches a real share sheet:
// the placement host is a fake and the share seam is injected, exactly as
// the module's own injectable-seam comment intends.
import test from "node:test";
import assert from "node:assert/strict";
import {
  createPlacementController,
  type PlacementHost,
} from "../apps/web/src/lib/contribution-placement.svelte";

function fakeHost(applyHeight: (h: number) => number | null = (h) => h) {
  const host = {
    closes: 0,
    heightCalls: 0,
    seenHeights: [] as number[],
    requestClose() {
      host.closes += 1;
    },
    applyHeight(h: number) {
      host.heightCalls += 1;
      host.seenHeights.push(h);
      return applyHeight(h);
    },
  };
  return host satisfies PlacementHost & typeof host;
}

function counter() {
  const fn = () => {
    fn.calls += 1;
  };
  fn.calls = 0;
  return fn;
}

test("initial state: not closed, no applied height, all handlers present", () => {
  const placement = createPlacementController(fakeHost());
  assert.equal(placement.closed, false);
  assert.equal(placement.appliedHeight, null);
  assert.equal(typeof placement.handlers.onClose, "function");
  assert.equal(typeof placement.handlers.onResizeRequest, "function");
  assert.equal(typeof placement.handlers.onShare, "function");
});

test("close: exactly once through the host, repeat calls are silent no-ops", () => {
  const host = fakeHost();
  const placement = createPlacementController(host);
  const listener = counter();
  placement.subscribe(listener);

  assert.equal(placement.handlers.onClose?.(), undefined);
  assert.equal(placement.closed, true);
  assert.equal(host.closes, 1);
  assert.equal(listener.calls, 1);

  placement.handlers.onClose?.();
  placement.handlers.onClose?.();
  assert.equal(placement.closed, true);
  assert.equal(host.closes, 1, "the placement host is asked to close exactly once");
  assert.equal(listener.calls, 1, "repeat closes do not notify again");
});

test("close: does not invent or clear an applied height", () => {
  const placement = createPlacementController(fakeHost());
  placement.handlers.onClose?.();
  assert.equal(placement.appliedHeight, null);

  const resized = createPlacementController(fakeHost());
  resized.handlers.onResizeRequest?.(320);
  resized.handlers.onClose?.();
  assert.equal(resized.appliedHeight, 320, "closing keeps the last applied height readable");
});

test("resize: returns the height the placement actually applied, never the request echoed back", () => {
  const host = fakeHost((h) => Math.min(Math.max(h, 120), 400));
  const placement = createPlacementController(host);

  assert.equal(placement.handlers.onResizeRequest?.(600), 400, "clamped down by the placement");
  assert.equal(placement.appliedHeight, 400);
  assert.equal(placement.handlers.onResizeRequest?.(50), 120, "clamped up by the placement");
  assert.equal(placement.appliedHeight, 120);
  assert.equal(placement.handlers.onResizeRequest?.(250.5), 250.5, "fractional heights pass through untouched");
  assert.equal(placement.appliedHeight, 250.5);
  assert.deepEqual(host.seenHeights, [600, 50, 250.5], "the host sees the raw requests, in order");
});

test("resize: a placement that does not resize answers null and records null", () => {
  const placement = createPlacementController(fakeHost(() => null));
  const listener = counter();
  placement.subscribe(listener);

  assert.equal(placement.handlers.onResizeRequest?.(300), null);
  assert.equal(placement.appliedHeight, null);
  assert.equal(listener.calls, 1, "a null application is still a state notification");

  // After a successful resize, a later null application replaces the
  // recorded height: the controller records what was applied, not the
  // best height it has ever seen.
  const host = fakeHost((h) => (h > 500 ? null : h));
  const second = createPlacementController(host);
  assert.equal(second.handlers.onResizeRequest?.(300), 300);
  assert.equal(second.appliedHeight, 300);
  assert.equal(second.handlers.onResizeRequest?.(900), null);
  assert.equal(second.appliedHeight, null);
});

test("resize: invalid heights never reach the host, change nothing and do not notify", () => {
  const host = fakeHost();
  const placement = createPlacementController(host);
  const listener = counter();
  placement.subscribe(listener);

  assert.equal(placement.handlers.onResizeRequest?.(280), 280);
  assert.equal(listener.calls, 1);
  const callsBefore = host.heightCalls;

  const invalid: unknown[] = [
    0,
    -0,
    -1,
    -250.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    "300",
    "",
    null,
    undefined,
    true,
    false,
    {},
    [],
    () => 300,
  ];
  for (const value of invalid) {
    assert.equal(
      placement.handlers.onResizeRequest?.(value as number),
      null,
      "invalid height " + String(value) + " answers null",
    );
  }
  assert.equal(host.heightCalls, callsBefore, "no invalid height reached the placement host");
  assert.equal(placement.appliedHeight, 280, "the last applied height is untouched");
  assert.equal(listener.calls, 1, "invalid heights do not notify");
  assert.equal(placement.closed, false);
});

test("resize: the smallest positive and largest finite heights are valid", () => {
  const placement = createPlacementController(fakeHost());
  assert.equal(placement.handlers.onResizeRequest?.(Number.MIN_VALUE), Number.MIN_VALUE);
  assert.equal(placement.handlers.onResizeRequest?.(Number.MAX_VALUE), Number.MAX_VALUE);
  assert.equal(placement.appliedHeight, Number.MAX_VALUE);
});

test("resize: still applies after close (the controller does not gate resize on closed)", () => {
  const host = fakeHost();
  const placement = createPlacementController(host);
  placement.handlers.onClose?.();
  assert.equal(placement.handlers.onResizeRequest?.(200), 200);
  assert.equal(placement.appliedHeight, 200);
  assert.equal(host.heightCalls, 1);
});

test("subscribe: subscribing alone does not notify; every state change notifies once", () => {
  const placement = createPlacementController(fakeHost());
  const first = counter();
  const second = counter();
  placement.subscribe(first);
  placement.subscribe(second);
  assert.equal(first.calls, 0);
  assert.equal(second.calls, 0);

  placement.handlers.onResizeRequest?.(200);
  assert.equal(first.calls, 1);
  assert.equal(second.calls, 1);

  placement.handlers.onResizeRequest?.(200);
  assert.equal(first.calls, 2, "a repeat resize to the same height still notifies");
  assert.equal(second.calls, 2);

  placement.handlers.onClose?.();
  assert.equal(first.calls, 3);
  assert.equal(second.calls, 3);
});

test("subscribe: unsubscribe removes only that listener and is safe to repeat", () => {
  const placement = createPlacementController(fakeHost());
  const kept = counter();
  const removed = counter();
  placement.subscribe(kept);
  const unsubscribe = placement.subscribe(removed);

  placement.handlers.onResizeRequest?.(100);
  assert.equal(kept.calls, 1);
  assert.equal(removed.calls, 1);

  unsubscribe();
  unsubscribe();
  placement.handlers.onResizeRequest?.(150);
  placement.handlers.onClose?.();
  assert.equal(kept.calls, 3);
  assert.equal(removed.calls, 1, "an unsubscribed listener hears nothing more");
});

test("subscribe: notification iterates a snapshot taken before listeners run", () => {
  const placement = createPlacementController(fakeHost());
  const late = counter();
  const removedMidNotify = counter();
  let unsubscribeRemoved = () => {};

  placement.subscribe(() => {
    // Subscribing during a notification must not join that same round.
    placement.subscribe(late);
    // Unsubscribing during a notification must not stop this round either:
    // the controller iterates a copy of the listener set.
    unsubscribeRemoved();
  });
  unsubscribeRemoved = placement.subscribe(removedMidNotify);

  placement.handlers.onResizeRequest?.(100);
  assert.equal(late.calls, 0, "a listener added mid-notification is not called in that round");
  assert.equal(removedMidNotify.calls, 1, "a listener removed mid-notification is still called in that round");

  placement.handlers.onResizeRequest?.(110);
  assert.equal(late.calls, 1, "the late listener joins the next round");
  assert.equal(removedMidNotify.calls, 1, "the removed listener is gone by the next round");
});

test("subscribe: a throwing listener propagates, but state and the host call already happened", () => {
  const host = fakeHost();
  const placement = createPlacementController(host);
  placement.subscribe(() => {
    throw new Error("listener failed");
  });

  assert.throws(() => placement.handlers.onResizeRequest?.(300), /listener failed/);
  assert.equal(host.heightCalls, 1, "the placement applied the height before listeners ran");
  assert.equal(placement.appliedHeight, 300, "the applied height was recorded before listeners ran");

  assert.throws(() => placement.handlers.onClose?.(), /listener failed/);
  assert.equal(host.closes, 1, "the host was asked to close before listeners ran");
  assert.equal(placement.closed, true, "closed was set before listeners ran");

  // The throw does not reopen the controller: a repeat close is the usual
  // no-op and does not throw again.
  assert.equal(placement.handlers.onClose?.(), undefined);
  assert.equal(host.closes, 1);
});

test("handlers: work destructured, with no receiver (the bridge calls them bound or bare)", () => {
  const host = fakeHost();
  const placement = createPlacementController(host);
  const { onClose, onResizeRequest } = placement.handlers;
  assert.equal(onResizeRequest?.(180), 180);
  onClose?.();
  assert.equal(placement.closed, true);
  assert.equal(host.closes, 1);
});

test("share: with no share sheet the handler honestly answers false and touches nothing", async () => {
  const host = fakeHost();
  const placement = createPlacementController(host, undefined);
  const listener = counter();
  placement.subscribe(listener);

  const result = placement.handlers.onShare?.("hello");
  assert.ok(result instanceof Promise, "the share handler is always async");
  assert.equal(await result, false);
  assert.equal(placement.closed, false);
  assert.equal(placement.appliedHeight, null);
  assert.equal(listener.calls, 0, "sharing does not notify placement listeners");
  assert.equal(host.closes, 0);
  assert.equal(host.heightCalls, 0);
});

test("share: a successful sheet receives exactly the text and answers true", async () => {
  const seen: { text: string }[] = [];
  const placement = createPlacementController(fakeHost(), async (data) => {
    seen.push(data);
  });

  assert.equal(await placement.handlers.onShare?.("hello modula"), true);
  assert.deepEqual(seen, [{ text: "hello modula" }], "text alone, under the text key only");
  assert.equal(await placement.handlers.onShare?.(""), true, "empty text is still handed to the sheet");
  assert.deepEqual(seen[1], { text: "" });
});

test("share: a refused sheet answers false; a user cancellation answers true", async () => {
  const refused = createPlacementController(fakeHost(), async () => {
    throw new Error("sheet unavailable");
  });
  assert.equal(await refused.handlers.onShare?.("hello"), false);

  const refusedWithString = createPlacementController(fakeHost(), async () => {
    // eslint-disable-next-line no-throw-literal
    throw "nope";
  });
  assert.equal(await refusedWithString.handlers.onShare?.("hello"), false, "a non-Error refusal is still false");

  const cancelled = createPlacementController(fakeHost(), async () => {
    throw new DOMException("cancelled", "AbortError");
  });
  assert.equal(
    await cancelled.handlers.onShare?.("hello"),
    true,
    "AbortError means the sheet was presented and the user cancelled it",
  );
});

test("controllers are independent: state, hosts and listeners never leak across instances", () => {
  const hostA = fakeHost();
  const hostB = fakeHost();
  const a = createPlacementController(hostA);
  const b = createPlacementController(hostB);
  const listenerB = counter();
  b.subscribe(listenerB);

  a.handlers.onResizeRequest?.(222);
  a.handlers.onClose?.();

  assert.equal(a.closed, true);
  assert.equal(a.appliedHeight, 222);
  assert.equal(b.closed, false);
  assert.equal(b.appliedHeight, null);
  assert.equal(hostB.closes, 0);
  assert.equal(hostB.heightCalls, 0);
  assert.equal(listenerB.calls, 0, "controller A never notifies controller B listeners");
});
