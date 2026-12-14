import { test } from "node:test";
import assert from "node:assert/strict";
import { createAppliedChanges } from "../scripts/services/applied-changes.mjs";
import { buildSuppressedRecord, changeMeta, freezeData } from "../scripts/lib/applied-record.mjs";
import {
  appendLines,
  defenseItemLines,
  fieldsFromChanges,
  isBreakdownKey,
  isTrackedKey,
  keyReaches,
  muteItemLines,
  residual,
  skillModifierKeys,
  suppressedLines
} from "../scripts/lib/applied-breakdown.mjs";

const DEF = "system.attributes.defesa.bonus";
const wrap = (target, method, wrapper) => {
  const original = target[method];
  target[method] = function (...args) {
    return wrapper.call(this, original, ...args);
  };
};

/**
 * Core-like classes: applyActiveEffects applies `this.queue` (and runs `this.during`) in each phase. With `prepare`,
 * the actor also has prepareData: initial, `derived`, final, then `after` (the publication boundary).
 */
function setup({ withPrepareData = false } = {}) {
  class Effect {
    static applyChangeField(target, change) {
      if (change.boom) throw new Error("boom");
      change.mutate?.();
      if ("returns" in change) return change.returns;
      return { [change.key]: change.value };
    }
  }
  class Actor {
    constructor(queue = []) {
      this.queue = queue;
      this._completedActiveEffectPhases = new Set();
    }
    applyActiveEffects(phase) {
      if (typeof phase !== "string") phase = this._completedActiveEffectPhases.has("initial") ? "final" : "initial";
      if (this._completedActiveEffectPhases.has(phase)) return;
      this._completedActiveEffectPhases.add(phase);
      this.during?.(phase);
      for (const change of this.queue.filter((c) => (c.phase ?? "initial") === phase)) Effect.applyChangeField(this, change, {});
    }
  }
  if (withPrepareData) {
    Actor.prototype.prepareData = function () {
      this._completedActiveEffectPhases.clear();
      this.applyActiveEffects("initial");
      this.derived?.();
      this.applyActiveEffects("final");
      this.after?.();
    };
  }
  const warnings = [];
  const api = createAppliedChanges({ actorProto: Actor.prototype, EffectClass: Effect, wrap, warn: (msg) => warnings.push(msg) });
  const prepare = (actor) => {
    actor._completedActiveEffectPhases.clear();
    actor.applyActiveEffects("initial");
    actor.applyActiveEffects("final");
  };
  return { Actor, Effect, api, prepare, warnings };
}

const change = (key, value, extra = {}) => ({ key, type: "add", value, priority: 20, effect: { name: "E" }, ...extra });

test("records only tracked keys applied during a cycle and publishes them when the final phase returns", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor([change(DEF, "2"), change("system.detalhes.raca", "x"), change(DEF, "1", { phase: "final" })]);
  actor.during = (phase) => phase === "final" && assert.equal(api.changes(actor), null);
  prepare(actor);
  assert.deepEqual(
    api.changes(actor).map((c) => [c.key, c.label, c.value, c.phase]),
    [
      [DEF, "E", "2", "initial"],
      [DEF, "E", "1", "final"]
    ]
  );
  Effect.applyChangeField(actor, change(DEF, "9"), {});
  assert.equal(api.changes(actor).length, 2, "outside a cycle nothing is recorded");
});

test("queries (modifyTarget: false) are not recorded", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor();
  actor.during = (phase) => phase === "initial" && Effect.applyChangeField(actor, change(DEF, "3"), { modifyTarget: false });
  prepare(actor);
  assert.deepEqual(api.changes(actor), []);
});

test("a change the field rejects (applyChangeField returns undefined) is not recorded; a no-op that returns a value is", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor([
    change(DEF, "1", { returns: undefined }),
    change(DEF, "2", { returns: 0 }),
    change(DEF, "3", { returns: "" }),
    change(DEF, "4", { returns: false })
  ]);
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2", "3", "4"]);
});

test("a phase that throws discards its cycle and keeps the previous one", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor([change(DEF, "2")]);
  prepare(actor);
  actor.queue = [change(DEF, "5"), change(DEF, "1", { boom: true })];
  assert.throws(() => prepare(actor), /boom/);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"]);
  actor._completedActiveEffectPhases.delete("final");
  actor.applyActiveEffects("final");
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"], "a final phase without its initial publishes nothing");
});

