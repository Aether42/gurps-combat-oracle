import assert from "node:assert/strict";
import test from "node:test";
import { ROLL_CHECK } from "../scripts/maneuver-effects.mjs";
import { check, outcome, notifyContest } from "../scripts/contests.mjs";

// Exercise the registered Foundry actions without a browser or a running world.
let fixtureId = 0;
async function setup(draft = { targetId: "guard", attackChoices: { options: ["deceptive"] } }) {
  const calls = [], warnings = [];
  let automatic = true, change;
  const hooks = {};
  const settings = new Map();
  const scene = { grid: { units: "yd" } };
  let planner;
  class ApplicationV2 {
    render() { planner = this; }
    _onRender() {}
    element = { querySelector: () => ({ addEventListener(name, fn) { if (name === "change") change = fn; }, querySelector() {} }) };
  }
  const entry = { name: "Broadsword", mode: "Swing", damage: "1d+2 cut", level: 14, reach: "1" };
  const token = {
    isOwner: true, setManeuver(id) { calls.push(id); this.actor.system.conditions.maneuver = id; },
    constrainMovementPath: path => [path, false], measureMovementPath: () => ({ cost: 3, distance: 3 }),
    document: { parent: scene, texture: {}, getFlag() {}, x: 0, y: 0, elevation: 0,
      getCenterPoint(point = this) { return { x: point.x, y: point.y }; },
      move(points) { calls.push("move"); this.x = points.at(-1).x; return true; } },
    actor: { name: "Aldric", isOwner: true, system: { currentmove: 5, conditions: { maneuver: "attack" }, melee: { a: entry } } }
  };
  token.document.object = token;
  const guard = {
    id: "guard", visible: true, name: "Guard", actor: { system: {} },
    setTarget() { calls.push("target"); },
    document: { texture: {}, elevation: 0, getCenterPoint: () => ({ x: draft.route ? 4 : 1, y: 0 }) }
  };
  let ready = true;
  const pc = {
    id: "pc", hasPlayerOwner: true, isOwner: true, token: token.document, getFlag: () => ready,
    setFlag(scope, name, value) { ready = value; return this; }
  };
  const combat = {
    id: "combat", active: true, started: true, turn: 0, round: 1, turns: [pc], combatant: pc,
    combatants: { contents: [pc] }, canUserModify: () => true,
    nextTurn() { this.turn++; this.combatant = guard; }
  };
  Object.assign(globalThis, {
    foundry: { applications: { api: { ApplicationV2, HandlebarsApplicationMixin: base => base } },
      utils: { getProperty: () => entry, randomID: () => crypto.randomUUID(), escapeHTML: text => text } },
    ui: { notifications: { warn: message => warnings.push(message), error: assert.fail } },
    GURPS: { performAction(action) { calls.push(action.type); }, findAttack: () => entry },
    Hooks: { on(name, fn) { hooks[name] = fn; }, once(name, fn) { hooks[name] = fn; } },
    CONST: { TOKEN_DISPOSITIONS: {} },
    game: { combat, world: {}, user: {}, ready: true, system: { id: "gurps" }, combats: { active: combat },
      modules: new Map(), settings: { register(_, key, config) { settings.set(key, config); }, get: (_, key) => key === "autoExecute" ? automatic : "off",
        async set(_, key, value) { assert.equal(key, "autoExecute"); automatic = value; } }, keybindings: { register() {} } },
    canvas: { ready: true, scene, grid: { isGridless: true, measurePath: ([a, b]) => ({ distance: Math.abs(a.x - b.x) }) },
      tokens: { placeables: [guard] } },
    localStorage: { getItem: () => JSON.stringify(draft), setItem() {} }
  });
  await import(`../scripts/planner.mjs?fixture=${fixtureId++}`);
  hooks.init();
  const controls = { tokens: { tools: {} } };
  hooks.getSceneControlButtons(controls);
  controls.tokens.tools["gurps-combat-oracle"].onChange();
  const action = (id, button) => planner.constructor.DEFAULT_OPTIONS.actions[id].call(planner, {}, button);
  const initial = await planner._prepareContext();
  // Skip PIXI overlays in the render hook.
  planner._onRender({ ...initial, target: null, selected: null }, {});
  return { action, initial, planner, combat, guard, token, calls, warnings, settings, ready: () => ready,
    edit: (step, name, value) => change({ target: { name, value, checked: value === true, dataset: { step } } }),
    automatic: () => automatic, toggle: checked => change({ target: { name: "autoExecute", checked } }),
    chooseManeuver: value => change({ target: { name: "maneuver", value } }) };
}

test("the GM selects one world grappling ruleset for planner help", async () => {
  const { settings, planner, initial } = await setup();
  const config = settings.get("grapplingRuleset");
  assert.equal(config.scope, "world");
  assert.ok(config.config && config.restricted);
  assert.equal(config.choices[config.default], "Basic Set");
  assert.equal(initial.grapplingRuleset, "Basic Set");
  assert.deepEqual(Object.values(config.choices), ["Basic Set", "Martial Arts", "Technical Grappling"]);
  const get = game.settings.get;
  for (const [id, label] of Object.entries(config.choices)) {
    game.settings.get = (scope, key) => key === "grapplingRuleset" ? id : get(scope, key);
    assert.equal((await planner._prepareContext()).grapplingRuleset, label);
  }
});

