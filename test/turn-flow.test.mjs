import assert from "node:assert/strict";
import test from "node:test";
import { ROLL_CHECK } from "../scripts/maneuver-effects.mjs";
import { check, outcome, notifyContest } from "../scripts/contests.mjs";
import { notifyDefense } from "../scripts/active-defense.mjs";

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
  return { action, initial, planner, combat, guard, token, calls, warnings, settings, hooks, ready: () => ready,
    edit: (step, name, value, spell) => change({ target: { name, value, checked: value === true, dataset: { step, spell } } }),
    automatic: () => automatic, toggle: checked => change({ target: { name: "autoExecute", checked } }),
    chooseManeuver: value => change({ target: { name: "maneuver", value } }) };
}

test("Foundry target events update the open planner without calling setTarget", async () => {
  const { planner, hooks, guard, calls, action } = await setup({});
  planner.rendered = true;
  game.user.targets = new Set([guard]);
  hooks.targetToken(game.user, guard, true);
  await Promise.resolve();
  assert.equal((await planner._prepareContext()).target.token, guard);
  game.user.targets.clear();
  hooks.targetToken(game.user, guard, false);
  await Promise.resolve();
  assert.ok(!(await planner._prepareContext()).target);
  action("target", { dataset: { id: guard.id } });
  assert.equal((await planner._prepareContext()).target.token, guard);
  assert.deepEqual(calls, []);
});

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

async function setupParticipants() {
  const world = await setupHolds();
  const { pc, foe, combat, token, guard, action, planner } = world;
  Object.assign(token, { id: "hero", name: "Aldric", visible: true });
  canvas.tokens.placeables.push(token);
  guard.document.parent = canvas.scene;
  guard.document.getFlag = () => undefined;
  guard.actor.name = "Guard";
  guard.actor.system.conditions = { maneuver: "attack" };
  pc.parent = combat;
  foe.parent = combat;
  combat.turns.push(foe);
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
  return Object.assign(world, { totals, select, contest });
}

async function setupContest(mode = "quick", kind = "grapple") {
  const world = await setupParticipants();
  const { chooseManeuver, edit, action } = world;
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
  return world;
}

async function setupWait(mode = "assisted", trigger = "move", response = "attack") {
  const w = await setupParticipants();
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "waitMode" ? mode : read(scope, key);
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, wait: { flags: { gurps: { move: "none" } } } }) };
  const rolls = [];
  GURPS.performAction = data => { rolls.push(data); return w.cancel ? false : true; };
  const notes = [];
  ui.notifications.info = note => notes.push(note);
  w.chooseManeuver("wait");
  w.edit("", "wait.trigger", trigger);
  w.edit("", "wait.note", "If the guard moves");
  w.edit("", "wait.response", response);
  w.edit("", "wait.modifier", "-2");
  const context = () => w.planner._prepareContext();
  const view = async () => (await context()).waiting;
  const react = async (operation, row) => {
    const current = await context();
    return w.action("waitAction", { dataset: { ...(row ?? current.waiting), turn: current.turn, operation } });
  };
  const start = async () => {
    await queueControls(w).confirm();
    assert.equal((await view())?.state, "armed");
    w.combat.turn = 1;
    w.combat.combatant = w.foe;
  };
  const moved = async () => {
    w.hooks.updateToken(w.guard.document, { x: 1 });
    await new Promise(resolve => setImmediate(resolve));
  };
  return Object.assign(w, { start, view, react, moved, rolls, context, notes });
}

test("assisted Wait saves private roll inputs, prompts once and leaves initiative unchanged", async () => {
  const w = await setupWait();
  assert.equal(w.settings.get("waitMode").default, "assisted");
  assert.ok(w.settings.get("waitMode").restricted);
  await w.start();
  assert.equal(w.pc.flags.waitReaction.modifier, undefined);
  assert.equal(w.pc.flags.waitReaction.label, undefined);
  w.chooseManeuver("attack");
  w.edit("", "wait.modifier", "4");
  w.action("target", { dataset: { id: "" } });
  await w.moved();
  const row = await w.view();
  assert.equal(row.state, "ready");
  assert.equal(row.skill, 12);
  await w.moved();
  assert.equal((await w.view()).revision, row.revision);
  assert.equal(w.rolls.length, 0);
  await Promise.all([w.react("execute", row), w.react("execute", row)]);
  await w.react("execute", row);
  assert.equal(w.rolls.length, 1);
  assert.equal(w.rolls[0].mod, "-2");
  assert.equal(w.rolls[0].itemPath, "@system.melee.a");
  assert.equal(w.combat.combatant, w.foe);
  assert.equal(w.combat.turn, 1);
  assert.ok(!await w.view());
});

test("manual Wait ignores movement and handles a canceled roll without spending the reaction", async () => {
  const w = await setupWait("manual");
  await w.start();
  await w.moved();
  assert.equal((await w.view()).state, "armed");
  await w.react("declare");
  const first = await w.view();
  w.cancel = true;
  await w.react("execute");
  const retry = await w.view();
  assert.equal(retry.state, "ready");
  assert.notEqual(retry.revision, first.revision);
  w.cancel = false;
  await w.react("execute", first);
  assert.equal(w.rolls.length, 1);
  await w.react("execute");
  assert.equal(w.rolls.length, 2);
});

test("a later initiative keeps Wait across the round boundary and expires on the waiting combatant's own initiative", async () => {
  const w = await setupWait("assisted", "turn", "table");
  w.combat.turns.reverse();
  w.combat.turn = 1;
  await queueControls(w).confirm();
  assert.equal((await w.view()).state, "armed");
  w.combat.round++;
  w.combat.turn = 0;
  w.combat.combatant = w.foe;
  w.hooks.updateCombat(w.combat, { round: w.combat.round, turn: 0 });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok((await w.view()).execute);
  w.combat.turn = 1;
  w.combat.combatant = w.pc;
  assert.equal(await w.view(), null);
});

test("an attack Wait requires a target but can arm before the target comes into range", async () => {
  const w = await setupWait();
  w.action("target", { dataset: { id: "" } });
  assert.equal((await w.context()).canUse, false);
  w.guard.document.getCenterPoint = () => ({ x: 8, y: 0 });
  w.action("target", { dataset: { id: "guard" } });
  await w.start();
  await w.moved();
  assert.match((await w.view()).reason, /reach/i);
  await w.react("execute");
  assert.equal(w.rolls.length, 0);
  w.guard.document.getCenterPoint = () => ({ x: 1, y: 0 });
  await w.react("execute");
  assert.equal(w.rolls.length, 1);
});

test("GM approval blocks player execution and rejects old requests after a reset", async () => {
  const w = await setupWait("gm");
  await w.start();
  await w.moved();
  const pending = await w.view();
  assert.equal(pending.state, "pending");
  await w.react("approve");
  await w.react("execute");
  assert.equal(w.rolls.length, 0);
  await w.react("reset");
  game.user.isGM = true;
  await w.react("approve", pending);
  assert.equal((await w.view()).state, "armed");
  game.user.isGM = false;
  await w.react("declare");
  assert.equal((await w.view()).state, "pending");
  game.user.isGM = true;
  await w.react("approve");
  game.user.isGM = false;
  await w.react("execute");
  assert.equal(w.rolls.length, 1);
});

test("Wait ignores hidden movement, rechecks the live target and expires at the next turn", async () => {
  const w = await setupWait();
  await w.start();
  w.guard.visible = false;
  await w.moved();
  assert.equal((await w.view()).state, "armed");
  w.guard.visible = true;
  await w.moved();
  const ready = await w.view();
  game.paused = true;
  await w.react("execute");
  game.paused = false;
  w.guard.visible = false;
  await w.react("execute");
  assert.equal(w.rolls.length, 0);
  w.guard.visible = true;
  w.combat.round++;
  w.combat.turn = 0;
  w.combat.combatant = w.pc;
  await w.react("execute", ready);
  assert.ok(!await w.view());
  assert.ok((await w.context()).canUse);
  assert.equal(w.rolls.length, 0);
});

test("turn and maneuver events only suggest a matching Wait, and table responses require confirmation", async () => {
  for (const kind of ["turn", "maneuver"]) {
    const w = await setupWait("assisted", kind, "table");
    await w.start();
    await w.moved();
    assert.equal((await w.view()).state, "armed");
    if (kind === "turn") w.hooks.updateCombat(w.combat, { turn: 1 });
    else w.hooks.updateActor(w.guard.actor, { system: { conditions: { maneuver: "attack" } } });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal((await w.view()).state, "ready");
    await w.react("finish");
    assert.ok(!await w.view());
    assert.equal(w.rolls.length, 0);
  }
});

async function setupDefense() {
  const world = await setupParticipants();
  const { guard, edit, action, planner, select } = world;
  edit("", "grapplingEnabled", false);
  edit("", "requestDefense", true);
  Object.assign(guard.actor.system, { currentdodge: 9, equippedparry: "11F", equippedblock: 10 });
  const sent = [];
  GURPS.performAction = data => {
    sent.push(data);
    if (data.type === "attack") {
      GURPS.lastTargetedRolls = { hero: { fromUser: game.user.id, thing: "Broadsword", ...world.attackResult } };
      return world.hit ?? true;
    }
    if (["attackdamage", "damage", "deriveddamage"].includes(data.type)) return true;
    if (world.canceled) return false;
    data[ROLL_CHECK].rolled = true;
    return world.defended ?? true;
  };
  const view = async incoming => {
    if (incoming !== undefined) await select(incoming);
    return (await planner._prepareContext()).defenseRequest;
  };
  const defend = (operation, id) => action("defend", { dataset: { id, operation } });
  return Object.assign(world, { view, sent, defend }, queueControls(world));
}

test("Game Aid maneuver effects prompt the owner, ignore unrelated changes and allow GM dismissal", async () => {
  const w = await setupWait("gm", "maneuver");
  await w.start();
  const effect = { parent: w.guard.actor, statuses: new Set(["maneuver"]) };
  w.hooks.updateActiveEffect(effect, { img: "changed" });
  assert.equal((await w.view()).state, "armed");
  w.hooks.updateActiveEffect(effect, { flags: { gurps: { name: "attack" } } });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await w.view()).state, "pending");
  w.hooks.updateCombatant(w.pc, { flags: { "gurps-combat-oracle": w.pc.flags } });
  assert.ok(w.notes.some(note => note.includes("Awaiting GM approval")));
  game.user.isGM = true;
  await w.react("dismiss");
  w.hooks.createActiveEffect(effect);
  assert.ok(!await w.view());
});

test("Ready opens the sheet only on request and remains available until marked resolved", async () => {
  const w = await setupWait("manual", "manual", "ready");
  let opened = 0;
  w.token.actor.sheet = { render() { opened++; } };
  await w.start();
  await w.react("sheet");
  assert.equal(opened, 0);
  await w.react("declare");
  await w.react("sheet");
  assert.equal(opened, 1);
  assert.ok((await w.view()).execute);
  await w.react("finish");
  assert.ok(!await w.view());
  assert.equal(w.combat.combatant, w.foe);
});

test("an incoming request uses the native off-turn roll with the attack adjustment once", async () => {
  const world = await setupDefense();
  const { pc, foe, confirm, view, sent, defend } = world;
  await confirm();
  const incoming = await view(true);
  assert.ok(incoming.canReply);
  assert.deepEqual(incoming.choices.map(row => row.score), [9, 11, 10]);
  const notices = [];
  ui.notifications.info = text => notices.push(text);
  notifyDefense(pc, { flags: { "gurps-combat-oracle": pc.flags } });
  assert.match(notices[0], /Guard/);
  await Promise.all([defend("parry", incoming.id), defend("dodge", incoming.id)]);
  await defend("block", incoming.id);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].attribute, "Parry");
  assert.equal(sent[1].mod, "-1");
  assert.equal(foe.flags.defenseReply.parry, 1);
  assert.equal((await view(false)).status, "Defended");
  notifyDefense(foe, { flags: { "gurps-combat-oracle": foe.flags } });
  assert.equal(notices.length, 2);
  assert.equal(world.combat.turn, 0);
});

test("retreat and posture show effective scores and only spend a retreat after a completed defense", async () => {
  const { confirm, view, edit, defend, sent, foe, pc, guard } = await setupDefense();
  await confirm();
  const { id } = await view(true);
  edit(id, "defense.retreat", true);
  edit(id, "defense.posture", "-2");
  edit(id, "defense.other", "1");
  const row = await view();
  assert.deepEqual(row.choices.map(o => o.effective), [10, 12, 9]);
  assert.equal(row.choices[0].chance, "50%");
  assert.match(row.choices[1].breakdown, /retreat \+3/);
  edit(id, "defense.fencing", false);
  assert.equal((await view()).choices[1].effective, 10);
  GURPS.performAction = data => { sent.push(data); return false; };
  await defend("parry", id);
  assert.equal(foe.flags.defenseReply, undefined);
  assert.equal(sent.at(-1).mod, "-1");
  guard.actor.system.conditions.maneuver = "move_and_attack";
  assert.match((await view()).retreatReason, /maneuver/i);
  assert.match((await view()).choices[1].reason, /maneuver/i);
  guard.actor.system.conditions.maneuver = "attack";
  GURPS.performAction = () => true;
  await defend("parry", id);
  assert.equal(foe.flags.defenseReply.retreatFrom, pc.id);
  assert.equal(foe.flags.defenseReply.posture, undefined);
});

test("defense counts use the larger source, reset edits by request and defer matching adjustments to Game Aid", async () => {
  const { confirm, view, edit, defend, sent, guard, action } = await setupDefense();
  await confirm();
  const first = await view(true);
  edit(first.id, "defense.other", "2");
  await defend("parry", first.id);
  await view(false);
  await action("roll", { dataset: { action: "roll" } });
  guard.document.getFlag = (_, key) => key === "tokenActions" ? { totalParries: 2 } : undefined;
  const next = await view(true);
  assert.equal(next.edits.other, 0);
  edit(first.id, "defense.other", "6");
  edit(next.id, "defense.repeat", true);
  edit(next.id, "defense.rate", "-2");
  let parry = (await view()).choices[1];
  assert.equal(parry.total, 2);
  assert.equal(parry.effective, 6);
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "use-tagged-modifiers"
    ? { autoAdd: true, allDefenseRolls: "defense", allParryRolls: "parry" } : read(scope, key);
  guard.actor.system.conditions.self = { modifiers: ["-2 prone #defense", "-4 repeated parry #parry"] };
  GURPS.ModifierBucket = { modifierStack: { modifierList: [{ desc: "test", modint: 1 }, { tagged: true, modint: -4 }] } };
  edit(next.id, "defense.posture", "-2");
  parry = (await view()).choices[1];
  assert.equal(parry.effective, 5);
  assert.match(parry.breakdown, /GCO skipped/);
  await defend("parry", next.id);
  assert.equal(sent.at(-1).mod, "-1");
});

