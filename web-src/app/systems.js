// What each system needs before a game will run, for the setup guide.
//
// The app ships no games and no console system files. Everything here tells
// someone exactly which files they have to bring, what they are called and
// where they go. Links only point at emulator authors' own sites and at
// documentation for dumping files from hardware the reader owns; the one
// system file that is published by its maker (PS3 firmware) links there.
//
// `play` is where a system runs: "browser" needs nothing installed, "retroarch"
// needs the desktop or Android app's RetroArch, "standalone" needs its own
// emulator. BIOS names match REQUIRED_BIOS in server.ts, which is what the
// launcher actually checks for.

export const EMULATORS = {
  retroarch: { name: "RetroArch", url: "https://www.retroarch.com/?page=platforms" },
  duckstation: { name: "DuckStation", url: "https://www.duckstation.org/" },
  pcsx2: { name: "PCSX2", url: "https://pcsx2.net/downloads" },
  rpcs3: { name: "RPCS3", url: "https://rpcs3.net/download" },
  ppsspp: { name: "PPSSPP", url: "https://www.ppsspp.org/download" },
  dolphin: { name: "Dolphin", url: "https://dolphin-emu.org/download/" },
  cemu: { name: "Cemu", url: "https://cemu.info/" },
  xemu: { name: "xemu", url: "https://xemu.app/" },
  xenia: { name: "Xenia", url: "https://xenia.jp/download/" },
  flycast: { name: "Flycast", url: "https://github.com/flyinghead/flycast/releases" },
  melonds: { name: "melonDS", url: "https://melonds.kuribo64.net/downloads.php" },
  mgba: { name: "mGBA", url: "https://mgba.io/downloads.html" },
  mame: { name: "MAME", url: "https://www.mamedev.org/release.html" },
  azahar: { name: "Azahar", url: "https://azahar-emu.org/" },
};

const SYSTEM_DIR = "RetroArch's system folder";
const none = { need: "none" };

