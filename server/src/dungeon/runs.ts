import { randomBytes, randomUUID } from "node:crypto";

import type { Pool, PoolClient } from "pg";

import { findActive, findById, findByStart, findStartOrActive, insertRun, saveTurnIfCurrent } from "../db/runStore.js";
import type { StoredRun } from "../db/runStore.js";
import { createInitialState, isWalkable, samePosition, TRAINING_MAP, ZOMBIE_SPAWNS } from "./engine/map.js";
import type { Direction, DungeonMap, Enemy, GameState, GameStatus, Player, PlayerAction, Position, TurnEvent } from "./engine/state.js";
import { resolveTurn } from "./engine/turn.js";
import { deriveCombatRolls, deriveZombieSpawn } from "./randomness.js";

export const LOCAL_DEVELOPMENT_OWNER_ID = "d2000000-0000-4000-8000-000000000001";

const GAME_VERSION = "dizzyland-v1";
const WARRIOR_START = { x: 0, y: 1 };
const WARRIOR_MAX_HP = 12;
const ZOMBIE_MAX_HP = 10;
const MAX_COMPLETED_TURN = 2147483647;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type RunConnection = Pool | PoolClient;
type SaveDataError = "INVALID_SAVE" | "UNSUPPORTED_VERSION";
type ReadError = "INVALID_ID" | "READ_FAILED" | SaveDataError;
type TurnReadError = "READ_FAILED" | "NOT_FOUND" | SaveDataError;

interface VisibleRun {
  readonly runId: string;
  readonly map: DungeonMap;
  readonly turn: number;
  readonly status: GameStatus;
  readonly player: Player;
  readonly enemy: Enemy;
}

export type StartResult =
  | { readonly kind: "CREATED" | "EXISTING"; readonly run: VisibleRun }
  | { readonly kind: ReadError | "ACTIVE_RUN_EXISTS" | "START_CONFLICT" | "SAVE_FAILED" | "SAVE_UNKNOWN" };

export type LoadResult =
  | { readonly kind: "FOUND"; readonly run: VisibleRun }
  | { readonly kind: ReadError | "NOT_FOUND" | "NO_ACTIVE_RUN" };

export type SubmitResult =
  | { readonly kind: "SAVED"; readonly run: VisibleRun; readonly events: readonly TurnEvent[] }
  | { readonly kind: "INVALID_ID" | "INVALID_TURN" | "INVALID_ACTION" | TurnReadError |
      "RUN_FINISHED" | "STALE_TURN" | "MOVE_BLOCKED" | "TURN_LIMIT" | "SAVE_FAILED" | "SAVE_UNKNOWN" };

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function hasKeys<Key extends string>(value: unknown, ...keys: Key[]): value is Record<Key, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function readActor(value: unknown, maxHp: number): { position: Position; hp: number } | undefined {
  if (!hasKeys(value, "position", "hp") || !hasKeys(value.position, "x", "y")) {
    return;
  }
  const { hp, position: { x, y } } = value;
  if (
    typeof hp !== "number" || !Number.isInteger(hp) || hp < 0 || hp > maxHp ||
    typeof x !== "number" || typeof y !== "number" || !isWalkable(TRAINING_MAP, { x, y })
  ) {
    return;
  }
  return { position: { x, y }, hp };
}

function decodeV1State(
  { snapshot, status, turn, seed }: Pick<StoredRun, "snapshot" | "status" | "turn" | "seed">,
): GameState | undefined {
  if (
    !hasKeys(snapshot, "player", "enemy") ||
    !Number.isInteger(turn) || turn < 0 || turn > MAX_COMPLETED_TURN ||
    typeof seed !== "string" || seed.length === 0
  ) {
    return;
  }
  const player = readActor(snapshot.player, WARRIOR_MAX_HP);
  const enemy = readActor(snapshot.enemy, ZOMBIE_MAX_HP);
  if (!player || !enemy || samePosition(player.position, enemy.position)) {
    return;
  }

  if (status === "active") {
    if (player.hp === 0 || enemy.hp === 0) {
      return;
    }
  } else if (status === "victory" || status === "defeat") {
    const defeated = status === "victory" ? enemy : player;
    const survivor = status === "victory" ? player : enemy;
    if (defeated.hp !== 0 || survivor.hp === 0 || turn === 0) {
      return;
    }
  } else {
    return;
  }

  if (
    turn === 0 && (
      player.hp !== WARRIOR_MAX_HP || enemy.hp !== ZOMBIE_MAX_HP ||
      !samePosition(player.position, WARRIOR_START) ||
      !ZOMBIE_SPAWNS.some((spawn) => samePosition(spawn, enemy.position))
    )
  ) {
    return;
  }

  return {
    seed, turn, status,
    player: { kind: "warrior", position: player.position, hp: player.hp },
    enemy: { kind: "zombie", position: enemy.position, hp: enemy.hp },
  };
}

function toGameState(row: StoredRun): GameState | SaveDataError {
  if (typeof row.version !== "string" || row.version.length === 0) {
    return "INVALID_SAVE";
  }
  if (row.version !== GAME_VERSION) {
    return "UNSUPPORTED_VERSION";
  }
  const state = decodeV1State(row);
  const { finishedAt } = row;
  const validFinishTime = row.status === "active"
    ? finishedAt === null
    : finishedAt instanceof Date && Number.isFinite(finishedAt.getTime());
  return state && validFinishTime ? state : "INVALID_SAVE";
}

function snapshotForSave({ player, enemy }: GameState) {
  return {
    player: { position: player.position, hp: player.hp },
    enemy: { position: enemy.position, hp: enemy.hp },
  };
}

