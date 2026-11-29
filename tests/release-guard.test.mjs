import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRelease } from "../tools/release-guard.mjs";

test("a tag newer than the latest release, or the first release, is accepted", () => {
  assert.equal(checkRelease("v0.10.0", { status: 200, tagName: "v0.9.3" }).ok, true);
  assert.equal(checkRelease("v1.0.0", { status: 404 }).ok, true);
});

test("an older or equal tag is refused", () => {
  assert.equal(checkRelease("v0.9.2", { status: 200, tagName: "v0.9.3" }).ok, false);
  assert.equal(checkRelease("v0.9.3", { status: 200, tagName: "v0.9.3" }).ok, false);
});

test("any failure to read the latest release refuses the tag", () => {
  const malformed = [{ tagName: "not-a-version" }, { tagName: "1.0.0" }, { tagName: "v01.1.0" }, { tagName: 2 }, {}].map((m) => ({ status: 200, ...m }));
  for (const latest of [{ status: 0 }, { status: 401 }, { status: 500 }, ...malformed]) {
    assert.equal(checkRelease("v1.0.0", latest).ok, false, JSON.stringify(latest));
  }
  assert.equal(checkRelease("1.0.0", { status: 404 }).ok, false);
  assert.equal(checkRelease("v01.2.3", { status: 404 }).ok, false);
});
