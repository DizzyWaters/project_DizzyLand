import { randomBytes } from "node:crypto";

import argon2 from "argon2";
import { Router } from "express";
import type { Request, Response } from "express";
import { rateLimit } from "express-rate-limit";

import type { Accounts } from "../db/accounts.js";
import { hasFields } from "./request.js";
import { clearSessionCookie, destroySession, regenerateSession, requireCsrf, sessionUnavailable } from "./sessions.js";

const passwordOptions = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
// Precomputed from a random input with the same Argon2id parameters as real accounts.
const dummyHash = "$argon2id$v=19$m=19456,t=2,p=1$NtW/Dxd0T9LAKUmbOtpOaA$+EnrML3eayZT1fJTIYB1Xbk0PV841jvgXCe2zowCMqM";
const throttleWindow = 15 * 60 * 1000;

function normalizeUsername(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return;
  }
  const username = value.trim();
  return /^[A-Za-z0-9_]{3,24}$/.test(username) ? username.toLowerCase() : undefined;
}

function validPasswordInput(value: unknown): value is string {
  if (typeof value !== "string" || /[\uD800-\uDFFF]/u.test(value)) {
    return false;
  }
  const length = Array.from(value).length;
  return length >= 10 && length <= 128;
}

function invalidCredentials(response: Response): void {
  response.status(401).json({ error: { code: "INVALID_CREDENTIALS", message: "Invalid username or password" } });
}

function throttled(_request: Request, response: Response): void {
  response.status(429).json({ error: { code: "RATE_LIMITED" } });
}

function limitIp(limit: number) {
  return rateLimit({
    windowMs: throttleWindow,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: throttled,
  });
}

export function createAuthRouter(accounts: Accounts, secure: boolean) {
  const router = Router();
  const limitName = rateLimit({
    windowMs: throttleWindow,
    limit: 5,
    keyGenerator: (_request, response) => response.locals.username,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_request, response) => response.statusCode !== 401,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: throttled,
  });

  router.post("/register", limitIp(5), async (request, response) => {
    const body: unknown = request.body;
    if (!hasFields(body, "username", "password") || !validPasswordInput(body.password) ||
        !/\p{L}/u.test(body.password) || !/\p{Nd}/u.test(body.password)) {
      response.status(400).json({ error: { code: "INVALID_INPUT" } });
      return;
    }
    const username = normalizeUsername(body.username);
    if (!username) {
      response.status(400).json({ error: { code: "INVALID_INPUT" } });
      return;
    }
    try {
      const hash = await argon2.hash(body.password, passwordOptions);
      if (!await accounts.register(username, hash)) {
        response.status(409).json({ error: { code: "USERNAME_UNAVAILABLE", message: "Username unavailable" } });
        return;
      }
      response.status(201).end();
    } catch {
      sessionUnavailable(request, response);
    }
  });

  router.post("/login", limitIp(20), (request, response, next) => {
    const body: unknown = request.body;
    const username = hasFields(body, "username", "password") && normalizeUsername(body.username);
    if (!username) {
      invalidCredentials(response);
      return;
    }
    response.locals.username = username;
    next();
  }, limitName, async (request, response) => {
    const password: unknown = request.body.password;
    if (!validPasswordInput(password)) {
      invalidCredentials(response);
      return;
    }

    try {
      const account = await accounts.findCredentials(response.locals.username);
      const verified = await argon2.verify(account?.passwordHash ?? dummyHash, password);
      if (!account || !verified) {
        invalidCredentials(response);
        return;
      }

      await regenerateSession(request);
      const csrfToken = randomBytes(32).toString("hex");
      request.session.userId = account.id;
      request.session.signedInAt = Date.now();
      request.session.csrfToken = csrfToken;
      await new Promise<void>((resolve, reject) => {
        request.session.save((error: unknown) => error ? reject(error) : resolve());
      });
      response.json({ user: { id: account.id, username: account.username }, csrfToken });
    } catch {
      sessionUnavailable(request, response);
    }
  });

  router.get("/me", (request, response) => {
    response.json(request.authUser
      ? { user: request.authUser, csrfToken: request.session.csrfToken }
      : { user: null });
  });

  router.post("/logout", requireCsrf, async (request, response) => {
    if (!hasFields(request.body)) {
      response.status(400).json({ error: { code: "INVALID_INPUT" } });
      return;
    }
    if (request.authUser) {
      try {
        await destroySession(request);
      } catch {
        sessionUnavailable(request, response);
        return;
      }
      clearSessionCookie(response, secure);
    }
    response.status(204).end();
  });

  return router;
}
