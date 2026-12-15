import { MODULE_ID } from "./state.mjs";
import { defenseModifier, sheetDefenses } from "./attack-comparison.mjs";
import { performAttack } from "./attack-modifiers.mjs";
import { ROLL_CHECK } from "./maneuver-effects.mjs";

const REQUEST = "defenseRequest";
const REPLY = "defenseReply";
const names = { dodge: "Dodge", parry: "Parry", block: "Block" };
const flag = (doc, key) => doc?.getFlag?.(MODULE_ID, key);

export function privateRoll(event) {
  const key = game.settings.settings?.has("core.messageMode") ? "messageMode" : "rollMode";
  return Boolean(event?.shiftKey || event?.ctrlKey || event?.metaKey || event?.altKey || event?.blind
    || event?.data?.private || game.keyboard?.isModifierActive?.("Control")
    || ["blind", "gm", "self", "blindroll", "gmroll", "selfroll"].includes(game.settings.get("core", key)));
}

function current(combat, source, request) {
  return Boolean(request?.id && combat.active && combat.started && combat.combatant?.id === source.id
    && combat.round === request.round && combat.turn === request.turn);
}

function visible(model, other) {
  if (!other || other === model.combatant || other.hidden || model.combatant.hidden
    || other.token?.hidden || other.token?.object?.document.hidden || model.token.document.hidden) return;
  return model.targets.find(item => item.token === other.token?.object && item.token !== model.token);
}

export function defenseTarget(model) {
  return model.target && model.combat.combatants.contents.find(other => visible(model, other) === model.target);
}

// Count GCO responses since the defender's last initiative, even across a round boundary.
function counts(model) {
  const { combat, combatant } = model;
  const index = combat.turns.indexOf(combatant);
  const cycle = combat.round - (index > combat.turn ? 1 : 0);
  const last = flag(combatant, REPLY);
  const used = { cycle, dodge: 0, parry: 0, block: 0 };
  if (last?.cycle === cycle) {
    for (const key of Object.keys(names)) if (Number.isSafeInteger(last[key]) && last[key] > 0) used[key] = last[key];
  }
  return used;
}

function options(model, request) {
  const actor = model.token.actor;
  const maneuver = actor.system.conditions?.maneuver ?? "";
  const native = model.token.document.getFlag("gurps", "tokenActions") ?? {};
  const scores = sheetDefenses(actor);
  const used = counts(model);
  const barred = native.canDefend === false || maneuver.startsWith("aoa_") || ["allout_attack", "allout_aim"].includes(maneuver);
  return Object.entries(names).map(([id, label]) => {
    const score = scores[id];
    const adjustment = defenseModifier(request, id);
    const modifier = Number.isSafeInteger(adjustment) ? adjustment : 0;
    // The native counters may include our rolls. Never add them together.
    const total = Math.max(used[id], Number(id === "block" ? native.totalBlocks : id === "parry" ? native.totalParries : 0) || 0);
    const max = id === "block" ? Number(actor.system.conditions?.actions?.maxBlocks ?? 1) + Number(native.extraBlocks ?? 0)
      : id === "parry" ? native.maxParries ?? Infinity : Infinity;
    const reason = barred || (maneuver === "committed_aim" && id !== "dodge") ? "Maneuver restriction"
      : !score ? "No sheet score" : total >= max ? "Limit reached"
      : !GURPS.parselink?.(label)?.action ? "Roll unavailable" : "";
    return { id, label, score, total, reason, modifier, bonus: modifier > 0 ? `+${modifier}` : String(modifier) };
  });
}

export function defenseView(model) {
  const { combat, combatant } = model;
  const source = combat.combatant;
  const request = flag(source, REQUEST);
  if (!current(combat, source, request)) return null;
  const incoming = source.id !== combatant.id;
  if (incoming && request.targetId !== combatant.id) return null;
  const target = combat.combatants.contents.find(item => item.id === request.targetId);
  const other = visible(model, incoming ? source : target);
  if (!other) return incoming ? null : { id: request.id, unavailable: true, canClose: true };
  const reply = flag(target, REPLY);
  const answered = reply?.id === request.id && ["defended", "hit"].includes(reply.result);
  const ruling = ["defended", "hit"].includes(request.ruling) && request.ruling;
  const result = ruling || (request.critical ? "hit" : answered ? reply.result : "pending");
  const pending = result === "pending";
  const canReply = incoming && pending && (combatant.isOwner || game.user.isGM);
  const choices = canReply ? options(model, request) : [];
  return { id: request.id, incoming, result, pending, canReply, choices, name: other.name, targetId: target.id,
    critical: request.critical, ruling, gm: game.user.isGM, canClose: !incoming || game.user.isGM,
    response: answered ? names[reply.choice] ?? "No defense" : "",
    status: pending ? (incoming ? "Choose your response" : "Waiting for defense")
      : result === "defended" ? "Defended" : "Hit" };
}

