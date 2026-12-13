# GURPS Combat Oracle

GURPS Combat Oracle is a standalone Foundry VTT module for the GURPS 4th Edition Game Aid (`gurps`). Its first playable slice, **Close in and attack**, lets a player prepare a maneuver and compare attack rolls while another combatant acts.

## Installation in Foundry

1. Install the [GURPS 4th Edition Game Aid](https://foundryvtt.com/packages/gurps) and create or open a GURPS world. This development build targets Foundry VTT 13.351 and the 14 series with Game Aid 0.18.27 or later. See the verification scope below.
2. In Foundry Setup, open **Add-on Modules → Install Module**. Paste the [manifest URL](https://raw.githubusercontent.com/Aether42/gurps-combat-oracle/master/module.json) into **Manifest URL** and click **Install**.
3. Launch the world. As GM, open **Game Settings → Manage Modules**, enable **GURPS Combat Oracle**, and apply the change.
4. Press **O** to open or close the planner, or open the scene’s **Token Controls** and click the crossed-swords icon labeled **GURPS Combat Oracle**. To change your shortcut, open **Game Settings → Configure Controls → GURPS Combat Oracle → Toggle Turn Planner**.

For manual installation, extract a developer ZIP or a ZIP from [GitHub Releases](https://github.com/Aether42/gurps-combat-oracle/releases) into `Data/modules/gurps-combat-oracle/` under Foundry’s **User Data Path** and restart Foundry. From a source checkout, copy `module.json`, `scripts/`, `styles/`, and `templates/` there. `module.json` should sit directly inside `gurps-combat-oracle/`.

## Queued movement

1. With your combatant open in the planner, click **Plot path**. Click the map to add a waypoint, or grab the token and drag its translucent preview to a destination. Release on the map to add that waypoint to the draft. The real token stays in place. Use **Undo waypoint** or **Clear path** to revise the route. Click **Done plotting** or press Escape to leave plotting mode. The path stays in your browser draft and appears as an overlay on your map.
2. On your turn, choose **Use plan → Confirm maneuver**. **Play move** checks the path against current walls, terrain cost, and remaining Move before sending it to Foundry’s native movement workflow. If the token moved since you plotted, clear the path and plot again from its current position.
3. Check the attack forecast after the move. It uses the actual position if Foundry stops the token before the planned endpoint. **Roll attack** is a separate action. It selects the draft target in Foundry and opens the Game Aid attack workflow from the current position. It sends the selected hit-location penalty and uses the Game Aid’s roll settings and Modifier Bucket for other modifiers.

Paths stay on the token’s current level and elevation. You can plot and play a path with no draft target. A target and an in-range sheet attack are required for **Roll attack**.

After a hit, click **Roll damage** to use the Game Aid’s normal sheet damage workflow. Use **End turn** at the right of the action row to advance the Combat Tracker on your combatant’s turn.

Confirming a plan whispers its queued movement and planned attack to the GMs by default. In **Game Settings → Configure Settings → GURPS Combat Oracle**, set **Confirmed plan whisper** to **Off** or choose **Whisper to a named user** and enter their Foundry username in **Plan whisper recipient**.

The queued route shows the selected draft maneuver’s Move allowance. For a standing character with Move 7 and a one-yard Step, a four-yard route exceeds **Attack** and fits **Move and Attack**. The planner can switch the draft to a maneuver that fits. The Game Aid’s live maneuver changes when you confirm the plan. At that point playback and the remaining-movement display count movement already spent this turn.

## Attack comparisons

1. In **Advanced**, select a target, sheet attack, and hit location. Click **Pin draft**, then change the attack, location, maneuver, or attack option to compare it with the pin. The pin saves those four choices in your draft and uses the current target and live scene when you return.
2. Set an **Active defense score** to model one Dodge, Parry, or Block. Leave it blank for a target that cannot defend. **Attack roll succeeds** includes critical successes. **Hit lands** also accounts for the modeled defense, which a critical hit bypasses. Rapid Strike shows odds per attack at −6. Telegraphic Attack adds +4 to hit and +2 to the selected defense and uses the pre-bonus skill for critical hits. These are comparison options. Apply the option in the Game Aid when you roll. [GURPS Lite, Fourth Edition](https://warehouse23.com/products/gurps-lite-fourth-edition) · [GURPS Martial Arts, pp. 113 and 127](https://warehouse23.com/products/gurps-martial-arts)
3. Set **Damage through DR** to compare the probability that a normal hit reaches that many points of penetrating damage. The comparison uses prepared location DR from target sheets you can observe, including recorded damage-type splits. A location with unclassified split DR displays both values and omits the penetration forecast. The calculation covers ordinary damage dice, armor divisors, and half-damage range. Critical damage, special damage effects, and injury multipliers are handled in the Game Aid. [GURPS 4e Game Aid 0.18.27](https://github.com/crnormand/gurps/tree/v0.18.27)

To check the comparison, give the Guard Torso DR 4 and Face DR 0. With a 1d+2 cutting attack at skill 14, pin a standard torso attack and change the draft to a Telegraphic face attack. Use defense 8 and a threshold of 1. The pin should show ES 14 and 66.7% through DR on a normal hit. The draft should show ES 13, defense 10, and 100% through DR on a normal hit. Change the draft to Rapid Strike against the torso and check for ES 8 per attack.

## Two-combatant QA walkthrough

1. Make a one-yard square or hex scene. Place a PC with Move 5 and a melee attack such as **Broadsword (Swing)** at sheet skill 14 and Reach 1. Put a visible Hostile **Guard** two yards away. Give a Player user Owner permission on the PC only. Add both tokens to combat, set the Guard to go first, and start combat. A second browser session can join as the Player while the GM advances the encounter.
2. As the Player, open the planner without selecting a token. It should follow the PC, show the current maneuver, compare **Attack** and **Move and Attack**, and disable **Use plan** during the Guard’s turn. In Basic, choose **Broadsword (Swing)** and click **Target missing**. The picker should default to Hostile and show the Guard at 2 yd. Select the Guard, check for the gold outline on the map, and choose **Torso**.
3. Choose **Attack**. Expect a 1 yd suggested approach and a remaining distance of 1 yd, with effective skill 14 and a 90.7% attack-roll chance. Switch to **Move and Attack** and expect effective skill 9 and 37.5%. Change back to **Attack**, use the **Basic/Advanced** switch beside the window controls to verify the same attack, target, and hit location in Advanced, then return to Basic. In the GM session, the planner follows the selected owned combat token. Give the Guard its own draft, then switch back to the PC and verify the two drafts restore independently.
4. While it is still the Guard’s turn, click **Plot path** and click the cell between the PC and Guard. Undo that waypoint, then grab the PC and drag its preview to the same cell. Release on the map. The planner should stay open, the real token should stay still, and the draft should contain one waypoint. Finish plotting. The map should show a one-yard path and the forecast should measure one yard from its endpoint. Check that **Play move** and **Roll attack** are disabled.
5. Advance to the PC’s turn and choose **Use plan → Confirm maneuver**. Place a movement-blocking wall across the queued path as GM. The player should see the path marked blocked and **Play move** disabled. Remove the wall, then click **Play move** as Player. Check that the PC moved one yard and the forecast now uses the current position. **Play move** should leave the current Foundry targets and chat log as they were after confirmation. Click **Roll attack** and check that the Game Aid takes over the attack against the Guard.
6. Check that the confirmed plan sent the GM one whisper with **Move 1 yard** and **Attack Guard with Broadsword (Swing)**. Click **Roll damage** after a hit and check that the Game Aid rolls sheet damage. Click **End turn** and check that the tracker advances to the Guard and disables the player's action buttons. Set the whisper to **Off** and confirm a plan on the next PC turn to verify that it sends no message.

Try Neutral, Friendly, and All in the target picker by changing the Guard’s disposition as GM. Hide the Guard and verify the Player sees **Target missing**. Move the Guard or switch the scene between square and hex to check that the preview follows the active grid. A gridless scene shows the approach line with scene distances.

## Scope and integration

- Drafts live in the current browser profile, keyed by world, user, encounter, and combatant. They survive selection and view changes and reload in the same profile. Only confirmed plan summaries are shared according to the whisper setting.
- The Game Aid’s sheet data supplies melee and ranged attacks, skill, and hit locations. The forecast uses 3d6, the standard minimum attack skill of 3, and automatic failure on 17 or 18. It accounts for the selected maneuver, the location penalty, and the configured range strategy for ranged attacks. Apply other situational modifiers, such as target size, shock, visibility, and Modifier Bucket entries, when rolling.
- Distances use Foundry’s measurement between the tokens’ center cells, or between their centers on a gridless scene. The suggested approach is a planning estimate. Oracle derives draft Move from the Game Aid’s movement mode, encumbrance, conditions, and the selected maneuver. Queued paths use Foundry’s token movement checks. Execution of a confirmed maneuver charges recorded movement for the current turn against its allowance. Foundry and the Game Aid adjudicate occupied spaces and attack conditions during play.
- Confirming calls the Game Aid Token HUD’s `setManeuver` workflow on the owned combat token. **Play move** uses Foundry’s `TokenDocument.move`. **Roll attack** uses the Game Aid’s native weapon action. Drafting and opening the confirmation leave the current maneuver alone.

Live QA used **Foundry 14.370 with Game Aid 0.18.27** in an isolated two-combatant world with GM and Player sessions. It covered token selection and ownership, separate drafts and reload persistence, target visibility and filters, square, hex, and gridless approach previews, melee and ranged roll forecasts, and native maneuver confirmation. Foundry 13.351 coverage is API review only. Live QA used the standard Combat Tracker and the Game Aid’s Standard range strategy. Upstream Game Aid 0.18.27 declares Foundry 13–14 compatibility and lists 14.369 as its verified build. [Game Aid 0.18.27 source](https://github.com/crnormand/gurps/tree/v0.18.27) · [Game Aid package listing](https://foundryvtt.com/packages/gurps) · [Foundry 13 API](https://foundryvtt.com/api/v13/) · [Foundry 14 API](https://foundryvtt.com/api/v14/)

Queued movement live QA used the same versions on a square grid. A non-GM player plotted and revised a private path, encountered a newly placed wall, played the move after the wall was removed, and spent their Step allowance. The attack forecast updated at the actual endpoint. A separate **Roll attack** opened the Game Aid dialog and produced a chat roll when confirmed. [Foundry native movement API](https://foundryvtt.com/api/v14/classes/foundry.documents.TokenDocument.html#move)

Plotting input QA also exercised map clicks, dragging the token preview from an off-center grip, and canceling a drag with Escape. The planner stayed open, and the token position and movement history stayed unchanged until **Play move**. [Foundry movement hook](https://foundryvtt.com/api/v14/functions/hookEvents.preMoveToken.html)

Draft Move QA enabled the Game Aid’s maneuver-based Move and reproduced a live **Do Nothing** showing 0 Move. The planner showed a one-yard **Attack** allowance and a seven-yard **Move and Attack** allowance for the same four-yard route. Switching the draft left the live maneuver alone. Confirming it on the actor’s turn applied the maneuver and showed the remaining budget.

Combat action QA on **Foundry 14.370 with Game Aid 0.18.27** used separate GM, player, and observer sessions. The GM received the one-yard plan whisper and the observer could not see it. The player rolled sheet damage into a Game Aid chat card, advanced the tracker with **End turn**, and confirmed another plan with the whisper set to **Off**.

Comparison QA on the same versions used a player with Observer access to the Guard. It covered changing weapon modes, locations, and combat options after pinning, updating DR from a live sheet edit, restoring the pin after reload, and hiding the armor values when the GM revoked sheet access.

Run `npm test` from the checkout to exercise the planner logic.

## Next increments

1. **Plan spells and look up references.** Read spells from the acting character’s sheet and show available casting details and notes. Integrate with GRL for book and page references for spells, maneuvers, and techniques. GRL 0.5.13 uses its own rule index and sidebar search, and its result links invoke the Game Aid’s PDF On-the-Fly command. Check which entries have usable references and which search and linking interfaces GRL supports before choosing an integration. [GRL source](https://github.com/StefanLeng/GURPSRulesLookup)
2. **Share readiness.** Put red **Unready** and green **Ready** indicators beside standard Combat Tracker portraits and include text tooltips. The player controls readiness, and the draft stays private. Check each replacement tracker individually and show readiness in the planner as a fallback.
