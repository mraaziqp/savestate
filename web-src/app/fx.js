// Animated backgrounds drawn on one small canvas behind every page.
//
// Kept light on purpose: at most 30 frames a second, drawn at a reduced size
// and stretched (the effects are soft anyway), and stopped completely when the
// page is hidden, a game or film is playing, movement is turned down, or the
// device is in performance mode. With "minimal" movement one still frame is
// drawn so the theme keeps its look.
import { CANVAS_FX } from "./themes.js";

const rgb = (h) => { const m = /^#?([0-9a-f]{6})$/i.exec(String(h).trim()); const n = m ? parseInt(m[1], 16) : 0x8888ff; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
// Something full-screen is playing: no background work at all.
const busy = () => !!(document.fullscreenElement || document.querySelector("#ejs-game-container, .fixed:has(>video), .bg-black:has(video), .ep-root, [data-nx-playing]"));

const EFFECTS = {
  stars(c, w, h, k, st) {
    st.s ??= Array.from({ length: Math.round(260 * k.density + 60) }, () => [Math.random() * w, Math.random() * h, Math.random() * 1.3 + 0.2, Math.random() * 6.28, Math.random() * 0.6 + 0.2]);
    c.clearRect(0, 0, w, h);
    for (const s of st.s) {
      s[3] += 0.02 * k.speed; s[0] -= 0.04 * s[4] * k.speed; if (s[0] < 0) s[0] += w;
      c.fillStyle = rgba(s[4] > 0.6 ? k.c[1] : [255, 255, 255], (0.35 + 0.65 * Math.abs(Math.sin(s[3]))) * 0.9);
      c.fillRect(s[0], s[1], s[2], s[2]);
    }
  },
  warp(c, w, h, k, st) {
    st.s ??= Array.from({ length: Math.round(180 * k.density + 40) }, () => [Math.random() * 2 - 1, Math.random() * 2 - 1, Math.random()]);
    c.fillStyle = "rgba(0,0,0,.25)"; c.globalCompositeOperation = "destination-out"; c.fillRect(0, 0, w, h); c.globalCompositeOperation = "source-over";
    const cx = w / 2, cy = h / 2;
    for (const s of st.s) {
      const z0 = s[2]; s[2] -= 0.006 * k.speed; if (s[2] <= 0.02) { s[0] = Math.random() * 2 - 1; s[1] = Math.random() * 2 - 1; s[2] = 1; continue; }
      const x0 = cx + s[0] / z0 * cx * 0.5, y0 = cy + s[1] / z0 * cy * 0.5, x1 = cx + s[0] / s[2] * cx * 0.5, y1 = cy + s[1] / s[2] * cy * 0.5;
      c.strokeStyle = rgba(k.c[2] ?? k.c[0], Math.min(1, (1 - s[2]) * 1.2)); c.lineWidth = (1 - s[2]) * 1.6;
      c.beginPath(); c.moveTo(x0, y0); c.lineTo(x1, y1); c.stroke();
    }
  },
  particles(c, w, h, k, st) {
    const n = Math.round(40 + 90 * k.density);
    st.p ??= Array.from({ length: n }, () => [Math.random() * w, Math.random() * h, (Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.3]);
    c.clearRect(0, 0, w, h);
    const p = st.p, link = Math.min(w, h) * 0.16;
    for (const a of p) { a[0] += a[2] * k.speed; a[1] += a[3] * k.speed; if (a[0] < 0 || a[0] > w) a[2] *= -1; if (a[1] < 0 || a[1] > h) a[3] *= -1; }
    c.lineWidth = 0.6;
    for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) {
      const dx = p[i][0] - p[j][0], dy = p[i][1] - p[j][1], d = dx * dx + dy * dy;
      if (d < link * link) { c.strokeStyle = rgba(k.c[0], 0.22 * (1 - Math.sqrt(d) / link)); c.beginPath(); c.moveTo(p[i][0], p[i][1]); c.lineTo(p[j][0], p[j][1]); c.stroke(); }
    }
    for (const a of p) { c.fillStyle = rgba(k.c[1], 0.75); c.beginPath(); c.arc(a[0], a[1], 1.3, 0, 6.28); c.fill(); }
  },
  bokeh(c, w, h, k, st) {
    st.b ??= Array.from({ length: Math.round(10 + 22 * k.density) }, (_, i) => [Math.random() * w, Math.random() * h, 12 + Math.random() * 60, Math.random() * 6.28, k.c[i % k.c.length]]);
    c.clearRect(0, 0, w, h);
    for (const b of st.b) {
      b[3] += 0.004 * k.speed; b[1] -= 0.12 * k.speed; if (b[1] < -b[2]) { b[1] = h + b[2]; b[0] = Math.random() * w; }
      const g = c.createRadialGradient(b[0], b[1], 0, b[0], b[1], b[2]);
      const a = 0.1 + 0.08 * Math.sin(b[3]);
      g.addColorStop(0, rgba(b[4], a)); g.addColorStop(0.7, rgba(b[4], a * 0.7)); g.addColorStop(1, rgba(b[4], 0));
      c.fillStyle = g; c.beginPath(); c.arc(b[0], b[1], b[2], 0, 6.28); c.fill();
    }
  },
  energy(c, w, h, k, st) {
    st.t = (st.t ?? 0) + 0.008 * k.speed;
    c.clearRect(0, 0, w, h);
    const lines = Math.round(6 + 10 * k.density);
    c.lineWidth = 1;
    for (let i = 0; i < lines; i++) {
      const col = k.c[i % 2], y0 = h * (0.15 + 0.7 * i / lines);
      c.strokeStyle = rgba(col, 0.18 + 0.12 * Math.sin(st.t * 2 + i)); c.beginPath();
      for (let x = 0; x <= w; x += 6) {
        const y = y0 + Math.sin(x * 0.012 + st.t * 2 + i) * 18 + Math.sin(x * 0.031 - st.t * 3 + i * 2) * 8 * Math.sin(st.t + i);
        x ? c.lineTo(x, y) : c.moveTo(x, y);
      }
      c.stroke();
    }
  },
  waves(c, w, h, k, st) {
    st.t = (st.t ?? 0) + 0.006 * k.speed;
    c.clearRect(0, 0, w, h);
    const n = Math.round(4 + 6 * k.density);
    for (let i = 0; i < n; i++) {
      const col = k.c[i % 3] ?? k.c[0], base = h * (0.55 + 0.4 * i / n);
      const g = c.createLinearGradient(0, base - 60, 0, h); g.addColorStop(0, rgba(col, 0.1)); g.addColorStop(1, rgba(col, 0));
      c.fillStyle = g; c.beginPath(); c.moveTo(0, h);
      for (let x = 0; x <= w; x += 8) c.lineTo(x, base + Math.sin(x * (0.004 + i * 0.0007) + st.t * (1 + i * 0.25) + i) * (22 + i * 4));
      c.lineTo(w, h); c.fill();
    }
  },
  rain(c, w, h, k, st) {
    const size = 14, cols = Math.floor(w / size);
    st.d ??= Array.from({ length: cols }, () => Math.random() * -h / size);
    st.acc = (st.acc ?? 0) + k.speed;
    c.fillStyle = "rgba(0,0,0,.14)"; c.globalCompositeOperation = "destination-out"; c.fillRect(0, 0, w, h); c.globalCompositeOperation = "source-over";
    if (st.acc < 2) return; st.acc = 0;
    c.font = `${size - 2}px ui-monospace,monospace`;
    for (let i = 0; i < cols; i++) {
      if (Math.random() > 0.15 + 0.45 * k.density) continue;
      const y = st.d[i] * size;
      c.fillStyle = rgba(Math.random() > 0.92 ? [210, 255, 220] : k.c[0], 0.32);
      c.fillText(String.fromCharCode(0x30a0 + Math.floor(Math.random() * 90)), i * size, y);
      st.d[i] = y > h && Math.random() > 0.97 ? 0 : st.d[i] + 1;
    }
  },
  plasma(c, w, h, k, st) {
    const W = 64, H = Math.max(2, Math.round(64 * h / w));
    st.img ??= c.createImageData(W, H);
    st.t = (st.t ?? 0) + 0.02 * k.speed;
    const t = st.t, d = st.img.data, a = k.c[0], b = k.c[1], e = k.c[2] ?? a;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = (Math.sin(x * 0.12 + t) + Math.sin(y * 0.15 - t * 1.3) + Math.sin((x + y) * 0.08 + t * 0.7) + Math.sin(Math.hypot(x - W / 2, y - H / 2) * 0.18 - t)) / 4;
      const m = (v + 1) / 2, q = (Math.sin(v * 3.14 + t) + 1) / 2, i = (y * W + x) * 4;
      for (let ch = 0; ch < 3; ch++) d[i + ch] = a[ch] * m * (1 - q) + b[ch] * (1 - m) * (1 - q) + e[ch] * q;
      d[i + 3] = 120;
    }
    st.cv ??= Object.assign(document.createElement("canvas"), { width: W, height: H });
    st.cv.getContext("2d").putImageData(st.img, 0, 0);
    c.clearRect(0, 0, w, h); c.imageSmoothingEnabled = true; c.drawImage(st.cv, 0, 0, w, h);
  },
  spectrum(c, w, h, k, st) {
    st.t = (st.t ?? 0) + 0.03 * k.speed;
    c.clearRect(0, 0, w, h);
    const n = Math.round(24 + 40 * k.density), bw = w / n;
    for (let i = 0; i < n; i++) {
      const v = (Math.sin(i * 0.4 + st.t) * 0.5 + Math.sin(i * 0.13 - st.t * 1.7) * 0.35 + 0.9) / 1.75;
      const bh = h * 0.22 * v, hue = (i / n * 300 + st.t * 20) % 360;
      const g = c.createLinearGradient(0, h - bh, 0, h);
      g.addColorStop(0, `hsla(${hue},90%,60%,0)`); g.addColorStop(1, `hsla(${hue},90%,60%,.32)`);
      c.fillStyle = g; c.fillRect(i * bw + 1, h - bh, bw - 2, bh);
    }
  },
};

