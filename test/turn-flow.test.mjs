import assert from "node:assert/strict";
import test from "node:test";

// Exercise the registered Foundry actions without a browser or a running world.
let fixtureId = 0;
async function setup(draft = { targetId: "guard", attackChoices: { options: ["deceptive"] } }) {
  const calls = [], warnings = [];
  let automatic = true, change;
  const hooks = {};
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
      utils: { getProperty: () => entry } },
    ui: { notifications: { warn: message => warnings.push(message), error: assert.fail } },
    GURPS: { performAction(action) { calls.push(action.type); }, findAttack: () => entry },
    Hooks: { on(name, fn) { hooks[name] = fn; }, once(name, fn) { hooks[name] = fn; } },
    CONST: { TOKEN_DISPOSITIONS: {} },
    game: { combat, world: {}, user: {}, ready: true, system: { id: "gurps" }, combats: { active: combat },
      modules: new Map(), settings: { register() {}, get: (_, key) => key === "autoExecute" ? automatic : "off",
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
  return { action, initial, planner, combat, guard, token, calls, warnings, ready: () => ready,
    automatic: () => automatic, toggle: checked => change({ target: { name: "autoExecute", checked } }),
    chooseManeuver: value => change({ target: { name: "maneuver", value } }) };
}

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
