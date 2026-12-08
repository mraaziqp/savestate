// Theme Studio (My Account > Appearance): pick a look, change parts of it,
// keep it or not. Everything here is a trial on window.__nxTheme (theme.js)
// until "Keep this look" in the bar at the bottom of the screen.
import React, { useState, useEffect } from "react";
import { useStyles, Icon, Note } from "./lib.jsx";
import { THEMES, ACCENTS, WALLPAPERS, CONTROLS } from "./themes.js";
import { resolve, look } from "./theme-look.js";

const CSS = `
.ts-grid{display:grid;align-items:start;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:var(--nx-gap)}
.ts-theme{display:block;width:100%;padding:0;text-align:left;background:none;border:0;border-radius:var(--nx-r)}
.ts-shot{display:block;position:relative;aspect-ratio:16/10;border-radius:var(--nx-r);overflow:hidden;background:var(--nx-bg);border:1px solid rgb(var(--nx-w) / .16)}
.ts-theme.on .ts-shot{outline:3px solid var(--ts-ring);outline-offset:3px}
.ts-shot>i{position:absolute;inset:0}
.ts-mock{position:absolute;inset:0;display:grid;grid-template-columns:22% 1fr;color:rgb(var(--nx-w));font-family:var(--nx-display)}
.ts-mock>span:first-child{background:rgb(var(--nx-bgc) / .5);border-right:1px solid rgb(var(--nx-w) / .1);padding:12px 8px;display:grid;gap:6px;align-content:start}
.ts-mock u{display:block;height:7px;border-radius:4px;background:rgb(var(--nx-w) / .22)}
.ts-mock u.a{background:var(--nx-acc)}
.ts-mock>span:last-child{padding:12px;display:grid;grid-template-rows:1fr auto;gap:8px}
.ts-hero{border-radius:calc(var(--nx-r)*.6);background:var(--nx-card);border:1px solid var(--nx-cardline);box-shadow:var(--nx-cardshadow);position:relative;overflow:hidden;padding:10px;display:flex;flex-direction:column;justify-content:flex-end;gap:6px;font-size:14px}
.ts-hero b{width:46px;height:14px;border-radius:5px;background:var(--nx-fill)}
.ts-tiles{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.ts-tiles s{height:26px;border-radius:calc(var(--nx-r)*.35);background:var(--nx-card);border:1px solid var(--nx-cardline);box-shadow:var(--nx-cardshadow)}
.ts-name{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}.ts-name b{font-family:var(--nx-display);font-size:17px;font-weight:600}
.ts-row{display:grid;grid-template-columns:170px minmax(0,1fr);gap:10px 20px;align-items:center;padding:14px 0;border-top:1px solid var(--line)}
.ts-row:first-of-type{border-top:0}
.ts-opts{display:flex;flex-wrap:wrap;gap:8px}
.ts-opts button,.ts-file{position:relative;min-height:44px;padding:0 16px;border-radius:calc(var(--nx-r)*.7);border:1px solid rgb(var(--nx-w) / .2);background:none;font-weight:500;display:inline-flex;align-items:center;gap:8px;cursor:pointer}
.ts-opts button[aria-pressed=true]{background:var(--nx-fill);border-color:transparent;color:var(--nx-on);font-weight:600}
.ts-dot{width:20px;height:20px;border-radius:50%;flex:none;border:1px solid rgb(var(--nx-w) / .3)}
.ts-walls{display:grid;grid-template-columns:repeat(auto-fill,minmax(112px,1fr));gap:12px}
.ts-wall{padding:0;border:0;background:none;text-align:left;font-size:13px}
.ts-wall span{display:grid;place-items:center;aspect-ratio:16/10;border-radius:calc(var(--nx-r)*.7);background-size:cover;background-position:center;margin-bottom:6px;border:1px solid rgb(var(--nx-w) / .16)}
.ts-wall[aria-pressed=true] span{outline:3px solid var(--acc);outline-offset:2px}
.ts-file input{position:absolute;inset:0;opacity:0;width:100%;height:100%;cursor:pointer}.ts-file:focus-within{outline:2px solid var(--acc);outline-offset:2px}
@media(max-width:640px){.ts-row{grid-template-columns:1fr;gap:8px}.ts-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:18px 14px}.ts-name{margin-top:8px}.ts-about{font-size:13px}.ts-walls{grid-template-columns:repeat(3,minmax(0,1fr))}.ts-hero{font-size:11px;padding:7px;gap:3px}.ts-hero b{height:9px;width:32px}.ts-tiles s{height:14px}.ts-mock>span{padding:8px 6px!important}}
`;

