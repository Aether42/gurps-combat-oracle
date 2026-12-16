import assert from "node:assert/strict";
import test from "node:test";
import { damagePreview, defenseModifier, hitChance, locationDR, sheetDamage, sheetDefenses } from "../scripts/attack-comparison.mjs";
import { attackChance, attackOptionEffects, attackRollPreview, defaultTargetFilter, getAttacks, getManeuvers, getMoveAllowance,
  readAttackChoices } from "../scripts/gurps.mjs";
import { approach, sceneTargetRows, weaponRange } from "../scripts/scene.mjs";
import { Drafts, actingCombatant, canUsePlan } from "../scripts/state.mjs";
import { defenseActions, maneuverActions, usesTargetPicker } from "../scripts/maneuver-actions.mjs";

test("3d6 uses the automatic failures and standard attack minimum", () => {
  assert.equal(attackChance(2), 0);
  assert.equal(attackChance(3), 4 / 216);
  assert.equal(attackChance(9), 81 / 216);
  assert.equal(attackChance(14), 196 / 216);
  assert.equal(attackChance(30), 212 / 216);
});

test("Rapid Strike models each melee attack and is unavailable in Move and Attack", () => {
  const melee = { level: 14, kind: "melee" };
  const torso = { penalty: 0 };
  const rapid = attackRollPreview(melee, torso, "attack", 0, "rapid");
  assert.equal(rapid.skill, 8);
  assert.equal(rapid.chance, 56 / 216);
  assert.equal(attackRollPreview(melee, torso, "move_and_attack", 0, "rapid"), null);
  assert.equal(attackRollPreview({ ...melee, kind: "ranged" }, torso, "attack", 0, "rapid"), null);
});

test("stacked Rapid Strike costs are per attack and Telegraphic keeps the pre-bonus critical skill", () => {
  const melee = { name: "Broadsword", kind: "melee", level: 27 };
  const actor = { system: { FP: { value: 8 } } };
  const choices = readAttackChoices({ options: ["rapid", "telegraphic", "mighty"], rapidCount: 3 });
  const effects = attackOptionEffects(actor, melee, "attack", choices);
  assert.equal(effects.reason, "");
  assert.equal(effects.attacks, 3);
  assert.equal(effects.rapidPenalty, 12);
  assert.equal(effects.fpCost, 3);
  assert.equal(effects.fpAvailable, 8);
  assert.equal(effects.mighty, true);
  assert.equal(effects.defenseBonus, 2);
  const preview = attackRollPreview(melee, { penalty: 0 }, "attack", 0, effects);
  assert.equal(preview.skill, 19);
  assert.equal(preview.criticalChance, 10 / 216);
});

test("Rapid Strike halves its per-extra-attack penalty for sheet mastery with the covered weapon", () => {
  const melee = { name: "Fine Broadsword", kind: "melee", level: 24 };
  const choices = readAttackChoices({ options: ["rapid"], rapidCount: 4 });
  const master = { system: { ads: { "00000": { name: "Training", collapsed: {
    "00000": { name: "Weapon Master (Broadsword and Shortsword)" }
  } } } } };
  let effects = attackOptionEffects(master, melee, "attack", choices);
  assert.equal(effects.mastery, "Weapon Master");
  assert.equal(effects.rapidPenalty, 9);
  effects = attackOptionEffects(master, { ...melee, name: "Axe" }, "attack", choices);
  assert.equal(effects.mastery, "uncertain");
  assert.equal(effects.rapidPenalty, 18);
  assert.equal(attackOptionEffects(master, melee, "attack", { ...choices, mastery: "full" }).rapidPenalty, 18);
  assert.equal(attackOptionEffects(master, { ...melee, name: "Axe" }, "attack", { ...choices, mastery: "half" }).rapidPenalty, 9);
  const broad = { system: { ads: { "00000": { name: "Weapon Master", points: 45, notes: "Training completed in town." } } } };
  assert.equal(attackOptionEffects(broad, melee, "attack", choices).rapidPenalty, 9);
  assert.equal(attackOptionEffects(broad, { ...melee, name: "Punch" }, "attack", choices).rapidPenalty, 18);
  const trained = { system: { ads: { "00000": { name: "Trained by a Master" }, "00001": { name: "Weapon Master" } } } };
  effects = attackOptionEffects(trained, melee, "attack", choices);
  assert.ok(["Weapon Master", "Trained by a Master"].includes(effects.mastery));
  assert.equal(effects.rapidPenalty, 9);
  assert.equal(attackOptionEffects(trained, { ...melee, name: "Punch" }, "attack", choices).rapidPenalty, 9);
  const flurry = readAttackChoices({ options: ["rapid", "flurry"], rapidCount: 4 });
  effects = attackOptionEffects(trained, melee, "attack", flurry);
  assert.equal(effects.rapidPenalty, 4);
  assert.equal(effects.fpCost, 4);
});

