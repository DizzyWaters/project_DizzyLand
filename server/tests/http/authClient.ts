import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";

import type { AuthConfig } from "../../src/http/authConfig.js";
import { postJson } from "./listener.js";

export const testOrigin = "http://localhost:5173";
export const fixturePassword = "  synthetic password 7 🔥  ";

export function testAuthConfig(schema: string): AuthConfig {
  return { origin: testOrigin, sessionSecret: randomBytes(32).toString("base64url"), schema };
}

export interface SignedIn {
  readonly cookie: string;
  readonly csrfToken: string;
  readonly user: { id: string; username: string };
}

export function authRequest(init: RequestInit = {}, signedIn?: SignedIn): RequestInit {
  const headers = new Headers(init.headers);
  headers.set("Origin", testOrigin);
  if (signedIn) {
    headers.set("Cookie", signedIn.cookie);
    headers.set("X-CSRF-Token", signedIn.csrfToken);
  }
  return { ...init, headers };
}

export function authBase(dungeonBase: string): string {
  return new URL("/api/auth", dungeonBase).href;
}

export async function register(base: string, username: string, password = fixturePassword): Promise<void> {
  const response = await fetch(`${authBase(base)}/register`, authRequest(postJson({ username, password })));
  assert.equal(response.status, 201);
  assert.ok(!response.headers.has("Set-Cookie"), "Registration issued a session cookie.");
}

export async function login(base: string, username: string, password = fixturePassword, prior?: SignedIn): Promise<SignedIn> {
  const response = await fetch(`${authBase(base)}/login`, authRequest(postJson({ username, password }), prior));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  const cookies = response.headers.getSetCookie();
  assert.ok(cookies.length === 1 || cookies.length === 2, "Login must issue a session cookie.");
  const header = cookies.at(-1)!;
  assert.ok(/^dizzyland\.sid=s%3A/.test(header), "Session ID cookie must be signed.");
  assert.ok(/; HttpOnly/i.test(header) && /; SameSite=Lax/i.test(header) && /; Path=\/(?:;|$)/i.test(header),
    "Session cookie flags are missing.");
  assert.ok(!/; Domain=|; Secure/i.test(header), "Loopback HTTP cookie has unexpected flags.");
  const { user, csrfToken } = await response.json() as { user: SignedIn["user"]; csrfToken: string };
  assert.ok(typeof csrfToken === "string" && /^[a-f0-9]{64}$/.test(csrfToken), "Invalid CSRF token.");
  return { cookie: header.split(";", 1)[0], csrfToken, user };
}