test("retreat eligibility respects the source, attack kind and initiative cycle", async () => {
  const { confirm, view, pc, foe } = await setupDefense();
  await confirm();
  foe.flags.defenseReply = { cycle: 0, retreatFrom: "someone-else" };
  assert.match((await view(true)).retreatReason, /another attacker/);
  foe.flags.defenseReply.retreatFrom = pc.id;
  assert.equal((await view()).retreatReason, "");
  foe.flags.defenseReply = { cycle: -1, retreatFrom: "someone-else" };
  assert.equal((await view()).retreatReason, "");
  pc.flags.defenseRequest.ranged = true;
  assert.match((await view()).retreatReason, /Ranged/);
});

test("an item-specific parry penalty warns without sending a second penalty when tags are enabled", async () => {
  const { confirm, view, guard, edit, defend, sent } = await setupDefense();
  await confirm();
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "use-tagged-modifiers" ? { autoAdd: true, allParryRolls: "parry" } : read(scope, key);
  guard.document.getFlag = () => ({ totalParries: 1, currentParry: { a: { currentPenalty: -4 } } });
  const { id } = await view(true);
  edit(id, "defense.repeat", true);
  assert.match((await view()).choices[1].breakdown, /Check item penalty/);
  await defend("parry", id);
  assert.equal(sent.at(-1).mod, "-1");
});

test("a canceled defense remains open, a failed roll resolves and repeated blocks reset on initiative", async () => {
  const world = await setupDefense();
  const { confirm, view, defend, action, combat } = world;
  await confirm();
  const { id } = await view(true);
  world.canceled = true;
  await defend("block", id);
  assert.ok((await view()).pending);
  world.canceled = false;
  world.defended = false;
  await defend("block", id);
  assert.equal((await view(false)).status, "Hit");
  await action("roll", { dataset: { action: "roll" } });
  const next = await view(true);
  assert.equal(next.choices[2].reason, "Limit reached");
  await defend("block", id);
  assert.ok((await view()).pending);
  combat.round++;
  assert.equal(await view(), null);
  await view(false);
  await confirm();
  assert.equal((await view(true)).choices[2].total, 0);
});

test("a queue waits for the matching response and branches on a defended attack without repeating it", async () => {
  const { change, edit, confirm, run, view, defend, sent, queue } = await setupDefense();
  change("add");
  edit("", "requestDefense", false);
  change("add");
  change("condition", 1, "failure");
  await confirm();
  assert.equal((await queue()).waiting, "pending");
  await run("resume", 0);
  assert.equal(sent.length, 1);
  const { id } = await view(true);
  await defend("dodge", id);
  await view(false);
  assert.equal((await queue()).waiting, "defended");
  await run("resume", 0);
  const rows = (await queue()).rows;
  assert.deepEqual(rows.map(row => row.result), ["defended", "success"]);
  assert.equal(rows[0].damage, false);
  assert.equal(sent.length, 3);
});

test("critical results bypass the response and GM rulings can be cleared", async () => {
  const world = await setupDefense();
  world.attackResult = { isCritSuccess: true };
  await world.confirm();
  const row = await world.view(true);
  assert.equal(row.result, "hit");
  assert.ok(!row.canReply);
  await world.defend("defended", row.id);
  assert.equal((await world.view()).result, "hit");
  game.user.isGM = true;
  await world.defend("defended", row.id);
  assert.equal((await world.view()).result, "defended");
  await world.defend("reset", row.id);
  assert.equal((await world.view()).result, "hit");
});

test("native restrictions, manual decline and hidden or expired requests are respected", async () => {
  const { confirm, view, defend, guard, token, sent, combat } = await setupDefense();
  await confirm();
  guard.document.getFlag = () => ({ canDefend: false });
  const row = await view(true);
  assert.ok(row.choices.every(choice => choice.reason));
  await defend("dodge", row.id);
  assert.equal(sent.length, 1);
  token.visible = false;
  assert.equal(await view(), null);
  await defend("none", row.id);
  token.visible = true;
  assert.ok((await view()).pending);
  await defend("none", row.id);
  assert.equal((await view()).response, "No defense");
  combat.turn++;
  assert.equal(await view(), null);
});

test("misses, blind rolls and private modes do not send defense requests", async () => {
  const world = await setupDefense();
  world.hit = false;
  await world.confirm();
  assert.equal(await world.view(), null);
  world.hit = true;
  world.attackResult = { isBlind: true };
  await world.action("roll", { dataset: { action: "roll" } });
  assert.equal(await world.view(), null);
  game.settings.get = () => "blindroll";
  await world.action("roll", { dataset: { action: "roll" } });
  assert.equal(world.sent.length, 2);
  assert.equal(await world.view(), null);
});

test("a completed attack is not retried when a defense request cannot be saved", async () => {
  const world = await setupDefense();
  world.pc.setFlag = () => false;
  world.change("add");
  world.change("add");
  await world.confirm();
  const queue = await world.queue();
  assert.equal(queue.done, 1);
  assert.equal(queue.rows[0].result, "unresolved");
  assert.equal(queue.retry, false);
  assert.equal(world.sent.length, 1);
  assert.match(world.warnings.at(-1), /Resolve it manually/);
});

test("a request closed during the native roll cannot receive a late reply", async () => {
  const world = await setupDefense();
  await world.confirm();
  const { id } = await world.view(true);
  GURPS.performAction = () => { delete world.pc.flags.defenseRequest; return true; };
  await world.defend("dodge", id);
  assert.equal(world.foe.flags.defenseReply, undefined);
});

test("pending and defended rolls hold back direct damage, and a GM can correct the outcome", async () => {
  const world = await setupDefense();
  const damage = () => world.action("damage", { dataset: { action: "damage" } });
  await world.confirm();
  await damage();
  assert.equal(world.sent.length, 1);
  const { id } = await world.view(true);
  await world.defend("dodge", id);
  await world.view(false);
  await damage();
  assert.equal(world.sent.length, 2);
  game.user.isGM = true;
  await world.defend("hit", id);
  await damage();
  assert.equal(world.sent.at(-1).type, "attackdamage");
});

test("defense counts include sheet use without doubling it and private defense results stay local", async () => {
  const world = await setupDefense();
  await world.confirm();
  world.guard.document.getFlag = () => ({ totalParries: 2, totalBlocks: 1, extraBlocks: 1 });
  const row = await world.view(true);
  assert.equal(row.choices[1].total, 2);
  assert.equal(row.choices[2].reason, "");
  GURPS.performAction = () => {
    GURPS.lastTargetedRolls.guard = { fromUser: game.user.id, isBlind: true };
    return true;
  };
  await world.defend("block", row.id);
  assert.ok((await world.view()).pending);
  assert.equal(world.foe.flags.defenseReply, undefined);
});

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
  assert.equal(combat.turn, 0);
  const { checklist } = await planner._prepareContext();
  assert.ok(checklist.ending);
  assert.equal(checklist.pending[0].label, "Roll attack");
  button.dataset.review = checklist.signature;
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

async function setupCaster(mode = "auto", overrides = {}) {
  const w = await setup({ spellId: "ward", spellTargetId: "guard" });
  const { token, action, edit, planner } = w;
  const system = token.actor.system;
  token.id = "caster";
  system.spells = { a: { name: "Ward", uuid: "ward", level: 15, casttime: "1 second", duration: "2 sec",
    cost: "4", maintain: "2", ...overrides } };
  system.FP = { value: 8 };
  token.actor.update = async data => { system.FP.value = data["system.FP.value"]; };
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, concentrate: {} }) };
  GURPS.findSkillSpell = () => system.spells.a;
  foundry.utils.getProperty = (obj, path) => path.split(".").reduce((data, key) => data?.[key], obj);
  const get = game.settings.get;
  game.settings.get = (scope, key) => key === "resourceMode" ? mode : get(scope, key);
  foundry.applications.api.DialogV2 = { confirm: async () => w.approve ?? true };
  const rolls = [];
  GURPS.performAction = data => {
    rolls.push(data);
    if (w.cancel) return false;
    GURPS.lastTargetedRolls = { caster: { thing: "Ward", fromUser: game.user.id, ...w.result } };
    return !w.fail;
  };
  w.chooseManeuver("concentrate");
  const view = () => planner._prepareContext();
  const cast = () => action("maneuverAction", { dataset: { id: "spell" } });
  const adjust = (field, value) => edit(field, "casting", value, "ward");
  const manage = (row, operation = "maintain") => action("activeSpell", { dataset: { id: row.ongoing[0].id, turn: row.turn, operation } });
  return Object.assign(w, queueControls(w), { view, cast, adjust, manage, rolls, fp: system.FP });
}

test("casting counts consecutive turns, holds early rolls and preserves a canceled attempt", async () => {
  const w = await setupCaster("auto", { casttime: "2 seconds" });
  await w.confirm();
  assert.equal((await w.view()).spellPlan.casting.remaining, 1);
  await w.cast();
  assert.equal(w.rolls.length, 0);
  w.combat.round++;
  await w.confirm();
  assert.equal((await w.view()).spellPlan.casting.remaining, 0);
  w.cancel = true;
  await w.cast();
  assert.equal(w.fp.value, 8);
  w.cancel = false;
  await Promise.all([w.cast(), w.cast()]);
  await w.cast();
  assert.equal(w.rolls.length, 2);
  assert.equal(w.fp.value, 5);
  const view = await w.view();
  assert.equal(view.ongoing.length, 1);
  assert.equal(view.ongoing[0].target, "Guard");
  assert.equal(view.spellPlan.casting.spent, true);
  await w.action("undoResources", { dataset: { id: view.resources.receipt.id } });
  assert.equal(w.fp.value, 8);
});

test("lost concentration clears progress and a changed target starts a new sequence", async () => {
  const w = await setupCaster("auto", { casttime: "2" });
  await w.confirm();
  w.token.document.getFlag = (_, id) => id === "maneuverInterruption" ? { combat: "combat", concentrate: 1 } : null;
  assert.equal((await w.view()).spellPlan.casting.count, 0);
  w.combat.round++;
  await w.confirm();
  assert.equal((await w.view()).spellPlan.casting.remaining, 1);
  w.combat.round++;
  await w.action("target", { dataset: { id: "" } });
  await w.confirm();
  assert.equal((await w.view()).spellPlan.casting.remaining, 1);
  await w.cast();
  assert.equal(w.rolls.length, 0);
});

test("an FP change during the native roll suppresses the second deduction", async () => {
  const w = await setupCaster();
  await w.confirm();
  GURPS.performAction = () => { w.fp.value = 5; return true; };
  await w.cast();
  assert.equal(w.fp.value, 5);
  assert.match(w.warnings.at(-1), /changed/);
  assert.equal((await w.view()).ongoing.length, 1);
});

test("Advanced shares only an opted-in spell timer, renews it on payment and removes it on dismissal", async () => {
  const w = await setupCaster("confirm");
  const doc = w.combat.combatant;
  const flags = {};
  doc.getFlag = (_, key) => flags[key];
  doc.setFlag = async (_, key, value) => { flags[key] = value; };
  doc.unsetFlag = async (_, key) => { delete flags[key]; };
  await w.confirm();
  await w.cast();
  const early = await w.view();
  const key = "spellTimer_" + early.ongoing[0].id;
  await w.manage(early, "share");
  assert.deepEqual(flags, {});
  w.action("toggleView", { dataset: { view: "advanced" } });
  await w.manage(await w.view(), "share");
  assert.deepEqual(flags, { [key]: { due: 3, upkeep: true } });
  await w.manage(await w.view(), "unshare");
  assert.deepEqual(flags, {});
  await w.manage(await w.view(), "share");
  w.combat.round += 2;
  w.approve = false;
  await w.manage(await w.view());
  assert.equal(flags[key].due, 3);
  w.approve = true;
  await w.manage(await w.view());
  assert.deepEqual(flags, { [key]: { due: 5, upkeep: true } });
  w.action("toggleView", { dataset: { view: "basic" } });
  await w.manage(await w.view(), "dismiss");
  assert.deepEqual(flags, {});
  assert.equal((await w.view()).ongoing.length, 0);
});

test("maintenance survives a maneuver change and charges only once on the due turn", async () => {
  const w = await setupCaster("confirm");
  await w.confirm();
  await w.cast();
  const early = await w.view();
  await w.manage(early);
  assert.equal(w.fp.value, 5);
  w.combat.round += 2;
  w.chooseManeuver("attack");
  const due = await w.view();
  assert.ok(!due.spellPlan && due.maintenanceDue);
  w.approve = false;
  await w.manage(due);
  assert.ok((await w.view()).maintenanceDue);
  w.approve = true;
  await Promise.all([w.manage(due), w.manage(due)]);
  await w.manage(due);
  assert.equal(w.fp.value, 4);
  assert.equal((await w.view()).ongoing[0].left, 2);
  w.combat.round += 3;
  const expired = await w.view();
  assert.ok(expired.ongoing[0].expired);
  await w.manage(expired, "dismiss");
  assert.equal((await w.view()).ongoing.length, 0);
});

test("variable spell overrides are final, active penalties and other modifiers reach the roll once", async () => {
  const w = await setupCaster("preview", { cost: "1–4", duration: "Variable" });
  assert.equal((await w.view()).spellPlan.casting.cost, null);
  w.adjust("cost", "3");
  w.adjust("duration", "10");
  w.adjust("maintain", "0");
  assert.equal((await w.view()).spellPlan.casting.cost, 3);
  await w.confirm();
  await w.cast();
  w.combat.round++;
  w.adjust("modifier", "-2");
  await w.confirm();
  assert.equal((await w.view()).spellPlan.casting.skill, 12);
  await w.cast();
  assert.equal(w.rolls[1].mod, "-3");
  assert.equal(w.fp.value, 8);
  assert.equal((await w.view()).ongoing.length, 2);
});

