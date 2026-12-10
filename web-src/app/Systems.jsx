// Gaming > Systems: the Compatibility Centre. For every console, whether it
// plays on this device, in the browser and in the app, whether this server
// has the system files it needs, and what to do when something is missing.
// "Details" opens the technical view: every device, status, test date, core.
// Reads /api/gaming/systems (server/gaming.ts), which reads the registry in
// systems.js. Nothing here is decided in the page.
import React, { useEffect, useMemo, useState } from "react";
import { useStyles, api, Icon } from "./lib.jsx";
import { here, inAndroidApp } from "./devices.js";

const CSS = `
.sy{display:flex;flex-direction:column;gap:calc(var(--nx-gap)*1.2);width:100%}
.sy-bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.sy-chip{min-height:40px;padding:8px 16px;border-radius:999px;border:1px solid var(--nx-cardline);background:var(--nx-card);color:inherit;font-weight:600;cursor:pointer}
.sy-chip.on{border-color:var(--acc);box-shadow:inset 0 0 0 1px var(--acc)}
.sy-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:calc(var(--nx-gap)*.9)}
.sy-card{display:flex;flex-direction:column;gap:10px;padding:18px;border-radius:calc(var(--nx-r)*.9);border:1px solid var(--nx-cardline);background:var(--nx-card)}
.sy-top{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}
.sy-top b{font-size:17px;font-weight:600}
.sy-badge{flex:none;font-size:12px;font-weight:700;padding:4px 10px;border-radius:999px;white-space:nowrap}
.sy-badge.ready{background:rgb(34 197 94 / .16);color:#4ade80}
.sy-badge.setup{background:rgb(250 204 21 / .16);color:#facc15}
.sy-badge.app{background:rgb(56 189 248 / .16);color:#38bdf8}
.sy-badge.no{background:rgb(148 163 184 / .16);color:#94a3b8}
.sy-line{display:grid;grid-template-columns:96px minmax(0,1fr);gap:8px;font-size:14px}
.sy-line span:first-child{color:var(--dim,#94a3b8)}
.sy-fix{font-size:13.5px;padding:10px 12px;border-radius:calc(var(--nx-r)*.6);background:rgb(250 204 21 / .08);border:1px solid rgb(250 204 21 / .25)}
.sy-card details summary{cursor:pointer;min-height:32px;display:flex;align-items:center;font-size:13.5px;color:var(--dim,#94a3b8)}
.sy-tech{display:grid;gap:6px;margin-top:6px;font-size:13px}
.sy-tech div{display:grid;grid-template-columns:96px minmax(0,1fr);gap:2px 8px}
.sy-tech div span.nxa-dim{grid-column:1/-1}
.sy-tech i{font-style:normal;font-weight:600}
@media (max-width:520px){.sy-grid{grid-template-columns:1fr}}
`;

const PLAYS = new Set(["verified", "supported", "experimental", "partial"]);
const WORDS = {
  verified: "Plays", supported: "Plays", experimental: "Should play, not tested yet",
  partial: "Plays, with limits", planned: "Coming later", unsupported: "Not here",
};
const DEVICE_NAME = { browser: "Browser", windows: "Windows app", android: "Android app", ios: "iPhone, iPad", mac: "Mac", linux: "Linux" };

// Where this device plays: its browser, and its SaveState app if one exists.
function thisDevice() {
  const d = here();
  if (d === "windows") return { name: "this PC", app: "windows" };
  if (d === "android") return { name: "this phone", app: "android", inApp: inAndroidApp() };
  if (d === "ios") return { name: "this iPhone or iPad", app: null };
  if (d === "linux") return { name: "this computer", app: null };
  return { name: "this computer", app: null };
}

function verdict(s, dev, admin) {
  const web = s.runtime.browser, app = dev.app ? s.runtime[dev.app] : null;
  const playsWeb = PLAYS.has(web.status), playsApp = !!app && PLAYS.has(app.status);
  const firmwareMissing = s.firmware === "missing";
  if (!playsWeb && !playsApp) return { kind: "no", label: dev.app ? "Not on this device" : "Needs the Windows or Android app" };
  if (firmwareMissing) return {
    kind: "setup", label: "Needs setup",
    fix: admin ? `Add ${s.id === "neogeo" ? "neogeo.zip" : "a system file"} in Set up: ${s.firmwareHow ?? ""}` : "This server is missing a system file this console needs. The server's owner can add it.",
  };
  if (s.firmware === "owner-supplied") return { kind: "setup", label: "Needs your own files", fix: s.firmwareHow ?? "Needs keys or firmware from your own console." };
  if (playsWeb) return { kind: "ready", label: "Ready" };
  return { kind: "app", label: dev.app === "windows" ? "In the Windows app" : "In the Android app" };
}

