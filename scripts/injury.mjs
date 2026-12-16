import { epoch, online } from "./turn-sync.mjs";
import { MODULE_ID } from "./state.mjs";
import { ROLL_CHECK } from "./maneuver-effects.mjs";
import { performAttack } from "./attack-modifiers.mjs";
import { privateRoll } from "./active-defense.mjs";

export const INJURY_MODES = { manual: "Manual", assisted: "Assisted", automatic: "Automatic" };
const flag = "aftermath";
const path = `flags.${MODULE_ID}.${flag}`;
const mode = () => game.settings.get(MODULE_ID, "injuryMode");
const state = actor => actor.getFlag?.(MODULE_ID, flag) ?? {};
const active = (actor, id) => actor.statuses?.has(id) ?? false;
const shockId = id => /^shock[1-4]$/.test(id);

export function injuryEstimate(loss, max) {
  const divisor = Math.max(1, Math.floor(max / 10));
  return { shock: Math.min(4, Math.floor(loss / divisor)), major: loss > max / 2, divisor };
}

// Attach the event to the originating HP update. No second HP write, chat parsing
// or competing observer writes. Distinct keys preserve hits arriving during a roll.
export function captureInjury(actor, changes) {
  const combat = game.combats?.active;
  const hp = actor.system?.HP;
  const after = changes.system?.HP?.value ?? changes["system.HP.value"];
  if (!Number.isFinite(after) || !Number.isFinite(hp?.value) || !(hp.max > 0) || after >= hp.value
    || !combat?.started || !combat.active || !actor.isOwner || mode() === "manual"
    || !combat.combatants.contents.some(c => c.actor === actor || c.token?.actor === actor || c.token?.object?.actor === actor)) return;
  const loss = hp.value - after;
  const { shock, major } = injuryEstimate(loss, hp.max);
  if (!shock && !major && after > 0) return;
  const id = foundry.utils.randomID();
  const events = { [id]: { combat: combat.id, round: combat.round, turn: combat.turn, before: hp.value, after, max: hp.max, major, shock } };
  for (const [key, prior] of Object.entries(state(actor).hits ?? {})) {
    if (prior.combat !== combat.id) events["-=" + key] = null;
  }
  foundry.utils.setProperty(changes, path + ".hits", events);
}

export function notifyInjury(actor, changes) {
  if (!actor.isOwner || mode() === "manual") return;
  const hits = changes.flags?.[MODULE_ID]?.[flag]?.hits;
  if (Object.values(hits ?? {}).some(hit => hit?.before != null && hit.combat === game.combats?.active?.id)) {
    ui.notifications.info(`${foundry.utils.escapeHTML(actor.name)} · Review injury in Combat Oracle.`);
  }
}

function existingShock(token, round, shockRound) {
  const history = token.document.getFlag("gurps", "tokenActions")?.lastManeuvers;
  return [...(token.actor.statuses ?? []), ...(history?.[shockRound]?.nextTurnEffects ?? []),
    ...(history?.[round]?.nextTurnEffects ?? [])].find(shockId);
}

