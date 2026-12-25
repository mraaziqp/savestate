// NexusEmu Embedded Client Launcher (Electron main process)
//
// Ports the game-play responsibilities of public/client-launcher.ps1 into the
// Electron desktop app itself, so desktop users no longer need to install and
// keep a separate PowerShell background service running. Serves the same HTTP
// API on 127.0.0.1:17373 that the web UI already speaks:
//
//   GET  /health           — liveness + emulator detection summary
//   GET  /preflight        — per-platform readiness (emulator + core)
//   GET  /setup            — full status object (folders + emulator paths)
//   POST /ensure-local     — install RetroArch (winget, Windows) + platform core
//   POST /install-emulator — install a specific emulator (retroarch)
//   POST /cache-rom        — download a ROM into the local ROM folder
//   POST /cache-music      — save a host-library track into the local Music folder
//   POST /launch           — download ROM if needed, then launch the emulator
//                            (engine: true → for RetroArch systems, run it in
//                            SaveState Engine and answer { engine: { port, key,
//                            ready } } so the page plays it in place; falls back
//                            to RetroArch when the engine can't)
//                            (optional netplay: {role, hostAddress, port, nick}
//                            adds RetroArch's --host/--connect args, so netplay
//                            actually runs here instead of on the host)
//   POST /launch-exe       — launch an arbitrary local executable (PC/Steam-less
//                            games tracked only by executablePath — the only
//                            client-side launch path for those; steam://
//                            protocol URIs handle Steam/Epic games separately)
//   POST /config           — update romDirectory / extraRomDirs / emulator paths / host URL
//   POST /rom-scan         — walk romDirectory + extraRomDirs, report ROM file counts
//   POST /pick-folder      — (new, Electron-only) native folder picker; roots
//                            ROMs/cores/bios/saves/states in ONE chosen folder
//   POST /pick-path        — (new, Electron-only) plain native folder/file
//                            dialog, no side effects; used for standalone path
//                            fields (host setup wizard's ROMs/BIOS/exe fields)
//   POST /clone-host-setup — copy a connected host's already-working cores +
//                            BIOS into this client (never touches saves/states)
//
// Deliberately NOT ported: the offline-media endpoints (/offline-*) from the
// PowerShell script — nothing in the web UI calls them anymore.
//
// If port 17373 is already taken (e.g. the legacy PowerShell launcher is still
// installed and running), this module logs and backs off — the UI works the
// same against either implementation.

// Sixteen threads for disk work (Node's default is 4), set before anything
// touches the disk: four reads stuck on a choked drive (E:, 2026-11-11) held
// every other request, the health check included, and every Play failed.
if (!process.env.UV_THREADPOOL_SIZE) process.env.UV_THREADPOOL_SIZE = '16';

const http = require('http');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const zlib = require('zlib');

// NEXUS_LAUNCHER_PORT: a second launcher for tests (the app always uses 17373).
const PORT = Number(process.env.NEXUS_LAUNCHER_PORT) || 17373;
// NEXUS_NO_RETROARCH=1: behave as if RetroArch weren't installed (checks that
// SaveState Engine plays RetroArch-system games on its own).
const NO_RETROARCH = process.env.NEXUS_NO_RETROARCH === '1';
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';

// Node kills the ENTIRE process on an unhandled promise rejection by default
// (has since Node 15) — with dozens of async route handlers in this file,
// one missed .catch() or an unawaited rejected promise anywhere would take
// down the whole HTTP server, not just that one request. That's exactly what
// "the launcher worked, then later showed not running" looks like from the
// outside: nothing crashed loudly, the process just silently stopped
// existing. Logging and surviving here is the same "keep the server alive"
// policy server.ts already uses for its own transient errors.
process.on('uncaughtException', (err) => {
  try { console.error('[client-launcher] uncaught exception (survived):', err && err.stack ? err.stack : err); } catch {}
});
process.on('unhandledRejection', (reason) => {
  try { console.error('[client-launcher] unhandled rejection (survived):', reason); } catch {}
});

// Same root as the PowerShell launcher on Windows so existing installs keep
// their config, ROMs and emulators without re-downloading anything.
function getClientRoot() {
  if (IS_WIN) {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'NexusEmuClient');
  }
  if (IS_MAC) return path.join(os.homedir(), 'Library', 'Application Support', 'NexusEmuClient');
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'NexusEmuClient');
}

const clientRoot = getClientRoot();
const defaultRomDir = path.join(clientRoot, 'ROMs');
const emuRoot = path.join(clientRoot, 'Emulators');
const configPath = path.join(clientRoot, 'launcher-config.json');
const hostUrlFile = path.join(clientRoot, 'preferred-host-url.txt');

function ensureDirSync(p) {
  try { fs.mkdirSync(p, { recursive: true }); } catch { /* best effort */ }
}

// Windows Defender (and Windows Search indexing) routinely holds a transient
// lock on files for a few hundred ms right after they're extracted from an
// archive — a plain fs.renameSync on a freshly-unzipped folder (RetroArch's
// "assets" directory is exactly this: dozens of newly-written files) hits
// that window often enough to be a real, reproducible install failure
// ("EPERM: operation not permitted, rename ..."), not a rare edge case.
// Retries with backoff first (the lock is normally gone within ~1s); if it's
// still locked after that, falls back to a recursive copy + delete-original,
// which succeeds even when a rename genuinely can't (e.g. still-open handle
// preventing the atomic move but not a plain read).
function renameDirWithRetry(src, dest, attempts = 6, delayMs = 300) {
  return new Promise((resolve, reject) => {
    const tryRename = (attemptsLeft) => {
      try {
        fs.renameSync(src, dest);
        resolve();
      } catch (err) {
        if (attemptsLeft <= 1) {
          try {
            fs.cpSync(src, dest, { recursive: true });
            fs.rmSync(src, { recursive: true, force: true });
            resolve();
          } catch (copyErr) {
            reject(copyErr || err);
          }
          return;
        }
        setTimeout(() => tryRename(attemptsLeft - 1), delayMs);
      }
    };
    tryRename(attempts);
  });
}

// ── Config (same JSON schema as the PowerShell launcher) ─────────────────────
function defaultConfig() {
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    clientRoot,
    romDirectory: defaultRomDir,
    // Extra folders/drives (e.g. an existing GameCube ROM collection kept
    // on a separate drive) searched in addition to romDirectory — nothing
    // is ever written here automatically, only read from during launch/
    // cache-rom/scan, so pointing this at an existing library never risks
    // reorganizing or duplicating it.
    extraRomDirs: [],
    emulatorRoot: emuRoot,
    emulators: { retroarch: '', dolphin: '', pcsx2: '', ppsspp: '', cemu: '', rpcs3: '' },
    // Folder sharing — lets this client contribute a local folder (e.g. an
    // existing movie collection) into the host's shared media library
    // without ever copying the files onto the host's own drive. clientId is
    // stable across restarts so the host can recognize returning shares;
    // shareToken gates the LAN-facing share server (see startShareServer)
    // so only requests that know it (i.e. the host, which received it at
    // registration time) can list/read the shared folder.
    clientId: crypto.randomUUID(),
    shareEnabled: false,
    shareFolder: '',
    shareToken: crypto.randomBytes(24).toString('hex'),
  };
}

function loadConfig() {
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const cfg = JSON.parse(raw);
    if (!cfg.emulators) cfg.emulators = {};
    if (!Array.isArray(cfg.extraRomDirs)) cfg.extraRomDirs = [];
    // Backfill fields added after this config file was first created — an
    // existing install must not lose its romDirectory/emulators just because
    // the on-disk JSON predates the folder-sharing feature.
    if (!cfg.clientId) cfg.clientId = crypto.randomUUID();
    if (!cfg.shareToken) cfg.shareToken = crypto.randomBytes(24).toString('hex');
    if (typeof cfg.shareEnabled !== 'boolean') cfg.shareEnabled = false;
    if (typeof cfg.shareFolder !== 'string') cfg.shareFolder = '';
    return cfg;
  } catch {
    const cfg = defaultConfig();
    saveConfig(cfg);
    return cfg;
  }
}

function saveConfig(cfg) {
  ensureDirSync(clientRoot);
  try { fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), 'utf8'); } catch { /* best effort */ }
  return cfg;
}

// Records an emulator's path without clobbering concurrent config writes.
//
// Every installer loads a `cfg` at the top and then spends MINUTES downloading
// and extracting before it saves. Auto-setup runs several of them in sequence,
// so by the time one saves, its in-memory copy is stale — and writing the whole
// object back silently reverts whatever the others recorded in between. That is
// not hypothetical: a real auto-setup run finished with rpcs3 recorded but
// "retroarch": "" despite RetroArch having installed successfully moments
// earlier, which made every RetroArch platform fail at launch with "No emulator
// found". Re-reading immediately before the write keeps each installer's
// contribution to a single key.
//
// `localCfg`, when passed, is the caller's own stale object — refreshed in place
// so the rest of that function keeps seeing an accurate view.
function persistEmulatorPath(configKey, exePath, localCfg) {
  const fresh = loadConfig();
  fresh.emulators = fresh.emulators || {};
  fresh.emulators[configKey] = exePath;
  saveConfig(fresh);
  if (localCfg) localCfg.emulators = fresh.emulators;
  return exePath;
}

function resolveRomDirectory(cfg) {
  const dir = String(cfg.romDirectory || '').trim() || defaultRomDir;
  ensureDirSync(dir);
  return dir;
}

// ── Platform → RetroArch core mapping (parity with client-launcher.ps1) ──────
const PLATFORM_CORES = {
  nes: 'fceumm', famicom: 'fceumm', snes: 'snes9x', n64: 'mupen64plus_next',
  gba: 'mgba', gbc: 'mgba', gb: 'mgba', nds: 'melondsds', '3ds': 'citra',
  ps1: 'pcsx_rearmed', psx: 'pcsx_rearmed', playstation: 'pcsx_rearmed',
  ps2: 'pcsx2', psp: 'ppsspp',
  genesis: 'genesis_plus_gx', megadrive: 'genesis_plus_gx', 'sega genesis': 'genesis_plus_gx',
  gamegear: 'genesis_plus_gx', mastersystem: 'genesis_plus_gx', sms: 'genesis_plus_gx',
  sega32x: 'picodrive', '32x': 'picodrive',
  segacd: 'genesis_plus_gx', 'sega cd': 'genesis_plus_gx',
  dreamcast: 'flycast', 'sega dreamcast': 'flycast', saturn: 'yabause', 'sega saturn': 'yabause',
  pce: 'mednafen_pce', 'pc engine': 'mednafen_pce', turbografx: 'mednafen_pce',
  wonderswan: 'mednafen_wswan', neogeo: 'fbneo', 'neo geo': 'fbneo',
  atari2600: 'stella', 'atari 2600': 'stella', atari7800: 'prosystem', 'atari 7800': 'prosystem',
  lynx: 'mednafen_lynx', mame: 'mame', arcade: 'mame',
  // GameCube/Wii via RetroArch's Dolphin core. Standalone Dolphin is still
  // preferred when present (getEmulatorPath checks it first) — but Dolphin
  // is the one emulator with no automatable install: it publishes no GitHub
  // releases, and dolphin-emu.org returns 403 to programmatic downloads, so
  // every GameCube launch dead-ended on "No emulator found for 'gamecube'".
  // The libretro core IS on the same buildbot every other core comes from
  // (verified: dolphin_libretro.dll.zip, 7.3 MB, HTTP 200), so this reuses
  // the auto-download path that already works instead of needing a new one.
  gamecube: 'dolphin', wii: 'dolphin',
};

// Inside SaveState Engine these consoles run on GPL-licensed cores (2026-12-10,
// the owner: "switch to gpl cores"): Snes9x, Genesis Plus GX and PicoDrive forbid
// commercial use, and SaveState is sold. PLATFORM_CORES above stays as it is: it
// also picks cores for the player's own RetroArch, and the host keys its game
// records on it. In-game saves (.srm) carry over; save states made with the old
// core don't load in the new one (each core refuses another's states).
const ENGINE_CORES = {
  snes: 'bsnes',
  genesis: 'clownmdemu', megadrive: 'clownmdemu', 'sega genesis': 'clownmdemu',
  segacd: 'clownmdemu', 'sega cd': 'clownmdemu',
  mastersystem: 'smsplus', sms: 'smsplus', gamegear: 'smsplus',
  // 2026-12-13: SaveState's own builds, which start without BIOS files (DS on
  // FreeBIOS, Lynx on Handy's emulated boot), instead of libretro's copies.
  nds: 'melonds', 'nintendo ds': 'melonds',
  pce: 'mednafen_pce_fast', 'pc engine': 'mednafen_pce_fast', turbografx: 'mednafen_pce_fast',
  lynx: 'handy',
};
const engineCoreFor = (platKey) => ENGINE_CORES[platKey] || PLATFORM_CORES[platKey];

const CORE_EXT = IS_WIN ? '.dll' : IS_MAC ? '.dylib' : '.so';

// Platforms with no bare-RetroArch fallback — they need a specific standalone
// emulator (Dolphin, PCSX2, etc). Hoisted to module scope so both
// getEmulatorPath() and the /ensure-local handler can see it: ensure-local
// used to unconditionally try to auto-install RetroArch for every platform,
// including these, which never helped a GameCube/PS2/etc launch (RetroArch
// isn't what runs those) and just wasted time before reporting a misleading
// "RetroArch installed" step next to a launch that still couldn't work.
// gamecube/wii are deliberately NOT in this set: they now have a working
// RetroArch core (see PLATFORM_CORES' dolphin entries), so falling back to
// RetroArch is a real, playable path for them rather than the misleading
// dead end it would be for the others. Standalone Dolphin still wins when
// installed — getEmulatorPath() checks it before reaching this fallback.
const STANDALONE_ONLY_PLATFORMS = new Set(['ps2', 'wiiu', 'psp', 'ps3', 'switch', 'xbox', 'xbox360', 'x360']);
// Consoles with a standalone emulator AND a libretro core: the core (in SaveState's engine) wins when present.
// PS2 is back in the engine (2026-11-08): LRPS2 plays fine there (Shrek 2 at
// 640x448 with sound). It had been taken out on the belief that the core was
// broken, but the failure was the engine refusing a BIOS under another name.
// A standalone PCSX2, shown inside SaveState, is only the fallback.
const ENGINE_FIRST = new Set(['gamecube', 'wii', 'ps2', 'psp']);

// Recognized ROM/disc-image extensions for the multi-drive scan — same list
// shape as quickstart-zorin-host.sh's host-side ROM_EXT_REGEX, so a file this
// client finds is one the host would also have recognized as a ROM.
const ROM_EXTENSIONS = new Set([
  '.zip', '.7z', '.chd', '.iso', '.bin', '.cue', '.nes', '.sfc', '.smc',
  '.gba', '.gbc', '.gb', '.n64', '.z64', '.nds', '.3ds', '.pce', '.md',
  '.gen', '.ngp', '.ws', '.wsc', '.sms', '.gg', '.a26', '.a52', '.a78',
  '.j64', '.min', '.vb', '.vec', '.int', '.rvz', '.wbfs', '.gcm', '.wux',
  '.wua', '.xci', '.nsp', '.cso', '.gcz', '.ciso',
]);

// PCSX2 that can actually start a game: with two copies on a PC (an
// installed one in Program Files, a set-up portable one on E:), the one with
// a BIOS wins over the first one found.
function pcsx2BiosDir(exe) {
  const portable = path.join(path.dirname(exe), 'bios');
  if (fs.existsSync(path.join(path.dirname(exe), 'portable.ini')) || fs.existsSync(path.join(path.dirname(exe), 'portable.txt'))) return portable;
  if (dirHasFiles(portable)) return portable;
  return path.join(os.homedir(), 'Documents', 'PCSX2', 'bios');
}
function dirHasFiles(dir) {
  try { return fs.readdirSync(dir).some((n) => /\.(bin|rom\d?|mec|nvm)$/i.test(n) && fs.statSync(path.join(dir, n)).size > 100000); } catch { return false; }
}
function bestPcsx2(candidates) {
  const found = candidates.filter((c) => c && fs.existsSync(c));
  return found.find((c) => dirHasFiles(pcsx2BiosDir(c))) || found[0] || null;
}

function firstExisting(candidates) {
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

// ── Folder sharing — contribute a local folder to the host's media library
// without copying it there. See defaultConfig()'s comment for the shape.
const SHARE_PORT = 17375;
const MEDIA_EXTENSIONS = new Set(['.mp4', '.mkv', '.avi', '.mov', '.m4v', '.webm', '.wmv', '.flv', '.ts']);
const SHARE_SCAN_MAX_DEPTH = 6;
const SHARE_SCAN_MAX_FILES = 20_000;

// First non-internal IPv4 address — this is what gets handed to the host so
// it knows where to reach this machine's share server. Loopback/link-local
// addresses are useless to a host on a different device, so those are
// explicitly skipped rather than accidentally registering an unreachable URL.
function getLanAddress() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const iface of ifaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) return iface.address;
    }
  }
  return null;
}

function listSharedFiles(rootFolder) {
  const out = [];
  const budget = { count: 0 };
  function walk(dir, depth) {
    if (depth > SHARE_SCAN_MAX_DEPTH || budget.count > SHARE_SCAN_MAX_FILES) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (budget.count > SHARE_SCAN_MAX_FILES) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name.startsWith('.')) continue;
        walk(full, depth + 1);
      } else if (entry.isFile()) {
        budget.count++;
        if (!MEDIA_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
        let size = 0;
        try { size = fs.statSync(full).size; } catch { continue; }
        if (size <= 0) continue;
        const rel = path.relative(rootFolder, full).replace(/\\/g, '/');
        out.push({ relPath: rel, name: path.parse(entry.name).name, size });
      }
    }
  }
  walk(rootFolder, 0);
  return out;
}

// Best-effort — the host might be unreachable (offline, wrong URL) or might
// be an older version without this endpoint; either way, sharing must never
// crash the launcher, it just silently doesn't show up in anyone's library
// until the next successful registration.
async function registerShareWithHost(cfg) {
  if (!cfg.shareEnabled || !cfg.shareFolder) return;
  let hostUrl = '';
  try { hostUrl = fs.readFileSync(hostUrlFile, 'utf8').trim(); } catch { return; }
  if (!hostUrl) return;
  const lanIp = getLanAddress();
  if (!lanIp) return;
  const files = listSharedFiles(cfg.shareFolder);
  try {
    await fetch(`${hostUrl.replace(/\/+$/, '')}/api/client-shares/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: cfg.clientId,
        clientName: os.hostname(),
        lanUrl: `http://${lanIp}:${SHARE_PORT}`,
        token: cfg.shareToken,
        files,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch { /* host unreachable — will retry on the next heartbeat */ }
}

// Separate HTTP server, separate (non-default) port, bound to every
// interface rather than just loopback — this is the one piece of this
// launcher that's deliberately reachable from other devices on the network,
// since the whole point is letting the HOST (a different machine) read from
// it. Everything it serves is gated by shareToken (only the host knows this,
// having received it at registration time) and hard-scoped to files inside
// the configured shareFolder — it has no other capability (no launch, no
// config, no arbitrary path access) even if the token leaked to someone else
// on the same LAN.
function startShareServer() {
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const cfg = loadConfig();
      if (!cfg.shareEnabled || !cfg.shareFolder) {
        res.writeHead(404); res.end(); return;
      }
      const token = url.searchParams.get('token');
      if (token !== cfg.shareToken) {
        res.writeHead(403); res.end('Forbidden'); return;
      }

      if (url.pathname === '/shared-list') {
        const files = listSharedFiles(cfg.shareFolder);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, files }));
        return;
      }

      if (url.pathname === '/shared-file') {
        const rel = safeRelativeSubpath(url.searchParams.get('rel') || '');
        if (!rel) { res.writeHead(400); res.end('Bad path'); return; }
        const full = path.join(cfg.shareFolder, rel);
        // safeRelativeSubpath already rejects ".."/absolute escapes, but a
        // symlink inside the shared folder could still point outside it —
        // resolving the real path and re-checking containment closes that.
        let real;
        try { real = fs.realpathSync(full); } catch { res.writeHead(404); res.end(); return; }
        const realRoot = fs.realpathSync(cfg.shareFolder);
        if (!real.startsWith(realRoot + path.sep) && real !== realRoot) {
          res.writeHead(403); res.end('Forbidden'); return;
        }
        let stat;
        try { stat = fs.statSync(real); } catch { res.writeHead(404); res.end(); return; }
        const range = req.headers.range;
        const ext = path.extname(real).toLowerCase();
        const mime = { '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm' }[ext] || 'application/octet-stream';
        if (range) {
          const m = /bytes=(\d*)-(\d*)/.exec(range);
          const start = m && m[1] ? parseInt(m[1], 10) : 0;
          const end = m && m[2] ? parseInt(m[2], 10) : stat.size - 1;
          res.writeHead(206, { 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Content-Type': mime });
          const stream = fs.createReadStream(real, { start, end });
          stream.on('error', () => { try { res.end(); } catch {} });
          req.on('close', () => stream.destroy());
          stream.pipe(res);
        } else {
          res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': mime, 'Accept-Ranges': 'bytes' });
          const stream = fs.createReadStream(real);
          stream.on('error', () => { try { res.end(); } catch {} });
          req.on('close', () => stream.destroy());
          stream.pipe(res);
        }
        return;
      }

      res.writeHead(404); res.end();
    } catch (e) {
      try { res.writeHead(500); res.end(String(e && e.message ? e.message : e)); } catch {}
    }
  });
  server.on('error', (err) => {
    console.warn('[electron] Share server error (folder sharing disabled until restart):', err && err.message ? err.message : err);
  });
  server.listen(SHARE_PORT, '0.0.0.0', () => {
    console.log(`[electron] Share server listening on 0.0.0.0:${SHARE_PORT}`);
  });
  return server;
}

// ── Unpacking downloads ──────────────────────────────────────────────────────
// The launcher installed on a PC is this one file: the adm-zip and 7zip-bin
// modules it used are not there, so every core download and every copy of an
// emulator from the host stopped with "Cannot find module 'adm-zip'" (seen
// 2026-10-17 in Set up games). Now:
//   .zip -> adm-zip if present, else Windows' own tar.exe (Windows 10 1803+),
//           else PowerShell's Expand-Archive; `unzip` elsewhere.
//   .7z  -> 7zip-bin if present, else 7-Zip's official standalone 7zr.exe,
//           fetched once from 7-Zip's GitHub releases and checked by SHA-256.
function tryRequire(name) { try { return require(name); } catch { return null; } }
const SEVEN_ZR = {
  url: 'https://github.com/ip7z/7zip/releases/download/24.09/7zr.exe',
  sha256: 'd2c0045523cf053a6b43f9315e9672fc2535f06aeadd4ffa53c729cd8b2b6dfe',
};
async function extractZip(src, dest) {
  ensureDirSync(dest);
  const AdmZip = tryRequire('adm-zip');
  if (AdmZip) { new AdmZip(src).extractAllTo(dest, true); return; }
  let file = src;
  let tmp = null;
  if (Buffer.isBuffer(src)) {
    tmp = path.join(os.tmpdir(), `nx-unpack-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`);
    await fsp.writeFile(tmp, src);
    file = tmp;
  }
  try {
    let r;
    if (IS_WIN) {
      r = await runProcess(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', file, '-C', dest], 600_000);
      if (r.code !== 0) {
        const q = (s) => String(s).replace(/'/g, "''");
        r = await runProcess('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `Expand-Archive -LiteralPath '${q(file)}' -DestinationPath '${q(dest)}' -Force`], 600_000);
      }
    } else {
      r = await runProcess('unzip', ['-o', '-q', file, '-d', dest], 600_000);
    }
    if (r.code !== 0) throw new Error(`Could not unpack the download${r.stderr ? `: ${String(r.stderr).slice(0, 200)}` : ''}`);
  } finally {
    if (tmp) fs.rmSync(tmp, { force: true });
  }
}
let sevenZrReady = null;
function get7z() {
  const bin = tryRequire('7zip-bin');
  if (bin && bin.path7za && fs.existsSync(bin.path7za)) return Promise.resolve(bin.path7za);
  if (!IS_WIN) return Promise.resolve('7z');
  sevenZrReady ??= (async () => {
    const exe = path.join(clientRoot, 'tools', '7zr.exe');
    const sha = (buf) => require('crypto').createHash('sha256').update(buf).digest('hex');
    if (fs.existsSync(exe) && sha(fs.readFileSync(exe)) === SEVEN_ZR.sha256) return exe;
    const res = await fetch(SEVEN_ZR.url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`Could not get 7-Zip to unpack the download (HTTP ${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (sha(buf) !== SEVEN_ZR.sha256) throw new Error('The 7-Zip download did not match its checksum; not using it.');
    ensureDirSync(path.dirname(exe));
    await fsp.writeFile(exe, buf);
    return exe;
  })().catch((e) => { sevenZrReady = null; throw e; });
  return sevenZrReady;
}
async function extract7z(file, dest) {
  ensureDirSync(dest);
  const bin = await get7z();
  const { code, stderr } = await runProcess(bin, ['x', file, `-o${dest}`, '-y'], 600_000);
  if (code !== 0) throw new Error(`Could not unpack ${path.basename(file)} (exit ${code}${stderr ? `: ${String(stderr).slice(0, 200)}` : ''})`);
}
// Emulators people unpack themselves usually sit at the top of a drive
// (E:\RPCS3, D:\PCSX2): look there too, not only in the default folders.
const DRIVE_LETTERS = IS_WIN ? 'CDEFGHIJ'.split('') : [];
const onDrives = (...rel) => DRIVE_LETTERS.flatMap((d) => [path.join(`${d}:\\`, ...rel), path.join(`${d}:\\`, 'Emulators', ...rel)]);

function getEmulatorPath(platform, opts = {}) {
  const cfg = loadConfig();
  const p = String(platform || '').toLowerCase();
  const home = os.homedir();

  // The portable installers write into <emulationRoot>/emulators/<Name>/ (see
  // installRetroArchWindowsPortable / installPCSX2WindowsPortable), which is
  // NOT the same place as emuRoot (<clientRoot>/Emulators). That left the
  // config entry as the only way to find a freshly-installed emulator — so any
  // hiccup writing it (a stale config overwriting the path, a failed save)
  // produced "No emulator found" for an emulator sitting right there on disk.
  // Searching the real install location too makes lookup self-healing.
  // Three real locations, because two different mechanisms install emulators:
  //   <emulationRoot>/emulators/<Name>  — the portable installers
  //   <emulationRoot>/<Name>            — performCloneHostSetup's clone targets
  //   <clientRoot>/Emulators/<Name>     — the original/legacy layout
  const emuDirs = [
    cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : null,
    cfg.emulationRoot || null,
    emuRoot,
  ].filter(Boolean);
  const inEmuDirs = (...rel) => emuDirs.map((d) => path.join(d, ...rel));

  const retro = firstExisting(IS_WIN ? [
    cfg.emulators?.retroarch,
    ...inEmuDirs('RetroArch', 'retroarch.exe'),
    path.join(emuRoot, 'RetroArch', 'retroarch.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'RetroArch', 'retroarch.exe'),
    // Default of the official installer (and `winget install Libretro.RetroArch`).
    'C:\\RetroArch-Win64\\retroarch.exe',
    'C:\\RetroArch\\retroarch.exe',
    ...onDrives('RetroArch-Win64', 'retroarch.exe'), ...onDrives('RetroArch', 'retroarch.exe'),
    'C:\\Program Files\\RetroArch-Win64\\retroarch.exe',
    'C:\\Program Files (x86)\\RetroArch-Win64\\retroarch.exe',
  ] : IS_MAC ? [
    cfg.emulators?.retroarch,
    '/Applications/RetroArch.app/Contents/MacOS/RetroArch',
    path.join(home, 'Applications', 'RetroArch.app', 'Contents', 'MacOS', 'RetroArch'),
  ] : [
    cfg.emulators?.retroarch,
    ...inEmuDirs('RetroArch', 'squashfs-root', 'usr', 'bin', 'retroarch'),
    ...inEmuDirs('RetroArch', 'retroarch'),
    ...inEmuDirs('RetroArch', 'RetroArch-Linux-x86_64.AppImage'),
    ...inEmuDirs('RetroArch', 'RetroArch.AppImage'),
    path.join(emuRoot, 'RetroArch', 'squashfs-root', 'usr', 'bin', 'retroarch'),
    path.join(emuRoot, 'RetroArch', 'retroarch'),
    path.join(emuRoot, 'RetroArch', 'RetroArch-Linux-x86_64.AppImage'),
    path.join(emuRoot, 'RetroArch', 'RetroArch.AppImage'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'org.libretro.RetroArch'),
    '/usr/bin/retroarch',
    '/usr/local/bin/retroarch',
    '/snap/bin/retroarch',
    '/var/lib/flatpak/exports/bin/org.libretro.RetroArch',
  ]);

  const dolphin = firstExisting(IS_WIN ? [
    cfg.emulators?.dolphin,
    ...inEmuDirs('Dolphin', 'Dolphin.exe'),
    path.join(emuRoot, 'Dolphin', 'Dolphin.exe'),
    // Default of the official installer.
    'C:\\Program Files\\Dolphin-x64\\Dolphin.exe',
    'C:\\Program Files\\Dolphin\\Dolphin.exe',
    'C:\\Program Files\\Dolphin Emulator\\Dolphin.exe',
  ] : IS_MAC ? [
    cfg.emulators?.dolphin,
    '/Applications/Dolphin.app/Contents/MacOS/Dolphin',
  ] : [
    cfg.emulators?.dolphin,
    ...inEmuDirs('Dolphin', 'dolphin-emu'),
    ...inEmuDirs('Dolphin', 'Dolphin.AppImage'),
    ...inEmuDirs('Dolphin', 'dolphin.AppImage'),
    path.join(emuRoot, 'Dolphin', 'dolphin-emu'),
    path.join(emuRoot, 'Dolphin', 'Dolphin.AppImage'),
    path.join(emuRoot, 'Dolphin', 'dolphin.AppImage'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'org.DolphinEmu.dolphin-emu'),
    '/usr/bin/dolphin-emu',
    '/snap/bin/dolphin-emulator',
    '/var/lib/flatpak/exports/bin/org.DolphinEmu.dolphin-emu',
  ]);

  const pcsx2 = (IS_WIN ? bestPcsx2 : firstExisting)(IS_WIN ? [
    cfg.emulators?.pcsx2,
    ...inEmuDirs('PCSX2', 'pcsx2-qt.exe'),
    path.join(emuRoot, 'PCSX2', 'pcsx2-qt.exe'),
    ...inEmuDirs('PCSX2', 'pcsx2.exe'),
    path.join(emuRoot, 'PCSX2', 'pcsx2.exe'),
    'C:\\Program Files\\PCSX2\\pcsx2-qt.exe',
    ...onDrives('PCSX2', 'pcsx2-qt.exe'),
  ] : IS_MAC ? [
    cfg.emulators?.pcsx2,
    '/Applications/PCSX2.app/Contents/MacOS/PCSX2',
  ] : [
    cfg.emulators?.pcsx2,
    ...inEmuDirs('PCSX2', 'pcsx2-qt'),
    ...inEmuDirs('PCSX2', 'pcsx2'),
    ...inEmuDirs('PCSX2', 'PCSX2.AppImage'),
    ...inEmuDirs('PCSX2', 'pcsx2.AppImage'),
    path.join(emuRoot, 'PCSX2', 'pcsx2-qt'),
    path.join(emuRoot, 'PCSX2', 'pcsx2'),
    path.join(emuRoot, 'PCSX2', 'PCSX2.AppImage'),
    path.join(emuRoot, 'PCSX2', 'pcsx2.AppImage'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'net.pcsx2.PCSX2'),
    '/usr/bin/pcsx2',
    '/usr/bin/pcsx2-qt',
    '/snap/bin/pcsx2',
    '/var/lib/flatpak/exports/bin/net.pcsx2.PCSX2',
  ]);

  const ppsspp = firstExisting(IS_WIN ? [
    cfg.emulators?.ppsspp,
    ...inEmuDirs('PPSSPP', 'PPSSPPWindows64.exe'),
    path.join(emuRoot, 'PPSSPP', 'PPSSPPWindows64.exe'),
    'C:\\Program Files\\PPSSPP\\PPSSPPWindows64.exe',
  ] : [
    cfg.emulators?.ppsspp,
    ...inEmuDirs('PPSSPP', 'PPSSPPSDL'),
    ...inEmuDirs('PPSSPP', 'PPSSPP.AppImage'),
    ...inEmuDirs('PPSSPP', 'ppsspp'),
    path.join(emuRoot, 'PPSSPP', 'PPSSPPSDL'),
    path.join(emuRoot, 'PPSSPP', 'PPSSPP.AppImage'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'org.ppsspp.PPSSPP'),
    '/usr/bin/ppsspp',
    '/usr/bin/PPSSPPSDL',
    '/snap/bin/ppsspp-emu.ppsspp-sdl',
    '/var/lib/flatpak/exports/bin/org.ppsspp.PPSSPP',
  ]);

  const rpcs3 = firstExisting(IS_WIN ? [
    cfg.emulators?.rpcs3,
    ...inEmuDirs('RPCS3', 'rpcs3.exe'),
    path.join(emuRoot, 'RPCS3', 'rpcs3.exe'),
    path.join(emuRoot, 'RCPS3', 'rpcs3.exe'),
    'C:\\RPCS3\\rpcs3.exe',
    ...onDrives('RPCS3', 'rpcs3.exe'),
    'C:\\Program Files\\RPCS3\\rpcs3.exe',
    path.join(process.env.LOCALAPPDATA || '', 'rpcs3', 'rpcs3.exe'),
  ] : [
    cfg.emulators?.rpcs3,
    ...inEmuDirs('RPCS3', 'rpcs3'),
    ...inEmuDirs('RPCS3', 'RPCS3.AppImage'),
    ...inEmuDirs('RPCS3', 'rpcs3.AppImage'),
    path.join(emuRoot, 'RPCS3', 'rpcs3'),
    path.join(emuRoot, 'RPCS3', 'RPCS3.AppImage'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'net.rpcs3.RPCS3'),
    '/usr/bin/rpcs3',
    '/snap/bin/rpcs3',
    '/var/lib/flatpak/exports/bin/net.rpcs3.RPCS3',
  ]);

  const switchEmu = firstExisting(IS_WIN ? [
    cfg.emulators?.eden, cfg.emulators?.ryujinx,
    // The Switch clone target writes to <emulationRoot>/Switch/ (see
    // STANDALONE_TARGETS' folder), so probe both that and the emulators/ tree.
    ...inEmuDirs('Eden', 'eden.exe'),
    ...inEmuDirs('Ryujinx', 'Ryujinx.exe'),
    ...(cfg.emulationRoot ? [
      path.join(cfg.emulationRoot, 'Switch', 'eden.exe'),
      path.join(cfg.emulationRoot, 'Switch', 'Ryujinx.exe'),
    ] : []),
    path.join(emuRoot, 'Eden', 'eden.exe'),
    path.join(emuRoot, 'Ryujinx', 'Ryujinx.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Eden', 'eden.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Ryujinx', 'Ryujinx.exe'),
    ...onDrives('Ryujinx', 'Ryujinx.exe'), ...onDrives('Eden', 'eden.exe'),
  ] : [
    cfg.emulators?.eden, cfg.emulators?.ryujinx,
    ...inEmuDirs('Eden', 'eden'),
    ...inEmuDirs('Eden', 'Eden.AppImage'),
    ...inEmuDirs('Ryujinx', 'Ryujinx'),
    ...inEmuDirs('Ryujinx', 'Ryujinx.AppImage'),
    path.join(emuRoot, 'Eden', 'eden'),
    path.join(emuRoot, 'Ryujinx', 'Ryujinx'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'dev.eden_emu.eden'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'io.github.ryubing.Ryujinx'),
    '/usr/bin/eden', '/usr/bin/ryujinx',
    '/var/lib/flatpak/exports/bin/dev.eden_emu.eden',
    '/var/lib/flatpak/exports/bin/io.github.ryubing.Ryujinx',
  ]);

  const cemu = firstExisting(IS_WIN ? [
    cfg.emulators?.cemu,
    ...inEmuDirs('Cemu', 'Cemu.exe'),
    path.join(emuRoot, 'Cemu', 'Cemu.exe'),
    'C:\\Cemu\\Cemu.exe',
    'C:\\Program Files\\Cemu\\Cemu.exe',
  ] : [
    cfg.emulators?.cemu,
    ...inEmuDirs('Cemu', 'cemu'),
    ...inEmuDirs('Cemu', 'Cemu.AppImage'),
    path.join(emuRoot, 'Cemu', 'cemu'),
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'info.cemu.Cemu'),
    '/usr/bin/cemu',
    '/var/lib/flatpak/exports/bin/info.cemu.Cemu',
  ]);

  // Xbox / Xbox 360. Both are already declared in the server's platform
  // registry and in its STANDALONE_LAUNCHERS, and the host can launch them —
  // but this client-side resolver never knew about them, so an Xbox or 360
  // game could not be launched locally on a client machine at all. It fell
  // through to the `retro` branch, and since neither is a RetroArch platform
  // the launch reported no emulator. Xenia is Windows-only upstream; on Linux
  // it runs under Proton/Wine, so only an explicitly-configured path is
  // honoured there rather than guessing at a wrapper.
  const xemu = firstExisting(IS_WIN ? [
    cfg.emulators?.xemu,
    ...inEmuDirs('xemu', 'xemu.exe'),
    path.join(emuRoot, 'xemu', 'xemu.exe'),
    'C:\\xemu\\xemu.exe',
    'C:\\Program Files\\xemu\\xemu.exe',
  ] : [
    cfg.emulators?.xemu,
    '/usr/bin/xemu',
    '/snap/bin/xemu',
    '/var/lib/flatpak/exports/bin/app.xemu.xemu',
    path.join(home, '.local', 'share', 'flatpak', 'exports', 'bin', 'app.xemu.xemu'),
  ]);

  const xenia = firstExisting(IS_WIN ? [
    cfg.emulators?.xenia,
    ...inEmuDirs('Xenia', 'xenia.exe'),
    ...inEmuDirs('Xenia', 'xenia_canary.exe'),
    path.join(emuRoot, 'Xenia', 'xenia.exe'),
    path.join(emuRoot, 'Xenia', 'xenia_canary.exe'),
    'C:\\Xenia\\xenia.exe',
  ] : [
    cfg.emulators?.xenia,
  ]);

  // SaveState's own engine first (2026-10-28, the owner: no outside emulators):
  // GameCube, Wii, PS2 and PSP run in the engine on RetroArch's core when this
  // PC has it; the standalone programs are only the fallback. Before this, an
  // installed PCSX2 or Dolphin always won, so those games opened outside the app.
  if (retro && !NO_RETROARCH && !opts.noRetroArch && ENGINE_FIRST.has(p)) {
    const core = PLATFORM_CORES[p];
    if (core && fs.existsSync(path.join(path.dirname(retro), 'cores', `${core}_libretro${CORE_EXT}`))) return retro;
  }
  if ((p === 'gamecube' || p === 'wii') && dolphin) return dolphin;
  if (p === 'wiiu' && cemu) return cemu;
  if (p === 'ps2' && pcsx2) return pcsx2;
  if (p === 'psp' && ppsspp) return ppsspp;
  if (p === 'ps3' && rpcs3) return rpcs3;
  if (p === 'switch' && switchEmu) return switchEmu;
  if (p === 'xbox' && xemu) return xemu;
  if ((p === 'xbox360' || p === 'x360') && xenia) return xenia;
  // Platforms that need a dedicated standalone emulator must NOT fall back to
  // bare RetroArch — this used to return `retro` unconditionally for every
  // platform, so preflight/health checks reported e.g. "PS2 ready" purely
  // because RetroArch was installed, with no PS2-capable core or emulator
  // anywhere. Launching then either opened RetroArch with no core loaded or
  // crashed, while the UI had already claimed everything was ready.
  if (retro && !opts.noRetroArch && !STANDALONE_ONLY_PLATFORMS.has(p) && !NO_RETROARCH) return retro;
  return null;
}

function isRetroArch(emuPath) {
  const base = path.basename(emuPath || '').toLowerCase();
  // The AppImage names count too: getEmulatorPath() finds them, and taken
  // for a standalone emulator they launched with no core (RetroArch's menu).
  return base === 'retroarch.exe' || base === 'retroarch' || base === 'org.libretro.retroarch' || /^retroarch(-linux-x86_64)?(\.appimage)?$/.test(base);
}

function getCoreDirs(retroarchPath) {
  const dirs = [path.join(path.dirname(retroarchPath), 'cores')];
  // /pick-folder (the native folder picker — see handleLaunch's caller)
  // creates a `cores` subfolder under whatever root the user chose, but
  // nothing ever looked there — cores placed/downloaded into it were
  // orphaned. Check it first since an explicit user choice should win.
  const cfg = loadConfig();
  if (cfg.emulationRoot) dirs.unshift(path.join(cfg.emulationRoot, 'cores'));
  const home = os.homedir();
  if (IS_WIN) {
    dirs.push(path.join(process.env.APPDATA || '', 'RetroArch', 'cores'));
  } else if (IS_MAC) {
    dirs.push(path.join(home, 'Library', 'Application Support', 'RetroArch', 'cores'));
  } else {
    // Order matters, and it depends on HOW RetroArch was installed. A
    // snap-confined RetroArch cannot read ~/.config/retroarch at all (snap's
    // `home` interface excludes hidden directories), and a flatpak one reads
    // its own ~/.var/app tree — so listing ~/.config first meant a core
    // downloaded there was reported as found (preflight checks every dir) and
    // then handed to an emulator that could not open it: "core installed,
    // ready to play", followed by a launch that silently does nothing. Put
    // the dir the running RetroArch can actually read first.
    const plainDir  = path.join(home, '.config', 'retroarch', 'cores');
    const snapDir   = path.join(home, 'snap', 'retroarch', 'current', '.config', 'retroarch', 'cores');
    const flatpakDir = path.join(home, '.var', 'app', 'org.libretro.RetroArch', 'config', 'retroarch', 'cores');
    const rp = String(retroarchPath || '');
    if (rp.includes('/snap/')) dirs.push(snapDir, plainDir, flatpakDir);
    else if (/flatpak|org\.libretro\.retroarch/i.test(rp)) dirs.push(flatpakDir, plainDir, snapDir);
    else dirs.push(plainDir, snapDir, flatpakDir);
  }
  return dirs;
}

function getCorePath(retroarchPath, platform) {
  const p = String(platform || '').toLowerCase();
  const coreId = PLATFORM_CORES[p];
  if (!coreId) return null;
  return firstExisting(getCoreDirs(retroarchPath).map(d => path.join(d, `${coreId}_libretro${CORE_EXT}`)));
}

// ── Installers ────────────────────────────────────────────────────────────────
// Returns { code, stderr } — stderr used to be discarded entirely
// (stdio:'ignore'), so a winget failure only ever surfaced as a bare exit
// code with no explanation (e.g. "exit 2316632107", one of winget's own
// HRESULT-style codes) and no way to tell the user what actually went wrong.
function runProcess(cmd, args, timeoutMs, spawnOpts) {
  return new Promise((resolve) => {
    let done = false;
    const chunks = [];
    const finish = (code) => {
      if (done) return;
      done = true;
      resolve({ code, stderr: Buffer.concat(chunks).toString('utf8').trim().slice(0, 600) });
    };
    try {
      const child = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true, ...spawnOpts });
      child.stderr?.on('data', (d) => { if (chunks.length < 20) chunks.push(d); });
      const t = setTimeout(() => { try { child.kill(); } catch { } finish(-2); }, timeoutMs);
      child.on('exit', (code) => { clearTimeout(t); finish(code ?? -1); });
      child.on('error', (err) => { clearTimeout(t); chunks.push(Buffer.from(String(err && err.message ? err.message : err))); finish(-1); });
    } catch (e) {
      chunks.push(Buffer.from(String(e && e.message ? e.message : e)));
      finish(-1);
    }
  });
}

// sha256 of a file's contents — mirrors server.ts's sha256File(), used to
// verify a cloned core/BIOS file actually matches what the host's manifest
// said it should be, instead of trusting that "the zip extracted without
// throwing" means the file is intact.
async function sha256File(filePath) {
  try {
    const buf = await fsp.readFile(filePath);
    return crypto.createHash('sha256').update(buf).digest('hex');
  } catch {
    return null;
  }
}

// Checks every file the manifest listed hashes for; returns the filenames
// whose on-disk hash doesn't match (missing entirely counts as a mismatch).
async function verifyClonedHashes(dir, hashes) {
  const bad = [];
  for (const [name, expected] of Object.entries(hashes || {})) {
    const actual = await sha256File(path.join(dir, name));
    if (actual !== expected) bad.push(name);
  }
  return bad;
}

// Inverse of verifyClonedHashes — the filenames that are ALREADY present and
// correct, so the caller can tell the host's export endpoint to skip
// re-sending them (see `skip` param on fetchExtractAndVerify below).
async function findAlreadyGoodFiles(dir, hashes) {
  const good = [];
  for (const [name, expected] of Object.entries(hashes || {})) {
    const actual = await sha256File(path.join(dir, name));
    if (actual === expected) good.push(name);
  }
  return good;
}

// The buildbot's "stable" tree only keeps the most recent handful of
// releases — a hardcoded version number (this used to be a literal "1.19.1"
// right below) silently goes stale as new stable releases ship and old ones
// get pruned, turning the stable-fallback download into a permanent 404 with
// no obvious cause ("RetroArch download failed (HTTP 404 at .../1.19.1/...)").
// server.ts already carries this exact fix (getLatestRetroArchStableVersion) —
// this is a straight port of it, since this file has its own independent copy
// of the RetroArch-install logic that never got the same fix applied.
let _cachedStableVersion = null;
async function getLatestRetroArchStableVersion() {
  const FALLBACK = '1.22.2';
  if (_cachedStableVersion && Date.now() - _cachedStableVersion.ts < 24 * 3600_000) {
    return _cachedStableVersion.version;
  }
  try {
    const r = await fetch('https://buildbot.libretro.com/stable/', { signal: AbortSignal.timeout(8000) });
    const html = await r.text();
    const versions = [...html.matchAll(/stable\/(\d+\.\d+\.\d+)\//g)].map((m) => m[1]);
    if (versions.length > 0) {
      versions.sort((a, b) => {
        const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
        for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) return pa[i] - pb[i]; }
        return 0;
      });
      const latest = versions[versions.length - 1];
      _cachedStableVersion = { version: latest, ts: Date.now() };
      return latest;
    }
  } catch { /* offline or buildbot unreachable — use the last-known-good fallback */ }
  return FALLBACK;
}

// Windows portable install, mirroring installRetroArchLinuxPortable's shape.
// Installs into <emulationRoot>/emulators/RetroArch when the user has picked
// a folder (POST /pick-folder) — winget instead installs system-wide and
// ignores that choice entirely, which is exactly the "pick once, always
// reused" gap this fixes. Falls back to emuRoot (the fixed clientRoot
// default) only when no folder has been picked yet.
//
// As of 2026 the buildbot no longer ships a plain RetroArch.zip for Windows
// at all (only RetroArch.7z, RetroArch-Win64-setup.exe, RetroArch_cores.7z) —
// requesting the old .zip URL 404s unconditionally, independent of (and on
// top of) the version-staleness bug this function already had fixed. Uses
// the same 7zip-bin-backed extraction as installRetroArchLinuxPortable
// instead of adm-zip, which can't open 7z archives.
async function installRetroArchWindowsPortable() {
  const cfg = loadConfig();
  const installRoot = path.join(cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : emuRoot, 'RetroArch');
  ensureDirSync(installRoot);
  const downloadDir = path.join(installRoot, '_download');
  ensureDirSync(downloadDir);
  const archivePath = path.join(downloadDir, 'RetroArch.7z');

  const stableVersion = await getLatestRetroArchStableVersion();
  const urls = [
    'https://buildbot.libretro.com/nightly/windows/x86_64/RetroArch.7z',
    `https://buildbot.libretro.com/stable/${stableVersion}/windows/x86_64/RetroArch.7z`,
  ];
  let downloaded = false;
  // Collects every attempt's failure, not just the last one — with a single
  // overwritten `lastErr`, a failure on the FIRST (nightly) URL was silently
  // discarded the moment the second (stable) URL also failed, leaving the
  // shown error looking like only the stable download had a problem when the
  // nightly one may have failed for an entirely different, unreported reason.
  const errors = [];
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) { errors.push(`HTTP ${res.status} at ${url}`); continue; }
      await fsp.writeFile(archivePath, Buffer.from(await res.arrayBuffer()));
      downloaded = true;
      break;
    } catch (e) { errors.push(`${String(e && e.message ? e.message : e)} at ${url}`); }
  }
  if (!downloaded) throw new Error(`RetroArch download failed (${errors.join('; ') || 'no source succeeded'})`);

  await extract7z(archivePath, downloadDir);
  fs.rmSync(archivePath, { force: true });

  const findExe = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { const found = findExe(full); if (found) return found; }
      else if (entry.name.toLowerCase() === 'retroarch.exe') return full;
    }
    return null;
  };
  const extractedExe = findExe(downloadDir);
  if (!extractedExe) throw new Error('RetroArch.7z extracted but retroarch.exe was not found');

  // Move the extracted tree up out of the _download subfolder into installRoot.
  // renameDirWithRetry (not a plain fs.renameSync) — Defender/Search indexing
  // routinely holds a brief lock on files right after extraction (the
  // "assets" folder especially, since it's dozens of freshly-written files),
  // which turned this into a reproducible EPERM install failure rather than
  // a rare fluke. See its own comment for the retry+copy-fallback strategy.
  const extractedDir = path.dirname(extractedExe);
  for (const entry of fs.readdirSync(extractedDir)) {
    try {
      await renameDirWithRetry(path.join(extractedDir, entry), path.join(installRoot, entry));
    } catch (e) {
      throw new Error(`Could not move extracted "${entry}" into place: ${e && e.message ? e.message : e}`);
    }
  }
  fs.rmSync(downloadDir, { recursive: true, force: true });

  const exePath = path.join(installRoot, 'retroarch.exe');
  if (!fs.existsSync(exePath)) throw new Error('RetroArch extracted but retroarch.exe is missing from the final location');

  // Persist so getEmulatorPath() finds it via its existing cfg.emulators.retroarch
  // override slot — no new candidate path needed, just wire the config through.
  return persistEmulatorPath('retroarch', exePath, cfg);
}

