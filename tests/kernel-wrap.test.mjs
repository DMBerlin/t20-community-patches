import { test } from "node:test";
import assert from "node:assert/strict";
import { createWrapRegistry, fromFactory } from "../scripts/kernel/wrap.mjs";
import { unwrap } from "../scripts/lib/source.mjs";

test("the first registered wrapper is the innermost and chain lists owners inside out", () => {
  const { wrap, chain, list } = createWrapRegistry();
  class Target {
    run() {
      return ["base"];
    }
  }
  wrap(Target.prototype, "run", "a", function (original, ...args) {
    return [...original.apply(this, args), "a"];
  });
  wrap(Target.prototype, "run", "b", function (original, ...args) {
    return [...original.apply(this, args), "b"];
  });
  assert.deepEqual(new Target().run(), ["base", "a", "b"]);
  assert.deepEqual(chain(Target.prototype, "run"), ["a", "b"]);
  assert.deepEqual(chain(Target.prototype, "other"), []);
  assert.deepEqual(list(), [{ label: "Target#run", owners: ["a", "b"] }]);
});

test("labels default to the class name for static targets and accept an explicit label", () => {
  const { wrap, list } = createWrapRegistry();
  class Static {
    static make() {}
  }
  const model = { prepareDerivedData() {} };
  wrap(Static, "make", "a", (original) => original());
  wrap(model, "prepareDerivedData", "b", (original) => original(), { label: "CharacterData#prepareDerivedData" });
  assert.deepEqual(list(), [
    { label: "Static.make", owners: ["a"] },
    { label: "CharacterData#prepareDerivedData", owners: ["b"] }
  ]);
});

test("the wrapper receives this, the arguments and the original's return value untouched", async () => {
  const { wrap } = createWrapRegistry();
  const promise = Promise.resolve(1);
  function* gen() {
    yield 1;
  }
  const generator = gen();
  const target = {
    seen: null,
    sync(...args) {
      this.seen = args;
      return "ret";
    },
    async() {
      return promise;
    },
    gen() {
      return generator;
    }
  };
  for (const method of ["sync", "async", "gen"]) {
    wrap(target, method, "a", function (original, ...args) {
      return original.apply(this, args);
    });
  }
  assert.equal(target.sync(1, 2), "ret");
  assert.deepEqual(target.seen, [1, 2]);
  assert.equal(target.async(), promise);
  assert.equal(target.gen(), generator);
  assert.equal(await target.async(), 1);
});

test("exceptions of the original propagate through the wrapper", () => {
  const { wrap } = createWrapRegistry();
  const target = {
    fail() {
      throw new RangeError("boom");
    }
  };
  wrap(target, "fail", "a", function (original, ...args) {
    return original.apply(this, args);
  });
  assert.throws(() => target.fail(), RangeError);
});

test("unwrap returns the original after two wraps and wrap returns the replaced function", () => {
  const { wrap } = createWrapRegistry();
  const base = () => 1;
  const target = { run: base };
  assert.equal(wrap(target, "run", "a", (original) => original()), base);
  const first = target.run;
  assert.equal(wrap(target, "run", "b", (original) => original()), first);
  assert.equal(unwrap(target.run), base);
});

test("an invalid target, method or wrapper throws a TypeError naming the owner and leaves the target untouched", () => {
  const { wrap, list } = createWrapRegistry();
  const target = { run() {} };
  const snapshot = { ...target };
  assert.throws(() => wrap(target, "missing", "owner-x", (o) => o()), (e) => e instanceof TypeError && /owner-x/.test(e.message));
  assert.throws(() => wrap(target, "run", "owner-y", null), (e) => e instanceof TypeError && /owner-y/.test(e.message));
  assert.throws(() => wrap(null, "run", "owner-z", (o) => o()), (e) => e instanceof TypeError && /owner-z/.test(e.message));
  assert.deepEqual({ ...target }, snapshot);
  assert.equal("missing" in target, false);
  assert.deepEqual(list(), []);
});