test("casting checks affordability, skips critical success costs and leaves failed rolls inactive", async () => {
  const w = await setupCaster();
  w.adjust("cost", "12");
  await w.confirm();
  await w.cast();
  assert.equal(w.rolls.length, 0);
  w.adjust("cost", "");
  w.result = { isCritSuccess: true };
  await w.cast();
  assert.equal(w.fp.value, 8);
  w.combat.round++;
  w.result = {};
  w.fail = true;
  await w.confirm();
  await w.cast();
  assert.equal((await w.view()).ongoing.length, 1);
  assert.equal(w.fp.value, 8);
});

async function spending(mode = "confirm", options = ["mighty"]) {
  const world = await setup({ targetId: "guard", attackChoices: { options } });
  const { actor } = world.token;
  actor.system.FP = { value: 4 };
  actor.update = async data => { actor.system.FP.value = data["system.FP.value"]; };
  const read = game.settings.get;
  game.settings.get = (scope, id) => id === "resourceMode" ? mode : read(scope, id);
  world.prompts = [];
  foundry.applications.api.DialogV2 = { confirm: async config => { world.prompts.push(config); return world.approve ?? true; } };
  GURPS.performAction = data => { world.calls.push(data.type); return true; };
  return Object.assign(world, queueControls(world), { actor,
    resources: async () => (await world.planner._prepareContext()).resources });
}

function guide(world) {
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "guidedDamage" ? true : read(scope, key);
  GURPS.parselink = () => ({ action: { type: "damage", formula: "1d+2", damagetype: "cut", costs: "*Costs 1 FP" } });
  const review = async () => (await world.planner._prepareContext()).damageReview;
  const resolve = (id, operation = "roll") => world.action("resolveDamage", { dataset: { id, operation } });
  return { review, resolve };
}

test("guided damage remembers location and modifier, retries cancellation and only spends once", async () => {
  const world = await spending();
  const { review, resolve } = guide(world);
  assert.equal(world.settings.get("guidedDamage").default, true);
  world.guard.actor.system.hitlocations = [{ where: "Torso" }, { where: "Face", penalty: -5 }];
  world.edit("", "location", "Face");
  await world.confirm();
  const hit = await review();
  assert.equal(hit.location, "Face");
  assert.equal(hit.bonus, "+2");
  world.edit("", "location", "Torso");
  const sent = [];
  GURPS.performAction = (action, actor, event, targets) => {
    sent.push({ action, actor, targets });
    return sent.length > 1;
  };
  await resolve(hit.id);
  assert.equal((await review()).id, hit.id);
  await Promise.all([resolve(hit.id), resolve(hit.id)]);
  await resolve(hit.id);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].action.hitlocation, "Face");
  assert.equal(sent[0].action.mod, "2");
  assert.equal(sent[0].action.costs, undefined);
  assert.deepEqual(sent[0].targets, ["Guard"]);
  assert.equal(world.actor.system.FP.value, 3);
  assert.equal(world.prompts.length, 1);
  assert.ok(!await review());
});

test("guided queues pause for table defense and resume on the right branch", async () => {
  const world = await spending("preview", []);
  const { review, resolve } = guide(world);
  world.change("add");
  world.change("add");
  world.change("condition", 1, "failure");
  await world.confirm();
  assert.equal((await world.queue()).done, 1);
  await world.run("resume", 1);
  assert.equal((await world.queue()).done, 1);
  await resolve((await review()).id, "defended");
  await world.run("resume", 1);
  assert.equal((await review()).number, 2);
  await resolve((await review()).id, "skip");
  assert.deepEqual((await world.queue()).rows.map(row => row.result), ["defended", "success"]);
  assert.ok(!await review());
  assert.equal(world.calls.filter(call => call === "attack").length, 2);
});

test("shared damage respects GM overrides and advances exactly one queued attack", async () => {
  const world = await setupDefense();
  const { review, resolve } = guide(world);
  world.change("add");
  world.change("add");
  await world.confirm();
  assert.ok(!await review());
  const { id } = await world.view(true);
  await world.defend("dodge", id);
  await world.view(false);
  assert.ok(!await review());
  game.user.isGM = true;
  await world.defend("hit", id);
  const hit = await review();
  assert.ok(hit.shared);
  await world.defend("close", id);
  assert.equal((await review()).id, hit.id);
  await world.defend("defended", id);
  await resolve(hit.id);
  assert.equal(world.sent.length, 2);
  await world.defend("hit", id);
  await resolve(hit.id);
  assert.equal(world.sent.at(-1).type, "damage");
  assert.equal((await world.queue()).done, 1);
  assert.ok(!await review());
  await world.run("resume", 1);
  assert.equal(world.sent.length, 4);
});

test("a stale damage card cannot roll against a hidden target, changed sheet or later turn", async () => {
  const world = await spending();
  const { review, resolve } = guide(world);
  await world.confirm();
  const { id } = await review();
  world.guard.visible = false;
  assert.match((await review()).reason, /unavailable/i);
  await resolve(id);
  world.guard.visible = true;
  world.actor.system.melee.a.damage = "3d cut";
  assert.match((await review()).reason, /changed/i);
  await resolve(id);
  world.actor.system.melee.a.damage = "1d+2 cut";
  world.combat.round++;
  await resolve(id);
  assert.ok(!await review());
  assert.ok(!world.calls.includes("damage"));
});

test("a blind roll does not expose the result through the damage prompt", async () => {
  const world = await spending();
  const { review } = guide(world);
  const get = game.settings.get;
  game.settings.get = (scope, key) => key === "rollMode" ? "blindroll" : get(scope, key);
  await world.confirm();
  assert.ok(!await review());
  assert.match(world.warnings.at(-1), /Blind roll/);
});

test("a missed attack never offers guided damage", async () => {
  const world = await setupDefense();
  const { review } = guide(world);
  world.hit = false;
  await world.confirm();
  assert.ok(!await review());
  assert.ok(!(await world.planner._prepareContext()).buttons.some(row => row.id === "damage" && row.visible));
});

test("resource modes are world settings, default to confirmation, and undo is single-use", async () => {
  const { settings, confirm, prompts, actor, action, resources } = await spending();
  const config = settings.get("resourceMode");
  assert.equal(config.scope, "world");
  assert.ok(config.restricted);
  assert.equal(config.default, "confirm");
  assert.equal((await resources()).projected[0].remaining, 3);
  await confirm();
  assert.equal(prompts.length, 1);
  assert.equal(actor.system.FP.value, 3);
  await action("damage", { dataset: { action: "damage" } });
  assert.equal(prompts.length, 1);
  const button = { dataset: { id: (await resources()).receipt.id } };
  await Promise.all([action("undoResources", button), action("undoResources", button)]);
  assert.equal(actor.system.FP.value, 4);
  assert.equal((await resources()).receipt, undefined);
});

test("preview and dismissed confirmation never spend FP", async () => {
  for (const mode of ["preview", "confirm"]) {
    const world = await spending(mode);
    world.approve = false;
    await world.confirm();
    assert.equal(world.actor.system.FP.value, 4);
    assert.equal(world.prompts.length, mode === "preview" ? 0 : 1);
  }
});

test("queued per-strike FP is charged once per completed roll, and turn costs only once", async () => {
  for (const [options, cost] of [[["rapid", "flurry"], 2], [["giantStep"], 1]]) {
    const world = await spending("auto", options);
    world.change("add");
    world.change("add");
    assert.equal((await world.resources()).projected[0].amount, cost);
    await world.confirm();
    assert.equal(world.actor.system.FP.value, 4 - cost);
    assert.equal((await world.queue()).done, 2);
    assert.equal(world.prompts.length, 0);
  }
});

test("an FP shortage warns in advance and stops the queue without a negative balance", async () => {
  const world = await spending("auto");
  world.actor.system.FP.value = 1;
  world.change("add");
  world.change("add");
  assert.ok((await world.resources()).projected[0].short);
  await world.confirm();
  assert.equal((await world.queue()).done, 1);
  assert.equal(world.actor.system.FP.value, 0);
  assert.match((await world.queue()).message, /Insufficient/);
});

test("external changes before payment or undo cannot be overwritten", async () => {
  for (const timing of ["roll", "dialog", "undo"]) {
    const world = await spending();
    const fp = world.actor.system.FP;
    if (timing === "roll") GURPS.performAction = () => { fp.value = 3; return true; };
    if (timing === "dialog") foundry.applications.api.DialogV2.confirm = () => { fp.value = 3; return true; };
    await world.confirm();
    const { receipt } = await world.resources();
    if (timing === "undo") {
      fp.value = 2;
      await world.action("undoResources", { dataset: { id: receipt.id } });
      assert.equal(fp.value, 2);
    } else {
      assert.equal(receipt, undefined);
      assert.equal(fp.value, 3);
    }
  }
});

test("a linked nested stack and readiness change on a completed miss, never on cancellation", async () => {
  const world = await setupBow([true, true]);
  const { actor } = world.token;
  const item = { name: "Arrows", count: "4", uuid: "stack" };
  actor.system.equipment = { carried: { bag: { contains: { a: item } } } };
  actor.updateEqtCount = (path, next) => {
    assert.equal(path, "system.equipment.carried.bag.contains.a");
    item.count = next;
  };
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "resourceMode" ? "auto" : read(scope, key);
  const view = async () => (await world.planner._prepareContext()).resources;
  const first = await view();
  world.edit("", "ammoLink", first.supplies[0].id);
  world.edit(first.entries[0].key, "equipmentState", "ready");
  const perform = GURPS.performAction;
  GURPS.performAction = data => data.type === "attack" ? false : perform(data);
  await queueControls(world).confirm();
  assert.equal(item.count, "4");
  assert.equal((await view()).entries[0].state, "ready");
  GURPS.performAction = data => { data[ROLL_CHECK].rolled = true; return false; };
  await world.action("roll", { dataset: { action: "roll" } });
  assert.equal(item.count, 3);
  assert.equal((await view()).entries[0].state, "spent");
  await world.action("undoResources", { dataset: { id: (await view()).receipt.id } });
  assert.equal(item.count, 4);
});

function queueControls({ action, planner, initial }) {
  const queue = async () => (await planner._prepareContext()).queue;
  const change = (operation, index, value) => action("queueEdit", { dataset: { operation, index }, value });
  const run = (operation, index) => action("queueRun", { dataset: { operation, index, turn: initial.turn } });
  const confirm = async () => { action("use"); await action("confirm"); };
  return { queue, change, run, confirm };
}

test("the queue moves once and rolls distinct targets, locations, checks and modifiers in edited order", async () => {
  const world = await setup(queued);
  const { guard, token, action, edit, calls } = world;
  const { queue, change, confirm } = queueControls(world);
  const system = token.actor.system;
  const second = { ...guard, id: "second", name: "Second", setTarget: () => calls.push("second"),
    actor: { system: { hitlocations: { a: { where: "Face", penalty: -5 } } } } };
  canvas.tokens.placeables.push(second);
  change("add");
  system.melee.b = { ...system.melee.a, name: "Other" };
  foundry.utils.getProperty = (actor, path) => path.split(".").reduce((obj, key) => obj?.[key], actor);
  GURPS.findAttack = (_, label) => label.startsWith("Other") ? system.melee.b : system.melee.a;
  GURPS.performAction = data => { calls.push([data.itemPath, data.mod]); return true; };
  action("target", { dataset: { id: "second" } });
  edit("", "attack", "melee.b");
  edit("", "situational", "-1");
  change("add");
  change("up", 1);
  change("load", 1);
  edit("", "situational", "-2");
  change("replace", 1);
  change("add");
  change("remove", 2);
  assert.match((await queue()).rows[0].description, /Other.*Second.*Face/);
  await confirm();
  assert.deepEqual(calls, ["move_and_attack", "move", "second", ["@system.melee.b", "-10"], "target", ["@system.melee.a", "-6"]]);
  assert.equal((await queue()).done, 2);
});

test("a canceled check retries once, a completed miss branches and skips do not replay", async () => {
  const world = await setup({ targetId: "guard", attackChoices: { options: ["rapid"], rapidCount: 3 } });
  const { queue, change, run, confirm } = queueControls(world);
  const attempts = [];
  GURPS.performAction = data => {
    attempts.push(data.mod);
    if (attempts.length === 2) data[ROLL_CHECK].rolled = true;
    return attempts.length > 2;
  };
  change("fill");
  change("condition", 1, "failure");
  change("condition", 2, "failure");
  await confirm();
  assert.equal((await queue()).done, 0);
  await Promise.all([run("resume", 0), run("resume", 0)]);
  assert.deepEqual((await queue()).rows.map(row => row.result), ["failure", "success", "skipped"]);
  await run("resume", 0);
  assert.deepEqual(attempts, ["-12", "-12", "-12"]);
});

test("pause, skip and cancel preserve finished steps and never end the turn", async () => {
  const world = await setup({ targetId: "guard", attackChoices: { options: ["dual"] } });
  const { queue, change, run, confirm } = queueControls(world);
  change("fill");
  change("add");
  assert.equal((await queue()).rows.length, 3);
  let release;
  GURPS.performAction = () => new Promise(resolve => { release = resolve; });
  const running = confirm();
  await new Promise(resolve => setImmediate(resolve));
  await run("pause", 0);
  release(true);
  await running;
  assert.equal((await queue()).done, 1);
  await run("skip", 1);
  await run("cancel", 2);
  assert.deepEqual((await queue()).rows.map(row => row.result), ["success", "skipped", "canceled"]);
  assert.equal(world.combat.turn, 0);
});

test("each queued bow attack checks preparation before rolling and stops at a failed check", async () => {
  const world = await setupBow([true, true, false, true, true]);
  const { queue, change, confirm, run } = queueControls(world);
  change("add");
  change("add");
  await confirm();
  assert.equal((await queue()).done, 1);
  assert.deepEqual(world.calls, ["Fast-Draw (Arrow)", "Quick Ready", "target", "attack", "Fast-Draw (Arrow)"]);
  await run("resume", 1);
  assert.equal((await queue()).done, 2);
  assert.equal(world.calls.filter(item => item === "attack").length, 2);
});