// Standalone-emulator platforms (PS2, GameCube, PS3, PSP, Wii U) have never
// had any auto-install path — handleLaunch just failed outright with "No
// emulator found", telling the user to place one manually. That's a real
// gap in "auto setup ... play any game": RetroArch auto-installs, but a PS2
// game (the single most common standalone-emulator case) never did. This
// covers PCSX2 the same way installRetroArchWindowsPortable covers
// RetroArch — a portable 7z build, no GUI installer, queried from GitHub's
// release API each time so the URL never goes stale.
let _cachedPcsx2ReleaseAsset = null;
async function getLatestPcsx2WindowsAssetUrl() {
  if (_cachedPcsx2ReleaseAsset && Date.now() - _cachedPcsx2ReleaseAsset.ts < 24 * 3600_000) {
    return _cachedPcsx2ReleaseAsset.url;
  }
  const res = await fetch('https://api.github.com/repos/PCSX2/pcsx2/releases/latest', {
    headers: { 'User-Agent': 'NexusEmuLauncher' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`GitHub API returned HTTP ${res.status}`);
  const data = await res.json();
  const asset = (data.assets || []).find((a) => /windows-x64-Qt\.7z$/i.test(a.name || ''));
  if (!asset) throw new Error('Could not find a windows-x64-Qt.7z asset in the latest PCSX2 release');
  _cachedPcsx2ReleaseAsset = { url: asset.browser_download_url, ts: Date.now() };
  return asset.browser_download_url;
}

async function installPCSX2WindowsPortable() {
  const cfg = loadConfig();
  const installRoot = path.join(cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : emuRoot, 'PCSX2');
  ensureDirSync(installRoot);
  const downloadDir = path.join(installRoot, '_download');
  ensureDirSync(downloadDir);
  const archivePath = path.join(downloadDir, 'PCSX2.7z');

  const url = await getLatestPcsx2WindowsAssetUrl();
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`PCSX2 download failed (HTTP ${res.status} at ${url})`);
  await fsp.writeFile(archivePath, Buffer.from(await res.arrayBuffer()));

  await extract7z(archivePath, downloadDir);
  fs.rmSync(archivePath, { force: true });

  const findExe = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { const found = findExe(full); if (found) return found; }
      else if (entry.name.toLowerCase() === 'pcsx2-qt.exe') return full;
    }
    return null;
  };
  const extractedExe = findExe(downloadDir);
  if (!extractedExe) throw new Error('PCSX2.7z extracted but pcsx2-qt.exe was not found inside it');

  // Same Defender-lock-tolerant move as RetroArch's install — see
  // renameDirWithRetry's own comment for why a plain rename isn't enough.
  const extractedDir = path.dirname(extractedExe);
  for (const entry of fs.readdirSync(extractedDir)) {
    try {
      await renameDirWithRetry(path.join(extractedDir, entry), path.join(installRoot, entry));
    } catch (e) {
      throw new Error(`Could not move extracted "${entry}" into place: ${e && e.message ? e.message : e}`);
    }
  }
  fs.rmSync(downloadDir, { recursive: true, force: true });

  const exePath = path.join(installRoot, 'pcsx2-qt.exe');
  if (!fs.existsSync(exePath)) throw new Error('PCSX2 extracted but pcsx2-qt.exe is missing from the final location');

  // Portable mode (an empty portable.ini next to the exe) makes PCSX2 look
  // for its bios/ folder inside its OWN install directory instead of
  // %USERPROFILE%\Documents\PCSX2 — without this, a BIOS already cloned
  // from the host into cfg.emulationRoot/bios (see /clone-host-setup) is
  // completely invisible to a freshly-installed PCSX2, which still shows
  // its first-run "PCSX2 requires a PS2 BIOS" wizard even though the client
  // already has one. Copying (not symlinking) into the portable bios/
  // folder is deliberate: it survives PCSX2 rewriting its own config, and
  // doesn't depend on Windows symlink privileges being available.
  try {
    fs.writeFileSync(path.join(installRoot, 'portable.ini'), '', 'utf8');
    const sourceBiosDir = cfg.emulationRoot ? path.join(cfg.emulationRoot, 'bios') : null;
    let biosFilename = null;
    if (sourceBiosDir && fs.existsSync(sourceBiosDir)) {
      const destBiosDir = path.join(installRoot, 'bios');
      ensureDirSync(destBiosDir);
      for (const entry of fs.readdirSync(sourceBiosDir)) {
        const src = path.join(sourceBiosDir, entry);
        if (fs.statSync(src).isFile()) {
          fs.copyFileSync(src, path.join(destBiosDir, entry));
          // A real PS2 BIOS dump is a multi-MB .bin; its .mec/.nvm siblings
          // are a few bytes each and aren't the BIOS image PCSX2 wants
          // selected — only match those so a mixed bios/ folder doesn't
          // pick the wrong (tiny, non-bootable) file as "the" BIOS.
          if (/\.bin$/i.test(entry) && !biosFilename) biosFilename = entry;
        }
      }
    }

    // PCSX2 correctly auto-detects a BIOS placed in bios/ (confirmed: its
    // own generated ini picks the right [Filenames] BIOS= entry on its
    // very first run) — but that first run still shows its "PCSX2 requires
    // a PS2 BIOS" setup wizard regardless, because SetupWizardIncomplete
    // only ever flips to false once a human clicks through it manually.
    // Since the BIOS is already known-good at this point, pre-seeding a
    // minimal ini with the wizard already marked complete (and the BIOS
    // pre-selected) skips a dead-end dialog for something that's already
    // fully configured. PCSX2 fills in every other key with its own
    // defaults on first run — an ini only needs to define the keys that
    // actually differ from those defaults.
    if (biosFilename) {
      const inisDir = path.join(installRoot, 'inis');
      ensureDirSync(inisDir);
      const seedIni = [
        '[UI]',
        'SettingsVersion = 1',
        'SetupWizardIncomplete = false',
        '',
        '[Folders]',
        'Bios = bios',
        '',
        '[Filenames]',
        `BIOS = ${biosFilename}`,
        '',
      ].join('\r\n');
      fs.writeFileSync(path.join(inisDir, 'PCSX2.ini'), seedIni, 'utf8');
    }
  } catch { /* best effort — PCSX2 still runs, just shows its own BIOS wizard if this didn't work */ }

  return persistEmulatorPath('pcsx2', exePath, cfg);
}

// "The host already has this working — just copy it" instead of the client
// re-sourcing cores/BIOS on its own. Cores could already be auto-downloaded
// (RetroArch's buildbot), but BIOS files never can (copyrighted firmware) —
// this is the one setup step that has no other automatable path, which is
// the actual point of this feature. Deliberately only ever writes into
// cfg.emulationRoot's cores/bios subfolders — never touches saves/states,
// so the client's own profile and progress are untouched by cloning
// someone else's setup.
//
// Extracted out of the /clone-host-setup HTTP handler (which now just calls
// this and returns its result) so handleLaunch can also call it directly —
// previously "auto setup" meant clicking a separate "Auto-Install from
// Host" button before Play would work at all; a first-time Play on a
// completely bare client still hit "No emulator found" / a missing-core
// RetroArch launch even though everything needed was one clone away.
// Everything the clone writes (roms/cores/bios/saves/states) lives under one
// root. When the user hasn't picked one, fall back to a sane default inside the
// client root rather than refusing to run.
//
// This used to hard-fail with "Choose a folder first (pick-folder)", which on
// the current desktop build was unrecoverable: /pick-folder is the ONLY way to
// set emulationRoot and it required Electron's native dialog — and this project
// has fully migrated to Tauri, so require('electron') throws MODULE_NOT_FOUND on
// every install. The picker returned 500, emulationRoot stayed empty, and so
// auto-setup AND first-time Play (handleLaunch calls straight through to here)
// failed permanently on every fresh client with no way for the user to fix it.
function ensureEmulationRoot(cfg) {
  if (cfg.emulationRoot) return cfg.emulationRoot;
  const root = path.join(clientRoot, 'Emulation');
  for (const sub of ['roms', 'cores', 'bios', 'saves', 'states', 'screenshots']) {
    ensureDirSync(path.join(root, sub));
  }
  cfg.emulationRoot = root;
  if (!cfg.romDirectory || cfg.romDirectory === defaultRomDir) {
    cfg.romDirectory = path.join(root, 'roms');
  }
  saveConfig(cfg);
  console.log(`[client-launcher] no emulation folder chosen — defaulting to ${root}`);
  return root;
}

// ── Guided game setup helpers ────────────────────────────────────────────
let setupJob = null;

// Linux: standalone emulators come from Flathub, each project's own
// published build, installed for this user only (no sudo).
const FLATPAK_IDS = {
  pcsx2: 'net.pcsx2.PCSX2', rpcs3: 'net.rpcs3.RPCS3', cemu: 'info.cemu.Cemu',
  dolphin: 'org.DolphinEmu.dolphin-emu', ppsspp: 'org.ppsspp.PPSSPP',
};
async function installFlatpak(appId) {
  const has = await runProcess('flatpak', ['--version'], 10_000).catch(() => ({ code: -1 }));
  if (has.code !== 0) return { ok: false, detail: 'Flatpak is not installed (see flatpak.org/setup), or install the emulator with your package manager' };
  await runProcess('flatpak', ['remote-add', '--user', '--if-not-exists', 'flathub', 'https://dl.flathub.org/repo/flathub.flatpakrepo'], 60_000).catch(() => null);
  const r = await runProcess('flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', appId], 30 * 60_000).catch((e) => ({ code: -1, stderr: String(e && e.message ? e.message : e) }));
  if (r.code === 0) {
    // Flatpak emulators read games and BIOS from the home folder and external
    // drives (/media, /run/media, /mnt), not the whole computer.
    await runProcess('flatpak', ['override', '--user', '--filesystem=home', '--filesystem=/media', '--filesystem=/run/media', '--filesystem=/mnt', appId], 10_000).catch(() => null);
    return { ok: true };
  }
  return { ok: false, detail: String(r.stderr || '').trim().split(/\r?\n/).pop() || `flatpak exit ${r.code}` };
}

// Consoles the web app's setup wizard can ask for, and how each is set up.
// "core": a RetroArch core (RetroArch is installed first). "standalone":
// its own emulator, from its official release, or copied from the host when
// there is no public download (Switch, Dolphin). "manual": no automatic
// install; the wizard links to the emulator's own site.
const CONSOLE_SETUP = {
  nes: { core: 'nes' }, snes: { core: 'snes' }, n64: { core: 'n64' }, gb: { core: 'gb' }, gba: { core: 'gba' },
  nds: { core: 'nds' }, '3ds': { core: '3ds' }, ps1: { core: 'ps1' }, psp: { core: 'psp' },
  genesis: { core: 'genesis' }, mastersystem: { core: 'mastersystem' }, segacd: { core: 'segacd' },
  saturn: { core: 'saturn' }, dreamcast: { core: 'dreamcast' }, neogeo: { core: 'neogeo' }, mame: { core: 'mame' },
  pce: { core: 'pce' }, atari: { core: 'atari2600' }, lynx: { core: 'lynx' },
  ps2: { standalone: 'pcsx2', install: () => ensurePCSX2Installed() },
  ps3: { standalone: 'rpcs3', install: () => ensureRPCS3Installed() },
  wiiu: { standalone: 'cemu', install: () => ensureCemuInstalled() },
  gamecube: { standalone: 'dolphin', core: 'gamecube' },
  wii: { standalone: 'dolphin', core: 'wii' },
  switch: { standalone: 'switch' },
  xbox: { manual: 'xemu (xemu.app)' }, xbox360: { manual: 'Xenia (xenia.jp)' },
};

async function runConsoleSetup(job, platforms, hostUrl, token) {
  const step = (platform) => job.steps.find((s) => s.platform === platform);
  const set = (platform, status, detail) => { const s = step(platform); if (s) { s.status = status; s.detail = detail || ''; } };
  const errText = (e) => String(e && e.message ? e.message : e);
  // Twice before saying anything is wrong: a dropped connection or a busy
  // mirror is the usual reason a download fails, and a second go fixes it.
  const twice = async (fn) => { try { return await fn(); } catch { await new Promise((r) => setTimeout(r, 2000)); return fn(); } };
  // The host's own copy first (the same working setup, over the fastest
  // link), the official download if the host has none.
  const fromHost = async (key) => {
    // The host's copies are Windows programs: no use on Linux or a Mac.
    if (!hostUrl || !IS_WIN) return false;
    const r = await twice(() => performCloneHostSetup(hostUrl, token, { only: [key] })).catch(() => null);
    return !!(r && r.steps && r.steps.some((x) => x.ok));
  };

  // RetroArch once, if any chosen console runs on a core.
  let retroarch = null;
  const needsCore = platforms.some((p) => CONSOLE_SETUP[p] && CONSOLE_SETUP[p].core && !(CONSOLE_SETUP[p].standalone && getEmulatorPath(p) && !isRetroArch(getEmulatorPath(p))));
  if (needsCore) {
    retroarch = getEmulatorPath('nes');
    if (!retroarch || !isRetroArch(retroarch)) {
      for (const p of platforms) if (CONSOLE_SETUP[p] && CONSOLE_SETUP[p].core) set(p, 'working', 'Getting RetroArch (once for all these consoles)…');
      if (await fromHost('retroarch')) retroarch = getEmulatorPath('nes');
      if (!retroarch || !isRetroArch(retroarch)) {
        const r = await twice(() => ensureRetroArchInstalled()).catch((e) => ({ ok: false, detail: errText(e) }));
        retroarch = r && r.ok ? getEmulatorPath('nes') : null;
        if (!retroarch) job.retroarchError = (r && r.detail) || 'RetroArch could not be installed.';
      }
      for (const p of platforms) { const s = step(p); if (s && s.status === 'working') { s.status = 'waiting'; s.detail = ''; } }
    }
  }

  for (const platform of platforms) {
    const spec = CONSOLE_SETUP[platform];
    if (!spec) { set(platform, 'failed', 'This console has no automatic setup yet.'); continue; }
    set(platform, 'working', 'Setting up…');
    try {
      if (spec.manual) { set(platform, 'manual', `Install ${spec.manual} yourself; SaveState finds it once it is installed.`); continue; }
      let lastError = '';
      if (spec.standalone) {
        const have = getEmulatorPath(platform);
        if (have && !isRetroArch(have)) { set(platform, 'done', `Ready (${path.basename(have)})`); continue; }
        set(platform, 'working', 'Copying the emulator from the host…');
        let done = await fromHost(spec.standalone) && !!getEmulatorPath(platform) && !isRetroArch(getEmulatorPath(platform));
        // Linux: the emulator's official Flathub build.
        if (!done && !IS_WIN && !IS_MAC && FLATPAK_IDS[spec.standalone]) {
          set(platform, 'working', 'Installing the emulator from Flathub…');
          const r = await twice(() => installFlatpak(FLATPAK_IDS[spec.standalone])).catch((e) => ({ ok: false, detail: errText(e) }));
          done = !!(r && r.ok) && !!getEmulatorPath(platform) && !isRetroArch(getEmulatorPath(platform));
          if (!done) lastError = (r && r.detail) || 'Flathub install did not finish';
        }
        if (!done && spec.install && IS_WIN) {
          set(platform, 'working', 'Downloading the emulator from its official site…');
          const r = await twice(() => spec.install()).catch((e) => ({ ok: false, detail: errText(e) }));
          done = !!(r && r.ok);
          if (!done) lastError = (r && r.detail) || '';
        }
        if (done) { set(platform, 'done', 'Ready'); continue; }
        if (!spec.core) {
          set(platform, 'failed', `Its emulator couldn't be installed automatically${lastError ? ` (${lastError})` : ''}. Try again, or install it from its card in Emulation Setup.`);
          continue;
        }
      }
      if (spec.core) {
        if (!retroarch) { set(platform, 'failed', `RetroArch couldn't be installed (${job.retroarchError || 'no connection'}). Try again in a moment.`); continue; }
        set(platform, 'working', 'Getting its core…');
        let r = await ensureRetroArchCore(retroarch, spec.core).catch((e) => ({ ok: false, detail: errText(e) }));
        if (!r.ok) { await new Promise((res) => setTimeout(res, 2000)); r = await ensureRetroArchCore(retroarch, spec.core).catch((e) => ({ ok: false, detail: errText(e) })); }
        if (r.ok) {
          const coreId = PLATFORM_CORES[spec.core];
          if (coreId) await ensureCoreSystemFiles(retroarch, coreId).catch(() => null);
          set(platform, 'done', 'Ready');
        } else set(platform, 'failed', `${r.detail || 'The core could not be downloaded.'} Try again in a moment.`);
      }
    } catch (e) {
      set(platform, 'failed', `${errText(e)}. Try again in a moment.`);
    }
  }
}

// Only plain file names a console really uses: no folders, no executables.
function safeBiosName(n) {
  const name = path.basename(String(n || '').trim());
  if (!name || name.length > 80 || /[\\/:*?"<>|]/.test(name)) return '';
  return /\.(bin|rom|zip|pup|keys|bios|img|dat|nvm|cfg|hex|7z)$/i.test(name) ? name : '';
}
function existsCaseInsensitive(file) {
  if (fs.existsSync(file)) return true;
  try { const want = path.basename(file).toLowerCase(); return fs.readdirSync(path.dirname(file)).some((f) => f.toLowerCase() === want); } catch { return false; }
}
// Where a console looks for its system files on this PC.
function biosDirsFor(system, forWriting) {
  const cfg = loadConfig();
  const dirs = [];
  const emuDir = (p) => { const e = getEmulatorPath(p); return e ? path.dirname(e) : null; };
  if (system === 'ps2') { const e = getEmulatorPath('ps2'); if (e && !isRetroArch(e)) dirs.push(pcsx2BiosDir(e)); }
  else if (system === 'switch') {
    const d = emuDir('switch');
    if (d) dirs.push(path.join(d, fs.existsSync(path.join(d, 'portable')) || forWriting ? 'portable' : '', 'system'));
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'Ryujinx', 'system'));
  } else if (system === 'ps3') {
    dirs.push(path.join(cfg.emulationRoot || clientRoot, 'firmware'));
  } else {
    const ra = getEmulatorPath('nes');
    if (ra && isRetroArch(ra)) dirs.push(path.join(path.dirname(ra), 'system'));
  }
  dirs.push(path.join(cfg.emulationRoot || clientRoot, 'bios'));
  return Array.from(new Set(dirs.filter(Boolean)));
}
function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('That file is too big to be a system file.')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
// The node launcher has no window of its own: Windows' folder picker, opened
// on this PC's desktop, on top of the browser.
function pickFolderNative(title) {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      // Linux desktops: zenity (GNOME and most others) or kdialog (KDE).
      const label = String(title || 'Choose a folder');
      const tryOne = (cmd, args) => new Promise((done) => {
        let out = '';
        let child;
        try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { done(null); return; }
        child.stdout.on('data', (d) => { out += d; });
        child.on('error', () => done(null));
        child.on('exit', (code) => done({ code, path: out.trim() }));
      });
      (async () => {
        for (const [cmd, args] of IS_MAC ? [] : [['zenity', ['--file-selection', '--directory', `--title=${label}`]], ['kdialog', ['--getexistingdirectory', os.homedir(), '--title', label]]]) {
          const r = await tryOne(cmd, args);
          if (!r) continue;
          resolve(r.code === 0 && r.path ? { ok: true, path: r.path } : { ok: false, canceled: true });
          return;
        }
        resolve({ ok: false, unsupported: true, error: 'Type the folder path instead (no folder picker found on this computer).' });
      })();
      return;
    }
    const t = String(title || 'Choose a folder').replace(/'/g, "''");
    const ps = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
      `$f.Description = '${t}'`,
      '$f.ShowNewFolderButton = $true',
      '$w = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = "Minimized" }',
      'if ($f.ShowDialog($w) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.SelectedPath) }',
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: false, timeout: 10 * 60_000 }, (err, stdout) => {
      const picked = String(stdout || '').trim();
      if (picked) resolve({ ok: true, path: picked });
      else resolve({ ok: false, canceled: true });
    });
  });
}

function pickFileNative(title) {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      const label = String(title || 'Choose a file');
      const tryOne = (cmd, args) => new Promise((done) => {
        let out = '';
        let child;
        try { child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }); } catch { done(null); return; }
        child.stdout.on('data', (d) => { out += d; });
        child.on('error', () => done(null));
        child.on('exit', (code) => done({ code, path: out.trim() }));
      });
      (async () => {
        for (const [cmd, args] of IS_MAC ? [] : [['zenity', ['--file-selection', `--title=${label}`]], ['kdialog', ['--getopenfilename', os.homedir(), label]]]) {
          const r = await tryOne(cmd, args);
          if (!r) continue;
          resolve(r.code === 0 && r.path ? { ok: true, path: r.path } : { ok: false, canceled: true });
          return;
        }
        resolve({ ok: false, unsupported: true, error: 'Type the file path instead (no file picker found on this computer).' });
      })();
      return;
    }
    const t = String(title || 'Choose a file').replace(/'/g, "''");
    const ps = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$f = New-Object System.Windows.Forms.OpenFileDialog',
      `$f.Title = '${t}'`,
      '$f.Filter = "All files (*.*)|*.*"',
      '$w = New-Object System.Windows.Forms.Form -Property @{ TopMost = $true; ShowInTaskbar = $false; WindowState = "Minimized" }',
      'if ($f.ShowDialog($w) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($f.FileName) }',
    ].join('; ');
    execFile('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], { windowsHide: false, timeout: 10 * 60_000 }, (err, stdout) => {
      const picked = String(stdout || '').trim();
      if (picked) resolve({ ok: true, path: picked });
      else resolve({ ok: false, canceled: true });
    });
  });
}

