// Home: a greeting and the one big thing to do, then what you were watching
// and playing, then your newest photos. Everything shown is the person's own;
// a part with nothing in it isn't drawn. No graphs, nothing technical.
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
const Art = ({ src, icon, size = 26 }) => {
  const [bad, setBad] = useState(false);
  return src && !bad ? <img src={src} alt="" loading="lazy" onError={() => setBad(true)} /> : <Icon name={icon} size={size} />;
};
const Head = ({ title, link, onClick }) => <div className="hm-head"><h2>{title}</h2>{link && <button className="nxa-link" onClick={onClick}>{link}</button>}</div>;
const Go = ({ icon, title, text, onClick }) => <button className="nxa-card hm-go" onClick={onClick}><Icon name={icon} size={26} /><span><b>{title}</b><span className="nxa-dim">{text}</span></span><Icon name="arrow" size={18} /></button>;
const left = (m) => { const n = Math.max(1, Math.round((m.duration - m.currentTime) / 60)); return n < 60 ? `${n} min left` : `${Math.floor(n / 60)} h ${n % 60} min left`; };
// "Some.Film.2017.1080p.BluRay" reads "Some Film (2017)".
const tidy = (s) => { const x = String(s).replace(/\.(mkv|mp4|avi|m4v|webm|mov)$/i, ""); if (/\s/.test(x.trim()) && !/\b(19|20)\d\d\b.*\b\d{3,4}p\b/i.test(x)) return x; const y = x.replace(/[._]+/g, " ").match(/^(.+?)[ (\[]+((?:19|20)\d\d)\b/); return y ? `${y[1].trim()} (${y[2]})` : x.replace(/[._]+/g, " ").replace(/\b(\d{3,4}p|bluray|web-?dl|webrip|x26[45])\b.*$/i, "").trim() || x; };
const rawName = (m) => m.title || String(m.relPath).split(/[\\/]/).pop().replace(/\.\w{2,4}$/, "").replace(/[._]+/g, " ");
const nameOf = (m) => tidy(rawName(m));
const still = (m) => `/api/media/thumbnail?rel=${encodeURIComponent(m.relPath)}&token=${encodeURIComponent(token())}`;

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
  const name = String(me?.profile?.name || user?.display_name || user?.username || "").split("@")[0];
  const h = new Date().getHours();
  const hello = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  const shows = (watching?.items ?? []).filter((m) => !m.ended && m.currentTime > 30 && m.duration > 0).slice(0, 5);
  const played = (dash?.recentGames ?? []).filter((g) => g.last_played).slice(0, 3);
  const days = me?.expiresAt ? Math.ceil((me.expiresAt - Date.now()) / 86400000) : null;
  const can = (key) => openTabs(key, me, window.__nxAllow).length > 0;
  const media = () => goTab((openTabs("media", me, window.__nxAllow)[0] ?? { id: "media" }).id);
  const games = () => goTab(me?.access?.games ? "library" : "minigames");
  const [top, ...others] = shows;
  return (
    <div className="nxa nxa-page hm">
      {days != null && days <= 7 && <Note kind="warn">Your {me.tier?.name} plan ends {days <= 0 ? "today" : `in ${days} day${days === 1 ? "" : "s"}`}. Your files stay safe either way. <button className="nxa-link" onClick={() => goTab("plans")}>See plans</button></Note>}
      <section className="hm-hero"><div className="hm-art" aria-hidden="true" />
        <div className="hm-in"><h1>{hello}{name ? `, ${name}` : ""}</h1>
          {me && !profile && <p>{cloud?.count > 0 ? "Your photos and files are here, on every device you sign in to." : "Move photos off your phone and still have them everywhere."}</p>}
          <div className="hm-acts">{!me ? null : profile
            ? <>{can("media") && <button className="nxa-btn primary big" onClick={media}>Watch something</button>}{can("library") && <button className="nxa-btn big" onClick={games}>Play</button>}</>
            : <button className="nxa-btn primary big" onClick={() => goTab("phonebackup")}><Icon name="plus" size={18} /> Add photos or files</button>}</div>
          {cloud && <div className="hm-meter"><StorageMeter used={cloud.usedBytes} quota={cloud.quotaBytes} /></div>}
        </div></section>
      {(top || played.length > 0) && <div className="hm-two">
        {top && <section><Head title="Continue watching" link="All media" onClick={media} />
          <button className="hm-show nx-dark" onClick={media} aria-label={`${nameOf(top)}, ${left(top)}`}><Art src={still(top)} icon="film" size={40} /><span className="hm-cap nx-dark"><b>{nameOf(top)}</b><span>{left(top)}</span><i><u style={{ width: `${Math.min(100, (top.currentTime / top.duration) * 100)}%` }} /></i></span></button>
          {others.length > 0 && <div className="hm-more">{others.map((m, i) => <button key={m.relPath ?? i} onClick={media}><span><Art src={still(m)} icon="film" /></span>{nameOf(m)}</button>)}</div>}</section>}
        {played.length > 0 && <section><Head title="Recently played" link="All games" onClick={games} />
          <div className="hm-games">{played.map((g) => <button key={g.game_id} onClick={games}><span><Art src={`/api/art/${encodeURIComponent(g.game_id)}`} icon="game" /></span><span><b>{g.title}</b><span className="nxa-dim">{g.platform}</span></span></button>)}</div></section>}
      </div>}
      {cloud?.recent?.length > 0 && <section><Head title="Latest in My Cloud" link="Open My Cloud" onClick={() => goTab("phonebackup")} />
        <div className="hm-pics">{cloud.recent.map((f) => <button key={f.path} className="pb-tile" onClick={() => goTab("phonebackup")} aria-label={f.name}><Thumb f={f} thumbs={cloud.thumbs} /></button>)}</div></section>}
      {me && !profile && (!top || !played.length) && <div className="hm-gos">
        {!top && can("media") && <Go icon="film" title={me.access?.media ? "Media" : "My videos"} text={me.access?.media ? "Films, shows, music and books" : "The videos you've saved"} onClick={media} />}
        {!played.length && can("library") && <Go icon="game" title="Gaming" text={me.access?.games ? "Your games, on this screen" : "Mini games, and your own games"} onClick={games} />}
      </div>}
    </div>
  );
}

/** How full My Cloud is, at the foot of the side menu. */
export function SideStorage() {
  useStyles(); usePbStyles();
  const me = useEntitlements();
  const cloud = useGet("/api/phone/mine?summary=1", !!me && !me.profile && !!token());
  if (!cloud) return null;
  return <button className="nxa nx-side-more hm-side" onClick={() => goTab("phonebackup")} aria-label="Open My Cloud"><StorageMeter used={cloud.usedBytes} quota={cloud.quotaBytes} /></button>;
}
