export interface AuthConfig {
  readonly origin: string;
  readonly sessionSecret: string;
  readonly schema: string;
}

export function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
}

export function readAuthConfig(env: NodeJS.ProcessEnv = process.env): AuthConfig {
  const { APP_ORIGIN, SESSION_SECRET, PGSCHEMA = "public" } = env;
  if (!SESSION_SECRET || !/^[A-Za-z0-9_-]+$/.test(SESSION_SECRET) ||
      Buffer.from(SESSION_SECRET, "base64url").length < 32 ||
      Buffer.from(SESSION_SECRET, "base64url").toString("base64url") !== SESSION_SECRET) {
    throw new Error("SESSION_SECRET must encode at least 32 random bytes in base64url.");
  }
  const url = APP_ORIGIN && URL.parse(APP_ORIGIN);
  if (!url || url.origin !== APP_ORIGIN ||
      !(url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname)))) {
    throw new Error("APP_ORIGIN must be an exact HTTPS or loopback HTTP origin.");
  }
  if (!/^[a-z_][a-z0-9_]{0,62}$/.test(PGSCHEMA)) {
    throw new Error("PGSCHEMA must be a lowercase PostgreSQL identifier.");
  }
  return { origin: APP_ORIGIN, sessionSecret: SESSION_SECRET, schema: PGSCHEMA };
}