async function performCloneHostSetup(hostUrl, token, opts = {}) {
  // opts.only: just these standalone emulators (the setup wizard), no cores or BIOS.
  const only = Array.isArray(opts.only) && opts.only.length ? new Set(opts.only) : null;
  const cfg = loadConfig();
  ensureEmulationRoot(cfg);

  const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
  let manifest;
  try {
    const manifestRes = await fetch(`${hostUrl}/api/emulator/export/manifest`, { headers: authHeaders });
    if (!manifestRes.ok) return { ok: false, error: `Could not read host manifest: HTTP ${manifestRes.status}` };
    manifest = await manifestRes.json();
  } catch (e) {
    return { ok: false, error: `Could not reach host: ${e && e.message ? e.message : e}` };
  }

  const steps = [];

  // Downloads+extracts the zip, verifies every file the manifest gave a hash
  // for, and retries once (fresh re-download+re-extract) if anything came
  // back corrupt/truncated — presence/count alone used to be trusted as "it
  // worked," so a bad download looked identical to a good one until the
  // core/BIOS actually failed to load in-game. On the first attempt, files
  // this client already has with a matching hash are sent as `skip` so the
  // host only zips up what's actually missing/changed — re-running "clone
  // host setup" used to re-transfer the entire cores/BIOS set every time.
  async function fetchExtractAndVerify(exportUrl, destDir, hashes) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const skip = attempt === 1 ? await findAlreadyGoodFiles(destDir, hashes) : [];
      const url = skip.length ? `${exportUrl}?skip=${encodeURIComponent(skip.join(','))}` : exportUrl;
      const r = await fetch(url, { headers: authHeaders });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (r.status !== 204) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 0) await extractZip(buf, destDir);
      }
      const bad = await verifyClonedHashes(destDir, hashes);
      if (bad.length === 0) return { attempt, bad: [], skipped: skip.length };
      if (attempt === 2) return { attempt, bad };
    }
    return { attempt: 2, bad: [] };
  }

  // A core is compiled native code — a Linux host's cores are *.so files
  // that a Windows/Mac client can genuinely never load, no matter how
  // faithfully they're copied. This used to copy them anyway and report
  // "verified" (the hash of a correctly-copied but wrong-platform file
  // still matches), which looked identical to success while leaving the
  // client with zero usable cores. Skipped entirely when none of the
  // host's cores could ever work on this OS, rather than burning
  // bandwidth/time copying files that will just sit there unusable. Play
  // itself doesn't depend on this either way — it fetches the correct
  // per-platform core straight from RetroArch's buildbot the moment a game
  // actually needs one (see ensureRetroArchCore).
  const hostCoreFiles = only ? [] : (manifest.cores?.files || []);
  const crossPlatformCores = manifest.cores?.available && hostCoreFiles.length > 0 && !hostCoreFiles.some((f) => f.endsWith(CORE_EXT));
  if (only) {
    // Cores come from RetroArch's own buildbot in the wizard.
  } else if (crossPlatformCores) {
    steps.push({ name: 'Cores', ok: true, detail: `Host's cores are for a different OS (not ${CORE_EXT}) — skipped copying unusable files. Play fetches the right core automatically instead.` });
  } else if (manifest.cores?.available) {
    try {
      const { attempt, bad, skipped } = await fetchExtractAndVerify(
        `${hostUrl}/api/emulator/export/cores`, path.join(cfg.emulationRoot, 'cores'), manifest.cores.hashes
      );
      if (bad.length === 0) {
        const already = skipped ? `, ${skipped} already up to date` : '';
        steps.push({ name: 'Cores', ok: true, detail: `${manifest.cores.count} core(s) verified${already}${attempt > 1 ? ' (retried once)' : ''}` });
      } else {
        steps.push({ name: 'Cores', ok: false, detail: `Verification failed after retry for: ${bad.join(', ')}` });
      }
    } catch (e) {
      steps.push({ name: 'Cores', ok: false, detail: String(e && e.message ? e.message : e) });
    }
  } else {
    steps.push({ name: 'Cores', ok: false, detail: 'Host has no cores installed' });
  }

  if (only) {
    // Not part of a single-emulator setup.
  } else if (false && manifest.bios?.available) {
    // System files are never copied from the host: each person adds their own.
    try {
      const { attempt, bad, skipped } = await fetchExtractAndVerify(
        `${hostUrl}/api/emulator/export/bios`, path.join(cfg.emulationRoot, 'bios'), manifest.bios.hashes
      );
      if (bad.length === 0) {
        const already = skipped ? `, ${skipped} already up to date` : '';
        steps.push({ name: 'BIOS', ok: true, detail: `${manifest.bios.count} file(s) verified${already}${attempt > 1 ? ' (retried once)' : ''}` });
      } else {
        steps.push({ name: 'BIOS', ok: false, detail: `Verification failed after retry for: ${bad.join(', ')}` });
      }
    } catch (e) {
      steps.push({ name: 'BIOS', ok: false, detail: String(e && e.message ? e.message : e) });
    }
  } else {
    steps.push({ name: 'BIOS', ok: true, detail: 'Add your own system files in Set up games (they are never copied from the host).' });
  }

  // RetroArch itself isn't cloned from the host binary-for-binary (wrong
  // platform half the time) — reuse the portable installer instead, which
  // already picks the right build for this machine.
  const existingEmu = getEmulatorPath('nes');
  if (only) {
    // RetroArch is set up separately by the wizard.
  } else if (!existingEmu) {
    try {
      const installed = await ensureRetroArchInstalled();
      steps.push({ name: 'RetroArch', ok: !!installed.ok, detail: installed.detail || (installed.ok ? 'Installed' : 'Install failed') });
    } catch (e) {
      steps.push({ name: 'RetroArch', ok: false, detail: String(e && e.message ? e.message : e) });
    }
  } else {
    steps.push({ name: 'RetroArch', ok: true, detail: `Already present: ${existingEmu}` });
  }

  // Standalone emulators (PCSX2, Dolphin, RPCS3, Switch) — cloning the
  // host's own already-working install closes the gap for whichever of
  // these don't have their own portable-download auto-installer (Dolphin,
  // and Switch emulators, which have no verified public download source —
  // see installStandaloneEmulatorPortable's own comment). Best-effort: a
  // client that already has its own copy, or whose host doesn't have one
  // (e.g. a Linux host binary can't run on a Windows client), just skips.
  try {
    const standaloneRes = await fetch(`${hostUrl}/api/emulator/export/standalone/manifest`, { headers: authHeaders });
    if (standaloneRes.ok) {
      const standaloneManifest = await standaloneRes.json();
      const STANDALONE_TARGETS = [
        { key: 'pcsx2', platform: 'ps2', folder: 'PCSX2', label: 'PCSX2', exeMap: [['pcsx2-qt.exe', 'pcsx2'], ['pcsx2.exe', 'pcsx2']] },
        { key: 'dolphin', platform: 'gamecube', folder: 'Dolphin', label: 'Dolphin', exeMap: [['Dolphin.exe', 'dolphin']] },
        { key: 'rpcs3', platform: 'ps3', folder: 'RPCS3', label: 'RPCS3', exeMap: [['rpcs3.exe', 'rpcs3']] },
        // Switch emulators: the host could be running Eden or Ryujinx
        // (detectSwitchEmuPath() checks both, Eden first) — each has its
        // own cfg.emulators slot, so which one gets written depends on
        // which exe name actually shows up after extraction.
        { key: 'switch', platform: 'switch', folder: 'Switch', label: 'Switch Emulator', exeMap: [['eden.exe', 'eden'], ['Ryujinx.exe', 'ryujinx']] },
        // The host's own RetroArch (no cores, no system files): the same
        // program that already works there, instead of a 300 MB download.
        { key: 'retroarch', platform: 'nes', folder: 'RetroArch', label: 'RetroArch', exeMap: [['retroarch.exe', 'retroarch']] },
      ];
      for (const target of STANDALONE_TARGETS) {
        const info = standaloneManifest[target.key];
        if (only && !only.has(target.key)) continue;
        if (!info?.available) continue; // host doesn't have a clonable copy — nothing to do
        if (getEmulatorPath(target.platform)) continue; // client already has one of its own
        try {
          const destDir = path.join(cfg.emulationRoot, target.folder);
          const { attempt, bad, skipped } = await fetchExtractAndVerify(
            `${hostUrl}/api/emulator/export/standalone?name=${target.key}`,
            destDir,
            info.hashes,
          );
          if (bad.length === 0) {
            // Persist so getEmulatorPath() finds it via its cfg.emulators.<key>
            // override slot — same pattern ensureRetroArchInstalled() already
            // uses. Without this, the clone lands on disk but stays
            // permanently invisible to launch/preflight, which only ever
            // check the fixed <clientRoot>/Emulators path, not cfg.emulationRoot.
            const match = target.exeMap
              .map(([name, configKey]) => ({ exePath: path.join(destDir, name), configKey }))
              .find((m) => fs.existsSync(m.exePath));
            if (match) {
              // Re-read the config instead of writing the `cfg` captured at the
              // top of performCloneHostSetup. Steps in between (notably
              // ensureRetroArchInstalled -> installRetroArchWindowsPortable)
              // persist their OWN emulator paths through a separately-loaded
              // config, so saving the stale object here silently reverted them:
              // a real run finished with rpcs3 recorded but "retroarch": ""
              // even though RetroArch had just installed successfully. That
              // wiped path is unrecoverable — RetroArch installs under
              // <emulationRoot>/emulators/, so losing the config entry meant
              // every RetroArch platform (NES/SNES/N64/GBA/Genesis/PS1 — most
              // of a library) failed at launch with "No emulator found".
              persistEmulatorPath(match.configKey, match.exePath, cfg);
            }
            const already = skipped ? `, ${skipped} already up to date` : '';
            const foundNote = match ? '' : ' (files copied but executable not found at the expected name — check manually)';
            steps.push({ name: target.label, ok: !!match, detail: `${info.count} file(s) verified${already}${attempt > 1 ? ' (retried once)' : ''}${foundNote}` });
          } else {
            steps.push({ name: target.label, ok: false, detail: `Verification failed after retry for: ${bad.slice(0, 3).join(', ')}${bad.length > 3 ? '…' : ''}` });
          }
        } catch (e) {
          steps.push({ name: target.label, ok: false, detail: String(e && e.message ? e.message : e) });
        }
      }
    }
  } catch {
    // Host doesn't support standalone-emulator export (older host version) — not fatal, cores/BIOS already handled above.
  }

  return { ok: steps.every((s) => s.ok), steps };
}

async function installLinuxAppImage({ name, folderName, githubRepo, assetPattern, configKey }) {
  const cfg = loadConfig();
  const installRoot = path.join(cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : emuRoot, folderName);
  ensureDirSync(installRoot);

  const releaseRes = await fetch(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
    headers: { 'User-Agent': 'SaveStateLauncher' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!releaseRes.ok) throw new Error(`GitHub API returned HTTP ${releaseRes.status}`);
  const release = await releaseRes.json();
  const asset = (release.assets || []).find((a) => assetPattern.test(a.name || ''));
  if (!asset) throw new Error(`Could not find a matching Linux AppImage in the latest ${name} release`);

  const appImagePath = path.join(installRoot, `${folderName}.AppImage`);
  const dlRes = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(300_000) });
  if (!dlRes.ok) throw new Error(`${name} download failed (HTTP ${dlRes.status})`);
  await fsp.writeFile(appImagePath, Buffer.from(await dlRes.arrayBuffer()));
  fs.chmodSync(appImagePath, 0o755);

  return persistEmulatorPath(configKey, appImagePath, cfg);
}

async function ensurePCSX2Installed() {
  const existing = getEmulatorPath('ps2');
  if (existing) return { ok: true, installed: false, path: existing, detail: 'PCSX2 already present' };
  if (!IS_WIN) {
    if (FLATPAK_IDS.pcsx2) {
      const fp = await installFlatpak(FLATPAK_IDS.pcsx2);
      const fpFound = getEmulatorPath('ps2');
      if (fpFound) return { ok: true, installed: true, path: fpFound, detail: 'PCSX2 installed via Flatpak' };
    }
    try {
      const installed = await installLinuxAppImage({
        name: 'PCSX2', folderName: 'PCSX2', githubRepo: 'PCSX2/pcsx2',
        assetPattern: /AppImage$/i, configKey: 'pcsx2',
      });
      return { ok: true, installed: true, path: installed, detail: 'PCSX2 installed (AppImage)' };
    } catch (e) {
      return { ok: false, detail: `PCSX2 install failed (${e && e.message ? e.message : e}). Install via Flatpak ("flatpak install flathub net.pcsx2.PCSX2") or your package manager.` };
    }
  }
  try {
    const installed = await installPCSX2WindowsPortable();
    return { ok: true, installed: true, path: installed, detail: 'PCSX2 installed (portable)' };
  } catch (e) {
    return { ok: false, detail: `PCSX2 install failed: ${e && e.message ? e.message : e}. Install manually from pcsx2.net, then retry.` };
  }
}

async function ensureDolphinInstalled() {
  const existing = getEmulatorPath('gamecube');
  if (existing) {
    ensureStandaloneDolphinControllerConfig(existing);
    return { ok: true, installed: false, path: existing, detail: 'Dolphin already present' };
  }
  if (!IS_WIN) {
    if (FLATPAK_IDS.dolphin) {
      const fp = await installFlatpak(FLATPAK_IDS.dolphin);
      const fpFound = getEmulatorPath('gamecube');
      if (fpFound) {
        ensureStandaloneDolphinControllerConfig(fpFound);
        return { ok: true, installed: true, path: fpFound, detail: 'Dolphin installed via Flatpak' };
      }
    }
    return { ok: false, detail: 'Install Dolphin via Flatpak ("flatpak install flathub org.DolphinEmu.dolphin-emu") or your package manager.' };
  }
  return { ok: false, detail: 'Dolphin is not installed. Download from dolphin-emu.org or install via winget.' };
}

// Shared shape for the other standalone-emulator auto-installs (RPCS3,
// PPSSPP, Cemu) — same portable-archive-from-GitHub pattern as PCSX2's own
// installer, just parameterized so each emulator isn't its own near-copy of
// the same download/extract/relocate logic. Dolphin (GameCube/Wii) isn't
// included here: unlike these three, it doesn't publish through GitHub
// Releases (their real distribution is dolphin-emu.org's own updater API),
// and guessing at an unverified download URL risks silently shipping a
// broken/stale link — better to leave it manual for now than pretend it's
// covered.
async function installStandaloneEmulatorPortable({ name, folderName, githubRepo, assetPattern, archiveType, exeNames, configKey }) {
  const cfg = loadConfig();
  const installRoot = path.join(cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : emuRoot, folderName);
  ensureDirSync(installRoot);
  const downloadDir = path.join(installRoot, '_download');
  ensureDirSync(downloadDir);

  const releaseRes = await fetch(`https://api.github.com/repos/${githubRepo}/releases/latest`, {
    headers: { 'User-Agent': 'NexusEmuLauncher' },
    signal: AbortSignal.timeout(15_000),
  });
  if (!releaseRes.ok) throw new Error(`GitHub API returned HTTP ${releaseRes.status}`);
  const release = await releaseRes.json();
  const asset = (release.assets || []).find((a) => assetPattern.test(a.name || ''));
  if (!asset) throw new Error(`Could not find a matching Windows asset in the latest ${name} release`);

  const archivePath = path.join(downloadDir, `archive.${archiveType}`);
  const dlRes = await fetch(asset.browser_download_url, { signal: AbortSignal.timeout(180_000) });
  if (!dlRes.ok) throw new Error(`${name} download failed (HTTP ${dlRes.status} at ${asset.browser_download_url})`);
  await fsp.writeFile(archivePath, Buffer.from(await dlRes.arrayBuffer()));

  if (archiveType === '7z') await extract7z(archivePath, downloadDir);
  else await extractZip(archivePath, downloadDir);
  fs.rmSync(archivePath, { force: true });

  const findExe = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { const found = findExe(full); if (found) return found; }
      else if (exeNames.includes(entry.name.toLowerCase())) return full;
    }
    return null;
  };
  const extractedExe = findExe(downloadDir);
  if (!extractedExe) throw new Error(`${name} extracted but its executable was not found inside the archive`);

  // Same Defender-lock-tolerant move as PCSX2/RetroArch's own installers.
  const extractedDir = path.dirname(extractedExe);
  for (const entry of fs.readdirSync(extractedDir)) {
    try {
      await renameDirWithRetry(path.join(extractedDir, entry), path.join(installRoot, entry));
    } catch (e) {
      throw new Error(`Could not move extracted "${entry}" into place: ${e && e.message ? e.message : e}`);
    }
  }
  fs.rmSync(downloadDir, { recursive: true, force: true });

  const exePath = path.join(installRoot, path.basename(extractedExe));
  if (!fs.existsSync(exePath)) throw new Error(`${name} extracted but its executable is missing from the final location`);

  return persistEmulatorPath(configKey, exePath, cfg);
}

async function ensureRPCS3Installed() {
  const existing = getEmulatorPath('ps3');
  if (existing) return { ok: true, installed: false, path: existing, detail: 'RPCS3 already present' };
  if (!IS_WIN) {
    if (FLATPAK_IDS.rpcs3) {
      const fp = await installFlatpak(FLATPAK_IDS.rpcs3);
      const fpFound = getEmulatorPath('ps3');
      if (fpFound) return { ok: true, installed: true, path: fpFound, detail: 'RPCS3 installed via Flatpak' };
    }
    try {
      const installed = await installLinuxAppImage({
        name: 'RPCS3', folderName: 'RPCS3', githubRepo: 'RPCS3/rpcs3-binaries-linux',
        assetPattern: /\.AppImage$/i, configKey: 'rpcs3',
      });
      return { ok: true, installed: true, path: installed, detail: 'RPCS3 installed (AppImage)' };
    } catch (e) {
      return { ok: false, detail: 'Install RPCS3 via Flatpak ("flatpak install flathub net.rpcs3.RPCS3") or your package manager.' };
    }
  }
  try {
    const installed = await installStandaloneEmulatorPortable({
      name: 'RPCS3', folderName: 'RPCS3', githubRepo: 'RPCS3/rpcs3-binaries-win',
      assetPattern: /win64_msvc\.7z$/i, archiveType: '7z', exeNames: ['rpcs3.exe'], configKey: 'rpcs3',
    });
    return { ok: true, installed: true, path: installed, detail: 'RPCS3 installed (portable). PS3 firmware still needs installing once — RPCS3 will prompt for it on first run (Settings > Install Firmware), same "must come from a console you own" legal requirement as any BIOS.' };
  } catch (e) {
    return { ok: false, detail: `RPCS3 install failed: ${e && e.message ? e.message : e}. Install manually from rpcs3.net, then retry.` };
  }
}

async function ensurePPSSPPInstalled() {
  const existing = getEmulatorPath('psp');
  if (existing) return { ok: true, installed: false, path: existing, detail: 'PPSSPP already present' };
  if (!IS_WIN) {
    if (FLATPAK_IDS.ppsspp) {
      const fp = await installFlatpak(FLATPAK_IDS.ppsspp);
      const fpFound = getEmulatorPath('psp');
      if (fpFound) return { ok: true, installed: true, path: fpFound, detail: 'PPSSPP installed via Flatpak' };
    }
    return { ok: false, detail: 'Install PPSSPP via Flatpak ("flatpak install flathub org.ppsspp.PPSSPP") or your package manager (e.g. "sudo apt install ppsspp").' };
  }
  try {
    const installed = await installStandaloneEmulatorPortable({
      name: 'PPSSPP', folderName: 'PPSSPP', githubRepo: 'hrydgard/ppsspp',
      assetPattern: /-Windows-x64\.zip$/i, archiveType: 'zip', exeNames: ['ppssppwindows64.exe'], configKey: 'ppsspp',
    });
    return { ok: true, installed: true, path: installed, detail: 'PPSSPP installed (portable)' };
  } catch (e) {
    return { ok: false, detail: `PPSSPP install failed: ${e && e.message ? e.message : e}. Install manually from ppsspp.org, then retry.` };
  }
}

async function ensureCemuInstalled() {
  const existing = getEmulatorPath('wiiu');
  if (existing) return { ok: true, installed: false, path: existing, detail: 'Cemu already present' };
  if (!IS_WIN) {
    if (FLATPAK_IDS.cemu) {
      const fp = await installFlatpak(FLATPAK_IDS.cemu);
      const fpFound = getEmulatorPath('wiiu');
      if (fpFound) return { ok: true, installed: true, path: fpFound, detail: 'Cemu installed via Flatpak' };
    }
    try {
      const installed = await installLinuxAppImage({
        name: 'Cemu', folderName: 'Cemu', githubRepo: 'cemu-project/Cemu',
        assetPattern: /-linux-x64\.AppImage$/i, configKey: 'cemu',
      });
      return { ok: true, installed: true, path: installed, detail: 'Cemu installed (AppImage)' };
    } catch (e) {
      return { ok: false, detail: 'Install Cemu via Flatpak ("flatpak install flathub info.cemu.Cemu") or your package manager.' };
    }
  }
  try {
    const installed = await installStandaloneEmulatorPortable({
      name: 'Cemu', folderName: 'Cemu', githubRepo: 'cemu-project/Cemu',
      assetPattern: /-windows-x64\.zip$/i, archiveType: 'zip', exeNames: ['cemu.exe'], configKey: 'cemu',
    });
    return { ok: true, installed: true, path: installed, detail: 'Cemu installed (portable). Wii U games also need decrypted keys.txt for most titles — same manual/legal step Cemu itself requires.' };
  } catch (e) {
    return { ok: false, detail: `Cemu install failed: ${e && e.message ? e.message : e}. Install manually from cemu.info, then retry.` };
  }
}

async function ensureRetroArchInstalled() {
  const existing = getEmulatorPath('nes');
  if (existing) return { ok: true, installed: false, path: existing, detail: 'RetroArch already present' };
  if (IS_WIN) {
    try {
      const installed = await installRetroArchWindowsPortable();
      return { ok: true, installed: true, path: installed, detail: 'RetroArch installed (portable)' };
    } catch (e) {
      // Portable download failing (offline buildbot, blocked network) still
      // has winget as a last resort — just no longer the first choice, since
      // it can't respect the user's picked emulationRoot.
      const wingetResult = await runProcess('winget', [
        'install', '-e', '--id', 'Libretro.RetroArch',
        '--accept-source-agreements', '--accept-package-agreements', '--silent',
      ], 10 * 60_000).catch((err) => ({ code: -1, stderr: String(err && err.message ? err.message : err) }));
      const found = getEmulatorPath('nes');
      if (found) return { ok: true, installed: true, path: found, detail: 'RetroArch installed via winget (portable download failed first)' };
      const wingetDetail = wingetResult.stderr ? ` — ${wingetResult.stderr}` : '';
      return { ok: false, detail: `RetroArch install failed — portable download (${e && e.message ? e.message : e}) and winget (exit ${wingetResult.code}${wingetDetail}) both failed. Install from retroarch.com, then retry.` };
    }
  }
  if (!IS_MAC) {
    // Same portable-AppImage approach as server.ts's installRetroArchLinuxPortable
    // — no sudo/snap needed, so a client machine with nothing preinstalled can
    // still get a working emulator on the first "This is my host"/client setup
    // instead of dead-ending with "install it yourself".
    try {
      const installed = await installRetroArchLinuxPortable();
      return { ok: true, installed: true, path: installed, detail: 'RetroArch installed (portable)' };
    } catch (e) {
      const fp = await installFlatpak('org.libretro.RetroArch');
      const found = getEmulatorPath('nes');
      if (found) return { ok: true, installed: true, path: found, detail: 'RetroArch installed via Flatpak' };
      return {
        ok: false,
        detail: `RetroArch install failed (${e && e.message ? e.message : e}) — install via Flatpak ("flatpak install flathub org.libretro.RetroArch") or your package manager (e.g. "sudo apt install retroarch"), then retry.`,
      };
    }
  }
  // Automatic system-level installs need elevation on macOS — be honest.
  return {
    ok: false,
    detail: 'Automatic install is not available on macOS — download RetroArch from retroarch.com and place it in /Applications.',
  };
}

async function installRetroArchLinuxPortable() {
  const installRoot = path.join(emuRoot, 'RetroArch');
  ensureDirSync(installRoot);
  const downloadDir = path.join(installRoot, '_download');
  ensureDirSync(downloadDir);
  const archivePath = path.join(downloadDir, 'RetroArch.7z');

  const res = await fetch('https://buildbot.libretro.com/nightly/linux/x86_64/RetroArch.7z', { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`Download failed: HTTP ${res.status}`);
  await fsp.writeFile(archivePath, Buffer.from(await res.arrayBuffer()));

  await extract7z(archivePath, downloadDir);

  const findAppImage = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { const found = findAppImage(full); if (found) return found; }
      else if (entry.name === 'RetroArch-Linux-x86_64.AppImage') return full;
    }
    return null;
  };
  const appImage = findAppImage(downloadDir);
  if (!appImage) throw new Error('RetroArch.7z extracted but the AppImage was not found inside it');
  fs.chmodSync(appImage, 0o755);

  await runProcess(appImage, ['--appimage-extract'], 60_000, { cwd: installRoot });
  const binPath = path.join(installRoot, 'squashfs-root', 'usr', 'bin', 'retroarch');
  fs.accessSync(binPath, fs.constants.X_OK);

  // The package keeps RetroArch's controller profiles beside the AppImage
  // (RetroArch-Linux-x86_64.AppImage.home/.config/retroarch/autoconfig), not
  // inside it. They used to go with the download folder, and without them a
  // controller is seen but none of its buttons do anything.
  const pads = path.join(`${appImage}.home`, '.config', 'retroarch', 'autoconfig');
  if (fs.existsSync(pads)) {
    try { fs.cpSync(pads, LINUX_PAD_PROFILES, { recursive: true }); } catch (e) { console.error(`[pads] keeping the controller profiles: ${e && e.message ? e.message : e}`); }
  }
  fs.rmSync(downloadDir, { recursive: true, force: true });
  return binPath;
}

// ── Controllers on Linux ─────────────────────────────────────────────────
// RetroArch drives a controller only when it has a profile for it (its
// "autoconfig" files); with none, the pad is detected and does nothing,
// which is what "controllers don't pick up on Linux" was. Every RetroArch
// on Linux (our portable copy, Flatpak, apt, snap) is started with a small
// extra config that points it at a full set of profiles and the udev driver.
const LINUX_PAD_PROFILES = path.join(emuRoot, 'RetroArch', 'autoconfig');
const PAD_PROFILES_URL = 'https://buildbot.libretro.com/assets/frontend/autoconfig.zip';
let padProfilesJob = null;

// A small zip reader (stored and deflated entries), so getting the profiles
// doesn't depend on `unzip` being installed.
function unzipBufferTo(buf, dest) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip file');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const root = path.resolve(dest);
  let written = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen).replace(/\\/g, '/');
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    const out = path.resolve(root, name);
    if (!out.startsWith(root + path.sep)) continue; // no paths that climb out
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + size);
    const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw) : null;
    if (!data) continue;
    ensureDirSync(path.dirname(out));
    fs.writeFileSync(out, data);
    written++;
  }
  return written;
}

function padProfilesHere(dir) {
  try { return fs.readdirSync(path.join(dir, 'udev')).filter((f) => f.endsWith('.cfg')).length > 50; } catch { return false; }
}

async function ensureLinuxPadProfiles() {
  if (IS_WIN || IS_MAC) return null;
  if (padProfilesHere(LINUX_PAD_PROFILES)) return LINUX_PAD_PROFILES;
  padProfilesJob ??= (async () => {
    const res = await fetch(PAD_PROFILES_URL, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const n = unzipBufferTo(Buffer.from(await res.arrayBuffer()), LINUX_PAD_PROFILES);
    launcherLog(`[pads] ${n} controller profiles saved in ${LINUX_PAD_PROFILES}`);
    return LINUX_PAD_PROFILES;
  })().catch((e) => { padProfilesJob = null; launcherLog(`[pads] couldn't get controller profiles: ${e && e.message ? e.message : e}`); return null; });
  return padProfilesJob;
}

// Where a RetroArch can read files: a Flatpak or snap one is sandboxed and
// always reaches its own config folder, so its copy of the profiles and the
// extra config live there.
function retroArchOwnDir(emu) {
  const home = os.homedir();
  if (/org\.libretro\.retroarch/i.test(emu) || /flatpak/i.test(emu)) return path.join(home, '.var', 'app', 'org.libretro.RetroArch', 'config', 'retroarch');
  if (emu.includes('/snap/')) return path.join(home, 'snap', 'retroarch', 'current', '.config', 'retroarch');
  return null;
}

// Returns the extra arguments for a Linux RetroArch: --appendconfig with the
// controller settings. Never blocks a launch: without profiles it still plays
// (keyboard), and the play panel says why the pad does nothing.
async function linuxRetroArchInputArgs(emu) {
  if (IS_WIN || IS_MAC) return [];
  let profiles = await ensureLinuxPadProfiles();
  const own = retroArchOwnDir(emu);
  const cfgDir = own || clientRoot;
  if (profiles && own) {
    const copy = path.join(own, 'autoconfig-savestate');
    if (!padProfilesHere(copy)) {
      try { fs.cpSync(profiles, copy, { recursive: true }); } catch { /* the sandbox may still read the original */ }
    }
    if (padProfilesHere(copy)) profiles = copy;
  }
  const lines = [
    '# Written by SaveState for every game it starts: controller settings.',
    'input_joypad_driver = "udev"',
    'input_autodetect_enable = "true"',
    'input_max_users = "4"',
  ];
  if (profiles) lines.push(`joypad_autoconfig_dir = "${profiles}"`);
  const file = path.join(cfgDir, 'savestate-input.cfg');
  try {
    ensureDirSync(cfgDir);
    fs.writeFileSync(file, `${lines.join('\n')}\n`);
    return ['--appendconfig', file];
  } catch (e) {
    console.error(`[pads] couldn't write ${file}: ${e && e.message ? e.message : e}`);
    return [];
  }
}

// Which controllers Linux sees, and whether this account may read them (a
// pad that isn't readable is invisible to every emulator and to the browser).
function linuxControllers() {
  if (IS_WIN || IS_MAC) return null;
  let text = '';
  try { text = fs.readFileSync('/proc/bus/input/devices', 'utf8'); } catch { return { pads: [], readable: false }; }
  const pads = [];
  for (const block of text.split(/\n\s*\n/)) {
    const handlers = (block.match(/^H: Handlers=(.*)$/m) || [])[1] || '';
    if (!/\bjs\d+/.test(handlers)) continue;
    const name = ((block.match(/^N: Name="(.*)"$/m) || [])[1] || 'Controller').trim();
    const ev = (handlers.match(/\b(event\d+)/) || [])[1];
    let readable = false;
    if (ev) { try { fs.accessSync(`/dev/input/${ev}`, fs.constants.R_OK); readable = true; } catch { /* no permission */ } }
    pads.push({ name, readable });
  }
  return { pads, readable: pads.some((p) => p.readable) };
}
const LINUX_PAD_FIX = 'Linux won\u2019t let this account read the controller. Open a terminal and run: sudo usermod -aG input $USER  then sign out and back in (or reinstall the latest SaveState .deb, which sets this up).';

function coreFileName(coreId) {
  if (IS_WIN) return `${coreId}_libretro.dll.zip`;
  if (IS_MAC) return `${coreId}_libretro.dylib.zip`;
  return `${coreId}_libretro.so.zip`;
}

function coreOsArch() {
  const os = IS_WIN ? 'windows' : IS_MAC ? 'osx' : 'linux';
  const arch = (IS_MAC && process.arch === 'arm64') ? 'arm64' : 'x86_64';
  return { os, arch };
}

function buildbotCoreUrl(coreId) {
  const { os, arch } = coreOsArch();
  if (os === 'windows') return `https://buildbot.libretro.com/nightly/windows/x86_64/latest/${coreFileName(coreId)}`;
  if (os === 'osx') return `https://buildbot.libretro.com/nightly/apple/osx/${arch}/latest/${coreFileName(coreId)}`;
  return `https://buildbot.libretro.com/nightly/linux/x86_64/latest/${coreFileName(coreId)}`;
}

// Where to look for a core, best source first. The HOST's own mirror comes
// ahead of buildbot.libretro.com deliberately: pressing Play should not depend
// on a third-party build server being up and un-rate-limited at that exact
// moment. The host fetches each core from upstream exactly once, then serves it
// to every device on the network from local disk forever after. Upstream stays
// as a fallback so a client that cannot reach its host (or a host with no
// internet on first use) is never worse off than before.
function coreDownloadUrls(coreId) {
  const urls = [];
  // The host URL lives in preferred-host-url.txt (written by POST /config), NOT
  // in launcher-config.json — reading it off the config object silently yields
  // undefined and would quietly skip the mirror entirely, sending every client
  // straight back to the external buildbot this exists to avoid.
  let host = '';
  try { host = fs.readFileSync(hostUrlFile, 'utf8').trim().replace(/\/+$/, ''); } catch { /* none recorded yet */ }
  if (host) {
    const { os, arch } = coreOsArch();
    urls.push(`${host}/api/emulator/native-core/${os}/${arch}/${coreFileName(coreId)}`);
  }
  urls.push(buildbotCoreUrl(coreId));
  return urls;
}

function pickWritableCoreDir(retroarchPath) {
  for (const dir of getCoreDirs(retroarchPath)) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.accessSync(dir, fs.constants.W_OK);
      return dir;
    } catch { /* try next */ }
  }
  const fallback = path.join(emuRoot, 'RetroArch', 'cores');
  ensureDirSync(fallback);
  return fallback;
}

// Some libretro cores need supporting system files that don't ship inside
// the core .dll — RetroArch's own UI installs these via "Online Updater ->
// Core System Files Downloader". The Dolphin core is one: without them it
// logs "Core file codehandler.bin missing!" and then fails to boot any
// GameCube/Wii disc, which from the outside is just a game that refuses to
// start. Pulled from the same buildbot the cores come from (verified:
// assets/system/Dolphin.zip, 3.2 MB, HTTP 200) and extracted into
// RetroArch's system/ directory, which is exactly where the core looks
// (confirmed from its own GET_SYSTEM_DIRECTORY log line). The archive is
// already laid out as dolphin-emu/Sys/... so it extracts straight in.
const CORE_SYSTEM_FILES = {
  dolphin: { url: 'https://buildbot.libretro.com/assets/system/Dolphin.zip', marker: path.join('dolphin-emu', 'Sys', 'codehandler.bin') },
  ppsspp: { url: 'https://buildbot.libretro.com/assets/system/PPSSPP.zip', marker: path.join('PPSSPP', 'installed'),
    // libretro's pack has no VFPU tables (PPSSPP's exact sin/sqrt/... maths,
    // "Error loading 'vfpu/vfpu_sin_lut8192.dat'"); the host serves them,
    // packed from PPSSPP's official release.
    extras: [{ hostFile: 'ppsspp-vfpu.zip', marker: path.join('PPSSPP', 'vfpu', 'vfpu_sin_lut8192.dat') }] },
};

// Extra system files the host serves (/api/emulator/core-system/<file>) into a system folder.
async function ensureCoreSystemExtras(spec, systemDir) {
  for (const x of (spec && spec.extras) || []) {
    if (fs.existsSync(path.join(systemDir, x.marker))) continue;
    let host = '';
    try { host = fs.readFileSync(hostUrlFile, 'utf8').trim().replace(/\/+$/, ''); } catch { /* no host recorded */ }
    if (!host) continue;
    try {
      const res = await fetch(`${host}/api/emulator/core-system/${x.hostFile}`, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) continue;
      ensureDirSync(systemDir);
      await extractZip(Buffer.from(await res.arrayBuffer()), systemDir);
    } catch (e) { console.error('[client-launcher] system extras:', e && e.message ? e.message : e); }
  }
}

const DOLPHIN_GCPAD_INI = `[GCPad1]
Device = Libretro/0/Joypad
Buttons/A = A
Buttons/B = B
Buttons/X = X
Buttons/Y = Y
Buttons/Z = R
Buttons/Start = Start
Main Stick/Up = \`Libretro/0/Analog:Y0-\`
Main Stick/Down = \`Libretro/0/Analog:Y0+\`
Main Stick/Left = \`Libretro/0/Analog:X0-\`
Main Stick/Right = \`Libretro/0/Analog:X0+\`
C-Stick/Up = \`Libretro/0/Analog:Y1-\`
C-Stick/Down = \`Libretro/0/Analog:Y1+\`
C-Stick/Left = \`Libretro/0/Analog:X1-\`
C-Stick/Right = \`Libretro/0/Analog:X1+\`
Triggers/L = \`Libretro/0/Analog:Trigger0+\`|(L2&!\`Libretro/0/Analog:Trigger0+\`)
Triggers/R = \`Libretro/0/Analog:Trigger1+\`|(R2&!\`Libretro/0/Analog:Trigger1+\`)
Triggers/L-Analog = \`Libretro/0/Analog:Trigger0+\`|L3
Triggers/R-Analog = \`Libretro/0/Analog:Trigger1+\`|R3
D-Pad/Up = Up
D-Pad/Down = Down
D-Pad/Left = Left
D-Pad/Right = Right
Triforce/Test = L
Triforce/Service = L3&R3
Triforce/Coin = Select
Rumble/Motor = Rumble
Options/Always Connected = True
[GCPad2]
Device = Libretro/1/Joypad
Buttons/A = A
Buttons/B = B
Buttons/X = X
Buttons/Y = Y
Buttons/Z = R
Buttons/Start = Start
Main Stick/Up = \`Libretro/1/Analog:Y0-\`
Main Stick/Down = \`Libretro/1/Analog:Y0+\`
Main Stick/Left = \`Libretro/1/Analog:X0-\`
Main Stick/Right = \`Libretro/1/Analog:X0+\`
C-Stick/Up = \`Libretro/1/Analog:Y1-\`
C-Stick/Down = \`Libretro/1/Analog:Y1+\`
C-Stick/Left = \`Libretro/1/Analog:X1-\`
C-Stick/Right = \`Libretro/1/Analog:X1+\`
Triggers/L = \`Libretro/1/Analog:Trigger0+\`|(L2&!\`Libretro/1/Analog:Trigger0+\`)
Triggers/R = \`Libretro/1/Analog:Trigger1+\`|(R2&!\`Libretro/1/Analog:Trigger1+\`)
Triggers/L-Analog = \`Libretro/1/Analog:Trigger0+\`|L3
Triggers/R-Analog = \`Libretro/1/Analog:Trigger1+\`|R3
D-Pad/Up = Up
D-Pad/Down = Down
D-Pad/Left = Left
D-Pad/Right = Right
Triforce/Test = L
Triforce/Service = L3&R3
Triforce/Coin = Select
Rumble/Motor = Rumble
Options/Always Connected = True
`;

