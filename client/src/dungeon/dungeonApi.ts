export type Direction = "up" | "down" | "left" | "right";
export type GameStatus = "active" | "victory" | "defeat";
export type ActorKind = "warrior" | "zombie";

export interface Position {
  readonly x: number;
  readonly y: number;
}

export interface Actor {
  readonly kind: ActorKind;
  readonly position: Position;
  readonly hp: number;
}

export interface DungeonMap {
  readonly width: number;
  readonly height: number;
  readonly walls: readonly Position[];
}

export interface DungeonRun {
  readonly runId: string;
  readonly map: DungeonMap;
  readonly player: Actor;
  readonly enemy: Actor;
  readonly turn: number;
  readonly status: GameStatus;
}

export type TurnEvent =
  | { readonly type: "move"; readonly actor: ActorKind; readonly from: Position; readonly to: Position }
  | { readonly type: "attack"; readonly actor: ActorKind; readonly damage: number };

export interface TurnIntent {
  readonly runId: string;
  readonly expectedTurn: number;
  readonly direction: Direction;
}

export class DungeonApiError extends Error {
  constructor(readonly code: string, readonly status?: number) {
    super(code);
  }
}

export function isDirection(value: unknown): value is Direction {
  return value === "up" || value === "down" || value === "left" || value === "right";
}

export function isRunId(value: unknown): value is string {
  return typeof value === "string" && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
}

export function isTurn(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPosition(value: unknown): value is Position {
  return isRecord(value) && isTurn(value.x) && isTurn(value.y);
}

function isActor(value: unknown, kind: ActorKind): value is Actor {
  return isRecord(value) && value.kind === kind && isPosition(value.position) && isTurn(value.hp);
}

function isMap(value: unknown): value is DungeonMap {
  return isRecord(value) && isTurn(value.width) && value.width > 0 &&
    isTurn(value.height) && value.height > 0 && Array.isArray(value.walls) &&
    value.walls.every(isPosition);
}

function isRun(value: unknown): value is DungeonRun {
  return isRecord(value) && isRunId(value.runId) && isMap(value.map) && isTurn(value.turn) &&
    (value.status === "active" || value.status === "victory" || value.status === "defeat") &&
    isActor(value.player, "warrior") && isActor(value.enemy, "zombie");
}

function isEvent(value: unknown): value is TurnEvent {
  if (!isRecord(value) || (value.actor !== "warrior" && value.actor !== "zombie")) {
    return false;
  }
  return (value.type === "move" && isPosition(value.from) && isPosition(value.to)) ||
    (value.type === "attack" && isTurn(value.damage));
}

async function request(path: string, signal: AbortSignal, post?: { body: object; csrfToken: string }): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(`/api/dungeon/runs${path}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      cache: "no-store",
      credentials: "same-origin",
      ...(post && {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": post.csrfToken },
        body: JSON.stringify(post.body),
      }),
    });
  } catch {
    throw new DungeonApiError("CONNECTION_FAILED");
  }

  const data: unknown = await response.json().catch(() => null);
  if (!response.ok && isRecord(data) && isRecord(data.error) && typeof data.error.code === "string") {
    throw new DungeonApiError(data.error.code, response.status);
  }
  if (!response.ok || !isRecord(data)) {
    throw new DungeonApiError("UNEXPECTED_RESPONSE", response.status);
  }
  return data;
}

function requireRun(run: unknown): DungeonRun {
  if (!isRun(run)) {
    throw new DungeonApiError("UNEXPECTED_RESPONSE");
  }
  return run;
}

export async function startRun(startId: string, csrfToken: string, signal: AbortSignal): Promise<DungeonRun> {
  return requireRun((await request("", signal, { body: { startId }, csrfToken })).run);
}

export async function loadActiveRun(signal: AbortSignal): Promise<DungeonRun | null> {
  const { run } = await request("/active", signal);
  if (run === null) {
    return null;
  }
  const active = requireRun(run);
  if (active.status !== "active") {
    throw new DungeonApiError("UNEXPECTED_RESPONSE");
  }
  return active;
}

export async function loadRun(runId: string, signal: AbortSignal): Promise<DungeonRun> {
  const run = requireRun((await request(`/${encodeURIComponent(runId)}`, signal)).run);
  if (run.runId !== runId) {
    throw new DungeonApiError("UNEXPECTED_RESPONSE");
  }
  return run;
}

export async function submitTurn({ runId, expectedTurn, direction }: TurnIntent, csrfToken: string, signal: AbortSignal) {
  const response = await request(`/${encodeURIComponent(runId)}/turns`, signal, {
    body: { expectedTurn, direction }, csrfToken,
  });
  const run = requireRun(response.run);
  if (run.runId !== runId || run.turn !== expectedTurn + 1 ||
      !Array.isArray(response.events) || !response.events.every(isEvent)) {
    throw new DungeonApiError("UNEXPECTED_RESPONSE");
  }
  const events: readonly TurnEvent[] = response.events;
  return { run, events };
}
