# SaveState Gaming Engine: architecture and record

Started 2026-12-10 on branch `launch/simplify`. This document is the
authoritative map of SaveState Gaming: what each part is, what is proven,
what is missing and why. Detail on the native engine's internals stays in
[SAVESTATE_ENGINE_SPEC.md](../../SAVESTATE_ENGINE_SPEC.md) (protocol, phases
1-7). Live progress: [SAVESTATE_GAMING_PROGRESS.md](SAVESTATE_GAMING_PROGRESS.md).
Test evidence: [GAMING_TEST_RESULTS.md](GAMING_TEST_RESULTS.md).

## 1. Baseline (audited 2026-12-10)

SaveState already owns most of a gaming platform. The audit found:

| Part | What it is | State |
| --- | --- | --- |
| Native engine | `engine/` Rust workspace, `savestate-engine.exe`: one process per game, loads a core, streams picture and sound into the SaveState page over a keyed loopback WebSocket | Built Oct-Nov 2026 (spec phases 2-6), in every Windows install since 1.0.75 |
| Own cores, Windows | 13 cores built by SaveState from pinned upstream commits (`engine/cores/build-core-*.{sh,ps1}`, `releases/cores/windows/x86_64/cores.json`), served by the host before libretro's copies | 13 published; 12 systems verified by live launch (see EMULATOR_COMPATIBILITY.md) |
| Own cores, Android | 15 phone builds (`releases/cores/android`) run by the engine inside the Android app | Built; one phone tested (Dreamcast at 60 fps) |
| Browser runtime | EmulatorJS (GPL-3, third party) inside SaveState's own player (`EmulatorPlayer`, patched by `web-src/app/build.mjs`): keyboard, controllers, touch pad, menu, cloud saves | 8 systems verified 2026-12-09 (scripts/game-tests) |
| Capture bridge | `savestate-engine capture`: starts an outside emulator, hides its window, captures it into the same player, drives it with virtual controllers | Used for PS3 (RPCS3), Switch (Ryujinx), Wii U (Cemu) |
| Windows app | Tauri shell (`src-tauri/`), NSIS per-user installer, bundles the launcher and engine | Live since 1.0.77 |
| Launcher | `client-launcher.cjs` on 127.0.0.1:17373: fetches engine and cores (SHA-256 checked), starts sessions; RetroArch only as fallback | v14+ |
| Saves | Battery saves and versioned save states on the host (`/api/engine/states`, `/api/savefile`), 5 versions per slot | Built (spec phase 5) |
| Input | Engine reads XInput itself; other pads and keyboard from the page; per-console layouts; browser player menu on Esc, Guide, Select+Start | Built; controller menu fixed 2026-12-09 |

What was missing, and is the reason for this programme:

