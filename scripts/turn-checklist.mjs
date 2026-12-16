// Use the same live records for the planner and the final initiative check.
// Reminders never edit the underlying roll, effect, or encounter document.
export function effectRows(actor, combat) {
  const rows = [];
  for (const effect of actor.appliedEffects ?? actor.effects ?? []) {
    if (effect.disabled || effect.isSuppressed || effect.active === false) continue;
    const duration = effect.duration ?? {};
    const changes = (effect.changes ?? []).filter(change => /modifier|usermods|bonus|penalty/i.test(change.key))
      .map(change => String(change.value ?? "")).filter(Boolean);
    const name = effect.name || [...(effect.statuses ?? [])].join(", ");
    if (!name || (!changes.length && !duration.rounds && !duration.turns && !duration.seconds && !effect.statuses?.size)) continue;
    let time = duration.type && duration.type !== "none" ? duration.label : "";
    let due = false;
    if (duration.combat && duration.combat !== combat.id) continue;
    if (duration.seconds && Number.isFinite(duration.startTime) && Number.isFinite(game.time?.worldTime)) {
      const remaining = duration.startTime + duration.seconds - game.time.worldTime;
      time = remaining <= 0 ? "Duration elapsed" : `${Math.ceil(remaining)} s left`;
      due = remaining === 0;
    }
    if ((duration.rounds || duration.turns) && Number.isInteger(duration.startRound) && combat.turns.length) {
      const length = combat.turns.length;
      const left = (duration.startRound + (duration.rounds || 0) - combat.round) * length
        + (duration.startTurn ?? 0) + (duration.turns || 0) - combat.turn;
      due = left >= 0 && left <= length;
      time = left <= 0 ? "Duration elapsed" : left === 1 ? "Until next initiative"
        : left === length ? "Until next turn" : `${left} initiative steps left`;
    }
    rows.push({ id: effect.id, name, due, time, detail: [time, ...changes].filter(Boolean).join(" · ") });
  }
  return rows;
}

export function turnChecklist(model, facts, handled = new Set()) {
  const { combat, combatant, draft, turn } = model;
  if (!combat.started || !combat.active || combat.combatant?.id !== combatant.id) return null;
  const { injury, progress, ongoing, prep, holds, contests, defenseRequest, run, damage, confirmed,
    moved, casting, outstanding, rolled, effects } = facts;
  const rows = [];
  function add(section, label, detail, id, warn = true, notice = "") {
    const key = JSON.stringify([section, id, label, detail]);
    rows.push({ section, label, detail, key, warn, notice, handled: handled.has(key) });
  }
  const recovery = injury?.check === "recovery" || injury?.clearStun;
  if (injury && !recovery) add("injury", injury.title, injury.hint, [injury.id, injury.hp, injury.more], Boolean(injury.hit || injury.check));
  if (progress.pending) add("concentration", "Roll Will−3", "Concentration interrupted", facts.concentrationId);
  for (const row of facts.defenses ?? [defenseRequest]) {
    if (row?.pending) add("defense", row.status, row.name, row.id);
  }
  for (const row of facts.resistances ?? []) {
    if (!row.incoming || row.respond) add("resistance", "Spell resistance", row.status, row.key);
  }
  for (const row of contests) {
    if (row.review) add("contests", row.label, row.review, row.key);
    if (row.result === "pending" || row.repeat) add("contests", row.label, row.verdict, row.id);
  }
  if (damage) add("execute", "Resolve damage", damage.hit.step.label, damage.hit.id);
  if (draft.route && !moved) add("move", "Movement queued", "Play or clear the path", draft.route.points);
  if (prep?.next && !rolled) add("prep", prep.next.label, `${prep.completed} of ${prep.total} checks complete`,
    [prep.key, prep.next.id], confirmed, "Preparation planned");
  if (run && run.results.length < run.steps.length) {
    const index = run.results.length;
    // A ruling can change while End anyway is displayed, even if the step number stays the same.
    const defense = run.defense && defenseRequest?.id === run.defense ? defenseRequest : null;
    const contest = run.waiting && contests.find(row => !row.incoming && row.series === run.waiting);
    const status = defense?.status || contest?.verdict || ((run.defense || run.waiting) && "Result unavailable");
    const detail = [run.steps[index].label, status].filter(Boolean).join(" · ");
    add("queue", `Step ${index + 1} of ${run.steps.length}`, detail,
      [index, run.defense, defense?.result, run.waiting, contest?.id, contest?.result]);
  } else if (!confirmed && draft.queue?.[0]?.maneuver === draft.maneuver) {
    add("queue", "Review planned queue", `${draft.queue.length} planned`, draft.queue.length);
  } else if (!run && confirmed) {
    for (const action of outstanding) add("execute", action.label, "Awaiting roll in GCO",
      [action.id, draft.maneuver, draft.targetId, draft.attackId, draft.locationId]);
  }
  if (casting && !casting.spent && !progress.concentrationLost) {
    const ready = confirmed && casting.remaining === 0 && !progress.pending;
    add("spell", ready ? "Roll selected spell" : "Casting progress", casting.progressLabel, casting.key, ready);
  }
  for (const spell of ongoing) {
    add("ongoing", spell.label, spell.status + (spell.dueNow ? ` · ${spell.maintain} FP` : ""), spell.id, spell.dueNow);
  }
  if (recovery) add("injury", injury.title, injury.hint, injury.turn);
  for (const row of progress.rows) add("progress", row.label, row.value, row.label, false);
  for (const hold of holds.rows) {
    add("holds", hold.incoming ? `Held by ${hold.name}` : `Holding ${hold.name}`,
      [hold.pin && "Pin", hold.lock && "Lock", hold.points && `${hold.points} CP`].filter(Boolean).join(" · "), hold.id, false);
  }
  for (const effect of effects) add(null, effect.name, effect.detail, effect.id, false, effect.due ? effect.time : "");
  const pending = rows.filter(row => row.warn && !row.handled);
  const next = pending[0] ?? rows.find(row => !row.handled && row.notice);
  return { rows, pending, next, signature: JSON.stringify([turn, pending.map(row => row.key)]) };
}