test("attack options enforce conflicts and their weapon and maneuver requirements", () => {
  const melee = { kind: "melee", level: 18 };
  const options = (...choices) => readAttackChoices({ options: choices });
  assert.match(attackOptionEffects(null, melee, "attack", options("flurry")).reason, /requires Rapid Strike/);
  assert.match(attackOptionEffects(null, melee, "attack", options("rapid", "mighty", "flurry")).reason, /do not stack/);
  assert.match(attackOptionEffects(null, melee, "move_and_attack", options("mighty")).reason, /requires the Attack maneuver/);
  assert.match(attackOptionEffects(null, { kind: "ranged" }, "attack", options("rapid", "mighty")).reason, /require a melee attack/);
  assert.equal(attackOptionEffects(null, melee, "move_and_attack", options("telegraphic")).reason, "");
});

test("Telegraphic Attack improves the attack roll and defense without expanding the critical range", () => {
  const melee = { level: 15, kind: "melee" };
  const torso = { penalty: 0 };
  const normal = attackRollPreview(melee, torso, "attack", 0);
  const telegraphic = attackRollPreview(melee, torso, "attack", 0, "telegraphic");
  assert.equal(telegraphic.skill, 19);
  assert.equal(telegraphic.chance, 212 / 216);
  assert.equal(telegraphic.criticalChance, normal.criticalChance);
  assert.equal(telegraphic.criticalChance, 10 / 216);
  assert.equal(hitChance(telegraphic, null), telegraphic.chance);
  assert.equal(hitChance(telegraphic, 8), telegraphic.criticalChance + (telegraphic.chance - telegraphic.criticalChance) / 2);
  assert.ok(hitChance(telegraphic, 8) < hitChance(normal, 8));
  assert.equal(attackRollPreview(melee, torso, "move_and_attack", 0, "telegraphic").skill, 9);
  assert.equal(attackRollPreview({ ...melee, kind: "ranged" }, torso, "attack", 0, "telegraphic"), null);
});

test("Deceptive Attack and Prediction Shot trade skill for the applicable defense up to the skill floor", () => {
  const torso = { penalty: 0 };
  const melee = { level: 14, kind: "melee" };
  const ranged = { level: 14, kind: "ranged" };
  const deceptive = readAttackChoices({ options: ["deceptive"], deception: 2 });
  const preview = (attack, choices) => attackRollPreview(attack, torso, "attack", 0, attackOptionEffects(null, attack, "attack", choices));
  let roll = preview(melee, deceptive);
  assert.equal(roll.skill, 10);
  assert.equal(defenseModifier(roll, "parry"), -2);
  assert.equal(preview(melee, { ...deceptive, deception: 3 }), null);
  assert.match(attackOptionEffects(null, melee, "attack", { ...deceptive, options: ["deceptive", "telegraphic"] }).reason, /cannot be combined/);
  roll = preview(ranged, { ...deceptive, options: ["prediction"] });
  assert.equal(roll.skill, 10);
  assert.equal(defenseModifier(roll, "dodge"), -2);
  assert.equal(defenseModifier(roll, "block"), 0);
  assert.equal(defenseModifier(roll, "manual"), 0);
});

