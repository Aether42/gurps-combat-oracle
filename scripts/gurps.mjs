export const MANEUVERS = [
  { id: "attack", label: "Attack", tradeoff: "No maneuver penalty" },
  { id: "move_and_attack", label: "Move and Attack", tradeoff: "Melee −4, max 9 · Ranged Bulk penalty" }
];

export function number(value) {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (String(value).trim() === "") return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

export function maneuverLabel(id) {
  if (!id || id === "undefined") return "None";
  const data = globalThis.GURPS?.Maneuvers?.getManeuver?.(id);
  if (data?.flags?.gurps?.name === id && data.label) return game.i18n.localize(data.label);
  return MANEUVERS.find(maneuver => maneuver.id === id)?.label ?? id.replaceAll("_", " ");
}

export function getAttacks(actor) {
  const attacks = [];
  function collect(entries, kind, parent) {
    for (const [key, entry] of Object.entries(entries ?? {})) {
      if (!entry || typeof entry !== "object") continue;
      const path = `${parent}.${key}`;
      if (entry.name) {
        attacks.push({
          id: path,
          label: entry.mode ? `${entry.name} (${entry.mode})` : entry.name,
          kind,
          level: number(entry.level) ?? number(entry.import),
          damage: entry.damage,
          reach: entry.reach,
          range: entry.range,
          bulk: number(entry.bulk)
        });
      }
      collect(entry.contains, kind, `${path}.contains`);
      collect(entry.collapsed, kind, `${path}.collapsed`);
    }
  }
  for (const kind of ["melee", "ranged"]) collect(actor.system?.[kind], kind, kind);
  return attacks;
}

export function getHitLocations(actor) {
  const bodyPlan = actor?._hitLocationRolls ?? {};
  const recorded = Object.values(actor?.system?.hitlocations ?? {});
  const locations = new Map();
  for (const row of recorded.length ? recorded : Object.keys(bodyPlan).map(where => ({ where }))) {
    if (!row?.where) continue;
    const penalty = number(row.penalty) ?? number(bodyPlan[row.where]?.penalty);
    locations.set(row.where, { id: row.where, penalty });
  }
  if (!locations.size) locations.set("Torso", { id: "Torso", penalty: 0 });
  return [...locations.values()].map(location => ({
    ...location,
    label: location.penalty ? `${location.id} (${location.penalty})` : location.id
  }));
}

export function getMoveAllowance(actor, maneuver, currentMove) {
  const system = actor.system ?? {};
  const step = () => number(actor._getStep?.()) ?? (number(system.basicmove?.value) === null
    ? null : Math.max(1, Math.ceil(Number(system.basicmove.value) / 10)));
  const liveMove = number(actor.getCurrentMove?.()) ?? number(system.currentmove);
  const moveOverride = system.moveoverride?.maneuver;
  const postureOverride = system.moveoverride?.posture;

  // Game Aid currentmove can already be capped by the currently applied maneuver. Use its
  // own movement calculation and posture adjustment when previewing a different maneuver.
  const encumbrance = system.encumbrance ?? {};
  const encumbranceLevel = number(Object.values(encumbrance).find(row => row?.current)?.level);
  const basic = number(encumbrance["00000"]?.move);
  let full = liveMove;
  const canRecompute = currentMove && basic !== null && encumbranceLevel !== null;
  if (canRecompute) {
    full = Math.max(1, currentMove(basic, encumbranceLevel, {
      reeling: Boolean(system.conditions?.reeling),
      exhausted: Boolean(system.conditions?.exhausted)
    }));
  } else if (moveOverride && moveOverride !== "full") {
    full = null;
  }
  if (full === null) return maneuver === "attack" && !postureOverride ? step() : null;
  const posture = actor._getMoveAdjustedForPosture?.(full);
  const postureLimit = number(posture?.move);
  if (postureOverride && postureLimit === null) return null;
  const allowance = maneuver === "attack" ? step() : full;
  return allowance === null ? null : Math.min(allowance, postureLimit ?? Infinity);
}

export function rangePenalty(yards) {
  const gurps = globalThis.GURPS;
  const strategy = game.settings.get("gurps", "combat.rangeStrategy");
  if (strategy === "Standard") return number(gurps?.SSRT?.getModifier(yards));
  return number(gurps?.rangeObject?.ranges?.find(band => yards <= band.max)?.penalty);
}

export function defaultTargetFilter(intent) {
  return intent === "heal" ? "friendly" : "hostile";
}

export function attackChance(skill) {
  const limit = Math.min(16, Math.floor(skill));
  let successes = 0;
  for (let first = 1; first <= 6; first++) {
    for (let second = 1; second <= 6; second++) {
      successes += Math.max(0, Math.min(6, limit - first - second));
    }
  }
  return successes / 216;
}

export function attackRollPreview(attack, location, maneuver, rangeModifier) {
  if (attack?.level == null || location?.penalty == null || rangeModifier == null) return null;
  let maneuverModifier = 0;
  const moving = maneuver === "move_and_attack";
  if (moving && attack.kind === "melee") maneuverModifier = -4;
  if (moving && attack.kind === "ranged") {
    if (attack.bulk === null) return null;
    maneuverModifier = -Math.max(2, Math.abs(attack.bulk));
  }
  const cap = moving && attack.kind === "melee" ? 9 : Infinity;
  const skill = Math.min(cap, attack.level + location.penalty + rangeModifier + maneuverModifier);
  return { skill, chance: attackChance(skill), rangeModifier, maneuverModifier, cap };
}
