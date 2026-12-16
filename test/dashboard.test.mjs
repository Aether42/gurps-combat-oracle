import assert from "node:assert/strict";
import test from "node:test";
import { dashboardAction, dashboardData, installDashboard } from "../scripts/dashboard.mjs";
import { shareTimer, sharedTimers } from "../scripts/spellcasting.mjs";

import { defenseView, defenseViews, respondDefense, sendDefense } from "../scripts/active-defense.mjs";
import { reserve, stampTurn } from "../scripts/turn-sync.mjs";
import { currentWait } from "../scripts/wait.mjs";

function roster() {
  const scene = {};
  let sequence = 0;
  globalThis.foundry = { utils: { randomID: () => "rev" + ++sequence } };
  globalThis.canvas = { ready: true, scene };
  const people = ["Eleni", "Mara", "City Guard", "Scout", "Healer", "Archivist"];
  const turns = people.map((name, index) => {
    const flags = {};
    const actor = {
      name, uuid: "actor" + index, isOwner: true, statuses: new Set(), effects: [],
      system: { HP: { value: index === 1 ? 4 : 12, max: 12 }, FP: { value: 9, max: 12 },
        conditions: { posture: index === 1 ? "prone" : "standing", maneuver: ["attack","do_nothing","wait","move","concentrate","evaluate"][index] } },
      getFlag(scope, key) { return this.flags?.[key]; },
      async toggleStatusEffect(id, { active }) { if (active) this.statuses.add(id); else this.statuses.delete(id); },
      sheet: { render() { actor.open = true; } }
    };
    const token = { id: "t" + index, actor, name, isOwner: true, control() { this.controlled = true; },
      document: { parent: scene, getFlag() {} } };
    const doc = {
      id: "c" + index, actor, name, token: token.document, isOwner: true, initiative: 15 - index,
      hidden: index === 5, hasPlayerOwner: index < 2, flags: { "gurps-combat-oracle": flags },
      getFlag(scope, key) { return flags[key]; },
      async setFlag(scope, key, value) { flags[key] = value; return this; },
      async unsetFlag(scope, key) { delete flags[key]; return this; }
    };
    token.document.object = token;
    return doc;
  });
  const combat = { id: "enc", started: true, active: true, round: 3, turn: 0, turns, combatant: turns[0],
    combatants: { contents: turns } };
  globalThis.game = { user: { isGM: true, id: "gm" }, combats: { active: combat },
    settings: { get: (_, key) => ({ injuryMode: "assisted", grapplingRuleset: "technical" })[key] } };
  const [source, target, guard, scout, healer] = turns;
  source.setFlag("", "defenseRequest", { id: "def", round: 3, turn: 0, targetId: target.id });
  target.setFlag("", "ready", true);
  target.actor.flags = { aftermath: { hits: { a: { before: 12, after: 4, max: 12, combat: combat.id, major: true, shock: 4 } } } };
  guard.setFlag("", "waitReaction", { id: "wait", revision: "one", state: "pending", trigger: "move", round: 2, targetId: "t0" });
  scout.setFlag("", "grapple_c2", { id: "hold", version: "hold", points: 3, pin: true });
  healer.actor.effects.push({ id: "buff", name: "Blessing", duration: { rounds: 1, startRound: 3, startTurn: 0 },
    changes: [{ key: "system.conditions.usermods", value: "+1 skill" }] });
  return combat;
}

function command(combat, doc, label) {
  const row = dashboardData(combat, true).rows.find(row => row.id === doc.id);
  const item = [...row.nav, ...row.details.flatMap(detail => detail.controls)].find(item => item.label === label);
  assert.ok(item, label);
  return { combat: combat.id, id: doc.id, code: item.code };
}

test("dashboard and commands require a GM and the same active combat", async () => {
  const combat = roster();
  const source = combat.combatant;
  const data = command(combat, source, "Hit");
  assert.equal(await dashboardAction(combat, data, false), false);
  game.user.isGM = false;
  assert.deepEqual(dashboardData(combat, true), { empty: true });
  assert.equal(await dashboardAction(combat, data, true), false);
  game.user.isGM = true;
  game.combats.active = { ...combat, id: "other" };
  assert.equal(await dashboardAction(combat, data, true), false);
  assert.equal(source.getFlag("", "defenseRequest").ruling, undefined);
});

