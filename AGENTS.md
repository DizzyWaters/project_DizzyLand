# Working on the gaming platform

Read [the scope](docs/SCOPE.md), [the architecture](docs/ARCHITECTURE.md) and [the current checkpoint](docs/PROGRESS.md) before planning work. The student needs to understand, test and defend the project.

## Change workflow

1. Inspect the current branch, working tree and relevant files. Preserve unrelated work.
2. Plan one manageable change. List the intended files, behaviour and checks. Explain meaningful tradeoffs and any effect on the approved scope.
3. Present the plan for review. Implement the approved work only. Respect approvals already given, and ask before starting another major stage or changing a design decision.
4. Run checks appropriate to the change. Review the diff and report the commands, actual outcomes and any skipped checks with reasons.
5. Update [the progress record](docs/PROGRESS.md) with verified results and open issues. Keep setup instructions accurate as tooling changes.
6. Hand the result back for review. Keep commits focused and separate from unrelated changes. Publish changes only when authorized.

## Design boundaries

- Start with the one-map Warrior and Zombie encounter. Preserve the approved client, server and documentation layout. Explain the need for any new dependency or structural change before introducing it.
- The browser sends the intended direction and expected turn for a run. The server identifies the player, supplies the rolls, resolves the turn and confirms the save. Keep credentials, seeds and future rolls on the server.
- Keep the engine pure and independent of React, Express, PostgreSQL and random number generation. Supply controlled damage values in engine tests.
- Keep coordinates in tiles. The replaceable board draws confirmed state. Animations never change game state or submit an action.
- Preserve the shared PostgreSQL design and the one-active-run rule. The storage and browser recovery mechanisms marked as proposals in the architecture still need review at the relevant stage.
- Keep real credentials, local environment files, private player data and machine-specific settings out of Git. Use placeholders in example configuration.

## Verification

For repository changes, check the tracked files, relative links and `git diff --check`. For application changes, inspect the available scripts before choosing commands. Cover the affected behaviour with focused tests.

Check blocked moves, attack order and terminal states when the engine changes. For persistence, compare the state before and after reload, repeat a turn request and simulate a lost response. For interface changes, include keyboard, touch and reduced motion where relevant.

Distinguish examples and expected outcomes from observed test results. Keep evidence for the two university assessments separate.
