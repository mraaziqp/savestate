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
| 2026-12-10 | Gaming > Systems page (Compatibility Centre), desktop and phone viewport | Tested; other four themes not checked |
| 2026-12-10 | Owner decision A: games free on every plan, can't be gated (tiers.ts `NEVER_GATED`, 409 from the plan editor, switch locked in Plans) | Tested on the test host |
| 2026-12-10 | Owner decision B: GPL cores built for Windows (bsnes, clownmdemu, smsplus) into releases/cores-staging; the app's engine uses them (`ENGINE_CORES` in client-launcher.cjs); registry and licence notices updated; browser Master System on smsplus | Engine self-test passes on all three; not published, not tried through the app |
| 2026-12-10 | Engine fix: software frame buffer overflow (a core widening the picture mid-frame wrote past our buffer; Tetris on clownmdemu crashed the engine with heap corruption). The core now draws into its own oversized buffer (engine video.rs) | Tetris, Aladdin, Super Turrican, Alex Kidd self-tests pass |
| 2026-12-10 | Published (owner approved): bsnes, clownmdemu, smsplus and SaveState Engine 0.6.6 | Streaming test passes on 4 games; foreign save state refused |
| 2026-12-10 | Android (arm64) builds of bsnes, smsplus, clownmdemu (patched) into releases/cores-staging/android (`build-core.ps1 -Staging`) | Built; same system libraries as the published cores, 25 libretro exports each; not run (no phone or Android emulator here) |
| 2026-12-11 | Full pass before deploy (test host, r229): billing 47/47, accounts and plans 43/43, My Cloud 46/46 (needs two disks with 10 GB free; C: has less), themes 320 looks, safe-to-delete, registry 352/352, browser games 10/10 desktop and phone viewport | Passed |
| 2026-12-11 | Fixed: members received full host paths (with the PC user name) in media library, recommendations, progress, shared folders; now aliases (server/path-alias.ts). /api/media/compress had no access rule; now admin only | Tested on the test host |
| 2026-12-13 | DS on phones: melonDS Android build fixed (Android's strerror_r returns char* under _GNU_SOURCE; patched in build-core.ps1). Phone engine passes touches as RETRO_DEVICE_POINTER (host.rs, player.rs Cmd::Pointer, JNI nativePointer); a finger that lands off the on-screen controls is the stylus (TouchPad.java, DS only). Phone defaults: Touch mode, Top/Bottom screens, JIT | Built; exports and libraries checked; not run on a phone; no DS game files exist |
| 2026-12-13 | Own builds instead of libretro's: melonDS, Beetle PCE Fast, Handy, Yabause for Windows; Beetle PCE Fast, Handy, Yabause, Citra (GLES 3.2) for Android. Engine 0.6.7: DS BIOS optional for melonDS (FreeBIOS), Lynx boot ROM optional for Handy (emulated boot). Launcher ENGINE_CORES: nds melonds, pce mednafen_pce_fast, lynx handy | Windows: PCE and Lynx run own test programs (picture, identical save states, rewind); DS test program shows both screens at 60 fps with identical states; Yabause loads (no Saturn files); FBNeo/mGBA regression unchanged. Android cores built only |

## Files changed (2026-12-10)

web-src/app/systems.js, web-src/app/devices.js, web-src/app/build.mjs,
server/gaming.ts (new), server/access.ts, server.ts,
scripts/test-gaming-registry.mjs (new), docs/engineering/*.

## Blockers

| Blocker | Needs |
| --- | --- |
| Non-commercial cores still used in 13 places (browser SNES/Mega Drive/Neo Geo/arcade, Android SNES/Mega Drive/Neo Geo/arcade, Windows Neo Geo/arcade) | Browser: EmulatorJS's Linux build environment (no WSL or Docker here). Android: NDK builds (build-core.ps1). Neo Geo/arcade: MAME subtarget or Geolith. 32X: no GPL core, mark unsupported |
| Installed apps still pick snes9x / genesis_plus_gx | The launcher is bundled in the app: the switch reaches PCs with the next app release (owner approval) |
| GPL source offer not published | A source archive per distributed core (step after this) |
| Legal test content | 240p Test Suite has no GitHub release binaries and an unasserted licence on GitHub; each port's licence must be checked, or other homebrew found |
| PS3, Switch, Wii U, Xbox | No loadable open-source core exists; capture bridge stays |
| iOS / macOS | No Mac or Apple developer account here |
| Real devices | No Android phone on adb, no iPhone, Linux laptop without SSH |
| Linux engine | Spec phase 7.6, not started |

## Next exact action

1. Deploy r229 + server and cut app release 1.0.92 (carries ENGINE_CORES to installed PCs); waiting on the owner's explicit go-ahead. Cores and engine 0.6.6 are published (2026-12-10).
2. Test the staged Android builds on a phone, then publish them and point the app (devices.js / registry Android entries) at them.
3. Neo Geo / arcade on a GPL or BSD core (MAME Neo Geo subtarget; Geolith needs .neo sets the library doesn't have). Build on G: (C: has under 6 GB free). 32X stays on PicoDrive, free under option A (owner, 2026-12-10).
4. GPL/AGPL source archives for each distributed core (clownmdemu is modified, so its patched source is required), linked from the app.
5. Legal fixtures, Save Manager view, controller profiles (as before).

## Library rebuild (2026-12-13, branch gaming/redesign, not deployed)

- Audit: GAMING_LIBRARY_AUDIT.md. Tests: GAMING_LIBRARY_TEST_RESULTS.md.
- Versions grouped in the app (web-src/app/gamelib.js), one card per game; versions picker; owner review in Admin.
- Game facts from LaunchBox: `node scripts/build-game-metadata.mjs <folder with Metadata.xml>` writes server/data/game-metadata.json (git-ignored, generated; build-host.mjs ships it; copy it to the NAS with the server).
- Covers: file-name lookups first, LaunchBox covers, loose matches wait for the owner.
- New home, library filters and views, Help me pick, Surprise me, stuck-launch screen, recent launches log (this browser only).
- Deploy needs: web build on live dist (next rev), server restart when nobody is streaming, NAS copy. Owner's approval first.
