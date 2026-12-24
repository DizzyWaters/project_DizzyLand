# Project progress

**24 December 2026 · Task 8 · Repository initialization in progress**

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
| 8 · Repository initialization | In progress | The student accepted Tasks 8.1–8.5. Final Task 8 review is pending. |
| 9 · Development environment | Pending | Review the setup plan before configuring dependencies |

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

Before this update, `HEAD` still matched the initial commit. All 14 files remained tracked. Only `AGENTS.md` had changed, its hash matched the accepted version and nothing was staged.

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

1. Verify the documentation commit on `origin/main`.
2. Complete the final Task 8 review and obtain student approval before starting Task 9.

Package installation, application implementation, database setup and application testing remain pending. No application, database or browser test suite exists yet.