export function Systems() {
  useStyles();
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");
  const [show, setShow] = useState("all");
  const dev = useMemo(thisDevice, []);
  const admin = typeof document !== "undefined" && document.documentElement.getAttribute("data-nx-admin") === "1";
  useEffect(() => { api("/api/gaming/systems").then(setData).catch((e) => setErr(String(e?.message ?? e))); }, []);

  const rows = useMemo(() => (data?.systems ?? []).map((s) => ({ s, v: verdict(s, dev, admin) })), [data, dev, admin]);
  const counts = useMemo(() => ({
    all: rows.length, ready: rows.filter((r) => r.v.kind === "ready" || r.v.kind === "app").length,
    setup: rows.filter((r) => r.v.kind === "setup").length, no: rows.filter((r) => r.v.kind === "no").length,
  }), [rows]);
  const shown = rows.filter((r) => show === "all" || (show === "ready" ? r.v.kind === "ready" || r.v.kind === "app" : r.v.kind === show));

  return (
    <div className="nxa"><style>{CSS}</style><div className="sy">
      <div className="sy-head">
        <p className="nxa-dim" style={{ fontSize: 16 }}>Which consoles play on {dev.name}, and what each one still needs. Tested means a real game was played through SaveState on the date shown.</p>
      </div>
      {err && <p role="alert">Couldn't load the systems: {err}</p>}
      {!data && !err && <p className="nxa-dim"><Icon name="spinner" /> Checking…</p>}
      {data && <>
        <div className="sy-bar" role="group" aria-label="Show">
          {[["all", "All"], ["ready", "Ready"], ["setup", "Needs setup"], ["no", "Not on this device"]].map(([k, l]) => (
            <button key={k} className={`sy-chip${show === k ? " on" : ""}`} aria-pressed={show === k} onClick={() => setShow(k)}>{l} {counts[k]}</button>
          ))}
        </div>
        <div className="sy-grid">
          {shown.map(({ s, v }) => {
            const web = s.runtime.browser, app = dev.app ? s.runtime[dev.app] : null;
            return (
              <section key={s.id} className="sy-card" aria-label={s.name}>
                <div className="sy-top"><div><b>{s.name}</b><div className="nxa-dim" style={{ fontSize: 13 }}>{s.maker}</div></div><span className={`sy-badge ${v.kind}`}>{v.label}</span></div>
                <div className="sy-line"><span>In a browser</span><span>{WORDS[web.status]}{web.tested ? ` · tested ${web.tested}` : ""}</span></div>
                {app && <div className="sy-line"><span>{DEVICE_NAME[dev.app]}</span><span>{WORDS[app.status]}{app.tested ? ` · tested ${app.tested}` : ""}{app.external ? " · through a separate program" : ""}</span></div>}
                {v.fix && <div className="sy-fix">{v.fix}</div>}
                <details>
                  <summary>Details</summary>
                  <div className="sy-tech">
                    <div><i>Files</i><span>{s.formats}</span></div>
                    {Object.entries(DEVICE_NAME).map(([k, label]) => {
                      const r = s.runtime[k];
                      return <div key={k}><i>{label}</i><span>{r.status}{r.tested ? ` ${r.tested}` : ""}</span><span className="nxa-dim">{[r.core ? `core ${r.core}` : r.external ? `runs ${r.external}` : "", r.note].filter(Boolean).join(". ")}</span></div>;
                    })}
                    {s.firmwareFiles.length > 0 && <div><i>System files</i><span>{s.firmware}</span><span className="nxa-dim">{s.firmwareFiles.map((f) => f.name).join(", ")}</span></div>}
                  </div>
                </details>
              </section>
            );
          })}
        </div>
        <p className="nxa-dim" style={{ fontSize: 13 }}>SaveState doesn't supply games or console system files: use your own. Registry version {data.version}, checked {new Date(data.checkedAt).toLocaleString()}.</p>
      </>}
    </div></div>
  );
}
