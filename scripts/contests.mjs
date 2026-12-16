import { branch } from "./turn-sync.mjs";
import { MODULE_ID } from "./state.mjs";
import { GRAPPLE_ACTIONS, GRAPPLING_CHOICES, isGrappling } from "./grappling.mjs";
import { getFeintSkills, hasCondition } from "./gurps.mjs";
import { changeHold, grappleState } from "./grapple-state.mjs";

export const MODES = [{ id: "", label: "Solo · Game Aid" },
  { id: "quick", label: "Quick Contest" }, { id: "regular", label: "Regular Contest" }];
const actions = [...GRAPPLE_ACTIONS, { id: "feint", label: "Feint" }];
const flag = "contest";
const responseKey = source => `reply_${source.id}`;
const read = source => source.getFlag?.(MODULE_ID, flag);
const FEINT = "feintAdjustment";
const adjustment = source => source.getFlag?.(MODULE_ID, FEINT);

function withinWindow(combat, source, data) {
  if (!combat.active || !combat.started || !data || data.branch !== branch(combat)) return false;
  const index = combat.turns.indexOf(source);
  return index >= 0 && combat.round >= data.round && (combat.round < data.until
    || (combat.round === data.until && combat.turn <= index));
}

export function pendingFeint(model) {
  const { combat, combatant } = model;
  const saved = adjustment(combatant);
  if (!saved?.id || saved.spent || !Number.isSafeInteger(saved.amount) || saved.amount < 1
    || !withinWindow(combat, combatant, saved)) return null;
  const target = combat.combatants.contents.find(doc => doc.id === saved.targetId);
  const other = opponent(model, target);
  if (!other || other.id !== saved.tokenId) return null;
  const contest = read(combatant);
  if (contest?.id === saved.id && contest.revision !== saved.revision) return null;
  return { ...saved, name: other.name };
}

export async function spendFeint(model, saved) {
  const current = adjustment(model.combatant);
  if (!saved?.id || current?.id !== saved.id || current.revision !== saved.revision || current.spent) return false;
  await model.combatant.setFlag(MODULE_ID, FEINT, { ...current, spent: true });
  const result = adjustment(model.combatant);
  return result?.id === saved.id && result.spent === true;
}

const validScore = score => Number.isSafeInteger(score) && score >= 3;

export function contestMode(draft) {
  if (!isGrappling(draft) && !["feint", "aoa_feint"].includes(draft.maneuver)) return "";
  return MODES.find(mode => mode.id === draft.contestMode)?.id ?? "";
}

export function check(score, total) {
  if (!validScore(score) || !Number.isInteger(total) || total < 3 || total > 18) return null;
  const success = total <= 4 || (total < 17 && total <= score);
  const margin = score - total;
  return { score, total, success, margin, text: `${total} vs ${score} · ${success ? "success" : "failure"} (${margin >= 0 ? "+" : ""}${margin})` };
}

export function outcome(mode, first, second) {
  if (!second) return "pending";
  if (first.success !== second.success) return first.success ? "first" : "second";
  if (mode === "regular") return "repeat";
  if (first.margin === second.margin) return "tie";
  return first.margin > second.margin ? "first" : "second";
}

function opponent(model, other) {
  if (!other || other.id === model.combatant.id || (!game.user.isGM && (other.hidden || model.combatant.hidden
    || other.token?.hidden || other.token?.object?.document?.hidden || other.token?.object?.visible === false))) return;
  return model.targets.find(item => item.token === other.token?.object && item.token !== model.token);
}

