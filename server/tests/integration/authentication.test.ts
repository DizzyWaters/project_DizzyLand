import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import argon2 from "argon2";
import type { Pool, PoolClient } from "pg";

import { createApp, createServices } from "../../src/app.js";
import { createAccounts } from "../../src/db/accounts.js";
import { readAuthConfig } from "../../src/http/authConfig.js";
import type { AuthConfig } from "../../src/http/authConfig.js";
import { ABSOLUTE_MS, createSessionStore, IDLE_MS } from "../../src/http/sessions.js";
import { authBase, authRequest, fixturePassword, login, register, testAuthConfig, testOrigin } from "../http/authClient.js";
import type { SignedIn } from "../http/authClient.js";
import { expectJson, postJson, withHttpListener } from "../http/listener.js";
import { checked, installDungeon, migrateAuthentication, withIsolatedDatabase } from "./isolatedDatabase.js";

const legacyId = "d2000000-0000-4000-8000-000000000001";
const unavailable = { error: { code: "AUTH_UNAVAILABLE" } };
const unauthenticated = { error: { code: "AUTH_REQUIRED" } };
const csrfRejected = { error: { code: "CSRF_REJECTED" } };
const notFound = { error: { code: "NOT_FOUND" } };

async function withApp(pool: Pool, config: AuthConfig, run: (base: string) => Promise<void>): Promise<void> {
  const store = createSessionStore(pool, config.schema);
  const app = createApp(createServices(pool), { config, store, accounts: createAccounts(pool) });
  try {
    await withHttpListener(app, run);
  } finally {
    await store.close();
  }
}

async function freshDatabase(
  label: string,
  run: (pool: Pool, db: PoolClient, config: AuthConfig) => Promise<void>,
): Promise<void> {
  await checked(label, () => withIsolatedDatabase(async (pool, db, schema) => {
    await installDungeon(db);
    await migrateAuthentication(db);
    await run(pool, db, testAuthConfig(schema));
  }));
}

