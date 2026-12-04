// Downloads > Downloader setup (admins): Sonarr, Radarr, Prowlarr and
// qBittorrent in one place: are they connected, what is wrong if downloads
// stall, a one-press "find on this PC", and a beginner's guide with the
// official download links (server/downloader.ts).
import React, { useState, useEffect, useCallback } from "react";
import { useStyles, api, Icon, Note } from "./lib.jsx";

const GUIDE = [
  ["Install qBittorrent", "It does the downloading. In Tools > Options > Web UI, tick \"Web User Interface\" (port 8080) and either set a username and password or tick \"Bypass authentication for clients on localhost\"."],
  ["Install Prowlarr", "Open http://localhost:9696, then Indexers > Add Indexer and add a few public torrent sites (1337x, The Pirate Bay, YTS for films, EZTV for TV, Nyaa for anime). Several sites means a search still works when one is down."],
  ["Install Sonarr (TV) and Radarr (films)", "In each: Settings > Media Management > add a root folder (where finished shows and films go), and Settings > Download Clients > + > qBittorrent (host 127.0.0.1, port 8080)."],
  ["Link Prowlarr to them", "Prowlarr > Settings > Apps > + Sonarr and + Radarr, pasting each one's API key (Settings > General in Sonarr / Radarr). Prowlarr then hands them all its sites."],
  ["Connect SaveState", "Press \"Find on this PC\" below. SaveState reads Sonarr and Radarr's settings itself, sets a 5-seeder minimum so dead torrents are skipped, and replaces downloads that stall."],
];

// Fix My Library: which series and films are incomplete and why, in plain
// words (GET /api/admin/library-health, read-only). Nothing here deletes or
// moves anything; the one button reconnects network drives Windows dropped.
const KIND_PILL = { storage: "bad", disk: "bad", import: "warn", stalled: "warn", space: "warn", "too-many": "warn", "not-found": "", waiting: "", downloading: "acc" };
const KIND_LABEL = { storage: "Can't reach its folder", disk: "Download disk full", import: "Not added to library", stalled: "Stuck", space: "Disk too full to search", "too-many": "Too many missing", "not-found": "Not found online yet", waiting: "Waiting", downloading: "Downloading" };

