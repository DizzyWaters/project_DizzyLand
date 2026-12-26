import assert from "node:assert/strict";
import { test } from "node:test";

import { createInitialState, TRAINING_MAP } from "../../src/dungeon/engine/map.js";
import type {
  CombatRolls,
  GameStatus,
  PlayerAction,
  Position,
} from "../../src/dungeon/engine/state.js";
import { resolveTurn } from "../../src/dungeon/engine/turn.js";

test("identical inputs produce equivalent turns without mutating state, map, action or rolls", () => {
  const map = Object.freeze({
    width: 5,
    height: 3,
    walls: Object.freeze([Object.freeze({ x: 2, y: 1 })]),
  });
  const player = Object.freeze({
    kind: "warrior" as const,
    position: Object.freeze({ x: 1, y: 0 }),
    hp: 12,
  });
  const enemy = Object.freeze({
    kind: "zombie" as const,
    position: Object.freeze({ x: 3, y: 0 }),
    hp: 10,
  });
  const state = Object.freeze({ player, enemy, seed: "pure-seed", turn: 4, status: "active" as const });
  const action = Object.freeze({ direction: "down" as const });
  const rolls = Object.freeze({ playerDamage: 4, enemyDamage: 3 });
  const original = structuredClone({ map, state, action, rolls });
  const first = resolveTurn(map, state, action, rolls);
  const second = resolveTurn(map, state, action, rolls);

  assert.ok(first.accepted);
  assert.deepEqual(first.state.player.position, { x: 1, y: 1 });
  assert.deepEqual(first.state.enemy.position, { x: 2, y: 0 });
  assert.equal(first.state.turn, 5);
  assert.equal(first.state.seed, "pure-seed");
  assert.deepEqual(first, second);
  assert.deepEqual({ map, state, action, rolls }, original);
});

test("the training encounter reaches victory in five turns with fixed inputs", () => {
  const turns: {
    action: PlayerAction;
    rolls: CombatRolls;
    player: Position;
    enemy: Position;
    playerHp: number;
    enemyHp: number;
    status: GameStatus;
  }[] = [
    {
      action: { direction: "up" }, rolls: { playerDamage: 3, enemyDamage: 3 },
      player: { x: 0, y: 0 }, enemy: { x: 3, y: 0 }, playerHp: 12, enemyHp: 10, status: "active",
    },
    {
      action: { direction: "right" }, rolls: { playerDamage: 3, enemyDamage: 3 },
      player: { x: 1, y: 0 }, enemy: { x: 2, y: 0 }, playerHp: 12, enemyHp: 10, status: "active",
    },
    {
      action: { direction: "right" }, rolls: { playerDamage: 4, enemyDamage: 3 },
      player: { x: 1, y: 0 }, enemy: { x: 2, y: 0 }, playerHp: 9, enemyHp: 6, status: "active",
    },
    {
      action: { direction: "right" }, rolls: { playerDamage: 4, enemyDamage: 4 },
      player: { x: 1, y: 0 }, enemy: { x: 2, y: 0 }, playerHp: 5, enemyHp: 2, status: "active",
    },
    {
      action: { direction: "right" }, rolls: { playerDamage: 3, enemyDamage: 5 },
      player: { x: 1, y: 0 }, enemy: { x: 2, y: 0 }, playerHp: 5, enemyHp: 0, status: "victory",
    },
  ];
  let state = createInitialState("walkthrough-seed", { x: 3, y: 1 });
  assert.equal(state.turn, 0);
  assert.deepEqual(state.player.position, { x: 0, y: 1 });
  assert.deepEqual(state.enemy.position, { x: 3, y: 1 });
  assert.equal(state.player.hp, 12);
  assert.equal(state.enemy.hp, 10);
  assert.equal(state.status, "active");

  for (const [index, turn] of turns.entries()) {
    const result = resolveTurn(TRAINING_MAP, state, turn.action, turn.rolls);
    assert.ok(result.accepted, `turn ${index + 1}`);
    state = result.state;
    assert.deepEqual(state.player.position, turn.player);
    assert.deepEqual(state.enemy.position, turn.enemy);
    assert.equal(state.player.hp, turn.playerHp);
    assert.equal(state.enemy.hp, turn.enemyHp);
    assert.equal(state.turn, index + 1);
    assert.equal(state.status, turn.status);
    assert.equal(state.seed, "walkthrough-seed");
  }
});