const DOLPHIN_WIIMOTE_INI = `[Wiimote1]
Device = Libretro/0/Joypad
Buttons/A = \`Button 0\` | A
Buttons/B = \`Button 1\` | B
Buttons/1 = \`Button 2\` | X
Buttons/2 = \`Button 3\` | Y
Buttons/- = Select
Buttons/+ = Start
Buttons/Home = Home
D-Pad/Up = Up
D-Pad/Down = Down
D-Pad/Left = Left
D-Pad/Right = Right
IR/Up = \`Libretro/0/Analog:Y1-\`
IR/Down = \`Libretro/0/Analog:Y1+\`
IR/Left = \`Libretro/0/Analog:X1-\`
IR/Right = \`Libretro/0/Analog:X1+\`
Shake/X = L3
Shake/Y = L3
Shake/Z = R3
Extension = Classic
Classic/Buttons/A = A
Classic/Buttons/B = B
Classic/Buttons/X = X
Classic/Buttons/Y = Y
Classic/Buttons/ZL = L2
Classic/Buttons/ZR = R2
Classic/Buttons/- = Select
Classic/Buttons/+ = Start
Classic/Buttons/Home = Home
Classic/Left Stick/Up = \`Libretro/0/Analog:Y0-\`
Classic/Left Stick/Down = \`Libretro/0/Analog:Y0+\`
Classic/Left Stick/Left = \`Libretro/0/Analog:X0-\`
Classic/Left Stick/Right = \`Libretro/0/Analog:X0+\`
Classic/Right Stick/Up = \`Libretro/0/Analog:Y1-\`
Classic/Right Stick/Down = \`Libretro/0/Analog:Y1+\`
Classic/Right Stick/Left = \`Libretro/0/Analog:X1-\`
Classic/Right Stick/Right = \`Libretro/0/Analog:X1+\`
Classic/Triggers/L = \`Libretro/0/Analog:Trigger0+\`|(L2&!\`Libretro/0/Analog:Trigger0+\`)
Classic/Triggers/R = \`Libretro/0/Analog:Trigger1+\`|(R2&!\`Libretro/0/Analog:Trigger1+\`)
Classic/D-Pad/Up = Up
Classic/D-Pad/Down = Down
Classic/D-Pad/Left = Left
Classic/D-Pad/Right = Right
Nunchuk/Buttons/C = L
Nunchuk/Buttons/Z = \`Libretro/0/Analog:Trigger0+\`|L2
Nunchuk/Stick/Up = \`Libretro/0/Analog:Y0-\`
Nunchuk/Stick/Down = \`Libretro/0/Analog:Y0+\`
Nunchuk/Stick/Left = \`Libretro/0/Analog:X0-\`
Nunchuk/Stick/Right = \`Libretro/0/Analog:X0+\`
Nunchuk/Shake/X = L3
Nunchuk/Shake/Y = L3
Nunchuk/Shake/Z = L3
Rumble/Motor = Rumble
Options/Always Connected = True
[Wiimote2]
Device = Libretro/1/Joypad
Buttons/A = \`Button 0\` | A
Buttons/B = \`Button 1\` | B
Buttons/1 = \`Button 2\` | X
Buttons/2 = \`Button 3\` | Y
Buttons/- = Select
Buttons/+ = Start
Buttons/Home = Home
D-Pad/Up = Up
D-Pad/Down = Down
D-Pad/Left = Left
D-Pad/Right = Right
IR/Up = \`Libretro/1/Analog:Y1-\`
IR/Down = \`Libretro/1/Analog:Y1+\`
IR/Left = \`Libretro/1/Analog:X1-\`
IR/Right = \`Libretro/1/Analog:X1+\`
Shake/X = L3
Shake/Y = L3
Shake/Z = R3
Extension = Classic
Classic/Buttons/A = A
Classic/Buttons/B = B
Classic/Buttons/X = X
Classic/Buttons/Y = Y
Classic/Buttons/ZL = L2
Classic/Buttons/ZR = R2
Classic/Buttons/- = Select
Classic/Buttons/+ = Start
Classic/Buttons/Home = Home
Classic/Left Stick/Up = \`Libretro/1/Analog:Y0-\`
Classic/Left Stick/Down = \`Libretro/1/Analog:Y0+\`
Classic/Left Stick/Left = \`Libretro/1/Analog:X0-\`
Classic/Left Stick/Right = \`Libretro/1/Analog:X0+\`
Classic/Right Stick/Up = \`Libretro/1/Analog:Y1-\`
Classic/Right Stick/Down = \`Libretro/1/Analog:Y1+\`
Classic/Right Stick/Left = \`Libretro/1/Analog:X1-\`
Classic/Right Stick/Right = \`Libretro/1/Analog:X1+\`
Classic/Triggers/L = \`Libretro/1/Analog:Trigger0+\`|(L2&!\`Libretro/1/Analog:Trigger0+\`)
Classic/Triggers/R = \`Libretro/1/Analog:Trigger1+\`|(R2&!\`Libretro/1/Analog:Trigger1+\`)
Classic/D-Pad/Up = Up
Classic/D-Pad/Down = Down
Classic/D-Pad/Left = Left
Classic/D-Pad/Right = Right
Nunchuk/Buttons/C = L
Nunchuk/Buttons/Z = \`Libretro/1/Analog:Trigger0+\`|L2
Nunchuk/Stick/Up = \`Libretro/1/Analog:Y0-\`
Nunchuk/Stick/Down = \`Libretro/1/Analog:Y0+\`
Nunchuk/Stick/Left = \`Libretro/1/Analog:X0-\`
Nunchuk/Stick/Right = \`Libretro/1/Analog:X0+\`
Nunchuk/Shake/X = L3
Nunchuk/Shake/Y = L3
Nunchuk/Shake/Z = L3
Rumble/Motor = Rumble
Options/Always Connected = True
`;

function ensureDolphinConfig(configDir) {
  try {
    ensureDirSync(configDir);
    const gcPadPath = path.join(configDir, 'GCPadNew.ini');
    if (!fs.existsSync(gcPadPath) || fs.statSync(gcPadPath).size < 100) {
      fs.writeFileSync(gcPadPath, DOLPHIN_GCPAD_INI, 'utf8');
    }
    const wiiPath = path.join(configDir, 'WiimoteNew.ini');
    if (!fs.existsSync(wiiPath) || fs.statSync(wiiPath).size < 100) {
      fs.writeFileSync(wiiPath, DOLPHIN_WIIMOTE_INI, 'utf8');
    }
    const dolPath = path.join(configDir, 'Dolphin.ini');
    let dolText = fs.existsSync(dolPath) ? fs.readFileSync(dolPath, 'utf8') : '';
    // SIDevice 6 is Dolphin's standard GameCube controller (SI_Device.h:
    // 0 none, 1 N64 microphone, 5 GBA link, 6 GC controller). A 2026-10-30
    // change wrote 1 here, which no GameCube game can use, and rewrote every
    // 6 to 1: put those back.
    dolText = dolText.replace(/^(SIDevice[0-3][ \t]*=[ \t]*)1([ \t]*\r?)$/gm, '$16$2');
    if (!dolText.includes('[Core]')) {
      dolText = `[Core]\nSIDevice0 = 6\nSIDevice1 = 6\nSIDevice2 = 6\nSIDevice3 = 6\nWiimoteSource0 = 1\nWiimoteSource1 = 1\n${dolText}`;
    } else {
      if (!dolText.includes('SIDevice0')) dolText = dolText.replace('[Core]', '[Core]\nSIDevice0 = 6\nSIDevice1 = 6\nSIDevice2 = 6\nSIDevice3 = 6');
      if (!dolText.includes('WiimoteSource0')) dolText = dolText.replace('[Core]', '[Core]\nWiimoteSource0 = 1\nWiimoteSource1 = 1');
    }
    fs.writeFileSync(dolPath, dolText, 'utf8');
  } catch (e) {
    console.error('[engine] ensureDolphinConfig failed:', e && e.message ? e.message : e);
  }
}

const DOLPHIN_STANDALONE_WIN_GCPAD = `[GCPad1]
Device = XInput/0/Gamepad
Buttons/A = \`Button A\`
Buttons/B = \`Button B\`
Buttons/X = \`Button X\`
Buttons/Y = \`Button Y\`
Buttons/Z = \`Shoulder R\`
Buttons/Start = Start
Main Stick/Up = \`Left Y+\`
Main Stick/Down = \`Left Y-\`
Main Stick/Left = \`Left X-\`
Main Stick/Right = \`Left X+\`
C-Stick/Up = \`Right Y+\`
C-Stick/Down = \`Right Y-\`
C-Stick/Left = \`Right X-\`
C-Stick/Right = \`Right X+\`
Triggers/L = \`Trigger L\`
Triggers/R = \`Trigger R\`
Triggers/L-Analog = \`Trigger L\`
Triggers/R-Analog = \`Trigger R\`
D-Pad/Up = \`Pad N\`
D-Pad/Down = \`Pad S\`
D-Pad/Left = \`Pad W\`
D-Pad/Right = \`Pad E\`
Rumble/Motor = \`Motor L\`|\`Motor R\`
Options/Always Connected = True
[GCPad2]
Device = XInput/1/Gamepad
Buttons/A = \`Button A\`
Buttons/B = \`Button B\`
Buttons/X = \`Button X\`
Buttons/Y = \`Button Y\`
Buttons/Z = \`Shoulder R\`
Buttons/Start = Start
Main Stick/Up = \`Left Y+\`
Main Stick/Down = \`Left Y-\`
Main Stick/Left = \`Left X-\`
Main Stick/Right = \`Left X+\`
C-Stick/Up = \`Right Y+\`
C-Stick/Down = \`Right Y-\`
C-Stick/Left = \`Right X-\`
C-Stick/Right = \`Right X+\`
Triggers/L = \`Trigger L\`
Triggers/R = \`Trigger R\`
Triggers/L-Analog = \`Trigger L\`
Triggers/R-Analog = \`Trigger R\`
D-Pad/Up = \`Pad N\`
D-Pad/Down = \`Pad S\`
D-Pad/Left = \`Pad W\`
D-Pad/Right = \`Pad E\`
Options/Always Connected = True
[GCPad3]
Device = XInput/2/Gamepad
Buttons/A = \`Button A\`
Buttons/B = \`Button B\`
Buttons/X = \`Button X\`
Buttons/Y = \`Button Y\`
Buttons/Z = \`Shoulder R\`
Buttons/Start = Start
Main Stick/Up = \`Left Y+\`
Main Stick/Down = \`Left Y-\`
Main Stick/Left = \`Left X-\`
Main Stick/Right = \`Left X+\`
C-Stick/Up = \`Right Y+\`
C-Stick/Down = \`Right Y-\`
C-Stick/Left = \`Right X-\`
C-Stick/Right = \`Right X+\`
Triggers/L = \`Trigger L\`
Triggers/R = \`Trigger R\`
Triggers/L-Analog = \`Trigger L\`
Triggers/R-Analog = \`Trigger R\`
D-Pad/Up = \`Pad N\`
D-Pad/Down = \`Pad S\`
D-Pad/Left = \`Pad W\`
D-Pad/Right = \`Pad E\`
Options/Always Connected = True
[GCPad4]
Device = XInput/3/Gamepad
Buttons/A = \`Button A\`
Buttons/B = \`Button B\`
Buttons/X = \`Button X\`
Buttons/Y = \`Button Y\`
Buttons/Z = \`Shoulder R\`
Buttons/Start = Start
Main Stick/Up = \`Left Y+\`
Main Stick/Down = \`Left Y-\`
Main Stick/Left = \`Left X-\`
Main Stick/Right = \`Left X+\`
C-Stick/Up = \`Right Y+\`
C-Stick/Down = \`Right Y-\`
C-Stick/Left = \`Right X-\`
C-Stick/Right = \`Right X+\`
Triggers/L = \`Trigger L\`
Triggers/R = \`Trigger R\`
Triggers/L-Analog = \`Trigger L\`
Triggers/R-Analog = \`Trigger R\`
D-Pad/Up = \`Pad N\`
D-Pad/Down = \`Pad S\`
D-Pad/Left = \`Pad W\`
D-Pad/Right = \`Pad E\`
Options/Always Connected = True
`;

const DOLPHIN_STANDALONE_LINUX_GCPAD = `[GCPad1]
Device = SDL/0/Gamepad
Buttons/A = \`Button 0\`
Buttons/B = \`Button 1\`
Buttons/X = \`Button 2\`
Buttons/Y = \`Button 3\`
Buttons/Z = \`Button 10\`
Buttons/Start = \`Button 6\`
Main Stick/Up = \`Axis 1-\`
Main Stick/Down = \`Axis 1+\`
Main Stick/Left = \`Axis 0-\`
Main Stick/Right = \`Axis 0+\`
C-Stick/Up = \`Axis 3-\`
C-Stick/Down = \`Axis 3+\`
C-Stick/Left = \`Axis 2-\`
C-Stick/Right = \`Axis 2+\`
Triggers/L = \`Axis 4+\`
Triggers/R = \`Axis 5+\`
Triggers/L-Analog = \`Axis 4+\`
Triggers/R-Analog = \`Axis 5+\`
D-Pad/Up = \`Hat 0 N\`
D-Pad/Down = \`Hat 0 S\`
D-Pad/Left = \`Hat 0 W\`
D-Pad/Right = \`Hat 0 E\`
`;

const DOLPHIN_STANDALONE_WIN_WIIMOTE = `[Wiimote1]
Device = XInput/0/Gamepad
Options/Sideways Wiimote = 1
Buttons/A = \`Button A\`
Buttons/B = \`Button B\`
Buttons/1 = \`Button X\`
Buttons/2 = \`Button Y\`
Buttons/- = Back
Buttons/+ = Start
D-Pad/Up = \`Left Y+\`|\`Pad N\`
D-Pad/Down = \`Left Y-\`|\`Pad S\`
D-Pad/Left = \`Left X-\`|\`Pad W\`
D-Pad/Right = \`Left X+\`|\`Pad E\`
Extension = Nunchuk
Nunchuk/Stick/Up = \`Left Y+\`
Nunchuk/Stick/Down = \`Left Y-\`
Nunchuk/Stick/Left = \`Left X-\`
Nunchuk/Stick/Right = \`Left X+\`
Nunchuk/Buttons/C = \`Shoulder L\`
Nunchuk/Buttons/Z = \`Trigger L\`
`;

const DOLPHIN_STANDALONE_LINUX_WIIMOTE = `[Wiimote1]
Device = SDL/0/Gamepad
Options/Sideways Wiimote = 1
Buttons/A = \`Button 0\`
Buttons/B = \`Button 1\`
Buttons/1 = \`Button 2\`
Buttons/2 = \`Button 3\`
Buttons/- = \`Button 4\`
Buttons/+ = \`Button 6\`
D-Pad/Up = \`Axis 1-\`|\`Hat 0 N\`
D-Pad/Down = \`Axis 1+\`|\`Hat 0 S\`
D-Pad/Left = \`Axis 0-\`|\`Hat 0 W\`
D-Pad/Right = \`Axis 0+\`|\`Hat 0 E\`
Extension = Nunchuk
Nunchuk/Stick/Up = \`Axis 1-\`
Nunchuk/Stick/Down = \`Axis 1+\`
Nunchuk/Stick/Left = \`Axis 0-\`
Nunchuk/Stick/Right = \`Axis 0+\`
Nunchuk/Buttons/C = \`Button 9\`
Nunchuk/Buttons/Z = \`Axis 4+\`
`;

function ensureStandaloneDolphinControllerConfig(emuPath) {
  const dirs = [];
  const home = os.homedir();
  if (IS_WIN) {
    if (process.env.USERPROFILE) dirs.push(path.join(process.env.USERPROFILE, 'Documents', 'Dolphin Emulator', 'Config'));
    if (process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'Dolphin Emulator', 'Config'));
    dirs.push(path.join(home, 'Documents', 'Dolphin Emulator', 'Config'));
    if (emuPath) dirs.push(path.join(path.dirname(emuPath), 'User', 'Config'));

    // Also include RetroArch & SaveState Engine user config directories
    const retroBase = 'C:\\RetroArch-Win64';
    if (fs.existsSync(retroBase)) {
      dirs.push(path.join(retroBase, 'saves', 'User', 'Config'));
      dirs.push(path.join(retroBase, 'system', 'dolphin-emu', 'User', 'Config'));
    }
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    const nativeSaves = path.join(appData, 'NexusEmuHost', 'native-saves');
    if (fs.existsSync(nativeSaves)) {
      try {
        for (const u of fs.readdirSync(nativeSaves)) {
          const uPath = path.join(nativeSaves, u);
          try {
            if (fs.statSync(uPath).isDirectory()) {
              dirs.push(path.join(uPath, 'User', 'Config'));
            }
          } catch {}
        }
      } catch {}
    }
    const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const clientRoot = path.join(localApp, 'NexusEmuClient');
    dirs.push(path.join(clientRoot, 'engine', 'saves', 'User', 'Config'));
    dirs.push(path.join(clientRoot, 'engine', 'system', 'dolphin-emu', 'User', 'Config'));
    dirs.push(path.join(clientRoot, 'Emulation', 'saves', 'User', 'Config'));
  } else {
    dirs.push(path.join(home, '.config', 'dolphin-emu'));
    dirs.push(path.join(home, '.var', 'app', 'org.DolphinEmu.dolphin-emu', 'config', 'dolphin-emu'));
    dirs.push(path.join(home, '.config', 'retroarch', 'saves', 'User', 'Config'));
    dirs.push(path.join(home, '.config', 'retroarch', 'system', 'dolphin-emu', 'User', 'Config'));
  }

  for (const configDir of dirs) {
    try {
      const isLibretro = /retroarch|native-saves|engine/i.test(configDir);
      // RetroArch and engine folders only when that copy of Dolphin has
      // already made them; never create folders for emulators not in use.
      if (isLibretro && !fs.existsSync(configDir)) continue;
      ensureDirSync(configDir);
      const gcPadPath = path.join(configDir, 'GCPadNew.ini');
      let gcPadText = fs.existsSync(gcPadPath) ? fs.readFileSync(gcPadPath, 'utf8') : '';

      // Write the bindings when missing or broken; a player's own remaps stay.
      if (!fs.existsSync(gcPadPath) || gcPadText.length < 100 || gcPadText.includes('Buttons/Z = `D`') || gcPadText.includes('WGInput')) {
        fs.writeFileSync(gcPadPath, isLibretro ? DOLPHIN_GCPAD_INI : (IS_WIN ? DOLPHIN_STANDALONE_WIN_GCPAD : DOLPHIN_STANDALONE_LINUX_GCPAD), 'utf8');
      }

      const wiiPath = path.join(configDir, 'WiimoteNew.ini');
      if (!fs.existsSync(wiiPath) || fs.statSync(wiiPath).size < 100) {
        fs.writeFileSync(wiiPath, isLibretro ? DOLPHIN_WIIMOTE_INI : (IS_WIN ? DOLPHIN_STANDALONE_WIN_WIIMOTE : DOLPHIN_STANDALONE_LINUX_WIIMOTE), 'utf8');
      }

      const dolPath = path.join(configDir, 'Dolphin.ini');
      let dolText = fs.existsSync(dolPath) ? fs.readFileSync(dolPath, 'utf8') : '';
      // Dolphin's SIDevice numbers (standalone and libretro alike): 0 none,
      // 1 N64 microphone, 5 GBA link, 6 Standard Controller, 12 WiiU adapter.
      // An earlier "fix" wrote 1 believing it meant Standard Controller, so
      // every pad became a microphone and GameCube games ignored the buttons
      // (2026-11-09). 1 and missing become 6; any other choice is kept.
      const targetSI = 6;
      dolText = dolText.replace(/^(SIDevice[0-3][ \t]*=[ \t]*)1([ \t]*\r?)$/gm, `$1${targetSI}$2`);
      if (!dolText.includes('[Core]')) {
        dolText = `[Core]\nSIDevice0 = ${targetSI}\nSIDevice1 = ${targetSI}\nSIDevice2 = ${targetSI}\nSIDevice3 = ${targetSI}\nWiimoteSource0 = 1\nWiimoteSource1 = 1\n${dolText}`;
      } else {
        if (!dolText.includes('SIDevice0')) dolText = dolText.replace('[Core]', `[Core]\nSIDevice0 = ${targetSI}\nSIDevice1 = ${targetSI}\nSIDevice2 = ${targetSI}\nSIDevice3 = ${targetSI}`);
        if (!dolText.includes('WiimoteSource0')) dolText = dolText.replace('[Core]', '[Core]\nWiimoteSource0 = 1\nWiimoteSource1 = 1');
      }
      fs.writeFileSync(dolPath, dolText, 'utf8');
    } catch {
      /* skip unwritable path */
    }
  }
}

const PCSX2_DEFAULT_INI = `[UI]
SetupWizardIncomplete = false
ConfirmShutdown = false
InhibitScreensaver = true
StartFullscreen = false
HideMouseCursor = true

[Folders]
Bios = bios
Snapshots = snaps
Savestates = sstates
MemoryCards = memcards
Logs = logs
Cheats = cheats
Patches = patches

[Filenames]
Bios = SCPH-70012_BIOS_V12_USA_200.BIN

[EmuCore]
EnableCheats = true

[Pad]
MultitapPort1 = false
MultitapPort2 = false

[Pad1]
Type = DualShock2
InvertL = 0
InvertR = 0
Deadzone = 0
AxisScale = 1.33
LargeMotorScale = 1
SmallMotorScale = 1
ButtonDeadzone = 0
PressureModifier = 0.5
Up = XInput-0/DPadUp
Right = XInput-0/DPadRight
Down = XInput-0/DPadDown
Left = XInput-0/DPadLeft
Triangle = XInput-0/Y
Circle = XInput-0/B
Cross = XInput-0/A
Square = XInput-0/X
Select = XInput-0/Back
Start = XInput-0/Start
L1 = XInput-0/LeftShoulder
L2 = XInput-0/+LeftTrigger
R1 = XInput-0/RightShoulder
R2 = XInput-0/+RightTrigger
L3 = XInput-0/LeftStick
R3 = XInput-0/RightStick
LUp = XInput-0/-LeftY
LRight = XInput-0/+LeftX
LDown = XInput-0/+LeftY
LLeft = XInput-0/-LeftX
RUp = XInput-0/-RightY
RRight = XInput-0/+RightX
RDown = XInput-0/+RightY
RLeft = XInput-0/-RightX
LargeMotor = XInput-0/LargeMotor
SmallMotor = XInput-0/SmallMotor

[Pad2]
Type = DualShock2
InvertL = 0
InvertR = 0
Deadzone = 0
AxisScale = 1.33
LargeMotorScale = 1
SmallMotorScale = 1
ButtonDeadzone = 0
PressureModifier = 0.5
Up = XInput-1/DPadUp
Right = XInput-1/DPadRight
Down = XInput-1/DPadDown
Left = XInput-1/DPadLeft
Triangle = XInput-1/Y
Circle = XInput-1/B
Cross = XInput-1/A
Square = XInput-1/X
Select = XInput-1/Back
Start = XInput-1/Start
L1 = XInput-1/LeftShoulder
L2 = XInput-1/+LeftTrigger
R1 = XInput-1/RightShoulder
R2 = XInput-1/+RightTrigger
L3 = XInput-1/LeftStick
R3 = XInput-1/RightStick
LUp = XInput-1/-LeftY
LRight = XInput-1/+LeftX
LDown = XInput-1/+LeftY
LLeft = XInput-1/-LeftX
RUp = XInput-1/-RightY
RRight = XInput-1/+RightX
RDown = XInput-1/+RightY
RLeft = XInput-1/-RightX
LargeMotor = XInput-1/LargeMotor
SmallMotor = XInput-1/SmallMotor

[Pad3]
Type = DualShock2
Up = XInput-2/DPadUp
Right = XInput-2/DPadRight
Down = XInput-2/DPadDown
Left = XInput-2/DPadLeft
Triangle = XInput-2/Y
Circle = XInput-2/B
Cross = XInput-2/A
Square = XInput-2/X
Select = XInput-2/Back
Start = XInput-2/Start
L1 = XInput-2/LeftShoulder
L2 = XInput-2/+LeftTrigger
R1 = XInput-2/RightShoulder
R2 = XInput-2/+RightTrigger
L3 = XInput-2/LeftStick
R3 = XInput-2/RightStick
LUp = XInput-2/-LeftY
LRight = XInput-2/+LeftX
LDown = XInput-2/+LeftY
LLeft = XInput-2/-LeftX
RUp = XInput-2/-RightY
RRight = XInput-2/+RightX
RDown = XInput-2/+RightY
RLeft = XInput-2/-RightX

[Pad4]
Type = DualShock2
Up = XInput-3/DPadUp
Right = XInput-3/DPadRight
Down = XInput-3/DPadDown
Left = XInput-3/DPadLeft
Triangle = XInput-3/Y
Circle = XInput-3/B
Cross = XInput-3/A
Square = XInput-3/X
Select = XInput-3/Back
Start = XInput-3/Start
L1 = XInput-3/LeftShoulder
L2 = XInput-3/+LeftTrigger
R1 = XInput-3/RightShoulder
R2 = XInput-3/+RightTrigger
L3 = XInput-3/LeftStick
R3 = XInput-3/RightStick
LUp = XInput-3/-LeftY
LRight = XInput-3/+LeftX
LDown = XInput-3/+LeftY
LLeft = XInput-3/-LeftX
RUp = XInput-3/-RightY
RRight = XInput-3/+RightX
RDown = XInput-3/+RightY
RLeft = XInput-3/-RightX
`;

function ensureStandalonePcsx2Config(emuPath) {
  try {
    const home = os.homedir();
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');

    // 1. Candidate directories where BIOS files might exist
    const ra = installedRetroArch();
    const raBios = ra ? path.join(path.dirname(ra), 'system', 'pcsx2', 'bios') : null;
    const biosSourceDirs = [
      raBios,
      path.join(engineSystemDir, 'pcsx2', 'bios'),
      path.join(engineDir, 'bios'),
      path.join(home, 'Documents', 'PCSX2', 'bios'),
      path.join(appData, 'PCSX2', 'bios'),
      path.join(appData, 'NexusEmuHost', 'bios'),
      path.join(appData, 'NexusEmuHost', 'bios', 'pcsx2'),
      'C:\\Users\\mraaz\\AppData\\Roaming\\NexusEmuHost\\bios',
      'C:\\Users\\mraaz\\AppData\\Roaming\\NexusEmuHost\\bios\\pcsx2',
      'C:\\Users\\mraaz\\nexus-cloud-media\\roms\\bios',
      'C:\\Users\\mraaz\\nexus-cloud-media\\roms\\bios\\pcsx2',
      emuPath ? path.join(path.dirname(emuPath), 'bios') : null,
      'C:\\RetroArch-Win64\\system\\pcsx2\\bios',
    ].filter(Boolean);

    // Recursively collect all candidate BIOS files
    function findBiosFiles(dir, depth = 0) {
      if (!dir || !fs.existsSync(dir) || depth > 2) return [];
      const res = [];
      try {
        const ents = fs.readdirSync(dir, { withFileTypes: true });
        for (const ent of ents) {
          const p = path.join(dir, ent.name);
          if (ent.isDirectory()) {
            res.push(...findBiosFiles(p, depth + 1));
          } else if (/\.(bin|rom\d?)$/i.test(ent.name)) {
            try {
              if (fs.statSync(p).size > 100_000) res.push({ name: ent.name, path: p, dir });
            } catch {}
          }
        }
      } catch {}
      return res;
    }

    let allBios = [];
    for (const bDir of biosSourceDirs) {
      allBios.push(...findBiosFiles(bDir));
    }

    // Pick best BIOS file (favoring US/EU SCPH-70012/SCPH-39001/etc)
    const bestCandidate = allBios.find((b) => /70012/i.test(b.name)) ||
      allBios.find((b) => /SCPH/i.test(b.name)) ||
      allBios[0];

    const bestBiosFile = bestCandidate?.name || 'SCPH-70012_BIOS_V12_USA_200.BIN';
    const bestBiosDir = bestCandidate?.dir || '';

    // 2. Target PCSX2 directories: Documents, AppData, Engine data/system, and emulator dir
    const targetBaseDirs = [
      path.join(home, 'Documents', 'PCSX2'),
      path.join(appData, 'PCSX2'),
      path.join(engineDir, 'data', 'pcsx2'),
      path.join(engineDir, 'data', 'PCSX2'),
      path.join(engineDir, 'system', 'pcsx2'),
    ];
    if (emuPath && !/Program Files/i.test(emuPath) && (fs.existsSync(path.join(path.dirname(emuPath), 'portable.ini')) || fs.existsSync(path.join(path.dirname(emuPath), 'portable.txt')))) {
      targetBaseDirs.push(path.dirname(emuPath));
    }

    // 3. Ensure BIOS is present in all target directories and Engine dirs
    const allBiosDestDirs = [
      ...targetBaseDirs.map((b) => path.join(b, 'bios')),
      path.join(engineDir, 'bios'),
      path.join(engineSystemDir, 'pcsx2', 'bios'),
    ];

    for (const bDest of allBiosDestDirs) {
      try {
        ensureDirSync(bDest);
        if (bestCandidate && !fs.existsSync(path.join(bDest, bestCandidate.name))) {
          try { fs.copyFileSync(bestCandidate.path, path.join(bDest, bestCandidate.name)); } catch {}
        }
        if (bestBiosDir && fs.existsSync(bestBiosDir)) {
          for (const ent of fs.readdirSync(bestBiosDir)) {
            const src = path.join(bestBiosDir, ent);
            const dst = path.join(bDest, ent);
            if (!fs.existsSync(dst) && fs.statSync(src).isFile() && /\.(bin|rom\d?|mec|nvm|erom|rom1|rom2)$/i.test(ent)) {
              try { fs.copyFileSync(src, dst); } catch {}
            }
          }
        }
      } catch {}
    }

    // 4. Ensure PCSX2.ini is properly initialized in each config directory with absolute BIOS paths
    for (const base of targetBaseDirs) {
      const inisDir = path.join(base, 'inis');
      const bDest = path.join(base, 'bios').replace(/\\/g, '/');
      try {
        ensureDirSync(inisDir);
        const iniPath = path.join(inisDir, 'PCSX2.ini');
        let iniText = fs.existsSync(iniPath) ? fs.readFileSync(iniPath, 'utf8') : '';

        const biosName = bestBiosFile;

        if (!iniText || iniText.length < 50 || !iniText.includes('SetupWizardIncomplete')) {
          let content = PCSX2_DEFAULT_INI
            .replace('Bios = bios', `Bios = ${bDest}`)
            .replace('SCPH-70012_BIOS_V12_USA_200.BIN', biosName);
          fs.writeFileSync(iniPath, content, 'utf8');
        } else {
          let modified = false;
          // Bypass setup wizard completely
          if (/SetupWizardIncomplete\s*=\\s*true/i.test(iniText)) {
            iniText = iniText.replace(/SetupWizardIncomplete\s*=\s*true/gi, 'SetupWizardIncomplete = false');
            modified = true;
          }
          if (!iniText.includes('SetupWizardIncomplete')) {
            if (iniText.includes('[UI]')) {
              iniText = iniText.replace('[UI]', '[UI]\nSetupWizardIncomplete = false');
            } else {
              iniText = `[UI]\nSetupWizardIncomplete = false\nConfirmShutdown = false\n${iniText}`;
            }
            modified = true;
          }
          if (/ConfirmShutdown\s*=\s*true/i.test(iniText)) {
            iniText = iniText.replace(/ConfirmShutdown\s*=\s*true/gi, 'ConfirmShutdown = false');
            modified = true;
          }
          if (/InhibitScreensaver\s*=\s*false/i.test(iniText)) {
            iniText = iniText.replace(/InhibitScreensaver\s*=\s*false/gi, 'InhibitScreensaver = true');
            modified = true;
          }
          // Ensure Folders section has absolute BIOS folder
          if (!iniText.includes('[Folders]')) {
            iniText += `\n[Folders]\nBios = ${bDest}\nSnapshots = snaps\nSavestates = sstates\nMemoryCards = memcards\nLogs = logs\nCheats = cheats\nPatches = patches\n`;
            modified = true;
          } else if (!iniText.includes(`Bios = ${bDest}`)) {
            iniText = iniText.replace(/\[Folders\][^\[]*/i, (m) => {
              if (/Bios\s*=/i.test(m)) {
                return m.replace(/Bios\s*=[^\r\n]*/i, `Bios = ${bDest}`);
              }
              return `${m}\nBios = ${bDest}\n`;
            });
            modified = true;
          }
          // Ensure Filenames section has valid Bios entry
          if (!iniText.includes('[Filenames]')) {
            iniText += `\n[Filenames]\nBios = ${biosName}\n`;
            modified = true;
          } else if (!iniText.includes('Bios =') || /Bios\s*=\s*$/m.test(iniText) || iniText.includes('Bios = \n')) {
            iniText = iniText.replace('[Filenames]', `[Filenames]\nBios = ${biosName}`);
            modified = true;
          } else if (bestBiosFile && !iniText.includes(bestBiosFile)) {
            iniText = iniText.replace(/Bios\s*=[^\r\n]*/i, `Bios = ${biosName}`);
            modified = true;
          }
          // AutoUpdater off so no popups interrupt launch
          if (!iniText.includes('[AutoUpdater]')) {
            iniText += `\n[AutoUpdater]\nCheckAtStartup = false\n`;
            modified = true;
          } else if (/CheckAtStartup\s*=\s*true/i.test(iniText)) {
            iniText = iniText.replace(/CheckAtStartup\s*=\s*true/gi, 'CheckAtStartup = false');
            modified = true;
          }
          // Controller bindings
          if (!iniText.includes('[Pad1]') || !iniText.includes('XInput-0')) {
            iniText += `\n[Pad1]\nType = DualShock2\nInvertL = 0\nInvertR = 0\nDeadzone = 0.05\nAxisScale = 1.33\nLargeMotorScale = 1\nSmallMotorScale = 1\nButtonDeadzone = 0\nPressureModifier = 0.5\nUp = XInput-0/DPadUp\nRight = XInput-0/DPadRight\nDown = XInput-0/DPadDown\nLeft = XInput-0/DPadLeft\nTriangle = XInput-0/Y\nCircle = XInput-0/B\nCross = XInput-0/A\nSquare = XInput-0/X\nSelect = XInput-0/Back\nStart = XInput-0/Start\nL1 = XInput-0/LeftShoulder\nL2 = XInput-0/+LeftTrigger\nR1 = XInput-0/RightShoulder\nR2 = XInput-0/+RightTrigger\nL3 = XInput-0/LeftStick\nR3 = XInput-0/RightStick\nLUp = XInput-0/-LeftY\nLRight = XInput-0/+LeftX\nLDown = XInput-0/+LeftY\nLLeft = XInput-0/-LeftX\nRUp = XInput-0/-RightY\nRRight = XInput-0/+RightX\nRDown = XInput-0/+RightY\nRLeft = XInput-0/-RightX\nLargeMotor = XInput-0/LargeMotor\nSmallMotor = XInput-0/SmallMotor\n`;
            modified = true;
          }
          if (!iniText.includes('[Pad2]') || !iniText.includes('XInput-1')) {
            iniText += `\n[Pad2]\nType = DualShock2\nInvertL = 0\nInvertR = 0\nDeadzone = 0.05\nAxisScale = 1.33\nLargeMotorScale = 1\nSmallMotorScale = 1\nButtonDeadzone = 0\nPressureModifier = 0.5\nUp = XInput-1/DPadUp\nRight = XInput-1/DPadRight\nDown = XInput-1/DPadDown\nLeft = XInput-1/DPadLeft\nTriangle = XInput-1/Y\nCircle = XInput-1/B\nCross = XInput-1/A\nSquare = XInput-1/X\nSelect = XInput-1/Back\nStart = XInput-1/Start\nL1 = XInput-1/LeftShoulder\nL2 = XInput-1/+LeftTrigger\nR1 = XInput-1/RightShoulder\nR2 = XInput-1/+RightTrigger\nL3 = XInput-1/LeftStick\nR3 = XInput-1/RightStick\nLUp = XInput-1/-LeftY\nLRight = XInput-1/+LeftX\nLDown = XInput-1/+LeftY\nLLeft = XInput-1/-LeftX\nRUp = XInput-1/-RightY\nRRight = XInput-1/+RightX\nRDown = XInput-1/+RightY\nRLeft = XInput-1/-RightX\nLargeMotor = XInput-1/LargeMotor\nSmallMotor = XInput-1/SmallMotor\n`;
            modified = true;
          }
          if (modified) {
            fs.writeFileSync(iniPath, iniText, 'utf8');
          }
        }
      } catch (e) {
        console.error('[engine] ensureStandalonePcsx2Config failed for', base, e && e.message ? e.message : e);
      }
    }
  } catch (e) {
    console.error('[engine] ensureStandalonePcsx2Config error:', e && e.message ? e.message : e);
  }
}

async function ensureCoreSystemFiles(retroarchPath, coreId) {
  const spec = CORE_SYSTEM_FILES[coreId];
  if (!spec) return { ok: true, detail: 'No system files needed' };
  const systemDir = path.join(path.dirname(retroarchPath), 'system');
  if (fs.existsSync(path.join(systemDir, spec.marker))) {
    await ensureCoreSystemExtras(spec, systemDir);
    return { ok: true, installed: false, detail: 'System files already present' };
  }
  try {
    const res = await fetch(spec.url, { signal: AbortSignal.timeout(180_000) });
    if (!res.ok) return { ok: false, detail: `System files download failed: HTTP ${res.status}` };
    ensureDirSync(systemDir);
    await extractZip(Buffer.from(await res.arrayBuffer()), systemDir);
    await ensureCoreSystemExtras(spec, systemDir);
    const ok = fs.existsSync(path.join(systemDir, spec.marker));
    return ok
      ? { ok: true, installed: true, detail: 'System files installed' }
      : { ok: false, detail: 'System files extracted but expected file is missing' };
  } catch (e) {
    return { ok: false, detail: `System files install failed: ${e && e.message ? e.message : e}` };
  }
}

async function ensureRetroArchCore(retroarchPath, platform) {
  const existing = getCorePath(retroarchPath, platform);
  if (existing) return { ok: true, installed: false, path: existing, detail: 'Core already present' };
  const p = String(platform || '').toLowerCase();
  const coreId = PLATFORM_CORES[p];
  if (!coreId) return { ok: true, detail: `No core mapping for '${platform}'` };
  try {
    const sources = coreDownloadUrls(coreId);
    let buf = null;
    let lastDetail = '';
    for (const url of sources) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok) { lastDetail = `HTTP ${res.status}`; continue; }
        const got = Buffer.from(await res.arrayBuffer());
        // A mirror that answers 200 with an error page (or an empty body) must
        // not be mistaken for a core — every real core zip is far bigger.
        if (got.length < 4096) { lastDetail = `suspiciously small (${got.length} bytes)`; continue; }
        buf = got;
        console.log(`[client-launcher] core ${coreId} from ${url.includes('/api/emulator/native-core/') ? 'host mirror' : 'libretro buildbot'}`);
        break;
      } catch (e) {
        lastDetail = e && e.message ? e.message : String(e);
      }
    }
    if (!buf) return { ok: false, coreId, detail: `Core download failed: ${lastDetail || 'no source reachable'}` };
    const coresDir = pickWritableCoreDir(retroarchPath);
    await extractZip(buf, coresDir);
    const after = firstExisting([path.join(coresDir, `${coreId}_libretro${CORE_EXT}`), getCorePath(retroarchPath, platform)]);
    if (after) return { ok: true, installed: true, coreId, path: after, detail: 'Core installed' };
    return { ok: false, coreId, detail: 'Core install attempted but not detected' };
  } catch (e) {
    return { ok: false, coreId, detail: `Core download failed: ${e && e.message ? e.message : e}` };
  }
}