test("attack forms, off-hand training, volley limits, and movement options change only the applicable forecast", () => {
  const torso = { penalty: 0 };
  const broadsword = { level: 18, reach: "1", kind: "melee", mode: "Swing" };
  const rifle = { level: 14, kind: "ranged", rof: "50" };
  const ambidextrous = { system: { ads: { "00000": { name: "Ambidexterity" } } } };
  const effects = (attack, options, overrides, maneuver = "attack", actor) =>
    attackOptionEffects(actor, attack, maneuver, readAttackChoices({ options, ...overrides }));
  assert.equal(effects(broadsword, ["dual", "offHand"]).skillModifier, -8);
  assert.equal(effects(broadsword, ["dual", "offHand"], {}, "attack", ambidextrous).skillModifier, -4);
  assert.equal(effects(broadsword, ["dual"], { dualTraining: 4, dualSameTarget: false }).defenseBonus, 0);
  assert.match(effects(broadsword, ["rapid", "dual"]).reason, /own attack sequence/);
  assert.equal(effects(broadsword, ["dual"], {}, "move_and_attack").reason, "");
  assert.equal(effects(broadsword, ["committedDetermined"], { committedStep: true }).skillModifier, 0);
  assert.equal(effects(broadsword, ["committedStrong"], { committedStep: true }).extraStep, true);
  assert.equal(effects(broadsword, ["defensive", "giantStep"]).fpCost, 1);
  const lunge = effects(broadsword, ["greatLunge"]);
  assert.ok(lunge.lungeSwing);
  assert.equal(weaponRange(broadsword, lunge.extendedReach).contains(2), true);
  const charge = effects(broadsword, ["heroicCharge", "deceptive"], {}, "move_and_attack");
  assert.equal(attackRollPreview(broadsword, torso, "move_and_attack", 0, charge).skill, 16);
  const volley = effects(rifle, ["rapidFire"], { shots: 60 });
  assert.equal(volley.shots, 50);
  assert.equal(volley.skillModifier, 6);
  assert.equal(effects(rifle, ["dual", "rapidFire"], { shots: 9 }).skillModifier, -2);
  assert.match(effects({ ...rifle, rof: "3×9" }, ["rapidFire"]).reason, /numeric Rate of Fire/);
});

test("defense comparisons use prepared sheet scores and keep unavailable defenses distinct", () => {
  const defender = { system: { currentdodge: "8", dodge: { value: 9 }, equippedparry: "10F", equippedblock: 11 } };
  const scores = sheetDefenses(defender);
  assert.deepEqual(scores, { dodge: 8, parry: 10, block: 11 });
  assert.deepEqual(sheetDefenses({ system: { dodge: { value: 9 }, equippedparry: 0, equippedblock: "-" } }),
    { dodge: 9, parry: null, block: null });
  const roll = attackRollPreview({ level: 14, kind: "melee" }, { penalty: 0 }, "attack", 0);
  assert.ok(hitChance(roll, scores.dodge) > hitChance(roll, scores.parry));
  assert.ok(hitChance(roll, scores.parry) > hitChance(roll, scores.block));
  assert.equal(hitChance(roll, undefined), null);
  assert.equal(hitChance(roll, null), roll.chance);
});

test("location DR distinguishes known zero, damage-type overrides, and an unresolved split", () => {
  const actor = { system: { hitlocations: {
    "00000": { where: "Torso", dr: 6, import: 4, split: { cut: 2, imp: 0 } },
    "00001": { where: "Face", dr: "0" },
    "00002": { where: "Skull", dr: "8/3" }
  } } };
  assert.deepEqual(locationDR(actor, "Torso", "cr"), { label: "6", value: 6 });
  assert.deepEqual(locationDR(actor, "Torso", "cut"), { label: "2", value: 2 });
  assert.deepEqual(locationDR(actor, "Torso", "imp"), { label: "0", value: 0 });
  assert.deepEqual(locationDR(actor, "Torso"), { label: "Varies by damage type", value: null });
  assert.deepEqual(locationDR(actor, "Face", "cut"), { label: "0", value: 0 });
  assert.deepEqual(locationDR(actor, "Skull", "cut"), { label: "8/3", value: null });
  assert.equal(locationDR(actor, "Neck", "cut"), null);
});

