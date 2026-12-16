// The Game Aid rebuilds tagged entries at roll time. Never populate its bucket
// to preview a draft, especially while comparing different targets or weapons.
const tags = value => String(value ?? "").toLowerCase().split(",").map(tag => tag.trim()).filter(Boolean);
const limit = text => Number(/\*max:\s*(\d+)/i.exec(text)?.[1]) || Infinity;

export const circumstances = [
  { id: "visibility", label: "Light / visibility", match: /\b(light|lighting|darkness|visibility|fog|dark)\b/i },
  { id: "cover", label: "Cover", match: /\bcover\b/i },
  { id: "concealment", label: "Concealment", match: /\bconcealment\b/i },
  { id: "actorPosture", label: "Your posture", match: /\b(posture|kneeling|prone|crouching|sitting|lying)\b/i },
  { id: "targetPosture", label: "Target posture", match: /\b(posture|kneeling|prone|crouching|sitting|lying)\b/i },
  { id: "size", label: "Size modifier", match: /\b(size|sm)\b/i },
  { id: "closeCombat", label: "Close combat", match: /\bclose combat\b/i, kind: "melee" },
  { id: "speed", label: "Target speed", match: /\b(target speed|speed penalty)\b/i, kind: "ranged" }
];

export function readCircumstances(input) {
  const values = {};
  for (const { id } of circumstances) {
    const value = input?.[id];
    if (id === "speed" ? Number.isFinite(value) && value > 0 : Number.isSafeInteger(value) && value !== 0)
      values[id] = value;
  }
  return values;
}