async function setupJudo() {
  const world = await setup();
  const { token, edit } = world;
  const system = token.actor.system;
  system.skills = { a: { name: "Judo", level: 14 }, b: { name: "Wrestling", level: 12 } };
  system.attributes = { ST: { value: 13 }, DX: { value: 11 } };
  foundry.utils.getProperty = (obj, path) => path.split(".").reduce((data, key) => data?.[key], obj);
  GURPS.findSkillSpell = (_, name) => Object.values(system.skills).find(skill => skill.name === name);
  GURPS.parselink = id => ({ action: { type: "attribute", attribute: id } });
  GURPS.performAction = data => world.calls.push([data.type, data.name ?? data.attribute, data.mod]);
  edit("", "grapplingEnabled", true);
  return world;
}

async function setupHolds() {
  const world = await setupJudo();
  const { combat, guard, planner, action } = world;
  const pc = combat.combatant;
  const foe = { id: "foe", token: { object: guard } };
  combat.combatants.contents.push(foe);
  for (const actor of [pc, foe]) {
    actor.flags = {};
    actor.getFlag = function (_, key) { return this.flags[key]; };
    actor.setFlag = function (_, key, value) { this.flags[key] = value; };
    actor.unsetFlag = function (_, key) { delete this.flags[key]; };
  }
  const get = game.settings.get;
  world.rules = "technical";
  game.settings.get = (scope, key) => key === "grapplingRuleset" ? world.rules : get(scope, key);
  const holds = async () => (await planner._prepareContext()).holds;
  const hold = (operation, { id, revision }, value) => action("hold", {
    dataset: { id, revision, operation }, closest: () => ({ querySelector: () => ({ value }) })
  });
  return Object.assign(world, { pc, foe, holds, hold });
}

test("contest results compare success before margin and distinguish ties from retries", () => {
  assert.equal(outcome("quick", check(18, 17), check(10, 10)), "second");
  assert.equal(outcome("quick", check(10, 12), check(12, 16)), "first");
  assert.equal(outcome("quick", check(10, 8), check(12, 10)), "tie");
  assert.equal(outcome("regular", check(12, 8), check(12, 9)), "repeat");
  assert.equal(outcome("regular", check(10, 13), check(11, 14)), "repeat");
  assert.equal(outcome("regular", check(10, 9), check(11, 14)), "first");
  assert.equal(check(12, 19), null);
  assert.equal(check(2, 3), null);
});

async function setupContest(mode = "quick", kind = "grapple") {
  const world = await setupHolds();
  const { pc, foe, combat, token, guard, action, planner, edit, chooseManeuver } = world;
  Object.assign(token, { id: "hero", name: "Aldric", visible: true });
  canvas.tokens.placeables.push(token);
  guard.document.parent = canvas.scene;
  guard.document.getFlag = () => undefined;
  guard.actor.name = "Guard";
  guard.actor.system.conditions = { maneuver: "attack" };
  pc.parent = combat;
  const totals = [9, 11, 8, 14];
  foundry.dice = { Roll: class {
    constructor(formula) { assert.equal(formula, "3d6"); }
    async evaluate() { return { total: totals.shift() }; }
  } };
  const select = async incoming => {
    foe.isOwner = guard.isOwner = guard.actor.isOwner = incoming;
    pc.isOwner = token.isOwner = token.actor.isOwner = !incoming;
    const context = await planner._prepareContext();
    planner._onRender({ ...context, target: null, selected: null }, {});
    return context.contests[0];
  };
  const contest = (operation, id, value, revision) => action("contest", {
    dataset: { id, operation, revision }, closest: () => ({ querySelector: () => ({ value }) })
  });
  if (kind === "feint") {
    GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, feint: {} }) };
    chooseManeuver("feint");
    edit("", "feintSkill", "skills.a");
  } else {
    edit("", "grappleAction", kind);
    edit("", "grappleBase", "skills.a");
  }
  edit("", "contestMode", mode);
  action("use");
  await action("confirm");
  return Object.assign(world, { totals, select, contest });
}

test("a shared roll waits for consent, accepts one off-turn response and requires explicit hold confirmation", async () => {
  const { pc, foe, totals, select, contest, calls, planner } = await setupContest();
  assert.deepEqual(calls, []);
  assert.equal((await planner._prepareContext()).buttons[0].dataAction, "contest");
  await Promise.all([contest(), contest()]);
  const incoming = await select(true);
  assert.equal(incoming.canReply, true);
  let notices = 0;
  ui.notifications.info = () => notices++;
  notifyContest(pc, { flags: { "gurps-combat-oracle": { contest: pc.flags.contest } } });
  assert.equal(notices, 1);
  await contest("reply", incoming.id, "0");
  await contest("first", incoming.id);
  await contest("close", incoming.id);
  await contest("reply", incoming.id, "12");
  await contest("reply", incoming.id, "12");
  assert.equal(totals.length, 2);
  assert.equal(foe.flags.reply_pc.score, 12);
  const row = await select(false);
  assert.equal(row.verdict, "Aldric wins");
  assert.equal(row.override, false);
  assert.deepEqual([row.first.margin, row.second.margin], [5, 1]);
  assert.equal(pc.flags.grapple_foe, undefined);
  await contest("apply", row.id, null, row.hold.revision);
  assert.equal(pc.flags.grapple_foe.points, 0);
  await contest("close", row.id);
  assert.equal(await select(true), undefined);
});

