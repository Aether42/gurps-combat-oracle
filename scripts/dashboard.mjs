import { warn, openFeedback } from "./feedback.mjs";
import { activeLease, epoch, online, planOwner, reserve } from "./turn-sync.mjs";
import { MODULE_ID } from "./state.mjs";
import { maneuverLabel } from "./gurps.mjs";
import { effectRows } from "./turn-checklist.mjs";
import { maneuverProgress, pendingConcentration } from "./maneuver-effects.mjs";
import { injuryView } from "./injury.mjs";
import { waitControls, transition } from "./wait.mjs";
import { defenseView, respondDefense } from "./active-defense.mjs";
import { resistanceRows, resolveResistance } from "./resistance.mjs";
import { contestRows, contestAction } from "./contests.mjs";
import { grappleState, changeHold } from "./grapple-state.mjs";
import { canSetReadiness, isReady, setReadiness } from "./readiness.mjs";
import { sharedTimers } from "./spellcasting.mjs";

function modelFor(combat, combatant, targets) {
  const token = combatant.token?.object;
  if (!token?.actor || !globalThis.canvas?.ready || token.document.parent !== canvas.scene) return null;
  return { combat, combatant, token, targets };
}

function meter(resource) {
  return Number.isFinite(resource?.value) ? [resource.value, resource.max].filter(Number.isFinite).join("/") : "—";
}

