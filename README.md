# Fantasy Gaming Platform

DizzyLand is a fantasy-themed gaming platform. Its first game is a turn-based dungeon crawler. The first playable milestone will allow a Warrior and Zombie encounter to be resumed after a browser restart.

**Current stage — the server persists the training encounter in PostgreSQL.** Server tests cover run creation, turn saves, recovery after reconnecting, and duplicate requests. The client still displays its verification page. Express routes and the browser gameplay and recovery flows remain pending.

## Start here

| Document | What it covers |
| --- | --- |
| [Project scope](docs/SCOPE.md) | First playable milestone, university release and course requirements |
| [Architecture](docs/ARCHITECTURE.md) | How a move travels through the browser, API, game engine and database |

## First playable milestone

The Warrior starts with 12 HP on a fixed 5 × 3 map with one wall. One Zombie starts with 10 HP at one of three allowed tiles. The Warrior moves one tile in a cardinal direction and attacks by attempting to enter the Zombie's tile. A wall or map edge blocks the move and leaves the turn unchanged.

The [pure TypeScript engine](server/src/dungeon/engine/) resolves a turn from the map, state, action, and explicit damage values. The [randomness module](server/src/dungeon/randomness.ts) derives the Zombie's starting tile and combat damage from a supplied seed. Tests replay the encounter with identical inputs and resume from an in-memory JSON snapshot with the same subsequent turns.

The [run service](server/src/dungeon/runs.ts) generates and saves a seed and initial snapshot at turn zero. PostgreSQL allows one active run per owner. Repeating the same start request returns its saved run. Loading an exact run restores both fighters' positions, HP, the turn number and the run status. The server validates the saved snapshot and keeps the seed private.

An accepted move updates the snapshot and advances the turn in one conditional write. The write requires the correct owner, run ID and expected turn, and the service returns gameplay events after PostgreSQL confirms it. If two requests try to advance the same turn, at most one commits. After a lost reply, an exact-run read recovers the last committed state, including victory or defeat, without replaying the action.

The first milestone uses a local test player. Wiring the run service to Express and connecting the React controls, board and browser recovery flow are the remaining integration steps. Accounts, the full dungeon, equipment, private history and a public guide come later.

## Repository map

| Directory | Planned responsibility |
| --- | --- |
| [client/src/dungeon](client/src/dungeon/) | React, TypeScript, input, API calls and the replaceable CSS Grid board |
| [client/src/styles](client/src/styles/) | Shared SCSS styles |
| [server/src/http](server/src/http/) | Express routes for creating, reading and advancing runs |
| [server/src/dungeon](server/src/dungeon/) | Run coordination and a pure TypeScript engine |
| [server/src/db](server/src/db/) and [server/sql](server/sql/) | PostgreSQL access and schema |
| [server/tests](server/tests/) | Engine and persistence checks |

The `.gitkeep` files preserve the approved directory layout in Git.

## Server development setup

The verified environment is Ubuntu Linux x64 with Bash, GNU coreutils, and GNU find. It uses NVM 0.42.0, Node.js 26.15.1, and npm 11.21.3. The server package installs `pg` 8.23.1 for PostgreSQL and includes `@types/pg` 8.23.1, TypeScript 7.1.2 and `@types/node` 26.6.12 as development dependencies.

These versions describe the verified setup. With `nvm use`, [`.nvmrc`](.nvmrc) selects Node.js 26.15.1 exactly, and [`server/package.json`](server/package.json) declares the supported Node.js range `>=26.15.1 <27`. npm scripts use the project-local compiler, so a global TypeScript installation is unnecessary.

### Select the runtime

In a Bash session with NVM loaded, run these commands from the repository root. Check the versions in each independent terminal before running package commands.

```bash
nvm use
node --version
npm --version
```

Expect Node.js `v26.15.1` and npm `11.21.3`.

### Install server dependencies

The client and server each have a committed lockfile. In either package, `npm ci` installs the locked versions and replaces that package's existing `node_modules`. From the repository root, enter `server/` and install its dependencies.

```bash
cd server
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
```

Both toolchains were reproduced from a clean local Git clone on Ubuntu x86-64.

### PostgreSQL local development

The verified Ubuntu setup uses PostgreSQL 16.16 on `127.0.0.1:5432`. The UTF-8 development database `dizzyland_dev` is owned by a dedicated login role of the same name. Use an existing local cluster and check that it is online with `pg_lsclusters`. DBeaver is optional.

Check for the role and database before creating either.

```bash
sudo -u postgres psql -X -d postgres \
  -c "SELECT rolname FROM pg_roles WHERE rolname = 'dizzyland_dev';" \
  -c "SELECT datname FROM pg_database WHERE datname = 'dizzyland_dev';"
```

With administrator permission, run each creation command only if the corresponding name is absent. If either name already exists, confirm that it belongs to this project before using it.

```bash
sudo -u postgres createuser --pwprompt --login --no-superuser --no-createdb --no-createrole --no-replication dizzyland_dev
sudo -u postgres createdb --owner=dizzyland_dev --encoding=UTF8 dizzyland_dev
```

Verify the database and role using `psql`. Enter the password at the interactive prompt.

```bash
psql -X -h 127.0.0.1 -p 5432 -U dizzyland_dev -d dizzyland_dev -W \
  -c 'SELECT current_database(), current_user, version();'
```

The [environment template](server/.env.example) contains `PGHOST` and `PGPORT` for the connection address, `PGDATABASE` and `PGUSER` for the database and login role, and an empty `PGPASSWORD` placeholder. From the repository root, create the private copy and verify its permissions and Git exclusion.