test("regular Feint retries invalidate previous replies and permit GM adjudication", async () => {
  const { pc, select, contest } = await setupContest("regular", "feint");
  await contest();
  const first = await select(true);
  assert.equal(first.label, "Feint");
  await contest("reply", first.id, "12");
  const row = await select(false);
  assert.ok(row.repeat);
  await contest("repeat", first.id);
  const retry = await select(true);
  assert.notEqual(retry.id, first.id);
  await contest("reply", first.id, "12");
  assert.ok((await select(true)).canReply);
  game.user.isGM = true;
  await contest("second", retry.id);
  assert.equal((await select(true)).verdict, "Guard wins");
  await contest("reset", retry.id);
  await contest("reply", retry.id, "11");
  const result = await select(false);
  assert.equal(result.verdict, "Aldric wins");
  assert.equal(result.hold, null);
  assert.equal(pc.flags.contest.ruling, "");
});

test("a won escape can release only the original hold with the holder's approval", async () => {
  const { foe, select, contest } = await setupContest("quick", "escape");
  foe.flags.grapple_pc = { round: 1, points: 2, id: "original" };
  await contest();
  const { id } = await select(true);
  await contest("reply", id, "10");
  const row = await select(true);
  assert.equal(row.hold.revision, "original:2");
  foe.flags.grapple_pc.id = "replacement";
  await contest("apply", id, null, row.hold.revision);
  assert.ok(foe.flags.grapple_pc);
  foe.flags.grapple_pc.id = "original";
  await contest("apply", id, null, row.hold.revision);
  assert.equal(foe.flags.grapple_pc, undefined);
});

test("private rolls, a hidden target and a canceled mid-roll request cannot publish contest results", async () => {
  const { guard, totals, pc, foe, select, contest } = await setupContest();
  const get = game.settings.get;
  game.settings.settings = new Set(["core.messageMode"]);
  game.settings.get = (scope, key) => key === "messageMode" ? "blind" : get(scope, key);
  await contest();
  game.settings.get = get;
  guard.visible = false;
  await contest();
  assert.equal(totals.length, 4);
  guard.visible = true;
  await contest();
  const row = await select(true);
  foundry.dice.Roll.prototype.evaluate = async () => { delete pc.flags.contest; return { total: 10 }; };
  await contest("reply", row.id, "12");
  assert.equal(foe.flags.reply_pc, undefined);
});

test("a technical win starts a hold with agreed CP or increases one, once per request", async () => {
  for (const initial of [0, 5]) {
    const { pc, contest, select } = await setupContest();
    if (initial) pc.flags.grapple_foe = { round: 1, points: initial, lock: true };
    await contest();
    const { id } = await select(true);
    await contest("reply", id, "10");
    const row = await select(false);
    assert.ok(row.cp);
    assert.equal(row.showEffect, !initial);
    await contest("points", id, "-1", row.hold.revision);
    await contest("points", id, "2.5", row.hold.revision);
    assert.equal(pc.flags.grapple_foe?.points ?? 0, initial);
    await contest("points", id, "3", row.hold.revision);
    await contest("points", id, "3", row.hold.revision);
    assert.equal(pc.flags.grapple_foe.points, initial + 3);
    assert.equal(pc.flags.grapple_foe.lock, Boolean(initial));
    assert.equal((await select(false)).hold, null);
  }
});

test("a technical escape reduces CP without releasing the opponent or allowing a second effect", async () => {
  const { foe, contest, select } = await setupContest("quick", "escape");
  foe.flags.grapple_pc = { round: 1, points: 4, pin: true };
  await contest();
  const { id } = await select(true);
  await contest("reply", id, "10");
  const { hold } = await select(true);
  await contest("points", id, "5", hold.revision);
  assert.equal(foe.flags.grapple_pc.points, 4);
  await contest("points", id, "4", hold.revision);
  await contest("apply", id, null, hold.revision);
  assert.equal(foe.flags.grapple_pc.points, 0);
  assert.equal(foe.flags.grapple_pc.pin, true);
});

