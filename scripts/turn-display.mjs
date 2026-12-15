import { ATTACK_OPTIONS } from "./gurps.mjs";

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
  if (cost) options.push(`${cost} FP planned · deduct manually`);
  const parts = [];
  if (roll) {
    parts.push(`Sheet ${attack.level}`);
    for (const [name, value] of [["location", location.penalty], ["range", roll.rangeModifier],
      ["maneuver", roll.maneuverModifier], ["options", effects.skillModifier - (effects.volleyBonus ?? 0)],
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
