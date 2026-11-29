import { findDescriptor } from "../../lib/source.mjs";
import { KEY, diagnose, isTrackableUsageEffect } from "./domain.mjs";

/** @param {import("../../kernel/feature.mjs").FeatureContext} ctx */
export function install(ctx) {
  const EffectClass = ctx.platform.classes.activeEffect;
  const original = findDescriptor(EffectClass?.prototype, KEY);
  if (typeof original?.get !== "function") throw new Error("ActiveEffect#isExpiryTrackable not found (requires Foundry v14)");
  ctx.wrapGetter(EffectClass.prototype, KEY, function (get) {
    if (get.call(this)) return true;
    try {
      return isTrackableUsageEffect(this);
    } catch {
      return false;
    }
  });
}

/** @param {import("../../kernel/feature.mjs").FeatureContext} ctx */
export function isNeeded(ctx) {
  const proto = ctx.platform.classes.activeEffect?.prototype;
  return diagnose(proto, findDescriptor(proto, KEY)?.get);
}
