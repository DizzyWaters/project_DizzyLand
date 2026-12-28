export interface RecentEncounter {
  readonly outcome: "victory" | "defeat";
  readonly completedTurns: number;
  readonly finishedAt: string;
}

export interface ProfileHistoryQuery {
  readonly page: number;
  readonly outcome: "all" | "victory" | "defeat";
  readonly sort: "newest" | "oldest" | "shortest" | "longest";
}

interface HistoryPage {
  readonly total: number;
  readonly page: number;
  readonly totalPages: number;
  readonly pageSize: number;
}

export interface PlayerProfile {
  readonly gamesPlayed: number;
  readonly victories: number;
  readonly defeats: number;
  readonly winPercentage: number | null;
  readonly hasActiveRun: boolean;
  readonly recentEncounters: readonly RecentEncounter[];
  readonly history: HistoryPage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isEncounter(value: unknown): value is RecentEncounter {
  return isRecord(value) && (value.outcome === "victory" || value.outcome === "defeat") &&
    isCount(value.completedTurns) && typeof value.finishedAt === "string" && Number.isFinite(Date.parse(value.finishedAt));
}

function isHistoryPage(value: unknown, length: number): value is HistoryPage {
  if (!isRecord(value) || !isCount(value.total) || !isCount(value.pageSize) || value.pageSize === 0 ||
      !isCount(value.page) || !isCount(value.totalPages) || value.totalPages !== Math.ceil(value.total / value.pageSize) ||
      value.page < 1 || value.page > Math.max(1, value.totalPages)) {
    return false;
  }
  return length === Math.min(value.pageSize, value.total - (value.page - 1) * value.pageSize);
}

function isProfile(value: unknown): value is PlayerProfile {
  return isRecord(value) && isCount(value.gamesPlayed) && isCount(value.victories) && isCount(value.defeats) &&
    (value.winPercentage === null || (isCount(value.winPercentage) && value.winPercentage <= 100)) &&
    typeof value.hasActiveRun === "boolean" && Array.isArray(value.recentEncounters) &&
    isHistoryPage(value.history, value.recentEncounters.length) && value.recentEncounters.every(isEncounter);
}

export async function getProfile({ page, outcome, sort }: ProfileHistoryQuery, signal: AbortSignal): Promise<PlayerProfile | null> {
  const query = new URLSearchParams({ page: String(page), outcome, sort });
  const response = await fetch(`/api/profile?${query}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (response.status === 401) {
    return null;
  }
  if (response.status !== 200) {
    throw new Error("Could not load the dungeon record.");
  }
  const data: unknown = await response.json();
  if (!isProfile(data)) {
    throw new Error("Unexpected dungeon record response.");
  }
  return data;
}
