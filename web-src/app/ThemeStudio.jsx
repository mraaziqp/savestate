// Theme Studio (My Account > Appearance): a gallery of themes and a studio
// for changing every part of the look. Everything is a trial on
// window.__nxTheme (theme.js) until "Keep this look" in the bar at the bottom
// of the screen, so nothing changes by looking around.
import React, { useState, useEffect, useRef, useMemo } from "react";
import { useStyles, Icon, Note } from "./lib.jsx";
import { THEMES, COLLECTIONS, ACCENTS, PALETTES, WALLPAPERS, ART, ART_NAMES, artUrl, CONTROLS, FX, FX_PRESETS, DEFAULT, DEVICE_KEYS } from "./themes.js";
import { resolve, look } from "./theme-look.js";
import { prepareWallpaper, exportLook, importLook } from "./device.js";

const CSS = `
.ts{display:flex;flex-direction:column;gap:var(--nx-gap)}
.ts-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:4px;margin:0 -4px;position:sticky;top:0;z-index:5}
.ts-tabs button{flex:none;min-height:42px;padding:0 16px;border-radius:999px;border:1px solid rgb(var(--nx-w) / .14);background:rgb(var(--nx-bgc) / .6);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);font-weight:500;cursor:pointer;display:inline-flex;align-items:center;gap:8px}
.ts-tabs button[aria-selected=true]{background:var(--nx-fill);color:var(--nx-on);border-color:transparent;font-weight:600}
.ts-bar{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.ts-search{flex:1 1 220px;min-height:44px;border-radius:999px;border:1px solid rgb(var(--nx-w) / .16);background:rgb(var(--nx-s) / .6);padding:0 16px;color:inherit;font:inherit}
.ts-chips{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
.ts-chips button{flex:none;min-height:38px;padding:0 14px;border-radius:999px;border:1px solid rgb(var(--nx-w) / .16);background:none;font-size:14px;cursor:pointer}
.ts-chips button[aria-pressed=true]{background:rgb(var(--nx-accc) / .22);border-color:var(--nx-acc);font-weight:600}
.ts-grid{display:grid;align-items:start;grid-template-columns:repeat(auto-fill,minmax(min(100%,300px),1fr));gap:calc(var(--nx-gap) + 4px)}
.ts-theme{position:relative;display:block}
.ts-pick{display:block;width:100%;padding:0;text-align:left;background:none;border:0;border-radius:var(--nx-r);cursor:pointer;color:inherit}
.ts-shot{display:block;position:relative;aspect-ratio:16/10;border-radius:var(--nx-r);overflow:hidden;background:var(--nx-bg);border:1px solid rgb(var(--nx-w) / .16);transition:transform .25s var(--nx-ease),box-shadow .25s var(--nx-ease)}
@media(hover:hover){.ts-pick:hover .ts-shot{transform:translateY(-3px);box-shadow:0 18px 40px -18px rgb(0 0 0 / .7)}}
.ts-theme.on .ts-shot{outline:3px solid var(--ts-ring);outline-offset:3px}
.ts-shot>.l{position:absolute;inset:0}
.ts-shot>img.l{width:100%;height:100%;object-fit:cover}
.ts-mock{position:absolute;inset:0;display:grid;grid-template-columns:21% 1fr;color:rgb(var(--nx-w));font-family:var(--nx-display);font-size:10px}
.ts-side{background:rgb(var(--nx-bgc) / .55);border-right:1px solid rgb(var(--nx-w) / .1);padding:9px 6px;display:flex;flex-direction:column;gap:5px}
.ts-side i{display:flex;align-items:center;gap:4px;height:13px;border-radius:4px;padding:0 4px;font-style:normal;font-size:7px;opacity:.75;white-space:nowrap;overflow:hidden}
.ts-side i::before{content:"";width:6px;height:6px;border-radius:2px;background:currentColor;opacity:.7;flex:none}
.ts-side i.a{background:rgb(var(--nx-accc) / .25);opacity:1}
.ts-side b{display:block;height:9px;width:70%;border-radius:3px;background:linear-gradient(90deg,var(--nx-acc),var(--nx-acc2));margin-bottom:4px}
.ts-main{padding:9px;display:grid;grid-template-rows:auto auto 1fr;gap:6px;min-width:0}
.ts-hero{position:relative;overflow:hidden;border-radius:calc(var(--nx-r)*.5);height:58px;background:var(--nx-card);border:1px solid var(--nx-cardline);padding:8px;display:flex;flex-direction:column;justify-content:flex-end;gap:4px}
.ts-hero img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ts-hero::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgb(var(--nx-bgc) / .85),transparent 75%)}
.ts-hero>*:not(img){position:relative;z-index:1}
.ts-hero s{font-weight:700;text-decoration:none;font-size:11px}
.ts-btns{display:flex;gap:4px}.ts-btns u{display:block;height:10px;width:34px;border-radius:calc(var(--nx-r)*.3);background:var(--nx-fill)}.ts-btns u+u{background:rgb(var(--nx-w) / .18);width:26px}
.ts-row6{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}
.ts-row6 span{aspect-ratio:2/3;border-radius:calc(var(--nx-r)*.25);border:1px solid var(--nx-cardline)}
.ts-cards{display:grid;grid-template-columns:1.3fr 1fr;gap:5px}
.ts-cards span{border-radius:calc(var(--nx-r)*.35);background:var(--nx-card);border:1px solid var(--nx-cardline);box-shadow:var(--nx-cardshadow);padding:5px;display:flex;flex-direction:column;gap:3px}
.ts-cards span i{display:block;height:4px;border-radius:2px;background:rgb(var(--nx-w) / .25)}.ts-cards span i:first-child{width:60%;background:rgb(var(--nx-w) / .6)}.ts-cards span i.c{background:var(--nx-acc2);width:40%}
.ts-name{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}.ts-name b{font-family:var(--nx-display);font-size:17px;font-weight:600}
.ts-about{font-size:14px}
.ts-fav{position:absolute;top:8px;right:8px;z-index:2;width:38px;height:38px;border-radius:50%;border:0;display:grid;place-items:center;background:rgb(0 0 0 / .45);color:#fff;cursor:pointer;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px)}
.ts-fav[aria-pressed=true]{color:#ffd166}
.ts-sec{display:flex;flex-direction:column;gap:4px}
.ts-sec h3{margin:0}
.ts-r{display:grid;grid-template-columns:190px minmax(0,1fr);gap:10px 20px;align-items:start;padding:14px 0;border-top:1px solid rgb(var(--nx-w) / .1)}
.ts-r:first-of-type{border-top:0}
.ts-r>span:first-child{display:flex;flex-direction:column;gap:2px;padding-top:11px}.ts-r>span:first-child small{opacity:.75;font-size:13px}
.ts-reset{background:none;border:0;color:var(--nx-acc);font-size:13px;padding:0;cursor:pointer;justify-self:start;text-align:left}
.ts-opts{display:flex;flex-wrap:wrap;gap:8px}
.ts-opts button,.ts-file{position:relative;min-height:44px;padding:0 16px;border-radius:calc(var(--nx-r)*.7);border:1px solid rgb(var(--nx-w) / .2);background:none;font-weight:500;display:inline-flex;align-items:center;gap:8px;cursor:pointer;color:inherit}
.ts-opts button[aria-pressed=true]{background:var(--nx-fill);border-color:transparent;color:var(--nx-on);font-weight:600}
.ts-dot{width:20px;height:20px;border-radius:50%;flex:none;border:1px solid rgb(var(--nx-w) / .3)}
.ts-pal{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:10px}
.ts-pal button{display:flex;align-items:center;gap:10px;min-height:48px;padding:6px 12px;border-radius:calc(var(--nx-r)*.6);border:1px solid rgb(var(--nx-w) / .16);background:none;color:inherit;cursor:pointer;font-size:14px}
.ts-pal button[aria-pressed=true]{border-color:var(--nx-acc);box-shadow:0 0 0 2px rgb(var(--nx-accc) / .4)}
.ts-pal i{width:30px;height:30px;border-radius:50%;flex:none}
.ts-walls{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:14px}
.ts-wall{padding:0;border:0;background:none;text-align:left;font-size:14px;color:inherit;cursor:pointer}
.ts-wall>span{position:relative;display:grid;place-items:center;aspect-ratio:16/10;border-radius:calc(var(--nx-r)*.7);background-size:cover;background-position:center;margin-bottom:6px;border:1px solid rgb(var(--nx-w) / .16);overflow:hidden}
.ts-wall>span img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.ts-wall[aria-pressed=true]>span{outline:3px solid var(--nx-acc);outline-offset:2px}
.ts-file input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}.ts-file:focus-within{outline:2px solid var(--nx-acc2);outline-offset:2px}
.ts-slide{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.ts-slide input{flex:1 1 200px;max-width:420px;accent-color:var(--nx-acc);min-height:44px}
.ts-slide output{min-width:52px;font-variant-numeric:tabular-nums;opacity:.85}
.ts-crop{position:relative;width:100%;max-width:720px;aspect-ratio:16/9;border-radius:var(--nx-r);overflow:hidden;background:#000;touch-action:none;cursor:grab;border:1px solid rgb(var(--nx-w) / .2);user-select:none}
.ts-crop:active{cursor:grabbing}
.ts-crop>i{position:absolute;inset:0;background-repeat:no-repeat}
.ts-crop>u{position:absolute;inset:0;pointer-events:none;background-image:linear-gradient(rgb(255 255 255 / .18) 1px,transparent 1px),linear-gradient(90deg,rgb(255 255 255 / .18) 1px,transparent 1px);background-size:33.34% 33.34%}
.ts-crop>b{position:absolute;left:10px;bottom:10px;padding:6px 10px;border-radius:999px;background:rgb(0 0 0 / .55);color:#fff;font-size:12.5px;font-weight:500}
.ts-looks{display:grid;gap:10px}
.ts-look{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:14px;align-items:center;padding:10px;border-radius:calc(var(--nx-r)*.7);border:1px solid rgb(var(--nx-w) / .12)}
.ts-look .ts-shot{width:120px}
.ts-look input{background:none;border:0;border-bottom:1px solid transparent;color:inherit;font:600 16px var(--nx-display);width:100%;padding:4px 0}.ts-look input:focus{border-bottom-color:var(--nx-acc);outline:0}
.ts-sample{padding:14px 16px;border-radius:calc(var(--nx-r)*.6);border:1px solid rgb(var(--nx-w) / .12);margin-top:6px}
@media(max-width:640px){.ts-r{grid-template-columns:1fr;gap:8px}.ts-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 12px}.ts-name{margin-top:8px}.ts-name b{font-size:15px}.ts-about{display:none}.ts-walls{grid-template-columns:repeat(2,minmax(0,1fr))}.ts-mock{grid-template-columns:1fr}.ts-name{flex-wrap:wrap;gap:2px 8px}.ts-name>span{font-size:12px}.ts-side{display:none}.ts-look{grid-template-columns:1fr auto}.ts-look .ts-shot{display:none}.ts-fav{width:34px;height:34px}}
`;

