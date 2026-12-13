import assert from "node:assert/strict";
import test from "node:test";
import { installManeuverTracking, isActiveDefense, maneuverProgress, rollConcentrationCheck } from "../scripts/maneuver-effects.mjs";

test("active defenses use native action types and sheet roll formulas", () => {
  assert.equal(isActiveDefense({ type: "attribute", attrkey: "DODGE" }), true);
  assert.equal(isActiveDefense({ type: "attribute", path: "equippedblock" }), true);
  assert.equal(isActiveDefense({ type: "weapon-parry" }), true);
  assert.equal(isActiveDefense(null, "Parry/[@Mage@Parry]"), true);
  assert.equal(isActiveDefense(undefined, '[@Mage@P:"Broadsword (Swing)"]'), true);
  assert.equal(isActiveDefense(undefined, '[@Mage@B:"Shield"]'), true);
  assert.equal(isActiveDefense(undefined, '[@Mage@M:"Broadsword (Swing)"]'), false);
  assert.equal(isActiveDefense({ type: "skill-spell", name: "Block" }, "[@Mage@Block]"), false);
  assert.equal(isActiveDefense({ type: "attribute", attrkey: "WILL" }, "[@Mage@Will]"), false);
  assert.equal(isActiveDefense(null, '[@Mage@Sp:"Block"]'), false);
});

test("defense spoils Aim, preserves Evaluate, and only a failed Will−3 roll breaks Concentrate", async t => {
  const { game, GURPS, foundry } = globalThis;
  t.after(() => Object.assign(globalThis, { game, GURPS, foundry }));
  const flags = { gurps: { tokenActions: { concentrateTurns: 2, evaluateTurns: 1 } }, "gurps-combat-oracle": {} };
  const document = {
    getFlag: (scope, key) => flags[scope][key],
    async setFlag(scope, key, value) { flags[scope][key] = value; },
    async unsetFlag(scope, key) { delete flags[scope][key]; },
    async update(change) {
      for (const [path, value] of Object.entries(change)) {
        const parts = path.split(".").slice(1);
        const field = parts.pop();
        const parent = parts.reduce((entry, key) => entry[key], flags);
        if (field.startsWith("-=")) delete parent[field.slice(2)];
        else parent[field] = value;
      }
    }
  };
  const actor = { isOwner: true, system: { conditions: { maneuver: "concentrate" } } };
  const token = { document, actor, isOwner: true };
  const combat = { id: "encounter", started: true, round: 3, turn: 1, turns: [{ token: document }, { token: {} }] };
  globalThis.game = { combats: { active: combat }, settings: { get: () => true } };
  globalThis.foundry = { utils: { randomID: () => "will-check" } };
  const snapshots = [];
  class Actions {
    actor = actor;
    token = token;
    concentrateTurns = 2;
    evaluateTurns = 1;
    totalParries = 0;
    lastManeuvers = { 3: { maneuver: "concentrate" } };
    currentAim = { bow: { name: "Bow", acc: 2, aimBonus: 3, startAt: 1, targetToken: "opponent" } };
    async consumeAction(action) {
      if (action.type === "weapon-parry") this.totalParries++;
    }
    async addModifiers() {
      snapshots.push([this.concentrateTurns, this.evaluateTurns, this.currentAim.bow.aimBonus, this.totalParries]);
    }
    async newTurn(round) {
      this.lastManeuvers[round] = { maneuver: "concentrate" };
      this.concentrateTurns++;
      this.currentAim.bow.aimBonus++;
      await this.addModifiers();
    }
  }
  installManeuverTracking(Actions);
  const actions = new Actions();
  let result = null;
  globalThis.GURPS = {
    parselink(formula) {
      assert.equal(formula, "Will-3");
      return { action: { type: "attribute", attrkey: "WILL" } };
    },
    async performAction(action, rollingActor) {
      assert.equal(rollingActor, actor);
      if (result !== null) await actions.consumeAction(action);
      return result ?? false;
    }
  };
  await actions.consumeAction({ type: "attack" });
  assert.equal(actions.concentrateTurns, 2);
  await actions.consumeAction({ type: "weapon-parry" });
  assert.deepEqual(snapshots.at(-1), [2, 1, 0, 1]);
  assert.deepEqual(flags.gurps.tokenActions.currentAim.bow,
    { name: "Bow", acc: 2, aimBonus: 0, startAt: null, targetToken: null });
  assert.equal(actor.system.conditions.maneuver, "concentrate");
  assert.equal(maneuverProgress(combat, token, "concentrate").pending, true);
  assert.equal(maneuverProgress(combat, token, "concentrate").aimLost, true);
  await rollConcentrationCheck(combat, token);
  assert.equal(maneuverProgress(combat, token, "concentrate").pending, true, "Canceling keeps the check pending");
  result = true;
  await rollConcentrationCheck(combat, token);
  assert.equal(maneuverProgress(combat, token, "concentrate").pending, false);
  assert.equal(flags.gurps.tokenActions.concentrateTurns, 2);
  await actions.consumeAction({ type: "weapon-block" });
  result = false;
  await rollConcentrationCheck(combat, token);
  assert.equal(maneuverProgress(combat, token, "concentrate").concentrationLost, true);
  assert.equal(flags.gurps.tokenActions.concentrateTurns, 0);
  assert.equal(flags.gurps.tokenActions.evaluateTurns, 1);
  combat.round = 5;
  combat.turn = 0;
  await actions.newTurn(5);
  assert.deepEqual(snapshots.at(-1), [0, 1, 0, 1]);
  assert.equal(maneuverProgress(combat, token, "concentrate").concentrationLost, false);
  combat.round = 6;
  await actions.newTurn(6);
  assert.deepEqual(snapshots.at(-1), [1, 1, 1, 1]);
  actor.system.conditions.maneuver = "evaluate";
  await actions.consumeAction({ type: "attribute", attrkey: "DODGE" });
  assert.equal(maneuverProgress(combat, token, "evaluate").pending, false);
  assert.equal(flags.gurps.tokenActions.evaluateTurns, 1);
});