export const SYSTEMS = [
  // ── Sony ──
  { id: "ps1", name: "PlayStation", maker: "Sony", play: "browser", core: "PCSX-ReARMed", alt: "duckstation",
    formats: ".chd, .cue + .bin, .pbp, .iso",
    bios: { need: "required", anyOne: true, folder: SYSTEM_DIR,
      files: [
        { name: "scph5501.bin", note: "North America", md5: "490f666e1afb15b7362b406ed1cea246" },
        { name: "scph5500.bin", note: "Japan", md5: "8dd7d5296a650fac7319bce665a6a53c" },
        { name: "scph5502.bin", note: "Europe", md5: "32736f17079d0b2b7024407c39bd3050" },
        { name: "scph1001.bin", note: "North America, early model" },
      ],
      how: "Dump it from your own PlayStation. Any one of these is enough; use the one that matches your games' region.",
      links: [{ label: "BIOS names and checksums (libretro docs)", url: "https://docs.libretro.com/library/pcsx_rearmed/" }] } },
  { id: "ps2", name: "PlayStation 2", maker: "Sony", play: "standalone", emu: "pcsx2",
    formats: ".iso, .chd, .cso",
    bios: { need: "required", anyOne: true, folder: "PCSX2's bios folder (Settings > BIOS shows the path)",
      files: [
        { name: "scph70012.bin", note: "North America, slim" },
        { name: "scph39001.bin", note: "North America" },
        { name: "scph30004r.bin", note: "Europe" },
      ],
      how: "Dump it from your own PlayStation 2 with PCSX2's BIOS dumper. Any PS2 BIOS dump works; these are the names the launcher looks for.",
      links: [{ label: "How to dump your PS2 BIOS (PCSX2 docs)", url: "https://pcsx2.net/docs/setup/bios" }] } },
  { id: "ps3", name: "PlayStation 3", maker: "Sony", play: "standalone", emu: "rpcs3",
    formats: "Disc folders (PS3_GAME), .iso, .pkg",
    bios: { need: "required", folder: "Installed inside RPCS3 (File > Install Firmware)",
      files: [{ name: "PS3UPDAT.PUP", note: "System software, free from Sony" }],
      how: "Download the official PS3 system software from PlayStation and install it in RPCS3. This one is published by Sony, so no console is needed.",
      links: [
        { label: "PS3 system software (playstation.com)", url: "https://www.playstation.com/en-us/support/hardware/ps3/system-software/" },
        { label: "RPCS3 quickstart", url: "https://rpcs3.net/quickstart" },
      ] } },
  { id: "psp", name: "PSP", maker: "Sony", play: "retroarch", core: "PPSSPP", alt: "ppsspp",
    formats: ".iso, .cso, .pbp", bios: none },

  // ── Nintendo ──
  { id: "nes", name: "NES", maker: "Nintendo", play: "browser", core: "FCEUmm", formats: ".nes, .zip", bios: none },
  { id: "snes", name: "Super NES", maker: "Nintendo", play: "browser", core: "Snes9x", formats: ".sfc, .smc, .zip", bios: none },
  { id: "n64", name: "Nintendo 64", maker: "Nintendo", play: "browser", core: "Mupen64Plus-Next", formats: ".z64, .n64, .v64", bios: none },
  { id: "gb", name: "Game Boy / Color", maker: "Nintendo", play: "browser", core: "mGBA", formats: ".gb, .gbc, .zip", bios: none },
  { id: "gba", name: "Game Boy Advance", maker: "Nintendo", play: "browser", core: "mGBA", alt: "mgba",
    formats: ".gba, .zip",
    bios: { need: "optional", folder: SYSTEM_DIR, files: [{ name: "gba_bios.bin", md5: "a860e8c0b6d573d191e4ec7db1b1e4f6" }],
      how: "Games run without it. Add a dump from your own GBA only if you want the original boot logo or a game misbehaves.",
      links: [{ label: "mGBA core (libretro docs)", url: "https://docs.libretro.com/library/mgba/" }] } },
  { id: "nds", name: "Nintendo DS", maker: "Nintendo", play: "browser", core: "DeSmuME", alt: "melonds",
    formats: ".nds, .zip",
    bios: { need: "required", folder: SYSTEM_DIR,
      files: [{ name: "bios7.bin", note: "ARM7 BIOS" }, { name: "bios9.bin", note: "ARM9 BIOS" }, { name: "firmware.bin", note: "DS firmware" }],
      how: "Dump all three from your own Nintendo DS. The launcher checks for bios7.bin; the other two belong alongside it.",
      links: [{ label: "DS BIOS files (libretro docs)", url: "https://docs.libretro.com/library/melonds/" }] } },
  { id: "3ds", name: "Nintendo 3DS", maker: "Nintendo", play: "retroarch", core: "Citra", alt: "azahar",
    formats: ".3ds, .cci, .cxi (decrypted)",
    bios: { need: "none", how: "Decrypted game dumps need no system files. Dump your own cartridges with a modded 3DS." } },
  { id: "gamecube", name: "GameCube", maker: "Nintendo", play: "standalone", emu: "dolphin",
    formats: ".rvz, .iso, .gcz, .ciso",
    bios: { need: "none", how: "Dolphin needs no system files.",
      links: [{ label: "Dumping your own discs (Dolphin wiki)", url: "https://wiki.dolphin-emu.org/index.php?title=Ripping_Games" }] } },
  { id: "wii", name: "Wii", maker: "Nintendo", play: "standalone", emu: "dolphin",
    formats: ".rvz, .wbfs, .iso",
    bios: { need: "none", how: "Dolphin needs no system files.",
      links: [{ label: "Dumping your own discs (Dolphin wiki)", url: "https://wiki.dolphin-emu.org/index.php?title=Ripping_Games" }] } },
  { id: "wiiu", name: "Wii U", maker: "Nintendo", play: "standalone", emu: "cemu",
    formats: ".wua, .wud, .wux, .rpx folders",
    bios: { need: "none", how: "Cemu runs dumps made from your own console without extra system files. Online play needs files dumped from your Wii U." } },
  { id: "switch", name: "Nintendo Switch", maker: "Nintendo", play: "standalone",
    formats: ".nsp, .xci",
    bios: { need: "required", folder: "Your Switch emulator's keys and firmware folders",
      files: [{ name: "prod.keys", note: "Console keys" }, { name: "Firmware", note: "System firmware dump" }],
      how: "Both must be dumped from your own Switch. There is nowhere legitimate to download them." } },

  // ── Sega ──
  { id: "genesis", name: "Genesis / Mega Drive", maker: "Sega", play: "browser", core: "Genesis Plus GX", formats: ".md, .gen, .bin, .zip", bios: none },
  { id: "mastersystem", name: "Master System / Game Gear", maker: "Sega", play: "browser", core: "Genesis Plus GX", formats: ".sms, .gg, .zip", bios: none },
  { id: "segacd", name: "Sega CD", maker: "Sega", play: "browser", core: "Genesis Plus GX",
    formats: ".chd, .cue + .bin",
    bios: { need: "required", anyOne: true, folder: SYSTEM_DIR,
      files: [{ name: "bios_CD_U.bin", note: "North America" }, { name: "bios_CD_E.bin", note: "Europe" }, { name: "bios_CD_J.bin", note: "Japan" }],
      how: "Dump it from your own Sega CD / Mega-CD. Use the one that matches your games' region.",
      links: [{ label: "Sega CD BIOS names and checksums (libretro docs)", url: "https://docs.libretro.com/library/genesis_plus_gx/" }] } },
  { id: "saturn", name: "Saturn", maker: "Sega", play: "retroarch", core: "Yabause",
    formats: ".chd, .cue + .bin",
    bios: { need: "required", anyOne: true, folder: SYSTEM_DIR,
      files: [{ name: "saturn_bios.bin" }, { name: "sega_101.bin", note: "Japan" }, { name: "mpr-17933.bin", note: "North America / Europe" }],
      how: "Dump it from your own Saturn.",
      links: [{ label: "Saturn BIOS (libretro docs)", url: "https://docs.libretro.com/library/yabause/" }] } },
  { id: "dreamcast", name: "Dreamcast", maker: "Sega", play: "retroarch", core: "Flycast", alt: "flycast",
    formats: ".chd, .gdi, .cdi",
    bios: { need: "optional", folder: `${SYSTEM_DIR}, in a subfolder named dc`,
      files: [{ name: "dc_boot.bin", note: "BIOS" }, { name: "dc_flash.bin", note: "Settings and date" }],
      how: "Most games boot without them. Add dumps from your own Dreamcast for the best compatibility.",
      links: [{ label: "Dreamcast BIOS (libretro docs)", url: "https://docs.libretro.com/library/flycast/" }] } },

  // ── Arcade and others ──
  { id: "neogeo", name: "Neo Geo", maker: "SNK", play: "browser", core: "FinalBurn Neo",
    formats: ".zip romsets (do not unzip)",
    bios: { need: "required", folder: "The same folder as your Neo Geo games",
      files: [{ name: "neogeo.zip", note: "Neo Geo BIOS set" }],
      how: "It comes from your own board or an official collection you bought. Keep it zipped, next to the game zips.",
      links: [{ label: "FinalBurn Neo romsets (libretro docs)", url: "https://docs.libretro.com/library/fbneo/" }] } },
  { id: "mame", name: "Arcade (MAME)", maker: "Arcade", play: "browser", core: "MAME", alt: "mame",
    formats: ".zip romsets (do not unzip)",
    bios: { need: "varies", folder: "The same folder as your arcade games",
      how: "Some boards need a BIOS set (for example neogeo.zip) in the games folder. Romsets must match the MAME version; a set made for another version often will not start." } },
  { id: "pce", name: "PC Engine / TurboGrafx-16", maker: "NEC", play: "browser", core: "Beetle PCE", formats: ".pce, .zip, .chd",
    bios: { need: "optional", folder: SYSTEM_DIR, files: [{ name: "syscard3.pce", note: "Only for CD games" }],
      how: "Cartridge (HuCard) games need nothing. CD games need the System Card dumped from your own console.",
      links: [{ label: "PC Engine CD BIOS (libretro docs)", url: "https://docs.libretro.com/library/beetle_pce_fast/" }] } },
  { id: "atari", name: "Atari 2600 / 7800", maker: "Atari", play: "browser", core: "Stella / ProSystem", formats: ".a26, .a78, .bin, .zip", bios: none },
  { id: "lynx", name: "Atari Lynx", maker: "Atari", play: "browser", core: "Handy", formats: ".lnx, .o",
    bios: { need: "optional", folder: SYSTEM_DIR, files: [{ name: "lynxboot.img" }], how: "Games start without it: the Lynx emulator has its own start-up code. A boot ROM dumped from your own Lynx is used when present.",
      links: [{ label: "Lynx BIOS (libretro docs)", url: "https://docs.libretro.com/library/beetle_lynx/" }] } },
  { id: "xbox", name: "Xbox", maker: "Microsoft", play: "standalone", emu: "xemu",
    formats: ".iso (XISO)",
    bios: { need: "required", folder: "Chosen in xemu under Machine > System",
      files: [{ name: "MCPX boot ROM", note: "mcpx_1.0.bin" }, { name: "Flash ROM (BIOS)", note: "for example Complex 4627" }, { name: "Hard disk image", note: "xbox_hdd.qcow2" }],
      how: "xemu needs three files from an original Xbox. Its documentation explains each one and how to make them from your own console.",
      links: [{ label: "Required files (xemu docs)", url: "https://xemu.app/docs/required-files/" }] } },
  { id: "xbox360", name: "Xbox 360", maker: "Microsoft", play: "standalone", emu: "xenia",
    formats: ".iso, .xex, GOD folders", bios: { need: "none", how: "Xenia needs no system files." } },
];