// ── ROM download + launch ────────────────────────────────────────────────────
// The host answers /api/games/<id>/download with
//   Content-Disposition: attachment; filename="Battletoads in Battlemaniacs (USA).zip"
// which is the ONLY place the real name (and therefore the real extension)
// appears — the URL path itself carries neither. Ignoring it meant every
// cached ROM landed as "<gameId>.rom" (romExtFromUrl's fallback), and a .rom
// file is content RetroArch cannot identify: it will not auto-extract it (that
// is keyed on a .zip extension) and snes9x/mGBA/etc. reject it because it
// matches none of their declared extensions. RetroArch then falls back to its
// own menu — the "Load Content" screen instead of the game.
function filenameFromDisposition(res) {
  try {
    const cd = res.headers.get('content-disposition');
    if (!cd) return null;
    // filename*=UTF-8''... wins over the plain filename="..." when present.
    const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(cd);
    if (star && star[1]) return decodeURIComponent(star[1].trim());
    const plain = /filename\s*=\s*"([^"]+)"/i.exec(cd) || /filename\s*=\s*([^;]+)/i.exec(cd);
    if (plain && plain[1]) return plain[1].trim();
  } catch { /* fall through */ }
  return null;
}

// Last resort when the server sends no disposition: the container formats we
// actually receive are self-identifying in their first few bytes.
function extFromMagic(buf) {
  if (!buf || buf.length < 4) return null;
  if (buf[0] === 0x50 && buf[1] === 0x4B && (buf[2] === 3 || buf[2] === 5 || buf[2] === 7)) return '.zip';
  if (buf[0] === 0x37 && buf[1] === 0x7A && buf[2] === 0xBC && buf[3] === 0xAF) return '.7z';
  if (buf[0] === 0x52 && buf[1] === 0x61 && buf[2] === 0x72 && buf[3] === 0x21) return '.rar';
  return null;
}

function romExtFromUrl(url) {
  try {
    const name = path.basename(new URL(url).pathname);
    const ext = path.extname(name);
    if (ext && ext.length <= 8) return ext;
  } catch { /* fall through */ }
  return '.rom';
}

function sanitizeName(s) {
  return String(s || '').replace(/[\/:*?"<>|\\]/g, '_').replace(/\s+/g, ' ').trim() || 'nexus_game';
}

// Keyed by whatever the caller passes as progressKey (gameId, for ROM
// downloads) so /cache-rom/progress can answer "how far along is this
// specific download" while the main /cache-rom request is still in flight —
// that request only responds once the WHOLE file is saved, so without this
// there was no way to tell a slow-but-working multi-GB download apart from
// one that had actually stalled: nothing on disk changed either way, since
// the old implementation buffered the entire response in memory before ever
// touching the filesystem.
const downloadProgress = new Map(); // progressKey -> { received, total, startedAt }

// No bytes for this long means the connection has gone silently dead — a
// half-open TCP socket over a tunnel or flaky Wi-Fi link, common on exactly
// the kind of setup this launcher runs on — not that the transfer is merely
// slow. Node's fetch() does not surface this on its own: reader.read() just
// never settles, so without this the old implementation hung until the
// unconditional 30-minute abort, with the UI frozen at whatever byte count
// it last polled (often a small early number like "16 KB" if the stall hit
// near the start) — the desktop "Console Vault" counterpart to the same
// class of bug already fixed in the browser (useBrowserRomCache) and native
// mobile (useMobileRomCache) download paths.
const DL_STALL_MS = 20_000;
const DL_MAX_RESUMES = 5;

async function downloadToFile(url, dest, progressKey, keepName = false) {
  ensureDirSync(path.dirname(dest));
  // Unique per call, not a fixed `${dest}.nexusdl`: two concurrent
  // downloads of the same game (see dedupeLaunch's comment for how that
  // happened routinely) both opened a write stream on the SAME temp path
  // and interleaved their bytes into it, then each renamed the resulting
  // mangled file into place — producing exactly the 0-byte and truncated
  // ROMs behind "download says 0KB" and emulators crashing on load.
  // dedupeLaunch now prevents that pairing at the source; keeping the temp
  // name unique means no other pair of callers (e.g. /cache-rom racing a
  // /launch for the same title) can reintroduce it.
  const tmp = `${dest}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.nexusdl`;
  const writeStream = fs.createWriteStream(tmp);
  let total = 0;
  let received = 0;
  let resumes = 0;
  let usedStreamingPath = true;
  // Real name/extension as reported by the host, learned from the first
  // response. See filenameFromDisposition for why this matters.
  let serverName = null;
  let firstBytes = null;
  if (progressKey) downloadProgress.set(progressKey, { received: 0, total: 0, startedAt: Date.now() });

  const writeChunk = (value) => new Promise((resolve) => {
    const buf = Buffer.from(value);
    if (!firstBytes && buf.length) firstBytes = buf.subarray(0, 8);
    if (writeStream.write(buf)) resolve();
    else writeStream.once('drain', resolve);
  });

  // One pass over the network: (re)opens the connection at `received` and
  // reads until it finishes or falls silent. Returns true once the file is
  // whole. Thrown errors (not stalls) are handled by the caller's retry loop.
  const runAttempt = async () => {
    const headers = { 'User-Agent': 'NexusEmuLauncher/4-electron' };
    if (received > 0) headers.Range = `bytes=${received}-`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok && res.status !== 206) throw new Error(`HTTP ${res.status}`);

    if (!serverName) serverName = filenameFromDisposition(res);

    if (total === 0) {
      const contentLength = parseInt(res.headers.get('content-length') ?? '0', 10);
      const contentRange = res.headers.get('content-range');
      // On a 206 the real total lives in "Content-Range: bytes X-Y/TOTAL".
      total = contentRange
        ? Number(contentRange.split('/')[1]) || contentLength + received
        : contentLength;
    }

    if (!res.body || typeof res.body.getReader !== 'function') {
      // Fallback for any fetch polyfill without a streamable body — same
      // behavior as before, just without live progress or resume.
      usedStreamingPath = false;
      const buf = Buffer.from(await res.arrayBuffer());
      received = buf.length;
      await writeChunk(buf);
      return true;
    }

    // Asked to resume but got the whole file back (a proxy or CDN that
    // ignores Range answers 200, not 206). Appending it would leave the
    // first `received` bytes in the ROM twice, so drop them from this body.
    let skip = received > 0 && res.status === 200 ? received : 0;
    if (skip) {
      total = parseInt(res.headers.get('content-length') ?? '0', 10) || total;
      received = 0;
    }

    const reader = res.body.getReader();
    for (;;) {
      // A dead stream never settles read(), so awaiting it alone would hang
      // forever — exactly the "frozen at a few KB" symptom. Race it against
      // a silence timer instead.
      let timer;
      const stalled = new Promise((resolve) => { timer = setTimeout(() => resolve('stall'), DL_STALL_MS); });
      const next = await Promise.race([reader.read(), stalled]);
      clearTimeout(timer);

      if (next === 'stall') {
        try { await reader.cancel(); } catch { /* already dead */ }
        return false;
      }
      const { done, value: chunk } = next;
      if (done) break;
      if (!chunk || !chunk.length) continue;
      let value = chunk;
      if (skip) {
        const drop = Math.min(skip, value.length);
        skip -= drop;
        received += drop;
        value = value.subarray(drop);
        if (!value.length) continue;
      }
      received += value.length;
      if (progressKey) downloadProgress.set(progressKey, { received, total, startedAt: downloadProgress.get(progressKey)?.startedAt ?? Date.now() });
      await writeChunk(value);
    }
    return total === 0 || received >= total;
  };

  try {
    // Resume from the exact byte reached rather than starting over — the
    // server advertises Accept-Ranges and honours partial requests, so a
    // stalled multi-GB ISO costs a reconnect, not the whole transfer again.
    let complete = await runAttempt();
    while (!complete && usedStreamingPath && resumes < DL_MAX_RESUMES) {
      resumes++;
      try {
        complete = await runAttempt();
      } catch (e) {
        if (resumes >= DL_MAX_RESUMES) throw e;
      }
    }
    await new Promise((resolve, reject) => writeStream.end((err) => (err ? reject(err) : resolve())));
  } catch (e) {
    // Any failure — HTTP 401/404, a dead tunnel, the write stream erroring —
    // must not leave its partial ".nexusdl" behind. They accumulate in the ROM
    // folder, are picked up by nothing, and a 0-byte one sitting next to a real
    // ROM is exactly the kind of debris that makes "why is this folder full of
    // junk" reports. The rename on success consumes the temp file, so reaching
    // here always means there is one to clear.
    try { writeStream.destroy(); } catch { /* already closed */ }
    try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ }
    throw e;
  } finally {
    if (progressKey) downloadProgress.delete(progressKey);
  }

  // A 0-byte or short-of-Content-Length response (auth hiccup mid-stream,
  // tunnel blip) used to still get renamed into place and reported as a
  // successful cache — findCachedRom/findRomAnywhere then treat that broken
  // file as permanently "already downloaded" and never retry it. Fail loudly
  // instead so the caller's existing retry/error UI actually gets used.
  if (received === 0 || (total > 0 && received < total)) {
    try { fs.rmSync(tmp, { force: true }); } catch {}
    throw new Error(`Download incomplete (${received} of ${total || '?'} bytes)`);
  }
  // Name the file what it ACTUALLY is. `dest` was built before the request
  // from romExtFromUrl(), which can only ever see "/api/games/<id>/download"
  // — no extension — and so fell back to ".rom" for every single ROM. Now that
  // the response has been seen, prefer the host's own filename, then the
  // container's magic bytes. Without this, RetroArch receives a .rom that is
  // really a .zip, refuses to identify it, and shows its "Load Content" menu.
  let finalDest = dest;
  const trueExt = keepName ? null : (() => {
    if (serverName) {
      const e = path.extname(serverName);
      if (e && e.length <= 8) return e;
    }
    return extFromMagic(firstBytes);
  })();
  if (trueExt && trueExt.toLowerCase() !== path.extname(dest).toLowerCase()) {
    const corrected = path.join(path.dirname(dest), path.basename(dest, path.extname(dest)) + trueExt);
    finalDest = corrected;
  }
  await fsp.rename(tmp, finalDest);
  // A previous build of this launcher may have left the same ROM cached under
  // the wrong ".rom" name; drop it so findRomAnywhere can't serve the broken
  // one back to RetroArch forever.
  if (finalDest !== dest) { try { fs.rmSync(dest, { force: true }); } catch {} }
  return finalDest;
}

function platformRomDir(cfg, platform) {
  let dir = resolveRomDirectory(cfg);
  if (platform) {
    dir = path.join(dir, String(platform).toLowerCase());
    ensureDirSync(dir);
  }
  return dir;
}

// Turns the host's relative_path (e.g. "SNES/Action/Super Mario World.sfc")
// into a safe subpath under this client's ROM root, mirroring the host's
// actual folder structure instead of flattening everything into
// <romDir>/<platform>/<gameId>.<ext> — keeps paths consistent between host
// and client for the same library. Returns null for anything that could
// escape the ROM root (drive letters, UNC paths, leading slash, ".."
// segments), so a malformed/missing value just falls back to the old flat
// layout instead of writing outside the ROM folder.
function safeRelativeSubpath(relPath) {
  const raw = String(relPath || '').trim();
  if (!raw) return null;
  const norm = raw.replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(norm) || norm.startsWith('/')) return null;
  const parts = norm.split('/').filter((p) => p && p !== '.');
  if (!parts.length || parts.includes('..')) return null;
  return path.join(...parts);
}

function findCachedRom(dir, gameId, safeName) {
  try {
    const files = fs.readdirSync(dir);
    for (const base of [gameId, safeName]) {
      if (!base) continue;
      const hit = files.find(f => path.parse(f).name === base);
      if (!hit) continue;
      const full = path.join(dir, hit);
      // A previous 0-byte/truncated download landing here used to be treated
      // as a permanently valid cache hit forever (see downloadToFile) — skip
      // it instead of returning it, so a bad file can actually self-heal by
      // being redownloaded rather than getting stuck.
      try {
        if (fs.statSync(full).size === 0) continue;
      } catch { continue; }
      return full;
    }
  } catch { /* dir missing */ }
  return null;
}

// Lowercased, extension-stripped, alphanumeric-only form of a name — lets
// "Super Smash Bros. Melee (USA).iso" match a game titled "Super Smash Bros
// Melee" without needing exact filename agreement. A ROM collection built up
// independently over the years essentially never agrees on punctuation,
// region tags, or bracketed release-group notes with what the host calls it.
function normalizeForMatch(name) {
  return path.parse(String(name || '')).name.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

const SCAN_MAX_DEPTH = 6;
// A "scan my whole drive" request has no natural size bound — this caps how
// many files get stat'd/compared before giving up on a branch, so pointing
// extraRomDirs at a drive root can't hang the launcher indefinitely.
const SCAN_MAX_FILES = 200_000;
const SCAN_SKIP_DIR_NAMES = new Set(['system volume information', '$recycle.bin', 'node_modules', '.git']);

// The folder walk itself is walkAndCollectAsync (below, beside the index):
// no stat per file there, since with a torrent writing to the same disk each
// one took up to 5 s and E:\ROMS (6,535 files) took 81 s to list; the file
// that is actually chosen is checked instead (findRomAnywhere).

// findRomAnywhere used to re-walk every configured root from scratch on
// every single launch/cache-rom call — fine for a small romDirectory, but
// pointing extraRomDirs at an actual drive with a large existing collection
// meant every "new" download first paid for a full recursive re-scan of
// everything else just to conclude "not found here either." Cache each
// root's file listing for a few minutes so repeat lookups in the same
// session (browsing a library, clicking through several games) hit an
// in-memory array instead of the filesystem again.
const ROM_INDEX_CACHE = new Map(); // root -> { entries, builtAt }
const ROM_INDEX_TTL_MS = 5 * 60_000;

// Built in the background with non-blocking reads and kept on disk: the walk
// used to run inside Play with blocking reads, and on a choked drive one
// press froze the whole launcher for minutes ("found 158 s, ready to check
// 513 s", 2026-11-11) while every other Play answered "Launch request failed".
const ROM_INDEX_FILE = path.join(clientRoot, 'rom-index.json');
const romIndexBuilding = new Map(); // root -> Promise<entries>
try {
  const saved = JSON.parse(fs.readFileSync(ROM_INDEX_FILE, 'utf8'));
  // Served at once after a restart and refreshed in the background.
  for (const [root, v] of Object.entries(saved || {})) if (Array.isArray(v?.entries)) ROM_INDEX_CACHE.set(root, { entries: v.entries, builtAt: 0 });
} catch { /* first run */ }
let romIndexSaveTimer = null;
function saveRomIndexes() {
  if (romIndexSaveTimer) return;
  romIndexSaveTimer = setTimeout(() => {
    romIndexSaveTimer = null;
    const out = {};
    for (const [root, v] of ROM_INDEX_CACHE) out[root] = { entries: v.entries };
    fsp.writeFile(ROM_INDEX_FILE, JSON.stringify(out)).catch(() => {});
  }, 2000);
  romIndexSaveTimer.unref?.();
}

async function walkAndCollectAsync(dir, depth, budget, out) {
  if (depth > SCAN_MAX_DEPTH || budget.count > SCAN_MAX_FILES) return;
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (budget.count > SCAN_MAX_FILES) return;
    if (!entry.isFile()) continue;
    budget.count++;
    if (!ROM_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    out.push({ path: path.join(dir, entry.name), nameNoExt: path.parse(entry.name).name, normalized: normalizeForMatch(entry.name) });
  }
  for (const entry of entries) {
    if (budget.count > SCAN_MAX_FILES) return;
    if (!entry.isDirectory()) continue;
    if (SCAN_SKIP_DIR_NAMES.has(entry.name.toLowerCase()) || entry.name.startsWith('.')) continue;
    await walkAndCollectAsync(path.join(dir, entry.name), depth + 1, budget, out);
  }
}

/** One background walk per folder at a time; resolves with its files. */
function buildRomIndex(root) {
  if (romIndexBuilding.has(root)) return romIndexBuilding.get(root);
  const job = (async () => {
    const entries = [];
    try { await fsp.access(root); await walkAndCollectAsync(root, 0, { count: 0 }, entries); } catch { /* not there now */ }
    ROM_INDEX_CACHE.set(root, { entries, builtAt: Date.now() });
    saveRomIndexes();
    return entries;
  })().finally(() => romIndexBuilding.delete(root));
  romIndexBuilding.set(root, job);
  return job;
}

/** What is indexed now, never waiting; an old or missing index is rebuilt behind it. */
function getRomIndex(root) {
  const cached = ROM_INDEX_CACHE.get(root);
  if (!cached || Date.now() - cached.builtAt >= ROM_INDEX_TTL_MS) void buildRomIndex(root);
  return cached ? cached.entries : [];
}

/** A fresh index for a deliberate scan, waiting at most `waitMs` (then what there is). */
async function getRomIndexFresh(root, waitMs = 60_000) {
  const fresh = await Promise.race([buildRomIndex(root), new Promise((r) => setTimeout(() => r(null), waitMs).unref?.())]);
  return fresh ?? (ROM_INDEX_CACHE.get(root)?.entries ?? []);
}

// Config changes (a folder added/removed, or a drive that's now
// plugged in/out): rebuilt in the background, the old list served meanwhile.
function invalidateRomIndexes() {
  for (const v of ROM_INDEX_CACHE.values()) v.builtAt = 0;
}

/** A file's size, or null when it's missing, empty or its disk doesn't answer within `ms`. */
async function sizeWithin(p, ms = 4000) {
  const st = await Promise.race([fsp.stat(p).catch(() => null), new Promise((r) => setTimeout(() => r(null), ms).unref?.())]);
  return st && st.isFile() && st.size > 0 ? st.size : null;
}

function findInIndex(entries, gameId, normalizedTitle) {
  if (gameId) {
    const hit = entries.find((e) => e.nameNoExt === gameId);
    if (hit) return hit.path;
  }
  if (normalizedTitle) {
    const exact = entries.find((e) => e.normalized === normalizedTitle);
    if (exact) return exact.path;
    // Real ROM filenames almost always carry region/revision tags a bare
    // game title doesn't ("Super Smash Bros. Melee (USA).iso" vs "Super
    // Smash Bros Melee"), so requiring exact equality basically never
    // matched anything real. A length floor on the containment check avoids
    // a short/generic title (e.g. "Mario") spuriously matching unrelated
    // files that merely contain it as a substring.
    if (normalizedTitle.length >= 6) {
      const partial = entries.find((e) => e.normalized.includes(normalizedTitle));
      if (partial) return partial.path;
    }
  }
  return null;
}

// Widens findCachedRom's single-flat-directory exact-match lookup into a
// search across every configured ROM location (the primary romDirectory's
// full tree, plus any extraRomDirs — e.g. a GameCube collection that already
// lives on a completely different drive) with fuzzy title matching. This is
// what lets an existing local ROM get found and launched directly instead of
// Nexus downloading a duplicate copy from the host every time.
const CLOUD_ROOT = /nexus-cloud-media|google ?drive|[\\/]my drive([\\/]|$)/i;
// True when a big file reads as zeros at its start, middle and end: a
// torrent's pre-allocated placeholder, not a game yet (three 64 KB reads).
async function isEmptyPlaceholder(file) {
  let fh = null;
  try {
    const { size } = await fs.promises.stat(file);
    if (size < 1024 * 1024) return false;
    fh = await fs.promises.open(file, 'r');
    const buf = Buffer.alloc(65536);
    for (const frac of [0, 0.5, 0.999]) {
      const at = Math.max(0, Math.floor(size * frac) - buf.length);
      const { bytesRead } = await fh.read(buf, 0, buf.length, at);
      for (let i = 0; i < bytesRead; i += 64) if (buf[i] !== 0) return false;
    }
    return true;
  } catch { return false; } finally { if (fh) await fh.close().catch(() => {}); }
}

async function findRomAnywhere(cfg, gameId, title, platform, relativePath) {
  const safeName = sanitizeName(title);
  // Fast path: exact match in the conventional <romDir>/<platform> folder —
  // covers everything Nexus itself has ever downloaded, no directory walk needed.
  const flat = findCachedRom(platformRomDir(cfg, platform), gameId, safeName);
  if (flat) return flat;

  const normalizedTitle = normalizeForMatch(title);
  const wantName = relativePath ? String(relativePath).split(/[\\/]/).pop().toLowerCase() : '';
  // Not Google Drive folders: walking one file by file blocked this launcher
  // for 284 s (2026-11-08, Drive for Desktop fetching as it went). A game that
  // is only on Drive comes from the host instead, as on any other PC.
  const roots = [resolveRomDirectory(cfg), ...(Array.isArray(cfg.extraRomDirs) ? cfg.extraRomDirs : [])]
    .filter((r) => r && String(r).trim() && !CLOUD_ROOT.test(String(r)));
  // Non-blocking, with a time limit: a disk that doesn't answer counts as
  // "not here" and the game comes from the host instead.
  const usable = async (p) => (await sizeWithin(p)) !== null;
  // 1. The host's own file, looked up directly (no folder walk): <root>/<its
  //    path on the host> or <root>/<its file name>. All asked at once; the
  //    first folder in order that has it wins.
  const relParts = relativePath ? String(relativePath).split(/[\\/]/).filter((s) => s && s !== '.' && s !== '..') : [];
  if (wantName && relParts.length) {
    const tries = roots.flatMap((root) => [path.join(root, ...relParts), path.join(root, relParts[relParts.length - 1])]);
    const checks = tries.map((p) => fsp.stat(p).then((st) => (st.isFile() && st.size > 0 ? st.size : null), () => null));
    const SLOW = Symbol('slow');
    const quick = await Promise.all(checks.map((c) => Promise.race([c, new Promise((r) => setTimeout(() => r(SLOW), 4000).unref?.())])));
    let hit = tries.find((_p, i) => quick[i] !== null && quick[i] !== SLOW);
    // A busy disk answering slowly is not "the game isn't here": wait for it
    // (up to 2 minutes) rather than download a multi-GB disc from the host,
    // which reads that same disk ("ROM download failed" for a PS2 game on E:).
    if (!hit && quick.includes(SLOW)) {
      const full = await Promise.race([Promise.all(checks), new Promise((r) => setTimeout(() => r(null), 120_000).unref?.())]);
      if (full) hit = tries.find((_p, i) => full[i] !== null);
    }
    if (hit) return hit;
  }
  // 2. The same file name anywhere in those folders, before any title match:
  //    by title alone "Shrek 2 (USA).7z" won over "Shrek 2 (USA).iso" beside
  //    it, the PS2 core can't open an archive, and the game left the engine.
  if (wantName) {
    for (const root of roots) {
      const same = getRomIndex(root).find((e) => path.basename(e.path).toLowerCase() === wantName);
      if (same && await usable(same.path)) return same.path;
    }
  }
  // 3. By title, among files this console can play: a title match alone
  //    took a Neo Geo "ngtetris.zip" for a Mega Drive Tetris (2026-12-11).
  const fits = await fitsPlatform(platform);
  for (const root of roots) {
    const found = findInIndex(getRomIndex(root).filter((e) => fits.quick(e.path)), gameId, normalizedTitle);
    if (found && await fits.check(found) && await usable(found)) return found;
  }
  return null;
}

// Whether a file found by title can be this console's game: its extension is
// one the console's cores accept; a .zip must hold such a file (read from the
// zip's own list, nothing unpacked) unless the zip is the game (arcade, Neo
// Geo); a .7z must sit in a folder named for the console.
const PLATFORM_WORDS = {
  snes: /snes|super ?nintendo|super ?famicom|sfc/i, nes: /\bnes\b|famicom|nintendo entertainment/i,
  genesis: /genesis|mega ?drive|\bmd\b|sega/i, megadrive: /genesis|mega ?drive|\bmd\b|sega/i,
  mastersystem: /master ?system|\bsms\b|sega/i, gamegear: /game ?gear|\bgg\b/i, segacd: /sega ?cd|mega ?cd/i,
  gb: /game ?boy|\bgb\b/i, gbc: /game ?boy|\bgbc\b/i, gba: /game ?boy ?advance|\bgba\b/i, n64: /n64|nintendo ?64/i,
};
// Extensions several consoles share: such a file in a folder named for another
// console belongs to that one ("Atari 2600/Tetris 2600.bin" isn't a Mega Drive game).
const SHARED_EXT = new Set(['.bin', '.iso', '.cue', '.chd', '.img']);
const CONSOLE_WORDS = {
  atari2600: /atari|2600/i, atari7800: /atari|7800/i, ps1: /playstation|psx|\bps1\b/i, ps2: /\bps2\b|playstation ?2/i,
  psp: /\bpsp\b/i, saturn: /saturn/i, dreamcast: /dreamcast/i, segacd: /sega ?cd|mega ?cd/i, sega32x: /32x/i,
  pce: /pc ?engine|turbo ?grafx/i, neogeo: /neo ?geo/i, gamecube: /gamecube|\bgc\b/i, wii: /\bwii\b/i,
  n64: /n64|nintendo ?64/i, mastersystem: /master ?system/i, genesis: /genesis|mega ?drive/i, snes: /snes|super ?nintendo/i,
  gb: /game ?boy/i, nds: /\bnds\b|nintendo ?ds/i, '3ds': /3ds/i, xbox: /xbox/i, '3do': /3do/i, jaguar: /jaguar/i,
};
const SAME_CONSOLE = { genesis: ['genesis', 'megadrive', 'segacd', 'sega32x'], megadrive: ['genesis', 'megadrive', 'segacd', 'sega32x'], segacd: ['segacd', 'genesis'],
  mastersystem: ['mastersystem'], gamegear: ['mastersystem'], gb: ['gb'], gbc: ['gb'], gba: ['gb'], ps1: ['ps1'], ps2: ['ps2', 'ps1'], atari7800: ['atari7800', 'atari2600'] };
function otherConsoleFolder(key, p) {
  const dir = path.dirname(p);
  const own = new Set([key, ...(SAME_CONSOLE[key] || [])]);
  if (PLATFORM_WORDS[key]?.test(dir) || CONSOLE_WORDS[key]?.test(dir)) return false;
  return Object.entries(CONSOLE_WORDS).some(([k, re]) => !own.has(k) && re.test(dir));
}
async function fitsPlatform(platform) {
  const key = String(platform || '').toLowerCase();
  const exts = new Set([...(CORE_VALID_EXT[PLATFORM_CORES[key]] || []), ...(CORE_VALID_EXT[engineCoreFor(key)] || [])]);
  const zipIsGame = exts.has('.zip');
  const words = PLATFORM_WORDS[key];
  const extOf = (p) => path.extname(p).toLowerCase();
  // Without a list for this console, nothing is filtered (as before).
  if (!exts.size) return { quick: () => true, check: async () => true };
  return {
    quick: (p) => {
      const x = extOf(p);
      if (SHARED_EXT.has(x) && otherConsoleFolder(key, p)) return false;
      return exts.has(x) || x === '.zip' || (x === '.7z' && !!words && words.test(p));
    },
    check: async (p) => {
      const x = extOf(p);
      if (exts.has(x) || x !== '.zip' || zipIsGame) return x !== '.7z' || !!words;
      const names = await zipNames(p);
      return names ? names.some((n) => exts.has(path.extname(n).toLowerCase())) : !!(words && words.test(p));
    },
  };
}
// The file names in a zip, from its central directory (the last 64 KB plus the
// directory itself); null when it can't be read.
async function zipNames(file) {
  let fh;
  try {
    fh = await fsp.open(file, 'r');
    const { size } = await fh.stat();
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    await fh.read(tail, 0, tailLen, size - tailLen);
    const at = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (at < 0) return null;
    const count = tail.readUInt16LE(at + 10), dirSize = tail.readUInt32LE(at + 12), dirAt = tail.readUInt32LE(at + 16);
    if (dirSize > 16 * 1024 * 1024 || dirAt + dirSize > size) return null;
    const dir = Buffer.alloc(dirSize);
    await fh.read(dir, 0, dirSize, dirAt);
    const names = [];
    for (let i = 0, o = 0; i < count && o + 46 <= dir.length; i++) {
      if (dir.readUInt32LE(o) !== 0x02014b50) break;
      const n = dir.readUInt16LE(o + 28), m = dir.readUInt16LE(o + 30), k = dir.readUInt16LE(o + 32);
      names.push(dir.toString('utf8', o + 46, o + 46 + n));
      o += 46 + n + m + k;
    }
    return names;
  } catch { return null; } finally { await fh?.close().catch(() => {}); }
}

// Mirrors server.ts's spawnAndVerify (the host-launch path) — this client-side
// launch used to just fire-and-forget spawn() and report success immediately,
// so an emulator that crashed on start (PCSX2 aborting with SIGABRT when no
// PS2 BIOS is configured being the most common case) looked identical to a
// successful launch: the UI said "Launching…" and nothing further ever told
// the user why nothing appeared, only Windows' own crash dialog (if any).
//
// cwd is set explicitly to the emulator's own directory — several standalone
// emulators (and some libretro cores) resolve their own config/BIOS/assets
// paths relative to the process's current working directory rather than the
// executable's location, so launching with an inherited cwd that happens to
// be this launcher's own folder made them silently fail to find their BIOS
// or config and boot to a black screen instead of erroring.
//
// Unlike the original bounded alive-check, logging is NOT torn down once
// waitMs elapses — a genuinely-alive process can still black-screen a couple
// seconds later during GPU/video driver init, which used to be invisible
// (stderr was destroyed and the child was unref()'d right at the waitMs
// mark). The child is still unref()'d so it doesn't keep this launcher
// process alive, but its stdout/stderr keep streaming to this process's own
// console for as long as both processes are running, so a delayed crash is
// still diagnosable instead of silent.
// Games started by this launcher, until they close: the app shows "Playing",
// then "Closed" (or what went wrong if the emulator quit straight away).
const runningGames = new Map(); // pid -> { emulator, startedAt, endedAt, exitCode, stderr }
// Plain names for the play panel's steps.
function emulatorLabel(plat, emu) {
  const base = emu ? path.basename(emu, path.extname(emu)).toLowerCase() : '';
  if (base && (isRetroArch(emu) || base.startsWith('retroarch'))) return 'the game';
  if (base && EMULATOR_NAMES[base]) return EMULATOR_NAMES[base];
  return ({ ps2: 'PCSX2', ps3: 'RPCS3', psp: 'PPSSPP', gamecube: 'Dolphin', wii: 'Dolphin', wiiu: 'Cemu', switch: 'the Switch emulator', xbox: 'xemu' })[String(plat || '').toLowerCase()] || 'the emulator';
}

function retroArchLogFile() { return path.join(clientRoot, 'retroarch-last.log'); }
// RetroArch's own reasons ("Failed to load content", "Firmware missing")
// from its log, newest last.
function retroArchLogErrors() {
  let text = '';
  try { text = fs.readFileSync(retroArchLogFile(), 'utf8'); } catch { return ''; }
  const lines = text.split(/\r?\n/).filter((l) => /\[(ERROR|error)\]|failed to|firmware|missing|could not|couldn't/i.test(l));
  return lines.slice(-4).map((l) => l.replace(/^\s*\[[^\]]*\]\s*/, '').trim()).join(' \u00b7 ').slice(0, 500);
}

// RetroArch stays open on its own menu when a game fails to load: from the
// outside "it said it was playing, then nothing". Its log says why; only
// the load failures count (some cores log harmless notices as errors).
function retroArchLoadProblem() {
  let text = '';
  try { text = fs.readFileSync(retroArchLogFile(), 'utf8'); } catch { return ''; }
  const bad = text.split(/\r?\n/).filter((l) => /failed to load (content|game)|didn't recognize|not a \w+ game|could not (load|open) (the )?(content|game|rom)|(bios|firmware)\b.*\b(missing|not found)|(missing|not found)\b.*\b(bios|firmware)/i.test(l));
  return [...new Set(bad.map((l) => l.replace(/^\s*(\[[^\]]*\]\s*)+/, '').trim()))].slice(-2).join(' \u00b7 ').slice(0, 400);
}

function trackGame(child, exe, chunks) {
  const pid = child.pid || 0;
  if (!pid) return;
  const rec = { pid, emulator: path.basename(exe, path.extname(exe)), startedAt: Date.now(), endedAt: null, exitCode: null, stderr: '' };
  runningGames.set(pid, rec);
  child.once('exit', (code) => {
    rec.endedAt = Date.now(); rec.exitCode = code;
    rec.stderr = Buffer.concat(chunks).toString('utf8').trim().slice(-600);
    if (isRetroArch(exe) && rec.endedAt - rec.startedAt < 20_000) rec.stderr = retroArchLogErrors() || rec.stderr;
    setTimeout(() => runningGames.delete(pid), 10 * 60_000).unref?.();
  });
}

// A torrent still downloading creates the file at full size and fills it in
// as pieces arrive (a sparse file). Started half-full, PCSX2 crashed with
// "Jump to unaligned address". Windows knows how much of it is really there.
function downloadedShare(file) {
  if (!IS_WIN) return Promise.resolve(null);
  return new Promise((resolve) => {
    const q = String(file).replace(/'/g, "''");
    const ps = "$f=Get-Item -LiteralPath '" + q + "'; if (-not ($f.Attributes -band [IO.FileAttributes]::SparseFile)) { 'full'; exit }; " +
      "Add-Type -Namespace Nx -Name A -MemberDefinition '[DllImport(\"kernel32.dll\",CharSet=CharSet.Unicode)] public static extern uint GetCompressedFileSizeW(string f, out uint hi);'; " +
      "$hi=[uint32]0; $lo=[Nx.A]::GetCompressedFileSizeW($f.FullName,[ref]$hi); [Console]::Out.Write((([int64]$hi -shl 32) + $lo) / [double]$f.Length)";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15_000 }, (err, out) => {
      const t = String(out || '').trim();
      if (err || !t || t === 'full') return resolve(null);
      // Some Windows locales write 0,71 for 0.71.
      const share = Number(t.replace(',', '.'));
      resolve(Number.isFinite(share) && share < 0.999 ? share : null);
    });
  });
}

// ── Games kept as a folder (an extracted PS3 game) ─────────────────────
// The library knows one by its EBOOT.BIN, but RPCS3 needs the whole folder
// above PS3_GAME (hundreds of files, often over 20 GB). An older launcher
// fetched only the EBOOT.BIN, which RPCS3 refuses ("Invalid file or folder").
// The host lists the folder (/api/games/<id>/folder) and serves each file;
// on the host's own PC (the owner) the folder is used where it is.
const PS3_FOLDER_GAME = /^(.*)[\\/]PS3_GAME[\\/]USRDIR[\\/]EBOOT\.BIN$/i;
const FOLDER_DONE = '.savestate-folder.json';
const FOLDER_PARTIAL = '.savestate-folder-partial';
const folderFetches = new Map(); // folder -> { received, total, error }

