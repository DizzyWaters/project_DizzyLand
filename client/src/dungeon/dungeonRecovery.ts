import { isDirection, isRecord, isRunId, isTurn } from "./dungeonApi";
import type { TurnIntent } from "./dungeonApi";

const storageKey = "dizzyland.recovery";

export interface RecoveryHints {
  readonly runId?: string;
  readonly startId?: string;
  readonly turn?: TurnIntent;
}

export function readRecoveryHints(): RecoveryHints {
  const saved = sessionStorage.getItem(storageKey);
  let data: unknown;
  try {
    data = saved && JSON.parse(saved);
  } catch {
    return {};
  }
  if (!isRecord(data)) {
    return {};
  }

  const runId = isRunId(data.runId) ? data.runId.toLowerCase() : undefined;
  const startId = isRunId(data.startId) ? data.startId.toLowerCase() : undefined;
  const turn = data.turn;
  if (runId && isRecord(turn) && isRunId(turn.runId) && turn.runId.toLowerCase() === runId &&
      isTurn(turn.expectedTurn) && isDirection(turn.direction)) {
    return { runId, startId, turn: { runId, expectedTurn: turn.expectedTurn, direction: turn.direction } };
  }
  return { runId, startId };
}

export function writeRecoveryHints(hints: RecoveryHints): void {
  if (!hints.runId && !hints.startId) {
    sessionStorage.removeItem(storageKey);
    return;
  }
  sessionStorage.setItem(storageKey, JSON.stringify(hints));
}