// ── Runtime registry ──────────────────────────────────────────────────────
// The one place that says how each system runs on each kind of device. The
// server (/api/gaming/systems), devices.js (where a game plays), the browser
// player (which EmulatorJS core) and scripts/test-gaming-registry.mjs (which
// checks every other copy agrees and every browser core is really published)
// all read it. Architecture: docs/engineering/SAVESTATE_GAMING_ENGINE.md.
//
// Status, per device:
//   verified      a real game was launched and played through the app, on `tested`
//   supported     wired up and its core published; no recorded test in this build
//   experimental  wired up, never tested end to end (no test game, or known gaps)
//   partial       runs, but through an outside program or with a known limit
//   planned       not built yet
//   unsupported   not possible here (no core exists, or the hardware can't)
//
// browser.core is the EmulatorJS core name exactly as the CDN publishes it
// (<core>-wasm.data); byPlatform covers stored platforms that share a system
// entry but need another core. engine.core is the libretro core the SaveState
// Engine loads on Windows (our own build where releases/cores/windows lists
// it); engine.external names an outside program SaveState starts and
// captures instead. android.core is our own phone build (releases/cores/android).
export const REGISTRY_VERSION = 2;

// Licence of each core SaveState uses (read from the core's own licence file,
// docs/engineering/THIRD_PARTY_CORES.md). "nc" = non-commercial: being
// replaced (owner decision 2026-12-10: GPL cores, gaming kept out of paid plans).
export const CORE_LICENCE = {
  fceumm: "GPL-2.0", snes9x: "nc", bsnes: "GPL-3.0", genesis_plus_gx: "nc", picodrive: "nc", smsplus: "GPL-2.0+",
  clownmdemu: "AGPL-3.0", gambatte: "GPL-2.0", mgba: "MPL-2.0", stella: "GPL-2.0", stella2014: "GPL-2.0", prosystem: "GPL-2.0",
  fbneo: "nc", mame2003: "nc", mame2003_plus: "nc", mame: "GPL-2.0", geolith: "BSD-3-Clause",
  mupen64plus_next: "GPL-2.0", parallel_n64: "GPL-2.0", flycast: "GPL-2.0", ppsspp: "GPL-2.0+", pcsx2: "GPL-3.0",
  dolphin: "GPL-2.0+", pcsx_rearmed: "GPL-2.0", melonds: "GPL-3.0", melondsds: "GPL-3.0", desmume: "GPL-2.0", citra: "GPL-2.0+",
  yabause: "GPL-2.0", mednafen_pce: "GPL-2.0", mednafen_pce_fast: "GPL-2.0", handy: "unverified", mednafen_wswan: "GPL-2.0",
};
const V = (tested, note) => ({ status: "verified", tested, note });
const S = (note) => ({ status: "supported", note });
const X = (note) => ({ status: "experimental", note });
const P = (note) => ({ status: "partial", note });
const N = (note) => ({ status: "planned", note });
const U = (note) => ({ status: "unsupported", note });
const NO_BROWSER = U("Too demanding for a browser: plays in the Windows app.");