function ps3FolderRoot(file) {
  const m = PS3_FOLDER_GAME.exec(String(file || ''));
  return m ? m[1] : null;
}
const ebootOf = (root) => path.join(root, 'PS3_GAME', 'USRDIR', 'EBOOT.BIN');

// Whole: fetched completely by this launcher, or a folder put there some
// other way with its PARAM.SFO and EBOOT.BIN (and no fetch of ours unfinished).
function folderComplete(root) {
  if (folderFetches.has(root)) return false;
  if (fs.existsSync(path.join(root, FOLDER_DONE))) return true;
  if (fs.existsSync(path.join(root, FOLDER_PARTIAL))) return false;
  return fs.existsSync(path.join(root, 'PS3_GAME', 'PARAM.SFO')) && ebootLooksReal(ebootOf(root));
}
// An interrupted copy can leave EBOOT.BIN at full size but all zeros; a real
// one starts "SCE\0" (signed) or "\x7fELF".
function ebootLooksReal(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    fs.closeSync(fd);
    const h = head.toString('latin1');
    return h === 'SCE\x00' || h === '\x7fELF';
  } catch { return false; }
}

async function fetchGameFolder(base, query, list, root) {
  const state = { received: 0, total: list.total, error: null };
  folderFetches.set(root, state);
  try {
    ensureDirSync(root);
    fs.writeFileSync(path.join(root, FOLDER_PARTIAL), '');
    for (const f of list.files) {
      const dest = path.resolve(root, ...String(f.path).split('/'));
      if (!dest.startsWith(path.resolve(root) + path.sep)) continue;
      let have = -1;
      try { have = fs.statSync(dest).size; } catch { /* not here yet */ }
      if (have !== f.size) {
        if (f.size === 0) {
          ensureDirSync(path.dirname(dest));
          fs.writeFileSync(dest, '');
        } else {
          await downloadToFile(`${base}/${String(f.path).split('/').map(encodeURIComponent).join('/')}${query}`, dest, null, true);
        }
      }
      state.received += f.size;
    }
    fs.writeFileSync(path.join(root, FOLDER_DONE), JSON.stringify({ files: list.files.length, total: list.total, at: new Date().toISOString() }));
    fs.rmSync(path.join(root, FOLDER_PARTIAL), { force: true });
    folderFetches.delete(root);
    invalidateRomIndexes();
    console.log(`[launcher] game folder complete: ${root} (${list.files.length} files)`);
  } catch (e) {
    state.error = e && e.message ? e.message : String(e);
    console.error(`[launcher] game folder fetch failed: ${state.error}`);
  }
}

// Makes a folder game playable: { ok, eboot } or { ok: false, status, json }.
async function ensureGameFolder(romUrl, root, title) {
  const progress = (st) => ({ ok: false, status: 409, json: { success: false, code: 'still_downloading', error: `${title || 'This game'} is being copied to this PC (${Math.floor((st.total ? st.received / st.total : 0) * 100)}% of ${(st.total / 1073741824).toFixed(1)} GB so far). It plays once the copy has finished.` } });
  const running = folderFetches.get(root);
  if (running && !running.error) return progress(running);
  if (running) folderFetches.delete(root); // a failed fetch starts again (finished files are kept)
  if (!romUrl) return { ok: false, status: 400, json: { success: false, error: 'romUrl required to fetch the game' } };
  let u;
  try { u = new URL(romUrl); } catch { return { ok: false, status: 400, json: { success: false, error: 'bad romUrl' } }; }
  const base = `${u.origin}${u.pathname.replace(/\/download(\/.*)?$/, '/folder')}`;
  let list;
  try {
    const r = await fetch(`${base}${u.search}`, { signal: AbortSignal.timeout(60_000) });
    list = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(list.error || `HTTP ${r.status}`);
  } catch (e) {
    return { ok: false, status: 502, json: { success: false, error: `Couldn't get the game's files from the host: ${e && e.message ? e.message : e}` } };
  }
  // This PC is the host: play the library's own folder.
  if (list.hostPath && folderComplete(list.hostPath)) return { ok: true, eboot: ebootOf(list.hostPath) };
  if (!Array.isArray(list.files) || !list.files.length) return { ok: false, status: 502, json: { success: false, error: "The host's copy of this game has no files" } };
  if (list.complete === false) return { ok: false, status: 502, json: { success: false, error: `The host's copy of ${title || 'this game'} is incomplete or damaged (its PS3_GAME/PARAM.SFO is missing, or its EBOOT.BIN is empty), so it can't be played. Copy the whole game folder to the host again.` } };
  fetchGameFolder(base, u.search, list, root);
  return progress(folderFetches.get(root));
}

function spawnAndVerify(exe, args, waitMs = 1200) {
  return new Promise((resolve) => {
    const chunks = [];
    const tag = path.basename(exe);
    const env = { ...process.env };
    if (process.platform === 'linux') {
      if (!env.DISPLAY && !env.WAYLAND_DISPLAY) env.DISPLAY = ':0';
      if (!env.XDG_RUNTIME_DIR) {
        const uid = process.getuid ? process.getuid() : 1000;
        env.XDG_RUNTIME_DIR = `/run/user/${uid}`;
      }
    }
    const child = spawn(exe, args, { detached: true, cwd: path.dirname(exe), env, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout?.on('data', (d) => { console.log(`[${tag}] ${d.toString('utf8').trimEnd()}`); });
    child.stderr?.on('data', (d) => {
      const text = d.toString('utf8');
      console.error(`[${tag}] ${text.trimEnd()}`);
      if (chunks.length < 20) chunks.push(Buffer.from(text));
    });

    const onEarlyExit = (code, signal) => {
      clearTimeout(timer);
      const stderr = Buffer.concat(chunks).toString('utf8').trim().slice(0, 600);
      resolve({ pid: child.pid || 0, alive: false, stderr: stderr || `Exited with code ${code ?? signal}` });
    };
    child.once('exit', onEarlyExit);
    child.once('error', (err) => {
      clearTimeout(timer);
      child.removeListener('exit', onEarlyExit);
      resolve({ pid: 0, alive: false, stderr: String(err && err.message ? err.message : err) });
    });

    const timer = setTimeout(() => {
      child.removeListener('exit', onEarlyExit);
      trackGame(child, exe, chunks);
      child.unref();
      resolve({ pid: child.pid || 0, alive: true, stderr: '' });
    }, waitMs);
  });
}

// Recognized disc-image/ROM extensions to look for once an archive has been
// extracted — same shape as ROM_EXTENSIONS but without the archive formats
// themselves, since the point is finding what's *inside* one.
const DISC_IMAGE_EXTENSIONS = new Set([
  '.iso', '.bin', '.cue', '.chd', '.gcm', '.rvz', '.wbfs', '.cso', '.gcz', '.ciso', '.wux', '.wua',
]);

function findDiscImage(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isFile() && DISC_IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      return path.join(dir, entry.name);
    }
  }
  for (const entry of entries) {
    if (entry.isDirectory()) {
      const found = findDiscImage(path.join(dir, entry.name));
      if (found) return found;
    }
  }
  return null;
}

// Standalone emulators (PCSX2, Dolphin, RPCS3, PPSSPP — anything in
// STANDALONE_ONLY_PLATFORMS) generally expect a raw disc image and either
// refuse to open a .zip/.7z or open their own library window with nothing
// loaded instead of the requested game — from the outside both look exactly
// like "black screen, nothing happened". RetroArch cores are deliberately
// left alone here: libretro's own zip loading handles the common libretro
// platforms fine, so extracting for those would just be unnecessary I/O.
// Extraction is cached next to the archive (keyed by filename) so replaying
// the same game doesn't re-extract every launch.
// What each libretro core will actually accept, read off the cores themselves
// (their embedded valid_extensions string). RetroArch identifies content by
// EXTENSION alone: a file whose extension is in neither this list nor its
// archive formats is content it cannot classify, so it loads the core, fails
// to attach any game, and leaves the user sitting in RetroArch's own menu on
// the "Load Content" entry. That is the whole mechanism behind "it opens
// RetroArch settings instead of the game".
const CORE_VALID_EXT = {
  snes9x:            ['.smc', '.sfc', '.swc', '.fig', '.bs', '.st'],
  fceumm:            ['.nes', '.fds', '.unf', '.unif'],
  mgba:              ['.gba', '.gb', '.gbc', '.sgb'],
  mupen64plus_next:  ['.n64', '.v64', '.z64', '.bin', '.u1'],
  genesis_plus_gx:   ['.mdx', '.md', '.smd', '.gen', '.bin', '.sms', '.gg', '.sg', '.cue', '.iso', '.chd'],
  bsnes:             ['.sfc', '.smc', '.bs', '.gb', '.gbc'],
  clownmdemu:        ['.bin', '.md', '.gen', '.cue', '.iso', '.chd'],
  smsplus:           ['.sms', '.gg', '.sg', '.bin', '.rom'],
  picodrive:         ['.32x', '.smd', '.bin', '.md', '.iso', '.cue', '.chd'],
  mednafen_pce:      ['.pce', '.sgx', '.cue', '.ccd', '.chd'],
  mednafen_wswan:    ['.ws', '.wsc', '.pc2'],
  mednafen_lynx:     ['.lnx', '.o'],
  mednafen_pce_fast: ['.pce', '.cue', '.ccd', '.chd', '.toc', '.m3u'],
  handy:             ['.lnx', '.lyx', '.o'],
  melonds:           ['.nds'],
  stella:            ['.a26', '.bin'],
  prosystem:         ['.a78', '.bin'],
  melondsds:         ['.nds'],
  pcsx_rearmed:      ['.bin', '.cue', '.img', '.mdf', '.pbp', '.toc', '.cbn', '.m3u', '.chd', '.iso'],
  yabause:           ['.cue', '.iso', '.ccd', '.chd', '.mds'],
  fbneo:             ['.zip', '.7z'],
  mame:              ['.zip', '.7z', '.chd'],
  flycast:           ['.chd', '.gdi', '.cdi', '.cue', '.iso', '.m3u'],
  citra:             ['.3ds', '.3dsx', '.cci', '.cxi', '.app'],
  dolphin:           ['.gcm', '.iso', '.wbfs', '.ciso', '.gcz', '.rvz', '.wad', '.m3u'],
};

// RetroArch unpacks these itself, so handing it the archive is fine and is
// what we prefer (it keeps one file on disk instead of two).
const ARCHIVE_EXT = new Set(['.zip', '.7z']);

function sniffArchiveExt(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(8);
    fs.readSync(fd, buf, 0, 8, 0);
    fs.closeSync(fd);
    return extFromMagic(buf);
  } catch { return null; }
}

// Repairs ROMs cached by an older build of this launcher, which named every
// single download "<gameId>.rom" because the download URL carries no
// extension (see filenameFromDisposition). Those files are byte-perfect —
// only the name is wrong — so this renames rather than re-downloading, then
// returns the usable path. Never throws: a launch must not be blocked by a
// failed tidy-up.
function ensureLoadableRom(romFile, platform) {
  try {
    const ext = path.extname(romFile).toLowerCase();
    if (ARCHIVE_EXT.has(ext)) return romFile;
    const coreId = PLATFORM_CORES[String(platform || '').toLowerCase()];
    const valid = coreId ? CORE_VALID_EXT[coreId] : null;
    if (valid && valid.includes(ext)) return romFile;

    // Wrong or unknown extension. The bytes tell the truth.
    const realExt = sniffArchiveExt(romFile)
      || (valid && valid.length ? valid[0] : null);
    if (!realExt || realExt.toLowerCase() === ext) return romFile;

    const fixed = path.join(path.dirname(romFile), path.basename(romFile, path.extname(romFile)) + realExt);
    if (fs.existsSync(fixed)) return fixed;
    fs.renameSync(romFile, fixed);
    invalidateRomIndexes();
    console.log(`[client-launcher] renamed ${path.basename(romFile)} -> ${path.basename(fixed)} so the core can load it`);
    return fixed;
  } catch {
    return romFile;
  }
}

async function extractRomIfArchived(romFile, platform) {
  const ext = path.extname(romFile).toLowerCase();
  if (ext !== '.zip' && ext !== '.7z') return romFile;
  if (!STANDALONE_ONLY_PLATFORMS.has(String(platform || '').toLowerCase())) return romFile;

  const destDir = path.join(path.dirname(romFile), `.extracted__${path.parse(romFile).name}`);
  const cached = fs.existsSync(destDir) ? findDiscImage(destDir) : null;
  if (cached) return cached;

  ensureDirSync(destDir);
  if (ext === '.zip') await extractZip(romFile, destDir);
  else await extract7z(romFile, destDir);
  const discImage = findDiscImage(destDir);
  if (!discImage) throw new Error(`${path.basename(romFile)} was extracted but no disc image (.iso/.bin/.cue/etc.) was found inside it`);
  return discImage;
}

// RetroArch black-screens on some GPUs when its config still has a stale or
// unset video_driver from a fresh/first install — "gl" is the most broadly
// compatible choice across Windows GPU drivers. This only ever fills in a
// MISSING value; an existing, user-chosen video_driver (including one they
// deliberately picked for performance) is left untouched; this is a
// first-run default, not a forced override on every launch.
function ensureSaneVideoDriver(retroarchPath) {
  const cfgPath = path.join(path.dirname(retroarchPath), 'retroarch.cfg');
  let text = '';
  try { text = fs.readFileSync(cfgPath, 'utf8'); } catch { /* no config yet — RetroArch will create one on first run without our help */ return; }
  if (/^\s*video_driver\s*=/m.test(text)) return;
  const withDefault = `${text.replace(/\s*$/, '')}\nvideo_driver = "gl"\n`;
  try { fs.writeFileSync(cfgPath, withDefault, 'utf8'); } catch { /* best effort — launch proceeds with RetroArch's own default either way */ }
}

// hostUrl comes from whatever this client last successfully talked to (see
// /config's preferredHostUrl write) — always available without the frontend
// needing to resend it on every launch. token has no server-side fallback:
// it's the caller's own session, so it only exists if the frontend actually
// sent one (older frontend builds won't have started doing this yet, which
// degrades gracefully to "clone skipped" rather than failing the launch).
function getHostUrlAndToken(body) {
  let hostUrl = '';
  try { hostUrl = fs.readFileSync(hostUrlFile, 'utf8').trim(); } catch { /* none recorded yet */ }
  return { hostUrl, token: String(body?.token || '') };
}

// ── Local (client-side) PC game discovery ────────────────────────────────
// Steam records every library folder in steamapps/libraryfolders.vdf, and
// one appmanifest_<appid>.acf per installed game inside each folder's
// steamapps/. Parsed with a targeted key/value regex rather than a full VDF
// parser: these two files only need a handful of flat string fields, and a
// dependency-free reader keeps this launcher self-contained.
function steamInstallRoots() {
  const roots = [];
  const candidates = IS_WIN
    ? [
        path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Steam'),
        path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Steam'),
      ]
    : [
        path.join(os.homedir(), '.steam', 'steam'),
        path.join(os.homedir(), '.local', 'share', 'Steam'),
      ];
  for (const base of candidates) {
    if (fs.existsSync(path.join(base, 'steamapps'))) roots.push(base);
  }
  return roots;
}

function steamLibraryFolders() {
  const libs = new Set();
  for (const root of steamInstallRoots()) {
    libs.add(root);
    const vdf = path.join(root, 'steamapps', 'libraryfolders.vdf');
    let text = '';
    try { text = fs.readFileSync(vdf, 'utf8'); } catch { continue; }
    // "path"  "D:\\SteamLibrary"  — the escaped backslashes are VDF's, so
    // they collapse back to single separators here.
    for (const m of text.matchAll(/"path"\s*"([^"]+)"/g)) {
      const p = m[1].replace(/\\\\/g, '\\');
      if (fs.existsSync(path.join(p, 'steamapps'))) libs.add(p);
    }
  }
  return [...libs];
}

function scanLocalSteamGames() {
  const games = [];
  const seen = new Set();
  for (const lib of steamLibraryFolders()) {
    const appsDir = path.join(lib, 'steamapps');
    let entries = [];
    try { entries = fs.readdirSync(appsDir); } catch { continue; }
    for (const file of entries) {
      if (!/^appmanifest_\d+\.acf$/i.test(file)) continue;
      let text = '';
      try { text = fs.readFileSync(path.join(appsDir, file), 'utf8'); } catch { continue; }
      const field = (k) => (text.match(new RegExp(`"${k}"\\s*"([^"]*)"`)) || [])[1];
      const appId = field('appid');
      const name = field('name');
      if (!appId || !name || seen.has(appId)) continue;
      seen.add(appId);
      const installDirName = field('installdir');
      const stateFlags = Number(field('StateFlags') || 0);
      games.push({
        id: `steam:${appId}`,
        title: name,
        source: 'steam',
        appId,
        steamAppId: Number(appId),
        // StateFlags bit 2 = fully installed; anything else is mid-download
        // or needs an update, which the UI shows differently.
        installed: (stateFlags & 4) === 4,
        installDir: installDirName ? path.join(appsDir, 'common', installDirName) : undefined,
        sizeOnDisk: Number(field('SizeOnDisk') || 0) || undefined,
        storeUrl: `steam://rungameid/${appId}`,
        iconUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`,
        artUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_600x900.jpg`,
        heroUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/library_hero.jpg`,
        local: true, // distinguishes these from the host's library
      });
    }
  }
  games.sort((a, b) => a.title.localeCompare(b.title));
  return games;
}

// Epic Games — one JSON manifest per installed title under a fixed
// ProgramData folder. Straightforward to read, and without it an Epic-only
// library (GTA V here) simply never appeared in the app.
function scanLocalEpicGames() {
  const games = [];
  const manifestDir = IS_WIN
    ? path.join(process.env.ProgramData || 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')
    : null;
  if (!manifestDir || !fs.existsSync(manifestDir)) return games;
  for (const file of fs.readdirSync(manifestDir)) {
    if (!file.toLowerCase().endsWith('.item')) continue;
    try {
      const m = JSON.parse(fs.readFileSync(path.join(manifestDir, file), 'utf8'));
      if (!m.AppName || !m.DisplayName) continue;
      games.push({
        id: `epic:${m.AppName}`,
        title: m.DisplayName,
        source: 'epic',
        appId: m.AppName,
        installed: m.bIsIncompleteInstall !== true,
        installDir: m.InstallLocation || undefined,
        executablePath: m.InstallLocation && m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : undefined,
        sizeOnDisk: Number(m.InstallSize || 0) || undefined,
        // Epic's own launch protocol — same shape PC Games already uses.
        storeUrl: `com.epicgames.launcher://apps/${m.CatalogNamespace}%3A${m.CatalogItemId}%3A${m.AppName}?action=launch&silent=true`,
        local: true,
      });
    } catch { /* a malformed manifest shouldn't lose the whole scan */ }
  }
  return games;
}

// Xbox / Microsoft Store games. Each drive that holds them has a small
// binary ".GamingRoot" marker at its root naming the install folder: an
// 8-byte header ("RGBX" + a 4-byte version) followed by the path as
// UTF-16LE. Each game then lives in its own subfolder there.
// There is no manifest to read, so these are reported by folder name with
// no launch URI — enough to show what's on the PC, which is what was
// missing entirely before.
const XBOX_NON_GAME_FOLDERS = new Set(['gamesave', 'gamesaves', 'temp', 'windowsapps', '$recycle.bin', 'system volume information']);

function scanLocalXboxGames() {
  const games = [];
  if (!IS_WIN) return games;
  for (const letter of 'CDEFGHIJKLMNOPQRSTUVWXYZ') {
    const marker = `${letter}:\\.GamingRoot`;
    let raw;
    try { raw = fs.readFileSync(marker); } catch { continue; }
    let folder;
    try {
      folder = raw.slice(8).toString('utf16le').replace(/\u0000+$/g, '').trim();
    } catch { continue; }
    if (!folder) continue;
    const root = path.isAbsolute(folder) ? folder : path.join(`${letter}:\\`, folder);
    let entries = [];
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      // The install root also holds bookkeeping folders alongside the games
      // ("GameSave" is the Xbox app's own save store), which would otherwise
      // be listed as if they were playable titles.
      if (XBOX_NON_GAME_FOLDERS.has(entry.name.toLowerCase())) continue;
      games.push({
        id: `xbox:${entry.name}`,
        title: entry.name,
        source: 'xbox',
        installed: true,
        installDir: path.join(root, entry.name),
        local: true,
      });
    }
  }
  return games;
}

// Everything installed on THIS machine, across every launcher we can read.
// Each scanner is isolated so one failing source (a launcher that isn't
// installed, an unreadable folder) still returns the others rather than
// leaving the whole list empty.
function scanLocalPcGames() {
  const all = [];
  for (const scan of [scanLocalSteamGames, scanLocalEpicGames, scanLocalXboxGames]) {
    try { all.push(...scan()); } catch { /* skip this source */ }
  }
  const seen = new Set();
  const unique = all.filter((g) => (seen.has(g.id) ? false : (seen.add(g.id), true)));
  unique.sort((a, b) => a.title.localeCompare(b.title));
  return unique;
}

// Collapses duplicate concurrent launches of the SAME game into one.
//
// The web UI's postToLocalLauncher() fans a single Play click out to every
// candidate launcher address at once (127.0.0.1:17373, localhost:17373,
// 127.0.0.1:17374, localhost:17374) via .map() rather than trying them in
// order — so this process receives FOUR identical /launch requests within
// milliseconds, and used to honour all four. Confirmed live: one click
// produced four concurrent launches. The consequences were everything that
// looked like unrelated random breakage:
//   • four emulator instances of the same game spawned at once
//   • four concurrent downloads of the same ROM racing to write the same
//     temp file and rename it into the same destination — the actual cause
//     of "download says 0KB" and of truncated/corrupt ROMs that then made
//     RetroArch appear to "crash on random games"
//   • ~4x the bandwidth for one game, i.e. the "takes very long" slowness
//
// Keyed on the game itself (not the raw body) so requests that differ only
// in which address they arrived at collapse together, while a genuinely
// different game still launches normally. The entry is cleared once the
// launch settles, so a later re-launch of the same game is unaffected —
// this suppresses concurrent duplicates, never sequential retries.
//
// Fixing the frontend to try addresses sequentially is the other half of
// this and belongs in localLauncher.ts; doing it here too is deliberate —
// the launcher shouldn't spawn four copies just because it was asked four
// times in the same instant, regardless of which client is asking.
const inFlightLaunches = new Map();

function launchDedupeKey(body) {
  return [
    String(body?.gameId ?? ''),
    String(body?.platform ?? ''),
    String(body?.title ?? ''),
    // Netplay host vs client are genuinely different actions on the same
    // game, so they must not collapse into each other.
    String(body?.netplay?.role ?? ''),
  ].join('\u0000');
}

// A launch that has already STARTED an emulator stays claimed for this long
// after it finishes. The in-flight promise alone isn't enough: the duplicate
// requests from one click don't all arrive within the same instant — the
// frontend's per-base fallback can re-POST after the first launch already
// resolved (handleLaunch returns ~1.2s after spawn, while the click's other
// requests may still be retrying), so a purely in-flight guard lets the
// second one through and spawns a second emulator. Confirmed in practice:
// one click still produced two running instances with in-flight-only dedup.
const LAUNCH_CLAIM_MS = 15_000;
const recentLaunches = new Map(); // key -> { result, at }

// A DIFFERENT game starting within a moment of one that just started is not
// something a person does — emulators open fullscreen and you cannot play two
// at once. Observed for real: one click on 007 in Big Picture Mode launched
// both 007 and Shrek 2, because the UI fired launches for the focused card
// and a stale selection. The same-game guard above cannot catch that (the
// keys differ), so this blocks any second, different game in the same beat.
//
// Deliberately short — long enough to absorb one bad click (which resolves
// in milliseconds), far too short to interfere with genuinely deciding to
// play something else, which takes seconds of navigating at minimum.
const CROSS_GAME_LOCKOUT_MS = 4_000;
let lastStartedLaunch = null; // { key, title, at }

function dedupeLaunch(body, run) {
  const key = launchDedupeKey(body);

  const existing = inFlightLaunches.get(key);
  if (existing) return existing;

  const recent = recentLaunches.get(key);
  if (recent && Date.now() - recent.at < LAUNCH_CLAIM_MS) {
    // Same game, launched moments ago and still counts as "this click".
    // Returning the original success (rather than launching again, or
    // erroring) keeps the UI's success path intact while spawning nothing.
    return Promise.resolve(recent.result);
  }

  if (
    lastStartedLaunch &&
    lastStartedLaunch.key !== key &&
    Date.now() - lastStartedLaunch.at < CROSS_GAME_LOCKOUT_MS
  ) {
    const blocked = String(body?.title || 'game');
    console.warn(`[client-launcher] Suppressed near-simultaneous launch of "${blocked}" — "${lastStartedLaunch.title}" started ${Date.now() - lastStartedLaunch.at}ms ago. This is the UI firing two launches for one click.`);
    return Promise.resolve({
      status: 200,
      json: { success: true, launched: false, suppressed: true, reason: `Ignored a second launch (${blocked}) fired immediately after ${lastStartedLaunch.title}.` },
    });
  }

  // Armed BEFORE the work starts, not after it finishes. A launch takes over
  // a second (download check + spawn + liveness wait), while the duplicate
  // from the same click arrives in a few hundred milliseconds — arming on
  // completion left that entire window unguarded, and both games still
  // launched. Cleared again below if this launch turns out to fail, so a
  // failure never blocks the next game the user tries.
  const armedAt = Date.now();
  lastStartedLaunch = { key, title: String(body?.title || 'a game'), at: armedAt };

  const promise = (async () => run())()
    .then((result) => {
      // Only claim on an actual successful spawn — a failed launch must stay
      // freely retryable, which is exactly when a user clicks Play again.
      if (result?.json?.success) {
        recentLaunches.set(key, { result, at: Date.now() });
      }
      if (result?.json?.success && result.json.launched) {
        // Re-stamp to completion time so the lockout covers the moments
        // just after the emulator actually appears, not just the request.
        lastStartedLaunch = { key, title: String(body?.title || 'a game'), at: Date.now() };
      } else if (lastStartedLaunch && lastStartedLaunch.at === armedAt) {
        lastStartedLaunch = null; // this launch didn't start anything — unblock others
      }
      return result;
    })
    .catch((err) => {
      // A thrown launch must also release the cross-game lockout, otherwise
      // one crash would silently block every other game for its duration.
      if (lastStartedLaunch && lastStartedLaunch.at === armedAt) lastStartedLaunch = null;
      throw err;
    })
    .finally(() => {
      inFlightLaunches.delete(key);
      // Bound the map so a long session can't accumulate stale keys.
      if (recentLaunches.size > 64) {
        const cutoff = Date.now() - LAUNCH_CLAIM_MS;
        for (const [k, v] of recentLaunches) if (v.at < cutoff) recentLaunches.delete(k);
      }
    });

  inFlightLaunches.set(key, promise);
  return promise;
}

// ── SaveState Engine ──────────────────────────────────────────────────────
// SaveState's own libretro host (engine/ in the SaveState repo): it runs the
// same RetroArch cores, but streams the game into the SaveState page over a
// local WebSocket instead of opening a RetroArch window. The host serves the
// exe; it's fetched (and refreshed when the host's copy changes, checked by
// SHA-256) into <client root>/engine.
const engineDir = path.join(clientRoot, 'engine');
const engineExe = path.join(engineDir, 'savestate-engine.exe');
// The engine's own folders: it needs nothing from RetroArch.
const engineCoresDir = path.join(engineDir, 'cores');
const engineSystemDir = path.join(engineDir, 'system');
const engineSavesDir = path.join(engineDir, 'saves');
const engineStatesDir = path.join(engineDir, 'states');
let engineChecked = 0;

// RetroArch, when it's installed (cores, system files and saves are copied
// from it once, so nothing is downloaded twice and progress carries over).
function installedRetroArch() {
  const ra = getEmulatorPath('nes');
  return ra && isRetroArch(ra) ? ra : null;
}

// A core for the engine: from RetroArch's cores when present, otherwise the
// host's mirror or libretro's buildbot (coreDownloadUrls), into engine/cores.
// Which build each engine core is (sha256 of the host's zip) and when the
// host was last asked. A core once on the PC was never replaced, so SaveState's
// own builds never reached PCs that already had libretro's copy.
const coreSourcesFile = () => path.join(engineCoresDir, 'core-sources.json');
function readCoreSources() { try { return JSON.parse(fs.readFileSync(coreSourcesFile(), 'utf8')) || {}; } catch { return {}; } }
function writeCoreSources(s) { try { fs.writeFileSync(coreSourcesFile(), JSON.stringify(s, null, 2)); } catch { /* next time */ } }

// At most every 6 hours per core: when the host has its own build of this core
// and it differs from the copy here, the new one is fetched, checked and swapped
// in (not while a running game has the core loaded: then next time).
async function refreshEngineCore(coreId, file) {
  const sources = readCoreSources();
  const rec = sources[coreId] || {};
  if (Date.now() - (rec.checkedAt || 0) < 6 * 3600_000) return;
  const url = coreDownloadUrls(coreId).find((u) => u.includes('/api/emulator/native-core/'));
  if (!url) return;
  rec.checkedAt = Date.now(); sources[coreId] = rec; writeCoreSources(sources);
  const head = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => null);
  const sha = head && head.ok && head.headers.get('x-nexus-core-source') === 'savestate-build' ? head.headers.get('x-nexus-core-sha256') : null;
  if (!sha || sha === rec.sha256) return;
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) }).catch(() => null);
  if (!res || !res.ok) return;
  const buf = Buffer.from(await res.arrayBuffer());
  if (crypto.createHash('sha256').update(buf).digest('hex') !== sha) return;
  const tmp = path.join(engineCoresDir, `.new-${coreId}`);
  try {
    fs.rmSync(tmp, { recursive: true, force: true }); ensureDirSync(tmp);
    await extractZip(buf, tmp);
    const fresh = path.join(tmp, path.basename(file));
    if (!fs.existsSync(fresh)) return;
    fs.renameSync(fresh, file);
    const s = readCoreSources(); s[coreId] = { ...(s[coreId] || {}), sha256: sha, checkedAt: Date.now(), updatedAt: new Date().toISOString() }; writeCoreSources(s);
    console.log(`[engine] ${coreId} core updated to the host's own build`);
  } catch (e) {
    // EBUSY/EPERM: a game has it open. Ask again next time.
    const s = readCoreSources(); if (s[coreId]) { s[coreId].checkedAt = 0; writeCoreSources(s); }
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function ensureEngineCore(coreId) {
  const file = path.join(engineCoresDir, `${coreId}_libretro${CORE_EXT}`);
  if (fs.existsSync(file)) {
    await refreshEngineCore(coreId, file).catch(() => {});
    return { ok: true, path: file };
  }
  ensureDirSync(engineCoresDir);
  const ra = installedRetroArch();
  const local = ra ? firstExisting(getCoreDirs(ra).map((d) => path.join(d, `${coreId}_libretro${CORE_EXT}`))) : null;
  if (local) {
    try { fs.copyFileSync(local, file); return { ok: true, path: file, from: 'retroarch' }; } catch { /* download instead */ }
  }
  let last = '';
  for (const url of coreDownloadUrls(coreId)) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
      if (!res.ok) { last = `HTTP ${res.status}`; continue; }
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 4096) { last = 'not a core'; continue; }
      await extractZip(buf, engineCoresDir);
      if (fs.existsSync(file)) {
        const sha = res.headers.get('x-nexus-core-source') === 'savestate-build' ? res.headers.get('x-nexus-core-sha256') : null;
        const s = readCoreSources(); s[coreId] = { sha256: sha || null, checkedAt: Date.now(), updatedAt: new Date().toISOString() }; writeCoreSources(s);
        return { ok: true, path: file, from: url.includes('/api/emulator/native-core/') ? 'host' : 'buildbot' };
      }
      last = 'the download had no core in it';
    } catch (e) { last = e && e.message ? e.message : String(e); }
  }
  return { ok: false, error: `Couldn't get the ${coreId} core (${last || 'no source reachable'})` };
}

// System files for the engine: a core's supporting files (Dolphin's Sys
// folder) and the BIOS files the person added (Set up games) or RetroArch
// has, copied into engine/system when missing.
async function ensureEngineSystemFiles(coreId) {
  ensureDirSync(engineSystemDir);
  const ra = installedRetroArch();
  const raSystem = ra ? path.join(path.dirname(ra), 'system') : null;
  const spec = CORE_SYSTEM_FILES[coreId];
  if (spec && !fs.existsSync(path.join(engineSystemDir, spec.marker))) {
    const top = spec.marker.split(path.sep)[0];
    if (raSystem && fs.existsSync(path.join(raSystem, spec.marker))) {
      try { fs.cpSync(path.join(raSystem, top), path.join(engineSystemDir, top), { recursive: true, force: false }); } catch { /* download below */ }
    }
    if (!fs.existsSync(path.join(engineSystemDir, spec.marker))) {
      try {
        const res = await fetch(spec.url, { signal: AbortSignal.timeout(180_000) });
        if (res.ok) await extractZip(Buffer.from(await res.arrayBuffer()), engineSystemDir);
      } catch (e) { console.error('[engine] system files:', e && e.message ? e.message : e); }
    }
  }
  if (spec) await ensureCoreSystemExtras(spec, engineSystemDir);
  const cfg = loadConfig();
  for (const dir of [raSystem, path.join(cfg.emulationRoot || clientRoot, 'bios')]) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      const to = path.join(engineSystemDir, ent.name);
      if (fs.existsSync(to)) continue;
      try { if (fs.statSync(path.join(dir, ent.name)).size < 64 * 1024 * 1024) fs.copyFileSync(path.join(dir, ent.name), to); } catch { /* skip */ }
    }
  }
  // PlayStation 2 BIOS for PCSX2.
  const ps2 = raSystem && path.join(raSystem, 'pcsx2', 'bios');
  if (ps2 && fs.existsSync(ps2)) {
    try { fs.cpSync(ps2, path.join(engineSystemDir, 'pcsx2', 'bios'), { recursive: true, force: false }); } catch { /* skip */ }
    const pEmu = getEmulatorPath('ps2');
    if (pEmu && !isRetroArch(pEmu)) {
      const pBios = pcsx2BiosDir(pEmu);
      if (pBios && !dirHasFiles(pBios)) {
        try { ensureDirSync(pBios); fs.cpSync(ps2, pBios, { recursive: true, force: false }); } catch { /* skip */ }
      }
    }
  }

  // GameCube & Wii Dolphin controller mappings and core config.
  if (coreId === 'dolphin') {
    ensureDolphinConfig(path.join(engineSavesDir, 'User', 'Config'));
    ensureDolphinConfig(path.join(engineSystemDir, 'dolphin-emu', 'User', 'Config'));
  }
}

// A battery save RetroArch kept for this game comes along once.
// Folders some cores keep their saves in (memory cards, EEPROMs, caches),
// inside RetroArch's saves folder: Dolphin's user folder holds the GameCube
// memory cards and its shader cache.
const CORE_SAVE_DIRS = { dolphin: ['User'], fbneo: ['fbneo'], pcsx2: ['pcsx2'], ppsspp: ['PPSSPP'], flycast: ['dc'], citra: ['Citra'] };

function carryOverRetroArchSave(romFile, coreId) {
  const ra = installedRetroArch();
  if (!ra) return;
  // A core's save folder comes over once (missing files only: nothing the engine wrote is replaced).
  for (const dir of CORE_SAVE_DIRS[coreId] ?? []) {
    const from = path.join(path.dirname(ra), 'saves', dir);
    const done = path.join(engineSavesDir, `.from-retroarch-${dir}`);
    if (!fs.existsSync(from) || fs.existsSync(done)) continue;
    try {
      ensureDirSync(engineSavesDir);
      fs.cpSync(from, path.join(engineSavesDir, dir), { recursive: true, force: false, preserveTimestamps: true });
      fs.writeFileSync(done, new Date().toISOString());
    } catch (e) { console.error('[engine] carrying over', dir, e && e.message ? e.message : e); }
  }
  const stem = path.parse(romFile).name;
  const to = path.join(engineSavesDir, `${stem}.srm`);
  const from = path.join(path.dirname(ra), 'saves', `${stem}.srm`);
  if (!fs.existsSync(to) && fs.existsSync(from)) {
    try {
      ensureDirSync(engineSavesDir);
      fs.copyFileSync(from, to);
      // Keep its time: the engine compares it with the host's copy to pick the
      // newer, and an old save must not look new just because it was copied.
      const st = fs.statSync(from);
      fs.utimesSync(to, st.atime, st.mtime);
    } catch { /* skip */ }
  }
}

