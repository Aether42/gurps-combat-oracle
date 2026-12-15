import assert from "node:assert/strict";
import test from "node:test";
import { GRAPPLE_ACTIONS, grapplePlan, readGrappling } from "../scripts/grappling.mjs";
import { Drafts, newDraft } from "../scripts/state.mjs";
import { findRuleReferences } from "../scripts/rules-lookup.mjs";

const actor = { system: { skills: { a: { name: "Judo", level: 14 },
  folder: { contains: { b: { name: "Specialty", originalName: "Judo Throw", level: 16 } } } } } };
const draft = { ...newDraft(), grapplingEnabled: true, grappling: { action: "throw", modifier: -1 } };

test("the named technique takes priority and all three books offer relevant topics", () => {
  const basic = grapplePlan(actor, draft, "basic");
  assert.equal(basic.check.label, "Specialty");
  assert.equal(basic.level, 15);
  assert.deepEqual(basic.topics, ["Judo"]);
  assert.deepEqual(grapplePlan(actor, draft, "martialArts").topics, ["Judo", "Judo Throw Technique"]);
  for (const { id } of GRAPPLE_ACTIONS) {
    const plan = grapplePlan(actor, { ...draft, grappling: { action: id } }, "technical");
    assert.ok(plan.topics[0]);
    assert.ok(plan.topics.includes("Control Points"));
  }
});

test("GRL matches qualified skill names and edition-specific techniques", () => {
  const rows = [
    { Rule: "Judo, DX/Hard, Grappling Skill, No Default", Book: "Basic", Category: ["Skills"], Page: 203, Link: "B203" },
    { Rule: "Judo Throw Technique (Martial Arts)", Book: "Martial Arts", Category: ["Techniques"], Page: 75, Link: "MA75" }
  ];
  assert.deepEqual(findRuleReferences(rows, ["Judo"], "grapple").map(row => row.link), ["B203"]);
  assert.deepEqual(findRuleReferences(rows, ["Judo Throw Technique"], "grapple").map(row => row.link), ["MA75"]);
});

test("grappling is opt-in, per combatant and preserved on reload", t => {
  const storage = new Map();
  globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  t.after(() => delete globalThis.localStorage);
  new Drafts().update("first", draft);
  const restored = new Drafts();
  assert.equal(grapplePlan(actor, restored.get("first"), "basic").level, 15);
  assert.equal(grapplePlan(actor, restored.get("other"), "basic"), null);
  assert.deepEqual(readGrappling({ action: "missing", modifier: NaN }), readGrappling());
});