export function LibraryHealth() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async (fresh) => {
    setErr(null);
    try { setData(await api(`/api/admin/library-health${fresh ? "?fresh=1" : ""}`)); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { load(false); }, [load]);
  const reconnect = async () => {
    setBusy(true); setMsg(null);
    try { const r = await api("/api/admin/library-health/reconnect", { method: "POST" }); setMsg(r.fixed.length ? `Reconnected ${r.fixed.join(", ")}. Sonarr and Radarr are trying their imports again.` : "No network drive needed reconnecting, or it could not be reached (is the NAS on?)."); await load(true); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const removeSafe = async () => {
    const list = data?.safeToDelete ?? [];
    if (!list.length) return;
    if (!window.confirm(`Remove ${list.length} finished download(s) that are already in your library? This frees about ${data.summary.safeToDeleteFreesGb} GB. Your library keeps its own copies; only the downloaded copies and their sharing stop.`)) return;
    setBusy(true); setMsg(null);
    try { const r = await api("/api/admin/library-health/remove-safe", { method: "POST", body: { hashes: list.map((x) => x.hash) } }); setMsg(`Removed ${r.removed.length} download(s); about ${r.freedGb} GB freed.`); await load(true); }
    catch (e) { setMsg(e.message); } finally { setBusy(false); }
  };
  const s = data?.summary;
  const problems = (s?.storageProblems ?? 0) + (data?.series ?? []).filter((x) => ["storage", "disk", "import"].includes(x.kind)).length;
  const badDrives = (data?.networkDrives ?? []).filter((d) => !/^OK$/i.test(d.status));
  return (
    <div className="nxa-card" style={{ marginBottom: 16 }}>
      <div className="nxa-card-head" style={{ marginBottom: open ? 12 : 0 }}>
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}><Icon name="check" /> Fix my library
            {!data && !err && <span className="nxa-pill"><Icon name="spinner" size={11} /> Checking…</span>}
            {s && (problems ? <span className="nxa-pill bad">{problems} to fix</span> : s.seriesIncomplete || s.filmsMissing ? <span className="nxa-pill acc">{s.episodesMissing} episodes and {s.filmsMissing} films on the way</span> : <span className="nxa-pill ok">Library complete</span>)}</h3>
          <p className="nxa-sub" style={{ margin: 0 }}>Every series and film that is still incomplete, why, and what fixes it, plus downloads that are safe to delete. Nothing is deleted unless you press Remove.</p>
        </div>
        <div className="nxa-row nxa-wrap">
          {badDrives.length > 0 && <button className="nxa-btn sm primary" disabled={busy} onClick={reconnect}>{busy ? <Icon name="spinner" /> : <Icon name="bolt" />} Reconnect {badDrives.map((d) => d.letter).join(", ")}</button>}
          {(data?.safeToDelete ?? []).length > 0 && <button className="nxa-btn sm primary" disabled={busy} onClick={removeSafe}>{busy ? <Icon name="spinner" /> : <Icon name="trash" />} Remove {data.safeToDelete.length} safe downloads (frees {s.safeToDeleteFreesGb} GB)</button>}
          <button className="nxa-btn sm" onClick={() => load(true)}><Icon name="refresh" /> Check again</button>
          <button className="nxa-btn sm" onClick={() => setOpen((v) => !v)}>{open ? "Hide" : "Show"}</button>
        </div>
      </div>
      {err && <Note kind="bad">{err}</Note>}
      {msg && <Note kind="ok">{msg}</Note>}
      {open && data && (
        <div style={{ display: "grid", gap: 14 }}>
          <div>
            <b style={{ fontSize: 13 }}>Disks and folders</b>
            <ul style={{ margin: "6px 0 0", paddingLeft: 0, listStyle: "none", display: "grid", gap: 4, fontSize: 12.5 }}>
              {data.storage.map((p) => (
                <li key={p.role + p.path}><span className={`nxa-pill ${p.problem ? (p.reachable ? "warn" : "bad") : "ok"}`} style={{ marginRight: 6 }}>{p.reachable ? `${p.freeGb} GB free` : "Not reachable"}</span>
                  {p.role}: <code>{p.path}</code>{p.problem ? ` · ${p.problem}` : ""}</li>
              ))}
            </ul>
          </div>
          {(data.safeToDelete ?? []).length > 0 && (
            <div>
              <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", gap: 8 }}>
                <b style={{ fontSize: 13 }}>Safe to delete: {data.safeToDelete.length} finished downloads already in the library (frees {s.safeToDeleteFreesGb} GB)</b>
                <button className="nxa-btn sm primary" disabled={busy} onClick={removeSafe}>{busy ? <Icon name="spinner" /> : <Icon name="trash" />} Remove them</button>
              </div>
              <p className="nxa-faint" style={{ margin: "2px 0 6px", fontSize: 12 }}>Sonarr or Radarr copied each of these into the library, and the copies were found there. Removing them deletes only the downloaded copy. Each one is checked again before it is removed.</p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, display: "grid", gap: 3 }}>
                {data.safeToDelete.slice(0, 40).map((x) => <li key={x.hash}>{x.name} · {x.sizeGb} GB{x.freesGb ? "" : " (same disk as the library: frees nothing)"}</li>)}
              </ul>
            </div>
          )}
          {data.series.length > 0 && (
            <div style={{ overflowX: "auto" }}>
              <b style={{ fontSize: 13 }}>Series with episodes missing ({data.series.length})</b>
              <table className="nxa-table" style={{ marginTop: 6 }}>
                <thead><tr><th>Series</th><th className="c">Have</th><th>Why</th><th>What fixes it</th></tr></thead>
                <tbody>{data.series.map((x) => (
                  <tr key={x.id}>
                    <td><b>{x.title}</b><div className="nxa-faint" style={{ fontSize: 11.5 }}>{Object.entries(x.missingBySeason).map(([n, c]) => `S${n}: ${c} missing`).join(" · ")}</div></td>
                    <td className="c">{x.have}/{x.total}</td>
                    <td><span className={`nxa-pill ${KIND_PILL[x.kind] ?? ""}`} style={{ marginBottom: 4 }}>{KIND_LABEL[x.kind] ?? x.kind}</span><div style={{ fontSize: 12.5 }}>{x.why}</div></td>
                    <td style={{ fontSize: 12.5 }}>{x.fix}</td>
                  </tr>))}</tbody>
              </table>
            </div>
          )}
          {data.films.length > 0 && (
            <div>
              <b style={{ fontSize: 13 }}>Films not in the library yet ({data.films.length})</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5, display: "grid", gap: 3 }}>
                {data.films.slice(0, 40).map((f) => <li key={f.id}><b>{f.title}</b>: {f.why}</li>)}
              </ul>
            </div>
          )}
          {data.notImported.length > 0 && (
            <div>
              <b style={{ fontSize: 13 }}>Finished downloads not added to the library ({data.notImported.length})</b>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18, fontSize: 12.5, display: "grid", gap: 3 }}>
                {data.notImported.slice(0, 40).map((n) => <li key={n.hash}>{n.name} ({n.sizeGb} GB, {n.app}): {n.reason}</li>)}
              </ul>
            </div>
          )}
          {data.untracked.length > 0 && (
            <div>
              <b style={{ fontSize: 13 }}>Files in the download folders that no download owns ({data.summary.untrackedGb} GB)</b>
              <p className="nxa-faint" style={{ margin: "2px 0 6px", fontSize: 12 }}>Usually left behind by downloads that were removed. Check them before deleting anything by hand.</p>
              <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, display: "grid", gap: 3 }}>
                {data.untracked.slice(0, 30).map((o) => <li key={o.path}><code>{o.path}</code> · {o.sizeGb} GB{o.modified ? ` · ${o.modified}` : ""}</li>)}
              </ul>
            </div>
          )}
          {data.errors.length > 0 && <Note kind="bad">{data.errors.join(" · ")}</Note>}
          <p className="nxa-faint" style={{ margin: 0, fontSize: 11.5 }}>Checked {new Date(data.at).toLocaleString()}.{data.stale ? " A newer check is still running: press Check again in a minute." : ""}</p>
        </div>
      )}
    </div>
  );
}