test("a normal hit uses sheet dice, armor divisor, and half damage", () => {
  const actor = { system: { swing: "1d-1" } };
  const gurps = { parselink: () => ({ action: { type: "deriveddamage", derivedformula: "sw",
    formula: "+3(2)", damagetype: "cut" } }), DamageTables: { woundModifiers: { cut: { multiplier: 1.5 } } } };
  const { type, profile, woundingMultiplier, injuryUnit } = sheetDamage({ damage: "sw+3(2) cut" }, actor, gurps);
  assert.equal(type, "cut");
  assert.equal(woundingMultiplier, 1.5);
  assert.equal(injuryUnit, "HP");
  assert.deepEqual(profile, { count: 1, flat: 2, armorDivisor: 2, minimum: 1, multiplier: 1 });
  const ordinary = damagePreview(profile, { dr: 6, halfDamage: false, woundingMultiplier });
  assert.equal(ordinary.effectiveDR, 3);
  assert.equal(ordinary.averageDamage, 5.5);
  assert.equal(ordinary.averagePenetration, 2.5);
  assert.equal(ordinary.averageInjury, 3.5);
  const half = damagePreview(profile, { dr: 6, halfDamage: true, woundingMultiplier });
  assert.equal(half.averagePenetration, 1 / 6);
  assert.equal(half.averageInjury, 1 / 6);
  assert.equal(weaponRange({ kind: "ranged", range: "10/50" }).halfDamage, 10);
  assert.equal(weaponRange({ kind: "ranged", range: "50" }).halfDamage, null);
  const special = { parselink: () => ({ action: { type: "damage", formula: "2d", damagetype: "cr", extdamagetype: "ex" } }) };
  assert.deepEqual(sheetDamage({ damage: "2d cr ex" }, actor, special), { type: "cr" });
});

test("damage averages subtract armor and round injury for each roll before averaging", () => {
  const profile = { count: 1, flat: 2, armorDivisor: 1, minimum: 1, multiplier: 1 };
  const cutting = damagePreview(profile, { dr: 4, woundingMultiplier: 1.5 });
  assert.equal(cutting.averageDamage, 5.5);
  assert.ok(Math.abs(cutting.averagePenetration - 10 / 6) < 1e-9);
  assert.ok(Math.abs(cutting.averageInjury - 14 / 6) < 1e-9);
  const stopped = damagePreview(profile, { dr: 8, woundingMultiplier: 0.5 });
  assert.equal(stopped.averagePenetration, 0);
  assert.equal(stopped.averageInjury, 0);
  const piercing = damagePreview({ ...profile, count: 0, flat: 5 }, { dr: 4, woundingMultiplier: 0.5 });
  assert.equal(piercing.averageInjury, 1);
  const unknown = damagePreview(profile, { dr: null, woundingMultiplier: 1.5 });
  assert.equal(unknown.averageDamage, 5.5);
  assert.equal(unknown.averagePenetration, null);
  assert.equal(unknown.averageInjury, null);
});

test("Move and Attack caps melee skill and applies ranged Bulk without the melee cap", () => {
  const torso = { penalty: 0 };
  const torsoShot = attackRollPreview({ level: 18, kind: "ranged", bulk: -4 }, torso, "move_and_attack", -1);
  assert.equal(torsoShot.skill, 13);
  const melee = { level: 14, kind: "melee" };
  assert.equal(attackRollPreview(melee, torso, "move_and_attack", 0).skill, 9);
  assert.equal(attackRollPreview(melee, { penalty: -3 }, "move_and_attack", 0).skill, 7);
});

