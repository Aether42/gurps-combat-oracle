import { warn } from "./feedback.mjs";
import { MODULE_ID } from "./state.mjs";

const FLAG = "maneuverInterruption";
const CONCENTRATION = "concentrationCheck";
export const ROLL_CHECK = Symbol("rollCheck");
const rolling = new Set();
const installed = new WeakSet();
const aimManeuvers = new Set(["aim", "committed_aim", "allout_aim"]);
const defenses = new Set(["dodge", "parry", "block", "currentdodge", "equippedparry", "equippedblock"]);

export function isActiveDefense(action, formula) {
  if (action?.type === "weapon-parry" || action?.type === "weapon-block") return true;
  if (action?.type === "attribute") {
    return [action.attrkey, action.attribute, action.path].some(value => defenses.has(value?.toLowerCase?.()));
  }
  if (action?.type || typeof formula !== "string") return false;
  // Sheet controls and weapon defenses can pass only the OTF to the completed roll.
  const otf = /\[(?:@[^@\[\]]+@)?([^\]\r\n]+)\]\s*$/.exec(formula)?.[1];
  return /^(?:(?:dodge|parry|block)(?:\s*[+-]\d+)?|[pb]:"[^"]+")$/i.test(otf ?? "");
}

function turnContext(combat, token, initiativeIndex) {
  if (!combat?.started) return null;
  const index = initiativeIndex ?? combat.turns.findIndex(combatant => combatant.token === token.document);
  if (index < 0) return null;
  return Math.max(0, combat.round - (index > combat.turn ? 1 : 0));
}

function encounterFlag(token, key, combat) {
  const data = token.document.getFlag(MODULE_ID, key);
  return data?.combat === combat?.id ? data : null;
}

function clearAim(actions) {
  actions.currentAim = Object.fromEntries(Object.entries(actions.currentAim ?? {}).map(([key, entry]) =>
    [key, { ...entry, aimBonus: 0, startAt: null, targetToken: null }]));
}

export function pendingConcentration(combat, token) {
  if (!combat?.started || token.actor?.system.conditions?.maneuver !== "concentrate") return null;
  return encounterFlag(token, CONCENTRATION, combat);
}

export function lostConcentration(combat, token) {
  const round = turnContext(combat, token);
  return round !== null && encounterFlag(token, FLAG, combat)?.concentrate === round;
}

function afterRollDialog(callback) {
  if (!globalThis.document) return;
  const dialog = [...document.querySelectorAll("dialog[open]")].reverse()
    .find(element => element.querySelector('button[data-action="roll"]'));
  if (!dialog) {
    setTimeout(callback, 0);
    return;
  }
  // Game Aid waits for its confirmation dialog to close before opening another roll.
  const hook = Hooks.on("closeDialogV2", application => {
    if (application.id !== dialog.id) return;
    Hooks.off("closeDialogV2", hook);
    setTimeout(callback, 0);
  });
}

export async function rollConcentrationCheck(combat, token) {
  const document = token.document;
  const key = document.uuid ?? document;
  const check = pendingConcentration(combat, token);
  if (!check || rolling.has(key) || !token.isOwner || !token.actor.isOwner) return;
  rolling.add(key);
  let next = false;
  try {
    const action = GURPS.parselink("Will-3")?.action;
    if (!action) throw new Error("Will−3 is unavailable");
    if (!game.settings.get("gurps", "show-confirmation-roll-dialog")) {
      const confirmed = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Maintain Concentration" },
        content: "<p>You rolled an active defense. Roll Will−3 to maintain concentration.</p>",
        rejectClose: false
      });
      if (!confirmed) return;
    }
    if (pendingConcentration(game.combats?.active, token)?.id !== check.id) return;
    const completion = { rolled: false };
    const passed = await GURPS.performAction({ ...action, [ROLL_CHECK]: completion }, token.actor, {});
    const current = pendingConcentration(game.combats?.active, token);
    if (!completion.rolled || current?.id !== check.id) return;
    if (!passed) {
      const marker = encounterFlag(token, FLAG, combat);
      await document.update({
        "flags.gurps.tokenActions.concentrateTurns": 0,
        [`flags.${MODULE_ID}.${FLAG}`]: { ...marker, combat: combat.id, concentrate: turnContext(combat, token) ?? check.round },
        [`flags.${MODULE_ID}.-=${CONCENTRATION}`]: null
      });
      warn("maneuver-effects", "Will−3 failed. Concentration was lost.");
    } else if (current.count > 1) {
      await document.setFlag(MODULE_ID, CONCENTRATION, { ...current, count: current.count - 1 });
      next = true;
    } else {
      await document.unsetFlag(MODULE_ID, CONCENTRATION);
    }
  } catch (error) {
    console.warn("GURPS Combat Oracle | Concentration check could not be completed", error);
    warn("maneuver-effects", "GCO could not complete the Will−3 check. Retry it in the planner.");
  } finally {
    rolling.delete(key);
  }
  if (next) afterRollDialog(() => void rollConcentrationCheck(combat, token));
}