test("shared Feint waits for an explicit public request and the matching result before a dependent attack", async () => {
  const world = await setupHolds();
  const { chooseManeuver, edit, pc, foe, calls } = world;
  const { queue, change, confirm, run } = queueControls(world);
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, aoa_feint: {} }) };
  foundry.dice = { Roll: class { async evaluate() { return { total: 8 }; } } };
  GURPS.performAction = data => { calls.push(data.type); return true; };
  chooseManeuver("aoa_feint");
  edit("", "feintSkill", "skills.a");
  edit("", "contestMode", "quick");
  change("feint");
  change("add");
  change("condition", 1, "success");
  await confirm();
  assert.equal(pc.flags.contest, undefined);
  await run("request", 0);
  assert.equal((await queue()).waiting, "pending");
  await run("resume", 0);
  assert.equal((await queue()).done, 0);
  foe.flags.reply_pc = { id: pc.flags.contest.id, score: 10, total: 12 };
  await run("resume", 0);
  assert.deepEqual((await queue()).rows.map(row => row.result), ["success", "success"]);
  assert.deepEqual(calls, ["aoa_feint", "target", "attack"]);
});

for (const interruption of ["hidden", "turn", "paused", "sheet"]) {
  test(`queue rechecks live state after every roll · ${interruption}`, async () => {
    const world = await setup();
    const { change, confirm } = queueControls(world);
    change("add");
    change("add");
    let rolls = 0;
    GURPS.performAction = () => {
      rolls++;
      if (interruption === "hidden") world.guard.visible = false;
      if (interruption === "turn") world.combat.turn++;
      if (interruption === "paused") game.paused = true;
      if (interruption === "sheet") world.token.actor.system.melee.a.name = "Changed";
      return true;
    };
    await confirm();
    assert.equal(rolls, 1);
  });
}

test("All-Out Attack (Double) drafts reload and manual Next rolls only one action", async () => {
  const world = await setup({ targetId: "guard" });
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, aoa_double: {} }) };
  let stored;
  localStorage.setItem = (_, value) => { stored = JSON.parse(value); };
  world.chooseManeuver("aoa_double");
  const editor = queueControls(world);
  editor.change("fill");
  assert.equal(stored.queue.length, 2);
  world.chooseManeuver("attack");
  assert.equal((await editor.queue()).rows.length, 0);
  world.chooseManeuver("aoa_double");
  const reloaded = await setup(stored);
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, aoa_double: {} }) };
  GURPS.performAction = data => { reloaded.calls.push(data.type); return true; };
  const { run, queue } = queueControls(reloaded);
  reloaded.action("use");
  reloaded.toggle(false);
  await reloaded.action("confirm");
  assert.equal((await queue()).done, 0);
  await run("next", 0);
  await run("next", 0);
  assert.equal((await queue()).done, 1);
  await run("damage", 0);
  assert.deepEqual(reloaded.calls, ["aoa_double", "target", "attack", "target", "attackdamage"]);
  await run("resume", 1);
  assert.equal((await queue()).done, 2);
});

test("a solo check and an independent attack pause at the planned boundary", async () => {
  const world = await setupJudo();
  const { change, confirm, run, queue } = queueControls(world);
  GURPS.performAction = data => { world.calls.push(data.name); return true; };
  world.edit("", "grappleBase", "skills.a");
  change("add");
  world.edit("", "grapplingEnabled", false);
  change("add");
  change("condition", 1, "pause");
  await confirm();
  assert.deepEqual(world.calls, ["target", "Judo"]);
  assert.equal((await queue()).done, 1);
  await run("resume", 1);
  assert.deepEqual(world.calls, ["target", "Judo", "target", "Broadsword (Swing)"]);
});

test("queued Regular Contests follow a repeat but reject an unrelated replacement", async () => {
  const world = await setupHolds();
  const { change, confirm, run, queue } = queueControls(world);
  const { edit, action, pc, foe } = world;
  foundry.dice = { Roll: class { async evaluate() { return { total: 9 }; } } };
  edit("", "grappleBase", "skills.a");
  edit("", "contestMode", "regular");
  change("add");
  await confirm();
  await run("request", 0);
  const first = pc.flags.contest;
  foe.flags.reply_pc = { id: first.id, score: 12, total: 8 };
  await action("contest", { dataset: { operation: "repeat", id: first.id } });
  assert.notEqual(pc.flags.contest.id, first.id);
  assert.equal((await queue()).waiting, "pending");
  foe.flags.reply_pc = { id: pc.flags.contest.id, score: 12, total: 14 };
  assert.equal((await queue()).waiting, "success");
  pc.flags.contest.series = "unrelated";
  await run("resume", 0);
  assert.equal((await queue()).waiting, "missing");
  assert.equal((await queue()).done, 0);
});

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

async function injured(setting = "assisted") {
  const w = await setup({ targetId: "guard" });
  const { token, combat, hooks, action, planner } = w;
  const actor = token.actor;
  const effects = [], flags = {}, notices = [];
  const scope = "gurps-combat-oracle";
  const read = game.settings.get;
  game.settings.get = (s, k) => k === "injuryMode" ? setting : read(s, k);
  actor.system.HP = { max: 10, value: 10 };
  actor.statuses = new Set();
  actor.toggleStatusEffect = async (status, { active }) => {
    effects.push([status, active]);
    if (active) actor.statuses.add(status);
    else actor.statuses.delete(status);
  };
  const set = (object, path, value) => {
    const parts = path.split(".");
    const last = parts.pop();
    for (const part of parts) object = object[part] ??= {};
    if (last.startsWith("-=")) delete object[last.slice(2)];
    else object[last] = value;
  };
  let seq = 0;
  Object.assign(foundry.utils, { randomID: () => "event" + ++seq, setProperty: set, escapeHTML: s => s });
  ui.notifications.info = message => notices.push(message);
  actor.getFlag = (s, k) => flags[s]?.[k];
  actor.update = async changes => {
    for (const [path, value] of Object.entries(changes)) {
      assert.ok(path.startsWith("flags." + scope + ".aftermath."));
      set({ flags }, path, value);
    }
    hooks.updateActor(actor, changes);
  };
  const hp = value => {
    const changes = { system: { HP: { value } } };
    hooks.preUpdateActor(actor, changes);
    actor.system.HP.value = value;
    const hits = changes.flags?.[scope]?.aftermath.hits;
    for (const [key, hit] of Object.entries(hits ?? {})) set(flags, scope + ".aftermath.hits." + key, hit);
    hooks.updateActor(actor, changes);
  };
  const view = async () => (await planner._prepareContext()).injury;
  const choose = async (operation, key) => action("injury", { dataset: { operation, key: key ?? (await view()).key } });
  const roll = (margin, extra = {}) => {
    GURPS.parselink = name => ({ action: { name } });
    GURPS.performAction = async (data, target) => {
      assert.equal(target, actor);
      w.calls.push([data.name, data.mod]);
      if (margin === null) return false;
      data[ROLL_CHECK].rolled = true;
      GURPS.lastTargetedRolls = { [token.id]: { thing: data.name, fromUser: game.user.id, margin, ...extra } };
      return margin >= 0;
    };
  };
  return { ...w, effects, notices, actor, view, choose, hp, roll, model: { token, combat, combatant: combat.combatant } };
}

test("injury prompts follow single HP drops, ignore unrelated updates and isolate encounters", async () => {
  const w = await injured();
  const config = w.settings.get("injuryMode");
  assert.equal(config.default, "assisted");
  assert.equal(config.scope, "world");
  assert.ok(config.restricted);
  w.hp(11);
  w.hooks.preUpdateActor(w.actor, { system: { FP: { value: 2 } } });
  assert.equal(await w.view(), undefined);
  w.hp(6);
  const first = await w.view();
  assert.equal(first.hit.major, false);
  assert.equal(first.hit.shock, 4);
  w.hp(0);
  assert.equal((await w.view()).more, 1);
  assert.equal(w.notices.length, 2);
  await w.choose("dismiss", first.key);
  assert.equal((await w.view()).id, first.id);
  await w.choose("dismiss");
  assert.equal((await w.view()).check, "knockdown");
  w.combat.id = "new";
  w.hp(10);
  assert.equal(await w.view(), undefined);
  assert.deepEqual(w.effects, []);
  const manual = await injured("manual");
  manual.hp(-2);
  assert.equal(await manual.view(), undefined);
  assert.deepEqual(manual.notices, []);
});

test("Assisted handles canceled rolls, knockdown, existing statuses and recovery separately", async () => {
  const w = await injured();
  w.actor.statuses.add("shock2");
  w.actor.statuses.add("prone");
  w.hp(4);
  const current = await w.view();
  assert.ok(!current.canQueue);
  assert.equal(current.shockStatus, 2);
  w.roll(null);
  await w.choose("roll");
  assert.equal((await w.view()).key, current.key);
  w.roll(-2);
  await w.choose("roll");
  assert.ok((await w.view()).hit.failed);
  assert.deepEqual(w.effects, []);
  await w.choose("apply");
  assert.deepEqual(w.effects, [["stun", true]]);
  assert.equal((await w.view()).check, "recovery");
  w.roll(1);
  await w.choose("roll");
  assert.ok((await w.view()).clearStun);
  await w.choose("clear");
  assert.deepEqual(w.effects, [["stun", true], ["stun", false]]);
  assert.equal(await w.view(), undefined);
  assert.equal(w.actor.system.HP.value, 4);
});

test("Automatic updates missing statuses only after a check and retries recovery next turn", async () => {
  const w = await injured("automatic");
  w.hp(3);
  w.roll(-1);
  const key = (await w.view()).key;
  await Promise.all([w.choose("roll", key), w.choose("roll", key)]);
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.effects, [["prone", true], ["stun", true]]);
  assert.ok((await w.view()).hit.resolved);
  await w.choose("dismiss");
  await w.choose("roll");
  assert.ok(!(await w.view()).check);
  w.combat.round++;
  w.roll(0);
  await w.choose("roll");
  assert.equal(await w.view(), undefined);
  assert.deepEqual(w.effects.at(-1), ["stun", false]);
  assert.ok(w.actor.statuses.has("prone"));
});

test("Consciousness follows the acting combatant once per round and allows a table ruling", async () => {
  const w = await injured("automatic");
  w.actor.system.HP.value = -12;
  w.combat.combatant = w.guard;
  assert.ok(!(await w.view()).check);
  w.combat.combatant = w.model.combatant;
  w.roll(0);
  await w.choose("roll");
  assert.deepEqual(w.calls, [["HT", "-1"]]);
  assert.equal(await w.view(), undefined);
  w.combat.round++;
  w.roll(-1);
  await w.choose("roll");
  assert.ok((await w.view()).out);
  await w.choose("wake");
  await w.choose("skip");
  assert.equal(await w.view(), undefined);
  assert.deepEqual(w.effects, []);
});

test("Advanced supports special hit rulings and severe failure leaves recovery to the table", async () => {
  const w = await injured();
  w.hp(8);
  assert.ok(!(await w.view()).canCheck);
  w.action("jump", { dataset: { id: "injury", view: "advanced" } });
  assert.ok((await w.view()).canCheck);
  await w.choose("pass");
  assert.ok(!(await w.view()).canCheck);
  await w.choose("dismiss");
  w.hp(2);
  w.roll(-5);
  await w.choose("roll");
  assert.ok((await w.view()).out);
  assert.deepEqual(w.effects, []);
});

test("Injury checks reject private, paused, stale and mid-roll changes", async () => {
  const w = await injured("automatic");
  w.hp(4);
  w.roll(-2);
  game.paused = true;
  await w.choose("roll");
  game.paused = false;
  const read = game.settings.get;
  game.settings.get = (s, k) => s === "core" ? "blindroll" : read(s, k);
  await w.choose("roll");
  assert.deepEqual(w.calls, []);
  game.settings.get = read;
  const original = GURPS.performAction;
  GURPS.performAction = async (...args) => {
    const result = await original(...args);
    w.hp(3);
    return result;
  };
  await w.choose("roll");
  assert.equal((await w.view()).more, 1);
  assert.equal((await w.view()).check, "knockdown");
  assert.deepEqual(w.effects, []);
  assert.match(w.warnings.at(-1), /turn changed/);
  w.token.isOwner = false;
  assert.equal(await w.view(), undefined);
});

test("Advanced injury checks pass one adjusted modifier and leave unrelated mental stun alone", async () => {
  const w = await injured();
  w.hp(3);
  w.actor.statuses.add("mentalstun");
  w.roll(2);
  w.action("jump", { dataset: { id: "injury", view: "advanced" } });
  const key = (await w.view()).key;
  const button = { dataset: { operation: "roll", key },
    closest: () => ({ querySelector: () => ({ reportValidity: () => true, value: "-5" }) }) };
  await w.action("injury", button);
  await w.action("injury", button);
  assert.deepEqual(w.calls, [["HT", "-5"]]);
  await w.choose("dismiss");
  assert.equal(await w.view(), undefined);
  assert.ok(w.actor.statuses.has("mentalstun"));
});

test("Shock before initiative is queued for the upcoming turn and a late click never spills into next round", async () => {
  const { resolveInjury, injuryView } = await import("../scripts/injury.mjs");
  const w = await injured();
  w.combat.round = 3;
  w.combat.turns.unshift(w.guard);
  w.combat.combatant = w.guard;
  w.hp(8);
  const queued = [];
  const actions = { fromToken: async () => ({ currentTurn: 3, getNextTurnEffects: () => [],
    addToNextTurn(list) { queued.push([this.currentTurn, ...list]); } }) };
  const add = () => resolveInjury(w.model, "shock", null, {}, actions, () => injuryView(w.model));
  await add();
  assert.deepEqual(queued, [[2, "shock2"]]);
  w.hp(6);
  w.combat.turn = 1;
  w.combat.combatant = w.model.combatant;
  await add();
  assert.equal(queued.length, 1);
  await w.choose("dismiss");
  w.hp(4);
  await add();
  assert.deepEqual(queued[1], [3, "shock2"]);
});

