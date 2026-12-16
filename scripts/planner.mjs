import { warn, notifyError, openFeedback } from "./feedback.mjs";
import { checkpoint, claimPlan, newerProgress, online, planOwner, recover, reserve, stampTurn, turnStamp } from "./turn-sync.mjs";
import { effectRows, turnChecklist } from "./turn-checklist.mjs";
import { INJURY_MODES, captureInjury, injuryView, notifyInjury, resolveInjury } from "./injury.mjs";
import { attackDetails, optionGroups, planNavigation, planSummary, reviewGroups, turnPhase } from "./turn-display.mjs";
import { resistanceReason, resistanceRows, requestResistance, resolveResistance, notifyResistance } from "./resistance.mjs";
import { activeSpells, castingPlan, readCasting, spellCost, spellKey, shareTimer, timerShared } from "./spellcasting.mjs";
import { PlanLibrary, libraryKey, capturePlan, restorePlan, presetDefaults } from "./saved-plans.mjs";
import { installDashboard } from "./dashboard.mjs";
import { WAIT_MODES, TRIGGERS, RESPONSES, waitInputs, waitMode, currentWait, armWait, reactionModel,
  waitControls, transition, detectWait, notifyWait } from "./wait.mjs";
import { RESOURCE_MODES, ammoFor, expenditure, inventory, resourceKey, settle, totals, undoExpenditure } from "./resources.mjs";
import { defenseResult, defenseTarget, defenseView, defenseViews, notifyDefense, privateRoll, requestReason, respondDefense, sendDefense } from "./active-defense.mjs";
import { attackModifiers, attackHandoff, circumstances, performAttack } from "./attack-modifiers.mjs";
import { preparation, updatePreparation } from "./preparation.mjs";
import { GRAPPLING_CHOICES, grapplePlan, isGrappling, readGrappling } from "./grappling.mjs";
import { changeHold, grappleState } from "./grapple-state.mjs";
import { MODES, contestMode, contestRows, requestPlan, startContest, contestAction, notifyContest, pendingFeint, spendFeint } from "./contests.mjs";
import { CONDITIONS, contestResult, newRun, plannedSteps, queueModel, readQueue, skipReason, stepInputs } from "./action-queue.mjs";
import { ATTACK_OPTIONS, CONCENTRATE, RAPID_MASTERY, attackOptionEffects, attackOptionEnabled, attackOptionsReason, attackRollPreview,
  getAttacks, getFeintSkills, getHitLocations, getManeuvers, getMoveAllowance, getPostures, getSpells, isAttackManeuver, maneuverLabel, number,
  maxRapidFireShots, rangePenalty, readAttackChoices, weaponManeuverReason } from "./gurps.mjs";
import { DEFENSE_OPTIONS, damagePreview, defenseModifier, hitChance, locationDR, sheetDamage, sheetDefenses } from "./attack-comparison.mjs";
import { approach, center, distance, drawApproach, formatDistance, samePlane, sceneTargetRows, weaponRange } from "./scene.mjs";
import { Drafts, FILTERS, MODULE_ID, actingCombatant, canUsePlan } from "./state.mjs";
import { assessRoute, position, samePosition, suggestedRoute, waypointAt } from "./movement.mjs";
import { MapRoute } from "./map-route.mjs";
import { TargetHighlight } from "./target-highlight.mjs";
import { NativeTarget, releasePlannerFocus } from "./native-target.mjs";
import { GRL_ENABLED, GRL_ID, grlEnabled, lookupRuleTerms, openRulePDF, pdfReference, searchGRL } from "./rules-lookup.mjs";
import { canAdvanceTurn, advanceTurn, canSetReadiness, isReady, renderTrackerReadiness, setReadiness } from "./readiness.mjs";
import { defenseActions, maneuverActions, usesTargetPicker } from "./maneuver-actions.mjs";
import { installManeuverTracking, lostConcentration, maneuverProgress, pendingConcentration, rollConcentrationCheck, ROLL_CHECK } from "./maneuver-effects.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const PLANNER_ICON = "fa-solid fa-swords";
const PLAN_WHISPER = "planWhisper";
const PLAN_RECIPIENT = "planWhisperRecipient";
const AUTO_EXECUTE = "autoExecute";
const GRAPPLING_RULESET = "grapplingRuleset";
const RESOURCE_MODE = "resourceMode";
function resourceMode() {
  const mode = game.settings.get(MODULE_ID, RESOURCE_MODE);
  return Object.hasOwn(RESOURCE_MODES, mode) ? mode : "confirm";
}

function resourceReason(plan) {
  if (plan?.ready === "spent") return "Mark the entry ready in Resources before rolling.";
  return resourceMode() === "preview" ? "" : plan?.warning || "";
}
function currentGrapple(model) {
  if (!isGrappling(model.draft)) return null;
  return grapplePlan(model.token.actor, model.draft, game.settings.get(MODULE_ID, GRAPPLING_RULESET),
    grappleState(model, game.user.isGM).rows);
}
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const average = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const yards = new Intl.NumberFormat("en", { style: "unit", unit: "yard", unitDisplay: "long", maximumFractionDigits: 1 });
let currentMove;
let sceneYardFactor;
let tokenForActor;
let getSizeModifier;
let planner;
let dashboard;
const drafts = new Drafts();
const draftKey = (combat, combatant) => [MODULE_ID, game.world.id, game.user.id, combat.id, combatant.id].join(":");
let nativeTokenActions;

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

function viewEncounter(combat) {
  if (game.combat?.id === combat.id || !ui.combat) return;
  // The Game Aid reads game.combat for the round when applying maneuvers and rolling.
  ui.combat.viewed = combat;
  if (ui.combat.rendered) void ui.combat.render({ combat });
}

function rollIsBlind(event) {
  return event.ctrlKey || event.metaKey || (event.shiftKey && game.settings.get("gurps", "shift-click-blind"));
}

function draftAttack(model, attacks = model.attackEntries ?? getAttacks(model.token.actor)) {
  return attacks.find(entry => entry.id === model.draft.attackId)
    ?? (model.draft.attackId === null && attacks.length === 1 ? attacks[0] : null);
}

function draftMoveAllowance(model) {
  const { token, draft } = model;
  if (isGrappling(draft)) return getMoveAllowance(token.actor, draft.maneuver, currentMove);
  const effects = attackOptionEffects(token.actor, draftAttack(model), draft.maneuver, draft.attackChoices);
  return getMoveAllowance(token.actor, draft.maneuver, currentMove, !effects.reason && effects.extraStep ? "two-steps" : undefined);
}

function waitPlan(model) {
  const { draft, target, token } = model;
  if (draft.maneuver !== "wait") return null;
  const input = draft.wait;
  const attacks = getAttacks(token.actor);
  const attack = attacks.find(item => item.id === input.attackId) ?? (!input.attackId && attacks.length === 1 ? attacks[0] : null);
  const locations = getHitLocations(target?.token.actor);
  const isAttack = input.response === "attack";
  const reason = !target && (isAttack || input.trigger !== "manual") ? "Select a visible target for this Wait."
    : isAttack && input.requestDefense && !defenseTarget(model) ? "Choose a visible combatant for shared defense."
    : isAttack && !attack ? "Select the prepared attack."
    : isAttack && !locations.some(item => item.id === input.location) ? "Select a valid hit location." : "";
  const menu = (source, selected) => choices(Object.entries(source).map(([id, label]) => ({ id, label })), selected);
  const description = [TRIGGERS[input.trigger], target?.name, input.note, RESPONSES[input.response],
    isAttack && attack?.label, isAttack && input.location, isAttack && input.requestDefense && "Shared defense and damage review", isAttack && input.modifier && `modifier ${input.modifier}`].filter(Boolean).join(" · ");
  return { input, attack, reason, description, isAttack, mode: WAIT_MODES[waitMode()],
    triggers: menu(TRIGGERS, input.trigger), responses: menu(RESPONSES, input.response),
    attacks: choices(attacks, attack?.id), locations: choices(locations, input.location) };
}

function executionOptions(draft, prep) {
  if (draft.maneuver === "wait") return { offerAuto: false };
  if (plannedSteps(draft).length) return { autoAttack: false, autoGrapple: false, offerAuto: true };
  // Shared rolls always require an explicit click after maneuver confirmation.
  if (contestMode(draft)) return { autoAttack: false, autoGrapple: false, offerAuto: Boolean(draft.route) };
  // A Feint must be resolved by the table before its follow-up attack.
  const autoGrapple = isGrappling(draft);
  const autoAttack = !autoGrapple && maneuverActions(draft.maneuver)[0]?.id === "roll";
  return { autoAttack, autoGrapple, offerAuto: autoAttack || autoGrapple || Boolean(draft.route || prep?.next) };
}

function queueCandidate(model, feint = false) {
  const { draft, token, target } = model;
  if (!target) return null;
  const common = { maneuver: draft.maneuver, targetId: target.id, condition: "always", contestMode: contestMode(draft) };
  if (feint) {
    if (!common.contestMode || !["feint", "aoa_feint"].includes(draft.maneuver)) return null;
    const skill = getFeintSkills(token.actor).find(item => item.id === draft.feintSkill);
    if (!skill) return null;
    return { ...common, kind: "feint", label: skill.label, base: skill.id };
  }
  const plan = currentGrapple(model);
  if (plan) {
    if (!plan.check) return null;
    return { ...common, kind: "grapple", base: plan.check.id, label: plan.check.label,
      grappling: { ...draft.grappling, base: plan.check.id, baseLabel: plan.check.label,
        penaltyKey: plan.adjustment?.enabled ? plan.adjustment.id : "" } };
  }
  if (!maneuverActions(draft.maneuver).some(item => item.id === "roll")) return null;
  const attack = draftAttack(model);
  if (!attack || !getHitLocations(target.token.actor).some(item => item.id === draft.locationId)
    || weaponManeuverReason(draft.maneuver, attack) || attackOptionsReason(attack, draft.maneuver, draft.attackChoices)) return null;
  return { ...common, kind: "attack", base: attack.id, label: attack.label,
    locationId: draft.locationId, attackChoices: draft.attackChoices, contestMode: "", requestDefense: draft.requestDefense,
    ammo: ammoFor(draft, attack) };
}

function queueStepReason(model, step) {
  if (step.maneuver !== model.draft.maneuver) return "Maneuver changed.";
  if (!model.target) return "Target unavailable.";
  const current = queueCandidate(model, step.kind === "feint");
  if (!current || current.base !== step.base || current.label !== step.label || current.kind !== step.kind)
    return "Review the sheet entry, location and options.";
  if (step.kind === "grapple" && step.grappling.penaltyKey && !currentGrapple(model).adjustment?.enabled)
    return "The selected hold penalty has changed.";
  return "";
}

function queueView(model, run, contests, effects, route, expanded) {
  const { draft } = model;
  const steps = run?.steps ?? plannedSteps(draft);
  const done = run?.results.length ?? 0;
  const waiting = run?.defense ? defenseResult(model, run.defense) : run && contestResult(run, contests);
  const rows = steps.map((step, index) => {
    const live = queueModel(model, step);
    const grapple = step.kind === "grapple" && currentGrapple(live);
    const label = step.kind === "attack" ? step.label : `${grapple?.label ?? "Feint"} · ${step.label}`;
    const description = [label, live.target?.name ?? "Unavailable", step.kind === "attack" && step.locationId,
      step.contestMode && `${step.contestMode} contest`, step.requestDefense && "Request defense"].filter(Boolean).join(" · ");
    const result = run?.results[index];
    let reason = !result && queueStepReason(live, step);
    const options = step.attackChoices;
    const modifiers = [];
    let resources;
    if (!result && !reason && step.kind === "attack") {
      const attack = draftAttack(live);
      const location = getHitLocations(live.target.token.actor).find(item => item.id === step.locationId);
      const adjustments = attackOptionEffects(live.token.actor, attack, step.maneuver, options);
      if (!run?.defense || index !== done) {
        resources = expenditure(live, attack, adjustments);
        modifiers.push(...resources.costs.map(cost => `${cost.amount} ${cost.name}`));
        reason = resources.warning || resourceReason(resources);
      }
      if (!expanded && (!run || index !== done)) return { index, resources, result };
      const endpoint = !route?.reason && route?.endpoint;
      const measured = endpoint ? distance(live.grid, endpoint, center(live.target.token)) : live.target.distance;
      const preview = forecast(live, attack, location, step.maneuver, measured, adjustments);
      const details = attackDetails(attack, location, preview.roll, adjustments, options);
      const prep = bowPlan(live, attack);
      if (prep?.enabled) modifiers.push("Bow preparation");
      modifiers.push(details.options, options.situational && `other ${options.situational}`);
      for (const [label, amount] of preview.roll?.adjustments.planned ?? []) modifiers.push(`${label} ${amount > 0 ? "+" : ""}${amount}`);
      if (preview.roll?.adjustments.skipped.length) modifiers.push(`Already included · ${preview.roll.adjustments.skipped.join(", ")}`);
      if (preview.roll) modifiers.push(`${endpoint ? "Endpoint" : "Now"} · skill ${preview.roll.skill}`);
      else reason = preview.reason;
    } else if (!result && !reason) {
      const score = grapple ? grapple.level : requestPlan(live, null)?.score;
      if (score) modifiers.push(`Roll vs ${score}`);
      if (grapple?.modifier) modifiers.push(`modifier ${grapple.modifier}`);
    }
    return { index, number: index + 1, description, reason, result, resources, modifiers: modifiers.filter(Boolean).join(" · "),
      damage: step.kind === "attack" && result === "success",
      current: run && index === done, condition: CONDITIONS.find(item => item.id === step.condition).label,
      conditions: choices(index ? CONDITIONS : CONDITIONS.filter(item => ["always", "pause"].includes(item.id)), step.condition) };
  });
  const copies = Math.max(effects.attacks || 1, draft.maneuver === "aoa_double" ? 2 : 1);
  const canAdd = !run && expanded && Boolean(queueCandidate(model));
  const canFeint = !run && expanded && Boolean(queueCandidate(model, true));
  return { rows, done, waiting, defense: run?.defense, retry: run?.retry, active: Boolean(run), pending: run && done < steps.length,
    running: run?.running, message: run?.message, paused: run?.pause, next: rows[done],
    shared: Boolean(run && steps[done]?.contestMode && !waiting && !skipReason(run)), canAdd, canFeint,
    copies: canAdd && copies > 1 && copies <= 20 ? copies : null,
    other: draft.queue.length && !steps.length && draft.queue[0].maneuver };
}

function bowPlan(model, attack = draftAttack(model)) {
  if (isGrappling(model.draft)) return null;
  const id = model.draft.maneuver;
  if (id !== "ready" && maneuverActions(id)[0]?.id !== "roll") return null;
  return preparation(model.token.actor, model.draft, attack);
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
      warn("whisper", "Plan confirmed. No matching whisper recipients were found.");
      return;
    }

    const lines = [];
    if (draft.route) {
      const allowance = draftMoveAllowance(model);
      const route = assessRoute(token, grid, draft.route, { allowance, factor, countSpent: true, preview: true });
      if (route.reason) lines.push(`Queued move needs revision. ${route.reason}`);
      else if (route.distance == null) lines.push("Move along the queued path");
      else lines.push(`Move ${yards.format(route.distance * factor)}`);
    }
    if (plannedSteps(draft).length) {
      for (const step of plannedSteps(draft)) {
        const live = queueModel(model, step);
        lines.push([step.kind === "grapple" ? currentGrapple(live)?.label : step.kind, step.label,
          live.target?.name ?? "Unavailable", step.kind === "attack" && step.locationId, step.condition].filter(Boolean).join(" · "));
      }
    } else if (draft.maneuver === "wait") {
      lines.push(`Wait · ${TRIGGERS[draft.wait.trigger]} · ${RESPONSES[draft.wait.response]}`);
    } else if (draft.maneuver === CONCENTRATE) {
      const spell = getSpells(token.actor).find(entry => entry.id === draft.spellId);
      if (spell) lines.push(`Concentrate to cast ${spell.label}`);
    } else if (isGrappling(draft)) {
      const plan = currentGrapple(model);
      lines.push([plan.label, target?.name, plan.check?.label, plan.ruleset].filter(Boolean).join(" · "));
    } else if (target && isAttackManeuver(draft.maneuver)) {
      const attack = draftAttack(model);
      lines.push(attack ? `Attack ${target.name} with ${attack.label}` : `Attack ${target.name}`);
    } else if (target && usesTargetPicker(draft.maneuver)) {
      lines.push(`${maneuverLabel(draft.maneuver)} · ${target.name}`);
    }
    if (!lines.length) lines.push(maneuverLabel(draft.maneuver));
    const content = lines.map(line => `<p>${foundry.utils.escapeHTML(line)}</p>`).join("");
    const message = await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ token: token.document }),
      whisper: users.map(user => user.id),
      content
    });
    if (!message) throw new Error("The chat message was canceled.");
  } catch (error) {
    console.error("GURPS Combat Oracle | Plan whisper failed", error);
    warn("whisper", "Plan confirmed. Foundry could not send the plan whisper.");
  }
}

function forecast(model, attack, location, maneuver, measured, effects) {
  const { token, target, factor } = model;
  const maneuverReason = weaponManeuverReason(maneuver, attack);
  const weapon = weaponRange(attack, effects?.extendedReach);
  if (!attack) return { reason: "Choose a sheet attack." };
  if (maneuverReason) return { reason: maneuverReason };
  if (!target) return { reason: "Choose a target to check reach or range." };
  if (!location) return { reason: "Choose a hit location on this target." };
  if (effects?.reason) return { reason: effects.reason };
  if (measured == null || factor === null || !samePlane(token, target.token)) {
    return { reason: "Reach or range is unavailable for this scene position." };
  }
  if (!weapon) return { reason: "The sheet needs a numeric reach or range for this attack." };
  const yards = measured * factor;
  if (!weapon.contains(yards)) return { reason: attack.kind === "melee" ? "Outside melee reach" : "Outside weapon range" };
  const modifier = attack.kind === "melee" ? 0 : rangePenalty(yards);
  const inputs = { ...effects?.circumstances };
  // Range is already priced by the sheet or handoff. Only send the change in band.
  if (attack.kind === "ranged" && inputs.speed) {
    const combined = rangePenalty(yards + inputs.speed);
    if (combined == null || modifier == null) return { reason: "Range strategy has no band for this speed and distance." };
    inputs.speed = combined - modifier;
  }
  const settings = game.settings.get("gurps", "use-tagged-modifiers");
  const defender = target.token.actor;
  const visible = game.user.isGM || defender?.testUserPermission?.(game.user, "OBSERVER");
  const adjustments = attackModifiers({
    actor: token.actor, target: visible ? defender : null, attack, maneuver, settings, inputs,
    localize: key => game.i18n?.localize?.(key) ?? key,
    bucket: GURPS.ModifierBucket?.modifierStack?.modifierList, situational: effects?.situational,
    size: visible && settings?.autoAdd && attack.kind === "melee" ? getSizeModifier?.(token, target.token) : null
  });
  const roll = attackRollPreview(attack, location, maneuver, modifier, effects, adjustments);
  if (!roll && effects?.minimumSkill && attackRollPreview(attack, location, maneuver, modifier, { ...effects, minimumSkill: null }, adjustments)) {
    return { reason: "Deceptive Attack and Prediction Shot require effective skill 10 after modifiers." };
  }
  if (!roll) return { reason: "The sheet needs a skill, hit location penalty, and applicable attack modifiers." };
  roll.unseenTarget = settings?.autoAdd && !visible;
  roll.ranged = attack.kind === "ranged";
  roll.handoff = attackHandoff(roll, location, effects);
  return { roll };
}

