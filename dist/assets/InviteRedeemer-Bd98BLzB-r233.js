// SaveState: the invite page (opened from an invite link).
import { o as Q } from "./rolldown-runtime-CfSZB2vO-r233.js";
import { Er as V, F as u, H as p, Lt as w, Pt as W, Qt as P, Xn as F, fn as T, fr as Z, h as ee, i as te, r as b, rr as L, xn as f, xt as se, yr as ae } from "./vendor-icons-Btsoypng-r233.js";
import { t as re } from "./vendor-react-C_B4NnYc-r233.js";
import { t as m } from "./proxy-BC7yw7QF-r233.js";
var s = Q(V(), 1), e = re(), O = { free: { icon: (0, e.jsx)(p, { className: "w-6 h-6" }), color: "text-white/70", glow: "", bg: "bg-white/[0.03]", border: "border-white/10", label: "Free Access", perks: [{ icon: (0, e.jsx)(f, { className: "w-4 h-4" }), text: "Stream movies & TV shows" }, { icon: (0, e.jsx)(T, { className: "w-4 h-4" }), text: "Full retro gaming library (25+ systems)" }, { icon: (0, e.jsx)(se, { className: "w-4 h-4" }), text: "Music library & playlists" }, { icon: (0, e.jsx)(Z, { className: "w-4 h-4" }), text: "eBooks & Comics reader" }, { icon: (0, e.jsx)(u, { className: "w-4 h-4" }), text: "AI game guide (10/day)" }] }, pro: { icon: (0, e.jsx)(b, { className: "w-6 h-6" }), color: "text-cyan-400", glow: "0 0 50px rgb(var(--nx-acc2c) / 0.15)", bg: "bg-cyan-500/[0.05]", border: "border-cyan-500/25", label: "Pro Access", perks: [{ icon: (0, e.jsx)(f, { className: "w-4 h-4" }), text: "Everything in Free" }, { icon: (0, e.jsx)(T, { className: "w-4 h-4" }), text: "Priority download requests" }, { icon: (0, e.jsx)(u, { className: "w-4 h-4" }), text: "AI game guide (100/day)" }, { icon: (0, e.jsx)(b, { className: "w-4 h-4" }), text: "Cloud game saves" }, { icon: (0, e.jsx)(p, { className: "w-4 h-4" }), text: "Custom profile badge" }] }, unlimited: { icon: (0, e.jsx)(P, { className: "w-6 h-6" }), color: "text-purple-400", glow: "0 0 50px rgb(var(--nx-accc) / 0.15)", bg: "bg-purple-500/[0.05]", border: "border-purple-500/25", label: "Unlimited Access", perks: [{ icon: (0, e.jsx)(f, { className: "w-4 h-4" }), text: "Everything in Pro" }, { icon: (0, e.jsx)(P, { className: "w-4 h-4" }), text: "Unlimited AI guide" }, { icon: (0, e.jsx)(u, { className: "w-4 h-4" }), text: "Upload media to library" }, { icon: (0, e.jsx)(b, { className: "w-4 h-4" }), text: "API access" }, { icon: (0, e.jsx)(p, { className: "w-4 h-4" }), text: "Activity analytics" }] } }, ce = ({ code: h, onRedeemed: U, onSkip: g }) => {
  const [r, z] = (0, s.useState)(null), [y, j] = (0, s.useState)(""), [B, R] = (0, s.useState)(true), [l, D] = (0, s.useState)("register"), [o, M] = (0, s.useState)(""), [N, Y] = (0, s.useState)(""), [c, q] = (0, s.useState)(""), [v, k] = (0, s.useState)(false), [d, n] = (0, s.useState)(""), [S, C] = (0, s.useState)(false), [G, J] = (0, s.useState)(false), [I, X] = (0, s.useState)(null), H = !!localStorage.getItem("nexus_token");
  (0, s.useEffect)(() => {
    fetch(`/api/invite/${h}`).then((t) => t.json()).then((t) => {
      t.error ? j(t.error) : z(t);
    }).catch(() => j("Could not load invite.")).finally(() => R(false));
  }, [h]);
  const _ = async () => {
    if (!o.trim() || !c.trim()) {
      n("Enter username and password");
      return;
    }
    k(true), n("");
    try {
      const t = l === "login" ? "/api/auth/login" : "/api/auth/register", i = l === "login" ? { username: o.trim(), password: c } : { username: o.trim(), password: c, displayName: N.trim() || void 0 }, x = await fetch(t, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(i) }), $ = await x.json();
      if (!x.ok) throw new Error($.error ?? "Auth failed");
      localStorage.setItem("nexus_token", $.token), await A();
    } catch (t) {
      n(t.message ?? "Failed");
    } finally {
      k(false);
    }
  }, A = async () => {
    C(true);
    try {
      const t = await fetch(`/api/invite/${h}/redeem`, { method: "POST", headers: { Authorization: `Bearer ${localStorage.getItem("nexus_token") ?? ""}`, "Content-Type": "application/json" } }), i = await t.json();
      if (!t.ok) throw new Error(i.error ?? "Failed to redeem");
      try {
        const x = r?.host_display_name || r?.host_username || "your host";
        localStorage.setItem("nexus_welcome_pending", JSON.stringify({ hostName: x, tier: i.tier }));
      } catch {
      }
      X(i.tier), J(true);
    } catch (t) {
      n(t.message ?? "Redemption failed");
    } finally {
      C(false);
    }
  };
  if (B) return (0, e.jsx)("div", { className: "fixed inset-0 z-[500] bg-[#050510] flex items-center justify-center", children: (0, e.jsx)(w, { className: "w-8 h-8 text-cyan-400 animate-spin" }) });
  if (y) return (0, e.jsx)("div", { className: "fixed inset-0 z-[500] bg-[#050510] flex items-center justify-center p-4", children: (0, e.jsxs)("div", { className: "max-w-sm w-full text-center space-y-4", children: [(0, e.jsx)("div", { className: "w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center mx-auto", children: (0, e.jsx)(te, { className: "w-7 h-7 text-red-400" }) }), (0, e.jsx)("h2", { className: "text-xl font-black text-white", children: "Invite Invalid" }), (0, e.jsx)("p", { className: "text-sm text-white/40", children: y }), (0, e.jsx)("button", { onClick: g, className: "w-full py-3 rounded-2xl bg-white/[0.05] border border-white/10 text-sm font-bold text-white/60 hover:bg-white/[0.09] transition-colors", children: "Continue anyway" })] }) });
  if (!r) return null;
  const K = r.tier, a = O[K], E = r.host_display_name || r.host_username;
  if (G && I) {
    const t = O[I];
    return (0, e.jsx)(m.div, { initial: { opacity: 0 }, animate: { opacity: 1 }, className: "fixed inset-0 z-[500] bg-[#050510] flex items-center justify-center p-4", children: (0, e.jsxs)("div", { className: "max-w-sm w-full text-center space-y-6", children: [(0, e.jsx)(m.div, { initial: { scale: 0.8, opacity: 0 }, animate: { scale: 1, opacity: 1 }, transition: { type: "spring", delay: 0.1 }, className: `w-20 h-20 rounded-3xl flex items-center justify-center mx-auto border ${t.bg} ${t.border}`, style: { boxShadow: t.glow }, children: (0, e.jsx)("div", { className: t.color, children: t.icon }) }), (0, e.jsxs)("div", { className: "space-y-2", children: [(0, e.jsx)("h2", { className: "text-3xl font-black text-white", children: "You're in!" }), (0, e.jsx)("p", { className: `text-base font-bold ${t.color}`, children: t.label }), (0, e.jsxs)("p", { className: "text-sm text-white/40", children: ["You now have access to ", E, "'s library."] })] }), (0, e.jsx)("ul", { className: "text-left space-y-2 px-2", children: t.perks.map((i) => (0, e.jsxs)("li", { className: "flex items-center gap-2.5 text-sm text-white/60", children: [(0, e.jsx)(L, { className: "w-4 h-4 text-emerald-400 flex-none" }), i.text] }, i.text)) }), (0, e.jsxs)("button", { onClick: U, className: "w-full py-3.5 rounded-2xl bg-nexus-accent text-black font-black text-sm flex items-center justify-center gap-2 hover:bg-nexus-accent/90 transition-colors", children: ["Open Library ", (0, e.jsx)(ae, { className: "w-4 h-4" })] })] }) });
  }
  return (0, e.jsx)("div", { "data-gpnav-scope": "invite-redeemer", className: "fixed inset-0 z-[500] bg-gradient-to-br from-[#050510] via-[#080812] to-black overflow-y-auto", children: (0, e.jsx)("div", { className: "min-h-full flex flex-col items-center justify-center p-4 py-8", children: (0, e.jsxs)(m.div, { initial: { opacity: 0, y: 20 }, animate: { opacity: 1, y: 0 }, className: "max-w-sm w-full space-y-6", children: [(0, e.jsxs)("div", { className: "text-center space-y-1", children: [(0, e.jsx)("p", { className: "text-xs text-white/30 font-bold uppercase tracking-widest", children: "You've been invited by" }), (0, e.jsx)("h1", { className: "text-2xl font-black text-white", children: E }), r.label && (0, e.jsx)("p", { className: "text-sm text-white/40", children: r.label })] }), (0, e.jsxs)(m.div, { initial: { scale: 0.95 }, animate: { scale: 1 }, className: `rounded-3xl border p-5 space-y-4 ${a.bg} ${a.border}`, style: { boxShadow: a.glow }, children: [(0, e.jsxs)("div", { className: "flex items-center gap-3", children: [(0, e.jsx)("div", { className: `w-12 h-12 rounded-2xl flex items-center justify-center ${a.bg} border ${a.border}`, children: (0, e.jsx)("div", { className: a.color, children: a.icon }) }), (0, e.jsxs)("div", { children: [(0, e.jsx)("p", { className: `text-lg font-black ${a.color}`, children: a.label }), (0, e.jsx)("p", { className: "text-xs text-white/30", children: "What you'll have access to:" })] })] }), (0, e.jsx)("ul", { className: "space-y-2", children: a.perks.map((t) => (0, e.jsxs)("li", { className: "flex items-center gap-2.5 text-sm text-white/60", children: [(0, e.jsx)("div", { className: a.color, children: t.icon }), t.text] }, t.text)) })] }), (0, e.jsx)("div", { className: "rounded-2xl border border-white/[0.08] bg-white/[0.02] overflow-hidden", children: H ? (0, e.jsxs)("div", { className: "p-4 space-y-3", children: [(0, e.jsx)("p", { className: "text-sm text-white/60", children: "You're signed in. Click below to claim your access." }), d && (0, e.jsxs)("div", { className: "flex items-center gap-2 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2", children: [(0, e.jsx)(F, { className: "w-3.5 h-3.5 flex-none" }), " ", d] }), (0, e.jsxs)("button", { onClick: () => {
    A();
  }, disabled: S, className: "w-full py-3 rounded-xl bg-nexus-accent text-black font-black text-sm flex items-center justify-center gap-2 hover:bg-nexus-accent/90 transition-colors disabled:opacity-50", children: [S ? (0, e.jsx)(w, { className: "w-4 h-4 animate-spin" }) : (0, e.jsx)(L, { className: "w-4 h-4" }), "Claim ", a.label] })] }) : (0, e.jsxs)("div", { className: "p-4 space-y-3", children: [(0, e.jsx)("div", { className: "flex gap-1 p-1 bg-white/[0.04] rounded-xl", children: ["register", "login"].map((t) => (0, e.jsx)("button", { onClick: () => {
    D(t), n("");
  }, className: `flex-1 py-1.5 rounded-lg text-xs font-bold transition-colors ${l === t ? "bg-nexus-accent text-black" : "text-white/40 hover:text-white"}`, children: t === "register" ? "Create Account" : "Sign In" }, t)) }), (0, e.jsxs)("div", { className: "space-y-2", children: [(0, e.jsx)("input", { value: o, onChange: (t) => M(t.target.value), placeholder: "Username", autoComplete: "username", className: "w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm placeholder-white/20 focus:outline-none focus:border-nexus-accent/60 transition-colors" }), l === "register" && (0, e.jsx)("input", { value: N, onChange: (t) => Y(t.target.value), placeholder: "Display name (optional)", className: "w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm placeholder-white/20 focus:outline-none focus:border-nexus-accent/60 transition-colors" }), (0, e.jsx)("input", { value: c, onChange: (t) => q(t.target.value), type: "password", placeholder: "Password", autoComplete: l === "login" ? "current-password" : "new-password", onKeyDown: (t) => {
    t.key === "Enter" && _();
  }, className: "w-full bg-white/[0.05] border border-white/[0.08] rounded-xl px-3 py-2.5 text-sm placeholder-white/20 focus:outline-none focus:border-nexus-accent/60 transition-colors" })] }), d && (0, e.jsxs)("div", { className: "flex items-center gap-2 text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2", children: [(0, e.jsx)(F, { className: "w-3.5 h-3.5 flex-none" }), " ", d] }), (0, e.jsxs)("button", { onClick: () => {
    _();
  }, disabled: v, className: "w-full py-3 rounded-xl bg-nexus-accent text-black font-black text-sm flex items-center justify-center gap-2 hover:bg-nexus-accent/90 transition-colors disabled:opacity-50", children: [v ? (0, e.jsx)(w, { className: "w-4 h-4 animate-spin" }) : l === "login" ? (0, e.jsx)(W, { className: "w-4 h-4" }) : (0, e.jsx)(ee, { className: "w-4 h-4" }), l === "login" ? "Sign In & Claim Access" : "Create Account & Claim Access"] })] }) }), (0, e.jsx)("button", { onClick: g, className: "w-full text-center text-xs text-white/20 hover:text-white/40 transition-colors py-1", children: "Skip for now" })] }) }) });
};
export {
  ce as InviteRedeemer
};
