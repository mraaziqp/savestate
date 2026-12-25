// What the upload is doing: the full panel on My Cloud, and a small bar over
// every other page (cloudUpload.js does the sending).
import React, { useState, useEffect } from "react";
import { useStyles, Icon, Note, goTab } from "./lib.jsx";
import { uploads, cancelUploads, clearUploads, retryFailed, resumeUploads } from "./cloudUpload.js";

const size = (n) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : n >= 1024 ** 2 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${Math.max(n ? 1 : 0, Math.round(n / 1024))} KB`;
const time = (s) => s < 60 ? "less than a minute left" : s < 3600 ? `about ${Math.round(s / 60)} min left` : `about ${(s / 3600).toFixed(1)} hours left`;
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

const CSS = `
.upb{position:fixed;z-index:4000;right:16px;bottom:16px;width:min(380px,calc(100vw - 24px));background:rgba(20,22,40,.97);border:1px solid rgba(168,85,247,.45);border-radius:16px;padding:12px 14px;box-shadow:0 12px 34px rgba(0,0,0,.5);color:#fff;font-size:14px}
@media(max-width:767px){.upb{left:12px;right:12px;width:auto;bottom:calc(84px + env(safe-area-inset-bottom))}}
.upb-row{display:flex;align-items:center;gap:10px;justify-content:space-between}
.upb-open{flex:1;min-width:0;background:none;border:0;color:inherit;text-align:left;padding:0;cursor:pointer;min-height:44px}
.upb-open b,.upb-open span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.upb-open span{font-size:12.5px;opacity:.75}
.up-track{height:10px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden}
.up-track i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#7c3aed,#22d3ee);transition:width .3s linear}
.up-track.sm{height:4px;margin-top:5px}
.up-box{background:rgba(0,0,0,.25);border-radius:14px;padding:14px;margin-top:12px}
.up-pct{font-size:30px;font-weight:800;line-height:1.1;font-variant-numeric:tabular-nums}
.up-facts{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px;opacity:.8;margin:8px 0 0;font-variant-numeric:tabular-nums}
.up-list{margin-top:12px;max-height:300px;overflow:auto}
.up-item{padding:8px 0;border-top:1px solid var(--line);font-size:13px}
.up-item>div:first-child{display:flex;justify-content:space-between;gap:8px;align-items:center}
.up-item .n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.up-item .s{flex:none;font-variant-numeric:tabular-nums}
`;
function useCss() {
  useStyles();
  useEffect(() => {
    if (document.getElementById("up-css")) return;
    const el = document.createElement("style"); el.id = "up-css"; el.textContent = CSS; document.head.appendChild(el);
  }, []);
}
export function useUploads() {
  const [s, set] = useState(uploads.get());
  useEffect(() => { set(uploads.get()); return uploads.subscribe(set); }, []);
  return s;
}
let pages = 0;
/** My Cloud is open and shows the panel, so the small bar isn't needed. */
export function pageShowsUploads() {
  pages++; window.dispatchEvent(new Event("nx-up-page"));
  return () => { pages--; window.dispatchEvent(new Event("nx-up-page")); };
}

const figures = (up) => {
  const saved = up.jobs.filter((j) => j.state === "saved" || j.state === "already").length;
  const failed = up.jobs.filter((j) => j.state === "failed");
  const pct = up.bytes ? Math.min(100, (up.sent / up.bytes) * 100) : up.jobs.length ? (saved / up.jobs.length) * 100 : 0;
  // 100% means every file is confirmed saved, not just sent.
  return { saved, failed, total: up.jobs.length, pct: saved + failed.length < up.jobs.length ? Math.min(99, Math.floor(pct)) : 100 };
};
const Track = ({ pct, small }) => <div className={`up-track${small ? " sm" : ""}`} role="progressbar" aria-label="Upload progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${pct}%` }} /></div>;
const askCancel = (f) => { if (window.confirm(`Cancel this upload?\n\n${f.saved ? `${plural(f.saved, "file")} already saved will stay in SaveState. ` : ""}The rest won't be sent.`)) cancelUploads(); };

function Item({ j }) {
  let live = 0; for (const n of j.live.values()) live += n;
  const pct = j.size ? Math.min(100, Math.floor(((j.got + live) / j.size) * 100)) : 0;
  return (
    <div className="up-item">
      <div>
        <span className="n">{j.name} <span className="nxa-faint">{size(j.size)}</span></span>
        {j.state === "saved" || j.state === "already" ? <span className="nxa-pill ok s"><Icon name="check" size={11} /> {j.state === "already" ? "Already saved" : "Saved"}</span>
          : j.state === "failed" ? <span className="nxa-pill bad s"><Icon name="alert" size={11} /> Keep on phone</span>
          : j.state === "checking" ? <span className="s"><Icon name="spinner" size={12} /> Checking</span>
          : j.state === "sending" ? <span className="s">{pct}%</span>
          : <span className="nxa-faint s">Waiting</span>}
      </div>
      {j.state === "sending" && <Track pct={pct} small />}
      {j.state === "failed" && <div className="nxa-faint">{j.why}</div>}
    </div>
  );
}
const ORDER = { sending: 0, checking: 0, failed: 1, waiting: 2, saved: 3, already: 3 };

