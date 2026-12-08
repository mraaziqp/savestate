// Sits at the top of the app's content area and steps in when the open tab is
// not available to this member:
//   - its feature belongs to a tier they are not on  -> an upgrade screen;
//   - it shows the host's own media and they have no invite -> a "request
//     access" screen (the tab's own content used to show admin controls and a
//     half-empty library here);
//   - it is the games library and the host's games are private -> a short
//     pointer to the setup guide, above the tab (their own games still work).
// When it shows a full screen it hides the tab's content (.nxa-gate-on in
// styles.js) instead of unmounting it, so the shell needs no other change.
import React, { useState, useEffect, useCallback } from "react";
import { useStyles, api, token, Icon, Note, goTab, store } from "./lib.jsx";
import { openGameSetup } from "./GameSetup.jsx";
import { PhoneBackup } from "./PhoneBackup.jsx";
import { sectionOf } from "./sections.js";

const MEDIA_TABS = new Set(["media", "music", "codex", "torrent", "party", "playlists", "gallery", "photos", "matchmaker"]);
const GAMES_TABS = new Set(["library", "consoles"]);
const PROFILE_TABS = { media: "Movies & TV", music: "Music", codex: "Books", library: "Games", gallery: "Photos", party: "Watch Party", household: "Profiles" };
const TAB_NAMES = { media: "Movies & TV", music: "Music", codex: "eBooks", torrent: "Downloads", party: "Watch Party", playlists: "Playlists",
  gallery: "Photos", photos: "Photo Booklet", matchmaker: "What to Watch" };

// One copy of "what can I use" for every mounted gate, refreshed when the
// window regains focus (an admin may have just changed it) or a request is refused.
let current = null;
let loading = null;
let loadedAt = 0;
const subscribers = new Set();
function loadEntitlements(force = false) {
  if (!token()) { current = null; return Promise.resolve(null); }
  if (loading) return loading;
  if (!force && current && Date.now() - loadedAt < 60_000) return Promise.resolve(current);
  loading = api("/api/plans/me")
    .then((me) => { current = me; window.__nxMe = me; loadedAt = Date.now(); subscribers.forEach((fn) => fn(me)); return me; })
    .catch(() => current)
    .finally(() => { loading = null; });
  return loading;
}
if (typeof window !== "undefined") {
  window.addEventListener("focus", () => { if (subscribers.size) loadEntitlements(); });
  window.addEventListener("nexus:entitlements-changed", () => { if (subscribers.size) loadEntitlements(true); });
}
export function useEntitlements() {
  const [me, setMe] = useState(current);
  useEffect(() => {
    subscribers.add(setMe);
    loadEntitlements();
    return () => { subscribers.delete(setMe); };
  }, []);
  return me;
}

