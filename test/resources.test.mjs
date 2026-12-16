import assert from "node:assert/strict";
import test from "node:test";
import { expenditure, inventory, resourceKey, settle, undoExpenditure } from "../scripts/resources.mjs";
import { newDraft, Drafts } from "../scripts/state.mjs";
import { queueModel, readQueue } from "../scripts/action-queue.mjs";

function fixture() {
  const stack = { name: "Supply", uuid: "original", count: 6 };
  const actor = {
    isOwner: true, system: { FP: { value: 5 }, equipment: { carried: { a: { collapsed: { b: stack } } } } },
    update(data) { this.system.FP.value = data["system.FP.value"]; },
    updateEqtCount(path, value) {
      assert.equal(path, "system.equipment.carried.a.collapsed.b");
      stack.count = value;
    }
  };
  const attack = { kind: "ranged", id: "ranged.b", label: "Test", rof: "5" };
  const model = { token: { actor }, draft: newDraft(), targets: [], turn: "1" };
  const id = inventory(actor)[0].id;
  model.draft.ammoLinks[resourceKey(attack)] = id;
  return { actor, stack, attack, model, id, plan: () => expenditure(model, attack, { fpCost: 1, shots: 3 }) };
}

test("variable counts always prompt, repeated submission is ignored, and undo restores both balances", async () => {
  const { actor, stack, plan } = fixture();
  const bill = plan();
  let prompts = 0;
  const approve = async () => { prompts++; return true; };
  const [first, second] = await Promise.all([settle(actor, bill, "auto", approve), settle(actor, bill, "auto", approve)]);
  assert.equal(prompts, 1);
  assert.equal(second.changes.length, 0);
  assert.deepEqual([actor.system.FP.value, stack.count], [4, 3]);
  assert.ok(await undoExpenditure(actor, first));
  assert.deepEqual([actor.system.FP.value, stack.count], [5, 6]);
  assert.equal(await undoExpenditure(actor, first), false);
});

test("a replaced stack stays untouched even with an identical name, count and path", async () => {
  const { actor, stack, plan } = fixture();
  const bill = plan();
  stack.uuid = "replacement";
  assert.match(plan().warning, /stack changed/);
  const receipt = await settle(actor, bill, "confirm", () => true);
  assert.deepEqual(receipt.changes.map(item => item.id), ["fp"]);
  assert.equal(stack.count, 6);
  assert.equal(receipt.notes.length, 1);
});

test("loss of permissions or a canceled inventory update leaves no false receipt", async () => {
  const { actor, stack, plan } = fixture();
  const none = await settle(actor, plan(), "confirm", () => { actor.isOwner = false; return true; });
  assert.equal(none.changes.length, 0);
  actor.isOwner = true;
  actor.updateEqtCount = () => false;
  const partial = await settle(actor, plan(), "auto", () => true);
  assert.equal(stack.count, 6);
  assert.equal(partial.changes.length, 1);
  assert.equal(partial.notes.length, 1);
  assert.ok(await undoExpenditure(actor, partial));
  assert.equal(actor.system.FP.value, 5);
});

test("equipment state persists and queued inventory links are independent of later draft edits", t => {
  const { model, attack, id } = fixture();
  const key = resourceKey(attack);
  model.draft.readiness[key] = "spent";
  model.draft.queue = readQueue([{ kind: "attack", label: attack.label, base: attack.id, targetId: "target",
    condition: "always", maneuver: "attack", ammo: id, locationId: "Torso" }]);
  model.draft.ammoLinks[key] = "";
  globalThis.localStorage = { getItem: () => JSON.stringify(model.draft) };
  t.after(() => delete globalThis.localStorage);
  model.draft = new Drafts().get("test");
  assert.equal(model.draft.readiness[key], "spent");
  assert.equal(expenditure(model, attack, {}).link, "");
  assert.equal(expenditure(queueModel(model, model.draft.queue[0]), attack, {}).link, id);
});

test("losing the turn between resource writes leaves an accurate receipt and stops further spending", async () => {
  const { actor, stack, plan } = fixture();
  const bill = plan();
  const receipt = await settle(actor, bill, "confirm", async () => true, () => actor.system.FP.value === 5);
  assert.equal(actor.system.FP.value, 4);
  assert.equal(stack.count, 6);
  assert.equal(receipt.changes.length, 1);
  assert.equal(receipt.notes.length, 1);
  assert.equal((await settle(actor, bill, "auto", async () => true)).changes.length, 0);
  assert.equal(await undoExpenditure(actor, receipt, () => false), false);
  assert.equal(actor.system.FP.value, 4);
  assert.ok(await undoExpenditure(actor, receipt));
  assert.equal(actor.system.FP.value, 5);
});