export function UploadPanel({ up, files, onAdd }) {
  useCss();
  const f = figures(up);
  const again = up.left && <div style={{ marginTop: 12 }}><Note kind="warn"><b>{plural(up.left.count, "file")} didn't finish last time</b> ({up.left.names.join(", ")}{up.left.count > up.left.names.length ? "…" : ""}). Choose {up.left.count === 1 ? "it" : "them"} again to carry on: anything already sent is kept.
    <span className="nxa-row nxa-wrap" style={{ gap: 6, marginTop: 8 }}><button className="nxa-btn sm primary" onClick={onAdd}>Choose again</button>{!up.running && <button className="nxa-btn sm" onClick={cancelUploads}>Cancel</button>}</span></Note></div>;
  if (!f.total) return <>{again}{up.error && <div style={{ marginTop: 10 }}><Note kind="bad">{up.error}</Note></div>}</>;
  const list = [...up.jobs].sort((a, b) => ORDER[a.state] - ORDER[b.state]).slice(0, 150);
  return (
    <>
      {again}
      <div className="up-box">
        {up.running ? (
          <>
            <div className="nxa-row" style={{ justifyContent: "space-between", alignItems: "flex-end", marginBottom: 8 }}>
              <span className="up-pct">{f.pct}%</span><b>{f.saved} of {f.total} saved</b>
            </div>
            <Track pct={f.pct} />
            <div className="up-facts"><span>{size(up.sent)} of {size(up.bytes)}</span>{up.speed > 1000 && !up.note && <span>{size(up.speed)} a second</span>}{up.eta != null && !up.note && <span>{time(up.eta)}</span>}{f.failed.length > 0 && <span>{f.failed.length} failed</span>}</div>
            {up.note && <p className="nxa-sub" role="status" style={{ margin: "8px 0 0" }}><Icon name="spinner" size={12} /> {up.note}</p>}
            <p className="nxa-faint" style={{ fontSize: 12.5, margin: "10px 0" }}>You can use the rest of SaveState meanwhile. On a phone, keep SaveState open on the screen: the phone pauses it when you switch apps or close it, and it carries on when you come back.</p>
            <div className="nxa-row nxa-wrap" style={{ gap: 8 }}>
              <button className="nxa-btn" onClick={onAdd}><Icon name="plus" /> Add more</button>
              <button className="nxa-btn danger" onClick={() => askCancel(f)}><Icon name="x" /> Cancel upload</button>
            </div>
          </>
        ) : (
          <>
            {up.error ? <Note kind="bad">{up.error}</Note>
              : f.failed.length ? <Note kind="warn"><b>{f.saved} of {f.total} are saved and checked.</b> {plural(f.failed.length, "file")} did not finish: keep {f.failed.length === 1 ? "it" : "them"} on your phone.</Note>
              : <Note kind="ok"><b>{f.total === 1 ? "It's" : `All ${f.total} are`} saved and checked.</b> {files ? "Open on every device you sign in to." : "You can delete them from your phone. (In the Photos app, also empty \"Recently Deleted\" to get the space back.)"}</Note>}
            <div className="nxa-row nxa-wrap" style={{ gap: 8, marginTop: 10 }}>
              {f.failed.length > 0 && <button className="nxa-btn primary" onClick={retryFailed}><Icon name="refresh" /> Try those again</button>}
              <button className="nxa-btn" onClick={clearUploads}>Clear this list</button>
            </div>
          </>
        )}
        <div className="up-list">{list.map((j) => <Item key={j.id} j={j} />)}{up.jobs.length > list.length && <p className="nxa-faint">and {up.jobs.length - list.length} more</p>}</div>
      </div>
    </>
  );
}

/** Mounted once over the whole app. */
export function UploadBar() {
  useCss();
  const up = useUploads();
  const [onPage, setOnPage] = useState(pages > 0);
  useEffect(() => {
    const f = () => setOnPage(pages > 0); f();
    window.addEventListener("nx-up-page", f);
    void resumeUploads();
    return () => window.removeEventListener("nx-up-page", f);
  }, []);
  const f = figures(up);
  if (onPage || (!f.total && !up.left)) return null;
  const open = () => goTab("phonebackup");
  return (
    <div className="nxa upb" role="status">
      <div className="upb-row">
        <button className="upb-open" onClick={open}>
          <b>{up.running ? `Uploading: ${f.saved} of ${f.total} saved` : up.error ? "Upload stopped" : !f.total ? `${plural(up.left.count, "file")} still to upload` : f.failed.length ? `${plural(f.failed.length, "file")} didn't upload` : `${plural(f.saved, "file")} saved`}</b>
          <span>{up.running ? up.note || `${f.pct}%${up.eta != null ? ` · ${time(up.eta)}` : ""}` : up.error || (!f.total ? "Tap to choose them again" : "Tap to see them")}</span>
        </button>
        {up.running ? <button className="nxa-btn sm danger" onClick={() => askCancel(f)}>Cancel</button>
          : <button className="nxa-btn sm" aria-label={f.total ? "Close" : "Cancel"} onClick={f.total ? clearUploads : cancelUploads}><Icon name="x" /></button>}
      </div>
      {up.running && <div style={{ marginTop: 8 }}><Track pct={f.pct} /></div>}
    </div>
  );
}