test("dashboard groups alerts by combatant, preserves initiative and tolerates missing tokens", () => {
  const combat = roster();
  const view = dashboardData(combat, false);
  assert.equal(view.pending, 3);
  assert.deepEqual(view.rows.map(row => row.initiative), [15, 14, 13, 12, 11, 10]);
  assert.deepEqual(view.rows[1].alerts, ["Major wound", "Defend against Eleni"]);
  assert.equal(view.rows[1].hp, "4/12");
  assert.equal(view.rows[1].status, "Ready");
  assert.equal(view.rows[5].hidden, true);
  assert.ok(view.rows.every(row => !row.details.length));
  const advanced = dashboardData(combat, true);
  assert.ok(advanced.rows[4].details.some(detail => detail.value.includes("+1 skill")));
  assert.ok(advanced.rows[2].details.some(detail => detail.label === "Held by" && detail.value.includes("3 CP")));
  assert.equal(dashboardData(combat, true, true).rows.length, 3);
  combat.turns[3].token.object = null;
  assert.deepEqual(dashboardData(combat, true).rows[3].nav.map(item => item.label), ["Sheet"]);
  combat.started = false;
  combat.combatant = null;
  assert.equal(dashboardData(combat, true).pending, 0);
});

test("dashboard defense and contest rulings reject replaced requests and late responses", async () => {
  const combat = roster();
  const [source, target] = combat.turns;
  const apply = data => dashboardAction(combat, data, true);
  const hit = command(combat, source, "Hit");
  await target.setFlag("", "defenseReply", { id: "def", result: "defended" });
  assert.equal(await apply(hit), false);
  assert.ok(await apply(command(combat, source, "Hit")));
  assert.equal(source.getFlag("", "defenseRequest").ruling, "hit");
  assert.ok(await apply(command(combat, source, "Clear ruling")));
  const request = { targetId: target.id, score: 12, total: 10, mode: "quick", action: "feint" };
  await source.setFlag("", "contest", { ...request, id: "first" });
  const tie = command(combat, source, "Tie");
  await source.setFlag("", "contest", { ...request, id: "second" });
  assert.equal(await apply(tie), false);
  assert.ok(await apply(command(combat, source, "Opponent wins")));
  assert.equal(source.getFlag("", "contest").ruling, "second");
});

test("GM corrections recheck Wait revisions, CP, stun, readiness and turn changes", async () => {
  const combat = roster();
  const [source, target, guard, scout] = combat.turns;
  const apply = data => dashboardAction(combat, data, true);
  const approve = command(combat, guard, "Approve");
  assert.ok(await apply(approve));
  assert.equal(await apply(approve), false);
  assert.equal(guard.getFlag("", "waitReaction").state, "ready");
  const add = command(combat, scout, "+1 CP");
  assert.ok(await apply(add));
  assert.equal(await apply(add), false);
  assert.equal(scout.getFlag("", "grapple_c2").points, 4);
  const stun = command(combat, source, "Apply stun");
  assert.ok(await apply(stun));
  assert.equal(await apply(stun), false);
  assert.ok(source.actor.statuses.has("stun"));
  assert.ok(await apply(command(combat, target, "Mark unready")));
  const stale = command(combat, target, "Mark ready");
  combat.turn++;
  assert.equal(await apply(stale), false);
  assert.equal(target.getFlag("", "ready"), false);
});

test("quick navigation controls the intended token and opens the matching sheet or planner", async () => {
  const combat = roster();
  const doc = combat.turns[1];
  const apply = label => dashboardAction(combat, command(combat, doc, label), true, (token, section) => {
    assert.equal(token, doc.token.object);
    assert.equal(section, "injury");
    token.opened = true;
  });
  await apply("Sheet");
  assert.ok(doc.actor.open);
  await apply("Review");
  assert.ok(doc.token.object.controlled && doc.token.object.opened);
});

