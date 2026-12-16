import { MODULE_ID } from "./state.mjs";
import { CONCENTRATE, getAttacks, getFeintSkills, getManeuvers, getSpells, readAttackChoices } from "./gurps.mjs";
import { maneuverActions, usesTargetPicker } from "./maneuver-actions.mjs";
import { plannedSteps, readQueue } from "./action-queue.mjs";
import { readGrappling, isGrappling } from "./grappling.mjs";
import { readCasting, spellKey } from "./spellcasting.mjs";
import { readRoute, position, samePosition } from "./movement.mjs";
import { waitInputs } from "./wait.mjs";
import { ammoFor, resourceKey } from "./resources.mjs";
import { isBow } from "./preparation.mjs";

export const presetDefaults = { targets: true, modifiers: false, sequence: true, path: false };
const text = value => typeof value === "string" ? value : "";
const entry = item => item && { id: item.id, label: item.label };
const valid = item => text(item?.id) && text(item.name) && text(item.plan?.maneuver);
const sceneId = model => model.token.document.parent?.id ?? model.combat.id;

export function libraryKey({ token, combatant }) {
  const actor = token.actor.id ?? token.document.actorId ?? token.actor.uuid ?? combatant.id;
  return [MODULE_ID, "plans-v1", game.world.id, game.user.id, actor].join(":");
}

// Use a separate browser record per actor. A storage failure must never prevent confirmation.
export class PlanLibrary {
  #session = new Map();
  #cache = new Map();

