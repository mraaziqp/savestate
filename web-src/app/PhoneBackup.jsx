// Phone backup: save a phone's photos and videos to the host, privately, and
// say plainly which ones are safe to delete from the phone.
//
// Every 8 MB piece carries a SHA-256 fingerprint the server checks, and the
// server reads the finished file back before it answers "saved"
// (server/phone-backup.ts). A file already saved is recognised and skipped,
// so picking the whole camera roll again only sends what is new; that is
// also how a backup interrupted by a locked screen carries on.
import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { useStyles, api, Icon, Note, token } from "./lib.jsx";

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

export function PhoneBackup() {
  useStyles();
  const [mine, setMine] = useState(null);
  const [err, setErr] = useState("");
  const [run, setRun] = useState(null);     // { total, done, bytes, sentBytes, current, note }
  const [results, setResults] = useState([]); // { name, size, state: saved|already|failed, why }
  const [open, setOpen] = useState(null);
  const stop = useRef(false);
  const pick = useRef(null);

  const load = useCallback(async (fresh) => {
    try { setMine(await api(`/api/phone/mine${fresh ? "?fresh=1" : ""}`)); setErr(""); }
    catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const backup = async (list) => {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    stop.current = false;
    setResults([]); setErr("");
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
        const start = await attempt(() => api("/api/phone/mine/start", { method: "POST", body: { name: f.name, size: f.size, lastModified: f.lastModified, firstHash: first } }), (m) => note(f.name, m));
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
        if (e.status === 507) { setErr(e.message); break; }
      }
      setResults([...out]);
    }
    setResults([...out]);
    setRun(null);
    try { await lock?.release(); } catch { /* already gone */ }
    load(true);
  };

  const safeCount = results.filter((r) => r.state !== "failed").length;
  const failed = results.filter((r) => r.state === "failed");
  const months = useMemo(() => {
    const m = new Map();
    for (const f of mine?.files ?? []) m.set(f.month, [...(m.get(f.month) ?? []), f]);
    return [...m.entries()];
  }, [mine]);
  const pct = run && run.bytes ? Math.min(100, (run.sentBytes / run.bytes) * 100) : 0;

  return (
    <div className="nxa nxa-page" style={{ paddingBottom: 8, maxWidth: 760 }}>
      <div className="nxa-card">
        <div className="nxa-card-head">
          <div><h3>Phone backup</h3>
            <p className="nxa-sub">Save your photos and videos to SaveState, then free up space on your phone. Only you can see them here.</p></div>
        </div>
        {mine && <p className="nxa-sub" style={{ margin: "0 0 12px" }}>
          <Icon name="check" size={13} /> {mine.count} item{mine.count === 1 ? "" : "s"} saved ({size(mine.bytes)}) · room for about {size(mine.roomBytes)} more</p>}

        <input ref={pick} type="file" multiple hidden accept="image/*,video/*,image/heic,image/heif,.heic,.heif,.mov,.mp4"
          onChange={(e) => { const l = e.target.files; e.target.value = ""; backup(l); }} />
        {!run ? (
          <button className="nxa-btn primary" style={{ width: "100%", justifyContent: "center", padding: "16px 12px", fontSize: 16 }}
            onClick={() => pick.current?.click()} disabled={mine?.roomBytes === 0}>
            <Icon name="plus" /> Choose photos and videos to back up</button>
        ) : (
          <div>
            <div className="nxa-row" style={{ justifyContent: "space-between", fontSize: 13 }}>
              <b>{run.done} of {run.total} done</b><span className="nxa-dim">{size(run.sentBytes)} of {size(run.bytes)}</span>
            </div>
            <div className="nxa-progress" style={{ margin: "8px 0" }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>
            <p className="nxa-sub" style={{ margin: 0 }}><Icon name="spinner" size={12} /> {run.current}{run.note ? ` · ${run.note}` : ""}</p>
            <p className="nxa-faint" style={{ fontSize: 12, margin: "6px 0 10px" }}>Keep this page open and the screen on until it finishes. If it stops, choose the same photos again: anything already saved is skipped.</p>
            <button className="nxa-btn" onClick={() => { stop.current = true; }}><Icon name="x" /> Stop after this file</button>
          </div>
        )}
        {mine?.roomBytes === 0 && <Note kind="bad">The host has no room left for backups. Ask the host to free some space.</Note>}
        {err && <div style={{ marginTop: 10 }}><Note kind="bad">{err}</Note></div>}

        {!run && results.length > 0 && (
          <div style={{ marginTop: 14 }}>
            {failed.length === 0
              ? <Note kind="ok"><b>All {safeCount} are saved and checked.</b> You can delete them from your phone. (In the Photos app, also empty "Recently Deleted" to get the space back.)</Note>
              : <Note kind="warn"><b>{safeCount} of {results.length} are saved and checked</b> and safe to delete from your phone. <b>{failed.length} did not finish: keep {failed.length === 1 ? "it" : "them"} on your phone</b> and choose {failed.length === 1 ? "it" : "them"} again.</Note>}
            <div className="nxa-list" style={{ marginTop: 10, maxHeight: 320, overflow: "auto" }}>
              {results.map((r, i) => (
                <div key={i} className="nxa-row" style={{ justifyContent: "space-between", gap: 8, padding: "6px 0", borderBottom: "1px solid var(--line)", fontSize: 13 }}>
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name} <span className="nxa-faint">{size(r.size)}</span></span>
                  {r.state === "failed"
                    ? <span className="nxa-pill bad" title={r.why}><Icon name="alert" size={11} /> Keep on phone</span>
                    : <span className="nxa-pill ok"><Icon name="check" size={11} /> {r.state === "already" ? "Already saved" : "Saved"} · safe to delete</span>}
                </div>
              ))}
            </div>
            {failed.length > 0 && <p className="nxa-faint" style={{ fontSize: 12 }}>Why: {[...new Set(failed.map((f) => f.why))].slice(0, 3).join(" · ")}</p>}
          </div>
        )}
      </div>

      <div className="nxa-card">
        <div className="nxa-card-head"><div><h3>Saved on SaveState</h3>
          <p className="nxa-sub">Tap a month to see what's there. Open or download anything, any time.</p></div>
          <button className="nxa-btn" onClick={() => load(true)}><Icon name="refresh" /> Refresh</button></div>
        {!mine ? <p className="nxa-sub"><Icon name="spinner" /> Loading…</p>
          : !months.length ? <p className="nxa-sub">Nothing saved yet.</p>
          : months.map(([m, files]) => (
            <div key={m} style={{ borderTop: "1px solid var(--line)" }}>
              <button className="nxa-btn" style={{ width: "100%", justifyContent: "space-between", border: 0, background: "none", padding: "10px 0" }} onClick={() => setOpen(open === m ? null : m)}>
                <b>{monthName(m)}</b><span className="nxa-dim">{files.length} · {size(files.reduce((n, f) => n + f.size, 0))} <Icon name={open === m ? "x" : "down"} size={12} /></span>
              </button>
              {open === m && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(96px, 1fr))", gap: 6, paddingBottom: 12 }}>
                  {files.map((f) => (
                    <a key={f.path} href={fileUrl(f.path)} target="_blank" rel="noreferrer" title={`${f.name} · ${size(f.size)}`}
                      style={{ position: "relative", aspectRatio: "1", borderRadius: 8, overflow: "hidden", background: "rgba(255,255,255,.05)", display: "grid", placeItems: "center", color: "inherit", textDecoration: "none" }}>
                      {f.kind === "photo"
                        ? <img src={fileUrl(f.path)} alt={f.name} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={(e) => { e.currentTarget.style.display = "none"; }} />
                        : <span style={{ textAlign: "center", fontSize: 11, padding: 4 }}><Icon name={f.kind === "video" ? "film" : "folder"} size={22} /><br />{f.name}</span>}
                      {f.verified && <span style={{ position: "absolute", right: 4, bottom: 4, background: "rgba(0,0,0,.6)", borderRadius: 999, padding: 2, color: "var(--ok)" }} title="Saved and checked"><Icon name="check" size={11} /></span>}
                    </a>
                  ))}
                </div>
              )}
            </div>
          ))}
      </div>

      <div className="nxa-card">
        <h3 style={{ marginTop: 0 }}>How it keeps your photos safe</h3>
        <ul className="nxa-sub" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.6, listStyle: "disc", display: "grid", gap: 6 }}>
          <li>Each file is sent in pieces, and every piece is checked on arrival. Then the host reads the whole saved file back and checks it again. Only after that does it say "safe to delete".</li>
          <li>Nothing is ever overwritten. Two different photos with the same name are both kept.</li>
          <li>They are kept on the host's computer, not on Google or iCloud. Only you can see them in SaveState.</li>
          <li>iPhones sometimes hand over a converted copy (a JPG instead of HEIC, or a smaller video). Before deleting a whole camera roll, back up one video and open it here to check you're happy with the quality.</li>
        </ul>
      </div>
    </div>
  );
}
