import assert from "node:assert/strict";
import test from "node:test";
import { isReady, setReadiness } from "../scripts/readiness.mjs";
import { MODULE_ID } from "../scripts/state.mjs";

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
