import { readAttackChoices } from "./gurps.mjs";
import { readGrappling } from "./grappling.mjs";

export const CONDITIONS = [
  { id: "always", label: "Always" }, { id: "success", label: "After success" },
  { id: "failure", label: "After failure" }, { id: "pause", label: "Pause before" }
];

// Only copy roll inputs. Never restore token documents, results, a route or
// preparation progress from a step. Each of those must come from live state.
export function readQueue(value) {
  if (!Array.isArray(value)) return [];
  const rows = [];
  for (const step of value) {
    if (!["attack", "grapple", "feint"].includes(step?.kind)
      || !["maneuver", "targetId", "label", "base"].every(key => typeof step[key] === "string" && step[key])
      || !CONDITIONS.some(item => item.id === step.condition)) return [];
    const shared = ["quick", "regular"].includes(step.contestMode);
    if (step.kind === "feint" && !shared) return [];
    if (step.kind === "attack" && typeof step.locationId !== "string") return [];
    rows.push({ kind: step.kind, maneuver: step.maneuver, targetId: step.targetId,
      requestDefense: step.kind === "attack" && step.requestDefense === true,
      ammo: typeof step.ammo === "string" ? step.ammo : "",
      label: step.label, base: step.base, condition: step.condition,
      locationId: step.kind === "attack" ? step.locationId : "Torso",
      attackChoices: readAttackChoices(step.attackChoices), grappling: readGrappling(step.grappling),
      contestMode: shared && step.kind !== "attack" ? step.contestMode : "" });
  }
  return rows;
}

export function stepInputs(step) {
  const patch = { targetId: step.targetId, grapplingEnabled: step.kind === "grapple",
    contestMode: step.contestMode };
  if (step.kind === "attack") return { ...patch, attackId: step.base, locationId: step.locationId, requestDefense: step.requestDefense,
    attackChoices: readAttackChoices(step.attackChoices) };
  if (step.kind === "feint") return { ...patch, feintSkill: step.base };
  return { ...patch, grappling: readGrappling(step.grappling) };
}

export function queueModel(model, step) {
  return { ...model, draft: { ...model.draft, ...stepInputs(step), queuedAmmo: step.ammo },
    target: model.targets.find(item => item.id === step.targetId) };
}

export function plannedSteps(draft) {
  return draft.queue?.[0]?.maneuver === draft.maneuver ? draft.queue : [];
}

export function newRun(turn, steps) {
  return { turn, steps: readQueue(steps), results: [], running: false, pause: false, waiting: null, message: "" };
}

export function skipReason(run) {
  const condition = run.steps[run.results.length]?.condition;
  if (condition !== "failure" && condition !== "success") return "";
  const prior = run.results.at(-1);
  return (prior === "defended" ? "failure" : prior) === condition ? "" : "skipped";
}

export function contestResult(run, contests) {
  if (!run.waiting) return null;
  const row = contests.find(item => !item.incoming && item.series === run.waiting);
  if (!row || row.unavailable) return "missing";
  return { first: "success", second: "failure", tie: "tie" }[row.result] ?? "pending";
}
