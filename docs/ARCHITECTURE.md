# Fantasy gaming platform architecture

**Approved design baseline · Task 7 · 23 December 2026 · Scope v0.3**

The student approved this architecture for repository setup on 23 December 2026. Task 4 has agreement in principle. The proposals in sections 7 and 8 remain open for later review. Examples show expected behaviour. Application implementation and tests are pending.

## 1. Design and responsibilities

The university release includes one turn-based dungeon crawler. The first milestone asks whether a player can fight a Zombie, close the browser and resume the same fight. See [the scope](SCOPE.md) for the release plan.

**The browser requests a move. The server decides the outcome. React shows the result only after PostgreSQL commits it.** A read never takes a turn.

| Layer | Responsibility |
| --- | --- |
| React, TypeScript and SCSS (Sass) | Collect input, explain pending or failed actions and present the last confirmed state. |
| Node.js, Express and TypeScript | Identify the player, validate requests, load a run, supply rolls and coordinate the save. |
| TypeScript dungeon engine | Calculate a new state and events from explicit inputs. Leave the input state unchanged. |
| One shared PostgreSQL database | Keep the authoritative save, including its final result. Later, support accounts, login sessions and private history. |

## 2. Repository and module boundaries

Use one Git repository. The client and server each have their own `package.json` and `tsconfig.json`. Add files as needed within the approved layout.

| Location | Files and responsibilities |
| --- | --- |
| Root and `docs/` | `README.md`, `AGENTS.md` and `.gitignore` at the root. Keep `SCOPE.md`, `ARCHITECTURE.md` and `PROGRESS.md` in `docs/`. |
| `client/` | `index.html` hosts React. In `src/`, `main.tsx` mounts `App.tsx`, which owns navigation. `styles/main.scss` holds shared styles. |
| `client/src/dungeon/` | `DungeonScreen.tsx` coordinates play, `dungeonApi.ts` handles HTTP, `PlayerStatus.tsx` presents status, `DungeonGrid.tsx` draws the board and `dungeon.scss` styles it. |
| `server/src/` | `main.ts` starts the server. `app.ts` assembles Express. `http/dungeonRoutes.ts` validates request data, obtains the server-selected owner and maps outcomes to HTTP. |
| `server/src/dungeon/` | `runs.ts` coordinates starts, reads and turns. It loads the owner's run, supplies the map and rolls, requests the save and filters the response. |
| `server/src/dungeon/engine/` | `state.ts` defines types, `map.ts` defines tiles and legal spawns, `movement.ts` handles steps and pursuit, `combat.ts` applies hits and `turn.ts` orders the turn. |
| `server/src/db/` | `connection.ts` manages database access. `runStore.ts` owns queries, guarded writes and transactions. `server/sql/schema.sql` defines storage. `server/.env.example` lists configuration names. |
| `server/tests/` | `engine/` groups `movement.test.ts`, `combat.test.ts` and `turn.test.ts`. `integration/saveResume.test.ts` covers persistence and recovery. |

## 3. Frontend and replaceable board

`DungeonScreen` keeps the confirmed run, pending request and feedback. Keyboard and touch share one handler. While waiting, keep the board visible and pause moves. Check the request, run ID and turn before applying a reply. Ignore late responses from earlier requests or runs.

`DungeonGrid` receives read-only dimensions, walls, actor positions in tiles and optional confirmed visual events. React and CSS Grid draw 15 cells. Only the renderer translates tiles into pixels. Animate a confirmed exchange once. A reload, interrupted animation or reduced-motion setting must produce the same final board. Animations cannot send actions or change HP.

Keep controls, focus, turn, health and feedback in HTML outside the board. A Canvas or WebGL component could accept the same inputs. Recheck sizing, interaction and accessibility if the renderer changes. The API, rules and saves stay unchanged.

## 4. REST API

| Method and path | Contract |
| --- | --- |
| `POST /api/dungeon/runs` | Send a fresh `startId` per intentional start. Reusing it returns the same saved run. A different start during an active run conflicts. |
| `GET /api/dungeon/runs/active` | Continue the owner's active run. If none exists, disable Continue. Absence alone says nothing about the previous outcome. |
| `GET /api/dungeon/runs/{runId}` | Read that owner's exact run, including a finished result. A finished run is read-only. |
| `POST /api/dungeon/runs/{runId}/turns` | Send only `expectedTurn` and `direction` (`up`, `down`, `left` or `right`). Return the full visible state and confirmed events. |

Keep the literal `active` path distinct from a run ID. The visible state includes the run ID, map, positions, HP, completed turn and status. Starts and turns save automatically. Victory and defeat use the same turn request.

## 5. Game engine and reproducible turns

The engine is independent of React, Express and PostgreSQL. Given the same map, state, action and rolls, `resolveTurn` returns the same result. It never generates randomness or performs I/O.

Start the Warrior at (0, 1) with 12 HP on the fixed 5 × 3 map. The server generates one random seed per run. Use the seed and a separate spawn label to place a 10 HP Zombie at (3, 1), (4, 0) or (4, 2). Save the seed and initial state at turn 0 before replying.

