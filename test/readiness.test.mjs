import assert from "node:assert/strict";
import test from "node:test";
import { advanceTurn, canAdvanceTurn, isReady, setReadiness } from "../scripts/readiness.mjs";
import { MODULE_ID } from "../scripts/state.mjs";

test("End turn requires Foundry turn update permission", () => {
  const owner = {};
  const combat = {
    round: 2, turn: 0, nextTurn() {},
    canUserModify(user, action, changes) {
      assert.equal(action, "update");
      assert.deepEqual(changes, { round: 2, turn: 0 });
      return user === owner;
    }
  };
  assert.equal(canAdvanceTurn(combat, {}), false);
  assert.equal(canAdvanceTurn(combat, owner), true);
  delete combat.nextTurn;
  assert.equal(canAdvanceTurn(combat, owner), false);
});

test("End turn delegates once to Foundry, including a new round at the same index", async () => {
  let calls = 0;
  const combat = {
    round: 1, turn: 0,
    async nextTurn() {
      await Promise.resolve();
      if (++calls === 1) this.turn++;
      else this.round++;
    }
  };
  await advanceTurn(combat);
  assert.deepEqual([calls, combat.round, combat.turn], [1, 1, 1]);
  await advanceTurn(combat);
  assert.deepEqual([calls, combat.round, combat.turn], [2, 2, 1]);
});

test("a canceled or rejected turn advance reports failure", async () => {
  const combat = { round: 1, turn: 0, async nextTurn() {} };
  await assert.rejects(advanceTurn(combat), /did not advance/);
  combat.nextTurn = async () => { throw new Error("Permission denied"); };
  await assert.rejects(advanceTurn(combat), /Permission denied/);
});

test("readiness defaults to Unready and writes only the combatant's boolean flag", async () => {
  const writes = [];
  let value;
  const combatant = {
    hasPlayerOwner: true,
    isOwner: true,
    getFlag(scope, key) {
      assert.deepEqual([scope, key], [MODULE_ID, "ready"]);
      return value;
    },
    async setFlag(scope, key, ready) {
      writes.push([scope, key, ready]);
      value = ready;
      return this;
    }
  };

  assert.equal(isReady(combatant), false);
  assert.equal(await setReadiness(combatant, { ready: true, draft: {} }), false);
  await setReadiness(combatant, true);
  assert.equal(isReady(combatant), true);
  combatant.isOwner = false;
  assert.equal(await setReadiness(combatant, false), false);
  combatant.isOwner = true;
  await setReadiness(combatant, false);
  assert.equal(isReady(combatant), false);
  combatant.hasPlayerOwner = false;
  assert.equal(await setReadiness(combatant, true), false);
  assert.deepEqual(writes, [[MODULE_ID, "ready", true], [MODULE_ID, "ready", false]]);
});
