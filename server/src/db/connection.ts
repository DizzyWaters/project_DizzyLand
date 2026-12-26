import { Pool } from "pg";

export interface DatabaseConfig {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
}

export function readDatabaseConfig(): DatabaseConfig {
  const { PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD } = process.env;
  if (!PGHOST?.trim() || !PGDATABASE?.trim() || !PGUSER?.trim() || !PGPASSWORD) {
    throw new Error("Required PostgreSQL configuration is missing.");
  }
  const port = Number(PGPORT);
  if (!PGPORT || !/^\d{1,5}$/.test(PGPORT) || port < 1 || port > 65535) {
    throw new Error("PGPORT must be a decimal port from 1 through 65535.");
  }
  return { host: PGHOST, port, database: PGDATABASE, user: PGUSER, password: PGPASSWORD };
}

export function databaseErrorCode(error: unknown): string {
  if (
    error instanceof Error && "code" in error &&
    typeof error.code === "string" && /^[A-Z0-9_]{1,32}$/.test(error.code)
  ) {
    return error.code;
  }
  return "UNKNOWN";
}

export function createDatabasePool(
  config: DatabaseConfig = readDatabaseConfig(),
  options?: string,
): Pool {
  const pool = new Pool({
    ...config,
    options,
    max: 4,
    min: 0,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 10000,
  });
  pool.on("error", (error) => {
    console.error(`PostgreSQL idle connection error (${databaseErrorCode(error)}).`);
  });
  return pool;
}