function Problems({ list }) {
  if (!list?.length) return <p className="nxa-faint" style={{ margin: "6px 0 0", fontSize: 12.5 }}><Icon name="check" size={13} /> No problems</p>;
  return (
    <ul style={{ margin: "8px 0 0", paddingLeft: 0, listStyle: "none", display: "grid", gap: 6 }}>
      {list.map((p, i) => (
        <li key={i} style={{ fontSize: 12.5, lineHeight: 1.45 }}>
          <span className={`nxa-pill ${p.level === "bad" ? "bad" : "warn"}`} style={{ marginRight: 6 }}>{p.level === "bad" ? "Problem" : "Note"}</span>
          {p.text}{p.fix && <div className="nxa-faint" style={{ marginTop: 2 }}>{p.fix}</div>}
        </li>
      ))}
    </ul>
  );
}

function ArrForm({ app, onSaved }) {
  const [url, setUrl] = useState(app.url || `http://127.0.0.1:${app.id === "sonarr" ? 8989 : 7878}`);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await api("/api/arr/config", { method: "POST", body: app.id === "sonarr" ? { sonarrUrl: url, sonarrApiKey: key } : { radarrUrl: url, radarrApiKey: key } });
      if (!(app.id === "sonarr" ? r.sonarrConnected : r.radarrConnected)) setErr(`Saved, but ${app.label} didn't answer with that address and key.`);
      onSaved();
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }
  return (
    <form className="nxa-row nxa-wrap" onSubmit={save} style={{ marginTop: 8 }}>
      <input className="nxa-input sm" style={{ width: 220 }} value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Address" placeholder="http://127.0.0.1:8989" />
      <input className="nxa-input sm" style={{ width: 260 }} value={key} onChange={(e) => setKey(e.target.value.trim())} aria-label="API key" placeholder={app.configured ? "API key (leave blank to keep)" : "API key (Settings > General)"} />
      <button type="submit" className="nxa-btn sm primary" disabled={busy}>{busy ? <Icon name="spinner" /> : <Icon name="check" />} Save & test</button>
      {err && <Note kind="warn">{err}</Note>}
    </form>
  );
}

function QbtForm({ app, onSaved }) {
  const [host, setHost] = useState(app.url || "http://127.0.0.1:8080");
  const [user, setUser] = useState("admin");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function save(e) {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await api("/api/torrent/config", { method: "POST", body: { host, username: user, password: pass } });
      if (!r.connected) setErr("Saved, but qBittorrent didn't accept that address or login.");
      onSaved();
    } catch (e2) { setErr(e2.message); } finally { setBusy(false); }
  }
  return (
    <form className="nxa-row nxa-wrap" onSubmit={save} style={{ marginTop: 8 }}>
      <input className="nxa-input sm" style={{ width: 200 }} value={host} onChange={(e) => setHost(e.target.value)} aria-label="Web UI address" />
      <input className="nxa-input sm" style={{ width: 130 }} value={user} onChange={(e) => setUser(e.target.value)} aria-label="Username" />
      <input className="nxa-input sm" style={{ width: 160 }} type="password" value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Password" placeholder={app.configured ? "Password (blank: keep)" : "Password"} autoComplete="off" />
      <button type="submit" className="nxa-btn sm primary" disabled={busy}>{busy ? <Icon name="spinner" /> : <Icon name="check" />} Save & test</button>
      {err && <Note kind="warn">{err}</Note>}
    </form>
  );
}

