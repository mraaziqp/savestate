#!/usr/bin/env node
// Builds server/data/game-metadata.json: what the LaunchBox Games Database
// says about the games in this library (genres, a short description, release
// year, developer, publisher, players, co-op, and its front-cover image), so
// the Gaming pages can group games by genre and explain games people have
// never heard of.
//
//   node scripts/build-game-metadata.mjs [path/to/Metadata.zip or folder with Metadata.xml]
//
// Runs on the host (it reads the library from the database in .env). Without
// a path it downloads gamesdb.launchbox-app.com/Metadata.zip, the same public
// database scripts/build-multiplayer-evidence.mjs uses.
//
// Matching is exact, never fuzzy: same console, same title once both are
// written the same way (case, punctuation, a leading "The", the tags in file
// names). LaunchBox's alternate names count. Arcade sets are looked up by set
// name through LaunchBox's MAME list. A game with no exact match gets
// nothing: no genre or description is ever guessed.
import { execFileSync } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import readline from "node:readline";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseRomName, normTitle, canonPlatform, metaKey } from "../web-src/app/gamelib.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "server", "data", "game-metadata.json");
const require = createRequire(import.meta.url);

// LaunchBox platform -> the library's console keys (gamelib canonPlatform).
const LB = {
  "Nintendo 64": ["n64"], "Super Nintendo Entertainment System": ["snes"], "Nintendo Entertainment System": ["nes"],
  "Sega Genesis": ["genesis"], "Sega Master System": ["mastersystem"], "Sega Game Gear": ["gamegear"], "Sega 32X": ["32x"],
  "Sega CD": ["segacd"], "Nintendo Game Boy": ["gb"], "Nintendo Game Boy Color": ["gbc"], "Nintendo Game Boy Advance": ["gba"],
  "Nintendo DS": ["nds"], "Nintendo 3DS": ["3ds"], "Nintendo GameCube": ["gamecube"], "Nintendo Wii": ["wii"], "Nintendo Wii U": ["wiiu"],
  "Nintendo Switch": ["switch"], "Sony Playstation": ["psx"], "Sony Playstation 2": ["ps2"], "Sony Playstation 3": ["ps3"], "Sony PSP": ["psp"],
  "Sega Dreamcast": ["dreamcast"], "Sega Saturn": ["saturn"], "SNK Neo Geo AES": ["neogeo", "mame"], "SNK Neo Geo MVS": ["neogeo", "mame"],
  "SNK Neo Geo CD": ["neogeocd"], "Arcade": ["mame", "neogeo"], "Atari 2600": ["atari2600"], "Atari 7800": ["atari7800"],
  "Atari Lynx": ["lynx"], "NEC TurboGrafx-16": ["pce"], "NEC TurboGrafx-CD": ["pcecd"], "SNK Neo Geo Pocket Color": ["ngpc"],
  "Microsoft Xbox": ["xbox"], "Microsoft Xbox 360": ["xbox360"], "Nintendo Virtual Boy": ["vb"], "Bandai WonderSwan Color": ["wswanc"],
};
const ARCADE = new Set(["mame", "neogeo"]);

