# Project progress

**23 December 2026 · Task 8 · Local repository setup**

The student approved the [architecture](ARCHITECTURE.md) as the design baseline for [scope v0.3](SCOPE.md). The first playable milestone remains a Warrior and a Zombie on one map with a persistent save.

## Decisions and milestones

| Task | Status | Outcome |
| --- | --- | --- |
| 1 · Application architecture | Approved | React client, Express backend and one shared PostgreSQL database |
| 2 · Repository structure | Approved | One repository containing client, server and documentation |
| 3 · Game engine | Approved | Pure turn resolution, seeded variation and controlled tests |
| 4 · Persistence | Agreed in principle | Save behaviour agreed. Storage and concurrency details remain open. |
| 5 · REST API | Approved | Four dungeon routes, guarded turns and recovery by run ID |
| 6 · Frontend | Approved | Replaceable React and CSS Grid board with input and HTTP outside the renderer |
| 7 · Architecture review | Approved | Design baseline accepted on 23 December 2026 |
| 8 · Repository initialization | Local setup ready for review | Repository layout, documentation, contributor workflow and ignore rules |
| 9 · Development environment | Pending | Review the setup plan before configuring dependencies |

## Verification record

The following checks ran on 23 December 2026 during local setup.

| Check | Observed result |
| --- | --- |
| Compare the directory tree with the approved layout | All 15 project directories present. Eight empty folders retained with `.gitkeep`. |
| Inspect `git ls-files` and `git diff --cached --check` | 14 intended paths staged. No whitespace errors. |
| Resolve local Markdown links | All 18 links resolve within the project. |
| Exercise `git check-ignore --no-index` | All 16 local or generated paths ignored. All 10 source and configuration examples remained trackable. |
| Compare the documentation with the project notes | The approved architecture matches. The scope preserves v0.3 with two references to separate course notes rendered as plain text. |

No application, database or browser test suite exists at this stage.

## Decisions to revisit

| Stage | Open details |
| --- | --- |
| Engine planning | Confirm the wall layout used for movement tests. |
| Persistence | Choose seed generation and roll derivation, save compatibility, schema, transaction handling and duplicate-start protection. |
| Browser recovery | Confirm how to retain a run ID and pending request through reload, including the fallback when browser storage is unavailable. |
| After the skeleton | Review active-run replacement, authentication, sessions, class combat, the guide provider and CSS postprocessing. |

## Next checkpoint

Review the initial repository with the student. The next proposed stage is development environment setup. The game, API, database schema and UI are still pending.
