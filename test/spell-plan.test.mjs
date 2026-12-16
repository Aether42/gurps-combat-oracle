import assert from "node:assert/strict";
import test from "node:test";
import { getSpells } from "../scripts/gurps.mjs";
import { GRL_ID, findRuleReferences, grlEnabled, lookupRuleTerms, pdfReference } from "../scripts/rules-lookup.mjs";
import { Drafts } from "../scripts/state.mjs";
import { activeSpells, castingPlan, readCasting, spellKey } from "../scripts/spellcasting.mjs";

test("saved casting restores valid overrides and timers, rejects corrupt rows and ticks on caster initiative", () => {
  const spell = { id: "ward", label: "Ward", level: 20, casttime: "1 min", duration: "1 hour", cost: "3 FP", maintain: "2" };
  const key = spellKey(spell);
  const row = { id: "first", label: "Ward", duration: 3, due: 5, maintain: 0 };
  const casting = readCasting(JSON.parse(JSON.stringify({
    active: [row, row, { ...row, id: "bad", maintain: -1 }],
    overrides: { [key]: { turns: -3, cost: "3", modifier: -1, penalty: 0 } },
    progress: { key: "prior", round: 3, count: 2 }
  })));
  assert.equal(casting.active.length, 1);
  assert.equal(casting.progress.count, 2);
  assert.deepEqual(casting.overrides[key], { modifier: -1, penalty: 0 });
  const combatant = {};
  const model = { combatant, combat: { turns: [{}, combatant], round: 5, turn: 0 }, draft: { casting },
    token: { actor: { system: { FP: { value: 4 } } }, document: { getFlag() {} } } };
  const plan = castingPlan(model, spell, false);
  assert.deepEqual([plan.turns, plan.duration, plan.cost, plan.maintain, plan.skill], [60, 3600, 1, 0, 19]);
  assert.equal(activeSpells(model)[0].left, 1);
  model.combat.turn++;
  assert.equal(activeSpells(model)[0].dueNow, true);
  model.combat.round++;
  assert.equal(activeSpells(model)[0].expired, true);
});

test("the spell picker reads prepared sheet fields and includes spells in collapsed containers", () => {
  const actor = { system: { spells: {
    "00000": { name: "Healing", collapsed: {
      "00000": { uuid: "spell-minor", name: "Field Remedy", originalName: "Minor Healing", level: 15, import: 13,
        cost: "1–3", maintain: 0, duration: "Instant", casttime: "1 second", class: "Regular", college: "Healing",
        resist: "HT", notes: "First line\nSecond line", pageref: "M91" }
    } },
    "00001": { name: "Apportation", import: "12" }
  } } };
  const [apportation, healing] = getSpells(actor);
  assert.deepEqual([apportation.label, apportation.id, healing.label, healing.id],
    ["Apportation", "spells.00001", "Field Remedy", "spell-minor"]);
  assert.deepEqual(Object.fromEntries(healing.details.map(({ label, value }) => [label, value])), {
    "Spell skill": 15, "Casting time": "1 second", Duration: "Instant", "Casting cost": "1–3",
    "Maintenance cost": "0", Class: "Regular", College: "Healing", Resistance: "HT"
  });
  assert.equal(healing.originalName, "Minor Healing");
  assert.equal(healing.healing, true);
  assert.equal(apportation.healing, false);
  assert.equal(healing.notes, "First line\nSecond line");
  assert.equal(healing.pageReference, "M91");
});

test("healing targeting recognizes imported college and original names", () => {
  const actor = { system: { spells: {
    "00000": { name: "Restore", originalName: "Great Healing", level: 15 },
    "00001": { name: "Relieve Pain", college: "Body Control; Healing College", level: 14 },
    "00002": { name: "Steal Vitality", college: "Healing", level: 13 }
  } } };
  assert.deepEqual(Object.fromEntries(getSpells(actor).map(spell => [spell.label, spell.healing])), {
    "Relieve Pain": true, Restore: true, "Steal Vitality": false
  });
});

