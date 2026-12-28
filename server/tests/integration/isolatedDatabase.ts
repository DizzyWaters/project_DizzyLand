import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";

import type { Pool, PoolClient } from "pg";

import { createDatabasePool, databaseErrorCode, readDatabaseConfig } from "../../src/db/connection.js";
import type { DatabaseConfig } from "../../src/db/connection.js";

const SCHEMA_NAME = /^dizzyland_it_[0-9a-f]{24}$/;

export function requireIntegrationTarget(mode: string | undefined, config: DatabaseConfig): void {
  if (mode !== "1") {
    throw new Error("Set DIZZYLAND_INTEGRATION_TEST=1 to run PostgreSQL integration tests.");
  }
  if (
    config.host !== "127.0.0.1" || config.port !== 55432 ||
    config.database !== "dizzyland_test" || config.user !== "dizzyland_test"
  ) {
    throw new Error("Integration tests require the approved local PostgreSQL target.");
  }
}

export function integrationConfig(): DatabaseConfig {
  const config = readDatabaseConfig();
  requireIntegrationTarget(process.env.DIZZYLAND_INTEGRATION_TEST, config);
  return config;
}

export async function verifySession(db: Pool | PoolClient): Promise<number> {
  const { rows: [session] } = await db.query<{
    matches: boolean;
    version: number;
  }>(`
    SELECT current_database() = $1 AND current_user = $2 AND session_user = $2
        AND host(inet_server_addr()) = $3 AND inet_server_port() = $4
        AND EXISTS (
          SELECT FROM pg_roles WHERE rolname = current_user
            AND NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
        ) AS matches,
      current_setting('server_version_num')::integer AS version
  `, ["dizzyland_test", "dizzyland_test", "127.0.0.1", 55432]);
  assert.equal(session.matches, true, "Connected PostgreSQL identity differs from the approved test target.");
  return session.version;
}

// Keep PostgreSQL diagnostics that can include connection details or row data out of test output.
export async function checked<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof assert.AssertionError) {
      throw error;
    }
    throw new Error(`${operation} failed (${databaseErrorCode(error)}).`);
  }
}

export interface ObjectIdentity {
  oid: string;
  owner: string;
}

export function schemaIdentifier(schema: string): string {
  assert.match(schema, SCHEMA_NAME);
  return `"${schema}"`;
}

export async function findSchema(client: PoolClient, schema: string) {
  const { rows } = await client.query<ObjectIdentity>(
    "SELECT oid::text, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1",
    [schema],
  );
  return rows.at(0);
}

export async function createTestSchema(client: PoolClient, schema: string): Promise<ObjectIdentity> {
  const identifier = schemaIdentifier(schema);
  if (await findSchema(client, schema)) {
    throw new Error("Integration schema already exists.");
  }
  await client.query(`CREATE SCHEMA ${identifier}`);
  const created = await findSchema(client, schema);
  assert.ok(created && created.owner === "dizzyland_test", "The created schema owner could not be verified.");
  return created;
}

export async function findTable(client: PoolClient, schema: ObjectIdentity, name = "dungeon_runs") {
  const { rows } = await client.query<ObjectIdentity & { kind: string }>(`
    SELECT oid::text, pg_get_userbyid(relowner) AS owner, relkind AS kind
    FROM pg_class WHERE relnamespace = $1::oid AND relname = $2
  `, [schema.oid, name]);
  return rows.at(0);
}

export function isolatedPool(config: DatabaseConfig, schema: string): Pool {
  schemaIdentifier(schema);
  return createDatabasePool(
    config,
    `-c search_path=${schema} -c statement_timeout=12000 -c idle_in_transaction_session_timeout=15000`,
  );
}

export async function verifyIsolatedSession(
  client: PoolClient,
  schema: string,
  table?: ObjectIdentity,
): Promise<number> {
  await verifySession(client);
  const { rows: [session] } = await client.query<{
    isolated: boolean;
    read_committed: boolean;
    table_oid: string | null;
    pid: number;
  }>(`
    SELECT current_setting('search_path') = $1 AND current_schema() = $1
      AND current_schemas(false) = ARRAY[$1::name] AS isolated,
      current_setting('transaction_isolation') = 'read committed' AS read_committed,
      to_regclass('dungeon_runs')::oid::text AS table_oid,
      pg_backend_pid() AS pid
  `, [schema]);
  assert.equal(session.isolated, true, "Connection has an unexpected application search path.");
  assert.equal(session.read_committed, true, "Integration queries require Read Committed isolation.");
  assert.equal(session.table_oid, table?.oid ?? null, "Connection resolves an unexpected dungeon_runs table.");
  return session.pid;
}

export async function cleanSchema(
  control: PoolClient,
  name: string,
  schema: ObjectIdentity,
  table?: ObjectIdentity,
): Promise<void> {
  const identifier = schemaIdentifier(name);
  await control.query("BEGIN");
  try {
    assert.deepEqual(await findSchema(control, name), schema, "Cleanup schema identity or owner changed.");
    assert.deepEqual(await findTable(control, schema), table, "Cleanup table identity or owner changed.");
    for (const tableName of ["sessions", "dungeon_runs", "users"]) {
      const current = await findTable(control, schema, tableName);
      if (current) {
        assert.equal(current.owner, schema.owner);
        assert.equal(current.kind, "r");
        await control.query(`DROP TABLE ${identifier}.${tableName} RESTRICT`);
      }
    }
    await control.query(`DROP SCHEMA ${identifier} RESTRICT`);
    await control.query("COMMIT");
  } catch (error) {
    await control.query("ROLLBACK");
    throw error;
  }
  assert.equal(await findSchema(control, name), undefined, "Test schema still exists after cleanup.");
  assert.equal(await findTable(control, schema), undefined, "Test table still exists after cleanup.");
}


export async function installDungeon(db: PoolClient): Promise<void> {
  await db.query(await readFile("sql/schema.sql", "utf8"));
}

export async function migrateAuthentication(db: PoolClient): Promise<void> {
  try {
    await db.query(await readFile("sql/001_authentication.sql", "utf8"));
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}

export async function seedOwner(db: PoolClient, id: string = randomUUID()): Promise<string> {
  await db.query(
    `INSERT INTO users (user_id, username, password_hash) VALUES ($1, $2, $3)
     ON CONFLICT (user_id) DO NOTHING`,
    [id, id.replaceAll("-", "").slice(0, 24), "persistence fixture"],
  );
  return id;
}

export async function withIsolatedDatabase(
  run: (pool: Pool, db: PoolClient, schema: string) => Promise<void>,
): Promise<void> {
  const config = integrationConfig();
  const name = `dizzyland_it_${randomBytes(12).toString("hex")}`;
  const controlPool = createDatabasePool(config, "-c search_path=pg_catalog -c statement_timeout=12000");
  const pool = isolatedPool(config, name);
  let control: PoolClient | undefined;
  let db: PoolClient | undefined;
  let schema: ObjectIdentity | undefined;
  try {
    control = await controlPool.connect();
    await verifySession(control);
    schema = await createTestSchema(control, name);
    db = await pool.connect();
    await verifyIsolatedSession(db, name);
    await run(pool, db, name);
  } finally {
    try {
      db?.release();
      await pool.end();
      if (control && schema) {
        await cleanSchema(control, name, schema, await findTable(control, schema));
      }
    } finally {
      control?.release();
      await controlPool.end();
    }
  }
}
