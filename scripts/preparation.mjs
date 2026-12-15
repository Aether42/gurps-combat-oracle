import { attackChance, getAttacks, getSheetSkills } from "./gurps.mjs";

const checks = [
  { id: "draw", label: "Fast-Draw", match: /^fast[- ]draw\s*\(arrows?\)$/i },
  { id: "quick", label: "Quick Ready", match: /^quick[- ]ready(?:\s*\(bows?\))?$/i }
];

export function isBow(entry) {
  return entry?.kind === "ranged" && [entry.name, entry.originalName, entry.mode, entry.skill]
    .some(name => /\b(?:(?:long|short|composite|recurve|regular|great|war)[ -]?)?bows?\b/i.test(name ?? "")
      && !/cross[ -]?bow/i.test(name));
}

export function preparation(actor, draft, attack) {
  const ready = draft.maneuver === "ready";
  const bows = ready ? getAttacks(actor).filter(isBow) : [];
  const bow = ready ? bows.find(item => item.id === draft.readyBow)
    ?? bows.find(item => item.id === attack?.id) ?? bows[0] : attack;
  if (!isBow(bow)) return null;
  const key = JSON.stringify([bow.id, bow.label]);
  const skills = getSheetSkills(actor);
  const saved = draft.preparations?.[key];
  const steps = checks.map(({ id, label, match }) => {
    const value = saved?.[id];
    const matches = skills.filter(entry => match.test(entry.label) || match.test(entry.originalName));
    const skill = value?.skillId ? skills.find(entry => entry.id === value.skillId && entry.label === value.skillName)
      : matches.length === 1 ? matches[0] : null;
    const modifier = Number.isSafeInteger(value?.modifier) ? value.modifier : 0;
    const level = skill && skill.level + modifier;
    const enabled = value?.enabled === true;
    const done = enabled && value.done === true;
    const failed = enabled && !done && value.failed === true;
    return { id, label, enabled, done, failed, modifier, skill, level,
      chance: skill && (100 * attackChance(level)).toFixed(1) + "%",
      skills: skills.map(item => ({ ...item, selected: skill?.id === item.id })) };
  });
  const active = steps.filter(step => step.enabled);
  const next = active.find(step => !step.done);
  if (next) next.current = true;
  return { key, bow, ready, steps, next, enabled: active.length > 0,
    completed: active.filter(step => step.done).length, total: active.length,
    bows: bows.map(item => ({ ...item, selected: item.id === bow.id })) };
}

// Progress belongs to a combatant's sheet entry. Editing an earlier check
// invalidates later results without changing which checks the player wants.
export function updatePreparation(draft, plan, id, patch) {
  const state = {};
  let reset = false;
  for (const step of plan.steps) {
    if (step.id === id) reset = true;
    const prior = draft.preparations?.[plan.key]?.[step.id];
    state[step.id] = {
      enabled: step.enabled, modifier: step.modifier,
      skillId: step.skill?.id ?? prior?.skillId, skillName: step.skill?.label ?? prior?.skillName,
      done: !reset && step.done, failed: !reset && step.failed,
      ...(step.id === id ? patch : {})
    };
  }
  return { preparations: { ...draft.preparations, [plan.key]: state } };
}
