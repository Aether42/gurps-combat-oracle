import { attackChance, getSheetSkills, number } from "./gurps.mjs";

export const GRAPPLING_CHOICES = { basic: "Basic Set", martialArts: "Martial Arts", technical: "Technical Grappling" };

// Index terms, not fixed page numbers. GRL supplies the references for the
// installed index and the world's selected book filter.
export const GRAPPLE_ACTIONS = [
  { id: "grapple", label: "Grapple", basic: "Grappling", martialArts: "One Hand Grappling",
    technical: "Attack (Technical Grappling)", prompt: "Check the declared location and any defense with the GM." },
  { id: "throw", label: "Judo Throw", basic: "Judo", martialArts: "Judo Throw Technique",
    technical: "Judo Throw (Technical Grappling)", prompt: "Confirm the prior parry or grapple and which roll the table calls for." },
  { id: "takedown", label: "Takedown", basic: "Takedown after Grapple", martialArts: "Sprawling during a Takedown Attempt",
    technical: "Takedown (Technical Grappling)", prompt: "Confirm the existing grapple and record each side’s margin." },
  { id: "pin", label: "Pin", basic: "Pin after Grapple", martialArts: "Active Defenses While Grappling a Foe",
    technical: "Pin (Technical Grappling)", prompt: "Check posture and the contest rules before comparing results." },
  { id: "escape", label: "Break Free", basic: "Break Free from a Grapple", martialArts: "Shifting Grapples and Freeing Hands",
    technical: "Break Free", prompt: "Select the opposing combatant and agree on the roll for this attempt." },
  { id: "lock", label: "Arm Lock", basic: "Arm Lock", martialArts: "Arm or Wrist Lock Technique",
    technical: "Arm or Hand Lock", prompt: "Check the prerequisite and the applicable technique on your sheet." }
];

export function readGrappling(value) {
  return {
    action: GRAPPLE_ACTIONS.some(item => item.id === value?.action) ? value.action : "grapple",
    base: typeof value?.base === "string" ? value.base : "",
    baseLabel: typeof value?.baseLabel === "string" ? value.baseLabel : "",
    modifier: Number.isSafeInteger(value?.modifier) ? value.modifier : 0
  };
}

export function isGrappling(draft) {
  return draft.maneuver === "attack" && draft.grapplingEnabled === true;
}

export function grapplePlan(actor, draft, ruleset) {
  if (!isGrappling(draft)) return null;
  const { action, base, baseLabel, modifier } = readGrappling(draft.grappling);
  const selected = GRAPPLE_ACTIONS.find(item => item.id === action);
  const edition = Object.hasOwn(GRAPPLING_CHOICES, ruleset) ? ruleset : "basic";
  const skills = getSheetSkills(actor);
  const attributes = ["ST", "DX"].map(id => ({ id, label: id, attribute: true,
    level: number(actor.system.attributes?.[id]?.value) })).filter(entry => entry.level > 0);
  const matches = name => skills.filter(skill => [skill.label, skill.originalName]
    .some(label => typeof label === "string" && label.toLowerCase() === name.toLowerCase()));
  const exact = matches(selected.label);
  const core = ["Judo", "Wrestling", "Sumo Wrestling"].flatMap(matches);
  const entries = [...new Set([...exact, ...core, ...attributes, ...skills])];
  const suggested = exact.length ? exact : action === "throw" ? matches("Judo")
    : action === "grapple" ? [...new Set(core)] : [];
  const check = base ? entries.find(entry => entry.id === base && (!baseLabel || entry.label === baseLabel))
    : suggested.length === 1 ? suggested[0] : null;
  const level = check && check.level + modifier;
  const topics = edition === "technical" ? [selected.technical, "Control Points", "Contests (Technical Grappling)"]
    : [selected.basic, edition === "martialArts" && selected.martialArts,
      action === "pin" ? "Regular Contests" : ["takedown", "escape"].includes(action) && "Quick Contests"];
  return {
    label: selected.label, prompt: selected.prompt, ruleset: GRAPPLING_CHOICES[edition],
    technical: edition === "technical", topics: topics.filter(Boolean), check, modifier, level,
    chance: check && (100 * attackChance(level)).toFixed(1) + "%",
    actions: GRAPPLE_ACTIONS.map(item => ({ ...item, selected: item.id === action })),
    entries: entries.map(item => ({ ...item, selected: item === check }))
  };
}
