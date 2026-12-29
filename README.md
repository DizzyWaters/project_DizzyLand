# Fantasy Gaming Platform

DizzyLand is a fantasy-themed gaming platform with a responsive homepage and one playable turn-based dungeon encounter. Players sign in to create, advance and restore their PostgreSQL saves and view their personal dungeon record.

## Start here

| Document | What it covers |
| --- | --- |
| [Project scope](docs/SCOPE.md) | First playable milestone, university release and course requirements |
| [Architecture](docs/ARCHITECTURE.md) | How a move travels through the browser, API, game engine and database |

## Homepage and navigation

**Home** (`/`) introduces the Training Dungeon with original artwork from *The Warrior* identity. On desktop, the title and play link sit over the wide illustration. On phones, a dedicated crop appears above the copy. The shared header includes the shield emblem, the DizzyLand wordmark, and an indicator for the current page.

**Guide** (`/guide`) sits between **Home** and **Play** in the shared navigation and is available without signing in. **Play** and **Play Dungeon** open `/play`. The app checks your session before showing the dungeon. It sends signed-out players to **Sign in** and remembers Play as the destination through registration and sign-in. Home and both account forms are public. Direct visits, refresh, Back and Forward are supported.

A skip link moves keyboard focus to the main content. Secondary pages include a breadcrumb back to Home. Focus outlines are visible, and form errors are associated with their fields. The Home action respects reduced-motion settings. A dashed border marks unavailable battle history pagination controls alongside their accessible disabled state.

## The Adventurer’s Handbook

The public guide introduces the Warrior and Zombie, their starting health, movement, combat and how to continue a saved run. It uses the game’s sprites and tiles to show a static 5 × 3 training map. **Play Dungeon** opens the normal Play flow, where you choose whether to start or continue.

**Armour in History** starts with Helmet. Use the Helmet and Shield controls to switch between two fixed Europeana records. Each text-only record shows the object title, credited institution, year, reported media rights and a link to Europeana.