function AppCard({ app, onChanged, onSync, onRetest, onAddSites }) {
  const [edit, setEdit] = useState(false);
  const bad = app.problems.filter((p) => p.level === "bad").length;
  const state = !app.connected ? ["bad", app.configured ? "Not reachable" : "Not connected"] : bad ? ["bad", `${bad} problem${bad === 1 ? "" : "s"}`] : app.problems.length ? ["warn", "Working, with notes"] : ["ok", "Working"];
  return (
    <div className="nxa-card" style={{ padding: 16 }}>
      <div className="nxa-card-head" style={{ marginBottom: 0 }}>
        <div>
          <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>{app.label} <span className={`nxa-pill ${state[0]}`}>{state[1]}</span>{app.version && <span className="nxa-faint" style={{ fontSize: 11, fontWeight: 500 }}>v{String(app.version).replace(/^v/i, "")}</span>}</h3>
          <p className="nxa-sub" style={{ margin: 0 }}>{app.what}
            {app.indexers != null && <> · {app.indexers} working site{app.indexers === 1 ? "" : "s"}</>}
            {app.downloadClients != null && <> · {app.downloadClients} download client{app.downloadClients === 1 ? "" : "s"}</>}
            {app.downloading != null && <> · {app.downloading} downloading{app.speedKBs ? `, ${app.speedKBs >= 1024 ? `${(app.speedKBs / 1024).toFixed(1)} MB/s` : `${app.speedKBs} kB/s`}` : ""}</>}
          </p>
        </div>
        <div className="nxa-row nxa-wrap">
          {(app.id === "sonarr" || app.id === "radarr" || app.id === "qbittorrent") && <button className="nxa-btn sm" onClick={() => setEdit((v) => !v)}><Icon name="edit" /> {app.configured ? "Change" : "Connect"}</button>}
          {app.id === "prowlarr" && app.connected && <>
            <button className="nxa-btn sm" onClick={onSync} title="Prowlarr > Settings > Apps must list Sonarr and Radarr"><Icon name="refresh" /> Send sites to Sonarr & Radarr</button>
            <button className="nxa-btn sm" onClick={onAddSites} title="Adds recommended public sites Prowlarr can reach (Knaben, The Pirate Bay, LimeTorrents...)"><Icon name="plus" /> Add more sites</button>
            <button className="nxa-btn sm" onClick={onRetest}><Icon name="bolt" /> Retry failing sites</button>
          </>}
          <a className="nxa-btn sm" href={app.download} target="_blank" rel="noreferrer"><Icon name="down" /> {app.connected ? "Official site" : "Download"}</a>
        </div>
      </div>
      {app.rootFolders?.length > 0 && <p className="nxa-faint" style={{ margin: "6px 0 0", fontSize: 12 }}>Library: {app.rootFolders.map((r) => `${r.path}${r.freeGb != null ? ` (${r.freeGb} GB free)` : ""}`).join(", ")}</p>}
      {app.indexerList?.length > 0 && <p className="nxa-faint" style={{ margin: "6px 0 0", fontSize: 12 }}>Sites: {app.indexerList.map((i) => `${i.name}${!i.enabled ? " (off)" : i.benchedUntil ? " (failing)" : ""}`).join(", ")}</p>}
      <Problems list={app.problems} />
      {edit && (app.id === "qbittorrent" ? <QbtForm app={app} onSaved={() => { setEdit(false); onChanged(); }} /> : <ArrForm app={app} onSaved={() => { setEdit(false); onChanged(); }} />)}
    </div>
  );
}