function RequestAccess({ tab }) {
  const [state, setState] = useState({ status: "loading", host: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");

  async function redeem(e) {
    e.preventDefault();
    // Accepts the code or the whole invite link.
    const c = code.trim().replace(/^.*\/invite\//, "").replace(/[?#].*$/, "");
    if (!c) return;
    setBusy(true); setError("");
    try {
      await api(`/api/invite/${encodeURIComponent(c)}/redeem`, { method: "POST", body: {} });
      window.location.reload();
    } catch (err) { setError(err.message); setBusy(false); }
  }

  const load = useCallback(async () => {
    try {
      const host = await fetch("/api/host/public-profile").then((r) => (r.ok ? r.json() : null));
      if (!host?.id) return setState({ status: "closed", host: null });
      const mine = await api("/api/hosts/my-requests").catch(() => []);
      const req = Array.isArray(mine) ? mine.find((r) => r.host_id === host.id) : null;
      setState({ status: req?.status ?? (host.allow_requests ? "none" : "closed"), host });
    } catch { setState({ status: "closed", host: null }); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function ask() {
    setBusy(true); setError("");
    try {
      const r = await api(`/api/hosts/${state.host.id}/request-access`, { method: "POST", body: {} });
      setState((s) => ({ ...s, status: r.status ?? "pending" }));
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }

  const hostName = state.host?.name || state.host?.host_display_name || "the host";
  return (
    <div className="nxa nxa-locked nxa-gate-on">
      <span><Icon name="lock" size={28} /></span>
      <h2>{TAB_NAMES[tab] ?? "This library"} is by invitation</h2>
      <p className="nxa-dim">This is {hostName}'s own library. It is shared with people the host has invited, so it is not part of any plan.</p>
      {state.status === "loading" && <p className="nxa-dim"><Icon name="spinner" /> Checking your access…</p>}
      {state.status === "none" && <button className="nxa-btn primary" disabled={busy} onClick={ask}>{busy ? <Icon name="spinner" /> : <Icon name="mail" />} Ask {hostName} for access</button>}
      {state.status === "pending" && <Note kind="ok">Your request is with {hostName}. This page unlocks as soon as it is approved.</Note>}
      {state.status === "denied" && <Note kind="warn">{hostName} declined your request. If you think that was a mistake, contact them directly.</Note>}
      {state.status === "approved" && <Note kind="ok">You're approved. <button className="nxa-link" onClick={() => window.location.reload()}>Reload to open the library</button></Note>}
      {state.status !== "loading" && state.status !== "approved" && (
        <form className="nxa-row" onSubmit={redeem} style={{ width: "100%", maxWidth: 360 }}>
          <input className="nxa-input sm nxa-grow" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Have an invite code? Paste it here" aria-label="Invite code" autoCapitalize="none" spellCheck={false} />
          <button type="submit" className="nxa-btn sm" disabled={busy || !code.trim()}>Redeem</button>
        </form>
      )}
      {error && <Note kind="bad">{error}</Note>}
      <div className="nxa-row nxa-wrap" style={{ justifyContent: "center" }}>
        <button className="nxa-btn" onClick={() => goTab("phonebackup")}>My Cloud</button>
      </div>
    </div>
  );
}

// Games and Play Offline: say plainly what this device needs. Playing offline
// on a PC needs SaveState for Windows, and nothing used to say so there.
function GameHint({ tab }) {
  const [app, setApp] = useState("checking");
  const [hidden, setHidden] = useState(() => store.get("nx_game_hint", "") === "off");
  const u = typeof navigator === "undefined" ? "" : navigator.userAgent;
  const phone = /Android|iPhone|iPad|iPod/i.test(u);
  const android = /Android/i.test(u);
  const linux = !phone && !/Windows/i.test(u) && /Linux|X11|CrOS/i.test(u);
  const windows = !phone && (/Windows/i.test(u) || linux);
  const appName = linux ? "SaveState for Linux" : "SaveState for Windows";
  useEffect(() => {
    if (!windows) return undefined;
    let live = true;
    fetch("http://127.0.0.1:17373/health", { signal: AbortSignal.timeout(2500) }).then((r) => r.json())
      .then((h) => { if (live) setApp((h.version ?? 0) >= 8 ? "ready" : "old"); })
      .catch(() => { if (live) setApp("missing"); });
    return () => { live = false; };
  }, [windows]);
  if (hidden || (windows && (app === "checking" || app === "ready"))) return null;
  const setup = <button className="nxa-btn sm primary" onClick={openGameSetup}><Icon name="bolt" size={13} /> Set up games</button>;
  let text;
  if (android) text = <>Retro consoles (NES, SNES, Game Boy, Mega Drive, PS1 and more) play right here with touch controls. PSP, PS2, GameCube and Wii play on this phone in free emulator apps (PPSSPP, NetherSX2, Dolphin): Set up games shows which. The rest stream from the host PC with Moonlight.</>;
  else if (phone) text = <>Retro consoles (NES, SNES, Game Boy, Mega Drive, PS1 and more) play right here with touch controls. PS2, GameCube and other big consoles stream from the host PC with the free Moonlight app.</>;
  else if (windows && app === "old") text = <>{appName} on this computer needs an update for the newest setup. Run the installer again, or use Set up games.</>;
  else if (windows) text = <><b>Playing offline on this computer needs {appName}</b> (a one-time install). Retro consoles also play right here in the browser without it. Set up games installs it and gets your consoles ready.</>;
  else text = <>Retro consoles play right here in the browser. Bigger consoles need SaveState for Windows or Linux on a computer, or stream from the host with Moonlight.</>;
  return (
    <div className="nxa" style={{ marginBottom: 10, order: tab === "library" ? 8 : 0 }}>
      <Note kind="info">
        <span>{text}</span>
        <span className="nxa-row nxa-wrap" style={{ marginTop: 8 }}>{setup}{tab !== "emulation" && <button className="nxa-btn sm" onClick={() => goTab("emulation")}>What each console needs</button>}<button className="nxa-btn sm" onClick={() => { store.set("nx_game_hint", "off"); setHidden(true); }}>Got it</button></span>
      </Note>
    </div>
  );
}

export function TabGate({ tab }) {
  const inner = <TabGateInner tab={tab} />;
  if (!GAMES_TABS.has(tab)) return inner;
  return <><GameHint tab={tab} />{inner}</>;
}

function TabGateInner({ tab }) {
  useStyles();
  const me = useEntitlements();
  // The owner's pages: the server refuses their data anyway; this hides the empty page.
  const ownerOnly = !!me && !me.isAdmin && sectionOf(tab) === "admin" && tab !== "hosts" && tab !== "become-host";
  useEffect(() => { if (ownerOnly) goTab("home"); }, [ownerOnly]);
  if (ownerOnly) return <div className="nxa nxa-gate-on" />;
  if (!me || me.isAdmin) return null;

  // Inside a household profile: only the tabs the account holder allowed.
  if (me.profile && tab !== "home" && !me.profile.tabs.includes(tab)) {
    const open = me.profile.tabs.filter((t) => PROFILE_TABS[t]);
    return (
      <div className="nxa nxa-locked nxa-gate-on">
        <span><Icon name="lock" size={28} /></span>
        <h2>Not on {me.profile.name}'s profile</h2>
        <p className="nxa-dim">This part of SaveState isn't switched on for this profile.</p>
        <div className="nxa-row nxa-wrap" style={{ justifyContent: "center" }}>
          {open.map((t) => <button key={t} className="nxa-btn" onClick={() => goTab(t)}>{PROFILE_TABS[t]}</button>)}
        </div>
      </div>
    );
  }

  const locked = me.lockedTabs?.[tab];
  if (locked) {
    return (
      <div className="nxa nxa-locked nxa-gate-on">
        <span><Icon name="lock" size={28} /></span>
        <h2>{locked.label} isn't in your plan</h2>
        <p className="nxa-dim">
          You're on <b style={{ color: "#fff" }}>{me.tier?.name ?? "the free plan"}</b>.{" "}
          {locked.tiers.length ? <>{locked.label} comes with {locked.tiers.join(" or ")}.</> : <>It isn't available on any plan right now.</>}
        </p>
        <button className="nxa-btn primary" onClick={() => goTab("plans")}><Icon name="star" /> See plans</button>
      </div>
    );
  }
  // People who aren't invited to the host's library still have a Media page: their own videos.
  if (tab === "media" && !me.access?.media) {
    return <div className="nxa nxa-gate-on"><PhoneBackup videosOnly />
      <details className="nxa-card" style={{ marginTop: 12 }}><summary style={{ cursor: "pointer" }}>Have an invite to someone's library?</summary><RequestAccess tab={tab} /></details></div>;
  }
  if (MEDIA_TABS.has(tab) && !me.access?.media) return <RequestAccess tab={tab} />;
  if (GAMES_TABS.has(tab) && !me.access?.games) {
    return (
      <div className="nxa" style={{ order: 8 }}>
        <Note>
          The owner's games are by invite. You can play your own games here.{" "}
          <button className="nxa-link" onClick={() => goTab("emulation")}>See exactly what you need <Icon name="arrow" size={12} /></button>
        </Note>
      </div>
    );
  }
  return null;
}