test("the planner uses the Game Aid’s pickable registry and applies its movement and attack differences", () => {
  const record = (label, move) => ({ label, flags: { gurps: { move } } });
  const enabled = { concentrate: record("Concentrate", "step"), wait: record("Wait", "none"),
    allout_attack: record("All-Out Attack", "half"), aoa_determined: record("All-Out Attack (Determined)", "half"),
    allout_defense: record("All-Out Defense", "half"), aod_dodge: record("All-Out Defense (Dodge)", "half") };
  const registry = { getAllInPlayData: () => enabled,
    getAll: () => ({ ...enabled, committed_aim: record("Committed Aim", "two-steps") }) };
  const options = getManeuvers(registry, label => label);
  assert.deepEqual(options.map(entry => entry.id), ["concentrate", "wait", "aoa_determined", "aod_dodge"]);
  const actor = { system: { basicmove: { value: 7 }, encumbrance: { "00000": { move: 7, level: 0, current: true } } } };
  const allowance = option => getMoveAllowance(actor, option.id, base => base, option.move);
  assert.deepEqual(options.map(allowance), [1, 0, 3, 3]);
  const melee = { kind: "melee", level: 14 };
  const torso = { penalty: 0 };
  assert.equal(attackRollPreview(melee, torso, "concentrate", 0), null);
  assert.equal(attackRollPreview(melee, torso, "aoa_determined", 0).skill, 18);
});

test("maneuver actions match the selected form and only applicable plans offer a target picker", () => {
  const ids = maneuver => maneuverActions(maneuver).map(entry => entry.id);
  assert.deepEqual(ids("do_nothing"), []);
  assert.deepEqual(ids("move"), []);
  assert.deepEqual(ids("concentrate"), ["spell"]);
  assert.deepEqual(ids("aim"), ["target"]);
  assert.deepEqual(ids("feint"), ["feint"]);
  assert.deepEqual(ids("aoa_feint"), ["feint", "roll", "damage"]);
  assert.deepEqual(ids("aoa_suppress"), ["sheet"]);
  assert.deepEqual(ids("aod_double"), ["dodge", "parry", "block"]);
  assert.deepEqual(ids("change_posture"), ["posture"]);
  assert.deepEqual(defenseActions("concentrate").map(entry => entry.id), ["dodge", "parry", "block"]);
  assert.deepEqual(defenseActions("allout_aim"), []);
  assert.equal(usesTargetPicker("feint"), true);
  assert.equal(usesTargetPicker("concentrate"), false);
});

test("sheet attack data prefers the prepared level and retains mode identity", () => {
  const actor = { system: { melee: { "00000": { name: "Broadsword", mode: "Swing", level: 14,
    import: 12, reach: "1", contains: { "00001": { name: "Broadsword", mode: "Thrust", import: "13" } } } } } };
  const attacks = getAttacks(actor);
  assert.deepEqual(attacks.map(attack => [attack.id, attack.label, attack.level]), [
    ["melee.00000", "Broadsword (Swing)", 14], ["melee.00000.contains.00001", "Broadsword (Thrust)", 13]
  ]);
});

test("draft movement is independent of the currently applied maneuver cap", () => {
  const actor = { system: { currentmove: 1, basicmove: { value: 6 }, moveoverride: { maneuver: "step" },
    conditions: { reeling: true }, encumbrance: { "00000": { move: 6 }, "00001": { level: 1, current: true } } },
  _getStep: () => 1, _getMoveAdjustedForPosture: move => ({ move }) };
  const movement = (basic, level, conditions) => {
    assert.deepEqual([basic, level, conditions.reeling], [6, 1, true]);
    return 2;
  };
  assert.equal(getMoveAllowance(actor, "attack", movement), 1);
  assert.equal(getMoveAllowance(actor, "move_and_attack", movement), 2);
  assert.equal(getMoveAllowance(actor, "move_and_attack"), null);
});

test("Do Nothing can show zero on the sheet while the draft allows a Step or full Move", () => {
  const actor = {
    system: { currentmove: 0, basicmove: { value: 7 }, moveoverride: { maneuver: "none" },
      conditions: { maneuver: "do_nothing" }, encumbrance: { "00000": { move: 7, currentmove: 0, current: true } } },
    _getStep: () => 1,
    _getMoveAdjustedForPosture: move => ({ move })
  };
  const priorSystem = structuredClone(actor.system);
  const unencumberedMove = (base, level) => {
    assert.equal(level, 0);
    return base;
  };
  assert.equal(getMoveAllowance(actor, "attack", unencumberedMove), 1);
  assert.equal(getMoveAllowance(actor, "move_and_attack", unencumberedMove), 7);
  assert.deepEqual(actor.system, priorSystem);
});

