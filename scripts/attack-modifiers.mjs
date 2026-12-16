// The Game Aid rebuilds tagged entries at roll time. Never populate its bucket
// to preview a draft, especially while comparing different targets or weapons.
const tags = value => String(value ?? "").toLowerCase().split(/[\s,;#]+/).filter(Boolean);
const lineTags = line => [...line.matchAll(/#([^\s,#;]+)/g)].map(match => match[1].toLowerCase());
const translate = (line, localize) => line.replace(/GURPS\.[\w.]+/g, key => localize(key) || key).replaceAll("−", "-");
// Keep the semantic words from untranslated keys even when the displayed title changes.
const hints = line => [...line.matchAll(/GURPS\.([\w.]+)|#([\w-]+)/g)]
  .map(match => (match[1] || match[2]).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[._-]+/g, " ")).join(" ");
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
  const nativeOptions = new Set();
  const provided = new Set();
  const skipped = [], planned = [];
  const auto = Boolean(settings?.autoAdd);
  const kindTags = tags(attack.kind === "melee" ? settings?.allMeleeRolls : settings?.allRangedRolls);
  const accepted = new Set([...tags(settings?.allRolls), ...tags(settings?.allAttackRolls),
    ...kindTags, ...tags(attack.modifierTags)]);
  const live = actor.system.conditions ?? {};
  let nativeManeuver = 0, cap = Infinity;
  const add = (label, value, source, original = "") => {
    if (!value || !Number.isFinite(value)) return;
    rows.push([label, value]);
    if (!source) return;
    const meaning = label + " " + hints(original);
    const targetSide = source === "target" || (source === "bucket" && /\btarget\b/i.test(meaning));
    if (value < 0 && !targetSide) {
      if (/\brapid\s*strike\b/i.test(meaning)) nativeOptions.add("Rapid Strike");
      if (/\bdual[\s-]*weapon\s*attack\b/i.test(meaning)) nativeOptions.add("Dual-Weapon Attack");
      if (/\boff[\s-]*hand\b/i.test(meaning)) nativeOptions.add("Off hand");
    }
    for (const { id, match } of circumstances) {
      if (id === "targetPosture" && !targetSide || id === "actorPosture" && targetSide) continue;
      if (match.test(meaning)) provided.add(id);
    }
  };
  add("situational", situational);
  for (const entry of bucket) {
    if (auto && entry.tagged) continue;
    const desc = translate(String(entry.desc ?? ""), localize);
    add(desc ? "bucket · " + desc : "bucket", Number(entry.modint ?? entry.mod), "bucket", String(entry.desc ?? ""));
    cap = Math.min(cap, limit(entry.desc));
  }
  if (auto) {
    const include = (line, label) => {
      if (typeof line !== "string") return;
      const original = line;
      line = translate(line, localize);
      if (line.includes("@system") && !line.split(/\s+/).includes("@system." + attack.id)) return;
      if (line.includes("#maneuver") && !line.includes("@man:") && !line.includes(attack.name)) return;
      // During drafting the current maneuver's hit adjustment will be replaced.
      const source = /@man:(\S+)/.exec(line)?.[1];
      if (source && source !== "evaluate" && source !== maneuver) return;
      // Tags select the modifier line. Several matches still describe one adjustment.
      const matching = lineTags(line).filter(tag => accepted.has(tag));
      if (!matching.length) return;
      const value = Number(/[+-]\d+/.exec(line)?.[0] ?? 0);
      cap = Math.min(cap, limit(line));
      if (source && source !== "evaluate") {
        nativeManeuver += source === "move_and_attack" && attack.kind === "ranged" && matching.some(tag => kindTags.includes(tag))
          ? Math.min(-2, attack.bulk ?? 0) : value;
      } else {
        const name = line.split(/[#@]/, 1)[0].replace(/^[+-]\d+\s*/, "").trim();
        const title = line.includes("@sizemod") ? "size" : source === "evaluate" ? "Evaluate" : name || label;
        add(`${label === "target" ? "target" : "sheet"} · ${title}`, value, label, original);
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
  return { rows, planned, skipped, cap, nativeManeuver, nativeOptions, nativeRange: auto && attack.kind === "ranged" && kindTags.length > 0,
    total: rows.reduce((sum, [, value]) => sum + value, 0) };
}

export function attackHandoff(roll, location, effects) {
  const { nativeManeuver, nativeRange, cap } = roll.adjustments;
  // The native shot-count prompt supplies the volley bonus independently.
  const parts = [
    ["location", location.penalty], ["options", effects.skillModifier - effects.volleyBonus + (roll.restored ?? 0)],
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
    if (!lineTags(line).some(tag => allowed.has(tag))) continue;
    const original = line;
    line = translate(line, key => game.i18n?.localize?.(key));
    const name = line.split(/[#@]/, 1)[0].replace(/^[+-]\d+\s*/, "").trim();
    const hint = hints(original.split("#")[0]).match(/\b(feint|retreat|posture|prone|kneeling|parry)\b/i)?.[0];
    add("sheet · " + (name || "modifier") + (hint && !name.toLowerCase().includes(hint.toLowerCase()) ? " · " + hint : ""),
      Number(/[+-]\d+/.exec(line)?.[0]));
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
