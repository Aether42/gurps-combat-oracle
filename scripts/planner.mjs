import { MANEUVERS, attackRollPreview, getAttacks, getHitLocations, getMoveAllowance, maneuverLabel, rangePenalty } from "./gurps.mjs";
import { approach, drawApproach, formatDistance, samePlane, sceneTargetRows, weaponRange } from "./scene.mjs";
import { Drafts, FILTERS, MODULE_ID, actingCombatant, canUsePlan } from "./state.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
let currentMove;
let sceneYardFactor;
let planner;

function sceneMeasure() {
  const units = (canvas.scene.grid.units ?? "").trim();
  const factor = sceneYardFactor?.(units) ?? (/^(yd|yards?)?$/i.test(units) ? 1 : null);
  return { units: units || "yd", factor };
}

function choices(options, selected) {
  return options.map(option => ({ ...option, selected: option.id === selected }));
}

function dispositionFilters() {
  const { HOSTILE, NEUTRAL, FRIENDLY } = CONST.TOKEN_DISPOSITIONS;
  return new Map([[HOSTILE, "hostile"], [NEUTRAL, "neutral"], [FRIENDLY, "friendly"]]);
}

function maneuverExists(id) {
  return Boolean(globalThis.GURPS?.Maneuvers?.get?.(id));
}

function planOption(maneuver, model) {
  const { token, target, attack, location, grid, units, factor } = model;
  const allowance = getMoveAllowance(token.actor, maneuver.id, currentMove);
  const toYards = value => value * factor;
  const weapon = weaponRange(attack);
  const route = target && factor !== null
    ? approach({ grid, token, target: target.token, allowance, weapon, toYards }) : null;
  const measured = route?.remaining ?? target?.distance ?? null;
  const yards = measured === null || factor === null ? null : toYards(measured);
  const usableDistance = yards !== null && samePlane(token, target.token);
  let roll = null;
  let reason = "";
  if (!attack) reason = "Choose a sheet attack in Advanced.";
  else if (!target) reason = "Choose a target to check reach or range.";
  else if (!usableDistance) reason = "Reach or range is unavailable for this scene position.";
  else if (!weapon) reason = "The sheet needs a numeric reach or range for this attack.";
  else if (!weapon.contains(yards)) reason = attack.kind === "melee" ? "Outside melee reach" : "Outside weapon range";
  else {
    const modifier = attack.kind === "melee" ? 0 : rangePenalty(yards);
    roll = attackRollPreview(attack, location, maneuver.id, modifier);
    if (!roll) reason = "The sheet needs a skill, hit location penalty, and applicable attack modifiers.";
  }
  return {
    ...maneuver, route, reason, skill: roll?.skill, probability: roll ? percent.format(roll.chance) : null,
    movement: allowance === null ? "Move unavailable" : maneuver.id === "attack"
      ? `Step up to ${formatDistance(allowance)}` : `Move up to ${formatDistance(allowance)}`,
    summary: roll ? `ES ${roll.skill} · ${percent.format(roll.chance)}` : reason,
    routeDistance: route ? formatDistance(route.moved, units) : null,
    routeRemaining: route ? formatDistance(route.remaining, units) : null
  };
}

