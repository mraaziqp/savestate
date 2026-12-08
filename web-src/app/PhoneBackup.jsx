// Phone backup: save a phone's photos and videos to the host, privately, and
// say plainly which ones are safe to delete from the phone.
//
// Every 8 MB piece carries a SHA-256 fingerprint the server checks, and the
// server reads the finished file back before it answers "saved"
// (server/phone-backup.ts). A file already saved is recognised and skipped,
// so picking the whole camera roll again only sends what is new; that is
// also how a backup interrupted by a locked screen carries on.
import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useStyles, api, Icon, Note, token, store, goTab } from "./lib.jsx";

const size = (n) => n == null ? "?" : n === 0 ? "0 KB" : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m) => { const [y, mm] = m.split("-"); return `${MONTHS[Number(mm) - 1] ?? mm} ${y}`; };
const fileUrl = (p, download) => `/api/phone/mine/file?path=${encodeURIComponent(p)}${download ? "&download=1" : ""}&token=${encodeURIComponent(token())}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── SHA-256 ── the browser's own where it has one (https), else this small
// version (a plain-http address on the home network has no crypto.subtle).
function sha256js(bytes) {
  const K = new Uint32Array([0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const len = bytes.length, total = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(total); buf.set(bytes); buf[len] = 0x80;
  const dv = new DataView(buf.buffer);
  dv.setUint32(total - 8, Math.floor(len / 0x20000000)); dv.setUint32(total - 4, (len * 8) >>> 0);
  const W = new Uint32Array(64);
  for (let o = 0; o < total; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = W[i - 15], b = W[i - 2];
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}
export async function sha256(buf) {
  if (globalThis.crypto?.subtle) {
    const d = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256js(new Uint8Array(buf));
}

/** One request, tried again on a dropped connection or a damaged piece. */
async function attempt(fn, onWait) {
  for (let n = 0; ; n++) {
    try { return await fn(); } catch (e) {
      const retry = e.status === 0 || e.status >= 500 || e.data?.retry;
      if (!retry || n >= 6 || e.status === 507) throw e;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        onWait?.("Waiting for the connection…");
        await new Promise((r) => window.addEventListener("online", r, { once: true }));
      } else { onWait?.("Connection hiccup, trying again…"); await wait(2000 * 2 ** n); }
    }
  }
}

async function sendPiece(id, i, blob) {
  const buf = await blob.arrayBuffer();
  const h = await sha256(buf);
  let r;
  try {
    r = await fetch(`/api/phone/mine/${id}/chunk?index=${i}`, { method: "PUT", body: buf,
      headers: { "Content-Type": "application/octet-stream", "X-Chunk-Sha256": h, Authorization: `Bearer ${token()}` } });
  } catch { throw Object.assign(new Error("Connection lost"), { status: 0 }); }
  if (!r.ok) { const d = await r.json().catch(() => null); throw Object.assign(new Error(d?.error ?? `Piece ${i} failed (${r.status})`), { status: r.status, data: d }); }
}


/** "3.2 GB of 50 GB used", or just what's used when there's no practical limit. */
export function StorageMeter({ used, quota }) {
  const open = quota >= 1024 ** 4;
  const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;
  return (
    <div>
      <b>{open ? `${size(used)} used` : quota > 0 ? `${size(used)} of ${size(quota)} used` : "No storage on this account yet"}</b>
      {!open && quota > 0 && <div className="pb-meter" style={{ height: 8, marginTop: 8 }} role="progressbar" aria-label="Storage used" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${used > 0 ? Math.max(2, pct) : 0}%`, background: pct > 90 ? "#fb7185" : undefined }} /></div>}
    </div>
  );
}

