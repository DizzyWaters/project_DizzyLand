import { DatabaseError, Pool } from "pg";
import type { PoolClient } from "pg";

import type { GameStatus } from "../dungeon/engine/state.js";

type RunConnection = Pool | PoolClient;

export interface StoredRun {
  readonly runId: string;
  readonly ownerId: string;
  readonly startId: string;
  readonly status: string;
  readonly turn: number;
  readonly seed: string;
  readonly version: string;
  readonly snapshot: unknown;
  readonly finishedAt: Date | null;
}

interface NewRun extends Pick<StoredRun, "runId" | "ownerId" | "startId" | "seed" | "version"> {
  readonly snapshot: object;
}

type InsertResult =
  | { readonly kind: "inserted"; readonly row: StoredRun }
  | { readonly kind: "start-conflict" | "SAVE_FAILED" | "SAVE_UNKNOWN" };

type SaveTurnResult =
  | { readonly kind: "saved"; readonly row: StoredRun }
  | { readonly kind: "not-current" | "SAVE_FAILED" | "SAVE_UNKNOWN" };

const RUN_COLUMNS = `
  run_id AS "runId", owner_id AS "ownerId", start_id AS "startId",
  status, completed_turn AS turn, seed, game_version AS version,
  snapshot, finished_at AS "finishedAt"
`;

export async function findByStart(db: RunConnection, ownerId: string, startId: string) {
  const { rows } = await db.query<StoredRun>(
    `SELECT ${RUN_COLUMNS} FROM dungeon_runs WHERE owner_id = $1 AND start_id = $2`,
    [ownerId, startId],
  );
  return rows.at(0);
}

export async function findActive(db: RunConnection, ownerId: string) {
  const { rows } = await db.query<StoredRun>(
    `SELECT ${RUN_COLUMNS} FROM dungeon_runs WHERE owner_id = $1 AND status = 'active'`,
    [ownerId],
  );
  return rows.at(0);
}

export async function findById(db: RunConnection, ownerId: string, runId: string) {
  const { rows } = await db.query<StoredRun>(
    `SELECT ${RUN_COLUMNS} FROM dungeon_runs WHERE owner_id = $1 AND run_id = $2`,
    [ownerId, runId],
  );
  return rows.at(0);
}

export async function findStartOrActive(db: RunConnection, ownerId: string, startId: string) {
  const { rows } = await db.query<StoredRun>(
    `SELECT ${RUN_COLUMNS} FROM dungeon_runs
     WHERE owner_id = $1 AND (start_id = $2 OR status = 'active')
     ORDER BY (start_id = $2) DESC LIMIT 1`,
    [ownerId, startId],
  );
  return rows.at(0);
}

export async function insertRun(db: RunConnection, run: NewRun): Promise<InsertResult> {
  try {
    const result = await db.query<StoredRun>(
      `INSERT INTO dungeon_runs
         (run_id, owner_id, start_id, status, completed_turn, seed, game_version, snapshot)
       VALUES ($1, $2, $3, 'active', 0, $4, $5, $6)
       RETURNING ${RUN_COLUMNS}`,
      [run.runId, run.ownerId, run.startId, run.seed, run.version, run.snapshot],
    );
    if (result.rowCount === 1) {
      return { kind: "inserted", row: result.rows[0] };
    }
    return { kind: "SAVE_UNKNOWN" };
  } catch (error) {
    if (error instanceof DatabaseError) {
      if (
        error.code === "23505" &&
        (error.constraint === "dungeon_runs_owner_start_key" ||
          error.constraint === "dungeon_runs_one_active_per_owner")
      ) {
        return { kind: "start-conflict" };
      }
      if (error.severity === "ERROR") {
        return { kind: "SAVE_FAILED" };
      }
    }
    // A disconnected client may have lost the acknowledgement of a successful insert.
    return { kind: "SAVE_UNKNOWN" };
  }
}

export async function saveTurnIfCurrent(
  db: RunConnection,
  ownerId: string,
  runId: string,
  expectedTurn: number,
  change: { readonly status: GameStatus; readonly snapshot: object },
  options?: { readonly allowOpenTransaction: boolean },
): Promise<SaveTurnResult> {
  const pooled = db instanceof Pool;
  let client: PoolClient;
  try {
    client = pooled ? await db.connect() : db;
  } catch {
    return { kind: "SAVE_FAILED" };
  }

  let discard = false;
  try {
    const transaction = client.getTransactionStatus();
    const heldWrite = transaction === "T" && !pooled && options?.allowOpenTransaction;
    if (transaction !== "I" && !heldWrite) {
      discard = true;
      return { kind: "SAVE_FAILED" };
    }

    const result = await client.query<StoredRun>(
      `UPDATE dungeon_runs
       SET completed_turn = completed_turn + 1,
           status = $4,
           snapshot = $5,
           finished_at = CASE WHEN $4 = 'active' THEN NULL ELSE CURRENT_TIMESTAMP END
       WHERE owner_id = $1 AND run_id = $2 AND status = 'active' AND completed_turn = $3
       RETURNING ${RUN_COLUMNS}`,
      [ownerId, runId, expectedTurn, change.status, change.snapshot],
    );
    if (!heldWrite && client.getTransactionStatus() !== "I") {
      discard = true;
      return { kind: "SAVE_UNKNOWN" };
    }
    if (result.rowCount === 1) {
      return { kind: "saved", row: result.rows[0] };
    }
    return { kind: result.rowCount === 0 ? "not-current" : "SAVE_UNKNOWN" };
  } catch (error) {
    const rejected = error instanceof DatabaseError && error.severity === "ERROR" &&
      !error.code?.startsWith("08") && error.code !== "40003";
    discard = !rejected;
    return { kind: rejected ? "SAVE_FAILED" : "SAVE_UNKNOWN" };
  } finally {
    if (pooled) {
      // The caller owns the lifecycle of a client it checked out itself.
      client.release(discard);
    }
  }
}
