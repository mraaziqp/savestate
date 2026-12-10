# Third-party cores: licences and obligations

SaveState builds and distributes these open-source emulator cores (Windows:
`releases/cores/windows/x86_64`, Android: `releases/cores/android`) and loads
others from the EmulatorJS CDN in the browser. They are not SaveState's own
code: SaveState owns the engine that hosts them, the build scripts and the
integration. Each core keeps its authors' copyright and licence.

Licences below were read from each project's licence file in the source tree
we build from (`G:\Projects\savestate-cores-win`, the commit in `cores.json`)
on 2026-12-10, except where marked "not read" (no local tree).

| Core | Systems | Upstream | Licence | Commercial use |
| --- | --- | --- | --- | --- |
| fceumm | NES | libretro/libretro-fceumm | GPL-2.0 | Allowed (GPL terms) |
| **snes9x** | SNES | libretro/snes9x | Snes9x licence | **Not allowed**: "for non-commercial purposes ... Under no circumstances will commercial rights be given" |
| **genesis_plus_gx** | Mega Drive, Master System, Game Gear, Sega CD | libretro/Genesis-Plus-GX | Genesis Plus GX licence | **Not allowed**: "Redistributions may not be sold, nor may they be used in a commercial product or activity" |
| **picodrive** | 32X | libretro/picodrive | PicoDrive licence | **Not allowed** (same wording) |
| gambatte | Game Boy / Color | libretro/gambatte-libretro | GPL-2.0 | Allowed (GPL terms) |
| mgba | Game Boy Advance | libretro/mgba | MPL-2.0 | Allowed (MPL terms) |
| stella / stella2014 | Atari 2600 | stella-emu/stella, libretro/stella2014-libretro | GPL-2.0 | Allowed (GPL terms) |
| **fbneo** | Neo Geo, arcade | libretro/FBNeo | FBNeo licence | **Not allowed**: "as long as you don't do so commercially" |
| mupen64plus_next | N64 (Windows) | libretro/mupen64plus-libretro-nx | GPL-2.0 | Allowed (GPL terms; some bundled parts differ, not audited) |
| parallel_n64 | N64 (Android) | libretro/parallel-n64 | GPL-2.0 (not read) | Allowed if GPL; check |
| flycast | Dreamcast | flyinghead/flycast | GPL-2.0 | Allowed (GPL terms) |
| ppsspp | PSP | hrydgard/ppsspp (pinned 55d87956) | GPL-2.0+ (plus BSD-style notices for PSPSDK parts) | Allowed (GPL terms) |
| pcsx2 (LRPS2) | PS2 | libretro/ps2 | GPL-3.0 | Allowed (GPL terms) |
| dolphin | GameCube, Wii | libretro/dolphin | GPL-2.0+ (some parts other licences, per its COPYING) | Allowed (GPL terms) |
| pcsx_rearmed | PS1 | libretro/pcsx_rearmed | GPL-2.0 | Allowed (GPL terms) |
| melondsds | DS | JesseTG/melonds-ds | GPL-3.0 | Allowed (GPL terms) |
| citra | 3DS | libretro/citra | GPL-2.0 | Allowed (GPL terms) |
| **mame2003_plus** | Arcade (Android) | libretro/mame2003-plus-libretro | MAME licence (not read) | **Believed not allowed** (MAME's licence before 2016 was non-commercial); check |
| bsnes | SNES (Windows, replacing snes9x) | libretro/bsnes (63ee22f) | GPL-3.0 | Allowed (GPL terms). Our build changes its libretro makefile: OpenMP off and `-lgomp -Wl,-Bdynamic` removed, so the DLL needs no MinGW runtime DLLs |
| smsplus | Master System, Game Gear (Windows; browser on the CDN) | libretro/smsplus-gx | GPL-2.0+ | Allowed (GPL terms) |
| clownmdemu | Mega Drive, Sega CD (Windows, replacing genesis_plus_gx) | Clownacy/clownmdemu-libretro (a4e557c) | AGPL-3.0 | Allowed (AGPL terms). **Modified**: our build makes `retro_unserialize` refuse a state that isn't its own size (upstream reads past a foreign state). The modified source must be offered with the binary |
| EmulatorJS | browser player | EmulatorJS/EmulatorJS (CDN) | GPL-3.0 (not read) | Allowed (GPL terms) |

The browser loads its cores from the EmulatorJS CDN, so SaveState does not
distribute those files, but the browser player uses the same non-commercial
cores for SNES (snes9x), Mega Drive / Master System (genesis_plus_gx), Neo
Geo (fbneo) and arcade (mame2003).

## Obligations we have today

1. **GPL source offer.** For each GPL core we distribute in binary form, the
   corresponding source must be available from us (GPL-2 section 3, GPL-3
   section 6). `cores.json` records the upstream repository and commit, and
   our build scripts are in this repository; a pointer to someone else's
   repository is not a guaranteed offer. To do: publish a source archive per
   core and commit next to each binary (or a written offer), and link it from
   the app's About/licences page. **Not done yet.**
2. **Notices.** Each licence asks that its notice stay with the code. To do:
   ship each core's licence file in its zip and list them in the app.
3. **MPL-2.0 (mgba):** source of the MPL files must be available; same as 1.

## The commercial question (owner decision)

SaveState is becoming a paid product (Phase B billing). Four cores we ship
or use (snes9x, genesis_plus_gx, picodrive, fbneo, and probably
mame2003_plus) forbid use in a commercial product or activity. Today the
paid plans sell storage only and games are not paywalled, but "commercial
activity" is broad, and the cores run inside a paid service.

Options, for the owner (not a legal opinion):

| Option | What it means |
| --- | --- |
| A. Keep gaming free and separate from paid plans | Lowest change; still a grey area while the same service charges |
| B. Replace the non-commercial cores with GPL ones | SNES: bsnes / bsnes-jg (GPL-3); Mega Drive / Master System / Sega CD: BlastEm (GPL-3, no Sega CD) or clownmdemu (AGPL); 32X: none GPL with good accuracy; Neo Geo / arcade: MAME current (GPL-2) or Geolith (BSD-3, Neo Geo only, needs .neo sets) |
| C. Ask the authors for permission | Snes9x states it will never grant commercial rights |

Recommended: B for SNES (bsnes) and Neo Geo (MAME or Geolith) before any paid
gaming feature, A meanwhile, and legal advice before charging for anything
that includes play.

**Decision (owner, 2026-12-10): both A and B.** Games are free on every plan
and can't be put behind one (server/tiers.ts `NEVER_GATED`; the plan editor
refuses with 409). The Windows app runs SNES on bsnes, Mega Drive / Sega CD on
clownmdemu and Master System / Game Gear on smsplus (client-launcher.cjs
`ENGINE_CORES`; the server's `PLATFORM_CORES` is unchanged because the host
keys its game records on it). Still non-commercial: the browser's SNES, Mega
Drive and Neo Geo cores (EmulatorJS builds; a GPL build needs EmulatorJS's
Linux build environment), the Android SNES and Mega Drive cores (NDK builds
not done yet), Neo Geo and arcade everywhere (MAME subtarget or Geolith not
done), and 32X (no GPL core exists). 32X stays on PicoDrive (owner,
2026-12-10: "pick the most efficient option"): it remains playable, free on
every plan under option A, rather than being switched off. `scripts/test-gaming-registry.mjs` lists
each remaining use.
