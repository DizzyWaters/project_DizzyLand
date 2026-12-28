import type { Pool } from "pg";

const pageSize = 5;
const historyOrder = {
  newest: "finished_at DESC, run_id DESC",
  oldest: "finished_at ASC, run_id ASC",
  shortest: "completed_turn ASC, finished_at DESC, run_id DESC",
  longest: "completed_turn DESC, finished_at DESC, run_id DESC",
} as const;

type HistorySort = keyof typeof historyOrder;

export interface ProfileHistoryQuery {
  readonly page: number;
  readonly outcome: "all" | "victory" | "defeat";
  readonly sort: HistorySort;
}

export function isHistorySort(value: unknown): value is HistorySort {
  return typeof value === "string" && Object.hasOwn(historyOrder, value);
}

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
  readonly historyTotal: string;
  readonly historyPage: string;
}

export async function loadProfile(db: Pool, ownerId: string, { page, outcome, sort }: ProfileHistoryQuery) {
  const order = historyOrder[sort];
  // Keep the totals and history on the same snapshot if a turn finishes during this read.
  const { rows: [row] } = await db.query<ProfileRow>(`
    WITH totals AS (
      SELECT count(*) FILTER (WHERE status = 'victory') AS victories,
             count(*) FILTER (WHERE status = 'defeat') AS defeats,
             count(*) FILTER (WHERE status = 'active') > 0 AS "hasActiveRun",
             count(*) FILTER (WHERE status IN ('victory', 'defeat') AND ($2 = 'all' OR status = $2)) AS history_total
      FROM dungeon_runs
      WHERE owner_id = $1
    ), pagination AS (
      SELECT *, LEAST($3::bigint, GREATEST(1, (history_total + $4::integer - 1) / $4::integer)) AS page
      FROM totals
    ), encounters AS (
      SELECT run_id, status, completed_turn, finished_at
      FROM dungeon_runs
      WHERE owner_id = $1 AND status IN ('victory', 'defeat') AND ($2 = 'all' OR status = $2)
      ORDER BY ${order}
      LIMIT $4::integer OFFSET (SELECT (page - 1) * $4::integer FROM pagination)
    )
    SELECT victories, defeats, "hasActiveRun", history_total AS "historyTotal", page AS "historyPage",
           (SELECT COALESCE(jsonb_agg(jsonb_build_object(
             'outcome', status, 'completedTurns', completed_turn, 'finishedAt', finished_at
           ) ORDER BY ${order}), '[]'::jsonb) FROM encounters) AS "recentEncounters"
    FROM pagination
  `, [ownerId, outcome, page, pageSize]);

  const victories = Number(row.victories);
  const defeats = Number(row.defeats);
  const gamesPlayed = victories + defeats;
  const total = Number(row.historyTotal);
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
    history: { total, page: Number(row.historyPage), totalPages: Math.ceil(total / pageSize), pageSize },
  };
}
