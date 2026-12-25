// The Games tab's full list (build.mjs "game shelf"). One card per game: the
// regional releases, revisions and discs of a game are its versions
// (gamelib.js groupGames), so 13,000 files read as the games they are; hacks,
// demos and prototypes stay separate cards. Filters by console, genre,
// players, favourites and "plays on this device"; grid, compact and list
// views; a search that forgives typos and offers "did you mean"; an
// on-screen keyboard for controllers. Cards are drawn in batches and the
// browser skips the ones off screen (content-visibility).
import { Img } from "./imagery.jsx";
import { goTab } from "./lib.jsx";
import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from "react";
import { getMultiplayerBadge, isPlayTogetherGame } from "./Where.jsx";
import { runsOn, playsHere, here, mobileHow, mobileHere, MOBILE_LABEL, isIOS, inAndroidApp } from "./devices.js";
import { GameNav, handoff } from "./GameNav.jsx";
import { useGroups, useMeta, factsOf, useFavourites, readiness, matchScore, suggest, sysName, coverOf, withFacts, surprise } from "./gamedata.js";

const CSS = `
.nxs{display:flex;flex-direction:column;gap:12px}
.nxs-top{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.nxs-sbox{flex:1 1 240px;min-width:0;display:flex;gap:6px}
.nxs-search{flex:1;min-width:0;padding:11px 14px;border-radius:12px;border:1px solid rgba(255,255,255,.1);background:rgba(0,0,0,.35);color:#fff;font-size:15px;outline:none}
.nxs-search:focus{border-color:#22d3ee;box-shadow:0 0 0 3px rgba(34,211,238,.16)}
.nxs-sel,.nxs-ico{padding:10px 12px;border-radius:12px;border:1px solid rgba(255,255,255,.1);background:rgba(0,0,0,.35);color:#fff;font-size:14px;cursor:pointer}
.nxs-ico{min-width:44px;display:inline-grid;place-items:center}
.nxs-ico[aria-pressed=true]{border-color:rgba(34,211,238,.6);background:rgba(34,211,238,.16)}
.nxs-count{color:rgba(255,255,255,.5);font-size:13px;white-space:nowrap}
.nxs-chips{display:flex;gap:6px;overflow-x:auto;padding:2px 2px 6px;scrollbar-width:thin}
.nxs-chip{flex:0 0 auto;padding:7px 12px;border-radius:999px;border:1px solid rgba(255,255,255,.1);background:rgba(255,255,255,.04);color:rgba(255,255,255,.78);font-size:13px;cursor:pointer;white-space:nowrap;transition:background .15s ease,border-color .15s ease}
.nxs-chip b{color:rgba(255,255,255,.42);font-weight:500;margin-left:6px}
.nxs-chip[aria-pressed=true]{background:rgba(34,211,238,.16);border-color:rgba(34,211,238,.5);color:#fff}
.nxs-chip.mp[aria-pressed=true]{background:rgba(168,85,247,.22);border-color:rgba(192,132,252,.6);color:#f5f3ff}
.nxs-chip.fun{border-color:rgba(250,204,21,.45);color:#fde68a}
.nxs-sugg{color:rgba(255,255,255,.65);font-size:14px}
.nxs-sugg button{all:unset;cursor:pointer;color:#67e8f9;text-decoration:underline;margin:0 4px}
.nxs-letters{position:sticky;top:0;z-index:5;display:flex;gap:2px;flex-wrap:wrap;padding:6px 4px;background:rgba(8,8,16,.85);backdrop-filter:blur(8px);border-radius:10px}
.nxs-letter{min-width:28px;padding:5px 6px;border:0;border-radius:7px;background:transparent;color:rgba(255,255,255,.6);font:600 12px/1 system-ui;cursor:pointer}
.nxs-letter:hover,.nxs-letter[aria-current=true]{background:rgba(34,211,238,.18);color:#fff}
.nxs-head{margin:14px 0 6px;color:rgba(255,255,255,.5);font:700 13px/1 system-ui;letter-spacing:.08em;scroll-margin-top:56px}
.nxs-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.nxs-grid.nxs-v-compact{grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}
.nxs-grid.nxs-v-list{grid-template-columns:1fr;gap:4px}
@media (max-width:640px){.nxs-grid{grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:8px}.nxs-grid.nxs-v-compact{grid-template-columns:repeat(auto-fill,minmax(78px,1fr))}}
.nxs-cell{position:relative;content-visibility:auto;contain-intrinsic-size:auto 250px}
.nxs-grid.nxs-v-compact .nxs-cell{contain-intrinsic-size:auto 160px}
.nxs-grid.nxs-v-list .nxs-cell{contain-intrinsic-size:auto 64px}
.nxs-card{width:100%;display:flex;flex-direction:column;gap:6px;padding:0;border:0;background:none;color:#fff;text-align:left;cursor:pointer;border-radius:12px}
.nxs-art{position:relative;aspect-ratio:3/4;border-radius:12px;overflow:hidden;background:#1a1a2e;box-shadow:0 4px 14px rgba(0,0,0,.35);transition:transform .15s ease}
.nxs-card:hover .nxs-art,.nxs-card.nx-controller-focus .nxs-art{transform:translateY(-2px)}
.nxs-art img{width:100%;height:100%;object-fit:cover;display:block}
.nxs-sys{position:absolute;left:6px;bottom:6px;max-width:calc(100% - 12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 6px;border-radius:6px;background:rgba(0,0,0,.68);font:600 10px/1.4 system-ui;color:rgba(255,255,255,.88)}
.nxs-card .nxs-multi{position:absolute;top:6px;right:6px;bottom:auto;left:auto;max-width:calc(100% - 12px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:2px 6px;font:700 9.5px/1.4 system-ui}
.nxs-multi-review{background:rgba(71,85,105,.85);color:#fff;border:1px solid rgba(148,163,184,.4)}
.nxs-fav{position:absolute;top:6px;left:6px;width:22px;height:22px;display:grid;place-items:center;border-radius:50%;background:rgba(0,0,0,.6);color:#fb7185;font-size:12px}
.nxs-off{position:absolute;inset:auto 0 0 0;padding:16px 6px 26px;background:linear-gradient(transparent,rgba(0,0,0,.8));font:700 10px/1.2 system-ui;color:#fecaca;text-align:center}
.nxs-title{font-size:13px;line-height:1.25;color:rgba(255,255,255,.9);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.nxs-sub{font-size:11.5px;color:rgba(255,255,255,.5);margin-top:-3px}
.nxs-grid.nxs-v-compact .nxs-title,.nxs-grid.nxs-v-compact .nxs-sub{display:none}
.nxs-grid.nxs-v-list .nxs-card{flex-direction:row;align-items:center;gap:12px;padding:6px 8px;background:rgba(255,255,255,.03);border-radius:10px}
.nxs-grid.nxs-v-list .nxs-art{width:42px;flex:none;border-radius:6px}
.nxs-grid.nxs-v-list .nxs-art .nxs-sys,.nxs-grid.nxs-v-list .nxs-art .nxs-multi,.nxs-grid.nxs-v-list .nxs-art .nxs-off{display:none}
.nxs-grid.nxs-v-list .nxs-title{-webkit-line-clamp:1;flex:1}
.nxs-grid.nxs-v-list .nxs-sub{margin:0;white-space:nowrap}
.nxs-empty{padding:40px 0;text-align:center;color:rgba(255,255,255,.55)}
.nxs-mob{display:grid;gap:8px;padding:12px 14px;border-radius:14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);font-size:13.5px;line-height:1.45;color:rgba(255,255,255,.78)}
.nxs-mob b{color:#fff}
.nxs-tag{display:inline-block;margin-left:6px;padding:1px 7px;border-radius:999px;font-size:10.5px;font-weight:800;letter-spacing:.02em;background:rgba(34,211,238,.16);color:#a5f3fc;vertical-align:1px}
.nxs-tag.app{background:rgba(168,85,247,.18);color:#d8b4fe}
.nxs-tag.emu{background:rgba(245,158,11,.16);color:#fde68a}
.nxs-sheet-wrap{position:fixed;inset:0;z-index:5000;display:grid;place-items:center;background:rgba(0,0,0,.6);padding:16px}
.nxs-sheet{width:min(520px,100%);max-height:86vh;overflow:auto;border-radius:18px;background:#111225;border:1px solid rgba(255,255,255,.12);box-shadow:0 30px 80px rgba(0,0,0,.6);padding:18px;color:#fff}
.nxs-sheet h3{margin:0 0 4px;font-size:18px}
.nxs-sheet p{margin:0 0 12px;color:rgba(255,255,255,.6);font-size:13px}
.nxs-vrow{display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:10px;border-radius:12px;background:rgba(255,255,255,.04);margin-bottom:8px}
.nxs-vrow b{flex:1 1 160px;font-size:14px}
.nxs-btn{padding:9px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#fff;font-weight:700;font-size:13px;cursor:pointer}
.nxs-btn.primary{background:#22d3ee;border-color:#22d3ee;color:#04121a}
.nxs-opts{display:flex;flex-wrap:wrap;gap:8px;max-height:60vh;overflow:auto;padding:2px}
.nxs-kb{display:grid;grid-template-columns:repeat(10,1fr);gap:6px;margin:12px 0}
.nxs-kb button{padding:12px 0;border-radius:9px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.06);color:#fff;font:700 15px system-ui;cursor:pointer}
.nxs-kb button.wide{grid-column:span 3}
.nxs-kbv{padding:12px;border-radius:10px;background:rgba(0,0,0,.4);font-size:18px;min-height:46px;word-break:break-all}
`;

