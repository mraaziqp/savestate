// Shared data for the Gaming screens: the game facts index (LaunchBox, built by
// scripts/build-game-metadata.mjs and served by /api/games/meta), favourites,
// how well a console plays on this device (systems.js registry), grouping of
// versions (gamelib.js) and a forgiving search. Pure data, no UI.
import { useEffect, useMemo, useState } from "react";
import { api } from "./lib.jsx";
import { SYSTEMS, systemById } from "./systems.js";
import { norm, here } from "./devices.js";
import { groupGames, metaKey, normTitle, hasArt, played } from "./gamelib.js";

export { groupGames, metaKey, hasArt, played };

const NAMES = Object.fromEntries(SYSTEMS.map((s) => [s.id, s.name]));
export const sysName = (p) => NAMES[norm(p)] ?? String(p ?? "").toUpperCase();
export const coverOf = (g) => { const raw = g?.boxArt || (g?.id ? `/api/art/${encodeURIComponent(g.id)}` : ""); return raw ? (window.nxThumb ? window.nxThumb(raw) : raw) : ""; };

// ---- facts index: { key: [year, genres[], maxPlayers, coop 1/0/-1, publisher] }
let metaP = null;
let metaNow = null;
export function loadMeta() {
  if (!metaP) metaP = api("/api/games/meta").then((r) => (metaNow = r?.games ?? {}), () => { metaP = null; return (metaNow = {}); });
  return metaP;
}
export function useMeta() {
  const [m, setM] = useState(metaNow);
  useEffect(() => { let live = true; if (!m) loadMeta().then((x) => live && setM(x)); return () => { live = false; }; }, []);
  return m;
}
/** The facts for a game from the index: { year, genres, players, coop, publisher } or null. */
export function factsOf(meta, g) {
  const r = meta?.[metaKey(g)];
  return r ? { year: r[0] || null, genres: r[1] ?? [], players: r[2] || null, coop: r[3], publisher: r[4] || "" } : null;
}

/**
 * The game with its details filled in from the facts file, for the details
 * window (it reads g.metadata). Stored details win; nothing is made up: a
 * game without a match keeps what it had. Waits at most 1.5 s.
 */
export async function withFacts(g) {
  if (!g || g.metadata?.description) return g;
  try {
    const timeout = new Promise((r) => setTimeout(() => r(null), 1500));
    const f = await Promise.race([api(`/api/games/meta/facts?key=${encodeURIComponent(metaKey(g))}`), timeout]);
    if (!f?.found) return g;
    const m = g.metadata ?? {};
    return { ...g, metadata: { ...m,
      description: m.description || f.description || "",
      developer: m.developer || f.developer || "",
      publisher: m.publisher || f.publisher || "",
      releaseDate: m.releaseDate || (f.year ? String(f.year) : ""),
      genre: m.genre?.length ? m.genre : f.genres ?? [],
      players: m.players && m.players !== "1" ? m.players : f.maxPlayers ? (f.maxPlayers > 1 ? `1–${f.maxPlayers}` : "1") : m.players,
      rating: m.rating || null,
      source: "LaunchBox Games Database" } };
  } catch { return g; }
}

// ---- favourites (the signed-in account's own list)
let meP = null;
const favs = { ids: null, subs: new Set(), uid: "" };
const tell = () => favs.subs.forEach((f) => f(favs.ids));
async function loadFavs() {
  meP ??= api("/api/auth/me").then((r) => r?.user ?? r, () => null);
  const me = await meP;
  if (!me?.id) { favs.ids = new Set(); tell(); return; }
  favs.uid = me.id;
  try { const r = await api(`/api/profiles/${encodeURIComponent(me.id)}/favorites`); favs.ids = new Set(r?.gameIds ?? []); } catch { favs.ids = new Set(); }
  tell();
}
export function useFavourites() {
  const [ids, setIds] = useState(favs.ids ?? new Set());
  useEffect(() => { favs.subs.add(setIds); if (!favs.ids) loadFavs(); else setIds(favs.ids); return () => favs.subs.delete(setIds); }, []);
  const toggle = async (id) => {
    if (!favs.uid) return false;
    const on = !favs.ids?.has(id);
    const next = new Set(favs.ids); on ? next.add(id) : next.delete(id); favs.ids = next; tell();
    try { await api(`/api/profiles/${encodeURIComponent(favs.uid)}/favorites/${encodeURIComponent(id)}`, { method: on ? "POST" : "DELETE" }); return true; }
    catch { const back = new Set(favs.ids); on ? back.delete(id) : back.add(id); favs.ids = back; tell(); return false; }
  };
  return { ids, toggle, ready: !!favs.uid };
}

