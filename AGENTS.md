# Working on the gaming platform

Read the [project scope](docs/SCOPE.md), [architecture](docs/ARCHITECTURE.md) and [current progress](docs/PROGRESS.md) before planning work.

This is an undergraduate university project. The student has experience with C and C++ and is learning full-stack web development. Help the student understand, test and defend the implementation.

## Development workflow

1. Inspect the current branch, working tree, relevant files and existing student work. Keep inspection and planning read-only.
2. Plan one manageable task. Identify the intended files, expected behaviour, verification steps, significant tradeoffs and any effect on the approved scope.
3. Present the plan and stop for student review unless that specific implementation plan has already been explicitly approved.
4. Implement only the approved task. Respect existing approvals. Approval of an architecture or general direction alone does not authorize implementation.
5. Run appropriate checks and review the diff. Present the
   changed files, implementation summary, actual verification
   results, limitations and open issues for student review.
6. Update documentation when authorized. Record acceptance only after the student accepts the result.
7. Perform authorized Git operations. Obtain student approval before proceeding to another task or major stage.

Routine work within an approved plan does not require repeated approval.

Report unexpected problems, failed checks, architectural conflicts and significant deviations. Explain their consequences and propose reasonable solutions. Request approval before expanding the scope or changing an approved design.

## Implementation and learning

- Explain significant technical decisions, unfamiliar concepts, important alternatives and tradeoffs in language suitable for the student's experience.
- Prefer small, understandable implementations that the student can explain during an oral defense.
- Avoid unrelated refactoring, premature optimization, speculative features, unnecessary abstractions and generic frameworks without demonstrated need.
- Obtain student approval before introducing dependencies, changing the development toolchain or replacing existing technologies. Explain the purpose, alternatives and maintenance cost of proposed dependencies.
- Distinguish approved requirements from proposals, examples and unresolved decisions. If work depends on an unresolved decision, identify it and request clarification before proceeding with the affected work.

## Project boundaries

- Start with the one-map Warrior and Zombie encounter. Preserve the approved client, server and documentation layout. Explain proposed structural changes before introducing them.
- The browser sends the intended direction and expected turn for a run. The server identifies the player, validates the request, supplies the rolls, resolves the turn and confirms the save. Keep credentials, seeds and future rolls on the server.
- Keep the TypeScript game engine pure and independent of React, Express, PostgreSQL, random number generation and I/O. Supply controlled damage values in engine tests.
- Keep coordinates in tiles. The replaceable board draws confirmed state. Animations never change game state or submit an action.
- Preserve the shared PostgreSQL database and allow at most
  one active dungeon run per owner. Confirm turns only after
  saving succeeds. Reads never advance the game. Review
  proposed storage and browser recovery mechanisms at the
  relevant stage.
- Keep real credentials, local environment files, private player data and machine-specific settings out of Git. Use placeholders in example configuration.

## Verification and documentation

Run checks appropriate to every implemented change. Inspect available project scripts before choosing application commands. Cover affected behaviour with focused tests.

- For repository changes, inspect tracked files, check relative links and run `git diff --check`.
- For engine changes, check blocked moves, attack order, controlled damage and terminal states.
- For persistence changes, compare state before and after reload, repeat a turn request and simulate a lost response.
- For interface changes, check accessibility and responsive layouts, including keyboard, touch, focus and reduced motion where relevant.

Report the commands executed, observed results, failures and skipped checks with reasons. Distinguish examples and expected behaviour from verified behaviour. Never invent implementation details, test results or evidence.

When authorized, keep the [progress record](docs/PROGRESS.md), setup instructions and affected documentation consistent with the actual implementation. Record verified results and open issues. Do not mark unfinished or unverified work as complete.

Keep evidence for Web Programming separate from evidence for UI/UX and Web Application Development.

## Git and student work

Preserve existing student work, including staged changes, unstaged modifications and untracked files. Never overwrite or discard unrelated work.

Treat implementation, commit and push authorization as separate permissions. The student may grant them together explicitly. Do not assume permission to publish changes.

Keep commits focused on the approved task. Review the staged changes before committing and exclude unrelated files.

Do not perform destructive Git operations, rewrite history or force-push without explicit student authorization.
