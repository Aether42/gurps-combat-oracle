# GURPS Combat Oracle

GURPS Combat Oracle is a standalone Foundry VTT module for the GURPS 4th Edition Game Aid (`gurps`). Its first playable slice, **Close in and attack**, lets a player prepare a maneuver and compare attack rolls while another combatant acts.

## Installation in Foundry

1. Install the [GURPS 4th Edition Game Aid](https://foundryvtt.com/packages/gurps) and create or open a GURPS world. This development build targets Foundry VTT 13.351 and the 14 series with Game Aid 0.18.27 or later. See the verification scope below.
2. In Foundry Setup, open **Add-on Modules → Install Module**. Paste the [manifest URL](https://raw.githubusercontent.com/Aether42/gurps-combat-oracle/master/module.json) into **Manifest URL** and click **Install**.
3. Launch the world. As GM, open **Game Settings → Manage Modules**, enable **GURPS Combat Oracle**, and apply the change.
4. Open the scene’s **Token Controls** and click the compass icon labeled **GURPS Combat Oracle**.

For manual installation, extract the [release ZIP](https://github.com/Aether42/gurps-combat-oracle/releases/download/v0.1.0-dev.1/gurps-combat-oracle-0.1.0-dev.1.zip) into `Data/modules/gurps-combat-oracle/` under Foundry’s **User Data Path** and restart Foundry. From a source checkout, copy `module.json`, `scripts/`, `styles/`, and `templates/` there. `module.json` should sit directly inside `gurps-combat-oracle/`.

## Two-combatant QA walkthrough

1. Make a one-yard square or hex scene. Place a PC with Move 5 and a melee attack such as **Broadsword (Swing)** at sheet skill 14 and Reach 1. Put a visible Hostile **Guard** two yards away. Give a Player user Owner permission on the PC only. Add both tokens to combat, set the Guard to go first, and start combat. A second browser session can join as the Player while the GM advances the encounter.
2. As the Player, open the planner without selecting a token. It should follow the PC, show the current maneuver, compare **Attack** and **Move and Attack**, and disable **Use plan** during the Guard’s turn. Click **Target missing**. The picker should default to Hostile and show the Guard at 2 yd. Select the Guard and switch to Advanced.
3. Choose **Attack**, **Broadsword (Swing)**, and **Torso**. Expect a 1 yd suggested approach and a remaining distance of 1 yd, with effective skill 14 and a 90.7% attack-roll chance. Switch to **Move and Attack** and expect effective skill 9 and 37.5%. Change back to **Attack**, toggle Basic and Advanced, and verify the same target and draft. In the GM session, the planner follows the selected owned combat token. Give the Guard its own draft, then switch back to the PC and verify the two drafts restore independently.
4. Advance to the PC’s turn. As Player, open **Use plan** and verify the Game Aid’s maneuver has stayed the same while confirmation is open. Click **Keep editing**, change the draft if desired, then choose **Use plan → Confirm maneuver**. Check the current maneuver and the Game Aid’s Token HUD or Combat Tracker. Token position, Foundry targets, and chat rolls should be unchanged. Move manually on the canvas and roll from the Game Aid’s sheet.

Try Neutral, Friendly, and All in the target picker by changing the Guard’s disposition as GM. Hide the Guard and verify the Player sees **Target missing**. Move the Guard or switch the scene between square and hex to check that the preview follows the active grid. A gridless scene shows the approach line with scene distances.

## Scope and integration

- Drafts live in the current browser profile, keyed by world, user, encounter, and combatant. They survive selection and view changes and reload in the same profile. The planner stores no draft in shared Foundry documents.
- The Game Aid’s sheet data supplies melee and ranged attacks, skill, and hit locations. The forecast uses 3d6, the standard minimum attack skill of 3, and automatic failure on 17 or 18. It accounts for the selected maneuver, the location penalty, and the configured range strategy for ranged attacks. Apply other situational modifiers, such as target size, shock, visibility, and Modifier Bucket entries, when rolling. Damage is the sheet value. The forecast describes the attack roll only.
- Distances use Foundry’s measurement between the tokens’ center cells, or between their centers on a gridless scene. The direct approach stays on the same level and elevation and checks movement-wall collisions. It gives a planning estimate. Terrain, token footprints, occupied spaces, line of sight, and the eventual path are adjudicated through Foundry and the Game Aid during play.
- Confirming calls the Game Aid Token HUD’s `setManeuver` workflow on the owned combat token. Foundry still handles movement, targeting, and rolls. Drafting and opening the confirmation leave the current maneuver alone.

Live QA used **Foundry 14.370 with Game Aid 0.18.27** in an isolated two-combatant world with GM and Player sessions. It covered token selection and ownership, separate drafts and reload persistence, target visibility and filters, square, hex, and gridless approach previews, melee and ranged roll forecasts, and native maneuver confirmation. Foundry 13.351 coverage is API review only. Live QA used the standard Combat Tracker and the Game Aid’s Standard range strategy. Upstream Game Aid 0.18.27 declares Foundry 13–14 compatibility and lists 14.369 as its verified build. [Game Aid 0.18.27 source](https://github.com/crnormand/gurps/tree/v0.18.27) · [Game Aid package listing](https://foundryvtt.com/packages/gurps) · [Foundry 13 API](https://foundryvtt.com/api/v13/) · [Foundry 14 API](https://foundryvtt.com/api/v14/)

Run `npm test` from the checkout to exercise the planner logic.

## Next increments

1. **Queue and play movement.** Let the player queue movement on the map and play it on their turn through Foundry’s movement workflow. Recheck the path immediately before moving, then recompute reach and range from the actual endpoint. Keep **Play move** and **Roll attack** as separate controls.
2. **Compare attacks against defenses and armor.** Compare hit locations and recorded DR. Let players pin one attack and experiment with another, including Rapid Strike and Telegraphic Attack. Show attack-roll success, landing a hit under the selected defense, and reaching a damage threshold after armor as separate probabilities. Use target-sheet DR where available.
3. **Plan spells and look up references.** Read spells from the acting character’s sheet and show available casting details and notes. Integrate with GRL for book and page references for spells, maneuvers, and techniques. GRL 0.5.13 uses its own rule index and sidebar search, and its result links invoke the Game Aid’s PDF On-the-Fly command. Check which entries have usable references and which search and linking interfaces GRL supports before choosing an integration. [GRL source](https://github.com/StefanLeng/GURPSRulesLookup)
4. **Share readiness.** Put red **Unready** and green **Ready** indicators beside standard Combat Tracker portraits and include text tooltips. The player controls readiness, and the draft stays private. Check each replacement tracker individually and show readiness in the planner as a fallback.