// ── Look ──
const thumbUrl = (p, big) => `/api/phone/mine/thumb?path=${encodeURIComponent(p)}${big ? "&size=l" : ""}&token=${encodeURIComponent(token())}`;
const isPic = (f) => f.kind === "photo" || f.kind === "video";
const binThumbUrl = (id) => `/api/phone/mine/thumb?bin=${encodeURIComponent(id)}&token=${encodeURIComponent(token())}`;
const browserShows = (name) => /\.(jpe?g|png|gif|webp|avif)$/i.test(name);
const PB_CSS = `
.pb-drop{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;text-align:center;padding:28px 16px;border:2px dashed rgba(255,255,255,.2);border-radius:16px;cursor:pointer;transition:background .15s,border-color .15s;background:rgba(255,255,255,.03)}
.pb-drop:hover,.pb-drop.over{border-color:var(--hot);background:rgba(168,85,247,.10)}
.pb-drop b{font-size:17px}
.pb-stats{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.pb-stat{background:rgba(0,0,0,.25);border:1px solid var(--line);border-radius:12px;padding:8px 12px;min-width:88px}
.pb-stat b{display:block;font-size:17px}.pb-stat span{font-size:12px;color:var(--dim)}
.pb-meter{height:6px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden;margin-top:4px}.pb-meter i{display:block;height:100%;background:var(--acc2);border-radius:99px}
.pb-tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;margin-bottom:10px}
.pb-chip{border:1px solid var(--line);background:transparent;color:var(--dim);border-radius:99px;padding:6px 12px;font-size:13px;cursor:pointer}
.pb-chip{min-height:40px}.pb-chip.on{background:var(--nx-fill);border-color:transparent;color:var(--nx-on)}
.pb-month{position:sticky;top:0;z-index:2;background:var(--nx-surf);border-radius:8px;padding:10px;margin:0 -10px;display:flex;justify-content:space-between;font-size:16px;font-family:var(--nx-display)}
.pb-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(var(--nx-tile),1fr));gap:calc(var(--nx-gap)*.3);margin-bottom:8px}
@media(max-width:480px){.pb-grid{grid-template-columns:repeat(3,1fr);gap:3px}}
.pb-tile{position:relative;aspect-ratio:1;border-radius:8px;overflow:hidden;background:rgba(255,255,255,.05);border:0;padding:0;cursor:pointer;color:inherit;display:grid;place-items:center}
.pb-tile img{width:100%;height:100%;object-fit:cover;display:block}
.pb-tile .pb-badge{position:absolute;left:5px;bottom:5px;background:rgba(0,0,0,.6);border-radius:99px;padding:2px 6px;font-size:11px;display:flex;gap:3px;align-items:center;color:#fff}
.pb-tile .pb-ok{position:absolute;right:5px;bottom:5px;background:rgba(0,0,0,.6);border-radius:99px;padding:2px;color:#4ade9f;display:flex}
.pb-tile .pb-tick{position:absolute;right:6px;top:6px;width:22px;height:22px;border-radius:99px;border:2px solid #fff;background:rgba(0,0,0,.35);display:grid;place-items:center;color:#fff}
.pb-tile.sel{outline:3px solid var(--hot);outline-offset:-3px}.pb-tile.sel .pb-tick{background:var(--hot);border-color:var(--hot)}
.pb-tile .pb-name{font-size:11px;padding:6px;text-align:center;word-break:break-all;color:var(--dim)}
.pb-bar{position:sticky;bottom:8px;z-index:5;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between;background:rgba(20,22,40,.96);border:1px solid rgba(168,85,247,.4);border-radius:14px;padding:10px 12px;margin-top:10px;box-shadow:0 10px 30px rgba(0,0,0,.4)}
.pb-file{display:flex;align-items:center;gap:12px;width:100%;padding:10px 8px;border:0;border-top:1px solid var(--line);background:none;color:inherit;text-align:left;min-height:56px}
.pb-file:hover{background:rgba(255,255,255,.04)}.pb-file.sel{background:rgba(168,85,247,.16)}
.pb-file .pb-ic{flex:none;width:42px;height:42px;border-radius:10px;overflow:hidden;display:grid;place-items:center;background:rgba(255,255,255,.06)}.pb-file .pb-ic img{width:100%;height:100%;object-fit:cover}.pb-file .pb-ic .pb-name{font-size:0}
.pb-tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(calc(var(--nx-tile) + 16px),1fr));gap:12px}.pb-tiles .pb-file{flex-direction:column;align-items:stretch;border:1px solid var(--line);border-radius:calc(var(--nx-r)*.7);padding:10px;gap:8px;position:relative}.pb-tiles .pb-file .pb-ic{width:100%;height:auto;aspect-ratio:4/3}.pb-tiles .pb-file .pb-t{flex:none;width:100%}.pb-tiles .pb-file>svg{position:absolute;top:16px;right:16px}
.pb-file .pb-t{flex:1;min-width:0}.pb-file .pb-t b{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.pb-view{position:fixed;inset:0;z-index:2147483000;background:#000;display:flex;flex-direction:column;color:#fff}
.pb-view-top,.pb-view-bottom{display:flex;align-items:center;gap:8px;padding:10px 12px;flex-wrap:wrap}
.pb-view-top{justify-content:space-between}.pb-view-bottom{justify-content:center}
.pb-view-main{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;position:relative;touch-action:pan-y}
.pb-view-main img,.pb-view-main video{max-width:100%;max-height:100%;object-fit:contain}
.pb-nav{position:absolute;top:50%;transform:translateY(-50%);background:rgba(255,255,255,.12);border:0;color:#fff;width:44px;height:44px;border-radius:99px;display:grid;place-items:center;cursor:pointer}
.pb-nav:hover{background:rgba(255,255,255,.22)}
.pb-iconbtn{background:rgba(255,255,255,.1);border:0;color:#fff;border-radius:10px;padding:9px 12px;display:inline-flex;gap:6px;align-items:center;cursor:pointer;font-size:14px}
.pb-iconbtn:hover{background:rgba(255,255,255,.2)}.pb-iconbtn.danger{color:#fda4af}
.pb-view input{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.25);color:#fff;border-radius:10px;padding:9px 10px;font-size:15px;min-width:0;width:min(420px,70vw)}
`;
export function usePbStyles() {
  useEffect(() => {
    if (document.getElementById("pb-css")) return;
    const el = document.createElement("style"); el.id = "pb-css"; el.textContent = PB_CSS; document.head.appendChild(el);
  }, []);
}
const EXTRA = {
  play: "M8 5l11 7-11 7z",
  left: "M15 5l-7 7 7 7",
  right: "M9 5l7 7-7 7",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01",
  upload: "M12 16V4M6 9l6-6 6 6M5 20h14",
  restore: "M4 12a8 8 0 1 0 2.4-5.7L4 8.5M4 4v4.5h4.5",
  select: "M5 12.5l4.5 4.5L19 7M3 3h18v18H3z",
};
function Ico({ name, size = 16 }) {
  if (!EXTRA[name]) return <Icon name={name} size={size} />;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={EXTRA[name]} /></svg>;
}

