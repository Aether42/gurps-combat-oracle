# GURPS Combat Oracle

GURPS Combat Oracle is a standalone Foundry VTT module for the GURPS 4th Edition Game Aid (`gurps`). Players can prepare a maneuver and compare attack rolls while another combatant acts.

## Installation in Foundry

1. Install the [GURPS 4th Edition Game Aid](https://foundryvtt.com/packages/gurps) and create or open a GURPS world. This development build targets Foundry VTT 13.351 and the 14 series with Game Aid 0.18.27 or later. See the verification scope below.
2. In Foundry Setup, open **Add-on Modules → Install Module**. Paste the [manifest URL](https://raw.githubusercontent.com/Aether42/gurps-combat-oracle/master/module.json) into **Manifest URL** and click **Install**.
3. Launch the world. As GM, open **Game Settings → Manage Modules**, enable **GURPS Combat Oracle**, and apply the change.
4. Press **O** to open or close the planner, or open the scene’s **Token Controls** and click the crossed-swords icon labeled **GURPS Combat Oracle**. To change your shortcut, open **Game Settings → Configure Controls → GURPS Combat Oracle → Toggle Turn Planner**.

For manual installation, extract a developer ZIP or a ZIP from [GitHub Releases](https://github.com/Aether42/gurps-combat-oracle/releases) into `Data/modules/gurps-combat-oracle/` under Foundry’s **User Data Path** and restart Foundry. From a source checkout, copy `module.json`, `scripts/`, `styles/`, and `templates/` there. `module.json` should sit directly inside `gurps-combat-oracle/`.

## Beta feedback

1. Click the speech bubble beside **Advanced** in the planner or GM dashboard. You can also open **? → Report feedback** in the planner.
2. Choose **Bug**, **Rules**, **Usability**, **Suggestion** or **Performance**. Start with a short summary for the issue title, then describe what you expected, what happened and how to reproduce it.
3. Check the preview. **Include diagnostics** adds versions, role, view, combatant count, selected settings and, in the planner, the maneuver and current step. Up to five warning or error codes from the past ten minutes can appear. GCO keeps these codes in memory and excludes notification text, character names, chat and world data from automatic diagnostics.
4. **Open GitHub** sends the draft in a URL that may appear in browser history. Remove private details first. Sign in, review and submit on GitHub to publish the issue. **Copy report** lets you share it with your GM without an account. If the draft is too long for a link, copy it, choose **New issue** and paste the title and body into the matching template.

You can also [file an issue directly](https://github.com/Aether42/gurps-combat-oracle/issues/new/choose). Keep the category prefix in the title so GitHub Actions can apply the beta-feedback label and the category label when the issue opens. Suggestions use the enhancement label.

## First turn in dev.40

See the [rules coverage audit](docs/rules-coverage.md) for supported workflows, manual decisions and the proposed work for dev.41.

**Basic** keeps the maneuver, target, attack, hit location and roll chance together. Open **More options** for grappling, defense requests, preparation and links to the full editors. Costs, tracked readiness, warnings and queued steps appear when relevant. For spells, use **Adjust time, costs and modifiers**. Switching views keeps your draft. Movement is optional. **?** opens a short guide for the current maneuver. The shortcut beside **Review plan** takes you to the next choice, such as a missing target or a path that needs attention.

When several decisions are pending, **Basic** groups defenses, spell resistance, injuries and contests above the plan. Select a group to switch between them. **Advanced** shows all pending decisions together and groups attack options by purpose. Follow the progress indicator during execution. Collapsing the queue keeps the next step visible and skips previews for later steps. Confirmation still reviews the full plan.

Hover over a token and press **T** (or your Foundry targeting shortcut) to set the current draft target. Opening the planner with one eligible target fills an empty target slot. A saved target stays in place until you change it. With multiple targets selected, the planner waits until one remains. Untargeting a linked token clears that draft selection. Queued rolls keep their own targets.

**Target** opens the optional filters and token list. Picking here leaves Foundry’s selection alone until the roll. In **Advanced**, use the buttons above the draft to jump between sections. A check mark means a choice is set. From Basic, **More options → Modifiers**, **Compare** and **Edit queue** open the corresponding Advanced sections.

The top strip shows whose turn it is, whether the game is paused, and where the draft is saved. **Ready** shares your status with the table. You can still edit your draft. The controls at the bottom stay visible as you scroll.

In **Basic**, **Play move** appears after confirmation when you have a plotted path. After a completed attack, the button changes to **Roll again** so you can distinguish a repeat roll from the next step. If a queue is waiting for a shared result, use **Review queued step** to inspect it, skip it or cancel the remaining steps.

In **Advanced**, click the heading to collapse or expand **Resources**, **Action queue** or **Attack options**. The navigation buttons reopen folded sections. GCO remembers these choices and the comparison and spell panels in this browser for your user and world. Folding a section preserves its settings. A refresh during the same turn keeps the visible section in place when possible.

- While waiting, choose a maneuver and target. **Suggested approach** shows a possible position. Choose **Use suggested path** to copy the preview into your draft, or **Plot path** to draw your own. Both leave the token in place.
- On your turn, choose **Review plan**. Review the target, movement, action, roll forecast and whisper destination. **Keep editing** returns to the draft. **Execute plan** applies the maneuver, sends the configured summary, plays any queued path and starts the action queue or the single planned roll. Damage and **End turn** stay manual.
- For step-by-step play, uncheck **Execute automatically** and choose **Confirm maneuver**. GCO remembers your choice on confirmation. You can also change **Execute plans automatically** in the module settings. While paused, confirmation only applies the maneuver and sends the summary. Resume and use the action buttons to continue.
- Read **roll success** as the chance of passing the attack roll. For the chance of landing a hit after defense, open **Advanced → Attack comparison** and choose a defense. An unknown score leaves the landing odds blank. **No active defense** explicitly assumes no defense.
- Before confirmation, the forecast names the position it uses. After confirmation, the action bar uses the token’s current position. Review the skill breakdown and check **Resources** before adjusting FP yourself.

### Saved plans

**Repeat last turn** loads the last plan you confirmed for this actor, including its original queue, manual modifiers and any path that still fits. Opening or canceling a review leaves the previous repeat plan in place. Loading replaces the editable draft. It leaves Foundry targeting, movement and dice alone until you confirm.

1. Set up a draft and choose **Favorites** above **Maneuver**. Enter a name and choose **Save favorite**. Basic remembers targets, preparation choices and conditional queue steps. It leaves out plotted paths and manual situational modifiers.
2. Choose a favorite to load it. GCO checks saved targets against visible tokens in the same scene. If a target is missing, choose a replacement for the indicated steps. Steps that originally shared a target stay grouped. Review the updated forecast, resource warnings and route before confirming.
3. In **Advanced**, choose whether to keep targets, include the queue, keep manual modifiers or save a path. With targets off, a single target slot uses your current valid draft target. Multiple slots prompt separately. A saved path needs the same scene, starting position and a valid movement preview.
4. To edit a sequence, load the favorite and make changes in **Advanced → Queue**. Return to **Favorites → Manage → Update from draft** to replace the saved plan with the current inputs and checked settings. **Rename**, **Duplicate** and **Delete** also appear under **Manage**.

Favorites and repeat history are private to this browser, world, user and actor across encounters. Tokens using the same base actor share that actor's library. If browser storage fails, new saves last only for the session. GCO uses current sheet values, active effects, inventory and spell timers. It never reloads previous dice results, completed preparation checks or deductions.

### Turn checklist

On your turn, **Basic** highlights one pending decision above the maneuver menu. Select the reminder to reach its controls. Injury checks already have their own card. With no pending work or upcoming effect expiration, Basic adds nothing to the planner.

Open **Advanced → Turn checklist** to review checks, movement, remaining rolls, spell upkeep, maneuver progress, active grapples and timed effects together. **Handled** silences a reminder locally for the current turn. **Restore** brings it back. Neither changes a condition, pays a cost, completes a roll or updates another player's checklist. Use the original controls to record a shared result.

The checklist uses GCO records and the Game Aid effects available on your actor. It can show modifier text and remaining time when the source provides them. Initiative estimates use the current turn order. Foundry and the Game Aid still manage expiration. Rolls made outside GCO may need to be marked handled.

**End turn** advances immediately when there is no outstanding work. Otherwise, choose an item to return to its controls, choose **Keep playing** to close the review or choose **End anyway** to advance without resolving the listed work. If a queued defense or contest outcome changes while the review is open, review the updated result before choosing **End anyway** again. Changing initiative directly in Foundry bypasses this review.

### Guided damage

**Guide damage rolls** is on by default for each player. Change it in module settings before confirming a plan. Turning it off keeps the previous manual damage buttons and lets queues run through successful attacks.

1. With **Request defense on success**, wait for **Hit**. A successful defense suppresses the damage prompt. The GM can correct a ruling before damage is rolled. Without a request, resolve defense at the table. Choose **Defended** if the defense succeeds.
2. Check the original attack, target, hit location and damage. Choose **Roll damage** to send the roll to the Game Aid or **Skip damage** to keep the hit and handle damage separately. Canceling the dialog keeps the review open. Check chat before retrying. If the target or sheet entry becomes unavailable, resolve manually and skip.
3. The Game Aid handles damage cards and injury application. For supported formulas GCO includes the displayed damage adjustment once. Check the modifier bucket for duplicates. A location specified by the sheet formula takes precedence. Handle complex formulas, half damage, critical effects and multiple hits at the table. Blind results are for the GM to resolve.
4. Choose **Next** or **Resume** for remaining steps. **Defended** follows the failure branch. Rolling or skipping damage follows the success branch. Damage never repeats the attack or its resource deductions. The review can survive a same-tab refresh during this turn. If the target or sheet changed, resolve it manually.

### Injury assistance

After applying injury in the Game Aid, open **Combat Oracle** for the affected combatant. The review appears above **Maneuver** and works off turn. GCO uses HP changes in a started encounter. It never deducts HP or rolls a check just because HP changed.

The GM chooses **Game Settings → Configure Settings → GURPS Combat Oracle → Injury assistance**.

| Mode | Behavior |
| --- | --- |
| Manual | Disable injury capture and hide prompts. Existing pending reviews stay saved. |
| Assisted (default) | Offer the next check, then let the player apply prone and physical stun or clear stun on recovery. |
| Automatic | Also apply missing prone and physical stun on an ordinary failed knockdown check and clear physical stun on successful recovery. This includes results recorded in Advanced. |

1. **Review the HP loss.** Each HP reduction counts as a separate possible hit. More than half maximum HP prompts a major wound check. A sheet edit can also trigger review. Choose **Dismiss injury** for a correction, combined damage resolved at the table or a hit already handled in the Game Aid. Dismissing leaves HP and conditions alone.
2. **Check knockdown and shock.** Choose **Roll HT**, or use **Adjust or record** for a signed HT modifier or a table ruling. Advanced also allows a special knockdown check on smaller injuries. The HP update does not identify location, traits or individual hits within one change. Verify these with the GM. Use public rolls for GCO checks and review the Game Aid modifier bucket first.
3. **Queue shock for next turn** sends one entry for the pending hits in the same round and initiative window. GCO adds their individual estimates up to −4 and keeps separate wound checks. Use it before the affected combatant starts their next turn. In Advanced, open **Pending injuries** to dismiss individual corrections first. **Save location** records a sheet location for the current hit and shows what to review. Enter any HT adjustment yourself. The GM can confirm a different shock total from 0 to 4, with 0 waiving shock. If shock is already active or queued, review any difference in the Game Aid, including later hits.
4. **Review consciousness and recovery** on the affected turn. At 0 HP or below, check before acting or mark the check handled when exempt. Physical stun recovery belongs at the end of a Do Nothing turn. A failed recovery is prompted again next round. GCO tracks unconsciousness as an encounter reminder. The GM handles survival, severe consequences and waking at the table. **Mark conscious** clears the GCO reminder.

Combatants' owners and the GM share pending checks through actor flags. Coordinate who rolls. A new hit or turn change during a roll can leave it pending for manual review. The planner does not enforce a maneuver or block initiative. See Basic Set pp. 419–420 and 423 and the [official combat cards](https://www.sjgames.com/ill/img/retailerimages/Munchkin%20OTD/Game%20Support/GURPS/GURPS_Fourth_Edition_Combat_Cards.pdf).

### Resources and expenditure

The GM chooses **Resource expenditure** in the module settings. **Confirm deductions** is the default. It asks before updating FP or a linked carried item after a completed attack. **Preview only** leaves the sheet untouched. **Automatic** deducts fixed amounts without a prompt. Variable shot counts still require confirmation because the Game Aid can ask for a different quantity. If the displayed amount differs, choose **Skip** and reconcile it manually.

1. Check **Resources** under the selected attack. For ammunition, choose the corresponding carried stack or leave **Track manually** selected. Each queue step remembers its own stack. The forecast includes all remaining steps, even conditional ones. A shortfall warns in Preview and stops the affected step in either deduction mode. GCO never automatically makes a balance negative.
2. To track equipment readiness, set the entry to **Ready**. A completed roll changes it to **Needs Ready**. Restore it in Resources on the attack or Ready maneuver when the table agrees. **Untracked** disables the check. This state and bow preparation are local to the combatant’s draft and persist across turns and reloads. They do not change sheet equipment flags or tracker readiness.
3. A completed hit or miss uses the planned quantity. Canceled rolls, skipped steps, preparation checks and damage rolls cost nothing. GCO charges per-strike FP once per completed attack and tracks per-turn options separately in the current browser. Spell costs follow the casting workflow below. Movement alone and actions taken outside GCO require manual accounting.
4. GCO compares sheet values before and after a roll and checks again before writing. A changed balance is left alone. Review skipped deductions before resuming a queue. Use one client per acting combatant to avoid simultaneous updates.
5. **Undo last deduction** restores only the most recent GCO sheet changes for this combatant in the current browser session. It requires unchanged balances and the same inventory entry. It does not rewind dice, preparation, readiness, or any other module’s deductions.

### Action queue

In **Advanced**, leave **Action queue** empty for the usual single action. To plan several rolls under one maneuver, choose a target, sheet entry, hit location and options, then **Add attack**. Change the draft and add the next roll. Only the steps listed in the queue run.

- **Add × 2** creates two copies for Dual-Weapon Attack or All-Out Attack (Double). Rapid Strike uses the chosen count for the shortcut, up to 20 copies at once. Choose **Load**, edit a copy’s target, mode or modifiers, then click **Replace** on that row. Use the arrows to reorder steps. Add individual rolls for any extra attacks the GM allows. GCO does not grant attacks or verify entitlement.
- Each step can run **Always**, **After success**, **After failure**, or **Pause before**. Conditions use the preceding step’s roll or contest outcome. A successful attack check can still be defended. A tie or skipped step satisfies neither success nor failure.
- **Execute automatically** plays queued movement once and checks each step against the current target, sheet and position. Enabled bow preparation runs before each applicable roll. **Pause queue** stops after the current dialog. **Next** advances a single check or step. **Resume** continues until a pause, interruption or the end. After a canceled attack, choose **Retry**, **Skip step** or **Cancel remaining**. With guided damage off, use **Roll damage** on the matching successful row after resolving defense.
- For **All-Out Attack (Feint)**, choose a skill and shared contest, add the Feint first, then add the follow-up attack. For **Attack**, you can mix grappling checks and direct attacks. A shared check stops for **Roll & request**. Review both rolls, apply any agreed changes, and choose **Next** or **Resume** before closing the contest. A repeat remains linked. Closing or replacing the contest early leaves the step unresolved. Skipping it does not close the shared request.
- Draft steps are private and survive browser reloads. Changing maneuvers sets the queue aside until you switch back or clear it. Confirmation consumes the draft queue.

### Reconnecting during a turn

Use the same Foundry account, server and browser profile. Reopen the planner and select the same combatant. With local storage available, GCO restores the confirmed maneuver, completed queue steps and any pending damage review for the current turn. The queue stays paused. If local storage is unavailable, recovery depends on the original tab’s session storage. If GCO detects newer progress in another tab, reload the older tab before continuing. Check chat, position and resource balances after an interruption. Choose **Retry** if the roll never happened, **Skip step** if the table already resolved it, or **Cancel remaining**. Use **Resume** to run the remaining steps.

When you confirm a player-owned turn, a combatant flag identifies the confirming user and turn. Another session needs the matching local checkpoint to continue. Shared replies and GM rulings remain available. The GM and other owners share a short reservation while a planner action runs. GCO renews it during long dialogs. If another owner is acting, let them finish and check chat before trying again. A reservation left by a disconnected client expires after two minutes. This reduces overlapping actions but cannot guarantee a single roll across network interruptions. Keep one client in charge of each combatant.

Rewinding initiative starts a fresh turn and clears earlier Wait prompts from view. Re-arm any Wait the table wants to keep. Old defense requests and confirmed queues cannot resume on the revisited turn. GCO also invalidates earlier contest and spell requests after a rewind. Moving initiative back does not undo sheet changes or chat rolls.

### Wait and reactive actions

Choose **Wait** and select a trigger and response. Use **Table declaration** for conditions the group judges manually. For a visible target, GCO can also watch for movement, a maneuver change or the start of that target’s turn. An optional condition tells the table what to check. GCO does not interpret the text.

The GM sets **Wait triggers** in world settings.

| Mode | Trigger handling |
| --- | --- |
| Manual | The player or GM chooses **Declare trigger**. |
| Assisted (default) | Supported events prompt the waiting player. Manual declaration is also available. |
| GM approval | Detected events and player declarations need **Approve trigger**. A GM declaration counts as approval. |

1. For **Attack**, select the sheet entry, hit location and a signed modifier. The target may still be out of range when you plan. Confirm Wait, then end your turn normally. This saves the response separately from your next draft. The shared combatant flag includes the trigger, condition, target ID, response type and status. Keep private information out of the condition. The attack selection, modifier, location and inventory link stay in your browser draft. For a visible combatant, enable **Request defense and review damage on a public hit** before confirming Wait to link the reaction to shared defense. This opt-in includes damage review even when **Guide damage rolls** is off.
2. On a possible trigger, select the waiting token and open GCO. For GM review, the GM selects that token too. Choose **Keep waiting** for a false alarm or **Dismiss Wait** to abandon the response. The GM can also mark a reaction resolved. The event observer runs on the user’s connected client in the relevant scene. If a hook is missed, use **Declare trigger**.
3. **Confirm & roll** checks the target, range, readiness, resources and sheet again before opening the Game Aid attack. With sharing off, resolve defense and damage at the table. A canceled roll leaves the response available. For **Ready**, open the sheet and complete the action there. For Ready or a table ruling, choose **Resolved at table** when finished.
4. With sharing on, a verified public hit opens an incoming **Wait** request for the defender. A critical hit bypasses the defense prompt. After **Hit**, return to the waiting token in the original tab to roll or skip damage. **Defended** suppresses damage. A GM can correct the result before damage. Reopening a pending review in the same tab does not repeat the attack or costs.
5. Reactions never advance initiative or pause another player’s movement. Coordinate the interruption at the table. An unused Wait expires at the waiting combatant’s next initiative, even across a round boundary. If a client disconnects during a reaction, check chat before the GM resolves or resets it.

### Active defense requests

1. Select a visible opponent in the same encounter. Enable **Request defense on success** under the attack and hit location. The choice is saved in the draft and captured separately for each queued attack. Leave it off for private rolls or table-managed defense.
2. Roll publicly through GCO. A successful, matched Game Aid attack opens a shared request. A critical success shows **Hit** and bypasses the prompt. A miss or canceled roll sends nothing. If GCO cannot verify or save a completed attack, resolve it manually and check chat before rolling again.
3. The defending player or GM selects the responding token and opens GCO. Under **Incoming attack**, review the effective scores and success chances for **Dodge**, **Parry** and **Block**. Each row shows the sheet score, adjustments and uses. Enter any missing defense modifiers before rolling, or choose **No defense**. Canceling keeps the request and edits open.
4. Both sides see **Hit** or **Defended**. The GM can override or clear a ruling. Resolve any damage prompt before closing the request. If a queue is still waiting for the ruling, choose **Next** or **Resume** before closing. A hit satisfies **After success** and a defended roll satisfies **After failure**. Requests expire when initiative changes.

GCO checks the active maneuver, available sheet scores and Game Aid limits. It displays the greater of the native defense count and GCO’s recorded uses since the defender’s last turn. Coordinate who rolls. The table handles exceptions, multiple defenses against one attack and multi-hit outcomes.

- **Retreat** previews +3 for Dodge or a fencing parry and +1 for other parries or Block, subject to enabled Game Aid options. Check **Fencing parry** against the sheet. GCO checks attack type, maneuver restrictions and prior GCO retreats against another attacker. Confirm available space and eligibility at the table and move the token separately. A completed defense records the retreat even on failure.
- **Repeat parry** multiplies the editable penalty by the recorded parry count. Only enable it when those uses apply to this parry. Check item-specific penalties in the Game Aid dialog. GCO holds back the extra penalty when it detects an existing penalty with automatic tags enabled.
- **Posture** and **Other defense** take signed whole numbers. Other defense always adds to the forecast. These edits apply only to this request in this browser. Native dialog choices and item-specific adjustments can change the final score.

Requests use shared encounter flags independently of plan whispers. They store participant IDs, whether the attack is ranged, the attack outcome and defense adjustments, the response, retreat source and use counts. GCO does not copy private sheet scores into those flags. Closing a request removes it from the planner. Each source has its own request. The defender keeps distinct replies for overlapping requests during the current turn and use counts for the defense cycle. Finish Wait damage before advancing initiative.

### Judo and grappling

The GM can select **Basic Set** (default), **Martial Arts**, or **Technical Grappling** under **Game Settings → Configure Settings → GURPS Combat Oracle → Grappling ruleset**. This changes the references shown for each action across the world.

1. Choose **Attack**, open **More options** in Basic and enable **Grappling** and select a visible opponent. The **Grapple** shortcut opens the action panel. Turning Grappling off restores the regular attack options.
2. Choose **Grapple**, **Judo Throw**, **Takedown**, **Pin**, **Break Free** or **Arm Lock**. Review the relevant rule links or use the listed topics if GRL is unavailable. Martial Arts includes Basic references. Technical Grappling includes control point and contest references.
3. Check the suggested sheet entry or choose a skill, ST or DX. For example, Judo Throw suggests the named technique when available, then Judo. Enter the signed adjustment agreed at the table, excluding modifiers already supplied by the Game Aid. Changing the action clears the previous modifier. The percentage estimates your own roll before bucket and tagged effects. It does not predict winning a contest.
4. Review eligibility and distance with the GM. With **Solo · Game Aid**, **Execute plan** plays queued movement and opens one check for your character. For a separate roll button, clear **Execute automatically** before confirming. Choose a shared contest below when the table calls for one.

### Shared contests

1. In **Grappling**, **Feint** or **All-Out Attack (Feint)**, choose a visible opponent in the encounter and select your check. Set **Resolution** to **Quick Contest** or **Regular Contest**. Leave it on **Solo · Game Aid** for a private roll or ordinary defense.
2. Confirm the maneuver, check your effective score and click **Roll & request**. Automatic movement can still run first. GCO uses Foundry 3d6 and shares both scores and rolls as encounter data, independent of the plan whisper. Private roll modes block shared rolls. The initiator uses the selected sheet level plus any grappling modifier. Game Aid bucket and tagged adjustments do not apply.
3. Use public rolls for shared contests. If the roll becomes private before the result is saved, GCO leaves it unpublished. The opponent’s owner or GM selects the responding token and opens GCO. Under **Contests**, enter the effective score including modifiers and choose **Roll response**, even off turn. The GM can respond for an NPC.
4. Both participants see the rolls, margins and result. Quick Contests compare success, then margins. Equal margins with the same success status tie. In a Regular Contest, when both succeed or both fail, the initiator can choose **Roll next attempt** when the table is ready. This starts a fresh pair of rolls.
5. Use **GM ruling** to choose either winner or a tie, or clear the ruling to restore the calculated result. Check special cases and action-specific effects at the table. For a winning Grapple or Break Free, select the holder to **Confirm grapple** or **Confirm release**. A ruling never changes a hold by itself. Changing a ruling after applying a hold requires a manual correction.
6. After the initiator wins a shared **Judo Throw** or **Takedown**, review both participants before closing. The opponent can **Confirm prone** using the Game Aid or acknowledge an existing posture. The initiator can **Keep hold** if one was recorded. Advanced allows keeping the current posture, releasing a hold or spending agreed CP in Technical Grappling. Reducing CP to zero leaves the hold in place. The GM can reopen a decision. Correct earlier changes on the sheet or in active holds. Resolve special outcomes, solo rolls and stale holds at the table.
7. The initiator or GM can **Close contest** to clear the panel and allow a new request. Each combatant can initiate one open contest and respond to several. Requests survive reloads. A closed request’s last reply can remain on the responding combatant until replaced. No contest advances initiative or adjusts control points automatically.

### Carry a Feint into defense

1. Win a shared Feint contest. Agree on the penalty with the GM. On the initiating token, enter the positive amount under **Penalty** and choose **Confirm Feint**. The planner shows the opponent, signed adjustment and expiry. The encounter stores the confirmed amount. Only one Feint can be pending per initiator.
2. Use **Request defense on success** for the follow-up. For a queued All-Out Attack (Feint), enable it **before adding the follow-up attack**, and confirm the Feint before choosing **Resume**. Closing a contest preserves the confirmed adjustment. Closing before the queue accepts the contest result still interrupts that step.
3. GCO applies the penalty to the next shared attack by this initiator against this opponent. Another target, a Wait reaction or a canceled roll leaves it available. A completed attempt spends it even on a miss. A matching native Feint entry takes precedence. Check the defense breakdown before rolling.
4. GCO keeps a standalone Feint through the end of the initiator’s next turn. An All-Out Attack (Feint) adjustment lasts through the current turn. Rewinding initiative, changing the GM ruling or choosing **Clear Feint** invalidates the pending adjustment. Once a defense request exists, handle later corrections on that request. For a private or table-managed follow-up, apply the agreed adjustment manually and clear it here.

### Active grapples

After the table confirms a hold, select **Attack → Grappling → Grapple**, choose a visible opponent in the encounter and click **Record grapple**. Rolling alone never creates or removes a hold. Both participants see **Active grapples** across turns, maneuver changes and reloads. Each holder can track multiple opponents, including mutual holds.

- **Plan follow-up** opens the action selector for that opponent. **Plan Break Free** selects the holder and Break Free. These shortcuts edit the draft before confirmation and reset the grappling check and modifier.
- Open **Conditions and follow-ups** on a hold you control. Record or clear **Pin** and **Arm Lock** independently. Both sides see active conditions. The shortcuts skip conditions already recorded. The full action menu remains available for exceptions. Releasing the hold clears its conditions.
- In **Technical Grappling**, use **+1**, **−1**, or enter a nonnegative whole number and click **Set**. Each direction has its own control point total. Switching rulesets hides the totals and preserves them.
- The holder’s owner or GM can edit points and click **Release** when the hold ends, including after a successful escape. Zero points leaves the record active.

Records are shared encounter data stored as flags on the holding combatant. Only visible pairs appear in the planner. Removing a combatant removes its links from view. A new encounter starts empty.

### Applying a contest result

Select the holder after a win. Confirm a Pin or Arm Lock on an existing hold, or use **Confirm with CP** to create a Technical Grappling hold with the agreed points. For an existing hold, use **Add CP** after a Grapple win. After Break Free, the holder can **Reduce CP** or **Confirm release**. Enter the change, not the new total. The planner applies one change per result and checks the hold and ruleset again before saving. Resolve the CP award separately from the contest margin.

### Optional hold penalties

When the selected opponent holds your character, review the checkbox under **Modifier**. Enable it only if the check uses the indicated attribute and the penalty is missing. The planner combines it with your manual modifier for the forecast, solo roll and shared contest. Changing the hold invalidates the selection.

- **Basic Set** and **Martial Arts** offer the standard −4 DX adjustment. Check any technique or location exceptions with the GM. [Basic and Technical Grappling comparison](https://gamingballistic.com/2014/11/16/raw-grappling-and-technical-grappling-2/)
- **Technical Grappling** offers −1 ST per complete pair of CP and the corresponding DX adjustment at ST 10. Enter scaled DX penalties at other strengths manually. [Control points and attribute scaling](https://gamingballistic.com/2017/04/26/less-technical-grappling-gurps/)

For skill checks, confirm that the skill uses DX before opting in. GCO uses one selected hold. It leaves combined holds, location effects, posture and character sheet changes to the table.

### Multi-step plans for bows

1. Select a bow entry for an attack and open **More options** in Basic, or choose the **Ready** maneuver and pick a bow in **Prep**. The separate **Ready** status by the portrait only shares readiness with the table.
2. Enable **Fast-Draw**, **Quick Ready**, or both. GCO looks for an unambiguous Fast-Draw (Arrow) or Quick Ready skill on the sheet. For a different table rule, select the appropriate sheet skill and enter a signed modifier. No default penalty is assumed. Each percentage describes that check alone, before the Game Aid adds bucket or tagged effects.
3. Choose **Review plan**. Automatic execution plays queued movement, runs pending checks in order and starts a direct attack if one was planned. The Ready maneuver runs preparation alone. To control each roll, uncheck **Execute automatically** and use the action buttons after confirmation. Game Aid checks can consume bucket entries, so reserve attack-only adjustments for the attack.
4. A failure or cancellation stops automatic execution. Earlier successes carry forward. Use **Retry** when your table allows it or **Mark complete** for an outcome resolved separately. **Reset progress** clears results and keeps your choices. Editing a check clears its result and later results.

Progress belongs to the combatant and bow entry in the current browser draft. It carries between turns in the encounter. Canceling the attack preserves the checks. A completed GCO attack resets them, including on a miss. For attacks resolved elsewhere, use **Reset progress**. Use **Resources** to link a carried ammunition stack.

### Attack modifiers

The forecast starts with sheet skill and lists the adjustments before the final skill cap. **GCO sends** shows the part of the calculation passed with the attack. GCO recalculates this after confirming the maneuver and moving. The amount can change as the Game Aid activates the maneuver.

- Open **Attack options** for light and visibility, cover, concealment, attacker and target posture, size and melee close combat. Enter signed whole numbers for adjustments missing from the forecast. Pins and queued attacks retain their own values.
- For ranged attacks enter **Target speed** in yards per second. GCO adds speed to the measured distance for the configured range table and applies only the change in penalty. Speed does not change physical distance or maximum range. Leave the field blank if speed is already accounted for.
- The breakdown separates plan, sheet, target and bucket entries. When GCO recognizes a matching native category, it skips that planned adjustment and displays a warning. Matching relies on labels and available tags. Check custom or translated labels and private target effects in the Game Aid dialog. **Other skill modifier** always adds to the total, so enter only the remaining difference.
- The forecast includes the current Modifier Bucket. A sheet modifier with several matching tags counts once per line. Item-specific tags must match the entire sheet entry path. When automatic tagged modifiers are enabled, GCO skips old tagged bucket entries and previews matching actor, item and observable target effects, including shock, posture, size, Aim and Evaluate. Unobservable target effects can still affect the Game Aid roll. With automatic tags off, use the bucket or the manual field for these effects.
- Advanced shows **Forecast and Game Aid** for each public attack or spell this turn when the native result provides an effective score. The comparison stays local. Check chat for dialog edits and private modifiers. Each attack rechecks the live bucket. Recognized Rapid Strike, Dual-Weapon Attack and off-hand penalties suppress the corresponding planned penalty. Localized GURPS keys and custom tags help identify matching rows. Review unfamiliar labels and separate stacked entries manually.
- GCO sends hit location, planned skill adjustments and any missing maneuver or range adjustment. The Game Aid supplies its own tagged modifiers and asks for shots on multi-shot attacks. Choose the forecast shot count in that prompt. Damage bonuses, defense penalties and FP are separate from this attack roll.
- Example using skill 14, Telegraphic Attack (+4), a visibility bucket entry (−2) and a manual adjustment (−1) gives skill 15. GCO sends +3. The Game Aid already has the −2. Cancel the dialog and retry to check that the original bucket entry remains and the +3 appears once.
- **End turn** lets you review outstanding actions before advancing initiative, even if you skip confirmation. A failed advance keeps the current turn available for another attempt.

## When execution stops

Automatic movement follows only a path you queued. For a direct attack, GCO checks the planned endpoint before moving and checks the actual position again before starting the attack. A blocked or shortened path, a lost target, a changed turn or a pause stops the sequence. Check the message under the action buttons, correct the issue and continue manually. If the live maneuver changed, **Restore maneuver** reapplies the confirmed choice without repeating the whisper, movement or roll.

With an empty queue, confirmation can start one direct attack. A confirmed queue runs its listed steps until a pause or decision. Shared contests require an explicit public roll. Casting and defense responses use their own controls. If you want to adjust the Modifier Bucket before starting the roll, use step-by-step play.

## Queued movement

1. With your combatant open in the planner, click **Plot path**. Click the map to add a waypoint, or grab the token and drag its translucent preview to a destination. Release on the map to add that waypoint to the draft. The real token stays in place. Use **Undo waypoint** or **Clear path** to revise the route. Click **Done plotting** or press Escape to leave plotting mode. The path stays in your browser draft and appears as an overlay on your map.
2. For step-by-step movement, choose **Review plan**, clear **Execute automatically** and choose **Confirm maneuver**. A target or route can be added after confirming. **Play move** checks the path against current walls, terrain cost, and remaining Move before sending it to Foundry’s native movement workflow. If the token moved since you plotted, clear the path and plot again from its current position.
3. Check the attack forecast after the move. It uses the actual position if Foundry stops the token before the planned endpoint. In step-by-step mode, use **Roll attack**. It selects the draft target in Foundry and opens the Game Aid attack workflow from the current position with the calculated skill adjustment.

Paths stay on the token’s current level and elevation. You can plot and play a path with no draft target. A target and an in-range sheet attack are required for **Roll attack**.

After a hit, click **Roll damage** to use the Game Aid’s normal sheet damage workflow. **End turn** advances initiative in Foundry’s Combat Tracker, then marks your combatant **Unready**. You can draft your next turn while the next combatant acts.

Confirming a plan whispers a summary to the GMs by default. In **Game Settings → Configure Settings → GURPS Combat Oracle**, set **Confirmed plan whisper** to **Off** or choose **Whisper to a named user** and enter their Foundry username in **Plan whisper recipient**.

The queued route shows the selected draft maneuver’s Move allowance. For a standing character with Move 7 and a one-yard Step, a four-yard route exceeds **Attack** and fits **Move and Attack**. Choose **Change maneuver** to jump to the same **Maneuver** menu used in both views. The Game Aid’s live maneuver changes when you confirm the plan. At that point playback and the remaining-movement display count movement already spent this turn.

The **Maneuver** menu in either view lists the Game Aid’s enabled choices, including optional maneuvers enabled by the GM. Choose a specific All-Out Attack or All-Out Defense form. GCO confirms the maneuver on your turn in the active encounter, including while paused. Resume the game to move, roll, or perform a maneuver action.

### Maneuver actions

- **Attack** and the applicable All-Out Attack forms offer separate attack and damage rolls. **Move** offers queued movement, and **Do Nothing** offers **End turn**.
- **Feint** and **All-Out Attack (Feint)** use the selected sheet combat skill. Choose a solo check or shared contest. Resolve any follow-up attack separately.
- **Concentrate** tracks the selected spell across turns. Review the estimated costs, roll through the Game Aid when ready, then resolve spell effects at the table.
- **Aim** and **Evaluate** can set the planned target. **Wait** prepares a reaction for explicit confirmation off turn. **Ready** and **Suppression Fire** open the Game Aid sheet for their actions.
- **Change Posture** applies the selected posture through the Game Aid. **All-Out Defense** forms offer their corresponding defense rolls while the maneuver is active, including on an opponent’s turn.

### Multi-turn maneuver progress

GCO displays the Game Aid’s current Aim bonus, completed Concentrate turns, and Evaluate bonus. Attempting a Dodge, Parry, or Block spoils Aim and leaves Evaluate intact. While Concentrating, finishing the defense roll prompts a Game Aid **Will−3** check. Success preserves the accumulated turns. Failure clears them, prevents the interrupted turn from earning credit, and stops casting until the next turn. The roll leaves the current maneuver and initiative in place.

Closing the defense dialog before rolling leaves progress as it was. Closing the Will−3 dialog keeps the check pending. Use **Roll Will−3** in GCO to retry it before rolling the planned spell. [Steve Jackson Games GURPS Combat Cards, pp. B364–366](https://www.sjgames.com/ill/img/retailerimages/Munchkin%20OTD/Game%20Support/GURPS/GURPS_Fourth_Edition_Combat_Cards.pdf#page=3)

## Attack comparisons

1. In **Advanced**, select a target, sheet attack, and hit location, then expand **Attack comparison**. Click **Pin draft** and change the attack, location, maneuver, or attack options to compare with the pin. The pin saves the options, Rapid Strike count, and mastery setting and uses the current target and live scene when you return.
2. Choose **Dodge**, **Parry**, or **Block** to use the target’s prepared sheet score for that defense. The planner shows live scores from sheets you can observe. Choose **Manual score** to enter a known effective defense or **No active defense** if the target cannot defend. **Hit lands** uses the selected defense and includes critical hits, which bypass it. Telegraphic Attack adds +4 to hit and +2 to the selected defense and uses the pre-bonus skill for critical hits. [GURPS Lite, Fourth Edition](https://warehouse23.com/products/gurps-lite-fourth-edition) · [GURPS Martial Arts, p. 113](https://warehouse23.com/products/gurps-martial-arts)
3. The averages assume a normal hit landed and show rolled damage, damage through location DR, and injury after the damage-type multiplier. For example, **1d+2 cutting** against **DR 4** averages **5.5 rolled damage**, **1.7 through DR**, and **2.3 HP injury**. The calculation uses the applicable armor divisor and half-damage range and rounds injury for each possible roll before averaging. Resolve hit-location injury effects, critical damage, and special effects in the Game Aid. [GURPS 4e Game Aid 0.18.27](https://github.com/crnormand/gurps/tree/v0.18.27)

To check the comparison, give the Guard Dodge 8, Parry 10, Block 11, Torso DR 4, and Face DR 0. With a 1d+2 cutting attack at skill 14, pin a standard torso attack and change the draft to a Telegraphic face attack. The pin should show ES 14, Dodge 8, and an average of 1.7 damage through DR. The draft should show ES 13, Dodge 10, and an average of 5.5 damage through DR. Switching to Parry or Block should change the landing odds while preserving the damage averages. Collapse and reopen the panel to check that the pin and defense choice stay selected.

### Combining attack options

- Choose multiple **Attack options** in Advanced. GCO honors the Game Aid’s Combat Options settings for shared choices. Choose All-Out Attack variants and Move and Attack from the maneuver picker. A pin stores its own options and settings. Review guided damage adjustments and check Resources for FP. [GURPS 4e Game Aid 0.18.27](https://github.com/crnormand/gurps/tree/v0.18.27)
- **Rapid Strike** starts at two attacks. Each extra attack adds −6 to all strikes, or −3 with **Trained by a Master** or applicable **Weapon Master**. The planner reads sheet traits and lets you confirm Weapon Master coverage. Going above two attacks uses the cinematic rule. **Dual-Weapon Attack** uses its own two-attack sequence. Enter the technique bonus for the hand you are comparing and select **Off-Hand Attack** for the other hand when applicable. The planner recognizes **Ambidexterity** and accepts manual confirmation of off-hand training. [GURPS Basic Set, pp. 93, 99, 370 and 417](https://warehouse23.com/collections/gurps/products/gurps-basic-set-characters-and-campaigns) · [GURPS Martial Arts, pp. 83 and 127](https://warehouse23.com/products/gurps-martial-arts)
- **Deceptive Attack** trades −2 skill for −1 active defense per level and requires effective skill 10 or higher. It conflicts with **Telegraphic Attack**. The optional ranged **Prediction Shot** uses the same trade for **Dodge**. Choose Dodge explicitly in the comparison to see that penalty. **Pop-Up Attack** models the shot from cover at −2. **Rapid Fire** uses shots selected up to a numeric, single-projectile Rate of Fire. Its odds are for the attack roll and damage is per projectile. Use the Game Aid to resolve recoil, multiple hits, and pellet loads. [GURPS Basic Set, pp. 369, 373 and 390](https://warehouse23.com/collections/gurps/products/gurps-basic-set-characters-and-campaigns) · [GURPS Martial Arts, pp. 113 and 121](https://warehouse23.com/products/gurps-martial-arts)
- **Committed Attack** offers Determined (+2 skill) and Strong (+1 damage), each with an optional second Step at −2 to hit. **Defensive Attack** reduces damage by 2 or 1 per die, whichever is greater. Apply the form’s defense restrictions in the Game Aid. [GURPS Martial Arts, pp. 99–100](https://warehouse23.com/products/gurps-martial-arts)
- **Mighty Blow** adds +2 damage or +1 per damage die, whichever is greater. **Flurry of Blows** requires Rapid Strike and halves its penalty, rounding in the attacker’s favor. Each costs 1 FP per strike. **Giant Step**, **Great Lunge**, and **Heroic Charge** each cost 1 FP and preview an extra Step, extended melee reach, or removal of the melee Move and Attack penalty and cap. Choose one offensive extra-effort option. [GURPS Basic Set, pp. 357 and 365](https://warehouse23.com/collections/gurps/products/gurps-basic-set-characters-and-campaigns) · [GURPS Martial Arts, p. 131](https://warehouse23.com/products/gurps-martial-arts)

## Spell planning and rule references

### Casting and maintenance

Confirm **Concentrate** each turn with the same spell and target. The casting preview includes the current confirmed turn. The Game Aid progress display counts completed turns. Changing the cast, missing a turn or losing concentration interrupts the sequence. When ready, choose **Roll selected spell**. Canceling the dialog keeps the attempt available. A completed roll uses the turn.

- Simple numeric casting times and durations use one second per combat turn. Common minute, hour and day units are converted. Enter **Casting turns** for adjusted times or unusual spells. When time is unknown, the table decides when to roll.
- For simple FP costs GCO estimates one point of savings per five skill levels above 10, using the prepared sheet skill. See [GURPS Update, Magic](https://www.sjgames.com/gurps/resources/4eupdate.pdf#page=23). Change **Skill saving** for exceptions. **Final FP** and **Maintain FP** override the estimates directly. Enter zero for a free cost. Leave variable costs blank to handle them manually.
- Successful casts and maintenance use **Resource expenditure**. Preview leaves FP untouched. Confirm asks before spending. Automatic deducts the known amount. A recognized critical success costs no FP. For an ordinary failed cast, enter **Failed cast FP** before rolling to use the same expenditure mode. Leave it blank for manual review. Resolve critical failures, hidden outcomes, unusual energy sources and spell effects manually. Undo restores only the latest sheet deduction.
- A successful spell with a positive duration appears under **Active spells** on every maneuver. Set duration to zero before rolling to skip tracking. When resistance is requested the timer waits for confirmation. Dismiss ended effects. Each unexpired entry contributes one point to **Active penalty** by default. Override the total or enter an **Other modifier** to reflect table rulings and existing Game Aid modifiers.
- Timers advance at the caster’s initiative. For a known maintenance cost, **Maintain** renews the duration on the due turn. Declining payment leaves it due. It expires at the next caster turn if unpaid. Without a maintenance cost, the spell expires when its timer ends. Use **Dismiss** or **Clear** to remove the local record.
- Progress, active spells and overrides stay in this browser’s encounter draft for the selected combatant. Use one client for the caster. These timers do not create Foundry effects or continue outside the encounter.

### Resolving resisted spells

1. Select a visible combatant and choose **Request Will**, **Request HT** or **Request another score** under Resistance. The choice is saved per spell. Leave it at **None** for ordinary casting. Use a public roll. A successful recognized cast shares the requested check, participants and casting margin through encounter flags. GCO keeps spell details, the timer and FP costs in the local draft. Normal Game Aid chat visibility still applies.
2. The target's owner selects that combatant and opens **Spell resistance**. Check the final score including modifiers, then choose **Roll resistance** or **Waive resistance**. GCO rolls 3d6 and shares the score and total with the encounter. It does not add the Modifier Bucket. A successful resistance that matches or beats the casting margin resists. Review special limits and critical outcomes with the GM, who can override or clear a ruling before confirmation.
3. Choose **Confirm outcome** on the original caster's client. Only a confirmed success starts a planned timer, measured from the casting round. **Close without effect** abandons an unanswered request. FP is reviewed once at casting even if the spell is later resisted or the request is closed. A canceled roll creates no request or charge. Handle missing margins or unavailable targets at the table. If the caster loses their draft, the GM can close the request from that combatant's planner.

### Spell selection and references

1. Choose **Concentrate** in Basic or Advanced, then choose a spell from your sheet in **Spell plan**. The planner shows recorded spell skill, casting time, costs, duration, class, college, resistance, and notes as available. Choose **Target** to pick a visible token or yourself. Healing spells start with the **Friendly** filter. Other spells start with **All**.
2. Confirm the plan and click **Roll selected spell** to select the planned token in Foundry and open the Game Aid roll. You can leave the GCO target blank for the usual Game Aid targeting workflow. GCO saves the spell and its target in your private draft separately from your attack target. [GURPS 4e Game Aid](https://foundryvtt.com/packages/gurps)
3. GCO enables **GURPS Rules Lookup** automatically when GRL is active in the world. Use the **⋮** window menu to turn the integration off or on for your user. Click a linked term to see matching book and page entries. **Open GRL search** opens the term in the GRL sidebar for broader results. Matching uses the spell’s original sheet name when available and follows the world’s GRL Dungeon Fantasy RPG filter. [GURPS Rules Lookup](https://foundryvtt.com/packages/GURPSRulesLookup)
4. Click a reference to open a PDF configured in the Game Aid and accessible to your user. The book and page stay visible when the PDF is unavailable. The spell’s recorded sheet page reference is also shown when present. GRL is optional.

GRL 0.5.13 registers a `rulesSearch` sidebar tab and has no public search API. The planner reads the installed index for exact references, pre-fills GRL’s search field for broader queries, and uses the same Game Aid PDF command that GRL uses. [GRL source](https://github.com/StefanLeng/GURPSRulesLookup)

## GM combat dashboard

Open **GCO · Combat dashboard** in the active Combat Tracker header or under **Token Controls**. This separate GM window follows the active encounter. It can stay open alongside the turn planner.

- **Basic** lists combatants in initiative order with HP, FP, maneuver, posture, conditions and readiness. **Needs attention** filters to combatants with pending checks, reactions, shared requests or spell upkeep. The number counts combatants, so a defense request can highlight both participants. **Unready** means the player has not marked Ready. It says nothing about their draft.
- **Needs attention** puts unavailable owners first, followed by the active combatant. Repeated alerts show a count. With 12 or more combatants the dashboard uses compact spacing. In Advanced, use **Details** to expand an inactive combatant without alerts. The dashboard remembers expanded rows for that encounter.
- **Player offline** means no connected player currently owns the actor. The dashboard flags offline participants with pending work. In Advanced, review **Confirmed turn** and **Action in progress** before intervening.
- **Select** controls the token on the current scene. **Sheet** opens its actor. **Planner** controls the token and opens your own plan for it. **Review** jumps to the applicable injury or concentration controls. For tokens on another scene, only available actor and encounter data are shown.
- **Advanced** shows active effects and available modifier details, maneuver progress, spell timers, grapples, pins, locks and control points. The GM can update readiness and physical stun, approve or reset a Wait, rule on a defense, contest or resisted spell, and adjust holds. Contest **Source** means the combatant whose row contains the controls. Use **Clear ruling** to return to the recorded rolls. These controls change the encounter or actor for everyone.

**Release turn** lets the GM reopen confirmation if the original session cannot continue. Wait for any active reservation to end, verify chat, movement, FP, ammunition and holds, then confirm the release. This invalidates the previous queue and damage review. Completed rolls, timers, conditions and payments stay in place. Rebuild only the unfinished steps. Use **Clear defense**, **Clear contest** or **Clear resistance** for expired or unavailable requests after resolving any consequences. GCO rechecks the record after the confirmation dialog.

The dashboard uses shared records and the current GM's own spell timers. Players can optionally choose **Advanced → Active spells → Share timer** on an individual spell. This puts its due round and whether upkeep is possible into a combatant flag visible to the encounter. The timer omits the spell name, target and cost. Maintenance renews it, and **Stop sharing timer**, **Dismiss** or **Clear** removes it. Unshared timers, drafts, planned targets and private action queues stay in the originating browser.

For a multiplayer check, open the dashboard as GM and verify that a player has no launcher. Have the player toggle Ready, request a defense, and share a spell timer. Check the attention filter, resolve the defense, and confirm that stopping timer sharing removes the GM entry. Switch encounters and confirm the roster follows the active one.

## Combat readiness

Click **Unready** beside your character’s name in GCO to mark them **Ready**. Click again to clear it. The control is available in Basic and Advanced whenever your combatant is in the active encounter, including while another combatant acts. Each player-owned combatant starts Unready. An owner can change the status with the readiness button or clear it with **End turn**. Anyone who can see that row in the standard Combat Tracker sees a red Unready or green Ready marker beside the portrait, with a text tooltip.

Readiness shares one status per combatant. The draft, target, route, attack options, and spell stay in the player’s browser. Confirming a maneuver still uses the separately configured plan whisper. GCO shows your status when using a replacement tracker.

## First playtest

Use the setup in step 1 below. Give the player the shortcut **O** and the following tasks. Keep the rest of the walkthrough for the facilitator.

1. Prepare an attack while the Guard acts. Compare two maneuvers and choose one.
2. Queue movement and signal that you are ready.
3. Take your turn, then start planning the next one.

Record where the player hesitates, asks for help or expects a different result. Time the next straightforward turn from the initiative change to **End turn**. Aim for an unaided first turn, a repeat turn under 30 seconds, no unexpected actor changes and no unexplained differences between forecast and roll. Ask the player when they knew their turn was over.

## Navigation checks

Use the attack example below. Try **Target**, select the Guard, then choose **Use suggested path**. Verify that the token stays put and **Clear path** restores the suggestion. Check the option and comparison shortcuts from Basic, then use **?** to find the difference between Ready and Review plan. Switch to Concentrate and verify that the spell panel appears and attack controls disappear.

## Three-session multiplayer check

Use a test encounter with a GM dashboard and two players in separate browser profiles. Give each player ownership of one visible combatant. Put A first in initiative.

1. Have A confirm a two-step queue with a defense request against B. Check that B sees the request and the GM sees the pending alert.
2. Refresh both player tabs. Reopen the planners and answer as B. Verify that A sees the result, the alert clears and chat contains only the original attack. Resume as A and check the resource balance.
3. Repeat with a shared contest. Refresh while waiting, answer once and verify that the queue follows the recorded result.
4. Arm a Wait, advance normally and check that it survives until the waiting actor's next turn. Repeat, then rewind initiative. Check that old prompts and GM controls cannot apply to the revisited turn.
5. Try simultaneous actions as the GM and one owner. Check chat, conditions and balances for duplicates. Hide a target or revoke ownership while a prompt is open and check that stale controls cannot execute.
6. Give A a confirmed Feint against B. Cancel the first follow-up and retry. Verify the penalty appears once in B’s defense and is gone from A’s next request.
7. Arm a shared Wait for A. During B’s turn, trigger it and answer as B. On a hit, refresh A’s tab and resolve damage. Check that B still has initiative and that the resource balance changed only once.
8. Request spell resistance as A. Close A’s tab and reopen it in the same profile. Disconnect B and use the GM dashboard to rule on the request. Confirm as A. Verify one charge and at most one timer.
9. Release a stranded confirmed turn as GM after checking chat and balances. Verify the old queue cannot continue. Rewind initiative, replace an obsolete request during its cleanup dialog and confirm the new record survives.

Dev.38 browser QA used three isolated Chrome profiles with simulated Foundry documents. It covered player replies, a closed and reopened caster tab, an offline target, GM intervention and turn release. Live Foundry socket timing and native sheet writes still need a test world.

## Two-combatant QA walkthrough

1. Make a one-yard square or hex scene. Place a PC with Move 5 and a melee attack such as **Broadsword (Swing)** at sheet skill 14 and Reach 1. Put a visible Hostile **Guard** two yards away. Give a Player user Owner permission on the PC only. Add both tokens to combat, set the Guard to go first, and start combat. A second browser session can join as the Player while the GM advances the encounter.
2. As the Player, open the planner without selecting a token. It should follow the PC, show the current maneuver and hide **Review plan** in Basic during the Guard’s turn. Both views use a single **Maneuver** menu. In Basic, choose **Broadsword (Swing)** and click **Choose a target**. The picker should default to Hostile and show the Guard at 2 yd. Select the Guard, check for the gold outline on the map, and choose **Torso**.
3. Choose **Attack** from the **Maneuver** menu. Expect a 1 yd suggested approach and a remaining distance of 1 yd, with effective skill 14 and a 90.7% attack-roll chance. Switch to **Move and Attack** and expect effective skill 9 and 37.5%. Change back to **Attack**, use the **Basic/Advanced** switch at the top of the planner to verify the same attack, target, and hit location in Advanced, then return to Basic. In the GM session, the planner follows the selected owned combat token. Give the Guard its own draft, then switch back to the PC and verify the two drafts restore independently.
4. While it is still the Guard’s turn, click **Plot path** and click the cell between the PC and Guard. Undo that waypoint, then grab the PC and drag its preview to the same cell. Release on the map. The planner should stay open, the real token should stay still, and the draft should contain one waypoint. Finish plotting. The map should show a one-yard path and the forecast should measure one yard from its endpoint. Check that **Play move** and **Roll attack** stay hidden until confirmation.
5. Advance to the PC’s turn, choose **Review plan**, uncheck **Execute automatically** and choose **Confirm maneuver**. Place a movement-blocking wall across the queued path as GM. The player should see the path marked blocked and **Play move** disabled. Remove the wall, then click **Play move** as Player. Check that the PC moved one yard and the forecast now uses the current position. **Play move** should leave the current Foundry targets and chat log as they were after confirmation. Click **Roll attack** and check that the Game Aid takes over the attack against the Guard.
6. Check that the confirmed plan sent the GM one whisper with **Move 1 yard** and **Attack Guard with Broadsword (Swing)**. Click **Roll damage** after a hit and check that the Game Aid rolls sheet damage. Mark the PC **Ready**, then click **End turn**. Check that the tracker advances once to the Guard in the next round, the PC becomes **Unready**, and the player can edit the next draft. Set the whisper to **Off** and confirm a plan on the next PC turn to verify that it sends no message.

Repeat on a fresh turn with **Move and Attack** and **Execute automatically** checked. Expect one move, one Game Aid attack workflow, no damage roll and no initiative change. Repeat with a blocking wall and verify that neither movement nor an attack occurs. Remove the wall and complete the actions manually. Change the live maneuver via the Game Aid, then check that **Restore maneuver** re-enables actions without replaying the plan.

Try Neutral, Friendly, and All in the target picker by changing the Guard’s disposition as GM. Hide the Guard and verify the Player sees **Target unavailable**. Move the Guard or switch the scene between square and hex to check that the preview follows the active grid. A gridless scene shows the approach line with scene distances.

## Scope and integration

- Drafts live in the current browser profile, keyed by world, user, encounter, and combatant. They survive selection and view changes and reload in the same profile. Readiness, active grapples, defense requests and contests use shared combatant flags. Confirmed plan summaries follow the whisper setting.
- The Game Aid’s sheet data supplies melee and ranged attacks, skill, and hit locations. The forecast uses 3d6, the standard minimum attack skill of 3, and automatic failure on 17 or 18. It uses the configured range strategy for ranged attacks. Custom roll scripts, changes during a dialog and private target data can change the result.
- Distances use Foundry’s measurement between the tokens’ center cells, or between their centers on a gridless scene. The suggested approach is a planning estimate. Oracle derives draft Move from the Game Aid’s movement mode, encumbrance, conditions, and the selected maneuver. Queued paths use Foundry’s token movement checks. Execution of a confirmed maneuver charges recorded movement for the current turn against its allowance. Foundry and the Game Aid adjudicate occupied spaces and attack conditions during play.
- Confirming calls the Game Aid Token HUD’s `setManeuver` workflow on the owned combat token. **Play move** uses Foundry’s `TokenDocument.move`. **Roll attack** uses the Game Aid’s native weapon action. Drafting and opening the confirmation leave the current maneuver alone.

Live QA used **Foundry 14.370 with Game Aid 0.18.27** in an isolated two-combatant world with GM and Player sessions. It covered token selection and ownership, separate drafts and reload persistence, target visibility and filters, square, hex, and gridless approach previews, melee and ranged roll forecasts, and native maneuver confirmation. Foundry 13.351 coverage is API review only. Live QA used the standard Combat Tracker and the Game Aid’s Standard range strategy. Upstream Game Aid 0.18.27 declares Foundry 13–14 compatibility and lists 14.369 as its verified build. [Game Aid 0.18.27 source](https://github.com/crnormand/gurps/tree/v0.18.27) · [Game Aid package listing](https://foundryvtt.com/packages/gurps) · [Foundry 13 API](https://foundryvtt.com/api/v13/) · [Foundry 14 API](https://foundryvtt.com/api/v14/)

Queued movement live QA used the same versions on a square grid. A non-GM player plotted and revised a private path, encountered a newly placed wall, played the move after the wall was removed, and spent their Step allowance. The attack forecast updated at the actual endpoint. A separate **Roll attack** opened the Game Aid dialog and produced a chat roll when confirmed. [Foundry native movement API](https://foundryvtt.com/api/v14/classes/foundry.documents.TokenDocument.html#move)

Plotting input QA also exercised map clicks, dragging the token preview from an off-center grip, and canceling a drag with Escape. The planner stayed open, and the token position and movement history stayed unchanged until **Play move**. [Foundry movement hook](https://foundryvtt.com/api/v14/functions/hookEvents.preMoveToken.html)

Draft Move QA enabled the Game Aid’s maneuver-based Move and reproduced a live **Do Nothing** showing 0 Move. The planner showed a one-yard **Attack** allowance and a seven-yard **Move and Attack** allowance for the same four-yard route. Switching the draft left the live maneuver alone. Confirming it on the actor’s turn applied the maneuver and showed the remaining budget.

Combat action QA on **Foundry 14.370 with Game Aid 0.18.27** used separate GM, player, and observer sessions. The GM received the one-yard plan whisper and the observer could not see it. The player rolled sheet damage into a Game Aid chat card and confirmed another plan with the whisper set to **Off**.

Comparison QA on the same versions used a player with Observer access to the Guard. It covered changing weapon modes, locations, and combat options after pinning, updating DR from a live sheet edit, restoring the pin after reload, and hiding the armor values when the GM revoked sheet access.

Defense and damage QA switched between prepared Dodge, Parry, and Block, compared torso and face injury averages, and verified that switching defenses changed hit odds. The pin and defense choice survived collapsing the panel. When the GM revoked sheet access, the player could enter a manual defense score.

Stacked attack options QA used a character with **Trained by a Master**. Four Rapid Strikes applied −9 to each attack. Adding Telegraphic Attack and Mighty Blow cost 4 FP and raised the average rolled damage of the character’s 3d+2 sword attack from 12.5 to 15.5. The pin kept that combination while the draft switched to two strikes with Flurry of Blows. Switching to **Move and Attack** showed the maneuver restriction and cleared the invalid forecast.

Spell planning QA used **Foundry 14.370, Game Aid 0.18.27, and GRL 0.5.13**. A player selected a renamed spell inside a sheet folder, read its casting details and notes, and found its original-name reference in the planner and GRL sidebar. A synthetic configured PDF opened at page 91 in Foundry. An unconfigured book produced a setup message in Foundry. The spell draft survived reload.

Spell targeting QA used **Foundry 14.370 and Game Aid 0.18.27**. The Friendly filter listed the caster and a visible ally for Minor Healing. Rolling the spell selected the planned ally in the Game Aid while an enemy had been targeted in Foundry. Switching maneuvers preserved each target, and hiding the ally blocked the roll until the player cleared the unavailable target.

Maneuver and rules-link QA used the same versions. GCO’s picker matched the Game Aid’s enabled maneuver list. A player confirmed **Concentrate** and **Ready**, kept their spell when switching drafts, and finished their GCO turn using the former planner-only behavior. Rule links opened indexed entries for Rapid Strike, Concentrate, and Minor Healing. The **⋮** preference hid and restored the links, and **Open GRL search** populated the sidebar.

Maneuver action QA used **Foundry 14.370, Game Aid 0.18.27, and GRL 0.5.13**. A player confirmed **Aim** while paused and viewing another encounter, confirmed **Attack** before choosing a target, and opened the Minor Healing reference without opening a browser page. The player used the Game Aid’s spell, attack, Feint, and Dodge rolls and applied a sheet posture. Dodge remained available on the opponent’s turn while the player drafted **Attack**.

Maneuver interruption QA on **Foundry 14.370 and Game Aid 0.18.27** covered canceling and completing Dodge while Aiming, native Will−3 success and failure while Concentrating, and retaining Evaluate across a completed Block. It also verified retrying a canceled check and confirmed that an interrupted Concentrate turn earned zero credit and initiative stayed in place. Attack option QA covered pinning a draft, mixing Deceptive Attack with other choices, applying Committed Attack (Strong), switching defenses with a Prediction Shot, and selecting the shots in a Rapid Fire volley.

Readiness QA used **Foundry 14.370 and Game Aid 0.18.27** with a GM and two players. A player changed readiness while waiting for their turn, and the marker updated for both other users in the standard tracker. The status survived reload, each player could change their own combatant’s status, and the pop-out tracker updated alongside the sidebar. The second player received only the readiness flag and the draft stayed in the owner’s browser. [Foundry Combat Tracker API](https://foundryvtt.com/api/v14/classes/foundry.applications.sidebar.tabs.CombatTracker.html)

The **dev.10** ZIP passed a three-session test on **Foundry 14.370 and Game Aid 0.18.27**. The player shared readiness, pinned a comparison, returned to Basic and confirmed a one-yard route while paused. A wall blocked playback until the GM removed it. The player moved, rolled attack and damage, then used **End turn**. All three clients showed the Guard acting in round two and the PC Unready. The GM received one plan whisper, the observer saw none, and confirming again with whispers off created no message.

Run `npm test` from the checkout to exercise the planner logic.