function planOption(maneuver, model, attack, location, activeManeuver, moved, effects) {
  const { token, target, draft, grid, units, factor } = model;
  const move = effects?.extraStep && !effects.reason ? "two-steps" : maneuver.move;
  const allowance = maneuver.unavailable ? null : getMoveAllowance(token.actor, maneuver.id, currentMove, move);
  const attackPlan = isAttackManeuver(maneuver.id);
  const countSpent = maneuver.id === activeManeuver;
  const queued = draft.route ? assessRoute(token, grid, draft.route, { allowance, factor, countSpent, preview: true }) : null;
  const canForecastEndpoint = queued && !queued.reason && attackPlan && target;
  const route = !queued && !moved && target && factor !== null && allowance > 0 && attackPlan
    ? approach({ grid, token, target: target.token, allowance, weapon: weaponRange(attack, effects?.reason ? 0 : effects?.extendedReach),
      toYards: value => value * factor }) : null;
  const measured = canForecastEndpoint ? distance(grid, queued.endpoint, center(target.token))
    : (route?.remaining ?? target?.distance);
  const { roll, reason } = forecast(model, attack, location, maneuver.id, measured, effects);
  return {
    ...maneuver, roll, allowance, route, queued, canForecastEndpoint, countSpent, measured, reason,
    probability: roll ? percent.format(roll.chance) : null,
    movement: allowance === null ? "Move unavailable" : allowance === 0 ? "No movement"
      : `${move === "step" || move === "two-steps" ? "Step" : "Move"} up to ${formatDistance(allowance)}`,
    summary: roll ? `Skill ${roll.skill} · ${percent.format(roll.chance)} roll success` : reason,
    routeDistance: route ? formatDistance(route.moved, units) : null,
    routeRemaining: route ? formatDistance(route.remaining, units) : null,
    queuedCost: queued?.cost == null ? null : formatDistance(queued.cost, units),
    queuedBudget: queued?.remaining == null ? null : formatDistance(queued.remaining),
    queuedRange: canForecastEndpoint ? formatDistance(measured, units) : null
  };
}

function damageAdjustments(damage, maneuver, effects) {
  const perDie = damage.profile ? Math.max(2, damage.profile.count) : 0;
  const mightyBonus = effects.mighty ? perDie : 0;
  const strongBonus = maneuver === "aoa_strong" ? perDie : 0;
  const committedBonus = effects.committedStrong && damage.profile ? 1 : 0;
  const damagePenalty = effects.defensive || effects.lungeSwing ? perDie : 0;
  return { mightyBonus, strongBonus, committedBonus, damagePenalty,
    bonus: mightyBonus + strongBonus + committedBonus - damagePenalty };
}

function captureDamage(model, attack, effects) {
  if (!attack.damage?.trim?.()) return null;
  const { draft, target, token } = model;
  const damage = sheetDamage(attack, token.actor);
  const { bonus } = damageAdjustments(damage, draft.maneuver, effects);
  const range = weaponRange(attack);
  const half = range?.halfDamage != null && target.distance != null && model.factor != null
    && samePlane(token, target.token) && target.distance * model.factor >= range.halfDamage;
  return { id: foundry.utils.randomID(), turn: model.turn, source: token.actor, recipient: target.token.actor,
    step: { kind: "attack", base: attack.id, label: attack.label, maneuver: draft.maneuver,
      targetId: target.id, locationId: draft.locationId, attackChoices: draft.attackChoices },
    formula: attack.damage, bonus, half, manual: !damage.profile };
}

function comparisonCard(model, { title, attack, location, maneuver, choices, effects, projection, defender, damage, defense, term }) {
  const { token, target, units, factor } = model;
  const { measured, canForecastEndpoint, route } = projection;
  const { roll, reason } = projection.unavailable ? { reason: "This maneuver is unavailable in this world." }
    : forecast(model, attack, location, maneuver, measured, effects);
  const armor = locationDR(defender, location?.id, damage.type);
  const weapon = weaponRange(attack);
  const rangeKnown = measured != null && factor !== null && target && samePlane(token, target.token);
  const halfDamage = weapon?.halfDamage != null && rangeKnown && measured * factor >= weapon.halfDamage;
  const dr = attack?.kind === "melee" || (weapon && rangeKnown) ? armor?.value ?? null : null;
  const { mightyBonus, strongBonus, committedBonus, damagePenalty, bonus } = damageAdjustments(damage, maneuver, effects);
  const profile = bonus ? { ...damage.profile, flat: damage.profile.flat + bonus } : damage.profile;
  const outcome = profile && !effects.reason && !projection.unavailable && !weaponManeuverReason(maneuver, attack) ? damagePreview(profile, {
    dr, halfDamage, woundingMultiplier: damage.woundingMultiplier
  }) : null;
  const rangeLabel = canForecastEndpoint ? "Queued endpoint" : route ? "Suggested approach" : "Current position";
  const volleyDefense = Boolean(roll && effects.shots && Number.isFinite(defense.score));
  const lands = roll && !volleyDefense ? hitChance(roll, defense.score, defense.id) : null;
  const options = ATTACK_OPTIONS.filter(entry => choices.options.includes(entry.id))
    .map(entry => term(entry.label, "option", entry.reference));
  return {
    title, weapon: attack && term(attack.label, "term", attack.originalName, attack.name),
    location: location && term(location.id, "term"), options,
    breakdown: roll && attackDetails(attack, location, roll, effects, choices).breakdown,
    maneuver: term(maneuverLabel(maneuver), "maneuver"), damage: attack?.damage,
    mightyBonus: outcome && mightyBonus, strongBonus: outcome && (strongBonus || committedBonus), damagePenalty: outcome && damagePenalty,
    attacks: !effects.reason && effects.rapid && effects.attacks, dual: !effects.reason && effects.dual, rapidPenalty: effects.rapidPenalty,
    shots: !effects.reason && effects.shots, volleyBonus: effects.volleyBonus, volleyDefense,
    mastery: effects.mastery !== "uncertain" ? effects.mastery : null,
    fpCost: !effects.reason && effects.fpCost ? effects.fpCost : null,
    position: measured == null ? null : `${rangeLabel} · ${formatDistance(measured, units)}`,
    armor: armor?.label ?? "Unknown",
    effectiveDR: outcome?.effectiveDR != null && outcome.effectiveDR !== armor.value ? String(outcome.effectiveDR) : null,
    halfDamage, reason: !attack && title === "Pinned" ? "Pinned sheet attack unavailable." : reason,
    skill: roll?.skill, attackChance: roll ? percent.format(roll.chance) : null,
    hitChance: lands === null ? null : percent.format(lands),
    defense: defense.score === undefined ? "Unknown defense" : defense.score === null ? "No active defense"
      : roll ? `${defense.label} ${defense.score + defenseModifier(roll, defense.id)}` : null,
    averageDamage: outcome ? average.format(outcome.averageDamage) : null,
    averagePenetration: outcome?.averagePenetration == null ? null : average.format(outcome.averagePenetration),
    averageInjury: outcome?.averageInjury == null ? null : `${average.format(outcome.averageInjury)} ${damage.injuryUnit}`,
    woundingMultiplier: outcome?.averageInjury == null ? null : String(damage.woundingMultiplier)
  };
}

