import assert from "node:assert/strict";
import { test } from "node:test";

import { createInitialState, TRAINING_MAP } from "../../src/dungeon/engine/map.js";
import type { GameState, PlayerAction } from "../../src/dungeon/engine/state.js";
import { resolveTurn } from "../../src/dungeon/engine/turn.js";

const initial = createInitialState("combat-seed", { x: 3, y: 1 });
const adjacent: GameState = {
  ...initial,
  player: { ...initial.player, position: { x: 3, y: 0 } },
};
const attack: PlayerAction = { direction: "down" };

test("moving into the Zombie attacks without moving and retaliation follows the Warrior's hit", () => {
  for (const [playerDamage, zombieHp] of [[3, 7], [5, 5]]) {
    const result = resolveTurn(TRAINING_MAP, adjacent, attack, { playerDamage, enemyDamage: 3 });
    assert.ok(result.accepted);
    assert.equal(result.state.enemy.hp, zombieHp);
    assert.equal(result.state.player.hp, 9);
    assert.deepEqual(result.state.player.position, { x: 3, y: 0 });
    assert.deepEqual(result.state.enemy.position, { x: 3, y: 1 });
    assert.equal(result.state.turn, 1);
    assert.equal(result.state.status, "active");
    assert.deepEqual(result.events, [
      { type: "attack", actor: "warrior", damage: playerDamage },
      { type: "attack", actor: "zombie", damage: 3 },
    ]);
    assert.equal(adjacent.player.hp, 12);
    assert.equal(adjacent.enemy.hp, 10);
  }
});

test("stepping into orthogonal adjacency lets the Zombie attack a Warrior who has not attacked", () => {
  const state = {
    ...initial,
    player: { ...initial.player, position: { x: 4, y: 0 } },
  };
  const result = resolveTurn(TRAINING_MAP, state, { direction: "down" }, {
    playerDamage: 5,
    enemyDamage: 4,
  });
  assert.ok(result.accepted);
  assert.deepEqual(result.state.player.position, { x: 4, y: 1 });
  assert.deepEqual(result.state.enemy.position, { x: 3, y: 1 });
  assert.equal(result.state.player.hp, 8);
  assert.equal(result.state.enemy.hp, 10);
  assert.deepEqual(result.events, [
    { type: "move", actor: "warrior", from: { x: 4, y: 0 }, to: { x: 4, y: 1 } },
    { type: "attack", actor: "zombie", damage: 4 },
  ]);
});

test("two maximum hits defeat a full-health Zombie when the Warrior survives", () => {
  const rolls = { playerDamage: 5, enemyDamage: 3 };
  const first = resolveTurn(TRAINING_MAP, adjacent, attack, rolls);
  assert.ok(first.accepted);
  assert.equal(first.state.enemy.hp, 5);
  assert.equal(first.state.player.hp, 9);

  const second = resolveTurn(TRAINING_MAP, first.state, attack, rolls);
  assert.ok(second.accepted);
  assert.equal(second.state.turn, 2);
  assert.equal(second.state.enemy.hp, 0);
  assert.equal(second.state.player.hp, 9);
  assert.equal(second.state.status, "victory");
});

test("three minimum hits leave the Zombie at 1 HP and the Warrior alive", () => {
  let state = adjacent;
  for (const [turn, enemyHp, playerHp] of [[1, 7, 9], [2, 4, 6], [3, 1, 3]]) {
    const result = resolveTurn(TRAINING_MAP, state, attack, { playerDamage: 3, enemyDamage: 3 });
    assert.ok(result.accepted);
    assert.equal(result.state.turn, turn);
    assert.equal(result.state.enemy.hp, enemyHp);
    assert.equal(result.state.player.hp, playerHp);
    assert.equal(result.state.status, "active");
    state = result.state;
  }
});

test("a killing blow clamps Zombie HP to zero, prevents retaliation and ends the run", () => {
  const state = {
    ...adjacent,
    turn: 5,
    player: { ...adjacent.player, hp: 1 },
    enemy: { ...adjacent.enemy, hp: 2 },
  };
  const rolls = { playerDamage: 5, enemyDamage: 5 };
  const result = resolveTurn(TRAINING_MAP, state, attack, rolls);
  assert.ok(result.accepted);
  assert.equal(result.state.status, "victory");
  assert.equal(result.state.turn, 6);
  assert.equal(result.state.enemy.hp, 0);
  assert.equal(result.state.player.hp, 1);
  assert.deepEqual(result.events, [{ type: "attack", actor: "warrior", damage: 5 }]);
  assert.deepEqual(resolveTurn(TRAINING_MAP, result.state, { direction: "left" }, rolls), {
    accepted: false,
    state: result.state,
    reason: "game-finished",
  });
});

test("a Zombie killing blow clamps Warrior HP to zero, advances the turn and ends the run", () => {
  const state = {
    ...adjacent,
    turn: 5,
    player: { ...adjacent.player, hp: 2 },
  };
  const rolls = { playerDamage: 3, enemyDamage: 5 };
  const result = resolveTurn(TRAINING_MAP, state, attack, rolls);
  assert.ok(result.accepted);
  assert.equal(result.state.status, "defeat");
  assert.equal(result.state.turn, 6);
  assert.equal(result.state.player.hp, 0);
  assert.equal(result.state.enemy.hp, 7);
  assert.deepEqual(result.events, [
    { type: "attack", actor: "warrior", damage: 3 },
    { type: "attack", actor: "zombie", damage: 5 },
  ]);
  assert.deepEqual(resolveTurn(TRAINING_MAP, result.state, attack, rolls), {
    accepted: false,
    state: result.state,
    reason: "game-finished",
  });
});

test("invalid damage is rejected when an attack would use it", () => {
  for (const invalid of [2, 6, 3.5, NaN]) {
    assert.throws(
      () => resolveTurn(TRAINING_MAP, adjacent, attack, { playerDamage: invalid, enemyDamage: 3 }),
      RangeError,
    );
    assert.throws(
      () => resolveTurn(TRAINING_MAP, adjacent, attack, { playerDamage: 3, enemyDamage: invalid }),
      RangeError,
    );
  }
});

test("unused damage inputs have no influence on movement or a killing blow", () => {
  assert.deepEqual(
    resolveTurn(TRAINING_MAP, initial, { direction: "up" }, { playerDamage: 3, enemyDamage: 3 }),
    resolveTurn(TRAINING_MAP, initial, { direction: "up" }, { playerDamage: 5, enemyDamage: 5 }),
  );
  const state = { ...adjacent, enemy: { ...adjacent.enemy, hp: 2 } };
  const kill = resolveTurn(TRAINING_MAP, state, attack, { playerDamage: 3, enemyDamage: 3 });
  assert.ok(kill.accepted);
  assert.equal(kill.state.status, "victory");
  assert.deepEqual(
    resolveTurn(TRAINING_MAP, state, attack, { playerDamage: 3, enemyDamage: NaN }),
    kill,
  );
});