// 1. The library: every game's console and title key.
const env = Object.fromEntries(readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const { Client } = require("pg");
const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const rows = (await db.query("SELECT title, platform, relative_path FROM games WHERE relative_path <> ''")).rows;
await db.end();
const wanted = new Map(); // "plat|norm" -> regions wanted (for the cover)
const wantedSets = new Map(); // arcade set name -> plat
for (const r of rows) {
  const plat = canonPlatform(r.platform);
  const g = { title: r.title, platform: r.platform, relativePath: r.relative_path };
  const p = parseRomName(r.relative_path, r.title);
  const k = metaKey(g);
  const regs = wanted.get(k) ?? new Set();
  for (const x of p.regions) regs.add(x);
  wanted.set(k, regs);
  if (ARCADE.has(plat)) wantedSets.set(path.basename(String(r.relative_path).replace(/\\/g, "/")).replace(/\.zip$/i, "").toLowerCase(), plat);
}
console.log(`library: ${rows.length} entries, ${wanted.size} titles to look up`);

// 2. LaunchBox's files.
const src = process.argv[2];
let dir;
if (src && existsSync(src) && statSync(src).isDirectory()) dir = src;
else {
  dir = path.join(os.tmpdir(), `savestate-meta-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  let zip = src;
  if (!zip) {
    zip = path.join(dir, "Metadata.zip");
    console.log("downloading the LaunchBox Games Database...");
    const res = await fetch("https://gamesdb.launchbox-app.com/Metadata.zip");
    if (!res.ok) throw new Error(`LaunchBox: HTTP ${res.status}`);
    writeFileSync(zip, Buffer.from(await res.arrayBuffer()));
  }
  execFileSync(process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar", ["-xf", zip, "-C", dir, "Metadata.xml", "Mame.xml"]);
}
const tag = (block, name) => { const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block); return m ? unxml(m[1]) : ""; };
const unxml = (t) => t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#xD;|&#xA;|\r/g, "");
async function* blocks(file, name) {
  const rl = readline.createInterface({ input: createReadStream(file, { encoding: "utf8" }), crlfDelay: Infinity });
  let cur = null;
  for await (const line of rl) {
    if (cur === null) { if (line.trim() === `<${name}>`) cur = []; continue; }
    if (line.trim() === `</${name}>`) { yield cur.join("\n"); cur = null; continue; }
    cur.push(line);
  }
}
// Arcade set -> its name in LaunchBox.
const setName = new Map();
for await (const b of blocks(path.join(dir, "Mame.xml"), "MameFile")) {
  const f = tag(b, "FileName").toLowerCase();
  if (wantedSets.has(f)) setName.set(f, tag(b, "Name"));
}
for (const [set, name] of setName) {
  const plat = wantedSets.get(set);
  const k = `${plat}|${normTitle(name.replace(/\s*\([^)]*\)\s*/g, " "))}`;
  if (!wanted.has(k)) wanted.set(k, new Set());
}

// A short description: whole sentences, at most ~480 characters.
function short(t) {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  if (s.length <= 480) return s;
  const cut = s.slice(0, 480);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 160 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…";
}

const games = new Map(); // LaunchBox id -> record
const keysOf = new Map(); // LaunchBox id -> keys it answers
const claim = (k, id) => { if (!wanted.has(k)) return; const list = keysOf.get(id) ?? []; if (!list.includes(k)) list.push(k); keysOf.set(id, list); };
let seen = 0;
for await (const b of blocks(path.join(dir, "Metadata.xml"), "Game")) {
  seen++;
  const plats = LB[tag(b, "Platform")];
  if (!plats) continue;
  const id = tag(b, "DatabaseID");
  const name = tag(b, "Name");
  const n = normTitle(name);
  let hit = false;
  for (const p of plats) if (wanted.has(`${p}|${n}`)) { claim(`${p}|${n}`, id); hit = true; }
  if (!hit) continue;
  const year = (tag(b, "ReleaseYear") || tag(b, "ReleaseDate")).slice(0, 4);
  const genres = tag(b, "Genres").split(";").map((g) => g.trim()).filter(Boolean);
  const max = Number(tag(b, "MaxPlayers")) || 0;
  const coop = tag(b, "Cooperative");
  games.set(id, {
    n: name, y: /^\d{4}$/.test(year) ? Number(year) : undefined, g: genres.length ? genres : undefined,
    dev: tag(b, "Developer") || undefined, pub: tag(b, "Publisher") || undefined,
    d: short(tag(b, "Overview")) || undefined, mp: max || undefined, co: coop === "true" ? 1 : coop === "false" ? 0 : undefined,
    plats,
  });
}
// Alternate names answer too ("Pocket Monsters Aka" for "Pokemon Red").
const altFor = new Map();
for await (const b of blocks(path.join(dir, "Metadata.xml"), "GameAlternateName")) {
  const id = tag(b, "DatabaseID");
  const n = normTitle(tag(b, "AlternateName"));
  if (!n) continue;
  const list = altFor.get(id) ?? [];
  list.push(n);
  altFor.set(id, list);
}
// Alternate names can only point at games already read; read the platform of the rest lazily.
const pending = new Map(); // id -> alt keys wanted
for (const [id, names] of altFor) {
  for (const n of names) for (const plats of Object.values(LB)) for (const p of plats) if (wanted.has(`${p}|${n}`)) { const l = pending.get(id) ?? []; l.push(n); pending.set(id, l); }
}
if (pending.size) {
  for await (const b of blocks(path.join(dir, "Metadata.xml"), "Game")) {
    const id = tag(b, "DatabaseID");
    if (!pending.has(id)) continue;
    const plats = LB[tag(b, "Platform")];
    if (!plats) continue;
    for (const n of pending.get(id)) for (const p of plats) claim(`${p}|${n}`, id);
    if (!games.has(id) && keysOf.has(id)) {
      const year = (tag(b, "ReleaseYear") || tag(b, "ReleaseDate")).slice(0, 4);
      const genres = tag(b, "Genres").split(";").map((g) => g.trim()).filter(Boolean);
      const coop = tag(b, "Cooperative");
      games.set(id, { n: tag(b, "Name"), y: /^\d{4}$/.test(year) ? Number(year) : undefined, g: genres.length ? genres : undefined,
        dev: tag(b, "Developer") || undefined, pub: tag(b, "Publisher") || undefined, d: short(tag(b, "Overview")) || undefined,
        mp: Number(tag(b, "MaxPlayers")) || undefined, co: coop === "true" ? 1 : coop === "false" ? 0 : undefined, plats });
    }
  }
}
// Front covers, the region the library has first.
const REG = { "North America": "USA", "United States": "USA", Canada: "USA", World: "World", Europe: "Europe", "United Kingdom": "Europe", Japan: "Japan" };
const covers = new Map(); // id -> [{file, region}]
for await (const b of blocks(path.join(dir, "Metadata.xml"), "GameImage")) {
  const id = tag(b, "DatabaseID");
  if (!keysOf.has(id) || tag(b, "Type") !== "Box - Front") continue;
  const l = covers.get(id) ?? [];
  l.push({ file: tag(b, "FileName"), region: REG[tag(b, "Region")] ?? tag(b, "Region") ?? "" });
  covers.set(id, l);
}

// 3. One record per library title. Two LaunchBox games for one key (same
//    name on two platforms we fold together, e.g. Neo Geo AES and MVS): the
//    one on the library's own console first, then the one with more said.
const result = {};
let matched = 0;
for (const [id, keys] of keysOf) {
  const rec = games.get(id);
  if (!rec) continue;
  for (const k of keys) {
    const [plat] = k.split("|");
    const rank = (r) => (r.plats[0] === plat ? 10 : 0) + (r.d ? 3 : 0) + (r.g ? 2 : 0) + (r.y ? 1 : 0);
    const prev = result[k] && games.get(result[k].id);
    if (prev && rank(prev) >= rank(rec)) continue;
    const want = [...(wanted.get(k) ?? [])];
    const cov = (covers.get(id) ?? []).sort((a, b) => score(b) - score(a))[0];
    function score(c) { return (want.includes(c.region) ? 10 : 0) + (c.region === "USA" ? 3 : c.region === "World" ? 2 : c.region === "Europe" ? 1 : 0); }
    const { plats, ...keep } = rec;
    result[k] = { id: Number(id), ...keep, box: cov?.file };
  }
}
matched = Object.keys(result).length;
const meta = {
  builtAt: new Date().toISOString(),
  source: { name: "LaunchBox Games Database", url: "https://gamesdb.launchbox-app.com/", images: "https://images.launchbox-app.com/" },
  note: "Exact title matches on the same console only; see scripts/build-game-metadata.mjs.",
  games: result,
};
writeFileSync(out, JSON.stringify(meta));
const size = (statSync(out).size / 1024 / 1024).toFixed(2);
console.log(`LaunchBox games read: ${seen}; library titles matched: ${matched} of ${wanted.size}; wrote ${out} (${size} MB)`);