export function DownloaderSetup() {
  useStyles();
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [guide, setGuide] = useState(false);
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { const d = await api("/api/admin/downloader"); setData(d); setOpen((o) => (o == null ? d.apps.some((a) => !a.connected || a.problems.some((p) => p.level === "bad")) : o)); }
    catch (e) { setMsg({ bad: e.message }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const run = async (url, done) => {
    setBusy(true); setMsg(null);
    try { const r = await api(url, { method: "POST" }); setMsg({ ok: done(r) }); await load(); }
    catch (e) { setMsg({ bad: e.message }); } finally { setBusy(false); }
  };
  const apps = data?.apps ?? [];
  const problems = apps.reduce((n, a) => n + a.problems.filter((p) => p.level === "bad").length + (a.connected ? 0 : 1), 0);

  return (
    <div className="nxa" style={{ marginBottom: 20 }}>
      <LibraryHealth />
      <div className="nxa-card">
        <div className="nxa-card-head" style={{ marginBottom: open ? 12 : 0 }}>
          <div>
            <h3 style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}><Icon name="down" /> Downloader setup {data && (problems ? <span className="nxa-pill bad">{problems} to fix</span> : <span className="nxa-pill ok">All working</span>)}</h3>
            <p className="nxa-sub" style={{ margin: 0 }}>qBittorrent, Prowlarr, Sonarr and Radarr on the host PC: whether each is connected, and what to fix when downloads don't start or get stuck.</p>
          </div>
          <div className="nxa-row nxa-wrap">
            <button className="nxa-btn sm primary" disabled={busy} onClick={() => run("/api/admin/downloader/detect", (r) => (r.found.length ? `Found ${r.found.join(", ")} on this PC.` : "Nothing found on this PC. Install them first (see the guide)."))}>
              {busy ? <Icon name="spinner" /> : <Icon name="bolt" />} Find on this PC</button>
            <button className="nxa-btn sm" onClick={() => setGuide((v) => !v)}><Icon name="info" /> Guide</button>
            <button className="nxa-btn sm" onClick={() => { setOpen((v) => !v); load(); }}>{open ? "Hide" : "Show"}</button>
          </div>
        </div>
        {msg?.ok && <Note kind="ok">{msg.ok}</Note>}
        {msg?.bad && <Note kind="bad">{msg.bad}</Note>}
        {guide && (
          <ol className="nxa-steps" style={{ paddingLeft: 0, listStyle: "none", marginTop: 8 }}>
            {GUIDE.map(([t, d]) => <li key={t} className="nxa-step"><div><b>{t}</b><p>{d}</p></div></li>)}
          </ol>
        )}
        {open && !data && !msg?.bad && <p className="nxa-dim"><Icon name="spinner" /> Asking each app…</p>}
        {open && data && (
          <div style={{ display: "grid", gap: 10 }}>
            {apps.map((a) => (
              <AppCard key={a.id} app={a} onChanged={load}
                onSync={() => run("/api/admin/downloader/prowlarr-sync", () => "Prowlarr is sending its sites to Sonarr and Radarr.")}
                onRetest={() => run("/api/admin/downloader/prowlarr-retest", (r) => `Tested ${r.tested} site(s); ${r.failed} still failing.`)}
                onAddSites={() => run("/api/admin/downloader/prowlarr-add-sites", (r) => (r.added.length ? `Added ${r.added.join(", ")} and sent them to Sonarr and Radarr.` : "No new sites could be added from this connection.") + (r.skipped.length ? ` Not reachable from here: ${r.skipped.join(", ")}.` : ""))} />
            ))}
            <div className="nxa-card" style={{ padding: 16 }}>
              <div className="nxa-card-head" style={{ marginBottom: 0 }}>
                <div>
                  <h3 style={{ display: "flex", alignItems: "center", gap: 8 }}>Deep search {data.deep?.running && <span className="nxa-pill acc"><Icon name="spinner" size={11} /> Running</span>}</h3>
                  <p className="nxa-sub" style={{ margin: 0 }}>Every 6 hours SaveState looks again for seasons and films that are still missing, under other names sites list them by ("Show (2009) Season 4", "Film (2019)"), and hands well-seeded copies to Sonarr and Radarr.
                    {data.deep?.at ? ` Last run ${new Date(data.deep.at).toLocaleString()}: checked ${data.deep.checked}, found ${data.deep.sent?.length ?? 0}.` : ""}</p>
                </div>
                <button className="nxa-btn sm primary" disabled={busy || data.deep?.running} onClick={() => run("/api/admin/downloader/deep-search", (r) => (r.running ? "A deep search is already running." : "Deep search started; results appear here as it goes (it takes a few minutes)."))}>
                  <Icon name="bolt" /> Deep search now</button>
              </div>
              {data.deep?.recent?.length > 0 && (
                <ul style={{ margin: "8px 0 0", paddingLeft: 0, listStyle: "none", display: "grid", gap: 4, fontSize: 12.5 }}>
                  {data.deep.recent.map((r) => (
                    <li key={r.key}><span className={`nxa-pill ${r.result.startsWith("sent") ? "ok" : ""}`} style={{ marginRight: 6 }}>{r.result.startsWith("sent") ? "Found" : "Not yet"}</span>
                      {r.result.startsWith("sent") ? r.result.replace(/^sent: /, "") : `${r.title ?? `${r.key.startsWith("tv") ? "Season" : "Film"} ${r.key.split(":").slice(1).join(" ")}`}: ${r.result}`}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