export function requestPlan(model, grapple) {
  const { draft, combatant, combat, target } = model;
  const mode = contestMode(draft);
  if (!mode) return null;
  const other = target && combat.combatants.contents.find(entry => opponent(model, entry) === target);
  const score = grapple ? grapple.level : getFeintSkills(model.token.actor).find(skill => skill.id === draft.feintSkill)?.level;
  const reason = read(combatant)?.id ? "Close your previous contest first."
    : !other ? "Choose a visible opponent in this encounter."
    : !validScore(score) ? "Select a check with an effective score of at least 3." : "";
  const action = grapple ? draft.grappling.action : "feint";
  const hold = grapple && other && grappleState(model, game.user.isGM).rows
    .find(item => item.incoming === (action === "escape") && item.targetId === target.id);
  return { reason, mode, score, targetId: other?.id, action, holdRevision: hold?.revision ?? "",
    ruleset: grapple?.edition ?? "" };
}

function holdResult(model, other, incoming, request) {
  const { action, ruleset, holdRevision } = request;
  if (incoming ? action !== "escape" : !["grapple", "pin", "lock"].includes(action)) return {};
  const current = game.settings.get(MODULE_ID, "grapplingRuleset");
  if (ruleset && ruleset !== current) return { changed: true };
  const holds = grappleState({ ...model, target: other }, game.user.isGM);
  const existing = holds.rows.find(item => !item.incoming && item.targetId === other.id);
  if ((existing?.revision ?? "") !== holdRevision) return { changed: true };
  const hold = existing ?? (action === "grapple" ? holds.candidate : null);
  if (!hold?.editable || hold[action]) return {};
  const technical = ruleset === "technical";
  const cp = technical && (incoming || action === "grapple");
  if (existing && action === "grapple" && !cp) return {};
  const effect = incoming ? "release" : action === "grapple" ? "start" : action;
  const effectLabel = { release: "Confirm release", start: "Confirm grapple", pin: "Confirm pin", lock: "Confirm arm lock" }[effect];
  return { hold, effect, effectLabel, cp, showEffect: effect !== "start" || !existing, existing: Boolean(existing) };
}

// Posture belongs to the opponent. The initiator can only edit their own hold.
function consequences(model, row, other, request, action, result) {
  if (!["throw", "takedown"].includes(action.id)) return {};
  const { incoming, source, id } = row;
  const flag = "outcome_" + source.id;
  const saved = model.combatant.getFlag?.(MODULE_ID, flag);
  const done = saved?.id === id;
  const { ruleset, revision } = request;
  const actor = model.token.actor;
  const posture = actor.system.conditions?.posture || "standing";
  const prone = hasCondition(actor, "prone");
  const grip = grappleState(model, game.user.isGM).rows.find(item => item.incoming === incoming && item.targetId === other.id);
  const key = JSON.stringify([id, revision, incoming, posture, prone, saved?.version, grip?.revision]);
  if (done) return { recorded: saved.label, correction: game.user.isGM && result === "first", key, flag };
  if (result !== "first") return {};
  if (ruleset !== game.settings.get(MODULE_ID, "grapplingRuleset") || request.branch !== branch(model.combat))
    return { changed: true };
  const confirmedHold = incoming && source.getFlag?.(MODULE_ID, flag)?.id === id;
  if (!confirmedHold && (grip?.revision ?? "") !== request.holdRevision) return { changed: true };
  const guidance = GRAPPLING_CHOICES[ruleset] + " · " + (ruleset === "technical"
    ? "Agree on CP spent before confirming the hold." : "Review " + action[ruleset] + " with the GM.");
  if (incoming) return { key, flag, guidance, review: "Review posture", posture, prone,
    canFall: !prone && typeof actor.replacePosture === "function" };
  if (!grip?.editable) return { guidance };
  return { key, flag, guidance, review: "Review hold", grip, technical: ruleset === "technical" };
}

