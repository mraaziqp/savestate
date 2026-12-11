// Turns someone's choices into CSS variables. No DOM here: the build uses it
// for the default look, the app for everyone's own, the studio for previews.
import { THEMES, DEFAULT, ACCENTS, WALLPAPERS, RENAMED, artUrl, CONTROLS, ART } from "./themes.js";

// ── Colour sums ──
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (a) => "#" + a.map((n) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((n, i) => n * (1 - t) + y[i] * t)); };
const lum = (h) => { const [r, g, b] = rgb(h).map((n) => { n /= 255; return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** The nearest shade of c that reads on every given colour. */
export const fit = (c, on, ratio, toward) => {
  const list = [].concat(on);
  const to = toward ?? (lum(list[0]) < 0.18 ? "#ffffff" : "#000000");
  for (let t = 0; t <= 1.001; t += 0.04) { const x = mix(c, to, Math.min(1, t)); if (list.every((o) => contrast(x, o) >= ratio)) return x; }
  return to;
};
const tri = (h) => rgb(h).join(" ");

const NUM = { dim: [70, 95, 80], text: [85, 125, 100], fxd: [0, 100, 55], fxs: [25, 200, 100], wx: [0, 100, 50], wy: [0, 100, 50], wz: [100, 300, 100], wb: [40, 140, 100], wbl: [0, 30, 0], wo: [20, 100, 100], wsat: [0, 160, 100] };
const ONE = { ...Object.fromEntries(Object.entries(CONTROLS).map(([k, [, o]]) => [k, o.map(([v]) => v)])), wf: ["cover", "contain"], wsc: ["all", "home", "games", "media", "cloud"] };
const okFx = (v) => typeof v === "string" && /^[a-z]{2,12}$/.test(v);
/** Choices → every setting filled in. Anything odd falls back to the theme's own. */
export function resolve(prefs, deviceLight = false) {
  const p = { ...(prefs ?? {}) };
  const id = THEMES[p.theme] ? p.theme : DEFAULT;
  const t = THEMES[id];
  for (const k of ["wallpaper", "art"]) if (RENAMED[p[k]]) p[k] = RENAMED[p[k]];
  const s = { sidebar: "auto", width: "normal", wallpaper: "none", dim: 80, text: 100, fxd: 55, fxs: 100, wf: "cover", wsc: "all", ...t.set, theme: id };
  for (const k in ONE) if (ONE[k].includes(p[k])) s[k] = p[k];
  if (p.motion === "subtle" || p.motion === "off") s.motion = p.motion;
  for (const k in NUM) { const [lo, hi, d] = NUM[k]; const v = Number(p[k] ?? s[k] ?? d); s[k] = Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; }
  if (okFx(p.fx)) s.fx = p.fx;
  s.panel = Number.isFinite(Number(p.panel)) && Number(p.panel) >= 35 ? Math.min(100, Math.round(Number(p.panel))) : 0; // 0: the theme's own
  if (typeof p.art === "string" && (p.art === "" || ART.includes(p.art))) s.art = p.art;
  if (typeof p.wallpaper === "string" && (p.wallpaper === "mine" || p.wallpaper === "none" || WALLPAPERS[p.wallpaper])) s.wallpaper = p.wallpaper;
  if (RENAMED[s.art]) s.art = RENAMED[s.art];
  const asked = ONE.mode.includes(p.mode) ? p.mode : t.mode;
  s.mode = asked;
  s.shown = t.only ?? (asked === "auto" ? (deviceLight ? "light" : "dark") : asked);
  s.accent = p.accent && (ACCENTS[p.accent] || /^#[0-9a-f]{6}$/i.test(p.accent)) ? p.accent : "theme";
  s.accent2 = p.accent2 && /^#[0-9a-f]{6}$/i.test(p.accent2) ? p.accent2 : "theme";
  return s;
}

const FONTS = {
  modern: ['"Sora","Inter",ui-sans-serif,system-ui,sans-serif', '"Inter",ui-sans-serif,system-ui,sans-serif'],
  simple: ["ui-sans-serif,system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif", "ui-sans-serif,system-ui,-apple-system,\"Segoe UI\",Roboto,sans-serif"],
  classic: ['"Iowan Old Style","Palatino Linotype",Georgia,Cambria,"Times New Roman",serif', '"Inter",ui-sans-serif,system-ui,sans-serif'],
  rounded: ['"Nunito","Varela Round",ui-rounded,"Sora","Inter",sans-serif', '"Nunito",ui-rounded,"Inter",ui-sans-serif,system-ui,sans-serif'],
  gaming: ['"Cascadia Mono","Consolas","SF Mono",ui-monospace,monospace', '"Inter",ui-sans-serif,system-ui,sans-serif'],
  compact: ['"Inter",ui-sans-serif,system-ui,sans-serif', '"Inter",ui-sans-serif,system-ui,sans-serif'],
};
const STRENGTH = { off: 0, subtle: 0.5, medium: 1, strong: 1.5 };
const FIRST = ["blue", "indigo", "violet", "purple", "fuchsia"], SECOND = ["cyan", "sky", "teal"];

/** Everything filled in → { vars, attrs }. wallUrl: the person's own picture, once loaded. */
export function look(s, wallUrl = "") {
  const t = THEMES[s.theme], dark = s.shown === "dark", c = t[s.shown] ?? t.dark;
  const plain = s.bg === "off";
  const bg = plain ? (dark ? "#000000" : "#ffffff") : c.bg, bg2 = plain ? bg : c.bg2;
  const surf = c.surf, ink = c.ink;
  const base = s.accent === "theme" ? t.acc : ACCENTS[s.accent]?.[1] ?? s.accent;
  const base2 = s.accent2 !== "theme" ? s.accent2 : s.accent === "theme" ? t.acc2 : base;
  // Text in the accent colour must read on the page and on cards; a filled
  // button must carry its own label. This is what keeps any picked colour safe.
  const grounds = [bg, bg2, surf, mix(surf, ink, 0.1), mix(bg, base, 0.3), mix(surf, base, 0.3), mix(bg, base2, 0.3), mix(surf, base2, 0.3)];
  const acct = fit(base, grounds, 4.6), acct2 = fit(base2, grounds, 4.6);
  const label = dark && lum(base) > 0.34 ? "#101018" : "#ffffff";
  const btn = (x) => fit(x, label, 4.6, label === "#ffffff" ? "#000000" : "#ffffff");
  const fill = btn(base), white = fit(base, "#ffffff", 4.6, "#000000"), white2 = fit(base2, "#ffffff", 4.6, "#000000");
  const v = {
    "color-scheme": s.shown,
    "--nx-bg": bg, "--nx-bg2": bg2, "--nx-bgc": tri(bg), "--nx-surf": surf, "--nx-s": tri(surf), "--nx-w": tri(ink), "--nx-k": dark ? "0 0 0" : "255 255 255",
    "--nx-acc": acct, "--nx-acc2": acct2, "--nx-accc": tri(acct), "--nx-acc2c": tri(acct2), "--nx-fill": fill, "--nx-on": label, "--nx-fillw": white, "--nx-fillw2": white2,
    "--nx-ok": dark ? "#4ade9f" : "#04694b", "--nx-warn": dark ? "#fbc54a" : "#854a05", "--nx-bad": dark ? "#ff8fa0" : "#b01235",
    "--color-white": dark ? ink : ink, "--color-black": dark ? "#000000" : "#ffffff",
    "--color-nexus-bg": bg, "--color-nexus-surface": surf, "--color-nexus-accent": acct, "--color-nexus-cyan": acct2, "--color-nexus-violet": acct,
    "--color-nexus-muted": mix(bg, ink, 0.68), "--color-nexus-success": dark ? "#4ade9f" : "#04694b",
  };
  // The same accent for the places that are dark in every theme (players, text on pictures).
  const onDark = ["#141628", "#08090f"], d1 = fit(base, onDark, 4.6), d2 = fit(base2, onDark, 4.6);
  Object.assign(v, { "--nx-dacc": d1, "--nx-dacc2": d2, "--nx-daccc": tri(d1), "--nx-dacc2c": tri(d2) });
  for (const g of ["gray", "slate", "zinc"]) Object.assign(v, { [`--color-${g}-400`]: mix(bg, ink, 0.74), [`--color-${g}-500`]: mix(bg, ink, 0.66), [`--color-${g}-700`]: mix(surf, ink, 0.2), [`--color-${g}-900`]: surf, [`--color-${g}-950`]: bg });
  const family = (names, text, solid) => {
    const end = dark ? "#ffffff" : "#000000";
    const sh = { 50: mix(text, end, 0.8), 100: mix(text, end, 0.65), 200: mix(text, end, 0.45), 300: mix(text, end, 0.25), 400: text, 500: text, 600: solid, 700: mix(solid, "#000000", 0.18), 800: mix(bg, solid, 0.4), 900: mix(bg, solid, 0.28), 950: mix(bg, solid, 0.16) };
    for (const n of names) for (const [k, x] of Object.entries(sh)) v[`--color-${n}-${k}`] = x;
  };
  family(FIRST, acct, white); family(SECOND, acct2, white2);

  // ── Background ──
  const k = STRENGTH[s.intensity] ?? 1;
  const a = (h, n) => `rgb(${tri(h)} / ${Math.min(0.85, n * k).toFixed(3)})`;
  const [g1, g2, g3] = c.glow;
  const top = `linear-gradient(165deg,${mix(bg, bg2, Math.min(1, 0.35 + k * 0.65) * (k ? 1 : 0))},${bg} 60%)`;
  const layers = { solid: "none", off: "none", gradient: top,
    minimal: `radial-gradient(70% 40% at 50% -10%,${a(g1, 0.22)},transparent 70%)`,
    atmospheric: `repeating-radial-gradient(circle at 78% -20%,rgb(${tri(ink)} / ${(0.03 * k).toFixed(3)}) 0 1px,transparent 1px 34px),radial-gradient(60% 48% at var(--nx-p1,80% -6%),${a(g1, dark ? 0.42 : 0.6)},transparent 70%),radial-gradient(50% 44% at var(--nx-p2,6% 100%),${a(g2, dark ? 0.28 : 0.5)},transparent 70%),radial-gradient(34% 34% at var(--nx-p3,100% 78%),${a(g3, dark ? 0.16 : 0.35)},transparent 70%),${top}` };
  v["--nx-bgimg"] = layers[s.bg] ?? "none";
  const pic = (id, small) => WALLPAPERS[id]?.[1] === "art" ? `url("${artUrl(id, small)}")` : WALLPAPERS[id]?.[1];
  const mine = s.wallpaper === "mine";
  const w = s.bg === "off" ? null : mine ? (wallUrl ? `url("${wallUrl}")` : null) : WALLPAPERS[s.wallpaper] ? pic(s.wallpaper) : null;
  v["--nx-wall"] = w ?? "none";
  v["--nx-wall-sm"] = w && !mine && WALLPAPERS[s.wallpaper][1] === "art" ? pic(s.wallpaper, true) : v["--nx-wall"];
  v["--nx-veil"] = w ? `rgb(${tri(bg)} / ${(mine ? Math.max(0, Math.min(95, s.dim) - 15) : Math.max(70, Math.min(95, s.dim))) / 100})` : "transparent";
  // The person's own picture: where it sits, how big, how bright. Built-in ones are centred.
  Object.assign(v, mine ? {
    "--nx-wpos": `${s.wx}% ${s.wy}%`, "--nx-wzoom": String(s.wz / 100), "--nx-wsize": s.wf,
    "--nx-wfilter": `brightness(${s.wb / 100}) saturate(${s.wsat / 100})${s.wbl ? ` blur(${s.wbl}px)` : ""}`, "--nx-wop": String(s.wo / 100),
  } : { "--nx-wpos": "50% 50%", "--nx-wzoom": "1", "--nx-wsize": "cover", "--nx-wfilter": "none", "--nx-wop": "1" });
  v["--nx-art"] = s.art ? `url("${artUrl(s.art)}")` : "none";
  v["--nx-art-sm"] = s.art ? `url("${artUrl(s.art, true)}")` : "none";

  // ── Cards, corners, spacing, lettering ──
  const line = `rgb(${tri(ink)} / .13)`, r = { sharp: 6, soft: 12, round: 18, pill: 26 }[s.radius] ?? 16;
  const panel = s.panel ? s.panel / 100 : null;
  const shadow = dark ? "0 12px 34px rgb(0 0 0 / .34)" : "0 8px 26px rgb(40 44 80 / .13)";
  Object.assign(v, {
    "--nx-card": panel != null ? `rgb(${tri(s.card === "soft" ? mix(bg, ink, dark ? 0.075 : 0.045) : surf)} / ${panel})` : s.card === "glass" ? `rgb(${tri(surf)} / .66)` : s.card === "soft" ? mix(bg, ink, dark ? 0.075 : 0.045) : s.card === "elevated" ? surf : s.card === "outline" ? `rgb(${tri(surf)} / .35)` : mix(bg, surf, 0.75),
    "--nx-cardline": s.card === "flat" ? line : s.card === "glass" ? `rgb(${tri(ink)} / .1)` : s.card === "outline" ? `rgb(${tri(acct)} / .45)` : "transparent",
    "--nx-cardshadow": s.card === "elevated" ? shadow : "none", "--nx-cardblur": s.card === "glass" ? "blur(14px)" : "none",
    "--nx-line": line, "--nx-r": `${r}px`, "--radius-lg": `${r * 0.5}px`, "--radius-xl": `${r * 0.7}px`, "--radius-2xl": `${r}px`, "--radius-3xl": `${r * 1.35}px`,
    "--spacing": { compact: ".22rem", comfortable: ".25rem", spacious: ".275rem" }[s.density] ?? ".25rem",
    "--nx-gap": { compact: "12px", comfortable: "20px", spacious: "30px" }[s.density] ?? "20px", "--nx-pad": { compact: "13px", comfortable: "20px", spacious: "26px" }[s.density] ?? "20px",
    "--nx-tile": { compact: "96px", comfortable: "124px", spacious: "156px" }[s.density] ?? "124px",
    "--nx-display": (FONTS[s.font] ?? FONTS.modern)[0], "--font-sans": (FONTS[s.font] ?? FONTS.modern)[1], "--default-font-family": (FONTS[s.font] ?? FONTS.modern)[1],
    "--font-weight-black": "700", "--font-weight-extrabold": "700",
    "--nx-tscale": String(s.text / 100), "--nx-maxw": { narrow: "960px", normal: "1180px", wide: "1480px", full: "100%" }[s.width] ?? "1180px",
    "--nx-fxs": String(s.fxs / 100), "--nx-fxd": String(s.fxd / 100),
    "--nx-glow": `0 0 0 1px rgb(${tri(acct)} / .35),0 0 24px rgb(${tri(acct)} / .28)`,
    "--nx-glow2": `0 0 0 1px rgb(${tri(acct2)} / .3),0 0 22px rgb(${tri(acct2)} / .25)`,
  });
  return { vars: v, attrs: { "data-nx-theme": s.theme, "data-nx-mode": s.shown, "data-nx-motion": s.motion, "data-nx-side": s.sidebar, "data-nx-bg": s.bg, "data-nx-art": s.art ? "on" : "off", "data-nx-density": s.density,
    "data-nx-fx": s.bg === "off" ? "none" : s.fx, "data-nx-edge": s.edge, "data-nx-font": s.font, "data-nx-card": s.card, "data-nx-radius": s.radius, "data-nx-width": s.width, "data-nx-wscope": w ? s.wsc : "all", "data-nx-wall": w ? (mine ? "mine" : "on") : "off" } };
}
export const cssOf = (vars) => Object.entries(vars).map(([k, x]) => `${k}:${x}`).join(";");
