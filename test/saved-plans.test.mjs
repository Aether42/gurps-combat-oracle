import test from "node:test";
import assert from "node:assert/strict";
import { capturePlan, restorePlan, presetDefaults, libraryKey, PlanLibrary } from "../scripts/saved-plans.mjs";
import { newDraft } from "../scripts/state.mjs";
import { getAttacks } from "../scripts/gurps.mjs";
import { resourceKey } from "../scripts/resources.mjs";

function fixture() {
  const actor = { id: "actor", system: { ranged: { a: { name: "Bow", level: 13 } } } };
  const attack = getAttacks(actor)[0];
  const token = { actor, document: { x: 1, y: 2, elevation: 0, parent: { id: "scene" } } };
  const targets = [{ id: "first" }, { id: "second" }];
  const draft = { ...newDraft(), targetId: "first", attackId: attack.id,
    attackChoices: { options: ["deceptive"], circumstances: { visibility: -3 }, situational: -2 },
    route: { origin: { x: 1, y: 2, elevation: 0, level: null }, points: [{ x: 4, y: 2 }] } };
  draft.queue = ["first", "second", "first"].map((targetId, index) => ({
    kind: "attack", maneuver: "attack", targetId, condition: ["always", "success", "pause"][index],
    label: attack.label, base: attack.id, locationId: "Torso", attackChoices: draft.attackChoices,
    ammo: "stale ammo", result: "old result"
  }));
  return { draft, targets, token, combat: { id: "encounter" }, combatant: { id: "pc" }, attack };
}

test("favorites follow the actor across encounters and isolate worlds and players", () => {
  globalThis.game = { user: { id: "user" }, world: { id: "world" } };
  const model = fixture();
  const key = libraryKey(model);
  model.combat.id = "other";
  model.combatant.id = "other";
  assert.equal(libraryKey(model), key);
  game.world.id = "elsewhere";
  assert.notEqual(libraryKey(model), key);
  game.world.id = "world";
  game.user.id = "second";
  assert.notEqual(libraryKey(model), key);
  game.user.id = "user";
  model.token.actor.id = "another";
  assert.notEqual(libraryKey(model), key);
});

test("saved sequences preserve target groups and conditions, using only live resources and fresh preparation", () => {
  const w = fixture();
  const key = resourceKey(w.attack);
  w.draft.preparations[key] = { draw: { enabled: true, modifier: -1, done: true, failed: true } };
  w.draft.effortTurns.mighty = "spent";
  w.draft.armedWait = { id: "armed" };
  const plan = capturePlan(w, { attack: w.attack, prep: { bow: w.attack } });
  assert.doesNotMatch(JSON.stringify(plan), /stale ammo|old result|spent|armed|done|failed/);
  w.draft.ammoLinks[key] = "fresh ammo";
  w.draft.attackChoices.options.length = 0;
  const { patch } = restorePlan(w, plan);
  assert.deepEqual(patch.attackChoices.options, ["deceptive"]);
  assert.equal(patch.attackChoices.situational, 0);
  assert.deepEqual(patch.queue.map(step => step.condition), ["always", "success", "pause"]);
  assert.deepEqual(patch.queue.map(step => step.targetId), ["first", "second", "first"]);
  assert.ok(patch.queue.every(step => step.ammo === "fresh ammo"));
  assert.ok(patch.preparations[key].draw.enabled && !patch.preparations[key].draw.done);
  assert.equal(w.draft.preparations[key].draw.done, true);
  assert.equal(patch.route, null);
  for (const field of ["effortTurns", "readiness", "armedWait", "ammoLinks", "casting"]) assert.ok(!(field in patch));
});

test("missing and cross-scene targets must be replaced, even if token IDs recur", () => {
  const w = fixture();
  const plan = capturePlan(w, { attack: w.attack });
  w.targets.shift();
  assert.deepEqual(restorePlan(w, plan).missing, [{ index: 0, label: "Steps 1, 3" }]);
  assert.ok(restorePlan(w, plan, { 0: "invisible" }).missing);
  w.targets.push({ id: "another" });
  const { patch } = restorePlan(w, plan, { 0: "another" });
  assert.equal(patch.targetId, "another");
  assert.deepEqual(patch.queue.map(step => step.targetId), ["another", "second", "another"]);
  w.token.document.parent.id = "new";
  assert.equal(restorePlan(w, plan).missing.length, 2);
});

test("opt-out slots omit original targets and can use a single current target", () => {
  const w = fixture();
  const options = { ...presetDefaults, targets: false };
  const multi = capturePlan(w, { attack: w.attack }, options);
  assert.doesNotMatch(JSON.stringify(multi), /first|second/);
  assert.equal(restorePlan(w, multi).missing.length, 2);
  const simple = capturePlan(w, { attack: w.attack }, { ...options, sequence: false });
  w.draft.targetId = "second";
  assert.equal(restorePlan(w, simple).patch.targetId, "second");
  assert.deepEqual(restorePlan(w, simple).patch.queue, []);
});

test("opt-in path and modifiers respect current position and changed sheet identity", () => {
  const w = fixture();
  const plan = capturePlan(w, { attack: w.attack }, { ...presetDefaults, path: true, modifiers: true });
  const { patch } = restorePlan(w, plan);
  assert.deepEqual(patch.route, w.draft.route);
  assert.equal(patch.queue[1].attackChoices.circumstances.visibility, -3);
  w.token.document.x++;
  assert.equal(restorePlan(w, plan).patch.route, null);
  w.token.actor.system.ranged.a.name = "Renamed";
  assert.match(restorePlan(w, plan).error, /sheet/);
});

test("malformed and unavailable storage fail safely with a session fallback", () => {
  globalThis.localStorage = { getItem: () => "{", setItem() { throw Error("Full"); } };
  const library = new PlanLibrary();
  const data = library.read("private");
  assert.deepEqual(data.items, []);
  data.last = { name: "Last", id: "last", plan: { maneuver: "attack" } };
  library.write("private", data);
  assert.equal(library.read("private").last.name, "Last");
  assert.equal(library.read("private").temporary, true);
  assert.equal(library.read("other").last, null);
});
