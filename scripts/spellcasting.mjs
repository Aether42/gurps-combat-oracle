const whole = n => Number.isSafeInteger(n) && n >= 0;
const positive = n => whole(n) && n > 0;
const text = value => typeof value === "string" && value.length > 0;

// Only simple sheet values have a deterministic cost or combat duration.
function seconds(value) {
  const match = /^(\d+)\s*(s|sec(?:ond)?s?|turns?|m|min(?:ute)?s?|h|hours?|days?)?\.?$/i.exec(value);
  if (!match) return null;
  const time = Number(match[1]) * ({ m: 60, h: 3600, d: 86400 }[match[2]?.[0].toLowerCase()] ?? 1);
  return positive(time) ? time : null;
}

function energy(value) {
  const match = /^(\d+)\s*(?:FP)?$/i.exec(value);
  return match && whole(Number(match[1])) ? Number(match[1]) : null;
}

function readTimer(item) {
  if (!text(item?.id) || !text(item.label) || !positive(item.duration)
    || !whole(item.due) || !(item.maintain === null || whole(item.maintain))) return;
  return { id: item.id, label: item.label, duration: item.duration, due: item.due,
    maintain: item.maintain, target: typeof item.target === "string" ? item.target : "" };
}

export function readCasting(data) {
  const casting = { overrides: {}, active: [], progress: null, rolled: null };
  if (!data || typeof data !== "object") return casting;
  for (const [key, input] of Object.entries(data.overrides ?? {})) {
    if (!key.startsWith("[") || !input) continue;
    casting.overrides[key] = Object.fromEntries(["turns", "cost", "failure", "maintain", "duration", "saving", "modifier", "penalty"]
      .filter(id => id === "modifier" ? Number.isSafeInteger(input[id]) : id === "turns" ? positive(input[id]) : whole(input[id]))
      .map(id => [id, input[id]]));
    if (["WILL", "HT", "custom"].includes(input.resistance)) casting.overrides[key].resistance = input.resistance;
  }
  const p = data.progress;
  if (text(p?.key) && whole(p.round) && positive(p.count)) casting.progress = { key: p.key, round: p.round, count: p.count };
  if (whole(data.rolled)) casting.rolled = data.rolled;
  const ids = new Set();
  for (const item of Array.isArray(data.active) ? data.active : []) {
    const timer = readTimer(item);
    if (!timer || ids.has(item.id)) continue;
    ids.add(item.id);
    casting.active.push(timer);
  }
  if (text(data.requestId)) casting.requestId = data.requestId;
  if (data.pending?.id && data.pending.id === casting.requestId) {
    const timer = readTimer(data.pending);
    if (timer && !ids.has(timer.id)) casting.pending = timer;
  }
  return casting;
}

// Durations tick at the caster's initiative, including when viewing another turn.
function timers(combat, combatant, items) {
  if (!items.length) return [];
  const clock = combat.round - (combat.turns.indexOf(combatant) > combat.turn ? 1 : 0);
  return items.map(item => {
    const left = item.due - clock;
    const expired = left < 0 || (left === 0 && item.maintain === null);
    return { ...item, left, expired, dueNow: !expired && !left,
      status: expired ? "Expired" : !left ? "Maintenance due" : `${left} turn${left === 1 ? "" : "s"} left` };
  });
}

export function activeSpells({ combat, combatant, draft }) {
  return timers(combat, combatant, draft.casting.active);
}

// Combatant flags are visible to the encounter. Never copy the spell, target,
// cost or draft here. Only an explicit per-timer opt-in creates a flag.
const timerPrefix = "spellTimer_";
const timerFlag = id => /^[a-zA-Z0-9_-]+$/.test(id) && timerPrefix + id;
export function sharedTimers(combat, doc) {
  const entries = Object.entries(doc.flags?.["gurps-combat-oracle"] ?? {}).flatMap(([key, item]) =>
    key.startsWith(timerPrefix) && whole(item?.due) ? [{ id: key.slice(timerPrefix.length), due: item.due, maintain: item.upkeep ? true : null }] : []);
  return timers(combat, doc, entries);
}

