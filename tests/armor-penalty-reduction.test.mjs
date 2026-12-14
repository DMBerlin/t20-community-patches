import { test } from "node:test";
import assert from "node:assert/strict";
import { computePenaltyAdjustments, isArmorPenaltyReducer, parseReduction } from "../scripts/lib/armor-penalty.mjs";
import { PDA_KEY, diagnosePenaltyField, reduceItemPenalties } from "../scripts/features/armor-penalty-reduction/domain.mjs";
import armorPenaltyReduction from "../scripts/features/armor-penalty-reduction/index.mjs";
import { resolveDataRefs } from "../scripts/lib/data-refs.mjs";
import { isSystemVersionAffected } from "../scripts/lib/version.mjs";
import { createFakePlatform, createTestKernel } from "./support/fake-platform.mjs";

test("identifies reducer upgrades by identifier, legacy flag, compendium source and name", () => {
  assert.ok(isArmorPenaltyReducer({ system: { identifier: "adjusted" } }));
  assert.ok(isArmorPenaltyReducer({ flags: { tormenta20: { upgrade: "undermeasure" } } }));
  assert.ok(isArmorPenaltyReducer({ _stats: { compendiumSource: "Compendium.world.item-upgrades.ActiveEffect.K9RtA8a5aPdqyRUR" } }));
  assert.ok(isArmorPenaltyReducer({ name: " Sob medida " }));
});

test("does not treat penalty increases as reducers", () => {
  assert.ok(!isArmorPenaltyReducer({ system: { identifier: "reinforced" }, name: "Reforçada" }));
  assert.ok(!isArmorPenaltyReducer({ name: "Sobrecarregado", system: { status: {} } }));
});

test("uses the magnitude of values stored with either sign", () => {
  assert.equal(parseReduction(-1), 1);
  assert.equal(parseReduction("2"), 2);
  assert.equal(parseReduction("@x", () => -3), 3);
  assert.equal(parseReduction("bad", () => { throw new Error(); }), 0);
});

const items = (result) => result.items;

test("reduces only the carrying item, never above 0", () => {
  const penalties = new Map([["armor", -5], ["shield", -2]]);
  assert.deepEqual(items(computePenaltyAdjustments(penalties, new Map([["armor", 1]]), new Map(), "armor")), new Map([["armor", -4]]));
  assert.deepEqual(items(computePenaltyAdjustments(penalties, new Map([["armor", 3]]), new Map(), "armor")), new Map([["armor", -2]]));
  assert.deepEqual(computePenaltyAdjustments(penalties, new Map([["shield", 3]]), new Map(), "armor"), { items: new Map([["shield", 0]]), actorDelta: 0 });
});

test("ignores unequipped items and routes unassigned reductions to the fallback", () => {
  const penalties = new Map([["armor", -5]]);
  assert.deepEqual(items(computePenaltyAdjustments(penalties, new Map([["other", 2]]), new Map(), "armor")), new Map());
  assert.deepEqual(items(computePenaltyAdjustments(penalties, new Map([["", 2]]), new Map(), "armor")), new Map([["armor", -3]]));
  assert.deepEqual(items(computePenaltyAdjustments(penalties, new Map([["", 2]]), new Map(), null)), new Map());
});

test("reductions beyond the base penalty cancel the item's own increases, not other actor penalties", () => {
  const penalties = new Map([["armor", -1]]);
  // Base -1, Reforçada -1, Sob Medida 2: combined item penalty goes to 0.
  assert.deepEqual(computePenaltyAdjustments(penalties, new Map([["armor", 2]]), new Map([["armor", 1]]), "armor"), { items: new Map([["armor", 0]]), actorDelta: 1 });
  // Base -5, Reforçada -1, Ajustada 1: only the base is reduced (-4 + -1 = -5).
  assert.deepEqual(computePenaltyAdjustments(new Map([["armor", -5]]), new Map([["armor", 1]]), new Map([["armor", 1]]), "armor"), { items: new Map([["armor", -4]]), actorDelta: 0 });
  // Leftover never exceeds the item's own increases, and increases of other items are untouched.
  assert.deepEqual(computePenaltyAdjustments(penalties, new Map([["armor", 4]]), new Map([["armor", 1], ["shield", 2]]), "armor"), { items: new Map([["armor", 0]]), actorDelta: 1 });
});

