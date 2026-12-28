import express from "express";
import type { ErrorRequestHandler } from "express";
import type { Store } from "express-session";
import type { Pool } from "pg";

import type { Accounts } from "./db/accounts.js";
import { isHistorySort, loadProfile } from "./db/profileStore.js";
import type { ProfileHistoryQuery } from "./db/profileStore.js";
import { loadActiveRun, loadRun, startRun, submitTurn } from "./dungeon/runs.js";
import type { AuthConfig } from "./http/authConfig.js";
import { createAuthRouter } from "./http/authRoutes.js";
import { createDungeonRouter, sendError } from "./http/dungeonRoutes.js";
import type { DungeonServices } from "./http/dungeonRoutes.js";
import { createGuideRouter } from "./http/guideRoutes.js";
import type { GuideOptions } from "./http/guideRoutes.js";
import { validatePost } from "./http/request.js";
import { loadSession, loadSessionAccount, requireCsrf, requireUser } from "./http/sessions.js";

type Services = DungeonServices & { loadProfile: (ownerId: string, query: ProfileHistoryQuery) => ReturnType<typeof loadProfile> };

function readProfileQuery(query: Record<string, unknown>): ProfileHistoryQuery | undefined {
  if (Object.keys(query).some((key) => key !== "page" && key !== "outcome" && key !== "sort")) {
    return;
  }
  const { page: value = "1", outcome = "all", sort = "newest" } = query;
  if (typeof value !== "string" || !/^[1-9]\d{0,15}$/.test(value) ||
      (outcome !== "all" && outcome !== "victory" && outcome !== "defeat") || !isHistorySort(sort)) {
    return;
  }
  const page = Number(value);
  if (Number.isSafeInteger(page)) {
    return { page, outcome, sort };
  }
}

export function createServices(pool: Pool): Services {
  return {
    startRun: startRun.bind(null, pool),
    loadActiveRun: loadActiveRun.bind(null, pool),
    loadRun: loadRun.bind(null, pool),
    submitTurn: submitTurn.bind(null, pool),
    loadProfile: loadProfile.bind(null, pool),
  };
}

const handleJsonError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (error instanceof Error && "status" in error &&
      typeof error.status === "number" && error.status >= 400 && error.status < 500) {
    if (error.status === 415) {
      response.status(415).json({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
      return;
    }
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

export function createApp(
  services: Services,
  auth: { config: AuthConfig; accounts: Accounts; store: Store },
  guide?: GuideOptions,
) {
  const app = express();
  const { config, accounts, store } = auth;
  const secure = config.origin.startsWith("https:");
  if (secure) {
    app.set("trust proxy", "loopback");
  }
  app.disable("x-powered-by");
  app.disable("etag");
  app.use((_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  app.use("/api/guide", createGuideRouter(guide));

  const checkPost = validatePost(config.origin);
  app.use(["/api/auth", "/api/dungeon/runs", "/api/profile"], loadSession(config, store), loadSessionAccount(accounts, secure));
  app.use("/api/auth", checkPost, express.json({ limit: "4kb", strict: false }), handleJsonError,
    createAuthRouter(accounts, secure));
  app.use("/api/dungeon/runs", requireUser, checkPost, requireCsrf,
    express.json({ limit: "1kb", strict: false }), handleJsonError, createDungeonRouter(services));
  app.get("/api/profile", requireUser, async (request, response) => {
    const query = readProfileQuery(request.query);
    if (!query) {
      sendError(response, "INVALID_INPUT");
      return;
    }
    try {
      response.json(await services.loadProfile(request.authUser!.id, query));
    } catch {
      sendError(response, "READ_FAILED");
    }
  });
  app.use((_request, response) => sendError(response, "NOT_FOUND"));
  app.use(handleRequestError);
  return app;
}
