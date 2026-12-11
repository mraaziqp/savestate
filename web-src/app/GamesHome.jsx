// Gaming > My games: the game you last played, then the rest of your games.
// Drawn in place of the old "Game Hub" (build.mjs "games home"), with the same
// games and the same actions. Installing emulators and scanning disks are the
// owner's, folded away at the foot.
import { Img } from "./imagery.jsx";
import React, { useMemo, useState } from "react";
import { useStyles, Icon, goTab } from "./lib.jsx";
import { SYSTEMS } from "./systems.js";
import { norm } from "./devices.js";

const CSS = `
.gh{display:flex;flex-direction:column;gap:calc(var(--nx-gap)*1.4);width:100%}
.gh h2{font-family:var(--nx-display);font-size:20px;font-weight:600;letter-spacing:-.01em;margin-bottom:14px}
.gh-hero{position:relative;overflow:hidden;min-height:330px;border-radius:calc(var(--nx-r)*1.35);display:flex;align-items:flex-end;background:#0c0a20}
.gh-bg{position:absolute;inset:0;background-size:cover;background-position:center 70%}
.gh-bg.art{inset:-30px;background-position:center 30%;filter:blur(22px) saturate(1.25);opacity:.75}
.gh-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgb(8 8 24 / .88),rgb(8 8 24 / .5) 50%,rgb(8 8 24 / .1) 80%),linear-gradient(0deg,rgb(8 8 24 / .7),transparent 55%)}
.gh-in{position:relative;z-index:1;display:flex;align-items:flex-end;justify-content:space-between;gap:28px;width:100%;padding:clamp(20px,3vw,40px)}
.gh-in h1{font-family:var(--nx-display);font-size:clamp(28px,4vw,50px);font-weight:600;line-height:1.08;letter-spacing:-.025em;overflow-wrap:anywhere}
.gh-in p{font-size:16px;color:rgb(255 255 255 / .86);margin:8px 0 22px}
.gh-box{flex:none;width:clamp(110px,15vw,190px);border-radius:calc(var(--nx-r)*.7);box-shadow:0 18px 50px rgb(0 0 0 / .5);display:block}
.gh-acts{display:flex;gap:12px;flex-wrap:wrap}
.gh-sys{display:flex;gap:10px;overflow-x:auto;padding:3px;margin:-3px;scrollbar-width:none}.gh-sys::-webkit-scrollbar{display:none}
.gh-sys button{flex:none;display:grid;gap:2px;text-align:left;min-height:64px;padding:10px 18px;border-radius:calc(var(--nx-r)*.8);border:1px solid var(--nx-cardline);background:var(--nx-card);box-shadow:var(--nx-cardshadow)}
.gh-sys button:hover{border-color:var(--acc)}
.gh-sys b{font-size:15px;font-weight:600}
.gh-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(calc(var(--nx-tile) + 20px),1fr));gap:calc(var(--nx-gap)*.9)}
.gh-game{padding:0;border:0;background:none;text-align:left;min-width:0;border-radius:calc(var(--nx-r)*.8)}
.gh-game>span:first-child{display:grid;place-items:center;text-align:center;aspect-ratio:3/4;padding:0;border-radius:calc(var(--nx-r)*.8);overflow:hidden;background:var(--nx-surf);font-weight:600;margin-bottom:8px;transition:transform .15s}
.gh-game:hover>span:first-child{transform:translateY(-3px)}
.gh-game img{width:100%;height:100%;object-fit:cover}
.gh-game b{display:block;font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gh-kinds{display:flex;flex-wrap:wrap;gap:8px}
@media(max-width:640px){.gh-box{display:none}.gh-hero{min-height:300px}.gh-acts .nxa-btn{flex:1 1 130px}.gh-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:14px 10px}}
`;
const NAMES = Object.fromEntries(SYSTEMS.map((s) => [s.id, s.name]));
const sys = (p) => NAMES[norm(p)] ?? String(p ?? "").toUpperCase();
const art = (g) => { const raw = g?.boxArt || (g?.id ? `/api/art/${encodeURIComponent(g.id)}` : ""); return raw ? (window.nxThumb ? window.nxThumb(raw) : raw) : ""; };
const ago = (d) => { const n = Math.floor((Date.now() - new Date(d).getTime()) / 86400000); return n < 1 ? "today" : n < 2 ? "yesterday" : n < 60 ? `${n} days ago` : "a while ago"; };

