import { once } from "node:events";

import { createApp, createDungeonServices } from "./app.js";
import { createDatabasePool, databaseErrorCode } from "./db/connection.js";

const host = "127.0.0.1";
const port = 3000;

async function main(): Promise<void> {
  const pool = createDatabasePool();
  try {
    await pool.query("SELECT 1");
    const server = createApp(createDungeonServices(pool)).listen(port, host);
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
        void pool.end().catch(() => {
          process.exitCode = 1;
          console.error("Could not close the PostgreSQL pool.");
        });
      });
    }

    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    console.log(`Dungeon API listening at http://${host}:${port}`);
  } catch (error) {
    await pool.end();
    throw error;
  }
}

void main().catch((error: unknown) => {
  process.exitCode = 1;
  console.error(`Could not start the dungeon API (${databaseErrorCode(error)}).`);
});
