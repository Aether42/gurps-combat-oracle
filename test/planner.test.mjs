import assert from "node:assert/strict";
import test from "node:test";
import { attackChance, attackRollPreview, defaultTargetFilter, getAttacks, getMoveAllowance } from "../scripts/gurps.mjs";
import { approach, sceneTargetRows, weaponRange } from "../scripts/scene.mjs";
import { Drafts, actingCombatant, canUsePlan } from "../scripts/state.mjs";

test("3d6 uses the automatic failures and standard attack minimum", () => {
  assert.equal(attackChance(2), 0);
  assert.equal(attackChance(3), 1 / 216);
  assert.equal(attackChance(9), 81 / 216);
  assert.equal(attackChance(14), 196 / 216);
  assert.equal(attackChance(30), 212 / 216);
});

test("Move and Attack caps melee skill and applies ranged Bulk without the melee cap", () => {
  const torso = { penalty: 0 };
  const torsoShot = attackRollPreview({ level: 18, kind: "ranged", bulk: -4 }, torso, "move_and_attack", -1);
  assert.equal(torsoShot.skill, 13);
  const melee = { level: 14, kind: "melee" };
  assert.equal(attackRollPreview(melee, torso, "move_and_attack", 0).skill, 9);
  assert.equal(attackRollPreview(melee, { penalty: -3 }, "move_and_attack", 0).skill, 7);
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
  assert.equal(canUsePlan(combat, { id: "next" }, first.token, second.token, true), false);
  assert.equal(canUsePlan(combat, { id: "current" }, first.token, null, true), false);
  assert.equal(canUsePlan(combat, { id: "current" }, first.token, second.token, true), true);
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
  assert.equal(defaultTargetFilter("close-in-and-attack"), "hostile");
  assert.equal(defaultTargetFilter("heal"), "friendly");
});

test("drafts restore independently and continue in memory if storage is unavailable", () => {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  const drafts = new Drafts();
  drafts.update("first", { targetId: "guard", maneuver: "move_and_attack" });
  assert.equal(drafts.get("second").targetId, "");
  assert.equal(new Drafts().get("first").targetId, "guard");
  localStorage.setItem = () => { throw new Error("storage blocked"); };
  drafts.update("first", { targetId: "brigand" });
  assert.equal(drafts.get("first").targetId, "brigand");
  assert.equal(drafts.status("first"), "Draft saved for this session");
  delete globalThis.localStorage;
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