const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
const letterOf = (t) => { const c = String(t ?? "").trim().charAt(0).toUpperCase(); return c >= "A" && c <= "Z" ? c : "#"; };
const byTitle = (a, b) => String(a.title).localeCompare(String(b.title), undefined, { sensitivity: "base", numeric: true });
const discWord = (v) => (v.discs > 1 ? ` · ${v.discs} discs` : "");

function Cover({ x, fav }) {
  const g = x.art;
  const badge = getMultiplayerBadge(x.primary);
  const ready = readiness(x.platform);
  return (
    <div className="nxs-art" style={{ background: g.dominantColor || "#1a1a2e" }}>
      <Img src={coverOf(g)} kind="game" title={x.title} system={sysName(x.platform)} />
      {ready.tone === "no" && <span className="nxs-off">{ready.label}</span>}
      <span className="nxs-sys">{sysName(x.platform)}</span>
      {fav && <span className="nxs-fav" aria-label="Favourite">♥</span>}
      {badge && <span className={`nxs-multi nxs-multi-${badge.type}`} title={badge.full}>{badge.short}</span>}
    </div>
  );
}

/** The versions of a game (regions, revisions, discs): pick one to play. */
export function VersionsSheet({ x, onPlay, onClose }) {
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  return (
    <div className="nxs-sheet-wrap" onClick={onClose}>
      <div className="nxs-sheet nxa" role="dialog" aria-modal="true" aria-label={`Versions of ${x.title}`} data-gpnav-scope onClick={(e) => e.stopPropagation()}>
        <h3>{x.title}</h3>
        <p>{sysName(x.platform)} · {x.versions.length} version{x.versions.length === 1 ? "" : "s"}. The first is the one Play starts.</p>
        {x.versions.map((v, i) => (
          <div key={v.key} className="nxs-vrow">
            <b>{v.label}{discWord(v)}</b>
            {v.games.length > 1
              ? v.games.map((g, d) => <button key={g.id} ref={i === 0 && d === 0 ? first : undefined} className={`nxs-btn ${i === 0 && d === 0 ? "primary" : ""}`} onClick={() => onPlay(g)}>Disc {d + 1}</button>)
              : <button ref={i === 0 ? first : undefined} className={`nxs-btn ${i === 0 ? "primary" : ""}`} onClick={() => onPlay(v.primary)}>Play</button>}
          </div>
        ))}
        <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="nxs-btn" aria-label="Close" onClick={onClose}>Close</button></div>
      </div>
    </div>
  );
}