// Build commands from current documents. Only an exact match from a fresh row can run.
function rowFor(combat, doc, targets, advanced, localTimers, index) {
  const model = modelFor(combat, doc, targets);
  const actor = model?.token.actor ?? doc.actor;
  const { HP, FP, conditions } = actor?.system ?? {};
  const active = combat.started && combat.combatant?.id === doc.id;
  const ready = doc.hasPlayerOwner && isReady(doc);
  const name = doc.name ?? actor?.name ?? "Unknown";
  let defenderId;
  const alerts = [], details = [];
  function button(label, kind, operation, ...revision) {
    const code = JSON.stringify([combat.id, combat.round, combat.turn, epoch(combat), doc.id, kind, operation, ...revision]);
    return { label, code, kind, operation, revision };
  }
  function detail(label, value, controls = []) {
    if (advanced) details.push({ label, value, controls });
  }
  let lost = false;
  const owner = planOwner(combat, doc);
  const lease = advanced && activeLease(combat, doc);
  const offline = doc.hasPlayerOwner && actor?.testUserPermission && game.users?.some
    && !game.users.some(user => user.active && !user.isGM && actor.testUserPermission(user, "OWNER"));
  if (offline && active) alerts.push("No player owner online");
  if (lease) detail("Action in progress", game.users?.get?.(lease.user)?.name || "Another session");
  if (owner) {
    const user = game.users?.find?.(user => user.id === owner.user);
    lost = !user?.active || (!user.isGM && actor?.testUserPermission?.(user, "OWNER") === false);
    if (lost) alerts.push("Turn owner unavailable");
    detail("Confirmed turn", user?.name || "Owner unavailable",
      [button("Release turn", "cleanup", "planOwner", owner.id, owner.user, lost)]);
  }
  const timers = new Map(sharedTimers(combat, doc).map(timer => [timer.id, timer]));
  for (const item of localTimers?.(combat, doc) ?? []) timers.set(item.id, item);
  for (const timer of timers.values()) {
    if (timer.expired) continue;
    if (timer.dueNow) alerts.push("Spell upkeep due");
    detail(timer.label || "Shared spell", timer.status);
  }
  if (model) {
    const position = index && (index.positions.get(doc.id) ?? -1);
    const injury = injuryView(model, false, position);
    if (injury) {
      if (injury.hit || injury.check || injury.clearStun || injury.out) alerts.push(injury.title);
      detail(injury.title, injury.hint, [button("Review", "planner", "injury")]);
    }
    const progress = advanced && maneuverProgress(combat, model.token, conditions?.maneuver, position);
    if (advanced ? progress.pending : pendingConcentration(combat, model.token)) {
      alerts.push("Will−3 pending");
      detail("Concentration", "Check pending", [button("Review", "planner", "concentration")]);
    }
    if (progress) for (const row of progress.rows) detail(row.label, row.value);
    const wait = waitControls(model);
    if (wait) {
      if (wait.approve || wait.execute || wait.state === "resolving") alerts.push(wait.status);
      const controls = [];
      if (wait.approve) controls.push(button("Approve", "wait", "approve", wait.id, wait.revision));
      if (wait.reset) controls.push(button("Reset", "wait", "reset", wait.id, wait.revision));
      detail("Wait", [wait.status, wait.triggerLabel, wait.targetName, wait.note].filter(Boolean).join(" · "), controls);
    }
    // Only the source needs to build the request. The defender's alert is added below.
    const defense = defenseView(model, null, doc);
    const previous = advanced && !defense && doc.getFlag?.(MODULE_ID, "defenseRequest");
    if (combat.started && !defense && previous?.id) {
      detail("Expired defense", "Earlier initiative", [button("Clear defense", "cleanup", "defenseRequest", previous.id)]);
    }
    if (defense) {
      if (defense.pending) defenderId = defense.targetId;
      if (defense.pending || defense.unavailable) alerts.push(defense.unavailable ? "Defense unavailable" : "Awaiting defense");
      const rule = (label, op) => button(label, "defense", op, defense.id, defense.result, defense.ruling);
      detail("Defense", defense.unavailable ? "Unavailable" : `${defense.name} · ${defense.status}`,
        defense.unavailable ? [button("Clear defense", "cleanup", "defenseRequest", defense.id)] :
          defense.ruling ? [rule("Clear ruling", "reset")] : [rule("Hit", "hit"), rule("Defended", "defended")]);
    }
    for (const row of resistanceRows(model, index?.resistances.get(doc.id))) {
      if (!row.incoming || row.respond) alerts.push(row.status);
      const controls = [button("Review", "planner", "resistance")];
      if (!row.incoming) {
        const rule = (label, op) => button(label, "resistance", op, row.id, row.key);
        if (row.result === "unavailable") controls.push(button("Clear resistance", "cleanup", "spellResistance", row.id, row.key));
        else if (row.ruling) controls.push(rule("Clear spell ruling", "reset"));
        else controls.push(rule("Spell succeeds", "applied"), rule("Resisted", "resisted"));
      }
      detail("Spell resistance", row.status, controls);
    }
    for (const contest of contestRows(model, index?.contests.get(doc.id))) {
      if (contest.canReply) alerts.push("Contest response");
      if (contest.review) {
        alerts.push(contest.review);
        detail(contest.label, contest.review, [button("Review", "planner", "contests")]);
      }
      if (contest.incoming) continue;
      if (contest.unavailable || contest.result === "pending" || contest.repeat) alerts.push(contest.verdict || "Contest unavailable");
      const rule = (label, op) => button(label, "contest", op, contest.id, contest.result, contest.override, contest.revision);
      detail(contest.label || "Contest", contest.verdict || "Unavailable", contest.unavailable ?
        [button("Clear contest", "cleanup", "contest", contest.id)] :
        contest.override ? [rule("Clear ruling", "reset")] : [rule("Source wins", "first"), rule("Opponent wins", "second"), rule("Tie", "tie")]);
    }
  }
  function expand() {
    if (model) {
      const technical = game.settings.get(MODULE_ID, "grapplingRuleset") === "technical";
      for (const hold of grappleState(model, true, index?.holds.get(doc), index?.byToken).rows) {
        const edit = (label, op) => button(label, "hold", op, hold.id, hold.revision);
        const controls = hold.incoming ? [] : [edit(hold.pin ? "Unpin" : "Pin", "pin"), edit(hold.lock ? "Unlock" : "Lock", "lock")];
        if (!hold.incoming && technical) {
          if (hold.points) controls.push(edit("−1 CP", "subtract"));
          controls.push(edit("+1 CP", "add"));
        }
        detail(hold.incoming ? "Held by" : "Holding", [hold.name, hold.pin && "Pinned", hold.lock && "Locked",
          technical && `${hold.points} CP`].filter(Boolean).join(" · "), controls);
      }
    }
    if (!actor) return;
    for (const effect of effectRows(actor, combat)) detail(effect.name, effect.detail);
    const controls = [];
    if (canSetReadiness(doc)) controls.push(button(ready ? "Mark unready" : "Mark ready", "ready", ready ? "off" : "on"));
    if (actor.isOwner && actor.toggleStatusEffect) {
      const stunned = actor.statuses?.has("stun");
      controls.push(button(stunned ? "Clear stun" : "Apply stun", "stun", stunned ? "off" : "on", actor.uuid));
    }
    if (controls.length) detail("GM controls", "", controls);
  }
  const nav = [];
  if (model) nav.push(button("Select", "select", "token"));
  if (actor) nav.push(button("Sheet", "sheet", "open"));
  if (model?.token.isOwner && actor.isOwner) nav.push(button("Planner", "planner", "plan"));
  const row = { id: doc.id, name, active, ready, defeated: doc.defeated, hidden: doc.hidden || doc.token?.hidden,
    initiative: doc.initiative ?? "—", hp: meter(HP), fp: meter(FP), maneuver: maneuverLabel(conditions?.maneuver),
    posture: conditions?.posture?.replaceAll?.("_", " ") || "—", conditions: [...(actor?.statuses ?? [])].filter(id => id !== "maneuver").join(" · "),
    status: doc.defeated ? "Defeated" : active ? "Acting" : !doc.hasPlayerOwner ? "NPC" : ready ? "Ready" : "Unready",
    defenderId, alerts, details, nav, offline, lostOwner: lost, unavailable: !model };
  if (advanced && !index) expand();
  return { row, model, actor, expand };
}

