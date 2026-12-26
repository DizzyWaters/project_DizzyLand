import { applyDamage } from "./combat.js";
import { isWalkable, samePosition } from "./map.js";
import { findPursuitStep, manhattanDistance, step } from "./movement.js";
import type {
  CombatRolls,
  DungeonMap,
  GameState,
  GameStatus,
  PlayerAction,
  TurnEvent,
  TurnResult,
} from "./state.js";

export function resolveTurn(
  map: DungeonMap,
  state: GameState,
  action: PlayerAction,
  rolls: CombatRolls,
): TurnResult {
  if (state.status !== "active") {
    return { accepted: false, state, reason: "game-finished" };
  }

  const destination = step(state.player.position, action.direction);
  if (!isWalkable(map, destination)) {
    return { accepted: false, state, reason: "blocked-move" };
  }

  let { player, enemy } = state;
  const events: TurnEvent[] = [];

  if (enemy.hp > 0 && samePosition(destination, enemy.position)) {
    const damage = rolls.playerDamage;
    enemy = { ...enemy, hp: applyDamage(enemy.hp, damage) };
    events.push({ type: "attack", actor: player.kind, damage });
  } else {
    events.push({ type: "move", actor: player.kind, from: player.position, to: destination });
    player = { ...player, position: destination };
  }

  if (enemy.hp > 0) {
    if (manhattanDistance(enemy.position, player.position) === 1) {
      const damage = rolls.enemyDamage;
      player = { ...player, hp: applyDamage(player.hp, damage) };
      events.push({ type: "attack", actor: enemy.kind, damage });
    } else {
      const pursuit = findPursuitStep(map, enemy.position, player.position);
      if (pursuit) {
        events.push({ type: "move", actor: enemy.kind, from: enemy.position, to: pursuit });
        enemy = { ...enemy, position: pursuit };
      }
    }
  }

  let status: GameStatus = "active";
  if (enemy.hp === 0) {
    status = "victory";
  } else if (player.hp === 0) {
    status = "defeat";
  }

  return {
    accepted: true,
    state: { ...state, player, enemy, status, turn: state.turn + 1 },
    events,
  };
}
