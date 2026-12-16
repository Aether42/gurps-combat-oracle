import { currentWait } from "./wait.mjs";
import { branch, epoch, turnStamp } from "./turn-sync.mjs";
import { MODULE_ID } from "./state.mjs";
import { defenseModifier, sheetDefenses } from "./attack-comparison.mjs";
import { circumstances, nativeDefense, performAttack } from "./attack-modifiers.mjs";
import { attackChance, attackOptionEnabled } from "./gurps.mjs";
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
  if (!request?.id || !combat.active || !combat.started || epoch(combat) !== (request.epoch ?? "")
    || combat.round !== request.round || combat.turn !== request.turn) return false;
  if (!request.reaction) return combat.combatant?.id === source.id;
  if (combat.combatant?.id === source.id) return false;
  const wait = currentWait(combat, source);
  return wait?.id === request.reaction && ["resolving", "done"].includes(wait.state)
    && wait.targetId === combat.combatants.contents.find(doc => doc.id === request.targetId)?.token?.object?.id;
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
  const used = { cycle, branch: branch(combat), dodge: 0, parry: 0, block: 0, retreatFrom: "" };
  if (last?.cycle === cycle && (last.branch ?? "") === used.branch) {
    if (typeof last.retreatFrom === "string") used.retreatFrom = last.retreatFrom;
    for (const key of Object.keys(names)) if (Number.isSafeInteger(last[key]) && last[key] > 0) used[key] = last[key];
  }
  return used;
}

const signed = value => value > 0 ? `+${value}` : String(value);
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const posturePattern = circumstances.find(field => field.id === "actorPosture").match;

function options(model, source, request, edits) {
  const actor = model.token.actor;
  const maneuver = actor.system.conditions?.maneuver ?? "";
  const native = model.token.document.getFlag("gurps", "tokenActions") ?? {};
  const scores = sheetDefenses(actor);
  const used = counts(model);
  const barred = native.canDefend === false || maneuver.startsWith("aoa_") || ["allout_attack", "allout_aim"].includes(maneuver);
  const retreatReason = barred || maneuver.startsWith("committed_") || maneuver === "move_and_attack" ? "Maneuver prevents retreat"
    : request.ranged ? "Ranged attack" : used.retreatFrom && used.retreatFrom !== source.id ? "Already retreated from another attacker" : "";
  const settings = game.settings.get("gurps", "use-tagged-modifiers");
  const bucket = GURPS.ModifierBucket?.modifierStack?.modifierList;
  const choices = Object.entries(names).map(([id, label]) => {
    const score = scores[id];
    const adjustment = defenseModifier(request, id);
    // The native counters may include our rolls. Never add them together.
    const total = Math.max(used[id], Number(id === "block" ? native.totalBlocks : id === "parry" ? native.totalParries : 0) || 0);
    const max = id === "block" ? Number(actor.system.conditions?.actions?.maxBlocks ?? 1) + Number(native.extraBlocks ?? 0)
      : id === "parry" ? native.maxParries ?? Infinity : Infinity;
    const reason = barred || (maneuver === "committed_aim" && id !== "dodge")
      || (maneuver === "move_and_attack" && id === "parry") ? "Maneuver restriction"
      : !score ? "No sheet score" : total >= max ? "Limit reached"
      : !GURPS.parselink?.(label)?.action ? "Roll unavailable" : "";
    const rows = nativeDefense(actor, id, settings, bucket);
    const has = pattern => rows.some(([name]) => pattern.test(name));
    const parts = [], skipped = [];
    function add(name, amount, duplicate = false) {
      if (!Number.isSafeInteger(amount) || !amount) return;
      if (duplicate) skipped.push(name);
      else parts.push([name, amount]);
    }
    add("attack options", adjustment);
    add("Feint", -request.feint, has(/\bfeint\b/i));
    add("posture", edits.posture, has(posturePattern));
    add("other", edits.other);
    const fencing = id === "parry" && edits.fencing;
    const retreatAllowed = !retreatReason && attackOptionEnabled({ setting: id === "dodge" ? "dodgeRetreat"
      : fencing ? "fencingRetreat" : "blockRetreat" });
    const nativeRetreat = has(/\bretreat\b/i);
    const retreat = retreatAllowed && (edits.retreat || nativeRetreat);
    if (edits.retreat && retreatAllowed) add("retreat", id === "dodge" || fencing ? 3 : 1, nativeRetreat);
    const nativeParry = id === "parry" && settings?.autoAdd
      && Object.values(native.currentParry ?? {}).some(p => p?.currentPenalty < 0);
    if (id === "parry" && edits.repeat && total) {
      const repeated = rows.some(([name, value]) => value < 0 && /\bparr(y|ies)\b/i.test(name));
      add("repeat parry", edits.rate * total, repeated || nativeParry);
    }
    const modifier = parts.reduce((sum, [, n]) => sum + n, 0);
    const effective = score == null ? null : score + modifier + rows.reduce((sum, [, n]) => sum + n, 0);
    const breakdown = [...rows, ...parts].map(([name, n]) => `${name} ${signed(n)}`);
    if (skipped.length) breakdown.push(`Check native ${skipped.join(", ")} · GCO skipped`);
    if (nativeParry) breakdown.push("Check item penalty in Game Aid");
    if ((edits.retreat || nativeRetreat) && !retreatAllowed) breakdown.push("Retreat unavailable");
    return { id, label, score, total, reason, modifier, retreat, effective, bonus: signed(modifier),
      chance: effective == null ? "" : percent.format(attackChance(Math.max(4, effective))), breakdown: breakdown.join(" · "),
      desc: parts.map(([name, n]) => `${name} ${signed(n)}`).join(", ") };
  });
  return { choices, retreatReason, parries: choices.find(choice => choice.id === "parry").total };
}

