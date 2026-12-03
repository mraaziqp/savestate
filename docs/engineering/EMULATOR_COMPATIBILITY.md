# Emulator compatibility

As of 2026-12-03 (release 1.0.90). "Verified" means a real game was launched
through the app and the launcher, buttons were sent and the picture changed
(`play-input-test2`), on the date given. Headless core boot tests alone do not
count. Engine design and history: SAVESTATE_ENGINE_SPEC.md.

## Windows (SaveState Engine)

| System | Core | Source of core | Status | Evidence |
| --- | --- | --- | --- | --- |
| NES | fceumm | SaveState build | Verified | Live launcher test, 2026-11-12 |
| SNES | snes9x | SaveState build | Verified | 2026-11-12 |
| Genesis / Mega Drive, Master System, Sega CD | genesis_plus_gx | SaveState build | Verified (Genesis, Master System) | 2026-11-12; Sega CD untested |
| 32X | picodrive | SaveState build | Built; untested | No 32X game tested |
| Game Boy / Color | gambatte | SaveState build | Verified | 2026-11-12 |
| Game Boy Advance | mgba | SaveState build | Verified | Fire Red, 2026-11-15 |
| Atari 2600 | stella | SaveState build | Verified | 2026-11-12 |
| Neo Geo / arcade | fbneo | SaveState build | Verified | Neo Geo, 2026-11-12 (coin needs a tap) |
| N64 | mupen64plus_next | SaveState build | Verified | Mario Kart 64, 2026-11-16 |
| Dreamcast | flycast | SaveState build | Verified | 2026-11-12 |
| PSP | ppsspp (pinned commit) | SaveState build (MSVC) | Verified | Daxter, 2026-11-16 |
| PS2 | pcsx2 (LRPS2) | SaveState build (MSVC) | Verified | 2026-11-16; memory cards start unformatted |
| GameCube / Wii | dolphin | SaveState build (MinGW) | Verified; GPU-heavy | Crazy Taxi, 2026-11-16. Freezes if Ollama holds VRAM (game mode prevents it). SIDevice must be 6. |
| PS1 | pcsx_rearmed | libretro buildbot (SaveState build held back) | Untested | No PS1 game on the host |
| DS | melonDS | libretro buildbot | Untested | All 101 DS entries have missing files |
| 3DS | citra | libretro buildbot | Untested | Both 3DS games on Drive are zero-filled |
| Saturn, PC Engine, Lynx, MAME | buildbot cores | libretro buildbot | Untested | No recent test |
| PS3 | RPCS3 (standalone, captured) | Official build | Works on the host PC | Uncharted 1, Oct 2026 |
| Wii U | Cemu (standalone) | Official build | Untested | No game |
| Switch | Ryujinx (standalone) | Owner-supplied | Needs the player's own keys and firmware | Not tested end to end |
| Xbox / Xbox 360 | none | — | Not supported (manual link to xemu / Xenia) | — |

## Android app (1.0.80)

Cores: fceumm, snes9x, genesis_plus_gx, picodrive, gambatte, mgba,
pcsx_rearmed, parallel_n64, fbneo, mame2003_plus, stella2014, flycast,
dolphin, ppsspp (`releases/cores/android`). Tested on one phone (Galaxy S23
FE): Crazy Taxi (Dreamcast) at 60 fps after the pacing fix in 1.0.74. Not
possible: PS2 (the core is x86-only), PS3, Switch. DS is held until the phone
engine has touch input. The APK has not been rebuilt since 1.0.80.

## Browser (no app)

Retro systems play in the page with on-screen controls on phones. Not
re-verified since October 2026.

## Gaps to close, in order

1. Find legal test games for PS1, DS, 3DS, Saturn and 32X (homebrew or
   owner-dumped) so those systems can be verified or marked unsupported.
2. Rebuild the Android app at the current version and test on a second phone.
3. Run every "Verified" row again before each release (today only one live
   game is run per release).
4. Linux engine (spec phase 7.6) is not started.
