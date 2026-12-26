import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createInitialState,
  isWalkable,
  TRAINING_MAP,
  ZOMBIE_SPAWNS,
} from "../../src/dungeon/engine/map.js";
import type { Direction, GameState, Position } from "../../src/dungeon/engine/state.js";
import { resolveTurn } from "../../src/dungeon/engine/turn.js";

const initial = createInitialState("movement-seed", { x: 4, y: 2 });
const rolls = { playerDamage: 4, enemyDamage: 3 };

function stateAt(player: Position, enemy: Position = initial.enemy.position): GameState {
  return {
    ...initial,
    player: { ...initial.player, position: player },
    enemy: { ...initial.enemy, position: enemy },
  };
}

test("the 5 × 3 training map has exactly one wall and three approved spawns", () => {
  assert.deepEqual(TRAINING_MAP, { width: 5, height: 3, walls: [{ x: 2, y: 1 }] });
  for (let y = 0; y < 3; y += 1) {
    for (let x = 0; x < 5; x += 1) {
      assert.equal(isWalkable(TRAINING_MAP, { x, y }), x !== 2 || y !== 1);
    }
  }
  assert.deepEqual(ZOMBIE_SPAWNS, [{ x: 3, y: 1 }, { x: 4, y: 0 }, { x: 4, y: 2 }]);
  assert.throws(() => createInitialState("seed", { x: 1, y: 1 }), RangeError);
});

test("each approved initial state has the correct actors, HP, seed, and a walkable route", () => {
  const routes = [
    { spawn: { x: 3, y: 1 }, tiles: [[0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [3, 1]] },
    { spawn: { x: 4, y: 0 }, tiles: [[0, 1], [0, 0], [1, 0], [2, 0], [3, 0], [4, 0]] },
    { spawn: { x: 4, y: 2 }, tiles: [[0, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2]] },
  ];

  for (const { spawn, tiles } of routes) {
    const state = createInitialState("known-seed", spawn);
    assert.deepEqual(state, {
      seed: "known-seed",
      turn: 0,
      status: "active",
      player: { kind: "warrior", position: { x: 0, y: 1 }, hp: 12 },
      enemy: { kind: "zombie", position: spawn, hp: 10 },
    });
    assert.deepEqual(tiles[0], [0, 1]);
    assert.deepEqual(tiles.at(-1), [spawn.x, spawn.y]);
    for (const [i, [x, y]] of tiles.entries()) {
      assert.ok(isWalkable(TRAINING_MAP, { x, y }));
      if (i > 0) {
        const [previousX, previousY] = tiles[i - 1];
        assert.equal(Math.abs(x - previousX) + Math.abs(y - previousY), 1);
      }
    }
  }
});

test("each cardinal move changes position by one tile and advances the turn once", () => {
  const cases: { direction: Direction; from: Position; to: Position }[] = [
    { direction: "up", from: { x: 1, y: 1 }, to: { x: 1, y: 0 } },
    { direction: "down", from: { x: 1, y: 1 }, to: { x: 1, y: 2 } },
    { direction: "left", from: { x: 1, y: 0 }, to: { x: 0, y: 0 } },
    { direction: "right", from: { x: 1, y: 0 }, to: { x: 2, y: 0 } },
  ];
  for (const { direction, from, to } of cases) {
    const result = resolveTurn(TRAINING_MAP, stateAt(from), { direction }, rolls);
    assert.ok(result.accepted, direction);
    assert.deepEqual(result.state.player.position, to, direction);
    assert.deepEqual(result.events[0], { type: "move", actor: "warrior", from, to });
    assert.equal(result.state.turn, 1);
  }
});

test("the four map edges and the wall reject a turn before an adjacent Zombie can attack", () => {
  const cases: { direction: Direction; player: Position; enemy: Position }[] = [
    { direction: "up", player: { x: 0, y: 0 }, enemy: { x: 1, y: 0 } },
    { direction: "down", player: { x: 0, y: 2 }, enemy: { x: 1, y: 2 } },
    { direction: "left", player: { x: 0, y: 1 }, enemy: { x: 0, y: 0 } },
    { direction: "right", player: { x: 4, y: 1 }, enemy: { x: 4, y: 0 } },
    { direction: "right", player: { x: 1, y: 1 }, enemy: { x: 1, y: 0 } },
  ];

  for (const { direction, player, enemy } of cases) {
    const state = { ...stateAt(player, enemy), turn: 4 };
    const result = resolveTurn(TRAINING_MAP, state, { direction }, rolls);
    assert.deepEqual(result, { accepted: false, state, reason: "blocked-move" });
    assert.equal(result.state, state);
    assert.equal(state.turn, 4);
    assert.deepEqual(state.player, { kind: "warrior", position: player, hp: 12 });
    assert.deepEqual(state.enemy, { kind: "zombie", position: enemy, hp: 10 });
  }
});

test("the Zombie chooses a horizontal step when both directions are open", () => {
  const state = stateAt({ x: 1, y: 0 }, { x: 3, y: 2 });
  const result = resolveTurn(TRAINING_MAP, state, { direction: "down" }, rolls);
  assert.ok(result.accepted);
  assert.deepEqual(result.state.enemy.position, { x: 2, y: 2 });
  assert.deepEqual(result.events[1], {
    type: "move",
    actor: "zombie",
    from: { x: 3, y: 2 },
    to: { x: 2, y: 2 },
  });
  assert.equal(result.events.length, 2);
});

test("a diagonally adjacent Zombie tries vertical pursuit when the wall blocks horizontal pursuit", () => {
  const state = stateAt({ x: 1, y: 0 }, { x: 3, y: 1 });
  const result = resolveTurn(TRAINING_MAP, state, { direction: "right" }, rolls);
  assert.ok(result.accepted);
  assert.deepEqual(result.state.player.position, { x: 2, y: 0 });
  assert.deepEqual(result.state.enemy.position, { x: 3, y: 0 });
  assert.equal(result.events[1].type, "move");
  assert.equal(result.events.length, 2);
  assert.equal(result.state.player.hp, 12);
});

test("a vertically aligned Zombie moves into adjacency and attacks only on a later turn", () => {
  const state = stateAt({ x: 0, y: 0 }, { x: 1, y: 2 });
  const first = resolveTurn(TRAINING_MAP, state, { direction: "right" }, rolls);
  assert.ok(first.accepted);
  assert.deepEqual(first.state.enemy.position, { x: 1, y: 1 });
  assert.equal(first.state.player.hp, 12);
  assert.deepEqual(first.events.map(({ type }) => type), ["move", "move"]);

  const second = resolveTurn(TRAINING_MAP, first.state, { direction: "down" }, rolls);
  assert.ok(second.accepted);
  assert.deepEqual(second.events, [
    { type: "attack", actor: "warrior", damage: 4 },
    { type: "attack", actor: "zombie", damage: 3 },
  ]);
  assert.equal(second.state.player.hp, 9);
});

test("the Zombie waits when the wall blocks its only distance-reducing step", () => {
  const state = stateAt({ x: 1, y: 0 }, { x: 3, y: 1 });
  const result = resolveTurn(TRAINING_MAP, state, { direction: "down" }, rolls);
  assert.ok(result.accepted);
  assert.deepEqual(result.state.player.position, { x: 1, y: 1 });
  assert.deepEqual(result.state.enemy.position, { x: 3, y: 1 });
  assert.equal(result.state.player.hp, 12);
  assert.equal(result.events.length, 1);
});