export function timerShared(doc, item) {
  return Boolean(timerFlag(item.id) && whole(doc.getFlag("gurps-combat-oracle", timerFlag(item.id))?.due));
}

export async function shareTimer(doc, item, enabled) {
  const key = timerFlag(item.id);
  if (!doc.isOwner || !key || !whole(item.due)) return false;
  if (enabled) await doc.setFlag("gurps-combat-oracle", key, { due: item.due, upkeep: item.maintain != null });
  else await doc.unsetFlag("gurps-combat-oracle", key);
  const saved = doc.getFlag("gurps-combat-oracle", key);
  return enabled ? saved?.due === item.due && saved.upkeep === (item.maintain != null) : !saved;
}

export function spellCost(actor, label, amount) {
  const raw = actor.system.FP?.value;
  const before = whole(raw) ? raw : typeof raw === "string" ? energy(raw) : null;
  return { label, costs: amount ? [{ id: "fp", name: "FP", before, amount }] : [],
    warning: !amount ? "" : before === null ? "FP unavailable on the sheet." : before < amount ? "Not enough FP." : "",
    remaining: before == null || amount == null ? null : before - amount };
}

export const spellKey = spell => JSON.stringify([spell.id, spell.label]);

export function castingPlan(model, spell, confirmed) {
  const { token, combat, draft } = model;
  const { overrides, progress, rolled } = draft.casting;
  const id = spellKey(spell);
  const key = JSON.stringify([id, draft.spellTargetId]);
  const input = overrides[id] ?? {};
  const turns = input.turns ?? seconds(spell.casttime);
  const duration = input.duration ?? seconds(spell.duration);
  const saving = input.saving ?? Math.max(0, Math.floor((spell.level ?? 0) / 5) - 2);
  // Explicit FP fields are final costs, including any table-specific reductions.
  const reduced = value => energy(value) == null ? null : Math.max(0, energy(value) - saving);
  const cost = input.cost ?? reduced(spell.cost);
  const maintain = input.maintain ?? reduced(spell.maintain);
  const penalty = input.penalty ?? activeSpells(model).filter(item => !item.expired).length;
  const modifier = (input.modifier ?? 0) - penalty;
  const marker = token.document.getFlag("gurps-combat-oracle", "maneuverInterruption");
  const lostRound = marker && marker.combat === combat.id ? marker.concentrate : undefined;
  const lostNow = lostRound === combat.round;
  const interrupted = lostRound >= progress?.round;
  const consecutive = progress?.key === key && !interrupted && token.actor.system.conditions?.maneuver === "concentrate";
  const previous = consecutive && progress.round === combat.round - 1 ? progress.count : 0;
  const count = lostNow ? 0 : consecutive && progress.round === combat.round ? progress.count : previous + Number(confirmed);
  const remaining = turns == null ? null : Math.max(0, turns - count);
  const spent = rolled === combat.round;
  const plan = spellCost(token.actor, spell.label, cost);
  const failure = input.failure == null ? null : spellCost(token.actor, spell.label + " (failure)", input.failure);
  const fields = [
    ["turns", "Casting turns", turns], ["cost", "Final FP", cost], ["duration", "Duration (turns)", duration],
    ["maintain", "Maintain FP", maintain], ["saving", "Skill saving", saving],
    ["penalty", "Active penalty", penalty], ["modifier", "Other modifier", 0], ["failure", "Failed cast FP", null]
  ].map(([name, label, fallback]) => ({ name, label, value: input[name] ?? "", placeholder: fallback ?? "Manual",
    min: name === "turns" ? 1 : name === "modifier" ? null : 0 }));
  return { id, key, fields, turns, duration, cost, maintain, saving, penalty, modifier, plan, count, remaining, spent,
    resistance: input.resistance, failure,
    sheetResistance: spell.details?.find(detail => detail.label === "Resistance")?.value,
    skill: spell.level ? spell.level + modifier : null, round: combat.round,
    progressLabel: turns ? `Concentrate · ${Math.min(count, turns)} of ${turns} turn${turns === 1 ? "" : "s"}` : "Check casting time manually",
    reason: spent ? "Spell already rolled this turn." : remaining ? `${remaining} more Concentrate turn${remaining === 1 ? "" : "s"} needed.` : "" };
}
