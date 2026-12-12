// Get the app: every SaveState download in one place, read from the release
// manifest (/api/downloads/manifest, written by scripts/release/release.mjs).
// A download button appears only for a file the release check built and
// verified; versions, sizes and checksums come from the manifest, never from
// labels in this file. Replaces the old AppDownloadPage pop-up (build.mjs).
import React, { useState, useEffect, useMemo } from "react";
import { useStyles, Icon, Note } from "./lib.jsx";

const size = (n) => !n ? "" : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

/** The visitor's platform from the browser; "" when unsure. */
export function detectPlatform(ua = typeof navigator !== "undefined" ? navigator.userAgent : "", touch = typeof navigator !== "undefined" ? navigator.maxTouchPoints : 0) {
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touch > 1)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux|X11|CrOS/i.test(ua)) return "linux";
  if (/Macintosh/i.test(ua)) return "mac";
  return "";
}

// What each platform needs, in plain words. Versions and files come from the manifest.
const GUIDE = {
  windows: {
    label: "Windows", icon: "chip",
    items: ["windows-desktop", "windows-host"],
  },
  android: { label: "Android", icon: "chip", items: ["android"] },
  ios: { label: "iPhone & iPad", icon: "chip", items: ["ios-web"] },
  linux: { label: "Linux", icon: "chip", items: ["linux-desktop"] },
  web: { label: "Any browser", icon: "link", items: ["web"] },
  vita: { label: "PS Vita", icon: "game", items: ["vita"] },
};
const ORDER = ["windows", "android", "ios", "linux", "web", "vita"];

function Checksum({ value }) {
  const [copied, setCopied] = useState(false);
  if (!value) return null;
  return (
    <div style={{ fontSize: 11, marginTop: 6, wordBreak: "break-all" }} className="nxa-faint">
      SHA-256: <code>{value}</code>{" "}
      <button className="nxa-link" style={{ fontSize: 11 }} onClick={() => { try { navigator.clipboard.writeText(value); setCopied(true); } catch { /* no clipboard */ } }}>{copied ? "copied" : "copy"}</button>
    </div>
  );
}

function Item({ it }) {
  const [open, setOpen] = useState(false);
  const ready = it.status === "verified" && (it.url || it.kind === "web");
  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 12, padding: 14, display: "grid", gap: 8 }}>
      <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <b>{it.title}</b>
          <div className="nxa-sub" style={{ margin: "2px 0 0", fontSize: 12.5 }}>{it.summary}</div>
        </div>
        {it.kind === "web"
          ? <a className="nxa-btn primary" href="/" onClick={(e) => { e.preventDefault(); window.location.href = "/"; }}><Icon name="link" /> Open SaveState</a>
          : ready
            ? <a className="nxa-btn primary" href={it.url} download><Icon name="down" /> Download{it.size ? ` (${size(it.size)})` : ""}</a>
            : <span className="nxa-pill warn">{it.status === "not-built" ? "Not available yet" : "Being checked"}</span>}
      </div>
      <div className="nxa-row nxa-wrap" style={{ gap: 6 }}>
        {it.version && <span className="nxa-pill">Version {it.version}</span>}
        {it.date && <span className="nxa-pill">{it.date}</span>}
        {it.arch && <span className="nxa-pill">{it.arch}</span>}
        {it.type && <span className="nxa-pill">{it.type}</span>}
        <span className={`nxa-pill ${it.compat === "tested" ? "ok" : it.compat === "untested" ? "warn" : ""}`}>{it.compatText}</span>
      </div>
      <button className="nxa-link" style={{ justifySelf: "start", fontSize: 12.5 }} onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "How to install and update"}</button>
      {open && (
        <div style={{ fontSize: 13, display: "grid", gap: 6 }}>
          {it.requirements && <div><b>Needs:</b> {it.requirements}</div>}
          {it.install?.length > 0 && <div><b>Install</b><ol style={{ margin: "4px 0 0", paddingLeft: 20, display: "grid", gap: 3 }}>{it.install.map((s, i) => <li key={i}>{s}</li>)}</ol></div>}
          {it.update && <div><b>Updating:</b> {it.update}</div>}
          <Checksum value={it.sha256} />
        </div>
      )}
    </div>
  );
}

export function DownloadCentre({ onClose, inline = false }) {
  useStyles();
  const [m, setM] = useState(null);
  const [err, setErr] = useState("");
  const detected = useMemo(() => detectPlatform(), []);
  const [pick, setPick] = useState(detected === "mac" ? "web" : detected || "web");
  useEffect(() => {
    fetch("/api/downloads/manifest").then((r) => r.ok ? r.json() : Promise.reject(new Error("The download list isn't available right now."))).then(setM).catch((e) => setErr(e.message));
  }, []);
  useEffect(() => {
    const k = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const items = (m?.items ?? []).filter((it) => GUIDE[pick]?.items.includes(it.id));

  const card = (
      <div className="nxa nxa-card" style={inline ? { width: "100%", maxWidth: 760, margin: 0 } : { width: "min(680px, 100%)", maxHeight: "100%", overflowY: "auto", margin: 0 }}>
        <div className="nxa-card-head">
          <div><h3>Get SaveState</h3>
            <p className="nxa-sub" style={{ margin: 0 }}>{m ? `Release ${m.version}` : "Loading the latest release…"}{detected ? ` · we think you're on ${GUIDE[detected === "mac" ? "web" : detected]?.label ?? "a computer"}` : ""}</p></div>
          {onClose && <button className="nxa-btn sm" onClick={onClose} aria-label="Close"><Icon name="x" /></button>}
        </div>
        <div className="nxa-tabs" role="tablist" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 12 }}>
          {ORDER.map((p) => (
            <button key={p} role="tab" aria-selected={pick === p} className={`nxa-btn sm ${pick === p ? "primary" : ""}`} onClick={() => setPick(p)}>
              {GUIDE[p].label}{p === detected ? " (this device)" : ""}</button>
          ))}
        </div>
        {err && <Note kind="bad">{err}</Note>}
        {!m && !err && <p className="nxa-sub"><Icon name="spinner" /> Loading…</p>}
        {m && <div style={{ display: "grid", gap: 10 }}>{items.map((it) => <Item key={it.id} it={it} />)}</div>}
        {m && pick === "ios" && <p className="nxa-faint" style={{ fontSize: 12, marginTop: 10 }}>There is no App Store app. SaveState runs in Safari and can sit on your Home Screen like an app.</p>}
      </div>
  );
  if (inline) return card;
  return (
    <div role="dialog" aria-modal="true" aria-label="Get the app" onClick={(e) => { if (e.target === e.currentTarget) onClose?.(); }}
      style={{ position: "fixed", inset: 0, zIndex: 200, background: "rgba(0,0,0,.6)", display: "grid", placeItems: "center", padding: "max(12px, env(safe-area-inset-top)) 12px max(12px, env(safe-area-inset-bottom))", overflowY: "auto" }}>
      {card}
    </div>
  );
}

/** The same downloads as a page in My Account. */
export function GetApp() {
  return <div className="nxa nxa-page"><DownloadCentre inline /></div>;
}
