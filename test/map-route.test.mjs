import assert from "node:assert/strict";
import test from "node:test";
import { MapRoute } from "../scripts/map-route.mjs";

function fixture(t) {
  const view = new EventTarget();
  const board = new EventTarget();
  const control = {};
  const captured = new Set();
  const frames = new Map();
  let frameId = 0;
  let hit = board;
  const added = [];
  const previews = [];
  Object.assign(board, {
    ownerDocument: { defaultView: view, elementFromPoint: () => hit },
    classList: { add() {}, remove() {} },
    setPointerCapture: id => captured.add(id),
    hasPointerCapture: id => captured.has(id),
    releasePointerCapture: id => captured.delete(id)
  });
  const originals = { canvas: globalThis.canvas, requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame };
  globalThis.canvas = { app: { view: board }, dimensions: { rect: { contains: () => true } },
    canvasCoordinatesFromClient: point => point };
  globalThis.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  const map = new MapRoute();
  map.start({ add: point => added.push(point), preview: point => previews.push(point),
    grabOffset: () => ({ x: -5, y: 0 }), done: () => map.stopEditing() });
  t.after(() => {
    map.stopEditing();
    Object.assign(globalThis, originals);
  });
  function emit(type, attributes = {}) {
    const event = new Event(type, { cancelable: true });
    const props = { target: board, pointerId: 1, button: 0, clientX: 55, clientY: 50, detail: 1, ...attributes };
    for (const [key, value] of Object.entries(props)) Object.defineProperty(event, key, { value });
    view.dispatchEvent(event);
    return event;
  }
  function paint() {
    for (const [id, callback] of frames) {
      frames.delete(id);
      callback();
    }
  }
  return { view, board, control, captured, emit, paint, added, previews, hit: element => { hit = element; } };
}

test("plot clicks bypass later canvas handlers and add one waypoint on release", t => {
  const { view, emit, added, captured } = fixture(t);
  let downstream = 0;
  view.addEventListener("pointerdown", () => downstream++);
  assert.equal(emit("pointerdown").defaultPrevented, true);
  assert.equal(downstream, 0);
  assert.equal(captured.has(1), true);
  assert.deepEqual(added, []);
  emit("pointerup");
  emit("click");
  assert.deepEqual(added, [{ x: 55, y: 50 }]);
  assert.equal(captured.size, 0);
});

test("dragging preserves the grab point, previews the destination, and saves only the drop", t => {
  const { emit, paint, added, previews } = fixture(t);
  emit("pointerdown", { ctrlKey: true });
  emit("pointermove", { clientX: 105 });
  emit("pointermove", { clientX: 155 });
  paint();
  assert.deepEqual(previews, [{ x: 150, y: 50 }]);
  assert.deepEqual(added, []);
  emit("pointerup", { clientX: 155 });
  assert.deepEqual(added, [{ x: 150, y: 50 }]);
  assert.equal(previews.at(-1), null);
});

test("a drop over UI is discarded and Escape returns input to Foundry", t => {
  const { emit, paint, added, previews, control, hit, captured } = fixture(t);
  emit("pointerdown");
  emit("pointermove", { clientX: 155 });
  paint();
  hit(control);
  emit("pointerup", { clientX: 155 });
  assert.deepEqual(added, []);
  assert.equal(previews.at(-1), null);
  assert.equal(emit("click", { target: control }).defaultPrevented, true);
  hit(control);
  assert.equal(emit("pointerdown", { target: control }).defaultPrevented, false);
  assert.equal(emit("click", { target: control }).defaultPrevented, false);
  assert.equal(emit("keydown", { key: "Escape" }).defaultPrevented, true);
  assert.equal(captured.size, 0);
  assert.equal(emit("pointerdown").defaultPrevented, false);
});
