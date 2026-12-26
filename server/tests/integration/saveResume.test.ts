import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type { Pool, PoolClient } from "pg";

import {
  createDatabasePool,
  databaseErrorCode,
  readDatabaseConfig,
} from "../../src/db/connection.js";
import type { DatabaseConfig } from "../../src/db/connection.js";
import { findById, insertRun } from "../../src/db/runStore.js";
import { createInitialState, TRAINING_MAP } from "../../src/dungeon/engine/map.js";
import { deriveZombieSpawn } from "../../src/dungeon/randomness.js";
import { loadActiveRun, loadRun, startRun } from "../../src/dungeon/runs.js";
import type { StartResult } from "../../src/dungeon/runs.js";

const SCHEMA_NAME = /^dizzyland_it_[0-9a-f]{24}$/;
const LOCK_TIMEOUT_MS = 5000;
const VERSION = "dizzyland-v1";
const FIXTURE_SEED = "Rīga";
const FIXTURE_SNAPSHOT = {
  player: { position: { x: 1, y: 0 }, hp: 8 },
  enemy: { position: { x: 2, y: 0 }, hp: 7 },
};

function requireIntegrationTarget(mode: string | undefined, config: DatabaseConfig): void {
  if (mode !== "1") {
    throw new Error("Set DIZZYLAND_INTEGRATION_TEST=1 to run PostgreSQL integration tests.");
  }
  if (
    config.host !== "127.0.0.1" || config.port !== 5432 ||
    config.database !== "dizzyland_dev" || config.user !== "dizzyland_dev"
  ) {
    throw new Error("Integration tests require the approved local PostgreSQL target.");
  }
}

function integrationConfig(): DatabaseConfig {
  const config = readDatabaseConfig();
  requireIntegrationTarget(process.env.DIZZYLAND_INTEGRATION_TEST, config);
  return config;
}