function targetsFor(combat) {
  return combat.combatants.contents.flatMap(doc => {
    const token = doc.token?.object;
    return token ? [{ id: token.id, name: token.name ?? doc.name, token }] : [];
  });
}

// One index per render, never shared with command validation. Include both sides of every relationship.
function relationships(docs, targets, advanced) {
  const byId = new Map(docs.map(doc => [doc.id, doc]));
  const contests = new Map(docs.map(doc => [doc.id, []]));
  const resistances = new Map(docs.map(doc => [doc.id, []]));
  const holds = new Map(docs.map(doc => [doc, new Set()]));
  for (const doc of docs) {
    const request = doc.getFlag?.(MODULE_ID, "contest");
    const spell = doc.getFlag?.(MODULE_ID, "spellResistance");
    if (spell?.id) {
      resistances.get(doc.id).push(doc);
      resistances.get(spell.targetId)?.push(doc);
    }
    if (request?.id) {
      contests.get(doc.id).push(doc);
      if (request.targetId !== doc.id) contests.get(request.targetId)?.push(doc);
    }
    if (!advanced) continue;
    for (const key of Object.keys(doc.flags?.[MODULE_ID] ?? {})) {
      if (!key.startsWith("grapple_")) continue;
      const other = byId.get(key.slice("grapple_".length));
      if (!other) continue;
      holds.get(doc).add(other);
      holds.get(other).add(doc);
    }
  }
  return { contests, resistances, holds, byToken: new Map(targets.map(entry => [entry.token, entry])) };
}

