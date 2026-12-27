import { Router } from "express";
import type { Response } from "express";

import type { Direction, PlayerAction } from "../dungeon/engine/state.js";
import { LOCAL_DEVELOPMENT_OWNER_ID } from "../dungeon/runs.js";
import type { LoadResult, StartResult, SubmitResult } from "../dungeon/runs.js";

export interface DungeonServices {
  startRun(ownerId: string, startId: string): Promise<StartResult>;
  loadActiveRun(ownerId: string): Promise<LoadResult>;
  loadRun(ownerId: string, runId: string): Promise<LoadResult>;
  submitTurn(ownerId: string, runId: string, expectedTurn: number, action: PlayerAction): Promise<SubmitResult>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ownerId = LOCAL_DEVELOPMENT_OWNER_ID;

const errorStatuses = {
  INVALID_INPUT: 400,
  MALFORMED_JSON: 400,
  INVALID_ID: 400,
  INVALID_TURN: 400,
  INVALID_ACTION: 400,
  NOT_FOUND: 404,
  ACTIVE_RUN_EXISTS: 409,
  START_CONFLICT: 409,
  STALE_TURN: 409,
  RUN_FINISHED: 409,
  TURN_LIMIT: 409,
  MOVE_BLOCKED: 422,
  INVALID_SAVE: 500,
  UNSUPPORTED_VERSION: 500,
  INTERNAL_ERROR: 500,
  READ_FAILED: 503,
  SAVE_FAILED: 503,
  SAVE_UNKNOWN: 503,
} satisfies Record<
  Exclude<StartResult["kind"] | LoadResult["kind"] | SubmitResult["kind"],
    "CREATED" | "EXISTING" | "FOUND" | "NO_ACTIVE_RUN" | "SAVED"> |
    "INVALID_INPUT" | "MALFORMED_JSON" | "INTERNAL_ERROR",
  number
>;

export function sendError(response: Response, code: keyof typeof errorStatuses): void {
  response.status(errorStatuses[code]).json({ error: { code } });
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuid.test(value);
}

function hasFields<Key extends string>(value: unknown, ...fields: Key[]): value is Record<Key, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

function isDirection(value: unknown): value is Direction {
  return value === "up" || value === "down" || value === "left" || value === "right";
}

export function createDungeonRouter(services: DungeonServices) {
  const router = Router();

  router.post("/", async (request, response) => {
    const body: unknown = request.body;
    if (!hasFields(body, "startId") || !isUuid(body.startId)) {
      sendError(response, "INVALID_INPUT");
      return;
    }

    const result = await services.startRun(ownerId, body.startId);
    if (result.kind === "CREATED" || result.kind === "EXISTING") {
      response.status(result.kind === "CREATED" ? 201 : 200).json({ run: result.run });
    } else {
      sendError(response, result.kind);
    }
  });

  router.get("/active", async (_request, response) => {
    const result = await services.loadActiveRun(ownerId);
    if (result.kind === "FOUND") {
      response.json({ run: result.run });
    } else if (result.kind === "NO_ACTIVE_RUN") {
      response.json({ run: null });
    } else {
      sendError(response, result.kind);
    }
  });

  router.get("/:runId", async (request, response) => {
    const { runId } = request.params;
    if (!isUuid(runId)) {
      sendError(response, "INVALID_INPUT");
      return;
    }

    const result = await services.loadRun(ownerId, runId);
    if (result.kind === "FOUND") {
      response.json({ run: result.run });
    } else {
      sendError(response, result.kind === "NO_ACTIVE_RUN" ? "NOT_FOUND" : result.kind);
    }
  });

  router.post("/:runId/turns", async (request, response) => {
    const { runId } = request.params;
    const body: unknown = request.body;
    if (!isUuid(runId) || !hasFields(body, "expectedTurn", "direction") ||
        typeof body.expectedTurn !== "number" || !Number.isSafeInteger(body.expectedTurn) ||
        body.expectedTurn < 0 || !isDirection(body.direction)) {
      sendError(response, "INVALID_INPUT");
      return;
    }

    const result = await services.submitTurn(ownerId, runId, body.expectedTurn, { direction: body.direction });
    if (result.kind === "SAVED") {
      response.json({ run: result.run, events: result.events });
    } else {
      sendError(response, result.kind);
    }
  });

  return router;
}
