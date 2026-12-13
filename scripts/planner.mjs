import { ATTACK_OPTIONS, MANEUVERS, attackOptionReason, attackRollPreview, getAttacks, getHitLocations, getMoveAllowance,
  maneuverLabel, number, rangePenalty } from "./gurps.mjs";
import { hitChance, locationDR, penetrationPreview, sheetDamage } from "./attack-comparison.mjs";
import { approach, center, distance, drawApproach, formatDistance, samePlane, sceneTargetRows, weaponRange } from "./scene.mjs";
import { Drafts, FILTERS, MODULE_ID, actingCombatant, canUsePlan } from "./state.mjs";
import { assessRoute, position, samePosition, waypointAt } from "./movement.mjs";
import { MapRoute } from "./map-route.mjs";
import { TargetHighlight } from "./target-highlight.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const PLANNER_ICON = "fa-solid fa-swords";
const PLAN_WHISPER = "planWhisper";
const PLAN_RECIPIENT = "planWhisperRecipient";
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const yards = new Intl.NumberFormat("en", { style: "unit", unit: "yard", unitDisplay: "long", maximumFractionDigits: 1 });
let currentMove;
let sceneYardFactor;
let tokenForActor;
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

function draftAttack(model, attacks = getAttacks(model.token.actor)) {
  return attacks.find(entry => entry.id === model.draft.attackId)
    ?? (model.draft.attackId === null && attacks.length === 1 ? attacks[0] : null);
}

async function whisperPlan(model) {
  try {
    const mode = game.settings.get(MODULE_ID, PLAN_WHISPER);
    if (mode === "off") return;

    const { ChatMessage } = foundry.documents;
    const { token, draft, target, grid, factor } = model;
    const recipient = mode === "named" ? game.settings.get(MODULE_ID, PLAN_RECIPIENT).trim().toLowerCase() : "";
    const users = mode === "named"
      ? game.users.filter(user => recipient && user.name.toLowerCase() === recipient)
      : ChatMessage.getWhisperRecipients("gm");
    if (!users.length) {
      ui.notifications?.warn("Plan confirmed. No matching whisper recipients were found.");
      return;
    }

    const lines = [];
    if (draft.route) {
      const allowance = getMoveAllowance(token.actor, draft.maneuver, currentMove);
      const route = assessRoute(token, grid, draft.route, { allowance, factor, countSpent: true, preview: true });
      if (route.reason) lines.push(`Queued move needs revision. ${route.reason}`);
      else if (route.distance == null) lines.push("Move along the queued path");
      else lines.push(`Move ${yards.format(route.distance * factor)}`);
    }
    if (target) {
      const attack = draftAttack(model);
      lines.push(attack ? `Attack ${target.name} with ${attack.label}` : `Attack ${target.name}`);
    }
    const content = lines.map(line => `<p>${foundry.utils.escapeHTML(line)}</p>`).join("");
    const message = await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ token: token.document }),
      whisper: users.map(user => user.id),
      content
    });
    if (!message) throw new Error("The chat message was canceled.");
  } catch (error) {
    console.error("GURPS Combat Oracle | Plan whisper failed", error);
    ui.notifications?.warn("Plan confirmed. Foundry could not send the plan whisper.");
  }
}

function forecast(model, attack, location, maneuver, measured, option = "standard") {
  const { token, target, factor } = model;
  const weapon = weaponRange(attack);
  if (!attack) return { reason: "Choose a sheet attack." };
  if (!target) return { reason: "Choose a target to check reach or range." };
  if (!location) return { reason: "Choose a hit location on this target." };
  const optionReason = attackOptionReason(attack, maneuver, option);
  if (optionReason) return { reason: optionReason };
  if (measured == null || factor === null || !samePlane(token, target.token)) {
    return { reason: "Reach or range is unavailable for this scene position." };
  }
  if (!weapon) return { reason: "The sheet needs a numeric reach or range for this attack." };
  const yards = measured * factor;
  if (!weapon.contains(yards)) return { reason: attack.kind === "melee" ? "Outside melee reach" : "Outside weapon range" };
  const modifier = attack.kind === "melee" ? 0 : rangePenalty(yards);
  const roll = attackRollPreview(attack, location, maneuver, modifier, option);
  return roll ? { roll } : { reason: "The sheet needs a skill, hit location penalty, and applicable attack modifiers." };
}