export function dashboardData(combat, advanced, attention, localTimers, expanded) {
  if (!online() || !game.user.isGM || !combat?.active) return { empty: true };
  const targets = targetsFor(combat);
  const order = [...new Set([...combat.turns, ...combat.combatants.contents])];
  const compact = order.length >= 12;
  const index = relationships(order, targets, advanced);
  index.positions = new Map(combat.turns.map((doc, i) => [doc.id, i]));
  const entries = order.map(doc => rowFor(combat, doc, targets, advanced, localTimers, index));
  const rows = entries.map(entry => entry.row);
  const source = combat.combatant;
  const byId = new Map(rows.map(row => [row.id, row]));
  for (const defense of rows) if (defense.defenderId) {
    byId.get(defense.defenderId)?.alerts.push(`Defend against ${defense.name}`);
  }
  for (const { row, expand } of entries) {
    if (row.offline && row.alerts.length && !row.active) row.alerts.push("No player owner online");
    const counts = new Map();
    for (const label of row.alerts) counts.set(label, (counts.get(label) ?? 0) + 1);
    row.alerts = Array.from(counts, ([label, count]) => count > 1 ? label + " ×" + count : label);
    row.priority = row.offline || row.lostOwner ? 2 : row.active ? 1 : 0;
    if (!advanced || (attention && !row.alerts.length)) continue;
    row.foldable = Boolean(expanded && compact && !row.active && !row.alerts.length);
    row.open = !row.foldable || expanded.has(row.id);
    if (row.open) expand();
    else row.details = [];
  }
  const pending = rows.filter(row => row.alerts.length);
  if (attention) pending.sort((a, b) => b.priority - a.priority);
  return { combatId: combat.id, round: combat.round, activeName: combat.started && source?.name,
    total: rows.length, pending: pending.length, compact, advanced, attention, rows: attention ? pending : rows };
}

export async function dashboardAction(combat, data, advanced, openPlanner) {
  if (!online() || !game.user.isGM || !combat?.active || game.combats.active !== combat || data.combat !== combat.id) return false;
  const doc = combat.combatants.contents.find(item => item.id === data.id);
  if (!doc) return false;
  const { row, model, actor } = rowFor(combat, doc, targetsFor(combat), advanced);
  const commands = [...row.nav, ...row.details.flatMap(detail => detail.controls)];
  const command = commands.find(item => item.code === data.code);
  if (!command) return false;
  const { kind, operation, revision: [id, revision] } = command;
  if (kind === "sheet") {
    await actor.sheet.render(true);
    return true;
  }
  if (kind === "planner" || kind === "select") {
    model.token.control({ releaseOthers: true });
    if (!model.token.controlled) return false;
    if (kind === "planner") await openPlanner(model.token, operation);
    return true;
  }
  const current = () => {
    if (!online() || !game.user.isGM || game.combats.active !== combat || !combat.active || !combat.combatants.contents.includes(doc)) return false;
    const latest = rowFor(combat, doc, targetsFor(combat), advanced).row;
    return latest.details.some(detail => detail.controls.some(item => item.code === data.code));
  };
  if (kind === "cleanup") {
    if (activeLease(combat, doc)) return false;
    const release = operation === "planOwner";
    const approved = await foundry.applications.api.DialogV2.confirm({
      window: { title: command.label }, rejectClose: false,
      content: release ? "<p>Check chat, movement and balances first. Releasing discards the confirmed queue and permits a new confirmation. Completed actions and costs stay in place.</p>"
        : "<p>Remove this unavailable request? Resolve any outstanding consequences at the table. Previous costs and conditions stay in place.</p>",
      yes: { label: command.label }, no: { label: "Keep" }
    });
    if (approved !== true || !current() || activeLease(combat, doc)) return false;
  }
  if (!model) return applyCommand({ combat, combatant: doc }, actor, kind, operation, id, revision);
  return reserve(model, current, () => applyCommand(model, actor, kind, operation, id, revision));
}

