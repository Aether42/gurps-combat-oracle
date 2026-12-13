import { CONCENTRATE, isAttackManeuver } from "./gurps.mjs";

const weaponActions = [
  { id: "roll", label: "Roll attack" },
  { id: "damage", label: "Roll damage" }
];

const dodge = { id: "dodge", label: "Roll Dodge", formula: "Dodge" };
const parry = { id: "parry", label: "Roll Parry", formula: "Parry" };
const block = { id: "block", label: "Roll Block", formula: "Block" };
const activeDefenses = [dodge, parry, block];
const feint = { id: "feint", label: "Roll Feint" };

const actionsByManeuver = {
  aim: [{ id: "target", label: "Set aim target" }],
  committed_aim: [{ id: "target", label: "Set aim target" }],
  allout_aim: [{ id: "target", label: "Set aim target" }],
  evaluate: [{ id: "target", label: "Set Evaluate target" }],
  wait: [{ id: "target", label: "Set Wait target" }, { id: "sheet", label: "Open sheet" }],
  ready: [{ id: "sheet", label: "Open sheet" }],
  aoa_suppress: [{ id: "sheet", label: "Open sheet" }],
  change_posture: [{ id: "posture", label: "Apply posture" }],
  [CONCENTRATE]: [{ id: "spell", label: "Roll selected spell" }],
  feint: [feint],
  aoa_feint: [feint, ...weaponActions],
  aod_dodge: [dodge],
  aod_parry: [parry],
  aod_block: [block],
  aod_double: activeDefenses
};

export function maneuverActions(id) {
  return Object.hasOwn(actionsByManeuver, id) ? actionsByManeuver[id] : isAttackManeuver(id) ? weaponActions : [];
}

export function defenseActions(maneuver) {
  if (maneuver === "committed_aim") return [dodge];
  if (["aim", CONCENTRATE, "evaluate"].includes(maneuver)) return activeDefenses;
  return maneuverActions(maneuver).filter(action => action.formula);
}

export function usesTargetPicker(id) {
  return isAttackManeuver(id) || maneuverActions(id).some(action => action.id === "target" || action.id === "feint");
}
