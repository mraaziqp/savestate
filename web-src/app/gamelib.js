// One game, many files: the library groups the copies of a game (regions,
// revisions, discs, the same file twice) into one entry, and keeps different
// releases apart (hacks, betas, demos, translations, other editions).
//
// Plain functions with no browser or server dependencies: the app's library
// (GameLibrary.jsx, GamesHub.jsx), the audit script
// (scripts/audit-gaming-library.mjs) and the tests
// (scripts/test-gamelib.mjs) share them.
//
// Everything is read from the file name the game was found under (No-Intro,
// Redump, TOSEC and GoodTools names carry region, revision and disc tags),
// falling back to the stored title. Nothing is guessed from similar titles:
// two files group only when their names, stripped of those tags, are the same
// on the same console.

// ── Consoles under the names the library uses ────────────────────────────
const PLATFORM_ALIASES = {
  ps1: "psx", playstation: "psx", psone: "psx", megadrive: "genesis", "mega drive": "genesis", md: "genesis",
  sms: "mastersystem", gg: "gamegear", famicom: "nes", sfc: "snes", gc: "gamecube", ngc: "gamecube",
  arcade: "mame", fbneo: "mame", tg16: "pce", turbografx: "pce", pcengine: "pce", ds: "nds",
};
export const canonPlatform = (p) => { const k = String(p ?? "").toLowerCase().trim(); return PLATFORM_ALIASES[k] ?? k; };
const ARCADE = new Set(["mame", "neogeo", "cps1", "cps2", "cps3"]);
// The console a file is really for, where one shelf holds two (Game Gear
// games on the Master System shelf, Game Boy Color on the Game Boy one):
// used to look the game up, never to move it.
const BY_EXT = { gg: "gamegear", gbc: "gbc", "32x": "32x", sg: "sg1000", pce: "pce", sgx: "pce", ngc: "ngpc", ngp: "ngpc" };
export function metaPlatform(g) {
  const ext = String(g?.relativePath ?? "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  return BY_EXT[ext] ?? canonPlatform(g?.platform);
}
/** The key the metadata file (server/data/game-metadata.json) is looked up by. */
export const metaKey = (g) => `${metaPlatform(g)}|${normTitle(displayTitle(g))}`;

// ── Tags ─────────────────────────────────────────────────────────────────
const REGION_WORDS = {
  usa: "USA", us: "USA", u: "USA", america: "USA", "north america": "USA", canada: "Canada",
  europe: "Europe", eu: "Europe", e: "Europe", uk: "UK", "united kingdom": "UK", germany: "Germany", g: "Germany",
  france: "France", f: "France", spain: "Spain", s: "Spain", italy: "Italy", i: "Italy", netherlands: "Netherlands",
  sweden: "Sweden", australia: "Australia", a: "Australia", brazil: "Brazil", b: "Brazil", korea: "Korea", k: "Korea",
  japan: "Japan", j: "Japan", jp: "Japan", asia: "Asia", china: "China", c: "China", taiwan: "Taiwan",
  "hong kong": "Hong Kong", world: "World", w: "World", "usa, europe": "USA",
  scandinavia: "Scandinavia", russia: "Russia", portugal: "Portugal", denmark: "Denmark", finland: "Finland", norway: "Norway",
  poland: "Poland", greece: "Greece", "latin america": "Latin America",
};
const LANG = /^(?:[A-Z][a-z](?:-[A-Z][a-z])?)(?:[,+](?:[A-Z][a-z](?:-[A-Z][a-z])?))*$/; // En,Fr,De / En+Ja
// Tags that make a file a different release from the game itself: listed as
// its own entry, never hidden inside another game's versions.
const DISTINCT = [
  [/^(?:beta|proto(?:type)?|alpha|pre-?release)(?:\s*\d+)?$/i, "Prototype"],
  [/\b(?:demo|sample|kiosk|trial|taikenban|preview|tentou)\b/i, "Demo"],
  [/\b\d+\s*in\s*1\b|\bcompilation\b|\bmulti-?cart\b/i, "Compilation"],
  [/^(?:hack(?:ed)?|translat\w*|t[+-]\w+|fan translation)$/i, "Modified"],
  [/^(?:pirate|bootleg)$/i, "Pirate"],
  [/^(?:bios|enhancement chip)$/i, "System"],
];
const IGNORE = /^(?:!|a\d*|b\d*|o\d*|f\d*|!p|unl|aftermarket|homebrew|sgb enhanced|gb compatible|cgb|rumble version|np|virtual console|switch online|limited run games|retro-bit|piko interactive|steam|evercade|collection of mana|sega ages|sega channel|ntsc|pal|ntsc-u|ntsc-j|pal-e|mp|-|\.)$/i;

function words(inner) { return inner.split(/\s*,\s*/).map((w) => w.trim()).filter(Boolean); }

/**
 * What a file name says about the game in it.
 *   "Final Fantasy VII (USA) (Disc 2).chd" ->
 *   { base: "Final Fantasy VII", regions: ["USA"], disc: 2, ... }
 */
// Grouping and sorting ask about the same file many times: remember answers.
const parsed = new Map();
export function parseRomName(relativePath, storedTitle = "") {
  const k = `${relativePath ?? ""}\0${storedTitle ?? ""}`;
  let r = parsed.get(k);
  if (!r) { if (parsed.size > 60000) parsed.clear(); r = parseRomNameUncached(relativePath, storedTitle); parsed.set(k, r); }
  return r;
}
function parseRomNameUncached(relativePath, storedTitle = "") {
  const file = String(relativePath ?? "").replace(/\\/g, "/").split("/").pop() ?? "";
  const stem = file.replace(/\.[a-z0-9]{1,5}$/i, "");
  const hasTags = /[([]/.test(stem);
  // A bare set name ("2020bb") or a name without tags says less than the stored title.
  const source = hasTags ? stem : (storedTitle && storedTitle.length > stem.length / 2 ? storedTitle : stem) || storedTitle;
  const out = { base: "", regions: [], languages: [], revision: "", version: "", disc: 0, discTotal: 0, distinct: [], extra: [] };
  const tags = [];
  const base = String(source).replace(/\(([^)]*)\)|\[([^\]]*)\]/g, (_, a, b) => { tags.push(a !== undefined ? ["(", a] : ["[", b ?? ""]); return " "; });
  for (const [kind, raw] of tags) {
    const t = raw.trim();
    if (!t) continue;
    // Square brackets are dump flags: [!] good, [a1] alternate, [b1] bad,
    // [o1] overdump, [h1] hack, [t1] trainer, [T+Eng] translation.
    if (kind === "[") {
      if (/^(?:h\d*\w?|t\d+|t[+-]\w+|hack)$/i.test(t)) out.distinct.push("Modified");
      else if (/^p\d*$/i.test(t)) out.distinct.push("Pirate");
      continue;
    }
    let m;
    if ((m = /^(?:disc|disk|cd|dvd|side)\s*([0-9]+|[a-d])(?:\s*of\s*([0-9]+))?$/i.exec(t))) {
      out.disc = /^\d+$/.test(m[1]) ? Number(m[1]) : m[1].toLowerCase().charCodeAt(0) - 96;
      if (m[2]) out.discTotal = Number(m[2]);
      continue;
    }
    if ((m = /^rev\s*([0-9a-z.]+)$/i.exec(t))) { out.revision = m[1].toUpperCase(); continue; }
    if ((m = /^v\s?([0-9][0-9a-z.]*)$/i.exec(t))) { out.version = m[1]; continue; }
    if (LANG.test(t)) { out.languages = t.split(/[,+]/); continue; }
    const distinct = DISTINCT.find(([re]) => re.test(t));
    if (distinct) { out.distinct.push(distinct[1]); continue; }
    const regs = words(t).map((w) => REGION_WORDS[w.toLowerCase()]).filter(Boolean);
    if (regs.length && regs.length === words(t).length) { for (const r of regs) if (!out.regions.includes(r)) out.regions.push(r); continue; }
    if (IGNORE.test(t) || /^\d{4}(?:-\d\d){0,2}$/.test(t)) continue;
    out.extra.push(t);
  }
  let b = base.replace(/_/g, " ").replace(/\s+/g, " ").trim();
  // GoodTools packs left their codes in the stored titles ("Tetrisphere U !").
  if (!hasTags) b = stripTrailingCodes(b);
  // "Next Tetris, The - On-Line Edition" -> "The Next Tetris - On-Line Edition"
  b = b.replace(/^(.+?), (The|A|An|Le|La|Les|Die|Der|Das|El|Il)( - .*| ~.*|: .*)?$/, (_, t, art, rest = "") => `${art} ${t}${rest}`);
  // "Disc 1" written outside brackets ("Shenmue Disc 1").
  const dm = /\s+(?:disc|disk|cd)\s*([0-9])(?:\s*of\s*([0-9]))?$/i.exec(b);
  if (dm && !out.disc) { out.disc = Number(dm[1]); if (dm[2]) out.discTotal = Number(dm[2]); b = b.slice(0, dm.index).trim(); }
  out.base = b || String(storedTitle || stem).trim();
  return out;
}

export function stripTrailingCodes(t) {
  let s = String(t ?? "").trim();
  for (let i = 0; i < 6; i++) {
    const next = s.replace(/\s+(?:[UEJWBFGSK]{1,3}|!|V\d+(?:\.\d+)?|M\d|PRG\d|PAL|NTSC|_)$/i, "").trim();
    if (next === s || !next) break;
    s = next;
  }
  return s;
}

/** Comparable form of a title: lower case, no punctuation or leading article. */
export function normTitle(t) {
  return String(t ?? "").toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/^(?:the|a|an) /, "")
    .replace(/\s+/g, " ").trim();
}

