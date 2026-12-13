import { attackChance, number } from "./gurps.mjs";

export const DEFENSE_OPTIONS = [
  { id: "none", label: "No active defense" },
  { id: "dodge", label: "Dodge" },
  { id: "parry", label: "Parry" },
  { id: "block", label: "Block" },
  { id: "manual", label: "Manual score" }
];

function sheetDefense(value) {
  // A weapon defense can have a fencing or unbalanced suffix. Zero means no prepared defense.
  const score = number(typeof value === "string" ? value.trim().replace(/^([+-]?\d+)[fu]$/i, "$1") : value);
  return Number.isSafeInteger(score) && score > 0 ? score : null;
}

export function sheetDefenses(actor) {
  const stats = actor?.system;
  return {
    dodge: sheetDefense(stats?.currentdodge) ?? sheetDefense(stats?.dodge?.value),
    parry: sheetDefense(stats?.equippedparry) ?? sheetDefense(stats?.parry),
    block: sheetDefense(stats?.equippedblock) ?? sheetDefense(stats?.block)
  };
}

export function hitChance(roll, defense) {
  if (defense === undefined) return null;
  if (defense === null) return roll.chance;
  const defended = attackChance(Math.max(4, defense + roll.defenseBonus));
  return roll.criticalChance + (roll.chance - roll.criticalChance) * (1 - defended);
}

export function locationDR(actor, location, damageType) {
  const row = Object.values(actor?.system?.hitlocations ?? {}).find(entry => entry?.where === location);
  if (!row) return null;
  // Read the prepared sheet value. A missing entry and an explicit zero mean different things.
  const raw = damageType && Object.hasOwn(row.split ?? {}, damageType) ? row.split[damageType] : row.dr;
  const value = number(raw);
  if (value === null || value < 0) {
    const split = typeof raw === "string" && /^\s*\d+(?:\s*[/|]\s*\d+)+\s*$/.test(raw);
    return split ? { label: raw.trim(), value: null } : null;
  }
  if (!damageType && Object.values(row.split ?? {}).some(amount => number(amount) !== value)) {
    return { label: "Varies by damage type", value: null };
  }
  return { label: String(value), value };
}

export function sheetDamage(attack, actor, gurps = globalThis.GURPS) {
  if (typeof attack?.damage !== "string" || !attack.damage.trim()) return {};
  let action;
  try {
    action = gurps?.parselink?.(attack.damage)?.action;
  } catch {
    return {};
  }
  if (!["damage", "deriveddamage"].includes(action?.type)) return {};
  const type = gurps?.DamageTables?.translate?.(action.damagetype) || action.damagetype;
  if (action.next || action.accumulate || action.extdamagetype || action.hitlocation || ["kb", "injury"].includes(type)) return { type };
  let formula = action.formula;
  if (action.type === "deriveddamage") {
    const base = /^sw/i.test(action.derivedformula) ? actor.system?.swing : actor.system?.thrust;
    if (!base) return { type };
    formula = base + formula;
  }

  const match = /^(?<base>\d+)(?<dice>d6?)?(?<adds>(?:[+-]\d+){0,2})(?:\*(?<times>\d+(?:\.\d+)?))?\s*(?:\((?<divisor>-1|\d*\.?\d+)\))?(?<minimum>!)?$/i
    .exec(formula?.trim());
  if (!match) return { type };
  const { base, dice, adds, times, divisor, minimum } = match.groups;
  const count = dice ? Number(base) : 0;
  const flat = (adds.match(/[+-]\d+/g) ?? []).reduce((sum, term) => sum + Number(term), dice ? 0 : Number(base));
  const multiplier = times === undefined ? 1 : Number(times);
  const armorDivisor = divisor === undefined ? 1 : Number(divisor);
  if (count > 100 || !Number.isSafeInteger(flat) || !Number.isFinite(multiplier) || multiplier <= 0
    || !Number.isFinite(armorDivisor) || armorDivisor === 0) return { type };
  const wound = gurps?.DamageTables?.woundModifiers?.[type];
  return {
    type, woundingMultiplier: number(wound?.multiplier), injuryUnit: wound?.resource ? type : type === "fat" ? "FP" : "HP",
    profile: { count, flat, multiplier, armorDivisor, minimum: minimum || type !== "cr" ? 1 : 0 }
  };
}

export function damagePreview(profile, { dr, threshold, halfDamage, woundingMultiplier }) {
  const { armorDivisor, count, flat, multiplier, minimum } = profile;
  let effectiveDR = null;
  if (dr !== null) {
    effectiveDR = armorDivisor === -1 ? 0
      : (armorDivisor < 1 && dr === 0 ? 1 : Math.floor(dr / armorDivisor));
  }
  const canEstimateInjury = effectiveDR !== null && woundingMultiplier > 0;
  let counts = [1];
  for (let die = 0; die < count; die++) {
    const next = new Array(counts.length + 6).fill(0);
    counts.forEach((frequency, total) => {
      for (let face = 1; face <= 6; face++) next[total + face] += frequency;
    });
    counts = next;
  }
  let totalDamage = 0;
  let totalPenetration = 0;
  let totalInjury = 0;
  let reachedThreshold = 0;
  counts.forEach((frequency, total) => {
    const rolled = Math.max(minimum, total + flat) * multiplier;
    totalDamage += rolled * frequency;
    if (effectiveDR === null) return;
    const damage = halfDamage ? Math.floor(rolled / 2) : rolled;
    const penetrating = Math.max(0, damage - effectiveDR);
    totalPenetration += penetrating * frequency;
    if (penetrating >= threshold) reachedThreshold += frequency;
    if (canEstimateInjury && penetrating > 0) {
      totalInjury += Math.max(1, Math.floor(penetrating * woundingMultiplier)) * frequency;
    }
  });
  const outcomes = 6 ** count;
  return {
    effectiveDR, averageDamage: totalDamage / outcomes,
    averagePenetration: effectiveDR === null ? null : totalPenetration / outcomes,
    chance: effectiveDR === null ? null : Math.min(1, reachedThreshold / outcomes),
    averageInjury: canEstimateInjury ? totalInjury / outcomes : null
  };
}
