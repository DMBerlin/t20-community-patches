import { test } from "node:test";
import assert from "node:assert/strict";
import { API_VERSION, createPublicApi } from "../scripts/kernel/public-api.mjs";
import { APPLY_STATES } from "../scripts/kernel/diagnosis.mjs";
import { createAppliedChanges } from "../scripts/services/applied-changes.mjs";

const DEF = "system.attributes.defesa.bonus";
const FEATURES = [
  { id: "patch-a", settings: [{ key: "flag" }, { key: "count" }, { key: "text" }, { key: "missing" }] },
  { id: "patch-off", settings: [{ key: "offKey" }] },
  { id: "rule-a", settings: [{ key: "ruleKey" }] },
  { id: "rule-bad" }
];

/** The API over a mutable status and a settings store; `registered` lists the registered keys. */
function build({ status = [], store = {}, registered = Object.keys(store), service = null } = {}) {
  const state = { status, service };
  const api = createPublicApi({
    features: FEATURES,
    status: () => state.status,
    isRegistered: (key) => registered.includes(key),
    getSetting: (key) => {
      if (!(key in store)) throw new Error(`setting ${key} not registered`);
      return store[key];
    },
    getAppliedChanges: () => state.service
  });
  return { api, state };
}

const patch = (id, state, extra = {}) => ({ id, kind: "patch", state, ...extra });
const rule = (id, state) => ({ id, kind: "rule", state });

test("apiVersion is 1", () => {
  assert.equal(API_VERSION, 1);
  assert.equal(build().api.apiVersion, 1);
  assert.ok(Object.isFrozen(build().api));
});

test("status: fresh frozen copies; changing them never touches the module; lateProbe changes are seen", () => {
  const entry = patch("patch-a", "unverified", { diagnosis: { bug: "unknown", confidence: "low" } });
  const { api, state } = build({ status: [entry, rule("rule-a", "installed")] });
  const first = api.status;
  assert.ok(Object.isFrozen(first) && Object.isFrozen(first[0]) && Object.isFrozen(first[0].diagnosis));
  assert.notEqual(api.status, first, "each read is a new copy");
  assert.notEqual(first[0], entry);
  assert.notEqual(first[0].diagnosis, entry.diagnosis);
  assert.throws(() => first.push({}), TypeError);
  assert.throws(() => (first[0].state = "applied"), TypeError);
  assert.throws(() => (first[0].diagnosis.bug = "present"), TypeError);
  const copy = structuredClone(first);
  copy[0].state = "applied";
  assert.equal(api.isActive("patch-a"), false);
  assert.equal(api.status[0].state, "unverified");
  // lateProbe updates the internal entry in place.
  entry.state = "applied";
  entry.diagnosis = { bug: "present", confidence: "high" };
  assert.equal(api.status[0].state, "applied");
  assert.equal(api.status[0].diagnosis.bug, "present");
  assert.equal(api.isActive("patch-a"), true);
  state.status = [];
  assert.deepEqual(api.status, []);
});

test("isActive: every apply state; inactive patch states; rules installed or not; unknown id; before the boot", () => {
  for (const state of ["applied", "applied-unverified", "applied-guarded", "suspected-fixed", "forced"]) {
    assert.ok(APPLY_STATES.has(state));
    assert.equal(build({ status: [patch("patch-a", state)] }).api.isActive("patch-a"), true, state);
  }
  for (const state of ["disabled", "fixed", "unverified", "incompatible", "error"]) {
    assert.equal(build({ status: [patch("patch-a", state)] }).api.isActive("patch-a"), false, state);
  }
  assert.equal(build({ status: [rule("rule-a", "installed")] }).api.isActive("rule-a"), true);
  for (const state of ["incompatible", "error"]) assert.equal(build({ status: [rule("rule-a", state)] }).api.isActive("rule-a"), false);
  assert.equal(build({ status: [patch("patch-a", "applied")] }).api.isActive("nope"), false);
  assert.equal(build().api.isActive("patch-a"), false, "empty status before the boot");
});

