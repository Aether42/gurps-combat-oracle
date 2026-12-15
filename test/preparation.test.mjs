import assert from "node:assert/strict";
import test from "node:test";
import { isBow, preparation, updatePreparation } from "../scripts/preparation.mjs";
import { Drafts, newDraft } from "../scripts/state.mjs";
import { getAttacks } from "../scripts/gurps.mjs";

function sheet() {
  return { system: {
    ranged: { a: { name: "Named item", originalName: "Longbow" }, b: { name: "Short Bow" } },
    skills: { folder: { contains: { a: { name: "Draw", originalName: "Fast-Draw (Arrow)", level: 14 },
      b: { name: "Bow", level: 12 } } } }
  } };
}

test("recognition uses original sheet names and leaves ambiguous checks to the player", () => {
  const actor = sheet();
  const [bow] = getAttacks(actor);
  assert.equal(isBow({ name: "Crossbow", kind: "ranged" }), false);
  assert.equal(isBow({ name: "Bow", kind: "melee" }), false);
  const plan = preparation(actor, newDraft(), bow);
  assert.equal(plan.enabled, false);
  assert.equal(plan.steps[0].skill.label, "Draw");
  assert.equal(plan.steps[1].skill, null);
  actor.system.skills.second = { name: "Fast-Draw (Arrow)", level: 10 };
  assert.equal(preparation(actor, newDraft(), bow).steps[0].skill, null);
});

test("progress survives reload, remains separate per bow and combatant, and edits reset later steps", t => {
  const storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  t.after(() => delete globalThis.localStorage);
  const actor = sheet();
  const [a, b] = getAttacks(actor);
  const drafts = new Drafts();
  const draft = drafts.get("first");
  const plan = () => preparation(actor, draft, a);
  for (const id of ["draw", "quick"]) {
    drafts.update("first", updatePreparation(draft, plan(), id, { enabled: true, done: true }));
  }
  const restored = new Drafts().get("first");
  assert.equal(preparation(actor, restored, a).completed, 2);
  assert.equal(preparation(actor, restored, b).completed, 0);
  assert.equal(preparation(actor, drafts.get("second"), a).enabled, false);
  drafts.update("first", updatePreparation(draft, plan(), "draw", { modifier: -1 }));
  assert.equal(plan().completed, 0);
  assert.equal(plan().total, 2);
  assert.equal(plan().next.level, 13);
});