test("reports are kept per actor, once per origin, and ignored outside a cycle", () => {
  const { Actor, api, prepare } = setup();
  const a = new Actor();
  const b = new Actor();
  const origin = {};
  a.during = (phase) => {
    if (phase !== "initial") return;
    api.reportSuppressed(a, { key: DEF, label: "R", value: 1, reason: "folded" }, origin);
    api.reportSuppressed(a, { key: DEF, label: "R", value: 1, reason: "folded" }, origin);
    api.contribute(a, "system.pericias.luta.bonus", { label: "X", value: -2, owner: "o" });
    api.contribute(a, "system.pericias.luta.bonus", { label: "X", value: -4, owner: "o" });
  };
  api.reportSuppressed(a, { key: DEF, label: "Before", value: 1, reason: "folded" });
  prepare(a);
  prepare(b);
  assert.deepEqual(api.suppressed(a).map((s) => s.label), ["R"]);
  assert.deepEqual(api.contributions(a, "system.pericias.luta.bonus").map((c) => c.value), [-4]);
  assert.deepEqual(api.contributions(a, "system.pericias.acro.bonus"), []);
  assert.deepEqual(api.suppressed(b), []);
  a.during = null;
  prepare(a);
  assert.deepEqual(api.suppressed(a), [], "each cycle starts empty");
});

test("without applyActiveEffects or applyChangeField the API is inert and warns", () => {
  const warnings = [];
  const api = createAppliedChanges({ actorProto: {}, EffectClass: class {}, wrap, warn: (msg) => warnings.push(msg) });
  assert.equal(warnings.length, 1);
  assert.equal(api.changes({}), null);
});

test("breakdown lines: wildcard reports reach concrete skills, accessories are left to the item lines", () => {
  assert.ok(keyReaches("system.pericias.*.bonus", "system.pericias.luta.bonus"));
  assert.ok(!keyReaches("system.pericias.*.bonus", "system.pericias.luta.outros"));
  const suppressed = [
    { key: DEF, label: "Anel", value: 1, reason: "not-stacking", item: { id: "r", accessory: true } },
    { key: DEF, label: "Magia", value: "x", reason: "not-stacking" },
    { key: "system.modificadores.pericias.ataque", label: "Ataque", value: 2, reason: "folded" }
  ];
  assert.deepEqual(suppressedLines(suppressed, DEF), [{ label: "Magia", value: 0, muted: true, reason: "not-stacking" }]);
  assert.deepEqual(
    suppressedLines(suppressed, skillModifierKeys("luta", "for")).map((l) => l.label),
    ["Ataque"]
  );
  assert.deepEqual(suppressedLines(suppressed, skillModifierKeys("acro", "des")), []);
});

const html = (rows, sum) =>
  `<ul class="fieldBonuses">${rows.map(([l, v]) => `<li class="flexrow"><label>${l}:</label><span>${v}</span></li>`).join("")}\n<hr>\n<li class="flexrow"><label>Total:</label><span>${sum}</span></li></ul>`;

test("breakdown lines: muting keeps the HTML when an item line is not found; appending fixes the total", () => {
  const base = html([["A", "+2"], ["A", "+3"]], "+5");
  const muted = muteItemLines(base, [
    { label: "A", value: 2, muted: false },
    { label: "A", value: 3, muted: true, reason: "not-counted" }
  ]);
  assert.match(muted, /<label>A:<\/label><span>\+2<\/span>.*t20cp-muted"><label>A:<\/label><span>\(\+3\)/s);
  assert.match(muted, /Total:<\/label><span>\+2</);
  assert.equal(muteItemLines(base, [{ label: "B", value: 3, muted: true }]), base);
  assert.match(appendLines(base, [{ label: "<b>", value: -1 }]), /&lt;b&gt;:<\/label><span>-1<\/span>.*Total:<\/label><span>\+4</s);
  assert.equal(appendLines("<p>no total</p>", [{ label: "X", value: 1 }]), "<p>no total</p>");
  assert.equal(residual(Number.NaN, 3), 0);
  assert.equal(residual(5, 5.0000001), 0);
});

test("a phase the core rejects as already completed keeps the cycle being recorded", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor([change(DEF, "2")]);
  actor.during = (phase) => {
    if (phase !== "initial") return;
    api.reportSuppressed(actor, { key: DEF, label: "R", value: 1, reason: "folded" });
    actor.applyActiveEffects("initial");
  };
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"]);
  assert.deepEqual(api.suppressed(actor).map((s) => s.label), ["R"]);
  actor.applyActiveEffects("final");
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"], "a repeated final phase publishes nothing new");
});

