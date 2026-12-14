/**
 * Records of the applied-changes service (#91) as published data: deeply frozen copies of primitives, arrays and
 * plain objects, without any reference to a document, an effect or another runtime object of Foundry. Pure.
 */

/** Whether a value is a plain object (an object literal or a null-prototype object). */
function isPlain(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cloneData(value, seen) {
  if (value === null || typeof value !== "object") return typeof value === "function" ? null : value;
  if (seen.has(value)) return null;
  if (!Array.isArray(value) && !isPlain(value)) return null;
  seen.add(value);
  // A plain [] copied by index (map would build an Array subclass through its species), and data properties defined
  // one by one (an own "__proto__" key must not set the copy's prototype).
  let copy;
  if (Array.isArray(value)) {
    copy = new Array(value.length);
    for (let i = 0; i < value.length; i++) {
      if (Object.hasOwn(value, i)) {
        Object.defineProperty(copy, i, { value: cloneData(value[i], seen), enumerable: true, configurable: true, writable: true });
      }
    }
  } else {
    copy = {};
    for (const key of Object.keys(value)) {
      Object.defineProperty(copy, key, { value: cloneData(value[key], seen), enumerable: true, configurable: true, writable: true });
    }
  }
  seen.delete(value);
  return Object.freeze(copy);
}

/**
 * A deeply frozen copy of data: primitives as they are, arrays and plain objects (own enumerable keys only) copied
 * and frozen. Documents, class instances, functions and cycles become null; the original is never frozen.
 * @param {unknown} value
 */
export function freezeData(value) {
  return cloneData(value, new Set());
}

/**
 * Where a change comes from, without references: the effect (id, uuid, origin), the Item that is its immediate
 * parent (an effect embedded in the actor has no sourceItemId; its `effectOrigin` may point to an item), whether it
 * is temporary or a condition and which feature rewrote or synthesized it. `changeIndex` is not part of apiVersion 1.
 * @param {object} [change]
 * @param {object} [effectOverride]  The effect, when the change does not carry it.
 */
export function changeMeta(change, effectOverride) {
  return { ...effectMeta(effectOverride ?? change?.effect ?? null), ...markers(change) };
}

const asString = (value) => (typeof value === "string" ? value : null);

function effectMeta(effect) {
  if (!effect || typeof effect !== "object") {
    return { effectId: null, effectUuid: null, effectOrigin: null, sourceItemId: null, isTemporary: false, isCondition: false };
  }
  const parent = effect.parent;
  return {
    effectId: asString(effect.id),
    effectUuid: asString(effect.uuid),
    effectOrigin: asString(effect.origin),
    sourceItemId: parent?.documentName === "Item" ? asString(parent.id) : null,
    isTemporary: Boolean(effect.isTemporary),
    isCondition: Boolean(effect.isCondition || effect.statuses?.size)
  };
}

/** The features that rewrote (prone-defense) or synthesized (condition-skill-lists) the change. */
function markers(change) {
  return { rewrittenBy: asString(change?.t20cpRewrittenBy), syntheticBy: asString(change?.t20cpSyntheticBy) };
}

/**
 * A change applied by ActiveEffect.applyChangeField.
 * @param {object} change
 * @param {{value: unknown, phase: string}} applied  The value with its data references resolved; the phase applied.
 */
export function buildAppliedChangeRecord(change, { value, phase }) {
  return Object.freeze({
    key: change.key,
    label: freezeData(change.effect?.name ?? null),
    type: freezeData(change.type ?? null),
    rawValue: freezeData(change.value),
    value: freezeData(value),
    priority: freezeData(change.priority ?? null),
    phase: freezeData(change.phase ?? phase ?? null),
    ...changeMeta(change)
  });
}

/** Whether an origin passed to reportSuppressed is a change (stored or prepared), not an item. */
const isChange = (origin) => Boolean(origin) && typeof origin === "object" && typeof origin.key === "string";

/**
 * A contribution a feature cut. The item of an accessory is copied as data; the change's meta, type, phase and raw
 * value come only when the report carries its effect or the origin is the change.
 * @param {{key: string, label: string, value: unknown, reason: string, item?: object, effect?: object}} entry
 * @param {object} [origin]  The object cut (a change, an item).
 * @param {string|null} [phase]  The phase being applied.
 */
export function buildSuppressedRecord(entry, origin, phase = null) {
  const change = isChange(origin) ? origin : null;
  const record = {
    key: freezeData(entry.key),
    label: freezeData(entry.label ?? null),
    value: freezeData(entry.value),
    reason: freezeData(entry.reason ?? null)
  };
  if (entry.item) record.item = freezeData(entry.item);
  if (entry.effect || change) Object.assign(record, suppressedChange(change, entry.effect, phase));
  return Object.freeze(record);
}

/** The meta, type, phase and raw value of a suppressed change; `change` may be null when only the effect is known. */
function suppressedChange(change, effect, phase) {
  return {
    ...changeMeta(change, effect),
    type: freezeData(change?.type ?? null),
    phase: freezeData(change?.phase ?? phase ?? null),
    rawValue: change ? freezeData(change.value) : null
  };
}

/**
 * What a feature adds to a field outside effects.
 * @param {string} path
 * @param {{label: string, value: number, owner: string, labelKey?: string, itemId?: string, target?: string}} entry
 */
export function buildContributionRecord(path, entry) {
  const record = { path, label: freezeData(entry.label ?? null), value: freezeData(entry.value), owner: entry.owner };
  if (entry.labelKey) record.labelKey = freezeData(entry.labelKey);
  if (entry.itemId) record.itemId = freezeData(entry.itemId);
  if (entry.target) record.target = freezeData(entry.target);
  return Object.freeze(record);
}
