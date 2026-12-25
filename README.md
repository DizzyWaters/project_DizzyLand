# Fantasy Gaming Platform

The first game is a turn-based dungeon crawler. Its first milestone is a short fight that survives a browser restart. Move the Warrior, attack a Zombie, close the page and return to the same turn with both fighters in the same condition.

**Current stage — server development setup verified.** The architecture baseline is approved. The server TypeScript toolchain is in place and has a minimal verification test. Application and game-engine implementation, client setup, and PostgreSQL setup remain pending.

## Start here

| Document | What it covers |
| --- | --- |
| [Project scope](docs/SCOPE.md) | First playable milestone, university release and course requirements |
| [Architecture](docs/ARCHITECTURE.md) | How a move travels through the browser, API, game engine and database |
| [Progress](docs/PROGRESS.md) | Completed work, planned checks and decisions still open |
| [Contributor instructions](AGENTS.md) | How to plan, review and verify a change |

## First playable milestone

1. Start a run on a fixed 5 × 3 map. The Warrior has 12 HP. The Zombie has 10 HP and starts on one of three allowed tiles.
2. Move one tile in a cardinal direction. Moving toward an adjacent Zombie attacks it. A blocked move leaves the turn unchanged.
3. Resolve combat on the server. Save each completed turn before the browser displays the result.
4. Reopen the game after both fighters take damage. Compare their positions, HP and turn number. Repeating a saved request must never deal damage twice.

The first milestone uses a local test player. Accounts, the full dungeon, equipment, private history and a public guide come later.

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

The verified environment is Ubuntu Linux x64 with Bash, GNU coreutils, and GNU find. It uses NVM 0.42.0, Node.js 26.15.1, and npm 11.21.3. The server package installs TypeScript 7.1.2 and `@types/node` 26.6.12 locally as development dependencies.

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

The client and server manage their packages independently. For a clean checkout, the planned reproducible setup uses the server lockfile.

```bash
cd server
npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund
```

Clean-install reproduction with `npm ci` remains pending for Task 9.6. The initial server installation in Task 9.3.2 used the following command from `server/` and generated `package-lock.json`.

```bash
npm install --include=dev --include=optional --ignore-scripts --no-audit --no-fund
```

### Check, build, and test

Run these commands from `server/`.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Checks server sources and tests without generating JavaScript. |
| `npm run build:engine` | Compiles engine sources and tests to JavaScript and source maps under `server/build/`. |
| `npm run test:engine` | Compiles to a fresh directory under `server/build/`, runs the compiled tests with Node.js, and removes that run's output on exit. |
| `npm test` | Delegates to `npm run test:engine`. |

Git ignores installed dependencies in `node_modules/` and generated output in `build/`. The manifest, lockfile, and source files provide the inputs needed to recreate them.

[`double.ts`](server/tests/engine/double.ts) supplies a small pure function. [`toolchain.test.ts`](server/tests/engine/toolchain.test.ts) imports it and checks the result of doubling a negative number. Together they verify the compilation and testing workflow. [`test-engine.sh`](server/scripts/test-engine.sh) keeps each test run separate from earlier build output and fails if it discovers no compiled test files. The two TypeScript fixtures will be replaced by real engine tests in a future approved task.

## Verify the checkout

Run these commands from the repository root with Git installed.

```sh
git status --short --branch
git log -1 --oneline
git ls-files
git fsck --full
```
