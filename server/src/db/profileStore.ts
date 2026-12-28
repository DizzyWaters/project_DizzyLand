import type { Pool } from "pg";

interface RecentEncounter {
  readonly outcome: "victory" | "defeat";
  readonly completedTurns: number;
  readonly finishedAt: string;
}

interface ProfileRow {
  readonly victories: string;
  readonly defeats: string;
  readonly hasActiveRun: boolean;
  readonly recentEncounters: RecentEncounter[];
}

export async function loadProfile(db: Pool, ownerId: string) {
  // Keep the totals and history on the same snapshot if a turn finishes during this read.
  const { rows: [row] } = await db.query<ProfileRow>(`
    WITH recent AS (
      SELECT run_id, status, completed_turn, finished_at
      FROM dungeon_runs
      WHERE owner_id = $1 AND status IN ('victory', 'defeat')
      ORDER BY finished_at DESC, run_id DESC
      LIMIT 5
    )
    SELECT count(*) FILTER (WHERE status = 'victory') AS victories,
           count(*) FILTER (WHERE status = 'defeat') AS defeats,
           count(*) FILTER (WHERE status = 'active') > 0 AS "hasActiveRun",
           (SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'outcome', status, 'completedTurns', completed_turn, 'finishedAt', finished_at
           ) ORDER BY finished_at DESC, run_id DESC), '[]'::jsonb) FROM recent) AS "recentEncounters"
    FROM dungeon_runs
    WHERE owner_id = $1
  `, [ownerId]);

  const victories = Number(row.victories);
  const defeats = Number(row.defeats);
  const gamesPlayed = victories + defeats;
  return {
    gamesPlayed,
    victories,
    defeats,
    winPercentage: gamesPlayed === 0 ? null : Math.round(victories / gamesPlayed * 100),
    hasActiveRun: row.hasActiveRun,
    recentEncounters: row.recentEncounters.map((encounter) => ({
      ...encounter,
      finishedAt: new Date(encounter.finishedAt).toISOString(),
    })),
  };
}