test("system version range check", () => {
  const range = { minimum: "1.6.5", maximum: "1.6.5" };
  assert.ok(isSystemVersionAffected("1.6.5", range));
  assert.ok(!isSystemVersionAffected("1.6.6", range));
  assert.ok(!isSystemVersionAffected("1.6.4", range));
  assert.ok(!isSystemVersionAffected("1.10.0", range));
});

test("formula data references resolve recursively and unresolved ones are rejected like core", () => {
  const FakeRoll = {
    replaceFormulaData(raw, data, { recursive }) {
      const out = raw.replace(/@(\w+)/g, (m, k) => (k in data ? String(data[k]) : m));
      return recursive && out !== raw ? this.replaceFormulaData(out, data, { recursive }) : out;
    }
  };
  assert.equal(resolveDataRefs("@nested", { nested: "@amount", amount: 2 }, FakeRoll), "2");
  assert.throws(() => resolveDataRefs("2+@missing", {}, FakeRoll));
  const missing = () => resolveDataRefs("2+@missing", {}, FakeRoll);
  assert.equal(parseReduction("2+@missing", missing), 0);
});

test("the penalty field probe never reports a high-confidence fix", () => {
  assert.equal(diagnosePenaltyField(-1).bug, "present");
  assert.deepEqual([diagnosePenaltyField(0).bug, diagnosePenaltyField(0).confidence], ["fixed", "low"]);
  assert.deepEqual([diagnosePenaltyField(1).bug, diagnosePenaltyField(1).confidence], ["fixed", "low"]);
  assert.equal(diagnosePenaltyField(NaN).bug, "unknown");
  assert.equal(diagnosePenaltyField(null).bug, "unknown");
});

const equipment = (id, tipo, penalidade, extra = {}) => ({ id, name: id.toUpperCase(), system: { tipo, equipado: true, armadura: { penalidade } }, ...extra });
function equippedActor(items) {
  return { items: new Map(items.map((i) => [i.id, i])), itemTypes: { equipamento: items } };
}

test("reduceItemPenalties: lists only the counted items reduced and the actor's delta after the cap at 0", () => {
  const [first, second] = [equipment("a1", "pesada", -5), equipment("a2", "leve", -3)];
  const actor = equippedActor([first, second]);
  const system = { attributes: { defesa: { pda: 0 } } };
  const result = reduceItemPenalties(actor, system, new Map([["a1", 2], ["a2", 1]]), { slots: false });
  assert.deepEqual(result.items, [{ id: "a1", name: "A1", delta: 2 }], "a second armor is reduced but not listed");
  assert.deepEqual([first.system.armadura.penalidade, second.system.armadura.penalidade], [-3, -2]);
  assert.equal(result.actorDelta, 0);
  result.restore();
  assert.deepEqual([first.system.armadura.penalidade, second.system.armadura.penalidade], [-5, -3]);

  const light = equippedActor([equipment("a1", "pesada", -1)]);
  const capped = { attributes: { defesa: { pda: 0 } } };
  const increases = new Map([["a1", 1]]);
  assert.equal(reduceItemPenalties(light, capped, new Map([["a1", 3]]), { slots: false, increases }).actorDelta, 0, "capped at 0");
  const penalized = { attributes: { defesa: { pda: -3 } } };
  const out = reduceItemPenalties(light, penalized, new Map([["a1", 3]]), { slots: false, increases });
  assert.deepEqual([out.actorDelta, penalized.attributes.defesa.pda], [1, -2]);
});