test("confirmed conditions persist on the correct hold and require an unchanged ruleset", async () => {
  for (const kind of ["pin", "lock"]) {
    const world = await setupContest("quick", kind);
    const { pc, select, contest, holds, hold } = world;
    world.rules = "martialArts";
    pc.flags.grapple_foe = { round: 1, points: 5 };
    await contest();
    const { id } = await select(true);
    await contest("reply", id, "10");
    const row = await select(false);
    assert.equal(row.effect, kind);
    assert.equal(row.cp, false);
    world.rules = "technical";
    assert.ok((await select(false)).changed);
    await contest("apply", id, null, row.hold.revision);
    assert.ok(!pc.flags.grapple_foe[kind]);
    world.rules = "martialArts";
    await contest("apply", id, null, row.hold.revision);
    await select(true);
    const incoming = (await holds()).rows[0];
    assert.ok(incoming.incoming && incoming[kind]);
    await hold(kind, incoming);
    assert.equal(pc.flags.grapple_foe[kind], true);
    await select(false);
    await hold(kind, (await holds()).rows[0]);
    assert.equal(pc.flags.grapple_foe[kind], false);
    assert.equal(pc.flags.grapple_foe.points, 5);
  }
});

test("the selected hold adjustment is opt-in, added once, and invalidated when the record changes", async () => {
  const world = await setupHolds();
  const { foe, planner, edit, action, calls } = world;
  foe.flags.grapple_pc = { round: 1, points: 7 };
  edit("", "grappleBase", "ST");
  edit("", "grappleModifier", "1");
  const plan = async () => (await planner._prepareContext()).grapple;
  assert.equal((await plan()).level, 14);
  edit("", "holdPenalty", true);
  assert.equal((await plan()).level, 11);
  assert.equal((await plan()).manual, 1);
  edit("", "contestMode", "quick");
  assert.equal((await planner._prepareContext()).request.score, 11);
  foe.flags.grapple_pc.points = 8;
  assert.equal((await plan()).level, 14);
  edit("", "grappleBase", "DX");
  assert.ok((await plan()).adjustment.manual);
  world.rules = "basic";
  edit("", "holdPenalty", true);
  assert.equal((await plan()).level, 8);
  edit("", "contestMode", "");
  action("use");
  await action("confirm");
  assert.deepEqual(calls, ["target", ["attribute", "DX", "-3"]]);
});

test("follow-ups respect recorded conditions without restricting manual plans", async () => {
  const { pc, action, planner, edit } = await setupHolds();
  pc.flags.grapple_foe = { round: 1, points: 3, pin: true };
  const follow = id => action("planHold", { dataset: { id: "pc:foe", follow: id } });
  follow("lock");
  follow("pin");
  assert.equal((await planner._prepareContext()).grapple.label, "Arm Lock");
  edit("", "grappleAction", "pin");
  assert.match((await planner._prepareContext()).grapple.guidance, /already recorded/);
});

test("recorded holds survive rounds, document reload, plan changes and switching rulesets", async () => {
  const world = await setupHolds();
  const { hold, holds, combat, pc, chooseManeuver, action, planner } = world;
  const candidate = (await holds()).candidate;
  await hold("start", candidate);
  const first = (await holds()).rows[0];
  await hold("set", first, "7");
  await hold("start", candidate);
  await hold("release", first);
  combat.round++;
  chooseManeuver("move");
  combat.combatant = combat.combatants.contents[0] = { ...pc, flags: structuredClone(pc.flags) };
  world.rules = "basic";
  const row = (await holds()).rows[0];
  assert.equal(row.round, 1);
  assert.equal(row.points, 7);
  assert.equal((await planner._prepareContext()).technical, false);
  await hold("add", row);
  world.rules = "technical";
  assert.equal((await holds()).rows[0].points, 7);
  action("planHold", { dataset: { id: row.id } });
  assert.equal((await planner._prepareContext()).grapple.label, "Grapple");
  await hold("release", row);
  assert.equal((await holds()).rows.length, 0);
});

test("releasing one opponent keeps the other hold intact", async () => {
  const { combat, guard, hold, holds, action } = await setupHolds();
  const second = { ...guard, id: "second", name: "Second guard" };
  canvas.tokens.placeables.push(second);
  combat.combatants.contents.push({ id: "secondCombatant", token: { object: second } });
  await hold("start", (await holds()).candidate);
  action("target", { dataset: { id: second.id } });
  await hold("start", (await holds()).candidate);
  const [first, other] = (await holds()).rows;
  await hold("add", other);
  await hold("release", first);
  assert.deepEqual((await holds()).rows.map(row => [row.name, row.points]), [["Second guard", 1]]);
});

test("incoming and reciprocal holds have separate permissions, points and follow-ups", async () => {
  const { foe, hold, holds, planner, action } = await setupHolds();
  foe.flags.grapple_pc = { round: 1, points: 3 };
  await hold("start", (await holds()).candidate);
  const [outgoing, incoming] = (await holds()).rows;
  assert.ok(incoming.incoming && !incoming.editable);
  await hold("release", incoming);
  await hold("add", incoming);
  await hold("add", outgoing);
  assert.deepEqual((await holds()).rows.map(row => row.points), [1, 3]);
  action("planHold", { dataset: { id: incoming.id } });
  const context = await planner._prepareContext();
  assert.equal(context.grapple.label, "Break Free");
  assert.equal(context.target.name, "Guard");
  assert.equal(context.recordingGrapple, false);
  game.user.isGM = true;
  await hold("release", incoming);
  assert.deepEqual((await holds()).rows.map(row => row.id), [outgoing.id]);
});