const RUNTIME = {
  nes: { browser: { core: "fceumm", ...S("Played in the browser in October 2026; not in the 2026-12-09 run.") },
    windows: { core: "fceumm", ...V("2026-11-12") }, android: { core: "fceumm", ...X("Phone build published; untested on a phone.") } },
  snes: { browser: { core: "snes9x", ...V("2026-12-09", "Super Turrican: keys, controller, menu, exit.") },
    windows: { core: "bsnes", ...X("SaveState's GPL build: Super Turrican passes the engine self-test (picture, save states, rewind, run-ahead), 2026-12-10. Published to the host and played over the engine's streaming connection; installed apps switch to it with the next app release.") }, android: { core: "snes9x", ...X() } },
  n64: { browser: { core: "mupen64plus_next", ...V("2026-12-09", "Dr Mario 64, also on a phone-sized touch screen.") },
    windows: { core: "mupen64plus_next", ...V("2026-11-16", "Mario Kart 64.") }, android: { core: "parallel_n64", ...X() } },
  gb: { browser: { core: "gambatte", ...V("2026-12-09", "Super Mario Land, also on a phone-sized touch screen.") },
    windows: { core: "gambatte", ...V("2026-11-12") }, android: { core: "gambatte", ...X() } },
  gba: { browser: { core: "mgba", ...V("2026-12-09", "Pokemon Fire Red.") },
    windows: { core: "mgba", ...V("2026-11-15", "Pokemon Fire Red.") }, android: { core: "mgba", ...X() } },
  nds: { browser: { core: "desmume", ...X("Lower screen by mouse or touch; no test game (all DS entries are missing their files).") },
    windows: { core: "melonds", ...X("SaveState's build (2026-12-13), FreeBIOS without DS BIOS: a small test program shows both screens, save states identical; no test game.") }, android: { core: "melonds", ...X("SaveState's build (2026-12-13): the finger is the stylus on the lower screen, FreeBIOS when no DS BIOS is present; no test game (all DS entries are missing their files).") } },
  "3ds": { browser: NO_BROWSER, windows: { core: "citra", ...X("Built; both 3DS games on the Drive are empty files.") },
    android: { core: "citra", ...X("SaveState's build (2026-12-13), OpenGL ES 3.2; not run on a phone and no test game (both 3DS files are empty). Azahar stays an option when installed.") } },
  gamecube: { browser: NO_BROWSER, windows: { core: "dolphin", ...V("2026-11-16", "Crazy Taxi. GPU-heavy: freezes when another program holds most of the video memory.") },
    android: { core: "dolphin", ...X() } },
  wii: { browser: NO_BROWSER, windows: { core: "dolphin", ...X("Same core as GameCube; no Wii game tested.") }, android: { core: "dolphin", ...X() } },
  wiiu: { browser: NO_BROWSER, windows: { external: "cemu", ...X("No libretro core exists; Cemu is started and captured. No game tested.") }, android: U("No phone emulator.") },
  switch: { browser: NO_BROWSER, windows: { external: "ryujinx", ...P("No libretro core exists; Ryujinx is started and captured. Needs the player's own keys and firmware.") },
    android: U("No phone build SaveState can run.") },
  ps1: { browser: { core: "pcsx_rearmed", ...X("Needs a PS1 BIOS; no PS1 game on the host to test.") },
    windows: { core: "pcsx_rearmed", ...X("Built; no PS1 game to test.") }, android: { core: "pcsx_rearmed", ...X() } },
  ps2: { browser: NO_BROWSER, windows: { core: "pcsx2", ...V("2026-11-16", "Memory cards start unformatted; games ask once.") },
    android: U("The PS2 core runs only on x86 processors.") },
  ps3: { browser: NO_BROWSER, windows: { external: "rpcs3", ...P("No libretro core exists; RPCS3 is started and captured into the app. Uncharted 1, October 2026.") },
    android: U("No phone emulator.") },
  psp: { browser: NO_BROWSER, windows: { core: "ppsspp", ...V("2026-11-16", "Daxter.") }, android: { core: "ppsspp", ...X() } },
  genesis: { browser: { core: "genesis_plus_gx", ...V("2026-12-09", "Aladdin, Tetris.") },
    windows: { core: "clownmdemu", ...X("SaveState's GPL build: Aladdin and Tetris pass the engine self-test, 2026-12-10. Published to the host and played over the engine's streaming connection; installed apps switch to it with the next app release.") }, android: { core: "genesis_plus_gx", ...X() } },
  mastersystem: { browser: { core: "smsplus", ...V("2026-12-10", "SMS Plus GX (GPL): Alex Kidd, Arcade Smash Hits. Game Gear untested.") },
    windows: { core: "smsplus", ...X("SaveState's GPL build: Alex Kidd passes the engine self-test, 2026-12-10. Game Gear untested. Published to the host and played over the engine's streaming connection; installed apps switch to it with the next app release.") }, android: { core: "genesis_plus_gx", ...X() } },
  segacd: { browser: { core: "genesis_plus_gx", ...X("Needs a Sega CD BIOS; no test game.") },
    windows: { core: "clownmdemu", ...X("SaveState's GPL build (needs no BIOS). No test game.") }, android: { core: "genesis_plus_gx", ...X() } },
  saturn: { browser: { core: "yabause", ...U("Published, but too slow in a browser to be offered.") },
    windows: { core: "yabause", ...X("SaveState's build (2026-12-13), HLE BIOS without a Saturn BIOS; loads in the engine; no test game (no Saturn files on this PC).") },
    android: { core: "yabause", ...X("SaveState's build (2026-12-13); no other app needed; not run on a phone.") } },
  dreamcast: { browser: NO_BROWSER, windows: { core: "flycast", ...V("2026-11-12") },
    android: { core: "flycast", ...V("2026-10-28", "Crazy Taxi at 60 fps on a Galaxy S23 FE.") } },
  neogeo: { browser: { core: "fbneo", ...V("2026-12-09", "2020 Super Baseball with neogeo.zip.") },
    windows: { core: "fbneo", ...V("2026-11-12", "Insert a coin with a tap, not a hold.") }, android: { core: "fbneo", ...X() } },
  mame: { browser: { core: "mame2003", byPlatform: { arcade: "fbneo", fbneo: "fbneo", fba: "fbneo" }, ...X("Romsets must match MAME 2003.") },
    windows: { core: "fbneo", ...X("Arcade sets other than Neo Geo untested.") }, android: { core: "mame2003_plus", ...X() } },
  pce: { browser: { core: "mednafen_pce", ...X("Core name fixed 2026-12-09; no test game.") },
    windows: { core: "mednafen_pce_fast", ...X("SaveState's build (2026-12-13): a small test program runs, save states identical; no test game.") },
    android: { core: "mednafen_pce_fast", ...X("SaveState's build (2026-12-13); not run on a phone.") } },
  atari: { browser: { core: "stella2014", byPlatform: { atari7800: "prosystem", "atari 7800": "prosystem" }, ...V("2026-12-09", "Pac-Man (2600). 7800 untested.") },
    windows: { core: "stella", ...V("2026-11-12", "2600.") }, android: { core: "stella2014", ...X("2600 only.") } },
  lynx: { browser: { core: "handy", ...X("No test game.") }, windows: { core: "handy", ...X("SaveState's build (2026-12-13), boots without lynxboot.img; no test game, a small test program runs.") }, android: { core: "handy", ...X("SaveState's build (2026-12-13); not run on a phone.") } },
  xbox: { browser: NO_BROWSER, windows: U("No core SaveState can run; xemu only by hand."), android: U() },
  xbox360: { browser: NO_BROWSER, windows: U("No core SaveState can run; Xenia only by hand."), android: U() },
};
for (const s of SYSTEMS) {
  const r = RUNTIME[s.id] ?? { browser: U(), windows: U(), android: U() };
  const web = r.browser.core && ["verified", "supported", "experimental"].includes(r.browser.status);
  // iPhone, iPad and Mac have no SaveState engine: they play what the browser plays.
  const viaBrowser = web ? { status: r.browser.status === "verified" ? "supported" : r.browser.status, via: "browser", note: "Through the browser player; not tested on a real device." } : U("Needs the Windows or Android app.");
  s.runtime = { ...r, ios: viaBrowser, mac: viaBrowser,
    linux: web ? { ...viaBrowser, note: "Through the browser player. The Linux engine is planned (spec phase 7.6)." } : N("Linux engine not built yet (spec phase 7.6).") };
}