test("Native shock queue is checked again before writing, and never stacks a second shock", async () => {
  const { resolveInjury, injuryView, injuryEstimate } = await import("../scripts/injury.mjs");
  assert.deepEqual(injuryEstimate(5, 20), { divisor: 2, major: false, shock: 2 });
  const w = await injured();
  w.hp(7);
  const queue = ["shock1"];
  const actions = { fromToken: async () => ({ getNextTurnEffects: () => queue, addToNextTurn: list => queue.push(...list) }) };
  const add = () => resolveInjury(w.model, "shock", null, {}, actions, () => injuryView(w.model));
  await add();
  assert.deepEqual(queue, ["shock1"]);
  queue.length = 0;
  await add();
  assert.deepEqual(queue, ["shock3"]);
  assert.equal(await w.view(), undefined);
});

test("quiet turns advance directly and off-turn drafts have no turn checklist", async () => {
  const w = await setup();
  assert.equal(w.initial.checklist.next, undefined);
  assert.deepEqual(w.initial.checklist.rows, []);
  await w.action("endTurn", { dataset: { turn: w.initial.turn } });
  assert.equal(w.combat.turn, 1);
  assert.equal((await w.planner._prepareContext()).checklist, null);
});

test("end review rechecks pending work, cancels safely and never advances a stale turn", async () => {
  const w = await injured();
  w.hp(4);
  const turn = w.initial.turn;
  const view = async () => (await w.planner._prepareContext()).checklist;
  const end = review => w.action("endTurn", { dataset: { turn, review } });
  await end();
  const first = await view();
  assert.equal(first.next.section, "injury");
  w.action("turnReview", { dataset: { turn, operation: "back" } });
  assert.ok(!(await view()).ending);
  await end(first.signature);
  assert.equal(w.combat.turn, 0);
  await end();
  w.hp(3);
  await end(first.signature);
  assert.equal(w.combat.turn, 0);
  assert.equal(w.ready(), true);
  const latest = await view();
  assert.notEqual(latest.signature, first.signature);
  w.combat.round++;
  await end(latest.signature);
  assert.equal(w.combat.turn, 0);
  assert.ok(!(await view()).ending);
  assert.deepEqual(w.effects, []);
});

test("Advanced reminder overrides are local, reversible, independent of view and limited to one turn", async () => {
  const w = await injured();
  w.actor.statuses.add("stun");
  const turn = w.initial.turn;
  const list = async () => (await w.planner._prepareContext()).checklist;
  const toggle = () => w.action("toggleView", {});
  const key = (await list()).next.key;
  const change = () => w.action("turnReview", { dataset: { operation: "handled", turn, key } });
  change();
  assert.equal((await list()).pending.length, 1);
  toggle();
  change();
  assert.equal((await list()).pending.length, 0);
  assert.equal((await w.view()).check, "recovery");
  change();
  assert.equal((await list()).next.key, key);
  change();
  toggle();
  assert.equal((await list()).next, undefined);
  w.combat.round++;
  assert.equal((await list()).pending.length, 1);
  assert.deepEqual(w.effects, []);
  assert.deepEqual(w.calls, []);
});

test("preparation and damage reviews stop prompting after their actual actions finish", async () => {
  const bow = await setupBow([true, true]);
  assert.equal((await bow.planner._prepareContext()).checklist.next.section, "prep");
  await queueControls(bow).confirm();
  assert.equal((await bow.planner._prepareContext()).checklist.next, undefined);
  const w = await spending();
  const { review, resolve } = guide(w);
  await w.confirm();
  assert.equal((await w.planner._prepareContext()).checklist.next.label, "Resolve damage");
  await resolve((await review()).id, "skip");
  assert.deepEqual((await w.planner._prepareContext()).checklist.pending, []);
});

test("checklist distinguishes casting progress from ready rolls and due maintenance", async () => {
  const w = await setupCaster("auto", { casttime: "2 seconds" });
  await w.confirm();
  assert.equal((await w.view()).checklist.pending.length, 0);
  w.combat.round++;
  await w.confirm();
  assert.equal((await w.view()).checklist.next.section, "spell");
  await w.cast();
  assert.equal((await w.view()).checklist.pending.length, 0);
  w.combat.round += 2;
  const due = await w.view();
  assert.equal(due.checklist.next.section, "ongoing");
  assert.match(due.checklist.next.detail, /Maintenance due/);
  await w.manage(due);
  assert.equal((await w.view()).checklist.pending.length, 0);
});

test("checklist tracks progress and temporary modifier sources without changing native effects", async () => {
  const w = await setup();
  const actor = w.token.actor;
  actor.effects = [
    { name: "Blessing", id: "buff", duration: { rounds: 1, startRound: 1, startTurn: 0 },
      changes: [{ key: "system.conditions.usermods", value: "+1 skill" }] },
    { name: "Disabled", disabled: true, statuses: new Set(["shock1"]) },
    { name: "Old encounter", duration: { combat: "old", turns: 1, startRound: 1 } }
  ];
  w.token.document.getFlag = (scope, key) => key === "tokenActions"
    ? { evaluateTurns: 2, currentAim: { a: { aimBonus: 3 } } } : null;
  const { checklist } = await w.planner._prepareContext();
  assert.deepEqual(checklist.rows.map(row => row.label), ["Aim", "Evaluate", "Blessing"]);
  assert.equal(checklist.next.label, "Blessing");
  assert.match(checklist.next.detail, /\+1 skill/);
  assert.equal(checklist.pending.length, 0);
  assert.equal(actor.effects[0].duration.rounds, 1);
  game.time = { worldTime: 101 };
  actor.effects = [{ name: "Ward", duration: { startTime: 100, seconds: 5 } }];
  const timed = (await w.planner._prepareContext()).checklist;
  assert.equal(timed.rows.at(-1).detail, "4 s left");
  assert.equal(timed.pending.length, 0);
});

test("pending concentration takes priority over a queued route and planned rolls", async () => {
  const w = await setup(queued);
  w.token.actor.system.conditions.maneuver = "concentrate";
  w.token.document.getFlag = (scope, key) => key === "concentrationCheck" ? { combat: "combat", id: "a" } : null;
  queueControls(w).change("add");
  const { checklist } = await w.planner._prepareContext();
  assert.deepEqual(checklist.pending.map(row => row.section), ["concentration", "move", "queue"]);
});

test("repeat restores the confirmed sequence before queue consumption without executing it again", async () => {
  const w = await setup({ targetId: "guard" });
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  const view = () => w.planner._prepareContext();
  const { change, confirm } = queueControls(w);
  change("add");
  change("add");
  change("condition", 1, "success");
  w.toggle(false);
  w.action("use");
  w.action("cancel");
  assert.equal((await view()).favorites.repeat, null);
  await confirm();
  const active = await view();
  assert.ok(!active.favorites && active.queue.active);
  const before = [...w.calls];
  w.combat.round++;
  const next = await view();
  assert.match(next.favorites.repeat, /2 steps/);
  assert.equal(next.queue.rows.length, 0);
  const repeat = turn => w.action("savedPlan", { dataset: { operation: "load", id: "last", turn } });
  repeat(active.turn);
  assert.equal((await view()).queue.rows.length, 0);
  repeat(next.turn);
  const restored = await view();
  assert.equal(restored.queue.rows.length, 2);
  assert.equal(restored.queue.rows[1].condition, "After success");
  assert.ok(!restored.confirmed && !restored.queue.active && !restored.confirming);
  assert.deepEqual(w.calls, before);
});

test("repeat carries spell inputs without rewinding live spell timers or charging FP", async () => {
  const w = await setupCaster();
  const saved = new Map();
  globalThis.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
  w.adjust("cost", "2");
  await w.confirm();
  await w.cast();
  w.combat.round++;
  w.adjust("cost", "4");
  w.chooseManeuver("attack");
  const before = await w.view();
  w.action("savedPlan", { dataset: { turn: before.turn, operation: "load", id: "last" } });
  const after = await w.view();
  assert.equal(after.spellPlan.casting.cost, 2);
  assert.equal(after.spellPlan.casting.penalty, 1);
  assert.equal(after.spellPlan.casting.spent, false);
  assert.equal(after.ongoing[0].left, 1);
  assert.equal(after.ongoing[0].id, before.ongoing[0].id);
  assert.equal(w.fp.value, 6);
  assert.equal(w.rolls.length, 1);
});

test("Basic keeps the forecast, saved modifiers and queue while reducing routine controls", async () => {
  const w = await setup({ targetId: "guard" });
  const view = () => w.planner._prepareContext();
  const basic = await view();
  assert.equal(basic.advanced, false);
  assert.ok(!basic.uiView.showResources && !basic.uiView.showQueue && !basic.uiView.showExtras);
  assert.equal(basic.uiView.skill, 14);
  assert.equal(basic.uiView.chance, "90.7%");
  w.action("moreOptions");
  assert.ok((await view()).uiView.showResources);
  w.action("jump", { dataset: { id: "queue", view: "advanced" } });
  assert.ok((await view()).uiView.editQueue);
  w.edit("visibility", "circumstance", "-2");
  queueControls(w).change("add");
  const advanced = await view();
  w.action("toggleView", { dataset: { view: "basic" } });
  const back = await view();
  assert.ok(back.uiView.showQueue && back.uiView.queuePreview && !back.uiView.editQueue);
  assert.equal(back.queue.rows.length, 1);
  assert.equal(back.target.id, "guard");
  assert.ok(back.uiView.custom && back.uiView.showDetails && !back.uiView.showExtras);
  assert.equal(back.uiView.skill, 12);
  assert.equal(back.details.breakdown, advanced.details.breakdown);
  assert.deepEqual(w.calls, []);
});

test("Basic surfaces planned costs and preserves spell overrides when details close", async () => {
  const w = await spending();
  assert.ok((await w.planner._prepareContext()).uiView.showResources);
  const caster = await setupCaster();
  caster.action("moreOptions");
  assert.ok((await caster.view()).uiView.showExtras);
  caster.adjust("cost", "3");
  caster.action("moreOptions");
  const collapsed = await caster.view();
  assert.equal(collapsed.uiView.showExtras, false);
  assert.equal(collapsed.spellPlan.casting.cost, 3);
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

test("circumstances stay on their own queue steps and ignore native duplicates during execution", async () => {
  const world = await setup({ targetId: "guard" });
  const { edit, planner } = world;
  const { change, confirm, queue } = queueControls(world);
  const sent = [];
  GURPS.performAction = data => { sent.push(data); return true; };
  edit("visibility", "circumstance", "-2");
  edit("actorPosture", "circumstance", "-1");
  edit("targetPosture", "circumstance", "-3");
  edit("size", "circumstance", "1");
  edit("closeCombat", "circumstance", "-2");
  edit("speed", "circumstance", "7");
  change("add");
  edit("visibility", "circumstance", "");
  edit("cover", "circumstance", "-3");
  change("add");
  assert.match((await queue()).rows[0].modifiers, /visibility -2/);
  assert.equal((await planner._prepareContext()).selected.roll.skill, 6);
  GURPS.ModifierBucket = { modifierStack: { modifierList: [{ desc: "darkness", modint: -2 }, { desc: "target prone", modint: -3 }] } };
  const preview = await planner._prepareContext();
  assert.equal(preview.selected.roll.skill, 4);
  assert.match(preview.details.warnings.join(" "), /Target posture/);
  await confirm();
  assert.deepEqual(sent.map(item => item.mod), ["-2", "-5"]);
});

test("pins keep named modifiers and private target tags stay out of the forecast", async () => {
  const { action, edit, planner, guard } = await setup({ targetId: "guard" });
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "use-tagged-modifiers" ? { autoAdd: true, allAttackRolls: "hit" } : read(scope, key);
  guard.actor.system.conditions = { target: { modifiers: ["-2 secret crouching #hit"] } };
  edit("targetPosture", "circumstance", "-3");
  action("pinAttack");
  edit("targetPosture", "circumstance", "-1");
  action("jump", { dataset: { id: "compare" } });
  const context = await planner._prepareContext();
  assert.deepEqual(context.comparison.cards.map(card => card.skill), [11, 13]);
  assert.doesNotMatch(context.details.breakdown, /secret/);
  guard.actor.testUserPermission = () => true;
  const visible = await planner._prepareContext();
  assert.deepEqual(visible.comparison.cards.map(card => card.skill), [12, 12]);
  assert.match(visible.details.warnings.join(" "), /Target posture/);
});

test("ranged speed applies only the extra range band and detects an unavailable band", async () => {
  const { edit, planner } = await setupBow();
  GURPS.rangeObject.ranges = [{ max: 2, penalty: -1 }, { max: 10, penalty: -4 }];
  edit("speed", "circumstance", "5.5");
  const preview = async () => (await planner._prepareContext()).selected;
  assert.equal((await preview()).roll.skill, 11);
  assert.equal((await preview()).roll.handoff.mod, "-4");
  const read = game.settings.get;
  game.settings.get = (scope, key) => key === "use-tagged-modifiers"
    ? { autoAdd: true, allRangedRolls: "ranged" } : read(scope, key);
  assert.equal((await preview()).roll.handoff.mod, "-3");
  edit("speed", "circumstance", "11");
  assert.match((await preview()).reason, /no band/);
  edit("speed", "circumstance", "-5");
  assert.equal((await preview()).roll.skill, 14);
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

function browserSession(t, world) {
  const tab = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true,
    value: { getItem: key => tab.get(key), setItem: (key, value) => tab.set(key, value), removeItem: key => tab.delete(key) } });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else delete globalThis.sessionStorage;
  });
  world.token.actor.uuid = "Actor.pc";
  world.guard.actor.uuid = "Actor.guard";
  return async () => {
    const planner = new world.planner.constructor();
    const initial = await planner._prepareContext();
    planner._onRender({ ...initial, target: null, selected: null }, {});
    const action = (id, button) => planner.constructor.DEFAULT_OPTIONS.actions[id].call(planner, {}, button);
    return { planner, initial, action };
  };
}