async function ensureEngine(hostUrl) {
  if (!IS_WIN) return null;
  const have = fs.existsSync(engineExe);
  // Asking the host at most every 10 minutes; a missing engine always asks.
  if (have && (!hostUrl || Date.now() - engineChecked < 10 * 60_000)) return engineExe;
  if (!hostUrl) return null;
  engineChecked = Date.now();
  try {
    const infoRes = await fetch(`${hostUrl}/api/client-launcher/engine/info`, { signal: AbortSignal.timeout(8000) });
    if (!infoRes.ok) return have ? engineExe : null;
    const info = await infoRes.json();
    const localPath = path.join(engineDir, 'engine.json');
    let local = {};
    try { local = JSON.parse(fs.readFileSync(localPath, 'utf8')); } catch { /* first time */ }
    if (have && local.sha256 === info.sha256) return engineExe;
    ensureDirSync(engineDir);
    const res = await fetch(`${hostUrl}/api/client-launcher/engine`, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) return have ? engineExe : null;
    const bytes = Buffer.from(await res.arrayBuffer());
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    if (sha !== info.sha256 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
      console.error('[engine] download did not match the host\'s checksum; keeping the old one');
      return have ? engineExe : null;
    }
    const tmp = engineExe + '.new';
    fs.writeFileSync(tmp, bytes);
    try { fs.renameSync(tmp, engineExe); } catch {
      // In use by a game that's still open: next launch picks it up.
      try { fs.unlinkSync(tmp); } catch { /* gone */ }
      return engineExe;
    }
    fs.writeFileSync(localPath, JSON.stringify({ version: info.version, sha256: info.sha256, at: new Date().toISOString() }));
    console.log(`[engine] installed SaveState Engine ${info.version}`);
    return engineExe;
  } catch (e) {
    console.error('[engine] could not check for the engine:', e && e.message ? e.message : e);
    return have ? engineExe : null;
  }
}

// Starts the engine for one game and waits until it has loaded it.
// Resolves { ok, pid, port, key, ready } or { ok: false, error }.
function startEngine(exe, { core, romFile, origin, gameId, hostUrl, token }) {
  const key = crypto.randomBytes(24).toString('base64url');
  const args = ['serve', '--core', core, '--game', romFile, '--key', key,
    '--system', engineSystemDir, '--saves', engineSavesDir, '--states', engineStatesDir,
    '--data', path.join(engineDir, 'data')];
  if (origin) args.push('--origin', origin);
  // Saves follow the person: the host, the game, and their token (in the
  // environment, not on the command line other programs can read).
  if (hostUrl && gameId && token) args.push('--host', hostUrl, '--game-id', String(gameId));
  return runEngine(exe, args, key, token, 'SaveState Engine');
}

// A standalone emulator (RPCS3, Ryujinx, Cemu, xemu, PCSX2, PPSSPP, Dolphin)
// shown inside SaveState: the engine starts it windowed, captures its
// window and passes the page's controls to it as virtual controllers.
const EMULATOR_NAMES = { 'pcsx2-qt': 'PCSX2', pcsx2: 'PCSX2', rpcs3: 'RPCS3', ryujinx: 'Ryujinx', cemu: 'Cemu', xemu: 'xemu', ppssppwindows64: 'PPSSPP', ppssppwindows: 'PPSSPP', dolphin: 'Dolphin', xenia: 'Xenia', xenia_canary: 'Xenia' };
function startCapture(exe, emu, emuArgs, { origin, title }) {
  const key = crypto.randomBytes(24).toString('base64url');
  const name = EMULATOR_NAMES[path.basename(emu, path.extname(emu)).toLowerCase()] || path.basename(emu, path.extname(emu));
  // Windowed: a full-screen emulator would cover the browser instead of showing inside it.
  const windowed = emuArgs.filter((a) => !['-f', '-fullscreen', '--fullscreen', '-full-screen'].includes(String(a).toLowerCase()));
  const args = ['capture', '--key', key, '--title', String(title || 'Game'), '--emulator', name, '--data', path.join(engineDir, 'data')];
  if (origin) args.push('--origin', origin);
  args.push('--', emu, ...windowed);
  return runEngine(exe, args, key, '', name, 270_000);
}

function runEngine(exe, args, key, token, label, waitMs = 90_000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(exe, args, { cwd: engineDir, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, SAVESTATE_TOKEN: token || '' } });
    } catch (e) {
      resolve({ ok: false, error: String(e && e.message ? e.message : e) });
      return;
    }
    let port = 0, done = false, buf = '';
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ ok: false, error: 'the engine took too long to load the game' }); }, waitMs);
    child.stdout.on('data', (d) => {
      buf += d.toString('utf8');
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m; try { m = JSON.parse(line); } catch { continue; }
        if (m.listening) port = m.listening;
        if (m.error) finish({ ok: false, error: m.error });
        if (m.ready) {
          trackGame(child, exe, []);
          const rec = runningGames.get(child.pid);
          if (rec) rec.emulator = label;
          finish({ ok: true, pid: child.pid, port, key, ready: m.ready });
        }
      }
    });
    child.once('error', (e) => finish({ ok: false, error: String(e && e.message ? e.message : e) }));
    child.once('exit', (code) => finish({ ok: false, error: `the engine stopped while loading (code ${code})` }));
  });
}

// A small log next to the launcher (it runs without a console): launches and
// slow requests, newest last, kept under 256 KB.
function launcherLog(line) {
  const text = `${new Date().toISOString()} ${line}`;
  console.log(text);
  try {
    const file = path.join(clientRoot, 'launcher.log');
    try { if (fs.statSync(file).size > 256 * 1024) fs.renameSync(file, `${file}.old`); } catch { /* new */ }
    fs.appendFileSync(file, `${text}\n`);
  } catch { /* read-only folder */ }
}

// What each Play is doing right now, for the play panel (GET /launch/progress):
// it showed "Starting the game" with a bar that never moved while the
// launcher installed an emulator, fetched a core, copied a 4 GB disc or
// waited for the engine, so a slow step looked exactly like nothing happening.
const launchNow = new Map(); // key -> { startedAt, label, at, done: [{ label, secs }], dl, result }
function launchKey(body) { return String((body && (body.gameId || body.title)) || '?'); }
function launchProgress(key) {
  const r = launchNow.get(key);
  if (!r) return { ok: true, active: false };
  const d = r.dl ? downloadProgress.get(r.dl) : null;
  const now = Date.now();
  return { ok: true, active: !r.result, label: r.label, stepSecs: Math.round((now - r.at) / 100) / 10, secs: Math.round((now - r.startedAt) / 100) / 10,
    done: r.done, received: d ? d.received : 0, total: d ? d.total : 0, result: r.result || null };
}

async function handleLaunch(body, origin) {
  const { romUrl, platform, title, gameId, netplay, relativePath } = body;
  // How long each step took, in one line when the launch answers (a PS3 game
  // took 55 s to show while the emulator itself needed 6).
  const tLaunch = Date.now();
  const laps = [];
  const lap = (what) => laps.push(`${what} ${((Date.now() - tLaunch) / 1000).toFixed(1)}s`);
  const key = launchKey(body);
  const track = { startedAt: tLaunch, label: 'Checking this computer', at: tLaunch, done: [], dl: null, result: null };
  launchNow.set(key, track);
  const step = (label, dl = null) => {
    if (track.label === label) return;
    const now = Date.now();
    track.done.push({ label: track.label, secs: Math.round((now - track.at) / 100) / 10 });
    track.label = label; track.at = now; track.dl = dl;
  };
  try {
    const out = await launchSteps();
    track.result = out && out.json && out.json.success ? 'started' : 'failed';
    return out;
  } catch (e) { track.result = 'failed'; throw e; } finally {
    if (!track.result) track.result = 'failed';
    step(track.result === 'started' ? 'Started' : 'Stopped');
    setTimeout(() => { if (launchNow.get(key) === track) launchNow.delete(key); }, 60_000).unref?.();
    launcherLog(`[launch] ${title || gameId || '?'}: ${laps.join(', ')}, answered ${((Date.now() - tLaunch) / 1000).toFixed(1)}s, ${track.result}`);
  }
  async function launchSteps() {
  const cfg = loadConfig();
  const dir = platformRomDir(cfg, platform);

  // Check the emulator (and netplay compatibility) BEFORE touching the ROM —
  // this used to run after the ROM find/download step, so a multi-GB PS2/
  // GameCube ISO would download in full before the user found out there was
  // never an emulator to run it with. Nothing here depends on the ROM file
  // existing, so there's no reason to make someone wait through a download
  // just to hit a failure that was already knowable up front.
  let emu = getEmulatorPath(platform);
  const { hostUrl, token } = getHostUrlAndToken(body);
  // SaveState Engine plays every console it has a core for inside the page
  // (PS2 and PSP too, since 2026-10: one app, no separate emulators), so
  // RetroArch isn't installed for them. If the engine can't start the game,
  // the standalone emulator below still runs it. Netplay still uses RetroArch.
  const platKey = String(platform || '').toLowerCase();
  const engineFor = !!(body.engine && IS_WIN && PLATFORM_CORES[platKey] && !netplay);
  if (!emu && !engineFor) {
    // "Auto setup" previously only ever covered RetroArch — a PS2/PS3/PSP/
    // Wii U game just failed outright here with no attempt to get the user
    // unblocked, even though the whole point of Play is that nothing needs
    // to be pre-installed.
    const plat = String(platform || '').toLowerCase();
    // RetroArch platforms are the bulk of a library (NES/SNES/N64/GBA/Genesis/
    // PS1/…), and they had NO self-install path here at all: the map below only
    // covered the four standalone emulators, so everything else fell straight
    // through to performCloneHostSetup — which needs both a host URL and a
    // token. A client launching a local ROM without those (or against a host
    // that has no clonable copy) dead-ended on "No emulator found" even though
    // ensureRetroArchInstalled() can fetch RetroArch itself from the official
    // buildbot with no host involved at all.
    // Standalone emulators are checked FIRST: ps2 and psp appear in
    // PLATFORM_CORES too (as 'pcsx2'/'ppsspp' core ids), so testing RetroArch
    // first would quietly divert them away from their dedicated installers.
    const autoInstaller =
      { ps2: ensurePCSX2Installed, ps3: ensureRPCS3Installed, psp: ensurePPSSPPInstalled, wiiu: ensureCemuInstalled, gamecube: ensureDolphinInstalled, wii: ensureDolphinInstalled }[plat]
      || (PLATFORM_CORES[plat] ? ensureRetroArchInstalled : null);
    if (autoInstaller) {
      step(`Installing ${emulatorLabel(plat)} on this computer (first time only)`);
      const install = await autoInstaller();
      if (install.ok) emu = getEmulatorPath(platform);
    }
    // Covers everything the direct installers above don't (Dolphin/GameCube,
    // Switch — no verified public download source for either — plus a
    // second chance for ps2/ps3/psp/wiiu if the direct installer failed,
    // e.g. GitHub rate-limited) by cloning the host's own already-working
    // copy instead. Only attempted once we genuinely have both a host to
    // ask and a token to authenticate with; either missing just falls
    // through to the existing explicit failure below.
    if (!emu && hostUrl && token) {
      step('Copying the emulator setup from your host (first time only)');
      const clone = await performCloneHostSetup(hostUrl, token);
      if (clone.ok || clone.steps?.some((s) => s.ok)) emu = getEmulatorPath(platform);
    }
    if (!emu) {
      return { status: 404, json: { success: false, error: `No emulator found for '${platform}'. Place emulator in ${emuRoot}/<EmulatorName>/, or set its path in Client Setup.` } };
    }
  }
  // A RetroArch platform can have the emulator itself but not yet the
  // specific core it needs (fresh RetroArch install, or a core Play has
  // never touched before) — previously this just launched RetroArch with
  // no -L core argument at all, which opens RetroArch's own menu instead of
  // the game, indistinguishable from a hang to someone expecting Play to
  // just work.
  //
  // Fetched straight from RetroArch's own buildbot (ensureRetroArchCore),
  // NOT cloned from the host: a core is compiled native code, so a Linux
  // host's cores are .so files a Windows client can never load no matter
  // how faithfully they're copied — /clone-host-setup's cores step already
  // does exactly that unconditional copy (confirmed on this exact client:
  // it has 13 real *_libretro.so files sitting in its cores folder, cloned
  // from the Linux host, that getCorePath() can never match since it only
  // ever looks for *_libretro.dll on Windows — every one of them is dead
  // weight). The buildbot always has the right binary for whatever OS this
  // code is actually running on, which cloning fundamentally cannot.
  if (isRetroArch(emu) && !getCorePath(emu, platform)) {
    step(`Getting the ${String(platform || '').toUpperCase()} core (first time only)`);
    await ensureRetroArchCore(emu, platform);
  }
  // Separate from the core itself — a core can be present while its
  // supporting system files are not (exactly the state a fresh Dolphin core
  // download leaves behind), so this is checked on every RetroArch launch
  // rather than only when the core was just installed. No-ops instantly for
  // cores that need nothing, and once the files exist.
  if (isRetroArch(emu)) {
    const coreId = PLATFORM_CORES[String(platform || '').toLowerCase()];
    if (coreId && CORE_SYSTEM_FILES[coreId]) { step('Checking the console\u2019s system files'); await ensureCoreSystemFiles(emu, coreId); }
  }
  // Netplay requires the ROM to actually load and run here, on this device —
  // the server-side /api/games/launch route this used to go through instead
  // always spawns RetroArch on the host, regardless of which player's browser
  // tab made the request. A guest clicking "Connect to <host>:<port>" got the
  // *host* connecting to itself; nothing ever ran on the guest's own machine.
  if (netplay && !isRetroArch(emu)) {
    return { status: 400, json: { success: false, error: 'Netplay requires RetroArch — this platform is configured to use a standalone emulator instead.' } };
  }
  if (netplay?.role === 'client' && !netplay.hostAddress) {
    return { status: 400, json: { success: false, error: 'netplay.hostAddress required to join as a client' } };
  }

  // Prefer the mirrored host-structure path (see safeRelativeSubpath) when
  // we have one, then anything already sitting in romDirectory/extraRomDirs
  // (findRomAnywhere — this is what picks up a GameCube collection kept on a
  // completely separate drive) before ever falling back to downloading a
  // fresh copy from the host.
  const mirroredRel = safeRelativeSubpath(relativePath);
  const mirroredFile = mirroredRel ? path.join(resolveRomDirectory(cfg), mirroredRel) : null;
  let mirroredValid = false;
  if (mirroredFile && fs.existsSync(mirroredFile)) {
    try { mirroredValid = fs.statSync(mirroredFile).size > 0; } catch { /* treat as invalid */ }
  }
  step('Finding the game on this computer');
  let romFile = mirroredValid
    ? mirroredFile
    : await findRomAnywhere(cfg, gameId, title, platform, relativePath);

  // A disc a torrent hasn't filled in yet is full size but all zeros: the
  // emulator then fails with something cryptic. Say what it is instead.
  if (romFile && await isEmptyPlaceholder(romFile)) {
    return { status: 409, json: { success: false, code: 'still_downloading', error: `${title || path.basename(romFile)} hasn't finished downloading yet: its file is still empty. It plays once the download completes.` } };
  }

  // A game kept as a folder (PS3) plays only when the whole folder is here.
  lap('found');
  const folderRoot = ps3FolderRoot(mirroredFile) || ps3FolderRoot(romFile);
  if (folderRoot && !(ps3FolderRoot(romFile) && folderComplete(ps3FolderRoot(romFile)))) {
    step('Copying the game folder from your host');
    const got = await ensureGameFolder(romUrl, folderRoot, title);
    if (!got.ok) return { status: got.status, json: got.json };
    romFile = got.eboot;
    mirroredValid = true;
  }

  // Heal ROMs saved under the generic ".rom" fallback extension.
  //
  // romExtFromUrl() derives the extension from the download URL, but the
  // host's URL is /api/games/<id>/download — no extension — so those files
  // landed as "<gameId>.rom". Emulators identify disc images by extension:
  // the Dolphin core rejects a perfectly valid 1.46 GB GameCube ISO named
  // .rom with "Could not recognize file", then "Could not boot", which
  // surfaces as a game that simply refuses to start. Confirmed on this
  // exact file.
  //
  // The host does tell us the real name via relative_path (e.g.
  // "./GAMECUBE/007 - From Russia with Love.iso"), so when a cached file
  // is the generic .rom and we know the intended path+extension, rename it
  // into place. A rename (not a re-download) because these are multi-GB
  // discs and the bytes are already correct — only the name was wrong.
  if (romFile && !mirroredValid && mirroredFile && path.extname(romFile).toLowerCase() === '.rom') {
    const properExt = path.extname(mirroredFile).toLowerCase();
    if (properExt && properExt !== '.rom') {
      try {
        ensureDirSync(path.dirname(mirroredFile));
        fs.renameSync(romFile, mirroredFile);
        invalidateRomIndexes();
        romFile = mirroredFile;
      } catch { /* keep the original path — a failed rename must not block the launch */ }
    }
  }

  const usedCache = !!romFile;
  if (!romFile) {
    if (!romUrl) return { status: 400, json: { success: false, error: 'romUrl required when no cached ROM exists' } };
    const base = gameId || sanitizeName(title);
    const dest = mirroredFile || path.join(dir, `${base}${romExtFromUrl(romUrl)}`);
    try {
      step('Downloading the game to this computer', `launch:${key}`);
      romFile = await downloadToFile(romUrl, dest, `launch:${key}`);
      invalidateRomIndexes(); // a file just landed under resolveRomDirectory(cfg) — see /cache-rom's identical note
    } catch (e) {
      return { status: 500, json: { success: false, error: `ROM download failed: ${e && e.message ? e.message : e}` } };
    }
  }
  try {
    // Standalone emulators (PCSX2, Dolphin, RPCS3, PPSSPP) generally
    // black-screen or silently no-op when handed an archive instead of the
    // disc image inside it — see extractRomIfArchived's own comment. No-op
    // for RetroArch-core platforms, which load zips natively.
    // Legacy ".rom" repair BEFORE the archive check — a zip misnamed ".rom"
    // would otherwise skip extraction here and then be unloadable in RetroArch.
    romFile = ensureLoadableRom(romFile, platform);
    lap('ready to check');
    const share = await downloadedShare(romFile).catch(() => null);
    lap('download check');
    if (share != null) {
      return { status: 409, json: { success: false, code: 'still_downloading', error: `${path.basename(romFile)} is still downloading (${Math.floor(share * 100)}% so far). It plays once the download has finished.` } };
    }
    step('Checking the game file');
    romFile = await extractRomIfArchived(romFile, platform);
    lap('unpacked');

    // Inside SaveState (SaveState Engine), with the engine's own core and files.
    let engineError = null;
    if (engineFor) {
      const coreId = engineCoreFor(platKey);
      step('Getting SaveState Engine ready');
      const exe = await ensureEngine(hostUrl);
      if (exe) step(`Getting the ${String(platform || '').toUpperCase()} core ready`);
      const core = exe ? await ensureEngineCore(coreId) : { ok: false, error: 'SaveState Engine isn\u2019t available from the host' };
      if (exe && core.ok) {
        step('Checking the console\u2019s system files');
        await ensureEngineSystemFiles(coreId);
        carryOverRetroArchSave(romFile, coreId);
        step('Loading the game (the first picture is on its way)');
        const run = await startEngine(exe, { core: core.path, romFile, origin: origin && isTrustedOrigin(origin) ? origin : null, gameId, hostUrl, token });
        if (run.ok) {
          return { status: 200, json: { success: true, launched: true, pid: run.pid, file: romFile, emulator: 'SaveState Engine', usedCache, engine: { port: run.port, key: run.key, ready: run.ready } } };
        }
        engineError = run.error;
      } else {
        engineError = core.error;
      }
      console.error(`[engine] ${path.basename(romFile)}: ${engineError}`);
      // Never RetroArch's own window instead (the owner: one app, no outside
      // emulators): a standalone emulator still plays inside SaveState through
      // the capture bridge below; with none, say why the engine couldn't.
      if (emu && isRetroArch(emu)) emu = getEmulatorPath(platform, { noRetroArch: true });
      if (!emu) return { status: 500, json: { success: false, error: `SaveState Engine couldn\u2019t start ${title || 'the game'}: ${engineError}` } };
    }

    // Full screen and no emulator menus, so a game looks like part of SaveState.
    const plat = String(platform || '').toLowerCase();
    const args = [];
    if (isRetroArch(emu)) args.push('-f');
    else if (plat === 'switch') args.push('--fullscreen');
    if (plat === 'gamecube' || plat === 'wii' || /dolphin/i.test(path.basename(emu))) {
      ensureStandaloneDolphinControllerConfig(emu);
    }
    if (plat === 'ps2' || /pcsx2/i.test(path.basename(emu))) {
      ensureStandalonePcsx2Config(emu);
    }
    if (isRetroArch(emu)) {
      ensureSaneVideoDriver(emu);
      const core = getCorePath(emu, platform);
      if (!core) {
        // Launching RetroArch with no -L core opens its own menu instead of
        // the game — from the outside indistinguishable from "Play did
        // nothing." The clone/auto-install attempts above already had their
        // shot at fixing this; a still-missing core here means both failed
        // (no host reachable, no token, or the host doesn't have this core
        // either) and the honest answer is to say so, not launch a blank menu.
        return { status: 404, json: { success: false, error: `No RetroArch core for '${platform}' — the host doesn't have it available to clone, or couldn't be reached. Check Client Setup or try Auto-Install from Host.` } };
      }
      args.push('-L', core);
      // Linux: controller profiles and settings (see linuxRetroArchInputArgs).
      if (!IS_WIN && !IS_MAC) { step('Setting up your controllers'); args.push(...await linuxRetroArchInputArgs(emu)); }
      // Its own log, so a game that closes straight away can say why.
      // (RetroArch writes its log only with --verbose.)
      args.push('--verbose', '--log-file', retroArchLogFile());
      try { fs.rmSync(retroArchLogFile(), { force: true }); } catch { /* none yet */ }
      if (netplay?.role === 'host') {
        args.push('--host', '--port', String(netplay.port || 55435));
        if (netplay.nick) args.push('--nick', String(netplay.nick).replace(/[^a-zA-Z0-9_\- ]/g, '').slice(0, 32));
      } else if (netplay?.role === 'client') {
        // hostAddress presence already validated up front, before the ROM was found/downloaded.
        args.push('--connect', netplay.hostAddress, '--port', String(netplay.port || 55435));
        if (netplay.nick) args.push('--nick', String(netplay.nick).replace(/[^a-zA-Z0-9_\- ]/g, '').slice(0, 32));
      }
    } else if (String(platform || '').toLowerCase() === 'ps3') {
      // RPCS3 needs --no-gui to auto-boot straight into the game instead of
      // just opening its own library window with nothing loaded.
      args.push('--no-gui');
    } else if (String(platform || '').toLowerCase() === 'xbox') {
      // xemu will not boot a disc image passed as a bare positional argument —
      // it opens its own GUI with nothing loaded, which looks identical to the
      // PS2/PS3 "black window / Play did nothing" failures handled above. The
      // image has to come in via -dvd_path, matching what the host's own
      // STANDALONE_LAUNCHERS does for this platform.
      args.push('-dvd_path');
    } else if (String(platform || '').toLowerCase() === 'ps2') {
      // Standalone PCSX2-QT: -batch exits completely on close, '--' separates
      // flags from the ROM path so disc names aren't parsed as options.
      args.push('-batch', '-fullscreen', '--');
    }
    args.push(romFile);
    // A standalone emulator inside SaveState (capture bridge), when the page asks.
    if (body.engine && IS_WIN && !isRetroArch(emu) && !netplay) {
      const exe = await ensureEngine(hostUrl);
      if (exe) {
        lap('capture starting');
        const run = await startCapture(exe, emu, args, { origin: origin && isTrustedOrigin(origin) ? origin : null, title });
        lap(run.ok ? 'capture ready' : 'capture failed');
        if (run.ok) {
          const emuName = EMULATOR_NAMES[path.basename(emu, path.extname(emu)).toLowerCase()] || path.basename(emu, path.extname(emu));
          return { status: 200, json: { success: true, launched: true, pid: run.pid, file: romFile, emulator: emuName, usedCache, engine: { port: run.port, key: run.key, ready: run.ready } } };
        }
        engineError = run.error;
        console.error(`[engine] capturing ${path.basename(emu)}: ${run.error}; opening it on its own`);
      }
    }
    step(`Opening ${emulatorLabel(plat, emu)}`);
    const { pid, alive, stderr: spawnErr } = await spawnAndVerify(emu, args);
    const stderr = !alive && isRetroArch(emu) ? (retroArchLogErrors() || spawnErr) : spawnErr;
    if (!alive) {
      const plat = String(platform || '').toLowerCase();
      const hint = plat === 'ps2'
        ? 'Ensure a PS2 BIOS (.bin) is configured — in standalone PCSX2, add it via Settings > BIOS; with the RetroArch core, place it in retroarch/system/pcsx2/bios/.'
        : plat === 'ps3'
        ? 'RPCS3 needs its firmware installed once (Settings > Install Firmware).'
        : 'Check the emulator opens correctly on its own outside NexusEmu first.';
      return { status: 500, json: { success: false, error: `${emu.split(/[\\/]/).pop()} crashed on start: ${stderr || 'unknown error'}`, hint } };
    }
    const padsSeen = linuxControllers();
    const padWarning = padsSeen && padsSeen.pads.length && !padsSeen.readable ? LINUX_PAD_FIX : null;
    return { status: 200, json: { success: true, launched: true, pid, file: romFile, emulator: emu, usedCache, ...(engineError ? { engineError } : {}), ...(padWarning ? { padWarning } : {}) } };
  } catch (e) {
    return { status: 500, json: { success: false, error: `Launch failed: ${e && e.message ? e.message : e}` } };
  }
  }
}

// A game's executablePath is recorded on whichever machine scanned it (the
// host) — it's only ever launchable here, on the client, if this same path
// genuinely exists on this machine too (shared/synced install, or this
// client *is* the machine that was scanned). That's a real precondition, not
// a bug to work around: if the path isn't here, the honest answer is "this
// game isn't installed on this device," surfaced clearly instead of silently
// doing nothing (the previous behavior for any executablePath-only game,
// since getLocalLaunchUri() had no branch for it at all).
async function handleLaunchExe(body) {
  const executablePath = String((body && body.executablePath) || '').trim();
  if (!executablePath) return { status: 400, json: { success: false, error: 'executablePath required' } };
  if (!fs.existsSync(executablePath)) {
    return { status: 404, json: { success: false, error: `Not installed on this device: ${executablePath}` } };
  }
  try {
    const env = { ...process.env };
    if (process.platform === 'linux') {
      if (!env.DISPLAY && !env.WAYLAND_DISPLAY) env.DISPLAY = ':0';
      if (!env.XDG_RUNTIME_DIR) {
        const uid = process.getuid ? process.getuid() : 1000;
        env.XDG_RUNTIME_DIR = `/run/user/${uid}`;
      }
    }
    const child = spawn(executablePath, [], {
      detached: true, stdio: 'ignore', windowsHide: false,
      cwd: path.dirname(executablePath),
      env,
    });
    child.unref();
    return { status: 200, json: { success: true, launched: true, executablePath } };
  } catch (e) {
    return { status: 500, json: { success: false, error: `Launch failed: ${e && e.message ? e.message : e}` } };
  }
}

// ── HTTP plumbing ─────────────────────────────────────────────────────────────
//
// SECURITY: this server binds to 127.0.0.1 only, but a wildcard
// 'Access-Control-Allow-Origin: *' (what the old PowerShell launcher used)
// means ANY website open in ANY browser tab — not just NexusEmu — can script
// a fetch() to /launch or /cache-rom and have this process download
// attacker-controlled content to disk and spawn the local emulator with it,
// with zero user interaction. Folding this into the Electron app makes it run
// automatically for every desktop user instead of only those who opted into
// installing the old separate service, which raises the real-world exposure
// enough that the wildcard needs to go. Since a client can legitimately point
// at localhost, a LAN IP, or the tunnel domain, we can't use a fixed allowlist —
// instead we only ever echo back an Origin that matches localhost or the
// previously-established trusted host (the same file/precedent already used
// by the /config preferredHostUrl check below), and omit the CORS header
// entirely for anything else so the browser blocks the response/preflight.
function isTrustedOrigin(origin) {
  if (!origin) return true; // non-browser callers (no Origin header) — nothing to restrict
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)) return true;
  // Official SaveState domains
  if (/^https?:\/\/([a-z0-9-]+\.)*savestate\.co\.za(:\d+)?$/i.test(origin)) return true;
  // RFC1918 private LAN addresses
  if (/^https?:\/\/(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(origin)) return true;
  let trusted = '';
  try { trusted = fs.readFileSync(hostUrlFile, 'utf8').trim(); } catch { /* none recorded yet */ }
  if (trusted && origin.startsWith(trusted)) return true;
  if (!trusted) return true;
  return false;
}

function corsHeaders(origin) {
  if (!isTrustedOrigin(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    // Chrome and Edge ask before an https page may call 127.0.0.1 (Private
    // Network Access); without this answer the site can't see the launcher.
    'Access-Control-Allow-Private-Network': 'true',
    'Vary': 'Origin',
  };
}

function sendJson(res, obj, status = 200, origin) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...corsHeaders(origin),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 4 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      try { resolve(JSON.parse(data)); return; } catch { /* try form */ }
      try {
        const params = new URLSearchParams(data);
        const obj = {};
        for (const [k, v] of params) obj[k] = v;
        resolve(obj);
      } catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

function healthPayload() {
  const cfg = loadConfig();
  return {
    ok: true,
    port: PORT,
    version: 14,
    // v7: guided setup (/setup-consoles, /bios-check, /bios-add, /add-rom-folder).
    // v8: unpacks without bundled modules; copies RetroArch from the host.
    // v9: follows each game until it closes (/launch/status, /launch/stop), full screen, refuses half-downloaded games.
    // v10: Linux: emulators from Flathub, a games folder by typed path; reports its platform.
    // v11: SaveState Engine: RetroArch-system games play inside the SaveState page (/launch engine:true).
    // v12: the engine has its own cores, system files and saves (RetroArch not needed); saves sync with the host.
    // v13: standalone emulators (RPCS3, Ryujinx, Cemu, xemu, PCSX2, PPSSPP, Dolphin) show inside SaveState too (capture bridge).
    // v14: games kept as a folder (an extracted PS3 game) are fetched whole, or used in place on the host PC.
    engine: IS_WIN,
    platform: process.platform,
    features: ['setup-consoles', 'bios', 'rom-folder', 'host-setup'],
    native: true,
    embedded: 'electron',
    canPickFolder: true,
    // True once the user has explicitly chosen a folder via /pick-folder.
    // False means we're still using the silent LOCALAPPDATA default — the
    // one-time folder-choice prompt in the UI uses this to decide whether to
    // offer "Choose your folder" at all.
    folderCustomized: !!cfg.emulationRoot,
    clientRoot,
    romDirectory: resolveRomDirectory(cfg),
    emulationRoot: cfg.emulationRoot || null,
    emulatorRoot: emuRoot,
    retroarchFound: !!getEmulatorPath('nes'),
    dolphinFound: !!getEmulatorPath('gamecube'),
    pcsx2Found: !!getEmulatorPath('ps2'),
    autostart: true,
    autostartMethod: 'electron-app',
    protocolHandler: false,
  };
}

// ── This PC as a SaveState host, set up from inside the app ───────────────
// Become a Host > "Set up this PC as a host": the app asks for the folders
// (Windows' own folder dialogs), then this runs the same installer as the
// SaveState-Host.exe download (install-host.ps1, from savestate.co.za) with
// no window, no prompts and no admin rights, and reports each step to the
// page. Before, people read a page, downloaded a file and ran it.
// SAVESTATE_HOST_DIR: the installer's own test switch (a scratch install).
const HOST_DIR = process.env.SAVESTATE_HOST_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'SaveStateHost');
const HOST_SITE = 'https://savestate.co.za';
const HOST_STEPS = ['Node.js', 'SaveState', 'Streaming tools', 'Your folders', 'Starting SaveState'];
let hostJob = null;

function lanAddress() {
  const ifs = os.networkInterfaces();
  const all = [];
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      // Not the virtual adapters (WSL, Hyper-V, VPNs): phones can't reach those.
      if (/vEthernet|WSL|Hyper-V|VirtualBox|VMware|Tailscale|ZeroTier|Loopback/i.test(name)) continue;
      all.push(a.address);
    }
  }
  return all.find((a) => /^192\.168\./.test(a)) || all.find((a) => /^10\./.test(a)) || all[0] || null;
}

function publicHostJob(j) {
  if (!j) return null;
  return {
    state: j.state, step: j.step, steps: HOST_STEPS, stepText: j.stepText,
    lines: j.lines.slice(-12), url: j.url, lanUrl: j.lanUrl, error: j.error,
    startedAt: j.startedAt, endedAt: j.endedAt, firewallNote: j.firewallNote,
  };
}

async function hostStatus() {
  let cfg = {};
  try { cfg = JSON.parse((await fsp.readFile(path.join(HOST_DIR, 'data', 'host.json'), 'utf8')).replace(/^\uFEFF/, '')); } catch { /* not set up */ }
  const installed = fs.existsSync(path.join(HOST_DIR, 'app', 'host.mjs'));
  const port = Number(cfg.port) || 3000;
  const up = async (p) => fetch(`http://127.0.0.1:${p}/api/health`, { signal: AbortSignal.timeout(2500) }).then((r) => r.ok, () => false);
  const running = installed ? await up(port) : false;
  let version = null;
  try { version = JSON.parse(await fsp.readFile(path.join(HOST_DIR, 'app', 'package.json'), 'utf8')).version || null; } catch { /* none */ }
  // A SaveState started some other way (Docker, a developer copy) already
  // answering here: setting up a second one is offered, not pushed.
  let otherPort = null;
  if (!installed) for (const p of [3000, 3001, 3002]) { if (await up(p)) { otherPort = p; break; } }
  const lan = lanAddress();
  return {
    ok: true, supported: IS_WIN, installed, running, port, version,
    url: `http://localhost:${port}`, lanUrl: lan ? `http://${lan}:${port}` : null,
    otherHost: otherPort ? { port: otherPort, url: `http://localhost:${otherPort}` } : null,
    folders: { mediaDir: cfg.mediaDir || null, musicDir: cfg.musicDir || null, gamesDir: cfg.gamesDir || null },
    job: publicHostJob(hostJob),
  };
}

async function startHostSetup(body) {
  if (!IS_WIN) return { status: 400, json: { ok: false, error: 'Setting up a host from the app works on Windows. On Linux or a NAS, use the installer in Help & guides.' } };
  if (hostJob && hostJob.state === 'running') return { status: 200, json: { ok: true, job: publicHostJob(hostJob) } };
  const dirs = {};
  for (const k of ['mediaDir', 'musicDir', 'gamesDir']) {
    const v = body && typeof body[k] === 'string' ? body[k].trim() : '';
    if (!v) continue;
    if (!fs.existsSync(v)) return { status: 400, json: { ok: false, error: `That folder doesn't exist any more: ${v}` } };
    dirs[k] = v;
  }
  let script;
  try {
    const r = await fetch(`${HOST_SITE}/install-host.ps1`, { signal: AbortSignal.timeout(60_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    script = await r.text();
  } catch (e) {
    return { status: 502, json: { ok: false, error: `Couldn't download the host installer (${e && e.message ? e.message : e}). Check the internet connection and try again.` } };
  }
  if (!/SaveState Host for Windows/.test(script)) return { status: 502, json: { ok: false, error: "The download wasn't the SaveState host installer; nothing was changed." } };
  const file = path.join(os.tmpdir(), `savestate-host-setup-${Date.now()}.ps1`);
  await fsp.writeFile(file, script, 'utf8');
  const env = { ...process.env, SAVESTATE_UNATTENDED: '1', SAVESTATE_NO_BROWSER: '1' };
  delete env.SAVESTATE_MEDIA_DIR; delete env.SAVESTATE_MUSIC_DIR; delete env.SAVESTATE_GAMES_DIR;
  if (dirs.mediaDir) env.SAVESTATE_MEDIA_DIR = dirs.mediaDir;
  if (dirs.musicDir) env.SAVESTATE_MUSIC_DIR = dirs.musicDir;
  if (dirs.gamesDir) env.SAVESTATE_GAMES_DIR = dirs.gamesDir;
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const job = { state: 'running', step: 0, stepText: 'Getting ready', lines: [], url: null, lanUrl: null, error: null, startedAt: Date.now(), endedAt: null, sawRunning: false, errLines: [], firewallNote: false };
  hostJob = job;
  let child;
  try {
    child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file], { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    job.state = 'failed'; job.error = `Couldn't start the installer: ${e && e.message ? e.message : e}`; job.endedAt = Date.now();
    return { status: 500, json: { ok: false, error: job.error } };
  }
  const onLine = (raw, isErr) => {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) return;
    if (isErr) { if (!/^\s*(At |\+ |CategoryInfo|FullyQualifiedErrorId|~)/.test(line)) job.errLines.push(line.trim()); return; }
    const step = /^\[(\d)\/5\]\s+(.+)$/.exec(line.trim());
    if (step) { job.step = Number(step[1]); job.stepText = HOST_STEPS[job.step - 1] || step[2]; return; }
    if (/SaveState is running\./.test(line)) job.sawRunning = true;
    const here = /On this PC:\s+(http\S+)/.exec(line); if (here) job.url = here[1];
    const lan = /Phones and TVs:\s+(http\S+)/.exec(line); if (lan) job.lanUrl = lan[1];
    if (/firewall/i.test(line)) job.firewallNote = true;
    job.lines.push(line.trim());
    if (job.lines.length > 200) job.lines.splice(0, job.lines.length - 200);
  };
  const splitter = (isErr) => { let buf = ''; return (d) => { buf += d.toString('utf8'); let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i), isErr); buf = buf.slice(i + 1); } }; };
  child.stdout.on('data', splitter(false));
  child.stderr.on('data', splitter(true));
  child.on('close', (code) => {
    job.endedAt = Date.now();
    if (code === 0 && job.sawRunning) { job.state = 'done'; job.step = 5; job.stepText = 'Ready'; }
    else { job.state = 'failed'; job.error = job.errLines[0] || `The setup stopped before finishing (code ${code}).`; }
    launcherLog(`[host setup] ${job.state}${job.error ? `: ${job.error}` : ''} in ${Math.round((job.endedAt - job.startedAt) / 1000)} s`);
    fsp.unlink(file).catch(() => {});
  });
  return { status: 200, json: { ok: true, job: publicHostJob(job) } };
}