```bash
(
  set -e
  test ! -e server/.env && test ! -L server/.env || exit 1
  umask 077
  set -o noclobber
  cat server/.env.example > server/.env
  test -O server/.env
  test "$(stat -c '%a' -- server/.env)" = 600
  git check-ignore -v -- server/.env
)
```

After those checks pass, enter the password privately in a local editor. The integration command uses native Node.js `--env-file=.env` loading from `server/`. The pure engine toolchain can be checked without PostgreSQL or `server/.env`.

### Install the initial game schema

Install [the schema](server/sql/schema.sql) once per local development database. From the repository root, confirm the target is `dizzyland_dev` at `127.0.0.1:5432` and the role `dizzyland_dev` has `USAGE` and `CREATE` on `public`. The object check should return zero rows. Stop if it finds an existing object.

```bash
psql -X -h 127.0.0.1 -p 5432 -U dizzyland_dev -d dizzyland_dev -W \
  -c "SELECT current_database(), current_user, inet_server_addr(), inet_server_port(),
           has_schema_privilege('public', 'USAGE') AS can_use,
           has_schema_privilege('public', 'CREATE') AS can_create;" \
  -c "SELECT name FROM (VALUES
         ('public.dungeon_runs'), ('public._dungeon_runs'),
         ('public.dungeon_runs_pkey'), ('public.dungeon_runs_owner_start_key'),
         ('public.dungeon_runs_one_active_per_owner')
       ) AS objects(name)
       WHERE to_regclass(name) IS NOT NULL OR to_regtype(name) IS NOT NULL;"
```

Apply the file in one transaction with an explicit `public` search path. A SQL error rolls back the transaction.

```bash
psql -X -h 127.0.0.1 -p 5432 -U dizzyland_dev -d dizzyland_dev -W \
  --single-transaction --set=ON_ERROR_STOP=1 \
  --command='SET LOCAL search_path TO public' --file=server/sql/schema.sql
```

Reconnect independently to inspect `public.dungeon_runs`. A fresh installation should have nine columns, nine constraints, three indexes, the owner `dizzyland_dev`, and zero rows. In `psql`, use `\d public.dungeon_runs` to inspect the definition and `SELECT count(*) FROM public.dungeon_runs;` to check the row count.

### Check, build, and test

Run these commands from `server/`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks server sources and tests without generating JavaScript. |
| `npm run build:engine` | Compiles engine sources and tests to JavaScript and source maps under `server/build/`. |
| `npm run test:engine` | Compiles to a fresh directory under `server/build/`, runs the compiled tests with Node.js, and removes that run's output on exit. |
| `npm test` | Delegates to `npm run test:engine`. |
| `DIZZYLAND_INTEGRATION_TEST=1 npm run test:integration` | Compiles and runs the PostgreSQL persistence tests in a fresh, isolated schema. |

Git ignores installed dependencies in `node_modules/` and generated output in `build/`. The manifest, lockfile, and source files provide the inputs needed to recreate them.

The [engine tests](server/tests/engine/) cover map layout, movement, combat, and turn outcomes. They also verify deterministic spawn and damage selection, replay, and in-memory restoration. [`toolchain.test.ts`](server/tests/engine/toolchain.test.ts) uses [`double.ts`](server/tests/engine/double.ts) as a small compilation and testing check. [`test-engine.sh`](server/scripts/test-engine.sh) keeps each test run separate from earlier build output and fails if it discovers no compiled test files.

The [integration tests](server/tests/integration/saveResume.test.ts) require the explicit `DIZZYLAND_INTEGRATION_TEST=1` opt-in and a private `server/.env` configured for `dizzyland_dev` at `127.0.0.1:5432` with the restricted `dizzyland_dev` login. The role needs permission to create a schema in that database. The suite verifies the connection, applies the schema to a fresh `dizzyland_it_…` schema with no `public` fallback, and removes its verified test objects at teardown. The permanent table can be installed independently of the test suite.

## Client development setup

The client uses the same Bash and NVM workflow as the server. With NVM loaded, run `nvm use` from the repository root to select Node.js `v26.15.1` through [`.nvmrc`](.nvmrc). Check `node --version` and `npm --version` in each terminal before running package commands. The approved npm version is `11.21.3`.

### Install client dependencies

The client has its own [manifest](client/package.json) and committed [lockfile](client/package-lock.json). From the repository root, enter `client/` and install its dependencies.

```bash
cd client
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
```

### Develop, check, build, and preview

React renders the page, TypeScript checks the code, Vite serves and bundles it, and Sass compiles SCSS to CSS. Run these commands from `client/`.

| Command | What it does |
| --- | --- |
| `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort` | Serves the development page at `http://127.0.0.1:5173/`. |
| `npm run typecheck` | Checks the client with strict TypeScript settings and emits no files. |
| `npm run build` | Runs type checking first, then generates HTML, JavaScript, and CSS in the ignored `client/dist/` directory. |
| `npm run preview -- --host 127.0.0.1 --port 4173 --strictPort` | Serves an existing production build at `http://127.0.0.1:4173/`. Run the build first. |

Press Ctrl+C in the terminal running either server to stop it. In development and preview, expect one visible `DizzyLand` heading rendered by [React](client/src/App.tsx) with a [temporary SCSS color](client/src/styles/main.scss) of `rgb(29, 78, 216)`. The page verifies the toolchain while the game interface is still planned.

## Verify the checkout

Run these commands from the repository root with Git installed.

```sh
git status --short --branch
git log -1 --oneline
git ls-files
git fsck --full
```