async function addOldRun(db: PoolClient, owner: string, finished: boolean): Promise<string> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO dungeon_runs
      (run_id, owner_id, start_id, status, completed_turn, seed, game_version, snapshot, finished_at)
     VALUES ($1, $2, $3, $4, 5, $5, 'dizzyland-v1', $6, CASE WHEN $7 THEN now() END)`,
    [id, owner, randomUUID(), finished ? "victory" : "active", "isolated legacy fixture",
      { player: { position: { x: 1, y: 0 }, hp: 5 }, enemy: { position: { x: 2, y: 0 }, hp: finished ? 0 : 7 } },
      finished],
  );
  return id;
}

async function sessionExpiry(db: PoolClient, userId: string): Promise<Date> {
  const { rows } = await db.query<{ expire: Date }>(
    "SELECT expire FROM sessions WHERE sess->>'userId' = $1", [userId],
  );
  assert.equal(rows.length, 1, "Expected one persisted session.");
  return rows[0].expire;
}

async function checkMe(base: string, identity: SignedIn): Promise<void> {
  const result = await expectJson(`${authBase(base)}/me`, 200, authRequest({}, identity)) as {
    user: SignedIn["user"]; csrfToken: string;
  };
  assert.deepEqual(result.user, identity.user);
  assert.ok(result.csrfToken === identity.csrfToken, "Session token changed unexpectedly.");
  assert.deepEqual(Object.keys(result).sort(), ["csrfToken", "user"]);
}

test("Profile statistics and recent encounters are private and read-only", { timeout: 20000 }, async (t) => {
  await freshDatabase("Player profile", async (pool, db, config) => {
    await withApp(pool, config, async (base) => {
      const url = new URL("/api/profile", base).href;
      const history = (total: number) => ({ total, page: 1, totalPages: Math.ceil(total / 5), pageSize: 5 });
      const empty = { gamesPlayed: 0, victories: 0, defeats: 0, winPercentage: null,
        hasActiveRun: false, recentEncounters: [], history: history(0) };

      await t.test("anonymous requests are rejected", async () => {
        assert.deepEqual(await expectJson(url, 401), unauthenticated);
      });

      await register(base, "profile_first");
      await register(base, "profile_second");
      const first = await login(base, "profile_first");
      const second = await login(base, "profile_second");
      const profile = (identity: SignedIn) => expectJson(url, 200, { headers: { Cookie: identity.cookie } });

      await t.test("a fresh account has zero totals and an undefined win rate", async () => {
        assert.deepEqual(await profile(first), empty);
      });

      await t.test("an active-only account has a run available and zero completed games", async () => {
        await expectJson(base, 201, authRequest(postJson({ startId: randomUUID() }), first));
        assert.deepEqual(await profile(first), { ...empty, hasActiveRun: true });
      });

      async function finishFixture(owner: SignedIn, outcome: "victory" | "defeat", turns: number, day: number) {
        const runId = `c1000000-0000-4000-8000-${String(turns).padStart(12, "0")}`;
        const finishedAt = `2026-12-${String(day).padStart(2, "0")}T12:00:00.000Z`;
        await db.query(`INSERT INTO dungeon_runs
          (run_id, owner_id, start_id, status, completed_turn, seed, game_version, snapshot, finished_at)
          VALUES ($1, $2, $3, $4, $5, 'private fixture seed', 'dizzyland-v1', '{}', $6)`,
          [runId, owner.user.id, randomUUID(), outcome, turns, finishedAt]);
        return { outcome, completedTurns: turns, finishedAt };
      }

      const oldVictory = await finishFixture(first, "victory", 2, 1);
      const defeat = await finishFixture(first, "defeat", 3, 10);
      const latestVictory = await finishFixture(first, "victory", 4, 12);
      await t.test("two victories and one defeat round to 67% and exclude the active run", async () => {
        assert.deepEqual(await profile(first), {
          gamesPlayed: 3, victories: 2, defeats: 1, winPercentage: 67, hasActiveRun: true,
          recentEncounters: [latestVictory, defeat, oldVictory], history: history(3),
        });
      });

      const sameDateHigh = await finishFixture(first, "victory", 7, 18);
      const sameDateLow = await finishFixture(first, "defeat", 6, 18);
      const newer = await finishFixture(first, "victory", 5, 23);
      const otherDefeat = await finishFixture(second, "defeat", 9, 24);
      await finishFixture(first, "defeat", 8, 2);
      const firstExpected = {
        gamesPlayed: 7, victories: 4, defeats: 3, winPercentage: 57, hasActiveRun: true,
        recentEncounters: [newer, sameDateHigh, sameDateLow, latestVictory, defeat], history: history(7),
      };
      await t.test("recent history returns five entries ordered by finish time and run ID", async () => {
        assert.deepEqual(await profile(first), firstExpected);
      });

      await t.test("two authenticated accounts see only their own totals, active run flag and history", async () => {
        assert.deepEqual(await profile(second), {
          gamesPlayed: 1, victories: 0, defeats: 1, winPercentage: 0, hasActiveRun: false,
          recentEncounters: [otherDefeat], history: history(1),
        });
        assert.deepEqual(await expectJson(`${url}?ownerId=${first.user.id}`, 400, authRequest({}, second)),
          { error: { code: "INVALID_INPUT" } });
        assert.deepEqual(await profile(first), firstExpected);
        assert.equal((await db.query("SELECT count(*)::integer AS count FROM dungeon_runs")).rows[0].count, 9);
      });

      await t.test("an expired session can no longer read the profile", async () => {
        await db.query("UPDATE sessions SET expire = now() - interval '1 minute' WHERE sess->>'userId' = $1", [first.user.id]);
        assert.deepEqual(await expectJson(url, 401, authRequest({}, first)), unauthenticated);
      });
    });
  });
});

test("Profile battle history supports paging, sorting and filtering", { timeout: 20000 }, async (t) => {
  await freshDatabase("Battle history", async (pool, db, config) => {
    await withApp(pool, config, async (base) => {
      const url = new URL("/api/profile", base).href;
      await register(base, "history_first");
      await register(base, "history_second");
      const first = await login(base, "history_first");
      const second = await login(base, "history_second");

      type Fixture = readonly [outcome: "victory" | "defeat", turns: number, day: number];
      const fixtures: Record<string, Fixture> = {
        a: ["victory", 4, 1], b: ["defeat", 9, 2], c: ["victory", 7, 3], d: ["victory", 2, 4],
        e: ["defeat", 7, 6], f: ["victory", 7, 6], g: ["victory", 5, 6], h: ["defeat", 11, 7],
        i: ["victory", 11, 8], j: ["defeat", 4, 9], k: ["victory", 2, 10], l: ["victory", 8, 11],
        m: ["defeat", 1, 25],
      };
      function encounter([outcome, completedTurns, day]: Fixture) {
        return { outcome, completedTurns, finishedAt: `2026-12-${String(day).padStart(2, "0")}T14:30:00.000Z` };
      }
      for (const [label, fixture] of Object.entries(fixtures)) {
        const { outcome, completedTurns, finishedAt } = encounter(fixture);
        const owner = label === "m" ? second : first;
        const runId = `c2000000-0000-4000-8000-${label.charCodeAt(0).toString(16).padStart(12, "0")}`;
        await db.query(`INSERT INTO dungeon_runs
          (run_id, owner_id, start_id, status, completed_turn, seed, game_version, snapshot, finished_at)
          VALUES ($1, $2, $3, $4, $5, 'history fixture', 'dizzyland-v1', '{}', $6)`,
          [runId, owner.user.id, randomUUID(), outcome, completedTurns, finishedAt]);
      }

      const totals = { gamesPlayed: 12, victories: 8, defeats: 4, winPercentage: 67, hasActiveRun: false };
      const secondTotals = { gamesPlayed: 1, victories: 0, defeats: 1, winPercentage: 0, hasActiveRun: false };
      const expected = (labels: string, total: number, page: number, stats = totals) => ({
        ...stats, recentEncounters: [...labels].map((label) => encounter(fixtures[label])),
        history: { total, page, totalPages: Math.ceil(total / 5), pageSize: 5 },
      });
      const profile = (query: string, identity = first) => expectJson(`${url}?${query}`, 200, authRequest({}, identity));

      await t.test("pages contain five encounters and clamp to a partial final page", async () => {
        assert.deepEqual(await expectJson(url, 200, authRequest({}, first)), expected("lkjih", 12, 1));
        assert.deepEqual(await profile("page=2"), expected("gfedc", 12, 2));
        assert.deepEqual(await profile("page=3"), expected("ba", 12, 3));
        assert.deepEqual(await profile("page=9007199254740991"), expected("ba", 12, 3));
      });

      await t.test("all four sort modes use stable time and run ID tiebreakers across pages", async () => {
        for (const [sort, pages] of [
          ["newest", ["lkjih", "gfedc", "ba"]],
          ["oldest", ["abcde", "fghij", "kl"]],
          ["shortest", ["kdjag", "feclb", "ih"]],
          ["longest", ["ihblf", "ecgja", "kd"]],
        ] as const) {
          for (const [index, labels] of pages.entries()) {
            const page = index + 1;
            assert.deepEqual(await profile(`sort=${sort}&page=${page}`), expected(labels, 12, page), `${sort}, page ${page}`);
          }
        }
      });

      await t.test("filters combine with sort and page while overall statistics stay the same", async () => {
        assert.deepEqual(await profile("outcome=victory"), expected("lkigf", 8, 1));
        assert.deepEqual(await profile("outcome=defeat"), expected("jheb", 4, 1));
        assert.deepEqual(await profile("outcome=victory&sort=shortest&page=2"), expected("cli", 8, 2));
      });

      await t.test("missing outcomes and counts remain scoped to the signed-in account", async () => {
        assert.deepEqual(await profile("outcome=all&sort=shortest&page=2", second), expected("m", 1, 1, secondTotals));
        assert.deepEqual(await profile("outcome=victory&page=4", second), expected("", 0, 1, secondTotals));
        assert.deepEqual(await profile("outcome=defeat&sort=oldest", first), expected("behj", 4, 1));
      });

      await t.test("invalid and repeated options are rejected", async () => {
        for (const query of ["page=0", "page=-1", "page=1.5", "page=01", "page=", "page=9007199254740992", "page=1&page=2",
          "outcome=draw", "outcome=victory&outcome=defeat", "sort=unknown", "sort=__proto__", "sort=newest&sort=oldest", "unexpected=1"]) {
          assert.deepEqual(await expectJson(`${url}?${query}`, 400, authRequest({}, first)), { error: { code: "INVALID_INPUT" } }, query);
        }
      });
    });
  });
});

test("A01 migration preserves legacy active and finished rows, validates restrictive ownership and reserves legacy identity",
  { timeout: 20000 }, async () => {
    await checked("Legacy migration", () => withIsolatedDatabase(async (pool, db, schema) => {
      await installDungeon(db);
      const old = [await addOldRun(db, legacyId, false), await addOldRun(db, legacyId, true)];
      const runs = () => db.query("SELECT * FROM dungeon_runs ORDER BY run_id");
      const indexes = () => db.query("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = 'dungeon_runs' ORDER BY indexname", [schema]);
      const before = (await runs()).rows;
      const beforeIndexes = (await indexes()).rows;
      await migrateAuthentication(db);
      assert.deepEqual((await runs()).rows, before);
      assert.deepEqual((await indexes()).rows, beforeIndexes);
      const { rows: [fk] } = await db.query(`
        SELECT convalidated, confdeltype FROM pg_constraint
        WHERE conrelid = 'dungeon_runs'::regclass AND conname = 'dungeon_runs_owner_fkey'
      `);
      assert.deepEqual(fk, { convalidated: true, confdeltype: "r" });
      assert.deepEqual((await db.query("SELECT user_id, username, password_hash, is_legacy FROM users")).rows,
        [{ user_id: legacyId, username: null, password_hash: null, is_legacy: true }]);
      assert.equal(await createAccounts(pool).findAccount(legacyId), undefined);
      await assert.rejects(db.query("DELETE FROM users WHERE user_id = $1", [legacyId]), { code: "23503" });
      await assert.rejects(addOldRun(db, randomUUID(), false), { code: "23503" });
      await assert.rejects(db.query("INSERT INTO users (user_id, username, password_hash) VALUES ($1, 'Upper', 'fixture')",
        [randomUUID()]), { code: "23514" });
      assert.equal((await db.query(
        "SELECT 1 FROM pg_indexes WHERE schemaname = $1 AND indexname = 'sessions_expire_idx'", [schema],
      )).rowCount, 1);
      await withApp(pool, testAuthConfig(schema), async (base) => {
        await expectJson(`${authBase(base)}/login`, 401,
          authRequest(postJson({ username: legacyId, password: fixturePassword })));
        await register(base, "legacy_player");
        const identity = await login(base, "legacy_player");
        assert.notEqual(identity.user.id, legacyId);
        assert.deepEqual(await expectJson(`${base}/active`, 200, authRequest({}, identity)), { run: null });
        for (const id of old) {
          assert.deepEqual(await expectJson(`${base}/${id}`, 404, authRequest({}, identity)), notFound);
          assert.deepEqual(await expectJson(`${base}/${id}/turns`, 404,
            authRequest(postJson({ expectedTurn: 5, direction: "up" }), identity)), notFound);
        }
      });
      assert.deepEqual((await runs()).rows, before);
    }));
  });

test("A02 migration rolls back all authentication objects and preserves existing rows on unknown ownership",
  { timeout: 20000 }, async () => {
    await checked("Migration rollback", () => withIsolatedDatabase(async (_pool, db) => {
      await installDungeon(db);
      await addOldRun(db, legacyId, true);
      await addOldRun(db, randomUUID(), false);
      const before = (await db.query("SELECT * FROM dungeon_runs ORDER BY run_id")).rows;
      await assert.rejects(migrateAuthentication(db), { message: /unknown dungeon run owner/ });
      const { rows: [state] } = await db.query(`
        SELECT to_regclass('users') IS NULL AND to_regclass('sessions') IS NULL
          AND to_regclass('pg_temp.dungeon_runs_before_auth') IS NULL
          AND NOT EXISTS (
            SELECT FROM pg_constraint WHERE conrelid = 'dungeon_runs'::regclass AND conname = 'dungeon_runs_owner_fkey'
          ) AS rolled_back
      `);
      assert.equal(state.rolled_back, true);
      assert.deepEqual((await db.query("SELECT * FROM dungeon_runs ORDER BY run_id")).rows, before);
    }));
  });

test("A03 registration validates boundaries, handles concurrent duplicates and stores separately salted Argon2id hashes",
  { timeout: 20000 }, async () => {
    await freshDatabase("Registration", async (pool, db, config) => {
      const minimumPassword = "warrior123";
      const maximumPassword = "𐐷٣" + "😀".repeat(126);
      assert.equal((await db.query("SELECT 1 FROM users WHERE user_id = $1 AND is_legacy", [legacyId])).rowCount, 1);
      await withApp(pool, config, async (base) => {
        const target = `${authBase(base)}/register`;
        const attempts = await Promise.all(["  WARRIOR_1  ", "warrior_1"].map((username) =>
          fetch(target, authRequest(postJson({ username, password: fixturePassword })))),
        );
        assert.deepEqual(attempts.map(({ status }) => status).sort(), [201, 409]);
        const duplicate = attempts.find(({ status }) => status === 409)!;
        assert.deepEqual(await duplicate.json(), { error: { code: "USERNAME_UNAVAILABLE", message: "Username unavailable" } });
        assert.ok(attempts.every((response) => !response.headers.has("Set-Cookie")));
        await register(base, "ally");
        await register(base, "abc", minimumPassword);
        await register(base, "a".repeat(24), maximumPassword);
        const limited = await fetch(target, authRequest(postJson({ username: "sixth", password: fixturePassword })));
        assert.equal(limited.status, 429);
        assert.match(limited.headers.get("Retry-After") ?? "", /^[1-9]\d*$/);
        await login(base, "  WARRIOR_1  ");
        await login(base, "abc", minimumPassword);
        await login(base, "a".repeat(24), maximumPassword);
      });

      for (const group of [
        [{ username: "ab" }, { username: "x".repeat(25) }, { username: "ñame" }, { username: "in valid" }],
        [{ password: "𐐷٣" + "😀".repeat(7) }, { password: maximumPassword + "😀" },
          { password: "٣".repeat(10) }, { password: "warriorⅧxx" }],
        [{ password: 5 }, { password: "letters123\ud800" }, { email: "fixture@example.invalid" }],
      ]) {
        await withApp(pool, config, async (base) => {
          for (const override of group) {
            assert.deepEqual(await expectJson(`${authBase(base)}/register`, 400,
              authRequest(postJson({ username: "valid_username", password: fixturePassword, ...override }))),
            { error: { code: "INVALID_INPUT" } });
          }
        });
      }
      const { rows } = await db.query<{ user_id: string; password_hash: string; username: string }>(
        "SELECT user_id, username, password_hash FROM users WHERE NOT is_legacy ORDER BY username",
      );
      assert.deepEqual(rows.map(({ username }) => username), ["a".repeat(24), "abc", "ally", "warrior_1"]);
      const ally = rows[2];
      const warrior = rows[3];
      assert.notEqual(ally.user_id, warrior.user_id);
      assert.ok(ally.password_hash !== warrior.password_hash, "Equivalent passwords must have independent salts.");
      for (const hash of [ally.password_hash, warrior.password_hash]) {
        assert.ok(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/.test(hash), "Unexpected password hashing parameters.");
        assert.ok(await argon2.verify(hash, fixturePassword), "Fixture password did not verify.");
        assert.ok(!await argon2.verify(hash, fixturePassword.trim()), "Password whitespace was discarded.");
      }
    });
  });

test("A04a legacy-policy passwords without a digit still sign in", { timeout: 20000 }, async () => {
  await freshDatabase("Legacy password compatibility", async (pool, _db, config) => {
    const accounts = createAccounts(pool);
    const username = "existing_warrior";
    const password = "  original passphrase 🔥  ";
    const hash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    assert.equal(await accounts.register(username, hash), true);
    await withApp(pool, config, async (base) => {
      const identity = await login(base, username, password);
      assert.equal(identity.user.username, username);
    });
    assert.equal((await accounts.findCredentials(username))?.passwordHash === hash, true,
      "Signing in must preserve the existing password hash.");
  });
});

test("A04 credentials fail generically and login enforces normalized-name and per-IP limits",
  { timeout: 20000 }, async () => {
    await freshDatabase("Login rate limiting", async (pool, _db, config) => {
      await withApp(pool, config, async (base) => {
        await register(base, "warrior");
        const target = `${authBase(base)}/login`;
        const bad = (username: unknown, password: unknown) =>
          authRequest(postJson({ username, password }));
        const invalid = await expectJson(target, 401, bad("nonexistent", fixturePassword));
        assert.deepEqual(await expectJson(target, 401, bad(12, fixturePassword)), invalid);
        assert.deepEqual(await expectJson(target, 401, bad("warrior", fixturePassword.trim())), invalid);
        for (let i = 0; i < 6; i += 1) {
          await login(base, "warrior");
        }
        for (let i = 0; i < 4; i += 1) {
          assert.deepEqual(await expectJson(target, 401, bad("  WARRIOR  ", "incorrect fixture password")), invalid);
        }
        const limited = await fetch(target, bad("warrior", fixturePassword));
        assert.equal(limited.status, 429);
        assert.match(limited.headers.get("Retry-After") ?? "", /^[1-9]\d*$/);
      });
      await withApp(pool, config, async (base) => {
        const target = `${authBase(base)}/login`;
        for (let i = 0; i < 20; i += 1) {
          await expectJson(target, 401, authRequest(postJson({ username: `unknown_${i}`, password: fixturePassword })));
        }
        const response = await fetch(target, authRequest(postJson({ username: "warrior", password: fixturePassword })));
        assert.equal(response.status, 429);
        assert.match(response.headers.get("Retry-After") ?? "", /^[1-9]\d*$/);
      });
    });
  });

test("A05 session IDs rotate, rolling expiry survives restart, and idle or absolute expiry clears the session",
  { timeout: 20000 }, async () => {
    await freshDatabase("Session lifecycle", async (pool, db, config) => {
      let identity!: SignedIn;
      await withApp(pool, config, async (base) => {
        await expectJson(`${authBase(base)}/me`, 200);
        await register(base, "session_player");
        const old = await login(base, "session_player");
        identity = await login(base, "session_player", fixturePassword, old);
        assert.ok(old.cookie !== identity.cookie && old.csrfToken !== identity.csrfToken, "Login reused session data.");
        assert.deepEqual(await expectJson(`${authBase(base)}/me`, 200, authRequest({}, old)), { user: null });
        const expiry = (await sessionExpiry(db, identity.user.id)).getTime();
        assert.ok(Math.abs(expiry - (Date.now() + IDLE_MS)) < 5000, "Invalid idle expiry.");
        await db.query("UPDATE sessions SET expire = now() + interval '1 minute'");
      });

      await withApp(pool, config, async (base) => {
        const me = `${authBase(base)}/me`;
        const response = await fetch(me, authRequest({}, identity));
        assert.equal(response.status, 200);
        assert.ok(response.headers.has("Set-Cookie"), "Rolling cookie was not renewed.");
        const payload = await response.json() as { user: SignedIn["user"]; csrfToken: string };
        assert.deepEqual(payload.user, identity.user);
        assert.ok(payload.csrfToken === identity.csrfToken, "Session token changed after restart.");
        assert.ok((await sessionExpiry(db, identity.user.id)).getTime() > Date.now() + IDLE_MS - 5000,
          "The session store did not renew expiry.");

        await db.query("UPDATE sessions SET expire = now() - interval '1 minute'");
        const idle = await fetch(me, authRequest({}, identity));
        assert.equal(idle.status, 200);
        assert.deepEqual(await idle.json(), { user: null });
        assert.ok(idle.headers.get("Set-Cookie")?.startsWith("dizzyland.sid=;"), "Idle expiry did not clear the cookie.");
        assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 0);

        identity = await login(base, "session_player");
        await db.query(
          "UPDATE sessions SET sess = jsonb_set(sess::jsonb, '{signedInAt}', to_jsonb($1::bigint))",
          [Date.now() - ABSOLUTE_MS - 1000],
        );
        const absolute = await fetch(base, authRequest(postJson({ startId: randomUUID() }), identity));
        assert.equal(absolute.status, 401);
        assert.deepEqual(await absolute.json(), unauthenticated);
        assert.ok(absolute.headers.get("Set-Cookie")?.startsWith("dizzyland.sid=;"),
          "Absolute expiry did not clear the cookie.");
        assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 0);
        assert.equal((await db.query("SELECT 1 FROM dungeon_runs")).rowCount, 0);
        assert.deepEqual(await expectJson(me, 200, authRequest({}, identity)), { user: null });
      });
    });
  });

test("A06 origins and CSRF protect writes, and accounts can resume only their own active and finished saves",
  { timeout: 20000 }, async () => {
    await freshDatabase("Authorized dungeon and logout", async (pool, db, config) => {
      await withApp(pool, config, async (base) => {
        const auth = authBase(base);
        const startId = randomUUID();
        const absent = randomUUID();
        const start = postJson({ startId });
        const turn = postJson({ expectedTurn: 0, direction: "up" });
        for (const [url, init] of [
          [base, start], [`${base}/active`, {}], [`${base}/${absent}`, {}], [`${base}/${absent}/turns`, turn],
        ] as const) {
          assert.deepEqual(await expectJson(url, 401, init), unauthenticated);
        }
        for (const target of [`${auth}/login`, `${auth}/register`, `${auth}/logout`]) {
          const content = postJson({ username: "warrior", password: fixturePassword });
          for (const origin of [undefined, "null", "http://localhost:5174"]) {
            const headers = new Headers(content.headers);
            if (origin) headers.set("Origin", origin);
            assert.deepEqual(await expectJson(target, 403, { ...content, headers }),
              { error: { code: "ORIGIN_REJECTED" } });
          }
          assert.deepEqual(await expectJson(target, 415,
            { method: "POST", headers: { Origin: testOrigin }, body: "text" }),
          { error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
        }
        await register(base, "first");
        await register(base, "second");
        const first = await login(base, "first");
        const prunedToken = { ...first, csrfToken: "" };
        assert.deepEqual(await expectJson(base, 403, authRequest(start, prunedToken)), csrfRejected);
        const foreignOrigin = authRequest(start, first);
        (foreignOrigin.headers as Headers).set("Origin", "http://localhost:5174");
        assert.deepEqual(await expectJson(base, 403, foreignOrigin), { error: { code: "ORIGIN_REJECTED" } });
        assert.equal((await db.query("SELECT 1 FROM dungeon_runs")).rowCount, 0);
        const firstSave = await expectJson(base, 201, authRequest(start, first)) as { run: { runId: string } };
        const firstRun = `${base}/${firstSave.run.runId}`;
        const finished = await addOldRun(db, first.user.id, true);
        const moved = await expectJson(`${firstRun}/turns`, 200, authRequest(turn, first)) as { run: unknown };
        assert.deepEqual(await expectJson(`${auth}/logout`, 403, authRequest(postJson({}), prunedToken)), csrfRejected);
        await checkMe(base, first);
        const logout = await fetch(`${auth}/logout`, authRequest(postJson({}), first));
        assert.equal(logout.status, 204);
        assert.ok(logout.headers.get("Set-Cookie")?.startsWith("dizzyland.sid=;"), "Logout did not clear the cookie.");
        assert.equal((await db.query("SELECT 1 FROM sessions WHERE sess->>'userId' = $1", [first.user.id])).rowCount, 0);
        assert.deepEqual(await expectJson(firstRun, 401, authRequest({}, first)), unauthenticated);
        assert.equal((await fetch(`${auth}/logout`, authRequest(postJson({}), first))).status, 204);
        const second = await login(base, "second");
        const oldToken = { ...second, csrfToken: first.csrfToken };
        assert.deepEqual(await expectJson(base, 403, authRequest(start, oldToken)), csrfRejected);
        const secondSave = await expectJson(base, 201, authRequest(start, second)) as { run: { runId: string } };
        assert.notEqual(firstSave.run.runId, secondSave.run.runId);
        assert.deepEqual(await expectJson(`${base}/active`, 200, authRequest({}, second)), secondSave);
        for (const id of [firstSave.run.runId, finished, absent]) {
          assert.deepEqual(await expectJson(`${base}/${id}`, 404, authRequest({}, second)), notFound);
          assert.deepEqual(await expectJson(`${base}/${id}/turns`, 404, authRequest(turn, second)), notFound);
        }
        const returned = await login(base, "first");
        assert.deepEqual(await expectJson(firstRun, 200, authRequest({}, returned)), { run: moved.run });
        assert.deepEqual(await expectJson(`${base}/active`, 200, authRequest({}, returned)), { run: moved.run });
        assert.deepEqual(await expectJson(`${base}/${secondSave.run.runId}`, 404, authRequest({}, returned)), notFound);
        await db.query("UPDATE sessions SET expire = now() - interval '1 minute' WHERE sess->>'userId' = $1",
          [returned.user.id]);
        assert.deepEqual(await expectJson(`${firstRun}/turns`, 401,
          authRequest(postJson({ expectedTurn: 1, direction: "right" }), returned)), unauthenticated);
        const signedInAgain = await login(base, "first", fixturePassword, returned);
        assert.deepEqual(await expectJson(firstRun, 200, authRequest({}, signedInAgain)), { run: moved.run });
      });
    });
  });

test("A07 session lookup, save and destruction failures are sanitized and block protected work",
  { timeout: 20000 }, async () => {
    await freshDatabase("Session failure handling", async (pool, db, config) => {
      await withApp(pool, config, async (base) => {
        const auth = authBase(base);
        await register(base, "failure_player");
        const identity = await login(base, "failure_player");
        const credentials = authRequest(postJson({ username: "failure_player", password: fixturePassword }));
        await db.query("ALTER TABLE sessions RENAME TO unavailable_sessions");
        try {
          assert.deepEqual(await expectJson(`${auth}/me`, 503, authRequest({}, identity)), unavailable);
          assert.deepEqual(await expectJson(base, 503,
            authRequest(postJson({ startId: randomUUID() }), identity)), unavailable);
        } finally {
          await db.query("ALTER TABLE unavailable_sessions RENAME TO sessions");
        }
        assert.equal((await db.query("SELECT 1 FROM dungeon_runs")).rowCount, 0);

        await db.query("ALTER TABLE sessions ADD CONSTRAINT reject_save CHECK (false) NOT VALID");
        try {
          const failure = await fetch(`${auth}/login`, credentials);
          assert.equal(failure.status, 503);
          assert.deepEqual(await failure.json(), unavailable);
          assert.ok(!failure.headers.has("Set-Cookie"), "An unsuccessful save issued a cookie.");
          assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 1);
        } finally {
          await db.query("ALTER TABLE sessions DROP CONSTRAINT reject_save");
        }

        await db.query(`
          CREATE FUNCTION reject_logout() RETURNS trigger LANGUAGE plpgsql AS $$
          BEGIN
            RAISE EXCEPTION 'synthetic private storage diagnostic';
          END
          $$;
          CREATE TRIGGER reject_logout BEFORE DELETE ON sessions
          FOR EACH ROW EXECUTE FUNCTION reject_logout();
        `);
        try {
          const failure = await fetch(`${auth}/logout`, authRequest(postJson({}), identity));
          assert.equal(failure.status, 503);
          assert.deepEqual(await failure.json(), unavailable);
          assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 1);
          assert.deepEqual(await expectJson(`${auth}/login`, 503, authRequest(postJson({
            username: "failure_player", password: fixturePassword,
          }), identity)), unavailable);
        } finally {
          await db.query("DROP TRIGGER reject_logout ON sessions; DROP FUNCTION reject_logout()");
        }
        assert.equal((await fetch(`${auth}/logout`, authRequest(postJson({}), identity))).status, 204);
        assert.equal((await db.query("SELECT 1 FROM sessions")).rowCount, 0);
      });
    });
  });

test("A08 configuration requires a private secret and restricts plain HTTP to loopback",
  { timeout: 20000 }, async () => {
    await freshDatabase("Secure cookie configuration", async (pool, _db, config) => {
      assert.throws(() => readAuthConfig({ APP_ORIGIN: testOrigin }), /SESSION_SECRET/);
      assert.throws(() => readAuthConfig({ APP_ORIGIN: "http://example.invalid", SESSION_SECRET: config.sessionSecret }),
        /APP_ORIGIN/);
      assert.throws(() => readAuthConfig({ APP_ORIGIN: testOrigin, SESSION_SECRET: "short" }), /SESSION_SECRET/);
      const secure = readAuthConfig({
        APP_ORIGIN: "https://example.invalid", SESSION_SECRET: config.sessionSecret, PGSCHEMA: config.schema,
      });
      await withApp(pool, secure, async (base) => {
        const auth = authBase(base);
        const credentials = postJson({ username: "secure_player", password: fixturePassword });
        const headers = new Headers(credentials.headers);
        headers.set("Origin", secure.origin);
        assert.equal((await fetch(`${auth}/register`, { ...credentials, headers })).status, 403);
        headers.set("X-Forwarded-Proto", "https");
        assert.equal((await fetch(`${auth}/register`, { ...credentials, headers })).status, 201);
        const response = await fetch(`${auth}/login`, { ...credentials, headers });
        assert.equal(response.status, 200);
        const cookie = response.headers.get("Set-Cookie") ?? "";
        assert.ok(/; Secure(?:;|$)/i.test(cookie) && /; HttpOnly/i.test(cookie) && /; SameSite=Lax/i.test(cookie),
          "HTTPS session has incorrect cookie flags.");
        assert.ok(!/; Domain=/i.test(cookie), "Session cookie declared a Domain.");
        await response.body?.cancel();
      });
    });
  });