export function attackModifiers({ actor, target, attack, maneuver, settings, bucket = [], size, situational = 0, inputs = {},
  localize = key => key }) {
  const rows = [];
  const provided = new Set();
  const skipped = [], planned = [];
  const auto = Boolean(settings?.autoAdd);
  const kindTags = tags(attack.kind === "melee" ? settings?.allMeleeRolls : settings?.allRangedRolls);
  const accepted = new Set([...tags(settings?.allRolls), ...tags(settings?.allAttackRolls),
    ...kindTags, ...tags(attack.modifierTags)]);
  const live = actor.system.conditions ?? {};
  let nativeManeuver = 0, cap = Infinity;
  const add = (label, value, source) => {
    if (!value || !Number.isFinite(value)) return;
    rows.push([label, value]);
    if (!source) return;
    const targetSide = source === "target" || (source === "bucket" && /\btarget\b/i.test(label));
    for (const { id, match } of circumstances) {
      if (id === "targetPosture" && !targetSide || id === "actorPosture" && targetSide) continue;
      if (match.test(label)) provided.add(id);
    }
  };
  add("situational", situational);
  for (const entry of bucket) {
    if (auto && entry.tagged) continue;
    add(entry.desc ? `bucket · ${entry.desc}` : "bucket", Number(entry.modint ?? entry.mod), "bucket");
    cap = Math.min(cap, limit(entry.desc));
  }
  if (auto) {
    const include = (line, label) => {
      if (typeof line !== "string") return;
      if (label !== "actor") line = line.replace(/GURPS\.\w+/, key => localize(key));
      if (line.includes("@system") && !line.split(/\s+/).includes("@system." + attack.id)) return;
      if (line.includes("#maneuver") && !line.includes("@man:") && !line.includes(attack.name)) return;
      // During drafting the current maneuver's hit adjustment will be replaced.
      const source = /@man:(\S+)/.exec(line)?.[1];
      if (source && source !== "evaluate" && source !== maneuver) return;
      // Tags select the modifier line. Several matches still describe one adjustment.
      const matching = [...line.matchAll(/#(\S+)/g)].map(match => match[1].toLowerCase()).filter(tag => accepted.has(tag));
      if (!matching.length) return;
      const value = Number(/[+-]\d+/.exec(line)?.[0] ?? 0);
      cap = Math.min(cap, limit(line));
      if (source && source !== "evaluate") {
        nativeManeuver += source === "move_and_attack" && attack.kind === "ranged" && matching.includes("ranged")
          ? Math.min(-2, attack.bulk ?? 0) : value;
      } else {
        const name = line.split(/[#@]/, 1)[0].replace(/^[+-]\d+\s*/, "").trim();
        const title = line.includes("@sizemod") ? "size" : source === "evaluate" ? "Evaluate" : name || label;
        add(`${label === "target" ? "target" : "sheet"} · ${title}`, value, label);
      }
    };
    for (const line of live.usermods ?? []) include(line, "actor");
    for (const line of live.self?.modifiers ?? []) include(line, "condition");
    for (const line of target?.system?.conditions?.target?.modifiers ?? []) include(line, "target");
    include(size, "size");
  }
  for (const { id, label, kind } of circumstances) {
    const value = inputs[id];
    if (!value || (kind && attack.kind !== kind)) continue;
    if (provided.has(id)) skipped.push(label);
    else {
      planned.push([label, value]);
      add(`plan · ${label}`, value);
    }
  }
  return { rows, planned, skipped, cap, nativeManeuver, nativeRange: auto && attack.kind === "ranged" && kindTags.length > 0,
    total: rows.reduce((sum, [, value]) => sum + value, 0) };
}

export function attackHandoff(roll, location, effects) {
  const { nativeManeuver, nativeRange, cap } = roll.adjustments;
  // The native shot-count prompt supplies the volley bonus independently.
  const parts = [
    ["location", location.penalty], ["options", effects.skillModifier - effects.volleyBonus],
    ["situational", effects.situational], ...(roll.adjustments.planned ?? []), ["maneuver", roll.maneuverModifier - nativeManeuver],
    ["range", nativeRange ? 0 : roll.rangeModifier]
  ].filter(([, value]) => value);
  const ceiling = roll.cap < cap ? ` *Max:${roll.cap}` : "";
  const mod = parts.reduce((sum, [, value]) => sum + value, 0);
  if (!mod && !ceiling) return {};
  const summary = parts.map(([name, value]) => `${name} ${value > 0 ? "+" : ""}${value}`).join(", ");
  return { mod: String(mod), desc: `GCO · ${summary}${ceiling}` };
}

// Keep native defense adjustments in the preview only. A generic Parry cannot
// identify an item-specific penalty, so leave those entries to the native dialog.
export function nativeDefense(actor, id, settings, bucket = []) {
  const rows = [];
  const add = (name, value) => {
    if (Number.isSafeInteger(value) && value) rows.push([name, value]);
  };
  for (const entry of bucket) {
    if (!settings?.autoAdd || !entry.tagged) add(`bucket · ${entry.desc || "modifier"}`, Number(entry.modint ?? entry.mod));
  }
  if (!settings?.autoAdd) return rows;
  const specific = { dodge: settings.allDODGERolls ?? settings.allDodgeRolls,
    parry: settings.allParryRolls, block: settings.allBlockRolls };
  const allowed = new Set([...tags(settings.allRolls), ...tags(settings.allDefenseRolls), ...tags(specific[id])]);
  const conditions = actor.system.conditions ?? {};
  for (let line of [...(conditions.usermods ?? []), ...(conditions.self?.modifiers ?? [])]) {
    if (typeof line !== "string" || line.includes("@system") || (line.includes("#maneuver") && !line.includes("@man:"))) continue;
    if (![...line.matchAll(/#(\S+)/g)].some(match => allowed.has(match[1].toLowerCase()))) continue;
    line = line.replace(/GURPS\.\w+/, key => game.i18n?.localize(key) ?? key);
    const name = line.split(/[#@]/, 1)[0].replace(/^[+-]\d+\s*/, "").trim();
    add(`sheet · ${name || "modifier"}`, Number(/[+-]\d+/.exec(line)?.[0]));
  }
  return rows;
}

// On dialog cancellation the Game Aid can retain action modifiers as untagged
// entries. Remove only our own new entry, preserving edits and unrelated rows.
export async function performAttack(gurps, action, actor, event) {
  const bucket = gurps.ModifierBucket;
  const stack = bucket?.modifierStack;
  const before = new Set(stack?.modifierList);
  try {
    return await gurps.performAction(action, actor, event, []);
  } finally {
    if (action.mod && stack?.removeIndex) {
      const index = stack.modifierList.findIndex(entry => !before.has(entry)
        && entry.desc === action.desc && entry.modint === Number(action.mod));
      if (index >= 0) {
        stack.removeIndex(index);
        bucket.refresh?.();
      }
    }
  }
}
