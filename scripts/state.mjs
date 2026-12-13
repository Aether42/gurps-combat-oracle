import { defaultTargetFilter, MANEUVERS, readAttackChoices } from "./gurps.mjs";
import { DEFENSE_OPTIONS } from "./attack-comparison.mjs";
import { readRoute } from "./movement.mjs";

export const MODULE_ID = "gurps-combat-oracle";
export const INTENT = "close-in-and-attack";
export const FILTERS = ["hostile", "neutral", "friendly", "all"];

export function newDraft() {
  return {
    maneuver: "attack", attackId: null, targetId: "", locationId: "Torso",
    filter: defaultTargetFilter(INTENT), route: null, attackChoices: readAttackChoices(),
    pinned: null, defenseType: "none", defenseScore: null, damageThreshold: 1, spellId: ""
  };
}

function readPin(pin) {
  if (typeof pin?.attackId !== "string" || !pin.attackId || typeof pin.locationId !== "string"
    || !MANEUVERS.some(entry => entry.id === pin.maneuver)) return null;
  return { attackId: pin.attackId, locationId: pin.locationId, maneuver: pin.maneuver,
    attackChoices: readAttackChoices(pin.attackChoices, pin.attackOption) };
}

export function actingCombatant(entries, lastControlledId) {
  const controlled = entries.filter(entry => entry.token.controlled);
  return controlled.find(entry => entry.token.id === lastControlledId) ?? controlled[0]
    ?? (entries.length === 1 ? entries[0] : null);
}

export function canUsePlan(combat, combatant, token, draftComplete, maneuverAvailable) {
  return Boolean(combat?.active && combat.started && combat.combatant?.id === combatant?.id
    && token?.isOwner && token.actor?.isOwner && draftComplete && maneuverAvailable
    && typeof token.setManeuver === "function");
}

export class Drafts {
  #drafts = new Map();
  #unsaved = new Set();

  get(key) {
    if (!this.#drafts.has(key)) {
      let data;
      try {
        data = JSON.parse(localStorage.getItem(key));
      } catch {
        data = null;
      }
      const draft = newDraft();
      for (const field of ["attackId", "targetId", "locationId", "spellId"]) {
        if (typeof data?.[field] === "string") draft[field] = data[field];
      }
      if (data?.maneuver === "move_and_attack") draft.maneuver = data.maneuver;
      draft.attackChoices = readAttackChoices(data?.attackChoices, data?.attackOption);
      draft.pinned = readPin(data?.pinned);
      if (Number.isSafeInteger(data?.defenseScore)) draft.defenseScore = data.defenseScore;
      if (DEFENSE_OPTIONS.some(entry => entry.id === data?.defenseType)) draft.defenseType = data.defenseType;
      else if (draft.defenseScore !== null) draft.defenseType = "manual";
      if (Number.isSafeInteger(data?.damageThreshold) && data.damageThreshold > 0) draft.damageThreshold = data.damageThreshold;
      if (FILTERS.includes(data?.filter)) draft.filter = data.filter;
      draft.route = readRoute(data?.route);
      this.#drafts.set(key, draft);
    }
    return this.#drafts.get(key);
  }

  update(key, patch) {
    const draft = Object.assign(this.get(key), patch);
    try {
      localStorage.setItem(key, JSON.stringify(draft));
      this.#unsaved.delete(key);
    } catch {
      this.#unsaved.add(key);
    }
  }

  status(key) {
    return this.#unsaved.has(key) ? "Draft saved for this session" : "Draft saved locally";
  }
}