class TurnPlanner extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: MODULE_ID,
    classes: ["gco-window"],
    window: { title: "GURPS Combat Oracle", icon: PLANNER_ICON, resizable: true },
    position: { width: 448, height: "auto" },
    actions: {
      feedback(_event, button) { openFeedback(button.ownerDocument, { advanced: this.#advanced, ...this.#feedbackContext }); },
      fold: TurnPlanner.#fold,
      toggleView: TurnPlanner.#toggleView,
      moreOptions: TurnPlanner.#moreOptions,
      savedPlan: TurnPlanner.#savedPlan,
      injury: TurnPlanner.#guard(TurnPlanner.#injury),
      jump: TurnPlanner.#jump,
      suggest: TurnPlanner.#queueSuggestion,
      prepRoll: TurnPlanner.#guard(TurnPlanner.#rollPreparation),
      prepOverride: TurnPlanner.#overridePreparation,
      grappleRoll: TurnPlanner.#guard(TurnPlanner.#grappleRoll),
      contest: TurnPlanner.#guard(TurnPlanner.#contest),
      defend: TurnPlanner.#guard(TurnPlanner.#defend),
      queueEdit: TurnPlanner.#queueEdit,
      queueRun: TurnPlanner.#guard(TurnPlanner.#queueRun),
      undoResources: TurnPlanner.#guard(TurnPlanner.#undoResources),
      activeSpell: TurnPlanner.#guard(TurnPlanner.#activeSpell),
      resistance: TurnPlanner.#guard(TurnPlanner.#resistance),
      waitAction: TurnPlanner.#guard(TurnPlanner.#waitAction),
      hold: TurnPlanner.#guard(TurnPlanner.#hold),
      planHold: TurnPlanner.#planHold,
      toggleReadiness: TurnPlanner.#toggleReadiness,
      toggleSpells: TurnPlanner.#toggleSpells,
      toggleComparison: TurnPlanner.#toggleComparison,
      showRule: TurnPlanner.#showRule,
      toggleRulesLookup: TurnPlanner.#toggleRulesLookup,
      searchRules: TurnPlanner.#searchRules,
      openRulePDF: TurnPlanner.#openRulePDF,
      picker: TurnPlanner.#togglePicker,
      filter: TurnPlanner.#setFilter,
      target: TurnPlanner.#setTarget,
      pinAttack: TurnPlanner.#pinAttack,
      clearPin: TurnPlanner.#clearPin,
      use: TurnPlanner.#requestConfirmation,
      cancel: TurnPlanner.#cancelConfirmation,
      confirm: TurnPlanner.#guard(TurnPlanner.#confirm),
      plot: TurnPlanner.#togglePlot,
      undo: TurnPlanner.#undoWaypoint,
      clear: TurnPlanner.#clearRoute,
      move: TurnPlanner.#guard(TurnPlanner.#playMove),
      restore: TurnPlanner.#guard(TurnPlanner.#restore),
      roll: TurnPlanner.#guard(TurnPlanner.#rollWeapon),
      damage: TurnPlanner.#guard(TurnPlanner.#rollWeapon),
      resolveDamage: TurnPlanner.#guard(TurnPlanner.#resolveDamage),
      maneuverAction: TurnPlanner.#guard(TurnPlanner.#runManeuverAction),
      concentrationCheck: TurnPlanner.#guard(TurnPlanner.#concentrationCheck),
      endTurn: TurnPlanner.#guard(TurnPlanner.#endTurn),
      turnReview: TurnPlanner.#turnReview
    }
  };

  static PARTS = {
    body: { template: `modules/${MODULE_ID}/templates/planner.hbs`, scrollable: [".gco-body", ".gco-targets"] }
  };

  #drafts = drafts;
  #library = new PlanLibrary();
  #savedPanel = null;
  #advanced = false;
  #expandedPlan = null;
  #reviewTurn = null;
  #turnOverrides = new Map();
  #checklistOpen = null;
  #displayedTurn = null;
  #helpOpen = false;
  #focusSection = null;
  #reviewGroup = null;
  #panelKey = [MODULE_ID, game.world.id, game.user.id, "panels"].join(":");
  #panels = this.#readPanels();

  #readPanels() {
    const defaults = { options: true, resources: true, queue: true, compare: false, spell: true };
    try {
      const saved = JSON.parse(globalThis.localStorage?.getItem(this.#panelKey) || "null");
      for (const key of Object.keys(defaults)) if (typeof saved?.[key] === "boolean") defaults[key] = saved[key];
    } catch { /* Keep defaults if browser storage is unavailable. */ }
    return defaults;
  }

  #setPanel(id, open) {
    if (!Object.hasOwn(this.#panels, id) || this.#panels[id] === open) return;
    this.#panels[id] = open;
    try { globalThis.localStorage?.setItem(this.#panelKey, JSON.stringify(this.#panels)); }
    catch { /* Keep this planner's preferences in memory. */ }
  }

  static #fold(_event, button) {
    const id = button.dataset.id;
    this.#setPanel(id, !this.#panels[id]);
    void this.render();
  }
  #ruleTopic = null;
  #focusRules = false;
  #pickerKey = null;
  #lastControlledId = null;
  #feedbackContext;
  #renderedKey = null;
  #savingHold = false;
  #confirmation = null;
  #automatic = true;
  #applied = new Map();
  #runs = new Map();
  #loaded = new Map();
  #reserving = false;
  #connection = 0;
  #operationCurrent = null;

  connectionChanged() {
    this.#connection++;
    this.#confirmation = null;
    for (const run of this.#runs.values()) if (run.running) run.pause = true;
    this.#stopPlot();
    this.refresh();
  }

  #checkpoint(model, interrupted = false) {
    const { key } = model;
    if (key) checkpoint(model, this.#applied.get(key), this.#runs.get(key), this.#hits.get(key),
      this.#movement.get(key), interrupted);
  }

  static #guard(action) {
    return async function(event, button) {
      if (button?.dataset?.operation === "pause") return action.call(this, event, button);
      const model = this.#selection();
      const rendered = button?.closest?.("[data-gco-turn]")?.dataset?.gcoTurn;
      if (!model.key || this.#busy || this.#reserving || model.key !== this.#renderedKey
        || (rendered && rendered !== model.turn)) return;
      const connection = this.#connection;
      this.#reserving = true;
      try {
        return await reserve(model, () => {
          const live = this.#selection();
          return connection === this.#connection && live.turn === model.turn && live.token === model.token
            && live.target?.token === model.target?.token;
        }, async valid => {
          if (newerProgress(model, this.#applied.get(model.key))) {
            warn("guard", "Another tab updated this plan. Reload before continuing.");
            return;
          }
          this.#operationCurrent = valid;
          try {
            this.#checkpoint(model, true);
            return await action.call(this, event, button);
          } finally {
            const interrupted = !this.#operationCurrent();
            this.#operationCurrent = null;
            this.#checkpoint(model, interrupted);
            if (interrupted) this.refresh();
          }
        }, () => connection === this.#connection);
      } finally {
        this.#reserving = false;
      }
    };
  }
  #hits = new Map();
  #comparisons = new Map();

  #compareRoll(model, label, forecast, result, event) {
    if (!result || result.isBlind || privateRoll(event) || !Number.isFinite(forecast)) return;
    const actual = result.finaltarget ?? result.finalTarget ?? (Number.isSafeInteger(result.rtotal)
      && Number.isSafeInteger(result.margin) ? result.rtotal + result.margin : null);
    if (!Number.isSafeInteger(actual)) return;
    const previous = this.#comparisons.get(model.key);
    const rows = previous?.turn === model.turn ? previous.rows : [];
    rows.push({ number: rows.length + 1, label, forecast, actual, changed: actual !== forecast });
    this.#comparisons.set(model.key, { turn: model.turn, rows });
  }
  #defenseEdits = new Map();
  #receipts = new Map();
  #finishedTurn = new Map();
  #movement = new Map();
  #busy = null;
  #readinessPending = new Set();
  #refreshPending = false;
  #sceneTimer = null;

  refreshScene() {
    if (!this.rendered || this.#refreshPending || this.#sceneTimer !== null) return;
    this.#sceneTimer = setTimeout(() => {
      this.#sceneTimer = null;
      this.refresh();
    }, 75);
  }
  #plotKey = null;
  #plotMoveHook = null;
  #dragPreview = null;
  #queuedOnMap = null;
  #map = new MapRoute();
  #targetHighlight = new TargetHighlight();
  #nativeTarget = new NativeTarget();
  #boardFocus;

  #editableTarget() {
    if (!this.rendered || this.#busy || this.#confirmation || this.#plotKey) return;
    const model = this.#selection();
    if (model.key && model.key === this.#renderedKey && !this.#runs.get(model.key)?.running) return model;
  }

  targetChanged(user, token, targeted) {
    this.#nativeTarget.changed(user, game.user, token, targeted,
      () => this.#editableTarget(), id => this.#chooseTarget(id));
  }

  showCombatant(token, section) {
    this.#lastControlledId = token.id;
    this.#focusSection = section;
    return this.render({ force: true, focus: true });
  }

  refresh(token, controlled) {
    if (controlled) this.#lastControlledId = token.id;
    if (!this.rendered || this.#refreshPending) return;
    clearTimeout(this.#sceneTimer);
    this.#sceneTimer = null;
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
    if (!online()) return { emptyMessage: "Disconnected. Reconnect to review the current turn." };
    if (this.#operationCurrent && !this.#operationCurrent()) return { emptyMessage: "Action interrupted. Check the current turn and balances." };
    const combat = game.combats?.active;
    if (!globalThis.canvas?.ready || !combat) return { emptyMessage: "Open a scene with an active combat encounter." };
    const entries = [];
    for (const combatant of combat.combatants.contents) {
      const token = combatant.token?.object;
      if (!token?.isOwner || !token.actor?.isOwner || token.document.parent !== canvas.scene) continue;
      entries.push({ combatant, token });
    }
    const selection = actingCombatant(entries, this.#lastControlledId);
    if (!selection) return { emptyMessage: entries.length
      ? "Select a combat token you control." : "Add a token you control to this encounter." };
    const { combatant, token } = selection;
    const key = draftKey(combat, combatant);
    const draft = this.#drafts.get(key);
    const turn = turnStamp(combat, key);
    const grid = canvas.grid;
    const { units, factor } = sceneMeasure();
    const pickSpellTarget = draft.maneuver === CONCENTRATE;
    const pickerKey = pickSpellTarget ? `${key}:spell` : key;
    const targetId = pickSpellTarget ? draft.spellTargetId : draft.targetId;
    const targets = sceneTargetRows(canvas.tokens.placeables, token, grid, units, game.user.isGM, dispositionFilters(),
      { includeSelf: pickSpellTarget, list: this.#pickerKey === pickerKey, targetId });
    const target = targets.find(candidate => candidate.id === targetId);
    const model = { combat, combatant, token, key, draft, turn, grid, units, factor, targets, target, pickerKey, pickSpellTarget };
    if (combat.started && this.#loaded.get(key) !== turn) {
      this.#loaded.set(key, turn);
      const saved = recover(model, !this.#onTurn(model));
      if (saved) {
        if (this.#onTurn(model)) this.#applied.set(key, saved.applied);
        if (saved.run) this.#runs.set(key, saved.run);
        if (saved.hit) this.#hits.set(key, saved.hit);
        if (saved.movement) this.#movement.set(key, saved.movement);
        if (saved.interrupted) warn("selection", "Action interrupted. Check chat and resources before retrying.");
      }
    }
    const owner = planOwner(combat, combatant);
    const applied = this.#applied.get(key);
    if (applied?.turn === turn && applied.ownerId && applied.ownerId !== owner?.id) {
      for (const store of [this.#applied, this.#runs, this.#hits, this.#movement, this.#receipts]) store.delete(key);
      this.#confirmation = null;
    }
    model.foreignPlan = Boolean(owner && owner.id !== applied?.ownerId);
    return model;
  }

  #available(model) {
    return model.key && !model.foreignPlan && !this.#busy && this.#applied.get(model.key)?.turn !== model.turn
      && !waitPlan(model)?.reason && !currentWait(model.combat, model.combatant)
      && canUsePlan(model.combat, model.combatant, model.token, getManeuvers().some(entry => entry.id === model.draft.maneuver));
  }

  #onTurn(model) {
    return model.combat.started && model.combat.combatant?.id === model.combatant.id;
  }

  #confirmedManeuver(model) {
    const applied = this.#applied.get(model.key);
    return !model.foreignPlan && applied?.turn === model.turn && this.#onTurn(model) ? applied.maneuver : null;
  }

  #canAct(model) {
    return model.key && model.combat.active && !this.#busy && this.#onTurn(model)
      && (!game.paused || game.user.isGM);
  }

  #canEndTurn(model) {
    return !model.foreignPlan && this.#canAct(model) && !this.#readinessPending.has(model.key) && canAdvanceTurn(model.combat, game.user);
  }

  #canRollDefense(model) {
    return model.key && model.combat.active && model.combat.started && !this.#busy && (!game.paused || game.user.isGM);
  }

  #executionBlock(model) {
    if (this.#busy) return this.#busy;
    if (!model.key || !model.combat.active || !this.#onTurn(model)) return "Wait for your turn.";
    if (game.paused && !game.user.isGM) return "Resume the game to act.";
    const active = this.#confirmedManeuver(model);
    if (!active) return "Confirm the maneuver on your turn.";
    if (active !== model.draft.maneuver) return "The draft no longer matches the confirmed maneuver.";
    if (model.token.actor.system.conditions.maneuver !== active) return "Restore the confirmed maneuver to continue.";
    return "";
  }

  #canExecute(model) {
    return !this.#executionBlock(model);
  }

  #stopPlot() {
    this.#plotKey = null;
    if (this.#plotMoveHook !== null) Hooks.off("preMoveToken", this.#plotMoveHook);
    this.#plotMoveHook = null;
    this.#dragPreview = null;
    this.#map.stopEditing();
  }

  clearCanvas() {
    clearTimeout(this.#sceneTimer);
    this.#sceneTimer = null;
    this.#nativeTarget.reset();
    this.#boardFocus?.abort();
    this.#stopPlot();
    this.#queuedOnMap = null;
    this.#map.clear();
    this.#targetHighlight.clear();
  }

  #update(patch, { keepConfirmation = false } = {}) {
    const model = this.#selection();
    const { key } = model;
    if (!key || key !== this.#renderedKey || this.#busy) return;
    if (patch.maneuver && this.#confirmedManeuver(model)) return;
    if (patch.maneuver && patch.maneuver !== model.draft.maneuver) this.#stopPlot();
    this.#drafts.update(key, patch);
    if (!keepConfirmation) this.#confirmation = null;
    void this.render();
  }

  #planMenu(model) {
    const data = this.#library.read(libraryKey(model));
    const panel = this.#savedPanel?.turn === model.turn ? this.#savedPanel : null;
    const describe = item => [maneuverLabel(item.plan.maneuver), item.plan.attack?.label || item.plan.spell?.label,
      item.plan.queue?.length && `${item.plan.queue.length} steps`].filter(Boolean).join(" · ");
    const items = panel?.open && data.items.map(item => ({ id: item.id, name: item.name, summary: describe(item) }));
    const menu = { items, count: data.items.length, repeat: data.last && describe(data.last), temporary: data.temporary, ...panel };
    if (panel?.missing) {
      const targets = this.#presetTargets(model, panel.maneuver);
      menu.missing = panel.missing.map(slot => ({ ...slot, choices: targets.map(row => ({
        id: row.id, name: row.name, distance: row.distanceText, selected: panel.replacements[slot.index] === row.id
      })) }));
    }
    return menu;
  }

  #presetTargets(model, maneuver) {
    const includeSelf = maneuver === CONCENTRATE;
    return includeSelf === model.pickSpellTarget ? model.targets :
      sceneTargetRows(canvas.tokens.placeables, model.token, model.grid, model.units, game.user.isGM, dispositionFilters(), { includeSelf });
  }

  #snapshot(model, options) {
    const attack = draftAttack(model);
    const spell = model.pickSpellTarget && getSpells(model.token.actor).find(item => item.id === model.draft.spellId);
    return capturePlan(model, { attack, prep: bowPlan(model, attack), spell, grapple: currentGrapple(model), wait: waitPlan(model) }, options);
  }

  #rememberPlan(model) {
    try {
      const key = libraryKey(model);
      const data = this.#library.read(key);
      const plan = this.#snapshot(model, { ...presetDefaults, modifiers: true, path: true });
      this.#library.write(key, { ...data, last: { id: "last", name: "Last turn", plan } });
    } catch (error) {
      console.warn("GURPS Combat Oracle | Could not remember plan", error);
    }
  }

  static #savedPlan(_event, button) {
    const model = this.#selection();
    const { operation, id, turn } = button.dataset;
    if (!model.key || model.key !== this.#renderedKey || turn !== model.turn || this.#busy || this.#confirmation
      || this.#confirmedManeuver(model) || this.#plotKey || this.#reviewTurn === turn) return;
    const key = libraryKey(model);
    const data = this.#library.read(key);
    const panel = this.#savedPanel?.turn === turn ? this.#savedPanel : null;
    const item = id === "last" ? data.last : data.items.find(row => row.id === id);
    const fresh = () => ({ turn, open: true, name: "", options: { ...presetDefaults } });
    const show = state => {
      this.#savedPanel = state;
      if (state?.open) this.#focusSection = "favorites";
      void this.render();
    };
    if (operation === "toggle") return show(panel?.open ? null : fresh());
    if (operation === "cancel") return show(fresh());
    if (operation === "load") {
      if (!item) return warn("savedPlan", "This plan is no longer available.");
      const targets = this.#presetTargets(model, item.plan.maneuver);
      const replacements = panel?.pending === id ? panel.replacements : {};
      const result = restorePlan({ ...model, targets }, item.plan, replacements);
      if (result.error) return warn("savedPlan", result.error);
      if (result.missing) return show({ ...fresh(), missing: result.missing, replacements,
        pending: id, pendingName: item.name, maneuver: item.plan.maneuver });
      const { patch } = result;
      if (patch.route) {
        const live = { ...model, draft: { ...model.draft, ...patch } };
        const route = assessRoute(model.token.document, model.grid, patch.route,
          { allowance: draftMoveAllowance(live), factor: model.factor, countSpent: false, preview: true });
        if (route.reason) patch.route = null;
      }
      if (item.plan.route && !patch.route) warn("savedPlan", "Saved path no longer fits. Plot a new path if needed.");
      this.#savedPanel = null;
      this.#expandedPlan = null;
      this.#pickerKey = null;
      this.#nativeTarget.reset();
      this.#setPanel("spell", true);
      this.#focusSection = "plan";
      return this.#update(patch);
    }
    if (!panel?.open || panel.missing) return;
    if (operation !== "save" && (!this.#advanced || !item || id === "last")) return;
    if (operation === "manage") return show({ ...fresh(), edit: id, name: item.name, options: { ...presetDefaults, ...item.plan.options } });
    if (operation !== "save" && panel.edit !== id) return;
    if (operation === "delete") return show({ ...panel, deleting: true, name: item.name });
    const name = panel.name.trim().slice(0, 60);
    const exists = (value, except) => data.items.some(row => row.id !== except && row.name.toLowerCase() === value.toLowerCase());
    if (operation === "remove" && panel.deleting) data.items = data.items.filter(row => row.id !== id);
    else if (operation === "duplicate") {
      let copy;
      for (let n = 1; !copy || exists(copy); n++) copy = item.name.slice(0, 48) + (n === 1 ? " copy" : " copy " + n);
      data.items.push({ ...item, id: foundry.utils.randomID(), name: copy });
    } else if (["save", "rename", "replace"].includes(operation)) {
      if (!name || exists(name, operation === "save" ? null : id)) return warn("savedPlan", "Choose a unique favorite name.");
      if (operation === "rename") item.name = name;
      else {
        const plan = this.#snapshot(model, this.#advanced ? panel.options : presetDefaults);
        if (operation === "save") data.items.push({ id: foundry.utils.randomID(), name, plan });
        else Object.assign(item, { name, plan });
      }
    } else return;
    this.#library.write(key, data);
    show(fresh());
  }

  #markRolled({ key, turn }, action = "roll") {
    const applied = this.#applied.get(key);
    if (applied?.turn === turn) applied.rolled.add(action);
  }

  #turnFacts(model) {
    const { key, token, combat, draft, turn } = model;
    const confirmed = Boolean(this.#confirmedManeuver(model));
    const run = this.#runs.get(key);
    const applied = this.#applied.get(key);
    const grapple = currentGrapple(model);
    const spells = model.pickSpellTarget ? getSpells(token.actor) : [];
    const spell = spells.find(item => item.id === draft.spellId);
    const attackEntries = getAttacks(token.actor);
    const attack = grapple ? null : draftAttack(model, attackEntries);
    const actions = grapple ? [{ id: "roll", label: grapple.label }] : maneuverActions(draft.maneuver);
    const defenses = defenseViews(model, this.#defenseEdits);
    for (const [id, entry] of this.#defenseEdits) {
      if (entry.key === key && !defenses.some(row => row.id === id)) this.#defenseEdits.delete(id);
    }
    const defenseRequest = defenses.find(row => !row.incoming) ?? defenses.find(row => row.pending) ?? defenses[0] ?? null;
    const outstanding = confirmed ? actions.filter(item => ["roll", "feint"].includes(item.id) && !applied.rolled.has(item.id)) : [];
    return {
      confirmed, outstanding, grapple, run: confirmed && run?.turn === turn ? run : null,
      damage: ((confirmed && applied?.guided) || this.#hits.get(key)?.reaction) && this.#damageReview(model),
      moved: this.#movement.get(key)?.turn === turn, prep: bowPlan(model, attack),
      rolled: confirmed && applied.rolled.has("roll"), spells, spell, attackEntries, attack,
      casting: spell && castingPlan(model, spell, confirmed),
      ongoing: activeSpells(model), holds: grappleState(model, game.user.isGM),
      contests: contestRows(model), resistances: resistanceRows(model), defenses, defenseRequest,
      progress: maneuverProgress(combat, token, token.actor.system.conditions?.maneuver),
      concentrationId: pendingConcentration(combat, token)?.id,
      injury: injuryView(model, this.#advanced), effects: this.#onTurn(model) ? effectRows(token.actor, combat) : []
    };
  }

  #checklist(model, facts = this.#turnFacts(model)) {
    const saved = this.#turnOverrides.get(model.key);
    const list = turnChecklist(model, facts, saved?.turn === model.turn ? saved.handled : undefined);
    if (list) {
      list.open = this.#checklistOpen === model.turn;
      list.ending = this.#reviewTurn === model.turn && list.pending.length > 0;
    }
    return list;
  }

  #rememberPosition(turn) {
    if (this.#displayedTurn !== turn || !this.rendered) return;
    const body = this.element?.querySelector?.(".gco-body");
    if (!body?.querySelectorAll) return;
    const top = body.getBoundingClientRect().top;
    const anchor = body.scrollTop > 0 && [...body.querySelectorAll("[data-section]")].find(node =>
      node.getBoundingClientRect().bottom > top);
    const open = [...body.querySelectorAll("details[open][data-disclosure]")].map(node => node.dataset.disclosure);
    return { open, scroll: body.scrollTop, section: anchor?.dataset?.section,
      offset: anchor ? anchor.getBoundingClientRect().top - top : 0 };
  }

  #restorePosition(part, position) {
    if (!position) return;
    const body = part.querySelector(".gco-body");
    if (!body) return;
    for (const node of body.querySelectorAll("details[data-disclosure]")) {
      node.open = position.open.includes(node.dataset.disclosure);
    }
    if (this.#focusSection) return;
    const anchor = position.section && body.querySelector('[data-section="' + position.section + '"]');
    if (anchor) body.scrollTop += anchor.getBoundingClientRect().top - body.getBoundingClientRect().top - position.offset;
    else body.scrollTop = position.scroll;
  }

  async _prepareContext() {
    this.#feedbackContext = null;
    const model = this.#selection();
    if (!model.key) {
      this.#confirmation = null;
      return { emptyMessage: model.emptyMessage };
    }
    const { combat, combatant, token, key, draft, turn, target, targets, grid, pickerKey, pickSpellTarget } = model;
    const panels = this.#advanced ? { ...this.#panels } : { resources: true, queue: true };
    const currentManeuver = token.actor.system?.conditions?.maneuver;
    const grlActive = grlEnabled();
    const ruleTerms = new Map();
    const term = (label, kind, ...aliases) => {
      const display = { label };
      if (grlActive && label) {
        const names = kind === "maneuver" ? [label, label.replace(/\s+\([^)]+\)$/, "")] : [...aliases.filter(Boolean), label];
        ruleTerms.set(display, { names: [...new Set(names)], kind });
      }
      return display;
    };
    const maneuvers = getManeuvers();
    const maneuver = maneuvers.find(entry => entry.id === draft.maneuver)
      ?? { id: draft.maneuver, label: maneuverLabel(draft.maneuver), unavailable: true };
    const facts = this.#turnFacts(model);
    const { grapple, contests, defenseRequest, run, moved, confirmed, prep, injury } = facts;
    const checklist = this.#checklist(model, facts);
    const attackPlan = !grapple && isAttackManeuver(maneuver.id);
    const targetPlan = usesTargetPicker(maneuver.id);
    const { attackEntries, attack, spells, spell } = facts;
    const attackChoices = draft.attackChoices;
    const effects = grapple ? {} : attackOptionEffects(token.actor, attack, draft.maneuver, attackChoices);
    const locations = getHitLocations(target?.token.actor);
    const location = locations.find(entry => entry.id === draft.locationId);
    const onTurn = this.#onTurn(model);
    const activeManeuver = this.#confirmedManeuver(model);
    const waiting = waitControls(model);
    const preparationWait = !activeManeuver && waitPlan(model);
    if (waiting) {
      const live = reactionModel(model, waiting);
      waiting.isAttack = waiting.response === "attack";
      waiting.sheet = waiting.response === "ready";
      waiting.available = !this.#busy && !game.paused;
      if (waiting.isAttack) {
        waiting.reason = this.#reactionReason(model, live);
        if (live) {
          const saved = draft.armedWait;
          waiting.shared = saved.requestDefense;
          waiting.details = [saved.label, saved.location, saved.modifier && `modifier ${saved.modifier}`].filter(Boolean).join(" · ");
          if (!waiting.reason) waiting.skill = this.#weaponCheck(live, false, live.target.distance).roll.skill;
        }
      }
    }
    const maneuverEditing = !this.#busy && !confirmed;
    const movement = this.#movement.get(key);
    const options = choices(maneuvers, draft.maneuver);
    if (maneuver.unavailable) options.push({ ...maneuver, selected: true });
    const selected = planOption(maneuver, model, attack, location, activeManeuver, moved, effects);
    // Only share sheet data within this render. Execution always reads a fresh selection.
    const queue = queueView({ ...model, attackEntries }, run, contests, effects, selected.queued,
      panels.queue || this.#confirmation === turn);
    const guided = confirmed ? this.#applied.get(key)?.guided : game.settings.get(MODULE_ID, "guidedDamage") === true;
    const review = facts.damage;
    const damageReview = review && { reaction: review.hit.reaction, defense: review.hit.defense, id: review.hit.id, label: review.hit.step.label,
      location: review.hit.step.locationId, target: review.live.target?.name ?? "Unavailable",
      formula: review.hit.formula, bonus: review.hit.bonus > 0 ? `+${review.hit.bonus}` : review.hit.bonus,
      half: review.hit.half, manual: review.hit.manual, reason: review.reason, shared: Boolean(review.hit.defense),
      number: review.hit.index == null ? null : review.hit.index + 1 };
    if (guided) for (const row of queue.rows) row.damage = false;
    const canUse = this.#available(model);
    if (!canUse || this.#confirmation !== turn) this.#confirmation = null;
    const block = this.#executionBlock(model);
    const canExecute = !block;
    const actual = selected.measured === target?.distance ? selected
      : forecast(model, attack, location, draft.maneuver, target?.distance, effects);
    const costs = attackPlan && attack ? expenditure(model, attack, effects) : null;
    const planned = queue.rows.length && (!queue.active || queue.pending)
      ? queue.rows.map(row => row.resources).filter(Boolean) : costs ? [costs] : [];
    const projected = totals(planned);
    const receipt = this.#receipts.get(key);
    const mode = resourceMode();
    const resourceEntry = queue.pending ? queue.next.resources : costs;
    const resources = (resourceEntry || receipt || projected.length || maneuver.id === "ready") && {
      mode: RESOURCE_MODES[mode], projected, receipt, preview: mode === "preview",
      warning: resourceEntry?.warning, variable: resourceEntry?.variable,
      queued: Boolean(queue.rows.length && (!queue.active || queue.pending)),
      ranged: !queue.pending && attackPlan && attack?.kind === "ranged",
      get supplies() { return this.ranged && choices(inventory(token.actor), costs.link); },
      missing: costs?.link && !costs.costs.some(cost => cost.id === costs.link),
      entries: attackEntries.filter(entry => maneuver.id === "ready" || resourceKey(entry) === resourceEntry?.key)
        .map(entry => ({ key: resourceKey(entry), label: entry.label, state: draft.readiness[resourceKey(entry)] }))
    };
    if (prep?.next) prep.reason = block || this.#prepReason(model, prep.next);
    const rollReason = resourceReason(costs) || (prep?.next ? `Complete ${prep.next.label} first.`
      : requestReason(model) || this.#rollReason(model, attack, actual));
    const filter = pickSpellTarget ? draft.spellFilter || (spell?.healing ? "friendly" : "all") : draft.filter;
    const targetId = pickSpellTarget ? draft.spellTargetId : draft.targetId;
    const targetPicker = (targetPlan || pickSpellTarget) ? {
      target, open: this.#pickerKey === pickerKey, editing: !this.#busy,
      missing: Boolean(targetId && !target), clearable: Boolean(targetId),
      label: pickSpellTarget ? "Spell target" : "Draft target",
      filters: choices(FILTERS.map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })), filter),
      targets: this.#pickerKey !== pickerKey ? [] : targets.filter(entry => filter === "all" || entry.filter === filter)
        .map(entry => ({ ...entry, selected: entry.id === target?.id }))
    } : null;
    const feintSkills = ["feint", "aoa_feint"].includes(maneuver.id) ? getFeintSkills(token.actor) : null;
    const postures = maneuver.id === "change_posture" ? getPostures() : null;
    const special = {
      spell, feint: feintSkills?.find(entry => entry.id === draft.feintSkill),
      posture: postures?.find(entry => entry.id === draft.posture)
    };
    const draftActions = maneuver.id === "wait" ? [] : grapple
      ? [{ id: "grappleRoll", label: `Roll ${grapple.label}` }] : maneuverActions(maneuver.id);
    const liveDefenses = defenseActions(currentManeuver);
    const reactions = liveDefenses.filter(action => !draftActions.some(entry => entry.id === action.id));
    const request = requestPlan(model, grapple);
    const buttons = [...draftActions, ...reactions].map(action => {
      if (request && ["grappleRoll", "feint"].includes(action.id)) {
        return { ...action, label: "Roll & request", dataAction: "contest", visible: confirmed,
          disabled: !canExecute || Boolean(request.reason), reason: canExecute ? request.reason : block };
      }
      const reason = action.id === "grappleRoll" ? this.#grappleReason(model, grapple)
        : action.id === "roll" ? rollReason : action.id === "damage" ? this.#damageReason(model, attack)
        : this.#maneuverActionReason(model, action, special);
      const permitted = action.formula ? this.#canRollDefense(model) && liveDefenses.some(entry => entry.id === action.id) : canExecute;
      const unavailable = action.formula && !permitted
        ? this.#busy || (game.paused && !game.user.isGM ? "Resume the game to defend." : "Activate the matching defense maneuver.")
        : block;
      const irrelevant = !this.#advanced && action.formula && reactions.includes(action) && (!permitted || reason);
      return { ...action, visible: !irrelevant && !(guided && action.id === "damage") && !(action.formula && facts.defenses.some(row => row.canReply))
        && (confirmed || liveDefenses.some(entry => entry.id === action.id)),
        dataAction: ["roll", "damage", "grappleRoll"].includes(action.id) ? action.id : "maneuverAction",
        disabled: !permitted || Boolean(reason), reason: permitted ? reason : unavailable };
    });
    const spellPlan = maneuver.id === CONCENTRATE
      ? { open: this.#panels.spell, name: spell?.label, spells: this.#panels.spell && choices(spells, spell?.id), targetPicker } : null;
    const ongoing = facts.ongoing.map(item => {
      const plan = spellCost(token.actor, item.label, item.maintain);
      return { ...item, shared: timerShared(combatant, item), canShare: this.#advanced && combatant.isOwner && !item.expired,
        trackable: item.maintain != null, warning: item.dueNow && plan.warning,
        canPay: this.#canAct(model) && item.dueNow && !resourceReason(plan) };
    });
    if (spell && this.#panels.spell) {
      spellPlan.id = spell.id;
      spellPlan.casting = facts.casting;
      spellPlan.mode = RESOURCE_MODES[mode];
      spellPlan.term = term(spell.label, "spell", spell.originalName);
      spellPlan.details = spell.details;
      spellPlan.notes = spell.notes;
      spellPlan.sheetReferences = spell.pageReference.split(",").map(label => label.trim())
        .filter(label => label && label !== "*Link").map(label => ({ label, link: pdfReference(label) }));
    }
    let comparison = null;
    let locationOptions = locations;
    if (this.#advanced && attackPlan) {
      const targetActor = target?.token.actor;
      const defender = game.user.isGM || targetActor?.testUserPermission?.(game.user, "OBSERVER") ? targetActor : null;
      const damage = sheetDamage(attack, token.actor);
      locationOptions = locations.map(entry => {
        const armor = locationDR(defender, entry.id, damage.type);
        return armor ? { ...entry, label: `${entry.label} · DR ${armor.label}` } : entry;
      });
      comparison = { open: this.#panels.compare, pinned: Boolean(draft.pinned) };
      if (panels.options) Object.assign(comparison, {
        circumstances: circumstances.filter(field => !field.kind || field.kind === attack?.kind).map(({ id, label }) =>
          ({ id, label: id === "speed" ? "Target speed (yd/s)" : label, speed: id === "speed", value: attackChoices.circumstances[id] ?? "" })),
        situational: attackChoices.situational,
        options: ATTACK_OPTIONS.filter(option => attackChoices.options.includes(option.id)
          || attackOptionEnabled(option) && (!attack || !option.kind || option.kind === attack.kind)).map(option => {
          const checked = attackChoices.options.includes(option.id);
          const reason = checked ? "" : attackOptionsReason(attack, draft.maneuver,
            { ...attackChoices, options: [...attackChoices.options, option.id] });
          return { ...option, term: term(option.label, "option", option.reference), checked, reason };
        }),
        rapid: attackChoices.options.includes("rapid"), rapidCount: attackChoices.rapidCount,
        extendedRapid: attackChoices.rapidCount > 2,
        masteryOptions: choices(RAPID_MASTERY, attackChoices.mastery), masteryUncertain: effects.mastery === "uncertain",
        deception: attackChoices.options.some(id => id === "deceptive" || id === "prediction") && attackChoices.deception,
        dual: attackChoices.options.includes("dual"), dualTraining: attackChoices.dualTraining, dualSameTarget: attackChoices.dualSameTarget,
        offHand: attackChoices.options.includes("offHand"), offHandTraining: attackChoices.offHandTraining,
        committed: attackChoices.options.some(id => id === "committedDetermined" || id === "committedStrong"),
        committedStep: attackChoices.committedStep,
        rapidFire: attackChoices.options.includes("rapidFire"), shots: effects.shots, maxShots: maxRapidFireShots(attack),
        optionReason: effects.reason, fpCost: effects.reason ? null : effects.fpCost || null,
        fpShortfall: !effects.reason && effects.fpCost > 0 && effects.fpAvailable !== null && effects.fpCost > effects.fpAvailable
      });
      if (comparison.options) comparison.groups = optionGroups(comparison.options);
      if (this.#panels.compare) {
        const scores = sheetDefenses(defender);
        const defenseOption = DEFENSE_OPTIONS.find(entry => entry.id === draft.defenseType);
        const manualDefense = defenseOption.id === "manual";
        const score = manualDefense ? draft.defenseScore : scores[defenseOption.id];
        const defense = {
          id: defenseOption.id,
          label: manualDefense ? "Defense" : defenseOption.label,
          score: defenseOption.id === "none" ? null : score ?? undefined
        };
        comparison.cards = [comparisonCard(model, { title: "Draft", attack, location, maneuver: draft.maneuver,
          choices: attackChoices, effects, projection: selected, defender, damage, defense, term })];
        if (draft.pinned) {
          const pin = draft.pinned;
          const pinnedAttack = attackEntries.find(entry => entry.id === pin.attackId);
          const pinnedLocation = locations.find(entry => entry.id === pin.locationId);
          const pinnedManeuver = maneuvers.find(entry => entry.id === pin.maneuver)
            ?? { id: pin.maneuver, label: maneuverLabel(pin.maneuver), unavailable: true };
          const pinnedEffects = attackOptionEffects(token.actor, pinnedAttack, pin.maneuver, pin.attackChoices);
          const projection = planOption(pinnedManeuver, model, pinnedAttack, pinnedLocation, activeManeuver, moved, pinnedEffects);
          comparison.cards.unshift(comparisonCard(model, { title: "Pinned", attack: pinnedAttack, location: pinnedLocation,
            maneuver: pin.maneuver, choices: pin.attackChoices, projection, defender, damage: sheetDamage(pinnedAttack, token.actor),
            defense, term, effects: pinnedEffects }));
        }
        Object.assign(comparison, {
          canPin: Boolean(attack && !this.#busy),
          defenses: choices(DEFENSE_OPTIONS.map(entry => {
            if (!Object.hasOwn(scores, entry.id)) return entry;
            const score = scores[entry.id];
            return { ...entry, label: `${entry.label} · ${score ?? "unavailable"}` };
          }), draft.defenseType),
          manualDefense, defenseScore: draft.defenseScore ?? "", defenseUnavailable: defense.score === undefined && !manualDefense,
          defenseTerm: term(defenseOption.label, "term")
        });
      }
    }
    const current = term(maneuverLabel(currentManeuver), "maneuver");
    const draftRule = term(selected.label, "maneuver");
    const attackRule = attackPlan && attack && term(attack.label, "term", attack.originalName, attack.name);
    const locationRule = attackPlan && target && location && term(location.id, "term");
    if (grapple) {
      grapple.references = grapple.topics.map(label => term(label, "grapple"));
      grapple.lookup = grlActive;
    }
    if (injury) {
      injury.enabled = this.#canRollDefense(model) && !this.#confirmation;
      if (this.#advanced) injury.references = ["Shock", "Major Wounds", "Knockdown and Stunning", "Consciousness"].map(label => term(label, "term"));
    }
    const matches = await lookupRuleTerms([...ruleTerms.values()]);
    let rules = null;
    [...ruleTerms].forEach(([display, query], index) => {
      if (!matches[index]?.length && query.kind !== "grapple") return;
      if (query.kind === "grapple") display.pages = matches[index]?.map(item => item.link || `${item.book} ${item.page}`).join(" · ");
      display.id = JSON.stringify(query);
      if (this.#ruleTopic === display.id) rules = { label: display.label, query: query.names[0], references: matches[index] };
    });
    const ready = combatant.hasPlayerOwner && isReady(combatant);
    const phase = damageReview?.reaction && !game.paused ? { tone: "active", label: "Wait · Review damage" }
      : turnPhase({ paused: game.paused, started: combat.started, onTurn, confirmed,
      maneuver: selected.label, ready, finished: this.#finishedTurn.get(key) === turn });
    const preview = confirmed ? actual : selected;
    const details = attackPlan && attackDetails(attack, location, preview.roll, effects, attackChoices);
    const positionLabel = confirmed ? "Now" : selected.canForecastEndpoint ? "Queued endpoint"
      : selected.route ? "Suggested approach" : "Now";
    let summary = this.#confirmation === turn && planSummary({ selected, target: targetPicker?.target,
      attack, location, special, attackPlan, options: details?.options });
    if (summary && preparationWait) summary.push(preparationWait.description, "Confirming arms Wait. Reactions require a separate click.");
    if (summary && spell) {
      const planned = castingPlan(model, spell, true);
      summary.push(planned.progressLabel, planned.cost == null ? "Resolve FP manually" : `On success · ${planned.cost} FP · ${RESOURCE_MODES[mode]}`);
      if (planned.plan.warning) summary.push(planned.plan.warning);
    }
    if (summary && grapple) {
      summary.push(`${grapple.ruleset} · ${grapple.label}`, grapple.check
        ? `${grapple.check.label} · ${grapple.level} · ${grapple.chance} roll success` : "No roll selected");
    }
    if (summary && request) summary.push(`${MODES.find(mode => mode.id === request.mode).label} · Roll & request shares scores and rolls after confirmation.`);
    if (summary && attackPlan && draft.requestDefense) summary.push("Request a public defense after a successful attack.");
    if (summary && prep?.enabled) {
      summary.unshift(`${prep.bow.label} · ${prep.completed}/${prep.total} checks complete`);
      for (const step of prep.steps.filter(step => step.enabled && !step.done)) {
        summary.push(`${step.label} · ${step.skill ? step.skill.label + " " + step.level + " · " + step.chance : "Choose a sheet skill"}`);
      }
    }
    const whisper = game.settings.get(MODULE_ID, PLAN_WHISPER);
    const recipient = whisper === "named" ? game.settings.get(MODULE_ID, PLAN_RECIPIENT).trim() || "No recipient set"
      : whisper === "gm" ? "GMs" : null;
    const moveHint = block || selected.queued?.reason || (!draft.route ? "Use Plot path to queue movement." : "");
    const canMove = !moveHint && maneuver.move !== "none";
    if (summary && queue.rows.length) {
      summary = queue.rows.map(row => [`${row.number}. ${row.description}`, row.modifiers, row.condition, row.reason].filter(Boolean).join(" · "));
      if (draft.route) summary.unshift(selected.queued?.reason || `Queued move · ${selected.queuedCost ?? "Plotted path"}`);
    }
    const { autoAttack, offerAuto } = executionOptions(draft, prep);
    if (summary && projected.length) {
      summary.push(`${RESOURCE_MODES[mode]} · ${projected.map(row =>
        `${row.amount} ${row.name} (${row.remaining} left)${row.short ? " · shortfall" : ""}`).join(", ")}`);
    }
    const canEndTurn = this.#canEndTurn(model);
    const primary = !canMove && confirmed && buttons.find(button =>
      !button.disabled && button.id !== "damage" && draftActions.some(action => action.id === button.id));
    const finishedRoll = facts.rolled && (!this.#advanced || guided);
    if (primary && !prep?.next && !queue.active && !finishedRoll) primary.primary = true;
    if (facts.rolled && attackPlan && !this.#advanced) {
      const roll = buttons.find(button => button.id === "roll");
      if (roll) roll.label = "Roll again";
    }
    let status = "";
    if (this.#busy) status = this.#busy;
    else if (maneuver.unavailable) status = "Choose a maneuver available in this world";
    else if (confirmed && token.actor.system.conditions.maneuver !== activeManeuver) status = "Restore the confirmed maneuver in the Game Aid";
    else if (moved) status = movement.message;
    else if (confirmed) status = "Maneuver confirmed";
    else if (onTurn && typeof token.setManeuver !== "function") status = "Game Aid maneuver unavailable";
    else if (onTurn) status = "Review your plan before confirming";
    else status = ready ? "Ready is visible in the tracker. Your draft stays private." : "Edit your draft while you wait.";
    if (!this.#busy && waiting) status = `Wait · ${waiting.status}`;
    else if (!this.#busy && preparationWait?.reason) status = preparationWait.reason;

    let executionHint = "";
    if (confirmed && block) executionHint = block;
    else if (onTurn && game.paused && !game.user.isGM) executionHint = "Resume the game to act or end your turn.";
    else if (onTurn && !canEndTurn && !this.#busy && !this.#readinessPending.has(key)) executionHint = "Ask the GM to advance initiative.";
    else if (confirmed && attackPlan && effects.reason) executionHint = effects.reason;
    else if (confirmed && canMove) executionHint = "Play the queued move, then check your position.";
    else if (confirmed && selected.queued?.reason) executionHint = selected.queued.reason;
    else if (confirmed && prep?.next) executionHint = prep.reason || "Complete the next check or record a table result in Prep.";
    else if (confirmed && attackPlan && !draft.route && selected.route && selected.roll && rollReason) {
      executionHint = "Use suggested path or Plot path, then Play move.";
    }
    else if (confirmed && canExecute) executionHint = buttons.find(b => !b.formula && b.reason)?.reason
      || (attackPlan && !guided ? "Roll damage only after a hit." : !buttons.length ? "End turn advances initiative." : "");

    const endHint = !canEndTurn && (this.#busy || (!onTurn ? "Wait for your turn." : game.paused && !game.user.isGM
      ? "Resume the game." : this.#readinessPending.has(key) ? "Saving readiness…" : "Ask the GM to advance initiative."));
    const showMove = maneuver.move !== "none";
    const navigation = planNavigation({ selected, targetPlan, target, attackPlan, attack, location, spellPlan, prep, grapple,
      feintSkills, postures, special, showMove: showMove || Boolean(draft.route), moved, invalidOptions: effects.reason });
    const suggestion = suggestedRoute(token.document, grid, selected.route);
    if (queue.pending) {
      for (const button of buttons) if (!button.formula) button.visible = false;
      executionHint = block || (queue.defense ? (queue.waiting === "pending" ? "Waiting for defense."
        : queue.waiting === "missing" ? "Defense unavailable. Skip this step or cancel the queue."
        : "Choose Next or Resume to accept the defense result.")
        : queue.waiting === "pending" ? "Waiting for the contest result."
        : queue.waiting === "missing" ? "Contest unavailable. Skip this step or cancel the queue."
        : queue.waiting ? "Choose Next or Resume before closing this contest."
        : queue.message || queue.next.reason || queue.next.modifiers);
    } else if (queue.active && !block) {
      executionHint = "Queue finished. Further rolls are manual.";
    }
    if (defenseRequest?.pending && !defenseRequest.incoming && !this.#busy) {
      executionHint = "Waiting for defense. Ending the turn expires this request.";
    }
    if (damageReview) {
      const blocked = damageReview.reaction ? game.paused && "Resume the game to resolve damage." : block;
      executionHint = blocked || damageReview.reason || (damageReview.shared
        ? "Apply injury in the Game Aid." : "Resolve defense at the table before rolling damage.");
    }
    if (!executionHint && !this.#busy && ongoing.some(item => item.dueNow)) executionHint = "Spell maintenance due. Review Active spells before ending your turn.";
    const blockers = confirmed && !queue.pending && !damageReview ? [
      { label: "Play move", reason: showMove && (this.#advanced || draft.route) && moveHint },
      ...buttons.filter(button => button.visible && button.disabled),
      { label: "End turn", reason: endHint }
    ].filter((item, i, all) => item.reason && item.reason !== executionHint
      && all.findIndex(entry => entry.reason === item.reason) === i) : [];
    // View state only. Never rewrite saved choices, queue steps or costs when changing modes.
    const advanced = this.#advanced;
    const selectedGroup = this.#reviewGroup?.turn === turn ? this.#reviewGroup.id : null;
    const reviews = !advanced && reviewGroups(facts, this.#focusSection, selectedGroup);
    if (reviews) {
      if (reviews.sections.includes(this.#focusSection)) this.#reviewGroup = { turn, id: this.#focusSection };
      else if (selectedGroup && !reviews.sections.includes(selectedGroup)) this.#reviewGroup = null;
      if (checklist?.next && reviews.sections.includes(checklist.next.section)) reviews.coversNext = true;
    }
    if (panels.queue && !confirmed && !queue.canAdd && (attackPlan || grapple)) {
      queue.addHint = !target ? "Choose a target first." : grapple ? "Choose a grappling check."
        : !attack ? "Choose a sheet attack." : !location ? "Choose a hit location."
        : weaponManeuverReason(maneuver.id, attack) || effects.reason || "Review the attack options.";
    }
    const expanded = this.#expandedPlan === `${turn}:${maneuver.id}`;
    const showExtras = advanced || expanded;
    const showQueue = queue.active || (!confirmed && Boolean(attackPlan || grapple || feintSkills));
    const tracked = resources && resources.entries.filter(entry => entry.state);
    const showResources = resources && (showExtras || resources.warning || resources.receipt || tracked.length
      || projected.length || resources.missing || maneuver.id === "ready");
    const custom = attackPlan && (attackChoices.options.length > 0 || attackChoices.situational
      || Object.keys(attackChoices.circumstances).length > 0);
    this.#feedbackContext = {
      maneuver: draft.maneuver,
      step: damageReview ? "Damage review" : this.#confirmation === turn ? "Review plan"
        : !confirmed ? "Draft" : queue.pending ? "Queue " + (queue.done + 1) + "/" + queue.rows.length
          + (queue.waiting ? " (waiting)" : queue.paused ? " (paused)" : queue.running ? " (running)" : "")
        : queue.active ? "Queue complete" : facts.rolled ? "After roll" : moved ? "After movement" : "Confirmed"
    };
    const uiView = {
      moveShortcut: !advanced && confirmed && showMove && !draft.route && !moved && !damageReview && !queue.pending && selected.route && rollReason,
      queueBlocked: queue.waiting === "pending" || queue.waiting === "missing",
      showMoveButton: showMove && (advanced || Boolean(draft.route)),
      expanded, showExtras, custom: Boolean(custom),
      more: !advanced && Boolean(attackPlan || (showQueue && !queue.active)),
      queuePreview: !advanced && !confirmed && showQueue && queue.rows.length > 0,
      showQueue: showQueue && (advanced || queue.active || queue.rows.length > 0),
      editQueue: advanced && maneuverEditing,
      showPrep: prep && (showExtras || prep.enabled || prep.ready),
      showResources, entries: showExtras || maneuver.id === "ready" ? resources?.entries : tracked,
      showDefense: showExtras || draft.requestDefense,
      chance: preview.roll && percent.format(preview.roll.chance), skill: preview.roll?.skill, positionLabel,
      showStatus: advanced || (!confirmed && !canUse) || this.#busy || moved || waiting,
      showDetails: advanced || expanded || Boolean(custom),
      showUse: !model.foreignPlan && (advanced || onTurn), simpleMove: !advanced && !draft.route && !selected.route && !this.#plotKey,
      queueShortcut: showQueue && !queue.active,
      saveWarning: this.#drafts.status(key) === "Draft saved for this session"
    };
    return {
      foreignPlan: model.foreignPlan, reviews,
      reviewPanels: {
        injury: (advanced || reviews.active === "injury") && injury,
        defenses: (advanced || reviews.active === "defense") && facts.defenses,
        resistances: (advanced || reviews.active === "resistance") && facts.resistances,
        contests: (advanced || reviews.active === "contests") && contests
      },
      viewport: this.#rememberPosition(turn), key, turn, guided, damageReview, advanced, panels, uiView, injury, actorName: token.actor.name, portrait: token.document.texture.src,
      favorites: maneuverEditing && !this.#confirmation && !this.#plotKey && !checklist?.ending && this.#planMenu(model),
      navigation, prep, resources, grapple, canGrapple: maneuver.id === "attack", helpOpen: this.#helpOpen, movementSection: showMove || Boolean(draft.route),
      grapplingRuleset: GRAPPLING_CHOICES[game.settings.get(MODULE_ID, GRAPPLING_RULESET)] ?? GRAPPLING_CHOICES.basic,
      checklist, holds: facts.holds,
      resistances: facts.resistances, feintAdjustment: pendingFeint(model), contests, contestEditing: this.#canRollDefense(model), request,
      comparisons: advanced && this.#comparisons.get(key)?.turn === turn && this.#comparisons.get(key).rows,
      defenses: facts.defenses, canResolveDamage: damageReview?.reaction ? !game.paused && this.#canRollDefense(model) : canExecute,
      defenseRequest, requestDefense: draft.requestDefense, defenseHint: attackPlan && requestReason(model),
      queue: showQueue && queue, canExecute,
      contestModes: choices(MODES, contestMode(draft)),
      recordingGrapple: grapple && draft.grappling.action === "grapple",
      technical: game.settings.get(MODULE_ID, GRAPPLING_RULESET) === "technical",
      holdEditing: !this.#busy && !this.#savingHold,
      suggestion: suggestion && JSON.stringify(suggestion),
      current, draftRule, attackRule, locationRule, attackPlan, rules,
      progress: facts.progress,
      showReadiness: combatant.hasPlayerOwner, ready, phase, summary, recipient, details,
      saveStatus: this.#drafts.status(key), executionHint, canMove, canEndTurn,
      primaryEnd: confirmed && canEndTurn && !damageReview && !queue.pending && !canMove && !selected.queued
        && !defenseRequest?.pending && !checklist?.pending?.length && (!draftActions.length || queue.active || finishedRoll),
      forecastLabel: attackPlan && preview.roll && `${positionLabel} · Skill ${preview.roll.skill} · ${percent.format(preview.roll.chance)} roll success`,
      canSetReadiness: !this.#busy && canSetReadiness(combatant) && !this.#readinessPending.has(key),
      maneuvers: options, selected, attack, attacks: choices(attackEntries, attack?.id),
      locations: choices(locationOptions, location?.id), locationMissing: !location, comparison, spellPlan, ongoing,
      maintenanceDue: ongoing.some(item => item.dueNow),
      target: targetPicker?.target, targetPicker: targetPlan ? targetPicker : null, editing: !this.#busy, maneuverEditing,
      feintSkills: feintSkills && choices(feintSkills, draft.feintSkill), postures: postures && choices(postures, draft.posture),
      grid, gridName: grid.isHexagonal ? "Hex" : grid.isGridless ? "Gridless" : "Square",
      canUse, status, confirmed, waiting, preparationWait, confirming: this.#confirmation === turn,
      plotting: this.#plotKey === key, waypoints: draft.route?.points.length, hasRoute: Boolean(draft.route),
      moveHint, offerAuto, autoAttack, automatic: offerAuto && this.#automatic, paused: game.paused,
      restore: confirmed && currentManeuver !== activeManeuver && this.#canAct(model),
      endHint, blockers, showMove, buttons
    };
  }

  _getHeaderControls() {
    const controls = super._getHeaderControls();
    if (game.modules.get(GRL_ID)?.active) {
      const enabled = grlEnabled();
      controls.push({ action: "toggleRulesLookup", icon: enabled ? "fa-solid fa-toggle-on" : "fa-solid fa-toggle-off",
        label: enabled ? "Turn off GURPS Rules Lookup" : "Turn on GURPS Rules Lookup" });
    }
    return controls;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const opening = !this.#renderedKey;
    if (context.key !== this.#renderedKey) this.#nativeTarget.reset();
    this.#renderedKey = context.key ?? null;
    this.#boardFocus?.abort();
    this.#boardFocus = new AbortController();
    globalThis.canvas?.app?.view?.addEventListener("pointerenter", () => releasePlannerFocus(this.element),
      { signal: this.#boardFocus.signal });
    if (opening && context.key && game.user.targets?.size === 1) requestAnimationFrame(() => {
      const model = this.#editableTarget();
      if (model?.key === context.key) this.#nativeTarget.sync(game.user, model, id => this.#chooseTarget(id), { initial: true });
    });
    if (this.#plotKey !== this.#renderedKey) this.#stopPlot();
    this.#queuedOnMap = context.selected?.queued ?? null;
    this.#drawQueue();
    this.#targetHighlight.show(context.target?.token);
    const part = this.element.querySelector(".gco-planner");
    this.#restorePosition(part, context.viewport);
    if (context.checklist?.next && this.#displayedTurn !== context.turn && !this.#focusSection) {
      const body = part.querySelector(".gco-body");
      if (body) body.scrollTop = 0;
    }
    this.#displayedTurn = context.turn;
    if (this.#focusSection) {
      const section = part.querySelector(`[data-section="${this.#focusSection}"]`);
      this.#focusSection = null;
      if (section) {
        section.scrollIntoView({ block: "start" });
        const control = section.querySelector('[data-review][aria-pressed="true"]')
          ?? section.querySelector('[data-action="suggest"]:enabled')
          ?? section.querySelector('select:enabled, button:enabled:not([data-action="fold"]), input:enabled') ?? section.querySelector('button:enabled') ?? section;
        control.focus({ preventScroll: true });
      }
    }
    part.addEventListener("input", ({ target }) => {
      const panel = this.#savedPanel;
      if (!panel || panel.turn !== context.turn) return;
      if (target.name === "favoriteName") panel.name = target.value;
      if (target.name === "favoriteOption" && Object.hasOwn(presetDefaults, target.dataset.option)) panel.options[target.dataset.option] = target.checked;
      if (target.name === "favoriteTarget" && panel.missing) panel.replacements[target.dataset.slot] = target.value;
    });
    part.addEventListener("change", event => {
      const { name, value } = event.target;
      if (name?.startsWith("wait.")) {
        const model = this.#selection();
        if (model.draft?.maneuver !== "wait" || this.#confirmedManeuver(model)) return;
        const field = name.slice(5);
        if (!Object.hasOwn(model.draft.wait, field)) return;
        const change = field === "modifier" ? number(value) : field === "requestDefense" ? event.target.checked : value;
        return this.#update({ wait: waitInputs({ ...model.draft.wait, [field]: change }) });
      }
      if (name === "casting") {
        const model = this.#selection();
        if (!model.draft || !model.pickSpellTarget || this.#busy) return;
        const spell = getSpells(model.token.actor).find(item => item.id === model.draft.spellId);
        if (!spell || event.target.dataset.spell !== spell.id) return;
        const id = spellKey(spell);
        const { casting } = model.draft;
        const field = event.target.dataset.step;
        const edits = { ...casting.overrides[id], [field]: field === "resistance" ? value : number(value) };
        this.#update({ casting: readCasting({ ...casting, overrides: { ...casting.overrides, [id]: edits } }) });
        return;
      }
      if (name?.startsWith("defense.")) {
        const model = this.#selection();
        if (!model.key || model.key !== this.#renderedKey || !this.#canRollDefense(model)) return;
        const row = defenseViews(model, this.#defenseEdits).find(item => item.id === event.target.dataset.step);
        if (!row?.canReply || row.id !== event.target.dataset.step) return;
        const field = name.slice(8);
        if (!Object.hasOwn(row.edits, field)) return;
        const change = ["retreat", "fencing", "repeat"].includes(field) ? event.target.checked : number(value);
        this.#defenseEdits.set(row.id, { key: model.key, id: row.id, ...row.edits, [field]: change });
        return void this.render();
      }
      if (name === "circumstance") return this.#editAttackChoices(event.target);
      if (name === "ammoLink" || name === "equipmentState") {
        const model = this.#selection();
        if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
        if (name === "ammoLink") {
          const attack = draftAttack(model);
          if (attack?.kind !== "ranged" || (value && !inventory(model.token.actor).some(item => item.id === value))) return;
          this.#update({ ammoLinks: { ...model.draft.ammoLinks, [resourceKey(attack)]: value } });
        } else {
          const key = event.target.dataset.step;
          if (!["", "ready", "spent"].includes(value) || !getAttacks(model.token.actor).some(entry => resourceKey(entry) === key)) return;
          this.#update({ readiness: { ...model.draft.readiness, [key]: value } });
        }
        return;
      }
      if (name === "requestDefense") this.#update({ requestDefense: event.target.checked });
      if (name === "stepCondition") TurnPlanner.#queueEdit.call(this, event, event.target);
      if (name === "contestMode" && MODES.some(item => item.id === value)) this.#update({ contestMode: value });
      if (name === "grapplingEnabled") this.#update({ grapplingEnabled: event.target.checked });
      if (["grappleAction", "grappleBase", "grappleModifier", "holdPenalty"].includes(name)) {
        const model = this.#selection();
        const { draft } = model;
        if (!draft || !isGrappling(draft)) return;
        const change = name === "grappleAction" ? { action: value, base: "", baseLabel: "", modifier: 0, penaltyKey: "" }
          : name === "grappleBase" ? { base: value, baseLabel: currentGrapple(model).entries.find(entry => entry.id === value)?.label, penaltyKey: "" }
          : name === "holdPenalty" ? { penaltyKey: event.target.checked ? currentGrapple(model).adjustment?.id : "" }
            : { modifier: number(value) };
        this.#update({ grappling: readGrappling({ ...draft.grappling, ...change }) });
      }
      if (name === "readyBow") this.#update({ readyBow: value });
      if (name === "prepEnabled" || name === "prepSkill" || name === "prepModifier") this.#editPreparation(event.target);
      if (name === AUTO_EXECUTE) {
        this.#automatic = event.target.checked;
        void this.render();
      }
      if (name === "maneuver" && getManeuvers().some(entry => entry.id === value)) this.#update({ maneuver: value });
      if (name === "attack") this.#update({ attackId: value });
      if (name === "location") this.#update({ locationId: value });
      if (name === "spell") {
        const { draft, token } = this.#selection();
        if (draft?.maneuver === CONCENTRATE && value !== draft.spellId && (!value || getSpells(token.actor).some(entry => entry.id === value))) {
          this.#update({ spellId: value, spellFilter: "" }, { keepConfirmation: true });
        }
      }
      if (name === "feintSkill") {
        const { token } = this.#selection();
        if (token && (!value || getFeintSkills(token.actor).some(entry => entry.id === value))) {
          this.#update({ feintSkill: value }, { keepConfirmation: true });
        }
      }
      if (name === "posture" && (!value || getPostures().some(entry => entry.id === value))) {
        this.#update({ posture: value }, { keepConfirmation: true });
      }
      if (["attackOption", "situational", "rapidCount", "rapidMastery", "deception", "dualTraining", "dualSameTarget",
        "offHandTraining", "committedStep", "shots"].includes(name)) this.#editAttackChoices(event.target);
      if (name === "defenseType" && DEFENSE_OPTIONS.some(entry => entry.id === value)) {
        this.#update({ defenseType: value }, { keepConfirmation: true });
      }
      if (name === "defenseScore") {
        const score = number(value);
        this.#update({ defenseScore: Number.isSafeInteger(score) ? score : null }, { keepConfirmation: true });
      }
    });
    if (this.#focusRules) {
      this.#focusRules = false;
      part.querySelector("#gco-rule-results")?.focus();
    }
    const preview = part.querySelector("canvas");
    if (preview && context.selected?.route) drawApproach(preview, context.grid, context.selected.route);
  }

  _onClose(options) {
    const run = this.#runs.get(this.#renderedKey);
    if (run?.running) run.pause = true;
    this.#renderedKey = null;
    this.clearCanvas();
    return super._onClose(options);
  }

  static #toggleView(_event, button) {
    this.#advanced = button.dataset?.view ? button.dataset.view === "advanced" : !this.#advanced;
    if (!this.#advanced && this.#savedPanel?.edit) this.#savedPanel = null;
    this.#expandedPlan = null;
    this.#helpOpen = false;
    this.#focusSection = null;
    void this.render();
  }

  static async #injury(event, button) {
    const model = this.#selection();
    if (!this.#canRollDefense(model) || this.#confirmation || model.key !== this.#renderedKey) return;
    const { operation, key } = button.dataset;
    const fresh = () => {
      const live = this.#selection();
      if (live.key !== model.key || live.key !== this.#renderedKey || live.token?.actor !== model.token.actor || (game.paused && !game.user.isGM)) return;
      const view = injuryView(live, this.#advanced);
      if (view?.key === key) return view;
    };
    const section = button.closest?.(".gco-injury");
    const input = section?.querySelector("[name=injuryModifier]");
    const value = operation === "correction" ? button.dataset.hit
      : section?.querySelector(operation === "location" ? "[name=injuryLocation]" : "[name=injuryShock]")?.value;
    if (operation === "roll" && input && !input.reportValidity()) return;
    this.#busy = "Reviewing injury…";
    try {
      await resolveInjury(model, operation, input?.value, event, nativeTokenActions, fresh, value);
    } catch (error) {
      console.warn("GURPS Combat Oracle | Injury review", error);
      warn("injury", "Check chat and current conditions before retrying injury review.");
    } finally {
      this.#busy = null;
      this.#focusSection = "injury";
      void this.render();
    }
  }

  static #moreOptions() {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey) return;
    const id = `${model.turn}:${model.draft.maneuver}`;
    this.#expandedPlan = this.#expandedPlan === id ? null : id;
    void this.render();
  }

  static #jump(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey) return;
    const id = button.dataset.id;
    if (button.dataset.review) {
      this.#reviewGroup = { turn: model.turn, id };
      this.#focusSection = "reviews";
      return void this.render();
    }
    this.#reviewTurn = null;
    this.#helpOpen = id === "help" && !this.#helpOpen;
    this.#focusSection = id === "help" && !this.#helpOpen ? "plan" : id;
    if (id === "target") this.#pickerKey = model.pickerKey;
    this.#setPanel(id, true);
    if (id === "options" || id === "compare" || button.dataset.view === "advanced") this.#advanced = true;
    void this.render();
  }

  #editAttackChoices({ name, value, checked, dataset }) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    const choices = { ...model.draft.attackChoices };
    if (name === "circumstance") {
      const id = dataset.step;
      if (!circumstances.some(field => field.id === id)) return;
      choices.circumstances = { ...choices.circumstances, [id]: number(value) };
    }
    if (name === "attackOption") {
      if (!ATTACK_OPTIONS.some(option => option.id === value)) return;
      choices.options = checked ? [...choices.options, value] : choices.options.filter(id => id !== value);
      const reason = attackOptionsReason(draftAttack(model), model.draft.maneuver, choices);
      if (checked && reason) {
        warn("editAttackChoices", reason);
        void this.render();
        return;
      }
    }
    if (["rapidCount", "deception", "dualTraining", "shots", "situational"].includes(name)) choices[name] = number(value);
    if (["dualSameTarget", "offHandTraining", "committedStep"].includes(name)) choices[name] = checked;
    if (name === "rapidMastery") choices.mastery = value;
    this.#update({ attackChoices: readAttackChoices(choices) });
  }

  static #queueEdit(_event, control) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy || this.#confirmedManeuver(model)) return;
    const { operation, index } = control.dataset;
    const queue = readQueue(model.draft.queue);
    const i = Number(index);
    if (operation === "clear") return this.#update({ queue: [] });
    if (queue.length && !plannedSteps(model.draft).length) return;
    if (["add", "feint", "fill", "replace"].includes(operation)) {
      const step = queueCandidate(model, operation === "feint" || (operation === "replace" && queue[i]?.kind === "feint"));
      if (!step) return warn("queueEdit", "Choose a visible target and a valid check first.");
      if (operation === "replace") {
        if (!queue[i]) return;
        queue[i] = { ...step, condition: queue[i].condition };
      } else {
        let count = 1;
        if (operation === "fill") {
          const effects = attackOptionEffects(model.token.actor, draftAttack(model), model.draft.maneuver, model.draft.attackChoices);
          count = Math.max(effects.attacks || 1, model.draft.maneuver === "aoa_double" ? 2 : 1);
          if (count > 20 || step.kind !== "attack") return;
        }
        for (let n = 0; n < count; n++) queue.push(step);
      }
    } else {
      if (!queue[i]) return;
      if (operation === "load") {
        this.#focusSection = queue[i].kind === "feint" ? "feint" : "attack";
        const patch = stepInputs(queue[i]);
        if (queue[i].kind === "attack") {
          const key = resourceKey({ id: queue[i].base, label: queue[i].label });
          patch.ammoLinks = { ...model.draft.ammoLinks, [key]: queue[i].ammo };
        }
        return this.#update(patch);
      }
      if (operation === "remove") queue.splice(i, 1);
      else if (operation === "up" || operation === "down") {
        const j = i + (operation === "up" ? -1 : 1);
        if (!queue[j]) return;
        [queue[i], queue[j]] = [queue[j], queue[i]];
      } else if (operation === "condition" && CONDITIONS.some(item => item.id === control.value)) queue[i].condition = control.value;
      else return;
    }
    if (queue.length && ["success", "failure"].includes(queue[0].condition)) queue[0].condition = "always";
    this.#focusSection = "queue";
    this.#update({ queue: readQueue(queue) });
  }

  static async #queueRun(event, button) {
    const model = this.#selection();
    const run = this.#runs.get(model.key);
    const { operation, turn, index } = button.dataset;
    if (!run || run.turn !== model.turn || turn !== model.turn || model.key !== this.#renderedKey) return;
    if (operation === "pause" && run.running) {
      run.pause = true;
      return void this.render();
    }
    if (run.running || this.#busy) return;
    if (this.#damageReview(model)) return;
    if (operation === "damage") {
      if (this.#applied.get(model.key)?.guided) return;
      if (run.results[index] !== "success" || run.steps[index]?.kind !== "attack") return;
      const live = queueModel(model, run.steps[index]);
      const reason = queueStepReason(live, run.steps[index]);
      if (reason) return warn("queueRun", reason);
      return this.#openWeapon(event, true, { ...live, resolvedStep: true });
    }
    if (Number(index) !== run.results.length || run.results.length >= run.steps.length) return;
    if (operation === "skip" || operation === "cancel") {
      if (run.defense) this.#hits.delete(model.key);
      run.waiting = null;
      run.defense = null;
      run.retry = false;
      run.message = "";
      if (operation === "skip") run.results.push("skipped");
      else while (run.results.length < run.steps.length) run.results.push("canceled");
      return void this.render();
    }
    if (["next", "resume", "request"].includes(operation)) await this.#executeQueue(event, run, operation);
  }

  async #executeQueue(event, run, mode) {
    if (run.running) return;
    const initial = this.#selection();
    run.running = true;
    run.pause = false;
    run.retry = false;
    run.message = "";
    const stop = message => { run.message = message; };
    const current = () => {
      const live = this.#selection();
      if (live.turn !== run.turn || live.key !== this.#renderedKey || this.#runs.get(live.key) !== run
        || !this.#canExecute(live) || game.paused || run.pause) return null;
      return live;
    };
    const start = run.results.length;
    try {
      while (run.results.length < run.steps.length) {
        const live = current();
        if (!live) return stop("Queue paused. Review the turn and selection before continuing.");
        this.#checkpoint(live, true);
        const step = run.steps[run.results.length];
        if (run.defense) {
          const result = defenseResult(live, run.defense);
          if (result === "pending" || result === "missing") return;
          if (this.#damageReview(live)) return;
          this.#hits.delete(live.key);
          run.results.push(result);
          run.defense = null;
          if (mode === "next") return;
          continue;
        }
        if (run.waiting) {
          const result = contestResult(run, contestRows(live));
          if (result === "pending") return stop("Waiting for the contest result.");
          if (result === "missing") return stop("Contest unavailable. Skip this step or cancel the queue.");
          run.results.push(result);
          run.waiting = null;
          if (mode === "next") return;
          continue;
        }
        if (skipReason(run)) {
          run.results.push("skipped");
          if (mode === "next" || mode === "request") return;
          continue;
        }
        if (step.condition === "pause" && (mode === "auto" || start !== run.results.length))
          return stop(step.contestMode ? "Paused before the shared request." : "Paused before the next step. Choose Next or Resume.");
        const model = queueModel(live, step);
        const reason = queueStepReason(model, step);
        if (reason) return stop(reason);
        if (step.requestDefense && privateRoll(event)) return stop("Switch to public rolls before continuing.");
        if (step.kind === "attack") {
          const attack = draftAttack(model);
          const effects = attackOptionEffects(model.token.actor, attack, step.maneuver, step.attackChoices);
          const problem = resourceReason(expenditure(model, attack, effects));
          if (problem) return stop(problem);
        }
        if (model.draft.route) {
          if (mode !== "auto") return stop("Play or clear the queued move first.");
          if (!await this.#move(step.kind === "attack", step)) return stop("Movement interrupted. Review your position.");
          continue;
        }
        if (step.contestMode) {
          if (mode !== "request" || start !== run.results.length) return stop("Review the shared roll, then choose Roll & request.");
          const request = requestPlan(model, currentGrapple(model));
          if (!request || request.reason) return stop(request?.reason || "Review the contest.");
          run.waiting = await TurnPlanner.#contest.call(this, event, { dataset: {} }, step);
          return stop(run.waiting ? "Review the result before continuing." : "Request not sent. Retry or skip.");
        }
        if (step.kind === "attack") {
          const check = this.#weaponCheck(model, false, model.target.distance);
          if (check.reason) return stop(check.reason);
          const prep = bowPlan(model);
          if (prep?.next) {
            if (!await this.#checkPreparation(model, prep, event)) {
              run.retry = true;
              return stop("Preparation stopped. Review before retrying.");
            }
            if (mode === "next") return;
            continue;
          }
        }
        const result = step.kind === "attack" ? await this.#openWeapon(event, false, model)
          : await this.#rollGrapple(event, model);
        if (result?.defense) {
          run.defense = result.defense;
          return;
        }
        if (result === "unresolved") {
          run.results.push(result);
          return stop("Attack rolled. Resolve defense manually before continuing.");
        }
        if (!["success", "failure"].includes(result)) {
          run.retry = true;
          return stop("Roll not confirmed. Retry this step or skip it if already resolved.");
        }
        run.results.push(result);
        if (this.#hits.get(model.key)?.turn === model.turn) return;
        if (mode === "next") return;
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Queue stopped", error);
      stop("Queue stopped. Review the last roll before retrying.");
    } finally {
      run.running = false;
      this.#checkpoint(initial);
      if (this.rendered) void this.render();
    }
  }

  static async #defend(event, button) {
    const initial = this.#selection();
    if (!initial.key || initial.key !== this.#renderedKey || !this.#canRollDefense(initial)) return;
    if (button.dataset.operation === "close" && this.#damageReview(initial)?.hit.defense === button.dataset.id) return;
    const live = () => {
      const model = this.#selection();
      return model.turn === initial.turn && model.token === initial.token && (!game.paused || game.user.isGM)
        && (model.combatant.isOwner || game.user.isGM) ? model : null;
    };
    if (["dodge", "parry", "block"].includes(button.dataset.operation)) {
      const reason = this.#rollWorkflowReason(initial);
      if (reason || privateRoll(event)) return warn("defend", reason || "Use public rolls for shared defenses.");
    }
    this.#busy = "Resolving defense…";
    void this.render();
    try {
      viewEncounter(initial.combat);
      if (!await respondDefense(live, button.dataset, event, this.#defenseEdits.get(button.dataset.id))) {
        warn("defend", "Defense unchanged. Check the request and roll history before retrying.");
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Defense failed", error);
      warn("defend", "Defense could not be saved. Check the roll history and ask the GM to resolve it.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  static async #contest(event, button, queuedStep) {
    const initial = this.#selection();
    if (!initial.key || initial.key !== this.#renderedKey || !this.#canRollDefense(initial) || this.#savingHold) return;
    const { operation } = button.dataset;
    const starting = !operation;
    if (starting && !this.#canExecute(initial)) return;
    const rolling = starting || ["reply", "repeat"].includes(operation);
    if (rolling && privateRoll(event)) {
      return warn("contest", "Contests require public rolls. Use a solo check for private rolls.");
    }
    const score = ["reply", "points", "feint", "reduce"].includes(operation) ? Number(button.closest(".gco-contest").querySelector("input").value) : null;
    if (operation === "points" && (!Number.isSafeInteger(score) || score < 1 || score > Number(button.dataset.limit))) {
      return warn("contest", "Enter a positive whole CP change within the available points.");
    }
    if (operation === "feint" && (!Number.isSafeInteger(score) || score <= 0)) {
      return warn("contest", "Enter the agreed penalty as a positive whole number.");
    }
    if (operation === "reply" && (!Number.isSafeInteger(score) || score < 3)) {
      return warn("contest", "Enter a whole effective score of at least 3.");
    }
    const live = () => {
      const model = this.#selection();
      if (rolling && privateRoll(event)) return null;
      if (model.key !== initial.key || model.turn !== initial.turn || !model.combat.active || !model.combat.started
        || (game.paused && !game.user.isGM) || (!game.user.isGM && !model.combatant.isOwner)) return null;
      return model;
    };
    const plan = () => {
      const model = live();
      if (!model || !this.#onTurn(model) || this.#confirmedManeuver(model) !== model.draft.maneuver
        || model.token.actor.system.conditions.maneuver !== model.draft.maneuver) return null;
      const liveStep = queuedStep ? queueModel(model, queuedStep) : model;
      if (queuedStep && queueStepReason(liveStep, queuedStep)) return null;
      return { model: liveStep, plan: requestPlan(liveStep, currentGrapple(liveStep)) };
    };
    this.#busy = "Updating contest…";
    try {
      const saved = operation === "clearFeint" ? await spendFeint(initial, button.dataset)
        : starting ? await startContest(plan()?.plan, plan) : await contestAction(live, button.dataset, score);
      if (!saved) warn("contest", "Contest changed or unavailable. Review the current participants and rolls.");
      else if (operation !== "close" && this.#selection().key === initial.key) this.#focusSection = "contests";
      if (saved && starting) {
        this.#markRolled(initial, isGrappling(initial.draft) ? "roll" : "feint");
        return initial.combatant.getFlag(MODULE_ID, "contest")?.series;
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Contest update failed", error);
      warn("contest", "Could not save the contest. Check combatant permissions and try again.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  static #planHold(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy || this.#confirmedManeuver(model)) return;
    const row = grappleState(model, game.user.isGM).rows.find(item => item.id === button.dataset.id);
    if (!row) return;
    const action = row.incoming ? "escape" : button.dataset.follow ?? "grapple";
    if (row[action]) return;
    this.#pickerKey = null;
    this.#focusSection = "attack";
    this.#update({ maneuver: "attack", targetId: row.targetId, locationId: "Torso",
      grapplingEnabled: true, grappling: readGrappling({ action }) });
  }

  static async #hold(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy || this.#savingHold) return;
    const { operation } = button.dataset;
    if (operation === "start" && (!isGrappling(model.draft) || model.draft.grappling.action !== "grapple")) return;
    const value = operation === "set" ? button.closest(".gco-hold").querySelector("input").value : null;
    this.#savingHold = true;
    try {
      const technical = game.settings.get(MODULE_ID, GRAPPLING_RULESET) === "technical";
      const saved = await changeHold(model, game.user, technical, button.dataset, value);
      if (!saved) warn("hold", operation === "set" ? "Check the hold and enter whole control points of zero or more."
        : "Grapple unchanged. Check the current hold and permissions.");
      else if (operation === "start" && this.#selection().key === model.key) this.#focusSection = "holds";
    } catch (error) {
      console.error("GURPS Combat Oracle | Grapple update failed", error);
      warn("hold", "Could not save the grapple. Ask the GM to check combatant permissions.");
    } finally {
      this.#savingHold = false;
      void this.render();
    }
  }

  static #toggleReadiness(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    return this.#changeReadiness(model, button.getAttribute("aria-pressed") !== "true");
  }

  async #changeReadiness({ key, combatant }, ready) {
    if (this.#readinessPending.has(key) || !canSetReadiness(combatant) || isReady(combatant) === ready) return;

    this.#readinessPending.add(key);
    this.refresh();
    try {
      if (!await setReadiness(combatant, ready)) throw new Error("Readiness update was canceled");
    } catch (error) {
      console.error("GURPS Combat Oracle | Readiness update failed", error);
      notifyError("changeReadiness", "Foundry could not update your readiness.");
    } finally {
      this.#readinessPending.delete(key);
      this.refresh();
    }
  }

  static #toggleSpells() {
    this.#setPanel("spell", !this.#panels.spell);
    void this.render();
  }

  static #toggleComparison() {
    this.#setPanel("compare", !this.#panels.compare);
    if (this.#panels.compare) this.#focusSection = "compare";
    void this.render();
  }

  static #showRule(event, link) {
    event.preventDefault();
    this.#ruleTopic = link.dataset.rule;
    this.#focusRules = true;
    void this.render();
  }

  static async #toggleRulesLookup() {
    try {
      await game.settings.set(MODULE_ID, GRL_ENABLED, !grlEnabled());
      this.#ruleTopic = null;
      this.refresh();
    } catch (error) {
      console.warn("GURPS Combat Oracle | Rules Lookup setting could not be saved", error);
      warn("toggleRulesLookup", "Foundry could not save your GURPS Rules Lookup preference.");
    }
  }

  static #searchRules(_event, button) {
    if (!searchGRL(button.dataset.query)) warn("searchRules", "GURPS Rules Lookup search is unavailable.");
  }

  static async #openRulePDF(_event, button) {
    try {
      if (await openRulePDF(button.dataset.pdf)) return;
      warn("openRulePDF", "Configure an accessible PDF for this book in the GURPS Game Aid.");
    } catch (error) {
      console.warn("GURPS Combat Oracle | PDF could not be opened", error);
      warn("openRulePDF", "The Game Aid could not open this PDF.");
    }
  }

  static #togglePicker() {
    const { key, pickerKey } = this.#selection();
    if (!key || key !== this.#renderedKey) return;
    this.#pickerKey = this.#pickerKey === pickerKey ? null : pickerKey;
    void this.render();
  }

  static #setFilter(_event, button) {
    const filter = button.dataset.id;
    if (!FILTERS.includes(filter)) return;
    const { pickSpellTarget } = this.#selection();
    this.#update(pickSpellTarget ? { spellFilter: filter } : { filter }, { keepConfirmation: pickSpellTarget });
  }

  static #setTarget(_event, button) {
    this.#nativeTarget.reset();
    this.#chooseTarget(button.dataset.id);
  }

  #chooseTarget(id) {
    const { key, targets, draft, pickSpellTarget } = this.#selection();
    if (!key || key !== this.#renderedKey || this.#busy) return;
    if (pickSpellTarget) {
      if (id && !targets.some(entry => entry.id === id)) return;
      if (id) this.#pickerKey = null;
      this.#update({ spellTargetId: id }, { keepConfirmation: true });
      return;
    }
    if (id === "") {
      this.#update({ targetId: "" });
      return;
    }
    const target = targets?.find(entry => entry.id === id);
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
    const { maneuver, locationId, attackChoices } = model.draft;
    this.#update({ pinned: { attackId: attack.id, maneuver, locationId, attackChoices: readAttackChoices(attackChoices) } });
  }

  static #clearPin() {
    this.#update({ pinned: null });
  }

  static #requestConfirmation() {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#available(model)) return;
    this.#confirmation = model.turn;
    this.#automatic = game.settings.get(MODULE_ID, AUTO_EXECUTE) !== false;
    void this.render();
  }

  static #cancelConfirmation() {
    this.#confirmation = null;
    void this.render();
  }

  static async #restore() {
    const model = this.#selection();
    const maneuver = model.key && this.#confirmedManeuver(model);
    if (!maneuver || model.key !== this.#renderedKey || !this.#canAct(model)) return;
    this.#busy = "Restoring maneuver…";
    void this.render();
    try {
      viewEncounter(model.combat);
      await model.token.setManeuver(maneuver);
    } catch (error) {
      console.error("GURPS Combat Oracle | Restore failed", error);
      warn("restore", "Restore the maneuver in the Game Aid.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  static async #confirm(event) {
    const model = this.#selection();
    if (this.#confirmation !== model.turn || !this.#available(model)) return;
    const prep = bowPlan(model);
    const { autoAttack, autoGrapple, offerAuto } = executionOptions(model.draft, prep);
    const plannedGrapple = autoGrapple && currentGrapple(model);
    const connection = this.#connection;
    const automatic = offerAuto && this.#automatic && !game.paused;
    const plannedAttack = autoAttack && draftAttack(model);
    const wait = waitPlan(model);
    const spell = model.pickSpellTarget && getSpells(model.token.actor).find(item => item.id === model.draft.spellId);
    const cast = spell && castingPlan(model, spell, true);
    if (offerAuto && this.#automatic !== (game.settings.get(MODULE_ID, AUTO_EXECUTE) !== false)) {
      void game.settings.set(MODULE_ID, AUTO_EXECUTE, this.#automatic).catch(() =>
        warn("confirm", "Could not save the execution preference."));
    }
    this.#stopPlot();
    this.#confirmation = null;
    this.#busy = "Applying maneuver…";
    void this.render();
    try {
      viewEncounter(model.combat);
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        await model.token.setManeuver(model.draft.maneuver);
      }
      if (model.token.actor.system.conditions.maneuver !== model.draft.maneuver) {
        throw new Error("Game Aid did not report the selected maneuver as active.");
      }
      const live = this.#selection();
      if (live.turn !== model.turn || live.token !== model.token || !this.#onTurn(live)) return;
      const ownerId = await claimPlan(live);
      if (connection !== this.#connection || this.#selection().turn !== model.turn) return;
      if (wait) {
        const armedWait = await armWait(model, wait.input, wait.attack, ammoFor(model.draft, wait.attack));
        if (!armedWait) throw new Error("Wait could not be saved");
        this.#drafts.update(model.key, { armedWait });
      }
      this.#rememberPlan(model);
      this.#savedPanel = null;
      this.#applied.set(model.key, { turn: model.turn, ownerId, maneuver: model.draft.maneuver, rolled: new Set(),
        guided: game.settings.get(MODULE_ID, "guidedDamage") === true });
      this.#hits.delete(model.key);
      const { casting } = model.draft;
      const progress = cast && !cast.spent && !lostConcentration(model.combat, model.token)
        ? { key: cast.key, round: cast.round, count: cast.count } : null;
      if (progress || casting.progress) this.#drafts.update(model.key, { casting: { ...casting, progress } });
      const whisper = whisperPlan(model);
      const steps = plannedSteps(model.draft);
      if (steps.length) {
        this.#runs.set(model.key, newRun(model.turn, steps));
        this.#drafts.update(model.key, { queue: [] });
        this.#focusSection = "queue";
      }
      this.#checkpoint(model, automatic);
      await whisper;
    } catch (error) {
      console.error("GURPS Combat Oracle | Maneuver confirmation failed", error);
      notifyError("confirm", "The Game Aid could not confirm the maneuver. Check the Combat Tracker and try again.");
      return;
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
    if (!automatic || connection !== this.#connection) return;
    const run = this.#runs.get(model.key);
    if (run?.turn === model.turn) return this.#executeQueue(event, run, "auto");

    // Never continue on a newly selected token, another turn, or a substituted attack.
    const recheck = () => {
      const live = this.#selection();
      if (live.turn !== model.turn || live.token !== model.token || this.#renderedKey !== model.key)
        return "Turn or selection changed. Review the plan.";
      if (game.paused) return "Game paused. Continue manually after play resumes.";
      const block = this.#executionBlock(live);
      if (block) return block;
      if (usesTargetPicker(model.draft.maneuver) && (model.pickSpellTarget ? model.draft.spellTargetId : model.draft.targetId)
        && (!live.target || live.target.token !== model.target?.token))
        return "Target unavailable. Choose a target to continue.";
      if (autoAttack) {
        if (!live.target) return "Choose a target before attacking.";
        if (live.draft.requestDefense && privateRoll(event)) return "Use public rolls or turn off Request defense.";
        const defenseProblem = requestReason(live);
        if (defenseProblem) return defenseProblem;
        const attack = draftAttack(live);
        if (!attack || attack.id !== plannedAttack?.id || attack.label !== plannedAttack.label)
          return "Review the sheet attack before continuing.";
        const effects = attackOptionEffects(live.token.actor, attack, live.draft.maneuver, live.draft.attackChoices);
        const problem = resourceReason(expenditure(live, attack, effects));
        if (problem) return problem;
      }
      if (autoGrapple) {
        const plan = currentGrapple(live);
        if (!plan || plan.ruleset !== plannedGrapple.ruleset || plan.check?.id !== plannedGrapple.check?.id
          || plan.check?.label !== plannedGrapple.check?.label
          || plan.label !== plannedGrapple.label || plan.modifier !== plannedGrapple.modifier) return "Review the changed grappling plan.";
        return this.#grappleReason(live, plan);
      }
      return "";
    };
    const reason = recheck();
    if (reason) return warn("confirm", reason);
    if (prep?.next) {
      for (const step of prep.steps.filter(step => step.enabled && !step.done)) {
        const problem = this.#prepReason(model, step);
        if (problem) return warn("confirm", problem);
      }
    }
    if (model.draft.route) {
      if (!await this.#move(autoAttack)) return;
      const changed = recheck();
      if (changed) return warn("confirm", changed);
    }
    if (prep?.next) {
      for (const step of prep.steps.filter(step => step.enabled && !step.done)) {
        const live = this.#selection();
        const current = bowPlan(live);
        if (current?.key !== prep.key || current.next?.id !== step.id || current.next.skill?.id !== step.skill?.id) {
          return warn("confirm", "Preparation changed. Review the remaining checks in Prep.");
        }
        if (autoAttack) {
          const { reason } = this.#weaponCheck(live, false, live.target.distance);
          if (reason) return warn("confirm", reason);
        }
        if (!await this.#checkPreparation(live, current, event)) return;
        const changed = recheck();
        if (changed) return warn("confirm", changed);
      }
    }
    if (autoAttack) await this.#openWeapon(event, false);
    if (autoGrapple) await this.#rollGrapple(event);
  }

  #grappleReason(model, plan) {
    if (!model.target) return "Choose a visible opponent.";
    if (!plan.check) return "Choose a grappling skill or attribute.";
    const reason = this.#rollWorkflowReason(model);
    if (reason) return reason;
    const { check } = plan;
    if (check.attribute) return GURPS.parselink?.(check.id)?.action ? "" : "Attribute roll unavailable.";
    const system = model.token.actor.system;
    const entry = foundry.utils.getProperty(system, check.path);
    if (!entry || GURPS.findSkillSpell?.(system, check.label, true, false) !== entry) {
      return "The Game Aid cannot identify this skill uniquely. Choose another or use the sheet.";
    }
    return "";
  }

  static #grappleRoll(event) {
    return this.#rollGrapple(event);
  }

  async #rollGrapple(event, model = this.#selection()) {
    if (!model.key || model.key !== this.#renderedKey || !this.#canExecute(model)) return;
    const plan = currentGrapple(model);
    if (!plan || contestMode(model.draft)) return;
    const reason = this.#grappleReason(model, plan);
    if (reason) return warn("rollGrapple", reason);
    const { check, label, modifier } = plan;
    this.#stopPlot();
    this.#busy = `Rolling ${label}…`;
    void this.render();
    try {
      viewEncounter(model.combat);
      const roll = check.attribute ? GURPS.parselink(check.id).action
        : { type: "skill-spell", name: check.label, isSkillOnly: true, isSpellOnly: false };
      model.target.token.setTarget(true, { releaseOthers: true });
      const completion = { rolled: false };
      const success = await performAttack(GURPS, { ...roll, [ROLL_CHECK]: completion, blindroll: rollIsBlind(event),
        desc: `GCO · ${label}`, mod: modifier ? String(modifier) : undefined }, model.token.actor, event);
      if (success === true || completion.rolled) this.#markRolled(model);
      return success === true ? "success" : completion.rolled ? "failure" : null;
    } catch (error) {
      console.error("GURPS Combat Oracle | Grappling check failed", error);
      warn("rollGrapple", "Check the sheet and retry the grappling roll.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  #editPreparation(input) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    const plan = bowPlan(model);
    const step = plan?.steps.find(item => item.id === input.dataset.step);
    if (!step) return;
    const skill = step.skills.find(entry => entry.id === input.value);
    const patch = input.name === "prepEnabled" ? { enabled: input.checked }
      : input.name === "prepSkill" ? { skillId: skill?.id, skillName: skill?.label }
      : { modifier: Number.isSafeInteger(Number(input.value)) ? Number(input.value) : 0 };
    this.#update(updatePreparation(model.draft, plan, step.id, patch));
  }

  static #overridePreparation(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    const plan = bowPlan(model);
    if (!plan?.enabled) return;
    const reset = button.dataset.step === "reset";
    if (!reset && plan.next?.id !== button.dataset.step) return;
    const id = reset ? plan.steps[0].id : plan.next.id;
    this.#update(updatePreparation(model.draft, plan, id, { done: !reset }));
  }

  #prepReason(model, step) {
    if (!step.skill) return `Choose a sheet skill for ${step.label} or mark it complete in Prep.`;
    const reason = this.#rollWorkflowReason(model);
    if (reason) return reason;
    const system = model.token.actor.system;
    const entry = foundry.utils.getProperty(system, step.skill.path);
    if (!entry || GURPS.findSkillSpell?.(system, step.skill.label, true, false) !== entry) {
      return `Check ${step.label} on the sheet. The selected skill is missing or ambiguous.`;
    }
    return "";
  }

  static async #rollPreparation(event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || !this.#canExecute(model)) return;
    const plan = bowPlan(model);
    if (plan?.next && plan.next.id === button.dataset.step) await this.#checkPreparation(model, plan, event);
  }

  async #checkPreparation(model, plan, event) {
    const step = plan.next;
    const reason = this.#executionBlock(model) || this.#prepReason(model, step);
    if (reason) {
      warn("checkPreparation", reason);
      return false;
    }
    this.#stopPlot();
    this.#busy = `Rolling ${step.label}…`;
    void this.render();
    try {
      viewEncounter(model.combat);
      const completion = { rolled: false };
      const result = await performAttack(GURPS, {
        type: "skill-spell", isSkillOnly: true, isSpellOnly: false, name: step.skill.label,
        mod: step.modifier ? String(step.modifier) : undefined, desc: `GCO · ${step.label}`,
        blindroll: rollIsBlind(event), [ROLL_CHECK]: completion
      }, model.token.actor, event);
      if (result !== true && !completion.rolled) return false;
      const done = result === true;
      this.#drafts.update(model.key, updatePreparation(model.draft, plan, step.id, { done, failed: !done }));
      if (!done) warn("checkPreparation", `${step.label} failed. Execution stopped. Review Prep before continuing.`);
      return done;
    } catch (error) {
      console.error("GURPS Combat Oracle | Preparation check failed", error);
      warn("checkPreparation", "Could not complete the preparation check. Review Prep before continuing.");
      return false;
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  static #queueSuggestion(_event, button) {
    const model = this.#selection();
    const { token, key, draft, grid, target, factor } = model;
    if (!key || key !== this.#renderedKey || this.#busy || draft.route || !target || factor === null) return;
    const attack = draftAttack(model);
    const effects = attackOptionEffects(token.actor, attack, draft.maneuver, draft.attackChoices);
    const allowance = draftMoveAllowance(model);
    const preview = approach({ grid, token, target: target.token, allowance,
      weapon: weaponRange(attack, effects.reason ? 0 : effects.extendedReach), toYards: value => value * factor });
    const route = suggestedRoute(token.document, grid, preview);
    if (!route || JSON.stringify(route) !== button.dataset.route) {
      warn("queueSuggestion", "The approach changed. Review the new position before queuing movement.");
      void this.render();
      return;
    }
    const check = assessRoute(token, grid, route, { allowance, factor, preview: true,
      countSpent: Boolean(this.#confirmedManeuver(model)) });
    if (check.reason) return warn("queueSuggestion", check.reason);
    this.#stopPlot();
    this.#focusSection = "move";
    this.#update({ route });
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
      warn("addWaypoint", "Token position changed. Clear the path and plot it again.");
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
      const allowance = draftMoveAllowance(model);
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

  static #playMove() {
    return this.#move(false);
  }

  async #move(autoAttack, firstStep) {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || !this.#canExecute(model) || !model.draft.route) return;
    viewEncounter(model.combat);
    const { key, turn, token, draft, grid, factor } = model;
    const document = token.document;
    const before = position(document);
    const previousMoveId = document.movementHistory?.at(-1)?.movementId;
    const allowance = draftMoveAllowance(model);
    const check = assessRoute(token, grid, draft.route, { allowance, factor, countSpent: true, preview: false });
    if (check.reason) {
      warn("move", check.reason);
      return;
    }
    if (autoAttack) {
      const planned = firstStep ? queueModel(model, firstStep) : model;
      if (!planned.target) return false;
      const measured = distance(grid, check.endpoint, center(planned.target.token));
      const { reason } = this.#weaponCheck(planned, false, measured);
      if (reason) {
        warn("move", `Automatic move stopped. ${reason} Use Play move to move separately.`);
        return;
      }
    }
    this.#stopPlot();
    this.#busy = "Playing move…";
    void this.render();
    let completed = false;
    let reached = false;
    try {
      completed = await document.move(check.waypoints, { showRuler: true });
      await token.movementAnimationPromise;
      reached = completed !== false && samePosition(position(document), { ...before, ...draft.route.points.at(-1) });
    } catch (error) {
      console.error("GURPS Combat Oracle | Movement failed", error);
    } finally {
      const after = position(document);
      const movementId = document.movementHistory?.at(-1)?.movementId;
      const recordedMove = movementId && movementId !== previousMoveId;
      if (completed || recordedMove || !samePosition(before, after)) {
        this.#drafts.update(key, { route: null });
        this.#movement.set(key, { turn, message: reached
          ? "Move complete" : "Move stopped. Attack preview uses the actual position." });
      } else {
        warn("move", "Foundry prevented the move. Check the scene and try again.");
      }
      this.#busy = null;
      if (this.rendered) void this.render();
    }
    return reached;
  }

  #rollReason(model, attack, actual) {
    if (!actual.roll) return actual.reason;
    return this.#weaponWorkflowReason(model, attack);
  }

  #damageReason(model, attack) {
    const reason = weaponManeuverReason(model.draft.maneuver, attack);
    if (reason) return reason;
    if (!model.target) return "Choose a target to roll damage.";
    if (!model.resolvedStep && model.draft.requestDefense) {
      const row = defenseView(model, null, model.combatant);
      if (row && !row.incoming && row.targetId === defenseTarget(model)?.id) {
        if (row.pending) return "Wait for a defense response.";
        if (row.result === "defended") return "Attack defended. Review or close the request.";
      }
    }
    if (!attack || typeof attack.damage !== "string" || !attack.damage.trim()) return "Choose a sheet attack with damage.";
    return this.#weaponWorkflowReason(model, attack);
  }

  #weaponWorkflowReason(model, attack) {
    const reason = this.#rollWorkflowReason(model);
    if (reason) return reason;
    const actor = model.token.actor;
    const entry = foundry.utils.getProperty(actor, `system.${attack.id}`);
    if (GURPS.findAttack?.(actor.system, attack.label, attack.kind === "melee", attack.kind === "ranged") !== entry) {
      return "Use the Game Aid sheet to roll this attack. Its name or mode is ambiguous.";
    }
    return "";
  }

  #rollWorkflowReason({ token }) {
    if (typeof globalThis.GURPS?.performAction !== "function") return "The Game Aid roll workflow is unavailable.";
    if (tokenForActor && tokenForActor(token.actor)?.id !== token.id) return "The Game Aid resolves this linked actor to another token.";
    return "";
  }

  #maneuverActionReason(model, action, special) {
    const { token, target } = model;
    const { actor } = token;
    if (action.id === "target") return target ? "" : "Choose a target for this maneuver.";
    if (action.id === "sheet") return actor.sheet ? "" : "The Game Aid sheet is unavailable.";
    if (action.id === "posture") {
      if (!special.posture) return "Choose a posture.";
      if (actor.system.conditions?.posture === special.posture.id) return "This posture is already active.";
      return typeof actor.replacePosture === "function" ? "" : "The Game Aid posture workflow is unavailable.";
    }
    const rollReason = this.#rollWorkflowReason(model);
    if (rollReason) return rollReason;
    if (action.formula) {
      const roll = GURPS.parselink?.(action.formula)?.action;
      return roll?.path && parseInt(foundry.utils.getProperty(actor.system, roll.path), 10) > 0
        ? "" : `No prepared ${action.formula} score is available.`;
    }
    const spell = action.id === "spell";
    if (spell && pendingConcentration(model.combat, token)) return "Resolve the pending Will−3 concentration check.";
    if (spell && lostConcentration(model.combat, token)) return "Concentration was lost this turn. Start again on your next turn.";
    const selected = spell ? special.spell : special.feint;
    if (!selected) return spell ? "Choose a sheet spell." : "Choose the combat skill for your Feint.";
    if (spell && model.draft.spellTargetId && !target) return "Choose a visible spell target or clear the saved target.";
    if (spell) {
      const cast = castingPlan(model, selected, Boolean(this.#confirmedManeuver(model)));
      const reason = cast.reason || resourceReason(cast.plan) || resourceReason(cast.failure)
        || (cast.resistance && resistanceReason(model));
      if (reason) return reason;
    }
    if (!spell && !target) return "Choose the opponent for your Feint.";
    const sheetEntry = foundry.utils.getProperty(actor.system, selected.path);
    if (!sheetEntry || GURPS.findSkillSpell?.(actor.system, selected.label, !spell, spell) !== sheetEntry) {
      return "Use the Game Aid sheet to roll this entry. Its name is ambiguous or its level is unavailable.";
    }
    return "";
  }

  static async #runManeuverAction(event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey) return;
    const { token, target, draft, combat } = model;
    const liveDefense = defenseActions(token.actor.system?.conditions?.maneuver).find(entry => entry.id === button.dataset.id);
    const action = liveDefense ? (this.#canRollDefense(model) ? liveDefense : null)
      : (this.#canExecute(model) ? maneuverActions(draft.maneuver).find(entry => entry.id === button.dataset.id && !entry.formula) : null);
    if (!action || ["roll", "damage"].includes(action.id)) return;
    if (action.id === "feint" && contestMode(draft)) return;
    const { actor } = token;
    const special = {
      spell: action.id === "spell" && getSpells(actor).find(entry => entry.id === draft.spellId),
      feint: action.id === "feint" && getFeintSkills(actor).find(entry => entry.id === draft.feintSkill),
      posture: action.id === "posture" && getPostures().find(entry => entry.id === draft.posture)
    };
    const reason = this.#maneuverActionReason(model, action, special);
    if (reason) {
      warn("runManeuverAction", reason);
      return;
    }
    this.#stopPlot();
    this.#busy = "Running maneuver action…";
    this.refresh();
    try {
      viewEncounter(combat);
      if (target && ["target", "feint", "spell"].includes(action.id)) {
        await target.token.setTarget(true, { releaseOthers: true });
      }
      if (action.id === "target") return;
      if (action.id === "sheet") {
        await actor.sheet.render(true);
        return;
      }
      if (action.id === "posture") {
        await actor.replacePosture(special.posture.id);
        return;
      }
      const spell = action.id === "spell";
      const roll = action.formula ? GURPS.parselink(action.formula).action : {
        type: "skill-spell", name: (spell ? special.spell : special.feint).label,
        isSpellOnly: spell, isSkillOnly: !spell, desc: spell ? undefined : "Feint"
      };
      if (spell) await this.#castSpell(model, special.spell, roll, event);
      else {
        const completion = { rolled: false };
        const result = await GURPS.performAction({ ...roll, [ROLL_CHECK]: completion, blindroll: rollIsBlind(event) }, actor, event);
        if (action.id === "feint" && (result === true || completion.rolled)) this.#markRolled(model, "feint");
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Maneuver action failed", error);
      notifyError("runManeuverAction", "The Game Aid could not complete this maneuver action.");
    } finally {
      this.#busy = null;
      this.refresh();
    }
  }

  async #castSpell(model, spell, roll, event) {
    const { token, key, draft, target } = model;
    const live = this.#selection();
    if (live.key !== key || live.turn !== model.turn || live.target?.token !== target?.token
      || !token.isOwner || !token.actor.isOwner || !live.pickSpellTarget || draft.spellId !== spell.id
      || token.actor.system.conditions.maneuver !== CONCENTRATE || (game.paused && !game.user.isGM)
      || pendingConcentration(model.combat, token) || lostConcentration(model.combat, token)) return;
    const cast = castingPlan(model, spell, true);
    if (cast.reason || resourceReason(cast.plan) || resourceReason(cast.failure)) return;
    if (cast.resistance && (resistanceReason(live) || privateRoll(event))) {
      return warn("castSpell", "Choose a visible opponent and use public rolls to request resistance.");
    }
    const mode = resourceMode();
    const previous = GURPS.lastTargetedRolls?.[token.id];
    const completion = { rolled: false };
    const blindroll = rollIsBlind(event);
    if (cast.modifier) Object.assign(roll, { mod: String(cast.modifier), desc: "GCO · spell modifiers" });
    const success = await performAttack(GURPS, { ...roll, blindroll, [ROLL_CHECK]: completion }, token.actor, event);
    const last = GURPS.lastTargetedRolls?.[token.id];
    const result = last && last !== previous && last.fromUser === game.user.id
      && [spell.label, spell.label.replace(/\[[^\]]*\]/g, "").trim()].includes(last.thing) ? last : null;
    if (success !== true && !completion.rolled && !result) return;
    this.#compareRoll(model, spell.label, cast.skill, result, event);
    const casting = { ...draft.casting, progress: null, rolled: cast.round };
    const modeKey = game.settings.settings?.has("core.messageMode") ? "messageMode" : "rollMode";
    const hidden = !game.user.isGM && (blindroll || result?.isBlind || ["blind", "blindroll"].includes(game.settings.get("core", modeKey)));
    const id = foundry.utils.randomID();
    const timer = { id, label: spell.label, target: target?.name ?? "",
      duration: cast.duration, due: cast.round + cast.duration, maintain: cast.maintain };
    if (!hidden && success === true && cast.duration && !cast.resistance) casting.active = [...casting.active, timer];
    this.#drafts.update(key, { casting });
    dashboard?.refresh();
    if (cast.resistance && success === true) {
      const current = this.#selection();
      let sent = false;
      try {
        if (result && !result.isBlind && !hidden && !privateRoll(event) && current.key === key && current.turn === model.turn
          && current.target?.token === target?.token && !game.paused && current.combatant.isOwner) {
          sent = await requestResistance(current, id, cast.resistance, result.margin);
        }
      } catch (error) {
        console.warn("GCO | Resistance request failed", error);
      }
      if (sent) {
        this.#drafts.update(key, { casting: { ...casting, requestId: id, pending: cast.duration ? timer : null } });
        this.#focusSection = "resistance";
      }
      if (!sent) warn("castSpell", "Resolve resistance and duration at the table. No timer started.");
    }
    if (!hidden && success === false && cast.failure && result && !result.isBlind && !result.isCritFailure) {
      await this.#recordCosts(model, cast.failure, mode);
    } else if (hidden || success !== true || cast.cost == null) {
      warn("castSpell", "Spell rolled. Resolve this outcome and any FP cost at the table.");
    } else if (!result?.isCritSuccess) await this.#recordCosts(model, cast.plan, mode);
  }

  static async #resistance(event, button) {
    const model = this.#selection();
    if (!this.#canRollDefense(model)) return;
    const live = () => {
      const current = this.#selection();
      if (current.turn === model.turn && current.token === model.token && current.combat.active
        && current.combat.started && (!game.paused || game.user.isGM)) return current;
    };
    const { id, operation } = button.dataset;
    const score = operation === "roll" ? Number(button.closest(".gco-resistance").querySelector("input").value) : null;
    this.#busy = "Resolving resistance…";
    try {
      const result = await resolveResistance(live, button.dataset, score, event);
      if (!result) return warn("resistance", "Check the request, public roll mode and effective resistance score.");
      const casting = model.draft.casting;
      if (["applied", "resisted", "cancelled"].includes(result) && casting.requestId === id) {
        const start = result === "applied" && casting.pending?.id === id;
        const active = start ? [...casting.active, casting.pending] : casting.active;
        this.#drafts.update(model.key, { casting: { ...casting, active, requestId: null, pending: null } });
        if (start) this.#focusSection = "ongoing";
      }
    } catch (error) {
      console.warn("GCO | Resistance", error);
      warn("resistance", "Review the resistance result before retrying.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  static async #activeSpell(_event, button) {
    const model = this.#selection();
    const { key, draft, turn, token } = model;
    const { id, operation } = button.dataset;
    if (!key || key !== this.#renderedKey || this.#busy || turn !== button.dataset.turn || !token.actor.isOwner) return;
    const item = activeSpells(model).find(row => row.id === id);
    if (!item) return;
    const { casting } = draft;
    const shared = timerShared(model.combatant, item);
    if (["dismiss", "share", "unshare"].includes(operation)) {
      if (operation !== "dismiss" && (!this.#advanced || item.expired || shared === (operation === "share"))) return;
      this.#busy = "Updating spell timer…";
      try {
        if (shared || operation === "share") {
          if (!await shareTimer(model.combatant, item, operation === "share")) throw new Error("Timer update rejected");
        }
        if (operation === "dismiss") this.#drafts.update(key, { casting: { ...casting, active: casting.active.filter(row => row.id !== id) } });
      } catch {
        warn("activeSpell", "Could not update the shared timer. Check combatant ownership and retry.");
      } finally {
        this.#busy = null;
        dashboard?.refresh();
        void this.render();
      }
      return;
    }
    if (operation !== "maintain" || !item.dueNow || !this.#canAct(model)) return;
    const plan = spellCost(token.actor, `Maintain ${item.label}`, item.maintain);
    if (resourceReason(plan)) return warn("activeSpell", plan.warning);
    this.#busy = "Maintaining spell…";
    void this.render();
    try {
      if (!await this.#recordCosts(model, plan, resourceMode())) return;
      const active = casting.active.map(row => row.id === id ? { ...row, due: row.due + row.duration } : row);
      this.#drafts.update(key, { casting: { ...casting, active } });
      dashboard?.refresh();
      if (shared && !await shareTimer(model.combatant, active.find(row => row.id === id), true).catch(() => false)) {
        warn("activeSpell", "Spell maintained locally. The shared timer could not be updated.");
      }
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  static async #concentrationCheck() {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || this.#busy) return;
    viewEncounter(model.combat);
    await rollConcentrationCheck(model.combat, model.token);
    this.refresh();
  }

  async #recordCosts(model, plan, mode) {
    const { key, token, draft } = model;
    try {
      if (plan.ready === "ready") {
        this.#drafts.update(key, { readiness: { ...draft.readiness, [plan.key]: "spent" } });
      }
      if (!plan.costs.length || mode === "preview") return true;
      const once = plan.costs.find(cost => cost.once)?.once;
      if (once) this.#drafts.update(key, { effortTurns: { ...draft.effortTurns, [once]: model.turn } });
      const allowed = () => {
        const current = this.#selection();
        return token.actor.isOwner && token.isOwner && current.key === key && !current.foreignPlan
          && current.turn === model.turn && resourceMode() === mode;
      };
      if (!allowed()) throw new Error("Selection, permissions or expenditure setting changed");
      const receipt = await settle(token.actor, plan, mode, async costs => {
        const escape = foundry.utils.escapeHTML;
        const lines = costs.map(cost => `<li>${escape(cost.name)} · ${cost.before} − ${cost.amount} = ${cost.before - cost.amount}</li>`);
        const approved = await foundry.applications.api.DialogV2.confirm({
          window: { title: "Confirm deductions" }, rejectClose: false,
          content: `<p>${escape(token.actor.name)} · ${escape(plan.label)}</p><ul>${lines.join("")}</ul>`
            + (plan.variable ? "<p>Check the quantity against the Game Aid prompt. Skip and adjust manually if different.</p>" : ""),
          yes: { label: "Deduct" }, no: { label: "Skip" }
        });
        return approved === true && allowed();
      }, allowed);
      if (receipt.changes.length) {
        receipt.id = foundry.utils.randomID();
        receipt.turn = model.turn;
        receipt.actorId = token.actor.uuid;
        this.#receipts.set(key, receipt);
      }
      if (receipt.notes.length) {
        warn("recordCosts", receipt.notes.join(" "));
        const run = this.#runs.get(key);
        if (run?.running) run.pause = true;
      }
      return !receipt.notes.length;
    } catch (error) {
      // The native roll has completed. A bookkeeping failure must not retry it.
      console.error("GURPS Combat Oracle | Resource check failed", error);
      warn("recordCosts", "Roll completed. Verify deductions on the sheet before continuing.");
      const run = this.#runs.get(key);
      if (run?.running) run.pause = true;
    }
  }

  static async #undoResources(_event, button) {
    const { key, token } = this.#selection();
    const receipt = this.#receipts.get(key);
    if (!key || key !== this.#renderedKey || this.#busy || !receipt || receipt.id !== button.dataset.id
      || receipt.actorId !== token.actor.uuid || resourceMode() === "preview") return;
    this.#busy = "Restoring resources…";
    try {
      const once = receipt.changes.find(cost => cost.once)?.once;
      if (await undoExpenditure(token.actor, receipt, () => this.#selection().key === key && resourceMode() !== "preview")) {
        this.#receipts.delete(key);
        const { effortTurns } = this.#drafts.get(key);
        if (once && effortTurns[once] === receipt.turn) this.#drafts.update(key, { effortTurns: { ...effortTurns, [once]: "" } });
      }
      else warn("undoResources", "Resources changed. Review the current sheet before correcting it manually.");
    } catch (error) {
      console.error("GURPS Combat Oracle | Resource undo failed", error);
      warn("undoResources", "Could not complete the undo. Check the sheet.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  static async #rollWeapon(event, button) {
    const model = this.#selection();
    const damage = button.dataset.action === "damage";
    if (this.#applied.get(model.key)?.guided && (damage || this.#damageReview(model))) return;
    return this.#openWeapon(event, damage, model);
  }

  #damageReview(model) {
    const hit = this.#hits.get(model.key);
    if (!hit || hit.turn !== model.turn || (hit.defense && defenseResult(model, hit.defense) !== "success")) return null;
    const wait = hit.reaction && currentWait(model.combat, model.combatant);
    if (hit.reaction && wait?.id !== hit.reaction) return null;
    const base = wait ? reactionModel(model, wait) : model;
    if (!base) return null;
    const live = queueModel(base, hit.step);
    const attack = draftAttack(live);
    const reason = queueStepReason(live, hit.step)
      || (live.token.actor !== hit.source || live.target.token.actor !== hit.recipient || attack?.damage !== hit.formula
        ? "Sheet or target changed. Resolve manually." : this.#weaponWorkflowReason(live, attack));
    return { hit, live, attack, reason };
  }

  static async #resolveDamage(event, button) {
    const model = this.#selection();
    const { id, operation } = button.dataset;
    if (!model.key || model.key !== this.#renderedKey) return;
    const review = this.#damageReview(model);
    if (review?.hit.reaction ? game.paused || !this.#canRollDefense(model) : !this.#canExecute(model)) return;
    if (!review || review.hit.id !== id || !["roll", "skip", "defended"].includes(operation)) return;
    const { hit, live, attack, reason } = review;
    const run = hit.index == null ? null : this.#runs.get(model.key);
    if (run?.running || (hit.defense && operation === "defended")) return;
    if (operation === "roll" && reason) return warn("resolveDamage", reason);
    this.#busy = "Resolving damage…";
    void this.render();
    try {
      if (operation === "roll") {
        viewEncounter(model.combat);
        live.target.token.setTarget(true, { releaseOthers: true });
        // Game Aid's attackdamage wrapper reparses the sheet and drops the planned location.
        const parsed = GURPS.parselink?.(hit.formula)?.action;
        if (!["damage", "deriveddamage"].includes(parsed?.type)) {
          return warn("resolveDamage", "Use the sheet for this damage formula, then skip damage here.");
        }
        const action = { ...parsed, hitlocation: parsed.hitlocation || hit.step.locationId,
          att: foundry.utils.getProperty(hit.source, `system.${attack.id}`), blindroll: rollIsBlind(event) };
        // Attack costs have already been resolved. Send only the damage adjustment.
        delete action.costs;
        if (hit.bonus) Object.assign(action, { mod: String(hit.bonus), desc: "GCO damage" });
        const rolled = await GURPS.performAction(action, hit.source, event, [live.target.name]);
        if (rolled !== true) return warn("resolveDamage", "Damage not confirmed. Check chat before retrying.");
      }
      this.#hits.delete(model.key);
      if (run) {
        if (hit.defense) {
          run.results.push("success");
          run.defense = null;
        } else if (operation === "defended") run.results[hit.index] = "defended";
        run.message = "Choose Next or Resume to continue.";
      }
    } catch (error) {
      console.error("GURPS Combat Oracle | Damage failed", error);
      warn("resolveDamage", "Check chat before retrying or skipping damage.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  #weaponCheck(model, damage, measured) {
    const { token, target, draft } = model;
    const attack = draftAttack(model);
    const location = getHitLocations(target?.token.actor).find(entry => entry.id === draft.locationId);
    const effects = attackOptionEffects(token.actor, attack, draft.maneuver, draft.attackChoices);
    if (damage) return { attack, reason: this.#damageReason(model, attack) };
    const actual = forecast(model, attack, location, draft.maneuver, measured, effects);
    const resources = attack && expenditure(model, attack, effects);
    return { attack, resources, effects, roll: actual.roll, handoff: actual.roll?.handoff,
      reason: resourceReason(resources) || requestReason(model) || this.#rollReason(model, attack, actual) };
  }

  #reactionReason(model, live) {
    if (!live) return "Use the original planner session or resolve at the table.";
    if (model.token.actor.system.conditions?.maneuver !== "wait") return "Wait is no longer active on the sheet.";
    if (!live.target) return "Prepared target unavailable.";
    const attack = draftAttack(live);
    if (!attack || attack.label !== model.draft.armedWait.label) return "Prepared attack changed. Resolve at the table.";
    if (bowPlan(live)?.next) return "Preparation incomplete. Resolve at the table.";
    return this.#weaponCheck(live, false, live.target.distance).reason;
  }

  static async #waitAction(event, button) {
    const model = this.#selection();
    const { combat, combatant, key, turn, token } = model;
    const { id, revision, operation } = button.dataset;
    if (!key || key !== this.#renderedKey || this.#busy || game.paused || turn !== button.dataset.turn) return;
    const row = waitControls(model);
    if (!row || row.id !== id || row.revision !== revision) return;
    this.#busy = "Updating Wait…";
    void this.render();
    try {
      if (operation === "sheet" && row.execute && row.response === "ready") return await token.actor.sheet.render(true);
      if (["approve", "reset", "declare", "dismiss", "finish"].includes(operation)) {
        await transition(combat, combatant, row, operation);
        return;
      }
      if (operation !== "execute" || !row.execute || row.response !== "attack") return;
      if (model.draft.armedWait?.requestDefense && privateRoll(event)) {
        warn("waitAction", "Use a public roll for shared defense, or resolve the reaction at the table.");
        return;
      }
      const reason = this.#reactionReason(model, reactionModel(model, row));
      if (reason) return warn("waitAction", reason);
      const claim = await transition(combat, combatant, row, "claim");
      if (!claim) return;
      const latest = this.#selection();
      const live = latest.key === key && latest.turn === turn && reactionModel(latest, claim);
      if (!live || game.paused || (live.draft.requestDefense && privateRoll(event)) || this.#reactionReason(latest, live)) {
        await transition(combat, combatant, claim, "retry");
        return warn("waitAction", "Wait changed. Review the reaction again.");
      }
      const result = await this.#openWeapon(event, false, live, claim);
      this.#busy = "Saving reaction…";
      await transition(combat, combatant, claim, result ? "finish" : "retry");
      if (result?.defense && !this.#hits.has(key)) ui.notifications.info("Review the defense result and resolve damage in the Game Aid.");
      if (result === "success" && !privateRoll(event)) ui.notifications.info("Reaction succeeded. Resolve defense and damage at the table.");
    } catch (error) {
      console.error("GURPS Combat Oracle | Wait failed", error);
      warn("waitAction", "Check roll history and the Wait status before retrying.");
    } finally {
      this.#busy = null;
      void this.render();
    }
  }

  async #openWeapon(event, damage, model = this.#selection(), claim = null) {
    if (model.key !== this.#renderedKey) return;
    if (claim) {
      const row = currentWait(model.combat, model.combatant);
      if (row?.revision !== claim.revision || row.state !== "resolving" || this.#onTurn(model) || game.paused) return;
    } else if (!this.#canExecute(model)) return;
    if (isGrappling(model.draft)) return;
    const { token, target } = model;
    const prep = !damage && bowPlan(model);
    if (prep?.next) return warn("openWeapon", `Complete ${prep.next.label} first.`);
    const { attack, resources, effects, roll, handoff, reason } = this.#weaponCheck(model, damage, target?.distance);
    if (reason) {
      warn("openWeapon", reason);
      return;
    }
    const defender = !damage && model.draft.requestDefense && defenseTarget(model);
    if (defender && privateRoll(event)) {
      warn("openWeapon", "Use public rolls or turn off Request defense.");
      return;
    }
    this.#stopPlot();
    this.#busy = damage ? "Opening Game Aid damage…" : "Opening Game Aid attack…";
    void this.render();
    try {
      viewEncounter(model.combat);
      target.token.setTarget(true, { releaseOthers: true });
      const action = {
        type: damage ? "attackdamage" : "attack", name: attack.label, orig: attack.label,
        isMelee: attack.kind === "melee", isRanged: attack.kind === "ranged", blindroll: rollIsBlind(event)
      };
      if (!damage) {
        const guided = claim ? Boolean(defender) : this.#applied.get(model.key)?.guided;
        const hit = guided && captureDamage(model, attack, effects);
        const run = this.#runs.get(model.key);
        if (hit && claim) hit.reaction = claim.id;
        if (hit && !claim && run?.running) hit.index = run.results.length;
        action.itemPath = `@system.${attack.id}`;
        const mode = resourceMode();
        const prepared = defender && !claim && pendingFeint(model);
        const feint = prepared && prepared.targetId === defender.id ? prepared : null;
        let penalty = 0;
        const previous = GURPS.lastTargetedRolls?.[token.id];
        const completion = { rolled: false };
        const success = await performAttack(GURPS, { ...action, ...handoff, [ROLL_CHECK]: completion }, token.actor, event);
        const result = GURPS.lastTargetedRolls?.[token.id];
        const rolled = result && result !== previous && result.fromUser === game.user.id && result.thing === attack.name;
        if (success === true || rolled || completion.rolled) {
          if (rolled) this.#compareRoll(model, attack.label, roll.skill, result, event);
          if (!claim) this.#markRolled(model);
          if (feint) {
            try {
              const latest = this.#selection();
              const current = latest.turn === model.turn && pendingFeint(latest);
              if (current?.id === feint.id && current.revision === feint.revision && await spendFeint(latest, feint)) {
                penalty = feint.amount;
              } else warn("openWeapon", "Feint changed. Check the defense modifier with the GM.");
            } catch (error) {
              console.warn("GCO could not record the Feint", error);
              warn("openWeapon", "Attack rolled. Resolve the Feint manually and clear it before another roll.");
            }
          }
          this.#hits.delete(model.key);
          await this.#recordCosts(model, resources, mode);
          if (prep?.enabled) this.#drafts.update(model.key, updatePreparation(model.draft, prep, prep.steps[0].id, {}));
          const rollMode = game.settings.settings?.has("core.messageMode") ? "messageMode" : "rollMode";
          if (guided && !game.user.isGM && (action.blindroll || (rolled && result.isBlind)
            || ["blind", "blindroll"].includes(game.settings.get("core", rollMode)))) {
            warn("openWeapon", "Blind roll completed. Ask the GM to resolve the outcome.");
            return "unresolved";
          }
        }
        if (defender && success === true) {
          // The attack is already spent. Never offer a retry for a failed flag write.
          try {
            const live = this.#selection();
            if (rolled && !result.isBlind && !privateRoll(event) && live.turn === model.turn && live.token === token) {
              const selected = live.targets.find(item => item.token === target.token);
              const defense = await sendDefense({ ...live, target: selected, draft: model.draft }, defender.id, roll, result.isCritSuccess === true, claim?.id, penalty);
              if (defense) {
                if (hit) this.#hits.set(model.key, { ...hit, defense });
                this.#focusSection = "defense";
                return { defense };
              }
            }
          } catch (error) {
            console.error("GURPS Combat Oracle | Defense request failed", error);
          }
          warn("openWeapon", "Attack rolled. No defense request was confirmed. Resolve it manually.");
          return "unresolved";
        }
        if (hit && success === true) this.#hits.set(model.key, hit);
        return success === true ? "success" : rolled || completion.rolled ? "failure" : null;
      } else await GURPS.performAction(action, token.actor, event, [target.name]);
    } catch (error) {
      console.error("GURPS Combat Oracle | Weapon roll failed", error);
      if (claim) throw error;
      notifyError("openWeapon", damage ? "The Game Aid could not open the damage roll."
        : "The Game Aid could not open the attack roll.");
    } finally {
      this.#busy = null;
      if (this.rendered) void this.render();
    }
  }

  static #turnReview(_event, button) {
    const model = this.#selection();
    if (!model.key || model.key !== this.#renderedKey || model.turn !== button.dataset.turn || !this.#onTurn(model)) return;
    const { operation, key } = button.dataset;
    this.#reviewTurn = null;
    if (operation === "toggle") this.#checklistOpen = this.#checklistOpen === model.turn ? null : model.turn;
    if (operation === "handled" && this.#advanced && this.#checklist(model)?.rows.some(row => row.key === key)) {
      const prior = this.#turnOverrides.get(model.key);
      const handled = prior?.turn === model.turn ? prior.handled : new Set();
      if (!handled.delete(key)) handled.add(key);
      this.#turnOverrides.set(model.key, { turn: model.turn, handled });
    }
    void this.render();
  }

  static async #endTurn(_event, button) {
    const model = this.#selection();
    if (model.key !== this.#renderedKey || model.turn !== button.dataset.turn || !this.#canEndTurn(model)) return;
    const list = this.#checklist(model);
    if (button.dataset.review && !list.ending) return;
    if (list.pending.length && (!list.ending || button.dataset.review !== list.signature)) {
      this.#reviewTurn = model.turn;
      this.#focusSection = "finish";
      void this.render();
      return;
    }
    this.#reviewTurn = null;
    this.#confirmation = null;
    this.#stopPlot();
    this.#busy = "Ending turn…";
    void this.render();
    try {
      viewEncounter(model.combat);
      await advanceTurn(model.combat);
      this.#finishedTurn.set(model.key, turnStamp(model.combat, model.key));
      await this.#changeReadiness(model, false);
    } catch (error) {
      console.error("GURPS Combat Oracle | Could not end turn", error);
      notifyError("endTurn", "Foundry could not advance initiative. Check the Combat Tracker.");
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
  game.settings.register(MODULE_ID, AUTO_EXECUTE, {
    name: "Execute plans automatically", scope: "user", config: true, type: Boolean, default: true,
    hint: "After confirmation, play queued movement and start planned checks or a direct attack. Damage and End turn stay manual."
  });
  if (game.system.id !== "gurps") return;
  dashboard = installDashboard((token, section) => {
    planner ??= new TurnPlanner();
    return planner.showCombatant(token, section);
  }, (combat, combatant) => activeSpells({ combat, combatant, draft: drafts.get(draftKey(combat, combatant)) }));
  game.settings.register(MODULE_ID, "injuryMode", {
    name: "Injury assistance", scope: "world", config: true, restricted: true, type: String,
    choices: INJURY_MODES, default: "assisted", onChange: () => planner?.refresh(),
    hint: "Manual hides injury prompts. Assisted offers checks and status buttons. Automatic also applies prone and physical stun after failed checks and clears stun on recovery. Rolls require a click."
  });
  Hooks.on("preUpdateCombat", stampTurn);
  Hooks.on("preUpdateActor", captureInjury);
  game.settings.register(MODULE_ID, "waitMode", {
    name: "Wait triggers", scope: "world", config: true, restricted: true, type: String,
    choices: WAIT_MODES, default: "assisted", onChange: () => planner?.refresh(),
    hint: "Manual uses declarations. Assisted suggests reactions. GM approval requires a ruling. Reactions always require a click."
  });
  game.settings.register(MODULE_ID, "guidedDamage", {
    name: "Guide damage rolls", scope: "user", config: true, type: Boolean, default: true,
    hint: "Pause after successful attacks to review damage. Turn off for manual damage and uninterrupted queues. Applies to newly confirmed plans."
  });
  game.settings.register(MODULE_ID, RESOURCE_MODE, {
    name: "Resource expenditure", scope: "world", config: true, restricted: true, type: String,
    default: "confirm", choices: RESOURCE_MODES, onChange: () => planner?.refresh(),
    hint: "Handle FP and linked inventory after completed rolls. Variable shot counts always require confirmation before deduction."
  });
  game.settings.register(MODULE_ID, GRL_ENABLED, { scope: "user", config: false, type: Boolean, default: true });
  game.settings.register(MODULE_ID, GRAPPLING_RULESET, {
    name: "Grappling ruleset", scope: "world", config: true, type: String, restricted: true,
    choices: GRAPPLING_CHOICES, default: "basic",
    hint: "Choose grappling references. Technical Grappling also shows control points. Choose solo checks or shared contests in the planner.",
    onChange: () => planner?.refresh()
  });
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
    if (game.user.isGM) controls.tokens.tools.gcoDashboard = {
      name: "gcoDashboard", title: "GCO · Combat dashboard", icon: "fa-solid fa-list-check", order: 91,
      button: true, onChange: dashboard.open
    };
    controls.tokens.tools[MODULE_ID] = {
      name: MODULE_ID, title: "GURPS Combat Oracle", icon: PLANNER_ICON, order: 90, button: true,
      onChange: openPlanner
    };
  });
  Hooks.on("controlToken", (token, controlled) => planner?.refresh(token, controlled));
  Hooks.on("targetToken", (user, token, targeted) => planner?.targetChanged(user, token, targeted));
  Hooks.on("refreshToken", (token, flags) => planner?.refreshTargetHighlight(token, flags));
  Hooks.on("renderCombatTracker", renderTrackerReadiness);
  Hooks.on("canvasTearDown", () => planner?.clearCanvas());
  Hooks.on("updateUser", () => {
    planner?.refresh();
    dashboard.refresh();
  });
  for (const hook of ["userConnected", "canvasReady", "sightRefresh", "visibilityRefresh", "renderCombatTracker", "pauseGame",
    "combatTurnChange", "createCombat", "updateCombat", "deleteCombat", "createCombatant", "updateCombatant",
    "deleteCombatant", "createToken", "updateToken", "deleteToken", "updateActor", "createItem", "updateItem",
    "deleteItem", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "updateScene", "updateWall",
    "createWall", "deleteWall", "createRegion", "updateRegion", "deleteRegion", "createRegionBehavior",
    "updateRegionBehavior", "deleteRegionBehavior", "updateSetting", "moveToken"]) {
    Hooks.on(hook, (...args) => {
      if (hook === "renderCombatTracker") dashboard.tracker(...args);
      if (hook === "updateCombatant") {
        const changes = args[1] ?? {};
        const fields = changes.flags?.[MODULE_ID];
        if (fields && Object.keys(changes).every(key => ["flags", "_id"].includes(key))
          && Object.keys(changes.flags).length === 1 && Object.keys(fields).length
          && Object.keys(fields).every(key => ["actionLease", "-=actionLease"].includes(key))) {
          dashboard.refresh(true);
          return;
        }
      }
      const geometry = ["sightRefresh", "visibilityRefresh", "updateWall", "createWall", "deleteWall", "moveToken"].includes(hook)
        || (hook === "updateToken" && Object.keys(args[1] ?? {}).every(key => ["x", "y", "rotation", "elevation"].includes(key)));
      if (!geometry) dashboard.refresh();
      if (hook === "updateActor") notifyInjury(...args);
      if (hook === "updateCombatant") {
        notifyWait(...args);
        notifyContest(...args);
        notifyResistance(...args);
        notifyDefense(...args);
      }
      if (["updateToken", "moveToken", "updateCombat", "updateActor", "createActiveEffect", "updateActiveEffect"].includes(hook)) {
        void detectWait(hook, ...args).catch(error => console.warn("GURPS Combat Oracle | Wait detection failed", error));
      }
      if (geometry) planner?.refreshScene();
      else planner?.refresh();
    });
  }
});

Hooks.once("ready", async () => {
  if (game.system.id !== "gurps") return;
  for (const name of ["disconnect", "connect"]) game.socket?.on?.(name, () => {
    planner?.connectionChanged();
    dashboard.refresh();
  });
  const systemFile = path => new URL(`../../../systems/gurps/module/${path}`, import.meta.url).href;
  const [movement, lengths, tokens, actions, modifiers] = await Promise.allSettled([
    import(systemFile("actor/move.js")), import(systemFile("data/common/length.js")), import(systemFile("utilities/token.js")),
    import(systemFile("token-actions.js")), import(systemFile("actor/effect-modifier-popout.js"))
  ]);
  if (movement.status === "fulfilled") currentMove = movement.value.currentMove;
  if (modifiers.status === "fulfilled") getSizeModifier = modifiers.value.getSizeModifier;
  if (tokens.status === "fulfilled") tokenForActor = tokens.value.getTokenForActor;
  if (actions.status === "fulfilled") {
    nativeTokenActions = actions.value.TokenActions;
    installManeuverTracking(nativeTokenActions);
  }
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
