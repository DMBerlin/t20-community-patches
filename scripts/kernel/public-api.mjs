/**
 * Public read-only inspection API (`game.modules.get(MODULE_ID).api`, `apiVersion: 1`): other modules read the state
 * of the features, their declared settings and what the actor's last preparation applied, without any mutator.
 * Pure: the features, the status, the settings and the applied-changes service come in through parameters.
 */
import { isEntryActive } from "./features.mjs";

/** Contract version; it changes only when a published shape changes incompatibly. */
export const API_VERSION = 1;

/** A frozen shallow copy of a status entry; the diagnosis is copied too. */
function freezeEntry(entry) {
  const copy = { ...entry };
  if (entry?.diagnosis && typeof entry.diagnosis === "object") copy.diagnosis = Object.freeze({ ...entry.diagnosis });
  return Object.freeze(copy);
}

/**
 * @param {object} deps
 * @param {import("./feature.mjs").Feature[]} deps.features
 * @param {() => import("./lifecycle.mjs").StatusEntry[]} deps.status  Read on every call (filled after the boot).
 * @param {(key: string) => boolean} deps.isRegistered                 Whether a setting of this module is registered.
 * @param {(key: string) => unknown} deps.getSetting                   A setting of this module.
 * @param {() => ({snapshot(actor: object): object|null}|null|undefined)} deps.getAppliedChanges
 *   The applied-changes service, only when already installed.
 */
export function createPublicApi({ features, status, isRegistered, getSetting, getAppliedChanges }) {
  const byId = new Map(features.map((feature) => [feature.id, feature]));
  const isActive = (id) => isEntryActive(status().find((entry) => entry.id === id));

  return Object.freeze({
    apiVersion: API_VERSION,
    /** Patches and rules with their state, as fresh frozen copies: changing them never touches the module. */
    get status() {
      return Object.freeze(status().map(freezeEntry));
    },
    /** Patch applied or rule installed; false for an unknown id. */
    isActive,
    /**
     * A setting declared by an active feature; undefined when the feature or the key is unknown, the feature is not
     * active or the setting is not registered.
     */
    setting(id, key) {
      const feature = byId.get(id);
      if (!feature || !(feature.settings ?? []).some((spec) => spec.key === key)) return undefined;
      if (!isActive(id)) return undefined;
      try {
        return isRegistered(key) ? getSetting(key) : undefined;
      } catch {
        return undefined;
      }
    },
    /** `{changes, suppressed, contributions}` of the actor's last published preparation, deeply frozen; or null. */
    appliedChanges(actor) {
      return getAppliedChanges()?.snapshot(actor) ?? null;
    }
  });
}