test("a call without a phase follows the core: initial first, then final", () => {
  const { Actor, api } = setup();
  const actor = new Actor([change(DEF, "2")]);
  actor.applyActiveEffects();
  actor.applyActiveEffects();
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"]);
});

test("a final phase run inside the initial one joins the cycle; the core's later final call publishes it", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor([change(DEF, "3"), change(DEF, "2", { phase: "final" })]);
  actor.during = (phase) => phase === "initial" && actor.applyActiveEffects();
  actor.applyActiveEffects("initial");
  assert.equal(api.changes(actor), null, "prepareDerivedData has not run yet");
  api.contribute(actor, DEF, { label: "Derived", value: -2, owner: "x" });
  api.reportSuppressed(actor, { key: DEF, label: "Cut", value: 1, reason: "not-stacking" });
  actor.applyActiveEffects("final");
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2", "3"]);
  assert.deepEqual(api.contributions(actor, DEF).map((c) => c.label), ["Derived"]);
  assert.deepEqual(api.suppressed(actor).map((c) => c.label), ["Cut"]);
  actor.queue = [change(DEF, "5"), change(DEF, "1", { phase: "final" }), change(DEF, "9", { boom: true })];
  actor._completedActiveEffectPhases.clear();
  assert.throws(() => actor.applyActiveEffects("initial"), /boom/);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2", "3"], "the nested final did not publish a partial cycle");
  actor.during = null;
  actor.queue = [change(DEF, "4")];
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["4"]);
});

test("records the value with its data references resolved against the data the core applied it with", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor();
  const field = { _replaceDataRefs: (raw, data) => raw.replace(/@(\w+)/g, (_, k) => String(data[k])) };
  actor.during = (phase) => {
    if (phase !== "initial") return;
    Effect.applyChangeField(actor, change(DEF, "@for + 1"), { field, replacementData: { for: 2 } });
    Effect.applyChangeField(actor, change(DEF, "@for"), {});
    const data = { for: 0 };
    Effect.applyChangeField(actor, change(DEF, "@for", { mutate: () => (data.for = 9) }), { field, replacementData: data });
  };
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2 + 1", "@for", "0"], "resolved before the change mutates the data");
});

const PDA = "system.attributes.defesa.pda";
const isDeepFrozen = (value) =>
  value === null || typeof value !== "object" || (Object.isFrozen(value) && Object.values(value).every(isDeepFrozen));

test("tracked keys: the breakdown keys stay as they were; the public API also records attributes, Defesa parts, CD, skill parts, size and training", () => {
  for (const key of [DEF, "system.attributes.defesa.outros", "system.attributes.defesa.condi", "system.pericias.luta.bonus"]) {
    assert.ok(isBreakdownKey(key) && isTrackedKey(key), key);
  }
  const extended = [
    "system.atributos.for.base",
    "system.atributos.des.racial",
    "system.atributos.con.bonus",
    "system.atributos.int.value",
    "system.attributes.defesa.base",
    "system.attributes.defesa.atributo",
    PDA,
    "system.attributes.defesa.value",
    "system.attributes.cd",
    "system.pericias.luta.condi",
    "system.pericias.acro.pda",
    "system.pericias.atle.outros",
    "system.pericias.cura.treinado",
    "system.pericias.furt.atributo",
    "system.pericias.furt.size",
    "system.pericias.luta.value",
    "system.tracos.tamanho",
    "system.attributes.treino"
  ];
  for (const key of extended) assert.ok(isTrackedKey(key) && !isBreakdownKey(key), key);
  for (const key of ["system.pericias.*.condi", "system.atributos.for.mod", "system.attributes.cd.bonus", "system.detalhes.raca", 7]) {
    assert.ok(!isTrackedKey(key), String(key));
  }
});

