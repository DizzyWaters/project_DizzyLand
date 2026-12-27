import express from "express";
import type { ErrorRequestHandler } from "express";
import type { Pool } from "pg";

import { loadActiveRun, loadRun, startRun, submitTurn } from "./dungeon/runs.js";
import { createDungeonRouter, sendError } from "./http/dungeonRoutes.js";
import type { DungeonServices } from "./http/dungeonRoutes.js";

export function createDungeonServices(pool: Pool): DungeonServices {
  return {
    startRun: startRun.bind(null, pool),
    loadActiveRun: loadActiveRun.bind(null, pool),
    loadRun: loadRun.bind(null, pool),
    submitTurn: submitTurn.bind(null, pool),
  };
}

const handleJsonError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (error instanceof Error && "status" in error &&
      typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    const malformed = "type" in error && error.type === "entity.parse.failed";
    sendError(response, malformed ? "MALFORMED_JSON" : "INVALID_INPUT");
    return;
  }
  next(error);
};

const handleRequestError: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const invalidPath = error instanceof URIError && "status" in error && error.status === 400;
  sendError(response, invalidPath ? "INVALID_INPUT" : "INTERNAL_ERROR");
};

export function createApp(services: DungeonServices) {
  const app = express();
  app.disable("x-powered-by");
  app.disable("etag");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });

  app.use("/api/dungeon/runs", express.json({ limit: "1kb", strict: false }), handleJsonError,
    createDungeonRouter(services));
  app.use((_request, response) => sendError(response, "NOT_FOUND"));
  app.use(handleRequestError);
  return app;
}
