const BASIC_ATTACKS = [
  { id: "attack", label: "Attack", move: "step", tradeoff: "No maneuver penalty" },
  { id: "move_and_attack", label: "Move and Attack", move: "full", tradeoff: "Melee −4, max 9 · Ranged Bulk penalty" }
];

export const CONCENTRATE = "concentrate";
const ALL_OUT_MELEE = ["aoa_determined", "aoa_double", "aoa_feint", "aoa_strong"];
const RANGED_MANEUVERS = ["aoa_ranged", "committed_attack_ranged", "aoa_suppress"];
const MANEUVER_HEADINGS = new Set(["allout_attack", "allout_defense"]);

export function getManeuvers(registry = globalThis.GURPS?.Maneuvers, localize = key => game.i18n.localize(key)) {
  const entries = registry?.getAllInPlayData?.()
    ?? Object.fromEntries(Object.entries(registry?.getAllInPlay?.() ?? registry?.getAll?.() ?? {})
      .map(([id, entry]) => [id, entry.data ?? entry]));
  if (!registry) return BASIC_ATTACKS;
  return Object.entries(entries).filter(([id]) => !MANEUVER_HEADINGS.has(id)).map(([id, entry]) => ({
    id, label: entry.label ? localize(entry.label) : id.replaceAll("_", " "),
    move: entry.flags?.gurps?.move,
    tradeoff: BASIC_ATTACKS.find(option => option.id === id)?.tradeoff
  }));
}

export function isAttackManeuver(id) {
  return BASIC_ATTACKS.some(entry => entry.id === id) || ALL_OUT_MELEE.includes(id) || RANGED_MANEUVERS.includes(id);
}

export function weaponManeuverReason(maneuver, attack) {
  if (!isAttackManeuver(maneuver)) return "Use the Game Aid for this maneuver’s actions.";
  if (maneuver === "aoa_suppress") return "Resolve Suppression Fire in the Game Aid.";
  if (RANGED_MANEUVERS.includes(maneuver) && attack?.kind !== "ranged") return "This maneuver requires a ranged attack.";
  if (ALL_OUT_MELEE.includes(maneuver) && attack?.kind !== "melee") {
    return "This maneuver requires a melee attack.";
  }
  return "";
}

export const ATTACK_OPTIONS = [
  { id: "rapid", label: "Rapid Strike" },
  { id: "telegraphic", label: "Telegraphic Attack" },
  { id: "mighty", label: "Mighty Blow", attackOnly: true, extraEffort: true },
  { id: "flurry", label: "Flurry of Blows", extraEffort: true }
];

export const RAPID_MASTERY = [
  { id: "auto", label: "Use sheet traits" },
  { id: "full", label: "Full penalty" },
  { id: "half", label: "Mastery applies" }
];

export function readAttackChoices(value, legacyOption) {
  const selected = Array.isArray(value?.options) ? value.options : [legacyOption];
  return {
    options: ATTACK_OPTIONS.filter(option => selected.includes(option.id)).map(option => option.id),
    rapidCount: Number.isSafeInteger(value?.rapidCount) && value.rapidCount >= 2 ? value.rapidCount : 2,
    mastery: RAPID_MASTERY.some(entry => entry.id === value?.mastery) ? value.mastery : "auto"
  };
}

export function attackOptionsReason(attack, maneuver, choices) {
  const options = ATTACK_OPTIONS.filter(entry => choices.options.includes(entry.id));
  if (!options.length) return "";
  if (attack?.kind !== "melee") return "These options require a melee attack.";
  const requiresAttack = options.find(entry => entry.attackOnly);
  if (requiresAttack && maneuver !== "attack") return `${requiresAttack.label} requires the Attack maneuver.`;
  const maneuverReason = weaponManeuverReason(maneuver, attack);
  if (maneuverReason) return maneuverReason;
  if (maneuver !== "attack" && !ALL_OUT_MELEE.includes(maneuver) && (choices.options.includes("rapid") || choices.options.includes("flurry"))) {
    return "Rapid Strike requires Attack or a melee All-Out Attack.";
  }
  if (options.filter(entry => entry.extraEffort).length > 1) return "Choose Mighty Blow or Flurry of Blows. Extra-effort attack options do not stack.";
  if (choices.options.includes("flurry") && !choices.options.includes("rapid")) return "Flurry of Blows requires Rapid Strike.";
  return "";
}

function normalizedWeapon(value) {
  return typeof value === "string" ? value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() : "";
}