test("wildcards: only the concrete keys the core applies are recorded, with the change's effect", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor();
  const effect = { id: "e1", name: "Bênção" };
  actor.during = (phase) => {
    if (phase !== "initial") return;
    Effect.applyChangeField(actor, change("system.pericias.*.bonus", "1", { effect }), {});
    for (const skill of ["luta", "pont"]) Effect.applyChangeField(actor, change(`system.pericias.${skill}.bonus`, "1", { effect }), {});
  };
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => [c.key, c.effectId]), [
    ["system.pericias.luta.bonus", "e1"],
    ["system.pericias.pont.bonus", "e1"]
  ]);
});

test("fieldsFromChanges keeps only the breakdown keys, so extended keys never reach the helper's modifiedFields", () => {
  const fields = fieldsFromChanges([
    { key: DEF, label: "A", value: "1", type: "add" },
    { key: "system.atributos.for.value", label: "B", value: 2, type: "add" },
    { key: PDA, label: "C", value: -1, type: "add" }
  ]);
  assert.deepEqual(fields, { [DEF]: [{ label: "A", value: "1", type: "add" }] });
});

test("defenseItemLines: a cut accessory penalty alone does not mute the accessory's Defense line", () => {
  const equipped = [{ id: "colar", name: "Colar", tipo: "acessorio", value: 2 }];
  const penaltyOnly = [{ key: PDA, label: "Colar", value: -1, reason: "not-stacking", item: { id: "colar", accessory: true } }];
  assert.deepEqual(defenseItemLines(equipped, penaltyOnly), [{ label: "Colar", value: 2, muted: false }]);
  const both = [...penaltyOnly, { key: DEF, label: "Colar", value: 2, reason: "not-stacking", item: { id: "colar", accessory: true } }];
  assert.deepEqual(defenseItemLines(equipped, both), [{ label: "Colar", value: 2, muted: true, reason: "not-stacking" }]);
});

test("freezeData: deep frozen copies of own enumerable keys; documents, instances, functions and cycles become null", () => {
  class Doc {
    constructor() {
      this.id = "x";
    }
  }
  const hidden = Symbol("hidden");
  const source = { a: [1, { b: "c" }], doc: new Doc(), fn: () => 1, [hidden]: 1, nul: Object.assign(Object.create(null), { k: 1 }) };
  Object.defineProperty(source, "secret", { value: 1, enumerable: false });
  source.self = source;
  const copy = freezeData(source);
  assert.deepEqual(Object.keys(copy).sort(), ["a", "doc", "fn", "nul", "self"]);
  assert.equal(copy.doc, null);
  assert.equal(copy.fn, null);
  assert.equal(copy.self, null);
  assert.equal(copy.nul.k, 1);
  assert.equal(copy[hidden], undefined);
  assert.ok(isDeepFrozen(copy));
  assert.ok(!Object.isFrozen(source) && !Object.isFrozen(source.a[1]), "the original is never frozen");
  assert.equal(freezeData(new Doc()), null);
  assert.equal(freezeData("s"), "s");
  assert.equal(freezeData(undefined), undefined);
});

test("changeMeta: sourceItemId is only the immediate parent Item; an actor effect exposes its origin instead", () => {
  const item = { documentName: "Item", id: "item1" };
  const onItem = { id: "e1", uuid: "Actor.a.Item.item1.ActiveEffect.e1", origin: null, parent: item, isTemporary: true };
  const onActor = { id: "e2", uuid: "Actor.a.ActiveEffect.e2", origin: "Actor.a.Item.item1", parent: { documentName: "Actor", id: "a" } };
  assert.deepEqual(changeMeta({ key: DEF, effect: onItem }), {
    effectId: "e1",
    effectUuid: "Actor.a.Item.item1.ActiveEffect.e1",
    effectOrigin: null,
    sourceItemId: "item1",
    isTemporary: true,
    isCondition: false,
    rewrittenBy: null,
    syntheticBy: null
  });
  const actorMeta = changeMeta({ key: DEF, t20cpRewrittenBy: "prone-defense", t20cpSyntheticBy: 3 }, { ...onActor, statuses: new Set(["caido"]) });
  assert.equal(actorMeta.sourceItemId, null);
  assert.equal(actorMeta.effectOrigin, "Actor.a.Item.item1");
  assert.equal(actorMeta.isCondition, true);
  assert.equal(actorMeta.rewrittenBy, "prone-defense");
  assert.equal(actorMeta.syntheticBy, null);
  assert.equal(changeMeta(null).effectId, null);
  assert.equal("changeIndex" in actorMeta, false);
});

