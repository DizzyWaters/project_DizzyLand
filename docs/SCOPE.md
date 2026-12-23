# Project scope | Fantasy gaming platform

**Scope v0.3 · 22 December 2026 · First-milestone randomness amendment to approved v0.2**

A player can learn the controls, sign in, explore a four-floor dungeon and resume a saved run later. The university submission includes one original game. The first milestone tests whether a single turn survives a reload before we add more content.

The student moved random Zombie placement into the first milestone and added variable damage for both fighters. Each new run receives a random seed. The map stays fixed. Loot placement and completed game history still follow the skeleton. All application checks are pending.

## 1. Agreed direction

- Build the browser interface with React, TypeScript and SCSS (Sass). Use Node.js with Express for the backend and PostgreSQL for persistent data.
- Support accounts, login sessions, saved progress, player statistics, external API integration and a responsive interface.
- Build a grimdark, turn-based dungeon crawler with free grid movement. Include a main menu, animations, four floors and a final boss on floor four.
- Include Warrior, Rogue and Mage, the enemies Zombie, Skeleton and Kobold, and equipment slots for weapon, armor and headgear.
- Give each player a personal history of completed runs. Keep it separate from the active save.
- Use four predefined maps. Randomize ordinary enemy and loot positions for each new run while keeping the walls, entrances, exits and final boss encounter fixed.
- Start with the Warrior. Revisit Rogue and Mage combat only after the skeleton works. Reaction timing and spell puzzles remain ideas for review.

## 2. First playable milestone

**The test is simple.** Move a Warrior, fight a Zombie, close the page, reopen it and continue from the same turn.

Use one small fixed map, a single Warrior, one Zombie and a local test player. Start with simple direct attacks. The backend supplies reproducible damage rolls to a pure turn engine. Use the actual React interface, Express API and PostgreSQL save path. A test player is for local development only. Account access controls follow before any public use.

| Check | What the reviewer should see |
| --- | --- |
| Start | Create one seed per new run, choose a valid starting tile for the Zombie and save the initial state at turn zero. Show the Warrior, Zombie, walls, health and turn count. Two new runs may pick the same tile. |
| Move | Moving to an empty neighboring tile advances one turn. Trying a wall or the edge leaves positions, turn count and future rolls unchanged. |
| Fight | Moving into the Zombie’s tile attacks it. Resolve the Warrior’s damage first. Only a surviving Zombie responds, at most once. Apply damage only for an attack that occurs. Health stops at zero. |
| Save | Keep the seed with the run. Confirm a turn only after saving succeeds. Show a failed save. Repeating the same request for the same turn must never apply a second hit. |
| Resume | After both fighters take damage, reload and compare the saved seed, turn, positions and health. Restore the current Zombie position without rerolling its spawn. Reload must cause no action. The next identical action must match an uninterrupted run. |
| Finish | The player can defeat the Zombie or die. A finished fight accepts no more moves. A new run starts cleanly. |

**Approved in Task 3** — The fixed 5 × 3 training map starts the Warrior at (0, 1) with 12 HP. The Zombie starts with 10 HP at (3, 1), (4, 0) or (4, 2). Both fighters deal 3–5 damage per attack. The saved seed makes the same turn reproducible for testing and resume.

**Suggested evidence** — Controlled examples for each spawn, minimum and maximum damage, a killing blow, a lost response and a reload. A short recording or paired screenshots of the state before and after reload, the corresponding database record, and test results for legal moves, blocked moves, combat and restoration. Record the commands and actual outcomes when the tests run.

## 3. Release scope after the skeleton

| Stage | Player experience | Completion check |
| --- | --- | --- |
| Account and saved run | Register, log in, select New Game or Continue, and log out. Allow one active run per account. Confirm before replacing it. | An expired login blocks access. The owner signs in again and resumes at the last confirmed turn. A second account cannot read or change that save. |
| Complete dungeon | Choose a class, encounter the three enemy types, equip items and descend to floor four. Show movement and combat feedback. | Demonstrate a winning run with each class. A defeat or boss victory ends the run. Resuming restores the floor, equipment and remaining enemies. |
| Enemy and loot placement | Extend the first milestone’s Zombie placement to ordinary enemies and loot on four predefined maps. | Use two controlled placement examples on one map. Check that locations are reachable, distinct and clear of walls, the player, stairs and the boss. Resume a save after a pickup and a kill. The remaining enemies and loot stay in place, and the defeated enemy and collected item stay gone. |
| Completed game history | Open a private list of past victories and defeats. Each entry could show the class, result, deepest floor and finish time. | Finish a run, refresh and start another. The old result appears exactly once and cannot be resumed. A second account cannot see it. An unfinished run never counts as a victory or defeat. |
| Player statistics | Show completed runs, victories and deepest floor reached on the main menu. | Check the totals against completed game history. Refreshing the results page leaves the totals unchanged. |
| Public site and guide | Provide a public introduction, controls and equipment guide. Show related information from one external API. | A visitor can use the guide without signing in. Loading, success, empty and error states are understandable. A provider outage leaves gameplay available. |
| Evaluation and submission | Complete the accessibility, device, SEO, security and performance checks. Prepare both sets of evidence. | All applicable checks have recorded results or documented gaps. The submitted project can be started using its instructions. |