function visibleResult<Kind extends "CREATED" | "EXISTING" | "FOUND" | "SAVED">(
  row: StoredRun,
  kind: Kind,
): { kind: Kind; run: VisibleRun } | { kind: SaveDataError } {
  const state = toGameState(row);
  if (typeof state === "string") {
    return { kind: state };
  }
  return {
    kind,
    run: {
      runId: row.runId, map: TRAINING_MAP, turn: state.turn,
      status: state.status, player: state.player, enemy: state.enemy,
    },
  };
}

export async function startRun(db: RunConnection, ownerId: string, startId: string): Promise<StartResult> {
  if (!isUuid(ownerId) || !isUuid(startId)) {
    return { kind: "INVALID_ID" };
  }

  let existing: StoredRun | undefined;
  try {
    existing = await findByStart(db, ownerId, startId);
  } catch {
    return { kind: "READ_FAILED" };
  }
  if (existing) {
    return visibleResult(existing, "EXISTING");
  }

  const runId = randomUUID();
  const seed = randomBytes(16).toString("hex");
  const initial = createInitialState(seed, deriveZombieSpawn(seed));
  const inserted = await insertRun(db, {
    runId, ownerId, startId, seed, version: GAME_VERSION,
    snapshot: snapshotForSave(initial),
  });
  if (inserted.kind === "inserted") {
    return visibleResult(inserted.row, "CREATED");
  }
  if (inserted.kind !== "start-conflict") {
    return { kind: inserted.kind };
  }

  let competing: StoredRun | undefined;
  try {
    competing = await findStartOrActive(db, ownerId, startId);
  } catch {
    return { kind: "READ_FAILED" };
  }
  if (!competing) {
    return { kind: "START_CONFLICT" };
  }
  if (competing.startId === startId.toLowerCase()) {
    return visibleResult(competing, "EXISTING");
  }
  return { kind: "ACTIVE_RUN_EXISTS" };
}

async function load(
  find: () => Promise<StoredRun | undefined>,
  missing: "NO_ACTIVE_RUN" | "NOT_FOUND",
): Promise<LoadResult> {
  try {
    const row = await find();
    return row ? visibleResult(row, "FOUND") : { kind: missing };
  } catch {
    return { kind: "READ_FAILED" };
  }
}

export async function loadActiveRun(db: RunConnection, ownerId: string): Promise<LoadResult> {
  if (!isUuid(ownerId)) {
    return { kind: "INVALID_ID" };
  }
  return load(() => findActive(db, ownerId), "NO_ACTIVE_RUN");
}

export async function loadRun(db: RunConnection, ownerId: string, runId: string): Promise<LoadResult> {
  if (!isUuid(ownerId) || !isUuid(runId)) {
    return { kind: "INVALID_ID" };
  }
  return load(() => findById(db, ownerId, runId), "NOT_FOUND");
}

function readDirection(action: unknown): Direction | undefined {
  if (!hasKeys(action, "direction")) {
    return;
  }
  const { direction } = action;
  if (direction === "up" || direction === "down" || direction === "left" || direction === "right") {
    return direction;
  }
}

async function readTurnState(db: RunConnection, ownerId: string, runId: string): Promise<GameState | TurnReadError> {
  try {
    const row = await findById(db, ownerId, runId);
    return row ? toGameState(row) : "NOT_FOUND";
  } catch {
    return "READ_FAILED";
  }
}

/** Use a pool or a caller-owned client in autocommit mode. */
export async function submitTurn(
  db: RunConnection,
  ownerId: string,
  runId: string,
  expectedTurn: number,
  action: PlayerAction,
): Promise<SubmitResult> {
  if (!isUuid(ownerId) || !isUuid(runId)) {
    return { kind: "INVALID_ID" };
  }
  if (!Number.isSafeInteger(expectedTurn) || expectedTurn < 0) {
    return { kind: "INVALID_TURN" };
  }
  const direction = readDirection(action);
  if (!direction) {
    return { kind: "INVALID_ACTION" };
  }

  const state = await readTurnState(db, ownerId, runId);
  if (typeof state === "string") {
    return { kind: state };
  }
  if (state.status !== "active") {
    return { kind: "RUN_FINISHED" };
  }
  if (state.turn !== expectedTurn) {
    return { kind: "STALE_TURN" };
  }

  const nextTurn = state.turn + 1;
  const rolls = deriveCombatRolls(state.seed, nextTurn);
  const resolved = resolveTurn(TRAINING_MAP, state, { direction }, rolls);
  if (!resolved.accepted) {
    return { kind: resolved.reason === "blocked-move" ? "MOVE_BLOCKED" : "RUN_FINISHED" };
  }
  if (nextTurn > MAX_COMPLETED_TURN) {
    return { kind: "TURN_LIMIT" };
  }
  const next = resolved.state;
  const snapshot = snapshotForSave(next);
  if (next.seed !== state.seed || next.turn !== nextTurn || !decodeV1State({ ...next, snapshot })) {
    return { kind: "SAVE_FAILED" };
  }

  const saved = await saveTurnIfCurrent(db, ownerId, runId, expectedTurn, { status: next.status, snapshot });
  if (saved.kind === "saved") {
    const confirmed = visibleResult(saved.row, "SAVED");
    return confirmed.kind === "SAVED" ? { ...confirmed, events: resolved.events } : confirmed;
  }
  if (saved.kind !== "not-current") {
    return { kind: saved.kind };
  }

  const latest = await readTurnState(db, ownerId, runId);
  if (typeof latest === "string") {
    return { kind: latest };
  }
  return { kind: latest.status === "active" ? "STALE_TURN" : "RUN_FINISHED" };
}
