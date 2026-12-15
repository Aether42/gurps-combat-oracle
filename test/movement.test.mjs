import assert from "node:assert/strict";
import test from "node:test";
import { assessRoute, position, readRoute, suggestedRoute, waypointAt } from "../scripts/movement.mjs";
import { Drafts } from "../scripts/state.mjs";

const origin = { x: 200, y: 300, elevation: 0, level: null };
const grid = { isGridless: false };
const route = { origin, points: [{ x: 300, y: 300 }] };
const settings = { allowance: 1, factor: 1, countSpent: true, preview: false };

test("suggested center cells become snapped waypoints without duplicate stops", () => {
  const { document } = tokenFixture();
  const path = [{ x: 250, y: 350 }, { x: 349, y: 350 }, { x: 350, y: 350 }, { x: 451, y: 350 }];
  assert.deepEqual(suggestedRoute(document, grid, { path }), {
    origin, points: [{ x: 300, y: 300 }, { x: 400, y: 300 }]
  });
  assert.equal(suggestedRoute(document, grid, { path: path.slice(0, 1) }), null);
});

function tokenFixture({ canPass = true, cost = 1 } = {}) {
  const document = {
    ...origin, movementHistory: [], move() {},
    getCenterPoint: ({ x, y }) => ({ x: x + 50, y: y + 50 }),
    getSnappedPosition: ({ x, y }) => ({ x: Math.round(x / 100) * 100, y: Math.round(y / 100) * 100 })
  };
  return {
    document,
    constrainMovementPath: path => [path, !canPass],
    measureMovementPath: () => ({ distance: 1, cost })
  };
}

test("clicks are converted to native top-left coordinates with token snapping", () => {
  const { document } = tokenFixture();
  assert.deepEqual(waypointAt(document, { x: 364, y: 344 }, false), { x: 300, y: 300 });
  assert.deepEqual(waypointAt(document, { x: 364, y: 344 }, true), { x: 314, y: 294 });
});

test("queued draft waypoints are restored and invalid saved paths are discarded", () => {
  globalThis.localStorage = { getItem: key => key === "first" ? JSON.stringify({ route }) : null };
  try {
    assert.deepEqual(new Drafts().get("first").route, route);
    assert.equal(new Drafts().get("old-draft").route, null);
    assert.equal(readRoute({ ...route, points: [{ x: null, y: 300 }] }), null);
    assert.equal(readRoute({ ...route, points: [] }), null);
  } finally {
    delete globalThis.localStorage;
  }
});

test("a route is checked with the native path, distance, cost, and vision mode", () => {
  const token = tokenFixture({ cost: 2 });
  const checks = [];
  token.createTerrainMovementPath = (path, options) => {
    checks.push(["terrain", options.preview]);
    return path;
  };
  token.constrainMovementPath = (path, options) => {
    checks.push(["wall", options.preview]);
    return [path, !options.preview];
  };
  const preview = assessRoute(token, grid, route, { ...settings, allowance: 2, preview: true });
  assert.equal(preview.reason, "");
  assert.deepEqual(preview.endpoint, { x: 350, y: 350 });
  assert.deepEqual(preview.waypoints, [{ x: 300, y: 300, snapped: true, explicit: true }]);
  assert.deepEqual([preview.distance, preview.cost], [1, 2]);
  assert.match(assessRoute(token, grid, route, settings).reason, /path is blocked/);
  assert.deepEqual(checks, [["terrain", true], ["wall", true], ["terrain", false], ["wall", false]]);
});

test("terrain and already spent Move are charged against the allowance", () => {
  assert.match(assessRoute(tokenFixture({ cost: Infinity }), grid, route, settings).reason, /impassable/);
  assert.match(assessRoute(tokenFixture({ cost: 2 }), grid, route, settings).reason, /remaining Move/);
  const token = tokenFixture();
  token.document.movementHistory = [{ cost: 0 }, { cost: 1 }];
  assert.match(assessRoute(token, grid, route, settings).reason, /remaining Move/);
  assert.equal(assessRoute(token, grid, route, { ...settings, countSpent: false }).reason, "");
});

test("a four-yard path identifies the draft allowance and excludes movement spent on the live turn", () => {
  const token = tokenFixture({ cost: 4 });
  token.document.movementHistory = [{ cost: 4 }];
  const attack = assessRoute(token, grid, route, { ...settings, countSpent: false });
  const movingAttack = assessRoute(token, grid, route, { ...settings, allowance: 7, countSpent: false });
  const confirmed = assessRoute(token, grid, route, { ...settings, allowance: 7 });
  assert.equal(attack.overBudget, true);
  assert.equal(attack.remaining, 1);
  assert.match(attack.reason, /draft Move allowance/);
  assert.equal(movingAttack.remaining, 7);
  assert.equal(movingAttack.reason, "");
  assert.equal(confirmed.remaining, 3);
  assert.equal(confirmed.overBudget, true);
});

test("movement and scene changes invalidate the saved route before playback", () => {
  const token = tokenFixture();
  token.document.x = 100;
  assert.match(assessRoute(token, grid, route, settings).reason, /position changed/);
  const resized = tokenFixture();
  resized.document.getSnappedPosition = ({ x, y }) => ({ x: x + 50, y: y + 50 });
  assert.match(assessRoute(resized, grid, route, settings).reason, /grid or token size changed/);
});

test("the actual endpoint comes from the committed coordinates during token animation", () => {
  const token = tokenFixture();
  token.document._source = { ...origin, x: 300 };
  assert.deepEqual(position(token.document), { ...origin, x: 300 });
});
