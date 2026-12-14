/**
 * What the actor's preparation really applied (service, #91), for the breakdowns of field-bonuses-breakdown.
 *
 * ActorT20#modifiedFields lists every change of every applied effect; it does not know which changes a feature cut
 * (item-effective-stats, source-stacking, prone-defense) nor what was added outside effects (non-proficiency).
 * This service records, per actor and preparation cycle:
 * - the changes ActiveEffect.applyChangeField applied to the fields the breakdowns use;
 * - the contributions the features report as cut (reportSuppressed) or as added outside effects (contribute).
 *
 * The cycle opens when Actor#applyActiveEffects("initial") starts. Inside Actor#prepareData (the publication
 * boundary) it is settled when the outermost prepareData returns: published when its final phase completed, discarded
 * when anything threw (the previous one stays); a nested prepareData opens its own cycle, so the outer one it
 * interrupted is never published with its changes repeated. A change the field rejects (applyChangeField returns
 * undefined) is not recorded. Outside prepareData (a direct applyActiveEffects call, or a document
 * class without prepareData) it is settled when the outermost final call returns, as before: a phase run inside
 * another one joins its cycle, and the core's own final call, rejected as repeated, settles a final run nested in
 * initial. Every report is made inside the core's own work (shouldApplyChange, applyChange, prepareDerivedData),
 * after the opening, whatever the order of the wrappers.
 *
 * What is published is data only (scripts/lib/applied-record.mjs): deeply frozen records without documents, read by
 * the breakdowns and by the public API (`api.appliedChanges(actor)`, through snapshot).
 */
import { isTrackedKey } from "../lib/applied-breakdown.mjs";
import { buildAppliedChangeRecord, buildContributionRecord, buildSuppressedRecord } from "../lib/applied-record.mjs";

const EMPTY = Object.freeze([]);

/**
 * @typedef {ReturnType<typeof import("../lib/applied-record.mjs").changeMeta>} ChangeMeta
 * @typedef {{key: string, label: string, type: string, rawValue: unknown, value: unknown, priority?: number,
 *   phase?: string} & ChangeMeta} AppliedChange
 * @typedef {{key: string, label: string, value: unknown, reason: string, item?: {id: string, accessory?: boolean},
 *   effect?: object}} SuppressedReport  What a feature reports; `effect` is only read, never published.
 * @typedef {{key: string, label: string, value: unknown, reason: string, item?: {id: string, accessory?: boolean},
 *   type?: string, phase?: string, rawValue?: unknown} & Partial<ChangeMeta>} SuppressedEntry
 * @typedef {{path: string, label: string, value: number, owner: string, labelKey?: string, itemId?: string,
 *   target?: string}} Contribution
 */

/**
 * The change value with its data references resolved by the field, against the data the core used when applying it
 * (DataField#_castChangeDelta): the tooltip must not resolve them again against the prepared actor. No arithmetic, so
 * array subtract still compares the same strings. The raw value when there is nothing to resolve or it fails.
 */
function appliedValue(targetDoc, change, options) {
  const raw = change.value;
  const data = options?.replacementData;
  if (typeof raw !== "string" || !raw.includes("@") || typeof data !== "object" || !data) return raw;
  try {
    const field = options.field ?? targetDoc.getFieldForProperty?.(change.key);
    const element = field?.element ?? field;
    return element?._replaceDataRefs ? element._replaceDataRefs(raw, data) : raw;
  } catch {
    return raw;
  }
}

/** @param {number} prepDepth  The Actor#prepareData nesting level that opened the cycle (0 outside it). */
const newCycle = (prepDepth = 0) => ({
  prepDepth,
  phase: null,
  depth: 0,
  failed: false,
  finalDone: false,
  changes: [],
  suppressed: [],
  contributions: new Map(),
  /** Keys already reported per origin object, in this cycle. */
  origins: new Map()
});

