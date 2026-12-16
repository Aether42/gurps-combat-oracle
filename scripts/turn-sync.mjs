import { newRun, readQueue } from "./action-queue.mjs";
import { MODULE_ID as scope } from "./state.mjs";
const initiative = combat => combat?.getFlag?.(scope, "initiative");
export const branch = combat => initiative(combat)?.branch || "";
export const epoch = combat => initiative(combat)?.id || "";
export const online = () => game.socket?.connected !== false;

export function turnStamp(combat, key) {
  const id = epoch(combat);
  return [key, combat.round, combat.turn, ...(id ? [id] : [])].join(":");
}

// The originating client sends the stamp in the same update as the turn change.
export function stampTurn(combat, changes) {
  const { round = combat.round, turn = combat.turn } = changes;
  if (round === combat.round && turn === combat.turn) return;
  const rewind = round < combat.round || (round === combat.round && turn < combat.turn);
  const id = foundry.utils.randomID();
  foundry.utils.setProperty(changes, "flags." + scope + ".initiative", { id, branch: rewind ? id : branch(combat) });
}

// Best effort across connected owners. A lost connection cannot leave a permanent lock.
export async function reserve(model, current, action) {
  const { combat, combatant: doc, token } = model;
  if (!game.users?.some?.(user => user.active && user.id !== game.user.id &&
    (user.isGM || token.actor.testUserPermission?.(user, "OWNER")))) return action();
  const read = () => doc.getFlag(scope, "actionLease");
  const now = () => game.time?.serverTime ?? Date.now();
  const stamp = turnStamp(combat, combat.id);
  const existing = read();
  const blocked = () => {
    ui.notifications.warn("Another owner is acting. Check chat and retry when they finish or after two minutes.");
    return false;
  };
  if (existing?.stamp === stamp && existing.until > now()) return blocked();
  const id = foundry.utils.randomID();
  try {
    try {
      await doc.setFlag(scope, "actionLease", { id, stamp, until: now() + 120000 });
    } catch (error) {
      console.warn("GCO could not reserve the combatant", error);
      ui.notifications.warn("Could not reserve this action. Check your connection and combatant permissions before retrying.");
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 120));
    if (read()?.id !== id) return blocked();
    if (!online() || stamp !== turnStamp(combat, combat.id) || !current()) {
      ui.notifications.warn("Combat changed. Review the current turn before retrying.");
      return false;
    }
    return await action();
  } finally {
    if (online() && read()?.id === id) {
      try { await doc.unsetFlag(scope, "actionLease"); }
      catch (error) { console.warn("GCO lease cleanup", error); }
    }
  }
}

const storageKey = (model, reaction) => model.key + (reaction ? ":reaction" : ":execution");
const identity = actor => actor?.uuid || actor?.id;

export function checkpoint(model, applied, run, hit, movement, interrupted) {
  const { combat, key, turn, token } = model;
  if (turnStamp(combat, key) !== turn || !identity(token.actor)) return;
  const reaction = combat.combatant?.id !== model.combatant.id;
  if (reaction) {
    if (hit?.turn !== turn || !hit.reaction) {
      try { globalThis.sessionStorage?.removeItem?.(storageKey(model, true)); } catch { /* Storage unavailable */ }
      return;
    }
    applied = { maneuver: "wait", guided: true, rolled: [] };
  } else if (turn !== applied?.turn) return;
  const record = { turn, actor: identity(token.actor), token: token.id, maneuver: applied.maneuver,
    guided: applied.guided, rolled: [...applied.rolled], interrupted,
    movement: movement?.turn === turn ? movement : null };
  if (run?.turn === turn) {
    const { steps, results, waiting, defense, retry } = run;
    record.run = { steps: readQueue(steps), results, waiting, defense, retry };
  }
  if (hit?.turn === turn) {
    const { id, step, formula, bonus, half, manual, defense, index } = hit;
    record.hit = { reaction: hit.reaction, id, step, formula, bonus, half, manual, defense, index, recipient: identity(hit.recipient) };
  }
  try {
    globalThis.sessionStorage?.setItem(storageKey(model, reaction), JSON.stringify(record));
  } catch (error) {
    console.warn("GCO could not save turn progress", error);
  }
}

export function recover(model, reaction = false) {
  const { turn, token, targets } = model;
  try {
    const data = JSON.parse(globalThis.sessionStorage?.getItem(storageKey(model, reaction)) || "null");
    if (!data || data.turn !== turn || !data.actor || data.actor !== identity(token.actor) || data.token !== token.id
      || data.maneuver !== token.actor.system.conditions.maneuver || !Array.isArray(data.rolled)) return;
    const { maneuver, guided, rolled, movement, interrupted } = data;
    const state = { applied: { turn, maneuver, guided, rolled: new Set(rolled) }, movement, interrupted };
    if (data.run) {
      const { steps, results, waiting, defense, retry } = data.run;
      const run = newRun(turn, steps);
      if (!run.steps.length || !Array.isArray(results) || results.length > run.steps.length) return;
      state.run = { ...run, results, waiting, defense, retry: interrupted || retry, pause: true,
        message: interrupted ? "Interrupted. Check chat and resources before retrying or skipping."
          : "Recovered plan. Review the next step before continuing." };
    }
    if (data.hit) {
      const [step] = readQueue([{ ...data.hit.step, condition: "always" }]);
      if (step?.kind !== "attack") return;
      const actor = targets.find(row => row.id === step.targetId)?.token.actor;
      state.hit = { ...data.hit, turn, step, source: token.actor,
        recipient: data.hit.recipient && identity(actor) === data.hit.recipient ? actor : null };
    }
    return state;
  } catch {
    return undefined;
  }
}
