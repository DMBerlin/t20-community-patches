/**
 * Reads of the world's stored settings (core WorldSettings). The core keeps world and user scopes in the same
 * collection: a user-scoped setting has `user` set, a world-scoped one has no user.
 */

/**
 * Whether the collection holds a world-scoped setting of the module that matches the key test.
 * @param {Iterable<{key?: string, user?: string|null}>|null|undefined} stored  WorldSettings, or undefined.
 * @param {(key: string) => boolean} matches
 * @returns {boolean}
 */
function hasWorldSetting(stored, matches) {
  for (const setting of stored ?? []) {
    if (setting?.user == null && typeof setting?.key === "string" && matches(setting.key)) return true;
  }
  return false;
}

/** Whether any world-scoped setting of the module is stored; user-scoped settings say nothing about the world. */
export const hasStoredWorldValues = (stored, moduleId) => hasWorldSetting(stored, (key) => key.startsWith(`${moduleId}.`));

/** Whether the world-scoped setting `<moduleId>.<key>` is stored, and not just its default. */
export const isStoredWorldSetting = (stored, moduleId, key) => hasWorldSetting(stored, (k) => k === `${moduleId}.${key}`);
