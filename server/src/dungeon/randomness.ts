import { createHash } from "node:crypto";

import { MAX_DAMAGE, MIN_DAMAGE } from "./engine/combat.js";
import { ZOMBIE_SPAWNS } from "./engine/map.js";
import type { CombatRolls, Position } from "./engine/state.js";

type Purpose = "spawn" | "warrior" | "zombie";

const BYTE_VALUES = 256;
const DAMAGE_VALUES = MAX_DAMAGE - MIN_DAMAGE + 1;

function deriveIndex(seed: string, turn: number, purpose: Purpose, count: number): number {
  if (!Number.isInteger(count) || count < 1 || count > BYTE_VALUES) {
    throw new RangeError("Range size must be an integer from 1 through 256.");
  }

  // Keep only complete sets of remainders so every outcome has the same number of bytes.
  const limit = Math.floor(BYTE_VALUES / count) * count;
  for (let counter = 0; ; counter += 1) {
    const input = JSON.stringify(["dizzyland-v1", seed, turn, purpose, counter]);
    const byte = createHash("sha256").update(input, "utf8").digest()[0];
    if (byte < limit) {
      return byte % count;
    }
  }
}

export function deriveZombieSpawn(seed: string): Position {
  const index = deriveIndex(seed, 0, "spawn", ZOMBIE_SPAWNS.length);
  return ZOMBIE_SPAWNS[index];
}

export function deriveCombatRolls(seed: string, nextTurn: number): CombatRolls {
  if (!Number.isSafeInteger(nextTurn) || nextTurn < 1) {
    throw new RangeError("nextTurn must be a positive safe integer.");
  }

  return {
    playerDamage: MIN_DAMAGE + deriveIndex(seed, nextTurn, "warrior", DAMAGE_VALUES),
    enemyDamage: MIN_DAMAGE + deriveIndex(seed, nextTurn, "zombie", DAMAGE_VALUES),
  };
}
