import { MODULE_ID } from "./state.mjs";

// Each direction has one source of truth on the holder. Separate keys let
// Foundry remove a single hold without rewriting unrelated opponents.
function pair(holder, held, opponent, incoming, gm, candidate = false) {
  const flag = `grapple_${held.id}`;
  const record = holder.getFlag?.(MODULE_ID, flag);
  if (!record && !candidate) return null;
  const points = Number.isSafeInteger(record?.points) && record.points >= 0 ? record.points : 0;
  const pin = record?.pin === true;
  const lock = record?.lock === true;
  return {
    id: `${holder.id}:${held.id}`, flag, holder, incoming, name: opponent.name,
    targetId: opponent.id, editable: Boolean(gm || holder.isOwner),
    active: Boolean(record), points, pin, lock, round: record?.round,
    revision: record ? `${record.version ?? record.id ?? record.round}:${points}${pin ? ":pin" : ""}${lock ? ":lock" : ""}` : ""
  };
}

// The dashboard already knows all recorded pairs. Ordinary planner reads still scan for new candidates.
export function grappleState({ combat, combatant, targets, target }, gm, opponents = combat.combatants.contents, byToken) {
  const rows = [];
  let candidate, recorded = false;
  const visible = byToken ?? new Map(targets.map(entry => [entry.token, entry]));
  for (const other of opponents) {
    if (other === combatant || (!gm && (other.hidden || combatant.hidden))) continue;
    const opponent = visible.get(other.token?.object);
    if (!opponent || opponent.token === combatant.token?.object) continue;
    const outgoing = pair(combatant, other, opponent, false, gm, target === opponent);
    const incoming = pair(other, combatant, opponent, true, gm);
    if (outgoing?.active) rows.push(outgoing);
    if (incoming) rows.push(incoming);
    if (target === opponent) {
      recorded = outgoing.active;
      if (!recorded && outgoing.editable) candidate = outgoing;
    }
  }
  return { rows, candidate, recorded };
}

export async function changeHold(model, user, technical, { id, revision, operation }, value) {
  const { rows, candidate } = grappleState(model, user.isGM);
  const start = operation === "start";
  const row = start ? candidate : rows.find(entry => entry.id === id);
  if (!row?.editable || row.id !== id || (!start && row.revision !== revision)) return false;
  const { holder, flag } = row;
  if (operation === "release") {
    await holder.unsetFlag(MODULE_ID, flag);
    return !holder.getFlag(MODULE_ID, flag);
  }
  let { points, pin, lock } = row;
  if (operation === "pin") pin = !pin;
  else if (operation === "lock") lock = !lock;
  else if (!start || value != null) {
    if (!technical) return false;
    if (operation === "add") points = row.points + 1;
    else if (operation === "subtract") points = row.points - 1;
    else if ((start || operation === "set") && /^\d+$/.test(value)) points = Number(value);
    else return false;
    if (!Number.isSafeInteger(points) || points < 0) return false;
  }
  const round = start ? (model.combat.round ?? 0) : row.round;
  const version = foundry.utils.randomID();
  const record = { round, points, pin, lock, version, id: start ? version : holder.getFlag(MODULE_ID, flag)?.id ?? version };
  await holder.setFlag(MODULE_ID, flag, record);
  const saved = holder.getFlag(MODULE_ID, flag);
  return saved?.version === version && saved.points === points && saved.round === round && saved.pin === pin && saved.lock === lock;
}