test("invalid CP, hidden or removed opponents and lost ownership cannot change holds", async () => {
  const { pc, foe, hold, holds, combat, guard } = await setupHolds();
  await hold("start", (await holds()).candidate);
  const first = (await holds()).rows[0];
  for (const value of ["-1", "1.5", "", "9007199254740992"]) await hold("set", first, value);
  await hold("subtract", first);
  foe.hidden = true;
  assert.equal((await holds()).rows.length, 0);
  await hold("release", first);
  foe.hidden = false;
  guard.visible = false;
  assert.equal((await holds()).rows.length, 0);
  guard.visible = true;
  pc.isOwner = false;
  await hold("release", first);
  pc.isOwner = true;
  await hold("add", first);
  assert.equal((await holds()).rows[0].points, 1);
  await hold("subtract", (await holds()).rows[0]);
  assert.equal((await holds()).rows[0].points, 0);
  combat.combatants.contents.pop();
  assert.equal((await holds()).rows.length, 0);
  assert.equal((await holds()).candidate, undefined);
});

test("a Judo Throw replaces the direct attack and never rolls damage or opposition", async () => {
  const { planner, action, calls, edit, combat } = await setupJudo();
  edit("", "grappleAction", "throw");
  edit("", "grappleModifier", "-2");
  action("use");
  const review = await planner._prepareContext();
  assert.equal(review.grapple.level, 12);
  assert.equal(review.grapple.chance, "74.1%");
  assert.equal(review.attackPlan, false);
  assert.match(review.summary.join(" "), /Judo Throw/);
  assert.doesNotMatch(review.summary.join(" "), /Broadsword|Deceptive/);
  await Promise.all([action("confirm"), action("confirm")]);
  await action("damage", { dataset: { action: "damage" } });
  await action("roll", { dataset: { action: "roll" } });
  assert.deepEqual(calls, ["target", ["skill-spell", "Judo", "-2"]]);
  assert.equal(combat.turn, 0);
});

test("manual grappling targets a visible opponent and rechecks the selected attribute", async () => {
  const { action, edit, planner, calls, guard, toggle } = await setupJudo();
  edit("", "grappleAction", "escape");
  edit("", "grappleBase", "ST");
  action("use");
  toggle(false);
  await action("confirm");
  guard.visible = false;
  assert.equal((await planner._prepareContext()).buttons[0].disabled, true);
  await action("grappleRoll");
  assert.deepEqual(calls, []);
  guard.visible = true;
  await action("grappleRoll");
  assert.deepEqual(calls, ["target", ["attribute", "ST", undefined]]);
});

test("grappling remembers its selection separately and rejects a changed skill at the same path", async () => {
  const { action, edit, planner, token, calls, chooseManeuver } = await setupJudo();
  assert.equal((await planner._prepareContext()).grapple.check, null);
  edit("", "grappleBase", "skills.b");
  edit("", "grapplingEnabled", false);
  assert.equal((await planner._prepareContext()).selected.roll.skill, 12);
  edit("", "grapplingEnabled", true);
  chooseManeuver("move_and_attack");
  assert.equal((await planner._prepareContext()).grapple, null);
  chooseManeuver("attack");
  assert.equal((await planner._prepareContext()).grapple.check.label, "Wrestling");
  token.actor.system.skills.b.name = "Other";
  action("use");
  await action("confirm");
  assert.deepEqual(calls, []);
  assert.equal((await planner._prepareContext()).navigation.next.id, "attack");
});

async function setupBow(results = []) {
  const world = await setup({ targetId: "guard", attackId: "ranged.b" });
  const { token, calls, edit } = world;
  token.id = "pc-token";
  const system = token.actor.system;
  system.ranged = { b: { name: "Longbow", range: "100", damage: "1d", level: 15 } };
  system.skills = { f: { name: "Fast-Draw (Arrow)", level: 14 }, q: { name: "Quick Ready", level: 13 } };
  foundry.utils.getProperty = (obj, path) => path.split(".").reduce((data, key) => data?.[key], obj);
  GURPS.findAttack = () => system.ranged.b;
  GURPS.findSkillSpell = (_, label) => Object.values(system.skills).find(item => item.name === label);
  GURPS.rangeObject = { ranges: [{ max: 100, penalty: 0 }] };
  GURPS.performAction = action => {
    if (action.type === "attack") {
      calls.push("attack");
      return true;
    }
    calls.push(action.name);
    const result = results.shift();
    if (result === "cancel") return false;
    action[ROLL_CHECK].rolled = true;
    return typeof result === "function" ? result() : result;
  };
  edit("draw", "prepEnabled", true);
  edit("quick", "prepEnabled", true);
  return world;
}

