import { MODULE_ID } from "./state.mjs";

export const categories = ["Bug", "Rules", "Usability", "Suggestion", "Performance"];
const issues = "https://github.com/Aether42/gurps-combat-oracle/issues/new";
const maneuvers = new Set([
  "attack", "move_and_attack", "move", "aim", "ready", "concentrate", "wait", "feint", "evaluate",
  "do_nothing", "change_posture", "aoa_determined", "aoa_double", "aoa_feint", "aoa_strong",
  "aoa_ranged", "aoa_suppress", "committed_attack_ranged", "aod_dodge", "aod_parry", "aod_block", "aod_double"
]);

// Keep only fixed call-site names in memory. Notification text can include private sheet data.
const recent = [];
function notice(level, area, message) {
  recent.push({ at: Date.now(), code: level + "/" + area });
  if (recent.length > 5) recent.shift();
  return globalThis.ui?.notifications?.[level]?.(message);
}
export const warn = (area, message) => notice("warn", area, message);
export const notifyError = (area, message) => notice("error", area, message);

const version = value => typeof value === "string" && /^\d+(?:\.\d+){1,3}(?:-(?:dev|alpha|beta|rc)\.?\d+)?$/.test(value) ? value : "unknown";

export function diagnostics({ advanced, dashboard, maneuver, step }, client = game) {
  const setting = (key, allowed) => {
    const value = client.settings.get(MODULE_ID, key);
    return allowed.includes(value) ? value : "unknown";
  };
  const count = client.combats.active?.combatants?.contents?.length ?? 0;
  const notices = recent.filter(item => Date.now() - item.at < 600000).map(item => item.code);
  return [
    "GCO " + version(client.modules?.get(MODULE_ID)?.version) + " · Foundry " + version(client.version)
      + " · GURPS " + version(client.system?.version),
    [dashboard ? "GM dashboard" : "Planner", advanced ? "Advanced" : "Basic", client.user.isGM ? "GM" : "Player",
      count + (count === 1 ? " combatant" : " combatants")].join(" · "),
    client.paused && "Game paused",
    !dashboard && "Maneuver: " + (maneuvers.has(maneuver) ? maneuver : maneuver ? "other" : "none"),
    !dashboard && "Step: " + (step ?? "No selection"),
    "Grappling: " + setting("grapplingRuleset", ["basic", "martialArts", "technical"])
      + " · Resources: " + setting("resourceMode", ["preview", "confirm", "auto"]),
    "Auto execute: " + setting("autoExecute", [true, false]) + " · Guided damage: " + setting("guidedDamage", [true, false]),
    notices.length && "Recent GCO notices: " + notices.join(", ")
  ].filter(Boolean).join("\n");
}

export function feedbackDraft(category, description, details) {
  if (!categories.includes(category) || !description.trim()) return null;
  const text = description.trim();
  const title = "[" + category + "] " + Array.from(text.split(/\r?\n/)[0]).slice(0, 85).join("");
  const body = text + (details ? "\n\n### GCO diagnostics\n\n```\n" + details + "\n```" : "");
  const query = new URLSearchParams({ title, body });
  const url = issues + "?" + query;
  return { text: title + "\n\n" + body, url: url.length <= 7000 ? url : null };
}

export function openFeedback(doc, context) {
  const details = diagnostics(context);
  const dialog = doc.createElement("dialog");
  dialog.className = "gco-feedback";
  dialog.setAttribute("aria-label", "Report feedback");
  dialog.innerHTML = `
    <header><h2>Report feedback</h2><button type="button" aria-label="Close feedback">×</button></header>
    <label>Category<select></select></label>
    <label>What happened? The first line becomes the title.
      <textarea autofocus maxlength="3000" rows="4" placeholder="Start with a short summary. What happened? What did you expect?"></textarea>
    </label>
    <label class="gco-include"><input type="checkbox" checked> Include diagnostics</label>
    <label>Report preview<textarea readonly rows="7"></textarea></label>
    <p>GitHub issues are public. Leave out names and private game details. Opening GitHub sends this draft in the URL. Review it there before submitting.</p>
    <footer><button type="button">Copy report</button><a target="_blank" rel="noopener noreferrer">Open GitHub ↗</a></footer>
    <small role="status"></small>`;
  const [close, copy] = dialog.querySelectorAll("button");
  const [description, preview] = dialog.querySelectorAll("textarea");
  const category = dialog.querySelector("select");
  const include = dialog.querySelector("input");
  const link = dialog.querySelector("a");
  const status = dialog.querySelector("small");
  for (const name of categories) {
    const option = doc.createElement("option");
    option.textContent = name;
    category.append(option);
  }
  function update() {
    const draft = feedbackDraft(category.value, description.value, include.checked ? details : "");
    preview.value = draft?.text ?? (include.checked ? details : "");
    copy.disabled = !draft;
    if (draft) link.href = draft.url ?? issues + "/choose";
    else link.removeAttribute("href");
    link.textContent = draft && !draft.url ? "New issue ↗" : "Open GitHub ↗";
    link.setAttribute("aria-disabled", String(!draft));
    status.textContent = draft && !draft.url ? "Too long for a link. Copy the report and paste it into a new issue." :
      "No GitHub account? Copy the report and share it with your GM.";
  }
  dialog.addEventListener("input", update);
  copy.addEventListener("click", async () => {
    try {
      await doc.defaultView.navigator.clipboard.writeText(preview.value);
      status.textContent = "Report copied.";
    } catch {
      preview.select();
      status.textContent = "Report selected. Press Ctrl+C or ⌘C to copy.";
    }
  });
  close.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  update();
  doc.body.append(dialog);
  dialog.showModal();
}