function rapidMastery(actor, attack) {
  const weaponNames = [attack?.name, attack?.originalName].map(normalizedWeapon).filter(Boolean);
  const unarmed = weaponNames.some(name => /^(unarmed|punch|kick|bite|claw|head butt|headbutt|brawling|boxing|karate|judo|wrestling|sumo wrestling)$/.test(name));
  let weaponMaster = false;
  for (const [, trait] of sheetEntries(actor?.system?.ads, "ads")) {
    if (trait.disabled === true || trait.enabled === false) continue;
    const names = [trait.name, trait.originalName].filter(name => typeof name === "string").map(name => name.trim());
    if (names.some(name => /^trained by a master\b/i.test(name))) return "Trained by a Master";
    const matchedNames = names.filter(name => /^weapon master\b/i.test(name));
    if (!matchedNames.length || unarmed) continue;
    weaponMaster = true;
    const scopes = matchedNames.flatMap(name => name.replace(/^weapon master\b/i, "").split(/[,\n;/]|\band\b/i))
      .map(normalizedWeapon).filter(Boolean);
    const points = number(trait.points);
    if (!scopes.length && points === 45) return "Weapon Master";
    const notes = typeof trait.notes === "string" ? trait.notes.trim() : "";
    if (notes && notes.length < 85) scopes.push(...notes.split(/[,\n;/]|\band\b/i).map(normalizedWeapon).filter(Boolean));
    if (scopes.some(scope => /^all (?:muscle powered )?(?:melee )?weapons$/.test(scope)
      || weaponNames.some(weapon => ` ${weapon} `.includes(` ${scope} `)))) return "Weapon Master";
    if (!scopes.length && points === null) return "Weapon Master";
  }
  return weaponMaster ? "uncertain" : null;
}

export function attackOptionEffects(actor, attack, maneuver, choices) {
  const reason = attackOptionsReason(attack, maneuver, choices);
  const rapid = choices.options.includes("rapid");
  const mighty = choices.options.includes("mighty");
  const flurry = choices.options.includes("flurry");
  const telegraphic = choices.options.includes("telegraphic");
  const attacks = rapid ? choices.rapidCount : 1;
  const mastery = !rapid || choices.mastery === "full" ? null
    : choices.mastery === "half" ? "Mastery applies" : rapidMastery(actor, attack);
  const mastered = mastery && mastery !== "uncertain";
  const perExtraAttack = mastered ? 3 : 6;
  const rapidPenalty = Math.floor((attacks - 1) * perExtraAttack / (flurry ? 2 : 1));
  const fpCost = mighty || flurry ? attacks : 0;
  return {
    reason, attacks, rapidPenalty, fpCost, mighty, mastery,
    fpAvailable: number(actor?.system?.FP?.value),
    skillModifier: (telegraphic ? 4 : 0) - rapidPenalty, criticalSkillModifier: -rapidPenalty,
    defenseBonus: telegraphic ? 2 : 0
  };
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
  return BASIC_ATTACKS.find(maneuver => maneuver.id === id)?.label ?? id.replaceAll("_", " ");
}

function* sheetEntries(entries, parent) {
  for (const [key, entry] of Object.entries(entries ?? {})) {
    if (!entry || typeof entry !== "object") continue;
    const path = `${parent}.${key}`;
    yield [path, entry];
    yield* sheetEntries(entry.contains, `${path}.contains`);
    yield* sheetEntries(entry.collapsed, `${path}.collapsed`);
  }
}

export function getAttacks(actor) {
  const attacks = [];
  for (const kind of ["melee", "ranged"]) {
    for (const [id, entry] of sheetEntries(actor.system?.[kind], kind)) {
      if (!entry.name) continue;
      attacks.push({
        id,
        name: entry.name,
        originalName: entry.originalName,
        label: entry.mode ? `${entry.name} (${entry.mode})` : entry.name,
        kind,
        level: number(entry.level) ?? number(entry.import),
        damage: entry.damage,
        reach: entry.reach,
        range: entry.range,
        bulk: number(entry.bulk)
      });
    }
  }
  return attacks;
}

function spellText(value) {
  return typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
}

