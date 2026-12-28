import { isDirection, isRecord, isRunId, isTurn } from "./dungeonApi";
import type { TurnIntent } from "./dungeonApi";

const storageKey = "dizzyland.recovery";

export interface RecoveryHints {
  readonly runId?: string;
  readonly startId?: string;
  readonly turn?: TurnIntent;
}

function readStoredHints(): Record<string, unknown> | undefined {
  const saved = sessionStorage.getItem(storageKey);
  let data: unknown;
  try {
    data = saved && JSON.parse(saved);
  } catch {
    return;
  }
  return isRecord(data) ? data : undefined;
}

export function readRecoveryHints(userId: string): RecoveryHints {
  const data = readStoredHints();
  if (data?.userId !== userId) {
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

export function writeRecoveryHints(userId: string, hints: RecoveryHints): void {
  if (!hints.runId && !hints.startId) {
    clearRecoveryHints();
    return;
  }
  sessionStorage.setItem(storageKey, JSON.stringify({ userId, ...hints }));
}

export function clearRecoveryHints(): void {
  sessionStorage.removeItem(storageKey);
}

export function discardOtherRecoveryHints(userId: string): void {
  if (readStoredHints()?.userId !== userId) {
    clearRecoveryHints();
  }
}

export function retainRecoveryRun(userId?: string): void {
  const data = readStoredHints();
  if (isRunId(data?.userId) && (!userId || data.userId === userId) && isRunId(data.runId)) {
    writeRecoveryHints(data.userId, { runId: data.runId });
  } else {
    clearRecoveryHints();
  }
}