class TurnPlanner extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: MODULE_ID,
    classes: ["gco-window"],
    window: { title: "GURPS Combat Oracle", icon: "fa-solid fa-compass", resizable: true },
    position: { width: 448, height: "auto" },
    actions: {
      view: TurnPlanner.#setView,
      maneuver: TurnPlanner.#setManeuver,
      picker: TurnPlanner.#togglePicker,
      filter: TurnPlanner.#setFilter,
      target: TurnPlanner.#setTarget,
      use: TurnPlanner.#requestConfirmation,
      cancel: TurnPlanner.#cancelConfirmation,
      confirm: TurnPlanner.#confirm
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/planner.hbs`, scrollable: ["", ".gco-targets"] }
  };

  #drafts = new Drafts();
  #advanced = false;
  #pickerKey = null;
  #lastControlledId = null;
  #renderedKey = null;
  #confirmation = null;
  #applied = new Map();
  #applying = false;
  #refreshPending = false;

  refresh(token, controlled) {
    if (controlled) this.#lastControlledId = token.id;
    if (!this.rendered || this.#refreshPending) return;
    this.#refreshPending = true;
    requestAnimationFrame(() => {
      this.#refreshPending = false;
      if (this.rendered) void this.render();
    });
  }

  #selection() {
    const combat = game.combats?.active;
    if (!canvas.ready || !combat) return { emptyMessage: "Open a scene with an active combat encounter." };
    const entries = combat.combatants.contents.flatMap(combatant => {
      const token = combatant.token?.object;
      if (!token?.isOwner || !token.actor?.isOwner || token.document.parent !== canvas.scene) return [];
      return [{ combatant, token }];
    });
    const selection = actingCombatant(entries, this.#lastControlledId);
    if (!selection) return { emptyMessage: entries.length
      ? "Select a combat token you control." : "Add a token you control to this encounter." };
    const { combatant, token } = selection;
    const key = [MODULE_ID, game.world.id, game.user.id, combat.id, combatant.id].join(":");
    const draft = this.#drafts.get(key);
    const turn = `${key}:${combat.round}:${combat.turn}`;
    const grid = canvas.grid;
    const { units, factor } = sceneMeasure();
    const targets = sceneTargetRows(canvas.tokens.placeables, token, grid, units, game.user.isGM, dispositionFilters());
    const target = targets.find(candidate => candidate.id === draft.targetId);
    return { combat, combatant, token, key, draft, turn, grid, units, factor, targets, target };
  }

  #available(model) {
    return Boolean(model.key && !this.#applying && this.#applied.get(model.key) !== model.turn
      && game.combat?.id === model.combat.id
      && canUsePlan(model.combat, model.combatant, model.token, model.target, maneuverExists(model.draft.maneuver)));
  }

  #update(patch) {
    const { key } = this.#selection();
    if (!key || key !== this.#renderedKey || this.#applying) return;
    this.#drafts.update(key, patch);
    this.#confirmation = null;
    void this.render();
  }

  async _prepareContext() {
    const model = this.#selection();
    if (!model.key) {
      this.#confirmation = null;
      return { emptyMessage: model.emptyMessage };
    }
    const { combat, combatant, token, key, draft, turn, target, targets, grid } = model;
    const attackEntries = getAttacks(token.actor);
    const attack = attackEntries.find(entry => entry.id === draft.attackId)
      ?? (draft.attackId === null && attackEntries.length === 1 ? attackEntries[0] : null);
    const locations = getHitLocations(target?.token.actor);
    const location = locations.find(entry => entry.id === draft.locationId);
    const options = choices(MANEUVERS, draft.maneuver)
      .map(maneuver => planOption(maneuver, { ...model, attack, location }));
    const selected = options.find(option => option.selected);
    const canUse = this.#available(model);
    if (!canUse || this.#confirmation !== turn) this.#confirmation = null;
    const onTurn = combat.started && combat.combatant?.id === combatant.id;
    let status = this.#drafts.status(key);
    if (this.#applying) status = "Applying maneuver…";
    else if (this.#applied.get(key) === turn) status = "Maneuver confirmed for this turn";
    else if (!combat.started) status = "Waiting for combat to start";
    else if (!onTurn) status = "Waiting for your turn";
    else if (!target) status = "Select a target to use the plan";
    else if (game.combat?.id !== combat.id) status = "Switch the tracker to the active encounter";
    else if (!maneuverExists(draft.maneuver) || typeof token.setManeuver !== "function") status = "Game Aid maneuver unavailable";

    return {
      key, advanced: this.#advanced, actorName: token.actor.name, portrait: token.document.texture.src,
      current: maneuverLabel(token.actor.system?.conditions?.maneuver),
      maneuvers: options, selected, attack, attacks: choices(attackEntries, attack?.id),
      locations: choices(locations, location?.id), locationMissing: !location,
      target, picker: this.#pickerKey === key, editing: !this.#applying,
      filters: choices(FILTERS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), draft.filter),
      targets: targets.filter(entry => draft.filter === "all" || entry.filter === draft.filter)
        .map(entry => ({ ...entry, selected: entry.id === target?.id })),
      grid, gridName: grid.isHexagonal ? "Hex" : grid.isGridless ? "Gridless" : "Square",
      canUse, status, confirming: this.#confirmation === turn
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#renderedKey = context.key ?? null;
    const part = this.element.querySelector(".gco-planner");
    part.addEventListener("change", event => {
      if (event.target.name === "maneuver") this.#update({ maneuver: event.target.value });
      if (event.target.name === "attack") this.#update({ attackId: event.target.value });
      if (event.target.name === "location") this.#update({ locationId: event.target.value });
    });
    const preview = part.querySelector("canvas");
    if (preview && context.selected?.route) drawApproach(preview, context.grid, context.selected.route);
  }

  static #setView(_event, button) {
    this.#advanced = button.dataset.view === "advanced";
    void this.render();
  }

  static #setManeuver(_event, button) {
    this.#update({ maneuver: button.dataset.id });
  }

  static #togglePicker() {
    const { key } = this.#selection();
    if (!key || key !== this.#renderedKey) return;
    this.#pickerKey = this.#pickerKey === key ? null : key;
    void this.render();
  }

  static #setFilter(_event, button) {
    this.#update({ filter: button.dataset.id });
  }

  static #setTarget(_event, button) {
    const { key, targets, draft } = this.#selection();
    if (!key || key !== this.#renderedKey || this.#applying) return;
    if (button.dataset.id === "") {
      this.#update({ targetId: "" });
      return;
    }
    const target = targets?.find(entry => entry.id === button.dataset.id);
    if (!target) return;
    const locations = getHitLocations(target.token.actor);
    const locationId = locations.some(entry => entry.id === draft.locationId)
      ? draft.locationId : (locations.find(entry => entry.id === "Torso") ?? locations[0]).id;
    this.#pickerKey = null;
    this.#update({ targetId: target.id, locationId });
  }

  static #requestConfirmation() {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#available(model)) return;
    this.#confirmation = model.turn;
    void this.render();
  }

  static #cancelConfirmation() {
    this.#confirmation = null;
    void this.render();
  }

  static async #confirm() {
    const model = this.#selection();
    if (this.#confirmation !== model.turn || !this.#available(model)) return;
    this.#confirmation = null;
    this.#applying = true;
    void this.render();
    try {
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        await model.token.setManeuver(model.draft.maneuver);
      }
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        throw new Error("Game Aid did not report the selected maneuver as active.");
      }
      this.#applied.set(model.key, model.turn);
    } catch (error) {
      console.error("GURPS Combat Oracle | Maneuver confirmation failed", error);
      ui.notifications?.error("The Game Aid could not confirm the maneuver. Check the Combat Tracker and try again.");
    } finally {
      this.#applying = false;
      if (this.rendered) void this.render();
    }
  }
}

Hooks.once("init", () => {
  if (game.system.id !== "gurps") return;
  Hooks.on("getSceneControlButtons", controls => {
    if (!controls.tokens?.tools) return;
    controls.tokens.tools[MODULE_ID] = {
      name: MODULE_ID, title: "GURPS Combat Oracle", icon: "fa-solid fa-compass", order: 90, button: true,
      onChange: () => {
        if (!game.ready) return;
        planner ??= new TurnPlanner();
        return planner.render({ force: true, focus: true });
      }
    };
  });
  Hooks.on("controlToken", (token, controlled) => planner?.refresh(token, controlled));
  for (const hook of ["canvasReady", "canvasTearDown", "sightRefresh", "visibilityRefresh", "renderCombatTracker",
    "combatTurnChange", "createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant",
    "deleteCombatant", "createToken", "updateToken", "deleteToken", "updateActor", "createItem", "updateItem",
    "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateScene", "updateWall",
    "createWall", "deleteWall", "updateSetting"]) {
    Hooks.on(hook, () => planner?.refresh());
  }
});

Hooks.once("ready", async () => {
  if (game.system.id !== "gurps") return;
  const systemFile = path => new URL(`../../../systems/gurps/module/${path}`, import.meta.url).href;
  const [movement, lengths] = await Promise.allSettled([
    import(systemFile("actor/move.js")), import(systemFile("data/common/length.js"))
  ]);
  if (movement.status === "fulfilled") currentMove = movement.value.currentMove;
  if (lengths.status === "fulfilled") {
    const { Length } = lengths.value;
    sceneYardFactor = units => {
      if (!units) return 1;
      const normalized = units.toLowerCase();
      const unit = Object.entries(Length.UNIT_LABELS).find(([, labels]) => labels.includes(normalized))?.[0];
      return unit ? Length.from(1, unit).to(Length.Unit.Yard).value : null;
    };
  }
  planner?.refresh();
});