/** Tormenta20 on a fake platform: the effect's applyChange records what reaches the (buggy) PenaltyField. */
function armorSystem() {
  class FakeActor {}
  class FakeItem {}
  const reached = [];
  class EffectT20 {
    static applyChange(target, change, options) {
      reached.push({ change, options });
      return "applied";
    }
    static applyChangeField() {}
  }
  class ActorT20 extends FakeActor {
    applyActiveEffects(phase) {
      this.during?.(phase);
    }
  }
  class CharacterData {
    prepareDerivedData() {}
  }
  const platform = createFakePlatform({
    classes: { actor: ActorT20, activeEffect: EffectT20 },
    core: { Actor: FakeActor, Item: FakeItem },
    config: { Actor: { dataModels: { character: CharacterData } } },
    namespaceSettings: { "tormenta20.equipmentSlots": false }
  });
  const kernel = createTestKernel({ platform, features: [armorPenaltyReduction] });
  kernel.install(armorPenaltyReduction);
  const actor = Object.assign(new ActorT20(), equippedActor([]));
  const armor = Object.assign(new FakeItem(), equipment("a1", "pesada", -1), { documentName: "Item", parent: actor });
  actor.items.set(armor.id, armor);
  actor.itemTypes.equipamento.push(armor);
  const system = Object.assign(new CharacterData(), { parent: actor, attributes: { defesa: { pda: -1 } } });
  const effect = (id, name, identifier) => ({ id, name, uuid: `Actor.x.Item.a1.ActiveEffect.${id}`, parent: armor, system: { identifier } });
  const reducer = { key: PDA_KEY, type: "add", value: -3, effect: effect("ajus", "Ajustada", "adjusted") };
  const increase = { key: PDA_KEY, type: "add", value: -1, effect: effect("refo", "Reforçada", "reinforced") };
  /** One preparation; each change is applied in the initial phase with `options` (or `options(change)`). */
  const prepare = (changes, options) => {
    actor.during = (phase) => {
      for (const change of phase === "initial" ? changes : []) {
        EffectT20.applyChange(actor, change, typeof options === "function" ? options(change) : options);
      }
    };
    system.attributes.defesa.pda = -1;
    actor.applyActiveEffects("initial");
    system.prepareDerivedData();
    actor.applyActiveEffects("final");
    return kernel.service("applied-changes").snapshot(actor);
  };
  return { reached, prepare, reducer, increase, system };
}

test("install: a query (modifyTarget: false) never reaches the penalty field nor records or reports anything", () => {
  const sys = armorSystem();
  const snapshot = sys.prepare([sys.increase, sys.reducer], { modifyTarget: false });
  assert.deepEqual(sys.reached.map((r) => r.change), [sys.increase], "the reduction keeps its early return");
  assert.deepEqual([snapshot.suppressed, snapshot.contributions], [[], []]);
});

test("install: an increase only queried (modifyTarget: false) is not cancelled by a real reduction in the same phase", () => {
  const sys = armorSystem();
  const reducer = { ...sys.reducer, value: -2 };
  const snapshot = sys.prepare([sys.increase, reducer], (change) => (change === sys.increase ? { modifyTarget: false } : undefined));
  assert.deepEqual(
    snapshot.contributions.map((c) => [c.owner, c.target]),
    [["armor-penalty-reduction:a1", "item-pda"]],
    "no actor-pda contribution from the queried increase"
  );
  assert.equal(sys.system.attributes.defesa.pda, -1, "the actor's penalty is not cancelled");
});

test("install: a reduction is reported as redirected with its effect, and the items and actor deltas as contributions", () => {
  const sys = armorSystem();
  const snapshot = sys.prepare([sys.increase, sys.reducer]);
  assert.deepEqual(sys.reached.map((r) => r.change), [sys.increase]);
  assert.deepEqual(
    snapshot.suppressed.map((s) => [s.key, s.reason, s.label, s.effectId, s.sourceItemId]),
    [[PDA_KEY, "redirected", "Ajustada", "ajus", "a1"]]
  );
  assert.notEqual(snapshot.suppressed[0].effectId, "EffectT20", "applyChange is static: never the class");
  assert.deepEqual(
    snapshot.contributions.map((c) => [c.owner, c.value, c.target]),
    [
      ["armor-penalty-reduction:a1", 1, "item-pda"],
      ["armor-penalty-reduction:actor", 1, "actor-pda"]
    ]
  );
});