test("the active Move mode can supply the base and posture limits the result once", () => {
  const actor = {
    system: { currentmove: 0, basicmove: { value: 5 }, moveoverride: { maneuver: "none", posture: "half" },
      encumbrance: { "00001": { level: 1, current: true } } },
    getCurrentMoveMode: () => ({ basic: 10 }),
    _getMoveAdjustedForPosture: move => ({ move: Math.floor(move / 2) })
  };
  const movement = (base, level) => {
    assert.equal(base, 10);
    assert.equal(level, 1);
    return 8;
  };
  assert.equal(getMoveAllowance(actor, "move_and_attack", movement), 4);
  assert.equal(getMoveAllowance(actor, "attack", movement), 1);
  assert.equal(getMoveAllowance(actor, "move_and_attack"), null);
});

function token(id, x, overrides = {}) {
  return { id, name: id, visible: true, isOwner: true, actor: { isOwner: true },
    document: { getCenterPoint: () => ({ x, y: 0 }), elevation: 0, texture: {}, ...overrides } };
}

test("token selection follows control, falls back to a sole combatant, and gates Use plan", () => {
  const first = { token: token("first", 0) };
  const second = { token: token("second", 1) };
  assert.equal(actingCombatant([first]), first);
  assert.equal(actingCombatant([first, second]), null);
  first.token.controlled = second.token.controlled = true;
  assert.equal(actingCombatant([first, second], "second"), second);
  const combat = { active: true, started: true, combatant: { id: "current" } };
  first.token.setManeuver = () => {};
  assert.equal(canUsePlan(combat, { id: "next" }, first.token, true), false);
  assert.equal(canUsePlan(combat, { id: "current" }, first.token, false), false);
  assert.equal(canUsePlan(combat, { id: "current" }, first.token, true), true);
});

test("target rows are nearest first and omit tokens hidden from the player", () => {
  const actor = token("actor", 0);
  const near = token("near", 2, { disposition: -1 });
  const far = token("far", 5, { disposition: 1 });
  const hidden = token("hidden", 1, { hidden: true });
  const unseen = { ...token("unseen", 1), visible: false };
  const grid = { isGridless: true, measurePath: ([start, end]) => ({ distance: Math.abs(end.x - start.x) }) };
  const rows = sceneTargetRows([far, actor, hidden, unseen, near], actor, grid, "yd", false,
    new Map([[-1, "hostile"], [1, "friendly"]]));
  assert.deepEqual(rows.map(row => [row.id, row.filter, row.distanceText]), [["near", "hostile", "2 yd"], ["far", "friendly", "5 yd"]]);
  const withSelf = sceneTargetRows([far, actor, hidden, unseen, near], actor, grid, "yd", false,
    new Map([[-1, "hostile"], [1, "friendly"]]), { includeSelf: true });
  assert.deepEqual(withSelf.map(row => [row.id, row.filter, row.distanceText]),
    [["actor", "friendly", "0 yd"], ["near", "hostile", "2 yd"], ["far", "friendly", "5 yd"]]);
  assert.equal(defaultTargetFilter("close-in-and-attack"), "hostile");
  assert.equal(defaultTargetFilter("heal"), "friendly");
});

test("drafts restore independently and continue in memory if storage is unavailable", () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const drafts = new Drafts();
  drafts.update("first", { targetId: "guard", maneuver: "move_and_attack" });
  assert.equal(drafts.get("second").targetId, "");
  assert.equal(drafts.status("second"), "New draft");
  assert.equal(drafts.status("first"), "Draft saved locally");
  assert.equal(new Drafts().get("first").targetId, "guard");
  localStorage.setItem = () => { throw new Error("storage blocked"); };
  drafts.update("first", { targetId: "brigand" });
  assert.equal(drafts.get("first").targetId, "brigand");
  assert.equal(drafts.status("first"), "Draft saved for this session");
  delete globalThis.localStorage;
});

