import { ATTACK_OPTIONS } from "./gurps.mjs";

export function planNavigation({ selected, targetPlan, target, attackPlan, attack, location, spellPlan,
  feintSkills, postures, special, showMove, moved, invalidOptions, prep, grapple }) {
  const steps = [];
  let next;
  function add(id, label, complete, hint, help) {
    steps.push({ id, label, complete: Boolean(complete), help, number: steps.length + 1 });
    if (hint && !next) next = { id, hint };
  }
  add("plan", "Plan", !selected.unavailable, selected.unavailable && "Change maneuver", "Choose a maneuver for this draft.");
  if (spellPlan) add("spell", "Spell", special.spell, !special.spell && "Choose a spell", "Pick a spell and an optional target.");
  if (targetPlan) add("target", "Target", target, !target && "Choose a target", "Open the target list and filters.");
  if (showMove) add("move", "Move", selected.queued ? !selected.queued.reason : moved,
    selected.queued?.reason ? "Review path" : selected.route && "Queue an approach", "Plot or review optional movement.");
  if (feintSkills) add("feint", "Feint", special.feint, !special.feint && "Choose a skill", "Choose a sheet skill for the contest.");
  if (postures) add("posture", "Posture", special.posture, !special.posture && "Choose posture", "Choose the new posture.");
  if (grapple) add("attack", "Grapple", grapple.check, !grapple.check && "Choose a roll", "Choose a grappling action and roll.");
  if (attackPlan) {
    const hint = !attack ? "Choose an attack" : !location ? "Choose a hit location" : "";
    add("attack", "Attack", attack && location && !invalidOptions, hint, "Choose a sheet attack and hit location.");
    if (!next && invalidOptions) next = { id: "options", hint: "Review attack options" };
  }
  if (prep) add("prep", "Prep", prep.enabled && !prep.next, prep.next && "Review preparation", "Choose optional checks and track progress.");
  return { steps, next };
}

export function turnPhase({ paused, started, onTurn, confirmed, maneuver, ready, finished }) {
  if (paused) return { tone: "paused", label: "Game paused" };
  if (!started) return { tone: "waiting", label: "Waiting for combat" };
  if (onTurn) return { tone: "active", label: confirmed ? `Executing · ${maneuver}` : "Your turn" };
  if (ready) return { tone: "ready", label: "Ready for your turn" };
  return { tone: "waiting", label: finished ? "Turn complete · Planning next turn" : "Planning next turn" };
}

export function attackDetails(attack, location, roll, effects, choices) {
  const options = ATTACK_OPTIONS.filter(entry => choices.options.includes(entry.id)).map(entry => {
    if (entry.id === "rapid") return `${entry.label} ×${effects.attacks}`;
    if (entry.id === "rapidFire") return `${entry.label} · ${effects.shots} shots`;
    return entry.label;
  });
  const cost = !effects.reason && effects.fpCost;
  if (attack?.kind === "ranged" && choices.circumstances?.speed) options.push(`Target speed ${choices.circumstances.speed} yd/s`);
  if (cost) options.push(`${cost} FP planned`);
  const parts = [];
  if (roll) {
    parts.push(`Sheet ${attack.level}`);
    for (const [name, value] of [["location", location.penalty], ["range", roll.rangeModifier],
      ["maneuver", roll.maneuverModifier], ["options", effects.skillModifier - (effects.volleyBonus ?? 0) + (roll.restored ?? 0)],
      ["volley", effects.volleyBonus], ...(roll.adjustments?.rows ?? [])]) {
      if (value) parts.push(`${name} ${value > 0 ? "+" : "−"}${Math.abs(value)}`);
    }
    if (Number.isFinite(roll.cap)) parts.push(`cap ${roll.cap}`);
  }
  const mod = Number(roll?.handoff?.mod ?? 0);
  const handoff = roll && (roll.handoff?.mod
    ? `GCO sends ${mod > 0 ? "+" : ""}${mod} · ${roll.handoff.desc.replace(/^GCO · /, "")}`
    : "No extra modifier from GCO.");
  const warnings = [];
  if (roll?.adjustments?.skipped?.length) warnings.push(`Already in Game Aid · skipped ${roll.adjustments.skipped.join(", ")}.`);
  if (roll?.unseenTarget) warnings.push("Private target modifiers may change the roll.");
  if (effects.heroicCharge && Number.isFinite(roll?.adjustments?.cap)) {
    warnings.push(`The Game Aid still caps skill at ${roll.cap}. Review the cap before rolling Heroic Charge.`);
  }
  if (effects.shots) warnings.push(`Choose ${effects.shots} shots in the Game Aid to match the forecast.`);
  return { breakdown: parts.join(" · "), handoff, warnings,
    options: options.join(" + "), invalid: effects.reason,
    shortfall: Boolean(cost && effects.fpAvailable != null && cost > effects.fpAvailable) };
}

export function planSummary({ selected, target, attack, location, special, attackPlan, options }) {
  const lines = [];
  if (selected.queued) lines.push(selected.queued.reason || `Queued move · ${selected.queuedCost ?? "Plotted path"}`);
  if (special.posture) lines.push(special.posture.label);
  if (special.feint) lines.push(special.feint.label);
  if (special.spell) lines.push(special.spell.label);
  if (target) lines.push(`Target · ${target.name}`);
  if (attackPlan) {
    if (attack) lines.push([attack.label, target && location?.id].filter(Boolean).join(" · "));
    if (options) lines.push(options);
    if (selected.probability) {
      const position = selected.canForecastEndpoint ? "Queued endpoint"
        : selected.route ? "Suggested approach only" : "Current position";
      lines.push(`${position} · ${selected.summary}`);
    } else if (selected.reason) lines.push(selected.reason);
  }
  return lines;
}
