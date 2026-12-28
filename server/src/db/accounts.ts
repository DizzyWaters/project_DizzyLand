import { randomUUID } from "node:crypto";

import type { Pool } from "pg";

export interface Account {
  readonly id: string;
  readonly username: string;
}

export interface Accounts {
  register(username: string, passwordHash: string): Promise<boolean>;
  findCredentials(username: string): Promise<(Account & { passwordHash: string }) | undefined>;
  findAccount(id: string): Promise<Account | undefined>;
}

export function createAccounts(pool: Pool): Accounts {
  return {
    async register(username, passwordHash) {
      const result = await pool.query(
        `INSERT INTO users (user_id, username, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT ON CONSTRAINT users_username_key DO NOTHING`,
        [randomUUID(), username, passwordHash],
      );
      return result.rowCount === 1;
    },
    async findCredentials(username) {
      const { rows } = await pool.query<Account & { passwordHash: string }>(
        `SELECT user_id AS id, username, password_hash AS "passwordHash"
         FROM users WHERE username = $1 AND NOT is_legacy`,
        [username],
      );
      return rows[0];
    },
    async findAccount(id) {
      const { rows } = await pool.query<Account>(
        "SELECT user_id AS id, username FROM users WHERE user_id = $1 AND NOT is_legacy",
        [id],
      );
      return rows[0];
    },
  };
}