test("shared timers expose timing only and respect caster initiative", async () => {
  const combat = roster();
  const doc = combat.turns[4];
  const spell = { id: "abc", label: "Private spell", target: "Secret", maintain: 4, due: 3 };
  assert.deepEqual(sharedTimers(combat, doc), []);
  assert.ok(await shareTimer(doc, spell, true));
  assert.deepEqual(doc.getFlag("", "spellTimer_abc"), { due: 3, upkeep: true });
  assert.equal(sharedTimers(combat, doc)[0].left, 1);
  combat.turn = 4;
  combat.combatant = doc;
  const view = dashboardData(combat, true);
  assert.ok(view.rows[4].alerts.includes("Spell upkeep due"));
  assert.ok(!JSON.stringify(view).includes("Private spell"));
  assert.ok(await shareTimer(doc, spell, false));
  assert.deepEqual(sharedTimers(combat, doc), []);
  assert.equal(await shareTimer(doc, { ...spell, id: "bad.key" }, true), false);
});

test("tracker adds one GM launcher and removes it on permission loss", () => {
  const combat = roster();
  foundry.applications = { api: { ApplicationV2: class {}, HandlebarsApplicationMixin: cls => cls } };
  const dashboard = installDashboard();
  const buttons = [];
  const header = {
    ownerDocument: { createElement: () => ({ addEventListener() {}, remove() { buttons.pop(); } }) },
    querySelector: () => buttons[0], append: button => buttons.push(button)
  };
  const render = () => dashboard.tracker({ viewed: combat }, { querySelector: () => header });
  render();
  render();
  assert.equal(buttons.length, 1);
  game.user.isGM = false;
  render();
  assert.equal(buttons.length, 0);
});


test("GM and two players share a defense across refresh and reject stale commands after rollback", async () => {
  const combat = roster();
  const [source, target, guard] = combat.turns;
  globalThis.GURPS = {};
  const gm = game.user;
  const client = combatant => ({ combat, combatant, token: combatant.token.object,
    targets: combat.turns.map(doc => ({ token: doc.token.object, id: doc.token.object.id, name: doc.name })),
    draft: { requestDefense: true } });
  await source.unsetFlag("", "defenseRequest");
  game.user = { id: "a" };
  const attacker = client(source);
  attacker.target = attacker.targets[1];
  const id = await sendDefense(attacker, target.id, {}, false);
  assert.ok(id);
  game.user = gm;
  const stale = command(combat, target, "Mark unready");
  assert.ok(command(combat, source, "Hit"));
  game.user = { id: "b" };
  assert.equal(defenseView(client(target)).id, id);
  const respond = () => respondDefense(() => client(target), { id, operation: "none" });
  assert.equal(await respond(), true);
  assert.equal(await respond(), false);
  game.user = { id: "a" };
  assert.equal(defenseView(client(source)).result, "hit");
  game.user = gm;
  foundry.utils.setProperty = (changes, path, value) => { changes.initiative = value; };
  combat.getFlag = () => combat.initiative;
  const advance = turn => {
    const changes = { turn };
    stampTurn(combat, changes);
    Object.assign(combat, changes, { combatant: combat.turns[turn] });
  };
  advance(1);
  assert.ok(currentWait(combat, guard));
  advance(0);
  assert.equal(currentWait(combat, guard), null);
  assert.equal(defenseView(client(source)), null);
  assert.equal(await dashboardAction(combat, stale, true), false);
});

test("overlapping owner actions execute once and recover from a lost lease", async () => {
  const combat = roster();
  const doc = combat.combatant;
  const model = { combat, combatant: doc, token: doc.token.object };
  game.users = [{ id: "another", isGM: true, active: true }];
  const notices = [];
  globalThis.ui = { notifications: { warn: message => notices.push(message) } };
  let effects = 0;
  const act = () => reserve(model, () => true, () => ++effects);
  await Promise.all([act(), act()]);
  assert.equal(effects, 1);
  assert.equal(notices.length, 1);
  assert.equal(doc.getFlag("", "actionLease"), undefined);
  await doc.setFlag("", "actionLease", { id: "lost", stamp: "enc:3:0", until: 1 });
  await act();
  assert.equal(effects, 2);
  await reserve(model, () => false, () => ++effects);
  assert.equal(effects, 2);
});