function planOption(maneuver, model, attack, location, activeManeuver, moved) {
  const { token, target, draft, grid, units, factor } = model;
  const allowance = getMoveAllowance(token.actor, maneuver.id, currentMove);
  const countSpent = maneuver.id === activeManeuver;
  const queued = draft.route ? assessRoute(token, grid, draft.route, { allowance, factor, countSpent, preview: true }) : null;
  const canForecastEndpoint = queued && !queued.reason && target;
  const route = !queued && !moved && target && factor !== null
    ? approach({ grid, token, target: target.token, allowance, weapon: weaponRange(attack), toYards: value => value * factor }) : null;
  const measured = canForecastEndpoint ? distance(grid, queued.endpoint, center(target.token))
    : (route?.remaining ?? target?.distance);
  const { roll, reason } = forecast(model, attack, location, maneuver.id, measured);
  return {
    ...maneuver, route, queued, canForecastEndpoint, countSpent, measured, reason,
    probability: roll ? percent.format(roll.chance) : null,
    movement: allowance === null ? "Move unavailable" : maneuver.id === "attack"
      ? `Step up to ${formatDistance(allowance)}` : `Move up to ${formatDistance(allowance)}`,
    summary: roll ? `ES ${roll.skill} · ${percent.format(roll.chance)}` : reason,
    routeDistance: route ? formatDistance(route.moved, units) : null,
    routeRemaining: route ? formatDistance(route.remaining, units) : null,
    queuedCost: queued?.cost == null ? null : formatDistance(queued.cost, units),
    queuedBudget: queued?.remaining == null ? null : formatDistance(queued.remaining),
    queuedRange: canForecastEndpoint ? formatDistance(measured, units) : null
  };
}

function comparisonCard(model, { title, attack, location, maneuver, option, projection, defender, damage }) {
  const { token, target, units, factor, draft } = model;
  const { measured, canForecastEndpoint, route } = projection;
  const { roll, reason } = forecast(model, attack, location, maneuver, measured, option);
  const armor = locationDR(defender, location?.id, damage.type);
  const weapon = weaponRange(attack);
  const rangeKnown = measured != null && factor !== null && target && samePlane(token, target.token);
  const halfDamage = weapon?.halfDamage != null && rangeKnown && measured * factor >= weapon.halfDamage;
  const compareDamage = damage.profile && armor?.value != null && (attack.kind === "melee" || (weapon && rangeKnown));
  const penetration = compareDamage ? penetrationPreview(damage.profile, armor.value, draft.damageThreshold, halfDamage) : null;
  const rangeLabel = canForecastEndpoint ? "Queued endpoint" : route ? "Suggested approach" : "Current position";
  const defense = draft.defenseScore;
  const optionLabel = ATTACK_OPTIONS.find(entry => entry.id === option).label;
  return {
    title, weapon: attack?.label, location: location?.id, optionLabel,
    maneuver: maneuverLabel(maneuver), rapid: option === "rapid", damage: attack?.damage,
    position: measured == null ? null : `${rangeLabel} · ${formatDistance(measured, units)}`,
    armor: armor?.label ?? "Unknown",
    effectiveDR: penetration && penetration.effectiveDR !== armor.value ? String(penetration.effectiveDR) : null,
    halfDamage, reason: !attack && title === "Pinned" ? "Pinned sheet attack unavailable." : reason,
    skill: roll?.skill, attackChance: roll ? percent.format(roll.chance) : null,
    hitChance: roll ? percent.format(hitChance(roll, defense)) : null,
    defense: roll && defense !== null ? `Defense ${defense + roll.defenseBonus}` : null,
    penetration: penetration ? percent.format(penetration.chance) : null
  };
}

