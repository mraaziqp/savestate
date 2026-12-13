// Admin: the owner's one page. Storage (what's promised against what's real),
// then every tool, grouped. The server checks each tool's routes itself
// (server/access.ts); this page is only the way in.
import React, { useState, useEffect, useCallback } from "react";
import { useStyles, api, Icon, Note, goTab } from "./lib.jsx";
import { ADMIN_PAGES } from "./sections.js";
import { LibraryReview } from "./LibraryReview.jsx";

const gb = (n) => `${((n ?? 0) / 1024 ** 3).toFixed(1)} GB`;

function CloudAdmin() {
  const [d, setD] = useState(null);
  const [f, setF] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = useCallback(() => api("/api/admin/cloud").then((r) => { setD(r); setF(r.settings); }, (e) => setMsg({ bad: e.message })), []);
  useEffect(() => { load(); }, [load]);
  const save = async (body) => { setMsg(null); try { await api("/api/admin/cloud/settings", { method: "POST", body }); setMsg({ ok: "Saved." }); await load(); } catch (e) { setMsg({ bad: e.message }); } };
  if (!d) return <div className="nxa-card"><h3>Customer storage</h3>{msg ? <Note kind="bad">{msg.bad}</Note> : <p className="nxa-dim"><Icon name="spinner" /> Measuring…</p>}</div>;
  const used = d.people.reduce((n, p) => n + p.usedBytes, 0);
  const missing = d.people.reduce((n, p) => n + (p.copies ? p.copies.total - p.copies.copied : 0), 0);
  const old = d.grants.find((g) => g.kind === "first100"), now = d.grants.find((g) => g.kind === "launch");
  const num = (k, label) => <label className="nxa-field" style={{ minWidth: 150 }}><span className="nxa-label">{label}</span><input className="nxa-input sm" inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, "") })} /></label>;
  return (
    <div className="nxa-card">
      <div className="nxa-card-head"><div><h3>Customer storage</h3><p className="nxa-sub">What people keep in My Cloud. You see sizes here, never their files.</p></div></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 10, marginBottom: 14 }}>
        {[[gb(used), "used by people"], [gb(d.usableBytes), "really left to give"], [String(d.placesLeft), `free ${d.settings.freeGb} GB places left`], [d.secondCopies ? (missing ? `${missing} missing` : "Yes") : "No", "second copy on another disk"]].map(([a, b]) =>
          <div key={b} style={{ background: "rgba(0,0,0,.25)", border: "1px solid var(--line)", borderRadius: 12, padding: "10px 12px" }}><b style={{ fontSize: 18 }}>{a}</b><div className="nxa-dim" style={{ fontSize: 12.5 }}>{b}</div></div>)}
      </div>
      <p className="nxa-faint" style={{ fontSize: 12.5, marginBottom: 14 }}>{d.disks.map((x) => `${x.disk} ${gb(x.freeBytes)} free`).join(" · ")}. {gb(d.reserveBytes)} is always left free on each, and every file is kept twice.
        {old && ` ${old.n} earlier accounts hold ${old.gb} GB of old allowances.`}{now && ` ${now.n} newer accounts hold ${now.gb} GB.`}</p>
      <div className="nxa-row nxa-wrap" style={{ alignItems: "flex-end" }}>
        {num("freeGb", "Free for new accounts (GB)")}{num("freeMaxFileGb", "Biggest file, free (GB)")}{num("paidMaxFileGb", "Biggest file, paid (GB)")}
        <button className="nxa-btn" onClick={() => save({ freeGb: Number(f.freeGb), freeMaxFileGb: Number(f.freeMaxFileGb), paidMaxFileGb: Number(f.paidMaxFileGb) })}>Save</button>
      </div>
      <div className="nxa-row" style={{ marginTop: 16 }}>
        <button type="button" className={`nxa-switch ${d.settings.sellStorage ? "on" : ""}`} role="switch" aria-checked={d.settings.sellStorage} aria-label="Sell storage plans" onClick={() => save({ sellStorage: !d.settings.sellStorage })} />
        <span><b>Sell storage plans</b> <span className="nxa-dim">{d.settings.sellStorage ? "On: people can buy plans that include storage." : d.blockers.length ? `Not ready: ${d.blockers.join(" ")}` : "Off. Everything needed is in place."}</span></span>
      </div>
      {msg && <div style={{ marginTop: 12 }}><Note kind={msg.ok ? "ok" : "bad"}>{msg.ok ?? msg.bad}</Note></div>}
      <details style={{ marginTop: 14 }}><summary style={{ cursor: "pointer" }}>Who uses what ({d.people.length})</summary>
        {d.people.map((p) => <div key={p.owner} className="nxa-row" style={{ justifyContent: "space-between", padding: "7px 0", borderTop: "1px solid var(--line)" }}><span>{p.name}</span><span className="nxa-dim">{p.files} files · {gb(p.usedBytes)}</span></div>)}
        <button className="nxa-btn sm" style={{ marginTop: 10 }} onClick={async () => { if (!window.confirm("Use this after a disk failed or was replaced. It puts back files that only survive as a second copy. Nothing is deleted. Go ahead?")) return;
          try { const r = await api("/api/admin/cloud/recover", { method: "POST", body: {} }); setMsg({ ok: `${r.restored} file(s) put back.` }); load(); } catch (e) { setMsg({ bad: e.message }); } }}>Recover files after a disk failure</button>
      </details>
    </div>
  );
}

export function AdminHub() {
  useStyles();
  return (
    <div className="nxa nxa-page" style={{ maxWidth: 1040 }}>
      {ADMIN_PAGES.map(([group, pages]) => (
        <section key={group}><h3 style={{ margin: "8px 0 10px" }}>{group}</h3>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(min(150px,100%),1fr))", gap: 10 }}>
            {pages.map(([id, t, d]) => <button key={id} className="nxa-card" style={{ margin: 0, textAlign: "left", padding: 14 }} onClick={() => goTab(id)}><b style={{ display: "block" }}>{t}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{d}</span></button>)}
          </div></section>
      ))}
      {/* The tools first: on a phone this card filled the whole first screen. */}
      <CloudAdmin />
      <LibraryReview />
    </div>
  );
}
