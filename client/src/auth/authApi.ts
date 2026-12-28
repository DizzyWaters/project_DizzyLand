export interface Credentials {
  readonly username: string;
  readonly password: string;
}

export interface Session {
  readonly user: { readonly id: string; readonly username: string };
  readonly csrfToken: string;
}

export class AuthApiError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
    readonly retryAfter?: number,
  ) {
    super(code ?? "Authentication request failed");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function retrySeconds(value: string | null): number | undefined {
  if (!value) {
    return;
  }
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isSafeInteger(seconds) ? Math.max(0, seconds) : undefined;
}

async function request(path: string, status: number, signal?: AbortSignal, post?: { body: object; token?: string }) {
  const timeout = AbortSignal.timeout(8000);
  const response = await fetch(`/api/auth/${path}`, {
    cache: "no-store",
    credentials: "same-origin",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(post && {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(post.token && { "X-CSRF-Token": post.token }),
      },
      body: JSON.stringify(post.body),
    }),
  });
  const data: unknown = response.status === 200 || !response.ok ? await response.json().catch(() => null) : null;
  if (response.status !== status) {
    const code = isRecord(data) && isRecord(data.error) && typeof data.error.code === "string"
      ? data.error.code : undefined;
    throw new AuthApiError(response.status, code, retrySeconds(response.headers.get("Retry-After")));
  }
  return data;
}

function readSession(data: unknown): Session {
  if (!isRecord(data) || !isRecord(data.user) || typeof data.user.id !== "string" ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(data.user.id) ||
      typeof data.user.username !== "string" || !/^[a-z0-9_]{3,24}$/.test(data.user.username) ||
      typeof data.csrfToken !== "string" || !/^[\da-f]{64}$/.test(data.csrfToken)) {
    throw new AuthApiError(200, "UNEXPECTED_RESPONSE");
  }
  return { user: { id: data.user.id.toLowerCase(), username: data.user.username }, csrfToken: data.csrfToken };
}

export async function register(credentials: Credentials, signal: AbortSignal): Promise<void> {
  await request("register", 201, signal, { body: credentials });
}

export async function login(credentials: Credentials, signal: AbortSignal): Promise<Session> {
  return readSession(await request("login", 200, signal, { body: credentials }));
}

export async function getSession(signal?: AbortSignal): Promise<Session | null> {
  const data = await request("me", 200, signal);
  return isRecord(data) && data.user === null ? null : readSession(data);
}

export async function logout(token: string): Promise<void> {
  await request("logout", 204, undefined, { body: {}, token });
}