export function startFx() {
  let cv = null, ctx = null, want = { fx: "none" }, st = {}, raf = 0, last = 0, drawn = "";
  const host = () => document.querySelector(".nx-bg");
  function ensure() {
    const h = host(); if (!h) return false;
    if (!cv || !h.contains(cv)) { cv = document.createElement("canvas"); cv.className = "nx-fxc"; cv.setAttribute("aria-hidden", "true"); h.appendChild(cv); ctx = cv.getContext("2d"); st = {}; }
    // Drawn at about half size: soft effects don't need more, and it costs a quarter.
    const scale = want.fx === "rain" || want.fx === "particles" || want.fx === "warp" ? 0.75 : 0.5;
    const W = Math.max(64, Math.round(innerWidth * scale)), H = Math.max(64, Math.round(innerHeight * scale));
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; st = {}; }
    return true;
  }
  const active = () => CANVAS_FX.includes(want.fx) && !want.perf && want.motion !== "off";
  const moving = () => active() && (want.motion === "full" || want.motion === "subtle") && !document.hidden && !busy();
  function frame(t) {
    raf = 0;
    if (!moving()) return;
    if (t - last >= 33) { // 30 frames a second at most
      last = t;
      if (ensure()) EFFECTS[want.fx](ctx, cv.width, cv.height, { ...want, speed: want.speed * (want.motion === "subtle" ? 0.45 : 1) }, st);
    }
    raf = requestAnimationFrame(frame);
  }
  function kick() {
    if (!active()) { if (cv) { cv.remove(); cv = null; } drawn = ""; return; }
    if (!ensure()) return;
    const key = want.fx + want.colours.join();
    if (drawn !== key) { st = {}; ctx.clearRect(0, 0, cv.width, cv.height); drawn = key; }
    if (!moving()) { // one still frame
      if (want.fx === "rain" || want.fx === "warp") for (let i = 0; i < 60; i++) EFFECTS[want.fx](ctx, cv.width, cv.height, want, st);
      else EFFECTS[want.fx](ctx, cv.width, cv.height, want, st);
      return;
    }
    if (!raf) raf = requestAnimationFrame(frame);
  }
  document.addEventListener("visibilitychange", kick);
  addEventListener("resize", () => { if (cv) { st = {}; drawn = ""; kick(); } });
  // A game or film starting or stopping.
  setInterval(() => { if (active() && !raf && moving()) kick(); }, 1500);
  return {
    set(next) { want = { speed: 1, density: 0.55, ...next, c: (next.colours ?? []).filter(Boolean).map(rgb) }; want.colours = next.colours ?? []; kick(); },
  };
}
