export const MANEUVERS = [
  { id: "attack", label: "Attack", tradeoff: "No maneuver penalty" },
  { id: "move_and_attack", label: "Move and Attack", tradeoff: "Melee −4, max 9 · Ranged Bulk penalty" }
];

export const ATTACK_OPTIONS = [
  { id: "standard", label: "Standard attack", skill: 0, defense: 0 },
  { id: "rapid", label: "Rapid Strike", skill: -6, defense: 0 },
  { id: "telegraphic", label: "Telegraphic Attack", skill: 4, defense: 2 }
];

export function attackOptionReason(attack, maneuver, option) {
  if (option === "standard") return "";
  if (attack?.kind !== "melee") return "This option requires a melee attack.";
  if (option === "rapid" && maneuver === "move_and_attack") return "Rapid Strike requires Attack in this planner.";
  return "";
}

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
  const basicMove = number(system.basicmove?.value);
  const step = maneuver === "attack" && basicMove !== null
    ? (number(actor._getStep?.()) ?? Math.max(1, Math.ceil(basicMove / 10))) : null;
  if (maneuver === "attack" && step === null) return null;
  const postureOverride = system.moveoverride?.posture;

  // The Game Aid puts the active movement mode's base in the unencumbered row. Its
  // currentmove columns may already include the live maneuver and posture limits.
  const encumbrance = system.encumbrance ?? {};
  const [levelKey, activeRow] = Object.entries(encumbrance).find(([, row]) => row?.current) ?? [];
  const level = number(activeRow?.level) ?? number(levelKey);
  const base = number(encumbrance["00000"]?.move) ?? number(actor.getCurrentMoveMode?.()?.basic) ?? basicMove;
  let full = null;
  if (currentMove && base !== null && Number.isInteger(level) && level >= 0 && level <= 4) {
    full = Math.max(1, currentMove(base, level, {
      reeling: Boolean(system.conditions?.reeling),
      exhausted: Boolean(system.conditions?.exhausted)
    }));
  } else if (!postureOverride) {
    const liveManeuver = system.conditions?.maneuver;
    const liveLimit = system.moveoverride?.maneuver ?? (liveManeuver
      ? globalThis.GURPS?.Maneuvers?.getManeuver?.(liveManeuver)?.flags?.gurps?.move : null);
    const liveMove = number(actor.getCurrentMove?.()) ?? number(system.currentmove);
    if ((!liveLimit || liveLimit === "full") && liveMove > 0) full = liveMove;
  }
  if (full === null) return postureOverride ? null : step;
  const posture = actor._getMoveAdjustedForPosture?.(full);
  const postureLimit = number(posture?.move);
  if (postureOverride && postureLimit === null) return null;
  return Math.min(step ?? full, postureLimit ?? full);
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
  if (skill < 3) return 0;
  const limit = Math.min(16, Math.max(4, Math.floor(skill)));
  let successes = 0;
  for (let first = 1; first <= 6; first++) {
    for (let second = 1; second <= 6; second++) {
      successes += Math.max(0, Math.min(6, limit - first - second));
    }
  }
  return successes / 216;
}

export function attackRollPreview(attack, location, maneuver, rangeModifier, option = "standard") {
  if (attack?.level == null || location?.penalty == null || rangeModifier == null) return null;
  if (attackOptionReason(attack, maneuver, option)) return null;
  const combatOption = ATTACK_OPTIONS.find(entry => entry.id === option);
  if (!combatOption) return null;
  let maneuverModifier = 0;
  const moving = maneuver === "move_and_attack";
  if (moving && attack.kind === "melee") maneuverModifier = -4;
  if (moving && attack.kind === "ranged") {
    if (attack.bulk === null) return null;
    maneuverModifier = -Math.max(2, Math.abs(attack.bulk));
  }
  const cap = moving && attack.kind === "melee" ? 9 : Infinity;
  const base = attack.level + location.penalty + rangeModifier + maneuverModifier;
  const skill = Math.min(cap, base + combatOption.skill);
  const criticalSkill = option === "telegraphic" ? Math.min(cap, base) : skill;
  const criticalLimit = criticalSkill >= 16 ? 6 : criticalSkill >= 15 ? 5 : 4;
  return {
    skill, chance: attackChance(skill), criticalChance: skill < 3 ? 0 : attackChance(criticalLimit),
    defenseBonus: combatOption.defense, rangeModifier, maneuverModifier, cap
  };
}