test("applied changes are deeply frozen data: raw and resolved values, effect meta, no document reference", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor();
  const item = { documentName: "Item", id: "it" };
  const effect = { id: "e", uuid: "Actor.a.Item.it.ActiveEffect.e", name: "Anel", parent: item, isCondition: true };
  const field = { _replaceDataRefs: (raw, data) => raw.replace("@for", String(data.for)) };
  const nested = { list: ["a"] };
  actor.during = (phase) => {
    if (phase !== "initial") return;
    Effect.applyChangeField(actor, change(DEF, "@for", { effect }), { field, replacementData: { for: 3 } });
    Effect.applyChangeField(actor, change("system.pericias.luta.bonus", nested, { effect, t20cpSyntheticBy: "condition-skill-lists" }), {});
  };
  prepare(actor);
  const [first, second] = api.changes(actor);
  assert.deepEqual(first, {
    key: DEF,
    label: "Anel",
    type: "add",
    rawValue: "@for",
    value: "3",
    priority: 20,
    phase: "initial",
    effectId: "e",
    effectUuid: "Actor.a.Item.it.ActiveEffect.e",
    effectOrigin: null,
    sourceItemId: "it",
    isTemporary: false,
    isCondition: true,
    rewrittenBy: null,
    syntheticBy: null
  });
  assert.equal(second.syntheticBy, "condition-skill-lists");
  assert.notEqual(second.rawValue, nested);
  assert.ok(isDeepFrozen(api.snapshot(actor)));
  assert.ok(!Object.isFrozen(nested.list), "the change's own value stays mutable");
  assert.throws(() => second.rawValue.list.push("b"), TypeError);
  assert.ok(!api.changes(actor).some((c) => "effect" in c));
});

test("suppressed entries: the effect is read and dropped; each key is reported once per origin; items are copied", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor();
  const effect = { id: "e", uuid: "u", name: "Escudo", parent: { documentName: "Actor" } };
  const stored = { key: DEF, type: "add", value: "2", phase: "initial", effect };
  const item = { id: "colar" };
  actor.during = (phase) => {
    if (phase !== "initial") return;
    api.reportSuppressed(actor, { key: DEF, label: "Escudo", value: 2, reason: "not-stacking", effect }, stored);
    api.reportSuppressed(actor, { key: DEF, label: "Escudo", value: 2, reason: "not-stacking", effect }, stored);
    api.reportSuppressed(actor, { key: DEF, label: "Colar", value: 2, reason: "not-stacking", item: { id: "colar", accessory: true } }, item);
    api.reportSuppressed(actor, { key: PDA, label: "Colar", value: -1, reason: "not-stacking", item: { id: "colar", accessory: true } }, item);
    api.reportSuppressed(actor, { key: PDA, label: "Colar", value: -1, reason: "not-stacking", item: { id: "colar", accessory: true } }, item);
  };
  prepare(actor);
  const [cut, defense, penalty, ...rest] = api.suppressed(actor);
  assert.equal(rest.length, 0);
  assert.equal("effect" in cut, false);
  assert.deepEqual(
    [cut.effectId, cut.effectUuid, cut.type, cut.phase, cut.rawValue, cut.sourceItemId],
    ["e", "u", "add", "initial", "2", null]
  );
  assert.deepEqual(defense, { key: DEF, label: "Colar", value: 2, reason: "not-stacking", item: { id: "colar", accessory: true } });
  assert.equal(penalty.key, PDA);
  assert.ok(isDeepFrozen(api.suppressed(actor)));
  assert.deepEqual(
    Object.keys(buildSuppressedRecord({ key: DEF, label: "L", value: 1, reason: "r" }, null)),
    ["key", "label", "value", "reason"],
    "no effect nor change: no meta"
  );
});