async function recordOutcome(model, row, operation, score) {
  const { combatant, token } = model;
  if (!game.user.isGM && (!combatant.isOwner || !token.actor.isOwner)) return false;
  if (operation === "reopen" && row.correction) {
    return save(combatant, row.flag, { id: "", version: foundry.utils.randomID() });
  }
  if (!row.review) return false;
  let label;
  if (row.incoming) {
    if (operation === "fall" && row.canFall) {
      await token.actor.replacePosture("prone");
      if (!hasCondition(token.actor, "prone")) return false;
      label = "Set prone";
    } else if (operation === "keep") label = "Kept " + (row.prone ? "prone" : row.posture);
  } else if (operation === "keep") label = "Kept hold";
  else if (operation === "release" || operation === "reduce") {
    const release = operation === "release";
    if (!release && (!row.technical || !Number.isSafeInteger(score) || score < 1 || score > row.grip.points)) return false;
    const changed = await changeHold({ ...model, target: row.other }, game.user, row.technical,
      { id: row.grip.id, revision: row.grip.revision, operation: release ? "release" : "set" }, row.grip.points - score);
    if (!changed) return false;
    label = release ? "Released hold" : "Reduced CP by " + score;
  }
  return !!label && save(combatant, row.flag, { id: row.id, label, version: foundry.utils.randomID() });
}

// Each participant writes only their own combatant. A fresh request ID
// invalidates old replies, including those from an earlier Regular attempt.
export function contestRows(model, sources = model.combat.combatants.contents) {
  const { combatant, combat } = model;
  const rows = [];
  for (const source of sources) {
    const request = read(source);
    if (!request?.id) continue;
    const incoming = source !== combatant;
    if (incoming && request.targetId !== combatant.id) continue;
    const target = incoming ? combatant : combat.combatants.contents.find(item => item.id === request.targetId);
    const other = opponent(model, incoming ? source : target);
    const first = check(request.score, request.total);
    const action = actions.find(item => item.id === request.action);
    const mode = MODES.find(item => item.id && item.id === request.mode);
    const row = { id: request.id, source, target, incoming, canClose: !incoming || game.user.isGM };
    if (!other || !first || !action || !mode || (request.branch ?? "") !== branch(combat)) {
      if (!incoming) rows.push({ ...row, unavailable: true });
      continue;
    }
    const reply = target.getFlag?.(MODULE_ID, responseKey(source));
    const second = reply?.id === request.id ? check(reply.score, reply.total) : null;
    const override = ["first", "second", "tie"].includes(request.ruling) && request.ruling;
    const result = override || outcome(mode.id, first, second);
    const self = model.token.name ?? model.token.actor.name;
    const a = incoming ? other.name : self;
    const b = incoming ? self : other.name;
    const verdict = { first: `${a} wins`, second: `${b} wins`, tie: "Tie", repeat: "Another attempt needed",
      pending: `Waiting for ${b}` }[result];
    const applied = combatant.getFlag?.(MODULE_ID, `applied_${source.id}`) === request.id;
    const feint = action.id === "feint" && result === "first";
    const confirmed = feint && adjustment(source)?.id === request.id;
    const canConfirmFeint = feint && !incoming && !confirmed && withinWindow(combat, source, request)
      && !pendingFeint(model);
    const effect = !applied && result === "first" ? holdResult(model, other, incoming, request) : {};
    rows.push({ ...row, other, a, b, first, second, verdict, override, label: action.label, mode: mode.label,
      result, series: request.series || request.id,
      canConfirmFeint, revision: request.revision, until: request.until,
      followUp: feint && !confirmed
        ? "Agree on the defense penalty with the GM. Apply it manually unless confirmed here."
        : result === "first" && ["throw", "takedown"].includes(action.id)
          ? "Confirm posture and holds separately on each participant before closing." : "",
      ...consequences(model, row, other, request, action, result),
      canReply: incoming && result === "pending", repeat: !incoming && result === "repeat",
      hold: null, ...effect, gm: game.user.isGM });
  }
  return rows;
}

async function save(document, key, value) {
  await document.setFlag(MODULE_ID, key, value);
  const saved = document.getFlag(MODULE_ID, key);
  return Object.entries(value).every(([name, field]) => saved?.[name] === field);
}