/**
 * A choice that a controller can make: a button that opens a panel of
 * options (native drop-downs keep the arrow keys and trap the D-pad).
 */
function Pick({ label, value, options, onChange }) {
  const [open, setOpen] = useState(false);
  const first = useRef(null);
  useEffect(() => { if (!open) return undefined; first.current?.focus(); const k = (e) => { if (e.key === "Escape") setOpen(false); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [open]);
  const cur = options.find(([v]) => v === value) ?? options[0];
  return (
    <>
      <button className="nxs-sel" aria-haspopup="dialog" aria-label={`${label}: ${cur[1]}`} onClick={() => setOpen(true)}>{cur[1]} ▾</button>
      {open && (
        <div className="nxs-sheet-wrap" onClick={() => setOpen(false)}>
          <div className="nxs-sheet nxa" role="dialog" aria-modal="true" aria-label={label} data-gpnav-scope onClick={(e) => e.stopPropagation()}>
            <h3>{label}</h3>
            <div className="nxs-opts">
              {options.map(([v, t], i) => <button key={v || "any"} ref={v === value || (i === 0 && !options.some(([x]) => x === value)) ? first : undefined} className="nxs-chip" aria-pressed={v === value} onClick={() => { onChange(v); setOpen(false); }}>{t}</button>)}
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}><button className="nxs-btn" aria-label="Close" onClick={() => setOpen(false)}>Close</button></div>
          </div>
        </div>
      )}
    </>
  );
}

/** Typing with a controller: a letter grid that only needs the D-pad and A. */
export function ScreenKeyboard({ value, onChange, onClose }) {
  const [v, setV] = useState(value);
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); }, []);
  const keys = "1234567890QWERTYUIOPASDFGHJKL'ZXCVBNM-:.".split("");
  const set = (t) => { setV(t); onChange(t); };
  return (
    <div className="nxs-sheet-wrap" onClick={onClose}>
      <div className="nxs-sheet nxa" role="dialog" aria-modal="true" aria-label="Search keyboard" data-gpnav-scope onClick={(e) => e.stopPropagation()}>
        <h3>Search</h3>
        <div className="nxs-kbv" aria-live="polite">{v || <span style={{ opacity: .4 }}>Type a game's name</span>}</div>
        <div className="nxs-kb">
          {keys.map((k, i) => <button key={k} ref={i === 10 ? first : undefined} onClick={() => set(v + k.toLowerCase())}>{k}</button>)}
          <button className="wide" onClick={() => set(v + " ")}>Space</button>
          <button className="wide" onClick={() => set(v.slice(0, -1))}>⌫ Delete</button>
          <button className="wide" onClick={() => set("")}>Clear</button>
          <button aria-label="Close" onClick={onClose}>✓</button>
        </div>
        <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="nxs-btn primary" onClick={onClose}>Done</button></div>
      </div>
    </div>
  );
}

