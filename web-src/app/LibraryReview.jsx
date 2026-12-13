// Admin > Games library review (owner only; the routes are "admin" in
// server/access.ts). Covers: loose matches the finder would not take on its
// own wait here to be accepted or rejected; games still without a cover can
// be looked up again; a wrong cover can be reset. Versions: how files were
// folded into games (regions, revisions, discs). Grouping is only how the
// library is shown: no file is moved, renamed or deleted.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useStyles, api, Icon, Note } from "./lib.jsx";
import { Img } from "./imagery.jsx";
import { groupGames, sysName, coverOf, hasArt } from "./gamedata.js";

const base = (p) => String(p ?? "").split(/[\\/]/).pop();

function Covers() {
  const [d, setD] = useState(null);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState("");
  const load = useCallback(() => api("/api/games/art-review").then(setD, (e) => setMsg({ bad: e.message })), []);
  useEffect(() => { load(); }, [load]);
  const act = async (id, verdict) => {
    setBusy(id + verdict); setMsg(null);
    try { await api(`/api/games/art-review/${encodeURIComponent(id)}/${verdict}`, { method: "POST" }); await load(); }
    catch (e) { setMsg({ bad: e.message }); } finally { setBusy(""); }
  };
  const again = async (g) => {
    setBusy(g.id + "find"); setMsg(null);
    try { const r = await api(`/api/games/${encodeURIComponent(g.id)}/fetch-art`, { method: "POST" }); setMsg(r?.success ? { ok: `Found a cover for ${g.title}.` } : { bad: `Still no cover for ${g.title}.` }); if (r?.success) await load(); }
    catch (e) { setMsg({ bad: e.message }); } finally { setBusy(""); }
  };
  if (!d) return msg ? <Note kind="bad">{msg.bad}</Note> : <p className="nxa-dim"><Icon name="spinner" /> Loading covers…</p>;
  return (
    <div>
      {msg && <Note kind={msg.bad ? "bad" : "ok"}>{msg.bad ?? msg.ok}</Note>}
      <h4 style={{ margin: "6px 0" }}>Covers to check ({d.suggestions.length})</h4>
      <p className="nxa-dim" style={{ fontSize: 13 }}>Close but not exact matches. Nothing is shown to members until you accept it.</p>
      {!d.suggestions.length && <p className="nxa-dim">Nothing waiting.</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(220px,1fr))", gap: 10 }}>
        {d.suggestions.map((s) => (
          <div key={s.id} className="nxa-card" style={{ margin: 0, padding: 12, display: "grid", gap: 8 }}>
            <div style={{ display: "flex", gap: 10 }}>
              <img src={s.image} alt="" loading="lazy" style={{ width: 72, aspectRatio: "3/4", objectFit: "cover", borderRadius: 8, background: "#222" }} />
              <div style={{ minWidth: 0 }}><b style={{ display: "block" }}>{s.title}</b><span className="nxa-dim" style={{ fontSize: 12.5 }}>{sysName(s.platform)}</span>
                <span className="nxa-dim" style={{ display: "block", fontSize: 12 }}>Found: {s.suggestion} ({Math.round(s.score * 100)}% alike)</span></div>
            </div>
            <div className="nxa-row" style={{ gap: 8 }}>
              <button className="nxa-btn sm primary" disabled={!!busy} onClick={() => act(s.id, "accept")}>{busy === s.id + "accept" ? <Icon name="spinner" /> : <Icon name="check" />} Use it</button>
              <button className="nxa-btn sm" disabled={!!busy} onClick={() => act(s.id, "reject")}>Not this game</button>
            </div>
          </div>
        ))}
      </div>
      <h4 style={{ margin: "16px 0 6px" }}>Still without a cover ({d.missing.length}{d.missing.length >= 500 ? "+" : ""})</h4>
      <p className="nxa-dim" style={{ fontSize: 13 }}>These show a drawn cover. The finder keeps looking in the background{d.progress?.running ? ` (${d.progress.filled ?? 0} found this session${d.progress.remaining != null ? `, ${d.progress.remaining} to try` : ""})` : ""}.</p>
      <div style={{ maxHeight: 360, overflow: "auto", display: "grid", gap: 4 }}>
        {d.missing.map((g) => (
          <div key={g.id} className="nxa-row" style={{ justifyContent: "space-between", padding: "6px 4px", borderTop: "1px solid var(--line)" }}>
            <span style={{ minWidth: 0 }}>{g.title} <span className="nxa-dim">· {sysName(g.platform)}</span></span>
            <button className="nxa-btn sm" disabled={!!busy} onClick={() => again(g)}>{busy === g.id + "find" ? <Icon name="spinner" /> : <Icon name="refresh" />} Look again</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function Versions() {
  const [games, setGames] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState(null);
  useEffect(() => { api("/api/games").then((r) => setGames(Array.isArray(r) ? r : r?.games ?? []), (e) => setErr(e.message)); }, []);
  const groups = useMemo(() => (games ? groupGames(games) : []), [games]);
  const multi = useMemo(() => groups.filter((x) => x.versions.length > 1 || x.discs > 1 || x.versions.some((v) => v.games.length > 1)), [groups]);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return (t ? multi.filter((x) => x.title.toLowerCase().includes(t)) : multi).slice(0, 200); }, [multi, q]);
  const reset = async (x) => {
    if (!window.confirm(`Drop the cover of ${x.title}? The game and its file stay; the next view looks for a cover again.`)) return;
    try { for (const id of x.ids) await api(`/api/games/art-review/${encodeURIComponent(id)}/reset`, { method: "POST" }); setMsg({ ok: `Cover dropped for ${x.title}.` }); }
    catch (e) { setMsg({ bad: e.message }); }
  };
  if (err) return <Note kind="bad">{err}</Note>;
  if (!games) return <p className="nxa-dim"><Icon name="spinner" /> Grouping the library…</p>;
  return (
    <div>
      <p className="nxa-dim" style={{ fontSize: 13 }}>{games.length.toLocaleString()} files show as {groups.length.toLocaleString()} games. {multi.length.toLocaleString()} games have more than one version or disc. Hacks, demos, prototypes and compilations are kept as their own games. Nothing on disk changes.</p>
      {msg && <Note kind={msg.bad ? "bad" : "ok"}>{msg.bad ?? msg.ok}</Note>}
      <input className="nxa-input" placeholder="Find a game" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a game" style={{ margin: "8px 0" }} />
      <div style={{ display: "grid", gap: 8 }}>
        {shown.map((x) => (
          <details key={x.key} className="nxa-card" style={{ margin: 0, padding: 12 }}>
            <summary style={{ cursor: "pointer", display: "flex", gap: 10, alignItems: "center" }}>
              <span style={{ width: 34, flex: "none", aspectRatio: "3/4", borderRadius: 5, overflow: "hidden", display: "block" }}><Img src={coverOf(x.art)} kind="game" title={x.title} system={sysName(x.platform)} /></span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{x.title}</b> <span className="nxa-dim">· {sysName(x.platform)} · {x.versions.length} version{x.versions.length === 1 ? "" : "s"}{x.discs > 1 ? ` · ${x.discs} discs` : ""}</span></span>
            </summary>
            <div style={{ marginTop: 8, fontSize: 13 }}>
              {x.versions.map((v, i) => (
                <div key={v.key} style={{ padding: "6px 0", borderTop: "1px solid var(--line)" }}>
                  <b>{i === 0 ? "Plays first: " : ""}{v.label}</b>
                  {v.games.map((g) => <div key={g.id} className="nxa-dim" style={{ overflowWrap: "anywhere" }}>{base(g.relativePath)}</div>)}
                </div>
              ))}
              {hasArt(x.art) && <button className="nxa-btn sm" style={{ marginTop: 8 }} onClick={() => reset(x)}>Wrong cover? Drop it</button>}
            </div>
          </details>
        ))}
      </div>
      {multi.length > shown.length && <p className="nxa-dim" style={{ marginTop: 8 }}>Showing {shown.length} of {multi.length}. Search to find others.</p>}
    </div>
  );
}

function Launches() {
  const [l, setL] = useState(() => { try { return JSON.parse(localStorage.getItem("nx_launch_log") || "[]"); } catch { return []; } });
  if (!l.length) return <p className="nxa-dim">No launches recorded in this browser yet.</p>;
  const n = (o) => l.filter((x) => x.outcome === o).length;
  return (
    <div>
      <p className="nxa-dim" style={{ fontSize: 13 }}>The last {l.length} launches in this browser: {n("started")} started, {n("failed")} failed, {n("stuck")} got stuck. Kept on this device only.</p>
      <div style={{ maxHeight: 360, overflow: "auto" }}>
        {l.map((x, i) => (
          <div key={i} style={{ padding: "6px 0", borderTop: "1px solid var(--line)", fontSize: 13 }}>
            <b style={{ color: x.outcome === "started" ? "var(--ok)" : "var(--bad, #f87171)" }}>{x.outcome}</b> {x.title} <span className="nxa-dim">· {sysName(x.platform)} · {new Date(x.at).toLocaleString()}</span>
            {x.detail && x.outcome !== "started" && <div className="nxa-dim" style={{ overflowWrap: "anywhere" }}>{x.detail}</div>}
          </div>
        ))}
      </div>
      <button className="nxa-btn sm" style={{ marginTop: 8 }} onClick={() => { try { localStorage.removeItem("nx_launch_log"); } catch { /* private mode */ } setL([]); }}>Clear this list</button>
    </div>
  );
}

export function LibraryReview() {
  useStyles();
  const [tab, setTab] = useState("");
  return (
    <div className="nxa-card">
      <h3>Game library review</h3>
      <p className="nxa-dim" style={{ fontSize: 13.5 }}>Check covers the finder wasn't sure about, and how files were grouped into games.</p>
      <div className="nxa-row" style={{ gap: 8, margin: "10px 0" }}>
        <button className={`nxa-btn sm ${tab === "covers" ? "primary" : ""}`} aria-pressed={tab === "covers"} onClick={() => setTab(tab === "covers" ? "" : "covers")}>Covers</button>
        <button className={`nxa-btn sm ${tab === "versions" ? "primary" : ""}`} aria-pressed={tab === "versions"} onClick={() => setTab(tab === "versions" ? "" : "versions")}>Versions and duplicates</button>
        <button className={`nxa-btn sm ${tab === "launches" ? "primary" : ""}`} aria-pressed={tab === "launches"} onClick={() => setTab(tab === "launches" ? "" : "launches")}>Recent launches</button>
      </div>
      {tab === "covers" && <Covers />}
      {tab === "versions" && <Versions />}
      {tab === "launches" && <Launches />}
    </div>
  );
}
