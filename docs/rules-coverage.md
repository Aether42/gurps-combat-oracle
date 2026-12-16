# GCO rules coverage · dev.40

This audit follows a player from drafting a turn to resolving the result. It covers the workflows exposed by GCO and the gaps reported during play. It measures implementation against the [module guide](../README.md) and repository tests. It does not certify every GURPS rule, supplement or Game Aid configuration.

**Dev.40 adds [beta feedback](../README.md#beta-feedback) to the planner and GM dashboard.** Chrome checks used simulated Foundry documents. Label routing was checked with a simulated GitHub CLI. Live multiplayer and hosted issue submission remain open.

## Reading the inventory

Each row describes one observable behavior. **Implemented** means that behavior is available. **Partial** means one or more steps still need assistance. **Missing** identifies a proposed capability with no current workflow. **Game Aid responsibility** marks an intentional integration boundary. **Intentionally manual** marks a table decision. The last two categories do not count as unfinished work.

Of 39 workflows, 24 are implemented, 8 are partial, none are missing, 4 belong to the Game Aid or Foundry, and 3 are intentionally manual. These counts describe this inventory only.

### Planning and initiative

| Workflow | Status | What happens in dev.40 |
|---|---|---|
| Maneuver selection and confirmation | Implemented | Reads the active registry, applies the chosen maneuver and checks the reported result. Custom entries can lack dedicated actions. |
| Private drafts, favorites and repeat | Implemented | Restores inputs and checks target availability. Saved plans do not replay completed rolls. |
| Target selection and movement preview | Implemented | Lists visible tokens, supports native targeting, plots routes and rechecks the live path before movement. |
| Movement execution and collisions | Game Aid responsibility | GCO hands the path to Foundry for actual movement and rechecks position after it stops. |
| Multi-step execution | Implemented | Conditional steps, explicit public requests, pauses, retries, skips and cancellation preserve completed steps. |
| Extra action entitlement | Intentionally manual | A queue describes intended rolls. The GM determines whether the actor may take them. |
| Aim, Evaluate and Concentrate | Implemented | Shows native progress, tracks interruptions and offers a pending concentration check. |
| Ready and Suppression Fire | Game Aid responsibility | The maneuver action opens the sheet. GCO tracks local readiness separately. |
| Wait triggers and approvals | Implemented | Manual, assisted and GM approval modes support declared triggers, off-turn responses and resets. |
| Defense and damage after a Wait hit | Implemented | An opted-in public hit links to a separate request and off-turn damage review. Resolve it before advancing initiative. |
| Checklist and end-turn review | Implemented | Tracks reminders and rechecks pending steps, including changed shared outcomes, before advancing. |
| Recovery and concurrent owners | Partial | Turn markers, renewable reservations and browser checkpoints reduce repeats. The GM can release a stranded turn. Interrupted or concurrent writes still require chat and balance checks. **QA** |

Evidence • [Planner](../scripts/planner.mjs) · [Queue](../scripts/action-queue.mjs) · [Wait](../scripts/wait.mjs) · [Turn synchronization](../scripts/turn-sync.mjs) · [Movement tests](../test/movement.test.mjs) · [Saved plan tests](../test/saved-plans.test.mjs) · [Turn flow tests](../test/turn-flow.test.mjs)

### Attacks, defenses and resources

| Workflow | Status | What happens in dev.40 |
|---|---|---|
| Forecast and modifier handoff | Implemented | Combines sheet values, location, movement, range, choices and bucket entries. A matching tagged line counts once, and item paths match exactly. |
| Native modifier recognition | Partial | Recognizes localized keys, custom tags and overlapping attack penalties. Advanced compares reported public scores. Unrecognized labels and private modifiers require review. |
| Attack option selection | Implemented | The registry covers Rapid Strike, Telegraphic, Deceptive, Dual-Weapon, Off-Hand, Defensive, both Committed forms, Prediction Shot, Pop-Up, Rapid Fire and five effort options. Compatibility and world settings limit combinations. |
| Consequences across multiple rolls | Partial | The planner forecasts individual rolls. Some form restrictions, multiple hits and individual defense outcomes still need table review. |
| Fast-Draw and Quick Ready planning | Implemented | Ordered preparation checks support cancellation, retries, manual results and per-entry progress. |
| Readiness, linked inventory and FP | Implemented | Preview, confirm and automatic modes check balances. Undo checks the latest receipt against current values. |
| Attack comparison | Implemented | Compares a pinned plan with the draft using available defense and armor data. Hidden details can limit the estimate. |
| Shared defense requests | Implemented | Public matched attacks can request a response. Tracks defense use, retreat and GM rulings. Private rolls stay outside the shared workflow. |
| Item-specific defense penalties | Game Aid responsibility | Generic defense prompts defer item-specific entries to the native dialog. |
| Guided damage | Implemented | Captures the successful step, waits for defense where requested, rechecks the target and allows rolling or skipping damage. |
| Applying damage to HP | Game Aid responsibility | GCO opens the damage workflow and observes subsequent HP changes. It does not deduct HP for an attack. |

Evidence • [Option registry](../scripts/gurps.mjs) · [Modifiers](../scripts/attack-modifiers.mjs) · [Defense](../scripts/active-defense.mjs) · [Comparison](../scripts/attack-comparison.mjs) · [Modifier tests](../test/attack-modifiers.test.mjs) · [Preparation tests](../test/preparation.test.mjs) · [Resource tests](../test/resources.test.mjs)

### Contests, grappling and injury

| Workflow | Status | What happens in dev.40 |
|---|---|---|
| Shared contests | Implemented | Quick and Regular modes support responses, retries, ties and GM rulings. Private roll settings are rechecked before publishing dice results. |
| Feint to defense | Implemented | Confirm a table-approved penalty for one opponent and one shared follow-up. The initiator can clear it or let it expire. |
| Grappling ruleset selection | Implemented | Basic Set, Martial Arts and Technical Grappling change guidance, references and available tracking controls. |
| Hold, pin, arm lock and release | Implemented | Owners can confirm eligible record changes against the original hold revision. Shared records survive turns. |
| Control points and penalties | Partial | Tracks agreed changes and optional penalties. The table determines the award and confirms applicability. |
| Judo Throw and Takedown | Partial | After an initiator win, the opponent reviews posture and the holder confirms retention, release or agreed CP spending. Solo and exceptional outcomes remain manual. |
| Injury capture and stun | Implemented | HP losses create reviews in assisted and automatic modes. GCO can record results and apply or clear supported conditions. |
| Shock and exceptional wounds | Partial | Combines eligible pending estimates, detects native entries and supports GM overrides. Sheet locations prompt review. Trait exceptions and later changes to queued shock remain manual. |
| Consciousness and recovery | Partial | Prompts for consciousness and physical stun recovery. Native unconsciousness takes precedence over the local recovery reminder. The GM decides when to wake. |
| Survival and exceptional rulings | Intentionally manual | The GM adjudicates severe outcomes and exceptions. Advancing initiative does not decide these outcomes. |

Evidence • [Contests](../scripts/contests.mjs) · [Holds](../scripts/grapple-state.mjs) · [Injury](../scripts/injury.mjs) · [Checklist](../scripts/turn-checklist.mjs) · [Grappling tests](../test/grappling.test.mjs) · [Dashboard tests](../test/dashboard.test.mjs) · [Turn flow tests](../test/turn-flow.test.mjs)

### Spells and reference material

| Workflow | Status | What happens in dev.40 |
|---|---|---|
| Casting and concentration | Implemented | Consecutive turns, target changes, interruptions, measured times and manual overrides feed the casting plan. |
| Spell resistance handoff | Implemented | Public margin requests, target rolls or waivers and GM rulings feed a single caster confirmation before a timer starts. |
| Energy accounting | Partial | Final costs and optional ordinary failure costs use the FP workflow. Hidden rolls, critical failures and alternative energy sources remain manual. |
| Maintenance and timer sharing | Implemented | Tracks local durations, renewal, dismissal and opt-in timing flags for the GM dashboard. |
| Spell effects and exceptions | Intentionally manual | The table decides what takes effect and how to represent it. A timer does not create a Foundry effect. |
| Rules lookup | Implemented | Optional GRL integration links matching terms and configured references. The planner can run without GRL. |

Evidence • [Casting](../scripts/spellcasting.mjs) · [Resistance](../scripts/resistance.mjs) · [Maneuver effects](../scripts/maneuver-effects.mjs) · [References](../scripts/rules-lookup.mjs) · [Spell tests](../test/spell-plan.test.mjs) · [Interruption tests](../test/maneuver-effects.test.mjs)

## Prioritized backlog and acceptance checks

| Order | Proposed work | Acceptance check |
|---|---|---|
| 41 | Verify beta reports and refine diagnostics | Review a consented public report, verify category labels and confirm the diagnostic codes help reproduce the problem. |
| Live QA | Playtest the planner and dashboard in Foundry | Check simultaneous prompts, queue progress, targeting and GM intervention in a crowded encounter. Record pauses and verify fixes on separate clients. |
| Live QA | Check multiplayer resistance and costs | Use separate caster, target and GM clients. Test waiver, GM override, reconnect, simultaneous replies and lost drafts. Verify one charge and at most one timer. |
| Live QA | Verify native roll details in live play | Compare localized tags, custom entries, hidden modifiers and multi-attack rolls against chat and the Advanced comparison. |
| QA | Run before beta and after each shared workflow change | Follow the [three-session checklist](../README.md#three-session-multiplayer-check) in a test world. Include a refresh, permission change and initiative rollback. Compare chat, sheet balances and shared flags on all clients. |

For regression testing, run `node --test` from the repository root. The fixtures exercise module logic and simulated documents. Confirm native dialog behavior, network timing and real sheet updates in Foundry separately.
