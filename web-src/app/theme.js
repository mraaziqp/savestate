// The theme engine, started by boot.js: one per page, at window.__nxTheme.
//
// Three layers make the look on screen:
//   account  – what the account holds (server/appearance.ts): theme, colours, style
//   device   – device.js: this device's own look (if it doesn't follow the
//              account), its own wallpaper and how that picture sits
//   trial    – what Theme Studio is trying out; only keep() saves it
// The last look is remembered on the device with the sign-in it belongs to,
// and a small script in index.html puts it on before the first paint.
import { THEMES, DEVICE_KEYS } from "./themes.js";
import { resolve, look, cssOf } from "./theme-look.js";
import { wall, readDevice, writeDevice, weakDevice } from "./device.js";
import { startFx } from "./fx.js";

export const LOOK_KEY = "nx_look";

export function startTheme() {
  if (window.__nxTheme) return window.__nxTheme;
  const root = document.documentElement;
  const token = () => { try { return localStorage.getItem("nexus_token") || ""; } catch { return ""; } };
  // Who the sign-in belongs to, so one person's look is never put on another's
  // screen. A refreshed token is still the same person.
  const who = () => { try { const p = JSON.parse(atob(token().split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return `${p.userId ?? "host"}:${p.profileId ?? ""}`; } catch { return ""; } };
  const light = window.matchMedia?.("(prefers-color-scheme: light)");
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const subs = new Set();
  let me = who(), saved = null, trial = null, lastLoad = 0, saving = 0, changes = 0, applied = [];
  let dev = readDevice(me);
  // This device's own picture (IndexedDB), and one saved on the account by an
  // older version (shown until it is moved here or removed).
  let wallUrl = "", oldWallId = null, oldWallUrl = "";
  let fresh = null; // a new picture being tried out: stored only when kept
  const toss = () => { if (fresh) URL.revokeObjectURL(fresh.url); fresh = null; };
  try { const c = JSON.parse(localStorage.getItem(LOOK_KEY) || "null"); if (c && c.who === me && me) saved = c.prefs; } catch { /* private mode */ }

  const own = () => (dev.sync === "device" && dev.own ? dev.own : saved ?? {});
  const current = () => ({ ...own(), ...dev.over });
  const shownWall = (p) => fresh?.url ?? (p?.wallpaper === "mine" ? wallUrl || oldWallUrl : "");
  const perf = () => dev.perf === "on" || (dev.perf === "auto" && weakDevice());
  const fx = startFx();

  function paint() {
    const p = trial ?? current();
    const full = resolve(p, light?.matches);
    const l = look(full, shownWall(p));
    for (const k of applied) if (!(k in l.vars)) root.style.removeProperty(k);
    applied = Object.keys(l.vars);
    for (const [k, x] of Object.entries(l.vars)) root.style.setProperty(k, x);
    for (const [k, x] of Object.entries(l.attrs)) root.setAttribute(k, x);
    const motion = still?.matches && full.motion !== "off" ? "minimal" : full.motion;
    root.setAttribute("data-nx-motion", motion);
    root.setAttribute("data-nx-perf", perf() ? "on" : "off");
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", l.vars["--nx-bg"]));
    fx.set({ fx: l.attrs["data-nx-fx"], motion, perf: perf(), speed: full.fxs / 100, density: full.fxd / 100, colours: [l.vars["--nx-acc"], l.vars["--nx-acc2"], ...THEMES[full.theme][full.shown === "light" && THEMES[full.theme].light ? "light" : "dark"].glow], dark: full.shown === "dark" });
    if (!trial) {
      try {
        if (me) { const first = look(full, ""); localStorage.setItem(LOOK_KEY, JSON.stringify({ who: me, prefs: saved, css: cssOf(first.vars), attrs: { ...first.attrs, "data-nx-motion": motion } })); }
        else localStorage.removeItem(LOOK_KEY);
      } catch { /* private mode */ }
    }
    bar();
    subs.forEach((f) => f());
  }
  async function call(url, opts = {}) {
    const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token()}`, ...(opts.headers ?? {}) } });
    const d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.error ?? "That didn't save. Check your connection and try again.");
    return d;
  }
  async function loadWall() {
    const at = me;
    const w = await wall.get(me);
    if (at !== me) return;
    if (wallUrl) URL.revokeObjectURL(wallUrl);
    wallUrl = w?.blob ? URL.createObjectURL(w.blob) : "";
    paint();
  }
  async function loadOldWall(id) {
    oldWallId = id;
    if (oldWallUrl) { URL.revokeObjectURL(oldWallUrl); oldWallUrl = ""; }
    if (!id || wallUrl) return paint();
    try {
      const r = await fetch("/api/appearance/wallpaper", { headers: { Authorization: `Bearer ${token()}` } });
      const b = r.ok ? await r.blob() : null;
      if (b && id === oldWallId) oldWallUrl = URL.createObjectURL(b);
    } catch { /* offline: the look without the picture */ }
    paint();
  }
  async function load() {
    if (!me || saving) return;
    lastLoad = Date.now();
    const at = me, n = changes;
    const d = await call("/api/appearance").catch(() => null);
    if (!d || at !== me || n !== changes) return;
    const changed = JSON.stringify(d.prefs) !== JSON.stringify(saved);
    saved = d.prefs;
    if (d.wallpaperId !== oldWallId) return loadOldWall(d.wallpaperId);
    if (changed) paint();
  }
  const saveDevice = () => writeDevice(me, dev);
  /** Account settings only: nothing that belongs to this device. */
  const forAccount = (p) => { const o = { ...p }; for (const k of DEVICE_KEYS) delete o[k]; if (o.wallpaper === "mine") { if (saved?.wallpaper && saved.wallpaper !== "mine") o.wallpaper = saved.wallpaper; else delete o.wallpaper; } return o; };

  // ── "Keep it?" bar, on every page while something is being tried out ──
  let el = null, note = "";
  function bar() {
    if (!trial) { el?.remove(); el = null; note = ""; return; }
    if (!el) {
      el = document.createElement("div");
      el.className = "nx-trybar"; el.setAttribute("role", "region"); el.setAttribute("aria-label", "Theme preview");
      const t = document.createElement("span"); t.setAttribute("role", "status");
      const no = document.createElement("button"); no.type = "button"; no.textContent = "Cancel"; no.onclick = () => T.cancel();
      const yes = document.createElement("button"); yes.type = "button"; yes.className = "go"; yes.textContent = "Keep this look"; yes.onclick = () => T.keep().catch(() => {});
      el.append(t, no, yes); document.body.appendChild(el);
    }
    el.firstChild.textContent = note || `Trying ${THEMES[resolve(trial).theme].name}`;
    el.lastChild.disabled = !!saving;
  }
  const notify = () => subs.forEach((f) => f());

  const T = {
    get saved() { return saved; }, get trial() { return trial; }, get signedIn() { return !!me; }, get who() { return me; },
    /** The settings in force (before filling in), trial included. */
    get mine() { return trial ?? current(); },
    get kept() { return current(); },
    get device() { return dev; },
    get wallUrl() { return fresh?.url ?? wallUrl ?? ""; }, get hasWall() { return !!(fresh || wallUrl); },
    get oldWall() { return !wallUrl && oldWallId ? oldWallUrl || "loading" : ""; },
    get perf() { return perf(); },
    now: () => resolve(trial ?? current(), light?.matches),
    on(f) { subs.add(f); return () => subs.delete(f); },
    /** Try out some choices. Nothing is saved. */
    preview(prefs) { note = ""; trial = !fresh && JSON.stringify(prefs ?? {}) === JSON.stringify(current()) ? null : prefs; paint(); },
    cancel() { if (saving) return; trial = null; toss(); paint(); },
    async keep() {
      const want = trial; if (!want || saving) return;
      saving = 1; changes++; note = "Saving…"; bar();
      try {
        if (fresh && want.wallpaper === "mine") {
          await wall.put(me, fresh.blob, fresh.name);
          if (wallUrl) URL.revokeObjectURL(wallUrl);
          wallUrl = fresh.url; fresh = null;
        }
        const over = {}; for (const k of DEVICE_KEYS) if (want[k] !== undefined) over[k] = want[k];
        if (want.wallpaper === "mine") over.wallpaper = "mine";
        dev = { ...dev, over, recent: [resolve(want).theme, ...dev.recent.filter((x) => x !== resolve(want).theme)].slice(0, 8) };
        const acct = forAccount(want);
        if (dev.sync === "device" || !me) dev.own = acct;
        else {
          const d = await call("/api/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefs: acct }) });
          saved = d.prefs;
        }
        saveDevice();
        if (trial === want) { trial = null; toss(); } note = "";
      } catch (e) { note = e.message; throw e; } finally { saving = 0; paint(); }
    },
    /** Try out a new picture from this device. Stored (here only) when kept. */
    setWall(blob, name = "") { toss(); fresh = { blob, name, url: URL.createObjectURL(blob) }; },
    /** Forget this device's picture. */
    async dropWall() {
      toss(); await wall.drop(me);
      if (wallUrl) URL.revokeObjectURL(wallUrl); wallUrl = "";
      if (dev.over.wallpaper === "mine") { const { wallpaper, ...rest } = dev.over; dev = { ...dev, over: rest }; saveDevice(); }
      if (trial?.wallpaper === "mine") { const { wallpaper, ...rest } = trial; trial = rest; }
      paint();
    },
    /** A picture an older version kept on the account: bring it here, then remove it there. */
    async moveOldWall() {
      if (!oldWallId) return;
      const r = await fetch("/api/appearance/wallpaper", { headers: { Authorization: `Bearer ${token()}` } });
      if (r.ok) { await wall.put(me, await r.blob(), "From your account"); dev = { ...dev, over: { ...dev.over, wallpaper: "mine" } }; saveDevice(); }
      await T.dropOldWall();
      await loadWall();
    },
    async dropOldWall() {
      if (!oldWallId) return;
      await call("/api/appearance/wallpaper", { method: "DELETE" });
      if (saved?.wallpaper === "mine") { const p = forAccount({ ...saved, wallpaper: "none" }); const d = await call("/api/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefs: p }) }).catch(() => null); if (d) saved = d.prefs; }
      if (oldWallUrl) URL.revokeObjectURL(oldWallUrl);
      oldWallUrl = ""; oldWallId = null; paint();
    },
    /** Change this device's own record (sync choice, favourites, saved looks, performance). */
    setDevice(f) {
      const next = f({ ...dev });
      if (next.sync === "device" && !next.own) next.own = forAccount(current());
      dev = next; saveDevice(); paint();
    },
    section(key) {
      if (!key) return;
      const was = root.getAttribute("data-nx-sec");
      root.setAttribute("data-nx-sec", key);
      // Page change: the content comes in softly (theme.css, nx-enter).
      const area = document.querySelector(".nexus-content-area");
      if (area && was !== null) { area.classList.remove("nx-enter"); void area.offsetWidth; area.classList.add("nx-enter"); }
    },
  };
  window.__nxTheme = T;
  light?.addEventListener?.("change", paint);
  still?.addEventListener?.("change", paint);
  // Signed in, out, or changed profile without a page load.
  setInterval(() => {
    const w = who(); if (w === me) return;
    me = w; saved = null; trial = null; toss(); dev = readDevice(me);
    if (wallUrl) { URL.revokeObjectURL(wallUrl); wallUrl = ""; }
    if (oldWallUrl) { URL.revokeObjectURL(oldWallUrl); oldWallUrl = ""; } oldWallId = null;
    paint(); void load(); void loadWall();
  }, 1000);
  // A change made on another device shows up when coming back to this one.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastLoad > 60_000) void load(); });
  if (document.body) paint(); else document.addEventListener("DOMContentLoaded", paint);
  void load(); void loadWall();
  return T;
}
