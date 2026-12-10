# Gaming test results

Every result here comes from a run that actually happened, on the date
given. Test host = the local copy of SaveState on localhost:3111 (isolated
home folder, real game files from the owner's own library). "Phone viewport"
means headless Chrome at 390x844 with touch emulation, **not** a real phone.
Scripts: `scripts/game-tests/` (browser), `scripts/test-gaming-registry.mjs`
(registry). Engine (Windows app) results are in EMULATOR_COMPATIBILITY.md.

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
