import { number } from "./gurps.mjs";

const EPSILON = 1e-6;
const distanceFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function formatDistance(distance, units = "yd") {
  return distance === null ? "—" : `${distanceFormat.format(distance)}${units ? ` ${units}` : ""}`;
}

export function center(token) {
  const { x, y } = token.document.getCenterPoint();
  return { x, y };
}

export function distance(grid, from, to) {
  if (!grid) return null;
  // On a grid, count from the occupied cells. Token centers can be slightly off-center
  // when the document position is rounded to pixels, even after Foundry snaps a token.
  const waypoints = grid.isGridless ? [from, to] : [grid.getOffset(from), grid.getOffset(to)];
  return number(grid.measurePath(waypoints).distance);
}

export function sceneTargetRows(tokens, actorToken, grid, units, isGM, dispositions, { includeSelf = false } = {}) {
  const from = center(actorToken);
  return tokens.filter(token => (includeSelf || token !== actorToken) && token.actor && token.visible
    && (isGM || !token.document.hidden)).map(token => {
    const measured = distance(grid, from, center(token));
    return {
      id: token.id, token, name: token.name, img: token.document.texture.src,
      disposition: token.document.disposition, distance: measured,
      distanceText: formatDistance(measured, units),
      filter: token === actorToken ? "friendly" : dispositions.get(token.document.disposition)
    };
  }).sort((first, second) => (first.distance ?? Infinity) - (second.distance ?? Infinity)
    || first.name.localeCompare(second.name) || first.id.localeCompare(second.id));
}

export function weaponRange(attack, extendedReach = 0) {
  if (!attack) return null;
  if (attack.kind === "ranged") {
    const parts = String(attack.range ?? "").trim().match(/^(?:(\d+(?:\.\d+)?)\s*\/\s*)?(\d+(?:\.\d+)?)$/);
    if (!parts) return null;
    const max = Number(parts[2]);
    const halfDamage = parts[1] === undefined ? null : Number(parts[1]);
    return { min: 0, max, halfDamage, contains: yards => yards <= max + EPSILON };
  }
  const bands = String(attack.reach ?? "").trim().toUpperCase().replaceAll("*", "").split(/\s*,\s*/);
  const ranges = [];
  for (const band of bands) {
    if (band === "C") {
      ranges.push([0, 0]);
      continue;
    }
    const match = band.match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) return null;
    const min = Number(match[1]);
    ranges.push([min, Number(match[2] ?? min)]);
  }
  const min = Math.min(...ranges.map(range => range[0]));
  const max = Math.max(...ranges.map(range => range[1])) + extendedReach;
  return { min, max, contains: yards => {
    const reach = Math.max(0, Math.ceil(yards - EPSILON));
    return ranges.some(([from, to]) => reach >= from && reach <= to + extendedReach);
  } };
}

export function samePlane(token, target) {
  return token.document.elevation === target.document.elevation
    && token.document.level === target.document.level;
}

export function approach({ grid, token, target, allowance, weapon, toYards }) {
  if (!grid || !target || allowance === null || allowance <= 0 || !weapon || !samePlane(token, target)) return null;
  const from = center(token);
  const to = center(target);
  const initial = distance(grid, from, to);
  if (initial === null || toYards(initial) <= weapon.max + EPSILON) return null;

  let steps;
  if (grid.isGridless) {
    const fraction = Math.min(allowance, toYards(initial) - weapon.max) / toYards(initial);
    steps = [{ x: from.x + (to.x - from.x) * fraction, y: from.y + (to.y - from.y) * fraction }];
  } else {
    steps = grid.getDirectPath([from, to]).slice(1).map(offset => grid.getCenterPoint(offset));
  }
  const path = [from];
  let remaining = initial;
  let moved = 0;
  for (const point of steps) {
    const next = distance(grid, point, to);
    const spent = distance(grid, from, point);
    if (next === null || spent === null || spent <= 0 || toYards(spent) > allowance + EPSILON) break;
    if (toYards(next) <= EPSILON && weapon.min > 0) break;
    if (token.checkCollision?.(point, { origin: path.at(-1), type: "move", mode: "any" })) break;
    path.push(point);
    remaining = next;
    moved = spent;
    if (weapon.contains(toYards(remaining))) break;
  }
  if (path.length < 2) return null;
  return { path, remaining, moved };
}

export function drawApproach(element, grid, route) {
  const surface = element.getContext("2d");
  if (!surface) return;
  const width = element.width;
  const height = element.height;
  const last = route.path.at(-1);
  const cells = new Map();
  if (!grid.isGridless) {
    const cellPoints = route.path.flatMap(point => [point, ...grid.getAdjacentOffsets(point)]);
    for (const point of cellPoints) {
      const { i, j } = grid.getOffset(point);
      cells.set(`${i},${j}`, grid.getVertices(point));
    }
  }
  const points = [...route.path, ...[...cells.values()].flat()];
  const xs = points.map(({ x }) => x);
  const ys = points.map(({ y }) => y);
  const left = Math.min(...xs);
  const top = Math.min(...ys);
  const xSize = Math.max(...xs) - left;
  const ySize = Math.max(...ys) - top;
  const scale = Math.min((width - 20) / Math.max(xSize, 1), (height - 20) / Math.max(ySize, 1));
  const project = ({ x, y }) => [(x - left) * scale + (width - xSize * scale) / 2,
    (y - top) * scale + (height - ySize * scale) / 2];
  function trace(vertices, closed = false) {
    surface.beginPath();
    surface.moveTo(...project(vertices[0]));
    for (const vertex of vertices.slice(1)) surface.lineTo(...project(vertex));
    if (closed) surface.closePath();
  }
  surface.clearRect(0, 0, width, height);
  for (const vertices of cells.values()) {
    trace(vertices, true);
    surface.fillStyle = "#22282b";
    surface.strokeStyle = "#495053";
    surface.fill();
    surface.stroke();
  }
  const endpoint = grid.getVertices(last);
  if (endpoint.length) {
    trace(endpoint, true);
    surface.fillStyle = "#654826";
    surface.strokeStyle = "#edb970";
    surface.fill();
    surface.stroke();
  }
  trace(route.path);
  surface.strokeStyle = "#edb970";
  surface.lineWidth = 3;
  surface.setLineDash([6, 5]);
  surface.stroke();
  surface.setLineDash([]);
  for (const point of [route.path[0], last]) {
    surface.beginPath();
    surface.arc(...project(point), 5, 0, 2 * Math.PI);
    surface.fillStyle = "#ffd696";
    surface.fill();
  }
}