/**
 * Wraps Actor#prepareData (when it exists), Actor#applyActiveEffects and ActiveEffect.applyChangeField. Without
 * applyActiveEffects or applyChangeField the API is inert: changes() and snapshot() answer null and reports are ignored.
 * @param {{actorProto?: object, EffectClass?: Function, wrap: Function, warn?: Function}} options
 */
export function createAppliedChanges({ actorProto, EffectClass, wrap, warn = () => {} }) {
  /** @type {WeakMap<object, ReturnType<typeof newCycle>>} */
  const pending = new WeakMap();
  /** @type {WeakMap<object, Readonly<{changes: readonly AppliedChange[], suppressed: readonly SuppressedEntry[], contributions: readonly Contribution[]}>>} */
  const published = new WeakMap();
  /** Nesting depth of Actor#prepareData per actor: inside it, only its outermost call settles the cycle. */
  const prepDepth = new WeakMap();
  const open = (actor) => {
    if (!actor || typeof actor !== "object") return undefined;
    const cycle = pending.get(actor);
    return cycle && cycle.prepDepth === (prepDepth.get(actor) ?? 0) ? cycle : undefined;
  };
  const inPrepare = (actor) => (prepDepth.get(actor) ?? 0) > 0;
  /** At the outermost call: a cycle with an error is discarded; one whose final phase completed is published. */
  const settle = (actor, cycle) => {
    if (pending.get(actor) !== cycle) return;
    if (cycle.failed) pending.delete(actor);
    if (cycle.failed || !cycle.finalDone) return;
    pending.delete(actor);
    published.set(
      actor,
      Object.freeze({
        changes: Object.freeze(cycle.changes),
        suppressed: Object.freeze(cycle.suppressed),
        contributions: Object.freeze([...cycle.contributions.values()])
      })
    );
  };
  /** Settles from applyActiveEffects only outside prepareData; inside it, prepareData settles. */
  const settleOutside = (actor, cycle) => {
    if (!inPrepare(actor)) settle(actor, cycle);
  };

  const api = Object.freeze({
    /** Changes applied in the last published cycle, in application order; null before any. */
    changes: (actor) => published.get(actor)?.changes ?? null,
    /** Contributions cut in the last published cycle. */
    suppressed: (actor) => published.get(actor)?.suppressed ?? EMPTY,
    /** Contributions to `path` added outside effects in the last published cycle. */
    contributions: (actor, path) => (published.get(actor)?.contributions ?? EMPTY).filter((c) => c.path === path),
    /** `{changes, suppressed, contributions}` of the last published cycle, deeply frozen; null before any. */
    snapshot: (actor) => (actor && typeof actor === "object" ? (published.get(actor) ?? null) : null),
    /**
     * Reports a contribution cut during the actor's preparation; ignored outside a cycle.
     * @param {object} actor
     * @param {SuppressedReport} entry
     * @param {object} [origin]  The object cut (stored change, item); each key is reported once per origin and cycle.
     */
    reportSuppressed(actor, entry, origin) {
      const cycle = open(actor);
      if (!cycle || !entry) return;
      if (origin && typeof origin === "object") {
        const keys = cycle.origins.get(origin) ?? new Set();
        if (keys.has(entry.key)) return;
        keys.add(entry.key);
        cycle.origins.set(origin, keys);
      }
      cycle.suppressed.push(buildSuppressedRecord(entry, origin, cycle.phase));
    },
    /**
     * Reports what a feature adds to a field outside effects; one entry per owner and path (the last one wins).
     * @param {object} actor
     * @param {string} path
     * @param {{label: string, value: number, owner: string, labelKey?: string, itemId?: string, target?: string}} entry
     */
    contribute(actor, path, entry) {
      const cycle = open(actor);
      if (!cycle || !entry?.owner) return;
      cycle.contributions.set(`${entry.owner}\u0000${path}`, buildContributionRecord(path, entry));
    }
  });

  if (typeof actorProto?.applyActiveEffects !== "function" || typeof EffectClass?.applyChangeField !== "function") {
    warn("Actor#applyActiveEffects or ActiveEffect.applyChangeField not found; the breakdowns keep modifiedFields");
    return api;
  }

  if (typeof actorProto.prepareData === "function") {
    wrap(actorProto, "prepareData", function (prepareData, ...args) {
      prepDepth.set(this, (prepDepth.get(this) ?? 0) + 1);
      let ok = false;
      try {
        const result = prepareData.apply(this, args);
        ok = true;
        return result;
      } finally {
        const depth = prepDepth.get(this) - 1;
        if (depth > 0) prepDepth.set(this, depth);
        else prepDepth.delete(this);
        const cycle = pending.get(this);
        if (cycle && !ok) cycle.failed = true;
        // The outermost call ends the preparation: whatever is still pending is published or discarded now.
        if (!depth && cycle) {
          settle(this, cycle);
          pending.delete(this);
        }
      }
    });
  }

  wrap(actorProto, "applyActiveEffects", function (applyActiveEffects, phase, ...args) {
    // The core resolves a missing phase and rejects a phase already completed in this preparation (it applies
    // nothing then): such a call neither opens, changes nor publishes a cycle.
    const completed = this?._completedActiveEffectPhases;
    let resolved = phase;
    if (typeof resolved !== "string") resolved = completed?.has("initial") ? "final" : "initial";
    if (completed?.has(resolved)) {
      const result = applyActiveEffects.call(this, phase, ...args);
      // Core's own final call (Actor#prepareData) after a final already run nested: the preparation is now over.
      const waiting = pending.get(this);
      if (resolved === "final" && waiting && !waiting.depth) settleOutside(this, waiting);
      return result;
    }
    // A nested call (another phase run during this one) joins the cycle; only the outermost call settles it. An
    // initial phase started by a nested prepareData opens its own cycle: the interrupted one is never published.
    const level = prepDepth.get(this) ?? 0;
    const current = pending.get(this);
    if (resolved === "initial" && (!current?.depth || current.prepDepth !== level)) pending.set(this, newCycle(level));
    const cycle = pending.get(this);
    if (!cycle) return applyActiveEffects.call(this, phase, ...args);
    const previous = cycle.phase;
    cycle.phase = resolved;
    cycle.depth += 1;
    let ok = false;
    let result;
    try {
      result = applyActiveEffects.call(this, phase, ...args);
      ok = true;
    } finally {
      cycle.phase = previous;
      cycle.depth -= 1;
      if (!ok) cycle.failed = true;
      else if (resolved === "final") cycle.finalDone = true;
      // A final run nested in the initial phase waits for the next final call, after prepareDerivedData.
      if (!cycle.depth && (resolved === "final" || cycle.failed)) settleOutside(this, cycle);
    }
    return result;
  });

  wrap(EffectClass, "applyChangeField", function (applyChangeField, ...args) {
    // Built before the change applies: the replacement data shares objects with the actor the change modifies.
    let record = null;
    let cycle = null;
    try {
      const [targetDoc, change, options] = args;
      cycle = open(targetDoc);
      if (cycle?.phase && options?.modifyTarget !== false && isTrackedKey(change?.key)) {
        record = buildAppliedChangeRecord(change, { value: appliedValue(targetDoc, change, options), phase: cycle.phase });
      }
    } catch (err) {
      warn("could not record a change", err);
    }
    const result = applyChangeField.apply(this, args);
    // The core returns undefined for a change the field rejected (nothing applied); a no-op returns the value.
    if (record && result !== undefined) cycle.changes.push(record);
    return result;
  });

  return api;
}

/** @type {import("../kernel/services.mjs").Service} */
export default {
  id: "applied-changes",
  install: (ctx) =>
    createAppliedChanges({
      actorProto: ctx.platform.classes.actor?.prototype,
      EffectClass: ctx.platform.classes.activeEffect,
      wrap: ctx.wrap,
      warn: (...args) => ctx.log.warn(...args)
    })
};
