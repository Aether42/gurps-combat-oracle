import { warn } from "./feedback.mjs";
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

const clock = () => game.time?.serverTime ?? Date.now();
const currentStamp = combat => turnStamp(combat, combat.id);
export function planOwner(combat, doc) {
  const owner = doc.getFlag?.(scope, "planOwner");
  return owner?.id && owner.stamp === currentStamp(combat) && combat.combatant === doc ? owner : null;
}

// The marker contains no plan, rolls, costs or targets. Only the matching local
// checkpoint can resume it. A GM can release it after reviewing the last action.
export async function claimPlan(model) {
  const { combat, combatant: doc } = model;
  if (!game.users || !game.user.id || !doc.hasPlayerOwner) return null;
  if (planOwner(combat, doc)) throw new Error("Another client already confirmed this turn.");
  const id = foundry.utils.randomID();
  await doc.setFlag(scope, "planOwner", { id, user: game.user.id, stamp: currentStamp(combat) });
  if (planOwner(combat, doc)?.id !== id) throw new Error("Turn owner changed.");
  return id;
}

export function activeLease(combat, doc) {
  const lease = doc.getFlag?.(scope, "actionLease");
  return lease?.id && lease.stamp === currentStamp(combat) && lease.until > clock() ? lease : null;
}

// Best effort across connected owners. A lost connection cannot leave a permanent lock.
export async function reserve(model, current, action, connected = online) {
  const { combat, combatant: doc, token } = model;
  const stamp = currentStamp(combat);
  const actor = token.actor;
  const valid = () => online() && connected() && game.combats.active === combat && combat.active && stamp === currentStamp(combat)
    && combat.combatants.contents.includes(doc) && doc.token?.object === token && token.actor === actor
    && (game.user.isGM || (doc.isOwner && token.isOwner && actor.isOwner));
  if (!valid()) return false;
  const blocked = () => {
    warn("turn-sync", "Another owner is acting. Check chat and retry when they finish or after two minutes.");
    return false;
  };
  if (activeLease(combat, doc)) return blocked();
  if (!game.users?.some?.(user => user.active && user.id !== game.user.id &&
    (user.isGM || token.actor.testUserPermission?.(user, "OWNER"))) && !(game.users && doc.hasPlayerOwner))
    return current() && action(valid);
  const read = () => doc.getFlag(scope, "actionLease");
  const id = foundry.utils.randomID();
  const write = async () => doc.setFlag(scope, "actionLease", { id, stamp, user: game.user.id, until: clock() + 120000 });
  let timer, renewal;
  try {
    try {
      await write();
    } catch (error) {
      console.warn("GCO could not reserve the combatant", error);
      warn("turn-sync", "Could not reserve this action. Check your connection and combatant permissions before retrying.");
      return false;
    }
    await new Promise(resolve => setTimeout(resolve, 120));
    if (read()?.id !== id) return blocked();
    if (!valid() || !current()) {
      warn("turn-sync", "Combat changed. Review the current turn before retrying.");
      return false;
    }
    // Dialogs can remain open longer than the original two-minute lease.
    timer = setInterval(() => {
      if (!valid() || activeLease(combat, doc)?.id !== id) return clearInterval(timer);
      if (!renewal) renewal = write().catch(error => {
        clearInterval(timer);
        console.warn("GCO lease renewal", error);
      }).finally(() => { renewal = null; });
    }, 40000);
    return await action(() => valid() && activeLease(combat, doc)?.id === id);
  } finally {
    clearInterval(timer);
    if (renewal) await renewal;
    if (online() && read()?.id === id) {
      try { await doc.unsetFlag(scope, "actionLease"); }
      catch (error) { console.warn("GCO lease cleanup", error); }
    }
  }
}

const storageKey = (model, reaction) => model.key + (reaction ? ":reaction" : ":execution");
const identity = actor => actor?.uuid || actor?.id;

function latestRecord(model, reaction) {
  const candidates = [];
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      const entry = JSON.parse(globalThis[name]?.getItem(storageKey(model, reaction)) || "null");
      if (entry?.turn === model.turn && Array.isArray(entry.rolled)) candidates.push(entry);
    } catch { /* Storage unavailable or corrupt */ }
  }
  return candidates.sort((a, b) => (b.saved || 0) - (a.saved || 0))[0];
}

export function newerProgress(model, applied) {
  if (!applied?.saved || applied.turn !== model.turn) return false;
  const latest = latestRecord(model, false);
  return latest?.saved > applied.saved && latest.actor === identity(model.token.actor)
    && latest.token === model.token.id && latest.ownerId === applied.ownerId;
}

function saveProgress(key, record) {
  for (const name of ["localStorage", "sessionStorage"]) {
    try {
      if (record) globalThis[name]?.setItem(key, JSON.stringify(record));
      else globalThis[name]?.removeItem?.(key);
    } catch { /* Storage can be blocked or full. Try the other store. */ }
  }
}

export function checkpoint(model, applied, run, hit, movement, interrupted) {
  const { combat, key, turn, token } = model;
  if (turnStamp(combat, key) !== turn || !identity(token.actor)) return;
  const reaction = combat.combatant?.id !== model.combatant.id;
  if (reaction) {
    if (hit?.turn !== turn || !hit.reaction) {
      saveProgress(storageKey(model, true), null);
      return;
    }
    applied = { maneuver: "wait", guided: true, rolled: [] };
  } else if (turn !== applied?.turn) return;
  if (!reaction && (planOwner(combat, model.combatant)?.id ?? null) !== (applied.ownerId ?? null)) return;
  if (newerProgress(model, applied)) return;
  applied.saved = Math.max(Date.now(), (applied.saved || 0) + 1);
  const record = { turn, saved: applied.saved, ownerId: applied.ownerId, actor: identity(token.actor), token: token.id, maneuver: applied.maneuver,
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
  saveProgress(storageKey(model, reaction), record);
}

export function recover(model, reaction = false) {
  const { turn, token, targets } = model;
  try {
    const data = latestRecord(model, reaction);
    if (!reaction && (planOwner(model.combat, model.combatant)?.id ?? null) !== (data?.ownerId ?? null)) return;
    if (!data || data.turn !== turn || !data.actor || data.actor !== identity(token.actor) || data.token !== token.id
      || data.maneuver !== token.actor.system.conditions.maneuver || !Array.isArray(data.rolled)) return;
    const { maneuver, guided, rolled, movement, interrupted } = data;
    const state = { applied: { turn, saved: data.saved, ownerId: data.ownerId, maneuver, guided, rolled: new Set(rolled) }, movement, interrupted };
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