export function getSpells(actor) {
  const spells = [];
  const ids = new Set();
  for (const [path, entry] of sheetEntries(actor.system?.spells, "spells")) {
    const name = spellText(entry.name);
    const level = number(entry.level) ?? number(entry.import);
    const castingDetails = [
      ["Casting time", entry.casttime], ["Duration", entry.duration],
      ["Casting cost", entry.cost], ["Maintenance cost", entry.maintain],
      ["Class", entry.class], ["College", entry.college], ["Resistance", entry.resist]
    ].map(([label, value]) => ({ label, value: spellText(value) })).filter(detail => detail.value);
    const hasChildren = Object.keys(entry.contains ?? {}).length || Object.keys(entry.collapsed ?? {}).length;
    if (!name || entry.type === "spell_container" || (hasChildren && !(level > 0) && !castingDetails.length)) continue;
    if (level > 0 && entry.relativelevel !== "-") castingDetails.unshift({ label: "Spell skill", value: level });
    const uuid = spellText(entry.uuid);
    const id = uuid && !ids.has(uuid) ? uuid : path;
    ids.add(id);
    spells.push({
      id, path, label: name,
      originalName: spellText(entry.originalName), details: castingDetails,
      notes: spellText(entry.notes), pageReference: spellText(entry.pageref)
    });
  }
  return spells.sort((first, second) => first.label.localeCompare(second.label));
}

export function getFeintSkills(actor) {
  return [...sheetEntries(actor?.system?.skills, "skills")].flatMap(([path, entry]) => {
    const name = spellText(entry.name);
    const level = number(entry.level) ?? number(entry.import);
    return name && level > 0 ? [{ id: path, path, label: name, level }] : [];
  }).sort((first, second) => first.label.localeCompare(second.label));
}

export function getPostures(gurps = globalThis.GURPS) {
  const entries = Object.entries(gurps?.StatusEffect?.getAllPostures?.() ?? {});
  if (!entries.length) return [];
  return [[gurps.StatusEffectStanding, { name: gurps.StatusEffectStandingLabel }], ...entries]
    .map(([id, entry]) => ({ id, label: game.i18n.localize(entry.name) }));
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

export function getMoveAllowance(actor, maneuver, currentMove, move) {
  const system = actor.system ?? {};
  move ??= globalThis.GURPS?.Maneuvers?.getManeuver?.(maneuver)?.flags?.gurps?.move
    ?? BASIC_ATTACKS.find(option => option.id === maneuver)?.move;
  if (move === "none") return 0;
  const basicMove = number(system.basicmove?.value);
  const step = (move === "step" || move === "two-steps") && basicMove !== null
    ? (number(actor._getStep?.()) ?? Math.max(1, Math.ceil(basicMove / 10))) : null;
  const fixed = move === "1" ? 1 : move === "two-steps" && step !== null ? step * 2 : step;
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
  if (full === null) return postureOverride ? null : fixed;
  const posture = actor._getMoveAdjustedForPosture?.(full);
  const postureLimit = number(posture?.move);
  if (postureOverride && postureLimit === null) return null;
  const fromSystem = move && move !== "full" ? number(actor._adjustMove?.(full, move)?.move) : null;
  const fraction = { "half": [1, 2], "×1/3": [1, 3], "×2/3": [2, 3] }[move];
  const limit = fromSystem ?? fixed ?? (fraction ? Math.max(1, Math.floor(full * fraction[0] / fraction[1])) : full);
  return Math.min(limit, postureLimit ?? full);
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

export function attackRollPreview(attack, location, maneuver, rangeModifier, effects = {}) {
  if (attack?.level == null || location?.penalty == null || rangeModifier == null) return null;
  if (weaponManeuverReason(maneuver, attack)) return null;
  if (typeof effects === "string") effects = attackOptionEffects(null, attack, maneuver, readAttackChoices(null, effects));
  if (effects.reason) return null;
  let maneuverModifier = maneuver === "aoa_determined" ? 4 : RANGED_MANEUVERS.includes(maneuver) ? 1 : 0;
  if (maneuver === "aoa_ranged" && usesOnTarget()) maneuverModifier = 2;
  const moving = maneuver === "move_and_attack";
  if (moving && attack.kind === "melee") maneuverModifier = -4;
  if (moving && attack.kind === "ranged") {
    if (attack.bulk === null) return null;
    maneuverModifier = -Math.max(2, Math.abs(attack.bulk));
  }
  const cap = moving && attack.kind === "melee" ? 9 : Infinity;
  const base = attack.level + location.penalty + rangeModifier + maneuverModifier;
  const skill = Math.min(cap, base + (effects.skillModifier ?? 0));
  const criticalSkill = Math.min(cap, base + (effects.criticalSkillModifier ?? 0));
  const criticalLimit = criticalSkill >= 16 ? 6 : criticalSkill >= 15 ? 5 : 4;
  return {
    skill, chance: attackChance(skill), criticalChance: skill < 3 ? 0 : attackChance(criticalLimit),
    defenseBonus: effects.defenseBonus ?? 0, rangeModifier, maneuverModifier, cap
  };
}

function usesOnTarget() {
  return Boolean(globalThis.GURPS?.Maneuvers?.getAll?.()?.committed_aim);
}
