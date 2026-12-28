-- Fresh databases apply this file first, then 001_authentication.sql in the same schema.
CREATE TABLE dungeon_runs (
    run_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    start_id uuid NOT NULL,
    status text NOT NULL CHECK (status IN ('active', 'victory', 'defeat')),
    completed_turn integer NOT NULL CHECK (completed_turn >= 0),
    seed text NOT NULL CHECK (seed <> ''),
    game_version text NOT NULL CHECK (game_version <> ''),
    snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object'),
    finished_at timestamptz,
    CONSTRAINT dungeon_runs_pkey PRIMARY KEY (run_id),
    CONSTRAINT dungeon_runs_owner_start_key UNIQUE (owner_id, start_id),
    CHECK (completed_turn <> 0 OR status = 'active'),
    CHECK ((status = 'active') = (finished_at IS NULL))
);

CREATE UNIQUE INDEX dungeon_runs_one_active_per_owner
    ON dungeon_runs (owner_id)
    WHERE status = 'active';
