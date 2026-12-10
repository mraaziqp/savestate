# SaveState Gaming: progress

Live record for the programme in [SAVESTATE_GAMING_ENGINE.md](SAVESTATE_GAMING_ENGINE.md).
Branch `launch/simplify`, nothing pushed or deployed. Evidence in
[GAMING_TEST_RESULTS.md](GAMING_TEST_RESULTS.md).

## Current phase

Phase 1 (audit and architecture) done; Phase 2 work started with the
Compatibility Service, since the engine runtime itself already exists
(spec phases 2-6, Oct-Nov 2026).

## Done

| Date | Work | State |
| --- | --- | --- |
| 2026-12-09 | Browser player: controller menu on release; Atari 2600 / PC Engine core names; Switch keys and firmware owner-only; classifier fixes (commit 474e13c) | Tested (10 games desktop, 2 phone viewport) |
| 2026-12-10 | Audit: baseline of engine, cores, browser runtime, launcher, apps (SAVESTATE_GAMING_ENGINE.md section 1) | Documented |
| 2026-12-10 | System registry: `web-src/app/systems.js` runtime per device with status and evidence; devices.js and the browser player read it | Tested (registry test, browser regression) |
| 2026-12-10 | Compatibility Service: `GET /api/gaming/systems` (server/gaming.ts), member-only, readiness as yes/no | Tested on the test host (200 member, 401 anonymous) |
| 2026-12-10 | `scripts/test-gaming-registry.mjs`: every copy of the console tables agrees; browser cores published; own builds behind "verified"; no keys to members | 298 checks pass |
| 2026-12-10 | Launch check asks the registry: engine systems need the engine and core, not RetroArch | Tested on the test host (commit c118d51) |
| 2026-12-10 | Licence notices for every core (THIRD_PARTY_CORES.md); non-commercial cores found | Documented; owner decision open |

## Files changed (2026-12-10)

web-src/app/systems.js, web-src/app/devices.js, web-src/app/build.mjs,
server/gaming.ts (new), server/access.ts, server.ts,
scripts/test-gaming-registry.mjs (new), docs/engineering/*.

## Blockers

| Blocker | Needs |
| --- | --- |
| Four cores are non-commercial (snes9x, genesis_plus_gx, picodrive, fbneo; likely mame2003_plus) | Owner decision (THIRD_PARTY_CORES.md) before any paid gaming |
| GPL source offer not published | A source archive per distributed core (step after this) |
| Legal test content | 240p Test Suite has no GitHub release binaries and an unasserted licence on GitHub; each port's licence must be checked, or other homebrew found |
| PS3, Switch, Wii U | No loadable open-source core exists; capture bridge stays |
| iOS / macOS | No Mac or Apple developer account here |
| Real devices | No Android phone on adb, no iPhone, Linux laptop without SSH |
| Linux engine | Spec phase 7.6, not started |

| 2026-12-10 | Gaming > Systems page (Compatibility Centre), desktop and phone viewport | Tested; other four themes not checked |

## Next exact action

1. Owner decision on the non-commercial cores (THIRD_PARTY_CORES.md); then, if B, build bsnes and a GPL Neo Geo core with engine/cores/build-core-windows.sh and run the regression.
2. GPL source archives for each distributed core, linked from the app.
3. Legal fixtures: check the 240p Test Suite port licences; else find permissively licensed homebrew per verified system.
4. Save Manager view over /api/engine/states and /api/savefile (versions, restore, conflicts).
5. Controller profiles: account-saved mappings shared by the browser player and the engine.
