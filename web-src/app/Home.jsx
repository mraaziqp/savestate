// Home: carry on with what you were doing, how full your storage is, and the
// three things people come for. No graphs, nothing technical.
import React, { useState, useEffect } from "react";
import { useStyles, api, Icon, Note, goTab, token } from "./lib.jsx";
import { useEntitlements } from "./TabGate.jsx";
import { openTabs } from "./sections.js";
import { StorageMeter, Thumb, usePbStyles } from "./PhoneBackup.jsx";

function useGet(url, on = true) {
  const [d, setD] = useState(null);
  useEffect(() => { let live = true; if (on) api(url).then((r) => live && setD(r), () => {}); return () => { live = false; }; }, [url, on]);
  return d;
}
const Big = ({ icon, title, text, onClick, tint }) => (
  <button className="nxa-card" onClick={onClick} style={{ textAlign: "left", display: "flex", gap: 14, alignItems: "center", margin: 0, width: "100%", minHeight: 84 }}>
    <span style={{ flex: "none", width: 46, height: 46, borderRadius: 14, display: "grid", placeItems: "center", background: `${tint}26`, color: tint }}><Icon name={icon} size={22} /></span>
    <span style={{ minWidth: 0 }}><b style={{ fontSize: 16, display: "block" }}>{title}</b><span className="nxa-dim">{text}</span></span>
  </button>
);
const Row = ({ title, children }) => <section style={{ marginTop: 20 }}><h3 style={{ fontSize: 16, marginBottom: 10 }}>{title}</h3>
  <div style={{ display: "grid", gridAutoFlow: "column", gridAutoColumns: "minmax(118px,132px)", gap: 10, overflowX: "auto", paddingBottom: 6 }}>{children}</div></section>;
const Poster = ({ src, title, sub, pct, onClick, icon }) => {
  const [bad, setBad] = useState(false);
  return (
    <button onClick={onClick} style={{ background: "none", border: 0, padding: 0, textAlign: "left", minWidth: 0 }}>
      <span style={{ display: "grid", placeItems: "center", aspectRatio: "3/4", borderRadius: 12, overflow: "hidden", background: "rgba(255,255,255,.06)", position: "relative" }}>
        {src && !bad ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <Icon name={icon} size={26} />}
        {pct > 0 && <i style={{ position: "absolute", left: 0, bottom: 0, height: 4, width: `${pct}%`, background: "#a855f7" }} />}
      </span>
      <span style={{ display: "block", fontSize: 13, fontWeight: 600, marginTop: 6, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</span>
      {sub && <span className="nxa-faint" style={{ fontSize: 12 }}>{sub}</span>}
    </button>
  );
};

export function Home() {
  useStyles(); usePbStyles();
  const me = useEntitlements();
  const who = useGet("/api/auth/me", !!token());
  const profile = !!me?.profile;
  const cloud = useGet("/api/phone/mine?summary=1", !!me && !profile);
  const watching = useGet("/api/media/progress", !!me?.access?.media);
  const user = who?.user ?? who;
  const dash = useGet(`/api/profiles/${encodeURIComponent(user?.id ?? "")}/dashboard`, !!user?.id && !profile && !!me?.access?.games);
  if (!token()) return null;
  const name = me?.profile?.name || user?.display_name || user?.username || "";
  const shows = (watching?.items ?? []).filter((m) => !m.ended && m.currentTime > 30 && m.duration > 0).slice(0, 12);
  const played = (dash?.recentGames ?? []).filter((g) => g.last_played);
  const days = me?.expiresAt ? Math.ceil((me.expiresAt - Date.now()) / 86400000) : null;
  const go = (key) => goTab((openTabs(key, me, window.__nxAllow)[0] ?? { id: key }).id);
  const can = (key) => openTabs(key, me, window.__nxAllow).length > 0;
  return (
    <div className="nxa nxa-page" style={{ maxWidth: 980 }}>
      <h2 style={{ fontSize: 22, margin: "0 0 14px" }}>Welcome{name ? `, ${String(name).split("@")[0]}` : ""}</h2>
      {days != null && days <= 7 && <div style={{ marginBottom: 14 }}><Note kind="warn">Your {me.tier?.name} plan ends {days <= 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}. Your files stay safe either way. <button className="nxa-link" onClick={() => goTab("plans")}>See plans</button></Note></div>}
      {me && !profile && (
        <div className="nxa-card pb-hero" style={{ marginBottom: 12 }}>
          <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", gap: 14 }}>
            <div style={{ flex: 1, minWidth: 210 }}><h3 style={{ marginBottom: 8 }}>My Cloud</h3>{cloud ? <StorageMeter used={cloud.usedBytes} quota={cloud.quotaBytes} /> : <p className="nxa-dim">Your photos and files, off your phone.</p>}</div>
            <button className="nxa-btn primary" onClick={() => goTab("phonebackup")}><Icon name="plus" /> Add photos or files</button>
          </div>
          {cloud?.recent?.length > 0 && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(84px,1fr))", gap: 6, marginTop: 14 }}>
            {cloud.recent.map((f) => <button key={f.path} className="pb-tile" onClick={() => goTab("phonebackup")} aria-label={f.name}><Thumb f={f} thumbs={cloud.thumbs} /></button>)}</div>}
        </div>
      )}
      {me && <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(230px,1fr))", gap: 12 }}>
        {can("media") && <Big icon="film" tint="#22d3ee" title={me.access?.media ? "Watch or listen" : "My videos"} text={me.access?.media ? "Films, shows, music and books" : "The videos you've saved"} onClick={() => go("media")} />}
        {can("library") && <Big icon="game" tint="#a855f7" title="Play" text={me.access?.games ? "Your games, on this screen" : "Mini games, and your own games"} onClick={() => goTab(me.access?.games ? "library" : "minigames")} />}
      </div>}
      {shows.length > 0 && <Row title="Continue watching">{shows.map((m, i) => <Poster key={m.relPath ?? i} icon="film" title={m.title || String(m.relPath).split(/[\\/]/).pop()} src={`/api/media/thumbnail?rel=${encodeURIComponent(m.relPath)}&token=${encodeURIComponent(token())}`}
        pct={Math.min(100, (m.currentTime / m.duration) * 100)} onClick={() => goTab("media")} />)}</Row>}
      {played.length > 0 && <Row title="Recently played">{played.map((g) => <Poster key={g.game_id} icon="game" title={g.title} sub={g.platform} src={`/api/art/${encodeURIComponent(g.game_id)}`} onClick={() => goTab("library")} />)}</Row>}
    </div>
  );
}
