#!/usr/bin/env node
// Gaming library audit: real counts from the game database, the host's ROM
// index and the art cache, grouped with the library's own rules
// (web-src/app/gamelib.js). Read-only: it changes nothing.
//
//   node scripts/audit-gaming-library.mjs [--json out.json]
//
// Needs DATABASE_URL in .env (the host's) and runs on the host, where the
// ROM index (rom-index.json in the data folder) and the art cache are.
import { readFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { groupGames, parseRomName, canonPlatform } from "../web-src/app/gamelib.js";
import { SYSTEMS } from "../web-src/app/systems.js";
import { norm } from "../web-src/app/devices.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const env = Object.fromEntries(readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const { Client } = require("pg");
const db = new Client({ connectionString: env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
await db.connect();
const rows = (await db.query("SELECT id, title, platform, relative_path, box_art, playtime, last_played, created_at, description, genre, publisher, release_date, players FROM games")).rows;
const sessions = (await db.query("SELECT count(*)::int n FROM game_sessions")).rows[0].n;
await db.end();

const persist = env.NEXUS_PERSIST_DIR || path.join(process.env.APPDATA || path.join(os.homedir(), ".config"), "NexusEmuHost");
const idxFile = path.join(persist, "rom-index.json");
const present = new Map(existsSync(idxFile) ? JSON.parse(readFileSync(idxFile, "utf8")).names : []);
const artDir = [path.join(root, "data", "art"), path.join(persist, "data", "art")].find((d) => existsSync(d));
const artFiles = new Set(artDir ? readdirSync(artDir).map((f) => f.replace(/\.(png|jpe?g)$/i, "")) : []);
const misses = (() => { try { return Object.keys(JSON.parse(readFileSync(path.join(persist, "art-misses.json"), "utf8")).misses ?? JSON.parse(readFileSync(path.join(persist, "art-misses.json"), "utf8"))).length; } catch { return null; } })();

const base = (rel) => path.basename(String(rel ?? "").replace(/\\/g, "/")).toLowerCase();
const games = rows.map((r) => ({
  id: r.id, title: r.title, platform: r.platform, relativePath: r.relative_path, boxArt: r.box_art,
  playtime: r.playtime, lastPlayed: r.last_played, createdAt: r.created_at,
  artReal: artFiles.has(r.id), present: present.has(base(r.relative_path)),
  hasMeta: !!(r.description || (r.genre && r.genre.length) || r.publisher),
}));
const withFile = games.filter((g) => g.relativePath);
const available = withFile.filter((g) => g.present);

// Exact duplicates: two entries for the same file name on the same console.
const byFile = new Map();
for (const g of available) { const k = `${canonPlatform(g.platform)}|${base(g.relativePath)}`; byFile.set(k, (byFile.get(k) ?? 0) + 1); }
const exactDupes = [...byFile.values()].reduce((n, c) => n + (c - 1), 0);
const uniqueFiles = byFile.size;

const groups = groupGames(available);
const multiVersion = groups.filter((x) => x.versions.length > 1);
const multiDisc = groups.filter((x) => x.discs > 1);
const distinct = groups.filter((x) => x.kind.length);
const unknownPlatform = available.filter((g) => !g.platform || canonPlatform(g.platform) === "unknown");

// Where each console can be played (systems.js, the registry the app shows).
const sysById = Object.fromEntries(SYSTEMS.map((s) => [s.id, s]));
const perConsole = {};
for (const x of groups) {
  const p = x.plat || "unknown";
  const s = (perConsole[p] ??= { entries: 0, games: 0, versions: 0, multiDisc: 0, art: 0, noArt: 0 });
  s.games++;
  s.versions += x.versions.length;
  if (x.discs > 1) s.multiDisc++;
  if (x.art?.artReal) s.art++; else s.noArt++;
}
for (const g of available) { const p = canonPlatform(g.platform) || "unknown"; (perConsole[p] ??= { entries: 0, games: 0, versions: 0, multiDisc: 0, art: 0, noArt: 0 }).entries++; }

const report = {
  at: new Date().toISOString(),
  database: { entries: games.length, withFilePath: withFile.length, filePresentOnHost: available.length, fileMissing: withFile.length - available.length },
  duplicates: { exactSameFile: exactDupes, uniqueFiles, groupedGames: groups.length, gamesWithSeveralVersions: multiVersion.length, versionsFolded: available.length - exactDupes - groups.length, multiDiscGames: multiDisc.length, separateReleases: distinct.length },
  artwork: { gamesWithRealArt: groups.filter((x) => x.art?.artReal).length, gamesWithoutArt: groups.filter((x) => !x.art?.artReal).length, artFilesOnDisk: artFiles.size, rememberedMisses: misses },
  metadata: { entriesWithDescriptionGenreOrPublisher: games.filter((g) => g.hasMeta).length, entries: games.length },
  platform: { entriesWithUnknownConsole: unknownPlatform.length },
  launch: { recordedSessions: sessions, note: "No launch outcomes are recorded per game; launch status is per console (systems.js), not per game." },
  perConsole: Object.fromEntries(Object.entries(perConsole).sort((a, b) => b[1].games - a[1].games).map(([p, s]) => [p, { ...s, name: sysById[norm(p)]?.name ?? p,
    browser: sysById[norm(p)]?.runtime?.browser?.status ?? "none", windows: sysById[norm(p)]?.runtime?.windows?.status ?? "none", android: sysById[norm(p)]?.runtime?.android?.status ?? "none" }])),
  examples: {
    severalVersions: multiVersion.slice(0, 8).map((x) => ({ title: x.title, console: x.plat, versions: x.versions.map((v) => v.label) })),
    multiDisc: multiDisc.slice(0, 6).map((x) => ({ title: x.title, console: x.plat, discs: x.discs })),
    separateReleases: distinct.slice(0, 6).map((x) => ({ title: x.title, console: x.plat, kind: x.kind })),
  },
};
const out = process.argv.indexOf("--json");
if (out > 0) writeFileSync(process.argv[out + 1], JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