/** A small drawing of the app wearing the theme. Uses the real variables, so it can't drift from it. */
function Shot({ id }) {
  const { vars } = look(resolve({ theme: id }));
  const own = Object.fromEntries(Object.entries(vars).filter(([k]) => k.startsWith("--nx-")));
  return (
    <span className="ts-shot" style={own} aria-hidden="true">
      <i style={{ background: vars["--nx-bgimg"] }} />
      <span className="ts-mock"><span><u className="a" /><u /><u /><u /></span>
        <span><span className="ts-hero" style={vars["--nx-art"] !== "none" ? { backgroundImage: `linear-gradient(90deg,rgb(${vars["--nx-bgc"]} / .8),transparent),${vars["--nx-art"]}`, backgroundSize: "cover", backgroundPosition: "center 70%" } : undefined}>Home<b /></span>
          <span className="ts-tiles"><s /><s /><s /></span></span></span>
    </span>
  );
}

/** The photo, drawn small by the browser before it is sent. */
async function shrink(file) {
  if (!/^image\//.test(file.type) && !/\.(jpe?g|png|webp|heic)$/i.test(file.name)) throw new Error("Choose a photo.");
  if (file.size > 40 * 1024 * 1024) throw new Error("That photo is too big. Choose one under 40 MB.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("That picture couldn't be opened here. Try a JPEG or PNG.")); img.src = url; });
    const k = Math.min(1, 1920 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error("That picture couldn't be read.")), "image/jpeg", 0.82));
  } finally { URL.revokeObjectURL(url); }
}

