import { MODULE_ID } from "./state.mjs";

const READINESS_FLAG = "ready";

export function canAdvanceTurn(combat, user) {
  return typeof combat.nextTurn === "function"
    && combat.canUserModify(user, "update", { round: combat.round, turn: combat.turn });
}

export async function advanceTurn(combat) {
  const { round, turn } = combat;
  await combat.nextTurn();
  // A Foundry hook can cancel an update without throwing.
  if (combat.round === round && combat.turn === turn) throw new Error("Turn did not advance");
}

export function isReady(combatant) {
  return combatant.getFlag(MODULE_ID, READINESS_FLAG) === true;
}

export function canSetReadiness(combatant) {
  return Boolean(combatant?.hasPlayerOwner && combatant.isOwner);
}

export function setReadiness(combatant, ready) {
  if (!canSetReadiness(combatant) || typeof ready !== "boolean") return false;
  return combatant.setFlag(MODULE_ID, READINESS_FLAG, ready);
}

export function renderTrackerReadiness(app, element) {
  const combatants = app.viewed?.combatants;
  for (const row of element.querySelectorAll(".combat-tracker .combatant[data-combatant-id]")) {
    const combatant = combatants?.get(row.dataset.combatantId);
    const portrait = row.querySelector(".token-image");
    let indicator = row.querySelector(".gco-tracker-readiness");
    if (!combatant?.hasPlayerOwner || !portrait) {
      indicator?.remove();
      continue;
    }

    if (!indicator) {
      indicator = row.ownerDocument.createElement("span");
      indicator.className = "gco-tracker-readiness gco-readiness-mark";
      indicator.setAttribute("role", "img");
      portrait.after(indicator);
    }
    const ready = isReady(combatant);
    const label = ready ? "Ready" : "Unready";
    indicator.dataset.ready = String(ready);
    indicator.dataset.tooltip = label;
    indicator.setAttribute("aria-label", label);
  }
}
