# Fantasy Gaming Platform

The first game is a turn-based dungeon crawler. Its first milestone is a short fight that survives a browser restart. Move the Warrior, attack a Zombie, close the page and return to the same turn with both fighters in the same condition.

**Current stage — repository setup.** The project contains the approved design, working agreements and directory structure. Application code, package manifests, database setup and runnable tests follow in later tasks.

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

Empty folders contain a small `.gitkeep` file so that they survive a clone. Remove it when the first real file is added to that folder.

## Verify the checkout

Run these commands from the repository root with Git installed.

```sh
git status --short --branch
git log -1 --oneline
git ls-files
git fsck --full
```

In the initial checkout, expect the branch `main`, one setup commit and a clean working tree. These commands check the repository. Development and test commands will be documented after the tooling has been configured and verified.
