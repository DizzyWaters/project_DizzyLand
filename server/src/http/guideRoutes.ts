import { Router } from "express";

import { hasFields } from "./request.js";

const searchEndpoint = "https://api.europeana.eu/record/v2/search.json";
const recordIds = {
  helmet: "/700/europeana_fashion_41761",
  shield: "/1236/item_ISXESXOGHWIFBFQPL53HLMQEM3OQEMAQ",
} as const;

export interface GuideOptions {
  readonly apiKey?: string;
  readonly fetch?: typeof fetch;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function firstText(value: unknown): string | undefined {
  return Array.isArray(value) ? value.find((entry): entry is string =>
    typeof entry === "string" && entry.trim().length > 0)?.trim() : undefined;
}

function recordYear(item: Record<string, unknown>): string | undefined {
  // Europeana gives a year for the helmet and a time-span label for the shield.
  const labels = Array.isArray(item.edmTimespanLabel)
    ? item.edmTimespanLabel.filter(isRecord).flatMap((label) => Object.values(label).flat()) : [];
  const years: unknown[] = Array.isArray(item.year) ? item.year : [];
  return [...years, ...labels].find((candidate): candidate is string =>
    typeof candidate === "string" && /^[0-9]{4}$/.test(candidate));
}

function readResult(body: unknown, id: string, apiKey: string) {
  if (!isRecord(body) || body.success !== true || !Array.isArray(body.items)) {
    return undefined;
  }
  if (body.totalResults === 0 && body.itemsCount === 0 && body.items.length === 0) {
    return null;
  }
  const [item]: unknown[] = body.items;
  if (body.totalResults !== 1 || body.itemsCount !== 1 || body.items.length !== 1 || !isRecord(item) || item.id !== id) {
    return undefined;
  }

  const title = firstText(item.title);
  const institution = firstText(item.dataProvider);
  const year = recordYear(item);
  const rights = firstText(item.rights);
  if (!title || !institution || !year || !rights ||
      !/^https?:\/\/(?:creativecommons\.org|rightsstatements\.org)\/(?:[a-z\d.-]+\/)+$/i.test(rights) ||
      [title, institution, year, rights].some((value) => value.includes(apiKey))) {
    return undefined;
  }

  return { id, title, institution, year, url: `https://www.europeana.eu/en/item${id}`,
    rights: rights.replace(/^http:/, "https:") };
}

export function createGuideRouter({ apiKey, fetch: fetchRecord = fetch }: GuideOptions = {}) {
  const router = Router();
  const key = apiKey?.trim();

  router.get("/armour", async (request, response) => {
    const query: unknown = request.query;
    if (!hasFields(query, "item") || (query.item !== "helmet" && query.item !== "shield")) {
      response.status(400).json({ error: { code: "INVALID_ITEM" } });
      return;
    }
    if (!key) {
      response.status(503).json({ error: { code: "EUROPEANA_UNAVAILABLE" } });
      return;
    }

    const id = recordIds[query.item];
    const url = new URL(searchEndpoint);
    url.search = new URLSearchParams({ query: `europeana_id:"${id}"`, profile: "standard", rows: "1" }).toString();
    const signal = AbortSignal.timeout(3500);
    try {
      const upstream = await fetchRecord(url, {
        headers: { Accept: "application/json", "X-Api-Key": key },
        redirect: "error",
        signal,
      });
      if (!upstream.ok) {
        void upstream.body?.cancel().catch(() => undefined);
        response.status(502).json({ error: { code: "EUROPEANA_UPSTREAM_FAILED" } });
        return;
      }
      const body: unknown = await upstream.json();
      signal.throwIfAborted();
      const record = readResult(body, id, key);
      if (record === undefined) {
        response.status(502).json({ error: { code: "EUROPEANA_UPSTREAM_FAILED" } });
        return;
      }
      response.json({ record });
    } catch {
      if (signal.aborted) {
        response.status(504).json({ error: { code: "EUROPEANA_TIMEOUT" } });
      } else {
        response.status(502).json({ error: { code: "EUROPEANA_UPSTREAM_FAILED" } });
      }
    }
  });

  return router;
}
