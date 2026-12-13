import { attackChance, number } from "./gurps.mjs";

export function hitChance(roll, defense) {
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
  if (action.next || action.accumulate || action.extdamagetype || action.hitlocation) return { type };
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
  return { type, profile: { count, flat, multiplier, armorDivisor, minimum: minimum || type !== "cr" ? 1 : 0 } };
}

export function penetrationPreview(profile, dr, threshold, halfDamage) {
  const { armorDivisor, count, flat, multiplier, minimum } = profile;
  const effectiveDR = armorDivisor === -1 ? 0
    : (armorDivisor < 1 && dr === 0 ? 1 : Math.floor(dr / armorDivisor));
  let probabilities = [1];
  for (let die = 0; die < count; die++) {
    const next = new Array(probabilities.length + 6).fill(0);
    probabilities.forEach((probability, total) => {
      for (let face = 1; face <= 6; face++) next[total + face] += probability / 6;
    });
    probabilities = next;
  }
  const chance = probabilities.reduce((sum, probability, total) => {
    let damage = Math.max(minimum, total + flat) * multiplier;
    if (halfDamage) damage = Math.floor(damage / 2);
    return damage - effectiveDR >= threshold ? sum + probability : sum;
  }, 0);
  return { chance: Math.min(1, chance), effectiveDR };
}
