import { number } from "./gurps.mjs";

const EPSILON = 1e-6;

export function position(document) {
  // Foundry can animate the prepared coordinates after the move is already committed.
  const { x, y, elevation, level } = document._source ?? document;
  return { x, y, elevation, level: level ?? null };
}

export function samePosition(first, second) {
  return first.x === second.x && first.y === second.y && first.elevation === second.elevation
    && first.level === second.level;
}

export function readRoute(route) {
  const origin = route?.origin;
  const points = route?.points;
  if (!origin || ![origin.x, origin.y, origin.elevation].every(Number.isFinite)
    || (origin.level !== null && typeof origin.level !== "string") || !Array.isArray(points)
    || !points.length
    || points.some(point => !point || !Number.isInteger(point.x) || !Number.isInteger(point.y))) return null;
  return {
    origin: position(origin),
    points: points.map(({ x, y }) => ({ x, y }))
  };
}

export function waypointAt(document, point, gridless) {
  const pivot = document.getCenterPoint({ x: 0, y: 0 });
  let destination = { x: point.x - pivot.x, y: point.y - pivot.y };
  if (!gridless) destination = document.getSnappedPosition(destination);
  return { x: Math.round(destination.x), y: Math.round(destination.y) };
}

export function nativeWaypoints(route, gridless) {
  return route.points.map(point => ({ ...point, snapped: !gridless, explicit: true }));
}

export function suggestedRoute(document, grid, approach) {
  if (!approach) return null;
  const origin = position(document);
  const points = [];
  for (const center of approach.path.slice(1)) {
    const point = waypointAt(document, center, grid.isGridless);
    const last = points.at(-1) ?? origin;
    if (point.x !== last.x || point.y !== last.y) points.push(point);
  }
  return points.length ? { origin, points } : null;
}

export function assessRoute(token, grid, route, { allowance, factor, countSpent, preview }) {
  const document = token.document;
  const waypoints = nativeWaypoints(route, grid.isGridless);
  const current = position(document);
  const path = [{ x: current.x, y: current.y }, ...waypoints];
  const centers = path.map(waypoint => document.getCenterPoint(waypoint));
  const endpoint = centers.at(-1);
  const result = { waypoints, centers, endpoint, cost: null, reason: "" };
  if (!samePosition(route.origin, current)) {
    return { ...result, reason: "Token position changed. Clear the path and plot it again." };
  }
  if (typeof document.move !== "function" || typeof token.constrainMovementPath !== "function"
    || typeof token.measureMovementPath !== "function") {
    return { ...result, reason: "Native movement is unavailable for this token." };
  }
  if (!grid.isGridless && route.points.some(point => {
    const snapped = document.getSnappedPosition(point);
    return Math.round(snapped.x) !== point.x || Math.round(snapped.y) !== point.y;
  })) return { ...result, reason: "The grid or token size changed. Clear the path and plot it again." };
  if (document.locked) return { ...result, reason: "This token is locked." };

  // Foundry's terrain and constraint APIs match the workflow used by a normal token move.
  // Preview mode respects the user's vision. Playback checks with the actual movement constraints.
  const terrainPath = token.createTerrainMovementPath?.(path, { preview }) ?? path;
  const [constrainedPath, constrained] = token.constrainMovementPath(terrainPath, { preview });
  if (constrained) return { ...result, reason: "The path is blocked. Edit the waypoints before moving." };
  const steps = document.getCompleteMovementPath?.(constrainedPath) ?? constrainedPath;
  const measurement = token.measureMovementPath(steps, { preview });
  const cost = number(measurement.cost);
  if (cost === null) return { ...result, reason: "The path has an impassable segment." };
  if (cost <= EPSILON) return { ...result, reason: "Choose a waypoint outside the token’s current position." };
  if (factor === null || allowance === null) return { ...result, cost, reason: "Move allowance is unavailable for this scene." };
  const spent = countSpent ? (document.movementHistory ?? []).reduce((sum, point) => sum + (number(point.cost) ?? 0), 0) : 0;
  const remaining = Math.max(0, allowance - spent * factor);
  if (cost * factor > remaining + EPSILON) {
    return { ...result, cost, remaining, overBudget: true,
      reason: countSpent ? "The path exceeds your remaining Move this turn." : "The path exceeds the draft Move allowance." };
  }
  return { ...result, cost, remaining, distance: number(measurement.distance),
    line: steps.map(waypoint => document.getCenterPoint(waypoint)) };
}
