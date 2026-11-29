import { test } from "node:test";
import assert from "node:assert/strict";

import { hasStoredWorldValues, isStoredWorldSetting } from "../scripts/lib/stored-settings.mjs";

const ID = "t20-community-patches";

test("a user-scoped setting does not make the world look configured", () => {
  const stored = [{ key: `${ID}.lastStatus`, user: "gm1" }, { key: "core.time", user: null }];
  assert.equal(hasStoredWorldValues(stored, ID), false);
  assert.equal(isStoredWorldSetting(stored, ID, "lastStatus"), false);
});

test("a world-scoped setting of the module is found by prefix and by key", () => {
  const list = [{ key: `${ID}.patches`, user: null }, { key: `${ID}.ruleProfile` }];
  assert.equal(hasStoredWorldValues(list, ID), true);
  assert.equal(isStoredWorldSetting(list, ID, "ruleProfile"), true);
  assert.equal(isStoredWorldSetting(list, ID, "rule"), false);
});

test("another module with the same prefix and a missing storage are not this module's settings", () => {
  assert.equal(hasStoredWorldValues([{ key: `${ID}-extra.patches`, user: null }], ID), false);
  assert.equal(hasStoredWorldValues(undefined, ID), false);
});
