import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

import { routeMetadataPlugin } from "./seoPlugin.mjs";

const proxy = { "/api": "http://127.0.0.1:3000" };

export default defineConfig(({ mode }) => {
  const clientDir = fileURLToPath(new URL(".", import.meta.url));
  const { PUBLIC_SITE_URL = "http://127.0.0.1:5173" } = loadEnv(mode, clientDir, "PUBLIC_SITE_URL");
  const url = URL.parse(PUBLIC_SITE_URL);
  if (!url || !["http:", "https:"].includes(url.protocol) ||
      (PUBLIC_SITE_URL !== url.origin && PUBLIC_SITE_URL !== `${url.origin}/`)) {
    throw new Error("PUBLIC_SITE_URL must be an HTTP(S) origin with an optional trailing slash.");
  }

  return {
    plugins: [react(), routeMetadataPlugin(url.origin)],
    define: { __PUBLIC_SITE_URL__: JSON.stringify(url.origin) },
    server: { proxy },
    preview: { proxy },
  };
});
