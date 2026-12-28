-- Existing database: pause application writes and select the dungeon schema first.
-- Fresh database: apply schema.sql, then apply this migration in the same schema.
BEGIN;

SELECT set_config('search_path', quote_ident(current_schema()) || ', pg_temp', true);
LOCK TABLE dungeon_runs IN ACCESS EXCLUSIVE MODE;

-- Inventory owners while the table is locked. No save content leaves PostgreSQL.
SELECT owner_id, count(*) AS run_count
FROM dungeon_runs
GROUP BY owner_id
ORDER BY owner_id;

CREATE TEMP TABLE dungeon_runs_before_auth ON COMMIT DROP AS TABLE dungeon_runs;

CREATE TABLE users (
    user_id uuid PRIMARY KEY,
    username text CONSTRAINT users_username_key UNIQUE,
    password_hash text,
    is_legacy boolean NOT NULL DEFAULT false,
    CONSTRAINT users_credentials_check CHECK (
        (is_legacy AND username IS NULL AND password_hash IS NULL)
        OR (
            NOT is_legacy
            AND username IS NOT NULL AND username COLLATE "C" ~ '^[a-z0-9_]{3,24}$'
            AND password_hash IS NOT NULL AND password_hash <> ''
        )
    )
);

INSERT INTO users (user_id, is_legacy)
VALUES ('d2000000-0000-4000-8000-000000000001', true);

DO $$
BEGIN
    IF EXISTS (
        SELECT FROM dungeon_runs AS runs
        WHERE NOT EXISTS (SELECT FROM users WHERE user_id = runs.owner_id)
    ) THEN
        RAISE EXCEPTION 'Authentication migration stopped: unknown dungeon run owner';
    END IF;
END
$$;

CREATE TABLE sessions (
    sid varchar PRIMARY KEY,
    sess json NOT NULL,
    expire timestamp(6) NOT NULL
);

CREATE INDEX sessions_expire_idx ON sessions (expire);

ALTER TABLE dungeon_runs
    ADD CONSTRAINT dungeon_runs_owner_fkey
    FOREIGN KEY (owner_id) REFERENCES users (user_id) ON DELETE RESTRICT;

DO $$
BEGIN
    IF EXISTS (
        (TABLE dungeon_runs EXCEPT ALL TABLE pg_temp.dungeon_runs_before_auth)
        UNION ALL
        (TABLE pg_temp.dungeon_runs_before_auth EXCEPT ALL TABLE dungeon_runs)
    ) THEN
        RAISE EXCEPTION 'Authentication migration stopped: dungeon runs changed';
    END IF;
END
$$;

COMMIT;