Design for keyboard and touch from the first map. Apply accessibility and responsive layout checks throughout development. The final evaluation collects the results.

### Release limits

Keep the main menu as the player dashboard. Keep personal statistics, completed game history and one public guide. Leave additional games, a catalog, a shared game engine for future titles, multiplayer, public leaderboards, crafting, trading and multiple save slots outside this release. The map layouts stay fixed. Ordinary enemy locations, attack damage and later loot positions may vary. Procedural map generation remains outside this release.

## 4. Evidence for each course

### Web Programming

Demonstrate six distinct dynamic elements so the five-element requirement can be shown without counting decorative animations.

| Dynamic element | Demonstration |
| --- | --- |
| Registration form | Enter invalid data, correct it and submit successfully. |
| Dungeon map | Move the player and observe the enemy response. |
| Combat display | Show health changes and the result of an attack. |
| Equipment panel | Equip an item and show the updated slot. |
| Continue control | Compare a new account with one that has a saved run. |
| External guide content | Retrieve a record and demonstrate loading and recovery from an error. |

Trace one request from React through a REST endpoint in Express to PostgreSQL and back. Demonstrate SCSS variables and mixins, Sass preprocessing and a CSS postprocessing step. PostCSS with Autoprefixer is a candidate. The original brief treats REST as a complexity advantage and NoSQL as an optional bonus. The approved database is PostgreSQL.

Submit the implementation report in the classic TSI template as a PDF, present a PPT or PDF during the lecture and provide a project ZIP or GitHub link.

### UI/UX and Web Application Development

Use the separate 23-item assessment checklist (`TSI_UI_UX_Checklist.md` in the project notes) for the supplied Section 2 and MO4. Keep evidence for this course separate.

- **Frontend, backend and data** — Trace a user action across the API boundary and show that the database stores and restores the correct player’s progress.
- **Sessions and security** — Demonstrate registration, login, logout, session storage, expiration and protected routes. Show password hashing with bcrypt or Argon2, input validation, a cookie consent banner and editable preferences. Document the safeguards without revealing credentials.
- **External API** — Make public API requests on the server. Store any provider key in server environment variables. Demonstrate loading and error feedback. Europeana is a candidate for historical equipment records. The provider is still open.
- **Responsive and accessible interaction** — Check phone, tablet and desktop layouts, form feedback, focus order, contrast, keyboard navigation, meaningful labels and appropriate ARIA. Record findings against WCAG guidance.
- **SEO and rendering** — Verify page titles, meta descriptions, semantic headings, image alternatives, readable URLs, breadcrumbs, Open Graph tags, `sitemap.xml` and `robots.txt`. Use browser tools to measure SEO and performance at three screen sizes. Describe test sessions, conditions, findings and limitations.

### Shared demonstration, separate evidence

After a login expires, sign in again and select Continue. For Web Programming, show how the application recovered the saved state. For UI/UX, show how the player discovered that the session had expired, returned to the game and used the controls on a phone.

## 5. Scope decisions

**22 December 2026 · Change from v0.2** — Random Zombie placement, variable attack damage and a saved run seed now belong to the first milestone. Random loot placement and completed game history stay in the later release plan. Weapon-specific damage ranges can be revisited alongside equipment. Rarity, critical hits, dodging, variable enemy attributes and random encounters remain open ideas.

**Agreed scope limits**

1. Use one map, one Warrior, one Zombie and a working PostgreSQL save for the first milestone.
2. Keep one active run per account, personal statistics and a public guide. Leave the public leaderboard for later.
3. Revisit Rogue and Mage combat after the Warrior skeleton works.

The student approved the turn lifecycle in Architecture Task 3. Task 4 covers database design and game persistence. The platform and future games will share one PostgreSQL database. Implementation requires a separate decision. Future additions should identify which milestone they affect. University permission to submit one codebase for both assessments remains unconfirmed. Keep the two submissions distinct and record any additional lecturer instructions when received.

The separate project notes are kept in `Web_Programming_Project_Context.md`.