export function defenseViews(model, edits) {
  const rows = [];
  for (const source of model.combat.combatants.contents) {
    const request = flag(source, REQUEST);
    if (!request?.id || (source !== model.combatant && request.targetId !== model.combatant.id)) continue;
    const row = defenseView(model, edits?.get(request.id), source);
    if (row) rows.push(row);
  }
  return rows;
}

export function defenseView(model, input, source = model.combat.combatant) {
  const { combat, combatant } = model;
  const request = flag(source, REQUEST);
  if (!current(combat, source, request)) return null;
  const incoming = source.id !== combatant.id;
  if (incoming && request.targetId !== combatant.id) return null;
  const target = combat.combatants.contents.find(item => item.id === request.targetId);
  const other = visible(model, incoming ? source : target);
  if (!other) return incoming ? null : { id: request.id, unavailable: true, canClose: true };
  const last = flag(target, REPLY);
  const reply = last?.id === request.id ? last : last?.answers?.find?.(item => item.id === request.id);
  const answered = reply?.id === request.id && ["defended", "hit"].includes(reply.result);
  const ruling = ["defended", "hit"].includes(request.ruling) && request.ruling;
  const result = ruling || (request.critical ? "hit" : answered ? reply.result : "pending");
  const pending = result === "pending";
  const canReply = incoming && pending && (combatant.isOwner || game.user.isGM);
  const values = input?.id === request.id ? input : {};
  const edits = { posture: Number.isSafeInteger(values.posture) ? values.posture : 0,
    other: Number.isSafeInteger(values.other) ? values.other : 0, retreat: values.retreat === true,
    fencing: values.fencing ?? (canReply && /f$/i.test(model.token.actor.system.equippedparry ?? "")),
    repeat: values.repeat === true, rate: Number.isSafeInteger(values.rate) && values.rate <= 0 ? values.rate : -4 };
  const preview = canReply ? options(model, source, request, edits) : { choices: [] };
  return { id: request.id, incoming, result, pending, canReply, ...preview, edits, name: other.name, targetId: target.id,
    reaction: Boolean(request.reaction), feint: request.feint, critical: request.critical, ruling, gm: game.user.isGM, canClose: !incoming || game.user.isGM,
    response: answered ? names[reply.choice] ?? "No defense" : "",
    status: pending ? (incoming ? "Choose your response" : "Waiting for defense")
      : result === "defended" ? "Defended" : "Hit" };
}

