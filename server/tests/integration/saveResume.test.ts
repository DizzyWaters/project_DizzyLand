import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import type { Pool, PoolClient } from "pg";

import { createApp, createDungeonServices } from "../../src/app.js";
import {
  createDatabasePool,
  databaseErrorCode,
  readDatabaseConfig,
} from "../../src/db/connection.js";
import type { DatabaseConfig } from "../../src/db/connection.js";
import { findById, insertRun, saveTurnIfCurrent } from "../../src/db/runStore.js";
import { createInitialState, TRAINING_MAP, ZOMBIE_SPAWNS } from "../../src/dungeon/engine/map.js";
import type { Direction, GameState, PlayerAction } from "../../src/dungeon/engine/state.js";
import { resolveTurn } from "../../src/dungeon/engine/turn.js";
import { deriveCombatRolls, deriveZombieSpawn } from "../../src/dungeon/randomness.js";
import { loadActiveRun, loadRun, LOCAL_DEVELOPMENT_OWNER_ID, startRun, submitTurn } from "../../src/dungeon/runs.js";
import type { LoadResult, StartResult, SubmitResult } from "../../src/dungeon/runs.js";
import { expectJson, postJson, withHttpListener } from "../http/listener.js";

const SCHEMA_NAME = /^dizzyland_it_[0-9a-f]{24}$/;
const LOCK_TIMEOUT_MS = 5000;
const VERSION = "dizzyland-v1";
const FIXTURE_SEED = "Rīga";
const ENCOUNTER_ACTIONS: readonly Direction[] = ["up", "right", "right", "right", "right"];
const FIXTURE_SNAPSHOT = {
  player: { position: { x: 1, y: 0 }, hp: 8 },
  enemy: { position: { x: 2, y: 0 }, hp: 7 },
};
const TURN_TWO_SNAPSHOT = {
  player: { ...FIXTURE_SNAPSHOT.player, hp: 12 },
  enemy: { ...FIXTURE_SNAPSHOT.enemy, hp: 10 },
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

interface FixtureIds {
  ownerId: string;
  runId: string;
  startId: string;
}

async function addFixture(client: PoolClient, options: {
  owner?: string;
  status?: string;
  turn?: number;
  version?: string;
  seed?: string;
  snapshot?: object;
  finished?: boolean;
} = {}): Promise<FixtureIds> {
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

function snapshotOf({ player, enemy }: GameState) {
  return {
    player: { position: player.position, hp: player.hp },
    enemy: { position: enemy.position, hp: enemy.hp },
  };
}

function visibleState(runId: string, { turn, status, player, enemy }: GameState) {
  return { runId, map: TRAINING_MAP, turn, status, player, enemy };
}

async function addEncounter(client: PoolClient) {
  const initial = createInitialState(FIXTURE_SEED, deriveZombieSpawn(FIXTURE_SEED));
  const ids = await addFixture(client, { turn: 0, snapshot: snapshotOf(initial) });
  return { ids, initial };
}

function predictTurn(state: GameState, direction: Direction) {
  const rolls = deriveCombatRolls(state.seed, state.turn + 1);
  const resolved = resolveTurn(TRAINING_MAP, state, { direction }, rolls);
  assert.ok(resolved.accepted, "The selected fixture action must be legal.");
  return { rolls, state: resolved.state, events: resolved.events };
}

async function playEncounterTurns(
  client: PoolClient,
  ids: FixtureIds,
  state: GameState,
  directions: readonly Direction[],
) {
  for (const direction of directions) {
    const expected = predictTurn(state, direction);
    const result = await submitTurn(client, ids.ownerId, ids.runId, state.turn, { direction });
    sameValue(result, { kind: "SAVED", run: visibleState(ids.runId, expected.state), events: expected.events },
      "Persisted turn or ordered events differ from the uninterrupted engine result.");
    state = expected.state;
  }
  return state;
}

async function readStoredTurn(client: PoolClient, ids: FixtureIds) {
  const row = await findById(client, ids.ownerId, ids.runId);
  assert.ok(row, "The isolated fixture row is missing.");
  return row;
}

async function assertStoredState(client: PoolClient, ids: FixtureIds, state: GameState) {
  const row = await readStoredTurn(client, ids);
  assert.ok(row.seed === state.seed, "Persistence changed the seed.");
  assert.equal(row.version, VERSION);
  assert.equal(row.startId, ids.startId);
  assert.equal(row.turn, state.turn);
  assert.equal(row.status, state.status);
  sameValue(row.snapshot, snapshotOf(state), "Stored actor snapshot differs from the engine state.");
  if (state.status === "active") {
    assert.equal(row.finishedAt, null);
  } else {
    assert.ok(row.finishedAt instanceof Date && Number.isFinite(row.finishedAt.getTime()));
  }
  return row;
}

function writeBoundary(pool: Pool, reader: PoolClient, checkout: () => Promise<PoolClient>): Pool {
  return new Proxy(pool, {
    get(target, key, receiver) {
      if (key === "query") {
        return reader.query.bind(reader);
      }
      if (key === "connect") {
        return checkout;
      }
      return Reflect.get(target, key, receiver);
    },
  });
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
  assert.fail("PostgreSQL never reported the expected concurrent write wait.");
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

      await t.test("HTTP PostgreSQL start, move and recover by exact ID", async (subtest) => checked("HTTP PostgreSQL", async () => {
        const available = await applicationPool.connect();
        try {
          await verifyIsolatedSession(available, name, table);
        } finally {
          available.release();
        }

        type HttpRun = Extract<LoadResult, { kind: "FOUND" }>["run"];
        await withHttpListener(createApp(createDungeonServices(applicationPool)), async (base) => {
          const start = postJson({ startId: randomUUID() });
          const created = await expectJson(base, 201, start) as { run: HttpRun };
          const initial = created.run;
          const spawn = ZOMBIE_SPAWNS.find(({ x, y }) => initial.enemy.position.x === x && initial.enemy.position.y === y);
          assert.ok(spawn, "Zombie must spawn on an approved tile.");
          assert.match(initial.runId, /^[0-9a-f-]{36}$/);
          assert.deepEqual(created, {
            run: {
              runId: initial.runId, map: TRAINING_MAP, turn: 0, status: "active",
              player: { kind: "warrior", position: { x: 0, y: 1 }, hp: 12 },
              enemy: { kind: "zombie", position: spawn, hp: 10 },
            },
          });
          const exact = `${base}/${initial.runId}`;
          const turns = `${exact}/turns`;
          assert.deepEqual(await expectJson(base, 200, start), created);
          assert.deepEqual(await expectJson(`${base}/active`, 200), created);
          assert.deepEqual(await expectJson(exact, 200), created);

          const firstTurn = postJson({ expectedTurn: 0, direction: "up" });
          const first = await expectJson(turns, 200, firstTurn) as { run: HttpRun };
          const playerPosition = { x: 0, y: 0 };
          const enemyPosition = { x: 3, y: spawn.y === 2 ? 2 : 0 };
          assert.deepEqual(first, {
            run: {
              ...initial, turn: 1,
              player: { ...initial.player, position: playerPosition },
              enemy: { ...initial.enemy, position: enemyPosition },
            },
            events: [
              { type: "move", actor: "warrior", from: initial.player.position, to: playerPosition },
              { type: "move", actor: "zombie", from: initial.enemy.position, to: enemyPosition },
            ],
          });
          assert.deepEqual(await expectJson(turns, 409, firstTurn), { error: { code: "STALE_TURN" } });
          assert.deepEqual(await expectJson(exact, 200), { run: first.run });
          assert.equal((await findById(a, LOCAL_DEVELOPMENT_OWNER_ID, initial.runId))?.turn, 1);
          assert.deepEqual(await expectJson(base, 200, start), { run: first.run });

          async function advance(run: HttpRun, direction: Direction): Promise<HttpRun> {
            const result = await expectJson(turns, 200,
              postJson({ expectedTurn: run.turn, direction })) as { run: HttpRun };
            assert.equal(result.run.turn, run.turn + 1);
            return result.run;
          }

          let current = await advance(first.run, "right");
          // Approach a bottom-row spawn from the middle row, then attack down.
          const attack = spawn.y === 2 ? "down" : "right";
          if (attack === "down") {
            current = await advance(current, "down");
          }
          for (let hits = 0; hits < 4 && current.status === "active"; hits += 1) {
            current = await advance(current, attack);
          }
          assert.ok(current.status === "victory" || current.status === "defeat");
          assert.deepEqual(await expectJson(exact, 200), { run: current });
          assert.deepEqual(await expectJson(`${base}/active`, 200), { run: null });
          assert.deepEqual(await expectJson(turns, 409, postJson({ expectedTurn: current.turn, direction: attack })),
            { error: { code: "RUN_FINISHED" } });
          subtest.diagnostic("Create 201, retry 200, active and exact reads 200 at turn 0; " +
            "move 200 at turn 1, stale repeat 409, exact recovery 200 at turn 1.");
          subtest.diagnostic(`Terminal exact read 200 at turn ${current.turn} (${current.status}, ` +
            `Warrior/Zombie HP ${current.player.hp}/${current.enemy.hp}); active 200 with null, late turn 409.`);
        });
      }));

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

      await t.test("P13 movement and ordered combat persist on each turn", () => checked("P13", async () => {
        const { ids, initial } = await addEncounter(a);
        const expectedSnapshots = [
          { player: { position: { x: 0, y: 0 }, hp: 12 }, enemy: { position: { x: 3, y: 0 }, hp: 10 } },
          TURN_TWO_SNAPSHOT,
          FIXTURE_SNAPSHOT,
        ];
        let state = initial;
        const available = await applicationPool.connect();
        try {
          await verifyIsolatedSession(available, name, table);
        } finally {
          available.release();
        }
        for (const [index, direction] of ENCOUNTER_ACTIONS.slice(0, 3).entries()) {
          const result = await submitTurn(applicationPool, ids.ownerId, ids.runId, index, { direction });
          const expected = predictTurn(state, direction);
          assert.ok(result.kind === "SAVED");
          sameValue(result.run, visibleState(ids.runId, expected.state), "The saved visible state is wrong.");
          sameValue(result.events, expected.events, "Saved movement or combat event order is wrong.");
          const row = await assertStoredState(b, ids, expected.state);
          assert.equal(row.turn, index + 1);
          sameValue(row.snapshot, expectedSnapshots[index], "Persisted positions or HP differ from the expected encounter.");
          if (index === 2) {
            sameValue(result.events, [
              { type: "attack", actor: "warrior", damage: 3 },
              { type: "attack", actor: "zombie", damage: 4 },
            ], "The Warrior must attack before Zombie retaliation.");
          }
          state = expected.state;
        }
      }));

      await t.test("P14 blocked, malformed and foreign turns preserve both owners' rows", () => checked("P14", async () => {
        const { ids: boundary } = await addEncounter(a);
        const wall = await addFixture(a, {
          turn: 1,
          snapshot: {
            player: { position: { x: 1, y: 1 }, hp: 12 },
            enemy: { position: { x: 3, y: 1 }, hp: 10 },
          },
        });
        const boundaryBefore = await readStoredTurn(b, boundary);
        const wallBefore = await readStoredTurn(b, wall);
        const forgedAction: PlayerAction & { hp: number } = { direction: "up", hp: 99 };

        sameValue(await submitTurn(a, boundary.ownerId, boundary.runId, 0, { direction: "left" }),
          { kind: "MOVE_BLOCKED" }, "A move off the map was not blocked.");
        sameValue(await submitTurn(a, wall.ownerId, wall.runId, 1, { direction: "right" }),
          { kind: "MOVE_BLOCKED" }, "A move into the wall was not blocked.");
        for (const runId of [boundary.runId, randomUUID()]) {
          sameValue(await submitTurn(a, wall.ownerId, runId, 0, { direction: "up" }),
            { kind: "NOT_FOUND" }, "Foreign and missing turns must have the same outcome.");
        }
        sameValue(await submitTurn(a, boundary.ownerId, "bad-id", 0, { direction: "up" }),
          { kind: "INVALID_ID" }, "Malformed run ID was accepted.");
        sameValue(await submitTurn(a, boundary.ownerId, boundary.runId, 0, forgedAction),
          { kind: "INVALID_ACTION" }, "An extra action field was accepted.");
        sameValue(await submitTurn(a, boundary.ownerId, boundary.runId, 0, { direction: "north" } as unknown as PlayerAction),
          { kind: "INVALID_ACTION" }, "An unknown direction was accepted.");
        for (const badTurn of [-1, 0.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
          sameValue(await submitTurn(a, boundary.ownerId, boundary.runId, badTurn, { direction: "up" }),
            { kind: "INVALID_TURN" }, "Malformed expected turn was accepted.");
        }
        sameValue(await readStoredTurn(b, boundary), boundaryBefore, "A rejected turn changed the boundary fixture.");
        sameValue(await readStoredTurn(b, wall), wallBefore, "A rejected turn changed the wall fixture.");
      }));

      await t.test("P15 duplicate and stale expected turns do not apply extra damage", () => checked("P15", async () => {
        const ids = await addFixture(a, { turn: 2, snapshot: TURN_TWO_SNAPSHOT });
        const saved = await submitTurn(a, ids.ownerId, ids.runId, 2, { direction: "right" });
        assert.ok(saved.kind === "SAVED" && saved.run.turn === 3);
        const committed = await readStoredTurn(b, ids);
        for (const expectedTurn of [2, 1, 5]) {
          sameValue(await submitTurn(b, ids.ownerId, ids.runId, expectedTurn, { direction: "right" }),
            { kind: "STALE_TURN" }, "A repeated, old or future turn was accepted.");
        }
        const restored = await loadRun(b, ids.ownerId, ids.runId);
        sameValue(restored, { kind: "FOUND", run: saved.run }, "Exact read changed after stale submissions.");
        sameValue(committed.snapshot, FIXTURE_SNAPSHOT, "Stale submissions changed combat HP.");
        sameValue(await readStoredTurn(b, ids), committed, "A stale turn changed the row.");

        const limit = 2147483647;
        const atLimit = await addFixture(a, { turn: limit });
        const before = await readStoredTurn(b, atLimit);
        sameValue(await submitTurn(a, atLimit.ownerId, atLimit.runId, limit, { direction: "right" }),
          { kind: "TURN_LIMIT" }, "The PostgreSQL integer turn limit was not enforced.");
        sameValue(await readStoredTurn(b, atLimit), before, "A rejected overflow changed the stored row.");
      }));

      await t.test("P16 concurrent attacks and different moves commit exactly once", async (subtest) => checked("P16", async () => {
        const state: GameState = {
          seed: FIXTURE_SEED, turn: 2, status: "active",
          player: { kind: "warrior", ...TURN_TWO_SNAPSHOT.player },
          enemy: { kind: "zombie", ...TURN_TWO_SNAPSHOT.enemy },
        };
        for (const directions of [["right", "right"], ["right", "left"]] as const) {
          const ids = await addFixture(a, { turn: state.turn, snapshot: snapshotOf(state) });
          const results = await Promise.all([
            submitTurn(a, ids.ownerId, ids.runId, 2, { direction: directions[0] }),
            submitTurn(b, ids.ownerId, ids.runId, 2, { direction: directions[1] }),
          ]);
          assert.deepEqual(results.map(({ kind }) => kind).sort(), ["SAVED", "STALE_TURN"]);
          const winnerIndex = results.findIndex(({ kind }) => kind === "SAVED");
          const winner = results[winnerIndex];
          const expected = predictTurn(state, directions[winnerIndex]);
          sameValue(winner, { kind: "SAVED", run: visibleState(ids.runId, expected.state), events: expected.events },
            "The winner did not return its full state and ordered events.");
          sameValue(results[1 - winnerIndex], { kind: "STALE_TURN" }, "The loser returned speculative events.");
          await assertStoredState(observer, ids, expected.state);
        }

        const ids = await addFixture(a, { turn: state.turn, snapshot: snapshotOf(state) });
        const [writerRead, waiterRead] = await Promise.all([readStoredTurn(a, ids), readStoredTurn(b, ids)]);
        sameValue(writerRead, waiterRead, "Both connections must observe the same starting turn.");
        const expected = predictTurn(state, "right");
        let waiting: Promise<SubmitResult> | undefined;
        let committed = false;
        await a.query("BEGIN ISOLATION LEVEL READ COMMITTED");
        try {
          const held = await saveTurnIfCurrent(a, ids.ownerId, ids.runId, 2, {
            status: expected.state.status, snapshot: snapshotOf(expected.state),
          }, { allowOpenTransaction: true });
          assert.equal(held.kind, "saved");
          waiting = submitTurn(b, ids.ownerId, ids.runId, 2, { direction: "right" });
          await observeBlock(observer, pidB, pidA);
          sameValue(await readStoredTurn(observer, ids), writerRead, "The held write was visible before commit.");
          await a.query("COMMIT");
          committed = true;
          sameValue(await waiting, { kind: "STALE_TURN" }, "The waiting update did not recheck the committed turn.");
        } finally {
          try {
            if (!committed) {
              await a.query("ROLLBACK");
            }
          } finally {
            await waiting;
          }
        }
        await assertStoredState(observer, ids, expected.state);
        subtest.diagnostic("Distinct backend PIDs and pg_blocking_pids confirmed a competing turn update.");
      }));

      await t.test("P17 confirmed write failure preserves state and permits one retry", () => checked("P17", async () => {
        const ids = await addFixture(a, { turn: 2, snapshot: TURN_TWO_SNAPSHOT });
        const before = await readStoredTurn(b, ids);
        await a.query("BEGIN READ ONLY");
        try {
          sameValue(await submitTurn(a, ids.ownerId, ids.runId, 2, { direction: "right" }),
            { kind: "SAVE_FAILED" }, "The service accepted a client with an open transaction.");
          sameValue(await readStoredTurn(a, ids), before, "The service dispatched a write in an open transaction.");
          const failed = await saveTurnIfCurrent(a, ids.ownerId, ids.runId, 2, {
            status: "active", snapshot: FIXTURE_SNAPSHOT,
          }, { allowOpenTransaction: true });
          sameValue(failed, { kind: "SAVE_FAILED" }, "PostgreSQL rejection was not classified as definite.");
          await assert.rejects(a.query("SELECT 1").catch((error: unknown) => {
            throw new Error(databaseErrorCode(error));
          }), { message: "25P02" });
          sameValue(await submitTurn(a, ids.ownerId, ids.runId, 2, { direction: "right" }),
            { kind: "READ_FAILED" }, "A failed database read was reported as missing or successful.");
        } finally {
          assert.equal((await a.query("ROLLBACK")).command, "ROLLBACK");
        }
        sameValue(await readStoredTurn(b, ids), before, "The rejected statement changed the saved row.");

        const unavailable = writeBoundary(applicationPool, b, async () => {
          throw new Error("Simulated failure to acquire a connection before dispatch.");
        });
        sameValue(await submitTurn(unavailable, ids.ownerId, ids.runId, 2, { direction: "right" }),
          { kind: "SAVE_FAILED" }, "A pre-dispatch failure was not classified as definite.");
        sameValue(await readStoredTurn(b, ids), before, "A pre-dispatch failure changed the row.");

        const retry = await submitTurn(a, ids.ownerId, ids.runId, 2, { direction: "right" });
        assert.ok(retry.kind === "SAVED" && retry.run.turn === 3);
        sameValue((await readStoredTurn(b, ids)).snapshot, FIXTURE_SNAPSHOT, "Retry did not save exactly one exchange.");
        sameValue(await submitTurn(b, ids.ownerId, ids.runId, 2, { direction: "right" }),
          { kind: "STALE_TURN" }, "A duplicate after the successful retry was accepted.");
      }));

      await t.test("P18 uncertain write outcomes recover by exact read", async (subtest) => checked("P18", async () => {
        for (const commit of [true, false]) {
          const ids = await addFixture(a, { turn: 2, snapshot: TURN_TWO_SNAPSHOT });
          const before = await readStoredTurn(b, ids);
          let affectedRows: number | null = null;
          let discarded = false;
          const boundary = writeBoundary(applicationPool, b, async () => {
            const client = await applicationPool.connect();
            try {
              await verifyIsolatedSession(client, name, table);
            } catch (error) {
              client.release(true);
              throw error;
            }
            return new Proxy(client, {
              get(target, key, receiver) {
                if (key === "query") {
                  return async (sql: string, values: unknown[]) => {
                    if (!commit) {
                      await target.query("BEGIN");
                    }
                    try {
                      affectedRows = (await target.query(sql, values)).rowCount;
                    } finally {
                      if (!commit) {
                        await target.query("ROLLBACK");
                      }
                    }
                    throw new Error("Simulated loss of the write acknowledgement.");
                  };
                }
                if (key === "release") {
                  return (destroy?: boolean | Error) => {
                    discarded = destroy === true;
                    target.release(destroy);
                  };
                }
                return Reflect.get(target, key, receiver);
              },
            });
          });
          sameValue(await submitTurn(boundary, ids.ownerId, ids.runId, 2, { direction: "right" }),
            { kind: "SAVE_UNKNOWN" }, "A lost acknowledgement was reported as definite or disclosed events.");
          assert.equal(affectedRows, 1, "The simulated loss must follow an actual PostgreSQL update.");
          assert.equal(discarded, true, "The uncertain write connection was not discarded.");

          const recovered = await loadRun(observer, ids.ownerId, ids.runId);
          assert.ok(recovered.kind === "FOUND");
          assert.equal(recovered.run.turn, commit ? 3 : 2);
          if (!commit) {
            sameValue(await readStoredTurn(observer, ids), before, "The rolled-back write changed the stored row.");
          }
          const retry = await submitTurn(a, ids.ownerId, ids.runId, 2, { direction: "right" });
          if (commit) {
            sameValue(retry, { kind: "STALE_TURN" }, "A committed write was applied again after uncertain delivery.");
          } else {
            assert.ok(retry.kind === "SAVED" && retry.run.turn === 3);
          }
          const row = await readStoredTurn(observer, ids);
          assert.equal(row.turn, 3);
          sameValue(row.snapshot, FIXTURE_SNAPSHOT, "Recovery did not leave exactly one combat exchange.");
        }
        subtest.diagnostic("Simulated lost acknowledgements after one real commit and one real rollback.");
      }));

      await t.test("P19 a lost successful reply recovers without replaying combat", () => checked("P19", async () => {
        const ids = await addFixture(a, { turn: 2, snapshot: TURN_TWO_SNAPSHOT });
        const request = { direction: "right" } as const;
        // Keep only the success indicator to model the caller never receiving the reply.
        assert.equal((await submitTurn(a, ids.ownerId, ids.runId, 2, request)).kind, "SAVED");
        const committed = await readStoredTurn(b, ids);
        const exact = await loadRun(b, ids.ownerId, ids.runId);
        const recovered: GameState = {
          seed: FIXTURE_SEED, turn: 3, status: "active",
          player: { kind: "warrior", ...FIXTURE_SNAPSHOT.player },
          enemy: { kind: "zombie", ...FIXTURE_SNAPSHOT.enemy },
        };
        sameValue(exact, { kind: "FOUND", run: visibleState(ids.runId, recovered) },
          "Exact recovery returned an incorrect state or replayed historical events.");
        sameValue(await submitTurn(b, ids.ownerId, ids.runId, 2, request),
          { kind: "STALE_TURN" }, "The lost successful request was applied twice.");
        sameValue(await readStoredTurn(observer, ids), committed, "Recovery changed the committed row.");
      }));

      await t.test("P20 reconnect matches uninterrupted Rīga rolls, events and states", async (subtest) => checked("P20", async () => {
        const writerPool = isolatedPool(config, name);
        let writer: PoolClient | undefined;
        let writerPid: number;
        let ids: FixtureIds;
        let before: Awaited<ReturnType<typeof readStoredTurn>>;
        const uninterrupted: ReturnType<typeof predictTurn>[] = [];
        try {
          writer = await writerPool.connect();
          writerPid = await verifyIsolatedSession(writer, name, table);
          const encounter = await addEncounter(writer);
          ids = encounter.ids;
          let state = encounter.initial;
          for (const direction of ENCOUNTER_ACTIONS) {
            const next = predictTurn(state, direction);
            uninterrupted.push(next);
            state = next.state;
          }
          await playEncounterTurns(writer, ids, encounter.initial, ENCOUNTER_ACTIONS.slice(0, 3));
          before = await assertStoredState(writer, ids, uninterrupted[2].state);
        } finally {
          writer?.release();
          await writerPool.end();
        }

        const readerPool = isolatedPool(config, name);
        let reader: PoolClient | undefined;
        try {
          reader = await readerPool.connect();
          assert.notEqual(await verifyIsolatedSession(reader, name, table), writerPid);
          const restored = await loadRun(reader, ids.ownerId, ids.runId);
          sameValue(restored, { kind: "FOUND", run: visibleState(ids.runId, uninterrupted[2].state) },
            "The reconnect did not restore turn three exactly.");
          let stored = await readStoredTurn(reader, ids);
          sameValue(stored, before, "Reconnecting changed the saved row.");
          for (const index of [3, 4]) {
            const expected = uninterrupted[index];
            const rolls = deriveCombatRolls(stored.seed, stored.turn + 1);
            sameValue(rolls, expected.rolls, "Restored seed and turn produced different combat rolls.");
            const resumed = await submitTurn(reader, ids.ownerId, ids.runId, stored.turn,
              { direction: ENCOUNTER_ACTIONS[index] });
            sameValue(resumed, { kind: "SAVED", run: visibleState(ids.runId, expected.state), events: expected.events },
              "Resumed events or state differ from uninterrupted play.");
            stored = await assertStoredState(reader, ids, expected.state);
            assert.ok(resumed.kind === "SAVED");
            assert.equal(resumed.run.player.hp, 5);
            assert.equal(resumed.run.enemy.hp, index === 3 ? 3 : 0);
            assert.equal(resumed.run.status, index === 3 ? "active" : "victory");
          }
        } finally {
          reader?.release();
          await readerPool.end();
        }
        subtest.diagnostic("Fresh backend recovered turn 3 at 8/7 HP and continued to 5/3 then victory at 5/0.");
      }));

      await t.test("P21 exact reads recover victory and defeat after lost terminal replies", () => checked("P21", async () => {
        const { ids: victory, initial } = await addEncounter(a);
        const beforeVictory = await playEncounterTurns(a, victory, initial, ENCOUNTER_ACTIONS.slice(0, 4));
        const victoryState = predictTurn(beforeVictory, "right").state;
        const defeatState: GameState = {
          seed: FIXTURE_SEED, turn: 3, status: "active",
          player: { kind: "warrior", ...FIXTURE_SNAPSHOT.player, hp: 3 },
          enemy: { kind: "zombie", ...FIXTURE_SNAPSHOT.enemy },
        };
        const defeat = await addFixture(a, { turn: defeatState.turn, snapshot: snapshotOf(defeatState) });
        const outcomes = [
          { ids: victory, next: victoryState, status: "victory", hp: [5, 0] },
          { ids: defeat, next: predictTurn(defeatState, "right").state, status: "defeat", hp: [0, 3] },
        ] as const;
        for (const { ids, next, status, hp } of outcomes) {
          assert.equal((await submitTurn(a, ids.ownerId, ids.runId, next.turn - 1, { direction: "right" })).kind, "SAVED");
          const restored = await loadRun(b, ids.ownerId, ids.runId);
          sameValue(restored, { kind: "FOUND", run: visibleState(ids.runId, next) },
            "A lost terminal reply was not recoverable by exact ID without historical events.");
          const row = await assertStoredState(b, ids, next);
          assert.equal(row.status, status);
          assert.ok(restored.kind === "FOUND");
          assert.deepEqual([restored.run.player.hp, restored.run.enemy.hp], hp);
          sameValue(await loadActiveRun(b, ids.ownerId), { kind: "NO_ACTIVE_RUN" },
            "Continue found a terminal run.");
        }
      }));

      await t.test("P22 finished runs and late requests leave a replacement run untouched", () => checked("P22", async () => {
        const old = await addFixture(a, {
          turn: 4, snapshot: { player: { ...FIXTURE_SNAPSHOT.player, hp: 5 }, enemy: { ...FIXTURE_SNAPSHOT.enemy, hp: 3 } },
        });
        const won = await submitTurn(a, old.ownerId, old.runId, 4, { direction: "right" });
        assert.ok(won.kind === "SAVED" && won.run.status === "victory");
        const finished = await readStoredTurn(b, old);
        sameValue(await submitTurn(b, old.ownerId, old.runId, 5, { direction: "right" }),
          { kind: "RUN_FINISHED" }, "A completed run accepted another action.");
        const replacementStart = randomUUID();
        const replacement = await startRun(b, old.ownerId, replacementStart);
        assert.ok(replacement.kind === "CREATED" && replacement.run.turn === 0);
        const current = { ownerId: old.ownerId, runId: replacement.run.runId, startId: replacementStart };
        const currentBefore = await readStoredTurn(a, current);
        sameValue(await submitTurn(a, old.ownerId, old.runId, replacement.run.turn, { direction: "up" }),
          { kind: "RUN_FINISHED" }, "An old run request was retargeted to the new run.");
        sameValue(await readStoredTurn(observer, current), currentBefore, "The old request changed the new active run.");
        sameValue(await readStoredTurn(observer, old), finished, "A late request changed the finished state or finish time.");
      }));

      await t.test("P23 invalid and unsupported saves reject turns without events or writes", () => checked("P23", async () => {
        for (const [version, kind] of [[VERSION, "INVALID_SAVE"], ["future-v2", "UNSUPPORTED_VERSION"]]) {
          const ids = await addFixture(a, { version, snapshot: {} });
          const before = await readStoredTurn(b, ids);
          sameValue(await submitTurn(a, ids.ownerId, ids.runId, before.turn, { direction: "right" }),
            { kind }, "An invalid or unsupported save reached gameplay.");
          sameValue(await readStoredTurn(b, ids), before, "Submitting a turn changed an unreadable save.");
        }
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
