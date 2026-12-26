import type { DungeonMap, GameState, Position } from "./state.js";

const WARRIOR_START = { x: 0, y: 1 } as const;
const WARRIOR_START_HP = 12;
const ZOMBIE_START_HP = 10;

export const TRAINING_MAP: DungeonMap = Object.freeze({
  width: 5,
  height: 3,
  walls: Object.freeze([Object.freeze({ x: 2, y: 1 })]),
});

export const ZOMBIE_SPAWNS: readonly Position[] = Object.freeze([
  Object.freeze({ x: 3, y: 1 }),
  Object.freeze({ x: 4, y: 0 }),
  Object.freeze({ x: 4, y: 2 }),
]);

export function samePosition(a: Position, b: Position): boolean {
  return a.x === b.x && a.y === b.y;
}

export function isWalkable(map: DungeonMap, position: Position): boolean {
  const { x, y } = position;
  return (
    Number.isInteger(x) &&
    Number.isInteger(y) &&
    x >= 0 &&
    x < map.width &&
    y >= 0 &&
    y < map.height &&
    !map.walls.some((wall) => samePosition(wall, position))
  );
}

export function createInitialState(seed: string, zombieSpawn: Position): GameState {
  if (!ZOMBIE_SPAWNS.some((spawn) => samePosition(spawn, zombieSpawn))) {
    throw new RangeError("Zombie spawn must be an approved training-map tile.");
  }

  return {
    seed,
    turn: 0,
    status: "active",
    player: { kind: "warrior", position: { ...WARRIOR_START }, hp: WARRIOR_START_HP },
    enemy: { kind: "zombie", position: { ...zombieSpawn }, hp: ZOMBIE_START_HP },
  };
}
