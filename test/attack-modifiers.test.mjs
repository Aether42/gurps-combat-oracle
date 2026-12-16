import assert from "node:assert/strict";
import test from "node:test";
import { attackModifiers, attackHandoff, performAttack } from "../scripts/attack-modifiers.mjs";
import { attackOptionEffects, attackRollPreview, readAttackChoices } from "../scripts/gurps.mjs";
import { attackDetails } from "../scripts/turn-display.mjs";

const settings = { autoAdd: true, allRolls: "all", allAttackRolls: "hit", allMeleeRolls: "melee", allRangedRolls: "ranged" };
const melee = { name: "Test", level: 16, id: "melee.a", kind: "melee" };
const ranged = { ...melee, kind: "ranged", id: "ranged.a", rof: "12", bulk: -5 };
function preview({ attack = melee, maneuver = "attack", penalty = 0, range = 0, conditions = {}, choices = {}, ...rest } = {}) {
  const actor = { system: { conditions } };
  const location = { penalty };
  const selected = readAttackChoices(choices);
  const effects = attackOptionEffects(actor, attack, maneuver, selected);
  const adjustments = attackModifiers({ actor, attack, maneuver, settings, situational: effects.situational, ...rest });
  const roll = attackRollPreview(attack, location, maneuver, range, effects, adjustments);
  if (!roll) return null;
  roll.handoff = attackHandoff(roll, location, effects);
  return { ...roll, details: attackDetails(attack, location, roll, effects, selected) };
}

test("tagged rolls preview localized shock, posture, size, Evaluate and persistent bucket rows once", () => {
  const roll = preview({
    conditions: { self: { modifiers: ["GURPS.shock #dx #hit", "-2 posture #melee", "-3 defense #dodge"] },
      usermods: ["+2 bonus #hit #maneuver @man:evaluate", "-4 old #melee #maneuver @man:move_and_attack"] },
    localize: () => "-1 shock",
    target: { system: { conditions: { target: { modifiers: ["+1 SM #hit @sizemod"] } } } },
    bucket: [{ modint: -2, desc: "darkness" }, { modint: -4, tagged: true }],
    choices: { options: ["telegraphic"], situational: -1 }, penalty: -2
  });
  assert.equal(roll.skill, 15);
  assert.equal(roll.handoff.mod, "1");
  assert.match(roll.details.breakdown, /shock −1.*size \+1/);
  assert.match(roll.details.breakdown, /bucket · darkness −2/);
  assert.match(roll.details.breakdown, /Evaluate \+2/);
});

test("Move and Attack transfers a missing modifier and cap, and defers to existing Game Aid tags", () => {
  const maneuver = "move_and_attack";
  const manual = preview({ maneuver, settings: { autoAdd: false } });
  assert.equal(manual.skill, 9);
  assert.equal(manual.handoff.mod, "-4");
  assert.match(manual.handoff.desc, /\*Max:9/);
  const tagged = preview({ maneuver, conditions: { usermods: ["-4 moving *Max:9 #melee #maneuver @man:move_and_attack"] } });
  assert.equal(tagged.skill, 9);
  assert.deepEqual(tagged.handoff, {});
  const heroic = preview({ maneuver, choices: { options: ["heroicCharge"] },
    conditions: { usermods: ["-4 moving *Max:9 #melee #maneuver @man:move_and_attack"] } });
  assert.equal(heroic.handoff.mod, "4");
  assert.equal(heroic.skill, 9);
  assert.match(heroic.details.warnings[0], /caps skill at 9/);
});

test("range, Bulk and shot-count bonuses remain with their native providers", () => {
  const input = { attack: ranged, range: -3, maneuver: "move_and_attack",
    conditions: { usermods: ["-2 moving #ranged #maneuver @man:move_and_attack"] } };
  assert.equal(preview(input).skill, 8);
  assert.deepEqual(preview(input).handoff, {});
  assert.equal(preview({ ...input, settings: { autoAdd: false } }).handoff.mod, "-8");
  const volley = preview({ attack: ranged, range: -2, choices: { options: ["rapidFire"], shots: 10 }, penalty: -1 });
  assert.equal(volley.skill, 15);
  assert.equal(volley.handoff.mod, "-1");
});

