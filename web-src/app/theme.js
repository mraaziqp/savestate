// The theme engine, started by boot.js: one per page, at window.__nxTheme.
// "saved" is what the account holds; "trial" is what Theme Studio is trying
// out. Only keep() turns a trial into the saved look, so looking around can
// never change someone's settings. The last look is remembered on the device
// with the account it belongs to, and a small script in index.html puts it on
// before the first paint.
import { THEMES } from "./themes.js";
import { resolve, look, cssOf } from "./theme-look.js";

export const LOOK_KEY = "nx_look";

export function startTheme() {
  if (window.__nxTheme) return window.__nxTheme;
  const root = document.documentElement;
  const token = () => { try { return localStorage.getItem("nexus_token") || ""; } catch { return ""; } };
  // Who the sign-in belongs to, so one person's look is never put on another's
  // screen. A refreshed token is still the same person.
  const who = () => { try { const p = JSON.parse(atob(token().split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return `${p.userId ?? "host"}:${p.profileId ?? ""}`; } catch { return ""; } };
  const light = window.matchMedia?.("(prefers-color-scheme: light)");
  const subs = new Set();
  let me = who(), saved = null, trial = null, wallId = null, wallUrl = "", lastLoad = 0, saving = 0, changes = 0, applied = [];
  // A new picture being tried out: sent only when the look is kept.
  let fresh = null;
  const toss = () => { if (fresh) URL.revokeObjectURL(fresh.url); fresh = null; };
  try { const c = JSON.parse(localStorage.getItem(LOOK_KEY) || "null"); if (c && c.who === me && me) { saved = c.prefs; wallId = c.wallId; } } catch { /* private mode */ }

  function paint() {
    const full = resolve(trial ?? saved, light?.matches);
    const l = look(full, fresh?.url ?? wallUrl);
    for (const k of applied) if (!(k in l.vars)) root.style.removeProperty(k);
    applied = Object.keys(l.vars);
    for (const [k, x] of Object.entries(l.vars)) root.style.setProperty(k, x);
    for (const [k, x] of Object.entries(l.attrs)) root.setAttribute(k, x);
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", l.vars["--nx-bg"]));
    if (!trial) {
      try {
        if (me) { const first = look(full, ""); localStorage.setItem(LOOK_KEY, JSON.stringify({ who: me, prefs: saved, wallId, css: cssOf(first.vars), attrs: first.attrs })); }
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
    const id = wallId, at = me;
    if (wallUrl) { URL.revokeObjectURL(wallUrl); wallUrl = ""; }
    if (!id) return paint();
    try {
      const r = await fetch("/api/appearance/wallpaper", { headers: { Authorization: `Bearer ${token()}` } });
      const b = r.ok ? await r.blob() : null;
      if (b && id === wallId && at === me) { if (wallUrl) URL.revokeObjectURL(wallUrl); wallUrl = URL.createObjectURL(b); }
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
    const wall = d.wallpaperId !== wallId || (d.wallpaperId && !wallUrl);
    wallId = d.wallpaperId;
    if (wall) return loadWall();
    if (changed) paint();
  }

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

  const T = {
    get saved() { return saved; }, get trial() { return trial; }, get wallId() { return fresh ? "new" : wallId; }, get wallUrl() { return fresh?.url ?? wallUrl; }, get signedIn() { return !!me; },
    now: () => resolve(trial ?? saved, light?.matches),
    on(f) { subs.add(f); return () => subs.delete(f); },
    /** Try out some choices. Nothing is saved. */
    preview(prefs) { note = ""; trial = !fresh && JSON.stringify(prefs ?? {}) === JSON.stringify(saved ?? {}) ? null : prefs; paint(); },
    cancel() { if (saving) return; trial = null; toss(); paint(); },
    async keep() {
      const want = trial; if (!want || saving) return;
      saving = 1; changes++; note = "Saving…"; bar();
      try {
        if (fresh && want.wallpaper === "mine") {
          const w = await call("/api/appearance/wallpaper", { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: fresh.blob });
          if (wallUrl) URL.revokeObjectURL(wallUrl);
          wallId = w.wallpaperId; wallUrl = fresh.url; fresh = null;
        }
        const d = await call("/api/appearance", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefs: want }) });
        saved = d.prefs; if (trial === want) { trial = null; toss(); } note = "";
      } catch (e) { note = e.message; throw e; } finally { saving = 0; paint(); }
    },
    /** Try out a new picture. The saved one stays until keep(). */
    setWall(blob) { toss(); fresh = { blob, url: URL.createObjectURL(blob) }; },
    async dropWall() { toss(); if (!wallId) return paint(); changes++; await call("/api/appearance/wallpaper", { method: "DELETE" }); wallId = null; await loadWall(); },
    section(key) { if (key) root.setAttribute("data-nx-sec", key); },
  };
  window.__nxTheme = T;
  light?.addEventListener?.("change", paint);
  // Signed in, out, or changed profile without a page load.
  setInterval(() => { const w = who(); if (w === me) return; me = w; saved = null; trial = null; wallId = null; toss(); if (wallUrl) { URL.revokeObjectURL(wallUrl); wallUrl = ""; } paint(); void load(); }, 1000);
  // A change made on another device shows up when coming back to this one.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && Date.now() - lastLoad > 60_000) void load(); });
  if (document.body) paint(); else document.addEventListener("DOMContentLoaded", paint);
  void load();
  return T;
}
