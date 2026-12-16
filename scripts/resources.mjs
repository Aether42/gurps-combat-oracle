import { ATTACK_OPTIONS, sheetEntries } from "./gurps.mjs";

export const RESOURCE_MODES = { preview: "Preview only", confirm: "Confirm deductions", auto: "Automatic" };
export const resourceKey = attack => JSON.stringify([attack.id, attack.label]);

function quantity(value) {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) value = Number(value);
  return Number.isSafeInteger(value) ? value : null;
}

// Resolve the selected stack against the live carried inventory on every write.
// A draft never supplies an update path.
export function inventory(actor) {
  const items = [];
  for (const [path, entry] of sheetEntries(actor.system.equipment?.carried, "system.equipment.carried")) {
    const count = quantity(entry.count);
    if (entry.itemid && !actor.items?.has(entry.itemid)) continue;
    if (!entry.name || count === null || count < 0 || !/^system\.equipment\.carried\.[\w-]+(?:\.(?:contains|collapsed)\.[\w-]+)*$/.test(path)) continue;
    const id = JSON.stringify([path, entry.itemid || entry.uuid || "", entry.name]);
    items.push({ id, path, name: String(entry.name), count });
  }
  const names = new Map();
  for (const item of items) names.set(item.name, (names.get(item.name) ?? 0) + 1);
  for (const item of items) {
    if (names.get(item.name) > 1) item.name += " · " + item.path.slice("system.equipment.carried.".length);
  }
  return items;
}

export function ammoFor(draft, attack) {
  return attack?.kind === "ranged" ? draft.queuedAmmo ?? draft.ammoLinks?.[resourceKey(attack)] ?? "" : "";
}

export function expenditure({ token: { actor }, draft, turn }, attack, effects) {
  const key = resourceKey(attack);
  const ready = draft.readiness?.[key];
  const link = ammoFor(draft, attack);
  const stack = link && inventory(actor).find(item => item.id === link);
  const costs = [];
  // The forecast's FP cost can span a whole sequence. Each completed
  // Game Aid attack accounts for only one roll in that sequence.
  const once = ATTACK_OPTIONS.find(item => item.effort === "perTurn" && draft.attackChoices.options.includes(item.id))?.id;
  if (!effects.reason && effects.fpCost && (!once || draft.effortTurns?.[once] !== turn)) {
    costs.push({ id: "fp", name: "FP", before: quantity(actor.system.FP?.value), amount: 1, once });
  }
  if (stack) costs.push({ id: link, name: stack.name, before: stack.count, amount: effects.shots ?? 1 });
  const warning = link && !stack ? "Ammunition stack changed. Select it again."
    : costs.some(cost => cost.before === null) ? "FP unavailable on the sheet."
    : costs.some(cost => cost.amount > cost.before) ? "Insufficient resources for this roll." : "";
  return { key, label: attack.label, ready, link, costs, warning,
    variable: Boolean(stack && parseInt(attack.rof, 10) > 1) };
}

export function totals(plans) {
  const grouped = new Map();
  const seen = new Set();
  for (const plan of plans) {
    for (const cost of plan.costs) {
      if (cost.once && seen.has(cost.once)) continue;
      if (cost.once) seen.add(cost.once);
      const row = grouped.get(cost.id) ?? { ...cost, amount: 0 };
      row.amount += cost.amount;
      grouped.set(cost.id, row);
    }
  }
  return [...grouped.values()].map(row => ({
    ...row, remaining: row.before === null ? "?" : row.before - row.amount,
    short: row.before === null || row.amount > row.before
  }));
}

function current(actor, cost) {
  if (cost.id === "fp") return { count: quantity(actor.system.FP?.value) };
  return inventory(actor).find(item => item.id === cost.id);
}

async function write(actor, cost, expected, next) {
  const item = current(actor, cost);
  if (!actor.isOwner || !item || item.count !== expected || !Number.isSafeInteger(next) || next < 0) return false;
  if (cost.id === "fp") await actor.update({ "system.FP.value": next });
  else await actor.updateEqtCount(item.path, next);
  return current(actor, cost)?.count === next;
}

export async function settle(actor, plan, mode, confirm, allowed = () => true) {
  const receipt = { label: plan.label, changes: [], notes: [] };
  if (mode === "preview" || !plan.costs.length || plan.settled) return receipt;
  plan.settled = true;
  const pending = plan.costs.filter(cost => {
    const available = current(actor, cost)?.count;
    if (available !== null && available === cost.before && available >= cost.amount) return true;
    receipt.notes.push(`${cost.name} changed or unavailable. Check the sheet.`);
    return false;
  });
  if (!pending.length) return receipt;
  if ((mode !== "auto" || plan.variable) && !await confirm(pending)) {
    receipt.notes.push("Deductions skipped.");
    return receipt;
  }
  for (const cost of pending) {
    const after = cost.before - cost.amount;
    try {
      if (allowed() && await write(actor, cost, cost.before, after)) {
        receipt.changes.push({ ...cost, after });
        continue;
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Resource update failed", error);
    }
    receipt.notes.push(`Check ${cost.name} on the sheet before continuing.`);
    break;
  }
  return receipt;
}

export async function undoExpenditure(actor, receipt, allowed = () => true) {
  if (!actor.isOwner || !receipt?.changes.length
    || receipt.changes.some(cost => current(actor, cost)?.count !== cost.after)) return false;
  while (receipt.changes.length) {
    const cost = receipt.changes.at(-1);
    if (!allowed() || !await write(actor, cost, cost.after, cost.before)) return false;
    receipt.changes.pop();
  }
  return true;
}
