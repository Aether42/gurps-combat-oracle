import { branch, turnStamp } from "./turn-sync.mjs";
import { MODULE_ID } from "./state.mjs";
import { readAttackChoices } from "./gurps.mjs";

export const WAIT_MODES = { manual: "Manual", assisted: "Assisted", gm: "GM approval" };
export const TRIGGERS = { manual: "Table declaration", move: "Target moves", maneuver: "Target changes maneuver", turn: "Target starts turn" };
export const RESPONSES = { table: "Resolve at table", attack: "Attack", ready: "Ready" };
const labels = { armed: "Waiting", pending: "Awaiting GM approval", ready: "Reaction available",
  resolving: "Resolving reaction", done: "Resolved", dismissed: "Dismissed" };
const FLAG = "waitReaction";
const read = doc => doc.getFlag?.(MODULE_ID, FLAG);
const id = () => foundry.utils.randomID();
const str = value => typeof value === "string" ? value : "";
export function waitMode() {
  const value = game.settings.get(MODULE_ID, "waitMode");
  return Object.hasOwn(WAIT_MODES, value) ? value : "assisted";
}

export function waitInputs(value) {
  return { trigger: Object.hasOwn(TRIGGERS, value?.trigger) ? value.trigger : "manual",
    response: Object.hasOwn(RESPONSES, value?.response) ? value.response : "table",
    requestDefense: value?.requestDefense === true, note: str(value?.note).trim().slice(0, 160), attackId: str(value?.attackId),
    location: str(value?.location) || "Torso", modifier: Number.isSafeInteger(value?.modifier) ? value.modifier : 0 };
}

export function savedReaction(value) {
  if (!str(value?.id)) return null;
  return { id: value.id, requestDefense: value.requestDefense === true, attackId: str(value.attackId), label: str(value.label), location: str(value.location),
    modifier: Number.isSafeInteger(value.modifier) ? value.modifier : 0, ammo: str(value.ammo) };
}

// An unused Wait spans the round boundary until the waiting actor's next initiative.
export function currentWait(combat, doc) {
  const row = read(doc);
  if (!row?.id || (row.branch ?? "") !== branch(combat) || !combat.active || !combat.started || !Object.hasOwn(labels, row.state)) return null;
  const index = combat.turns.indexOf(doc);
  if (index < 0 || combat.round - Number(index > combat.turn) !== row.round) return null;
  return row;
}

export async function armWait(model, inputs, attack, ammo) {
  const { combat, combatant, target } = model;
  if (combat.combatant !== combatant || !combat.started || !combat.active || currentWait(combat, combatant)
    || model.turn !== turnStamp(combat, model.key)) return null;
  const row = { id: id(), revision: id(), branch: branch(combat), round: combat.round, user: game.user.id, state: "armed",
    trigger: inputs.trigger, response: inputs.response, note: inputs.note, targetId: target?.id ?? "" };
  await combatant.setFlag(MODULE_ID, FLAG, row);
  if (currentWait(combat, combatant)?.id !== row.id) return null;
  return savedReaction({ ...inputs, id: row.id, attackId: attack?.id, label: attack?.label, ammo });
}

export function reactionModel(model, row) {
  const saved = model.draft.armedWait;
  if (saved?.id !== row.id || row.response !== "attack") return null;
  return { ...model, target: model.targets.find(item => item.id === row.targetId),
    draft: { ...model.draft, maneuver: "attack", targetId: row.targetId, attackId: saved.attackId,
      locationId: saved.location, attackChoices: readAttackChoices({ situational: saved.modifier }),
      requestDefense: saved.requestDefense, queuedAmmo: saved.ammo, grapplingEnabled: false, route: null, queue: [] } };
}

export function waitControls(model) {
  const row = currentWait(model.combat, model.combatant);
  if (!row || ["done", "dismissed"].includes(row.state)) return null;
  const gm = game.user.isGM;
  const offTurn = model.combat.combatant !== model.combatant;
  const target = model.targets.find(item => item.id === row.targetId);
  return { ...row, status: labels[row.state], triggerLabel: TRIGGERS[row.trigger], responseLabel: RESPONSES[row.response],
    targetName: row.targetId && (target?.name ?? "Unavailable"), gm,
    declare: offTurn && row.state === "armed", approve: gm && row.state === "pending",
    reset: ["pending", "ready"].includes(row.state) || (gm && row.state === "resolving"),
    dismiss: gm || row.state !== "resolving", execute: offTurn && row.state === "ready" };
}