class TurnPlanner extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: MODULE_ID,
    classes: ["gco-window"],
    window: { title: "GURPS Combat Oracle", icon: PLANNER_ICON, resizable: true },
    position: { width: 448, height: "auto" },
    actions: {
      toggleView: TurnPlanner.#toggleView,
      maneuver: TurnPlanner.#setManeuver,
      picker: TurnPlanner.#togglePicker,
      filter: TurnPlanner.#setFilter,
      target: TurnPlanner.#setTarget,
      pinAttack: TurnPlanner.#pinAttack,
      clearPin: TurnPlanner.#clearPin,
      use: TurnPlanner.#requestConfirmation,
      cancel: TurnPlanner.#cancelConfirmation,
      confirm: TurnPlanner.#confirm,
      plot: TurnPlanner.#togglePlot,
      undo: TurnPlanner.#undoWaypoint,
      clear: TurnPlanner.#clearRoute,
      move: TurnPlanner.#playMove,
      roll: TurnPlanner.#rollWeapon,
      damage: TurnPlanner.#rollWeapon,
      endTurn: TurnPlanner.#endTurn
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
  #movement = new Map();
  #busy = null;
  #refreshPending = false;
  #plotKey = null;
  #plotMoveHook = null;
  #dragPreview = null;
  #queuedOnMap = null;
  #map = new MapRoute();
  #targetHighlight = new TargetHighlight();

  refresh(token, controlled) {
    if (controlled) this.#lastControlledId = token.id;
    if (!this.rendered || this.#refreshPending) return;
    this.#refreshPending = true;
    requestAnimationFrame(() => {
      this.#refreshPending = false;
      if (this.rendered) void this.render();
    });
  }

  refreshTargetHighlight(token, flags) {
    this.#targetHighlight.refresh(token, flags);
  }

  #selection() {
    const combat = game.combats?.active;
    if (!globalThis.canvas?.ready || !combat) return { emptyMessage: "Open a scene with an active combat encounter." };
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
    return Boolean(model.key && !this.#busy && this.#applied.get(model.key)?.turn !== model.turn
      && game.combat?.id === model.combat.id
      && canUsePlan(model.combat, model.combatant, model.token, model.target || model.draft.route,
        maneuverExists(model.draft.maneuver)));
  }

  #onTurn(model) {
    return model.combat.started && model.combat.combatant?.id === model.combatant.id;
  }

  #confirmedManeuver(model) {
    const applied = this.#applied.get(model.key);
    return applied && applied.turn === model.turn && this.#onTurn(model) ? applied.maneuver : null;
  }

  #canAct(model) {
    return model.key && !this.#busy && this.#onTurn(model)
      && game.combat?.id === model.combat.id && (!game.paused || game.user.isGM);
  }

  #canEndTurn(model) {
    const { combat } = model;
    return this.#canAct(model) && combat.active && typeof combat.nextTurn === "function"
      && combat.canUserModify(game.user, "update", { round: combat.round, turn: combat.turn });
  }

  #canExecute(model) {
    if (!this.#canAct(model)) return false;
    const applied = this.#applied.get(model.key);
    return applied?.turn === model.turn && applied.maneuver === model.draft.maneuver
      && model.token.actor.system.conditions.maneuver === applied.maneuver;
  }

  #stopPlot() {
    this.#plotKey = null;
    if (this.#plotMoveHook !== null) Hooks.off("preMoveToken", this.#plotMoveHook);
    this.#plotMoveHook = null;
    this.#dragPreview = null;
    this.#map.stopEditing();
  }

  clearCanvas() {
    this.#stopPlot();
    this.#queuedOnMap = null;
    this.#map.clear();
    this.#targetHighlight.clear();
  }

  #update(patch) {
    const { key, turn } = this.#selection();
    if (!key || key !== this.#renderedKey || this.#busy) return;
    if (patch.maneuver && this.#applied.get(key)?.turn === turn) return;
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
    const { combat, token, key, draft, turn, target, targets, grid } = model;
    const attackEntries = getAttacks(token.actor);
    const attack = draftAttack(model, attackEntries);
    const locations = getHitLocations(target?.token.actor);
    const location = locations.find(entry => entry.id === draft.locationId);
    const onTurn = this.#onTurn(model);
    const activeManeuver = this.#confirmedManeuver(model);
    const confirmed = Boolean(activeManeuver);
    const maneuverEditing = !this.#busy && !confirmed;
    const movement = this.#movement.get(key);
    const moved = movement?.turn === turn;
    const options = choices(MANEUVERS, draft.maneuver)
      .map(maneuver => planOption(maneuver, model, attack, location, activeManeuver, moved));
    const selected = options.find(option => option.selected);
    const pathAlternative = maneuverEditing && selected.queued?.overBudget
      ? options.find(option => !option.selected && option.queued && !option.queued.reason) : null;
    const canUse = this.#available(model);
    if (!canUse || this.#confirmation !== turn) this.#confirmation = null;
    const canExecute = this.#canExecute(model);
    const actual = forecast(model, attack, location, draft.maneuver, target?.distance);
    const rollReason = this.#rollReason(model, attack, actual);
    let comparison = null;
    let locationOptions = locations;
    if (this.#advanced) {
      const targetActor = target?.token.actor;
      const defender = game.user.isGM || targetActor?.testUserPermission?.(game.user, "OBSERVER") ? targetActor : null;
      const damage = sheetDamage(attack, token.actor);
      locationOptions = locations.map(entry => {
        const armor = locationDR(defender, entry.id, damage.type);
        return armor ? { ...entry, label: `${entry.label} · DR ${armor.label}` } : entry;
      });
      const draftCard = comparisonCard(model, { title: "Draft", attack, location, maneuver: draft.maneuver,
        option: draft.attackOption, projection: selected, defender, damage });
      const cards = [draftCard];
      if (draft.pinned) {
        const pin = draft.pinned;
        const pinnedAttack = attackEntries.find(entry => entry.id === pin.attackId);
        const pinnedLocation = locations.find(entry => entry.id === pin.locationId);
        const maneuver = MANEUVERS.find(entry => entry.id === pin.maneuver);
        const projection = planOption(maneuver, model, pinnedAttack, pinnedLocation, activeManeuver, moved);
        cards.unshift(comparisonCard(model, { title: "Pinned", attack: pinnedAttack, location: pinnedLocation,
          maneuver: pin.maneuver, option: pin.attackOption, projection, defender, damage: sheetDamage(pinnedAttack, token.actor) }));
      }
      comparison = {
        cards, pinned: Boolean(draft.pinned), canPin: Boolean(attack && !this.#busy),
        options: choices(ATTACK_OPTIONS, draft.attackOption),
        defenseScore: draft.defenseScore ?? "", damageThreshold: draft.damageThreshold
      };
    }
    let status = this.#drafts.status(key);
    if (this.#busy) status = this.#busy;
    else if (confirmed && token.actor.system.conditions.maneuver !== activeManeuver) status = "Restore the confirmed maneuver in the Game Aid";
    else if (moved) status = movement.message;
    else if (confirmed) status = "Maneuver confirmed for this turn";
    else if (!combat.started) status = "Waiting for combat to start";
    else if (!onTurn) status = "Waiting for your turn";
    else if (!target && !draft.route) status = "Select a target or plot a path to use the plan";
    else if (game.combat?.id !== combat.id) status = "Switch the tracker to the active encounter";
    else if (!maneuverExists(draft.maneuver) || typeof token.setManeuver !== "function") status = "Game Aid maneuver unavailable";

    return {
      key, advanced: this.#advanced, actorName: token.actor.name, portrait: token.document.texture.src,
      current: maneuverLabel(token.actor.system?.conditions?.maneuver),
      maneuvers: options, selected, pathAlternative, attack, attacks: choices(attackEntries, attack?.id),
      locations: choices(locationOptions, location?.id), locationMissing: !location, comparison,
      target, picker: this.#pickerKey === key, editing: !this.#busy, maneuverEditing,
      filters: choices(FILTERS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), draft.filter),
      targets: targets.filter(entry => draft.filter === "all" || entry.filter === draft.filter)
        .map(entry => ({ ...entry, selected: entry.id === target?.id })),
      grid, gridName: grid.isHexagonal ? "Hex" : grid.isGridless ? "Gridless" : "Square",
      canUse, status, confirming: this.#confirmation === turn,
      plotting: this.#plotKey === key, waypoints: draft.route?.points.length, hasRoute: Boolean(draft.route),
      canMove: Boolean(canExecute && selected.queued && !selected.queued.reason),
      canRoll: Boolean(canExecute && !rollReason),
      canDamage: Boolean(canExecute && !this.#damageReason(model, attack)),
      canEndTurn: this.#canEndTurn(model),
      executionHint: confirmed ? (rollReason || "Roll attack selects the draft target from the token’s current position.")
        : "Confirm the maneuver on your turn to move or roll."
    };
  }

  async _renderFrame(options) {
    const frame = await super._renderFrame(options);
    const header = frame.querySelector(".window-header");
    const anchor = header?.querySelector('[data-action="toggleControls"]')
      ?? header?.querySelector('[data-action="close"]');
    if (!anchor) return frame;

    const button = frame.ownerDocument.createElement("button");
    button.type = "button";
    button.className = "header-control gco-view-switch";
    button.dataset.action = "toggleView";
    button.setAttribute("role", "switch");
    button.setAttribute("aria-label", "Advanced view");
    button.setAttribute("aria-checked", String(this.#advanced));
    button.innerHTML = '<span class="gco-view-track" aria-hidden="true"></span>'
      + '<span class="gco-view-basic" aria-hidden="true">Basic</span>'
      + '<span class="gco-view-advanced" aria-hidden="true">Advanced</span>';
    anchor.before(button);
    return frame;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#renderedKey = context.key ?? null;
    if (this.#plotKey !== this.#renderedKey) this.#stopPlot();
    this.#queuedOnMap = context.selected?.queued ?? null;
    this.#drawQueue();
    this.#targetHighlight.show(context.target?.token);
    const part = this.element.querySelector(".gco-planner");
    part.addEventListener("change", event => {
      const { name, value } = event.target;
      if (name === "maneuver") this.#update({ maneuver: value });
      if (name === "attack") this.#update({ attackId: value });
      if (name === "location") this.#update({ locationId: value });
      if (name === "attackOption" && ATTACK_OPTIONS.some(entry => entry.id === value)) this.#update({ attackOption: value });
      if (name === "defenseScore") {
        const score = number(value);
        this.#update({ defenseScore: Number.isSafeInteger(score) ? score : null });
      }
      if (name === "damageThreshold") {
        const threshold = number(value);
        this.#update({ damageThreshold: Number.isSafeInteger(threshold) && threshold > 0 ? threshold : 1 });
      }
    });
    const preview = part.querySelector("canvas");
    if (preview && context.selected?.route) drawApproach(preview, context.grid, context.selected.route);
  }

  _onClose(options) {
    this.clearCanvas();
    return super._onClose(options);
  }

  static #toggleView(_event, button) {
    this.#advanced = !this.#advanced;
    button.setAttribute("aria-checked", String(this.#advanced));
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
    if (!key || key !== this.#renderedKey || this.#busy) return;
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

  static #pinAttack() {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    const attack = draftAttack(model);
    if (!attack) return;
    const { maneuver, locationId, attackOption } = model.draft;
    this.#update({ pinned: { attackId: attack.id, maneuver, locationId, attackOption } });
  }

  static #clearPin() {
    this.#update({ pinned: null });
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
    this.#busy = "Applying maneuver…";
    void this.render();
    try {
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        await model.token.setManeuver(model.draft.maneuver);
      }
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        throw new Error("Game Aid did not report the selected maneuver as active.");
      }
      this.#applied.set(model.key, { turn: model.turn, maneuver: model.draft.maneuver });
      await whisperPlan(model);
    } catch (error) {
      console.error("GURPS Combat Oracle | Maneuver confirmation failed", error);
      ui.notifications?.error("The Game Aid could not confirm the maneuver. Check the Combat Tracker and try again.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  static #togglePlot() {
    const { key, token } = this.#selection();
    if (!key || key !== this.#renderedKey || this.#busy) return;
    if (this.#plotKey === key) this.#stopPlot();
    else {
      this.#plotKey = key;
      this.#plotMoveHook = Hooks.on("preMoveToken", document => {
        if (document === token.document) return false;
      });
      this.#map.start({
        grabOffset: point => {
          if (!token.bounds.contains(point.x, point.y)) return null;
          const middle = center(token);
          return { x: middle.x - point.x, y: middle.y - point.y };
        },
        preview: point => this.#previewWaypoint(point),
        add: point => this.#addWaypoint(point),
        done: () => {
          this.#stopPlot();
          void this.render();
        }
      });
    }
    void this.render();
  }

  #currentPlot() {
    const model = this.#selection();
    return model.key && model.key === this.#plotKey && model.key === this.#renderedKey && !this.#busy ? model : null;
  }

  #routeWithWaypoint({ grid, token, draft }, point) {
    const origin = position(token.document);
    const route = draft.route ?? { origin, points: [] };
    if (!samePosition(route.origin, origin)) return null;
    const waypoint = waypointAt(token.document, point, grid.isGridless);
    const previous = route.points.at(-1) ?? route.origin;
    if (previous.x === waypoint.x && previous.y === waypoint.y) return route;
    return { origin: route.origin, points: [...route.points, waypoint] };
  }

  #addWaypoint(point) {
    const model = this.#currentPlot();
    if (!model) return;
    const route = this.#routeWithWaypoint(model, point);
    if (!route) {
      ui.notifications?.warn("Token position changed. Clear the path and plot it again.");
      return;
    }
    if (route.points.length && route !== model.draft.route) this.#update({ route });
  }

  #previewWaypoint(point) {
    const model = point ? this.#currentPlot() : null;
    const draftRoute = model ? this.#routeWithWaypoint(model, point) : null;
    this.#dragPreview = null;
    if (draftRoute) {
      const { token, grid, draft, factor } = model;
      const allowance = getMoveAllowance(token.actor, draft.maneuver, currentMove);
      const countSpent = draft.maneuver === this.#confirmedManeuver(model);
      const start = center(token);
      const route = draftRoute.points.length
        ? assessRoute(token, grid, draftRoute, { allowance, factor, countSpent, preview: true })
        : { centers: [start], endpoint: start };
      this.#dragPreview = { route, token };
    }
    this.#drawQueue();
  }

  #drawQueue() {
    this.#map.draw(this.#dragPreview?.route ?? this.#queuedOnMap, this.#dragPreview?.token);
  }

  static #undoWaypoint() {
    const route = this.#selection().draft?.route;
    if (!route) return;
    const points = route.points.slice(0, -1);
    this.#update({ route: points.length ? { origin: route.origin, points } : null });
  }

  static #clearRoute() {
    this.#update({ route: null });
  }

  static async #playMove() {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#canExecute(model) || !model.draft.route) return;
    const { key, turn, token, draft, grid, factor } = model;
    const document = token.document;
    const before = position(document);
    const previousMoveId = document.movementHistory?.at(-1)?.movementId;
    const allowance = getMoveAllowance(token.actor, draft.maneuver, currentMove);
    const check = assessRoute(token, grid, draft.route, { allowance, factor, countSpent: true, preview: false });
    if (check.reason) {
      ui.notifications?.warn(check.reason);
      return;
    }
    this.#stopPlot();
    this.#busy = "Playing move…";
    void this.render();
    let completed = false;
    try {
      completed = await document.move(check.waypoints, { showRuler: true });
      await token.movementAnimationPromise;
    } catch (error) {
      console.error("GURPS Combat Oracle | Movement failed", error);
    } finally {
      const after = position(document);
      const end = check.waypoints.at(-1);
      const movementId = document.movementHistory?.at(-1)?.movementId;
      const recordedMove = movementId && movementId !== previousMoveId;
      if (completed || recordedMove || !samePosition(before, after)) {
        this.#drafts.update(key, { route: null });
        this.#movement.set(key, { turn, message: samePosition(after, { ...before, x: end.x, y: end.y })
          ? "Move complete" : "Move stopped. Attack preview uses the actual position." });
      } else {
        ui.notifications?.warn("Foundry prevented the move. Check the scene and try again.");
      }
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  #rollReason(model, attack, actual) {
    if (!actual.roll) return actual.reason;
    return this.#weaponWorkflowReason(model, attack);
  }

  #damageReason(model, attack) {
    if (!model.target) return "Choose a target to roll damage.";
    if (!attack || typeof attack.damage !== "string" || !attack.damage.trim()) return "Choose a sheet attack with damage.";
    return this.#weaponWorkflowReason(model, attack);
  }

  #weaponWorkflowReason(model, attack) {
    if (typeof globalThis.GURPS?.performAction !== "function") return "The Game Aid weapon workflow is unavailable.";
    if (tokenForActor && tokenForActor(model.token.actor)?.id !== model.token.id) return "The Game Aid resolves this linked actor to another token.";
    const actor = model.token.actor;
    const entry = foundry.utils.getProperty(actor, `system.${attack.id}`);
    if (GURPS.findAttack?.(actor.system, attack.label, attack.kind === "melee", attack.kind === "ranged") !== entry) {
      return "Use the Game Aid sheet to roll this attack. Its name or mode is ambiguous.";
    }
    return "";
  }

  static async #rollWeapon(event, button) {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#canExecute(model)) return;
    const { token, target, draft } = model;
    const attack = draftAttack(model);
    const damage = button.dataset.action === "damage";
    const location = getHitLocations(target?.token.actor).find(entry => entry.id === draft.locationId);
    const reason = damage ? this.#damageReason(model, attack)
      : this.#rollReason(model, attack, forecast(model, attack, location, draft.maneuver, target?.distance));
    if (reason) {
      ui.notifications?.warn(reason);
      return;
    }
    this.#stopPlot();
    this.#busy = damage ? "Opening Game Aid damage…" : "Opening Game Aid attack…";
    void this.render();
    try {
      target.token.setTarget(true, { releaseOthers: true });
      const blindroll = event.ctrlKey || event.metaKey || (event.shiftKey && game.settings.get("gurps", "shift-click-blind"));
      const action = {
        type: damage ? "attackdamage" : "attack", name: attack.label, orig: attack.label,
        isMelee: attack.kind === "melee", isRanged: attack.kind === "ranged", blindroll
      };
      if (!damage) {
        action.itemPath = `@system.${attack.id}`;
        action.mod = location.penalty ? String(location.penalty) : undefined;
        action.desc = "Planned hit location";
      }
      await GURPS.performAction(action, token.actor, event, damage ? [target.name] : []);
    } catch (error) {
      console.error("GURPS Combat Oracle | Weapon roll failed", error);
      ui.notifications?.error(damage ? "The Game Aid could not open the damage roll."
        : "The Game Aid could not open the attack roll.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  static async #endTurn() {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#canEndTurn(model)) return;
    this.#confirmation = null;
    this.#stopPlot();
    this.#busy = "Ending turn…";
    void this.render();
    try {
      await model.combat.nextTurn();
    } catch (error) {
      console.error("GURPS Combat Oracle | Could not end turn", error);
      ui.notifications?.error("Foundry could not end this turn. Check the Combat Tracker.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }
}

function openPlanner() {
  if (!game.ready) return;
  planner ??= new TurnPlanner();
  return planner.render({ force: true, focus: true });
}

Hooks.once("init", () => {
  if (game.system.id !== "gurps") return;
  game.settings.register(MODULE_ID, PLAN_WHISPER, {
    name: "Confirmed plan whisper",
    hint: "Choose who receives the action summary when you confirm a plan.",
    scope: "user", config: true, type: String, default: "gm",
    choices: { gm: "Whisper to GMs", named: "Whisper to a named user", off: "Off" }
  });
  game.settings.register(MODULE_ID, PLAN_RECIPIENT, {
    name: "Plan whisper recipient",
    hint: "Enter the Foundry username to use when the confirmed plan whisper is set to a named user.",
    scope: "user", config: true, type: String, default: ""
  });
  game.keybindings.register(MODULE_ID, "togglePlanner", {
    name: "Toggle Turn Planner",
    hint: "Open or close the GURPS Combat Oracle Turn Planner.",
    editable: [{ key: "KeyO" }],
    repeat: false,
    onDown: () => {
      if (!game.ready) return false;
      if (planner?.rendered || planner?.state === ApplicationV2.RENDER_STATES.RENDERING) void planner.close();
      else void openPlanner();
      return true;
    }
  });
  Hooks.on("getSceneControlButtons", controls => {
    if (!controls.tokens?.tools) return;
    controls.tokens.tools[MODULE_ID] = {
      name: MODULE_ID, title: "GURPS Combat Oracle", icon: PLANNER_ICON, order: 90, button: true,
      onChange: openPlanner
    };
  });
  Hooks.on("controlToken", (token, controlled) => planner?.refresh(token, controlled));
  Hooks.on("refreshToken", (token, flags) => planner?.refreshTargetHighlight(token, flags));
  Hooks.on("canvasTearDown", () => planner?.clearCanvas());
  for (const hook of ["canvasReady", "sightRefresh", "visibilityRefresh", "renderCombatTracker", "pauseGame",
    "combatTurnChange", "createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant",
    "deleteCombatant", "createToken", "updateToken", "deleteToken", "updateActor", "createItem", "updateItem",
    "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateScene", "updateWall",
    "createWall", "deleteWall", "createRegion", "updateRegion", "deleteRegion", "createRegionBehavior",
    "updateRegionBehavior", "deleteRegionBehavior", "updateSetting", "moveToken"]) {
    Hooks.on(hook, () => planner?.refresh());
  }
});

Hooks.once("ready", async () => {
  if (game.system.id !== "gurps") return;
  const systemFile = path => new URL(`../../../systems/gurps/module/${path}`, import.meta.url).href;
  const [movement, lengths, tokens] = await Promise.allSettled([
    import(systemFile("actor/move.js")), import(systemFile("data/common/length.js")), import(systemFile("utilities/token.js"))
  ]);
  if (movement.status === "fulfilled") currentMove = movement.value.currentMove;
  if (tokens.status === "fulfilled") tokenForActor = tokens.value.getTokenForActor;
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