const TABS = [["themes", "Themes", "spark"], ["background", "Background", "image"], ["picture", "Your picture", "upload"], ["colour", "Colours", "palette"], ["layout", "Layout", "grid"], ["text", "Text", "type"], ["motion", "Motion", "play"], ["looks", "Saved looks", "save"], ["device", "This device", "monitor"]];

/** A small drawing of SaveState wearing the theme, made from the real variables. */
function Shot({ prefs }) {
  const s = resolve(prefs);
  const { vars, attrs } = look(s);
  const own = Object.fromEntries(Object.entries(vars).filter(([k]) => k.startsWith("--nx-")));
  const art = s.wallpaper !== "none" && WALLPAPERS[s.wallpaper]?.[1] === "art" ? s.wallpaper : null;
  const posters = [vars["--nx-acc"], vars["--nx-acc2"], THEMES[s.theme].dark?.glow[0] ?? vars["--nx-acc"], vars["--nx-surf"], vars["--nx-acc2"], vars["--nx-acc"]];
  return (
    <span className="ts-shot" style={own} data-nx-edge={attrs["data-nx-edge"]} aria-hidden="true">
      {art ? <img className="l" src={artUrl(art, true)} alt="" loading="lazy" style={{ opacity: 1 - s.dim / 100 + 0.12 }} /> : null}
      <span className="l" style={{ background: vars["--nx-bgimg"] }} />
      <span className="ts-mock">
        <span className="ts-side"><b /><i className="a">Home</i><i>My Cloud</i><i>Media</i><i>Gaming</i><i>Account</i></span>
        <span className="ts-main">
          <span className="ts-hero">{s.art ? <img src={artUrl(s.art, true)} alt="" loading="lazy" /> : null}<s>Good evening</s><span className="ts-btns"><u /><u /></span></span>
          <span className="ts-row6">{posters.map((c, i) => <span key={i} style={{ background: `linear-gradient(160deg,${c},${vars["--nx-bg"]})` }} />)}</span>
          <span className="ts-cards"><span><i /><i /><i className="c" /></span><span><i /><i /></span></span>
        </span>
      </span>
    </span>
  );
}

