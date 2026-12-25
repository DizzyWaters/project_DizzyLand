# Project progress

**Task 9 · Development environment in progress**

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
| 8 · Repository initialization | Accepted | The student completed the final review and accepted Task 8. |
| 9 · Development environment | In progress | The student accepted the environment inspection, toolchain selection, and server setup. Client and PostgreSQL setup remain pending. |

### Accepted development environment milestones

| Task | Outcome |
| --- | --- |
| 9.1 · Environment inspection | Reviewed the local environment and repository baseline without changes. |
| 9.2 · Toolchain and dependency selection | Approved the runtime, package management, TypeScript, and testing approach. Frontend selections are for a later stage. |
| 9.3.1 · NVM maintenance and runtime setup | Updated NVM from 0.40.1 to 0.42.0 and verified Node.js 26.15.1 and npm 11.21.3 through the project runtime setting. |
| 9.3.2 · Server package initialization | Installed two direct development dependencies, TypeScript 7.1.2 and `@types/node` 26.6.12, and generated the server lockfile. The server has zero direct runtime dependencies. |
| 9.3.3 · TypeScript configuration and build scripts | Added strict ES2023 and NodeNext configurations for server type checking and engine compilation. |
| 9.3.4 · Compilation and testing verification | Verified JavaScript and source map generation, the named toolchain test, controlled failures, and cleanup. |
| 9.3.5 · Consolidated server environment review | The read-only review passed with minor, non-blocking findings. All eight approved setup files matched their reference Git blob hashes. |

The server development environment is established. Express installation is deferred until HTTP development. Client selections and the approved PostgreSQL direction are for future work. Neither environment has been set up.

## Verification record

### Local setup · 23 December 2026

| Check | Observed result |
| --- | --- |
| Compare the directory tree with the approved layout | All 15 project directories present. Eight empty folders retained with `.gitkeep`. |
| Inspect `git ls-files` and `git diff --cached --check` | 14 intended paths staged. No whitespace errors. |
| Resolve local Markdown links | All 18 links resolve within the project. |
| Exercise `git check-ignore --no-index` | All 16 local or generated paths ignored. All 10 source and configuration examples remained trackable. |
| Compare the documentation with the project notes | The approved architecture matches. The scope preserves v0.3 with two references to separate course notes rendered as plain text. |

### Accepted repository work

| Task | Verified result |
| --- | --- |
| 8.1 · Independent repository review | The initial structure and documentation matched the approved scope and architecture. Git integrity checks passed. The review found no blocking structural discrepancies. |
| 8.2 · Local repository verification | The clean checkout on `main` had the approved initial commit and 14 tracked files. Git integrity checks passed. The author and committer identities matched the approved Git identity. |
| 8.3 · GitHub connection | Created the private repository [DizzyWaters/project_DizzyLand](https://github.com/DizzyWaters/project_DizzyLand), configured `origin` over SSH and published the initial commit. Local `main` tracks `origin/main`. |
| 8.4 · Development instructions | The student reviewed and accepted the revised [AGENTS.md](../AGENTS.md). All 12 objectives were covered, including planning and implementation permissions, dependency approval, deferred decisions, teaching and verification duties, Git authorization and protection of student work. |

During Task 8.3, local `HEAD`, `origin/main` and GitHub’s `main` all pointed to the initial commit `77bbfde89024e5d37561f4fab90fdd3f1d87f5a9`.

### Task 8.5 · Local inspection · 24 December 2026

Before the Task 8.5 update, `HEAD` still matched the initial commit. All 14 files remained tracked. Only `AGENTS.md` had changed, its hash matched the accepted version and nothing was staged.

The documentation commit `1fe3616632de6d9a47eb9e52f9ec996daa87a003` was verified on `origin/main` before the student accepted the final Task 8 review.

### Server development environment

- NVM selected the approved Node.js and npm versions. Strict TypeScript checking passed without emitting files. Standalone compilation produced two JavaScript files and their two source maps.
- The named toolchain test `doubles a negative number` passed. The final `npm test` reported one pass, zero failures, zero skips, and zero TODOs.
- An intentional `TS2322` type error prevented invalid output and test execution. An intentionally incorrect assertion failed with a source-mapped TypeScript location. Renaming the test source prevented its obsolete compiled output from running.
- Both fixtures were restored byte-for-byte, temporary output was removed, and ordinary build artifacts were preserved. The final read-only review matched all eight setup files against their approved hashes.

### Remaining verification and setup

The test helper was verified on Ubuntu Linux x64 with Bash and GNU tools. Clean-install reproduction remains pending for Task 9.6. Runtime verification of the helper's symbolic-link rejection branch remains pending. Game-engine implementation and tests, client setup, and PostgreSQL readiness are still ahead.

## Decisions to revisit

| Stage | Open details |
| --- | --- |
| Engine planning | Confirm the training-map wall layout for movement tests. |
| Persistence | Decide seed generation, roll derivation, map and save compatibility, database schema, storage representation, transactions, concurrency control and duplicate-start protection. |
| Browser recovery | Confirm how to retain a run ID and pending request through reload, including the fallback when browser storage is unavailable. |
| After the skeleton | Review active-run replacement, authentication, sessions, password hashing, later floor mechanics, Rogue and Mage combat, the external API provider and the CSS postprocessor. |

## University assessments

Keep evidence for **Web Programming** separate from evidence for **UI/UX and Web Application Development**. University permission to use one codebase for both assessments remains unconfirmed.

## Next checkpoint

1. Review and accept the server environment documentation changes.
2. Prepare and review the Git commit contents.
3. Obtain separate approval to commit and publish the changes.
4. Verify the resulting repository state after the authorized Git operations.
5. Obtain approval before starting Task 9.4.
