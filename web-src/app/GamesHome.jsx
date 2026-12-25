// Gaming > home (build.mjs "games home"): continue where you left off, or a
// featured game that plays on this device; Surprise me; favourites; rows to
// discover games by genre and for playing together (from the LaunchBox facts
// file, never guessed); a short "help me pick"; the consoles with how well
// they play on this device (systems.js registry); recently added. The
// owner's library tools stay folded away at the foot.
import { Img } from "./imagery.jsx";
import React, { useMemo, useState, useEffect, useRef } from "react";
import { useStyles, Icon, goTab } from "./lib.jsx";
import { isPlayTogetherGame } from "./Where.jsx";
import { mobileHere } from "./devices.js";
import { GameNav, handoff } from "./GameNav.jsx";
import { useGroups, useMeta, factsOf, useFavourites, readiness, sysName, coverOf, withFacts, surprise, hasArt } from "./gamedata.js";

const CSS = `
.gh{display:flex;flex-direction:column;gap:calc(var(--nx-gap)*1.4);width:100%}
.gh h2{font-family:var(--nx-display);font-size:20px;font-weight:600;letter-spacing:-.01em;margin-bottom:12px;display:flex;align-items:baseline;gap:10px}
.gh h2 small{font:500 13px system-ui;opacity:.55}
.gh-hero{position:relative;overflow:hidden;min-height:330px;border-radius:calc(var(--nx-r)*1.35);display:flex;align-items:flex-end;background:#0c0a20}
.gh-bg{position:absolute;inset:0;background-size:cover;background-position:center 70%}
.gh-bg.art{inset:-30px;background-position:center 30%;filter:blur(22px) saturate(1.25);opacity:.75}
.gh-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgb(8 8 24 / .9),rgb(8 8 24 / .5) 50%,rgb(8 8 24 / .1) 80%),linear-gradient(0deg,rgb(8 8 24 / .7),transparent 55%)}
.gh-in{position:relative;z-index:1;display:flex;align-items:flex-end;justify-content:space-between;gap:28px;width:100%;padding:clamp(20px,3vw,40px)}
.gh-eyebrow{font:800 11.5px system-ui;letter-spacing:.14em;text-transform:uppercase;color:#67e8f9;margin-bottom:8px}
.gh-in h1{font-family:var(--nx-display);font-size:clamp(28px,4vw,50px);font-weight:600;line-height:1.08;letter-spacing:-.025em;overflow-wrap:anywhere}
.gh-in p{font-size:15.5px;color:rgb(255 255 255 / .86);margin:8px 0 6px;max-width:62ch}
.gh-tags{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 20px}
.gh-tag{padding:3px 9px;border-radius:999px;background:rgb(255 255 255 / .1);font:600 12px system-ui;color:rgb(255 255 255 / .85)}
.gh-tag.ok{background:rgb(16 185 129 / .22);color:#a7f3d0}.gh-tag.warn{background:rgb(245 158 11 / .22);color:#fde68a}.gh-tag.no{background:rgb(239 68 68 / .22);color:#fecaca}
.gh-box{flex:none;width:clamp(110px,15vw,190px);border-radius:calc(var(--nx-r)*.7);box-shadow:0 18px 50px rgb(0 0 0 / .5);display:block}
.gh-acts{display:flex;gap:12px;flex-wrap:wrap}
.gh-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(118px,150px);gap:calc(var(--nx-gap)*.9);overflow-x:auto;padding:4px;margin:-4px;scrollbar-width:none;scroll-snap-type:x proximity}
.gh-row::-webkit-scrollbar{display:none}
.gh-game{padding:0;border:0;background:none;text-align:left;min-width:0;border-radius:calc(var(--nx-r)*.8);scroll-snap-align:start}
.gh-game>span:first-child{position:relative;display:grid;place-items:center;text-align:center;aspect-ratio:3/4;border-radius:calc(var(--nx-r)*.8);overflow:hidden;background:var(--nx-surf);font-weight:600;margin-bottom:8px;transition:transform .15s}
.gh-game:hover>span:first-child,.gh-game.nx-controller-focus>span:first-child{transform:translateY(-3px)}
.gh-game img{width:100%;height:100%;object-fit:cover}
.gh-game b{display:block;font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gh-game i{position:absolute;left:6px;bottom:6px;font:700 10px system-ui;font-style:normal;padding:2px 6px;border-radius:6px;background:rgb(0 0 0 / .7);color:#fecaca}
.gh-sys{display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:10px}
.gh-sys button{display:grid;gap:4px;text-align:left;min-height:72px;padding:12px 16px;border-radius:calc(var(--nx-r)*.8);border:1px solid var(--nx-cardline);background:var(--nx-card);box-shadow:var(--nx-cardshadow)}
.gh-sys button:hover{border-color:var(--acc)}
.gh-sys b{font-size:15px;font-weight:600}
.gh-sys em{font-style:normal;font-size:12px;font-weight:700}
.gh-sys em.ok{color:#34d399}.gh-sys em.warn{color:#fbbf24}.gh-sys em.no{color:#f87171}
.gh-kinds{display:flex;flex-wrap:wrap;gap:8px}
.gh-pick{position:fixed;inset:0;z-index:5000;display:grid;place-items:center;background:rgb(0 0 0 / .62);padding:16px}
.gh-pick>div{width:min(620px,100%);max-height:88vh;overflow:auto;border-radius:20px;background:#111225;border:1px solid rgb(255 255 255 / .12);padding:22px;color:#fff;box-shadow:0 30px 80px rgb(0 0 0 / .6)}
.gh-pick h3{font-size:20px;margin:0 0 4px}.gh-pick p{opacity:.65;margin:0 0 14px;font-size:14px}
.gh-opts{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.gh-opts button{padding:10px 14px;border-radius:12px;border:1px solid rgb(255 255 255 / .16);background:rgb(255 255 255 / .05);color:#fff;font-weight:700;cursor:pointer}
.gh-opts button[aria-pressed=true]{background:rgb(34 211 238 / .18);border-color:rgb(34 211 238 / .6)}
.gh-res{display:grid;grid-template-columns:repeat(auto-fill,minmax(110px,1fr));gap:12px;margin:6px 0 14px}
@media(max-width:640px){.gh-box{display:none}.gh-hero{min-height:300px}.gh-acts .nxa-btn{flex:1 1 130px}.gh-row{grid-auto-columns:104px}.gh-sys{grid-template-columns:1fr 1fr}}
`;
const ago = (t) => { const n = Math.floor((Date.now() - t) / 86400000); return n < 1 ? "today" : n < 2 ? "yesterday" : n < 60 ? `${n} days ago` : "a while ago"; };
// The same picks all day, new ones tomorrow (not a popularity claim).
const day = new Date().toISOString().slice(0, 10);
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const daily = (list, salt, n) => [...list].sort((a, b) => hash(day + salt + a.key) - hash(day + salt + b.key)).slice(0, n);
const GENRE_ROWS = { Platform: "Platformers", Fighting: "Fighting games", Racing: "Racing", "Role-Playing": "Role-playing adventures", Shooter: "Shooters", Puzzle: "Puzzle games", Sports: "Sports", "Beat 'em Up": "Beat 'em ups", Adventure: "Adventure", Action: "Action" };