function Row({ label, hint, k, mine, reset, children }) {
  return <div className="ts-r"><span><span id={`ts-${k ?? label}`}>{label}</span>{hint && <small>{hint}</small>}{k && mine[k] !== undefined && <button type="button" className="ts-reset" onClick={() => reset(k)}>Reset</button>}</span><div>{children}</div></div>;
}
function Choice({ k, s, set, opts, label }) {
  return <div className="ts-opts" role="group" aria-label={label}>{opts.map(([v, l]) => <button key={v} type="button" aria-pressed={s[k] === v} onClick={() => set(k, v)}>{l}</button>)}</div>;
}
function Slider({ k, s, set, min, max, step = 1, unit = "%", label, show }) {
  return <label className="ts-slide"><input type="range" aria-label={label} min={min} max={max} step={step} value={s[k]} onChange={(e) => set(k, Number(e.target.value))} /><output>{show ? show(s[k]) : `${s[k]}${unit}`}</output></label>;
}

/** Drag to place the picture; the frame has the shape of this screen. */
function Cropper({ url, s, set }) {
  const box = useRef(null), drag = useRef(null);
  const down = (e) => { drag.current = { x: e.clientX, y: e.clientY, wx: s.wx, wy: s.wy }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const r = box.current.getBoundingClientRect(), z = s.wz / 100;
    const nx = Math.max(0, Math.min(100, d.wx - ((e.clientX - d.x) / r.width) * 100 / z));
    const ny = Math.max(0, Math.min(100, d.wy - ((e.clientY - d.y) / r.height) * 100 / z));
    set({ wx: Math.round(nx), wy: Math.round(ny) });
  };
  const key = (e) => { const step = e.shiftKey ? 10 : 2, m = { ArrowLeft: ["wx", -step], ArrowRight: ["wx", step], ArrowUp: ["wy", -step], ArrowDown: ["wy", step] }[e.key]; if (m) { e.preventDefault(); set({ [m[0]]: Math.max(0, Math.min(100, s[m[0]] + m[1])) }); } };
  return (
    <div ref={box} className="ts-crop" style={{ aspectRatio: `${innerWidth}/${innerHeight}` }} tabIndex={0} role="application" aria-label="Wallpaper position. Drag, or use the arrow keys." onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onKeyDown={key}>
      <i style={{ backgroundImage: `url("${url}")`, backgroundSize: s.wf, backgroundPosition: `${s.wx}% ${s.wy}%`, transform: `scale(${s.wz / 100})`, transformOrigin: `${s.wx}% ${s.wy}%`, filter: `brightness(${s.wb / 100}) saturate(${s.wsat / 100})${s.wbl ? ` blur(${s.wbl / 2}px)` : ""}`, opacity: s.wo / 100 }} />
      <u /><b>Drag to position</b>
    </div>
  );
}