test("GRL lookup matches spell names with college suffixes and honors the world filter", () => {
  const rows = [
    { Rule: "Minor Healing Potion", Category: ["Spells", "Gear"], Book: "Gear", Page: 12, Link: "G12" },
    { Rule: "Minor Healing, Healing College", Category: "Spells; Magic", Book: "Magic", Page: "91", Link: "M91" },
    { Rule: "Minor Healing, Healing College", Category: ["DFRPG", "Spells"], Book: "DFRPG: Spells", Page: 37, Link: "DFS37" },
    { Rule: "Minor Healing, Healing College", Category: ["Spells"], Book: "Magic", Page: 91, Link: "M91" },
    { Rule: "Field Remedy", Category: ["Spells"], Book: "Other", Page: 30, Link: "O30" }
  ];
  assert.deepEqual(findRuleReferences(rows, ["Minor Healing", "Field Remedy"], "spell", "both"), [
    { book: "Magic", page: "91", link: "M91" },
    { book: "DFRPG: Spells", page: "37", link: "DFS37" }
  ]);
  assert.deepEqual(findRuleReferences(rows, ["Minor Healing"], "spell", "no").map(entry => entry.link), ["M91"]);
  assert.deepEqual(findRuleReferences(rows, ["Minor Healing"], "spell", "only").map(entry => entry.link), ["DFS37"]);
  assert.deepEqual(findRuleReferences(rows, ["Healing"], "spell", "both"), []);
});

test("GRL preserves book and page when a link is unusable and distinguishes combat options", () => {
  const rows = [
    { Rule: "Move and Attack Maneuver", Category: ["Combat"], Book: "Basic", Page: 365, Link: "B365" },
    { Rule: "Rapid Strike (Martial Arts)", Category: ["Combat"], Book: "Martial Arts", Page: 127, Link: "MA127" },
    { Rule: "Rapid Strike with Thrown Weapons", Category: ["Combat"], Book: "Martial Arts", Page: 120, Link: "MA120" },
    { Rule: "Rapid Strike", Category: ["Combat"], Book: "Another Book", Page: "A-10", Link: "[/r 3d6]" }
  ];
  assert.deepEqual(findRuleReferences(rows, ["Move and Attack"], "maneuver", "both").map(entry => entry.link), ["B365"]);
  assert.deepEqual(findRuleReferences(rows, ["Rapid Strike"], "option", "both"), [
    { book: "Martial Arts", page: "127", link: "MA127" }, { book: "Another Book", page: "A-10", link: "" }
  ]);
  assert.equal(pdfReference(" DFRPG:A-12 "), "DFRPG:A-12");
  assert.equal(pdfReference("https://example.com/M91"), "");
  assert.equal(pdfReference("M91, [/r 3d6]"), "");
});

test("GRL remains optional and a spell selection persists per combatant", async t => {
  const storage = new Map();
  const { game, localStorage } = globalThis;
  const mockGame = { modules: new Map(), settings: { get: () => false } };
  globalThis.game = mockGame;
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)
  };
  t.after(() => Object.assign(globalThis, { game, localStorage }));
  const terms = [{ names: ["Minor Healing"], kind: "spell" }];
  assert.deepEqual(await lookupRuleTerms(terms), []);
  mockGame.modules.set(GRL_ID, { active: true });
  assert.deepEqual(await lookupRuleTerms(terms), []);
  mockGame.settings.get = () => true;
  assert.equal(grlEnabled(), true);
  const drafts = new Drafts();
  drafts.update("mage", { spellId: "spell-minor", maneuver: "concentrate", spellTargetId: "ally", targetId: "enemy",
    spellFilter: "neutral", filter: "hostile" });
  assert.equal(new Drafts().get("mage").spellId, "spell-minor");
  assert.equal(new Drafts().get("mage").maneuver, "concentrate");
  assert.equal(new Drafts().get("guard").spellId, "");
  assert.equal(new Drafts().get("mage").spellTargetId, "ally");
  assert.equal(new Drafts().get("mage").spellFilter, "neutral");
  assert.equal(new Drafts().get("mage").targetId, "enemy");
  assert.equal(new Drafts().get("mage").filter, "hostile");
  assert.equal(new Drafts().get("guard").spellTargetId, "");
});