/** The name to show: the file's title without its tags, tidied. */
export function displayTitle(g) {
  const p = parseRomName(g?.relativePath, g?.title);
  // Arcade sets are named by the set ("2020bb"); the stored title is the game's.
  if (ARCADE.has(canonPlatform(g?.platform)) && !/[([]/.test(String(g?.relativePath ?? ""))) return String(g?.title || p.base);
  return p.base;
}

// ── Grouping ─────────────────────────────────────────────────────────────
const REGION_ORDER = ["World", "USA", "Europe", "UK", "Australia", "Canada", "Japan"];
const regionRank = (regs) => { let best = 99; for (const r of regs) { const i = REGION_ORDER.indexOf(r); best = Math.min(best, i < 0 ? 50 : i); } return regs.length ? best : 60; };
// A saved cover is stored as "/api/art/<id>"; the audit says whether its file exists (artReal),
// the app only gets a boxArt once the file was saved.
export const hasArt = (g) => /^\/api\/art\//.test(String(g?.boxArt ?? "")) ? g?.artReal !== false : !!String(g?.boxArt ?? "").trim();

/** The key two copies of one game share: console + title + what kind of release. */
export function groupKey(g) {
  const p = parseRomName(g?.relativePath, g?.title);
  const plat = canonPlatform(g?.platform);
  const title = ARCADE.has(plat) && !/[([]/.test(String(g?.relativePath ?? "")) ? String(g?.title || p.base) : p.base;
  const kind = [...new Set(p.distinct)].sort().join("+");
  return `${plat}|${normTitle(title)}${kind ? `|${kind}` : ""}`;
}

/** How a version is told apart from its siblings: "USA, Rev 1", "Japan", "Europe (En,Fr,De)". */
export function versionLabel(g) {
  const p = parseRomName(g?.relativePath, g?.title);
  const bits = [];
  if (p.regions.length) bits.push(p.regions.join(", "));
  if (p.revision) bits.push(`Rev ${p.revision}`);
  if (p.version) bits.push(`v${p.version}`);
  if (p.languages.length > 1) bits.push(p.languages.join(", "));
  for (const x of p.extra) bits.push(x);
  return bits.join(" · ") || "Other copy";
}

/**
 * Groups a library into games. Each game:
 *   { key, title, platform, primary, versions: [{ label, games: [disc 1, disc 2...], primary }], discs, variants }
 * `primary` is the file Play starts: the preferred region, then the latest
 * revision, then one with real art, then the most played.
 */
export function groupGames(games, { prefer = REGION_ORDER } = {}) {
  const rank = (regs) => { let best = 99; for (const r of regs) { const i = prefer.indexOf(r); best = Math.min(best, i < 0 ? 50 : i); } return regs.length ? best : 60; };
  const byKey = new Map();
  for (const g of games ?? []) {
    const key = groupKey(g);
    let e = byKey.get(key);
    if (!e) byKey.set(key, (e = []));
    e.push(g);
  }
  const out = [];
  for (const [key, list] of byKey) {
    // Versions: same tags apart from the disc number.
    const vmap = new Map();
    for (const g of list) {
      const p = parseRomName(g.relativePath, g.title);
      const vk = [p.regions.join(","), p.revision, p.version, p.languages.join(","), p.extra.join(",")].join("|");
      let v = vmap.get(vk);
      if (!v) vmap.set(vk, (v = { key: vk, label: versionLabel(g), regions: p.regions, revision: p.revision, version: p.version, games: [] }));
      // The same disc twice (two copies of a file): keep the better one.
      const same = v.games.findIndex((x) => parseRomName(x.relativePath, x.title).disc === p.disc);
      if (same >= 0) { if (score(g) > score(v.games[same])) v.games[same] = g; }
      else v.games.push(g);
    }
    const versions = [...vmap.values()].map((v) => {
      v.games.sort((a, b) => parseRomName(a.relativePath, a.title).disc - parseRomName(b.relativePath, b.title).disc);
      v.primary = v.games[0];
      v.discs = v.games.filter((x) => parseRomName(x.relativePath, x.title).disc > 0).length;
      return v;
    });
    versions.sort((a, b) => rank(a.regions) - rank(b.regions) || revNum(b) - revNum(a) || score(b.primary) - score(a.primary));
    const primaryVersion = versions[0];
    const p0 = parseRomName(primaryVersion.primary.relativePath, primaryVersion.primary.title);
    const plat = canonPlatform(primaryVersion.primary.platform);
    const title = ARCADE.has(plat) && !/[([]/.test(String(primaryVersion.primary.relativePath ?? "")) ? String(primaryVersion.primary.title || p0.base) : p0.base;
    // Art, play time and last played belong to the game, whichever file they were recorded on.
    const all = list;
    const art = all.find((g) => hasArt(g)) ?? primaryVersion.primary;
    out.push({
      key, title, platform: primaryVersion.primary.platform, plat,
      kind: [...new Set(p0.distinct)],
      primary: primaryVersion.primary, art,
      versions, discs: primaryVersion.discs,
      ids: all.map((g) => g.id),
      playtime: all.reduce((n, g) => n + (Number(g.playtime) || 0), 0),
      lastPlayed: all.reduce((t, g) => Math.max(t, played(g)), 0),
      addedAt: all.reduce((t, g) => Math.max(t, Date.parse(g.createdAt ?? g.created_at ?? "") || 0), 0),
    });
  }
  return out;
}
const revNum = (v) => { const r = String(v.revision || v.version || "0").replace(/[^0-9.]/g, ""); return Number.parseFloat(r) || (/^[A-Z]$/.test(v.revision) ? v.revision.charCodeAt(0) - 64 : 0); };
export const played = (g) => { const t = Date.parse(g?.lastPlayed ?? g?.last_played ?? ""); return Number.isFinite(t) && t > 86400_000 * 366 ? t : 0; };
function score(g) {
  let s = 0;
  if (hasArt(g)) s += 30;
  s += Math.min(20, (Number(g?.playtime) || 0) / 30);
  if (played(g)) s += 5;
  return s;
}