test("same-tab reload pauses a confirmed queue and never repeats a completed step", async t => {
  const world = await setup({ targetId: "guard", attackChoices: { options: ["dual"] } });
  const reload = browserSession(t, world);
  const { change, confirm } = queueControls(world);
  change("fill");
  change("condition", 1, "pause");
  let rolls = 0;
  GURPS.performAction = () => { rolls++; return true; };
  await confirm();
  assert.equal(rolls, 1);
  const restored = await reload();
  assert.equal(restored.initial.queue.done, 1);
  assert.equal(restored.initial.queue.paused, true);
  assert.equal(rolls, 1);
  await queueControls(restored).run("next", 1);
  assert.equal(rolls, 2);
  assert.equal((await reload()).initial.queue.done, 2);
  world.combat.getFlag = () => ({ id: "rewound" });
  assert.equal((await reload()).initial.queue.active, false);
});

test("damage review survives reload without another deduction and rejects a replaced target", async t => {
  const world = await spending();
  const reload = browserSession(t, world);
  const { review } = guide(world);
  await world.confirm();
  const before = await review();
  const fp = world.token.actor.system.FP.value;
  assert.equal((await reload()).initial.damageReview.id, before.id);
  world.guard.actor = { uuid: "Actor.other", system: {} };
  const changed = (await reload()).initial.damageReview;
  assert.match(changed.reason, /changed/);
  assert.equal(world.token.actor.system.FP.value, fp);
});

test("offline planner rejects actions and a stale rendered button cannot act after rollback", async () => {
  const world = await setup();
  game.socket = { connected: false };
  assert.match((await world.planner._prepareContext()).emptyMessage, /Disconnected/);
  game.socket.connected = true;
  world.combat.getFlag = () => ({ id: "next" });
  world.action("use");
  await world.action("confirm", { closest: () => ({ dataset: { gcoTurn: world.initial.turn } }) });
  assert.deepEqual(world.calls, []);
});

test("a reloaded initiator can consume a pending defense without replaying the first attack", async t => {
  const world = await setupDefense();
  const reload = browserSession(t, world);
  world.change("add");
  await world.confirm();
  const restored = await reload();
  const { id } = restored.initial.defenseRequest;
  assert.equal(restored.initial.queue.waiting, "pending");
  await world.view(true);
  await world.defend("none", id);
  await world.view(false);
  const controls = queueControls(restored);
  await controls.run("next", 0);
  assert.equal((await controls.queue()).done, 1);
  assert.equal(world.sent.length, 1);
});

test("an interrupted roll restores a warning and requires an explicit decision", async t => {
  const world = await setup();
  const reload = browserSession(t, world);
  const { change, confirm } = queueControls(world);
  change("add");
  let finish;
  GURPS.performAction = () => new Promise(resolve => { finish = resolve; });
  const started = confirm();
  await new Promise(resolve => setImmediate(resolve));
  const { initial } = await reload();
  finish(false);
  await started;
  assert.equal(initial.queue.retry, true);
  assert.equal(initial.queue.running, false);
  assert.match(initial.queue.message, /Check chat/);
  assert.match(world.warnings.at(-1), /before retrying/);
});

test("Basic measures the current target independently of roster size and lists visible tokens on demand", async () => {
  const { planner, guard, action, combat } = await setup();
  const grid = canvas.grid;
  const measure = grid.measurePath;
  let calls = 0;
  grid.measurePath = path => { calls++; return measure(path); };
  for (const n of [10, 25, 50]) {
    while (canvas.tokens.placeables.length < n - 1) {
      const x = canvas.tokens.placeables.length + 1;
      const token = { ...guard, id: "g" + x, document: { ...guard.document, getCenterPoint: () => ({ x, y: 0 }) } };
      token.document.object = token;
      canvas.tokens.placeables.push(token);
      const doc = { id: token.id, token: token.document };
      combat.turns.push(doc);
      combat.combatants.contents.push(doc);
    }
    calls = 0;
    const view = await planner._prepareContext();
    assert.equal(view.target.distance, 1);
    assert.deepEqual(view.targetPicker.targets, []);
    assert.ok(calls <= 2, n + " combatants measured " + calls + " distances");
  }
  action("jump", { dataset: { id: "target" } });
  action("filter", { dataset: { id: "all" } });
  guard.document.hidden = true;
  const list = (await planner._prepareContext()).targetPicker;
  assert.equal(list.targets.length, 48);
  assert.equal(list.targets[0].distance, 2);
  assert.equal(list.missing, true);
});

test("Advanced panel choices survive reopening, navigation expands the destination and Basic stays usable", async () => {
  const world = await setup();
  const prefs = new Map();
  const read = localStorage.getItem;
  localStorage.getItem = key => prefs.get(key) ?? read(key);
  localStorage.setItem = (key, value) => prefs.set(key, value);
  const { action, planner } = world;
  action("toggleView", { dataset: { view: "advanced" } });
  for (const id of ["options", "queue", "resources"]) action("fold", { dataset: { id } });
  const folded = await planner._prepareContext();
  assert.equal(folded.comparison.options, undefined);
  assert.equal(folded.panels.resources, false);
  const reopened = new planner.constructor();
  const basic = await reopened._prepareContext();
  assert.equal(basic.panels.queue, true);
  reopened._onRender({ ...basic, target: null, selected: null }, {});
  const invoke = (key, dataset) => planner.constructor.DEFAULT_OPTIONS.actions[key].call(reopened, {}, { dataset });
  invoke("toggleView", { view: "advanced" });
  assert.equal((await reopened._prepareContext()).panels.queue, false);
  invoke("jump", { id: "options" });
  const expanded = await reopened._prepareContext();
  assert.ok(expanded.comparison.options.length);
  assert.equal(expanded.panels.options, true);
  assert.equal(expanded.selected.roll.skill, basic.selected.roll.skill);
  assert.deepEqual(world.calls, []);
});

test("Basic avoids prompting a completed roll twice or offering movement without a route", async () => {
  const world = await setup();
  GURPS.performAction = () => true;
  await queueControls(world).confirm();
  const view = await world.planner._prepareContext();
  const roll = view.buttons.find(button => button.id === "roll");
  assert.equal(roll.label, "Roll again");
  assert.ok(!roll.primary);
  assert.equal(view.primaryEnd, true);
  assert.equal(view.uiView.showMoveButton, false);
  assert.ok(!view.blockers.some(row => row.label === "Play move"));
});

test("scene bursts coalesce and an urgent refresh replaces the scheduled update", async t => {
  const { planner, hooks } = await setup();
  const frames = [];
  const prior = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = callback => frames.push(callback);
  t.after(() => { globalThis.requestAnimationFrame = prior; });
  planner.rendered = true;
  let renders = 0;
  planner.render = () => renders++;
  for (let i = 0; i < 50; i++) hooks.sightRefresh();
  assert.equal(frames.length, 0);
  hooks.pauseGame();
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(renders, 1);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(frames.length, 0);
});

test("a private contest gesture or a privacy change during the roll prevents publication", async () => {
  const w = await setupContest();
  const submit = w.planner.constructor.DEFAULT_OPTIONS.actions.contest;
  await submit.call(w.planner, { data: { private: true } }, { dataset: {} });
  assert.equal(w.pc.flags.contest, undefined);
  assert.equal(w.totals.length, 4);
  const get = game.settings.get;
  game.settings.settings = new Set(["core.messageMode"]);
  let mode = "public";
  game.settings.get = (scope, key) => key === "messageMode" ? mode : get(scope, key);
  foundry.dice.Roll.prototype.evaluate = async () => { mode = "self"; return { total: 8 }; };
  await w.contest();
  assert.equal(w.pc.flags.contest, undefined);
  mode = "public";
  foundry.dice.Roll.prototype.evaluate = async () => ({ total: 9 });
  await w.contest();
  const row = await w.select(true);
  foundry.dice.Roll.prototype.evaluate = async () => { mode = "gm"; return { total: 10 }; };
  await w.contest("reply", row.id, "13");
  assert.equal(w.foe.flags.reply_pc, undefined);
});

test("a revised defense ruling invalidates the previous queued end-turn review", async () => {
  const w = await setupDefense();
  w.change("add");
  await w.confirm();
  const { id } = await w.view(true);
  await w.defend("none", id);
  await w.view(false);
  const end = review => w.action("endTurn", { dataset: { turn: w.initial.turn, review } });
  await end();
  const before = (await w.planner._prepareContext()).checklist;
  assert.ok(before.ending);
  w.pc.flags.defenseRequest.ruling = "defended";
  await end(before.signature);
  assert.equal(w.combat.turn, 0);
  const after = (await w.planner._prepareContext()).checklist;
  assert.notEqual(after.signature, before.signature);
  await end(after.signature);
  assert.equal(w.combat.turn, 1);
});

test("shared follow-up reminders respect the latest ruling without changing conditions or holds", async () => {
  for (const kind of ["feint", "throw", "takedown"]) {
    const w = await setupContest("quick", kind);
    await w.contest();
    const pending = await w.select(true);
    assert.equal(pending.followUp, "");
    await w.contest("reply", pending.id, "10");
    const won = await w.select(false);
    assert.equal(won.result, "first");
    assert.match(won.followUp, kind === "feint" ? /defense penalty/ : /posture and holds/);
    assert.equal(w.pc.flags.grapple_foe, undefined);
    assert.equal(w.guard.actor.system.conditions.posture, undefined);
    game.user.isGM = true;
    await w.contest("tie", won.id);
    assert.equal((await w.select(false)).followUp, "");
  }
});

test("a queued contest outcome changes the end-turn review even within the same series", async () => {
  const w = await setupParticipants();
  w.edit("", "grappleBase", "skills.a");
  w.edit("", "contestMode", "quick");
  const { change, confirm, run } = queueControls(w);
  change("add");
  await confirm();
  await run("request", 0);
  const { id } = await w.select(true);
  await w.contest("reply", id, "10");
  await w.select(false);
  const review = async () => (await w.planner._prepareContext()).checklist;
  const before = await review();
  assert.match(before.pending.find(row => row.section === "queue").detail, /Aldric wins/);
  w.pc.flags.contest.ruling = "second";
  const after = await review();
  assert.match(after.pending.find(row => row.section === "queue").detail, /Guard wins/);
  assert.notEqual(before.signature, after.signature);
});

async function sharedWait() {
  const w = await setupWait();
  w.edit("", "wait.requestDefense", true);
  w.guard.actor.system.currentdodge = 10;
  GURPS.parselink = label => ({ action: { type: label === "Dodge" ? "attribute" : "damage", costs: "*Costs 1 FP" } });
  GURPS.performAction = data => {
    w.rolls.push(data);
    if (data.type === "attack") {
      if (w.cancel) return false;
      GURPS.lastTargetedRolls = { hero: { fromUser: game.user.id, thing: "Broadsword", ...w.outcome } };
      return !w.miss;
    }
    return true;
  };
  await w.start();
  await w.moved();
  assert.equal((await w.view()).shared, true);
  w.answer = (operation, id) => w.action("defend", { dataset: { operation, id } });
  return w;
}

test("Wait links an off-turn public hit to defense and one damage roll without taking initiative", async () => {
  const w = await sharedWait();
  const row = await w.view();
  await w.react("execute", row);
  await w.react("execute", row);
  assert.equal(w.pc.flags.waitReaction.state, "done");
  const request = (await w.context()).defenseRequest;
  assert.equal(request.reaction, true);
  assert.ok(!(await w.context()).damageReview);
  await w.select(true);
  assert.equal((await w.context()).defenseRequest.canReply, true);
  await w.answer("none", request.id);
  await w.select(false);
  const view = await w.context();
  assert.equal(view.canResolveDamage, true);
  assert.ok(view.damageReview.shared);
  const resolve = () => w.action("resolveDamage", { dataset: { id: view.damageReview.id, operation: "roll" } });
  await resolve();
  await resolve();
  assert.deepEqual(w.rolls.map(action => action.type), ["attack", "damage"]);
  assert.equal(w.rolls[1].costs, undefined);
  assert.equal(w.combat.combatant, w.foe);
  assert.equal(w.combat.turn, 1);
  assert.ok(!(await w.context()).damageReview);
});

test("Wait keeps cancellations retryable, suppresses private outcomes and expires on initiative change", async () => {
  const w = await sharedWait();
  w.cancel = true;
  await w.react("execute");
  assert.equal((await w.view()).state, "ready");
  w.cancel = false;
  w.outcome = { isBlind: true };
  await w.react("execute");
  assert.equal(w.pc.flags.defenseRequest, undefined);
  assert.equal(w.pc.flags.waitReaction.state, "done");
  const x = await sharedWait();
  await x.react("execute");
  const { id } = (await x.context()).defenseRequest;
  await x.select(true);
  x.combat.turn = 0;
  x.combat.round++;
  x.combat.combatant = x.pc;
  await x.answer("none", id);
  assert.equal(x.foe.flags.defenseReply, undefined);
  assert.equal((await x.context()).defenseRequest, null);
});

async function feintSequence() {
  const w = await setupParticipants();
  GURPS.Maneuvers = { getAllInPlayData: () => ({ attack: {}, aoa_feint: {} }) };
  w.guard.actor.system.currentdodge = 10;
  w.chooseManeuver("aoa_feint");
  w.edit("", "feintSkill", "skills.a");
  w.edit("", "contestMode", "quick");
  w.edit("", "requestDefense", true);
  const q = queueControls(w);
  q.change("feint");
  q.change("add");
  await q.confirm();
  await q.run("request", 0);
  const { id } = await w.select(true);
  await w.contest("reply", id, "10");
  const won = await w.select(false);
  assert.equal(won.canConfirmFeint, true);
  const apply = () => w.contest("feint", id, "3", won.revision);
  await apply();
  const context = () => w.planner._prepareContext();
  assert.equal((await context()).feintAdjustment.amount, 3);
  w.sent = [];
  GURPS.performAction = data => {
    w.sent.push(data);
    if (data.type === "attack") {
      if (w.cancel) return false;
      GURPS.lastTargetedRolls = { hero: { fromUser: game.user.id, thing: "Broadsword" } };
      return !w.miss;
    }
    return true;
  };
  return Object.assign(w, { q, context, apply, id });
}