export function maneuverProgress(combat, token, maneuver, initiativeIndex) {
  const actions = token.document.getFlag("gurps", "tokenActions") ?? {};
  const interrupted = encounterFlag(token, FLAG, combat);
  const round = turnContext(combat, token, initiativeIndex);
  const aimBonus = Math.max(0, ...Object.values(actions.currentAim ?? {}).map(entry => Number(entry.aimBonus) || 0));
  const rows = [];
  if (aimBonus || aimManeuvers.has(maneuver)) rows.push({ label: "Aim", value: aimBonus ? `+${aimBonus} best weapon bonus` : "No bonus yet" });
  if (actions.concentrateTurns > 0 || maneuver === "concentrate") {
    const count = actions.concentrateTurns ?? 0;
    rows.push({ label: "Concentrate", value: `${count} completed ${count === 1 ? "turn" : "turns"}` });
  }
  if (actions.evaluateTurns > 0 || maneuver === "evaluate") rows.push({ label: "Evaluate", value: `+${actions.evaluateTurns ?? 0}` });
  return {
    rows, pending: Boolean(pendingConcentration(combat, token)),
    aimLost: round !== null && interrupted?.aim === round,
    concentrationLost: round !== null && interrupted?.concentrate === round
  };
}

export function installManeuverTracking(TokenActions) {
  if (!TokenActions || installed.has(TokenActions)) return;
  const native = TokenActions.prototype;
  const { consumeAction, newTurn, selectManeuver } = native;
  if (typeof consumeAction !== "function" || typeof newTurn !== "function" || typeof native.addModifiers !== "function") return;
  installed.add(TokenActions);

  // This runs after the dice were evaluated, including sheet rolls and failed defenses.
  native.consumeAction = async function (action, formula, ...args) {
    if (action?.[ROLL_CHECK]) action[ROLL_CHECK].rolled = true;
    const result = await consumeAction.call(this, action, formula, ...args);
    if (!isActiveDefense(action, formula) || !this.token?.isOwner || !this.actor?.isOwner) return result;
    try {
      const combat = game.combats?.active;
      const round = turnContext(combat, this.token);
      if (round === null) return result;
      const document = this.token.document;
      const maneuver = this.actor.system.conditions?.maneuver;
      const prior = encounterFlag(this.token, FLAG, combat);
      const aiming = Object.values(this.currentAim ?? {}).some(aim => aim.aimBonus > 0 || aim.startAt != null);
      if (aiming || (aimManeuvers.has(maneuver) && prior?.aim !== round)) {
        clearAim(this);
        await document.update({
          "flags.gurps.tokenActions.currentAim": this.currentAim,
          [`flags.${MODULE_ID}.${FLAG}`]: { ...prior, combat: combat.id, aim: round }
        });
        await this.addModifiers();
      }
      if (maneuver === "concentrate" && prior?.concentrate !== round) {
        const pending = pendingConcentration(combat, this.token);
        const check = pending ? { ...pending, count: pending.count + 1 }
          : { combat: combat.id, round, count: 1, id: foundry.utils.randomID() };
        await document.setFlag(MODULE_ID, CONCENTRATION, check);
        afterRollDialog(() => void rollConcentrationCheck(combat, this.token));
      }
    } catch (error) {
      console.warn("GURPS Combat Oracle | Defense interruption could not be saved", error);
      warn("maneuver-effects", "GCO could not update maneuver progress after active defense.");
    }
    return result;
  };

  if (typeof selectManeuver === "function") {
    native.selectManeuver = async function (maneuver, round, ...args) {
      const result = await selectManeuver.call(this, maneuver, round, ...args);
      if (round != null && this.token?.isOwner && maneuver?.flags?.gurps?.name !== "concentrate"
        && this.token.document.getFlag(MODULE_ID, CONCENTRATION)) {
        await this.token.document.unsetFlag(MODULE_ID, CONCENTRATION);
      }
      return result;
    };
  }

  native.newTurn = async function (round, ...args) {
    const combat = game.combats?.active;
    const interruption = combat && this.token ? encounterFlag(this.token, FLAG, combat) : null;
    const missed = stamp => stamp != null && round > stamp && !Object.keys(this.lastManeuvers ?? {})
      .some(turn => Number(turn) > stamp && Number(turn) < round);
    const aimLost = missed(interruption?.aim);
    const concentrationLost = missed(interruption?.concentrate);
    if (!aimLost && !concentrationLost) return newTurn.call(this, round, ...args);
    // Native newTurn awards the previous turn's progress before rebuilding modifiers.
    // Suppress that credit before either modifiers or counters reach the documents.
    const addModifiers = this.addModifiers;
    const descriptor = Object.getOwnPropertyDescriptor(this, "addModifiers");
    this.addModifiers = (...parameters) => {
      if (aimLost) clearAim(this);
      if (concentrationLost) this.concentrateTurns = 0;
      return addModifiers.apply(this, parameters);
    };
    try {
      return await newTurn.call(this, round, ...args);
    } finally {
      if (descriptor) Object.defineProperty(this, "addModifiers", descriptor);
      else delete this.addModifiers;
    }
  };
}