test("contributions keep labelKey, itemId and target, and the published list is frozen", () => {
  const { Actor, api, prepare } = setup();
  const actor = new Actor();
  actor.during = (phase) => {
    if (phase !== "initial") return;
    api.contribute(actor, PDA, { owner: "o:1", label: "Armadura", value: 1, itemId: "1", target: "item-pda" });
    api.contribute(actor, "system.pericias.luta.bonus", { owner: "np", label: "K", labelKey: "K", value: -5, target: "skill-value" });
  };
  prepare(actor);
  assert.deepEqual(api.contributions(actor, PDA), [{ path: PDA, label: "Armadura", value: 1, owner: "o:1", itemId: "1", target: "item-pda" }]);
  assert.equal(api.contributions(actor, "system.pericias.luta.bonus")[0].labelKey, "K");
  const { contributions } = api.snapshot(actor);
  assert.ok(Object.isFrozen(contributions));
  assert.throws(() => contributions.push({}), TypeError);
});

test("snapshot: null before a cycle; one frozen snapshot per actor object (a synthetic token actor is its own actor)", () => {
  const { Actor, api, prepare } = setup();
  const base = new Actor([change(DEF, "1")]);
  const token = Object.create(base);
  token.queue = [change(DEF, "4")];
  token._completedActiveEffectPhases = new Set();
  assert.equal(api.snapshot(base), null);
  assert.equal(api.snapshot(null), null);
  prepare(base);
  assert.equal(api.snapshot(token), null, "the token actor is not prepared yet");
  prepare(token);
  assert.deepEqual(api.snapshot(base).changes.map((c) => c.value), ["1"]);
  assert.deepEqual(api.snapshot(token).changes.map((c) => c.value), ["4"]);
  assert.ok(Object.isFrozen(api.snapshot(base)));
  assert.deepEqual(Object.keys(api.snapshot(base)), ["changes", "suppressed", "contributions"]);
});

test("prepareData is the publication boundary: what is reported after the final phase still belongs to the cycle", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "2")]);
  actor.after = () => {
    assert.equal(api.snapshot(actor), null, "not published before prepareData returns");
    api.contribute(actor, PDA, { owner: "late", label: "Late", value: 1 });
  };
  actor.prepareData();
  assert.deepEqual(api.contributions(actor, PDA).map((c) => c.owner), ["late"]);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"]);
});

test("prepareData that throws after its final phase keeps the previous snapshot; the next one publishes", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "2")]);
  actor.prepareData();
  const previous = api.snapshot(actor);
  actor.queue = [change(DEF, "5"), change(DEF, "1", { phase: "final" })];
  actor.during = (phase) => phase === "initial" && actor.applyActiveEffects("final");
  actor.after = () => {
    throw new Error("late");
  };
  assert.throws(() => actor.prepareData(), /late/);
  assert.equal(api.snapshot(actor), previous, "a nested final does not publish a preparation that failed afterwards");
  api.contribute(actor, PDA, { owner: "x", label: "X", value: 1 });
  assert.deepEqual(api.contributions(actor, PDA), [], "the failed cycle is closed");
  actor.after = null;
  actor.during = null;
  actor.prepareData();
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["5", "1"]);
});

test("nested prepareData: only the outermost call publishes", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "2")]);
  let nested = true;
  actor.derived = () => {
    if (!nested) return;
    nested = false;
    actor.prepareData();
    assert.equal(api.snapshot(actor), null, "the inner prepareData does not publish");
  };
  actor.prepareData();
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["2"]);
});

test("nested prepareData during the initial phase: its own cycle is published, without the interrupted one's changes", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "+2")]);
  let nested = true;
  actor.during = (phase) => {
    if (phase !== "initial") return;
    if (!nested) {
      api.contribute(actor, PDA, { owner: "o", label: "Inner", value: 1 });
      return;
    }
    nested = false;
    actor.prepareData();
    api.reportSuppressed(actor, { key: DEF, label: "Outer", value: 9, reason: "not-stacking" });
    api.contribute(actor, PDA, { owner: "o", label: "Outer", value: 9 });
  };
  actor.prepareData();
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["+2"]);
  assert.deepEqual(api.suppressed(actor), [], "resumed outer initial cannot pollute the inner cycle's suppressed");
  assert.deepEqual(api.contributions(actor, PDA).map((c) => c.label), ["Inner"], "resumed outer initial cannot overwrite inner contributions");
  actor.prepareData();
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["+2"], "the next preparation starts clean");
});