test("confirmed Feint survives cancellation and modifies only the matching shared defense once", async () => {
  const w = await feintSequence();
  w.cancel = true;
  await w.q.run("resume", 0);
  assert.equal((await w.context()).feintAdjustment.amount, 3);
  w.cancel = false;
  await w.q.run("resume", 1);
  assert.equal((await w.context()).feintAdjustment, null);
  await w.apply();
  assert.equal((await w.context()).feintAdjustment, null);
  await w.select(true);
  const row = (await w.context()).defenseRequest;
  assert.equal(row.feint, 3);
  const dodge = row.choices.find(choice => choice.id === "dodge");
  // The fixture also has a separate −1 adjustment from the original attack.
  assert.equal(dodge.effective, 6);
  assert.match(dodge.breakdown, /Feint -3/);
  await w.action("defend", { dataset: { id: row.id, operation: "dodge" } });
  assert.equal(w.sent.at(-1).mod, "-4");
  await w.select(false);
  await w.q.run("resume", 1);
  assert.equal((await w.q.queue()).done, 2);
});

test("Feint expires, is spent on a miss and is canceled by a changed ruling", async () => {
  const a = await feintSequence();
  a.combat.round++;
  assert.equal((await a.context()).feintAdjustment, null);
  const b = await feintSequence();
  b.miss = true;
  await b.q.run("resume", 0);
  assert.equal((await b.context()).feintAdjustment, null);
  assert.equal(b.pc.flags.defenseRequest, undefined);
  const c = await feintSequence();
  game.user.isGM = true;
  await c.contest("tie", c.id);
  assert.equal((await c.context()).feintAdjustment, null);
});

test("a shared Wait can be defended and a critical hit survives a same-tab refresh only until damage is skipped", async t => {
  const w = await sharedWait();
  await w.react("execute");
  await w.select(true);
  await w.answer("dodge", (await w.context()).defenseRequest.id);
  await w.select(false);
  assert.equal((await w.context()).defenseRequest.result, "defended");
  assert.ok(!(await w.context()).damageReview);
  const x = await sharedWait();
  const reload = browserSession(t, x);
  x.outcome = { isCritSuccess: true };
  await x.react("execute");
  const restored = await reload();
  assert.equal(restored.initial.defenseRequest.critical, true);
  const hit = restored.initial.damageReview;
  assert.ok(hit.reaction);
  await restored.action("resolveDamage", { dataset: { operation: "skip", id: hit.id } });
  assert.ok(!(await reload()).initial.damageReview);
  assert.equal(x.rolls.length, 1);
});

test("standalone Feint survives closing, stays bound to the opponent and can be cleared", async () => {
  const w = await setupContest("quick", "feint");
  await w.contest();
  const { id } = await w.select(true);
  await w.contest("reply", id, "10");
  const { revision } = await w.select(false);
  await w.contest("feint", id, "2", revision);
  await w.contest("close", id);
  const view = () => w.planner._prepareContext();
  w.combat.round++;
  assert.equal((await view()).feintAdjustment.until, 2);
  const other = { ...w.guard, id: "other", name: "Other", document: { ...w.guard.document } };
  other.document.object = other;
  canvas.tokens.placeables.push(other);
  const doc = { id: "third", token: other.document };
  w.combat.combatants.contents.push(doc);
  w.combat.turns.push(doc);
  w.chooseManeuver("attack");
  w.edit("", "grapplingEnabled", false);
  w.edit("", "requestDefense", true);
  w.action("target", { dataset: { id: other.id } });
  GURPS.performAction = () => {
    GURPS.lastTargetedRolls = { hero: { fromUser: game.user.id, thing: "Broadsword" } };
    return true;
  };
  await queueControls(w).confirm();
  assert.equal(w.pc.flags.defenseRequest.targetId, doc.id);
  assert.equal(w.pc.flags.defenseRequest.feint, 0);
  assert.equal((await view()).feintAdjustment.amount, 2);
  await w.contest("clearFeint", id, "", revision);
  assert.equal((await view()).feintAdjustment, null);
});

test("a linked Wait deducts once across a private attempt, public roll, GM correction and damage retry", async () => {
  const w = await setupWait();
  const { actor } = w.token;
  const entry = { name: "Test", level: 15, range: "100", damage: "1d" };
  actor.system.ranged = { b: entry };
  const stack = { name: "Test stack", count: 4, uuid: "test" };
  actor.system.equipment = { carried: { a: stack } };
  const writes = [];
  actor.updateEqtCount = async (_, count) => { writes.push(count); stack.count = count; };
  GURPS.findAttack = () => entry;
  GURPS.rangeObject = { ranges: [{ max: 100, penalty: 0 }] };
  GURPS.parselink = () => ({ action: { type: "damage" } });
  const get = game.settings.get;
  game.settings.get = (scope, key) => key === "resourceMode" ? "auto" : get(scope, key);
  w.edit("", "attack", "ranged.b");
  w.edit("", "ammoLink", JSON.stringify(["system.equipment.carried.a", "test", "Test stack"]));
  w.edit("", "wait.attackId", "ranged.b");
  w.edit("", "wait.requestDefense", true);
  let damage = 0;
  GURPS.performAction = data => {
    if (data.type === "damage") return ++damage === 2;
    GURPS.lastTargetedRolls = { hero: { fromUser: game.user.id, thing: "Test" } };
    return true;
  };
  await w.start();
  await w.moved();
  const dataset = { ...await w.view(), turn: (await w.context()).turn, operation: "execute" };
  await w.planner.constructor.DEFAULT_OPTIONS.actions.waitAction.call(w.planner, { ctrlKey: true }, { dataset });
  assert.equal((await w.view()).state, "ready");
  assert.deepEqual(writes, []);
  await w.react("execute");
  assert.deepEqual(writes, [3]);
  const { id } = (await w.context()).defenseRequest;
  game.user.isGM = true;
  const rule = operation => w.action("defend", { dataset: { id, operation } });
  await rule("defended");
  assert.ok(!(await w.context()).damageReview);
  await rule("hit");
  const hit = (await w.context()).damageReview;
  const resolve = () => w.action("resolveDamage", { dataset: { operation: "roll", id: hit.id } });
  await resolve();
  assert.ok((await w.context()).damageReview);
  await resolve();
  assert.ok(!(await w.context()).damageReview);
  assert.deepEqual(writes, [3]);
});

test("an existing native Feint modifier is counted once when the defense request also carries it", async () => {
  const w = await feintSequence();
  await w.q.run("resume", 0);
  GURPS.ModifierBucket = { modifierStack: { modifierList: [{ desc: "Feint", modint: -3 }] } };
  await w.select(true);
  const row = (await w.context()).defenseRequest;
  const dodge = row.choices.find(item => item.id === "dodge");
  assert.equal(dodge.effective, 6);
  assert.equal(dodge.modifier, -1);
  assert.match(dodge.breakdown, /native Feint/);
});

async function wonThrow(kind, rules = "technical") {
  const w = await setupContest("quick", kind);
  w.rules = rules;
  w.pc.flags.grapple_foe = { round: 1, points: 4, lock: true };
  await w.contest();
  const pending = await w.select(true);
  await w.contest("reply", pending.id, "10");
  w.decide = (row, op, score) => w.contest(op, row.id, score, row.key);
  return w;
}

test("throw and takedown decisions belong to each participant across all grappling rulesets", async () => {
  for (const rules of ["basic", "martialArts", "technical"]) {
    const w = await wonThrow("throw", rules);
    const actor = w.guard.actor;
    let calls = 0;
    actor.replacePosture = async id => { actor.system.conditions.posture = id; calls++; };
    const fall = await w.select(true);
    assert.equal(fall.canFall, true);
    assert.ok(fall.guidance.includes({ basic: "Basic Set", martialArts: "Martial Arts", technical: "Technical Grappling" }[rules]));
    await w.decide(fall, "release");
    assert.ok(w.pc.flags.grapple_foe);
    await w.decide(fall, "fall");
    assert.equal(actor.system.conditions.posture, "prone");
    actor.system.conditions.posture = "standing";
    await w.decide(fall, "fall");
    assert.equal(calls, 1);
    const holder = await w.select(false);
    assert.equal(holder.technical, rules === "technical");
    if (!holder.technical) await w.decide(holder, "reduce", "1");
    assert.equal(w.pc.flags.grapple_foe.points, 4);
    await w.decide(holder, "release");
    assert.equal(w.pc.flags.grapple_foe, undefined);
    assert.equal((await w.select(false)).recorded, "Released hold");
  }
});

test("CP spending rechecks the hold and preserves locks, with no duplicate or excess spending", async () => {
  const w = await wonThrow("takedown");
  const row = await w.select(false);
  await w.decide(row, "reduce", "5");
  assert.equal(w.pc.flags.grapple_foe.points, 4);
  await w.decide(row, "reduce", "3");
  await w.decide(row, "reduce", "3");
  assert.equal(w.pc.flags.grapple_foe.points, 1);
  assert.ok(w.pc.flags.grapple_foe.lock);
  assert.ok((await w.select(true)).review);
  const stale = await wonThrow("takedown");
  const before = await stale.select(false);
  stale.pc.flags.grapple_foe.points++;
  await stale.decide(before, "release");
  assert.equal(stale.pc.flags.grapple_foe.points, 5);
  assert.ok((await stale.select(false)).changed);
});

test("existing posture, revised rulings and GM corrections invalidate previous decisions", async () => {
  const w = await wonThrow("takedown");
  const actor = w.guard.actor;
  actor.replacePosture = assert.fail;
  const old = await w.select(true);
  actor.system.conditions.posture = "prone";
  await w.decide(old, "fall");
  const current = await w.select(true);
  assert.equal(current.canFall, false);
  w.pc.flags.contest.revision = "other";
  await w.decide(current, "keep");
  const updated = await w.select(true);
  assert.ok(updated.review);
  await w.decide(updated, "keep");
  const saved = await w.select(true);
  assert.equal(saved.recorded, "Kept prone");
  await w.decide(saved, "reopen");
  assert.ok((await w.select(true)).recorded);
  game.user.isGM = true;
  await w.decide(await w.select(true), "reopen");
  assert.ok((await w.select(true)).review);
  assert.equal(actor.system.conditions.posture, "prone");
});

test("pending losses share capped shock once and preserve each major wound check", async () => {
  const { resolveInjury, injuryView } = await import("../scripts/injury.mjs");
  const w = await injured();
  w.hp(8);
  w.hp(7);
  assert.equal((await w.view()).shock, 3);
  w.hp(1);
  assert.equal((await w.view()).shock, 4);
  const queue = [];
  const actions = { fromToken: async () => ({ getNextTurnEffects: () => [], addToNextTurn: list => queue.push(...list) }) };
  const add = () => resolveInjury(w.model, "shock", null, {}, actions, () => injuryView(w.model));
  await add();
  await add();
  assert.deepEqual(queue, ["shock4"]);
  assert.ok((await w.view()).hit.handled);
  await w.choose("dismiss");
  assert.equal((await w.view()).check, "knockdown");
  assert.equal((await w.view()).canQueue, false);
});

test("GM shock waiver and sheet locations leave HP unchanged and preserve separate checks", async () => {
  const w = await injured();
  w.hp(3);
  w.actor.system.hitlocations = { head: { where: "Skull" } };
  w.action("jump", { dataset: { id: "injury", view: "advanced" } });
  const edit = async (operation, value) => w.action("injury", { dataset: { operation, key: (await w.view()).key },
    closest: () => ({ querySelector: () => ({ value }) }) });
  await edit("location", "Skull");
  assert.match((await w.view()).locationHint, /knockdown/);
  await edit("adjust", "0");
  assert.ok((await w.view()).canQueue);
  game.user.isGM = true;
  await edit("adjust", "0");
  assert.equal((await w.view()).canQueue, false);
  assert.equal((await w.view()).check, "knockdown");
  assert.equal(w.actor.system.HP.value, 3);
});

test("native conditions suppress duplicate writes and disabled effects do not block reviews", async () => {
  const w = await injured();
  w.hp(0);
  w.actor.effects = [{ statuses: new Set(["stun", "shock2"]) }, { statuses: new Set(["unconscious"]), disabled: true }];
  w.actor.system.conditions.posture = "prone";
  const view = await w.view();
  assert.equal(view.shockStatus, 2);
  assert.equal(view.canQueue, false);
  assert.equal(view.check, "knockdown");
  assert.match(view.reminder, /consciousness/);
  w.roll(-1);
  await w.choose("roll");
  await w.choose("apply");
  assert.deepEqual(w.effects, []);
});

test("Advanced can dismiss a later HP correction before shock and cannot reuse the old group", async () => {
  const w = await injured();
  w.hp(9);
  w.hp(6);
  w.action("jump", { dataset: { id: "injury", view: "advanced" } });
  const view = await w.view();
  const dismiss = hit => w.action("injury", { dataset: { operation: "correction", key: view.key, hit } });
  await dismiss(view.pending[1].eventId);
  await dismiss(view.id);
  assert.equal((await w.view()).shock, 1);
  assert.equal(w.actor.system.HP.value, 6);
  w.combat.getFlag = () => ({ branch: "rewound" });
  assert.equal((await w.view()).canQueue, false);
});

test("GM shock override respects native entries and accepts only one total within bounds", async () => {
  const { resolveInjury, injuryView } = await import("../scripts/injury.mjs");
  const w = await injured();
  game.user.isGM = true;
  w.hp(9);
  w.hp(8);
  const queued = [];
  const actions = { fromToken: async () => ({ getNextTurnEffects: () => [], addToNextTurn: list => queued.push(...list) }) };
  const adjust = value => resolveInjury(w.model, "adjust", null, {}, actions, () => injuryView(w.model, true), value);
  await adjust("5");
  w.actor.statuses.add("shock1");
  await adjust("3");
  assert.deepEqual(queued, []);
  w.actor.statuses.clear();
  await adjust("3");
  await adjust("3");
  assert.deepEqual(queued, ["shock3"]);
  assert.equal(w.actor.system.HP.value, 8);
});

