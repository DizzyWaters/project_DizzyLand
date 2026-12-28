import { once } from "node:events";

import { createApp, createServices } from "./app.js";
import { createAccounts } from "./db/accounts.js";
import { createDatabasePool, databaseErrorCode } from "./db/connection.js";
import { readAuthConfig } from "./http/authConfig.js";
import { createSessionStore } from "./http/sessions.js";

const host = "127.0.0.1";
const port = 3000;

async function main(): Promise<void> {
  const config = readAuthConfig();
  const pool = createDatabasePool(undefined, `-c search_path=${config.schema}`);
  const store = createSessionStore(pool, config.schema);
  try {
    await pool.query("SELECT 1");
    const server = createApp(createServices(pool), { config, accounts: createAccounts(pool), store },
      { apiKey: process.env.EUROPEANA_API_KEY })
      .listen(port, host);
    await once(server, "listening");

    let stopping = false;
    function stop(): void {
      if (stopping) {
        return;
      }
      stopping = true;
      server.close((error) => {
        if (error) {
          process.exitCode = 1;
          console.error("Could not close the HTTP listener.");
        }
        void Promise.resolve(store.close()).finally(() => pool.end()).catch(() => {
          process.exitCode = 1;
          console.error("Could not close the PostgreSQL pool.");
        });
      });
    }

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.log(`Dungeon API listening at http://${host}:${port}`);
  } catch (error) {
    try {
      await store.close();
    } finally {
      await pool.end();
    }
    throw error;
  }
}

void main().catch((error: unknown) => {
  process.exitCode = 1;
  console.error(`Could not start the dungeon API. Check APP_ORIGIN, SESSION_SECRET, and PostgreSQL configuration (${databaseErrorCode(error)}).`);
});