const BY_ID = new Map(SYSTEMS.map((s) => [s.id, s]));
/** The registry entry for a canonical system id (see devices.js norm()). */
export const systemById = (id) => BY_ID.get(id) ?? null;
/** System ids that play inside the browser player. */
export const browserSystems = () => SYSTEMS.filter((s) => s.runtime.browser.core && ["verified", "supported", "experimental"].includes(s.runtime.browser.status)).map((s) => s.id);
/**
 * The EmulatorJS core for a stored platform name, given the canonical id it
 * normalises to; null when the system doesn't play in a browser, undefined
 * when the registry has no entry for it (the player then keeps its own map).
 */
export function browserCoreFor(id, storedPlatform) {
  const sys = BY_ID.get(id);
  if (!sys) return undefined;
  const b = sys.runtime.browser;
  if (!b?.core || !["verified", "supported", "experimental"].includes(b.status)) return null;
  const key = String(storedPlatform ?? "").toLowerCase().trim();
  return b.byPlatform?.[key] ?? b.core;
}
/** Our own Android core per system id. */
export const androidCores = () => Object.fromEntries(SYSTEMS.filter((s) => s.runtime.android.core).map((s) => [s.id, s.runtime.android.core]));

export const PLAY = {
  browser: { label: "Plays in the browser", detail: "Nothing to install. Also runs in the desktop and Android apps." },
  retroarch: { label: "Needs the desktop or Android app", detail: "Runs in RetroArch, which the app sets up for you." },
  standalone: { label: "Needs its own emulator", detail: "Install it on the PC you play on; the app launches it for you." },
};