test("setting: only declared keys of active features that are registered, falsy values included", () => {
  const store = { flag: false, count: 0, text: "", offKey: true, ruleKey: "r" };
  const { api } = build({ status: [patch("patch-a", "applied"), patch("patch-off", "disabled"), rule("rule-a", "installed")], store });
  assert.equal(api.setting("patch-a", "flag"), false);
  assert.equal(api.setting("patch-a", "count"), 0);
  assert.equal(api.setting("patch-a", "text"), "");
  assert.equal(api.setting("rule-a", "ruleKey"), "r");
  assert.equal(api.setting("patch-a", "ruleKey"), undefined, "not declared by this feature");
  assert.equal(api.setting("unknown", "flag"), undefined);
  assert.equal(api.setting("patch-off", "offKey"), undefined, "the feature is not active");
  assert.doesNotThrow(() => api.setting("patch-a", "missing"));
  assert.equal(api.setting("patch-a", "missing"), undefined, "declared but not registered");
});

test("setting: a store that throws answers undefined", () => {
  const { api } = build({ status: [patch("patch-a", "applied")], registered: ["flag"] });
  assert.equal(api.setting("patch-a", "flag"), undefined);
});

/** Core-like actor and effect classes, with the applied-changes service over them. */
function appliedService() {
  class Effect {
    static applyChangeField(target, change) {
      if (change.boom) throw new Error("boom");
      return change.value;
    }
  }
  class Actor {
    constructor(queue = []) {
      this.queue = queue;
    }
    applyActiveEffects(phase) {
      for (const change of phase === "initial" ? this.queue : []) Effect.applyChangeField(this, change, {});
    }
  }
  const wrap = (target, method, wrapper) => {
    const original = target[method];
    target[method] = function (...args) {
      return wrapper.call(this, original, ...args);
    };
  };
  const service = createAppliedChanges({ actorProto: Actor.prototype, EffectClass: Effect, wrap });
  const prepare = (actor) => {
    actor.applyActiveEffects("initial");
    actor.applyActiveEffects("final");
  };
  return { Actor, service, prepare };
}

test("appliedChanges: null without the service or before a preparation; a frozen snapshot without mutators", () => {
  const { Actor, service, prepare } = appliedService();
  const actor = new Actor([{ key: DEF, type: "add", value: "2", effect: { id: "e", name: "Anel" } }]);
  const { api, state } = build();
  assert.equal(api.appliedChanges(actor), null, "service not installed");
  state.service = service;
  assert.equal(api.appliedChanges(actor), null, "actor not prepared");
  assert.equal(api.appliedChanges(null), null);
  prepare(actor);
  const snapshot = api.appliedChanges(actor);
  assert.deepEqual(Object.keys(snapshot), ["changes", "suppressed", "contributions"]);
  assert.ok(Object.isFrozen(snapshot) && Object.isFrozen(snapshot.changes) && Object.isFrozen(snapshot.changes[0]));
  assert.deepEqual([snapshot.suppressed, snapshot.contributions], [[], []], "an empty list is not null");
  assert.equal(snapshot.changes[0].value, "2");
  assert.equal(snapshot.changes[0].effectId, "e");
  for (const mutator of ["reportSuppressed", "contribute"]) {
    assert.equal(mutator in snapshot, false);
    assert.equal(mutator in api, false);
  }
});

test("appliedChanges: a synthetic token actor is its own actor; a failed preparation keeps the previous snapshot", () => {
  const { Actor, service, prepare } = appliedService();
  const { api } = build({ service });
  const base = new Actor([{ key: DEF, type: "add", value: "1" }]);
  const token = Object.create(base);
  token.queue = [{ key: DEF, type: "add", value: "4" }];
  prepare(base);
  assert.equal(api.appliedChanges(token), null);
  prepare(token);
  assert.deepEqual(api.appliedChanges(base).changes.map((c) => c.value), ["1"]);
  assert.deepEqual(api.appliedChanges(token).changes.map((c) => c.value), ["4"]);
  const previous = api.appliedChanges(base);
  base.queue = [{ key: DEF, type: "add", value: "9", boom: true }];
  assert.throws(() => prepare(base), /boom/);
  assert.equal(api.appliedChanges(base), previous);
});