1. The server checks the owner, run, active status, expected turn and direction. The engine rejects walls and map edges without advancing the turn, triggering an enemy action or consuming a roll.
2. The Warrior steps onto a free tile or attacks the Zombie from the current tile. Each hit deals 3–5 damage. HP stops at zero. A dead Zombie cannot retaliate.
3. A surviving Zombie attacks from one tile away horizontally or vertically. Otherwise it takes one legal step that reduces Manhattan distance, trying horizontal then vertical. It waits if blocked. It cannot move and attack together.
4. The engine sets active, victory or defeat and counts the legal turn once. The server saves positions, HP, turn and status together. A finished run rejects further moves.

After *n* completed turns, the server supplies rolls derived from the seed, *n + 1* and distinct attacker labels. Only actual attacks use their rolls. Keep the derivation fixed for the run. Reload reads saved positions and HP without rerolling or taking an enemy action.

## 6. One run from start to finish

**Worked example.** Player P owns run R. Seed S stays on the server. The example uses a wall at (2, 1) and an origin at the top left. Spawn and damage are controlled inputs. The seed algorithm is still open.

| Saved turn | Player action | Warrior tile, HP | Zombie tile, HP | Result |
| --- | --- | --- | --- | --- |
| 0 | New Game | (0, 1), 12 | (3, 1), 10 | Save P, R, S and both actors. |
| 1 | Up | (0, 0), 12 | (3, 0), 10 | The wall blocks the Zombie's horizontal step. It moves up. |
| 2 | Right | (1, 0), 12 | (2, 0), 10 | The Zombie moves next to the Warrior. |
| 3 | Right | (1, 0), 9 | (2, 0), 6 | The Warrior deals 4. The Zombie deals 3. Both stay put. |
| 3 | Close browser, return, Continue | (1, 0), 9 | (2, 0), 6 | Read R for P. S is unchanged. No write or animation. |
| 4 | Right | (1, 0), 5 | (2, 0), 2 | Both deal 4. |
| 5 | Right | (1, 0), 5 | (2, 0), 0 | The Warrior deals 3. Save victory without retaliation. |

For the first attack, `DungeonScreen` calls `dungeonApi.ts` with run R, `expectedTurn` 2 and direction `right`. The save uses the proposal in section 7.

```mermaid
sequenceDiagram
    participant UI as React
    participant API as Express
    participant R as Run service
    participant E as Engine
    participant DB as PostgreSQL
    UI->>API: Right on R, expect turn 2
    API->>R: Valid input and owner P
    R->>DB: Load R for P via runStore
    DB-->>R: Active at 2, state and seed S
    R->>E: Resolve with rolls 4 and 3
    E-->>R: Proposed turn 3 and two hits
    R->>DB: Save if P, R, active and still at 2
    alt Commit succeeds
        DB-->>R: Turn 3 committed
        R-->>API: Visible state and events
        API-->>UI: Turn 3, HP 9 and 6
        UI->>UI: Update status and animate hits
    else Another tab advanced R
        DB-->>R: No matching row
        R-->>API: Discard candidate
        API-->>UI: Conflict, read R again
    end
```

The separate API example starts with adjacent fighters at turn 1. With the same damage, it reaches 9 and 6 HP at turn 2.

## 7. Database and persistence

**Agreed behaviour.** Allow at most one active dungeon run per owner. Persist turn 0 and every completed turn. Retain the final result under the same run ID. After a restart, recover the latest committed state. Login expiry leaves progress intact.

**Proposal · hybrid PostgreSQL storage.** Link a run in `dungeon_runs` to its owner in `users`. The turn 3 example would occupy one row.

| Part of the row | Example contents |
| --- | --- |
| Ordinary columns | Owner P, run R, original start ID, active, turn 3, seed S and the map/rules reference |
| JSONB snapshot | Warrior at (1, 0) with 9 HP and Zombie at (2, 0) with 6 HP |

Columns support ownership and turn checks. JSONB restores both actors together. Store each fact once. Validate snapshots on load. Preserve unsupported saves and report the incompatibility.