test("dashboard reads recorded holds without scanning every pair and refreshes both sides", async () => {
  const combat = roster();
  const [, target, guard, scout] = combat.turns;
  for (let i = 6; i < 50; i++) {
    const flags = {};
    const doc = { ...target, id: "c" + i, flags: { "gurps-combat-oracle": flags },
      getFlag: (_, key) => flags[key] };
    doc.token = { ...target.token, object: { ...target.token.object, id: "t" + i } };
    combat.turns.push(doc);
  }
  let reads = 0;
  for (const doc of combat.turns) {
    const get = doc.getFlag.bind(doc);
    doc.getFlag = (scope, key) => {
      if (key.startsWith("grapple_")) reads++;
      return get(scope, key);
    };
  }
  const rows = dashboardData(combat, true).rows;
  assert.equal(rows.length, 50);
  assert.ok(rows[2].details.some(row => row.label === "Held by"));
  assert.ok(rows[3].details.some(row => row.label === "Holding"));
  assert.ok(reads <= 4, reads + " hold reads");
  await scout.unsetFlag("", "grapple_" + guard.id);
  await guard.setFlag("", "contest", { id: "new", targetId: target.id, score: 11, total: 9, mode: "quick", action: "feint" });
  const next = dashboardData(combat, true).rows;
  assert.ok(next[1].alerts.includes("Contest response"));
  assert.ok(!next[2].details.some(row => row.label === "Held by"));
  assert.ok(!next[3].details.some(row => row.label === "Holding"));
});

test("overlapping Wait and normal requests keep both replies and route GM rulings to the right source", async () => {
  const combat = roster();
  globalThis.GURPS = {};
  const [normal, target, waiter] = combat.turns;
  const targets = combat.turns.map(doc => ({ token: doc.token.object, id: doc.token.object.id, name: doc.name }));
  const model = doc => ({ combat, combatant: doc, token: doc.token.object, targets });
  await waiter.setFlag("", "waitReaction", { id: "wait", state: "done", targetId: target.token.object.id, round: 2 });
  const waitId = await sendDefense({ ...model(waiter), target: targets[1], draft: { requestDefense: true } },
    target.id, {}, false, "wait");
  assert.ok(waitId);
  const rows = () => defenseViews(model(target));
  assert.equal(rows().filter(row => row.canReply).length, 2);
  const alerts = dashboardData(combat, true).rows[1].alerts;
  assert.ok(alerts.includes("Defend against Eleni"));
  assert.ok(alerts.includes("Defend against City Guard"));
  for (const id of [waitId, "def"]) {
    assert.equal(await respondDefense(() => model(target), { id, operation: "none" }), true);
  }
  assert.equal(rows().filter(row => row.result === "hit").length, 2);
  assert.equal(await respondDefense(() => model(target), { id: waitId, operation: "none" }), false);
  assert.ok(await dashboardAction(combat, command(combat, waiter, "Defended"), true));
  assert.equal(rows().find(row => row.id === waitId).result, "defended");
  assert.equal(normal.getFlag("", "defenseRequest").ruling, undefined);
});

test("the GM can see offline owners, resolve resistance and reject an old ruling after a reply", async () => {
  const combat = roster();
  const [source, target] = combat.turns;
  game.users = [game.user, { id: "owner", active: false }];
  target.actor.testUserPermission = user => user.id === "owner";
  await source.setFlag("", "spellResistance", { id: "spell", targetId: target.id, tokenId: target.token.object.id,
    type: "HT", margin: 4, revision: "one", branch: "" });
  assert.ok(dashboardData(combat, false, true).rows.find(row => row.id === target.id).alerts.includes("No player owner online"));
  const stale = command(combat, source, "Spell succeeds");
  game.users[1].active = true;
  assert.equal(dashboardData(combat, false).rows[1].offline, false);
  await target.setFlag("", "resist_c0", { id: "spell", score: 12, total: 7 });
  assert.equal(await dashboardAction(combat, stale, true), false);
  await dashboardAction(combat, command(combat, source, "Spell succeeds"), true);
  assert.equal(source.getFlag("", "spellResistance").ruling, "applied");
  assert.equal(source.actor.system.FP.value, 9);
  assert.equal(target.getFlag("", "resist_c0").score, 12);
});