async function roll() {
  const DiceRoll = foundry.dice?.Roll ?? globalThis.Roll;
  return (await new DiceRoll("3d6").evaluate()).total;
}

export async function startContest(plan, livePlan) {
  if (!plan || plan.reason) return false;
  const total = await roll();
  const live = livePlan();
  if (!live || !check(plan.score, total) || Object.keys(plan).some(key => live.plan?.[key] !== plan[key])) return false;
  const id = foundry.utils.randomID();
  const { combat, draft } = live.model;
  const round = combat.round;
  return save(live.model.combatant, flag, { id, series: id, targetId: plan.targetId,
    round, branch: branch(combat), until: round + Number(draft.maneuver === "feint"), revision: id,
    mode: plan.mode, action: plan.action, score: plan.score, total, ruling: "", holdRevision: plan.holdRevision, ruleset: plan.ruleset });
}

export async function contestAction(liveModel, { id, operation, revision }, score) {
  const find = model => model && contestRows(model).find(item => item.id === id);
  const model = liveModel();
  const row = find(model);
  if (!row) return false;
  const { source, target } = row;
  if (operation === "close" && row.canClose) {
    await source.unsetFlag(MODULE_ID, flag);
    return !read(source);
  }
  if (row.unavailable) return false;
  if (row.key && revision === row.key) return recordOutcome(model, row, operation, score);
  if (operation === "feint") {
    if (!row.canConfirmFeint || row.revision !== revision || !Number.isSafeInteger(score) || score <= 0) return false;
    const { round, until, branch } = read(source);
    return save(source, FEINT, { id, revision, round, until, branch, targetId: target.id, tokenId: row.other.id,
      amount: score, spent: false });
  }
  if (row.gm && ["first", "second", "tie", "reset"].includes(operation)) {
    const saved = adjustment(source);
    if (saved?.id === id && !saved.spent && !await spendFeint({ combatant: source }, saved)) return false;
    if (read(source)?.id !== id) return false;
    return save(source, flag, { ...read(source), revision: foundry.utils.randomID(), ruling: operation === "reset" ? "" : operation });
  }
  if (["apply", "points"].includes(operation) && row.hold && row.hold.revision === revision) {
    let effect = row.effect, points;
    if (operation === "points") {
      if (!row.cp || !Number.isSafeInteger(score) || score <= 0) return false;
      points = row.hold.points + (row.incoming ? -score : score);
      if (points < 0 || !Number.isSafeInteger(points)) return false;
      effect = row.existing ? "set" : "start";
    } else if (row.existing && effect === "start") return false;
    const changed = await changeHold({ ...model, target: row.other }, game.user, row.cp,
      { id: row.hold.id, revision, operation: effect }, points);
    if (changed) await model.combatant.setFlag(MODULE_ID, `applied_${source.id}`, id);
    return changed;
  }
  if (operation === "reply" && row.canReply && validScore(score)) {
    const total = await roll();
    if (!find(liveModel())?.canReply || !check(score, total)) return false;
    return save(target, responseKey(source), { id, score, total });
  }
  if (operation === "repeat" && row.repeat) {
    const total = await roll();
    if (!find(liveModel())?.repeat || !check(row.first.score, total)) return false;
    return save(source, flag, { ...read(source), id: foundry.utils.randomID(), total });
  }
  return false;
}

export function notifyContest(source, changes) {
  const request = changes.flags?.[MODULE_ID]?.contest;
  if (!request?.id || source.parent?.id !== game.combats.active?.id) return;
  const target = source.parent.combatants.contents.find(item => item.id === read(source)?.targetId);
  if (target?.isOwner && (game.user.isGM || (!source.hidden && !target.hidden && source.token?.object?.visible
    && !source.token.hidden && !target.token?.hidden))) {
    const name = foundry.utils.escapeHTML(target.token?.object?.name ?? "the responding combatant");
    ui.notifications.info(`Contest requested. Select ${name} and open Combat Oracle.`);
  }
}
