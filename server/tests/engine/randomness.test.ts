import assert from "node:assert/strict";
import { test } from "node:test";

import { createInitialState, TRAINING_MAP, ZOMBIE_SPAWNS } from "../../src/dungeon/engine/map.js";
import type { Direction, GameState } from "../../src/dungeon/engine/state.js";
import { resolveTurn } from "../../src/dungeon/engine/turn.js";
import { deriveCombatRolls, deriveZombieSpawn } from "../../src/dungeon/randomness.js";

const REFERENCE_VECTORS = [
  { seed: "training", spawn: { x: 4, y: 2 }, rolls: [[5, 4], [4, 5], [4, 3], [3, 3], [4, 3]] },
  { seed: "test", spawn: { x: 4, y: 0 }, rolls: [[5, 4], [5, 5], [3, 5]] },
  { seed: "Rīga", spawn: { x: 3, y: 1 }, rolls: [[5, 5], [3, 5], [3, 4], [4, 3], [5, 3]] },
] as const;

const ENCOUNTER_SEED = "Rīga";
const ENCOUNTER_ACTIONS: readonly Direction[] = ["up", "right", "right", "right", "right"];

function playTurn(state: GameState, direction: Direction) {
  const rolls = deriveCombatRolls(state.seed, state.turn + 1);
  const result = resolveTurn(TRAINING_MAP, state, { direction }, rolls);
  assert.ok(result.accepted, `turn ${state.turn + 1}: ${direction}`);
  return { rolls, state: result.state, events: result.events };
}

test("v1 spawn reference vectors select all three approved positions in the fixed spawn list", () => {
  for (const { seed, spawn } of REFERENCE_VECTORS) {
    assert.deepEqual(deriveZombieSpawn(seed), spawn, seed);
  }
  assert.deepEqual(ZOMBIE_SPAWNS, [{ x: 3, y: 1 }, { x: 4, y: 0 }, { x: 4, y: 2 }]);
});

test("v1 combat reference vectors match Warrior and Zombie damage, including equal rolls", () => {
  for (const { seed, rolls } of REFERENCE_VECTORS) {
    for (const [index, [playerDamage, enemyDamage]] of rolls.entries()) {
      const turn = index + 1;
      assert.deepEqual(deriveCombatRolls(seed, turn), { playerDamage, enemyDamage }, `${seed}, turn ${turn}`);
    }
  }
});

test("v1 rejects byte 255 and retries the Warrior roll for training on turn 728", () => {
  // Counter 1 yields byte 40. Taking 255 modulo 3 directly would give damage 3.
  assert.deepEqual(deriveCombatRolls("training", 728), { playerDamage: 4, enemyDamage: 3 });
});

test("v1 preserves surrounding whitespace and the exact Unicode form of the seed", () => {
  assert.deepEqual(deriveCombatRolls(" training ", 1), { playerDamage: 3, enemyDamage: 4 });
  assert.deepEqual(deriveZombieSpawn("Ri\u0304ga"), { x: 4, y: 2 });
  assert.deepEqual(deriveCombatRolls("Ri\u0304ga", 1), { playerDamage: 4, enemyDamage: 3 });
});

test("spawn and damage calls reproduce their results in a different order", () => {
  const spawn = deriveZombieSpawn("training");
  const first = deriveCombatRolls("training", 1);
  const second = deriveCombatRolls("training", 2);

  assert.deepEqual(deriveCombatRolls("training", 2), second);
  assert.deepEqual(deriveZombieSpawn("test"), { x: 4, y: 0 });
  assert.deepEqual(deriveCombatRolls("training", 1), first);
  assert.deepEqual(deriveZombieSpawn("training"), spawn);
  assert.deepEqual(deriveCombatRolls("training", 2), second);
});

test("a deterministic sample stays within the approved spawn and damage ranges", () => {
  const playerValues = new Set<number>();
  const enemyValues = new Set<number>();
  for (let index = 0; index < 16; index += 1) {
    const seed = `sample-${index}`;
    const spawn = deriveZombieSpawn(seed);
    assert.ok(ZOMBIE_SPAWNS.some((tile) => tile.x === spawn.x && tile.y === spawn.y));
    for (let turn = 1; turn <= 8; turn += 1) {
      const { playerDamage, enemyDamage } = deriveCombatRolls(seed, turn);
      for (const damage of [playerDamage, enemyDamage]) {
        assert.ok(Number.isInteger(damage) && damage >= 3 && damage <= 5, `${seed}, turn ${turn}`);
      }
      playerValues.add(playerDamage);
      enemyValues.add(enemyDamage);
    }
  }
  assert.deepEqual(playerValues, new Set([3, 4, 5]));
  assert.deepEqual(enemyValues, new Set([3, 4, 5]));
});

