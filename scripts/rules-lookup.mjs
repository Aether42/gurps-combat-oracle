import { MODULE_ID } from "./state.mjs";

export const GRL_ID = "GURPSRulesLookup";
export const GRL_ENABLED = "useRulesLookup";
const RULES_TAB = "rulesSearch";
let indexPromise;

export function pdfReference(value) {
  const link = typeof value === "string" ? value.trim() : "";
  return /^(?:[a-z]+\d+|[a-z][a-z0-9-]*:[a-z0-9][a-z0-9-]*)$/i.test(link) ? link : "";
}

function ruleName(name) {
  return name.normalize("NFKC").replace(/[‘’]/g, "'").replace(/[‐‑–—]/g, "-")
    .trim().replace(/\s+/g, " ").toLowerCase();
}

function ruleAliases(title) {
  return [title, title.replace(/, [^,]+ colleges?$/, ""),
    title.replace(/ \(martial arts\)$/, "").replace(/ maneuver$/, ""),
    title.replace(/, (?:dx|st|iq|ht)\/.+$/, "")];
}

export function findRuleReferences(rows, names, kind, includeDFRPG) {
  const terms = names.filter(Boolean).map(ruleName);
  const matches = new Map();
  for (const row of rows) {
    if (typeof row?.Rule !== "string" || typeof row.Book !== "string" || !row.Book.trim() || !row.Page) continue;
    const categories = [row.Category].flat().filter(value => typeof value === "string")
      .flatMap(value => value.split(";")).map(value => value.trim().toLowerCase());
    const dungeonFantasy = categories.includes("dfrpg");
    if ((includeDFRPG === "no" && dungeonFantasy) || (includeDFRPG === "only" && !dungeonFantasy)) continue;
    const allowed = kind === "spell" ? ["spells"] : kind === "maneuver" ? ["combat"]
      : kind === "option" ? ["combat", "techniques"] : ["combat", "techniques", "equipment", "skills"];
    if (!categories.some(category => allowed.includes(category))) continue;

    const label = ruleName(row.Rule);
    const [, spellTitle, combatTitle, skillTitle] = ruleAliases(label);
    const title = kind === "spell" ? spellTitle : kind === "grapple" && categories.includes("skills") ? skillTitle : combatTitle;
    const rank = terms.findIndex(term => term === label || term === title);
    if (rank < 0) continue;
    const entry = { book: row.Book.trim(), page: String(row.Page).trim(), link: pdfReference(row.Link) };
    if (!entry.page) continue;
    const key = `${entry.book}\t${entry.page}`;
    const previous = matches.get(key);
    if (!previous || rank < previous.rank || (rank === previous.rank && !previous.entry.link && entry.link)) {
      matches.set(key, { rank, entry });
    }
  }
  const results = [...matches.values()];
  const first = Math.min(...results.map(result => result.rank));
  return results.filter(result => result.rank === first).map(result => result.entry);
}

export function grlEnabled() {
  return Boolean(game.modules.get(GRL_ID)?.active && game.settings.get(MODULE_ID, GRL_ENABLED));
}

export async function lookupRuleTerms(terms) {
  if (!grlEnabled() || !terms.length) return [];
  indexPromise ??= (async () => {
    const response = await fetch(foundry.utils.getRoute(`modules/${GRL_ID}/assets/gurps_rules.json`));
    if (!response.ok) throw new Error(`GRL index returned HTTP ${response.status}`);
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("GRL index is not a list of references.");
    const index = new Map();
    for (const row of rows) {
      if (typeof row?.Rule !== "string") continue;
      for (const alias of new Set(ruleAliases(ruleName(row.Rule)))) {
        if (!index.has(alias)) index.set(alias, []);
        index.get(alias).push(row);
      }
    }
    return index;
  })().catch(error => {
    console.warn("GURPS Combat Oracle | Could not load the GRL index", error);
    return null;
  });
  const index = await indexPromise;
  if (!index) return [];
  const settings = game.settings;
  const includeDFRPG = settings.settings.has(`${GRL_ID}.IncludeDFRPG`) ? settings.get(GRL_ID, "IncludeDFRPG") : "both";
  return terms.map(({ names, kind }) => {
    const rows = new Set(names.filter(Boolean).flatMap(name => index.get(ruleName(name)) ?? []));
    return findRuleReferences(rows, names, kind, includeDFRPG);
  });
}

export function searchGRL(query) {
  if (!query || !game.modules.get(GRL_ID)?.active || !ui[RULES_TAB]) return false;
  ui.sidebar.changeTab(RULES_TAB, "primary");
  if (!ui.sidebar.expanded) ui.sidebar.expand();
  const app = ui.sidebar.popouts?.[RULES_TAB] ?? ui[RULES_TAB];
  const input = app.element?.querySelector('input[data-action="search"]');
  if (input) {
    input.value = query;
    input.dispatchEvent(new input.ownerDocument.defaultView.Event("input", { bubbles: true }));
    input.focus();
  }
  if (ui.sidebar.popouts?.[RULES_TAB]) app.bringToFront();
  return Boolean(input);
}

export async function openRulePDF(link) {
  link = pdfReference(link);
  if (!link || typeof globalThis.GURPS?.executeOTF !== "function") return false;
  const { extractBookAndPage } = await import(new URL("../../../systems/gurps/module/pdf/pdf-refs.js", import.meta.url));
  const pages = game.journal.contents.flatMap(journal => journal.pages.contents)
    .filter(page => page.type === "pdf" && page.system?.code);
  const setting = GURPS.modules?.Pdf?.settings?.basicSetPDFSetting;
  const book = extractBookAndPage(link, pages.map(page => page.system.code), setting)?.book;
  const page = pages.find(candidate => candidate.system.code === book);
  // The Game Aid may open a store page for an unconfigured PDF. Only hand off configured, readable journals.
  if (!page || !page.src || !page.testUserPermission(game.user, "LIMITED")) return false;
  return GURPS.executeOTF(`[PDF:${link}]`);
}