export async function transition(combat, doc, expected, operation) {
  const row = currentWait(combat, doc);
  if (!row || row.id !== expected.id || row.revision !== expected.revision || (!doc.isOwner && !game.user.isGM)) return null;
  const gm = game.user.isGM;
  const offTurn = combat.combatant !== doc;
  let state;
  if (operation === "declare" && offTurn && row.state === "armed") state = waitMode() === "gm" && !gm ? "pending" : "ready";
  if (operation === "detect" && offTurn && row.state === "armed" && waitMode() !== "manual") state = waitMode() === "gm" ? "pending" : "ready";
  if (operation === "approve" && gm && row.state === "pending") state = "ready";
  if (operation === "reset" && (["pending", "ready"].includes(row.state) || (gm && row.state === "resolving"))) state = "armed";
  if (operation === "dismiss" && (row.state !== "resolving" || gm)) state = "dismissed";
  if (operation === "claim" && offTurn && row.state === "ready") state = "resolving";
  if (operation === "finish" && (gm || row.state === "ready" || row.state === "resolving")) state = "done";
  if (operation === "retry" && row.state === "resolving") state = "ready";
  if (!state) return null;
  const next = { ...row, state, revision: id() };
  await doc.setFlag(MODULE_ID, FLAG, next);
  return currentWait(combat, doc)?.revision === next.revision ? next : null;
}

const checking = new Set();
export async function detectWait(hook, doc, changes = {}) {
  const combat = game.combats.active;
  if (!combat?.started || !canvas?.ready || waitMode() === "manual") return;
  let trigger;
  if (hook === "updateCombat" && doc === combat && ("turn" in changes || "round" in changes)) trigger = "turn";
  if (hook === "moveToken" || (hook === "updateToken" && ["x", "y", "elevation"].some(key => key in changes))) trigger = "move";
  if (hook === "updateActor" && (changes.system?.conditions?.maneuver || changes["system.conditions.maneuver"])) trigger = "maneuver";
  // Game Aid setManeuver updates an existing effect or creates the first one.
  if (["createActiveEffect", "updateActiveEffect"].includes(hook)
    && (doc.statuses?.has?.("maneuver") || doc.statuses?.includes?.("maneuver"))
    && (hook === "createActiveEffect" || changes.flags?.gurps?.name || changes["flags.gurps.name"] || changes.changes)) {
    trigger = "maneuver";
    doc = doc.parent;
  }
  if (!trigger) return;
  for (const waiter of combat.turns) {
    const row = currentWait(combat, waiter);
    if (row?.state !== "armed" || row.trigger !== trigger || row.user !== game.user.id || checking.has(row.id)
      || waiter === combat.combatant || !waiter.token?.object?.isOwner) continue;
    const target = canvas.tokens?.placeables?.find(item => item.id === row.targetId);
    if (!target?.visible || target.document.hidden || target.document.parent !== waiter.token.parent
      || combat.turns.some(other => other.hidden && other.token?.object === target)) continue;
    if (trigger === "turn" ? combat.combatant?.token?.object !== target
      : trigger === "move" ? target.document !== doc && target !== doc : target.actor !== doc) continue;
    checking.add(row.id);
    try { await transition(combat, waiter, row, "detect"); }
    finally { checking.delete(row.id); }
  }
}

export function notifyWait(doc, changes) {
  const combat = game.combats.active;
  const row = changes.flags?.[MODULE_ID]?.[FLAG] && combat && currentWait(combat, doc);
  if (!row || !["pending", "ready"].includes(row.state) || (!doc.isOwner && !game.user.isGM)) return;
  const name = foundry.utils.escapeHTML(doc.token?.object?.name || "Combatant");
  ui.notifications.info(`${name} · Wait · ${labels[row.state]}. Select the token and open Combat Oracle.`);
}