test("bow checks run in order once, then the next plan needs a fresh sequence", async () => {
  const { action, planner, calls, edit } = await setupBow([true, true]);
  edit("quick", "prepModifier", "-2");
  action("use");
  const review = await planner._prepareContext();
  assert.equal(review.prep.steps[1].level, 11);
  assert.match(review.summary.join(" "), /Quick Ready 11/);
  await Promise.all([action("confirm"), action("confirm")]);
  assert.deepEqual(calls, ["Fast-Draw (Arrow)", "Quick Ready", "target", "attack"]);
  assert.equal((await planner._prepareContext()).prep.completed, 0);
});

for (const outcome of [false, "cancel"]) {
  test(`pending bow check after ${outcome === false ? "failure" : "cancellation"} preserves the prior success`, async () => {
    const { action, planner, calls } = await setupBow([true, outcome, true]);
    action("use");
    await action("confirm");
    const { prep } = await planner._prepareContext();
    assert.equal(prep.completed, 1);
    assert.equal(prep.next.failed, outcome === false);
    await action("roll", { dataset: { action: "roll" } });
    assert.deepEqual(calls, ["Fast-Draw (Arrow)", "Quick Ready"]);
    await action("prepRoll", { dataset: { step: "quick" } });
    assert.equal((await planner._prepareContext()).prep.completed, 2);
    await action("roll", { dataset: { action: "roll" } });
    assert.deepEqual(calls.slice(2), ["Quick Ready", "target", "attack"]);
  });
}

test("manual preparation on Ready carries to the next turn and permits table overrides", async () => {
  const { planner, action, combat, chooseManeuver, toggle, calls } = await setupBow([true]);
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, ready: {} }) };
  chooseManeuver("ready");
  action("use");
  toggle(false);
  await action("confirm");
  await action("prepRoll", { dataset: { step: "draw" } });
  combat.round++;
  chooseManeuver("attack");
  assert.equal((await planner._prepareContext()).prep.next.id, "quick");
  action("prepOverride", { dataset: { step: "quick" } });
  assert.equal((await planner._prepareContext()).prep.completed, 2);
  action("prepOverride", { dataset: { step: "reset" } });
  assert.equal((await planner._prepareContext()).prep.completed, 0);
  assert.deepEqual(calls, ["ready", "Fast-Draw (Arrow)"]);
});

test("a turn change during a bow check stops the chain", async () => {
  const { action, calls, combat } = await setupBow([() => { combat.nextTurn(); return true; }]);
  action("use");
  await action("confirm");
  assert.deepEqual(calls, ["Fast-Draw (Arrow)"]);
});

test("a canceled attack preserves both checks and a completed miss resets progress", async () => {
  const { action, planner, token } = await setupBow([true, true]);
  const perform = GURPS.performAction;
  GURPS.performAction = data => data.type === "attack" ? false : perform(data);
  action("use");
  await action("confirm");
  assert.equal((await planner._prepareContext()).prep.completed, 2);
  GURPS.performAction = () => {
    GURPS.lastTargetedRolls = { [token.id]: { thing: "Longbow", fromUser: game.user.id } };
    return false;
  };
  await action("roll", { dataset: { action: "roll" } });
  assert.equal((await planner._prepareContext()).prep.completed, 0);
});

test("a missing Quick Ready skill stops automatic checks until explicitly mapped", async () => {
  const { action, planner, token, calls, edit } = await setupBow([true, true]);
  token.actor.system.skills.q.name = "Bow";
  action("use");
  await action("confirm");
  assert.deepEqual(calls, []);
  edit("quick", "prepSkill", "skills.q");
  await action("prepRoll", { dataset: { step: "draw" } });
  await action("prepRoll", { dataset: { step: "quick" } });
  assert.deepEqual(calls, ["Fast-Draw (Arrow)", "Bow"]);
  assert.equal((await planner._prepareContext()).prep.completed, 2);
});

test("the same maneuver menu updates the forecast in both views without changing the live actor", async () => {
  const { planner, action, chooseManeuver, calls } = await setup({ targetId: "guard" });
  chooseManeuver("move_and_attack");
  const basic = await planner._prepareContext();
  assert.equal(basic.selected.roll.skill, 9);
  action("toggleView", { setAttribute() {} });
  assert.deepEqual((await planner._prepareContext()).maneuvers, basic.maneuvers);
  chooseManeuver("attack");
  const advanced = await planner._prepareContext();
  assert.equal(advanced.selected.roll.skill, 14);
  assert.equal(advanced.target.id, "guard");
  assert.deepEqual(calls, []);
});

test("a saved option follows the player from Basic through confirmation and initiative", async () => {
  const { action, initial, planner, combat, guard, calls, ready } = await setup();
  assert.equal(initial.selected.roll.skill, 12);
  assert.equal(initial.maneuvers.find(option => option.selected).id, initial.selected.id);
  action("use");
  const review = await planner._prepareContext();
  assert.ok(review.summary.includes("Deceptive Attack"));
  assert.equal(review.recipient, null);
  await action("confirm");
  assert.deepEqual(calls, ["target", "attack"]);
  const active = await planner._prepareContext();
  assert.equal(active.phase.label, "Executing · Attack");
  assert.equal(active.buttons.find(button => button.primary).id, "roll");
  const button = { dataset: { turn: initial.turn } };
  await Promise.all([action("endTurn", button), action("endTurn", button)]);
  assert.equal(combat.turn, 1);
  assert.equal(ready(), false);
  guard.visible = false;
  const next = await planner._prepareContext();
  assert.ok(next.targetPicker.missing);
  assert.ok(next.maneuverEditing);
  assert.match(next.phase.label, /Turn complete/);
});

