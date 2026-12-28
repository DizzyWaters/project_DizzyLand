import type { RequestHandler } from "express";

export function hasFields<Key extends string>(value: unknown, ...fields: Key[]): value is Record<Key, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every((field) => Object.hasOwn(value, field));
}

export function validatePost(origin: string): RequestHandler {
  return (request, response, next) => {
    if (request.method === "POST") {
      if (request.get("Content-Type")?.split(";", 1)[0].trim().toLowerCase() !== "application/json") {
        response.status(415).json({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
        return;
      }
      if (request.get("Origin") !== origin) {
        response.status(403).json({ error: { code: "ORIGIN_REJECTED" } });
        return;
      }
    }
    next();
  };
}