async function applyCommand(model, actor, kind, operation, id, revision) {
  const { combat, combatant: doc } = model;
  if (kind === "cleanup") {
    if (doc.getFlag(MODULE_ID, operation)?.id !== id) return false;
    await doc.unsetFlag(MODULE_ID, operation);
    return !doc.getFlag(MODULE_ID, operation);
  }
  if (kind === "resistance") return Boolean(await resolveResistance(() => model, { id, operation, key: revision }));
  if (kind === "ready") return setReadiness(doc, operation === "on");
  if (kind === "stun") {
    await actor.toggleStatusEffect("stun", { active: operation === "on" });
    return actor.statuses.has("stun") === (operation === "on");
  }
  if (kind === "wait") return transition(combat, doc, { id, revision }, operation);
  if (kind === "defense") return respondDefense(() => model, { id, operation });
  if (kind === "contest") return contestAction(() => model, { id, operation });
  if (kind === "hold") return changeHold(model, game.user, game.settings.get(MODULE_ID, "grapplingRuleset") === "technical",
    { id, revision, operation });
  return false;
}

export function installDashboard(openPlanner, localTimers) {
  const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
  class CombatDashboard extends HandlebarsApplicationMixin(ApplicationV2) {
    static DEFAULT_OPTIONS = {
      id: MODULE_ID + "-dashboard", classes: ["gco-window", "gco-gm"],
      window: { title: "GCO · Combat dashboard", icon: "fa-solid fa-list-check", resizable: true },
      position: { width: 700, height: 570 },
      actions: {
        view: CombatDashboard.#view, command: CombatDashboard.#command,
        feedback(_event, button) { openFeedback(button.ownerDocument, { advanced: this.#advanced, dashboard: true }); }
      }
    };
    static PARTS = {
      body: { template: `modules/${MODULE_ID}/templates/dashboard.hbs`, scrollable: [".gco-roster"] }
    };
    #advanced = false;
    #attention = false;
    #busy = false;
    #expanded = new Set();
    #encounter;

    get advanced() { return this.#advanced; }

    async _prepareContext() {
      const combat = game.combats.active;
      if (this.#encounter !== combat) this.#expanded.clear();
      this.#encounter = combat;
      return dashboardData(combat, this.#advanced, this.#attention, localTimers, this.#expanded);
    }

    static #view(_event, button) {
      if (!game.user.isGM) return;
      const id = button.dataset.detail;
      if (id) {
        if (this.#expanded.has(id)) this.#expanded.delete(id);
        else this.#expanded.add(id);
      } else if (button.dataset.view === "attention") this.#attention = !this.#attention;
      else this.#advanced = button.dataset.view === "advanced";
      void this.render();
    }

    static async #command(_event, button) {
      if (this.#busy || !game.user.isGM) return;
      this.#busy = true;
      try {
        if (!await dashboardAction(game.combats.active, button.dataset, this.#advanced, openPlanner)) {
          warn("dashboard", "Combat changed or the action is unavailable. Review the refreshed dashboard.");
        }
      } catch (error) {
        console.warn("GURPS Combat Oracle | Dashboard action", error);
        warn("dashboard", "Could not finish the action. Check the combatant before retrying.");
      } finally {
        this.#busy = false;
        if (this.rendered) void this.render();
      }
    }
  }
  let app, scheduled = false;
  function open() {
    if (!game.user.isGM) return;
    app ??= new CombatDashboard();
    return app.render({ force: true, focus: true });
  }
  function refresh(advancedOnly = false) {
    if (!app?.rendered || scheduled) return;
    if (!game.user.isGM) return void app.close();
    if (advancedOnly && !app.advanced) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (app.rendered) void app.render();
    });
  }
  function tracker(tracker, element) {
    const header = element.querySelector?.(".combat-tracker-header");
    if (!header) return;
    const existing = header.querySelector(".gco-dashboard-open");
    if (!game.user.isGM || !tracker.viewed?.active) return existing?.remove();
    if (existing) return;
    const button = header.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "gco-dashboard-open";
    button.textContent = "GCO · Combat dashboard";
    button.addEventListener("click", open);
    header.append(button);
  }
  return { open, refresh, tracker };
}