const queued = { maneuver: "move_and_attack", targetId: "guard",
  route: { origin: { x: 0, y: 0, elevation: 0, level: null }, points: [{ x: 3, y: 0 }] } };

test("automatic confirmation plays one route then opens one attack, even on double click", async () => {
  const { action, planner, calls, combat, warnings } = await setup(queued);
  action("use");
  assert.equal((await planner._prepareContext()).automatic, true);
  await Promise.all([action("confirm"), action("confirm")]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(calls, ["move_and_attack", "move", "target", "attack"]);
  assert.equal(combat.turn, 0);
  assert.equal((await planner._prepareContext()).hasRoute, false);
});

test("manual preference persists and a changed live maneuver can be restored without replay", async () => {
  const { action, planner, calls, automatic, toggle, token } = await setup(queued);
  action("use");
  toggle(false);
  await action("confirm");
  assert.equal(automatic(), false);
  assert.deepEqual(calls, ["move_and_attack"]);
  token.actor.system.conditions.maneuver = "attack";
  const blocked = await planner._prepareContext();
  assert.ok(blocked.restore);
  assert.match(blocked.moveHint, /Restore/);
  assert.match(blocked.buttons[0].reason, /Restore/);
  await action("restore");
  assert.equal((await planner._prepareContext()).canMove, true);
  await action("move");
  await action("roll", { dataset: { action: "roll" } });
  assert.deepEqual(calls, ["move_and_attack", "move_and_attack", "move", "target", "attack"]);
});

test("paused confirmation leaves actions manual after resume", async () => {
  const { action, planner, calls } = await setup(queued);
  game.paused = true;
  action("use");
  await action("confirm");
  assert.match((await planner._prepareContext()).moveHint, /Resume/);
  game.paused = false;
  assert.equal((await planner._prepareContext()).canMove, true);
  assert.deepEqual(calls, ["move_and_attack"]);
});

test("a suggested approach never moves a token or rolls from a hypothetical endpoint", async () => {
  const { action, guard, planner, calls, warnings } = await setup({ ...queued, route: null });
  guard.document.getCenterPoint = () => ({ x: 4, y: 0 });
  action("use");
  assert.ok((await planner._prepareContext()).selected.route);
  await action("confirm");
  assert.deepEqual(calls, ["move_and_attack"]);
  assert.match(warnings[0], /reach/);
  assert.match((await planner._prepareContext()).executionHint, /Plot path/);
});

test("navigation opens the picker, help and advanced panels without changing the draft", async () => {
  const { action, planner, initial, calls } = await setup({});
  const jump = id => action("jump", { dataset: { id } });
  assert.deepEqual(initial.navigation.steps.map(step => step.id), ["plan", "target", "move", "attack"]);
  assert.equal(initial.navigation.next.id, "target");
  jump("target");
  assert.ok((await planner._prepareContext()).targetPicker.open);
  action("target", { dataset: { id: "guard" } });
  jump("help");
  assert.ok((await planner._prepareContext()).helpOpen);
  jump("compare");
  const result = await planner._prepareContext();
  assert.equal(result.helpOpen, false);
  assert.equal(result.advanced, true);
  assert.equal(result.comparison.open, true);
  assert.equal(result.target.id, "guard");
  assert.equal(result.selected.id, initial.selected.id);
  assert.equal(result.navigation.next, undefined);
  assert.deepEqual(calls, []);
});

test("Use suggested path queues once and leaves movement and confirmation under player control", async () => {
  const { action, planner, token, guard, calls } = await setup({ ...queued, route: null });
  guard.document.getCenterPoint = () => ({ x: 4, y: 0 });
  const preview = await planner._prepareContext();
  assert.equal(preview.navigation.next.id, "move");
  const button = { dataset: { route: preview.suggestion } };
  action("suggest", button);
  action("suggest", button);
  const result = await planner._prepareContext();
  assert.equal(result.waypoints, 1);
  assert.ok(result.navigation.steps.find(step => step.id === "move").complete);
  assert.equal(result.selected.queued.endpoint.x, 3);
  assert.equal(token.document.x, 0);
  assert.deepEqual(calls, []);
  action("use");
  await action("confirm");
  assert.deepEqual(calls, ["move_and_attack", "move", "target", "attack"]);
});

test("a stale or obstructed preview cannot be queued", async () => {
  const { action, planner, token, guard, calls, warnings } = await setup({ ...queued, route: null });
  guard.document.getCenterPoint = () => ({ x: 4, y: 0 });
  const button = { dataset: { route: (await planner._prepareContext()).suggestion } };
  guard.document.getCenterPoint = () => ({ x: 5, y: 0 });
  action("suggest", button);
  assert.match(warnings[0], /changed/);
  guard.document.getCenterPoint = () => ({ x: 4, y: 0 });
  token.constrainMovementPath = path => [path, true];
  action("suggest", button);
  assert.match(warnings[1], /blocked/);
  assert.equal((await planner._prepareContext()).hasRoute, false);
  assert.deepEqual(calls, []);
});

test("invalid endpoint stops automatic movement but allows a manual move", async () => {
  const { action, calls, warnings, planner } = await setup({ ...queued,
    route: { ...queued.route, points: [{ x: 2, y: 0 }] } });
  action("use");
  await action("confirm");
  assert.match(warnings[0], /Outside melee reach/);
  assert.deepEqual(calls, ["move_and_attack"]);
  assert.ok((await planner._prepareContext()).canMove);
  await action("move");
  assert.deepEqual(calls, ["move_and_attack", "move"]);
});

test("a Move plan ignores an old attack target and does not roll", async () => {
  const { action, calls, guard } = await setup({ ...queued, maneuver: "move" });
  GURPS.Maneuvers = { getAllInPlayData: () => ({ move: { flags: { gurps: { move: "full" } } } }),
    getManeuver: () => ({ flags: { gurps: { move: "full" } } }) };
  guard.visible = false;
  action("use");
  await action("confirm");
  assert.deepEqual(calls, ["move", "move"]);
});

test("automatic and manual attacks read current modifiers, respect target permissions and leave damage untouched", async () => {
  const { action, token, guard, planner, toggle } = await setup({
    targetId: "guard", attackChoices: { options: ["telegraphic"], situational: -1 }
  });
  const sent = [];
  const originalGet = game.settings.get;
  game.settings.get = (scope, key) => key === "use-tagged-modifiers"
    ? { autoAdd: true, allAttackRolls: "hit", allMeleeRolls: "melee" } : originalGet(scope, key);
  GURPS.performAction = data => sent.push(data);
  GURPS.ModifierBucket = { modifierStack: { modifierList: [{ modint: -2, desc: "visibility" }] } };
  token.actor.system.conditions.self = { modifiers: ["-1 shock #hit"] };
  guard.actor.system.conditions = { target: { modifiers: ["+2 size #hit @sizemod"] } };
  const hidden = await planner._prepareContext();
  assert.equal(hidden.selected.roll.skill, 14);
  assert.match(hidden.details.warnings.join(" "), /Private target/);
  assert.doesNotMatch(hidden.details.breakdown, /size/);
  guard.actor.testUserPermission = () => true;
  action("use");
  toggle(true);
  const visible = await planner._prepareContext();
  assert.equal(visible.selected.roll.skill, 16);
  assert.match(visible.details.breakdown, /size \+2/);
  await action("confirm");
  assert.equal(sent[0].mod, "3");
  GURPS.ModifierBucket.modifierStack.modifierList = [];
  assert.match((await planner._prepareContext()).forecastLabel, /Skill 18/);
  await action("roll", { dataset: { action: "roll" } });
  await action("damage", { dataset: { action: "damage" } });
  assert.equal(sent[1].mod, "3");
  assert.equal(sent[2].type, "attackdamage");
  assert.equal(sent[2].mod, undefined);
});

test("a maneuver tag added during confirmation replaces the draft handoff after movement", async () => {
  const { action, token, planner } = await setup(queued);
  game.settings.get = (_, key) => key === "use-tagged-modifiers"
    ? { autoAdd: true, allMeleeRolls: "melee" } : "off";
  const sent = [];
  GURPS.performAction = data => sent.push(data);
  token.setManeuver = id => {
    token.actor.system.conditions = { maneuver: id, usermods: ["-4 moving *Max:9 #melee #maneuver @man:move_and_attack"] };
  };
  action("use");
  assert.equal((await planner._prepareContext()).selected.roll.handoff.mod, "-4");
  await action("confirm");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].mod, undefined);
  assert.match((await planner._prepareContext()).forecastLabel, /Skill 9/);
});

for (const interruption of ["blocked", "short", "hidden", "turn", "range", "paused", "maneuver"]) {
  test(`automatic attack stops on interruption: ${interruption}`, async () => {
    const { action, token, calls, guard, combat, planner } = await setup(queued);
    action("use");
    if (interruption === "blocked") token.constrainMovementPath = path => [path, true];
    token.document.move = function () {
      calls.push("move");
      this.x = interruption === "short" ? 2 : 3;
      if (interruption === "hidden") guard.visible = false;
      if (interruption === "turn") combat.nextTurn();
      if (interruption === "range") guard.document.getCenterPoint = () => ({ x: 8, y: 0 });
      if (interruption === "paused") game.paused = true;
      if (interruption === "maneuver") token.actor.system.conditions.maneuver = "attack";
      return true;
    };
    await action("confirm");
    assert.deepEqual(calls, interruption === "blocked" ? ["move_and_attack"] : ["move_and_attack", "move"]);
    const context = await planner._prepareContext();
    if (interruption === "blocked") assert.match(context.moveHint, /blocked/);
    if (interruption === "short") assert.match(context.status, /stopped/);
  });
}