// ---- how a console plays on this device, from the registry (never guessed)
const RANK = { verified: 5, supported: 4, experimental: 3, partial: 2, planned: 1, unsupported: 0 };
const WORD = {
  verified: ["Verified", "ok", "Tested on this kind of device."],
  supported: ["Supported", "ok", "Should work; not every game tested."],
  experimental: ["Experimental", "warn", "May not start or may run slowly."],
  partial: ["Partly works", "warn", "Some games run, many do not yet."],
  planned: ["Not on this device", "no", "Play it on a PC with SaveState for Windows."],
  unsupported: ["Not on this device", "no", "Play it on a PC with SaveState for Windows."],
};
/** { status, label, tone: ok|warn|no, note, via } for a platform on this device. */
export function readiness(platform, device = here()) {
  const s = systemById(norm(platform));
  if (!s?.runtime) return { status: "unsupported", label: "Unknown console", tone: "no", note: "This console is not in SaveState's list.", via: "" };
  const keys = device === "windows" ? ["windows", "browser"] : device === "android" ? ["android", "browser"] : device === "linux" ? ["linux"] : ["ios"];
  let best = null, via = "";
  for (const k of keys) { const r = s.runtime[k]; if (r && (!best || (RANK[r.status] ?? 0) > (RANK[best.status] ?? 0))) { best = r; via = k; } }
  const st = best?.status ?? "unsupported";
  const [label, tone, note] = WORD[st] ?? WORD.unsupported;
  return { status: st, label, tone, note: best?.note || note, via: via === "browser" ? "In the browser" : via === "android" ? "SaveState app" : via === "windows" ? "SaveState for Windows" : "" };
}

// ---- forgiving search
const words = (t) => normTitle(t).split(" ").filter(Boolean);
function near(a, b) { // one edit apart (typo), for words of 4+ letters
  if (Math.abs(a.length - b.length) > 1 || a.length < 4) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++e > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return e + (a.length - i) + (b.length - j) <= 1;
}
const ROMAN = { "2": "ii", "3": "iii", "4": "iv", "5": "v", "6": "vi", "7": "vii", "8": "viii", "9": "ix", ii: "2", iii: "3", iv: "4", v: "5", vi: "6", vii: "7", viii: "8", ix: "9" };
/**
 * Score a title against a query: every query word must start a title word,
 * be a roman/arabic twin, or be one typo away. 0 = no match.
 */
export function matchScore(title, q, extra = "") {
  const qw = words(q); if (!qw.length) return 1;
  const tw = words(title), xw = words(extra);
  let s = 0;
  for (const w of qw) {
    if (tw.some((t) => t === w || t === ROMAN[w])) s += 3;
    else if (tw.some((t) => t.startsWith(w))) s += 2;
    else if (normTitle(title).replace(/ /g, "").includes(w)) s += 1.5;
    else if (xw.some((t) => t === w || t.startsWith(w))) s += 1;
    else if (tw.some((t) => near(t, w))) s += 0.75;
    else return 0;
  }
  return s + (normTitle(title).startsWith(normTitle(q)) ? 2 : 0);
}
/** "Did you mean": the closest title words for a query that found nothing. */
export function suggest(titles, q, n = 3) {
  const qw = words(q); if (!qw.length) return [];
  const seen = new Map();
  for (const t of titles) for (const w of words(t)) if (w.length >= 4 && qw.some((x) => near(w, x) || (x.length >= 4 && w.startsWith(x.slice(0, -1))))) seen.set(t, (seen.get(t) ?? 0) + 1);
  return [...seen.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}

/** Group a games list once per list (memoised by identity). */
const groupCache = new WeakMap();
export function grouped(games) {
  if (!games) return [];
  let g = groupCache.get(games);
  if (!g) { g = groupGames(games); groupCache.set(games, g); }
  return g;
}
export function useGroups(games) { return useMemo(() => grouped(games), [games]); }

/** A random pick that is likely to start: real art, plays on this device. */
export function surprise(groups, meta, { genre = "", together = false } = {}) {
  const ok = groups.filter((x) => {
    if (x.kind?.length) return false;
    if (readiness(x.platform).tone === "no") return false;
    const f = factsOf(meta, x.primary);
    if (genre && !(f?.genres ?? []).includes(genre)) return false;
    if (together && !((f?.players ?? 0) > 1)) return false;
    return true;
  });
  const withArt = ok.filter((x) => hasArt(x.art));
  const pool = withArt.length ? withArt : ok;
  return pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
}
