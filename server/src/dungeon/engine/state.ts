export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface Player {
  readonly kind: "warrior";
  readonly position: Position;
  readonly hp: number;
}

export interface Enemy {
  readonly kind: "zombie";
  readonly position: Position;
  readonly hp: number;
}

export interface DungeonMap {
  readonly width: number;
  readonly height: number;
  readonly walls: readonly Position[];
}

export type Direction = "up" | "down" | "left" | "right";

export interface PlayerAction {
  readonly direction: Direction;
}

export type GameStatus = "active" | "victory" | "defeat";

export interface GameState {
  readonly seed: string;
  readonly turn: number;
  readonly status: GameStatus;
  readonly player: Player;
  readonly enemy: Enemy;
}

export interface CombatRolls {
  readonly playerDamage: number;
  readonly enemyDamage: number;
}

export type TurnEvent =
  | {
      readonly type: "move";
      readonly actor: Player["kind"] | Enemy["kind"];
      readonly from: Position;
      readonly to: Position;
    }
  | {
      readonly type: "attack";
      readonly actor: Player["kind"] | Enemy["kind"];
      readonly damage: number;
    };

export type TurnResult =
  | {
      readonly accepted: true;
      readonly state: GameState;
      readonly events: readonly TurnEvent[];
    }
  | {
      readonly accepted: false;
      readonly state: GameState;
      readonly reason: "blocked-move" | "game-finished";
    };