export function defenseResult(model, id) {
  const row = defenseView(model);
  if (!row || row.incoming || row.unavailable || row.id !== id) return "missing";
  return row.result === "hit" ? "success" : row.result;
}

export function requestReason(model) {
  if (!model.draft.requestDefense) return "";
  if (!defenseTarget(model)) return "Choose a visible combatant or turn off Request defense.";
  const row = defenseView(model);
  if (row?.pending || row?.unavailable) return "Resolve or close the previous defense request first.";
  return "";
}

export async function sendDefense(model, targetId, roll, critical) {
  if (!model || !targetId || defenseTarget(model)?.id !== targetId || requestReason(model)) return null;
  const { combatant, combat } = model;
  const request = { id: foundry.utils.randomID(), targetId, round: combat.round, turn: combat.turn,
    defenseBonus: roll.defenseBonus, dodgeBonus: roll.dodgeBonus, critical, ruling: "" };
  if (!current(combat, combatant, request)) return null;
  await combatant.setFlag(MODULE_ID, REQUEST, request);
  return flag(combatant, REQUEST)?.id === request.id ? request.id : null;
}

export async function respondDefense(live, { id, operation }, event) {
  const model = live();
  const row = model && defenseView(model);
  if (!row || id !== row.id) return false;
  const source = model.combat.combatant;
  if (operation === "close" && row.canClose) {
    await source.unsetFlag(MODULE_ID, REQUEST);
    return !flag(source, REQUEST);
  }
  if (row.gm && ["hit", "defended", "reset"].includes(operation)) {
    const ruling = operation === "reset" ? "" : operation;
    await source.setFlag(MODULE_ID, REQUEST, { ...flag(source, REQUEST), ruling });
    return flag(source, REQUEST)?.ruling === ruling;
  }
  if (!row.canReply) return false;
  const usage = counts(model);
  let result = "hit";
  if (operation !== "none") {
    const choice = row.choices.find(item => item.id === operation && !item.reason);
    if (!choice || privateRoll(event)) return false;
    const completion = { rolled: false };
    const action = { ...GURPS.parselink(choice.label).action, [ROLL_CHECK]: completion };
    if (choice.modifier) Object.assign(action, { mod: String(choice.modifier), desc: "GCO · attack options" });
    const previous = GURPS.lastTargetedRolls?.[model.token.id];
    const success = await performAttack(GURPS, action, model.token.actor, event);
    const last = GURPS.lastTargetedRolls?.[model.token.id];
    const fresh = last && last !== previous && last.fromUser === game.user.id;
    if (success !== true && !completion.rolled && !(fresh && last.failure === true && last.thing === choice.label)) return false;
    if (privateRoll(event) || (fresh && last.isBlind)) return false;
    result = success === true ? "defended" : "hit";
    usage[operation]++;
  }
  const latest = live();
  const pending = latest && defenseView(latest);
  if (!pending?.canReply || pending.id !== id) return false;
  await latest.combatant.setFlag(MODULE_ID, REPLY, { id, choice: operation, result, ...usage });
  return flag(latest.combatant, REPLY)?.id === id;
}

export function notifyDefense(doc, changes) {
  const combat = game.combats.active;
  const fields = changes.flags?.[MODULE_ID];
  if (!combat || combat.id !== doc.parent?.id || !fields) return;
  const source = combat.combatant;
  const request = flag(source, REQUEST);
  if (!current(combat, source, request) || source.hidden || source.token?.hidden || !source.token?.object?.visible) return;
  const target = combat.combatants.contents.find(item => item.id === request.targetId);
  if (!target || target.hidden || target.token?.hidden || !target.token?.object?.visible) return;
  if (fields[REQUEST]?.id && target.isOwner && !request.critical) {
    ui.notifications.info(`Defense requested. Select ${foundry.utils.escapeHTML(target.token.object.name)} and open Combat Oracle.`);
  }
  if (fields[REPLY]?.id === request.id && source.isOwner) ui.notifications.info("Defense resolved. Review the result in Combat Oracle.");
}
