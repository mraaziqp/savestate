# Gaming library rebuild: test results

Branch `gaming/redesign`, 2026-12-13. Everything ran against the test host (localhost:3111, its own database and a copy of 10 real games) with a preview build. The live site and the NAS were not touched.

## Automated

| Check | Result |
|---|---|
| `node scripts/test-gamelib.mjs` (35 cases: regions, languages, revisions, discs, GoodTools codes, hacks, betas, demos, compilations, "Title, The", Super Metroid, Final Fantasy VI/VII, Pokémon FireRed/LeafGreen, arcade names) | 35 passed, 0 failed |
| Server bundle, Node 22 target | builds |
| Server bundle, Node 18 target (QNAP) | builds |
| Preview web build twice | second build identical |
| Grouping 6,000 games (desktop) | 70 ms (104 ms before the parse cache) |
| Audit on the real library (read-only) | 3.3 s; figures in GAMING_LIBRARY_AUDIT.md |

## Access rules (curl against the test host)

| Route | Owner | Member | Guest | Signed out |
|---|---|---|---|---|
| GET /api/games/meta | 200 | 200 | 403 | 401 |
| GET /api/games/meta/facts | 200 | 200 | 403 | 401 |
| GET /api/games/art-review | 200 | 403 | 403 | 401 |
| POST /api/games/art-review/:id/reset | – | 403 | – | – |

The facts index is 683 KB (151 KB gzipped), cached by the browser for an hour with an ETag.

## In the browser (headless Chrome, 1280×800 and 390×844)

| Flow | Result |
|---|---|
| Gaming home: "Featured today" with year, genres and "Verified · In the browser" from the registry; Surprise me; Help me pick; Play together row; consoles with per-device labels | works |
| Phone home: buttons wrap two by two, rows scroll sideways | works |
| Help me pick: "Two or more of us" shows only games with 2+ players on file | works |
| Library: one card per game, "2 versions" on Super Turrican (USA + Europe copy) | works |
| Versions picker: opens on the card, focus on the first Play, arrow down to Europe, Enter starts it and the details window opens on Super Turrican | works |
| Details window: "About this game", year 1991, players 1–2 and the description for 2020 Super Baseball (all were empty before) | works |
| Play together badge: sits in the corner (it covered the whole cover before) | fixed |
| Sort, genre and players: buttons with a choice panel; arrow keys move between choices, Enter picks (drop-downs used to change value on arrow keys) | works |
| Filter pills count games, not files (both say 10 with two Turrican files) | works |
| Stuck launch: a launch left in "Starting" shows "This is taking longer than it should" with Keep waiting and Cancel after 60 s (90 s without download progress) | works |
| Browser player loading screen has Cancel | added |
| Owner: Admin > Game library review > Covers (93 without a cover, Look again), Versions and duplicates, Recent launches | works |

## Not covered

- A real controller was not connected; the keyboard arrows drive the same navigation code (boot.js) as the D-pad.
- No game was started on the host's emulators in this pass (the launch path itself is unchanged: Play hands the chosen file to the existing details window).
- Cover accept and reject were tested only for access rules: the test library had no loose matches waiting.
- The NAS (Node 18) was not updated. `server/data/game-metadata.json` must be copied with the server when it is.
