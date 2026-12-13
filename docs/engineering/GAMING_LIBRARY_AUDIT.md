# Gaming library audit

Measured 2026-12-13 on the host PC's library with `node scripts/audit-gaming-library.mjs --json out.json`. The script only reads: the games table, the ROM index (`rom-index.json`), the cover cache (`data/art`) and the art-miss list. It changes nothing.

## Summary

| Measure | Figure |
|---|---:|
| Game entries in the database | 13,837 |
| Entries whose file is on the host now | 7,464 |
| Entries whose file is not on the host (Drive, moved, removed) | 6,373 |
| The same file listed twice | 385 |
| Distinct files present | 7,079 |
| Games after grouping versions | **6,182** |
| Games with more than one version | 431 |
| Versions folded into another game's card | 897 |
| Multi-disc games (discs kept together) | 37 |
| Hacks, demos, prototypes and compilations kept as their own games | 107 |
| Games with a real cover | 5,240 |
| Games without a cover (drawn cover shown) | 942 |
| Cover files in the cache | 7,162 |
| Remembered cover misses (not retried for a week) | 2,461 |
| Entries with a description, genre or publisher | **0** |
| Entries with an unknown console | 0 |
| Recorded play sessions | 3 |
| Launch outcomes recorded per game | none |

The app showed 5,631 games before this work: the server removed exact duplicate files and arcade clones, but every regional release, revision and disc was its own card.

## Per console

Browser, Windows and Android are the support levels in the console registry (`web-src/app/systems.js`). They are per console, not per game.

| Console | Files | Games | Versions | Multi-disc | Cover | No cover | Browser | Windows | Android |
|---|---:|---:|---:|---:|---:|---:|---|---|---|
| Game Boy / Color | 1772 | 1518 | 1599 | 0 | 1509 | 9 | verified | verified | experimental |
| Dreamcast | 1067 | 927 | 1016 | 32 | 771 | 156 | unsupported | verified | verified |
| Super NES | 784 | 769 | 781 | 0 | 750 | 19 | verified | experimental | experimental |
| Genesis / Mega Drive | 855 | 758 | 852 | 0 | 654 | 104 | verified | experimental | experimental |
| Atari 2600 / 7800 | 770 | 727 | 765 | 0 | 478 | 249 | verified | verified | experimental |
| Nintendo 64 | 758 | 460 | 498 | 0 | 205 | 255 | verified | verified | experimental |
| PlayStation 2 | 387 | 345 | 357 | 1 | 338 | 7 | unsupported | verified | unsupported |
| Neo Geo | 629 | 286 | 456 | 0 | 206 | 80 | verified | verified | experimental |
| Master System / Game Gear | 168 | 166 | 167 | 0 | 145 | 21 | verified | experimental | experimental |
| GameCube | 139 | 135 | 135 | 4 | 129 | 6 | unsupported | verified | experimental |
| Arcade (MAME) | 51 | 40 | 41 | 0 | 27 | 13 | experimental | experimental | experimental |
| PSP | 45 | 24 | 25 | 0 | 14 | 10 | unsupported | verified | experimental |
| Game Boy Advance | 29 | 18 | 19 | 0 | 13 | 5 | verified | verified | experimental |
| Nintendo Switch | 4 | 4 | 4 | 0 | 0 | 4 | unsupported | partial | unsupported |
| PlayStation 3 | 4 | 3 | 3 | 0 | 0 | 3 | unsupported | partial | unsupported |
| Nintendo 3DS | 2 | 2 | 2 | 0 | 1 | 1 | unsupported | experimental | experimental |

## Root causes found

1. **No game facts at all.** Description, genre, developer, publisher, year and players were empty for all 13,837 entries, so the details window always said "No description available." and nothing could be browsed by genre.
2. **Cover lookups used the stored title, not the file name.** Stored titles carry GoodTools codes ("Dr. Mario 64 (U) [!]") that match nothing in libretro's lists, while the file name carries the exact No-Intro name. Nintendo 64 had 255 games without a cover for this reason.
3. **Loose cover matches were applied on their own.** A word-overlap match (75 % alike) was saved as the cover; the code's own comment said about one in four was wrong.
4. **Covers were looked up again on every view after a miss**, and earlier misses were remembered under the old rules, so better rules never got a retry.
5. **Versions were not grouped.** Regions (USA, Europe, Japan), revisions (Rev 1, v1.1) and discs were separate cards.
6. **No per-game launch outcomes.** A launch that hung showed a spinner without end; nothing recorded what happened.
7. **Two cover badge rules collided.** The "Play together" badge had `top` from one stylesheet and `bottom` from another, so it stretched over the whole cover.
8. **Drop-downs trapped the arrow keys.** A keyboard or controller user arrowing onto a sort or filter changed its value instead of moving on.

## Grouping rules (gamelib.js)

- Same console and same title after removing region, language, revision, version and disc tags: one game.
- Disc 1, 2, 3 of one release: one version with its discs in order.
- The same disc twice: the copy with a cover and play history is kept in view; the other file stays on disk.
- Hacks, translations, prototypes, betas, demos, compilations ("4 in 1"), pirate copies and BIOS files: their own game, never folded into the retail one.
- Different titles stay apart even when they look alike (Final Fantasy VI and VII; Pokémon FireRed and LeafGreen; a game on two consoles).
- The version Play starts first: World, USA, Europe, UK, Australia, Canada, Japan, then the latest revision.
- Grouping is only how the library is shown. No file is moved, renamed or deleted, and no database row changes.

Known limits: a few versions differ only in how the file name lists languages ("EnFrDe" against "En, Fr, De") and show as two versions of one game; arcade sets without tags keep the set's stored title.

## Game facts

Source: the LaunchBox Games Database (`Metadata.zip`, the same source `scripts/build-multiplayer-evidence.mjs` already used). `scripts/build-game-metadata.mjs` matches by console and exact title (alternate names count; no cross-console fallbacks) and writes `server/data/game-metadata.json`: 9,820 of 13,031 distinct titles matched (description 9,750, genre 9,703, year 9,759, cover 8,258, players 9,026). A game without a match shows no facts; nothing is invented. Popularity is not claimed anywhere: the "Featured today" pick and discovery rows are a daily shuffle of games that play on the device.