function Game({ g, play }) {
  const src = art(g);
  return <button className="gh-game" onClick={() => play(g)} aria-label={`Play ${g.title}, ${sys(g.platform)}`}><span><Img src={src} kind="game" title={g.title} system={sys(g.platform)} /></span><b>{g.title}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{sys(g.platform)}</span></button>;
}

export function GamesHome({ games, loading, play, all, platform, kinds, recent: played, fresh, setUp, setUpState, setUpText, scan, scanning }) {
  useStyles();
  const [bad, setBad] = useState("");
  const systems = useMemo(() => { const n = new Map(); for (const g of games) n.set(g.platform, (n.get(g.platform) ?? 0) + 1); return [...n].sort((a, b) => b[1] - a[1]); }, [games]);
  // Never-played games come back with a 1970 date; they aren't recent.
  const recent = useMemo(() => (played ?? []).filter((g) => new Date(g.lastPlayed).getFullYear() > 1970), [played]);
  const last = recent[0];
  const top = last ?? fresh.find((g) => g.boxArt) ?? fresh[0];
  const real = top?.boxArt ? art(top) : ""; // a drawn stand-in makes a poor hero backdrop
  const admin = document.documentElement.getAttribute("data-nx-admin") === "1";
  const box = real && real !== bad ? real : "";
  return (
    <div className="nxa"><style>{CSS}</style><div className="gh">
      <section className="gh-hero nx-dark">
        <div className={`gh-bg${box ? " art" : ""}`} style={{ backgroundImage: `url("${box || "/assets/savestate/themes/arcade.webp"}")` }} aria-hidden="true" />
        <div className="gh-in"><div style={{ minWidth: 0 }}>
          <h1>{top ? top.title : loading ? "Getting your games" : "No games here yet"}</h1>
          <p>{top ? `${sys(top.platform)}. ${last ? `Last played ${ago(last.lastPlayed)}.` : "Try something new."}` : loading ? "One moment." : "Play a mini game now, or set up this device for your own games."}</p>
          <div className="gh-acts">{top
            ? <><button className="nxa-btn primary big" style={{ width: "auto" }} onClick={() => play(top)}>{last ? "Play again" : "Play"}</button><button className="nxa-btn big" style={{ width: "auto" }} onClick={all}>All {games.length.toLocaleString()} games</button></>
            : !loading && <><button className="nxa-btn primary big" style={{ width: "auto" }} onClick={() => goTab("minigames")}>Mini games</button><button className="nxa-btn big" style={{ width: "auto" }} onClick={() => goTab("emulation")}>Set up</button></>}</div>
        </div>{box && <img className="gh-box" src={box} alt="" onError={() => setBad(box)} />}</div>
      </section>
      {systems.length > 0 && <section><h2>Consoles</h2><div className="gh-sys">{systems.map(([p, n]) => <button key={p} onClick={() => platform(p)}><b>{sys(p)}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{n.toLocaleString()} game{n === 1 ? "" : "s"}</span></button>)}</div></section>}
      {recent.length > 1 && <section><h2>Recently played</h2><div className="gh-grid">{recent.slice(1).map((g) => <Game key={g.id} g={g} play={play} />)}</div></section>}
      {fresh.length > 0 && <section><h2>Something new</h2><div className="gh-grid">{fresh.filter((g) => g !== top).map((g) => <Game key={g.id} g={g} play={play} />)}</div></section>}
      {kinds.length > 0 && <section><h2>Kinds of game</h2><div className="gh-kinds">{kinds.map((k) => <button key={k.key} className="nxa-btn" onClick={k.open}>{k.label} <span className="nxa-dim">{k.count}</span></button>)}</div></section>}
      {admin && <details className="nxa-card"><summary style={{ cursor: "pointer", minHeight: 28 }}>Library tools (only you see this)</summary>
        <div className="nxa-row nxa-wrap" style={{ marginTop: 14 }}><button className="nxa-btn" disabled={scanning} onClick={scan}>{scanning ? <Icon name="spinner" /> : <Icon name="refresh" />} Scan for new games</button>
          <button className="nxa-btn" disabled={setUpState === "checking"} onClick={setUp}>{setUpState === "checking" ? <Icon name="spinner" /> : <Icon name="chip" />} Install missing emulators</button>
          <button className="nxa-btn" onClick={() => goTab("addgames")}><Icon name="plus" /> Add games</button></div>
        {setUpText && <p className="nxa-dim" style={{ marginTop: 10 }} role="status">{setUpText}</p>}</details>}
    </div></div>
  );
}