async function verifySession(db: Pool | PoolClient): Promise<number> {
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
  `, ["dizzyland_dev", "dizzyland_dev", "127.0.0.1", 5432]);
  assert.equal(session.matches, true, "Connected PostgreSQL identity differs from the approved test target.");
  return session.version;
}

// Keep PostgreSQL diagnostics that can include connection details or row data out of test output.
async function checked<T>(operation: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof assert.AssertionError) {
      throw error;
    }
    throw new Error(`${operation} failed (${databaseErrorCode(error)}).`);
  }
}

test("P01 compiled driver round-trips text, UUID and JSONB", { timeout: 10000 }, async (t) => {
  const pool = createDatabasePool(integrationConfig());
  try {
    await checked("Compiled PostgreSQL driver check", async () => {
      const version = await verifySession(pool);
      assert.equal(Math.floor(version / 10000), 16);
      t.diagnostic(`PostgreSQL 16.${version % 10000}`);
      const id = randomUUID();
      const json = { player: { position: { x: 0, y: 1 }, hp: 12 } };
      const { rows } = await pool.query<{ label: string; id: string; snapshot: unknown }>(
        "SELECT $1::text AS label, $2::uuid AS id, $3::jsonb AS snapshot",
        ["Rīga", id, json],
      );
      assert.deepEqual(rows, [{ label: "Rīga", id, snapshot: json }]);
    });
  } finally {
    await pool.end();
  }
});

interface ObjectIdentity {
  oid: string;
  owner: string;
}

function schemaIdentifier(schema: string): string {
  assert.match(schema, SCHEMA_NAME);
  return `"${schema}"`;
}

async function findSchema(client: PoolClient, schema: string) {
  const { rows } = await client.query<ObjectIdentity>(
    "SELECT oid::text, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname = $1",
    [schema],
  );
  return rows.at(0);
}

async function createTestSchema(client: PoolClient, schema: string): Promise<ObjectIdentity> {
  const identifier = schemaIdentifier(schema);
  if (await findSchema(client, schema)) {
    throw new Error("Integration schema already exists.");
  }
  await client.query(`CREATE SCHEMA ${identifier}`);
  const created = await findSchema(client, schema);
  assert.ok(created && created.owner === "dizzyland_dev", "The created schema owner could not be verified.");
  return created;
}

async function findTable(client: PoolClient, schema: ObjectIdentity) {
  const { rows } = await client.query<ObjectIdentity & { kind: string }>(`
    SELECT oid::text, pg_get_userbyid(relowner) AS owner, relkind AS kind
    FROM pg_class WHERE relnamespace = $1::oid AND relname = 'dungeon_runs'
  `, [schema.oid]);
  return rows.at(0);
}

function isolatedPool(config: DatabaseConfig, schema: string): Pool {
  schemaIdentifier(schema);
  return createDatabasePool(
    config,
    `-c search_path=${schema} -c statement_timeout=12000 -c idle_in_transaction_session_timeout=15000`,
  );
}

async function verifyIsolatedSession(
  client: PoolClient,
  schema: string,
  table?: ObjectIdentity,
): Promise<number> {
  await verifySession(client);
  const { rows: [session] } = await client.query<{
    isolated: boolean;
    table_oid: string | null;
    pid: number;
  }>(`
    SELECT current_setting('search_path') = $1 AND current_schema() = $1
      AND current_schemas(false) = ARRAY[$1::name] AS isolated,
      to_regclass('dungeon_runs')::oid::text AS table_oid,
      pg_backend_pid() AS pid
  `, [schema]);
  assert.equal(session.isolated, true, "Connection has an unexpected application search path.");
  assert.equal(session.table_oid, table?.oid ?? null, "Connection resolves an unexpected dungeon_runs table.");
  return session.pid;
}

async function cleanSchema(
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
    if (table) {
      await control.query(`DROP TABLE ${identifier}.dungeon_runs RESTRICT`);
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

function sameValue(actual: unknown, expected: unknown, message: string): void {
  assert.ok(isDeepStrictEqual(actual, expected), message);
}

async function countOwnerRows(client: PoolClient, owner: string, activeOnly = false): Promise<number> {
  const { rows: [row] } = await client.query<{ count: number }>(`
    SELECT count(*)::integer AS count FROM dungeon_runs
    WHERE owner_id = $1 AND (NOT $2::boolean OR status = 'active')
  `, [owner, activeOnly]);
  return row.count;
}

async function addFixture(client: PoolClient, options: {
  owner?: string;
  status?: string;
  turn?: number;
  version?: string;
  seed?: string;
  snapshot?: object;
  finished?: boolean;
} = {}) {
  const ownerId = options.owner ?? randomUUID();
  const runId = randomUUID();
  const startId = randomUUID();
  await client.query(`
    INSERT INTO dungeon_runs
      (run_id, owner_id, start_id, status, completed_turn, seed, game_version, snapshot, finished_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9::boolean THEN CURRENT_TIMESTAMP END)
  `, [
    runId, ownerId, startId, options.status ?? "active", options.turn ?? 3, options.seed ?? FIXTURE_SEED,
    // Bind JSON text so fixtures with array roots reach the JSONB check as JSON arrays.
    options.version ?? VERSION, JSON.stringify(options.snapshot ?? FIXTURE_SNAPSHOT), options.finished ?? false,
  ]);
  return { ownerId, runId, startId };
}

async function observeBlock(observer: PoolClient, waiter: number, blocker: number): Promise<void> {
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  do {
    const { rows: [row] } = await observer.query<{ blocked: boolean }>(
      "SELECT $2::integer = ANY(pg_blocking_pids($1)) AS blocked",
      [waiter, blocker],
    );
    if (row.blocked) {
      return;
    }
    await delay(20);
  } while (Date.now() < deadline);
  assert.fail("PostgreSQL never reported the expected concurrent insert wait.");
}

async function competeWithHeldInsert(
  writer: PoolClient,
  waiter: PoolClient,
  observer: PoolClient,
  writerPid: number,
  waiterPid: number,
  sameStart: boolean,
  commit: boolean,
) {
  const ownerId = randomUUID();
  const originalStart = randomUUID();
  const contenderStart = sameStart ? originalStart : randomUUID();
  const runId = randomUUID();
  const { player, enemy } = createInitialState(FIXTURE_SEED, deriveZombieSpawn(FIXTURE_SEED));
  let contender: Promise<StartResult> | undefined;
  let transactionOpen = true;
  await writer.query("BEGIN");
  try {
    const held = await insertRun(writer, {
      ownerId, startId: originalStart, runId, seed: FIXTURE_SEED, version: VERSION,
      snapshot: {
        player: { position: player.position, hp: player.hp },
        enemy: { position: enemy.position, hp: enemy.hp },
      },
    });
    assert.equal(held.kind, "inserted");
    contender = startRun(waiter, ownerId, contenderStart);
    await observeBlock(observer, waiterPid, writerPid);
    await writer.query(commit ? "COMMIT" : "ROLLBACK");
    transactionOpen = false;
    return { ownerId, originalStart, contenderStart, runId, result: await contender };
  } finally {
    try {
      if (transactionOpen) {
        await writer.query("ROLLBACK");
      }
    } finally {
      await contender;
    }
  }
}

test("Isolated PostgreSQL persistence", { timeout: 120000 }, async (t) => {
  const config = integrationConfig();
  const name = `dizzyland_it_${randomBytes(12).toString("hex")}`;
  const controlPool = createDatabasePool(config, "-c search_path=pg_catalog -c statement_timeout=12000");
  let control: PoolClient | undefined;
  let schema: ObjectIdentity | undefined;
  let table: Awaited<ReturnType<typeof findTable>>;
  let tableAttempted = false;
  let pool: Pool | undefined;
  const clients: PoolClient[] = [];

  await checked("Isolated PostgreSQL persistence", async () => {
    try {
      control = await controlPool.connect();
      await verifySession(control);
      const admin = control;
      t.diagnostic(`Isolated schema ${name}`);
      const createdSchema = await createTestSchema(admin, name);
      schema = createdSchema;
      await t.test("P02 opt-in, target and schema reuse guards", () => checked("P02", async () => {
        assert.throws(() => requireIntegrationTarget(undefined, config), /DIZZYLAND_INTEGRATION_TEST/);
        for (const wrongTarget of [
          { database: "another_db" }, { user: "another_role" }, { host: "localhost" }, { port: 5433 },
        ]) {
          assert.throws(
            () => requireIntegrationTarget("1", { ...config, ...wrongTarget }),
            /approved local PostgreSQL target/,
          );
        }
        assert.throws(() => schemaIdentifier("public"), assert.AssertionError);
        assert.equal(await findTable(admin, createdSchema), undefined);
        await assert.rejects(createTestSchema(admin, name), /Integration schema already exists/);
        assert.deepEqual(await findSchema(admin, name), createdSchema);
        assert.equal(await findTable(admin, createdSchema), undefined);
      }));
      const applicationPool = isolatedPool(config, name);
      pool = applicationPool;
      const a = await applicationPool.connect();
      clients.push(a);
      const pidA = await verifyIsolatedSession(a, name);
      const sql = await readFile("sql/schema.sql", "utf8");
      tableAttempted = true;
      await a.query(sql);
      const createdTable = await findTable(admin, createdSchema);
      assert.ok(createdTable?.kind === "r" && createdTable.owner === createdSchema.owner);
      await verifyIsolatedSession(a, name, createdTable);
      table = createdTable;

      const b = await applicationPool.connect();
      clients.push(b);
      const pidB = await verifyIsolatedSession(b, name, table);
      const observer = await applicationPool.connect();
      clients.push(observer);
      const observerPid = await verifyIsolatedSession(observer, name, table);
      assert.equal(new Set([pidA, pidB, observerPid]).size, 3, "Concurrency checks require independent sessions.");

      await t.test("P03 server-generated seed and committed turn zero", () => checked("P03", async () => {
        const owner = randomUUID();
        const start = randomUUID();
        const available = await applicationPool.connect();
        try {
          await verifyIsolatedSession(available, name, table);
        } finally {
          available.release();
        }
        // The three checked-out clients leave this verified connection for pool.query().
        const result = await startRun(applicationPool, owner, start);
        assert.ok(result.kind === "CREATED");
        const row = await findById(b, owner, result.run.runId);
        assert.ok(row);
        assert.equal(row.ownerId, owner);
        assert.equal(row.startId, start);
        assert.equal(row.version, VERSION);
        assert.equal(row.turn, 0);
        assert.equal(row.status, "active");
        assert.equal(row.finishedAt, null);
        assert.ok(/^[0-9a-f]{32}$/.test(row.seed), "Production seed must contain 16 hexadecimal bytes.");
        const player = { kind: "warrior", position: { x: 0, y: 1 }, hp: 12 };
        const spawn = deriveZombieSpawn(row.seed);
        const enemy = { kind: "zombie", position: spawn, hp: 10 };
        sameValue(result.run, { runId: row.runId, map: TRAINING_MAP, turn: 0, status: "active", player, enemy },
          "Visible state must match turn zero and expose only approved fields.");
        sameValue(row.snapshot, {
          player: { position: player.position, hp: 12 },
          enemy: { position: spawn, hp: 10 },
        }, "Stored snapshot must contain exactly the v1 actor data.");
        assert.equal(await countOwnerRows(b, owner), 1);
        assert.deepEqual(await startRun(a, owner, "not-a-uuid"), { kind: "INVALID_ID" });
        assert.deepEqual(await loadRun(a, owner, "not-a-uuid"), { kind: "INVALID_ID" });
      }));

      await t.test("P04 fresh pool restores the exact state without a write", () => checked("P04", async () => {
        const writePool = isolatedPool(config, name);
        let writer: PoolClient | undefined;
        let before: Awaited<ReturnType<typeof findById>>;
        let ids: Awaited<ReturnType<typeof addFixture>>;
        let writePid: number;
        try {
          writer = await writePool.connect();
          writePid = await verifyIsolatedSession(writer, name, table);
          ids = await addFixture(writer);
          before = await findById(writer, ids.ownerId, ids.runId);
        } finally {
          writer?.release();
          await writePool.end();
        }
        assert.ok(before?.seed === FIXTURE_SEED, "Fixture Unicode seed was altered.");
        const readPool = isolatedPool(config, name);
        let reader: PoolClient | undefined;
        try {
          reader = await readPool.connect();
          assert.notEqual(await verifyIsolatedSession(reader, name, table), writePid);
          const exact = await loadRun(reader, ids.ownerId, ids.runId);
          assert.ok(exact.kind === "FOUND");
          sameValue(exact.run, {
            runId: ids.runId, map: TRAINING_MAP, turn: 3, status: "active",
            player: { kind: "warrior", ...FIXTURE_SNAPSHOT.player },
            enemy: { kind: "zombie", ...FIXTURE_SNAPSHOT.enemy },
          }, "Fresh pool did not restore the expected mid-run state.");
          sameValue(await loadActiveRun(reader, ids.ownerId), exact, "Continue differs from the exact read.");
          sameValue(await findById(reader, ids.ownerId, ids.runId), before, "Loading changed the stored row.");
        } finally {
          reader?.release();
          await readPool.end();
        }
      }));

      await t.test("P05 equal start IDs for independent owners", () => checked("P05", async () => {
        const firstOwner = randomUUID();
        const secondOwner = randomUUID();
        const start = randomUUID();
        const first = await startRun(a, firstOwner, start);
        const second = await startRun(b, secondOwner, start);
        assert.ok(first.kind === "CREATED" && second.kind === "CREATED");
        assert.notEqual(first.run.runId, second.run.runId);
        sameValue(await loadActiveRun(a, firstOwner), { kind: "FOUND", run: first.run }, "Wrong first active run.");
        sameValue(await loadActiveRun(b, secondOwner), { kind: "FOUND", run: second.run }, "Wrong second active run.");
        const foreign = await loadRun(b, secondOwner, first.run.runId);
        sameValue(foreign, { kind: "NOT_FOUND" }, "A foreign run was visible.");
        sameValue(foreign, await loadRun(b, secondOwner, randomUUID()), "Foreign and missing reads differ.");
      }));

      await t.test("P06 lost start response and repeated start", () => checked("P06", async () => {
        const owner = randomUUID();
        const start = randomUUID();
        assert.equal((await startRun(a, owner, start)).kind, "CREATED");
        const saved = await loadActiveRun(b, owner);
        assert.ok(saved.kind === "FOUND");
        const before = await findById(b, owner, saved.run.runId);
        assert.ok(before);
        const retry = await startRun(b, owner, start.toUpperCase());
        sameValue(retry, { kind: "EXISTING", run: saved.run }, "Lost-response retry did not recover the save.");
        sameValue(await findById(a, owner, saved.run.runId), before, "Retry changed the saved row or seed.");
        assert.equal(await countOwnerRows(a, owner), 1);

        const later = await addFixture(a);
        const latest = await loadRun(b, later.ownerId, later.runId);
        assert.ok(latest.kind === "FOUND" && latest.run.turn === 3);
        sameValue(await startRun(b, later.ownerId, later.startId), { kind: "EXISTING", run: latest.run },
          "A repeated start did not return the latest saved state.");
        assert.equal(await countOwnerRows(a, later.ownerId), 1);
      }));

      await t.test("P07 a different start preserves the active row", () => checked("P07", async () => {
        const owner = randomUUID();
        const created = await startRun(a, owner, randomUUID());
        assert.ok(created.kind === "CREATED");
        const before = await findById(b, owner, created.run.runId);
        assert.ok(before);
        sameValue(await startRun(b, owner, randomUUID()), { kind: "ACTIVE_RUN_EXISTS" }, "Active slot conflict lost.");
        const collisionOwner = randomUUID();
        const collision = await insertRun(b, {
          ownerId: collisionOwner, runId: created.run.runId, startId: randomUUID(),
          seed: FIXTURE_SEED, version: VERSION, snapshot: FIXTURE_SNAPSHOT,
        });
        assert.equal(collision.kind, "SAVE_FAILED", "A primary key collision was misclassified as a start conflict.");
        assert.equal(await countOwnerRows(a, collisionOwner), 0);
        sameValue(await findById(a, owner, created.run.runId), before, "Different start rewrote the original.");
        assert.equal(await countOwnerRows(a, owner), 1);
      }));

      await t.test("P08 concurrent same-key starts share one durable run", async (subtest) => checked("P08", async () => {
        const owner = randomUUID();
        const start = randomUUID();
        const results = await Promise.all([startRun(a, owner, start), startRun(b, owner, start)]);
        const created = results.find((result) => result.kind === "CREATED");
        assert.ok(created?.kind === "CREATED");
        assert.deepEqual(results.map((result) => result.kind).sort(), ["CREATED", "EXISTING"]);
        for (const result of results) {
          assert.ok(result.kind === "CREATED" || result.kind === "EXISTING");
          sameValue(result.run, created.run, "Same-key callers resolved to different runs.");
        }
        assert.equal(await countOwnerRows(observer, owner), 1);

        const held = await competeWithHeldInsert(a, b, observer, pidA, pidB, true, true);
        assert.ok(held.result.kind === "EXISTING" && held.result.run.runId === held.runId);
        assert.equal(await countOwnerRows(observer, held.ownerId), 1);
        const saved = await findById(observer, held.ownerId, held.runId);
        assert.ok(saved?.seed === FIXTURE_SEED, "The committed winner's seed was lost.");
        subtest.diagnostic("Distinct sessions confirmed a same-key insert wait in pg_blocking_pids.");
      }));

      await t.test("P09 concurrent different-key starts enforce one active slot", async (subtest) => checked("P09", async () => {
        const owner = randomUUID();
        const results = await Promise.all([startRun(a, owner, randomUUID()), startRun(b, owner, randomUUID())]);
        assert.deepEqual(results.map((result) => result.kind).sort(), ["ACTIVE_RUN_EXISTS", "CREATED"]);
        assert.equal(await countOwnerRows(observer, owner), 1);
        assert.equal(await countOwnerRows(observer, owner, true), 1);

        const committed = await competeWithHeldInsert(a, b, observer, pidA, pidB, false, true);
        sameValue(committed.result, { kind: "ACTIVE_RUN_EXISTS" }, "Committed insert did not retain the active slot.");
        assert.equal(await countOwnerRows(observer, committed.ownerId), 1);

        const rolledBack = await competeWithHeldInsert(a, b, observer, pidA, pidB, false, false);
        assert.ok(rolledBack.result.kind === "CREATED");
        assert.equal(await countOwnerRows(observer, rolledBack.ownerId, true), 1);
        assert.equal(await countOwnerRows(observer, rolledBack.ownerId), 1);
        assert.equal(await findById(observer, rolledBack.ownerId, rolledBack.runId), undefined);
        const saved = await findById(observer, rolledBack.ownerId, rolledBack.result.run.runId);
        assert.ok(saved?.startId === rolledBack.contenderStart);
        subtest.diagnostic("Observed both insert waits before releasing the held transaction by commit or rollback.");
      }));

      await t.test("P10 terminal rows remain readable and free the active slot", () => checked("P10", async () => {
        const owner = randomUUID();
        const victory = await addFixture(a, {
          owner, status: "victory", turn: 5, finished: true,
          snapshot: { player: { ...FIXTURE_SNAPSHOT.player, hp: 5 }, enemy: { ...FIXTURE_SNAPSHOT.enemy, hp: 0 } },
        });
        const defeat = await addFixture(a, {
          owner, status: "defeat", turn: 4, finished: true,
          snapshot: { player: { ...FIXTURE_SNAPSHOT.player, hp: 0 }, enemy: FIXTURE_SNAPSHOT.enemy },
        });
        const won = await loadRun(b, owner, victory.runId);
        const lost = await loadRun(b, owner, defeat.runId);
        assert.ok(won.kind === "FOUND" && won.run.status === "victory" && won.run.enemy.hp === 0);
        assert.ok(lost.kind === "FOUND" && lost.run.status === "defeat" && lost.run.player.hp === 0);
        sameValue(await loadActiveRun(b, owner), { kind: "NO_ACTIVE_RUN" }, "Terminal rows occupy the active slot.");
        const fresh = await startRun(b, owner, randomUUID());
        assert.ok(fresh.kind === "CREATED");
        sameValue(await startRun(a, owner, victory.startId), { kind: "EXISTING", run: won.run },
          "A late retry failed to recover the original victory.");
        sameValue(await startRun(a, owner, defeat.startId), { kind: "EXISTING", run: lost.run },
          "A late retry failed to recover the original defeat.");
        assert.equal(await countOwnerRows(a, owner), 3);
        assert.equal(await countOwnerRows(a, owner, true), 1);
      }));

      await t.test("P11 structurally invalid and inconsistent v1 saves are preserved", () => checked("P11", async () => {
        const { player, enemy } = FIXTURE_SNAPSHOT;
        const cases = [
          { label: "missing actor", snapshot: { player } },
          { label: "extra root key", snapshot: { player, enemy, seed: "duplicated" } },
          { label: "extra actor key", snapshot: { player: { ...player, kind: "warrior" }, enemy } },
          { label: "extra coordinate key", snapshot: { player: { ...player, position: { x: 0, y: 0, z: 0 } }, enemy } },
          { label: "array", snapshot: { player: [], enemy } },
          { label: "null", snapshot: { player: null, enemy } },
          { label: "string HP", snapshot: { player: { ...player, hp: "8" }, enemy } },
          { label: "fractional HP", snapshot: { player: { ...player, hp: 3.5 }, enemy } },
          { label: "fractional coordinate", snapshot: { player: { ...player, position: { x: 0.5, y: 0 } }, enemy } },
          { label: "excess HP", snapshot: { player: { ...player, hp: 13 }, enemy } },
          { label: "overlap", snapshot: { player: { ...player, position: enemy.position }, enemy } },
          { label: "wall", snapshot: { player: { ...player, position: { x: 2, y: 1 } }, enemy } },
          { label: "off-map", snapshot: { player: { ...player, position: { x: 5, y: 0 } }, enemy } },
          { label: "active with dead Zombie", snapshot: { player, enemy: { ...enemy, hp: 0 } } },
          { label: "double death", status: "victory", finished: true,
            snapshot: { player: { ...player, hp: 0 }, enemy: { ...enemy, hp: 0 } } },
          { label: "wrong terminal status", status: "defeat", finished: true,
            snapshot: { player, enemy: { ...enemy, hp: 0 } } },
          { label: "wrong turn zero health", turn: 0, snapshot: {
            player: { position: { x: 0, y: 1 }, hp: 11 },
            enemy: { position: { x: 3, y: 1 }, hp: 10 },
          } },
          { label: "wrong turn zero Warrior tile", turn: 0, snapshot: {
            player: { position: { x: 0, y: 0 }, hp: 12 },
            enemy: { position: { x: 3, y: 1 }, hp: 10 },
          } },
          { label: "wrong turn zero spawn", turn: 0, snapshot: {
            player: { position: { x: 0, y: 1 }, hp: 12 },
            enemy: { position: { x: 2, y: 0 }, hp: 10 },
          } },
        ];
        for (const fixture of cases) {
          const { ownerId, runId, startId } = await addFixture(a, fixture);
          const before = await findById(a, ownerId, runId);
          assert.ok(before);
          const invalid = { kind: "INVALID_SAVE" };
          sameValue(await loadRun(b, ownerId, runId), invalid, `Invalid exact read: ${fixture.label}.`);
          sameValue(await startRun(b, ownerId, startId), invalid, `Invalid replay: ${fixture.label}.`);
          if (before.status === "active") {
            sameValue(await loadActiveRun(b, ownerId), invalid, `Invalid active read: ${fixture.label}.`);
            sameValue(await startRun(b, ownerId, randomUUID()), { kind: "ACTIVE_RUN_EXISTS" },
              "An invalid active snapshot released its slot.");
          }
          sameValue(await findById(a, ownerId, runId), before, `Save changed during read: ${fixture.label}.`);
          assert.equal(await countOwnerRows(a, ownerId), 1);
        }
        for (const fixture of [
          { status: "unknown" }, { turn: -1 }, { snapshot: [] }, { version: "" }, { seed: "" },
          { status: "victory", finished: true, turn: 0 }, { finished: true }, { status: "defeat" },
        ]) {
          await assert.rejects(
            addFixture(a, fixture).catch((error: unknown) => {
              throw new Error(databaseErrorCode(error));
            }),
            { message: "23514" },
          );
        }
      }));

      await t.test("P12 unknown versions are rejected before snapshot decoding", () => checked("P12", async () => {
        const { ownerId, runId, startId } = await addFixture(a, { version: "future-v2", snapshot: {} });
        const before = await findById(a, ownerId, runId);
        assert.ok(before);
        const unsupported = { kind: "UNSUPPORTED_VERSION" };
        sameValue(await loadActiveRun(b, ownerId), unsupported, "Unknown version was decoded on active lookup.");
        sameValue(await loadRun(b, ownerId, runId), unsupported, "Unknown version was decoded on exact lookup.");
        sameValue(await startRun(b, ownerId, startId), unsupported, "Unknown version was decoded on replay.");
        sameValue(await startRun(b, ownerId, randomUUID()), { kind: "ACTIVE_RUN_EXISTS" },
          "An unsupported active save released its slot.");
        sameValue(await findById(a, ownerId, runId), before, "Unsupported row was rewritten.");
        assert.equal(await countOwnerRows(a, ownerId), 1);
      }));
    } finally {
      try {
        for (const client of clients) {
          client.release();
        }
        await pool?.end();
        if (control && schema) {
          assert.ok(!tableAttempted || table, `Table creation was unverified. Inspect ${name} before cleanup.`);
          await cleanSchema(control, name, schema, table);
        }
      } finally {
        control?.release();
        await controlPool.end();
      }
    }
    await t.test("P24 released connections and removed only verified test objects", () => {
      assert.ok(schema && table, "Expected a verified schema and table for the teardown check.");
    });
  });
});