export function injuryView({ combat, combatant, token }, advanced = false) {
  const setting = mode();
  const actor = token.actor;
  const hp = actor.system.HP;
  if (setting === "manual" || !combat.started || !combat.active || !hp || !(hp.max > 0)
    || !actor.isOwner || !token.isOwner || active(actor, "dead") || combatant.defeated) return;
  const data = state(actor);
  const hits = Object.entries(data.hits ?? {}).filter(([, hit]) => hit?.combat === combat.id);
  const turn = `${combat.id}:${combat.round}:${combatant.id}`;
  const acting = combat.combatant?.id === combatant.id;
  const stunned = active(actor, "stun");
  const prone = active(actor, "prone") || actor.system.conditions?.posture === "prone";
  const out = data.out === combat.id || active(actor, "unconscious");
  const low = hp.value <= 0;
  const [id, hit] = hits[0] ?? [];
  // Game Aid newTurn(R) consumes effects from R-1, even before this
  // combatant's first turn of the round. Never carry a late click forward.
  const index = combat.turns.findIndex(entry => entry.id === combatant.id);
  const shockRound = index > combat.turn ? Math.max(0, combat.round - 1) : combat.round;
  const current = existingShock(token, combat.round, shockRound);
  const view = { setting: INJURY_MODES[setting], advanced, stunned, prone, out, low, turn,
    hp: hp.value, max: hp.max, penalty: 0, id, hit, shockRound,
    shockStatus: current && Number(current.slice(-1)), automatic: setting === "automatic" };
  if (hit) {
    const loss = hit.before - hit.after;
    const { divisor } = injuryEstimate(loss, hit.max);
    Object.assign(view, { loss, divisor, threshold: hit.max / 2, more: Math.max(0, hits.length - 1),
      canQueue: hit.shock && !current && !out && hit.round === combat.round && index >= 0
        && (index > combat.turn) === (index > hit.turn) && token.document.isOwner !== false,
      check: hit.major && !out && !hit.failed && !hit.resolved ? "knockdown" : null,
      title: hit.failed ? "Knockdown" : hit.resolved ? "Review shock" : hit.major ? "Major wound" : "Injury",
      hint: hit.failed ? "Apply physical stun and prone, or resolve at the table."
        : hit.resolved ? "Knockdown resolved. Queue shock or dismiss if handled."
        : hit.major ? "Check for knockdown and stun. Adjust for location and traits."
        : "Review shock. For special hits, open Advanced." });
  } else if (out) {
    Object.assign(view, { title: "Unconscious", hint: "Resolve recovery at the table.", marked: data.out === combat.id });
  } else if (data.recovered === turn && stunned) {
    Object.assign(view, { title: "Recovery passed", clearStun: true, hint: "Remove physical stun at the end of this turn." });
  } else if (low && acting && data.conscious !== turn) {
    Object.assign(view, { title: "Stay conscious", check: "conscious", penalty: -Math.floor(-hp.value / hp.max),
      hint: "Check before acting. Skip if doing nothing without defending." });
  } else if (stunned && acting && data.recovery !== turn) {
    Object.assign(view, { title: "Recover from stun", check: "recovery", hint: "Do Nothing. Roll at the end of your turn." });
  } else if (stunned || (low && !acting)) {
    Object.assign(view, { title: stunned ? "Physically stunned" : "At or below 0 HP",
      hint: stunned ? "Check recovery at the end of your next turn." : "Check consciousness on your turn." });
  } else return;
  view.key = [turn, epoch(combat), combat.turn, id, view.title, hp.value, hp.max, setting, advanced, shockRound, view.shockStatus, stunned, prone, out].join("|");
  view.canCheck = view.check || (advanced && hit && !hit.failed && !hit.resolved && !out);
  view.rollLabel = advanced ? "Roll adjusted HT" : "Roll HT" + (view.penalty || "");
  view.danger = hp.value <= -hp.max;
  return view;
}

async function setStatus(actor, status, enable) {
  if (active(actor, status) !== enable) await actor.toggleStatusEffect(status, { active: enable });
}

