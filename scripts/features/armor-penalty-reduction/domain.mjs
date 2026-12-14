import { computePenaltyAdjustments } from "../../lib/armor-penalty.mjs";

export const PDA_KEY = "system.attributes.defesa.pda";
const ARMOR_TIPOS = new Set(["leve", "pesada"]);

/**
 * Interprets how the actor's armor penalty field cleans a positive value (a reduction). A negative result is the
 * mechanism of the bug. Anything else only shows that the field changed, not that reductions now work (item
 * link, cap at 0, stored values), so it is never a high-confidence fix.
 * @param {unknown} cleaned  Result of `field.clean(1)` on `attributes.defesa.pda`.
 * @returns {import("../../registry.mjs").Diagnosis}
 */
export function diagnosePenaltyField(cleaned) {
  if (typeof cleaned !== "number" || !Number.isFinite(cleaned)) {
    return { bug: "unknown", confidence: "low", evidence: `defesa.pda cleans 1 to ${cleaned}` };
  }
  const value = cleaned;
  if (value < 0) return { bug: "present", confidence: "high", evidence: "defesa.pda turns reductions into penalties" };
  return { bug: "fixed", confidence: "low", evidence: `defesa.pda keeps positive values (1 → ${value})` };
}

export function addTo(store, actor, key, amount) {
  const map = store.get(actor) ?? new Map();
  map.set(key, (map.get(key) ?? 0) + amount);
  store.set(actor, map);
}

/** @param {boolean} slots  Value of the system's "equipmentSlots" setting. */
export function equippedDefenseItems(actor, slots) {
  return (actor.itemTypes?.equipamento ?? []).filter((i) => (slots ? i.system.equipado2?.slot : i.system.equipado));
}

/** The equipment prepareDefense counts (T20 prepareDefense): the first armor, the first shield and every accessory. */
function countedIds(items) {
  const armor = items.find((i) => ARMOR_TIPOS.has(i.system.tipo));
  const shield = items.find((i) => i.system.tipo === "escudo");
  return new Set(
    items.filter((i) => i === armor || i === shield || (!ARMOR_TIPOS.has(i.system.tipo) && i.system.tipo !== "escudo")).map((i) => i.id)
  );
}

/** Adds `planned` to the actor's `defesa.pda`, capped at 0; returns what was really added. */
function addToActorPenalty(defesa, planned) {
  if (!planned || !defesa) return 0;
  const before = Number(defesa.pda) || 0;
  defesa.pda = Math.min(0, before + planned);
  return defesa.pda - before;
}

/**
 * Temporarily applies the reductions to the item data and cancels covered item increases on the actor.
 * Returns the function that restores the item data, the reduction of each counted item (`delta > 0`; a second armor
 * or shield is reduced but not listed, since prepareDefense ignores it) and the amount really added to the actor's
 * `defesa.pda` after the cap at 0.
 * @param {{slots: boolean, increases: Map<string, number>|undefined}} state
 * @returns {{restore: () => void, items: {id: string, name: string, delta: number}[], actorDelta: number}}
 */
export function reduceItemPenalties(actor, system, reductions, { slots, increases = new Map() }) {
  const items = equippedDefenseItems(actor, slots).filter((i) => i.system.armadura);
  const fallback =
    items.find((i) => ARMOR_TIPOS.has(i.system.tipo)) ?? items.find((i) => i.system.tipo === "escudo");
  const penalties = new Map(items.map((i) => [i.id, i.system.armadura.penalidade]));
  const { items: reduced, actorDelta: planned } = computePenaltyAdjustments(penalties, reductions, increases, fallback?.id ?? null);

  const actorDelta = addToActorPenalty(system.attributes?.defesa, planned);

  const counted = countedIds(items);
  const restore = [];
  const lines = [];
  for (const [id, penalty] of reduced) {
    const item = actor.items.get(id);
    const armadura = item.system.armadura;
    const delta = penalty - (Number(armadura.penalidade) || 0);
    if (counted.has(id) && delta > 0) lines.push({ id, name: item.name, delta });
    restore.push([armadura, armadura.penalidade]);
    armadura.penalidade = penalty;
  }
  return {
    restore: () => {
      for (const [armadura, original] of restore) armadura.penalidade = original;
    },
    items: lines,
    actorDelta
  };
}