/**
 * Start the embedded launcher HTTP server.
 * @param {{ getMainWindow?: () => import('electron').BrowserWindow | null }} opts
 * @returns {import('http').Server | null}
 */
function startEmbeddedLauncher(opts = {}) {
  ensureDirSync(clientRoot);
  ensureDirSync(defaultRomDir);
  ensureDirSync(path.join(emuRoot, 'RetroArch'));
  ensureDirSync(path.join(clientRoot, 'Logs'));

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      const p = url.pathname.toLowerCase();
      const origin = req.headers.origin;
      // Bound per-request so every response below gets the same origin check
      // sendJson() enforces — see the security note above sendJson's definition.
      const send = (obj, status = 200) => sendJson(res, obj, status, origin);

      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders(origin));
        res.end();
        return;
      }

      if (req.method === 'GET' && (p === '/health' || p === '/wake' || p === '/')) {
        send(healthPayload());
        return;
      }

      // Withholding CORS headers only stops a foreign page READING the
      // answer. A "simple" cross-site POST (text/plain body, no preflight)
      // still ran, so any website could make this machine download a file
      // and open it in an emulator. Refuse before doing anything.
      if (origin && !isTrustedOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: false, error: 'This site is not allowed to control the NexusEmu launcher.' }));
        return;
      }

      // THIS machine's installed PC games — not the host's.
      //
      // /api/pc-games/library on the host enumerates the HOST's Steam
      // library, which is why PC Games and the Multiplayer "PC" option show
      // the host's 3 installed games instead of this PC's. Hosting a
      // splitscreen session for a game that lives HERE needs the client's
      // own list, and only code running on the client can produce it.
      // Pre-install cores for every platform up front, instead of only when
      // a game from that platform is first launched. On-demand install works
      // (handleLaunch calls ensureRetroArchCore), but it makes the very first
      // launch of each system stall on a download — and if the network hiccups
      // at that moment the launch fails outright. Running this once after
      // setup means every system is genuinely ready to play.
      if (req.method === 'POST' && p === '/ensure-cores') {
        try {
          const body = await readBody(req);
          const emu = getEmulatorPath('nes'); // any RetroArch-backed platform resolves to RetroArch
          if (!emu || !isRetroArch(emu)) {
            send({ ok: false, error: 'RetroArch is not installed yet — run setup first.' }, 400);
            return;
          }
          const requested = Array.isArray(body.platforms) && body.platforms.length
            ? body.platforms.map((x) => String(x).toLowerCase())
            : Object.keys(PLATFORM_CORES);
          // De-dupe by core id so aliases (megadrive/genesis, gb/gbc/gba…)
          // don't download the same core several times.
          const seenCore = new Set();
          const results = [];
          for (const platform of requested) {
            const coreId = PLATFORM_CORES[platform];
            if (!coreId || seenCore.has(coreId)) continue;
            seenCore.add(coreId);
            if (getCorePath(emu, platform)) {
              results.push({ platform, coreId, ok: true, installed: false, detail: 'Already present' });
              continue;
            }
            const r = await ensureRetroArchCore(emu, platform);
            if (r.ok) await ensureCoreSystemFiles(emu, coreId);
            results.push({ platform, coreId, ok: !!r.ok, installed: !!r.installed, detail: r.detail });
          }
          send({ ok: results.every((r) => r.ok), installed: results.filter((r) => r.installed).length, results });
        } catch (e) {
          send({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
        }
        return;
      }

      if (req.method === 'GET' && p === '/pc-games/local') {
        try {
          send({ ok: true, games: scanLocalPcGames() });
        } catch (e) {
          send({ ok: false, error: String(e && e.message ? e.message : e), games: [] }, 500);
        }
        return;
      }

      if (req.method === 'GET' && p === '/preflight') {
        const platform = url.searchParams.get('platform') || 'nes';
        const cfg = loadConfig();
        const emu = getEmulatorPath(platform);
        const coreRequired = !!(emu && isRetroArch(emu));
        const corePath = coreRequired ? getCorePath(emu, platform) : null;
        send({
          ok: true, platform, launcherRunning: true,
          emulatorFound: !!emu, emulatorPath: emu,
          coreRequired, coreFound: !!corePath, corePath,
          romDirectory: resolveRomDirectory(cfg),
          autostart: true,
        });
        return;
      }

      // GET /manual-setup-info — the last-resort fallback when auto-setup
      // (ROM download / clone-host-setup) fails: tells the UI exactly which
      // folders to drop files into so the existing /launch, /preflight, and
      // /clone-host-setup lookups pick them up on the next attempt — this
      // process never downloads anything for this endpoint, it only reports
      // paths and whether something is already sitting there.
      if (req.method === 'GET' && p === '/manual-setup-info') {
        const cfg = loadConfig();
        const platform = url.searchParams.get('platform') || '';
        const relativePath = url.searchParams.get('relativePath') || '';
        const gameId = url.searchParams.get('gameId') || '';
        const title = url.searchParams.get('title') || '';
        const safeName = sanitizeName(title);
        const dir = platformRomDir(cfg, platform);
        const mirroredRel = safeRelativeSubpath(relativePath);
        const mirroredFile = mirroredRel ? path.join(resolveRomDirectory(cfg), mirroredRel) : null;
        let mirroredValid = false;
        if (mirroredFile && fs.existsSync(mirroredFile)) {
          try { mirroredValid = fs.statSync(mirroredFile).size > 0; } catch { /* treat as invalid */ }
        }
        const existing = mirroredValid ? mirroredFile : findCachedRom(dir, gameId, safeName);
        send({
          ok: true,
          romTargetPath: mirroredFile,
          romFallbackFolder: dir,
          romFallbackNameHint: `${gameId || safeName}.<file extension, e.g. .zip, .sfc, .iso>`,
          romFound: !!existing,
          romFoundAt: existing || null,
          coresDir: cfg.emulationRoot ? path.join(cfg.emulationRoot, 'cores') : null,
          biosDir: cfg.emulationRoot ? path.join(cfg.emulationRoot, 'bios') : null,
          emulatorRoot: emuRoot,
        });
        return;
      }

      if (req.method === 'GET' && p === '/setup') {
        const cfg = loadConfig();
        // Used to always report the fixed clientRoot/Emulators default here
        // and omit emulationRoot entirely — any UI reading /setup instead of
        // /health showed stale info after a folder pick. Now sourced from the
        // same place /health already gets it right from.
        send({
          success: true,
          clientRoot,
          romDirectory: resolveRomDirectory(cfg),
          extraRomDirs: Array.isArray(cfg.extraRomDirs) ? cfg.extraRomDirs : [],
          emulationRoot: cfg.emulationRoot || null,
          folderCustomized: !!cfg.emulationRoot,
          emulatorRoot: cfg.emulationRoot ? path.join(cfg.emulationRoot, 'emulators') : emuRoot,
          emulators: {
            retroarch: getEmulatorPath('nes'),
            dolphin: getEmulatorPath('gamecube'),
            pcsx2: getEmulatorPath('ps2'),
            ppsspp: getEmulatorPath('psp'),
            cemu: getEmulatorPath('wiiu'),
            rpcs3: getEmulatorPath('ps3'),
          },
          emulatorPaths: cfg.emulators || {},
          autostart: { ok: true, method: 'electron-app' },
          protocolHandler: { ok: false },
        });
        return;
      }

      if (req.method === 'POST' && p === '/cache-rom') {
        const body = await readBody(req);
        if (!body.romUrl) { send({ success: false, error: 'romUrl required' }, 400); return; }
        const cfg = loadConfig();
        const dir = platformRomDir(cfg, body.platform);
        const mirroredRel = safeRelativeSubpath(body.relativePath);
        const mirroredFile = mirroredRel ? path.join(resolveRomDirectory(cfg), mirroredRel) : null;
        // Check romDirectory/extraRomDirs for an existing copy before ever
        // downloading — without this, "Get & Play" always fetched a fresh
        // copy from the host even when the exact ROM already sat on a
        // completely different drive (e.g. an existing GameCube collection).
        // Same zero-byte guard as findCachedRom below — a direct existsSync
        // here bypassed that guard entirely, so a truncated mirrored file
        // could still get treated as a valid cache hit forever.
        const mirroredValid = mirroredFile && fs.existsSync(mirroredFile) && (() => {
          try { return fs.statSync(mirroredFile).size > 0; } catch { return false; }
        })();
        const existing = mirroredValid
          ? mirroredFile
          : await findRomAnywhere(cfg, body.gameId, body.title, body.platform, body.relativePath);
        // A game kept as a folder (PS3): the whole folder, answered once it's
        // here like a single file (progress through /cache-rom/progress).
        const folderRoot = ps3FolderRoot(mirroredFile) || ps3FolderRoot(existing);
        if (folderRoot && !(ps3FolderRoot(existing) && folderComplete(ps3FolderRoot(existing)))) {
          const got = await ensureGameFolder(body.romUrl, folderRoot, body.title);
          if (got.ok) { send({ success: true, cached: true, alreadyExisted: true, file: got.eboot, romDirectory: path.dirname(got.eboot) }); return; }
          if (got.status !== 409) { send(got.json, got.status); return; }
          const key = body.gameId || folderRoot;
          const startedAt = Date.now();
          for (let st = folderFetches.get(folderRoot); st; st = folderFetches.get(folderRoot)) {
            if (st.error) { downloadProgress.delete(key); send({ success: false, error: `Download failed: ${st.error}` }, 500); return; }
            downloadProgress.set(key, { received: st.received, total: st.total, startedAt });
            await new Promise((r) => setTimeout(r, 1000));
          }
          downloadProgress.delete(key);
          send({ success: true, cached: true, alreadyExisted: false, file: ebootOf(folderRoot), romDirectory: folderRoot });
          return;
        }
        if (existing && await isEmptyPlaceholder(existing)) {
          send({ success: false, code: 'still_downloading', error: `${body.title || path.basename(existing)} hasn't finished downloading yet: its file is still empty. It plays once the download completes.` }, 409);
          return;
        }
        if (existing) {
          send({ success: true, cached: true, alreadyExisted: true, file: existing, romDirectory: path.dirname(existing) });
          return;
        }
        const dest = mirroredFile || path.join(dir, `${body.gameId || sanitizeName(body.title)}${romExtFromUrl(body.romUrl)}`);
        try {
          const savedPath = await downloadToFile(body.romUrl, dest, body.gameId || dest);
          // A file just landed under resolveRomDirectory(cfg) — invalidate so
          // a subsequent findRomAnywhere() (a different game entirely, or
          // this same one reached through a path the live mirroredFile/
          // flat-folder checks don't cover) sees it immediately rather than
          // waiting out ROM_INDEX_TTL_MS on a now-stale cached listing.
          invalidateRomIndexes();
          send({ success: true, cached: true, alreadyExisted: false, file: savedPath, romDirectory: path.dirname(savedPath) });
        } catch (e) {
          send({ success: false, error: `Download failed: ${e && e.message ? e.message : e}` }, 500);
        }
        return;
      }

      // Polled by the frontend WHILE the /cache-rom POST above is still in
      // flight (that request only answers once the whole file is saved) —
      // this is the only way to show real progress instead of a static
      // message for the several minutes a large PS2/PSP ISO can take.
      if (req.method === 'GET' && p === '/cache-rom/progress') {
        const gameId = url.searchParams.get('gameId') || '';
        const progress = gameId ? downloadProgress.get(gameId) : null;
        send({ ok: true, active: !!progress, received: progress?.received ?? 0, total: progress?.total ?? 0 });
        return;
      }

      // Same shape as /cache-rom above, for MusicHub's Collection tab "Download"
      // button — persists a track that's already in the host's own library to
      // this device for offline playback. Always fixed at <clientRoot>/Music/,
      // no separate config knob (unlike ROMs, there's no equivalent need for
      // extra search directories here — this only ever writes what the host
      // already indexed, never fetches anything from outside the host).
      if (req.method === 'POST' && p === '/cache-music') {
        const body = await readBody(req);
        if (!body.streamUrl) { send({ success: false, error: 'streamUrl required' }, 400); return; }
        const musicDir = path.join(clientRoot, 'Music');
        ensureDirSync(musicDir);
        const safeName = sanitizeName(body.title || 'track');
        // Prefer the real extension the caller already knows (from the
        // track's actual file path) over guessing from streamUrl — that URL
        // is always /api/music/stream?rel=<encoded path>, so its extension-
        // bearing part sits inside the query string, not the pathname
        // romExtFromUrl actually looks at. Guessing there always fell through
        // to romExtFromUrl's ROM-specific ".rom" fallback, saving every
        // cached track under a music player won't recognize by extension.
        const ext = /^\.[a-zA-Z0-9]{1,8}$/.test(body.ext || '') ? body.ext : (romExtFromUrl(body.streamUrl) || '.mp3');
        const dest = path.join(musicDir, `${body.trackId || safeName}${ext}`);
        let destValid = false;
        try { destValid = fs.statSync(dest).size > 0; } catch { /* not present */ }
        if (destValid) {
          send({ success: true, cached: true, alreadyExisted: true, file: dest });
          return;
        }
        try {
          await downloadToFile(body.streamUrl, dest);
          send({ success: true, cached: true, alreadyExisted: false, file: dest });
        } catch (e) {
          send({ success: false, error: `Download failed: ${e && e.message ? e.message : e}` }, 500);
        }
        return;
      }

      if (req.method === 'POST' && p === '/ensure-local') {
        const body = await readBody(req);
        const platform = String(body.platform || 'nes').toLowerCase();
        const steps = [];
        let emu = getEmulatorPath(platform);
        if (!emu && STANDALONE_ONLY_PLATFORMS.has(platform)) {
          // Auto-install only knows how to fetch RetroArch — for a platform
          // that specifically needs Dolphin/PCSX2/etc, "installing RetroArch"
          // was a no-op dressed up as progress: the step reported ok:true
          // ("RetroArch installed") right next to a launch that still
          // couldn't work, since RetroArch was never going to run this
          // platform anyway. Report the real, actionable gap instead.
          steps.push({
            name: 'Emulator',
            ok: false,
            detail: `No auto-install available for ${platform.toUpperCase()} — install it yourself, then either place it in ${emuRoot}/<EmulatorName>/ or set its path via Client Setup so this device can find it.`,
          });
        } else if (!emu) {
          const r = await ensureRetroArchInstalled();
          steps.push({ name: 'RetroArch', ok: !!r.ok, detail: String(r.detail || '') });
          if (r.ok) emu = r.path;
        } else {
          steps.push({ name: 'RetroArch', ok: true, detail: `Found: ${emu}` });
        }
        let coreOk = true;
        let corePath = null;
        if (emu && isRetroArch(emu)) {
          const r = await ensureRetroArchCore(emu, platform);
          coreOk = !!r.ok;
          corePath = r.path || null;
          steps.push({ name: 'Core', ok: !!r.ok, detail: String(r.detail || '') });
        } else {
          steps.push({ name: 'Core', ok: true, detail: 'Not required for this emulator' });
        }
        send({ ok: !!(emu && coreOk), platform, emulatorPath: emu || null, corePath, steps });
        return;
      }

      if (req.method === 'POST' && p === '/install-emulator') {
        const body = await readBody(req);
        const target = String(body.emulator || 'retroarch').toLowerCase();
        if (target === 'retroarch') {
          send(await ensureRetroArchInstalled());
        } else {
          send({ ok: false, detail: `Unknown emulator '${target}'. Supported: retroarch` });
        }
        return;
      }

      if (req.method === 'POST' && p === '/config') {
        const body = await readBody(req);
        const cfg = loadConfig();
        if (body.romDirectory) cfg.romDirectory = String(body.romDirectory);
        if (body.emulationRoot) cfg.emulationRoot = String(body.emulationRoot);
        // Full replace, not merge — the UI owns the complete list (add/remove
        // happen client-side) and sends it back whole each time, same as any
        // other array-of-strings settings field.
        if (Array.isArray(body.extraRomDirs)) {
          cfg.extraRomDirs = body.extraRomDirs.map((d) => String(d || '').trim()).filter(Boolean);
        }
        // A folder just got added/removed/changed (or a drive got plugged in
        // since the cache was built) — the next lookup must see it right
        // away, not wait out the rest of ROM_INDEX_TTL_MS serving whatever
        // was cached under the old configuration.
        if (body.romDirectory || Array.isArray(body.extraRomDirs)) {
          invalidateRomIndexes();
        }
        if (body.emulators && typeof body.emulators === 'object') {
          cfg.emulators = cfg.emulators || {};
          for (const k of ['retroarch', 'dolphin', 'pcsx2', 'ppsspp', 'cemu', 'rpcs3']) {
            if (body.emulators[k]) cfg.emulators[k] = String(body.emulators[k]);
          }
        }
        if (body.preferredHostUrl) {
          // Same origin policy as the PowerShell launcher: only loopback pages
          // or the already-trusted host may change the self-update source.
          const origin = String(req.headers.origin || '');
          let currentHost = '';
          try { currentHost = fs.readFileSync(hostUrlFile, 'utf8').trim(); } catch { /* none yet */ }
          const originOk = !origin
            || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
            || (currentHost && origin.startsWith(currentHost));
          if (originOk) {
            try { fs.writeFileSync(hostUrlFile, String(body.preferredHostUrl), 'utf8'); } catch { /* ignore */ }
          }
        }
        const saved = saveConfig(cfg);
        send({ ok: true, romDirectory: resolveRomDirectory(saved), extraRomDirs: saved.extraRomDirs || [] });
        return;
      }

      // Proactive "scan my drives" report — walks romDirectory and every
      // configured extraRomDirs entry and counts recognized ROM files, so a
      // "Scan Now" button in Client Setup can show "found 342 ROMs across 2
      // folders" instead of the UI only ever discovering existing files one
      // game at a time as each is individually launched.
      if (req.method === 'POST' && p === '/rom-scan') {
        const cfg = loadConfig();
        const roots = [resolveRomDirectory(cfg), ...(Array.isArray(cfg.extraRomDirs) ? cfg.extraRomDirs : [])]
          .filter((r) => r && String(r).trim());
        const perRoot = [];
        let totalFound = 0;
        let filesScanned = 0;
        for (const root of roots) {
          const exists = fs.existsSync(root);
          // "Scan Now" is a deliberate, user-initiated request for a current
          // answer — force a fresh walk rather than serving a cached index
          // that might be minutes stale, and this also warms the cache that
          // findRomAnywhere() reads from on the next launch attempt.
          const entries = exists ? await getRomIndexFresh(root, 60_000) : [];
          perRoot.push({ root, filesFound: entries.length, exists });
          totalFound += entries.length;
          filesScanned += entries.length;
        }
        send({ ok: true, totalFound, roots: perRoot, filesScanned });
        return;
      }

      // ── Guided game setup (web app: Games > Set up games) ──────────────
      // POST /setup-consoles { platforms, hostUrl, token }: sets up every
      // chosen console in one go (RetroArch and its cores, PCSX2, RPCS3,
      // Cemu, or the host's own copy of an emulator that has no public
      // download), one after the other, in the background.
      // GET /setup-consoles/progress: what is done so far.
      if (req.method === 'POST' && p === '/setup-consoles') {
        const body = await readBody(req);
        const platforms = (Array.isArray(body.platforms) ? body.platforms : []).map((x) => String(x).toLowerCase()).filter(Boolean);
        if (!platforms.length) { send({ ok: false, error: 'Choose at least one console.' }, 400); return; }
        if (setupJob && setupJob.running) { send({ ok: true, alreadyRunning: true, job: setupJob }); return; }
        setupJob = { running: true, startedAt: Date.now(), steps: platforms.map((platform) => ({ platform, status: 'waiting', detail: '' })) };
        runConsoleSetup(setupJob, platforms, String(body.hostUrl || '').replace(/\/+$/, ''), String(body.token || ''))
          .catch((e) => { setupJob.error = String(e && e.message ? e.message : e); })
          .finally(() => { setupJob.running = false; setupJob.finishedAt = Date.now(); });
        send({ ok: true, job: setupJob });
        return;
      }
      if (req.method === 'GET' && p === '/setup-consoles/progress') {
        send({ ok: true, job: setupJob });
        return;
      }

      // POST /bios-check { files: [{ name, system }] }: which of the system
      // files a console needs are already on this PC, and where.
      if (req.method === 'POST' && p === '/bios-check') {
        const body = await readBody(req);
        const files = Array.isArray(body.files) ? body.files.slice(0, 200) : [];
        send({ ok: true, files: files.map((f) => {
          const name = safeBiosName(f && f.name);
          if (!name) return { name: String((f && f.name) || ''), found: null };
          // PS3 firmware counts once RPCS3 has installed it (its dev_flash).
          if (String(f.system) === 'ps3') {
            const rp = getEmulatorPath('ps3');
            const flash = rp ? path.join(path.dirname(rp), 'dev_flash', 'vsh', 'module') : null;
            if (flash && fs.existsSync(flash)) return { name, system: f.system, found: 'installed in RPCS3' };
          }
          const hit = biosDirsFor(String((f && f.system) || '')).map((d) => path.join(d, name)).find((x) => existsCaseInsensitive(x));
          return { name, system: f.system, found: hit || null };
        }) });
        return;
      }

      // POST /bios-add?name=scph5501.bin&system=ps1 with the file as the
      // body: the person's own system file, put where that console looks.
      if (req.method === 'POST' && p === '/bios-add') {
        const name = safeBiosName(url.searchParams.get('name'));
        const system = String(url.searchParams.get('system') || '');
        if (!name) { send({ ok: false, error: 'That file name is not a system file this setup knows.' }, 400); return; }
        let buf;
        try { buf = await readRawBody(req, 96 * 1024 * 1024); } catch (e) { send({ ok: false, error: String(e && e.message ? e.message : e) }, 413); return; }
        if (!buf.length) { send({ ok: false, error: 'The file is empty.' }, 400); return; }
        const dirs = biosDirsFor(system, true);
        const written = [];
        for (const d of dirs) {
          try { ensureDirSync(d); fs.writeFileSync(path.join(d, name), buf); written.push(path.join(d, name)); } catch { /* next */ }
        }
        if (!written.length) { send({ ok: false, error: 'Could not save the file on this PC.' }, 500); return; }
        const md5 = require('crypto').createHash('md5').update(buf).digest('hex');
        // PS3 system software goes inside RPCS3: open its own installer for it.
        let opened = null;
        if (system === 'ps3' && /\.pup$/i.test(name)) {
          const rp = getEmulatorPath('ps3');
          if (rp && !isRetroArch(rp)) {
            try {
              const env = { ...process.env };
              if (process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY) env.DISPLAY = ':0';
              const c = spawn(rp, ['--installfw', written[0]], { detached: true, stdio: 'ignore', cwd: path.dirname(rp), env });
              c.unref();
              opened = 'rpcs3';
            } catch { /* manual */ }
          }
        }
        send({ ok: true, name, md5, written, opened });
        return;
      }

      // POST /add-rom-folder { path? }: the person's own games folder. With
      // no path, a Windows folder picker opens on this PC.
      if (req.method === 'POST' && p === '/add-rom-folder') {
        const body = await readBody(req).catch(() => ({}));
        let dir = String((body && body.path) || '').trim();
        if (!dir) {
          const picked = await pickFolderNative('Choose the folder with your games');
          if (!picked.ok) { send(picked, picked.canceled ? 200 : 400); return; }
          dir = picked.path;
        }
        if (!fs.existsSync(dir)) { send({ ok: false, error: `That folder doesn't exist: ${dir}` }, 400); return; }
        const cfg = loadConfig();
        cfg.extraRomDirs = Array.from(new Set([...(Array.isArray(cfg.extraRomDirs) ? cfg.extraRomDirs : []), dir]));
        saveConfig(cfg);
        invalidateRomIndexes();
        const found = (await getRomIndexFresh(dir, 30_000)).length;
        send({ ok: true, path: dir, filesFound: found, extraRomDirs: cfg.extraRomDirs });
        return;
      }

      // GET /launch/progress?gameId=: the step a Play is on, for the play panel.
      if (req.method === 'GET' && p === '/launch/progress') {
        send(launchProgress(String(url.searchParams.get('gameId') || url.searchParams.get('title') || '?')));
        return;
      }
      // GET /controllers: which controllers this computer sees (Linux: and
      // whether this account may read them).
      if (req.method === 'GET' && p === '/controllers') {
        const seen = linuxControllers();
        send({ ok: true, platform: process.platform, pads: seen ? seen.pads : null, readable: seen ? seen.readable : null,
          profiles: IS_WIN || IS_MAC ? null : padProfilesHere(LINUX_PAD_PROFILES), fix: seen && seen.pads.length && !seen.readable ? LINUX_PAD_FIX : null });
        return;
      }
      // GET /launch/status?pid=: is the game still running, or how did it end.
      if (req.method === 'GET' && p === '/launch/status') {
        const rec = runningGames.get(Number(url.searchParams.get('pid')) || 0);
        if (!rec) { send({ ok: true, known: false }); return; }
        send({ ok: true, known: true, running: rec.endedAt == null, emulator: rec.emulator, startedAt: rec.startedAt, endedAt: rec.endedAt,
          exitCode: rec.exitCode, quick: rec.endedAt != null && rec.endedAt - rec.startedAt < 20_000, stderr: rec.endedAt != null ? rec.stderr : '',
          problem: rec.endedAt == null && isRetroArch(rec.emulator) && Date.now() - rec.startedAt < 120_000 ? retroArchLoadProblem() || null : null });
        return;
      }
      // POST /launch/stop { pid }: close a game this launcher started.
      if (req.method === 'POST' && p === '/launch/stop') {
        const body = await readBody(req);
        const rec = runningGames.get(Number(body.pid) || 0);
        if (!rec || rec.endedAt != null) { send({ ok: true, stopped: false }); return; }
        // The whole tree first: once the parent is gone, Windows can no longer
        // find what it started (a game the engine opened in another emulator).
        if (IS_WIN) execFile('taskkill', ['/PID', String(rec.pid), '/T', '/F'], { windowsHide: true }, () => { try { process.kill(rec.pid); } catch { /* already gone */ } });
        else { try { process.kill(rec.pid); } catch { /* already gone */ } }
        send({ ok: true, stopped: true });
        return;
      }

      if (req.method === 'POST' && p === '/launch') {
        const body = await readBody(req);
        const result = await dedupeLaunch(body, () => handleLaunch(body, origin));
        send(result.json, result.status);
        return;
      }

      if (req.method === 'POST' && p === '/launch-exe') {
        const body = await readBody(req);
        const result = await handleLaunchExe(body);
        send(result.json, result.status);
        return;
      }

      // This PC as a host (Become a Host > Set up this PC as a host).
      if (req.method === 'GET' && p === '/host/status') {
        send(await hostStatus());
        return;
      }
      if (req.method === 'POST' && p === '/host/setup') {
        const r = await startHostSetup(await readBody(req).catch(() => ({})));
        send(r.json, r.status);
        return;
      }
      // Opens this PC's own host in the browser (only that address).
      if (req.method === 'POST' && p === '/host/open') {
        const st = await hostStatus();
        if (!st.installed && !st.otherHost) { send({ ok: false, error: 'SaveState Host isn’t set up on this PC yet.' }, 400); return; }
        const url = st.installed ? st.url : st.otherHost.url;
        try { spawn('explorer.exe', [url], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); } catch { /* the page shows the address */ }
        send({ ok: true, url });
        return;
      }

      if (req.method === 'POST' && p === '/pick-path') {
        // Electron-only: plain native file/folder dialog, no side effects (unlike
        // /pick-folder above, this never touches launcher-config.json or creates
        // subfolders). Used by the HOST setup wizard's individual path fields
        // (ROMs dir, BIOS dir, RetroArch executable) where each field is picked
        // independently and none of them should silently reconfigure the local
        // client launcher's own root folder.
        try {
          const body = await readBody(req);
          let dialog = null;
          try { ({ dialog } = require('electron')); } catch { /* Tauri build: no electron */ }
          if (!dialog) {
            const mode = body && body.mode === 'file' ? 'file' : 'folder';
            const picked = mode === 'file'
              ? await pickFileNative((body && body.title) || 'Select a file')
              : await pickFolderNative((body && body.title) || 'Select a folder');
            if (picked.ok && picked.path) {
              send({ ok: true, path: picked.path });
            } else if (picked.canceled) {
              send({ ok: false, canceled: true });
            } else {
              send({
                ok: false,
                unsupported: true,
                error: picked.error || 'Type the path directly, or use the app\'s folder picker.',
              }, 400);
            }
            return;
          }
          const win = typeof opts.getMainWindow === 'function' ? opts.getMainWindow() : null;
          const mode = body && body.mode === 'file' ? 'file' : 'folder';
          const dialogOpts = mode === 'folder'
            ? { title: (body && body.title) || 'Select a folder', buttonLabel: 'Select Folder', properties: ['openDirectory', 'createDirectory'] }
            : { title: (body && body.title) || 'Select a file', buttonLabel: 'Select File', properties: ['openFile'] };
          const result = win
            ? await dialog.showOpenDialog(win, dialogOpts)
            : await dialog.showOpenDialog(dialogOpts);
          if (result.canceled || !result.filePaths?.[0]) {
            send({ ok: false, canceled: true });
            return;
          }
          send({ ok: true, path: result.filePaths[0] });
        } catch (e) {
          send({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
        }
        return;
      }

      if (req.method === 'POST' && p === '/pick-folder') {
        // Chooses the ONE root folder where everything (ROMs, cores, bios,
        // saves, states) lives.
        //
        // Accepts an explicit { path } in the body FIRST. That is now the
        // primary route: this handler used to depend solely on Electron's
        // native dialog, and the app has since migrated fully to Tauri, so
        // require('electron') throws MODULE_NOT_FOUND and the picker answered
        // 500 on every install — leaving emulationRoot permanently unset and
        // auto-setup permanently blocked. The Tauri UI opens its own dialog
        // (tauri-plugin-dialog) and posts the chosen path here. The Electron
        // branch is kept only so an older packaged build keeps working.
        try {
          const body = await readBody(req).catch(() => ({}));
          const explicit = String(body?.path || '').trim();
          let root = '';

          if (explicit) {
            try {
              const st = fs.statSync(explicit);
              if (!st.isDirectory()) { send({ ok: false, error: `Not a directory: ${explicit}` }, 400); return; }
              root = explicit;
            } catch {
              // Allow choosing a folder that doesn't exist yet (the picker's
              // "create new folder" case) rather than rejecting it outright.
              try { fs.mkdirSync(explicit, { recursive: true }); root = explicit; }
              catch (e) { send({ ok: false, error: `Could not use folder: ${String(e && e.message ? e.message : e)}` }, 400); return; }
            }
          } else {
            let dialog = null;
            try { ({ dialog } = require('electron')); } catch { /* Tauri build: no electron */ }
            if (!dialog) {
              send({
                ok: false,
                error: 'No folder path supplied. Pick a folder in the app and send it as {"path":"..."} — this build has no native picker of its own.',
              }, 400);
              return;
            }
            const win = typeof opts.getMainWindow === 'function' ? opts.getMainWindow() : null;
            const dialogOpts = {
              title: 'Choose your NexusEmu emulation folder',
              buttonLabel: 'Use this folder',
              properties: ['openDirectory', 'createDirectory'],
            };
            const result = win
              ? await dialog.showOpenDialog(win, dialogOpts)
              : await dialog.showOpenDialog(dialogOpts);
            if (result.canceled || !result.filePaths?.[0]) {
              send({ ok: false, canceled: true });
              return;
            }
            root = result.filePaths[0];
          }
          const romDirectory = path.join(root, 'roms');
          for (const sub of ['roms', 'cores', 'bios', 'saves', 'states', 'screenshots']) {
            ensureDirSync(path.join(root, sub));
          }
          const cfg = loadConfig();
          cfg.romDirectory = romDirectory;
          cfg.emulationRoot = root;
          saveConfig(cfg);
          send({ ok: true, root, romDirectory, emulatorRoot: emuRoot, folderName: path.basename(root) });
        } catch (e) {
          send({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
        }
        return;
      }

      if (req.method === 'POST' && p === '/clone-host-setup') {
        try {
          const body = await readBody(req);
          const hostUrl = String(body.hostUrl || '').replace(/\/+$/, '');
          const token = String(body.token || '');
          if (!hostUrl) { send({ ok: false, error: 'hostUrl required' }, 400); return; }
          const result = await performCloneHostSetup(hostUrl, token);
          send(result, result.ok === false && result.error ? 400 : 200);
        } catch (e) {
          send({ ok: false, error: String(e && e.message ? e.message : e) }, 500);
        }
        return;
      }

      if (req.method === 'GET' && p === '/share/status') {
        const cfg = loadConfig();
        const lanIp = getLanAddress();
        const fileCount = cfg.shareEnabled && cfg.shareFolder ? listSharedFiles(cfg.shareFolder).length : 0;
        send({
          ok: true,
          enabled: !!cfg.shareEnabled,
          folder: cfg.shareFolder || '',
          fileCount,
          lanUrl: lanIp ? `http://${lanIp}:${SHARE_PORT}` : null,
        });
        return;
      }

      if (req.method === 'POST' && p === '/share/set') {
        const body = await readBody(req);
        const cfg = loadConfig();
        if (typeof body.folder === 'string' && body.folder.trim()) {
          try {
            if (!fs.statSync(body.folder).isDirectory()) throw new Error('Not a directory');
          } catch {
            send({ ok: false, error: 'That folder does not exist or is not accessible.' }, 400);
            return;
          }
          cfg.shareFolder = body.folder.trim();
        }
        if (typeof body.enabled === 'boolean') cfg.shareEnabled = body.enabled;
        const saved = saveConfig(cfg);
        // Fire immediately rather than waiting for the next 5-minute
        // heartbeat — turning sharing on should show up in everyone's
        // library right away, not after an arbitrary delay.
        void registerShareWithHost(saved);
        const fileCount = saved.shareEnabled && saved.shareFolder ? listSharedFiles(saved.shareFolder).length : 0;
        send({ ok: true, enabled: !!saved.shareEnabled, folder: saved.shareFolder || '', fileCount });
        return;
      }

      send({ success: false, error: 'Not found' }, 404);
    } catch (e) {
      try { sendJson(res, { success: false, error: String(e && e.message ? e.message : e) }, 500); } catch { /* socket gone */ }
    }
  });

  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      // Run on its own (the Windows runner), a second copy just leaves: the
      // first one is already serving, and an idle copy would linger forever.
      if (require.main === module) {
        console.log('[launcher] Port 17373 is already served by another launcher; exiting');
        process.exit(0);
      }
      console.log('[electron] Launcher port 17373 already in use (external launcher running) — embedded launcher idle');
    } else {
      console.error('[electron] Embedded launcher error:', err);
    }
  });

  server.listen(PORT, '127.0.0.1', () => {
    console.log(`[electron] Embedded client launcher listening on 127.0.0.1:${PORT}`);
  });

  // Always start the share server — its own handler already checks
  // cfg.shareEnabled per-request, so toggling sharing on/off from the UI
  // takes effect immediately without needing to restart this process.
  startShareServer();
  // Registers once at startup (covers "app was closed, folder changed, app
  // reopened") and then periodically, so the host notices this device going
  // offline (a stale registration) rather than showing files forever that
  // can no longer actually be streamed. 5 minutes matches the cadence
  // already used elsewhere in this file for similar refresh-in-background work.
  void registerShareWithHost(loadConfig());
  setInterval(() => { void registerShareWithHost(loadConfig()); }, 5 * 60_000).unref();

  return server;
}

// loadConfig/persistEmulatorPath are exported for the config-race regression
// test — the emulator-path wipe they guard against is only observable by
// interleaving two writes, which needs the real functions, not a re-creation
// of them.
module.exports = {
  startEmbeddedLauncher, LAUNCHER_PORT: PORT, SHARE_PORT, getClientRoot,
  loadConfig, persistEmulatorPath, ensureStandalonePcsx2Config,
};

if (require.main === module) {
  startEmbeddedLauncher();
}

