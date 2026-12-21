import test from "node:test";
import assert from "node:assert/strict";
import {
  ERROR_HOME_LABEL,
  ERROR_HOME_PATH,
  errorPageCopy,
} from "../apps/web/src/lib/error-page";

test("404 copy says only that the address matched no page on this site", () => {
  const copy = errorPageCopy(404);
  assert.equal(copy.title, "No page at this address");
  assert.match(copy.message, /did not match a page on this site/);
});

test("error copy never claims a page was deleted or moved", () => {
  for (const status of [404, 400, 403, 500, 0, Number.NaN]) {
    const copy = errorPageCopy(status);
    const text = (copy.title + " " + copy.message).toLowerCase();
    assert.ok(!text.includes("deleted"), "status " + status + " claims deletion");
    assert.ok(!text.includes("moved"), "status " + status + " claims a move");
  }
});

test("non-404 statuses get the generic copy, which claims no cause", () => {
  const generic = errorPageCopy(500);
  assert.equal(generic.title, "Something went wrong");
  for (const status of [400, 401, 403, 418, 502, 0, -1, Number.NaN]) {
    assert.deepEqual(errorPageCopy(status), generic);
  }
});

test("the way back always points at the site root", () => {
  assert.equal(ERROR_HOME_PATH, "/");
  assert.equal(ERROR_HOME_LABEL, "Back to the start");
  for (const status of [404, 500]) {
    const copy = errorPageCopy(status);
    assert.equal(copy.homePath, ERROR_HOME_PATH);
    assert.equal(copy.homeLabel, ERROR_HOME_LABEL);
  }
});

test("brand stays lowercase in every error string", () => {
  for (const status of [404, 500]) {
    const copy = errorPageCopy(status);
    const text = copy.title + " " + copy.message + " " + copy.homeLabel;
    assert.ok(!text.includes("Modula"), "status " + status + " capitalises the brand");
  }
});