export function Thumb({ f, thumbs, bin }) {
  const [bad, setBad] = useState(false);
  const src = !isPic(f) ? null : bin ? (thumbs ? binThumbUrl(f.id) : null)
    : thumbs ? thumbUrl(f.path) : f.kind === "photo" && browserShows(f.name) ? fileUrl(f.path) : null;
  if (!src || bad) return <span className="pb-name"><Ico name={f.kind === "video" ? "film" : f.kind === "audio" ? "music" : f.kind === "file" ? "copy" : "image"} size={22} /><br />{f.name}</span>;
  return <img src={src} alt={f.name} loading="lazy" decoding="async" onError={() => setBad(true)} />;
}

const dateOf = (f) => new Date(f.mtime || f.at || Date.now()).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

function Viewer({ list, index, thumbs, onIndex, onClose, onRename, onDelete }) {
  const f = list[index];
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [playErr, setPlayErr] = useState(false);
  const touch = useRef(null);
  const box = useRef(null);
  // Anything above the viewer that makes its own layer (a transform, a
  // filter, a z-index) would keep the app's menu bar on top of it: those are
  // switched off while it is open and put back after.
  useEffect(() => {
    const undo = [];
    for (let el = box.current?.parentElement; el && el !== document.body; el = el.parentElement) {
      const cs = getComputedStyle(el);
      if (cs.transform !== "none" || cs.filter !== "none" || cs.backdropFilter !== "none" || cs.zIndex !== "auto" || cs.willChange !== "auto" || cs.contain !== "none") {
        undo.push([el, el.style.cssText]);
        el.style.transform = "none"; el.style.filter = "none"; el.style.backdropFilter = "none"; el.style.zIndex = "2147482999"; el.style.willChange = "auto"; el.style.contain = "none";
      }
    }
    return () => { for (const [el, css] of undo) el.style.cssText = css; };
  }, []);
  const go = useCallback((d) => { const n = index + d; if (n >= 0 && n < list.length) onIndex(n); }, [index, list.length, onIndex]);
  useEffect(() => { setRenaming(false); setPlayErr(false); }, [index]);
  useEffect(() => {
    const k = (e) => {
      if (renaming) { if (e.key === "Escape") setRenaming(false); return; }
      if (e.key === "ArrowLeft") go(-1); else if (e.key === "ArrowRight") go(1); else if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", k);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [go, onClose, renaming]);
  if (!f) return null;
  const stem = f.name.replace(/\.[^.]+$/, "");
  const save = async () => { setBusy(true); try { await onRename(f, name); setRenaming(false); } finally { setBusy(false); } };
  return (
    <div ref={box} className="pb-view" role="dialog" aria-modal="true" aria-label={f.name}>
      <div className="pb-view-top">
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.name}</div>
          <div style={{ fontSize: 12, opacity: .7 }}>{dateOf(f)} · {size(f.size)}{f.verified ? " · saved and checked" : ""} · {index + 1} of {list.length}</div>
        </div>
        <button className="pb-iconbtn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div className="pb-view-main"
        onTouchStart={(e) => { touch.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => { const s = touch.current; touch.current = null; if (s == null) return; const dx = e.changedTouches[0].clientX - s; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}>
        {f.kind === "video"
          ? (playErr
            ? <div style={{ textAlign: "center", padding: 20 }}><Ico name="film" size={40} /><p>This video can't play in this browser.<br />Download it to watch, or open it on your phone.</p></div>
            : <video key={f.path} src={fileUrl(f.path)} controls playsInline autoPlay poster={thumbs ? thumbUrl(f.path, true) : undefined} onError={() => setPlayErr(true)} />)
          : f.kind === "audio" ? <audio key={f.path} src={fileUrl(f.path)} controls autoPlay style={{ width: "min(520px,90vw)" }} />
          : f.kind === "file" ? (/\.(pdf|txt|md|csv)$/i.test(f.name)
            ? <iframe key={f.path} src={fileUrl(f.path)} title={f.name} style={{ width: "100%", height: "100%", border: 0, background: "#fff" }} />
            : <div style={{ textAlign: "center", padding: 20 }}><Ico name="copy" size={40} /><p>No preview for this kind of file. Download it to open it.</p></div>)
          : <img key={f.path} src={thumbs ? thumbUrl(f.path, true) : fileUrl(f.path)} alt={f.name} />}
        {index > 0 && <button className="pb-nav" style={{ left: 10 }} onClick={() => go(-1)} aria-label="Previous"><Ico name="left" /></button>}
        {index < list.length - 1 && <button className="pb-nav" style={{ right: 10 }} onClick={() => go(1)} aria-label="Next"><Ico name="right" /></button>}
      </div>
      <div className="pb-view-bottom">
        {renaming ? (
          <>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") save(); }} aria-label="New name" />
            <button className="pb-iconbtn" disabled={busy || !name.trim()} onClick={save}>{busy ? <Icon name="spinner" /> : <Icon name="check" />} Save</button>
            <button className="pb-iconbtn" onClick={() => setRenaming(false)}>Cancel</button>
          </>
        ) : (
          <>
            <a className="pb-iconbtn" href={fileUrl(f.path, true)} download={f.name} style={{ textDecoration: "none" }}><Icon name="down" /> Download</a>
            <button className="pb-iconbtn" onClick={() => { setName(stem); setRenaming(true); }}><Icon name="edit" /> Rename</button>
            <button className="pb-iconbtn danger" onClick={() => onDelete([f])}><Icon name="trash" /> Delete</button>
          </>
        )}
      </div>
    </div>
  );
}

/** videosOnly: the "My videos" page under Media, the same files with nothing copied. */
export function PhoneBackup({ videosOnly = false }) {
  useStyles();
  usePbStyles();
  const [mine, setMine] = useState(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [run, setRun] = useState(null);     // { total, done, bytes, sentBytes, current, note }
  const [results, setResults] = useState([]); // { name, size, state: saved|already|failed, why }
  const [filter, setFilter] = useState(videosOnly ? "video" : "all");
  const [mode, setMode] = useState(videosOnly ? "photos" : store.get("nx_cloud_view", "photos"));
  const [folder, setFolder] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("name");
  const [tiles, setTiles] = useState(() => store.get("nx_cloud_tiles", "") === "1");
  const [moving, setMoving] = useState(false);
  const inFiles = mode === "files";
  const pickDoc = useRef(null);
  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [view, setView] = useState(null);   // index into `shown`
  const [show, setShow] = useState(240);
  const [binOpen, setBinOpen] = useState(false);
  const [over, setOver] = useState(false);
  const [working, setWorking] = useState(false);
  const stop = useRef(false);
  const pick = useRef(null);

  const load = useCallback(async (fresh) => {
    try { setMine(await api(`/api/phone/mine${fresh ? "?fresh=1" : ""}`)); setErr(""); }
    catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const backup = async (list) => {
    const files = Array.from(list ?? []).filter((f) => inFiles || /^(image|video)\//.test(f.type) || /\.(heic|heif|mov|mp4|m4v|jpe?g|png|gif|webp|dng|3gp|webm|avif)$/i.test(f.name));
    if (!files.length) { setErr("Choose photos or videos. Other files go under Files."); return; }
    stop.current = false;
    setResults([]); setErr(""); setMsg("");
    let lock = null;
    try { lock = await navigator.wakeLock?.request("screen"); } catch { /* not offered: fine */ }
    const totalBytes = files.reduce((n, f) => n + f.size, 0);
    let sentBytes = 0;
    const out = [];
    const note = (current, extra) => setRun({ total: files.length, done: out.length, bytes: totalBytes, sentBytes, current, note: extra ?? "" });
    for (const f of files) {
      if (stop.current) break;
      note(f.name);
      try {
        const chunk = mine?.chunkSize ?? 8 * 1024 * 1024;
        const first = await sha256(await f.slice(0, Math.min(chunk, f.size)).arrayBuffer());
        const start = await attempt(() => api("/api/phone/mine/start", { method: "POST", body: { name: f.name, size: f.size, lastModified: f.lastModified, firstHash: first, ...(inFiles ? { folder } : {}) } }), (m) => note(f.name, m));
        if (start.already) { out.push({ name: f.name, size: f.size, state: "already", path: start.path }); sentBytes += f.size; continue; }
        const have = new Set(start.received ?? []);
        for (let i = 0; i < start.totalChunks; i++) {
          if (stop.current) break;
          if (!have.has(i)) await attempt(() => sendPiece(start.uploadId, i, f.slice(i * start.chunkSize, Math.min((i + 1) * start.chunkSize, f.size))), (m) => note(f.name, m));
          sentBytes += Math.min(start.chunkSize, f.size - i * start.chunkSize);
          note(f.name);
        }
        if (stop.current) break;
        const done = await attempt(() => api(`/api/phone/mine/${start.uploadId}/finish`, { method: "POST", body: {} }), (m) => note(f.name, "Checking the saved copy… " + m));
        out.push({ name: f.name, size: f.size, state: done.verified ? "saved" : "failed", path: done.path, why: done.verified ? "" : "Not confirmed" });
      } catch (e) {
        out.push({ name: f.name, size: f.size, state: "failed", why: e.message });
        if (e.status === 507 || e.data?.quota) { setErr(e.message); break; }
      }
      setResults([...out]);
    }
    setResults([...out]);
    setRun(null);
    try { await lock?.release(); } catch { /* already gone */ }
    load(true);
  };

  const everything = mine?.files ?? [];
  // Photos shows every picture and video wherever it's kept; Files shows folders.
  const files = useMemo(() => everything.filter(isPic), [everything]);
  const counts = useMemo(() => ({ all: files.length, photo: files.filter((f) => f.kind === "photo").length, video: files.filter((f) => f.kind === "video").length }), [files]);
  const folders = useMemo(() => (mine?.folders ?? []).filter((x) => (folder ? x.startsWith(`${folder}/`) : true) && !x.slice(folder ? folder.length + 1 : 0).includes("/")), [mine, folder]);
  const shown = useMemo(() => {
    const need = q.trim().toLowerCase();
    if (!inFiles) return files.filter((f) => (filter === "all" || f.kind === filter) && (!need || `${f.name} ${f.month ? monthName(f.month) : ""}`.toLowerCase().includes(need)));
    const list = need ? everything.filter((f) => f.name.toLowerCase().includes(need)) : everything.filter((f) => f.folder === folder);
    const ext = (n) => n.slice(n.lastIndexOf(".") + 1).toLowerCase();
    return [...list].sort((a, b) => sort === "new" ? b.mtime - a.mtime : sort === "big" ? b.size - a.size : (sort === "type" ? ext(a.name).localeCompare(ext(b.name)) : 0) || a.name.localeCompare(b.name, undefined, { numeric: true }));
  }, [everything, files, filter, inFiles, folder, q, sort]);
  const setView2 = (m) => { setMode(m); store.set("nx_cloud_view", m); setView(null); setQ(""); setShow(240); endSelect(); };
  const newFolder = async () => {
    const n = window.prompt("Name the new folder");
    if (!n?.trim()) return;
    try { await api("/api/phone/mine/folder", { method: "POST", body: { folder: [folder, n.trim()].filter(Boolean).join("/") } }); setErr(""); await load(true); } catch (e) { setErr(e.message); }
  };
  const moveTo = async (to) => {
    setWorking(true);
    try { const r = await api("/api/phone/mine/move", { method: "POST", body: { paths: selected.map((f) => f.path), folder: to } }); setMsg(`${r.moved} moved to ${to || "Files"}.`); setMoving(false); endSelect(); await load(true); }
    catch (e) { setErr(e.message); } finally { setWorking(false); }
  };
  const removeFolder = async () => {
    const inside = everything.filter((f) => f.folder === folder || f.folder?.startsWith(`${folder}/`));
    if (!window.confirm(`Delete the folder "${folder.split("/").pop()}"${inside.length ? ` and the ${inside.length} file${inside.length === 1 ? "" : "s"} in it? Files go to Recently deleted for 30 days.` : "?"}`)) return;
    setWorking(true);
    try {
      for (let i = 0; i < inside.length; i += 1000) await api("/api/phone/mine/delete", { method: "POST", body: { paths: inside.slice(i, i + 1000).map((f) => f.path) } });
      await api("/api/phone/mine/folder/remove", { method: "POST", body: { folder } });
      setFolder(folder.split("/").slice(0, -1).join("/")); await load(true);
    } catch (e) { setErr(e.message); } finally { setWorking(false); }
  };
  const months = useMemo(() => {
    const m = new Map();
    shown.slice(0, show).forEach((f, i) => m.set(f.month, [...(m.get(f.month) ?? []), [f, i]]));
    return [...m.entries()];
  }, [shown, show]);
  const used = mine?.bytes ?? 0;
  const room = mine?.roomBytes ?? 0;

  const toggle = (p) => setSel((s) => { const n = new Set(s); n.has(p) ? n.delete(p) : n.add(p); return n; });
  const endSelect = () => { setSelecting(false); setSel(new Set()); };

  const remove = async (list) => {
    if (!list.length) return;
    const one = list.length === 1;
    if (!window.confirm(`Delete ${one ? `"${list[0].name}"` : `${list.length} items`}?\n\n${one ? "It goes" : "They go"} to Recently deleted, where you can put ${one ? "it" : "them"} back for 30 days.`)) return;
    setWorking(true);
    try {
      const r = await api("/api/phone/mine/delete", { method: "POST", body: { paths: list.map((f) => f.path) } });
      setMsg(`${r.moved} moved to Recently deleted.`);
      endSelect(); setView(null);
      await load(true);
    } catch (e) { setErr(e.message); } finally { setWorking(false); }
  };
  const renameOne = async (f, name) => {
    try {
      const r = await api("/api/phone/mine/rename", { method: "POST", body: { path: f.path, name } });
      await load(true);
      setMsg(`Renamed to ${r.name}.`);
    } catch (e) { setErr(e.message); throw e; }
  };
  const downloadMany = async (list) => {
    for (const f of list) {
      const a = document.createElement("a"); a.href = fileUrl(f.path, true); a.download = f.name; document.body.appendChild(a); a.click(); a.remove();
      await wait(700);
    }
  };
  const binAct = async (url, body, done) => {
    setWorking(true);
    try { const r = await api(url, { method: "POST", body }); setMsg(done(r)); await load(true); }
    catch (e) { setErr(e.message); } finally { setWorking(false); }
  };

  const safeCount = results.filter((r) => r.state !== "failed").length;
  const failed = results.filter((r) => r.state === "failed");
  const pct = run && run.bytes ? Math.min(100, (run.sentBytes / run.bytes) * 100) : 0;
  const bin = mine?.bin ?? [];
  const selected = shown.filter((f) => sel.has(f.path));

  return (
    <div className="nxa nxa-page" style={{ paddingBottom: 8, maxWidth: 980 }}>
      <div className="nxa-card pb-hero">
        <div className="nxa-card-head" style={{ marginBottom: 10 }}>
          <div><h3>{videosOnly ? "My videos" : inFiles ? "Your files, anywhere" : "Free up space on your phone"}</h3>
            <p className="nxa-sub">{inFiles ? "Documents, music, anything. Open them on any device." : videosOnly ? "The videos you've saved play here on any device." : "Save photos and videos here, then delete them from your phone."} Only you can see them in SaveState.</p></div>
          {!videosOnly && <div className="nxa-tabs" style={{ minWidth: 190 }}><button className={!inFiles ? "on" : ""} aria-pressed={!inFiles} onClick={() => setView2("photos")}>Photos</button><button className={inFiles ? "on" : ""} aria-pressed={inFiles} onClick={() => setView2("files")}>Files</button></div>}
        </div>
        {mine && <div style={{ marginBottom: 14 }}><StorageMeter used={mine.usedBytes ?? used} quota={mine.quotaBytes ?? 1024 ** 4} /></div>}

        <input ref={pickDoc} type="file" multiple hidden onChange={(e) => { const l = [...e.target.files]; e.target.value = ""; backup(l); }} />
        <input ref={pick} type="file" multiple hidden accept="image/*,video/*,image/heic,image/heif,.heic,.heif,.mov,.mp4"
          onChange={(e) => { const l = [...e.target.files]; e.target.value = ""; backup(l); }} />
        {!run ? (
          <div className={`pb-drop${over ? " over" : ""}`} role="button" tabIndex={0}
            onClick={() => room > 0 && (inFiles ? pickDoc : pick).current?.click()} onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && room > 0) { e.preventDefault(); (inFiles ? pickDoc : pick).current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); if (room > 0) backup(e.dataTransfer.files); }}
            aria-disabled={room === 0} style={room === 0 && mine ? { opacity: .5, cursor: "not-allowed" } : undefined}>
            <span style={{ color: "var(--hot)" }}><Ico name="upload" size={34} /></span>
            <b>{inFiles ? `Add files${folder ? ` to ${folder.split("/").pop()}` : ""}` : videosOnly ? "Add videos" : "Choose photos and videos"}</b>
            <span className="nxa-sub" style={{ margin: 0 }}>{inFiles ? "Tap here to choose" : "Tap here and pick from your camera roll"}{typeof window !== "undefined" && window.matchMedia?.("(pointer:fine)").matches ? ", or drop files here" : ""}. Anything already saved is skipped.</span>
          </div>
        ) : (
          <div style={{ background: "rgba(0,0,0,.25)", borderRadius: 14, padding: 14 }}>
            <div className="nxa-row" style={{ justifyContent: "space-between", fontSize: 14 }}>
              <b>Backing up: {run.done} of {run.total}</b><span className="nxa-dim">{size(run.sentBytes)} of {size(run.bytes)}</span>
            </div>
            <div className="nxa-progress" style={{ margin: "10px 0" }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
            <p className="nxa-sub" style={{ margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}><Icon name="spinner" size={12} /> {run.current}{run.note ? ` · ${run.note}` : ""}</p>
            <p className="nxa-faint" style={{ fontSize: 12, margin: "6px 0 10px" }}>Keep this page open and the screen on until it finishes. If it stops, choose the same photos again: anything already saved is skipped.</p>
            <button className="nxa-btn" onClick={() => { stop.current = true; }}><Icon name="x" /> Stop after this file</button>
          </div>
        )}
        {mine && room === 0 && <div style={{ marginTop: 10 }}><Note kind="warn">{mine.hostFull ? "SaveState is out of space for new uploads right now. Everything you've saved is safe." : <>Your storage is full. Everything you've saved is safe. <button className="nxa-link" onClick={() => goTab("plans")}>See plans</button></>}</Note></div>}
        {err && <div style={{ marginTop: 10 }}><Note kind="bad">{err}</Note></div>}

        {!run && results.length > 0 && (
          <div style={{ marginTop: 14 }}>
            {failed.length === 0
              ? <Note kind="ok"><b>All {safeCount} are saved and checked.</b> {inFiles ? "They're on every device you sign in to." : "You can delete them from your phone. (In the Photos app, also empty \"Recently Deleted\" to get the space back.)"}</Note>
              : <Note kind="warn"><b>{safeCount} of {results.length} are saved and checked</b> and safe to delete from your phone. <b>{failed.length} did not finish: keep {failed.length === 1 ? "it" : "them"} on your phone</b> and choose {failed.length === 1 ? "it" : "them"} again.</Note>}
            <details style={{ marginTop: 8 }}>
              <summary className="nxa-sub" style={{ cursor: "pointer" }}>Show each file</summary>
              <div className="nxa-list" style={{ marginTop: 8, maxHeight: 300, overflow: "auto" }}>
                {results.map((r, i) => (
                  <div key={i} className="nxa-row" style={{ justifyContent: "space-between", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name} <span className="nxa-faint">{size(r.size)}</span></span>
                    {r.state === "failed"
                      ? <span className="nxa-pill bad" title={r.why}><Icon name="alert" size={11} /> Keep on phone</span>
                      : <span className="nxa-pill ok"><Icon name="check" size={11} /> {r.state === "already" ? "Already saved" : "Saved"} · safe to delete</span>}
                  </div>
                ))}
              </div>
            </details>
            {failed.length > 0 && <p className="nxa-faint" style={{ fontSize: 12 }}>Why: {[...new Set(failed.map((f) => f.why))].slice(0, 3).join(" · ")}</p>}
          </div>
        )}
      </div>

      <div className="nxa-card">
        <div className="pb-tools">
          {inFiles ? (
            <div className="nxa-row" style={{ gap: 6, flexWrap: "wrap", flex: 1 }}>
              <input className="nxa-input sm" style={{ flex: "1 1 160px", width: "auto" }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything" aria-label="Search your files" />
              <select className="nxa-input sm" style={{ width: "auto" }} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort"><option value="name">Name</option><option value="new">Newest</option><option value="big">Biggest</option><option value="type">Type</option></select>
              <button className="nxa-btn sm" aria-pressed={tiles} onClick={() => { store.set("nx_cloud_tiles", tiles ? "" : "1"); setTiles(!tiles); }}>{tiles ? "List" : "Grid"}</button>
              <button className="nxa-btn sm" onClick={newFolder}><Icon name="folder" /> New folder</button>
            </div>
          ) : videosOnly ? <span className="nxa-dim">{counts.video} video{counts.video === 1 ? "" : "s"}</span> : <div className="nxa-row" style={{ gap: 6, flexWrap: "wrap" }}>
            {[["all", "All"], ["photo", "Photos"], ["video", "Videos"]].map(([k, l]) => (
              <button key={k} className={`pb-chip${filter === k ? " on" : ""}`} onClick={() => { setFilter(k); setShow(240); }}>{l} {counts[k]}</button>
            ))}
            {files.length > 0 && <input className="nxa-input sm" style={{ flex: "1 1 150px", width: "auto", maxWidth: 260 }} value={q} onChange={(e) => { setQ(e.target.value); setShow(240); }} placeholder="Name or month" aria-label="Search your photos" />}
          </div>}
          <div className="nxa-row" style={{ gap: 6 }}>
            {shown.length > 0 && (selecting
              ? <button className="nxa-btn sm" onClick={endSelect}>Done</button>
              : <button className="nxa-btn sm" onClick={() => setSelecting(true)}><Icon name="check" /> Select</button>)}
            <button className="nxa-btn sm" onClick={() => load(true)} aria-label="Refresh"><Icon name="refresh" /></button>
          </div>
        </div>
        {msg && <div style={{ marginBottom: 10 }}><Note kind="ok">{msg}</Note></div>}

        {!mine ? <p className="nxa-sub"><Icon name="spinner" /> Loading…</p>
          : inFiles ? (
            <>
              {!q && folder && <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", padding: "4px 0 10px" }}>
                <div className="nxa-row nxa-wrap" style={{ gap: 6 }}><button className="nxa-link" onClick={() => { setFolder(""); endSelect(); }}>Files</button>
                  {folder.split("/").map((p, i, a) => <React.Fragment key={i}><span className="nxa-faint">›</span>{i === a.length - 1 ? <b>{p}</b> : <button className="nxa-link" onClick={() => { setFolder(a.slice(0, i + 1).join("/")); endSelect(); }}>{p}</button>}</React.Fragment>)}</div>
                <button className="nxa-btn sm danger" disabled={working} onClick={removeFolder}><Icon name="trash" /> Delete folder</button></div>}
              <div className={tiles ? "pb-tiles" : undefined}>{!q && folders.map((x) => <button key={x} className="pb-file" onClick={() => { setFolder(x); endSelect(); }}><span className="pb-ic" style={{ color: "var(--acc)" }}><Icon name="folder" size={20} /></span><span className="pb-t"><b>{x.split("/").pop()}</b></span><Ico name="right" /></button>)}
              {shown.slice(0, show).map((f, i) => (
                <button key={f.path} className={`pb-file${sel.has(f.path) ? " sel" : ""}`} aria-pressed={selecting ? sel.has(f.path) : undefined} onClick={() => selecting ? toggle(f.path) : setView(i)}>
                  <span className="pb-ic"><Thumb f={f} thumbs={mine.thumbs} /></span>
                  <span className="pb-t"><b>{f.name}</b><span className="nxa-faint" style={{ fontSize: 12.5 }}>{size(f.size)} · {dateOf(f)}{q && f.folder ? ` · ${f.folder}` : ""}</span></span>
                  {selecting && sel.has(f.path) && <Icon name="check" />}
                </button>))}</div>
              {!shown.length && !(folders.length && !q) && <p className="nxa-sub" style={{ textAlign: "center", padding: "26px 10px" }}>{q ? "Nothing called that." : folder ? "This folder is empty." : "No files yet. Add some above."}</p>}
            </>)
          : !shown.length ? (
            <div style={{ display: "grid", justifyItems: "center", textAlign: "center", padding: "28px 10px" }} className="nxa-sub">
              <Ico name="image" size={36} /><p style={{ margin: "8px 0 0" }}>{q ? "Nothing matches that." : files.length ? "Nothing of this kind yet." : "Nothing saved yet. Choose some photos above to start."}</p>
            </div>)
          : months.map(([m, list]) => (
            <section key={m}>
              <div className="pb-month">
                <b>{monthName(m)}</b>
                {selecting
                  ? <button className="nxa-btn sm" style={{ padding: "2px 8px" }} onClick={() => setSel((s) => { const n = new Set(s); const all = list.every(([f]) => n.has(f.path)); list.forEach(([f]) => all ? n.delete(f.path) : n.add(f.path)); return n; })}>
                      {list.every(([f]) => sel.has(f.path)) ? "Unselect month" : "Select month"}</button>
                  : <span className="nxa-dim">{list.length}</span>}
              </div>
              <div className="pb-grid">
                {list.map(([f, i]) => (
                  <button key={f.path} className={`pb-tile${sel.has(f.path) ? " sel" : ""}`} title={`${f.name} · ${size(f.size)}`}
                    onClick={() => selecting ? toggle(f.path) : setView(i)} aria-label={f.name} aria-pressed={selecting ? sel.has(f.path) : undefined}>
                    <Thumb f={f} thumbs={mine.thumbs} />
                    {f.kind === "video" && <span className="pb-badge"><Ico name="play" size={10} /> Video</span>}
                    {f.verified && !selecting && <span className="pb-ok" title="Saved and checked"><Icon name="check" size={11} /></span>}
                    {selecting && <span className="pb-tick">{sel.has(f.path) && <Icon name="check" size={12} />}</span>}
                  </button>
                ))}
              </div>
            </section>
          ))}
        {shown.length > show && <button className="nxa-btn" style={{ width: "100%", justifyContent: "center" }} onClick={() => setShow((n) => n + 240)}>Show more ({shown.length - show} left)</button>}

        {selecting && (
          <div className="pb-bar">
            <b>{sel.size} selected</b>
            <div className="nxa-row" style={{ gap: 6, flexWrap: "wrap" }}>
              <button className="nxa-btn sm" onClick={() => setSel(new Set(shown.map((f) => f.path)))}>Select all {shown.length}</button>
              <button className="nxa-btn sm" disabled={!selected.length || working} onClick={() => setMoving(!moving)}><Icon name="folder" /> Move</button>
              <button className="nxa-btn sm" disabled={!selected.length} onClick={() => downloadMany(selected)}><Icon name="down" /> Download</button>
              <button className="nxa-btn sm danger" disabled={!selected.length || working} onClick={() => remove(selected)}>{working ? <Icon name="spinner" /> : <Icon name="trash" />} Delete</button>
            </div>
            {moving && selected.length > 0 && <div className="nxa-row nxa-wrap" style={{ width: "100%", gap: 6, maxHeight: 180, overflow: "auto" }}><span className="nxa-dim">Move to:</span>
              {["", ...(mine?.folders ?? [])].map((x) => <button key={x} className="nxa-btn sm" disabled={working} onClick={() => moveTo(x)}>{x || "Files"}</button>)}</div>}
          </div>
        )}
      </div>

      {bin.length > 0 && (
        <div className="nxa-card">
          <div className="nxa-card-head">
            <div><h3>Recently deleted</h3><p className="nxa-sub">{bin.length} item{bin.length === 1 ? "" : "s"}, {size(bin.reduce((n, b) => n + b.size, 0))}. Kept for 30 days, then deleted for good.</p></div>
            <button className="nxa-btn sm" onClick={() => setBinOpen(!binOpen)}>{binOpen ? "Hide" : "Show"}</button>
          </div>
          {binOpen && (
            <>
              <div className="pb-grid">
                {bin.map((b) => (
                  <div key={b.id} className="pb-tile" style={{ cursor: "default" }} title={b.name}>
                    <Thumb f={b} thumbs={mine.thumbs} bin />
                    <span className="pb-badge">{Math.max(0, Math.ceil((b.expires - Date.now()) / 86400000))} days</span>
                    <span style={{ position: "absolute", right: 4, top: 4, display: "flex", gap: 4 }}>
                      <button className="pb-iconbtn" style={{ padding: 5 }} title="Put back" aria-label={`Put back ${b.name}`} disabled={working}
                        onClick={() => binAct("/api/phone/mine/restore", { ids: [b.id] }, () => `${b.name} is back.`)}><Ico name="restore" size={14} /></button>
                      <button className="pb-iconbtn danger" style={{ padding: 5 }} title="Delete for good" aria-label={`Delete ${b.name} for good`} disabled={working}
                        onClick={() => window.confirm(`Delete "${b.name}" for good? This can't be undone.`) && binAct("/api/phone/mine/purge", { ids: [b.id] }, () => `${b.name} deleted for good.`)}><Icon name="trash" size={14} /></button>
                    </span>
                  </div>
                ))}
              </div>
              <div className="nxa-row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button className="nxa-btn sm" disabled={working} onClick={() => binAct("/api/phone/mine/restore", { ids: bin.map((b) => b.id) }, (r) => `${r.restored} put back.`)}><Ico name="restore" /> Put all back</button>
                <button className="nxa-btn sm danger" disabled={working} onClick={() => window.confirm(`Delete all ${bin.length} for good? This can't be undone.`) && binAct("/api/phone/mine/purge", { all: true }, (r) => `${r.deleted} deleted for good.`)}><Icon name="trash" /> Empty</button>
              </div>
            </>
          )}
        </div>
      )}

      <details className="nxa-card">
        <summary style={{ cursor: "pointer", fontWeight: 600 }}>How your files are kept</summary>
        <ul className="nxa-sub" style={{ margin: "10px 0 0", paddingLeft: 18, lineHeight: 1.6, listStyle: "disc", display: "grid", gap: 6 }}>
          <li>Each file is sent in pieces, and every piece is checked on arrival. Then the host reads the whole saved file back and checks it again. Only after that does it say "safe to delete".</li>
          <li>Nothing is ever overwritten. Two different photos with the same name are both kept.</li>
          <li>Files are kept on SaveState's own disks in South Africa, with a second copy on another disk made soon after you upload. Both disks are in one place, so keep another copy of anything you could never replace.</li>
          <li>Only you can see them in SaveState. They are not encrypted on the disks, so the person who runs SaveState could technically open them.</li>
          <li>Your phone doesn't upload in the background: keep this page open while it works.</li>
          <li>Deleting here first moves things to Recently deleted for 30 days.</li>
          <li>iPhones sometimes hand over a converted copy (a JPG instead of HEIC, or a smaller video). Before deleting a whole camera roll, back up one video and open it here to check you're happy with the quality.</li>
        </ul>
      </details>

      {view != null && shown[view] && (
        <Viewer list={shown} index={view} thumbs={mine?.thumbs} onIndex={setView} onClose={() => setView(null)}
          onRename={renameOne} onDelete={remove} />
      )}
    </div>
  );
}
