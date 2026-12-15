import test from "node:test";
import assert from "node:assert/strict";
import { attackDetails, planNavigation, planSummary, turnPhase } from "../scripts/turn-display.mjs";
import { attackRollPreview } from "../scripts/gurps.mjs";

test("navigation follows maneuver-specific fields and keeps optional movement optional", () => {
  const state = { selected: {}, special: {}, showMove: true, spellPlan: {} };
  const spell = planNavigation(state);
  assert.deepEqual(spell.steps.map(step => step.id), ["plan", "spell", "move"]);
  assert.equal(spell.next.id, "spell");
  assert.equal(planNavigation({ ...state, special: { spell: {} } }).next, undefined);
  const feint = planNavigation({ ...state, spellPlan: null, targetPlan: true, target: {}, feintSkills: [] });
  assert.equal(feint.next.id, "feint");
  const posture = planNavigation({ selected: {}, special: {}, postures: [] });
  assert.deepEqual(posture.steps.map(step => step.id), ["plan", "posture"]);
  assert.equal(posture.next.id, "posture");
});

test("turn status keeps readiness separate from acting and pausing", () => {
  const state = { started: true, ready: true, finished: true, maneuver: "Attack" };
  assert.equal(turnPhase(state).label, "Ready for your turn");
  assert.match(turnPhase({ ...state, ready: false }).label, /Turn complete/);
  state.onTurn = true;
  assert.equal(turnPhase(state).label, "Your turn");
  state.confirmed = true;
  assert.equal(turnPhase(state).label, "Executing · Attack");
  assert.equal(turnPhase({ ...state, paused: true }).label, "Game paused");
});

test("roll breakdown uses the same cap and modifiers as the forecast", () => {
  const attack = { kind: "melee", level: 16 };
  const location = { penalty: -1 };
  const effects = { skillModifier: 2, fpCost: 2, fpAvailable: 1 };
  const roll = attackRollPreview(attack, location, "move_and_attack", 0, effects);
  const details = attackDetails(attack, location, roll, effects, { options: [] });
  assert.equal(roll.skill, 9);
  assert.equal(details.breakdown, "Sheet 16 · location −1 · maneuver −4 · options +2 · cap 9");
  assert.match(details.options, /2 FP planned/);
  assert.ok(details.shortfall);
});

test("confirmation distinguishes suggestions, queued movement and unavailable targets", () => {
  const selected = { route: {}, probability: "90.7%", summary: "Skill 14 · 90.7% roll success" };
  const plan = { selected, attackPlan: true, special: {}, target: { name: "Guard" },
    attack: { label: "Swing" }, location: { id: "Torso" } };
  assert.deepEqual(planSummary(plan), ["Target · Guard", "Swing · Torso", "Suggested approach only · Skill 14 · 90.7% roll success"]);
  Object.assign(selected, { route: null, queued: {}, queuedCost: "1 yd", canForecastEndpoint: true });
  assert.equal(planSummary(plan)[0], "Queued move · 1 yd");
  assert.match(planSummary(plan).at(-1), /Queued endpoint/);
  assert.deepEqual(planSummary({ selected: {}, special: { spell: { label: "Healing" } } }), ["Healing"]);
});