async function resistedCaster(overrides = {}) {
  const w = await setupCaster("auto", overrides);
  const { combat, token, guard, action, planner } = w;
  const pc = combat.combatant;
  const foe = { id: "foe", token: guard.document };
  guard.document.object = guard;
  guard.document.parent = canvas.scene;
  guard.document.getFlag = () => undefined;
  guard.actor.system = { conditions: {}, attributes: { WILL: { value: 12 }, HT: { value: 11 } } };
  token.visible = true;
  token.name = "Caster";
  canvas.tokens.placeables.push(token);
  combat.combatants.contents.push(foe);
  combat.turns.push(foe);
  for (const doc of [pc, foe]) {
    doc.flags = {};
    doc.getFlag = (_, key) => doc.flags[key];
    doc.setFlag = async (_, key, value) => { doc.flags[key] = { ...doc.flags[key], ...value }; };
    doc.unsetFlag = async (_, key) => { delete doc.flags[key]; };
  }
  const select = async incoming => {
    guard.isOwner = guard.actor.isOwner = foe.isOwner = incoming;
    token.isOwner = token.actor.isOwner = pc.isOwner = !incoming;
    const view = await w.view();
    planner._onRender({ ...view, target: null, selected: null }, {});
    return view.resistances[0];
  };
  const respond = (row, operation, value = row.score) => action("resistance", {
    dataset: { id: row.id, key: row.key, operation }, closest: () => ({ querySelector: () => ({ value }) })
  });
  foundry.dice = { Roll: class {
    constructor(formula) { assert.equal(formula, "3d6"); }
    async evaluate() { w.during?.(); return { total: w.total ?? 9 }; }
  } };
  await select(false);
  w.adjust("resistance", "WILL");
  w.result = { margin: 3, finaltarget: 14 };
  return Object.assign(w, { select, respond, pc, foe });
}

test("resistance ties block effects, preserve the private timer and never recharge FP", async () => {
  const w = await resistedCaster();
  await w.confirm();
  await w.cast();
  assert.equal(w.fp.value, 5);
  assert.equal((await w.view()).ongoing.length, 0);
  assert.equal(w.pc.flags.spellResistance.margin, 3);
  assert.doesNotMatch(JSON.stringify(w.pc.flags.spellResistance), /Ward|duration|maintain|cost/);
  const request = await w.select(true);
  assert.equal(request.score, 12);
  await w.respond(request, "roll");
  await w.respond(request, "waive");
  const result = await w.select(false);
  assert.equal(result.result, "resisted");
  await w.respond(result, "finish");
  assert.equal((await w.view()).ongoing.length, 0);
  assert.equal(w.fp.value, 5);
  assert.equal(w.pc.flags.spellResistance, undefined);
});

test("a failed resistance starts exactly one local timer at the original cast round", async () => {
  const w = await resistedCaster({ cost: "Variable" });
  w.adjust("cost", "2");
  w.adjust("resistance", "HT");
  await w.confirm();
  await w.cast();
  const request = await w.select(true);
  assert.equal(request.score, 11);
  w.total = 14;
  await w.respond(request, "roll");
  w.combat.round++;
  const result = await w.select(false);
  assert.equal(result.result, "applied");
  await w.respond(result, "finish");
  await w.respond(result, "finish");
  const view = await w.view();
  assert.equal(view.ongoing.length, 1);
  assert.equal(view.ongoing[0].due, 3);
  assert.equal(w.fp.value, 6);
});

test("a waiver permits the spell, GM decisions invalidate stale confirmations and reset to the reply", async () => {
  const w = await resistedCaster();
  await w.confirm();
  await w.cast();
  await w.respond(await w.select(true), "waive");
  const original = await w.select(false);
  assert.equal(original.result, "applied");
  await w.respond(original, "resisted");
  assert.equal((await w.select(false)).result, "applied");
  game.user.isGM = true;
  await w.respond(original, "resisted");
  await w.respond(original, "finish");
  const revised = await w.select(false);
  assert.equal(revised.result, "resisted");
  await w.respond(revised, "reset");
  assert.equal((await w.select(false)).result, "applied");
  assert.equal(w.fp.value, 5);
});

test("private and canceled casts publish nothing, stale replies and canceled requests never activate timers", async () => {
  const w = await resistedCaster();
  await w.confirm();
  game.keyboard = { isModifierActive: () => true };
  await w.cast();
  assert.equal(w.rolls.length, 0);
  game.keyboard = null;
  w.cancel = true;
  await w.cast();
  assert.equal(w.pc.flags.spellResistance, undefined);
  assert.equal(w.fp.value, 8);
  w.cancel = false;
  await w.cast();
  const request = await w.select(true);
  w.during = () => { w.pc.hidden = true; };
  await w.respond(request, "roll");
  assert.equal(w.foe.flags.resist_pc, undefined);
  w.pc.hidden = false;
  const caster = await w.select(false);
  await w.respond(caster, "cancel");
  assert.equal((await w.view()).ongoing.length, 0);
  assert.equal(w.fp.value, 5);
});

test("failed casts use only an explicit failure cost once and never request resistance", async () => {
  const w = await resistedCaster();
  w.adjust("failure", "1");
  w.fail = true;
  await w.confirm();
  await w.cast();
  await w.cast();
  assert.equal(w.fp.value, 7);
  assert.equal(w.pc.flags.spellResistance, undefined);
  assert.equal((await w.view()).ongoing.length, 0);
});

test("Advanced compares completed public rolls with the current turn forecast only", async () => {
  const w = await resistedCaster();
  w.action("jump", { dataset: { id: "spell", view: "advanced" } });
  await w.confirm();
  await w.cast();
  assert.deepEqual((await w.view()).comparisons, [{ number: 1, label: "Ward", forecast: 15, actual: 14, changed: true }]);
  w.combat.round++;
  assert.equal((await w.view()).comparisons, false);
});

test("only the original local draft can confirm a timer, including after reload", async () => {
  const { readCasting } = await import("../scripts/spellcasting.mjs");
  const { resistanceRows, resolveResistance } = await import("../scripts/resistance.mjs");
  const w = await resistedCaster();
  let draft;
  localStorage.setItem = (key, value) => {
    if (key.endsWith(":combat:pc")) draft = JSON.parse(value);
  };
  await w.confirm();
  await w.cast();
  await w.respond(await w.select(true), "waive");
  const answered = await w.select(false);
  const model = { combat: w.combat, combatant: w.pc, token: w.token, targets: [{ token: w.guard }] };
  const other = resistanceRows(model)[0];
  assert.equal(other.finish, false);
  assert.equal(await resolveResistance(() => model, { ...answered, operation: "finish" }), undefined);
  model.draft = { casting: readCasting(draft.casting) };
  assert.equal(model.draft.casting.pending.id, answered.id);
  assert.ok(resistanceRows(model)[0].finish);
  w.guard.id = "replacement";
  const stale = resistanceRows(model)[0];
  assert.equal(stale.result, "unavailable");
  assert.equal(stale.finish, false);
});

test("a blind or unrecognized cast result never posts a margin or starts a resisted timer", async () => {
  for (const result of [{ isBlind: true, margin: 5 }, {}]) {
    const w = await resistedCaster();
    w.result = result;
    await w.confirm();
    await w.cast();
    assert.equal(w.pc.flags.spellResistance, undefined);
    assert.equal((await w.view()).ongoing.length, 0);
  }
});

test("failure costs respect canceled, critical and declined rolls", async () => {
  const w = await resistedCaster();
  w.adjust("failure", "1");
  w.fail = true;
  w.result = { isCritFailure: true };
  await w.confirm();
  w.cancel = true;
  await w.cast();
  assert.equal(w.fp.value, 8);
  w.cancel = false;
  await w.cast();
  assert.equal(w.fp.value, 8);
  const manual = await setupCaster("confirm");
  manual.adjust("failure", "2");
  manual.approve = false;
  manual.fail = true;
  await manual.confirm();
  await manual.cast();
  assert.equal(manual.fp.value, 8);
});

test("Advanced records distinct native targets for both attacks around a shared defense", async () => {
  const w = await setupDefense();
  w.change("add");
  w.edit("", "requestDefense", false);
  w.change("add");
  w.change("condition", 1, "failure");
  w.attackResult = { finaltarget: 13 };
  await w.confirm();
  const request = await w.view(true);
  await w.defend("dodge", request.id);
  await w.view(false);
  w.attackResult = { rtotal: 9, margin: 2 };
  await w.run("resume", 0);
  w.action("jump", { dataset: { id: "queue", view: "advanced" } });
  const { comparisons } = await w.planner._prepareContext();
  assert.deepEqual(comparisons.map(row => [row.number, row.actual]), [[1, 13], [2, 11]]);
});

test("a new tab resumes a shared turn without replay, and the old tab cannot execute its stale queue", async t => {
  const w = await setupDefense();
  const reload = browserSession(t, w);
  const store = new Map();
  game.user.id = "owner";
  await w.select(false);
  Object.assign(w, queueControls({ ...w, initial: await w.planner._prepareContext() }));
  globalThis.localStorage = { getItem: key => store.get(key), setItem: (key, value) => store.set(key, value) };
  w.edit("", "requestDefense", true);
  game.users = [game.user, { isGM: true, id: "gm", active: true }];
  w.change("add");
  w.edit("", "requestDefense", false);
  w.change("add");
  w.change("condition", 1, "failure");
  await w.confirm();
  assert.equal(w.pc.flags.planOwner.user, "owner");
  assert.deepEqual(Object.keys(w.pc.flags.planOwner).sort(), ["id", "stamp", "user"]);
  assert.equal(w.sent.length, 1);
  delete globalThis.sessionStorage;
  const next = await reload();
  assert.equal(next.initial.queue.waiting, "pending");
  const request = await w.view(true);
  await w.defend("dodge", request.id);
  await w.view(false);
  await queueControls(next).run("resume", 0);
  assert.equal(w.sent.length, 3);
  await w.planner.constructor.DEFAULT_OPTIONS.actions.queueRun.call(w.planner, {},
    { dataset: { operation: "resume", index: "0", turn: next.initial.turn } });
  assert.equal(w.sent.length, 3);
  assert.match(w.warnings.at(-1), /Another tab/);
  assert.equal((await reload()).initial.queue.done, 2);
  game.user.id = "gm";
  game.user.isGM = true;
  const gm = await reload();
  assert.equal(gm.initial.foreignPlan, true);
  assert.equal(gm.initial.canUse, false);
  await queueControls(gm).confirm();
  assert.equal(w.sent.length, 3);
});

test("disconnect and reconnect during a public roll invalidate the in-flight response", async () => {
  const w = await setupDefense();
  await w.confirm();
  const { id } = await w.view(true);
  GURPS.performAction = async () => {
    w.planner.connectionChanged();
    w.planner.connectionChanged();
    return true;
  };
  await w.defend("dodge", id);
  assert.equal(w.foe.flags.defenseReply, undefined);
  assert.equal((await w.view()).pending, true);
});

test("Basic groups simultaneous decisions without removing pending work from Advanced", async () => {
  const w = await setupDefense();
  await w.confirm();
  w.pc.flags.spellResistance = { id: "cast", type: "HT", margin: 2, branch: "", targetId: w.foe.id, tokenId: w.guard.id };
  await w.select(true);
  const basic = await w.planner._prepareContext();
  assert.equal(basic.reviews.active, "defense");
  assert.deepEqual(basic.reviews.tabs.map(row => row.pending), [1, 1]);
  assert.ok(basic.reviewPanels.defenses);
  assert.equal(basic.reviewPanels.resistances, false);
  w.action("jump", { dataset: { review: "true", id: "resistance" } });
  const switched = await w.planner._prepareContext();
  assert.equal(switched.reviews.active, "resistance");
  assert.ok(switched.reviewPanels.resistances[0].respond);
  w.action("toggleView", { dataset: { view: "advanced" } });
  const advanced = await w.planner._prepareContext();
  assert.ok(advanced.reviewPanels.defenses[0].canReply);
  assert.ok(advanced.reviewPanels.resistances[0].respond);
  assert.equal(w.sent.length, 1);
});

test("collapsed queues share one sheet read, skip hidden forecasts and rebuild before confirmation", async () => {
  const w = await setup({ targetId: "guard" });
  const { change } = queueControls(w);
  w.action("jump", { dataset: { id: "queue", view: "advanced" } });
  for (let i = 0; i < 10; i++) change("add");
  let reads = 0, forecasts = 0;
  const system = w.token.actor.system, melee = system.melee;
  Object.defineProperty(system, "melee", { get() { reads++; return melee; } });
  const get = game.settings.get;
  game.settings.get = (scope, key) => {
    if (key === "use-tagged-modifiers") forecasts++;
    return get(scope, key);
  };
  w.action("fold", { dataset: { id: "queue" } });
  const closed = await w.planner._prepareContext();
  assert.equal(closed.queue.rows.length, 10);
  assert.equal(reads, 1);
  assert.equal(forecasts, 1);
  melee.a.level = 17;
  w.action("use");
  const review = await w.planner._prepareContext();
  assert.match(review.summary[9], /skill 17/);
  assert.equal(forecasts, 12);
});

test("temporary lease updates skip planner redraws while mixed updates still refresh", async t => {
  const { planner, hooks, combat } = await setup();
  const frames = [];
  const prior = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => frames.push(cb);
  t.after(() => { globalThis.requestAnimationFrame = prior; });
  planner.rendered = true;
  const update = fields => hooks.updateCombatant(combat.combatant, { flags: { "gurps-combat-oracle": fields } });
  update({ actionLease: { id: "lease" } });
  update({ "-=actionLease": null });
  assert.equal(frames.length, 0);
  update({ actionLease: {}, planOwner: {} });
  assert.equal(frames.length, 1);
});

test("Basic hides unavailable extra defenses and Advanced explains disabled queue controls", async () => {
  const w = await setupCaster();
  await w.confirm();
  const basic = await w.view();
  assert.ok(basic.buttons.some(row => row.id === "spell" && row.visible));
  assert.ok(!basic.buttons.some(row => row.formula && row.disabled && row.visible));
  const blank = await setup({});
  blank.action("jump", { dataset: { id: "queue", view: "advanced" } });
  const advanced = await blank.planner._prepareContext();
  assert.match(advanced.queue.addHint, /target/);
  assert.deepEqual(advanced.comparison.groups.flatMap(group => group.items.map(row => row.id)).sort(),
    advanced.comparison.options.map(row => row.id).sort());
});
