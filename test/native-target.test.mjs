import test from "node:test";
import assert from "node:assert/strict";
import { NativeTarget, releasePlannerFocus } from "../scripts/native-target.mjs";

function setup() {
  const a = { id: "a" }, b = { id: "b" };
  const user = { id: "local", targets: new Set([a]) };
  const model = { pickerKey: "pc", targets: [{ token: a }, { token: b }],
    draft: { maneuver: "attack", targetId: "", spellTargetId: "", queue: [{ targetId: "a" }] } };
  const link = new NativeTarget();
  const changes = [];
  const apply = id => {
    changes.push(id);
    model.draft[model.pickSpellTarget ? "spellTargetId" : "targetId"] = id;
  };
  const change = (token, targeted, source = user, read = () => model) =>
    link.changed(source, user, token, targeted, read, apply);
  const open = () => link.sync(user, model, apply, { initial: true });
  return { a, b, user, model, link, changes, change, open };
}

test("opening fills only an empty draft and replacement never clears it mid-switch", async () => {
  const { a, b, user, model, changes, change, open } = setup();
  open();
  user.targets.clear();
  change(a, false);
  user.targets.add(b);
  change(b, true);
  await Promise.resolve();
  assert.deepEqual(changes, ["a", "b"]);
  assert.deepEqual(model.draft.queue, [{ targetId: "a" }]);
  user.targets.clear();
  change(b, false);
  await Promise.resolve();
  assert.deepEqual(changes, ["a", "b", ""]);
  model.draft.targetId = "b";
  user.targets.add(a);
  open();
  assert.equal(model.draft.targetId, "b");
});

test("manual picks detach and spell selection leaves the attack alone", async () => {
  const { a, b, user, model, link, changes, change, open } = setup();
  open();
  link.reset();
  user.targets.clear();
  change(a, false);
  await Promise.resolve();
  model.pickSpellTarget = true;
  model.pickerKey = "pc:spell";
  user.targets.add(b);
  change(b, true);
  await Promise.resolve();
  assert.deepEqual(changes, ["a", "b"]);
  assert.equal(model.draft.targetId, "a");
  assert.equal(model.draft.spellTargetId, "b");
});

test("ignore remote, ambiguous, unavailable, stale and locked selections", async () => {
  const { a, b, user, model, changes, change, open } = setup();
  change(a, true, { id: "remote" });
  await Promise.resolve();
  user.targets.add(b);
  open();
  user.targets = new Set([{ id: "a" }]);
  open();
  user.targets = new Set([a]);
  change(a, true);
  model.pickerKey = "other";
  await Promise.resolve();
  change(a, true, user, () => null);
  await Promise.resolve();
  model.draft.maneuver = "do_nothing";
  open();
  assert.deepEqual(changes, []);
});

test("returning to the map releases only planner controls", () => {
  let blurred = 0;
  const activeElement = { matches: selector => selector.includes("select"), blur: () => blurred++ };
  const element = { ownerDocument: { activeElement }, contains: () => false };
  releasePlannerFocus(element);
  assert.equal(blurred, 0);
  element.contains = () => true;
  releasePlannerFocus(element);
  assert.equal(blurred, 1);
});
