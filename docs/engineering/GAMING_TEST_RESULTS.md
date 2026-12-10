# Gaming test results

Every result here comes from a run that actually happened, on the date
given. Test host = the local copy of SaveState on localhost:3111 (isolated
home folder, real game files from the owner's own library). "Phone viewport"
means headless Chrome at 390x844 with touch emulation, **not** a real phone.
Scripts: `scripts/game-tests/` (browser), `scripts/test-gaming-registry.mjs`
(registry). Engine (Windows app) results are in EMULATOR_COMPATIBILITY.md.

## 2026-12-10: GPL cores and engine 0.6.6 published, streaming test

Published with the owner's approval: bsnes, clownmdemu, smsplus to
releases/cores/windows/x86_64 (the live host serves them as SaveState
builds, checksums match) and SaveState Engine 0.6.6 (frame buffer fix) to
releases/engine.

Streaming test (scratchpad serve-test.mjs): the published engine started in
`serve` mode with the launcher's arguments, a WebSocket client in the page's
place, 4 s of play, Start/A taps, save and load slot 1, quit.

| Core | Game | Pictures in 4 s | Sound packets | Picture changes after input | Save / load | Quit |
| --- | --- | --- | --- | --- | --- | --- |
| bsnes | Super Turrican | 241 (256x224) | 240 | 81 | yes / yes | exit 0 |
| clownmdemu | Tetris | 240 (320x224) | 240 | 14 | yes / yes | exit 0 |
| clownmdemu | Aladdin | 241 (320x224) | 241 | 38 | yes / yes | exit 0 |
| smsplus | Alex Kidd | 241 (256x192) | 241 | 48 | yes / yes | exit 0 |

All at 60 fps with no late or dropped frames; rewind available on all four.
A Genesis Plus GX save state of Aladdin (1,036,288 bytes) loaded into
clownmdemu: refused ("the core refused that state"), game kept running.

Regression, engine 0.6.6 against already-published cores (self-test):
gambatte, mgba, genesis_plus_gx pass; stella (run-ahead timing), fbneo
(Neo Geo BIOS not in the test folder) and mupen64plus_next (no GPU context
headless) fail identically on the previously published 0.6.5, so not new.

The app's core choice (`engineCoreFor` in client-launcher.cjs) checked on
its own: SNES -> bsnes, Mega Drive/Sega CD -> clownmdemu, Master System/
Game Gear -> smsplus, every other console unchanged, RetroArch unchanged.
Installed apps carry the launcher inside the app, so they keep snes9x and
genesis_plus_gx until the next app release.

## 2026-12-10: GPL cores (engine self-test, Windows)

`savestate-engine selftest`, headless, SaveState's own staging builds
(releases/cores-staging, not served). "States" = a save state restored and
replayed gives the same RAM and picture; "rewind" = RAM matched at every step back.

| Core (commit) | Game | Result |
| --- | --- | --- |
| bsnes (63ee22f) | Super Turrican | Pass at 300, 1500 and 1800 frames: picture, states, rewind 300/300, run-ahead saves one frame per step. At 450/600 frames the picture is mid-fade (black) and at 1200 an animation masks the Start press: test timing, not a fault. Save/load/save differs by 22 bytes while replay is identical |
| clownmdemu (a4e557c, patched) | Aladdin, Tetris | Pass at 900 frames: picture, states, rewind 300/300 |
| smsplus | Alex Kidd in Miracle World | Pass: picture, states. A Master System pad has no Start, so the test presses A |

Found and fixed: Tetris crashed the engine (Windows heap corruption,
0xC0000374) in its first frame. A gdb backtrace showed it surfacing in the
audio callback; the cause was the engine's software frame buffer, sized
exactly to the picture the core asked for at the top of the frame, while
the game widened the picture mid-frame. The buffer is now separate and
oversized. After the fix Tetris passes and the other three games still pass.

Also: `test-gaming-registry.mjs` 352 passed, 0 failed (against the r229
test build); type-check clean.

Not tested: any of this through the Windows app (needs the cores and engine
published to the host, and opens the engine on this PC); Sega CD and Game
Gear (no test game); in-game saves (.srm) carried over from the old cores.

## 2026-12-10: registry and Systems page (build r229 + branch changes)

| Test | Result |
| --- | --- |
| `test-gaming-registry.mjs` (registry vs devices.js, player table, server aliases, member BIOS list, launcher; CDN publication of every browser core; own builds behind every "verified" Windows system; Android core files) | 298 passed, 0 failed |
| `GET /api/gaming/systems` | 200 for a member (27 systems), 401 signed out |
| Launch check, engine systems (Atari 2600, N64, PS2, GameCube, PSP, Dreamcast, 3DS) | Reports "SaveState Engine" and "SaveState build of <core>" (or libretro's build); fails correctly on the test host, which has no engine published |
| Launch check, PS3 and Switch | Unchanged (outside program checks) |
| Systems page, desktop 1280x800 and phone viewport 390x844 | Tab opens, 27 cards, filters (All/Ready/Needs setup/Not on this device), setup advice, technical details; no sideways scroll |
| Browser regression, desktop, all 10 games, with cores now chosen by the registry | 10/10 start, picture, Esc menu, Select+Start menu, exit by controller; 9/10 picture changes on Start/A (Arcade Smash Hits stays on its title screen, as on 2026-12-09) |
| Browser regression, phone viewport: Super Mario Land, Dr Mario 64 | Start, rotate prompt, on-screen Start/A, Exit to library, no sideways scroll |
| Smoke after the last shell change: Super Turrican, Pac-Man | Pass |

Cores the browser used: fbneo, genesis_plus_gx, stella2014, gambatte,
mupen64plus_next (was "n64"), mgba (was "gba"), snes9x.

Not tested: the Systems page in the four other themes; NES, DS, PS1, Sega
CD, PC Engine, Lynx, Atari 7800 and arcade in the browser (no test game);
any real phone, tablet, iPhone, Mac or Linux device; real controllers.

## 2026-12-09: browser launch and controls

See COMMERCIAL_AUDIT.md "Games: launch and controls check". 10/10 desktop
after the fixes; phone viewport 2/2.
