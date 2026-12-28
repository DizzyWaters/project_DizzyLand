import assert from "node:assert/strict";
import { test } from "node:test";

import argon2 from "argon2";
import session from "express-session";

import { createApp } from "../../src/app.js";
import { TRAINING_MAP } from "../../src/dungeon/engine/map.js";
import type { DungeonServices } from "../../src/http/dungeonRoutes.js";
import { authRequest, fixturePassword, login, testAuthConfig } from "./authClient.js";
import { expectJson as fetchJson, postJson, withHttpListener } from "./listener.js";

const ownerId = "92a4dbfc-cb1c-4c72-a92e-dcf044f1cc19";
const account = { id: ownerId, username: "test_warrior" };
const passwordHash = await argon2.hash(fixturePassword);

async function withSignedIn(app: ReturnType<typeof createApp>, run: (
  base: string, expectJson: typeof fetchJson,
) => Promise<void>): Promise<void> {
  await withHttpListener(app, async (base) => {
    const signedIn = await login(base, account.username);
    await run(base, (url, status, init) => fetchJson(url, status, authRequest(init, signedIn)));
  });
}

const startId = "97b1db41-6832-48de-9fbe-15da431ac603";
const runId = "4e530595-bea5-4bdd-851a-7fdfff412767";
const run = {
  runId,
  map: TRAINING_MAP,
  turn: 0,
  status: "active",
  player: { kind: "warrior", position: { x: 0, y: 1 }, hp: 12 },
  enemy: { kind: "zombie", position: { x: 4, y: 0 }, hp: 10 },
} as const;
const moved = {
  ...run,
  turn: 1,
  player: { ...run.player, position: { x: 1, y: 1 } },
  enemy: { ...run.enemy, position: { x: 3, y: 0 } },
};
const events = [
  { type: "move", actor: "warrior", from: run.player.position, to: moved.player.position },
  { type: "move", actor: "zombie", from: run.enemy.position, to: moved.enemy.position },
] as const;

function unexpected(): never {
  throw new Error("Unexpected service call");
}

function appWith(overrides: Partial<DungeonServices> = {}) {
  return createApp({
    startRun: unexpected,
    loadActiveRun: unexpected,
    loadRun: unexpected,
    submitTurn: unexpected,
    loadProfile: unexpected,
    ...overrides,
  }, {
    config: testAuthConfig("unused"),
    store: new session.MemoryStore(),
    accounts: {
      register: unexpected,
      async findCredentials() { return { ...account, passwordHash }; },
      async findAccount(id) { return id === ownerId ? account : undefined; },
    },
  });
}

function error(code: string) {
  return { error: { code } };
}

test("start, retry, read and turn responses expose only visible state and confirmed events", async () => {
  let started = false;
  let current: typeof run | typeof moved = run;
  const app = appWith({
    async startRun(owner, id) {
      assert.equal(owner, ownerId);
      assert.equal(id, startId);
      const kind = started ? "EXISTING" : "CREATED";
      started = true;
      return { kind, run: current };
    },
    async loadActiveRun(owner) {
      assert.equal(owner, ownerId);
      return { kind: "FOUND", run: current };
    },
    async loadRun(owner, id) {
      assert.equal(owner, ownerId);
      assert.equal(id, runId);
      return { kind: "FOUND", run: current };
    },
    async submitTurn(owner, id, expectedTurn, action) {
      assert.equal(owner, ownerId);
      assert.equal(id, runId);
      assert.deepEqual(action, { direction: "right" });
      if (expectedTurn !== current.turn) {
        return { kind: "STALE_TURN" };
      }
      current = moved;
      return { kind: "SAVED", run: current, events };
    },
  });

  await withSignedIn(app, async (base, expectJson) => {
    const start = postJson({ startId });
    assert.deepEqual(await expectJson(base, 201, start), { run });
    assert.deepEqual(await expectJson(base, 200, start), { run });
    assert.deepEqual(await expectJson(`${base}/active`, 200), { run });
    assert.deepEqual(await expectJson(`${base}/${runId}`, 200), { run });
    const turn = postJson({ expectedTurn: 0, direction: "right" });
    assert.deepEqual(await expectJson(`${base}/${runId}/turns`, 200, turn), { run: moved, events });
    assert.deepEqual(await expectJson(`${base}/${runId}/turns`, 409, turn), error("STALE_TURN"));
    assert.deepEqual(await expectJson(`${base}/${runId}`, 200), { run: moved });
  });
});

test("literal active route returns null without looking up a run ID", async () => {
  await withSignedIn(appWith({ loadActiveRun: async () => ({ kind: "NO_ACTIVE_RUN" }) }), async (base, expectJson) => {
    assert.deepEqual(await expectJson(`${base}/active`, 200), { run: null });
  });
});

