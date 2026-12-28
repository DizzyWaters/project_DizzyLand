import { timingSafeEqual } from "node:crypto";

import connectPgSimple from "connect-pg-simple";
import type { Request, RequestHandler, Response } from "express";
import session from "express-session";
import type { SessionData, Store } from "express-session";
import type { Pool } from "pg";

import type { Account, Accounts } from "../db/accounts.js";
import { isLoopbackHost } from "./authConfig.js";
import type { AuthConfig } from "./authConfig.js";

declare module "express-session" {
  interface SessionData {
    userId?: string;
    signedInAt?: number;
    csrfToken?: string;
  }
}

declare module "express-serve-static-core" {
  interface Request {
    authUser?: Account;
  }
}

export const IDLE_MS = 30 * 60 * 1000;
export const ABSOLUTE_MS = 8 * 60 * 60 * 1000;
const cookieName = "dizzyland.sid";
const tokenPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

class PostgresSessionStore extends connectPgSimple(session) {
  override get(sid: string, callback: (error: unknown, data?: SessionData | null) => void): void {
    super.get(sid, (error: unknown, data) => {
      if (error) {
        callback(new Error("Session lookup failed."));
        return;
      }
      if (data) {
        callback(null, data);
        return;
      }
      // The store filters idle-expired rows out of get. Remove the stale ID now as well as pruning periodically.
      this.destroy(sid, callback);
    });
  }
}

export function createSessionStore(pool: Pool, schema: string) {
  return new PostgresSessionStore({
    pool,
    schemaName: schema,
    tableName: "sessions",
    createTableIfMissing: false,
    disableTouch: false,
    errorLog: () => console.error("PostgreSQL session maintenance failed."),
  });
}

function cookieOptions(secure: boolean) {
  return { path: "/", httpOnly: true, sameSite: "lax" as const, secure };
}

export function clearSessionCookie(response: Response, secure: boolean): void {
  response.clearCookie(cookieName, cookieOptions(secure));
}

export function sessionUnavailable(request: Request, response: Response): void {
  // Avoid issuing a cookie or triggering another write after a failed explicit session operation.
  delete (request as Partial<Request>).session;
  response.status(503).json({ error: { code: "AUTH_UNAVAILABLE" } });
}

export function destroySession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.session.destroy((error: unknown) => error ? reject(error) : resolve());
  });
}

export function regenerateSession(request: Request): Promise<void> {
  return new Promise((resolve, reject) => {
    request.sessionStore.regenerate(request, (error: unknown) => error ? reject(error) : resolve());
  });
}

export function loadSession(config: AuthConfig, store: Store): RequestHandler {
  const secure = config.origin.startsWith("https:");
  const middleware = session({
    name: cookieName,
    store,
    secret: config.sessionSecret,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { ...cookieOptions(secure), maxAge: IDLE_MS },
  });
  return (request, response, next) => {
    if (secure ? !request.secure : !isLoopbackHost(request.hostname)) {
      response.status(403).json({ error: { code: "TRANSPORT_REJECTED" } });
      return;
    }
    middleware(request, response, (error?: unknown) => {
      if (error || !request.session) {
        sessionUnavailable(request, response);
        return;
      }
      next();
    });
  };
}

export function loadSessionAccount(accounts: Accounts, secure: boolean): RequestHandler {
  return async (request, response, next) => {
    const { userId, signedInAt, csrfToken } = request.session;
    if (userId === undefined && signedInAt === undefined && csrfToken === undefined) {
      if (/(?:^|;\s*)dizzyland\.sid=/.test(request.get("Cookie") ?? "")) {
        clearSessionCookie(response, secure);
      }
      next();
      return;
    }

    try {
      const now = Date.now();
      if (typeof userId === "string" && uuidPattern.test(userId) &&
          typeof signedInAt === "number" && Number.isSafeInteger(signedInAt) &&
          signedInAt <= now && now - signedInAt < ABSOLUTE_MS &&
          typeof csrfToken === "string" && tokenPattern.test(csrfToken)) {
        const account = await accounts.findAccount(userId);
        const remaining = signedInAt + ABSOLUTE_MS - Date.now();
        if (account && remaining > 0) {
          request.authUser = account;
          request.session.cookie.originalMaxAge = Math.min(IDLE_MS, remaining);
          next();
          return;
        }
      }
      await destroySession(request);
      clearSessionCookie(response, secure);
      next();
    } catch {
      sessionUnavailable(request, response);
    }
  };
}

export const requireUser: RequestHandler = (request, response, next) => {
  if (!request.authUser) {
    response.status(401).json({ error: { code: "AUTH_REQUIRED" } });
    return;
  }
  next();
};

export const requireCsrf: RequestHandler = (request, response, next) => {
  if (request.method === "POST" && request.authUser) {
    const token = request.get("X-CSRF-Token");
    if (!token || !tokenPattern.test(token) ||
        !timingSafeEqual(Buffer.from(token), Buffer.from(request.session.csrfToken!))) {
      response.status(403).json({ error: { code: "CSRF_REJECTED" } });
      return;
    }
  }
  next();
};
