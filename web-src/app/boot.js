// Runs before the app (a <script type="module"> in index.html), without React.
//
//  - Mirrors the sign-in token into a session cookie, so <img>, <audio> and
//    <video> requests (which cannot carry an Authorization header) are still
//    signed in. Music streams need this.
//  - Swaps a token past its first week for a fresh one, so someone who uses
//    the app is never signed out mid-use.
//  - Turns two refusals the app itself does not understand into something a
//    person can act on: 402 "that is on another plan" becomes a notice with a
//    link to Plans, and 401 "your password was changed" signs this device out.
import "./devices.js";
import "./savesync.js";
import { sectionOf, openTabs } from "./sections.js";
import { startTheme } from "./theme.js";
import { standIn } from "./standin.js";

(() => {
  if (window.__nexusBoot) return;
  window.__nexusBoot = true;
  startTheme();

  const KEY = "nexus_token";
  const read = () => { try { return localStorage.getItem(KEY) || ""; } catch { return ""; } };
  const sameOrigin = /^https?:$/.test(location.protocol);

  // ── Admin-only controls ─────────────────────────────────────────────────
  // Parts of the compiled app that only an admin can use are tagged
  // .nx-admin-only (see build.mjs) and hidden for everyone else. This is
  // tidiness, not security: the server refuses those calls regardless.
  const ADMIN_FLAG = "nexus_is_admin";
  const style = document.createElement("style");
  style.textContent = 'html:not([data-nx-admin="1"]) .nx-admin-only{display:none!important}'
    // Playing in the browser on a touch screen (EmulatorJS): the player
    // filled the screen minus a 16 px border and its game area didn't shrink,
    // so in landscape Start/Select sat below the screen edge, and the
    // on-screen buttons were 50 px (L/R 50x31). The player now fills the
    // screen and the pad is scaled up, layout kept, so nothing overlaps.
    + '@media (pointer:coarse),(max-width:767px){'
    + '.fixed.z-\\[200\\]:has(#ejs-game-container){inset:0!important;border-radius:0!important}'
    + '.fixed.z-\\[200\\]:has(#ejs-game-container)>.flex-1{min-height:0!important}'
    + '#ejs-game-container,#ejs-game-container .ejs_parent{height:100%!important;max-height:100%!important}'
    + '.ejs_virtualGamepad_left{transform:scale(1.35);transform-origin:left bottom}'
    + '.ejs_virtualGamepad_right{transform:scale(1.35);transform-origin:right bottom}'
    + '.ejs_virtualGamepad_bottom{transform:scale(1.25);transform-origin:center bottom}'
    + '.ejs_virtualGamepad_button{font-weight:800!important}'
    + '}'
    // Films' delete buttons were a faint icon that only lit up on hover:
    // touch screens have no hover, so they were all but invisible there.
    + '@media (hover:none){button[title="Delete"],button[title="Delete series"]{opacity:1!important;padding:8px!important}}'
    // Short landscape screens: a slimmer header, so the game gets the height.
    + '@media (pointer:coarse) and (max-height:500px),(max-height:500px) and (max-width:950px){'
    + '.fixed.z-\\[200\\]:has(#ejs-game-container)>:first-child:not(.flex-1){padding-top:2px!important;padding-bottom:2px!important;min-height:0!important}'
    + '.ejs_virtualGamepad_left{transform:scale(1.25)}.ejs_virtualGamepad_right{transform:scale(1.25)}.ejs_virtualGamepad_bottom{transform:scale(1.15)}'
    // Scaled from the bottom, L and R rose under the header: bring them down.
    + '.ejs_virtualGamepad_button.b_l,.ejs_virtualGamepad_button.b_r,.ejs_virtualGamepad_button.b_l2,.ejs_virtualGamepad_button.b_r2{margin-top:30px}'
    + '}'
    // Game details on phones and short landscape screens: one scrolling column (build.mjs 3f).
    + '@media (max-width:767px),(max-height:560px){'
    + '.nx-detail-wrap{padding:6px!important;align-items:stretch!important}'
    + '.nx-detail{max-height:none!important;height:auto!important;max-width:none!important;flex-direction:column!important;overflow-y:auto!important;-webkit-overflow-scrolling:touch;overscroll-behavior:contain}'
    + '.nx-detail-side{width:100%!important;padding:16px!important;overflow:visible!important;flex:none!important}'
    + '.nx-detail-side img{max-height:38vh;width:auto;max-width:100%;margin:0 auto;object-fit:contain}'
    + '.nx-detail-main{padding:16px!important;overflow:visible!important;flex:none!important}'
    + '.nx-detail-main .overflow-y-auto{overflow:visible!important}'
    + '.nx-detail-title{font-size:26px!important;line-height:1.15!important}'
    + '}'
    // Phones: flex items in the content area may shrink below their content
    // (long BIOS paths, status lines pushed pages 20-130px wider than the
    // screen), and words too long for the line break instead of overflowing.
    + 'main{overflow-wrap:break-word}main .flex-1{min-width:0}'
    // A grid with no columns set sizes its one column to the widest content
    // (Remote Bridge: 430px on a 390px phone); let it shrink to the screen.
    + '@media (max-width:639px){main .grid:not([class*=" grid-cols-"]):not([class^="grid-cols-"]){grid-template-columns:minmax(0,1fr)}}'
    // Big Picture: fills the screen (a parent's spacing gave it a bottom margin), and the selected game's cover large beside its title.
    + '.nx-bp{margin:0!important}'
    // Game details: the option that works on this device first; the cover leaves room for it.
    + '.nx-playopts{display:flex;flex-direction:column;gap:.5rem}.nx-playopts>*{margin:0!important}.nx-playopts>p{order:-2}.nx-playopts>.nx-first{order:-1;border-width:2px}'
    + '@media (min-width:768px) and (max-height:900px){.nx-detail-cover{max-height:40vh;width:auto!important;margin:0 auto 1rem!important;display:block}}'
    + '.nx-bp-cover{position:absolute;right:6vw;top:13vh;height:50vh;aspect-ratio:3/4;object-fit:cover;border-radius:18px;box-shadow:0 30px 90px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.08);z-index:1;pointer-events:none;animation:nxbpIn .45s ease}'
    + '@keyframes nxbpIn{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}'
    + '@media (max-width:1100px),(max-height:620px){.nx-bp-cover{display:none}}'
    // eBooks: covers look like books (spine shading, page edges) and lift on hover.
    + '.nx-book{border-radius:4px 10px 10px 4px!important;transition:transform .25s ease,box-shadow .25s ease;box-shadow:0 10px 28px rgba(0,0,0,.55),0 2px 0 rgba(255,255,255,.04)!important}'
    + '.nx-book::before{content:"";position:absolute;inset:0 auto 0 0;width:9%;max-width:16px;z-index:3;pointer-events:none;background:linear-gradient(90deg,rgba(0,0,0,.55),rgba(255,255,255,.14) 45%,rgba(0,0,0,.25) 70%,transparent)}'
    + '.nx-book::after{content:"";position:absolute;inset:3% -1px 3% auto;width:4px;z-index:3;pointer-events:none;background:repeating-linear-gradient(180deg,rgba(255,255,255,.55) 0 1px,rgba(220,214,200,.35) 1px 2px);border-radius:0 3px 3px 0;opacity:.55}'
    + '.group:hover .nx-book,.nx-book:hover{transform:translateY(-6px) rotate(-.8deg);box-shadow:0 22px 44px rgba(0,0,0,.65),0 0 0 1px rgba(245,158,11,.25)!important}'
    + '@media (prefers-reduced-motion:reduce){.group:hover .nx-book,.nx-book:hover{transform:none}}'
    // Music away from its tab: the page collapses, its fixed bar stays (build.mjs).
    + '.nx-music-away{height:0;overflow:hidden}'
    // Phones: the music bar sits above the bottom navigation instead of over it.
    + '@media (max-width:1023px){.nx-music-bar{bottom:calc(60px + env(safe-area-inset-bottom,0px))!important}}'
    // Phones: the title had 22px because shuffle, repeat and like stayed; they
    // hide below 640px (the lock-screen controls remain). A slim seek bar.
    + '@media (max-width:639px){.nx-music-bar .flex-shrink-0>button:first-child,.nx-music-bar .flex-shrink-0>button:last-child,.nx-music-bar .flex-1.min-w-0>button{display:none!important}}'
    // Touch rules give inputs a 44px minimum height (kept, for fingers); the
    // track is drawn as a centred 4px line inside it.
    + '.nx-music-bar input[type=range]{-webkit-appearance:none;appearance:none;background:linear-gradient(rgba(255,255,255,.16),rgba(255,255,255,.16)) center/100% 4px no-repeat!important;border-radius:0}'
    + '.nx-music-bar input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;width:14px;height:14px;border-radius:50%;background:#c084fc;border:0}'
    + '.nx-music-bar input[type=range]::-moz-range-thumb{width:14px;height:14px;border-radius:50%;background:#c084fc;border:0}'
    + '.nx-controller-focus,button.nx-controller-focus,a.nx-controller-focus,[role="button"].nx-controller-focus,[data-gameid].nx-controller-focus{outline:3px solid #22d3ee!important;outline-offset:3px!important;box-shadow:0 0 24px rgba(34,211,238,.75),inset 0 0 10px rgba(34,211,238,.3)!important;transform:scale(1.03)!important;transition:outline .12s ease,box-shadow .12s ease,transform .15s ease!important;scroll-margin:72px 24px}'
    + '.nx-controller-pressed{transform:scale(.97)!important;filter:brightness(1.25)!important}';
  document.head.appendChild(style);
  const showAdmin = (yes) => {
    if (yes) document.documentElement.dataset.nxAdmin = "1"; else delete document.documentElement.dataset.nxAdmin;
    try { if (yes) localStorage.setItem(ADMIN_FLAG, "1"); else localStorage.removeItem(ADMIN_FLAG); } catch { /* private mode */ }
  };
  // Last known answer first, so an admin's controls do not blink in.
  try { if (read() && localStorage.getItem(ADMIN_FLAG) === "1") document.documentElement.dataset.nxAdmin = "1"; } catch { /* private mode */ }
  async function checkAdmin() {
    const t = read();
    if (!t) return showAdmin(false);
    try {
      const r = await fetch("/api/plans/me", { headers: { Authorization: `Bearer ${t}` } });
      if (r.ok) {
        const me = await r.json();
        showAdmin(!!me.isAdmin);
        // What this plan includes, for screens that check before they start
        // something (Big Picture won't download a PS2 game a plan can't play).
        window.__nxPlanFeatures = me.features ?? null;
        try { localStorage.setItem("nx_plan_features", JSON.stringify(me.features ?? {})); } catch { /* private mode */ }
      }
      else if (r.status === 401) showAdmin(false);
    } catch { /* offline: keep the last answer */ }
  }

  try { window.__nxPlanFeatures = JSON.parse(localStorage.getItem("nx_plan_features") || "null"); } catch { /* private mode */ }

  // ── Household profiles ──────────────────────────────────────────────────
  // Inside a profile the menu offers only the tabs it may open (the shell
  // reads window.__nxAllow; the server refuses the rest regardless).
  const profileId = () => { try { return JSON.parse(atob(read().split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).profileId ?? null; } catch { return null; } };
  try {
    const tabs = JSON.parse(localStorage.getItem("nexus_profile_tabs") || "null");
    if (profileId() && Array.isArray(tabs)) window.__nxAllow = new Set(["home", "appearance", ...tabs]);
    else localStorage.removeItem("nexus_profile_tabs");
  } catch { /* private mode */ }
  // The menu (sections.js): which of the five places to show, and which page
  // each opens for this person. Profiles only get what they may open.
  window.__nxNavOk = (key) => !window.__nxAllow || openTabs(key, { access: { media: true, games: true } }, window.__nxAllow).length > 0;
  window.__nxFirst = (key) => {
    const me = window.__nxMe;
    if (!window.__nxAllow && me && !me.isAdmin) {
      if (key === "media") return "media"; // TabGate shows their own videos to people without an invite
      if (key === "library" && !me.access?.games) return "minigames";
    }
    return openTabs(key, me ?? { access: { media: true, games: true } }, window.__nxAllow)[0]?.id ?? key;
  };
  window.__nxSec = (tab) => sectionOf(tab) ?? tab;
  // A shared profile link (?profile=...) signs this device in as that profile.
  (async () => {
    const q = new URLSearchParams(location.search);
    const link = q.get("profile");
    if (!link) return;
    q.delete("profile");
    const clean = location.pathname + (q.toString() ? "?" + q : "") + location.hash;
    try {
      const r = await fetch("/api/household/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: link }) });
      const body = await r.json().catch(() => ({}));
      if (r.ok && body.token) {
        localStorage.setItem(KEY, body.token);
        localStorage.removeItem("nexus_profile_tabs");
        try { await caches.delete("nexus-api"); } catch { /* no Cache API */ }
        location.replace(clean);
        return;
      }
      history.replaceState(null, "", clean);
      alert(body.error || "This profile link isn't valid any more.");
    } catch { history.replaceState(null, "", clean); }
  })();

  // ── Harmless device refusals ────────────────────────────────────────────
  // Phones and TVs that cannot lock screen rotation or keep the screen awake
  // reject those calls; the player carries on fine without them, but each one
  // surfaced as an unhandled error (100+ reports a month). Registered before
  // the app's own reporter, so these stop here.
  const BENIGN = /screen\.orientation\.lock|orientation\.lock\(\)|WakeLock|Wake Lock|exitFullscreen.*Document not active|ResizeObserver loop|The play\(\) request was interrupted/i;
  window.addEventListener("unhandledrejection", (e) => {
    const r = e.reason;
    if (BENIGN.test(String(r?.message ?? r ?? ""))) { e.preventDefault(); e.stopImmediatePropagation(); }
  });
  window.addEventListener("error", (e) => {
    if (BENIGN.test(String(e.message ?? ""))) { e.preventDefault(); e.stopImmediatePropagation(); }
  });

  // ── Session cookie ──────────────────────────────────────────────────────
  let mirrored = null;
  let lastSeen;
  async function mirror() {
    const t = read();
    if (t !== lastSeen) {
      // A different account (or none) on this browser: what the service
      // worker cached for the previous one (the games list) must not be
      // shown to this one, and admin controls follow the new account.
      if (lastSeen !== undefined) { try { await caches.delete("nexus-api"); } catch { /* no Cache API */ } }
      lastSeen = t;
      checkAdmin();
    }
    if (!sameOrigin) return;
    if (t === mirrored) return;
    mirrored = t;
    try {
      await fetch(t ? "/api/auth/session" : "/api/auth/logout", { method: "POST", headers: t ? { Authorization: `Bearer ${t}` } : {} });
    } catch { mirrored = null; }
  }

  // ── Sliding session ─────────────────────────────────────────────────────
  async function refresh() {
    const t = read();
    if (!t) return;
    try {
      const payload = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
      if (!payload.userId || !payload.iat || Date.now() / 1000 - payload.iat < 7 * 86400) return;
      const r = await fetch("/api/auth/refresh", { method: "POST", headers: { Authorization: `Bearer ${t}` } });
      if (!r.ok) return;
      const next = (await r.json()).token;
      // Only if nobody signed out or switched account while this was in flight.
      if (next && read() === t) { localStorage.setItem(KEY, next); mirrored = next; }
    } catch { /* not a JWT, or offline */ }
  }

  // ── Notices ─────────────────────────────────────────────────────────────
  const shown = new Map();
  function notice(id, text, action) {
    if (Date.now() - (shown.get(id) ?? 0) < 120_000) return;
    // The tab itself already says so (see TabGate).
    if (document.querySelector(".nxa-gate-on")) return;
    shown.set(id, Date.now());
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:6000;display:flex;align-items:center;gap:12px;" +
      "max-width:min(520px,calc(100vw - 24px));padding:12px 14px 12px 16px;border-radius:14px;background:#15172a;color:#f4f5fb;" +
      "border:1px solid rgba(251,191,36,.4);box-shadow:0 18px 50px rgba(0,0,0,.55);font:600 13px/1.4 system-ui,sans-serif";
    const span = document.createElement("span");
    span.textContent = text;
    span.style.flex = "1";
    box.appendChild(span);
    const button = (label, primary, fn) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.style.cssText = `border:0;border-radius:9px;padding:8px 12px;font:700 12px system-ui,sans-serif;cursor:pointer;white-space:nowrap;` +
        (primary ? "background:linear-gradient(135deg,#22d3ee,#4d7cff);color:#03121a" : "background:rgba(255,255,255,.1);color:#f4f5fb");
      b.onclick = () => { box.remove(); fn?.(); };
      box.appendChild(b);
    };
    if (action) button(action.label, true, action.run);
    button("Dismiss", false);
    document.body.appendChild(box);
    setTimeout(() => box.remove(), 12_000);
  }

  // Other parts of the app (the music player) show notices the same way.
  window.__nxNotice = (id, text) => notice(id, text);
  // Plain words for an HTTP status. Screens used to show "HTTP 403" or
  // "Server returned 500"; build.mjs swaps those for this.
  window.__nxHttpText = (s) => (s === 0 ? "Can't reach the server. Check your connection and try again."
    : s === 401 ? "Your sign-in has expired. Please sign in again."
    : s === 402 ? "That's part of a paid plan. See Plans & Pricing."
    : s === 403 ? "You don't have access to that yet. Ask the host, or check your plan."
    : s === 404 ? "That isn't available any more. Refresh the page and try again."
    : s === 409 ? "That changed while you were working. Refresh and try again."
    : s === 413 ? "That file is too big to send."
    : s === 429 ? "Too many tries in a row. Wait a moment and try again."
    : s >= 500 ? "The server had a problem. Please try again in a moment."
    : `That didn't work (code ${s}). Please try again.`);

  // ── The same list, asked for twice at once ──────────────────────────────
  // Opening Games asked the server for the game list five times (the hub,
  // the grid, Play Offline...), on a phone's connection too. Identical GETs
  // of these lists that are in flight together, or within 3 s, now share one
  // answer. If the shared request is cancelled by the caller that started
  // it, the others ask again for themselves.
  const SHARED = /^\/api\/(games|media\/library|media\/progress|plans\/me|plans\/features)$/;
  const shared = new Map();
  const network = window.fetch.bind(window);
  window.fetch = function (input, init) {
    try {
      const href = typeof input === "string" ? input : input instanceof URL ? input.href : null;
      const method = String(init?.method ?? "GET").toUpperCase();
      if (href && method === "GET" && !init?.body) {
        const u = new URL(href, location.href);
        if (u.origin === location.origin && SHARED.test(u.pathname)) {
          const key = `${u.pathname}${u.search}|${new Headers(init?.headers ?? {}).get("authorization") ?? ""}`;
          const hit = shared.get(key);
          if (hit && Date.now() - hit.at < 3000) return hit.p.then((r) => r.clone(), (e) => (init?.signal?.aborted ? Promise.reject(e) : network(input, init)));
          const p = network(input, init);
          shared.set(key, { at: Date.now(), p });
          p.then((r) => { if (!r.ok) shared.delete(key); }, () => shared.delete(key));
          setTimeout(() => { if (shared.get(key)?.p === p) shared.delete(key); }, 3000);
          return p.then((r) => r.clone());
        }
      }
    } catch { /* fall through to a plain request */ }
    return network(input, init);
  };

  // ── Small covers on phones ──────────────────────────────────────────────
  // Card covers were full size (60-75 KB each, 200+ on Games). On a phone
  // the cards ask for /api/art/<id>?w=360 (about 12 KB); the server makes it.
  const smallScreen = (() => { try { return matchMedia("(max-width: 767px)").matches; } catch { return false; } })();
  // ── Pictures that fail ─────────────────────────────────────────────────
  // The older pages show the browser's broken-picture icon or an empty box
  // when a cover, poster or photo can't load. Every failed picture gets one
  // quiet retry, then a designed stand-in for what it is (imagery.jsx).
  document.addEventListener("error", (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || img.dataset.nxfb === "2" || img.src.startsWith("data:")) return;
    if (!img.dataset.nxfb) {
      img.dataset.nxfb = "1";
      const again = img.src + (img.src.includes("?") ? "&" : "?") + "retry=1";
      setTimeout(() => { if (img.isConnected) img.src = again; }, 1200);
      return;
    }
    img.dataset.nxfb = "2";
    const src = img.src, box = img.getBoundingClientRect();
    const title = img.alt || img.closest("[aria-label]")?.getAttribute("aria-label") || img.closest("[title]")?.getAttribute("title") || "";
    const kind = /tmdb|poster|backdrop|img-proxy|\/media\//.test(src) ? "film" : /\/api\/(art|games)\//.test(src) || img.closest(".nxs-art,.gh-game,[data-game]") ? "game"
      : box.width && box.width < 72 && Math.abs(box.width - box.height) < 4 ? "avatar" : "photo";
    img.removeAttribute("srcset");
    img.src = standIn(kind, { title });
    img.classList.add("nx-fallback");
  }, true);

  window.nxThumb = (src) => (smallScreen && typeof src === "string" && /\/api\/art\/[\w-]+$/.test(src) ? `${src}?w=360` : src);

  // ── Refusals ────────────────────────────────────────────────────────────
  // Wraps whatever fetch is current when the app starts calling it; the app's
  // own wrapper (which adds the token) is installed later and calls this one.
  const inner = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const res = await inner(input, init);
    if (res.status !== 402 && res.status !== 401 && res.status !== 403 && res.status !== 409) return res;
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!url || !url.includes("/api/")) return res;
      const body = await res.clone().json().catch(() => null);
      if (res.status === 402 && body?.error === "upgrade_required") {
        window.dispatchEvent(new CustomEvent("nexus:entitlements-changed"));
        notice(`plan:${body.feature}`, body.message || "That isn't included in your plan.", {
          label: "See plans",
          run: () => window.dispatchEvent(new CustomEvent("nexus:navigate-tab", { detail: { tab: "plans" } })),
        });
      } else if (res.status === 409 && body?.code === "stream_limit") {
        screensTaken(body);
      } else if (res.status === 403 && body?.error === "time_up") {
        window.dispatchEvent(new CustomEvent("nexus:time-up", { detail: { timeUp: true, message: body.message } }));
      } else if (res.status === 401 && body?.code === "session_expired" && read()) {
        try { localStorage.removeItem(KEY); } catch { /* ignore */ }
        await mirror();
        location.reload();
      }
    } catch { /* never break the request over a notice */ }
    return res;
  };

  // ── Games the host's own server starts ──────────────────────────────────
  // On the host PC, Play in the game details starts the emulator through the
  // server (POST /api/games/launch, from four places in the compiled
  // details), and the play panel never opened: no steps, no word when it
  // failed, none when the game didn't load ("it says it's launching, then
  // nothing"). Each such launch now drives the play panel (PlayOverlay then
  // follows the game through /api/games/now-playing). Only on the host
  // itself: a phone streaming from the host has its own screens, and a caller
  // that already announced the game is left alone.
  const announced = new Map();
  window.addEventListener("nexus:play", (e) => { const id = e.detail?.game?.id; if (id) announced.set(id, Date.now()); });
  const gameFor = (id) => {
    const last = window.__nxLastGame;
    if (last?.id === id) return last;
    const card = document.querySelector(`[data-gameid="${CSS.escape(id)}"]`);
    const title = card?.querySelector(".nxs-title")?.textContent || card?.getAttribute("title")?.replace(/\s*\([^)]*\)$/, "") || "This game";
    return { id, title };
  };
  const launchInner = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    let id = null;
    try {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
      if (url && String(init?.method ?? "").toUpperCase() === "POST" && new URL(url, location.href).pathname === "/api/games/launch"
        && localStorage.getItem("nexus_setup_role") !== "client" && !window.nxRuns?.isPhone?.()) {
        const b = JSON.parse(String(init?.body ?? "{}"));
        if (b?.game_id && !b.netplay && !b.prefer_client && Date.now() - (announced.get(b.game_id) ?? 0) > 3000) id = String(b.game_id);
      }
    } catch { /* not a launch */ }
    if (!id) return launchInner(input, init);
    const game = gameFor(id);
    const say = (d) => window.dispatchEvent(new CustomEvent("nexus:play", { detail: { mode: "host", game, ...d } }));
    say({ phase: "starting" });
    try {
      const res = await launchInner(input, init);
      const body = await res.clone().json().catch(() => ({}));
      if (res.ok && body.success !== false && (body.launched !== false || body.suppressed)) say({ phase: "started", result: { pid: body.pid ?? null, emulator: body.emulator ?? null, host: true } });
      else say({ phase: "failed", error: body.error || "It didn\u2019t start." });
      return res;
    } catch (e) {
      say({ phase: "failed", error: "SaveState didn\u2019t answer. Try again." });
      throw e;
    }
  };

  // ── Screens in use ──────────────────────────────────────────────────────
  // A film that won't start because the plan's screens are taken: the server
  // answers 409 stream_limit. The player asks through hls.js (XHR) or a plain
  // <video> (which only reports "error"), so both are watched here and the
  // app's "All your screens are in use" panel (ScreensInUse.jsx) opens.
  let screensAt = 0;
  function screensTaken(body) {
    if (Date.now() - screensAt < 4000) return;
    screensAt = Date.now();
    window.dispatchEvent(new CustomEvent("nexus:stream-limit", { detail: body ?? {} }));
  }
  const VIDEO = /\/api\/(media\/(stream|file|hls\/)|stream\/(gdrive|media)\/)/;
  try {
    const open = XMLHttpRequest.prototype.open;
    const send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (method, url) { this.__nxUrl = String(url ?? ""); return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (this.__nxUrl && VIDEO.test(this.__nxUrl)) {
        this.addEventListener("loadend", () => {
          // The NAS is still preparing this film (server/videoprep.ts): the
          // player's error panel shows why, not "stopped responding".
          if (this.status === 503) {
            try { const b = JSON.parse(this.responseText); if (b?.code === "preparing") window.__nxPrepMsg = b.error; } catch { /* not JSON */ }
            return;
          }
          if (this.status !== 409) return;
          let body = null;
          try { if (!this.responseType || this.responseType === "text") body = JSON.parse(this.responseText); } catch { /* binary */ }
          screensTaken(body);
        });
      }
      return send.apply(this, arguments);
    };
  } catch { /* no XHR */ }
  // A <video> that fails: ask whether this device was refused a screen.
  document.addEventListener("error", async (e) => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !VIDEO.test(v.currentSrc || v.src || "")) return;
    const t = read();
    if (!t) return;
    try {
      const r = await fetch("/api/plans/streams", { headers: { Authorization: `Bearer ${t}` } });
      if (!r.ok) return;
      const s = await r.json();
      const others = (s.active ?? []).filter((x) => !x.thisDevice);
      if (s.limit != null && others.length >= s.limit && !(s.active ?? []).some((x) => x.thisDevice)) screensTaken({ limit: s.limit });
    } catch { /* offline */ }
  }, true);

  // ── Games kept for offline play & Storage Quota Allocation ───────────────
  // Unless the site's storage is marked persistent, the browser / WebView
  // allocates only a tiny best-effort temporary quota (often 1-2 GB). Requesting
  // persistence unlocks the device's full available storage pool (e.g. 20-30+ GB).
  const requestPersistence = async () => {
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted?.())) {
        const granted = await navigator.storage.persist();
        if (granted) console.info("[storage] Storage persistence granted; full quota available.");
      }
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        const quotaMB = Math.round((est.quota || 0) / (1024 * 1024));
        const usageMB = Math.round((est.usage || 0) / (1024 * 1024));
        console.info(`[storage] Quota: ${quotaMB} MB, Used: ${usageMB} MB`);
      }
    } catch { /* storage API not supported */ }
  };
  // Asked when someone presses Play on a phone (PhonePlay), or once games are
  // kept in this browser: asking on every page load showed Firefox's storage
  // prompt to people who never keep a game.
  window.__nxRequestStoragePersistence = requestPersistence;
  setTimeout(async () => {
    try {
      if (!navigator.storage?.getDirectory) return;
      const root = await navigator.storage.getDirectory();
      const roms = await root.getDirectoryHandle("nexus-roms").catch(() => null);
      if (!roms) return;
      for await (const _ of roms.keys()) { await requestPersistence(); break; }
    } catch { /* no OPFS */ }
  }, 15_000);

  // ── Games turn the phone sideways ───────────────────────────────────────
  // window.nxLandscape(true) when a game starts on a phone, (false) when it
  // ends. The Android app (NxAndroid 2+) turns the screen itself, even with
  // auto-rotate off. A browser can only lock the orientation in full screen,
  // so it goes full screen first (and leaves it again only if it went in).
  let nxLandscapeFs = false;
  window.nxLandscape = async (on) => {
    try {
      if (window.Capacitor?.isNativePlatform?.()) {
        await window.Capacitor.nativePromise("NxAndroid", "orientation", { mode: on ? "landscape" : "auto" });
        return;
      }
    } catch { /* an older app: do it the browser's way */ }
    try {
      if (on) {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen({ navigationUI: "hide" });
          nxLandscapeFs = true;
        }
        await screen.orientation?.lock?.("landscape");
      } else {
        screen.orientation?.unlock?.();
        if (nxLandscapeFs && document.fullscreenElement) await document.exitFullscreen();
        nxLandscapeFs = false;
      }
    } catch { /* not allowed here (no gesture, a desktop browser): leave it */ }
  };

  // ── The browser player's real loading step ──────────────────────────────
  // The player's "Now Loading" screen covers EmulatorJS's own progress text
  // (.ejs_loading_text: "Download Game Core", "Download Game Data 45%",
  // "Decompress Game Data"), so a long download looked like a hang. Its text
  // and percentage are copied into #nx-ejs-step (added by build.mjs), with a
  // plain note when nothing has moved for 40 seconds.
  {
    const PLAIN = [[/download game core/i, "Getting the emulator"], [/decompress game core/i, "Unpacking the emulator"],
      [/download game bios/i, "Getting the console's system files"], [/download game data|download game/i, "Downloading the game"],
      [/decompress game data|decompress/i, "Unpacking the game"], [/download game state/i, "Getting your save"], [/network error/i, "The download failed (network error)"]];
    let last = "", since = 0, shown = "";
    setInterval(() => {
      const box = document.getElementById("nx-ejs-step");
      if (!box) { last = ""; shown = ""; return; }
      const raw = (document.querySelector("#ejs-game-container .ejs_loading_text, .ejs_loading_text")?.textContent ?? "").trim();
      const now = Date.now();
      if (raw !== last) { last = raw; since = now; }
      const pctM = /(\d{1,3})\s*%/.exec(raw);
      const pct = pctM ? Math.min(100, Number(pctM[1])) : null;
      const plain = raw ? (PLAIN.find(([re]) => re.test(raw))?.[1] ?? raw.replace(/\s*\d{1,3}\s*%.*$/, "")) : "Starting the game";
      const idle = Math.round((now - since) / 1000);
      const note = since && idle >= 40 ? `Nothing has moved for ${idle} s. A big game can take a while on a slow connection; if it stays here, close and try again.` : "";
      const html = `<style>@keyframes nxEjsIndef{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}</style><span>${plain.replace(/[<>&]/g, "")}${pct != null ? ` · ${pct}%` : ""}</span><i style="display:block;height:6px;border-radius:4px;background:rgba(255,255,255,.12);overflow:hidden;margin:8px auto 0;width:min(260px,70vw)"><b style="display:block;height:100%;width:${pct ?? 30}%;background:linear-gradient(90deg,var(--acc,#4d7cff),var(--acc2,#22d3ee));${pct == null ? "animation:nxEjsIndef 1.3s ease-in-out infinite" : "transition:width .3s"}"></b></i>${note ? `<small style="display:block;margin-top:8px;color:#fde68a;max-width:320px">${note}</small>` : ""}`;
      if (html !== shown) { box.innerHTML = html; shown = html; box.style.cssText = "font:600 13px system-ui,sans-serif;color:rgba(255,255,255,.75);margin-top:10px"; }
    }, 400);
  }

  // Full screen during a game turns a phone sideways by itself, and a Rotate
  // button turns it (or back) with one tap. A browser refuses the turn at game
  // start (no tap to answer), and the player's own full-screen button never
  // asked: people had to switch on their phone's auto-rotate (2026-11-15).
  const nxPhone = () => {
    try { return matchMedia("(pointer: coarse)").matches && Math.min(screen.width, screen.height) < 820; } catch { return false; }
  };
  const nxGameOpen = () => !!(window.__nxGameOpen || document.querySelector("#ejs-game-container, .nxe"));
  let nxWantPortrait = false;
  const nxLock = async (mode) => {
    try {
      if (window.Capacitor?.isNativePlatform?.()) {
        await window.Capacitor.nativePromise("NxAndroid", "orientation", { mode });
        return true;
      }
    } catch { /* an older app: the browser's way below */ }
    try {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen({ navigationUI: "hide" });
      }
      await screen.orientation?.lock?.(mode);
      return true;
    } catch { return false; }
  };
  document.addEventListener("fullscreenchange", () => {
    if (!nxPhone()) return;
    try {
      if (document.fullscreenElement && nxGameOpen()) screen.orientation?.lock?.(nxWantPortrait ? "portrait" : "landscape").catch(() => {});
      else if (!document.fullscreenElement) { screen.orientation?.unlock?.(); nxWantPortrait = false; }
    } catch { /* not supported */ }
  });
  let nxRotateBtn = null;
  const nxRotateSync = () => {
    const show = nxPhone() && nxGameOpen();
    if (show && !nxRotateBtn) {
      nxRotateBtn = document.createElement("button");
      nxRotateBtn.type = "button";
      nxRotateBtn.setAttribute("aria-label", "Rotate the game");
      nxRotateBtn.textContent = "↻ Rotate";
      // Below the player's own toolbar (title, save, pause, full screen, close).
      nxRotateBtn.style.cssText = "position:fixed;top:calc(env(safe-area-inset-top,0px) + 68px);left:8px;z-index:2147483000;" +
        "padding:5px 11px;border-radius:999px;border:1px solid rgba(255,255,255,.22);background:rgba(10,12,28,.6);color:#fff;font:600 12px system-ui,sans-serif;" +
        "backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);opacity:.8";
      nxRotateBtn.addEventListener("click", async (e) => {
        e.preventDefault(); e.stopPropagation();
        const landscapeNow = (screen.orientation?.type ?? "").startsWith("landscape") || innerWidth > innerHeight;
        nxWantPortrait = landscapeNow;
        await nxLock(landscapeNow ? "portrait" : "landscape");
      });
      document.body.appendChild(nxRotateBtn);
    } else if (!show && nxRotateBtn) {
      nxRotateBtn.remove(); nxRotateBtn = null;
    }
    if (nxRotateBtn) {
      // Sideways the toolbar's middle is empty (the pad's L button sits under
      // it on the left); upright the toolbar is full, so just below it.
      const wide = innerWidth > innerHeight;
      const st = nxRotateBtn.style;
      st.top = wide ? "calc(env(safe-area-inset-top,0px) + 10px)" : "calc(env(safe-area-inset-top,0px) + 68px)";
      st.left = wide ? "50%" : "8px";
      st.transform = wide ? "translateX(-50%)" : "none";
    }
  };
  setInterval(nxRotateSync, 1000);

  // ── Controller navigation ───────────────────────────────────────────────
  // The shell's gamepad loop hands every press here first (build.mjs,
  // "controller navigation hook"); false leaves it to the shell (LB/RB switch
  // tabs in menu order, Menu opens the sidebar).
  //
  // Rewritten 2026-10-27; the first version was "very messy" to use:
  //   - every press measured every element twice (getComputedStyle), slow
  //     with thousands of cards; now only the few in the right direction are
  //     checked, nearest first;
  //   - held directions scrolled smoothly, so the next press measured the page
  //     mid-scroll and skipped items; repeats now scroll at once;
  //   - inputs, selects, tabs and role="button" items couldn't be reached;
  //   - a card's own buttons were stops of their own; a card is one stop;
  //   - a list re-rendering lost the focus and it restarted at the top; it now
  //     carries on from the same spot on screen;
  //   - B jumped to the sidebar; it now goes back: closes the dialog or
  //     detail open, leaves a text box, and only then goes to the menu.
  const FOCUS_CLS = "nx-controller-focus";
  const PRESS_CLS = "nx-controller-pressed";
  const FOCUSABLE = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [role="link"], [role="option"], [role="menuitem"], [role="switch"], [role="checkbox"], [role="radio"], [tabindex]:not([tabindex="-1"]), [data-gameid], [data-card], [data-gpnav="1"]';
  const CARD = "[data-gameid], [data-card], .nx-game-card";
  const MODALS = '.nxplay, .nx-playmode-modal, .nx-detail, .nx-detail-wrap, .nxw-sheet-wrap, .nxw-pop, [role="dialog"], [aria-modal="true"], .nx-modal';
  let lastFocused = null, lastPoint = null, lastMoveAt = 0, pageFocus = null;

  function clearFocus() {
    document.querySelectorAll("." + FOCUS_CLS).forEach((el) => el.classList.remove(FOCUS_CLS));
  }
  window.addEventListener("pointerdown", () => { clearFocus(); lastFocused = null; pageFocus = null; }, { passive: true });

  // The part of the page the controller works in: the newest dialog, else all of it.
  function scope() {
    const marked = document.querySelectorAll("[data-gpnav-scope]");
    if (marked.length) return marked[marked.length - 1];
    const open = Array.from(document.querySelectorAll(MODALS)).filter((m) => m.getBoundingClientRect().width > 0);
    if (open.length) return open[open.length - 1];
    // A popup drawn as a full-screen layer without a dialog role (Discover's
    // film details): the topmost large fixed layer with buttons. The remote
    // used to move behind it, among the films on the page (2026-11-02).
    let top = null, topZ = -1;
    for (const d of document.querySelectorAll("body > div div.fixed, body > div.fixed")) {
      const r = d.getBoundingClientRect();
      if (r.width < innerWidth * 0.6 || r.height < innerHeight * 0.6) continue;
      if (d.closest(".nx-music-away, .nxr-arrows") || !d.querySelector("button, a[href]")) continue;
      const s = getComputedStyle(d);
      const z = Number(s.zIndex) || 0;
      if (s.position !== "fixed" || z < 30 || s.visibility === "hidden" || Number(s.opacity) === 0) continue;
      if (d.contains(document.querySelector("aside"))) continue; // the app's own frame
      if (z >= topZ) { top = d; topZ = z; }
    }
    return top || document.body;
  }
  const navShown = (el) => {
    if (el.disabled || el.getAttribute("aria-disabled") === "true" || el.closest('[aria-hidden="true"], [inert]')) return false;
    try { return el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }) : true; } catch { return true; }
  };
  // Every stop with its box; sizes only (cheap), visibility is checked later
  // for the few that matter.
  function stops(root) {
    const out = [];
    for (const el of root.querySelectorAll(FOCUSABLE)) {
      // A card is one stop: its own buttons are reached through it.
      if (el.parentElement && el.parentElement.closest(CARD) && root.contains(el.parentElement.closest(CARD))) continue;
      // Floating extras (Pause all, the row arrows) aren't part of the page.
      if (el.closest(".nxpa, .nxr-arrows, [data-gpnav-skip]")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      // The Music page stays mounted off screen while music plays elsewhere
      // (.nx-music-away, only its player bar showing): a TV remote's first
      // press landed in its hidden search box (2026-11-02).
      if ((r.bottom <= 0 || r.top >= innerHeight || r.right <= 0 || r.left >= innerWidth) && el.closest(".nx-music-away")) continue;
      out.push({ el, r });
    }
    return out;
  }
  function inDirection(r1, r2, dir) {
    const c1x = r1.left + r1.width / 2, c1y = r1.top + r1.height / 2;
    const c2x = r2.left + r2.width / 2, c2y = r2.top + r2.height / 2;
    if (dir === "right") return c2x > c1x + 4 && r2.left >= r1.left + 2;
    if (dir === "left") return c2x < c1x - 4 && r2.right <= r1.right - 2;
    if (dir === "down") return c2y > c1y + 4 && r2.top >= r1.top + 2;
    return c2y < c1y - 4 && r2.bottom <= r1.bottom - 2;
  }
  // Gap along the direction, plus twice the sideways gap (none when the two
  // share a row or column), plus a little for off-centre: the item straight
  // ahead wins, then the nearest in the same row or column.
  function score(r1, r2, dir) {
    const h = dir === "left" || dir === "right";
    const along = dir === "right" ? r2.left - r1.right : dir === "left" ? r1.left - r2.right : dir === "down" ? r2.top - r1.bottom : r1.top - r2.bottom;
    const side = h ? Math.max(0, Math.max(r1.top, r2.top) - Math.min(r1.bottom, r2.bottom)) : Math.max(0, Math.max(r1.left, r2.left) - Math.min(r1.right, r2.right));
    const off = h ? Math.abs((r1.top + r1.bottom) / 2 - (r2.top + r2.bottom) / 2) : Math.abs((r1.left + r1.right) / 2 - (r2.left + r2.right) / 2);
    // Something on screen beats something past the edge in the same
    // direction: a press down from the top of Connections skipped the visible
    // buttons for one a screen further down (2026-10-28).
    const offscreen = r2.bottom < 0 || r2.top > innerHeight ? innerHeight * 0.6 : 0;
    return Math.max(0, along) + side * 2 + off * 0.15 + offscreen;
  }
  // Two zones: the side menu and the page. Up and down stay in the zone they
  // start in (a press down in the page used to land on "Friends" in the menu
  // whenever the next card was further away than a menu item, 2026-10-28);
  // left and right cross over only when nothing is left in that direction.
  const zoneOf = (el) => (el && el.closest("aside, nav") ? "menu" : "page");
  function nearest(fromRect, list, dir, skip) {
    const pick = (cands) => {
      const ranked = cands.filter((s) => s.el !== skip && inDirection(fromRect, s.r, dir)).map((s) => ({ el: s.el, d: score(fromRect, s.r, dir) })).sort((a, b) => a.d - b.d);
      for (const c of ranked.slice(0, 40)) if (navShown(c.el)) return c.el;
      return null;
    };
    const zone = skip ? zoneOf(skip) : null;
    if (!zone) return pick(list);
    const same = pick(list.filter((s) => zoneOf(s.el) === zone));
    if (same || dir === "up" || dir === "down") return same;
    return pick(list.filter((s) => zoneOf(s.el) !== zone));
  }
  // Where to start: the item nearest the last spot (after a re-render), else
  // the first thing in the page's content, top left.
  // A popup just opened: the remote starts on its main button ("Get it",
  // "Play"), not on whatever sat under the last spot on the page (it began on
  // a "More like this" film under Discover's film sheet, 2026-11-02).
  let lastScope = null;
  function startPoint(list, root) {
    if (root && root !== document.body && root !== lastScope) {
      lastScope = root;
      lastPoint = null;
      const btns = list.filter((s) => s.el.matches('button, a[href], [role="button"]') && !/close|back|dismiss/i.test(s.el.getAttribute("aria-label") || "") && s.r.bottom > 0 && s.r.top < innerHeight && navShown(s.el));
      btns.sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
      if (btns[0]) return btns[0].el;
    }
    if (!root || root === document.body) lastScope = null;
    if (lastPoint) {
      let best = null, bd = Infinity;
      for (const s of list) {
        const d = Math.hypot(s.r.left + s.r.width / 2 - lastPoint.x, s.r.top + s.r.height / 2 - lastPoint.y);
        if (d < bd && navShown(s.el)) { bd = d; best = s.el; }
      }
      if (best && bd < 400) return best;
    }
    const content = list.filter((s) => !s.el.closest("aside, nav") && s.r.bottom > 0 && s.r.top < innerHeight);
    content.sort((a, b) => (a.r.top - b.r.top) || (a.r.left - b.r.left));
    return (content.find((s) => navShown(s.el)) || list.find((s) => navShown(s.el)))?.el ?? null;
  }
  function focusEl(el, quick) {
    clearFocus();
    el.classList.add(FOCUS_CLS);
    try { el.focus({ preventScroll: true, focusVisible: true }); } catch { /* not focusable: the outline still shows */ }
    try { el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: quick ? "instant" : "smooth" }); } catch { /* old browser */ }
    lastFocused = el;
    if (scope() === document.body) pageFocus = el;
    const r = el.getBoundingClientRect();
    lastPoint = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  function current(root) {
    const a = document.activeElement;
    if (a && a !== document.body && root.contains(a) && a.matches(FOCUSABLE)) return a;
    if (lastFocused && document.body.contains(lastFocused) && root.contains(lastFocused)) return lastFocused;
    // Back from a popup: carry on from the card that opened it, not the top
    // of the page (a film's page on Movies & TV, 2026-11-03).
    if (root === document.body && pageFocus && document.body.contains(pageFocus) && navShown(pageFocus)) { focusEl(pageFocus, true); return pageFocus; }
    return null;
  }
  const typing = (el) => !!el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(button|submit|checkbox|radio|range|color|file|reset|image)$/i.test(el.type || "")));
  function press(el) {
    // A card: its own play/open control, else the card.
    const target = el.matches(CARD) && !el.matches('button, a, [role="button"]') ? (el.querySelector('button, a[href], [role="button"]') || el.firstElementChild || el) : el;
    el.classList.add(PRESS_CLS);
    setTimeout(() => el.classList.remove(PRESS_CLS), 150);
    if (typing(el) || el.tagName === "SELECT") { try { el.focus(); } catch { /* ignore */ } if (el.tagName === "SELECT") { try { el.showPicker?.(); } catch { /* needs a gesture */ } } return; }
    target.click();
  }
  let inBack = false;
  function back(root, ctx, curr) {
    if (typing(document.activeElement)) { const el = document.activeElement; el.blur(); focusEl(el, true); return true; }
    if (ctx?.te) { ctx.ce(null); return true; }
    if (root !== document.body) {
      const close = root.querySelector('[aria-label="Close" i], [aria-label^="Close" i], [data-close], .nxplay-close, [aria-label="Back" i]')
        // A popup with only a "Cancel" button (Discover's quality picker): that,
        // rather than Escape, which closes the whole film sheet behind it.
        || [...root.querySelectorAll("button")].find((b) => /^(cancel|close|back|done)$/i.test(b.textContent.trim()) && navShown(b))
        // An icon-only ✕ or ← with no label (a film's page on Movies & TV):
        // Back left it open (2026-11-03).
        || [...root.querySelectorAll("button")].find((b) => !b.textContent.trim() && b.querySelector("svg.lucide-x, svg.lucide-arrow-left, svg.lucide-chevron-left") && navShown(b));
      if (close && navShown(close)) { close.click(); return true; }
      window.dispatchEvent(new CustomEvent("nexus:play-close"));
      // The shell turns this Escape back into "cancel" and asks again: without
      // the guard each answer sent another Escape, until the page ran out of
      // stack (a film's Play / Download popup on Movies & TV, 2026-11-03).
      if (inBack) return false;
      inBack = true;
      try { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true })); }
      finally { inBack = false; }
      return true;
    }
    if (curr && !curr.closest("aside, nav")) {
      const side = document.querySelector('aside [aria-current="page"], aside [data-active="true"], nav [aria-current="page"]') || document.querySelector("aside button, nav button");
      if (side && navShown(side)) { focusEl(side, false); return true; }
    }
    return false;
  }

  window.__nxGamepadNav = function (action, ctx) {
    // A game has the controller.
    if (document.querySelector("#ejs-game-container, .nxe") || window.__nxGameOpen) return true;
    // Tabs and the menu: the shell knows their order.
    if (action === "lb" || action === "rb") {
      if (document.querySelector("[data-gpnav-scope]")) return true;
      lastFocused = null; lastPoint = null; pageFocus = null; clearFocus();
      setTimeout(() => { const list = stops(scope()); const first = startPoint(list, scope()); if (first) focusEl(first, true); }, 400);
      return false;
    }
    if (action === "menu") return false;

    const root = scope();
    let curr = current(root);
    if (action === "cancel") return back(root, ctx, curr);

    const list = stops(root);
    if (!list.length) return false;
    if (!curr) {
      // Nothing chosen yet (or it went away in a re-render): start here, and
      // for a direction carry on from it.
      curr = startPoint(list, root);
      if (!curr) return false;
      focusEl(curr, true);
      // In a popup the first press lands on its main button and stops there.
      if (action === "confirm" || root !== document.body) return true;
    }
    if (action === "confirm") { press(curr); return true; }

    if (action === "up" || action === "down" || action === "left" || action === "right") {
      // In a text box, left and right move the cursor until it reaches an end.
      if (typing(curr) && (action === "left" || action === "right")) {
        try {
          const atStart = curr.selectionStart === 0 && curr.selectionEnd === 0;
          const atEnd = curr.selectionStart === curr.value.length;
          if ((action === "left" && !atStart) || (action === "right" && !atEnd)) return true;
        } catch { /* number inputs have no cursor */ }
      }
      const now = Date.now();
      const quick = now - lastMoveAt < 320; // a held direction
      lastMoveAt = now;
      const best = nearest(curr.getBoundingClientRect(), list, action, curr);
      if (best) { focusEl(best, quick); return true; }
      // The end of a list that loads more as it scrolls: scroll a little.
      if (action === "down" || action === "up") {
        const box = curr.closest("main") || document.scrollingElement;
        try { (box.scrollHeight > box.clientHeight ? box : document.scrollingElement).scrollBy({ top: action === "down" ? 240 : -240, behavior: "instant" }); } catch { /* ignore */ }
      }
      return true;
    }
    return false;
  };

  // ── PC: keyboard, side-scrolling rows, long lists ──────────────────────
  // 2026-10-28 ("easily scroll on my pc ... games, media, downloader, sorter"):
  //   - the arrow keys move between cards the way a controller does, Enter
  //     opens the one highlighted (not while typing, in a list box or slider,
  //     or with a video playing big);
  //   - a row that scrolls sideways (Continue Watching, a console's games)
  //     shows ‹ › at its ends while the mouse is over it, and can be dragged;
  //   - "Show 48 more" loads by itself as it comes into view.
  const KEY_DIRS = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
  const bigVideo = () => Array.from(document.querySelectorAll("video")).some((v) => { const r = v.getBoundingClientRect(); return r.width > innerWidth * 0.5 && r.height > 120; });
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const t = e.target;
    const dir = KEY_DIRS[e.key];
    // Back (Escape, a TV remote's Back) closes only the topmost popup: the film
    // sheet also listens for Escape, so one press closed the quality picker
    // and the sheet behind it (2026-11-02). Synthetic Escapes (from back()
    // itself) pass through untouched.
    if (e.key === "Escape" && e.isTrusted && !typing(t)) {
      const root = scope();
      if (root !== document.body && root.matches(".nxw-pop, .nx-playmode-modal")) {
        e.preventDefault();
        e.stopPropagation();
        back(root, {}, current(root));
        return;
      }
    }
    // In a one-line text box a TV remote (arrow keys only) was trapped: the
    // arrows moved the text cursor and nothing could leave the box. Up and
    // down now always move on; left and right move the cursor until it
    // reaches an end, then move on (2026-11-02).
    if (dir && t && t.tagName === "INPUT" && typing(t)) {
      if (document.getElementById("ejs-game-container") || window.__nxGameOpen) return;
      if (dir === "left" || dir === "right") {
        try {
          const atStart = t.selectionStart === 0 && t.selectionEnd === 0;
          const atEnd = t.selectionStart === t.value.length;
          if ((dir === "left" && !atStart) || (dir === "right" && !atEnd)) return;
        } catch { /* no cursor (number boxes): move on */ }
      }
      t.blur();
      lastFocused = t;
      if (window.__nxGamepadNav(dir, {})) e.preventDefault();
      return;
    }
    if (typing(t) || (t && (t.tagName === "SELECT" || t.isContentEditable || (t.tagName === "INPUT" && /^(range|radio)$/i.test(t.type)) || t.closest?.('[role="slider"], [role="listbox"], [role="menu"], [data-keys-own]')))) return;
    if (document.querySelector("#ejs-game-container, .nxe") || window.__nxGameOpen || bigVideo()) return;
    if (dir) { if (window.__nxGamepadNav(dir, {})) e.preventDefault(); return; }
    // Enter on a highlighted card that isn't a button itself (buttons and
    // links already open on Enter).
    // A highlighted film card is often not focusable itself (a div), so
    // Enter arrives on the page body: it opens the highlighted item anyway.
    if (e.key === "Enter") {
      const f = document.querySelector("." + FOCUS_CLS);
      if (!f || (t !== f && t !== document.body && t !== document.documentElement)) return;
      if (t === f && f.matches('button, a[href], input, textarea, select')) return; // opens itself
      e.preventDefault();
      press(f);
    }
  });

  // Rows that scroll sideways. Found from what's under the mouse (cached per
  // element); one pair of arrows floats over the row, outside React's tree.
  const sideways = new WeakMap();
  const isRow = (el) => {
    if (sideways.has(el)) return sideways.get(el);
    // overflow-x: auto makes overflow-y compute to auto as well, so a row is
    // told apart by having nothing to scroll up and down (checked below).
    const s = getComputedStyle(el);
    const yes = /(auto|scroll)/.test(s.overflowX) && el.clientHeight >= 60;
    sideways.set(el, yes);
    return yes;
  };
  const rowAt = (node) => {
    for (let el = node, i = 0; el && el !== document.body && i < 10; el = el.parentElement, i++) {
      if (el.nodeType === 1 && isRow(el) && el.scrollWidth > el.clientWidth + 8 && el.scrollHeight <= el.clientHeight + 4) return el;
    }
    return null;
  };
  const arrows = document.createElement("div");
  arrows.className = "nxr-arrows";
  arrows.innerHTML = '<button type="button" class="nxr-arrow nxr-prev" aria-label="Scroll left" tabindex="-1">‹</button><button type="button" class="nxr-arrow nxr-next" aria-label="Scroll right" tabindex="-1">›</button>';
  const css = document.createElement("style");
  css.textContent = ".nxr-arrows{position:fixed;inset:0;pointer-events:none;z-index:60}.nxr-arrow{position:fixed;pointer-events:auto;width:40px;height:64px;border:0;border-radius:12px;background:rgba(8,10,20,.78);color:#fff;font:600 30px/1 system-ui;cursor:pointer;opacity:0;transition:opacity .15s;backdrop-filter:blur(6px);box-shadow:0 4px 18px rgba(0,0,0,.45)}.nxr-arrow.on{opacity:1}.nxr-arrow:hover{background:rgba(34,211,238,.9);color:#001}.nxr-dragging,.nxr-dragging *{cursor:grabbing!important;user-select:none!important}";
  document.head.appendChild(css);
  const prevBtn = arrows.children[0], nextBtn = arrows.children[1];
  let hoverRow = null, arrowTimer = 0;
  const placeArrows = () => {
    if (!hoverRow || !document.body.contains(hoverRow)) { prevBtn.classList.remove("on"); nextBtn.classList.remove("on"); return; }
    const r = hoverRow.getBoundingClientRect();
    const y = Math.max(r.top + 4, Math.min(r.top + r.height / 2 - 32, r.bottom - 68));
    prevBtn.style.top = nextBtn.style.top = y + "px";
    prevBtn.style.left = Math.max(r.left + 4, 4) + "px";
    nextBtn.style.left = Math.min(r.right - 44, innerWidth - 44) + "px";
    prevBtn.classList.toggle("on", hoverRow.scrollLeft > 4);
    nextBtn.classList.toggle("on", hoverRow.scrollLeft + hoverRow.clientWidth < hoverRow.scrollWidth - 4);
  };
  const page = (dir) => { if (hoverRow) { hoverRow.scrollBy({ left: dir * Math.max(200, hoverRow.clientWidth * 0.85), behavior: "smooth" }); setTimeout(placeArrows, 420); } };
  prevBtn.addEventListener("click", (e) => { e.stopPropagation(); page(-1); });
  nextBtn.addEventListener("click", (e) => { e.stopPropagation(); page(1); });
  let moveQueued = false, lastTarget = null;
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    lastTarget = e.target;
    if (moveQueued) return;
    moveQueued = true;
    requestAnimationFrame(() => {
      moveQueued = false;
      if (arrows.contains(lastTarget)) { clearTimeout(arrowTimer); return; }
      const row = rowAt(lastTarget);
      if (row) { clearTimeout(arrowTimer); hoverRow = row; placeArrows(); }
      else if (hoverRow) { clearTimeout(arrowTimer); arrowTimer = setTimeout(() => { hoverRow = null; placeArrows(); }, 250); }
    });
  }, { passive: true });
  document.addEventListener("scroll", () => { if (hoverRow) placeArrows(); }, { passive: true, capture: true });

  // Dragging a row with the mouse scrolls it; the click that ends a drag is
  // swallowed so a card doesn't open.
  let drag = null;
  document.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button !== 0 || arrows.contains(e.target) || typing(e.target)) return;
    const row = rowAt(e.target);
    if (row) drag = { row, x: e.clientX, left: row.scrollLeft, moved: false };
  }, { passive: true });
  document.addEventListener("pointermove", (e) => {
    if (!drag || !(e.buttons & 1)) { drag = null; return; }
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 8) return;
    if (!drag.moved) { drag.moved = true; document.documentElement.classList.add("nxr-dragging"); }
    drag.row.scrollLeft = drag.left - dx;
  }, { passive: true });
  document.addEventListener("pointerup", () => {
    if (!drag) return;
    if (drag.moved) {
      const swallow = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
      document.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener("click", swallow, { capture: true }), 50);
      document.documentElement.classList.remove("nxr-dragging");
      placeArrows();
    }
    drag = null;
  }, true);
  document.addEventListener("dragstart", (e) => { if (drag) e.preventDefault(); });

  // "Show 48 more" buttons load by themselves when they come near the screen
  // ("Show all" stays a choice).
  if ("IntersectionObserver" in window) {
    const watched = new WeakSet();
    const more = new IntersectionObserver((entries) => {
      for (const en of entries) if (en.isIntersecting && navShown(en.target)) { more.unobserve(en.target); watched.delete(en.target); en.target.click(); }
    }, { rootMargin: "0px 0px 700px 0px" });

    const scanButtons = () => {
      if (document.hidden) return;
      for (const b of document.querySelectorAll("main button")) {
        if (!watched.has(b) && /^show \d+ more$/i.test(b.textContent.trim())) { watched.add(b); more.observe(b); }
      }
    };

    if ("MutationObserver" in window) {
      let debounce = null;
      const obs = new MutationObserver(() => {
        if (debounce) return;
        debounce = setTimeout(() => { debounce = null; scanButtons(); }, 300);
      });
      const attachObs = () => {
        const target = document.querySelector("main") || document.body;
        if (target) {
          obs.observe(target, { childList: true, subtree: true });
          scanButtons();
        } else {
          setTimeout(attachObs, 100);
        }
      };
      attachObs();
    } else {
      setInterval(() => { if (!document.hidden) scanButtons(); }, 2500);
    }
  }
  const mountArrows = () => document.body ? document.body.appendChild(arrows) : setTimeout(mountArrows, 50);
  mountArrows();

  mirror();
  refresh();
  // Sign-in and sign-out happen inside the app (same tab), which fires no
  // storage event, so the token is compared on a slow timer as well.
  window.addEventListener("storage", (e) => { if (e.key === KEY) mirror(); });
  setInterval(() => { if (!document.hidden) mirror(); }, 8000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { mirror(); refresh(); } });
})();