test("damage derivation requires a positive safe integer turn", () => {
  const invalid = [0, -1, 1.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1];
  for (const turn of invalid) {
    assert.throws(() => deriveCombatRolls("training", turn), {
      name: "RangeError",
      message: "nextTurn must be a positive safe integer.",
    });
  }
  assert.deepEqual(deriveCombatRolls("training", Number.MAX_SAFE_INTEGER), {
    playerDamage: 5,
    enemyDamage: 4,
  });
});

test("a rejected move preserves the seed, completed turn, and next damage values", () => {
  const state = createInitialState(ENCOUNTER_SEED, deriveZombieSpawn(ENCOUNTER_SEED));
  const before = structuredClone(state);
  const rolls = deriveCombatRolls(state.seed, state.turn + 1);
  const result = resolveTurn(TRAINING_MAP, state, { direction: "left" }, rolls);

  assert.deepEqual(result, { accepted: false, state: before, reason: "blocked-move" });
  assert.equal(result.state, state);
  assert.equal(result.state.seed, ENCOUNTER_SEED);
  assert.equal(result.state.turn, 0);
  assert.deepEqual(deriveCombatRolls(result.state.seed, result.state.turn + 1), rolls);
});

test("a JSON snapshot after combat resumes with the same rolls, events, and victory", () => {
  let original = createInitialState(ENCOUNTER_SEED, deriveZombieSpawn(ENCOUNTER_SEED));
  for (const direction of ENCOUNTER_ACTIONS.slice(0, 3)) {
    original = playTurn(original, direction).state;
  }
  assert.equal(original.turn, 3);
  assert.equal(original.player.hp, 8);
  assert.equal(original.enemy.hp, 7);
  assert.deepEqual(original.enemy.position, { x: 2, y: 0 });

  let restored = JSON.parse(JSON.stringify(original)) as GameState;
  assert.notEqual(restored, original);
  assert.notEqual(restored.enemy.position, original.enemy.position);
  assert.deepEqual(restored, original);

  for (const direction of ENCOUNTER_ACTIONS.slice(3)) {
    const continuedTurn = playTurn(original, direction);
    const restoredTurn = playTurn(restored, direction);
    assert.deepEqual(restoredTurn, continuedTurn);
    original = continuedTurn.state;
    restored = restoredTurn.state;
  }
  assert.equal(restored.turn, 5);
  assert.equal(restored.status, "victory");
});

test("the seed Rīga reproduces the complete five-turn encounter and its ordered events", () => {
  function runEncounter() {
    const initial = createInitialState(ENCOUNTER_SEED, deriveZombieSpawn(ENCOUNTER_SEED));
    const before = structuredClone(initial);
    let state = initial;
    const turns = ENCOUNTER_ACTIONS.map((direction) => {
      const turn = playTurn(state, direction);
      state = turn.state;
      return turn;
    });
    assert.deepEqual(initial, before);
    return { initial, turns };
  }

  const run = runEncounter();
  assert.deepEqual(runEncounter(), run);
  // Each actor is listed as [x, y, hp].
  const expected = [
    [[0, 1, 12], [3, 1, 10], "active"],
    [[0, 0, 12], [3, 0, 10], "active"],
    [[1, 0, 12], [2, 0, 10], "active"],
    [[1, 0, 8], [2, 0, 7], "active"],
    [[1, 0, 5], [2, 0, 3], "active"],
    [[1, 0, 5], [2, 0, 0], "victory"],
  ] as const;
  const states = [run.initial, ...run.turns.map(({ state }) => state)];
  assert.equal(states.length, expected.length);
  for (const [turn, state] of states.entries()) {
    const [player, enemy, status] = expected[turn];
    assert.equal(state.turn, turn);
    assert.equal(state.seed, ENCOUNTER_SEED);
    assert.equal(state.status, status);
    assert.deepEqual([state.player.position.x, state.player.position.y, state.player.hp], player);
    assert.deepEqual([state.enemy.position.x, state.enemy.position.y, state.enemy.hp], enemy);
  }
  assert.deepEqual(run.turns[2].events, [
    { type: "attack", actor: "warrior", damage: 3 },
    { type: "attack", actor: "zombie", damage: 4 },
  ]);
  assert.deepEqual(run.turns[4].rolls, { playerDamage: 5, enemyDamage: 3 });
  assert.deepEqual(run.turns[4].events, [{ type: "attack", actor: "warrior", damage: 5 }]);
});
