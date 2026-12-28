import assert from "node:assert/strict";
import { test } from "node:test";

import session from "express-session";

import { createApp } from "../../src/app.js";
import type { GuideOptions } from "../../src/http/guideRoutes.js";
import { testAuthConfig } from "./authClient.js";
import { expectJson, withHttpListener } from "./listener.js";

const helmetId = "/700/europeana_fashion_41761";
const shieldId = "/1236/item_ISXESXOGHWIFBFQPL53HLMQEM3OQEMAQ";
const fixtureKey = "test-only-europeana-header";
const rights = "https://creativecommons.org/publicdomain/zero/1.0/";
const helmet = {
  id: helmetId, title: ["IJzerhoed"], dataProvider: ["Museum Rotterdam"], year: ["1450"],
  rights: [rights.replace(/^https:/, "http:")], guid: `https://example.invalid/?wskey=${fixtureKey}`,
  edmPreview: [`https://example.invalid/?key=${fixtureKey}`],
};
const shield = {
  id: shieldId, title: ["Schild (Pavese) aus Konstanz"], dataProvider: ["Badisches Landesmuseum Karlsruhe"],
  edmTimespanLabel: [{ def: ["1443"], en: ["15th century"] }], rights: [rights],
};

function unexpected(): never {
  throw new Error("The public guide must not access the database or account services.");
}

function withGuide(options: GuideOptions, run: (url: string) => Promise<void>): Promise<void> {
  const app = createApp({
    startRun: unexpected, loadActiveRun: unexpected, loadRun: unexpected, submitTurn: unexpected, loadProfile: unexpected,
  }, {
    config: testAuthConfig("unused"), store: new session.MemoryStore(),
    accounts: { register: unexpected, findCredentials: unexpected, findAccount: unexpected },
  }, options);
  return withHttpListener(app, (base) => run(new URL("/api/guide/armour", base).href));
}

function providerResult(...items: unknown[]) {
  return { success: true, itemsCount: items.length, totalResults: items.length, items,
    apikey: fixtureKey, params: { xApiKey: fixtureKey } };
}

test("the public guide rejects invalid, missing, repeated and extra query parameters", async () => {
  const fetchProvider = async () => { assert.fail("Invalid input must stop before any provider request."); };
  await withGuide({ apiKey: fixtureKey, fetch: fetchProvider }, async (url) => {
    for (const suffix of ["", "?item=boots", "?item=Helmet", "?item=helmet&item=shield", "?item=helmet&url=elsewhere"]) {
      assert.deepEqual(await expectJson(url + suffix, 400), { error: { code: "INVALID_ITEM" } });
    }
  });
});

test("both anonymous lookups use fixed IDs and expose only public display fields", async () => {
  const lookedUp: string[] = [];
  await withGuide({ apiKey: fixtureKey, fetch: async (target, options) => {
    assert.ok(target instanceof URL);
    assert.equal(target.origin + target.pathname, "https://api.europeana.eu/record/v2/search.json");
    assert.deepEqual([...target.searchParams.keys()].sort(), ["profile", "query", "rows"]);
    const query = target.searchParams.get("query");
    const item = query === `europeana_id:"${helmetId}"` ? helmet : shield;
    assert.equal(query, `europeana_id:"${item.id}"`);
    assert.equal(new Headers(options?.headers).get("X-Api-Key"), fixtureKey);
    assert.equal(options?.redirect, "error");
    lookedUp.push(item.id);
    return Response.json(providerResult(item), { headers: { "X-Api-Key": fixtureKey, "Set-Cookie": "upstream=yes" } });
  } }, async (url) => {
    for (const [choice, item, year] of [["helmet", helmet, "1450"], ["shield", shield, "1443"]] as const) {
      const response = await fetch(`${url}?item=${choice}`, { headers: { Cookie: "unrelated=example" } });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "no-store");
      assert.equal(response.headers.has("X-Api-Key"), false);
      assert.equal(response.headers.has("Set-Cookie"), false);
      const body = await response.text();
      assert.ok(!body.includes(fixtureKey), "The public body must not expose the fixture key.");
      assert.deepEqual(JSON.parse(body), { record: { id: item.id, title: item.title[0],
        institution: item.dataProvider[0], year, url: `https://www.europeana.eu/en/item${item.id}`, rights } });
    }
  });
  assert.deepEqual(lookedUp, [helmetId, shieldId]);
});

test("a valid empty search is distinct from a missing provider configuration", async () => {
  await withGuide({ apiKey: fixtureKey, fetch: async () => Response.json(providerResult()) }, async (url) => {
    assert.deepEqual(await expectJson(`${url}?item=helmet`, 200), { record: null });
  });
  await withGuide({ apiKey: " ", fetch: async () => assert.fail("Unconfigured integration must not call Europeana.") }, async (url) => {
    assert.deepEqual(await expectJson(`${url}?item=helmet`, 503), { error: { code: "EUROPEANA_UNAVAILABLE" } });
  });
});

test("invalid JSON, malformed results, unexpected IDs and upstream errors are sanitized", async () => {
  const outcomes: Array<() => Response> = [
    () => new Response(`Invalid JSON ${fixtureKey}`),
    () => Response.json({ ...providerResult(), totalResults: 1 }),
    () => Response.json(providerResult({ ...helmet, year: null })),
    () => Response.json(providerResult(shield)),
    () => Response.json(providerResult({ ...helmet, title: [fixtureKey] })),
    () => new Response(fixtureKey, { status: 401 }),
    () => { throw new Error(fixtureKey); },
  ];
  let next = 0;
  await withGuide({ apiKey: fixtureKey, fetch: async () => outcomes[next++]() }, async (url) => {
    for (const _outcome of outcomes) {
      assert.deepEqual(await expectJson(`${url}?item=helmet`, 502), { error: { code: "EUROPEANA_UPSTREAM_FAILED" } });
    }
  });
});

test("the short provider deadline aborts the request and returns a sanitized timeout", async () => {
  await withGuide({ apiKey: fixtureKey, fetch: async (_target, options) => {
    const signal = options?.signal;
    assert.ok(signal);
    return new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    });
  } }, async (url) => {
    assert.deepEqual(await expectJson(`${url}?item=shield`, 504), { error: { code: "EUROPEANA_TIMEOUT" } });
  });
});