  read(key) {
    if (this.#session.has(key)) return this.#session.get(key);
    try {
      const raw = localStorage.getItem(key);
      const cached = this.#cache.get(key);
      if (cached && cached.raw === raw) return cached.data;
      const parsed = JSON.parse(raw);
      const data = { last: valid(parsed?.last) ? parsed.last : null, items: Array.isArray(parsed?.items) ? parsed.items.filter(valid) : [] };
      this.#cache.set(key, { raw, data });
      return data;
    } catch {
      return { last: null, items: [] };
    }
  }

  write(key, data) {
    this.#cache.delete(key);
    try {
      localStorage.setItem(key, JSON.stringify({ last: data.last, items: data.items }));
      this.#session.delete(key);
    } catch {
      this.#session.set(key, { ...data, temporary: true });
    }
  }
}

function attackInputs(value, modifiers) {
  const choices = readAttackChoices(value);
  if (!modifiers) Object.assign(choices, { situational: 0, circumstances: {} });
  return choices;
}

function grappleInputs(value, modifiers) {
  const result = readGrappling(value);
  result.penaltyKey = "";
  if (!modifiers) result.modifier = 0;
  return result;
}

function prepInputs(value, modifiers) {
  const result = {};
  for (const id of ["draw", "quick"]) {
    const step = value?.[id];
    if (step) result[id] = { enabled: step.enabled === true, skillId: text(step.skillId), skillName: text(step.skillName),
      modifier: modifiers && Number.isSafeInteger(step.modifier) ? step.modifier : 0 };
  }
  return result;
}

// Only retain planning inputs. Target slots preserve who shares a target even when
// the player chooses not to remember token IDs.
export function capturePlan(model, { attack, prep, grapple, spell, wait }, options = presetDefaults) {
  const { draft, token } = model;
  const { maneuver } = draft;
  const modifiers = options.modifiers;
  const ids = [];
  const slot = id => {
    if (!id) return "";
    if (!ids.includes(id)) ids.push(id);
    return String(ids.indexOf(id));
  };
  const casting = maneuver === CONCENTRATE;
  const actions = maneuverActions(maneuver);
  const useAttack = !isGrappling(draft) && actions.some(item => item.id === "roll");
  const targeting = casting || usesTargetPicker(maneuver);
  const plan = { maneuver, target: targeting ? slot(casting ? draft.spellTargetId : draft.targetId) : "",
    options: { ...options }, scene: options.targets || options.path ? sceneId(model) : "",
    route: options.path ? readRoute(draft.route) : null, queue: [], preparations: {} };
  if (useAttack) Object.assign(plan, { attack: entry(attack), locationId: draft.locationId,
    attackChoices: attackInputs(draft.attackChoices, modifiers), requestDefense: draft.requestDefense });
  if (grapple) {
    plan.grappling = grappleInputs(draft.grappling, modifiers);
    if (grapple.check) Object.assign(plan.grappling, { base: grapple.check.id, baseLabel: grapple.check.label });
  }
  if (actions.some(item => item.id === "feint")) {
    plan.feint = entry(getFeintSkills(token.actor).find(item => item.id === draft.feintSkill));
  }
  if (maneuver === "change_posture") plan.posture = draft.posture;
  if (grapple || plan.feint) plan.contestMode = draft.contestMode;
  if (casting && spell) {
    plan.spell = entry(spell);
    const key = spellKey(spell);
    const inputs = { ...draft.casting.overrides[key] };
    delete inputs.penalty;
    if (!modifiers) delete inputs.modifier;
    plan.overrides = readCasting({ overrides: { [key]: inputs } }).overrides;
  }
  if (wait) {
    plan.wait = waitInputs(draft.wait);
    if (!modifiers) plan.wait.modifier = 0;
    if (wait.isAttack && wait.attack) {
      plan.wait.attackId = wait.attack.id;
      plan.waitAttack = entry(wait.attack);
    }
  }
  if (prep?.ready) plan.bow = entry(prep.bow);
  if (options.sequence) {
    plan.queue = readQueue(plannedSteps(draft)).map(step => ({
      ...step, targetId: slot(step.targetId), ammo: "",
      attackChoices: attackInputs(step.attackChoices, modifiers), grappling: grappleInputs(step.grappling, modifiers)
    }));
  }
  const attacks = plan.queue.length ? getAttacks(token.actor) : [];
  const bows = [prep?.bow, ...plan.queue.filter(step => step.kind === "attack")
    .map(step => attacks.find(item => item.id === step.base && item.label === step.label))];
  for (const bow of bows.filter(Boolean)) {
    const key = resourceKey(bow);
    if (draft.preparations[key] || isBow(bow)) plan.preparations[key] = prepInputs(draft.preparations[key], modifiers);
  }
  plan.targets = ids.map(id => options.targets ? id : "");
  return plan;
}

export function restorePlan(model, plan, replacements = {}) {
  const { draft, token, targets } = model;
  const { maneuver } = plan;
  if (!getManeuvers().some(item => item.id === maneuver)) return { error: "This maneuver is unavailable in the current world." };
  if (!Array.isArray(plan.targets) || !Array.isArray(plan.queue)) return { error: "This saved plan is incomplete." };
  const queue = readQueue(plan.queue);
  if (queue.length !== plan.queue.length || queue.some(step => step.maneuver !== maneuver)) return { error: "This saved queue is invalid." };
  const attacks = getAttacks(token.actor);
  const match = (list, ref) => list.find(item => item.id === ref.id && item.label === ref.label);
  for (const ref of [plan.attack, plan.waitAttack, plan.bow, ...queue.filter(step => step.kind === "attack")
    .map(step => ({ id: step.base, label: step.label }))].filter(Boolean)) {
    if (!match(attacks, ref)) return { error: "A saved attack changed or is missing. Check the actor sheet." };
  }
  if (plan.spell && !match(getSpells(token.actor), plan.spell)) return { error: "The saved spell changed or is missing." };
  if (plan.feint && !match(getFeintSkills(token.actor), plan.feint)) return { error: "The saved Feint skill changed or is missing." };
  const casting = maneuver === CONCENTRATE;
  const current = casting ? draft.spellTargetId : draft.targetId;
  const missing = [];
  const resolved = plan.targets.map((id, index) => {
    const saved = plan.options?.targets && plan.scene === sceneId(model) ? id : "";
    const fallback = !plan.options?.targets && plan.targets.length === 1 ? current : "";
    const chosen = replacements[index] ?? (saved || fallback);
    if (targets.some(item => item.id === chosen)) return chosen;
    const steps = queue.flatMap((step, n) => step.targetId === String(index) ? [n + 1] : []);
    missing.push({ index, label: steps.length ? (steps.length === 1 ? "Step " : "Steps ") + steps.join(", ") : "Target" });
    return "";
  });
  if (missing.length) return { missing };
  const patch = { maneuver, queue, route: null, grapplingEnabled: Boolean(plan.grappling),
    contestMode: ["regular", "quick"].includes(plan.contestMode) ? plan.contestMode : "" };
  if (casting || usesTargetPicker(maneuver)) {
    patch[casting ? "spellTargetId" : "targetId"] = resolved[plan.target] ||
      (!plan.options?.targets && targets.some(item => item.id === current) ? current : "");
  }
  if (plan.attackChoices) Object.assign(patch, { attackId: plan.attack?.id ?? null,
    locationId: text(plan.locationId) || "Torso", attackChoices: readAttackChoices(plan.attackChoices),
    requestDefense: plan.requestDefense === true });
  if (plan.grappling) patch.grappling = grappleInputs(plan.grappling, true);
  if (maneuver === "wait") patch.wait = waitInputs(plan.wait);
  if (maneuver === "ready") patch.readyBow = text(plan.bow?.id);
  if (maneuver === "change_posture") patch.posture = text(plan.posture);
  if (maneuverActions(maneuver).some(item => item.id === "feint")) patch.feintSkill = text(plan.feint?.id);
  if (casting) {
    patch.spellId = text(plan.spell?.id);
    if (plan.spell) {
      const key = spellKey(plan.spell);
      const inputs = readCasting({ overrides: plan.overrides }).overrides[key] ?? {};
      patch.casting = { ...draft.casting, overrides: { ...draft.casting.overrides, [key]: inputs } };
    }
  }
  for (const step of queue) {
    step.targetId = resolved[step.targetId];
    if (!step.targetId) return { error: "A queued target is missing." };
    if (step.kind === "attack") step.ammo = ammoFor(draft, match(attacks, { id: step.base, label: step.label }));
  }
  patch.preparations = { ...draft.preparations };
  for (const bow of attacks.filter(isBow)) {
    const key = resourceKey(bow);
    if (plan.preparations?.[key]) patch.preparations[key] = prepInputs(plan.preparations[key], true);
  }
  const route = readRoute(plan.route);
  if (route && plan.scene === sceneId(model) && samePosition(route.origin, position(token.document))) patch.route = route;
  return { patch, droppedPath: Boolean(route && !patch.route) };
}
