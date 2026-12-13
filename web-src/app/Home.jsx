// Home: a greeting and the one big thing to do, then what you were watching
// and playing, then your newest photos. Everything shown is the person's own;
// a part with nothing in it isn't drawn. No graphs, nothing technical.
import { Img } from "./imagery.jsx";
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
const Art = ({ src, kind, title, system }) => <Img src={src} kind={kind} title={title} system={system} />;
const Head = ({ title, link, onClick }) => <div className="hm-head"><h2>{title}</h2>{link && <button className="nxa-link" onClick={onClick}>{link}</button>}</div>;
const Go = ({ icon, title, text, onClick }) => <button className="nxa-card hm-go" onClick={onClick}><Icon name={icon} size={26} /><span><b>{title}</b><span className="nxa-dim">{text}</span></span><Icon name="arrow" size={18} /></button>;
const left = (m) => { const n = Math.max(1, Math.round((m.duration - m.currentTime) / 60)); return n < 60 ? `${n} min left` : `${Math.floor(n / 60)} h ${n % 60} min left`; };
// "Some.Film.2017.1080p.BluRay" reads "Some Film (2017)".
const tidy = (s) => { const x = String(s).replace(/\.(mkv|mp4|avi|m4v|webm|mov)$/i, ""); if (/\s/.test(x.trim()) && !/\b(19|20)\d\d\b.*\b\d{3,4}p\b/i.test(x)) return x; const y = x.replace(/[._]+/g, " ").match(/^(.+?)[ (\[]+((?:19|20)\d\d)\b/); return y ? `${y[1].trim()} (${y[2]})` : x.replace(/[._]+/g, " ").replace(/\b(\d{3,4}p|bluray|web-?dl|webrip|x26[45])\b.*$/i, "").trim() || x; };
const fileOf = (m) => String(m.relPath ?? "").split(/[\\/]/).pop().replace(/\.\w{2,4}$/, "");
// An episode ("Adventure.Time.S01E10.Memories…") reads "Adventure Time", "S1 E10";
// the poster search then looks for the show, not the episode.
function parse(m) {
  const f = fileOf(m) || String(m.title ?? "");
  const ep = f.match(/^(.*?)[\s._-]*(?:-\s*)?S(\d{1,2})[\s._-]*E(\d{1,3})/i);
  if (ep) {
    const show = ep[1].replace(/[._]+/g, " ").replace(/\s*-\s*$/, "").trim() || String(m.relPath).split(/[\\/]/).slice(-3, -2)[0] || f;
    const query = show.replace(/\s*\(?\b(19|20)\d\d\b\)?\s*$/, "").trim() || show;
    return { key: `tv:${query.toLowerCase()}`, name: query, sub: `S${+ep[2]} E${+ep[3]}`, query, type: "tv" };
  }
  const name = tidy(m.title || f.replace(/[._]+/g, " "));
  const query = name.replace(/\s*\((19|20)\d\d\)\s*$/, "").trim() || name;
  return { key: `movie:${m.relPath}`, name, sub: "", query, type: "movie" };
}
// Poster lookups are shared with every card on the page and kept for the visit.
const posters = new Map();
function poster(query, type) {
  const k = `${type}|${query.toLowerCase()}`;
  if (!posters.has(k)) posters.set(k, api(`/api/media/poster?title=${encodeURIComponent(query)}&type=${type}`)
    .then((r) => r?.results?.find((x) => x.posterUrl)?.posterUrl ?? null, () => null)
    .then((u) => u ? `/api/media/img-proxy?url=${encodeURIComponent(u)}` : null));
  return posters.get(k);
}
function usePoster(p) {
  const [u, setU] = useState(undefined);
  useEffect(() => { let live = true; setU(undefined); poster(p.query, p.type).then((x) => live && setU(x)); return () => { live = false; }; }, [p.query, p.type]);
  return u;
}
// Waits for the lookup (a shimmer), then the poster or the designed stand-in.
function Poster({ p, className }) {
  const u = usePoster(p);
  if (u === undefined) return <img alt="" className={`${className ?? ""} nx-loading`} src="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" />;
  return <Img src={u} kind="film" title={p.name} className={className} />;
}
const label = (p) => p.sub ? `${p.name} · ${p.sub}` : p.name;

// Android phones in the browser: the app is one tap away (2026-12-13, the
// owner couldn't find the APK). The file and size come from the release
// manifest, as on Get the app; not shown inside the app or once dismissed.
const APP_CARD = "nx_app_card_off";
function GetAndroid() {
  const [item, setItem] = useState(null);
  const [off, setOff] = useState(() => { try { return localStorage.getItem(APP_CARD) === "1"; } catch { return false; } });
  const want = !off && /Android/i.test(navigator.userAgent) && !window.Capacitor?.isNativePlatform?.();
  useEffect(() => {
    if (!want) return;
    let live = true;
    fetch("/api/downloads/manifest").then((r) => (r.ok ? r.json() : null)).then((m) => {
      const a = m?.items?.find((i) => i.id === "android" && i.url);
      if (live && a) setItem(a);
    }).catch(() => {});
    return () => { live = false; };
  }, [want]);
  if (!want || !item) return null;
  const hide = () => { try { localStorage.setItem(APP_CARD, "1"); } catch { /* private mode */ } setOff(true); };
  return (
    <div className="nxa-card hm-app">
      <Icon name="down" size={24} />
      <span><b>Get the SaveState app for Android</b><span className="nxa-dim">Games run on your phone, with controllers. Version {item.version}{item.size ? `, ${Math.round(item.size / 1048576)} MB` : ""}.</span></span>
      <span className="hm-app-acts">
        <a className="nxa-btn primary" href={item.url} download>Download</a>
        <button className="nxa-link" onClick={() => goTab("getapp")}>How to install</button>
        <button className="nxa-link" onClick={hide}>Not now</button>
      </span>
    </div>
  );
}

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
  // Newest first, one card per show or film (the latest episode watched).
  const seen = new Set();
  const shows = (watching?.items ?? []).filter((m) => !m.ended && m.currentTime > 30 && m.duration > 0)
    .map((m) => ({ ...m, p: parse(m) })).filter((m) => !seen.has(m.p.key) && seen.add(m.p.key)).slice(0, 5);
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
      <GetAndroid />
      {(top || played.length > 0) && <div className="hm-two">
        {top && <section><Head title="Continue watching" link="All media" onClick={media} />
          <button className="hm-show nx-dark" onClick={media} aria-label={`${label(top.p)}, ${left(top)}`}><Poster p={top.p} className="hm-blur" /><Poster p={top.p} className="hm-poster" /><span className="hm-cap nx-dark"><b>{top.p.name}</b><span>{top.p.sub ? `${top.p.sub} · ` : ""}{left(top)}</span><i><u style={{ width: `${Math.min(100, (top.currentTime / top.duration) * 100)}%` }} /></i></span></button>
          {others.length > 0 && <div className="hm-more">{others.map((m) => <button key={m.p.key} onClick={media} title={label(m.p)}><span><Poster p={m.p} /></span>{m.p.name}{m.p.sub && <small className="nxa-dim"> {m.p.sub}</small>}</button>)}</div>}</section>}
        {played.length > 0 && <section><Head title="Recently played" link="All games" onClick={games} />
          <div className="hm-games">{played.map((g) => <button key={g.game_id} onClick={games}><span><Art src={`/api/art/${encodeURIComponent(g.game_id)}`} kind="game" title={g.title} system={g.platform} /></span><span><b>{g.title}</b><span className="nxa-dim">{g.platform}</span></span></button>)}</div></section>}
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