test("release requires a GM confirmation and cannot remove a new or reserved turn", async () => {
  const combat = roster();
  const doc = combat.combatant;
  const owner = { id: "original", user: "player", stamp: "enc:3:0" };
  await doc.setFlag("", "planOwner", owner);
  const apply = () => dashboardAction(combat, command(combat, doc, "Release turn"), true);
  const dialog = { confirm: async () => false };
  foundry.applications = { api: { DialogV2: dialog } };
  assert.equal(await apply(), false);
  dialog.confirm = async () => { await doc.setFlag("", "planOwner", { ...owner, id: "new" }); return true; };
  assert.equal(await apply(), false);
  assert.equal(doc.getFlag("", "planOwner").id, "new");
  dialog.confirm = async () => true;
  await doc.setFlag("", "actionLease", { stamp: owner.stamp, id: "busy", until: Date.now() + 120000 });
  assert.equal(await apply(), false);
  await doc.unsetFlag("", "actionLease");
  assert.ok(await apply());
  assert.equal(doc.getFlag("", "planOwner"), undefined);
  assert.equal(doc.getFlag("", "defenseRequest").id, "def");
});

test("rollback retires unanswered requests and GM cleanup preserves holds and current replacements", async () => {
  const combat = roster();
  const [doc, target] = combat.turns;
  const request = { id: "old", mode: "quick", action: "grapple", branch: "", targetId: target.id, total: 9, score: 12 };
  await doc.setFlag("", "contest", request);
  await doc.setFlag("", "spellResistance", { id: "cast", branch: "", targetId: target.id, tokenId: "t1", type: "HT", margin: 2 });
  await doc.setFlag("", "grapple_c1", { points: 4 });
  combat.getFlag = () => ({ id: "rewind", branch: "other" });
  foundry.applications = { api: { DialogV2: { confirm: async () => true } } };
  const apply = label => dashboardAction(combat, command(combat, doc, label), true);
  const stale = command(combat, doc, "Clear contest");
  assert.ok(await apply("Clear defense"));
  assert.ok(await apply("Clear resistance"));
  await doc.setFlag("", "contest", { ...request, id: "new", branch: "other" });
  assert.equal(await dashboardAction(combat, stale, true), false);
  assert.equal(doc.getFlag("", "contest").id, "new");
  assert.equal(doc.getFlag("", "grapple_c1").points, 4);
  assert.equal(doc.getFlag("", "spellResistance"), undefined);
});

test("a lease survives a long dialog, stops renewing after ownership loss and leaves another claim intact", async t => {
  const combat = roster();
  const doc = combat.combatant;
  game.users = [game.user];
  game.user.isGM = false;
  game.time = { serverTime: 1000 };
  let refresh, cleared = false;
  t.mock.method(globalThis, "setInterval", callback => { refresh = callback; return 123; });
  t.mock.method(globalThis, "clearInterval", () => { cleared = true; });
  const model = { combat, combatant: doc, token: doc.token.object };
  await reserve(model, () => true, async valid => {
    game.time.serverTime += 40000;
    refresh();
    await Promise.resolve();
    assert.equal(doc.getFlag("", "actionLease").until, 161000);
    assert.ok(valid());
    doc.actor.isOwner = false;
    refresh();
    assert.equal(valid(), false);
    assert.equal(cleared, true);
    await doc.setFlag("", "actionLease", { id: "replacement" });
  });
  assert.equal(doc.getFlag("", "actionLease").id, "replacement");
});

test("large dashboards defer quiet details, avoid per-row turn scans and keep offline owners first in attention", () => {
  const combat = roster();
  const [, target, , scout] = combat.turns;
  for (let i = 6; i < 50; i++) {
    const doc = { ...scout, id: "c" + i, flags: {}, getFlag: () => undefined };
    doc.token = { ...scout.token, object: { ...scout.token.object, id: "t" + i } };
    combat.turns.push(doc);
  }
  game.users = [game.user];
  target.actor.testUserPermission = () => false;
  Object.defineProperty(target.actor.system, "hitlocations", { get: () => assert.fail("dashboard requested sheet locations") });
  combat.turns.findIndex = () => assert.fail("scanned turn order");
  let timers = 0;
  const result = dashboardData(combat, true, false, () => { timers++; return []; }, new Set());
  assert.equal(timers, 50);
  assert.equal(result.rows[0].id, combat.combatant.id);
  assert.ok(result.compact && result.rows[3].foldable);
  assert.equal(result.rows[3].details.length, 0);
  const open = dashboardData(combat, true, false, null, new Set([scout.id]));
  assert.ok(open.rows[3].details.some(row => row.label === "Holding"));
  const filtered = dashboardData(combat, false, true);
  assert.equal(filtered.rows[0].id, target.id);
  assert.equal(filtered.pending, result.pending);
});