test("Aim matches the sheet entry and custom tags, unrelated modes and defenses stay out", () => {
  const conditions = { usermods: ["+3 Aim Test #hit #maneuver @system.ranged.a",
    "+5 Aim Test #hit #maneuver @system.ranged.b", "-2 rain #outdoor", "+2 block #block"] };
  const roll = preview({ attack: { ...ranged, modifierTags: "Outdoor" }, conditions });
  assert.equal(roll.skill, 17);
  assert.deepEqual(roll.handoff, {});
});

test("a live bucket adjustment changes the minimum-skill check and critical threshold", () => {
  assert.equal(preview({ choices: { options: ["deceptive"] }, bucket: [{ modint: -5 }] }), null);
  assert.ok(preview({ bucket: [{ modint: -2 }] }).criticalChance < preview().criticalChance);
  assert.equal(preview({ settings: { autoAdd: false }, bucket: [{ modint: -3, tagged: true }] }).skill, 13);
});

test("canceling twice leaves no GCO adjustment and keeps unrelated bucket changes", async () => {
  const stack = { modifierList: [{ desc: "original", modint: 1 }], removeIndex(i) { this.modifierList.splice(i, 1); } };
  const gurps = { ModifierBucket: { modifierStack: stack }, async performAction(action) {
    stack.modifierList.push({ desc: action.desc, modint: Number(action.mod) }, { desc: "player", modint: 2 });
    return false;
  } };
  for (let i = 0; i < 2; i++) assert.equal(await performAttack(gurps, preview({ penalty: -2 }).handoff), false);
  assert.deepEqual(stack.modifierList.map(row => row.desc), ["original", "player", "player"]);
});

test("a single modifier with several matching tags applies once while separate entries stack", () => {
  const roll = preview({ conditions: { usermods: ["-2 fog #hit #all #melee", "-1 rain #hit"] },
    inputs: { visibility: -2 } });
  assert.equal(roll.skill, 13);
  assert.deepEqual(roll.adjustments.skipped, ["Light / visibility"]);
  assert.deepEqual(roll.handoff, {});
  const moving = preview({ attack: ranged, maneuver: "move_and_attack",
    conditions: { usermods: ["-2 moving #hit #ranged #maneuver @man:move_and_attack"] } });
  assert.equal(moving.adjustments.nativeManeuver, -5);
  assert.deepEqual(moving.handoff, {});
});

test("sheet item tags require an exact path even when an entry shares the same prefix", () => {
  const roll = preview({ conditions: { usermods: [
    "+2 selected #melee @system.melee.a", "-3 other #melee @system.melee.aa",
    "-4 nested #hit @system.melee.a.contains.b", "-1 shared #hit"
  ] } });
  assert.equal(roll.skill, 17);
  assert.deepEqual(roll.handoff, {});
});

test("localized keys preserve circumstance identity and custom tags match just once", () => {
  const roll = preview({ conditions: { usermods: ["GURPS.modifiers.darkness #custom,#hit"] },
    localize: key => key === "GURPS.modifiers.darkness" ? "−2 obscurité" : key,
    attack: { ...melee, modifierTags: "#custom;#rain" }, inputs: { visibility: -3 } });
  assert.equal(roll.skill, 14);
  assert.deepEqual(roll.adjustments.skipped, ["Light / visibility"]);
  assert.deepEqual(roll.handoff, {});
});

test("each rapid strike forecast checks the current native provider and keeps unrelated options", () => {
  const choices = { options: ["rapid", "telegraphic"] };
  const first = preview({ choices, bucket: [{ modint: -3, desc: "Rapid Strike" }] });
  assert.equal(first.skill, 17);
  assert.equal(first.handoff.mod, "4");
  assert.deepEqual(first.adjustments.skipped, ["Rapid Strike"]);
  const second = preview({ choices });
  assert.equal(second.skill, 14);
  assert.equal(second.handoff.mod, "-2");
});

test("localized dual and off-hand adjustments suppress only their planned counterparts", () => {
  const roll = preview({ choices: { options: ["dual", "offHand"] },
    conditions: { usermods: ["-3 GURPS.dualWeaponAttack #melee", "-4 GURPS.offHand #hit"] },
    localize: () => "localisé" });
  assert.equal(roll.skill, 9);
  assert.deepEqual(roll.handoff, {});
});