test("invalid IDs, JSON shapes, directions, turns and extra fields stop before the service", async () => {
  await withSignedIn(appWith(), async (base, expectJson) => {
    for (const body of [null, [], {}, "text", { startId: 1 }, { startId: "invalid" },
      { startId, ownerId: runId }, { startId, seed: "client-seed" }]) {
      assert.deepEqual(await expectJson(base, 400, postJson(body)), error("INVALID_INPUT"));
    }
    for (const expectedTurn of [-1, 0.1, "0", Number.MAX_SAFE_INTEGER + 1]) {
      assert.deepEqual(await expectJson(`${base}/${runId}/turns`, 400,
        postJson({ expectedTurn, direction: "right" })), error("INVALID_INPUT"));
    }
    for (const body of [{ expectedTurn: 0 }, { expectedTurn: 0, direction: "north" },
      { expectedTurn: 0, direction: "up", ownerId: runId }, { expectedTurn: 0, direction: "up", seed: "client-seed" }]) {
      assert.deepEqual(await expectJson(`${base}/${runId}/turns`, 400, postJson(body)), error("INVALID_INPUT"));
    }
    assert.deepEqual(await expectJson(base, 415, { method: "POST" }), error("UNSUPPORTED_MEDIA_TYPE"));
    assert.deepEqual(await expectJson(base, 415, { method: "POST", body: JSON.stringify({ startId }) }),
      error("UNSUPPORTED_MEDIA_TYPE"));
    assert.deepEqual(await expectJson(`${base}/invalid`, 400), error("INVALID_INPUT"));
    assert.deepEqual(await expectJson(`${base}/active?ownerId=${ownerId}`, 400), error("INVALID_INPUT"));
    assert.deepEqual(await expectJson(`${base}/${runId}?ownerId=${ownerId}`, 400), error("INVALID_INPUT"));
    assert.deepEqual(await expectJson(`${base}/%zz`, 400), error("INVALID_INPUT"));
    assert.deepEqual(await expectJson(`${base}/invalid/turns`, 400,
      postJson({ expectedTurn: 0, direction: "right" })), error("INVALID_INPUT"));
  });
});

test("malformed JSON errors do not echo the parser or request body", async () => {
  await withSignedIn(appWith(), async (base, expectJson) => {
    const malformed = {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"seed":"private value",',
    };
    assert.deepEqual(await expectJson(base, 400, malformed), error("MALFORMED_JSON"));
    assert.deepEqual(await expectJson(`${base}/${runId}/turns`, 400, malformed), error("MALFORMED_JSON"));
    assert.deepEqual(await expectJson(base, 400, postJson({ startId: "a".repeat(1024) })), error("INVALID_INPUT"));
  });
});

test("service errors map to stable JSON codes without returning state or events", async () => {
  const starts = [["ACTIVE_RUN_EXISTS", 409], ["START_CONFLICT", 409],
    ["INVALID_ID", 400], ["SAVE_FAILED", 503], ["SAVE_UNKNOWN", 503]] as const;
  const reads = [["NOT_FOUND", 404], ["READ_FAILED", 503], ["INVALID_SAVE", 500], ["UNSUPPORTED_VERSION", 500]] as const;
  const turns = [["INVALID_ACTION", 400], ["INVALID_TURN", 400], ["NOT_FOUND", 404], ["RUN_FINISHED", 409],
    ["TURN_LIMIT", 409], ["MOVE_BLOCKED", 422], ["SAVE_FAILED", 503], ["SAVE_UNKNOWN", 503]] as const;
  let startCode: typeof starts[number][0] = "ACTIVE_RUN_EXISTS";
  let readCode: typeof reads[number][0] = "NOT_FOUND";
  let turnCode: typeof turns[number][0] = "MOVE_BLOCKED";
  const app = appWith({
    startRun: async () => ({ kind: startCode }),
    loadRun: async () => ({ kind: readCode }),
    loadActiveRun: async () => ({ kind: "READ_FAILED" }),
    submitTurn: async () => ({ kind: turnCode }),
  });

  await withSignedIn(app, async (base, expectJson) => {
    for (const [code, status] of starts) {
      startCode = code;
      assert.deepEqual(await expectJson(base, status, postJson({ startId })), error(code));
    }
    for (const [code, status] of reads) {
      readCode = code;
      assert.deepEqual(await expectJson(`${base}/${runId}`, status), error(code));
    }
    const directions = ["up", "down", "left", "right"] as const;
    for (const [index, [code, status]] of turns.entries()) {
      turnCode = code;
      const turn = postJson({ expectedTurn: Number.MAX_SAFE_INTEGER, direction: directions[index % directions.length] });
      assert.deepEqual(await expectJson(`${base}/${runId}/turns`, status, turn), error(code));
    }
    assert.deepEqual(await expectJson(`${base}/active`, 503), error("READ_FAILED"));
  });
});

test("unexpected errors and unknown routes return sanitized JSON", async () => {
  const app = appWith({
    async loadRun() {
      throw new Error("database credentials and internal details");
    },
  });
  await withSignedIn(app, async (base, expectJson) => {
    assert.deepEqual(await expectJson(`${base}/${runId}`, 500), error("INTERNAL_ERROR"));
    assert.deepEqual(await expectJson(`${base}/unknown/path`, 404), error("NOT_FOUND"));
  });
});