// Where a game plays (this used to be a second row of buttons above the list).
const PC_LIKE = () => ["windows", "linux"].includes(here());
const WHERE = {
  here: (x) => readiness(x.platform).tone !== "no",
  browser: (x) => runsOn(x.platform).browser,
  pc: (x) => runsOn(x.platform).pc,
  phone: (x) => !!mobileHow(x.platform),
};

/** The owner's library tools, opened from the bar (Library tools). */
function ShelfTools({ scan, scanning }) {
  return (
    <div className="nxs-top" style={{ padding: 12, borderRadius: 14, background: "rgba(255,255,255,.04)", border: "1px solid rgba(255,255,255,.1)" }}>
      {scan && <button className="nxs-btn" disabled={scanning} onClick={scan}>{scanning ? "Scanning…" : "Scan for new games"}</button>}
      <button className="nxs-btn" onClick={() => goTab("addgames")}>+ Add games</button>
      <button className="nxs-btn" onClick={() => goTab("admin")}>Covers and versions review</button>
      <button className="nxs-btn" onClick={() => goTab("emulation")}>Set up consoles</button>
    </div>
  );
}

export function GameShelf({ games = [], platform = null, loading = false, onSelect, home, onScan, isScanning }) {
  const groups = useGroups(games);
  const meta = useMeta();
  const { ids: favIds } = useFavourites();
  // What the home asked for (GameNav handoff) wins over what was saved last time.
  const [start] = useState(() => { const h = { ...handoff }; Object.assign(handoff, { system: null, query: "", genre: "", focus: false }); return h; });
  const [system, setSystem] = useState(() => {
    if (start.system != null) return start.system;
    const v = store.get("nx_shelf_system", "");
    return v.startsWith("@") ? v : "";
  });
  const [con, setCon] = useState(() => {
    if (platform) return platform;
    if (start.system != null) return "";
    const v = store.get("nx_shelf_con", "") || store.get("nx_shelf_system", "");
    return v.startsWith("@") ? "" : v;
  });
  const [sort, setSort] = useState(() => store.get("nx_shelf_sort", "az"));
  const [view, setView] = useState(() => store.get("nx_shelf_view", "grid"));
  const [genre, setGenre] = useState(start.genre || "");
  const [players, setPlayers] = useState("");
  const [where, setWhere] = useState(() => store.get("nx_shelf_where", "") || (store.get("nx_shelf_here", "") === "1" ? "here" : ""));
  const [query, setQuery] = useState(start.query || "");
  const searchRef = useRef(null);
  const [tools, setTools] = useState(false);
  const q = useDeferredValue(query.trim());
  const [limit, setLimit] = useState(240);
  const [atLetter, setAtLetter] = useState("");
  const [sheet, setSheet] = useState(null);
  const [kb, setKb] = useState(false);
  const [busy, setBusy] = useState("");
  const root = useRef(null);

  useEffect(() => { if (platform) setCon(platform); }, [platform]);
  useEffect(() => { store.set("nx_shelf_system", system); store.set("nx_shelf_con", con); store.set("nx_shelf_sort", sort); store.set("nx_shelf_view", view); store.set("nx_shelf_where", where); store.set("nx_shelf_here", ""); }, [system, con, sort, view, where]);
  // "In the browser" also makes Play start the browser player (as the old row did).
  useEffect(() => { window.__nxForceBrowserPlay = where === "browser"; return () => { window.__nxForceBrowserPlay = false; }; }, [where]);
  useEffect(() => {
    if (!start.focus) return;
    const el = searchRef.current;
    if (el) { el.focus(); const n = el.value.length; el.setSelectionRange?.(n, n); }
  }, []);

  const isFav = (x) => x.ids.some((id) => favIds.has(id));
  const facts = (x) => factsOf(meta, x.primary);

  const systems = useMemo(() => {
    const n = new Map();
    for (const x of groups) n.set(x.platform, (n.get(x.platform) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]);
  }, [groups]);
  const genres = useMemo(() => {
    if (!meta) return [];
    const n = new Map();
    for (const x of groups) for (const g of facts(x)?.genres ?? []) n.set(g, (n.get(g) ?? 0) + 1);
    return [...n.entries()].filter(([g, c]) => c >= 3 || g === genre).sort((a, b) => b[1] - a[1]);
  }, [groups, meta, genre]);
  const recentN = useMemo(() => groups.filter((x) => x.lastPlayed).length, [groups]);
  const two = (x) => isPlayTogetherGame(x.primary) || (facts(x)?.players ?? 0) > 1;
  const multiN = useMemo(() => groups.filter(two).length, [groups, meta]);
  const favN = useMemo(() => groups.filter(isFav).length, [groups, favIds]);
  // Gaming > On phones: what plays on a phone, and how (devices.js mobileHow).
  const [mobKind, setMobKind] = useState("");
  const mobileN = useMemo(() => groups.filter((x) => mobileHere(x.platform)).length, [groups]);
  const mobKinds = useMemo(() => {
    const n = { phone: 0, app: 0, emu: 0 };
    for (const x of groups) if (mobileHere(x.platform)) n[mobileHow(x.platform)]++;
    return n;
  }, [groups]);

  const list = useMemo(() => {
    let l = groups;
    if (system === "@recent") l = l.filter((x) => x.lastPlayed);
    else if (system === "@fav") l = l.filter(isFav);
    else if (system === "@splitscreen" || system === "@playtogether") l = l.filter(two);
    else if (system === "@mobile") l = l.filter((x) => mobileHere(x.platform) && (!mobKind || mobileHow(x.platform) === mobKind));
    if (con) l = l.filter((x) => x.platform === con);
    if (genre) l = l.filter((x) => (facts(x)?.genres ?? []).includes(genre));
    if (players === "2") l = l.filter((x) => (facts(x)?.players ?? 0) >= 2 || isPlayTogetherGame(x.primary));
    if (players === "4") l = l.filter((x) => (facts(x)?.players ?? 0) >= 4);
    if (players === "coop") l = l.filter((x) => facts(x)?.coop === 1);
    if (where && WHERE[where]) l = l.filter(WHERE[where]);
    if (q) {
      const scored = [];
      for (const x of l) { const s = matchScore(x.title, q, `${sysName(x.platform)} ${(facts(x)?.genres ?? []).join(" ")}`); if (s) scored.push([s, x]); }
      scored.sort((a, b) => b[0] - a[0] || byTitle(a[1], b[1]));
      return scored.map(([, x]) => x);
    }
    l = [...l];
    if (sort === "recent" || system === "@recent") l.sort((a, b) => b.lastPlayed - a.lastPlayed || byTitle(a, b));
    else if (sort === "most") l.sort((a, b) => b.playtime - a.playtime || byTitle(a, b));
    else if (sort === "added") l.sort((a, b) => b.addedAt - a.addedAt || byTitle(a, b));
    else if (sort === "year") l.sort((a, b) => (facts(b)?.year ?? 0) - (facts(a)?.year ?? 0) || byTitle(a, b));
    else l.sort(byTitle);
    return l;
  }, [groups, system, con, sort, q, genre, players, where, meta, favIds, mobKind]);

  const hints = useMemo(() => (q && !list.length ? suggest(groups.map((x) => x.title), q) : []), [q, list.length, groups]);

  useEffect(() => {
    setLimit(240);
    if (list.length <= 240) return;
    const idle = window.requestIdleCallback ?? ((f) => setTimeout(f, 60));
    const id = idle(() => setLimit(Infinity));
    return () => (window.cancelIdleCallback ?? clearTimeout)(id);
  }, [list]);

  const lettered = sort === "az" && !q && system !== "@recent";
  const sections = useMemo(() => {
    const shown = list.slice(0, limit);
    if (!lettered) return [["", shown]];
    const m = new Map();
    for (const x of shown) { const k = letterOf(x.title); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
    return [...m.entries()];
  }, [list, limit, lettered]);
  const letters = useMemo(() => (lettered ? [...new Set(list.map((x) => letterOf(x.title)))] : []), [list, lettered]);

  async function play(g) {
    setSheet(null);
    setBusy(g.id);
    // The play panel names the game when the host's server starts it (boot.js).
    try { const full = await withFacts(g); window.__nxLastGame = full; onSelect?.(full); } finally { setBusy(""); }
  }
  function lucky() {
    const x = surprise(list.length ? list : groups, meta);
    if (x) play(x.primary);
  }
  function jump(l) {
    setLimit(Infinity);
    setAtLetter(l);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const head = root.current?.querySelector(`[data-letter="${l}"]`);
      head?.scrollIntoView({ block: "start", behavior: "instant" });
      const first = head?.nextElementSibling?.querySelector("[data-gameid]");
      if (first && document.querySelector(".nx-controller-focus")) { document.querySelectorAll(".nx-controller-focus").forEach((x) => x.classList.remove("nx-controller-focus")); first.classList.add("nx-controller-focus"); first.focus({ preventScroll: true }); }
    }));
  }
  const chip = (id, label, n) => (
    <button key={id || "any"} className="nxs-chip" aria-pressed={con === id} onClick={() => setCon(con === id && id ? "" : id)}>{label}{n != null && <b>{n.toLocaleString()}</b>}</button>
  );
  const mode = ["@fav", "@recent", "@playtogether", "@mobile"].includes(system) ? system : "all";
  const go = (id) => { if (id === "browse") { home?.(); return; } setSystem(id === "all" ? "" : id); setMobKind(""); if (id === "all") { setCon(""); setGenre(""); setPlayers(""); setWhere(""); setQuery(""); } };
  const admin = document.documentElement.getAttribute("data-nx-admin") === "1";
  const pcLike = PC_LIKE();
  const whereOpts = [["", "Plays anywhere"], ["here", pcLike ? "Plays on this PC" : "Plays on this device"], ["browser", "In the browser"], ["pc", "On a PC"], ...(pcLike ? [["phone", "On phones"]] : [])];
  const filtered = !!(genre || players || where || con || system);
  const sub = (x) => {
    const f = facts(x);
    const bits = [sysName(x.platform)];
    if (f?.year) bits.push(f.year);
    if (x.versions.length > 1) bits.push(`${x.versions.length} versions`);
    else if (x.discs > 1) bits.push(`${x.discs} discs`);
    return bits.join(" · ");
  };
  const mobTag = (x) => {
    if (system !== "@mobile") return null;
    const how = mobileHow(x.platform);
    return how ? <span className={`nxs-tag ${how}`}>{MOBILE_LABEL[how]}</span> : null;
  };
  const ios = isIOS();

  return (
    <div className="nxs" ref={root}>
      <style>{CSS}</style>
      <GameNav mode={mode} go={go} admin={admin} tools={tools} onTools={() => setTools(!tools)}
        counts={{ all: groups.length, fav: favN, recent: recentN, together: multiN, mobile: mobileN }}
        search={{ value: query, onChange: setQuery, onKeyboard: () => setKb(true), total: groups.length, loading, inputRef: searchRef }} />
      {tools && <ShelfTools scan={onScan} scanning={isScanning} />}
      {system === "@mobile" && (
        <div className="nxs-mob" role="note">
          <span>
            {ios ? <>These play on this iPhone or iPad in SaveState, with touch controls or a controller.</>
              : <>Games that play on a phone. <b>Any phone</b>: in the phone's browser or the SaveState app, with touch controls.
                {" "}<b>Android app</b>: in the SaveState Android app{inAndroidApp() ? "" : " (Get the App)"}, downloaded to the phone once, then offline.
                {mobKinds.emu > 0 && <>{" "}<b>Android + emulator app</b>: SaveState hands the game to an emulator app on the phone.</>}</>}
            {" "}Everything else streams from the host PC.
          </span>
          {!ios && (
            <span style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <button className="nxs-chip" aria-pressed={!mobKind} onClick={() => setMobKind("")}>All <b>{mobileN.toLocaleString()}</b></button>
              {Object.entries(mobKinds).filter(([, n]) => n > 0).map(([k, n]) => (
                <button key={k} className="nxs-chip" aria-pressed={mobKind === k} onClick={() => setMobKind(mobKind === k ? "" : k)}>{MOBILE_LABEL[k]} <b>{n.toLocaleString()}</b></button>
              ))}
            </span>
          )}
        </div>
      )}
      <div className="nxs-chips" role="group" aria-label="Show">
        {chip("", "All consoles")}
        {systems.filter(([p]) => system !== "@mobile" || mobileHere(p)).map(([p, n]) => chip(p, sysName(p), n))}
      </div>
      <div className="nxs-top">
        {genres.length > 0 && (
          <Pick label="Genre" value={genre} onChange={setGenre} options={[["", "Any genre"], ...genres.map(([g, n]) => [g, `${g} (${n})`])]} />
        )}
        {meta && (
          <Pick label="Players" value={players} onChange={setPlayers} options={[["", "Any players"], ["2", "2 or more players"], ["4", "4 or more players"], ["coop", "Co-operative"]]} />
        )}
        <Pick label="Where it plays" value={where} onChange={setWhere} options={whereOpts} />
        <Pick label="Sort" value={sort} onChange={setSort} options={[["az", "A–Z"], ["recent", "Recently played"], ["most", "Most played"], ["added", "Recently added"], ...(meta ? [["year", "Release year"]] : [])]} />
        {filtered && <button className="nxs-chip" onClick={() => go("all")}>Clear choices</button>}
        <button className="nxs-chip fun" onClick={lucky} disabled={!groups.length}>🎲 Surprise me</button>
        <span className="nxs-count" style={{ marginLeft: "auto" }}>{list.length.toLocaleString()} game{list.length === 1 ? "" : "s"}</span>
        <span style={{ display: "inline-flex", gap: 6 }}>
          <button className="nxs-ico" aria-pressed={view === "grid"} aria-label="Large covers" title="Large covers" onClick={() => setView("grid")}>▦</button>
          <button className="nxs-ico" aria-pressed={view === "compact"} aria-label="Small covers" title="Small covers" onClick={() => setView("compact")}>▩</button>
          <button className="nxs-ico" aria-pressed={view === "list"} aria-label="List" title="List" onClick={() => setView("list")}>☰</button>
        </span>
      </div>
      {letters.length > 6 && (
        <div className="nxs-letters" role="group" aria-label="Jump to letter">
          {letters.map((l) => <button key={l} className="nxs-letter" aria-current={atLetter === l} onClick={() => jump(l)}>{l}</button>)}
        </div>
      )}
      {!list.length && (
        <div className="nxs-empty">
          <p>{loading ? "Loading games…" : q ? `No game matches “${query}”.` : "No games here with these choices."}</p>
          {hints.length > 0 && <p className="nxs-sugg">Did you mean{hints.map((h) => <button key={h} onClick={() => setQuery(h)}>{h}</button>)}?</p>}
          {!q && filtered && <button className="nxs-btn" onClick={() => go("all")}>Show all games</button>}
          {q && <button className="nxs-btn" onClick={() => setQuery("")}>Clear search</button>}
        </div>
      )}
      {sections.map(([l, xs]) => (
        <React.Fragment key={l || "all"}>
          {l && <h3 className="nxs-head" data-letter={l}>{l}</h3>}
          <div className={`nxs-grid nxs-v-${view}`}>
            {xs.map((x) => (
              <div key={x.key} className="nxs-cell">
                <button className="nxs-card" data-gameid={x.primary.id} aria-busy={busy === x.primary.id}
                  onClick={() => (x.versions.length > 1 || x.discs > 1 ? setSheet(x) : play(x.primary))}
                  title={`${x.title} (${sysName(x.platform)})`}>
                  <Cover x={x} fav={isFav(x)} />
                  <span className="nxs-title">{x.title}</span>
                  <span className="nxs-sub">{sub(x)}{mobTag(x)}</span>
                </button>
              </div>
            ))}
          </div>
        </React.Fragment>
      ))}
      {sheet && <VersionsSheet x={sheet} onPlay={play} onClose={() => setSheet(null)} />}
      {kb && <ScreenKeyboard value={query} onChange={setQuery} onClose={() => setKb(false)} />}
    </div>
  );
}