test("a pin keeps its attack, location, maneuver and option across draft edits and reload", () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  try {
    values.set("legacy", JSON.stringify({ attackId: "melee.00000", damageThreshold: 3 }));
    values.set("legacy-defense", JSON.stringify({ defenseScore: 0 }));
    const drafts = new Drafts();
    assert.equal(drafts.get("legacy").pinned, null);
    assert.deepEqual(drafts.get("legacy").attackChoices, readAttackChoices());
    assert.equal(drafts.get("legacy-defense").defenseType, "manual");
    values.set("old-rapid", JSON.stringify({ attackOption: "telegraphic", pinned: {
      attackId: "melee.00000", locationId: "Torso", maneuver: "attack", attackOption: "rapid"
    } }));
    const migrated = drafts.get("old-rapid");
    assert.deepEqual(migrated.attackChoices.options, ["telegraphic"]);
    assert.deepEqual(migrated.pinned.attackChoices, readAttackChoices(null, "rapid"));
    const pin = { attackId: "melee.00000", locationId: "Torso", maneuver: "attack",
      attackChoices: readAttackChoices({ options: ["rapid", "mighty"], rapidCount: 4, mastery: "half" }) };
    drafts.update("legacy", { pinned: pin });
    drafts.update("legacy", { attackId: "melee.00001", locationId: "Face", attackChoices: readAttackChoices(null, "telegraphic"),
      defenseScore: 0, defenseType: "manual" });
    const reloaded = new Drafts();
    assert.deepEqual(reloaded.get("legacy").pinned, pin);
    assert.deepEqual(reloaded.get("legacy").attackChoices.options, ["telegraphic"]);
    assert.equal(reloaded.get("legacy").defenseScore, 0);
    assert.equal(reloaded.get("legacy").defenseType, "manual");
    assert.equal(Object.hasOwn(reloaded.get("legacy"), "damageThreshold"), false);
    assert.equal(reloaded.get("another combatant").pinned, null);
    assert.equal(reloaded.get("another combatant").defenseType, "none");
    reloaded.update("legacy", { defenseType: "block" });
    assert.equal(new Drafts().get("legacy").defenseType, "block");
  } finally {
    delete globalThis.localStorage;
  }
});

test("a one-yard step toward a guard two yards away previews an endpoint in reach", () => {
  const actor = token("actor", -0.002);
  const guard = token("guard", 2.002);
  const grid = { measurePath: ([start, end]) => ({ distance: Math.abs(end.x - start.x) }),
    getOffset: ({ x, y }) => ({ x: Math.round(x), y: Math.round(y) }),
    getDirectPath: () => [0, 1, 2], getCenterPoint: x => ({ x, y: 0 }) };
  const weapon = weaponRange({ kind: "melee", reach: "1" });
  const args = { grid, token: actor, target: guard, allowance: 1, weapon, toYards: units => units };
  const route = approach(args);
  assert.deepEqual(route, { path: [{ x: -0.002, y: 0 }, { x: 1, y: 0 }], remaining: 1, moved: 1 });
  assert.equal(weapon.contains(route.remaining), true);
  actor.checkCollision = () => true;
  assert.equal(approach(args), null);
});

test("closed picker measures secondary targets once per selection and rechecks movement", () => {
  const actor = token("actor", 0);
  const other = token("other", 4);
  let calls = 0;
  const grid = { isGridless: true, measurePath: ([, end]) => { calls++; return { distance: end.x }; } };
  const read = () => sceneTargetRows([other], actor, grid, "yd", false, new Map(), { list: false })[0];
  const row = read();
  assert.equal(calls, 0);
  assert.equal(row.distance, 4);
  assert.equal(row.distanceText, "4 yd");
  assert.equal(calls, 1);
  other.document.getCenterPoint = () => ({ x: 6, y: 0 });
  assert.equal(read().distance, 6);
  assert.equal(calls, 2);
});
