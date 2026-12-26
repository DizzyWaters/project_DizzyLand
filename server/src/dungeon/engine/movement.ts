import { isWalkable } from "./map.js";
import type { Direction, DungeonMap, Position } from "./state.js";

const STEPS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
} as const;

export function step(position: Position, direction: Direction): Position {
  const offset = STEPS[direction];
  return { x: position.x + offset.x, y: position.y + offset.y };
}

export function manhattanDistance(a: Position, b: Position): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function findPursuitStep(
  map: DungeonMap,
  from: Position,
  target: Position,
): Position | undefined {
  const distance = manhattanDistance(from, target);
  const horizontal = { x: from.x + Math.sign(target.x - from.x), y: from.y };
  const vertical = { x: from.x, y: from.y + Math.sign(target.y - from.y) };

  // Try horizontal first and require progress without entering the Warrior's tile.
  return [horizontal, vertical].find((candidate) => {
    const remaining = manhattanDistance(candidate, target);
    return remaining > 0 && remaining < distance && isWalkable(map, candidate);
  });
}
