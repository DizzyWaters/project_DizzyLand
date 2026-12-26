import { DatabaseError } from "pg";
import type { Pool, PoolClient } from "pg";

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