export function ThemeStudio() {
  useStyles();
  const T = window.__nxTheme;
  const [, again] = useState(0);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const off = T?.on(() => again((n) => n + 1)); return () => { off?.(); }; }, [T]);
  if (!T) return null;
  const mine = T.trial ?? T.saved ?? {};
  const s = T.now();
  const t = THEMES[s.theme];
  const set = (k, v) => { setMsg(null); const next = { ...(T.trial ?? T.saved ?? {}), theme: T.now().theme, [k]: v }; if (v === undefined) delete next[k]; T.preview(next); };
  // A new theme starts from its own settings. How roomy, how lively and how
  // wide the menu is are about the person, so those stay.
  const choose = (id) => {
    if (id === s.theme) return;
    setMsg(null);
    const keep = {}; for (const k of ["density", "motion", "sidebar"]) if (mine[k]) keep[k] = mine[k];
    T.preview(id === (T.saved?.theme ?? "cinematic") ? T.saved ?? {} : { ...keep, theme: id });
  };
  const upload = async (e) => {
    const f = e.target.files?.[0]; e.target.value = ""; if (!f) return;
    setBusy(true); setMsg(null);
    try { T.setWall(await shrink(f)); set("wallpaper", "mine"); } catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const removeMine = async () => {
    if (!window.confirm("Remove your picture from SaveState?")) return;
    setBusy(true); setMsg(null);
    try { await T.dropWall(); if (T.now().wallpaper === "mine") set("wallpaper", undefined); } catch (x) { setMsg(x.message); } finally { setBusy(false); }
  };
  const custom = /^#/.test(s.accent);
  const changed = Object.keys(mine).some((k) => k !== "theme") || s.theme !== "cinematic";
  return (
    <div className="nxa nxa-page" style={{ maxWidth: 1040, paddingBottom: 120 }}>
      <style>{CSS}</style>
      <p className="nxa-dim" style={{ fontSize: 16 }}>Choose how SaveState looks. Try anything: nothing changes until you keep it.</p>
      <div className="ts-grid" style={{ "--ts-ring": "var(--nx-acc)" }}>
        {Object.entries(THEMES).map(([id, x]) => (
          <button key={id} type="button" className={`ts-theme${s.theme === id ? " on" : ""}`} aria-pressed={s.theme === id} onClick={() => choose(id)}>
            <Shot id={id} />
            <span className="ts-name"><b>{x.name}</b>{s.theme === id ? <span style={{ color: "var(--acc)", fontWeight: 600 }}><Icon name="check" /> {T.trial ? "Trying" : "Yours"}</span> : <span className="nxa-dim">{x.mode === "light" ? "Light" : "Dark"}</span>}</span>
            <span className="nxa-dim ts-about">{x.about}</span>
          </button>))}
      </div>

      <div className="nxa-card"><h3 style={{ marginBottom: 6 }}>Make it yours</h3>
        <div className="ts-row"><span id="ts-accent">Colour</span><div className="ts-opts" role="group" aria-labelledby="ts-accent">
          <button type="button" aria-pressed={s.accent === "theme"} onClick={() => set("accent", undefined)}><i className="ts-dot" style={{ background: t.acc }} />{t.name}'s own</button>
          {Object.entries(ACCENTS).map(([id, [name, c]]) => <button key={id} type="button" aria-pressed={s.accent === id} onClick={() => set("accent", id)}><i className="ts-dot" style={{ background: c }} />{name}</button>)}
          <label className="ts-file" style={custom ? { background: "var(--nx-fill)", color: "var(--nx-on)" } : undefined}><i className="ts-dot" style={{ background: custom ? s.accent : "conic-gradient(red,#fd0,#0c4,#09f,#a0f,red)" }} />Pick your own
            <input type="color" aria-label="Pick your own colour" value={custom ? s.accent : t.acc} onChange={(e) => set("accent", e.target.value)} /></label>
          {custom && <span className="nxa-dim" style={{ flexBasis: "100%", fontSize: 13 }}>We lighten or darken it where needed, so words always stay readable.</span>}
        </div></div>
        {CONTROLS.map(([k, label, opts]) => (
          <div className="ts-row" key={k}><span id={`ts-${k}`}>{label}</span><div className="ts-opts" role="group" aria-labelledby={`ts-${k}`}>
            {k === "mode" && t.only ? <span className="nxa-dim">{t.name} is always dark.</span>
              : opts.map(([v, l]) => <button key={v} type="button" aria-pressed={s[k] === v} onClick={() => set(k, v)}>{l}</button>)}
          </div></div>))}
      </div>

      <div className="nxa-card"><h3 style={{ marginBottom: 4 }}>Wallpaper</h3>
        <p className="nxa-dim" style={{ marginBottom: 16 }}>{s.bg === "off" ? "Background is set to None above, so no wallpaper shows." : "Sits behind every page. Your own picture is only shown when you're signed in."}</p>
        <div className="ts-walls">
          <button type="button" className="ts-wall" aria-pressed={s.wallpaper === "none"} onClick={() => set("wallpaper", undefined)}><span><Icon name="x" size={20} /></span>None</button>
          {T.wallId && <button type="button" className="ts-wall" aria-pressed={s.wallpaper === "mine"} onClick={() => set("wallpaper", "mine")}><span style={{ backgroundImage: T.wallUrl ? `url("${T.wallUrl}")` : undefined }} />Your picture</button>}
          {Object.entries(WALLPAPERS).map(([id, [name, css]]) => <button key={id} type="button" className="ts-wall" aria-pressed={s.wallpaper === id} onClick={() => set("wallpaper", id)}><span style={{ backgroundImage: css === "art" ? `url("/wallpapers/${id}.svg")` : css }} />{name}</button>)}
        </div>
        <div className="nxa-row nxa-wrap" style={{ marginTop: 18 }}>
          <label className="ts-file">{busy ? <Icon name="spinner" /> : <Icon name="plus" />} {T.wallId ? "Change your picture" : "Use your own picture"}<input type="file" aria-label="Use your own picture" accept="image/*" disabled={busy} onChange={upload} /></label>
          {T.wallId && <button type="button" className="nxa-btn danger" disabled={busy} onClick={removeMine}>Remove your picture</button>}
        </div>
        {s.wallpaper !== "none" && s.bg !== "off" && <label style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap", marginTop: 18 }}><span>Fade</span>
          <input type="range" min="70" max="95" value={s.dim} onChange={(e) => set("dim", Number(e.target.value))} style={{ flex: "1 1 200px", maxWidth: 360, accentColor: "var(--nx-acc)", minHeight: 44 }} /><span className="nxa-dim" style={{ fontSize: 13 }}>Keeps words readable</span></label>}
        {msg && <div style={{ marginTop: 14 }}><Note kind="bad">{msg}</Note></div>}
      </div>
      {changed && <div><button type="button" className="nxa-btn" onClick={() => { setMsg(null); T.preview({}); }}><Icon name="refresh" /> Back to the original look</button></div>}
    </div>
  );
}