export function defenseResult(model, id) {
  const row = defenseView(model, null, model.combatant);
  if (!row || row.incoming || row.unavailable || row.id !== id) return "missing";
  return row.result === "hit" ? "success" : row.result;
}

export function requestReason(model) {
  if (!model.draft.requestDefense) return "";
  if (!defenseTarget(model)) return "Choose a visible combatant or turn off Request defense.";
  const row = defenseView(model, null, model.combatant);
  if (row?.pending || row?.unavailable) return "Resolve or close the previous defense request first.";
  return "";
}

export async function sendDefense(model, targetId, roll, critical, reaction = "", feint = 0) {
  if (!model || !targetId || defenseTarget(model)?.id !== targetId || requestReason(model)) return null;
  const { combatant, combat } = model;
  const request = { id: foundry.utils.randomID(), targetId, epoch: epoch(combat), round: combat.round, turn: combat.turn,
    reaction, feint, defenseBonus: roll.defenseBonus, dodgeBonus: roll.dodgeBonus, ranged: roll.ranged === true, critical, ruling: "" };
  if (!current(combat, combatant, request)) return null;
  await combatant.setFlag(MODULE_ID, REQUEST, request);
  return flag(combatant, REQUEST)?.id === request.id ? request.id : null;
}

export async function respondDefense(live, { id, operation }, event, edits) {
  const model = live();
  const source = model?.combat.combatants.contents.find(doc => flag(doc, REQUEST)?.id === id);
  const row = source && defenseView(model, edits, source);
  if (!row || id !== row.id) return false;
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
    if (choice.modifier) Object.assign(action, { mod: String(choice.modifier), desc: `GCO · ${choice.desc}` });
    const previous = GURPS.lastTargetedRolls?.[model.token.id];
    const success = await performAttack(GURPS, action, model.token.actor, event);
    const last = GURPS.lastTargetedRolls?.[model.token.id];
    const fresh = last && last !== previous && last.fromUser === game.user.id;
    if (success !== true && !completion.rolled && !(fresh && last.failure === true && last.thing === choice.label)) return false;
    if (privateRoll(event) || (fresh && last.isBlind)) return false;
    result = success === true ? "defended" : "hit";
    usage[operation]++;
    if (choice.retreat) usage.retreatFrom = source.id;
  }
  const latest = live();
  const pending = latest && latest.combat.combatants.contents.includes(source) && defenseView(latest, null, source);
  if (!pending?.canReply || pending.id !== id) return false;
  // Retain independent replies when several Wait reactions interrupt the same turn.
  const stamp = turnStamp(latest.combat, latest.combat.id);
  const last = flag(latest.combatant, REPLY);
  const answers = last?.stamp === stamp ? (last.answers ?? []).filter(item => item.source !== source.id) : [];
  answers.push({ id, choice: operation, result, source: source.id });
  await latest.combatant.setFlag(MODULE_ID, REPLY, { id, choice: operation, result, stamp, answers, ...usage });
  return flag(latest.combatant, REPLY)?.id === id;
}

export function notifyDefense(doc, changes) {
  const combat = game.combats.active;
  const fields = changes.flags?.[MODULE_ID];
  if (!combat || combat.id !== doc.parent?.id || !fields) return;
  const source = fields[REQUEST]?.id ? doc : fields[REPLY]?.id
    && combat.combatants.contents.find(item => flag(item, REQUEST)?.id === fields[REPLY].id);
  if (!source) return;
  const request = flag(source, REQUEST);
  if (!current(combat, source, request) || source.hidden || source.token?.hidden || !source.token?.object?.visible) return;
  const target = combat.combatants.contents.find(item => item.id === request.targetId);
  if (!target || target.hidden || target.token?.hidden || !target.token?.object?.visible) return;
  if (fields[REQUEST]?.id && target.isOwner && !request.critical) {
    ui.notifications.info(`Defense requested. Select ${foundry.utils.escapeHTML(target.token.object.name)} and open Combat Oracle.`);
  }
  if (fields[REPLY]?.id === request.id && source.isOwner) ui.notifications.info("Defense resolved. Review the result in Combat Oracle.");
}