1. **No single source of truth for systems.** Seven separate tables said
   which console runs where (devices.js, systems.js, server.ts
   PLATFORM_CORES and EJS_CORE_ALIASES, the compiled player's core table,
   the launcher's ENGINE_FIRST, cores.json). They drifted: Atari 2600 and
   PC Engine asked the CDN for cores that don't exist (found 2026-12-09).
2. **Outside programs** still run PS3, Switch and Wii U (captured into the
   app, but separate programs the user must have).
3. **No legally distributable test content**: every test used the owner's
   own game dumps.
4. **No licence notices** for the cores SaveState builds and distributes.
5. **Readiness is not explained** to the player in one place.
6. Linux engine, iOS, macOS: not built.

## 2. Architecture

The brief's five components, and what implements each:

| Component | Implementation | Owned by SaveState |
| --- | --- | --- |
| **A. Engine Core** (session, backend choice, graphics, audio, input, saves, performance, crashes, shutdown) | `savestate-engine` (Rust): `session.rs`, `hw.rs`, `audio.rs`, `input.rs`, `sync.rs`, `rewind.rs`, `serve.rs`, watchdog in the launcher | Yes, all source in this repo |
| **B. System Runtime** (one implementation per system) | One core per system, chosen by the registry; per-core curated options (`options.rs`); per-console button layouts (`input.rs`) | Integration ours; cores are upstream open source, built by us |
| **C. Core SDK** | The libretro API, version 1 (`engine/libretro-sys`, header vendored, MIT) plus SaveState's documented set of supported environment calls (spec section 5.1) | Our host implementation; the ABI is an open standard |
| **D. Platform Bridge** | Engine <-> page protocol (spec section 4): keyed WebSocket, raw frames, 48 kHz audio, input, save/load, status, stuck detection; WebRTC to other devices | Yes |
| **E. Compatibility Service** | `web-src/app/systems.js` registry (REGISTRY_VERSION 1) -> `/api/gaming/systems` (server/gaming.ts) -> devices.js, the browser player, the Games pages; checked by `scripts/test-gaming-registry.mjs` | Yes (new, 2026-12-10) |

### 2.1 Core SDK decision

The SaveState Core SDK **is** the libretro API v1, as hosted by our engine.
Reasons: every core we build already implements it; it is versioned, stable
since 2010 and documented; inventing a new ABI would mean re-porting 15
cores for no gain to the player. What SaveState adds and owns: the host (the
environment calls we honour, listed in spec 5.1; unknown calls are refused
and logged), the options we curate per core, the input layouts, the save and
sync model, the session lifecycle and the protocol to the page. A core needs
no knowledge of SaveState's site, accounts or UI: that is already true.

Version rule: the engine refuses a core whose `retro_api_version()` is not 1;
the registry carries `REGISTRY_VERSION`, raised when its shape changes.

### 2.2 The registry (Compatibility Service)

`systems.js` holds, per system: name, formats, system files (names, how to
dump them; never the files), and `runtime` per device (browser, windows,
android, ios, mac, linux) with a status and evidence:

| Status | Meaning |
| --- | --- |
| verified | a real game launched and played through the app, on the date recorded |
| supported | wired up, core published, no recorded test in this build |
| experimental | wired up, never tested end to end |
| partial | runs, but through an outside program or with a known limit |
| planned | not built |
| unsupported | not possible here (no core exists, or the hardware can't) |

Readers: devices.js derives where a game plays and the Android core list
from it; the browser player asks it for the EmulatorJS core
(`window.nxRuns.browserCore`, patched into the player by build.mjs; the
player's own table answers only for platforms the registry doesn't know);
`/api/gaming/systems` adds this host's readiness (own core published, system
files present: yes/no only, never paths). The test fails if any other copy
disagrees, if a browser core is not published on the CDN, if a "verified"
Windows system isn't on our own build, if an Android core file is missing,
or if keys/firmware could be served to members.

### 2.3 Execution modes

| Mode | Where | Systems |
| --- | --- | --- |
| Browser | any device, inside the page | registry `browser` = verified/supported/experimental |
| Engine (native) | Windows app; Android app | registry `windows.core` / `android.core` |
| Captured outside program | Windows app | PS3, Switch, Wii U (registry `windows.external`) |
| Remote (optional) | phone/tablet from a PC | WebRTC from the PC's player; Sunshine/Moonlight kept as-is |

## 3. Honest limits

- **PS3, Switch, Wii U, Xbox, Xbox 360:** no open-source core exists in a
  form our engine can load. Writing those emulators is multi-year work by
  large teams (RPCS3, Ryujinx, Cemu are each hundreds of thousands of
  lines). SaveState keeps the capture bridge for the first three and marks
  them `partial`; Xbox and Xbox 360 stay `unsupported`.
- **PS2 on phones:** the PS2 core is x86-only.
- **iOS:** no native emulation app is possible without a Mac, an Apple
  developer account, and Apple allowing just-in-time compilation (it does not
  for third-party apps outside the EU's alternative distribution). iPhone and
  iPad play the browser systems through the page; that is what we claim.
- **macOS, Linux engines:** not built. The Linux engine is spec phase 7.6.
- **Real-device testing:** this PC has no Android device on adb, no iPhone,
  no Mac; the Linux laptop has no SSH. Responsive viewports are recorded as
  such, never as device tests.

## 4. Licences

See [THIRD_PARTY_CORES.md](THIRD_PARTY_CORES.md). Several cores we build are
**non-commercial**: they may not be used in a paid product. This matters for
the commercial plan and is an owner decision (section 6 of that file).

## 5. Plan, in order

Each step is built, tested, documented and committed before the next.

1. **Registry and Compatibility Service** (done 2026-12-10).
2. **Licence notices and the non-commercial decision** (notices done; decision with the owner).
3. **Legal test content**: open-source homebrew and test ROMs per system (e.g. 240p Test Suite, GPL), stored as fixtures, so every status can be proved without commercial games.
4. **Launch check from the registry**: `/api/games/launch/check` reports engine readiness (our core published, system files present) instead of RetroArch paths, with a recovery action per problem.
5. **Compatibility Centre** in Gaming: Ready / Needs setup per system for this device, the reason, and the fix; a technical view for the owner.
6. **Regression gate**: browser suite (scripts/game-tests) plus the engine's live launch test per verified system before any release.
7. **Controller profiles and setup wizard** on top of the existing ControllerTester and engine layouts.
8. **Save Manager view**: battery saves vs states, versions, restore, conflicts (the data model exists; the page does not).
9. **Linux engine** (spec 7.6), then Android re-test on a real phone.
