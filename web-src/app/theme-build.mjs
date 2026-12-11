// Theming at build time.
//
// themeText rewrites fixed colours as theme variables. Our own pages go
// through it as they are bundled. The compiled pages (their sources are lost)
// go through it last, after every patch, and themed.json keeps what each one
// said before, so the next build can put it back: the patches look for the
// original text.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import path from "node:path";
import { resolve, look, cssOf } from "./theme-look.js";

const FIRST = ["77,124,255", "168,85,247", "59,130,246", "99,102,241", "139,92,246", "192,132,252", "96,165,250", "129,140,248"];
const SECOND = ["34,211,238", "56,189,248", "6,182,212", "14,165,233", "0,240,255"];
const dark = (r, g, b) => Math.max(r, g, b) <= 48 && r + g + b <= 110 && r + g + b > 0;
const TOKEN = /rgb\(var\(--nx-(?:w|k|s|accc|acc2c)\) \/ [\d.]+\)|var\(--nx-(?:surf|bg)\)/g;

/** Translucent colours, and near-black panels. Returns the text and what was replaced, in order. */
export function themeRgba(text) {
  const was = [];
  const out = text.replace(/rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*([\d.]+)\s*\)|(?<=(?:background|backgroundColor|background-color):\s*["'`]?)#(?:06061a|05050[58]|050510|07070d|0d0d12|0c0c10|0d0d1a|0a0a1a|0c0c18|0e0f1d|15172a|11111[1a]|1a1a2e|0f172a|0a0a0f|0c0c22)(?=["'`;}\s])/gi, (all, r, g, b, a, at, whole) => {
    const put = (x) => { was.push(all); return x; };
    // Not inside a Tailwind class such as shadow-[0_0_30px_rgba(0,0,0,0.7)]: the stylesheet knows it by that exact name.
    if (/-\[[^\s"'`]*$/.test(whole.slice(Math.max(0, at - 240), at))) return all;
    if (r === undefined) return put(/^#0(6061a|5050[58]|50510)/i.test(all) ? "var(--nx-bg)" : "var(--nx-surf)");
    const key = `${+r},${+g},${+b}`;
    if (key === "255,255,255" || key === "244,245,251") return put(`rgb(var(--nx-w) / ${a})`);
    // Black: light washes behind panels follow the theme; shadows and the dark behind white text on pictures stay.
    if (key === "0,0,0") return +a <= 0.45 && /background(?:Color|-color)?:["'`]?$/.test(whole.slice(Math.max(0, at - 24), at).replace(/\s/g, "")) ? put(`rgb(var(--nx-k) / ${a})`) : all;
    if (FIRST.includes(key)) return put(`rgb(var(--nx-accc) / ${a})`);
    if (SECOND.includes(key)) return put(`rgb(var(--nx-acc2c) / ${a})`);
    if (dark(+r, +g, +b) && +a >= 0.5) return put(`rgb(var(--nx-s) / ${a})`);
    return all;
  });
  return { out, was };
}
const HEX = { "#22d3ee": "var(--nx-acc2)", "#38bdf8": "var(--nx-acc2)", "#67e8f9": "var(--nx-acc2)", "#7dd3fc": "var(--nx-acc2)", "#4d7cff": "var(--nx-acc)", "#a855f7": "var(--nx-acc)", "#c084fc": "var(--nx-acc)", "#60a5fa": "var(--nx-acc)", "#93c5fd": "var(--nx-acc)", "#a78bfa": "var(--nx-acc)", "#818cf8": "var(--nx-acc)",
  "#94a3b8": "rgb(var(--nx-w) / .76)", "#cbd5e1": "rgb(var(--nx-w) / .85)", "#9ca3af": "rgb(var(--nx-w) / .72)", "#64748b": "rgb(var(--nx-w) / .68)", "#e2e8f0": "rgb(var(--nx-w) / .92)", "#f8fafc": "rgb(var(--nx-w) / 1)", "#f4f5fb": "rgb(var(--nx-w) / 1)",
  "#34d399": "var(--nx-ok)", "#10b981": "var(--nx-ok)", "#4ade80": "var(--nx-ok)", "#22c55e": "var(--nx-ok)", "#86efac": "var(--nx-ok)", "#bbf7d0": "var(--nx-ok)", "#fbbf24": "var(--nx-warn)", "#f59e0b": "var(--nx-warn)", "#fde68a": "var(--nx-warn)", "#fcd34d": "var(--nx-warn)",
  "#ef4444": "var(--nx-bad)", "#f87171": "var(--nx-bad)", "#fb7185": "var(--nx-bad)", "#fca5a5": "var(--nx-bad)", "#fecdd3": "var(--nx-bad)", "#fda4af": "var(--nx-bad)" };
/** Our own sources: text colours too. Screens that are always dark (players) are left out by the caller. */
export function themeSource(text) {
  // White text stays white on a filled colour, and follows the theme anywhere else.
  const filled = /background[\w-]*\s*:\s*["'`]?(?:#(?!fff|1a1a2e)|linear|radial|var\(--(?:hot|acc|bad|nx-fill|tc|pc)|rgba\((?!255,\s*255,\s*255)[^)]*,\s*(?:0?\.[5-9]\d*|1)\))/i;
  const own = text.replace(/\{[^{}]*\}/g, (b) => filled.test(b) ? b : b.replace(/(?<![\w-])(color\s*:\s*)(["']?)#(?:fff|ffffff|f5f3ff|e6fbff)\b(?=["';}])/gi, "$1$2rgb(var(--nx-w))"));
  return themeRgba(own).out.replace(/(?<![\w-])(color\s*:\s*)(["']?)(#[0-9a-f]{6})\b(?=["';}])/gi, (all, p, q, h) => HEX[h.toLowerCase()] ? p + q + HEX[h.toLowerCase()] : all);
}
const ALWAYS_DARK = /(EnginePlayer|RemotePlayer|PlayOverlay|ControllerTester|TvRemote|boot|themes|theme-look|theme)\.jsx?$/;
export const themePlugin = {
  name: "nx-theme",
  setup(b) { b.onLoad({ filter: /[\\/]web-src[\\/]app[\\/][\w-]+\.jsx?$/ }, (a) => ALWAYS_DARK.test(a.path) ? undefined : { contents: themeSource(readFileSync(a.path, "utf8")), loader: a.path.endsWith("x") ? "jsx" : "js" }); },
};

const stem = (f) => f.replace(/-r\d+\.js$/, "");
const skip = (f) => !f.endsWith(".js") || /^Nexus(App|Boot)-|^(vendor|pdf|hls|EmulatorPlayer|rolldown|proxy)-/.test(f);
export function unthemeCompiled(assets, ledger) {
  const book = existsSync(ledger) ? JSON.parse(readFileSync(ledger, "utf8")) : {};
  for (const f of readdirSync(assets).filter((x) => !skip(x))) {
    const was = book[stem(f)];
    const text = readFileSync(path.join(assets, f), "utf8");
    const n = (text.match(TOKEN) ?? []).length;
    if (!n) continue;
    if (n !== was?.length) throw new Error(`${f}: ${n} themed colours, but themed.json lists ${was?.length ?? 0}. Restore dist/assets and themed.json from the same commit.`);
    let i = 0;
    writeFileSync(path.join(assets, f), text.replace(TOKEN, () => was[i++]));
  }
}
export function themeCompiled(assets, ledger) {
  const book = {};
  for (const f of readdirSync(assets).filter((x) => !skip(x))) {
    const file = path.join(assets, f), { out, was } = themeRgba(readFileSync(file, "utf8"));
    if (was.length) { book[stem(f)] = was; writeFileSync(file, out); }
  }
  writeFileSync(ledger, JSON.stringify(book));
  return Object.values(book).reduce((n, x) => n + x.length, 0);
}

const OPEN = "/*nx-theme*/", CLOSE = "/*nx-theme-end*/";
export function themeFiles(dist, here) {
  const assets = path.join(dist, "assets");
  for (const [from, to] of [["wallpapers", "wallpapers"], ["fonts", "fonts"], ["art/themes", "assets/savestate/themes"]]) {
    mkdirSync(path.join(dist, to), { recursive: true });
    for (const f of readdirSync(path.join(here, from))) copyFileSync(path.join(here, from, f), path.join(dist, to, f));
  }
  // The default look and the shared rules go at the end of the app's one stylesheet: no extra request.
  const cssFile = path.join(assets, readdirSync(assets).find((f) => /^index-.*\.css$/.test(f)));
  let css = readFileSync(cssFile, "utf8");
  const at = css.indexOf(OPEN);
  if (at >= 0) css = css.slice(0, at) + css.slice(css.indexOf(CLOSE) + CLOSE.length);
  const d = look(resolve(null));
  let extra = `:root{${cssOf(d.vars)}}` + readFileSync(path.join(here, "theme.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s*\n\s*/g, "");
  // bg-[#0d0d1a]/95 and the like: near-black panels written as one-off classes.
  for (const [, sel, r, g, b, a] of css.matchAll(/(?<=[{}])(\.bg-\\\[\\?#[^{},:]+)\{background-color:#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})?(?=[;}])/gi)) {
    const c = [r, g, b].map((x) => parseInt(x, 16));
    if (dark(...c)) extra += `${sel}{background-color:rgb(var(${c[0] + c[1] + c[2] < 42 ? "--nx-bgc" : "--nx-s"}) / ${a ? (parseInt(a, 16) / 255).toFixed(2) : 1})}`;
  }
  for (const m of new Set([...css.matchAll(/\.(from|via|to)-\\\[\\#([0-9a-f]{6})\\\](?:\\\/(\d+))?(?=\{)/gi)].map((x) => x.slice(0, 4).join("|")))) {
    const [sel, side, h, a] = m.split("|");
    if (dark(...[0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)))) extra += `${sel}{--tw-gradient-${side}:rgb(var(--nx-bgc) / ${a ? a / 100 : 1})}`;
  }
  // Faint text was as low as 20%: every step is lifted to where it can be read.
  const faint = new Set([...css.matchAll(/\.text-white\\\/(?:\\\[0?\\?\.(\d+)\\\]|(\d+))(?=\{)/g)].map((m) => m[0] + "|" + (m[1] ? Number("0." + m[1]) : Number(m[2]) / 100)));
  for (const x of faint) { const [sel, a] = x.split("|"); if (+a < 0.68) extra += `${sel}{color:rgb(var(--nx-w) / ${+a < 0.4 ? 0.68 : 0.76})}`; }
  // The same for faint coloured text (text-rose-400/70): the full colour.
  for (const m of new Set([...css.matchAll(/(?<=[{}])\.text-([a-z]+(?:-[a-z]+)?(?:-\d+)?)\\\/(\d+)(?=\{)/g)].filter((x) => !/^(white|black)$/.test(x[1]) && +x[2] < 90).map((x) => x[0] + "|" + x[1]))) { const [sel, c] = m.split("|"); extra += `${sel}{color:var(--color-${c})}`; }
  writeFileSync(cssFile, css + OPEN + extra + CLOSE);

  // index.html: the remembered look goes on before anything is drawn.
  const file = path.join(dist, "index.html");
  let html = readFileSync(file, "utf8").replace(/\s*<!--nx-look-->[\s\S]*?<!--\/nx-look-->/g, "");
  html = html.replace(/background(-color)?: (?:#050505|var\(--nx-bg, ?#\w+\));/g, "background$1: var(--nx-bg, #0e1232);").replace(/outline: 3px solid (?:#00f0ff|var\(--nx-acc2, ?#\w+\))/, "outline: 3px solid var(--nx-acc2, #4fd3f2)")
    .replace(/(name="theme-color" content=")#\w+/g, "$1#0e1232").replace(/color: #ffffff;/, "color: rgb(var(--nx-w, 255 255 255));");
  const script = `try{var l=JSON.parse(localStorage.getItem("nx_look")||"null"),t=localStorage.getItem("nexus_token");if(l&&l.css&&t){var p=JSON.parse(atob(t.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));if(l.who===(p.userId||"host")+":"+(p.profileId||"")){var h=document.documentElement;h.style.cssText=l.css;for(var k in l.attrs)h.setAttribute(k,l.attrs[k])}}}catch(e){}`;
  html = html.replace(/<head>/, `<head>\n    <!--nx-look--><script>${script}</script>\n    <link rel="preload" href="/fonts/inter.woff2" as="font" type="font/woff2" crossorigin><link rel="preload" href="/fonts/sora.woff2" as="font" type="font/woff2" crossorigin><!--/nx-look-->`);
  writeFileSync(file, html);
}
