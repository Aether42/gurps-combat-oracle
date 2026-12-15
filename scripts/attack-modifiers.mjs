// The Game Aid rebuilds tagged entries at roll time. Never populate its bucket
// to preview a draft, especially while comparing different targets or weapons.
const tags = value => String(value ?? "").toLowerCase().split(",").map(tag => tag.trim()).filter(Boolean);
const limit = text => Number(/\*max:\s*(\d+)/i.exec(text)?.[1]) || Infinity;

export function attackModifiers({ actor, target, attack, maneuver, settings, bucket = [], size, situational = 0,
  localize = key => key }) {
  const rows = [];
  const auto = Boolean(settings?.autoAdd);
  const kindTags = tags(attack.kind === "melee" ? settings?.allMeleeRolls : settings?.allRangedRolls);
  const accepted = new Set([...tags(settings?.allRolls), ...tags(settings?.allAttackRolls),
    ...kindTags, ...tags(attack.modifierTags)]);
  const live = actor.system.conditions ?? {};
  let nativeManeuver = 0, cap = Infinity;
  const add = (label, value) => {
    if (value && Number.isFinite(value)) rows.push([label, value]);
  };
  add("situational", situational);
  for (const entry of bucket) {
    if (auto && entry.tagged) continue;
    add(entry.desc ? `bucket · ${entry.desc}` : "bucket", Number(entry.modint ?? entry.mod));
    cap = Math.min(cap, limit(entry.desc));
  }
  if (auto) {
    const include = (line, label) => {
      if (typeof line !== "string") return;
      if (label !== "actor") line = line.replace(/GURPS\.\w+/, key => localize(key));
      if (line.includes("@system") && !line.includes(`@system.${attack.id}`)) return;
      if (line.includes("#maneuver") && !line.includes("@man:") && !line.includes(attack.name)) return;
      // During drafting the current maneuver's hit adjustment will be replaced.
      const source = /@man:(\S+)/.exec(line)?.[1];
      if (source && source !== "evaluate" && source !== maneuver) return;
      for (const match of line.matchAll(/#(\S+)/g)) {
        const tag = match[1].toLowerCase();
        if (!accepted.has(tag)) continue;
        const value = Number(/[+-]\d+/.exec(line)?.[0] ?? 0);
        cap = Math.min(cap, limit(line));
        if (source && source !== "evaluate") {
          nativeManeuver += source === "move_and_attack" && tag === "ranged"
            ? Math.min(-2, attack.bulk ?? 0) : value;
        } else {
          const name = line.split(/[#@]/, 1)[0].replace(/^[+-]\d+\s*/, "").trim();
          add(line.includes("@sizemod") ? "size" : source === "evaluate" ? "Evaluate" : name || label, value);
        }
      }
    };
    for (const line of live.usermods ?? []) include(line, "actor");
    for (const line of live.self?.modifiers ?? []) include(line, "condition");
    for (const line of target?.system?.conditions?.target?.modifiers ?? []) include(line, "target");
    include(size, "size");
  }
  return { rows, cap, nativeManeuver, nativeRange: auto && attack.kind === "ranged" && kindTags.length > 0,
    total: rows.reduce((sum, [, value]) => sum + value, 0) };
}

export function attackHandoff(roll, location, effects) {
  const { nativeManeuver, nativeRange, cap } = roll.adjustments;
  // The native shot-count prompt supplies the volley bonus independently.
  const parts = [
    ["location", location.penalty], ["options", effects.skillModifier - effects.volleyBonus],
    ["situational", effects.situational], ["maneuver", roll.maneuverModifier - nativeManeuver],
    ["range", nativeRange ? 0 : roll.rangeModifier]
  ].filter(([, value]) => value);
  const ceiling = roll.cap < cap ? ` *Max:${roll.cap}` : "";
  const mod = parts.reduce((sum, [, value]) => sum + value, 0);
  if (!mod && !ceiling) return {};
  const summary = parts.map(([name, value]) => `${name} ${value > 0 ? "+" : ""}${value}`).join(", ");
  return { mod: String(mod), desc: `GCO · ${summary}${ceiling}` };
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
