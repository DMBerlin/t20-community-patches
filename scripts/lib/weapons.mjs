/** Weapon properties shared by finesse-agile-weapons and default-damage-attribute. */

/**
 * Mirrors the system's `usarAcuidade` (T20:7003-7004 and T20:7974-7975).
 * @param {{optionalRule?: boolean, acuidade?: unknown, atributos?: object}} args
 * @returns {boolean}
 */
export function prefersDexterity({ optionalRule, acuidade, atributos }) {
  const des = atributos?.des?.value;
  const str = atributos?.for?.value;
  return !!(optionalRule || acuidade) && des > str;
}
