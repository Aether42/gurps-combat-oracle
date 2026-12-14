import assert from "node:assert/strict";
import test from "node:test";

// Exercise the registered Foundry actions without a browser or a running world.
test("a saved option follows the player from Basic through confirmation and initiative", async () => {
  const hooks = {};
  const scene = { grid: { units: "yd" } };
  let planner;
  class ApplicationV2 {
    render() { planner = this; }
    _onRender() {}
    element = { querySelector: () => ({ addEventListener() {}, querySelector() {} }) };
  }
  const entry = { name: "Broadsword", mode: "Swing", damage: "1d+2 cut", level: 14, reach: "1" };
  const token = {
    isOwner: true, setManeuver() {},
    document: { parent: scene, texture: {}, getFlag() {}, getCenterPoint: () => ({ x: 0, y: 0 }) },
    actor: { name: "Aldric", isOwner: true, system: { conditions: { maneuver: "attack" }, melee: { a: entry } } }
  };
  token.document.object = token;
  const guard = {
    id: "guard", visible: true, name: "Guard", actor: { system: {} },
    document: { texture: {}, getCenterPoint: () => ({ x: 1, y: 0 }) }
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
    GURPS: { performAction() {}, findAttack: () => entry },
    Hooks: { on(name, fn) { hooks[name] = fn; }, once(name, fn) { hooks[name] = fn; } },
    CONST: { TOKEN_DISPOSITIONS: {} },
    game: { combat, world: {}, user: {}, ready: true, system: { id: "gurps" }, combats: { active: combat },
      modules: new Map(), settings: { register() {}, get: () => "off" }, keybindings: { register() {} } },
    canvas: { ready: true, scene, grid: { isGridless: true, measurePath: () => ({ distance: 1 }) },
      tokens: { placeables: [guard] } },
    localStorage: { getItem: () => JSON.stringify({ targetId: "guard", attackChoices: { options: ["deceptive"] } }) }
  });
  await import("../scripts/planner.mjs");
  hooks.init();
  const controls = { tokens: { tools: {} } };
  hooks.getSceneControlButtons(controls);
  controls.tokens.tools["gurps-combat-oracle"].onChange();
  const action = (id, button) => planner.constructor.DEFAULT_OPTIONS.actions[id].call(planner, {}, button);
  const initial = await planner._prepareContext();
  assert.equal(initial.basicOptions[0].roll.skill, 12);
  assert.equal(initial.basicOptions[0].probability, initial.selected.probability);
  // Skip the PIXI overlay in the render hook.
  planner._onRender({ ...initial, target: null }, {});
  action("use");
  const review = await planner._prepareContext();
  assert.ok(review.summary.includes("Deceptive Attack"));
  assert.equal(review.recipient, null);
  await action("confirm");
  const active = await planner._prepareContext();
  assert.equal(active.phase.label, "Executing · Attack");
  assert.equal(active.buttons.find(button => button.primary).id, "roll");
  const button = { dataset: { turn: initial.turn } };
  await Promise.all([action("endTurn", button), action("endTurn", button)]);
  assert.equal(combat.turn, 1);
  assert.equal(ready, false);
  guard.visible = false;
  const next = await planner._prepareContext();
  assert.ok(next.targetPicker.missing);
  assert.ok(next.maneuverEditing);
  assert.match(next.phase.label, /Turn complete/);
});