export function ThemeStudio() {
  useStyles();
  const T = window.__nxTheme;
  const [, again] = useState(0);
  const [tab, setTab] = useState(() => { try { return sessionStorage.getItem("nx_ts_tab") || "themes"; } catch { return "themes"; } });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const [col, setCol] = useState("all");
  const [lookName, setLookName] = useState("");
  useEffect(() => { const off = T?.on(() => again((n) => n + 1)); return () => { off?.(); }; }, [T]);
  useEffect(() => { try { sessionStorage.setItem("nx_ts_tab", tab); } catch { /* fine */ } }, [tab]);
  const dev = T?.device;
  const list = useMemo(() => {
    const words = q.trim().toLowerCase();
    return Object.entries(THEMES).filter(([id, x]) => {
      if (col === "fav" && !dev?.fav.includes(id)) return false;
      if (col === "recent" && !dev?.recent.includes(id)) return false;
      if (!["all", "fav", "recent"].includes(col) && x.col !== col) return false;
      return !words || `${x.name} ${x.about} ${COLLECTIONS.find((c) => c[0] === x.col)?.[1]}`.toLowerCase().includes(words);
    }).sort(col === "recent" ? (a, b) => dev.recent.indexOf(a[0]) - dev.recent.indexOf(b[0]) : () => 0);
  }, [q, col, dev?.fav, dev?.recent]);
  if (!T) return null;

  const mine = T.mine;
  const s = T.now();
  const t = THEMES[s.theme];
  const set = (k, v) => {
    setMsg(null);
    const next = { ...mine, theme: s.theme, ...(typeof k === "object" ? k : { [k]: v }) };
    for (const [x, y] of Object.entries(next)) if (y === undefined) delete next[x];
    T.preview(next);
  };
  const reset = (k) => set(k, undefined);
  // A new theme starts from its own settings. Spacing, movement, menu, text
  // size and the person's own picture are about the person, so those stay.
  const choose = (id) => {
    if (id === s.theme && !T.trial) return;
    setMsg(null);
    const keep = {}; for (const k of ["density", "motion", "sidebar", "text", "width", ...DEVICE_KEYS]) if (mine[k] !== undefined) keep[k] = mine[k];
    if (mine.wallpaper === "mine") keep.wallpaper = "mine";
    T.preview(id === (T.kept.theme ?? DEFAULT) ? T.kept : { ...keep, theme: id });
  };
  const fav = (id) => T.setDevice((d) => ({ ...d, fav: d.fav.includes(id) ? d.fav.filter((x) => x !== id) : [...d.fav, id] }));
  const pick = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    setBusy(true); setMsg(null);
    try { const { blob } = await prepareWallpaper(f); T.setWall(blob, f.name); set({ wallpaper: "mine", wx: 50, wy: 50, wz: 100, wb: 100, wbl: 0, wo: 100, wsat: 100, wf: "cover", dim: 75 }); }
    catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const run = async (f) => { setBusy(true); setMsg(null); try { await f(); } catch (x) { setMsg(x.message ?? String(x)); } finally { setBusy(false); } };
  const saveLook = () => {
    const name = (lookName.trim() || `${t.name} look`).slice(0, 40); setLookName("");
    T.setDevice((d) => ({ ...d, looks: [{ id: Date.now().toString(36), name: name.slice(0, 40), prefs: { ...mine, theme: s.theme }, at: Date.now() }, ...d.looks].slice(0, 24) }));
  };
  const download = (name, prefs) => { const a = document.createElement("a"); a.href = URL.createObjectURL(exportLook(name, prefs)); a.download = `${name.replace(/[^\w -]+/g, "").trim() || "look"}.savestate-look.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  const load = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    await run(async () => {
      const l = await importLook(f);
      T.setDevice((d) => ({ ...d, looks: [{ id: Date.now().toString(36), name: l.name, prefs: l.prefs, at: Date.now() }, ...d.looks].slice(0, 24) }));
      T.preview({ ...l.prefs, ...(mine.wallpaper === "mine" && l.ownPicture ? { wallpaper: "mine" } : {}) });
      if (l.ownPicture) setMsg(`"${l.name}" used a picture from someone's own device. Pictures never travel in look files: choose one of yours under Your picture.`);
    });
  };
  const custom = /^#/.test(s.accent);
  const changed = JSON.stringify(T.kept) !== "{}" || !!T.trial;
  const art = (id) => <img src={artUrl(id, true)} alt="" loading="lazy" />;

  return (
    <div className="nxa nxa-page ts" style={{ paddingBottom: 120 }}>
      <style>{CSS}</style>
      <p className="nxa-dim" style={{ fontSize: 16, margin: 0 }}>Make SaveState yours. Try anything: nothing changes until you choose <b>Keep this look</b>.</p>
      <div className="ts-tabs" role="tablist" aria-label="Theme Studio">{TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>)}</div>
      {msg && <Note kind="warn">{msg}</Note>}

      {tab === "themes" && <>
        <div className="ts-bar"><input className="ts-search" type="search" placeholder={`Search ${Object.keys(THEMES).length} themes`} aria-label="Search themes" value={q} onChange={(e) => setQ(e.target.value)} />
          {changed && <button type="button" className="nxa-btn" onClick={() => T.preview({})}><Icon name="refresh" /> Reset to default</button>}</div>
        <div className="ts-chips" role="group" aria-label="Collections">
          {[["all", "All"], ["fav", "Favourites"], ["recent", "Recently used"], ...COLLECTIONS.map(([id, n]) => [id, n])].map(([id, n]) => <button key={id} type="button" aria-pressed={col === id} onClick={() => setCol(id)}>{n}</button>)}
        </div>
        {col !== "all" && COLLECTIONS.find((c) => c[0] === col) && <p className="nxa-dim" style={{ margin: 0 }}>{COLLECTIONS.find((c) => c[0] === col)[2]}</p>}
        {list.length === 0 && <p className="nxa-dim">{col === "fav" ? "Tap the star on a theme to keep it here." : col === "recent" ? "Themes you keep show up here." : "No theme matches that."}</p>}
        <div className="ts-grid" style={{ "--ts-ring": "var(--nx-acc)" }}>
          {list.map(([id, x]) => (
            <div key={id} className={`ts-theme${s.theme === id ? " on" : ""}`}>
              <button type="button" className="ts-pick" aria-pressed={s.theme === id} onClick={() => choose(id)}>
                <Shot prefs={s.theme === id ? { ...mine, theme: id } : { theme: id }} />
                <span className="ts-name"><b>{x.name}{x.signature && <span className="nxa-dim" style={{ fontSize: 12, fontWeight: 500, marginLeft: 8 }}>Default</span>}</b>{s.theme === id ? <span style={{ color: "var(--nx-acc)", fontWeight: 600, whiteSpace: "nowrap" }}><Icon name="check" /> {T.trial ? "Trying" : "Yours"}</span> : <span className="nxa-dim" style={{ fontSize: 13 }}>{x.only === "light" ? "Light" : x.only === "dark" ? "Dark" : "Light & dark"}</span>}</span>
                <span className="nxa-dim ts-about">{x.about}</span>
              </button>
              <button type="button" className="ts-fav" aria-pressed={!!dev?.fav.includes(id)} aria-label={`${dev?.fav.includes(id) ? "Remove" : "Add"} ${x.name} ${dev?.fav.includes(id) ? "from" : "to"} favourites`} onClick={() => fav(id)}>{dev?.fav.includes(id) ? "★" : "☆"}</button>
            </div>))}
        </div>
      </>}

      {tab === "background" && <div className="nxa-card ts-sec"><h3>Background</h3>
        <Row label="Style" k="bg" mine={mine} reset={reset}><Choice k="bg" s={s} set={set} opts={CONTROLS.bg[1]} label="Background style" /></Row>
        <Row label="Wallpaper" hint={s.bg === "off" ? "Background is None, so no wallpaper shows." : "Behind every page."} k="wallpaper" mine={mine} reset={reset}>
          <div className="ts-walls">
            <button type="button" className="ts-wall" aria-pressed={s.wallpaper === "none"} onClick={() => set("wallpaper", "none")}><span><Icon name="x" size={20} /></span>None</button>
            {T.hasWall && <button type="button" className="ts-wall" aria-pressed={s.wallpaper === "mine"} onClick={() => set("wallpaper", "mine")}><span><img src={T.wallUrl} alt="" /></span>Your picture</button>}
            {ART.map((id) => <button key={id} type="button" className="ts-wall" aria-pressed={s.wallpaper === id} onClick={() => set("wallpaper", id)}><span>{art(id)}</span>{ART_NAMES[id]}</button>)}
            {Object.entries(WALLPAPERS).filter(([, [, css]]) => css !== "art").map(([id, [name, css]]) => <button key={id} type="button" className="ts-wall" aria-pressed={s.wallpaper === id} onClick={() => set("wallpaper", id)}><span style={{ background: css }} />{name}</button>)}
          </div></Row>
        {s.wallpaper !== "none" && <Row label="Overlay" hint="More keeps words easier to read" k="dim" mine={mine} reset={reset}><Slider k="dim" s={s} set={set} min={70} max={95} label="Overlay" /></Row>}
        <Row label="Home banner picture" k="art" mine={mine} reset={reset}><div className="ts-walls">
          <button type="button" className="ts-wall" aria-pressed={!s.art} onClick={() => set("art", "")}><span><Icon name="x" size={20} /></span>None</button>
          {ART.map((id) => <button key={id} type="button" className="ts-wall" aria-pressed={s.art === id} onClick={() => set("art", id)}><span>{art(id)}</span>{ART_NAMES[id]}</button>)}</div></Row>
        <Row label="Presets" hint="Lighting, speed and amount together"><div className="ts-opts">{FX_PRESETS.map(([n, p]) => <button key={n} type="button" onClick={() => set(p)}>{n}</button>)}</div></Row>
        <Row label={CONTROLS.intensity[0]} hint="Ambient light in the background" k="intensity" mine={mine} reset={reset}><Choice k="intensity" s={s} set={set} opts={CONTROLS.intensity[1]} label="Lighting" /></Row>
        <Row label="Effect" k="fx" mine={mine} reset={reset}><Choice k="fx" s={s} set={set} opts={FX} label="Background effect" /></Row>
        {s.fx !== "none" && <>
          <Row label="Effect speed" k="fxs" mine={mine} reset={reset}><Slider k="fxs" s={s} set={set} min={25} max={200} step={5} label="Effect speed" /></Row>
          <Row label="Amount" hint="Particles, stars, lines" k="fxd" mine={mine} reset={reset}><Slider k="fxd" s={s} set={set} min={0} max={100} step={5} label="Effect amount" /></Row>
        </>}
        {T.perf && s.fx !== "none" && <Note kind="info">This device is in performance mode, so moving effects are paused. Change it under This device.</Note>}
      </div>}

      {tab === "picture" && <div className="nxa-card ts-sec"><h3>Your picture</h3>
        <p className="nxa-dim" style={{ margin: "0 0 10px" }}><Icon name="lock" /> Your picture stays on this device. It isn't uploaded, isn't added to your library and doesn't appear on your other devices.</p>
        {T.oldWall && <Note kind="info">An older version of SaveState kept a wallpaper on your account. <button className="nxa-link" disabled={busy} onClick={() => run(() => T.moveOldWall())}>Keep it on this device only</button> or <button className="nxa-link" disabled={busy} onClick={() => run(() => T.dropOldWall())}>remove it from your account</button>.</Note>}
        <div className="ts-bar">
          <label className="ts-file nxa-btn primary">{busy ? <Icon name="spinner" /> : <Icon name="plus" />} {T.hasWall ? "Choose another picture" : "Choose a picture"}<input type="file" aria-label="Choose a picture from this device" accept="image/jpeg,image/png,image/webp,image/avif,.jpg,.jpeg,.png,.webp,.avif" disabled={busy} onChange={pick} /></label>
          {T.hasWall && s.wallpaper !== "mine" && <button type="button" className="nxa-btn" onClick={() => set("wallpaper", "mine")}>Use it</button>}
          {T.hasWall && <button type="button" className="nxa-btn danger" disabled={busy} onClick={() => { if (window.confirm("Remove your picture from this device?")) run(() => T.dropWall()); }}>Remove picture</button>}
        </div>
        <p className="nxa-dim" style={{ fontSize: 13, margin: "8px 0 0" }}>JPG, PNG, WebP or AVIF. If this browser's data is cleared, choose it again.</p>
        {T.hasWall && s.wallpaper === "mine" && <>
          <div style={{ marginTop: 16 }}><Cropper url={T.wallUrl} s={s} set={set} /></div>
          <Row label="Zoom" k="wz" mine={mine} reset={reset}><Slider k="wz" s={s} set={set} min={100} max={300} step={5} label="Zoom" /></Row>
          <Row label="Fit" k="wf" mine={mine} reset={reset}><Choice k="wf" s={s} set={set} opts={[["cover", "Fill the screen"], ["contain", "Show it all"]]} label="Fit" /></Row>
          <Row label="Brightness" k="wb" mine={mine} reset={reset}><Slider k="wb" s={s} set={set} min={40} max={140} label="Brightness" /></Row>
          <Row label="Colour" k="wsat" mine={mine} reset={reset}><Slider k="wsat" s={s} set={set} min={0} max={160} label="Colour saturation" /></Row>
          <Row label="Blur" k="wbl" mine={mine} reset={reset}><Slider k="wbl" s={s} set={set} min={0} max={30} unit=" px" label="Blur" /></Row>
          <Row label="Opacity" k="wo" mine={mine} reset={reset}><Slider k="wo" s={s} set={set} min={20} max={100} label="Opacity" /></Row>
          <Row label="Overlay" hint="Darkens it so words read well" k="dim" mine={mine} reset={reset}><Slider k="dim" s={s} set={set} min={70} max={95} label="Overlay" show={(v) => `${v - 15}%`} /></Row>
          <Row label="Show it on" k="wsc" mine={mine} reset={reset}><Choice k="wsc" s={s} set={set} opts={[["all", "Every page"], ["home", "Home"], ["games", "Gaming"], ["media", "Media"], ["cloud", "My Cloud"]]} label="Where the picture shows" /></Row>
          <div><button type="button" className="nxa-btn" onClick={() => set({ wx: 50, wy: 50, wz: 100, wb: 100, wbl: 0, wo: 100, wsat: 100, wf: "cover", wsc: "all", dim: 75 })}><Icon name="refresh" /> Reset picture settings</button></div>
        </>}
      </div>}

      {tab === "colour" && <div className="nxa-card ts-sec"><h3>Colours</h3>
        <Row label="Palettes" hint="Two colours that work together"><div className="ts-pal">
          <button type="button" aria-pressed={s.accent === "theme" && s.accent2 === "theme"} onClick={() => set({ accent: undefined, accent2: undefined })}><i style={{ background: `linear-gradient(135deg,${t.acc} 50%,${t.acc2} 50%)` }} />{t.name}</button>
          {PALETTES.map(([n, a, b]) => <button key={n} type="button" aria-pressed={s.accent === a && s.accent2 === b} onClick={() => set({ accent: a, accent2: b })}><i style={{ background: `linear-gradient(135deg,${a} 50%,${b} 50%)` }} />{n}</button>)}
        </div></Row>
        <Row label="Main colour" hint="Buttons, selection, highlights" k="accent" mine={mine} reset={reset}><div className="ts-opts" role="group" aria-label="Main colour">
          {Object.entries(ACCENTS).map(([id, [name, c]]) => <button key={id} type="button" aria-pressed={s.accent === id} onClick={() => set("accent", id)}><i className="ts-dot" style={{ background: c }} />{name}</button>)}
          <label className="ts-file" style={custom ? { background: "var(--nx-fill)", color: "var(--nx-on)" } : undefined}><i className="ts-dot" style={{ background: custom ? s.accent : "conic-gradient(red,#fd0,#0c4,#09f,#a0f,red)" }} />Pick
            <input type="color" aria-label="Pick your own main colour" value={custom ? s.accent : t.acc} onChange={(e) => set("accent", e.target.value)} /></label>
        </div></Row>
        <Row label="Second colour" hint="Links, focus rings, gradients" k="accent2" mine={mine} reset={reset}><div className="ts-opts">
          <label className="ts-file" style={s.accent2 !== "theme" ? { background: "var(--nx-fill)", color: "var(--nx-on)" } : undefined}><i className="ts-dot" style={{ background: s.accent2 !== "theme" ? s.accent2 : t.acc2 }} />{s.accent2 !== "theme" ? "Your own" : "Pick"}
            <input type="color" aria-label="Pick your own second colour" value={s.accent2 !== "theme" ? s.accent2 : t.acc2} onChange={(e) => set("accent2", e.target.value)} /></label>
        </div></Row>
        <Row label="Light or dark" k="mode" mine={mine} reset={reset}>{t.only ? <span className="nxa-dim">{t.name} is always {t.only}.</span> : <Choice k="mode" s={s} set={set} opts={CONTROLS.mode[1]} label="Light or dark" />}</Row>
        <p className="nxa-dim" style={{ fontSize: 13, margin: "8px 0 0" }}>Any colour is lightened or darkened where needed, so words and buttons always stay readable.</p>
      </div>}

      {tab === "layout" && <div className="nxa-card ts-sec"><h3>Layout</h3>
        {["density", "card", "radius", "edge", "width", "sidebar"].map((k) => <Row key={k} label={CONTROLS[k][0]} k={k} mine={mine} reset={reset}><Choice k={k} s={s} set={set} opts={CONTROLS[k][1]} label={CONTROLS[k][0]} /></Row>)}
        <Row label="Panel see-through" hint="How much of the background shows through cards" k="panel" mine={mine} reset={reset}>
          <label className="ts-slide"><input type="range" aria-label="Panel opacity" min={35} max={100} value={s.panel || 70} onChange={(e) => set("panel", Number(e.target.value))} /><output>{s.panel ? `${100 - s.panel}%` : "Theme"}</output></label></Row>
      </div>}

      {tab === "text" && <div className="nxa-card ts-sec"><h3>Text</h3>
        <Row label="Lettering" k="font" mine={mine} reset={reset}><Choice k="font" s={s} set={set} opts={CONTROLS.font[1]} label="Lettering" />
          <div className="ts-sample"><div style={{ fontFamily: "var(--nx-display)", fontSize: 24, fontWeight: 600, textTransform: s.font === "gaming" ? "uppercase" : undefined }}>Continue playing</div><div className="nxa-dim">Your films, photos and games, on every screen.</div></div></Row>
        <Row label="Text size" k="text" mine={mine} reset={reset}><Slider k="text" s={s} set={set} min={85} max={125} step={5} label="Text size" /></Row>
      </div>}

      {tab === "motion" && <div className="nxa-card ts-sec"><h3>Motion</h3>
        <Row label="Movement" k="motion" mine={mine} reset={reset}><Choice k="motion" s={s} set={set} opts={CONTROLS.motion[1]} label="Movement" /></Row>
        <p className="nxa-dim" style={{ margin: "4px 0 0" }}>{{ full: "Page transitions, hover effects and moving backgrounds.", subtle: "Gentle transitions; backgrounds move slowly.", minimal: "Fades only. Backgrounds stay still.", off: "Nothing moves." }[s.motion]}</p>
        {window.matchMedia?.("(prefers-reduced-motion: reduce)").matches && <Note kind="info">This device asks apps for less movement, so SaveState uses Minimal however this is set.</Note>}
        <p className="nxa-dim" style={{ fontSize: 13 }}>Backgrounds pause by themselves while a game or film plays, and when SaveState is in the background.</p>
      </div>}

      {tab === "looks" && <div className="nxa-card ts-sec"><h3>Saved looks</h3>
        <p className="nxa-dim" style={{ margin: "0 0 10px" }}>Keep a few looks and switch between them. Files you export hold settings only, never your own picture.</p>
        <div className="ts-bar"><input className="ts-search" style={{ flex: "1 1 200px" }} aria-label="Name for this look" placeholder={`${t.name} look`} maxLength={40} value={lookName} onChange={(e) => setLookName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && saveLook()} /><button type="button" className="nxa-btn primary" onClick={saveLook}><Icon name="plus" /> Save the current look</button>
          <label className="ts-file nxa-btn"><Icon name="upload" /> Import a look<input type="file" aria-label="Import a look file" accept="application/json,.json" onChange={load} /></label></div>
        <div className="ts-looks" style={{ marginTop: 14 }}>
          {(dev?.looks ?? []).length === 0 && <p className="nxa-dim">No saved looks yet.</p>}
          {(dev?.looks ?? []).map((l) => <div key={l.id} className="ts-look">
            <Shot prefs={l.prefs} />
            <span><input aria-label="Look name" defaultValue={l.name} onBlur={(e) => { const name = e.target.value.trim().slice(0, 40); if (name && name !== l.name) T.setDevice((d) => ({ ...d, looks: d.looks.map((x) => x.id === l.id ? { ...x, name } : x) })); }} /><span className="nxa-dim" style={{ fontSize: 13 }}>{THEMES[resolve(l.prefs).theme].name}</span></span>
            <span className="nxa-row nxa-wrap" style={{ gap: 6, justifyContent: "flex-end" }}>
              <button type="button" className="nxa-btn sm primary" onClick={() => T.preview({ ...l.prefs })}>Try</button>
              <button type="button" className="nxa-btn sm" onClick={() => T.setDevice((d) => ({ ...d, looks: [{ ...l, id: Date.now().toString(36), name: `${l.name} copy`.slice(0, 40) }, ...d.looks].slice(0, 24) }))}>Duplicate</button>
              <button type="button" className="nxa-btn sm" onClick={() => download(l.name, l.prefs)}>Export</button>
              <button type="button" className="nxa-btn sm danger" onClick={() => { if (window.confirm(`Delete "${l.name}"?`)) T.setDevice((d) => ({ ...d, looks: d.looks.filter((x) => x.id !== l.id) })); }}>Delete</button>
            </span></div>)}
        </div>
      </div>}

      {tab === "device" && <div className="nxa-card ts-sec"><h3>This device</h3>
        <Row label="Appearance" hint="Your own picture always stays on this device"><div className="ts-opts" role="group" aria-label="Appearance on this device">
          <button type="button" aria-pressed={dev.sync !== "device"} onClick={() => T.setDevice((d) => ({ ...d, sync: "account" }))}>Same on all my devices</button>
          <button type="button" aria-pressed={dev.sync === "device"} onClick={() => T.setDevice((d) => ({ ...d, sync: "device" }))}>This device has its own look</button></div>
          <p className="nxa-dim" style={{ fontSize: 13, margin: "8px 0 0" }}>{dev.sync === "device" ? "Looks you keep here stay here. Your other devices keep theirs." : "Looks you keep here also appear when you sign in elsewhere."}</p></Row>
        <Row label="Performance" hint="Effects and blur cost battery on smaller devices"><div className="ts-opts" role="group" aria-label="Performance">
          {[["auto", "Automatic"], ["off", "Best looks"], ["on", "Smoothest"]].map(([v, l]) => <button key={v} type="button" aria-pressed={dev.perf === v} onClick={() => T.setDevice((d) => ({ ...d, perf: v }))}>{l}</button>)}</div>
          {dev.perf === "auto" && <p className="nxa-dim" style={{ fontSize: 13, margin: "8px 0 0" }}>{T.perf ? "This device looks low on power, so moving effects and blur are off." : "This device can run every effect."}</p>}</Row>
        <Row label="Start again"><div className="ts-opts">
          <button type="button" onClick={() => T.preview({})}>Back to the SaveState look</button>
          <button type="button" onClick={() => { if (window.confirm("Forget favourites, recently used and saved looks on this device?")) T.setDevice((d) => ({ ...d, fav: [], recent: [], looks: [] })); }}>Clear this device's lists</button></div></Row>
      </div>}
    </div>
  );
}
