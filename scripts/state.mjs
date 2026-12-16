import { defaultTargetFilter, readAttackChoices } from "./gurps.mjs";
import { DEFENSE_OPTIONS } from "./attack-comparison.mjs";
import { readRoute } from "./movement.mjs";
import { readGrappling } from "./grappling.mjs";
import { readQueue } from "./action-queue.mjs";
import { readCasting } from "./spellcasting.mjs";
import { waitInputs, savedReaction } from "./wait.mjs";

export const MODULE_ID = "gurps-combat-oracle";
export const INTENT = "close-in-and-attack";
export const FILTERS = ["hostile", "neutral", "friendly", "all"];

export function newDraft() {
  return {
    maneuver: "attack", attackId: null, targetId: "", locationId: "Torso",
    wait: waitInputs(), armedWait: null,
    filter: defaultTargetFilter(INTENT), route: null, attackChoices: readAttackChoices(),
    pinned: null, defenseType: "none", defenseScore: null, spellId: "", spellTargetId: "", spellFilter: "", casting: readCasting(),
    feintSkill: "", posture: "", readyBow: "", preparations: {}, ammoLinks: {}, readiness: {}, effortTurns: {},
    grapplingEnabled: false, grappling: readGrappling(), contestMode: "", queue: [], requestDefense: false
  };
}

function maneuverId(value) {
  return typeof value === "string" && /^[a-z][a-z0-9_]*$/.test(value);
}

function readPin(pin) {
  if (typeof pin?.attackId !== "string" || !pin.attackId || typeof pin.locationId !== "string"
    || !maneuverId(pin.maneuver)) return null;
  return { attackId: pin.attackId, locationId: pin.locationId, maneuver: pin.maneuver,
    attackChoices: readAttackChoices(pin.attackChoices, pin.attackOption) };
}

export function actingCombatant(entries, lastControlledId) {
  const controlled = entries.filter(entry => entry.token.controlled);
  return controlled.find(entry => entry.token.id === lastControlledId) ?? controlled[0]
    ?? (entries.length === 1 ? entries[0] : null);
}

export function canUsePlan(combat, combatant, token, maneuverAvailable) {
  return Boolean(combat?.active && combat.started && combat.combatant?.id === combatant?.id
    && token?.isOwner && token.actor?.isOwner && maneuverAvailable
    && typeof token.setManeuver === "function");
}

export class Drafts {
  #drafts = new Map();
  #unsaved = new Set();
  #saved = new Set();

  get(key) {
    if (!this.#drafts.has(key)) {
      let data;
      try {
        data = JSON.parse(localStorage.getItem(key));
      } catch {
        data = null;
      }
      if (data && typeof data === "object") this.#saved.add(key);
      const draft = newDraft();
      for (const field of ["attackId", "targetId", "locationId", "spellId", "spellTargetId", "feintSkill", "posture"]) {
        if (typeof data?.[field] === "string") draft[field] = data[field];
      }
      if (maneuverId(data?.maneuver)) draft.maneuver = data.maneuver;
      draft.grapplingEnabled = data?.grapplingEnabled === true;
      if (["quick", "regular"].includes(data?.contestMode)) draft.contestMode = data.contestMode;
      draft.grappling = readGrappling(data?.grappling);
      draft.queue = readQueue(data?.queue);
      draft.casting = readCasting(data?.casting);
      draft.wait = waitInputs(data?.wait);
      draft.armedWait = savedReaction(data?.armedWait);
      for (const [key, value] of Object.entries(data?.effortTurns ?? {})) {
        if (/^[a-zA-Z]+$/.test(key) && typeof value === "string") draft.effortTurns[key] = value;
      }
      for (const [key, value] of Object.entries(data?.ammoLinks ?? {})) {
        if (key.startsWith("[") && typeof value === "string") draft.ammoLinks[key] = value;
      }
      for (const [key, value] of Object.entries(data?.readiness ?? {})) {
        if (key.startsWith("[") && ["ready", "spent"].includes(value)) draft.readiness[key] = value;
      }
      draft.requestDefense = data?.requestDefense === true;
      if (typeof data?.readyBow === "string") draft.readyBow = data.readyBow;
      if (data?.preparations && typeof data.preparations === "object" && !Array.isArray(data.preparations)) {
        draft.preparations = data.preparations;
      }
      draft.attackChoices = readAttackChoices(data?.attackChoices, data?.attackOption);
      draft.pinned = readPin(data?.pinned);
      if (Number.isSafeInteger(data?.defenseScore)) draft.defenseScore = data.defenseScore;
      if (DEFENSE_OPTIONS.some(entry => entry.id === data?.defenseType)) draft.defenseType = data.defenseType;
      else if (draft.defenseScore !== null) draft.defenseType = "manual";
      if (FILTERS.includes(data?.filter)) draft.filter = data.filter;
      if (FILTERS.includes(data?.spellFilter)) draft.spellFilter = data.spellFilter;
      draft.route = readRoute(data?.route);
      this.#drafts.set(key, draft);
    }
    return this.#drafts.get(key);
  }

  update(key, patch) {
    const draft = Object.assign(this.get(key), patch);
    try {
      localStorage.setItem(key, JSON.stringify(draft));
      this.#saved.add(key);
      this.#unsaved.delete(key);
    } catch {
      this.#unsaved.add(key);
    }
  }

  status(key) {
    if (this.#unsaved.has(key)) return "Draft saved for this session";
    return this.#saved.has(key) ? "Draft saved locally" : "New draft";
  }
}