| Choice | Historical record | Institution and year |
| --- | --- | --- |
| Helmet | [IJzerhoed (Kettle Hat)](https://www.europeana.eu/en/item/700/europeana_fashion_41761) | Museum Rotterdam, 1450 |
| Shield | [Schild (Pavese) aus Konstanz](https://www.europeana.eu/en/item/1236/item_ISXESXOGHWIFBFQPL53HLMQEM3OQEMAQ) | Badisches Landesmuseum Karlsruhe, 1443 |

Both records reported CC0 1.0 when verified.

The record area shows a loading message while Express checks Europeana. An empty lookup and a provider failure have separate messages. **Retry** repeats the selected lookup. The local instructions, Warrior artwork note and Play link remain available if the lookup fails or the optional key is missing. The museum selector changes the historical reference only.

## Accounts and sessions

1. Open **Sign in** and choose **Create account**. Use 3–24 ASCII letters, digits or underscores for your username. The app trims it and converts it to lowercase. Enter and confirm a password of 10–128 Unicode code points, including at least one Unicode letter and one decimal digit. The form shows which requirements you have met as you type. Uppercase and special characters are optional. The app preserves the password exactly, including leading and trailing spaces.
2. After **Account created**, sign in with your new username and password. Sign-in returns you to the protected page you requested or opens Home if you came directly to the form.
3. Choose **Sign out** beside your username. After confirmation, the app clears the board and tab recovery hints and returns Home. If sign-out is unconfirmed, use **Retry sign out**.

The letter and digit requirements apply when creating an account. Existing passwords remain valid for sign-in. Passwords are stored as salted Argon2id hashes. A signed HttpOnly, SameSite=Lax cookie identifies the PostgreSQL session. Sessions expire after 30 minutes idle or eight hours from login. The browser keeps the CSRF token in React memory.

### Privacy and cookies

On the first visit, choose **Essential only**, **Allow preferences**, or **Manage**. The browser remembers the storage choice. Open **Privacy & cookies** in the footer to review or change it. The dialog explains the sign-in cookie, per-tab game recovery, optional preferences and external links.

Optional storage is off by default. Allowing preferences remembers changes to battle history sorting and outcome filtering for the signed-in account in this browser. Switching to **Essential only** deletes saved history preferences for all accounts in this browser. The open history view keeps its current filters until the next visit or reload. The sign-in cookie and per-tab recovery support both choices. Express looks up public Guide records, and record or rights links open sites with their own privacy settings.

## Player profile

Select **Profile** in the signed-in navigation to open **Adventurer’s Record** (`/profile`). The page shows your username, personal statistics and **Battle history**. Each entry shows the result, completed turns, and the finish date and time in your browser’s locale and time zone.

Battle history shows five encounters per page. Use **Previous** and **Next** to browse the record range shown on the page. Filter by all outcomes, victories or defeats, and sort by newest, oldest, fewest turns or most turns. The default is newest first. Changing the outcome or sort returns the list to page 1. The overall statistics and active run flag still use the full account record.

**Games played** equals victories plus defeats. Active runs are excluded from the total and the history. **Win rate** is victories divided by games played, multiplied by 100 and rounded to the nearest whole percent. Two victories and one defeat give 67%. With no completed games, the page displays a dash for the win rate.

**Continue Dungeon** appears when you have an active run. Otherwise the profile offers **Play Dungeon**. Both links open `/play`, where you choose whether to continue or start. Returning to Profile refreshes your record from the saved runs. If your session expires, sign in again to view it.

## First playable milestone

The Warrior starts with 12 HP on a fixed 5 × 3 map with one wall. One Zombie starts with 10 HP at one of three allowed tiles. The Warrior moves one tile in a cardinal direction and attacks by attempting to enter the Zombie's tile. A wall or map edge blocks the move and leaves the turn unchanged.

The [pure TypeScript engine](server/src/dungeon/engine/) resolves a turn from the map, state, action, and explicit damage values. The [randomness module](server/src/dungeon/randomness.ts) derives the Zombie's starting tile and combat damage from a supplied seed. Tests replay the encounter with identical inputs and resume from an in-memory JSON snapshot with the same subsequent turns.

The [run service](server/src/dungeon/runs.ts) generates and saves a seed and initial snapshot at turn zero. PostgreSQL allows one active run per owner. Repeating the same start request returns its saved run. Loading an exact run restores both fighters' positions, HP, the turn number and the run status. The server validates the saved snapshot and keeps the seed private.

An accepted move updates the snapshot and advances the turn in one conditional write. The write requires the correct owner, run ID and expected turn, and the service returns gameplay events after PostgreSQL confirms it. If two requests try to advance the same turn, at most one commits. After a lost reply, an exact-run read recovers the last committed state, including victory or defeat, without replaying the action.

The API uses the signed-in account UUID as the owner. Each account can start or continue one active run. A second account cannot read or advance it.

## Repository map

| Directory | Responsibility |
| --- | --- |
| [client/src](client/src/) | React application, shared navigation and responsive homepage |
| [client/src/auth](client/src/auth/) | The Armoury forms, authentication API and session state |
| [client/src/dungeon](client/src/dungeon/) | React, TypeScript, input, API calls and the replaceable CSS Grid board |
| [client/src/guide](client/src/guide/) | The Adventurer’s Handbook, historical reference controls and styles |
| [client/src/privacy](client/src/privacy/) | Cookie information, the privacy dialog and browser storage preferences |
| [client/src/profile](client/src/profile/) | Adventurer’s Record, the profile API client and profile styles |
| [client/src/assets/dungeon](client/src/assets/dungeon/) | Four static WebP images for the Warrior, Zombie, dungeon floor and wall |
| [client/src/assets/platform](client/src/assets/platform/) | Homepage and Armoury WebPs and the platform shield emblem |
| [client/src/styles](client/src/styles/) | Shared and homepage SCSS |
| [server/src/http](server/src/http/) | Express authentication, session guards, dungeon routes and the Europeana lookup |
| [server/src/dungeon](server/src/dungeon/) | Run coordination and a pure TypeScript engine |
| [server/src/db](server/src/db/) and [server/sql](server/sql/) | PostgreSQL access and schema |
| [server/tests](server/tests/) | Engine, HTTP and PostgreSQL integration checks |

The `.gitkeep` files preserve the approved directory layout in Git.

## Server development setup

The verified environment is Ubuntu Linux x64 with Bash, GNU coreutils, and GNU find. It uses NVM 0.42.0, Node.js 26.15.1, and npm 11.21.3. The server uses Express 5.3.0 and `pg` 8.23.1. Development dependencies include `@types/express` 5.0.6, `@types/pg` 8.23.1, TypeScript 7.1.2 and `@types/node` 26.6.12.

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

### Private server configuration

Copy the [environment template](server/.env.example) once from the repository root. The command keeps any existing file and creates a new copy with mode `0600`.

```bash
(
  set -e
  test ! -e server/.env && test ! -L server/.env || exit 1
  umask 077
  set -o noclobber
  cat server/.env.example > server/.env
  git check-ignore -- server/.env
)
```

Set the values in the ignored `server/.env` file with a local editor.

| Variables | Configuration |
| --- | --- |
| `PGHOST`, `PGPORT` | `127.0.0.1` and `5432` for the local development database |
| `PGDATABASE`, `PGUSER`, `PGPASSWORD` | Development database, dedicated login role and its private password |
| `PGSCHEMA` | Optional application schema. Defaults to `public`. |
| `APP_ORIGIN` | Exact browser origin, without a trailing slash. Set `http://127.0.0.1:5173` for the commands below. |
| `SESSION_SECRET` | Persistent signing secret. Generate at least 32 random bytes locally and encode them as base64url. Node's `randomBytes(32).toString("base64url")` can generate the value. |
| `EUROPEANA_API_KEY` | Optional. Set privately to enable live museum records in the Handbook. Express sends the key to Europeana through the `X-Api-Key` header. |

Keep `APP_ORIGIN` in sync with the browser URL. HTTP is allowed on loopback. An HTTPS origin uses a Secure session cookie and requires an HTTPS reverse proxy for the loopback API.

### Install or upgrade the database schema

In an empty development schema, apply [schema.sql](server/sql/schema.sql) first. Use the verified database and login from the previous section. The role needs `USAGE` and `CREATE` on the application schema.

```bash
psql -X -h 127.0.0.1 -p 5432 -U dizzyland_dev -d dizzyland_dev -W \
  --single-transaction --set=ON_ERROR_STOP=1 \
  --command='SET LOCAL search_path TO public' --file=server/sql/schema.sql
```

For an existing pre-authentication database, stop application writes, verify the target and current run owners, and create a private custom-format backup with `pg_dump --format=custom`. Confirm that it is nonempty and readable with `pg_restore --list`.

For either setup, apply [001_authentication.sql](server/sql/001_authentication.sql) once in the same schema. This file manages its own transaction.

```bash
psql -X -h 127.0.0.1 -p 5432 -U dizzyland_dev -d dizzyland_dev -W \
  --set=ON_ERROR_STOP=1 --command='SET search_path TO public' \
  --file=server/sql/001_authentication.sql
```

The migration adds users, sessions and the dungeon ownership foreign key while preserving existing run rows and indexes. It rolls back if a run has an unknown owner. Existing test-player saves stay with a locked legacy account. Verify the tables, ownership and row counts from a new connection before restarting the app.

### Start the Express API

After installing the dependencies and applying the schema and authentication migration, make sure PostgreSQL is running and `server/.env` is configured. With NVM loaded, run these commands from the repository root.

```bash
nvm use
cd server
npm run dev
```

The command compiles TypeScript, loads `server/.env` and listens at `http://127.0.0.1:3000`. Press Ctrl+C to stop the server.

### REST API

Every POST uses JSON and the configured `Origin`. Login returns a session cookie and CSRF token. Send the cookie for protected requests and include `X-CSRF-Token` on authenticated logout and dungeon writes.

| Method and path | Request and success response |
| --- | --- |
| `POST /api/auth/register` | Send `username` and `password`. Returns `201`. |
| `POST /api/auth/login` | Send `username` and `password`. Returns `200` with `user` and `csrfToken`. |
| `GET /api/auth/me` | Returns `200` with the signed-in user and token, or `{"user":null}`. |
| `POST /api/auth/logout` | Send an empty JSON object. Returns `204`. |
| `GET /api/guide/armour?item=helmet` | Public. Accepts `helmet` or `shield`. Returns `200` with `record` containing `id`, `title`, `institution`, `year`, `url` and `rights`, or `{"record":null}` for a valid empty result. |
| `GET /api/profile` | Returns `200` with `gamesPlayed`, `victories`, `defeats`, `winPercentage`, `hasActiveRun`, `recentEncounters` for the current page, and `history` pagination metadata. |
| `POST /api/dungeon/runs` | Send a UUID as `startId`. Returns `201` for a new run or `200` on retry. |
| `GET /api/dungeon/runs/active` | Returns `200` with the account's active run or `{"run":null}`. |
| `GET /api/dungeon/runs/{runId}` | Returns `200` with the account's exact active or finished run. |
| `POST /api/dungeon/runs/{runId}/turns` | Send `expectedTurn` and a direction. Returns `200` with the saved run and ordered events. |

The profile API uses the signed-in account UUID to read its saved runs. Its responses use `Cache-Control: no-store`. `winPercentage` is `null` when the account has zero completed runs. Each `recentEncounters` entry contains `outcome`, `completedTurns`, and `finishedAt` as an ISO timestamp.

The optional profile query parameters default to `page=1&outcome=all&sort=newest`. `page` is a positive integer. `outcome` accepts `all`, `victory` or `defeat`. `sort` accepts `newest`, `oldest`, `shortest` or `longest`. Invalid parameters return `400`. Ties use finish time and run ID as needed. `history` contains the filtered `total`, current `page`, `totalPages` and `pageSize`. Requests beyond the last page return the last available page. For an empty result, `page` is 1 and `totalPages` is 0.

The guide endpoint sends a fixed record ID to the Europeana Search API and validates the returned record. Invalid item choices return `400`. A missing key returns `503`, an upstream failure returns `502`, and a timeout returns `504`. The browser receives the public record fields and sanitized errors.

The profile and dungeon APIs return `401` without a valid session. The dungeon API returns `404` for an unavailable run ID, including a run owned by another account. Error bodies use `error.code`. After a lost turn reply or `STALE_TURN`, read the exact run before deciding on another action.

### Check, build, and test

Run these commands from `server/`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks server sources and tests without generating JavaScript. |
| `npm run build` | Compiles the server and tests under `server/build/`. |
| `npm run build:engine` | Compiles engine sources and tests to JavaScript and source maps under `server/build/`. |
| `npm run test:engine` | Compiles to a fresh directory under `server/build/`, runs the compiled tests with Node.js, and removes that run's output on exit. |
| `npm run test:http` | Tests the Express API with native fetch, a temporary loopback listener and controlled service responses. |
| `npm test` | Runs the engine regression and HTTP suites without PostgreSQL. |
| `npm run test:integration` | Runs authentication, profile and persistence checks in disposable PostgreSQL schemas with the explicit opt-in below. |

Git ignores installed dependencies in `node_modules/` and generated output in `build/`. The manifest, lockfile, and source files provide the inputs needed to recreate them.

The [engine tests](server/tests/engine/) cover map layout, movement, combat, and turn outcomes. They also verify deterministic spawn and damage selection, replay, and in-memory restoration. [`toolchain.test.ts`](server/tests/engine/toolchain.test.ts) uses [`double.ts`](server/tests/engine/double.ts) as a small compilation and testing check. [`test-engine.sh`](server/scripts/test-engine.sh) keeps each test run separate from earlier build output and fails if it discovers no compiled test files.

The [authentication](server/tests/integration/authentication.test.ts) and [persistence](server/tests/integration/saveResume.test.ts) integration tests require a disposable PostgreSQL instance at `127.0.0.1:55432`. Use a database and restricted login named `dizzyland_test`. The role needs permission to create schemas in that database. Use a separate private, temporary environment file containing the five `PG` connection settings listed above, with the disposable target and its test password. The suite creates and removes isolated schemas without a `public` fallback.

```bash
DIZZYLAND_INTEGRATION_TEST=1 DIZZYLAND_TEST_ENV_FILE=/path/to/temporary-test.env npm run test:integration
```

## Client development setup

The client uses the same Bash and NVM workflow as the server. With NVM loaded, run `nvm use` from the repository root to select Node.js `v26.15.1` through [`.nvmrc`](.nvmrc). Check `node --version` and `npm --version` in each terminal before running package commands. The approved npm version is `11.21.3`.

### Install client dependencies

The client has its own [manifest](client/package.json) and committed [lockfile](client/package-lock.json). From the repository root, enter `client/` and install its dependencies.

```bash
cd client
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
```

### Play in the browser

Install both packages, configure the local database and apply the schema and authentication migration using the [server development setup](#server-development-setup). From the repository root, start the API and client in separate terminals with NVM loaded.

Run the API on `127.0.0.1:3000`.

```bash
nvm use
npm --prefix server run dev
```

Run the React client.

```bash
nvm use
npm --prefix client run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open the [DizzyLand homepage](http://127.0.0.1:5173/) and choose **Play Dungeon**. Create an account and sign in when prompted. Vite forwards `/api` to Express in development and preview.

### Search metadata and crawler files

The client uses `PUBLIC_SITE_URL` for canonical links, Open Graph URLs and the sitemap. It defaults to `http://127.0.0.1:5173` in development and production builds. To change it, set `PUBLIC_SITE_URL` in the shell or in an ignored `client/.env.local` file before starting Vite or building. Use the complete HTTP(S) origin with an optional trailing slash. Preview serves the URLs embedded at build time.

Vite generates an HTML file for each of the six routes with its own title, description and indexing directive. All six share a React bundle. React updates the metadata during navigation, including Back and Forward. Home and Guide have canonical links and Open Graph previews that use the existing Home artwork. The sign-in, registration, Play and Profile pages use `noindex`.

The build emits `robots.txt` and `sitemap.xml`. The sitemap lists Home and Guide, and `robots.txt` lets crawlers read the page-level directives.

For future hosting, serve `index.html` at `/` and map the other clean routes to their matching HTML files in the build output, such as `/guide` to `guide.html`. Serve `/robots.txt` and `/sitemap.xml` as files and forward `/api` to Express.

### Controls and saved progress

- Select **Start** when there is no active run, or **Continue** to open the existing save.
- Click or tap a direction button, or use the arrow keys while the direction pad or one of its buttons has focus. Tab moves between controls. Move into the Zombie's tile to attack. A wall or the board edge leaves the completed turn count unchanged.
- While a move is pending, the board and health show the last confirmed state. The server saves an accepted turn before the client updates the board, health and latest exchange.
- Victory and defeat show the final board and health. An **×** marks the fallen fighter's tile. Select **Start new run** to play again.

The browser keeps account-scoped recovery hints in the current tab. **Continue** finds the account's active save. When a session expires, the board is hidden and the tab retains only the prior account's run ID for recovery. Signing back in as that player reads the exact committed turn, including a finished result. Interrupted moves require a deliberate action after recovery.

### Current limitations

- The playable dungeon has one map, one Warrior and one Zombie. Each account can have one active save. Reload restores the board, health and turn. The latest exchange is available in the live turn response.
- Battle history is read-only. The Play recovery flow needs a retained run ID to restore a finished board.
- The Handbook links to two text-only museum records. Museum photographs are deferred. Live reference details require a configured key and a reachable Europeana service.
- Accounts use username and password. Profile editing, email registration, password changes and recovery, avatars, achievements and leaderboards are deferred.
- Rate-limit counters are in memory on a single server and reset when it restarts. The documented setup is for local development.

### Check, build, and preview

React renders the page, TypeScript checks the code, Vite serves and bundles it, and Sass compiles SCSS to CSS. Run these commands from `client/`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks the client with strict TypeScript settings and emits no files. |
| `npm run build` | Runs type checking first, then generates HTML, JavaScript, and CSS in the ignored `client/dist/` directory. |
| `npm run preview -- --host 127.0.0.1 --port 5173 --strictPort` | Serves an existing production build at the configured development origin. Build first and stop the Vite development server before starting preview. |

Preview uses the same API and database as development. Press Ctrl+C in the terminal running either server to stop it.

#### Web Programming stylesheet evidence

The parameterized `outline-ring` Sass mixin emits outline declarations for keyboard focus and the dungeon stage. Compiled CSS retained all four selectors’ existing widths, colours and offsets.

Vite uses PostCSS for asset URL rewriting and Lightning CSS for production minification and vendor prefixing. In a controlled build comparison, disabling `build.cssMinify` left `mask-image: linear-gradient(#000 84%, transparent)`. The default build also emitted `-webkit-mask-image: linear-gradient(#000 84%,#0000)` and minified the unprefixed value.

## Final evaluation

Lighthouse 13.9.1 measured the local production preview in Chrome 159 on 29 December 2026. Each result came from a fresh browser profile with a cold cache, the first-visit banner visible, simulated Slow 4G and 4× CPU slowdown. The preview used mock session and Guide responses.

| Viewport | Home performance / LCP | Guide performance / LCP |
| --- | --- | --- |
| Desktop 1440 × 900 | 86 / 2.53 s | 99 / 0.76 s |
| Tablet 768 × 1024 | 97 / 2.55 s | 100 / 0.76 s |
| Mobile 390 × 844 | 99 / 2.24 s | 100 / 0.76 s |

Accessibility, Best Practices and SEO scored 100 in all six runs, with CLS of 0.000. Focused Chrome checks covered keyboard navigation, visible focus, registration errors, sampled contrast and reduced motion. All six routes fit without horizontal overflow at the three viewport sizes and at 200% desktop browser zoom. Play and Profile layout checks used mock authenticated states.

These are local lab results from one run per case. Desktop and tablet Home LCP were slightly above 2.50 s. Field performance, screen-reader use and public crawler access were outside the evaluation. The project is set up for local use, and public hosting is deferred.

## Verify the checkout

Run these commands from the repository root with Git installed.

```sh
git status --short --branch
git log -1 --oneline
git ls-files
git fsck --full
```