test("nested prepareData that throws during the initial phase keeps the previous snapshot", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "1")]);
  actor.prepareData();
  const previous = api.snapshot(actor);
  actor.queue = [change(DEF, "+2")];
  let nested = true;
  actor.during = (phase) => {
    if (phase !== "initial" || !nested) return;
    nested = false;
    actor.after = () => {
      throw new Error("inner");
    };
    try {
      actor.prepareData();
    } catch {
      actor.after = null;
    }
  };
  actor.prepareData();
  assert.equal(api.snapshot(actor), previous);
});

test("applyActiveEffects outside prepareData still publishes when its final phase returns", () => {
  const { Actor, api, prepare } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "3")]);
  prepare(actor);
  assert.deepEqual(api.changes(actor).map((c) => c.value), ["3"]);
});

test("prepareData that throws after a completed final phase discards the cycle, nested or not", () => {
  const { Actor, api } = setup({ withPrepareData: true });
  const actor = new Actor([change(DEF, "2")]);
  actor.after = () => {
    throw new Error("prepareFinalAttributes");
  };
  assert.throws(() => actor.prepareData(), /prepareFinalAttributes/);
  assert.equal(api.snapshot(actor), null, "nothing published, even though the final phase completed");
  actor.queue = [change(DEF, "7", { phase: "final" })];
  actor.during = (phase) => phase === "initial" && actor.applyActiveEffects("final");
  assert.throws(() => actor.prepareData(), /prepareFinalAttributes/);
  assert.equal(api.snapshot(actor), null, "a nested final does not publish either");
});

test("freezeData: an Array subclass becomes a plain frozen array; an own __proto__ key stays data", () => {
  class Tagged extends Array {
    extra = { n: 1 };
  }
  const tagged = Tagged.from([1, { a: 2 }]);
  const copy = freezeData(tagged);
  assert.equal(Object.getPrototypeOf(copy), Array.prototype);
  assert.deepEqual(copy, [1, { a: 2 }]);
  assert.equal(copy.extra, undefined);
  assert.ok(Object.isFrozen(copy) && Object.isFrozen(copy[1]));
  tagged.extra.n = 2;
  assert.ok(!Object.isFrozen(tagged), "the original is never frozen");

  const bare = Object.create(null);
  bare.__proto__ = { polluted: true };
  bare.x = 1;
  const plain = freezeData(bare);
  assert.equal(Object.getPrototypeOf(plain), Object.prototype);
  assert.equal(plain.polluted, undefined);
  assert.deepEqual(Object.keys(plain), ["__proto__", "x"]);
  assert.deepEqual(Object.getOwnPropertyDescriptor(plain, "__proto__").value, { polluted: true });
  assert.ok(Object.isFrozen(Object.getOwnPropertyDescriptor(plain, "__proto__").value));

  class SparseSub extends Array {}
  SparseSub.prototype[1] = "inherited";
  const sparse = new SparseSub(3);
  sparse[2] = "own";
  const sparseCopy = freezeData(sparse);
  assert.equal(sparseCopy.length, 3);
  assert.deepEqual(Object.keys(sparseCopy), ["2"]);
  assert.equal(Object.hasOwn(sparseCopy, 0), false);
  assert.equal(Object.hasOwn(sparseCopy, 1), false);
  assert.equal(sparseCopy[2], "own");
  assert.ok(Object.isFrozen(sparseCopy));
});

test("published records are copies: mutating the source change or effect afterwards changes nothing", () => {
  const { Actor, Effect, api, prepare } = setup();
  const actor = new Actor();
  const effect = { id: "e", name: "Anel", origin: "Actor.a.Item.i", parent: { documentName: "Actor" } };
  const source = change(DEF, { list: ["a"] }, { effect });
  actor.during = (phase) => phase === "initial" && Effect.applyChangeField(actor, source, {});
  prepare(actor);
  const [record] = api.changes(actor);
  source.value.list.push("b");
  source.key = "other";
  effect.name = "Outro";
  effect.origin = "Actor.a.Item.j";
  assert.deepEqual(record.rawValue, { list: ["a"] });
  assert.deepEqual([record.key, record.label, record.effectOrigin, record.sourceItemId], [DEF, "Anel", "Actor.a.Item.i", null]);
  assert.equal(api.changes(actor)[0], record);
});
