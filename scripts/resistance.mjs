import { MODULE_ID } from "./state.mjs";
import { branch } from "./turn-sync.mjs";
import { check } from "./contests.mjs";
import { privateRoll } from "./active-defense.mjs";

const flag = "spellResistance";
const replyKey = source => "resist_" + source.id;
const read = doc => doc?.getFlag?.(MODULE_ID, flag);
const resistanceTypes = ["WILL", "HT", "custom"];

function visible(model, other) {
  const token = other?.token?.object;
  return token && token !== model.token && !other.hidden && !other.token.hidden && !token.document?.hidden && token.visible !== false
    && !model.combatant.hidden && !model.token.document.hidden && model.targets.some(t => t.token === token);
}

export function resistanceReason(model) {
  if (read(model.combatant)?.id) return "Finish the open resistance request first.";
  if (!model.target?.token) return "Choose another visible combatant for resistance.";
  const target = model.combat.combatants.contents.find(doc => doc.token?.object === model.target?.token);
  return visible(model, target) ? "" : "Choose another visible combatant for resistance.";
}

// Only the public margin, requested check and participant IDs leave the caster's draft.
export async function requestResistance(model, id, type, margin) {
  if (!Number.isSafeInteger(margin) || !resistanceTypes.includes(type) || resistanceReason(model)) return false;
  const targetId = model.combat.combatants.contents.find(doc => doc.token?.object === model.target.token).id;
  await model.combatant.setFlag(MODULE_ID, flag, { id, type, margin, targetId, tokenId: model.target.token.id,
    branch: branch(model.combat), ruling: "", revision: id });
  return read(model.combatant)?.id === id;
}

export function resistanceRows(model, sources = model.combat.combatants.contents) {
  const rows = [];
  for (const source of sources) {
    const data = read(source);
    if (!data?.id || !resistanceTypes.includes(data.type) || !Number.isSafeInteger(data.margin)) continue;
    const incoming = source !== model.combatant;
    if (incoming && data.targetId !== model.combatant.id) continue;
    const target = incoming ? model.combatant : model.combat.combatants.contents.find(doc => doc.id === data.targetId);
    const other = incoming ? source : target;
    const valid = data.branch === branch(model.combat) && data.tokenId === target?.token?.object?.id && visible(model, other);
    if (!valid && incoming) continue;
    const saved = target?.getFlag?.(MODULE_ID, replyKey(source));
    const reply = valid && saved?.id === data.id ? saved : null;
    const roll = reply && !reply.waived && check(reply.score, reply.total);
    const ruling = ["resisted", "applied"].includes(data.ruling) && data.ruling;
    const result = !valid ? "unavailable" : ruling || (reply?.waived ? "applied" : !roll ? "pending"
      : roll.success && roll.margin >= data.margin ? "resisted" : "applied");
    const status = { applied: "Spell succeeds", resisted: "Spell resisted", pending: "Waiting for resistance",
      unavailable: "Request unavailable · resolve manually" }[result];
    const score = incoming && data.type !== "custom" ? model.token.actor.system.attributes?.[data.type]?.value : null;
    const local = !incoming && model.draft?.casting?.requestId === data.id;
    const key = JSON.stringify([data.id, data.revision, data.margin, data.type, data.tokenId, incoming,
      result, reply?.total, reply?.score, score, local]);
    rows.push({ id: data.id, key, source, target, incoming, result, status, ruling, score,
      name: valid ? other.token.object.name : "Spell", type: data.type === "custom" ? "Other" : data.type,
      margin: data.margin, roll: roll?.text, waived: reply?.waived, gm: game.user.isGM && valid, canClear: game.user.isGM && !incoming,
      respond: incoming && result === "pending", local, finish: local && ["applied", "resisted"].includes(result) });
  }
  return rows;
}

export async function resolveResistance(live, { id, key, operation }, score, event) {
  const find = () => {
    const model = live();
    if (!model || (!game.user.isGM && (!model.combatant.isOwner || !model.token.isOwner || !model.token.actor.isOwner))) return;
    return resistanceRows(model).find(row => row.id === id && row.key === key);
  };
  const row = find();
  if (!row) return;
  const { source, target } = row;
  if (row.respond && ["roll", "waive"].includes(operation)) {
    let reply = { id, waived: true, score: null, total: null };
    if (operation === "roll") {
      if (privateRoll(event) || !Number.isSafeInteger(score) || score < 3) return;
      const Roll = foundry.dice?.Roll ?? globalThis.Roll;
      const total = (await new Roll("3d6").evaluate()).total;
      if (!check(score, total) || privateRoll(event) || !find()?.respond) return;
      reply = { id, score, total, waived: false };
    }
    await target.setFlag(MODULE_ID, replyKey(source), reply);
    return target.getFlag(MODULE_ID, replyKey(source))?.id === id && "answered";
  }
  if (row.gm && ["applied", "resisted", "reset"].includes(operation)) {
    const revision = foundry.utils.randomID();
    await source.setFlag(MODULE_ID, flag, { ...read(source), ruling: operation === "reset" ? "" : operation, revision });
    return read(source)?.revision === revision && "ruled";
  }
  if (!row.incoming && ((operation === "cancel" && (row.local || game.user.isGM)) || (operation === "finish" && row.finish))) {
    await source.unsetFlag(MODULE_ID, flag);
    if (!read(source)?.id) return operation === "finish" ? row.result : "cancelled";
  }
}

export function notifyResistance(source, changes) {
  if (!changes.flags?.[MODULE_ID]?.[flag]?.id || source.parent?.id !== game.combats.active?.id) return;
  const target = source.parent.combatants.contents.find(doc => doc.id === read(source)?.targetId);
  if (target?.isOwner && !source.hidden && !target.hidden && !source.token?.hidden && !target.token?.hidden
    && source.token?.object?.visible) ui.notifications.info("Spell resistance requested. Select the target in Combat Oracle.");
}