export async function resolveInjury(model, operation, modifier, event, TokenActions, fresh) {
  const { token, combat } = model;
  const actor = token.actor;
  const { round, turn: turnIndex } = combat;
  const stamp = epoch(combat);
  const view = fresh();
  if (!view) return;
  const { turn, hit, id, advanced, check, automatic } = view;
  const stillActive = () => online() && stamp === epoch(combat) && game.combats.active === combat && combat.started && combat.active && combat.round === round
    && combat.turn === turnIndex && token.isOwner && actor.isOwner && (!game.paused || game.user.isGM);
  const write = changes => actor.update(Object.fromEntries(Object.entries(changes).map(([key, value]) => [path + "." + key, value])));
  const finish = (changes = {}) => write({ ...changes, ["hits.-=" + id]: null });
  if (operation === "dismiss" && hit) return finish();
  if (operation === "wake" && view.marked) return write({ "-=out": null });
  if (operation === "skip" && !hit && check) return write({ [check]: turn });
  if (operation === "clear" && view.clearStun) {
    await setStatus(actor, "stun", false);
    return write({ "-=recovered": null });
  }
  if (advanced && ["stun", "prone", "recover"].includes(operation)) {
    return setStatus(actor, operation === "prone" ? "prone" : "stun", operation !== "recover");
  }
  if (operation === "shock" && view.canQueue) {
    const actions = await TokenActions?.fromToken(token);
    if (!actions || !fresh()) return ui.notifications.warn("Check shock in the Game Aid.");
    actions.currentTurn = view.shockRound;
    if (actions.getNextTurnEffects().some(shockId)) return ui.notifications.warn("Check shock in the Game Aid.");
    await actions.addToNextTurn(["shock" + hit.shock]);
    if ((!hit.major || hit.resolved) && !hit.failed) await finish();
    return;
  }
  const knockdown = async () => {
    if (!view.prone) await setStatus(actor, "prone", true);
    if (!stillActive() || !state(actor).hits?.[id]?.failed) return;
    await setStatus(actor, "stun", true);
    if (!state(actor).hits?.[id]) return;
    if (!view.canQueue) return finish();
    await write({ ["hits." + id + ".failed"]: false, ["hits." + id + ".resolved"]: true });
  };
  if (operation === "apply" && hit?.failed) return knockdown();
  const kind = check || "knockdown";
  if (!view.canCheck || !(operation === "roll" || (advanced && ["pass", "fail", "out"].includes(operation)))) return;
  let passed = operation === "pass";
  let unconscious = operation === "out";
  if (operation === "roll") {
    if (privateRoll(event)) return ui.notifications.warn("Use a public HT roll or record the result in Advanced.");
    const mod = advanced ? Number(modifier ?? view.penalty) : view.penalty;
    if (!Number.isSafeInteger(mod) || Math.abs(mod) > 99) return ui.notifications.warn("Enter a whole HT modifier between −99 and 99.");
    const action = GURPS.parselink("HT")?.action;
    if (!action) throw new Error("HT roll unavailable");
    const previous = GURPS.lastTargetedRolls?.[token.id];
    const completion = { rolled: false };
    if (mod) Object.assign(action, { mod: String(mod), desc: "GCO · " + view.title });
    const result = await performAttack(GURPS, { ...action, [ROLL_CHECK]: completion }, actor, event);
    const last = GURPS.lastTargetedRolls?.[token.id];
    const rolled = last && last !== previous && last.fromUser === game.user.id && last.thing === (action.name ?? "HT");
    if ((last !== previous && last?.isBlind) || (!rolled && !completion.rolled && result !== true)) return;
    if (!fresh()) return ui.notifications.warn("The injury or turn changed. Review the roll in chat before recording it.");
    passed = result === true;
    if (!passed && kind === "knockdown") {
      if (!rolled || !Number.isFinite(last.margin)) return ui.notifications.warn("Check the margin in chat and record the result in Advanced.");
      unconscious = last.isCritFailure || last.margin <= -5;
    }
  }
  if (unconscious || (kind === "conscious" && !passed)) {
    const mark = { out: combat.id };
    return hit ? finish(mark) : write(mark);
  }
  if (kind === "conscious") return write({ conscious: turn });
  if (kind === "recovery") {
    await write({ recovery: turn, ...(passed ? { recovered: turn } : {}) });
    if (passed && automatic && stillActive()) {
      await setStatus(actor, "stun", false);
      await write({ "-=recovered": null });
    }
    return;
  }
  if (!passed) {
    await write({ ["hits." + id + ".failed"]: true });
    if (automatic && state(actor).hits?.[id]?.failed && stillActive()) await knockdown();
  } else if (view.canQueue) await write({ ["hits." + id + ".resolved"]: true });
  else await finish();
}
