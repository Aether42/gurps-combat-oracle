import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categories, diagnostics, feedbackDraft, notifyError, warn } from "../scripts/feedback.mjs";

const client = {
  modules: new Map([["gurps-combat-oracle", { version: "0.1.0-dev.40" }]]),
  system: { version: "0.18.27" }, version: "14.370",
  user: { name: "Secret player", isGM: false }, world: { title: "Secret world" },
  combats: { active: { combatants: { contents: [{ name: "Secret actor" }] } } },
  settings: { get: (_, key) => ({ grapplingRuleset: "technical", resourceMode: "confirm",
    autoExecute: false, guidedDamage: true })[key] ?? "Secret setting" }
};

test("diagnostics share version, context and approved settings without custom names or actor details", () => {
  const snapshot = diagnostics({ maneuver: "Secret maneuver", step: "Queue 2/4", advanced: true }, client);
  assert.match(snapshot, /0\.1\.0-dev\.40 .*14\.370 .*0\.18\.27/);
  assert.match(snapshot, /Planner · Advanced · Player · 1 combatant/);
  assert.match(snapshot, /Maneuver: other\nStep: Queue 2\/4/);
  assert.match(snapshot, /technical .*confirm/);
  assert.match(snapshot, /Auto execute: false .*true/);
  assert.doesNotMatch(snapshot, /Secret/);
  const gm = diagnostics({ dashboard: true }, { ...client, user: { isGM: true }, combats: {},
    version: "Secret build", settings: { get: () => "Secret value" } });
  assert.match(gm, /GM dashboard · Basic · GM · 0 combatants/);
  assert.doesNotMatch(gm, /Secret|Maneuver|Step/);
});

test("only five recent GCO notice codes survive and raw messages never enter diagnostics", t => {
  const now = t.mock.method(Date, "now", () => 100);
  warn("selection", "Secret actor");
  for (let i = 0; i < 4; i++) warn("queueEdit", "Secret sheet");
  notifyError("endTurn", "Secret chat");
  const snapshot = diagnostics({}, client);
  assert.doesNotMatch(snapshot, /Secret|warn\/selection/);
  assert.equal(snapshot.match(/warn\/queueEdit/g).length, 4);
  assert.match(snapshot, /error\/endTurn/);
  now.mock.mockImplementation(() => 600101);
  assert.doesNotMatch(diagnostics({}, client), /notices/);
});

test("draft links encode the exact preview, even for special characters, without extra parameters", () => {
  const description = "Delay & freeze #42 + 日本語\n</textarea>?labels=bug&assignees=someone";
  for (const category of categories) {
    const draft = feedbackDraft(category, description, "Planner · Basic");
    const url = new URL(draft.url);
    assert.equal(url.origin + url.pathname, "https://github.com/Aether42/gurps-combat-oracle/issues/new");
    assert.deepEqual([...url.searchParams.keys()], ["title", "body"]);
    assert.equal(url.searchParams.get("title"), "[" + category + "] Delay & freeze #42 + 日本語");
    assert.equal(draft.text, url.searchParams.get("title") + "\n\n" + url.searchParams.get("body"));
    assert.ok(url.searchParams.get("body").startsWith(description));
  }
});

test("blank reports and unknown categories are blocked, diagnostics are optional, long copies remain complete", () => {
  assert.equal(feedbackDraft("Rules", "  "), null);
  assert.equal(feedbackDraft("Other", "test"), null);
  assert.equal(new URL(feedbackDraft("Bug", "test", "").url).searchParams.get("body"), "test");
  const text = "日".repeat(2000);
  const long = feedbackDraft("Bug", text, "details");
  assert.equal(long.url, null);
  assert.ok(long.text.includes(text));
});

test("all in-game categories have matching GitHub templates and label routes", () => {
  const github = new URL("../.github/", import.meta.url);
  const workflow = readFileSync(new URL("workflows/feedback.yml", github), "utf8");
  for (const name of categories) {
    const template = readFileSync(new URL("ISSUE_TEMPLATE/" + name.toLowerCase() + ".md", github), "utf8");
    assert.ok(template.includes('title: "[' + name + '] "'));
    assert.ok(workflow.includes('"[' + name + '] "*) category=' + (name === "Suggestion" ? "enhancement" : name.toLowerCase())));
  }
});