function Game({ x, play }) {
  const r = readiness(x.platform);
  return (
    <button className="gh-game" data-gameid={x.primary.id} onClick={() => play(x.primary)} aria-label={`${x.title}, ${sysName(x.platform)}${r.tone === "no" ? `, ${r.label}` : ""}`}>
      <span><Img src={coverOf(x.art)} kind="game" title={x.title} system={sysName(x.platform)} />{r.tone === "no" && <i>{r.label}</i>}</span>
      <b>{x.title}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{sysName(x.platform)}</span>
    </button>
  );
}
const Row = ({ title, note, list, play }) => (list.length ? <section><h2>{title}{note && <small>{note}</small>}</h2><div className="gh-row">{list.map((x) => <Game key={x.key} x={x} play={play} />)}</div></section> : null);

/** Three quick questions, then games that fit (only from facts on file). */
function HelpMePick({ groups, meta, genres, play, onClose }) {
  const [who, setWho] = useState("");
  const [genre, setGenre] = useState("");
  const [here, setHere] = useState(true);
  const [seed, setSeed] = useState(0);
  const first = useRef(null);
  useEffect(() => { first.current?.focus(); const k = (e) => { if (e.key === "Escape") onClose(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
  const res = useMemo(() => {
    const ok = groups.filter((x) => {
      if (x.kind?.length) return false;
      if (here && readiness(x.platform).tone === "no") return false;
      const f = factsOf(meta, x.primary);
      if (genre && !(f?.genres ?? []).includes(genre)) return false;
      if (who === "group" && !((f?.players ?? 0) > 1 || isPlayTogetherGame(x.primary))) return false;
      return true;
    });
    const art = ok.filter((x) => hasArt(x.art));
    return daily(art.length >= 6 ? art : ok, `pick${seed}`, 6);
  }, [who, genre, here, seed, groups, meta]);
  const opt = (v, cur, set, label, ref) => <button ref={ref} aria-pressed={cur === v} onClick={() => set(cur === v ? "" : v)}>{label}</button>;
  return (
    <div className="gh-pick" onClick={onClose}>
      <div className="nxa" role="dialog" aria-modal="true" aria-label="Help me pick a game" data-gpnav-scope onClick={(e) => e.stopPropagation()}>
        <h3>Help me pick</h3>
        <p>Answer what you like; games that fit appear below.</p>
        <div className="gh-opts" role="group" aria-label="Who is playing">
          {opt("solo", who, setWho, "Just me", first)}{opt("group", who, setWho, "Two or more of us")}
        </div>
        <div className="gh-opts" role="group" aria-label="Kind of game">
          {genres.slice(0, 10).map((g) => <React.Fragment key={g}>{opt(g, genre, setGenre, GENRE_ROWS[g] ?? g)}</React.Fragment>)}
        </div>
        <div className="gh-opts"><button aria-pressed={here} onClick={() => setHere(!here)}>Only games that play on this device</button></div>
        {res.length ? <div className="gh-res">{res.map((x) => <Game key={x.key} x={x} play={(g) => { onClose(); play(g); }} />)}</div>
          : <p>Nothing in your library fits all of that. Try fewer choices.</p>}
        <div className="gh-acts" style={{ justifyContent: "flex-end" }}>
          {res.length > 0 && <button className="nxa-btn" onClick={() => setSeed(seed + 1)}><Icon name="refresh" /> Show others</button>}
          <button className="nxa-btn" aria-label="Close" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export function GamesHome({ games, loading, play: open, all, platform, kinds: _kinds, recent: _recent, fresh: _fresh, setUp, setUpState, setUpText, scan, scanning }) {
  useStyles();
  const groups = useGroups(games);
  const meta = useMeta();
  const { ids: favIds } = useFavourites();
  const [bad, setBad] = useState("");
  const [picking, setPicking] = useState(false);
  const play = async (g) => { const full = await withFacts(g); window.__nxLastGame = full; open(full); };

  const retail = useMemo(() => groups.filter((x) => !x.kind?.length), [groups]);
  const ready = useMemo(() => retail.filter((x) => readiness(x.platform).tone !== "no"), [retail]);
  const recent = useMemo(() => groups.filter((x) => x.lastPlayed).sort((a, b) => b.lastPlayed - a.lastPlayed).slice(0, 18), [groups]);
  const favs = useMemo(() => groups.filter((x) => x.ids.some((id) => favIds.has(id))), [groups, favIds]);
  const last = recent[0];
  const featured = useMemo(() => {
    if (last) return last;
    const pool = ready.filter((x) => hasArt(x.art) && factsOf(meta, x.primary)?.year);
    return daily(pool.length ? pool : ready, "hero", 1)[0] ?? groups[0];
  }, [last, ready, meta, groups]);
  const genreRows = useMemo(() => {
    if (!meta) return [];
    const by = new Map();
    for (const x of ready) for (const g of factsOf(meta, x.primary)?.genres ?? []) { if (!GENRE_ROWS[g]) continue; if (!by.has(g)) by.set(g, []); by.get(g).push(x); }
    return [...by.entries()].filter(([, l]) => l.length >= 6).sort((a, b) => b[1].length - a[1].length).map(([g, l]) => [g, daily(l.filter((x) => hasArt(x.art)).length >= 8 ? l.filter((x) => hasArt(x.art)) : l, g, 14)]);
  }, [ready, meta]);
  const together = useMemo(() => daily(ready.filter((x) => isPlayTogetherGame(x.primary) || (factsOf(meta, x.primary)?.players ?? 0) > 1).filter((x) => hasArt(x.art)), "together", 14), [ready, meta]);
  const added = useMemo(() => [...retail].sort((a, b) => b.addedAt - a.addedAt).slice(0, 14), [retail]);
  const systems = useMemo(() => { const n = new Map(); for (const x of groups) n.set(x.platform, (n.get(x.platform) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]); }, [groups]);
  const genreNames = useMemo(() => genreRows.map(([g]) => g), [genreRows]);
  // Every genre on file, for "Browse by genre" (opens the library filtered).
  const genreAll = useMemo(() => {
    if (!meta) return [];
    const n = new Map();
    for (const x of groups) for (const g of factsOf(meta, x.primary)?.genres ?? []) n.set(g, (n.get(g) ?? 0) + 1);
    return [...n].filter(([, c]) => c >= 1).sort((a, b) => b[1] - a[1]).slice(0, 24);
  }, [groups, meta]);
  const two = (x) => isPlayTogetherGame(x.primary) || (factsOf(meta, x.primary)?.players ?? 0) > 1;
  const counts = useMemo(() => ({ all: groups.length, fav: favs.length, recent: groups.filter((x) => x.lastPlayed).length, together: groups.filter(two).length, mobile: groups.filter((x) => mobileHere(x.platform)).length }), [groups, favs, meta]);
  const [tools, setTools] = useState(false);
  // Open the full library, narrowed (GameNav handoff).
  const open_ = (h) => { Object.assign(handoff, { system: "", query: "", genre: "", focus: false }, h); all(); };
  const go = (id) => { if (id !== "browse") open_({ system: id === "all" ? "" : id }); };

  const top = featured;
  const f = top ? factsOf(meta, top.primary) : null;
  const r = top ? readiness(top.platform) : null;
  const real = top && hasArt(top.art) ? coverOf(top.art) : "";
  const box = real && real !== bad ? real : "";
  const admin = document.documentElement.getAttribute("data-nx-admin") === "1";
  const lucky = () => { const x = surprise(ready.length ? ready : groups, meta); if (x) play(x.primary); };

  return (
    <div className="nxa"><style>{CSS}</style><div className="gh">
      <GameNav mode="browse" go={go} counts={counts} admin={admin} tools={tools} onTools={() => setTools(!tools)}
        search={{ value: "", onChange: (v) => open_({ query: v, focus: true }), total: groups.length, loading }} />
      {admin && tools && <div className="nxa-card">
        <div className="nxa-row nxa-wrap"><button className="nxa-btn" disabled={scanning} onClick={scan}>{scanning ? <Icon name="spinner" /> : <Icon name="refresh" />} Scan for new games</button>
          <button className="nxa-btn" disabled={setUpState === "checking"} onClick={setUp}>{setUpState === "checking" ? <Icon name="spinner" /> : <Icon name="chip" />} Install missing emulators</button>
          <button className="nxa-btn" onClick={() => goTab("addgames")}><Icon name="plus" /> Add games</button>
          <button className="nxa-btn" onClick={() => goTab("admin")}><Icon name="image" /> Covers and versions review</button></div>
        {setUpText && <p className="nxa-dim" style={{ marginTop: 10 }} role="status">{setUpText}</p>}</div>}
      <section className="gh-hero nx-dark">
        <div className={`gh-bg${box ? " art" : ""}`} style={{ backgroundImage: `url("${box || "/assets/savestate/themes/arcade.webp"}")` }} aria-hidden="true" />
        <div className="gh-in"><div style={{ minWidth: 0 }}>
          {top && <div className="gh-eyebrow">{last ? "Continue playing" : "Featured today"}</div>}
          <h1>{top ? top.title : loading ? "Getting your games" : "No games here yet"}</h1>
          <p>{top ? `${sysName(top.platform)}${last ? ` · last played ${ago(last.lastPlayed)}` : ""}` : loading ? "One moment." : "Play a mini game now, or set up this device for your own games."}</p>
          {top && <div className="gh-tags">
            {f?.year && <span className="gh-tag">{f.year}</span>}
            {(f?.genres ?? []).slice(0, 2).map((g) => <span key={g} className="gh-tag">{g}</span>)}
            {f?.players > 1 && <span className="gh-tag">1–{f.players} players</span>}
            {r && <span className={`gh-tag ${r.tone}`} title={r.note}>{r.label}{r.via && r.tone !== "no" ? ` · ${r.via}` : ""}</span>}
          </div>}
          <div className="gh-acts">{top
            ? <><button className="nxa-btn primary big" style={{ width: "auto" }} onClick={() => play(top.primary)}>{last ? "Continue" : "Play"}</button>
              <button className="nxa-btn big" style={{ width: "auto" }} onClick={lucky}>🎲 Surprise me</button>
              <button className="nxa-btn big" style={{ width: "auto" }} onClick={() => setPicking(true)}>Help me pick</button></>
            : !loading && <><button className="nxa-btn primary big" style={{ width: "auto" }} onClick={() => goTab("minigames")}>Mini games</button><button className="nxa-btn big" style={{ width: "auto" }} onClick={() => goTab("emulation")}>Set up</button></>}</div>
        </div>{box && <img className="gh-box" src={box} alt="" onError={() => setBad(box)} />}</div>
      </section>
      <Row title="Continue playing" list={recent.slice(last ? 1 : 0)} play={play} />
      <Row title="Favourites" list={favs} play={play} />
      <Row title="For 2+ players" note="from the game's own facts" list={together} play={play} />
      {genreRows.slice(0, 5).map(([g, l]) => <Row key={g} title={GENRE_ROWS[g]} note="New picks every day" list={l} play={play} />)}
      {systems.length > 0 && <section><h2>Browse by console<small>how well each plays on this device</small></h2><div className="gh-sys">{systems.map(([p, n]) => { const s = readiness(p); return (
        <button key={p} onClick={() => { Object.assign(handoff, { system: "", query: "", genre: "", focus: false }); platform(p); }} title={s.note}><b>{sysName(p)}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{n.toLocaleString()} game{n === 1 ? "" : "s"}</span><em className={s.tone}>{s.label}</em></button>); })}</div></section>}
      <Row title="Recently added" list={added} play={play} />
      {genreRows.slice(5).map(([g, l]) => <Row key={g} title={GENRE_ROWS[g]} list={l} play={play} />)}
      {genreAll.length > 0 && <section><h2>Browse by genre</h2><div className="gh-kinds">{genreAll.map(([g, n]) => <button key={g} className="nxa-btn" onClick={() => open_({ genre: g })}>{g} <span className="nxa-dim">{n.toLocaleString()}</span></button>)}</div></section>}
      {picking && <HelpMePick groups={groups} meta={meta} genres={genreNames} play={play} onClose={() => setPicking(false)} />}
    </div></div>
  );
}