- **Starts.** Keep the combination of owner and `startId` unique, including finished runs. Resolve retries against that pair before reporting a conflict. A [partial unique index](https://www.postgresql.org/docs/current/indexes-partial.html) could restrict each owner to one active run, even during concurrent starts.
- **Turns.** In one [conditional update](https://www.postgresql.org/docs/current/transaction-iso.html), require matching owner, run ID, active status and expected turn. Two requests might both reach the engine at turn 2. Once one commits turn 3, the other cannot match turn 2. Discard its calculation and events. A fresh read gives the committed state without identifying which tab succeeded.
- **Versions.** The turn is sufficient while every change to an active encounter advances it. Reconsider a separate revision if equipment or other changes can occur between turns. Save compatibility is a different question. Preserve the map and roll rules used by older saves.

## 8. Synchronization and recovery

**Approved rules.** After a lost turn reply, read the exact run before accepting more moves. Never apply an old move to a newer turn. Never infer victory or defeat from an empty Continue result.

**Proposal · keep the run ID across reloads.** Save the run ID in [per-tab session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) before enabling movement. Before sending a turn, also retain its expected turn and direction. Keep a pending `startId` until creation is resolved. These are untrusted hints. Store no credentials, seed or board snapshot there.

```mermaid
flowchart TD
    A["Open or reload Play"] --> B{"Known run ID?"}
    B -->|Yes| C["Read exact run"]
    B -->|No| D["Find active run"]
    C --> E{"Saved status?"}
    E -->|Victory or defeat| F["Show final result"]
    E -->|Active| G{"Move still pending at this turn?"}
    G -->|Yes| H["Recheck or retry same move"]
    G -->|No| I["Show saved board"]
    D -->|Found| I
    D -->|None| J["Disable Continue"]
```

If turn 5 commits but the reply is lost, reloading the same tab reads R and shows victory with 5 HP. Keep R through the result screen. Clear pending data on resolution and the reference on leaving the run or signing out. After tab closure or loss of storage, Continue can still find an active save. Without an identifier, a fresh visit cannot discover a finished run until private history is added.

| Situation | Recovery |
| --- | --- |
| Invalid input or blocked movement | Reject malformed input before play. For a wall or edge, return `422 MOVE_BLOCKED`. Explain the problem and allow correction. |
| Duplicate, stale turn or two tabs | On `409 STALE_TURN`, read the exact run. Show the latest state. Never apply the old direction to a newer turn. |
| Confirmed rollback | On `503 SAVE_FAILED`, show the failure and last confirmed board. Allow a deliberate retry against the same turn. |
| Timeout, lost reply or reload mid-action | Pause moves and read the exact run. If it advanced or ended, display it without replay. An unchanged turn can mean the first save is still pending. Offer another check or an explicit retry of the identical request. Never send a move on reload. |
| Recovery read fails | Keep input paused and offer Check again. A connection failure does not establish that the save failed. |
| Lost start reply or conflicting start | Offer to retry an unresolved start with its original ID. On a different start during an active run, offer Continue. Never silently overwrite progress. |
| Missing or inaccessible run | Clear stale display data. Offer sign-in on expiry or return to the menu. Never redirect a pending move to another run. |
| Victory or defeat | Disable movement and retain the result. A new game uses a fresh start ID. Ignore delayed replies for the old run. |

**Release requirement.** Ask before replacing an active save. **Proposed flow.** Recheck the old owner, run ID, status and turn, then close the old run and create its replacement in one transaction. A conflict requires fresh confirmation. Count only victories and defeats in private history and completed-run statistics.

## 9. Security and platform boundaries

Use one server-selected test player only during local development. Before public use, require registration, login, logout and server-enforced session expiry. Keep login sessions separate from saves. [Check ownership on every request](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html), including exact-run reads. A run ID grants no access. Validate inputs and calculate all game outcomes on the server.

The platform owns navigation, accounts and sessions. The public guide will call an external provider through Express, using server environment variables for keys. A provider outage must leave gameplay usable. Keep provider calls outside the turn and save path.

## 10. Planned verification

| Level | Evidence to collect |
| --- | --- |
| Pure engine | All three spawns, map edges, wall, pursuit, both attack orders, 3 and 5 damage, death without retaliation, defeat, immutable input and rejected moves after completion. |
| Server and PostgreSQL | Compare the example before and after restart, including seed and next roll. Race two starts and two turns. Force rollback, lose a committed reply and recover both terminal outcomes. Confirm only one change persists. |
| Browser | Compare keyboard and touch, pending input, reduced motion and focus. Reload during a move and after a lost final response. Check that Continue restores an active run and an old response cannot replace a new board. |
| Release | Verify account isolation, expiry and re-login, private history, statistics, guide failures, forms, password hashing with bcrypt or Argon2, cookie consent and editable preferences. Check accessibility, public SEO and performance on phone, tablet and desktop. |

Keep Web Programming evidence for dynamic elements, Sass preprocessing, CSS postprocessing, REST and persistence separate from UI/UX session observations. University approval for one codebase across both assessments is pending.

## 11. Future expansion and open decisions

Future games can share accounts and the same PostgreSQL database while owning their rules, saves and renderers. If a character or resource becomes shared, give it one authoritative record and update it through the backend. Dungeon HP, positions and seed stay local to the run.

For one game, the four routes, one current snapshot per run and read-only board inputs suffice. Defer live tab updates, a full turn log, a shared types package, a universal engine and any second renderer or WebAssembly work.

| When | Decision still needed |
| --- | --- |
| Before pure engine work | Review the implementation plan and confirm the training map layout. Controlled engine tests can use supplied rolls independently of the storage design. |
| Before implementing persistence | Fix the seed and roll method, map and save compatibility, durable start ID handling and atomic turn protection. |
| During database planning, before writing SQL | Review the sample row and two-tab race. Finalize tables, column types, JSONB shape, constraints, indexes and transaction details. |
| Before browser recovery work | Confirm how to retain the run ID and pending request, including the fallback if browser storage is unavailable. |
| After the skeleton | Confirm replacement flow, sessions and password hashing choice, later floor and class mechanics, guide provider and CSS postprocessor. Rogue and Mage combat remain open. |