test("fromFactory builds the replacement once from the captured original and keeps this, arguments and return", () => {
  const { wrap } = createWrapRegistry();
  const base = function (x) {
    return [this.id, x];
  };
  const target = { id: "t", run: base };
  const seen = [];
  wrap(
    target,
    "run",
    "a",
    fromFactory((original) => {
      seen.push(original);
      return function (...args) {
        return [...original.apply(this, args), "a"];
      };
    })
  );
  assert.deepEqual(target.run(1), ["t", 1, "a"]);
  assert.deepEqual(target.run(2), ["t", 2, "a"]);
  assert.deepEqual(seen, [base]);
});

test("wrapGetter chains getters declared on an ancestor, keeps the setter and lists the owners", () => {
  const { wrapGetter, chain, list } = createWrapRegistry();
  class Base {
    get value() {
      return this.n;
    }
    set value(n) {
      this.n = n;
    }
  }
  class Effect extends Base {}
  const base = Object.getOwnPropertyDescriptor(Base.prototype, "value").get;
  assert.equal(wrapGetter(Effect.prototype, "value", "a", function (get) { return get.call(this) + 1; }), base);
  wrapGetter(Effect.prototype, "value", "b", function (get) { return get.call(this) * 10; });
  const effect = new Effect();
  effect.value = 2;
  assert.equal(effect.value, 30);
  assert.equal(new Base().value, undefined, "the ancestor keeps its own getter");
  assert.equal(unwrap(Object.getOwnPropertyDescriptor(Effect.prototype, "value").get), base);
  assert.deepEqual(chain(Effect.prototype, "value"), ["a", "b"]);
  assert.deepEqual(list(), [{ label: "Effect#value", owners: ["a", "b"] }]);
});

test("wrapGetter refuses a missing getter or wrapper and leaves the target untouched", () => {
  const { wrapGetter, list } = createWrapRegistry();
  const target = { plain: 1, run() {} };
  assert.throws(() => wrapGetter(target, "plain", "owner-x", (g) => g()), (e) => e instanceof TypeError && /owner-x/.test(e.message));
  assert.throws(() => wrapGetter(target, "missing", "owner-y", (g) => g()), (e) => e instanceof TypeError && /owner-y/.test(e.message));
  const withGetter = { get value() { return 1; } };
  assert.throws(() => wrapGetter(withGetter, "value", "owner-z", null), (e) => e instanceof TypeError && /owner-z/.test(e.message));
  assert.equal(withGetter.value, 1);
  assert.equal(target.plain, 1);
  assert.deepEqual(list(), []);
});

test("a transaction that throws undoes its wrappers, newest first, and keeps the earlier ones", () => {
  class Base {
    get size() {
      return 1;
    }
  }
  Base.prototype.run = () => "base";
  class Doc extends Base {}
  const own = () => "own";
  Doc.prototype.own = own;
  const wraps = createWrapRegistry();
  wraps.wrap(Doc.prototype, "own", "kept", (original) => `kept(${original()})`);
  const kept = Doc.prototype.own;
  const err = new Error("late failure");
  assert.throws(
    () =>
      wraps.transaction(() => {
        wraps.wrap(Doc.prototype, "own", "failed", (original) => original());
        wraps.wrap(Doc.prototype, "run", "failed", (original) => original());
        wraps.wrapGetter(Doc.prototype, "size", "failed", (original) => original() + 1);
        throw err;
      }),
    err
  );
  assert.equal(Doc.prototype.own, kept);
  assert.equal(Object.hasOwn(Doc.prototype, "run"), false);
  assert.equal(Object.hasOwn(Doc.prototype, "size"), false);
  assert.equal(new Doc().size, 1);
  assert.deepEqual(wraps.list(), [{ label: "Doc#own", owners: ["kept"] }]);
});

test("a transaction that succeeds keeps its wrappers and returns the result", () => {
  class Doc {}
  Doc.prototype.run = () => 1;
  const wraps = createWrapRegistry();
  assert.equal(wraps.transaction(() => (wraps.wrap(Doc.prototype, "run", "a", (original) => original() + 1), "done")), "done");
  assert.equal(new Doc().run(), 2);
  assert.throws(() => wraps.transaction(() => wraps.transaction(() => {})), /do not nest/);
  assert.deepEqual(wraps.list(), [{ label: "Doc#run", owners: ["a"] }]);
});
