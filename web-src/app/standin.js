// Designed stand-ins for pictures that are missing or failed (no React: boot.js uses it too).
const esc = (s) => String(s ?? "").replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]));
// Each console its own colours, so a shelf of stand-ins still reads as a shelf.
const SYS = { nes: ["#c4322f", "#3a1414"], snes: ["#6b5fd3", "#1e1a46"], n64: ["#1f8a4c", "#0e2a1c"], gb: ["#8bac0f", "#1f2b0a"], gbc: ["#7a3fd1", "#241444"], gba: ["#4b3fb5", "#17143a"], nds: ["#9aa3b5", "#22252e"], gamecube: ["#6a4fd8", "#1d1640"],
  wii: ["#2fa8d8", "#0e2a38"], genesis: ["#2a62d8", "#0d1a3a"], megadrive: ["#2a62d8", "#0d1a3a"], mastersystem: ["#d83a3a", "#2a0d0d"], segacd: ["#2a62d8", "#0d1a3a"], saturn: ["#5a6a8a", "#181d28"], dreamcast: ["#f07a2a", "#2e1608"],
  psx: ["#8a8f9c", "#1d1f25"], ps1: ["#8a8f9c", "#1d1f25"], ps2: ["#2a4ad8", "#0b1440"], ps3: ["#3a3f4a", "#0e1014"], psp: ["#3a3f4a", "#0e1014"], neogeo: ["#d8a42a", "#2e2108"], arcade: ["#e0337a", "#2a0a18"], atari2600: ["#c46a2a", "#2a1608"], switch: ["#e60012", "#2a0508"] };
const sysCol = (s) => SYS[String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")] ?? ["#6d5cff", "#141638"];
const svg = (w, h, body) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${body}</svg>`)}`;
const lines = (t, max = 14, n = 3) => { const out = []; let cur = ""; for (const w of String(t ?? "").split(/\s+/)) { if ((cur + " " + w).trim().length > max && cur) { out.push(cur); cur = w; } else cur = (cur + " " + w).trim(); } if (cur) out.push(cur); return out.slice(0, n); };
const initials = (s) => String(s ?? "?").trim().split(/\s+/).map((x) => x[0]).join("").slice(0, 2).toUpperCase() || "?";

/** A designed picture for something with none. kind: game | film | avatar | collection | photo */
export function standIn(kind, { title = "", system = "" } = {}) {
  if (kind === "avatar") {
    const h = [...String(title)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
    return svg(100, 100, `<defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="hsl(${h} 70% 58%)"/><stop offset="1" stop-color="hsl(${(h + 50) % 360} 65% 38%)"/></linearGradient></defs><rect width="100" height="100" fill="url(#a)"/><text x="50" y="50" dy=".35em" text-anchor="middle" font-family="Sora,Inter,sans-serif" font-weight="600" font-size="40" fill="#fff">${esc(initials(title))}</text>`);
  }
  if (kind === "film") {
    const t = lines(title, 13, 3).map((l, i) => `<tspan x="30" dy="${i ? 34 : 0}">${esc(l)}</tspan>`).join("");
    return svg(300, 450, `<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="#1b1f3a"/><stop offset="1" stop-color="#07080f"/></linearGradient><radialGradient id="l" cx=".7" cy=".15" r=".8"><stop stop-color="#e0b25a" stop-opacity=".35"/><stop offset="1" stop-color="#e0b25a" stop-opacity="0"/></radialGradient></defs><rect width="300" height="450" fill="url(#g)"/><rect width="300" height="450" fill="url(#l)"/><g fill="#fff" opacity=".06">${Array.from({ length: 9 }, (_, i) => `<rect x="${i * 36 + 4}" y="12" width="20" height="12" rx="2"/><rect x="${i * 36 + 4}" y="426" width="20" height="12" rx="2"/>`).join("")}</g><text y="${330 - lines(title, 13, 3).length * 17}" font-family="Iowan Old Style,Georgia,serif" font-size="30" fill="#f6f1e6">${t}</text><rect x="30" y="360" width="46" height="3" fill="#e0b25a"/>`);
  }
  if (kind === "collection" || kind === "photo") {
    return svg(400, 300, `<defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#2a2f6a"/><stop offset="1" stop-color="#0e1030"/></linearGradient></defs><rect width="400" height="300" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="6" stroke-linejoin="round"><rect x="140" y="95" width="120" height="96" rx="12"/><path d="M152 178l34-36 26 24 18-16 22 28"/><circle cx="228" cy="124" r="9"/></g>${title ? `<text x="200" y="240" text-anchor="middle" font-family="Inter,sans-serif" font-size="20" fill="#fff" fill-opacity=".78">${esc(String(title).slice(0, 30))}</text>` : ""}`);
  }
  const [c1, c2] = sysCol(system);
  const t = lines(title, 12, 3).map((l, i) => `<tspan x="150" dy="${i ? 30 : 0}">${esc(l)}</tspan>`).join("");
  return svg(300, 400, `<defs><linearGradient id="g" x2=".6" y2="1"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient><pattern id="p" width="14" height="14" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.2" fill="#fff" fill-opacity=".09"/></pattern></defs><rect width="300" height="400" fill="url(#g)"/><rect width="300" height="400" fill="url(#p)"/><rect width="300" height="40" fill="#000" fill-opacity=".28"/><text x="16" y="26" font-family="Inter,sans-serif" font-weight="700" font-size="14" letter-spacing="2" fill="#fff" fill-opacity=".85">${esc(String(system || "GAME").toUpperCase().slice(0, 20))}</text><text y="${215 - lines(title, 12, 3).length * 13}" text-anchor="middle" font-family="Sora,Inter,sans-serif" font-weight="700" font-size="27" fill="#fff">${t}</text><rect x="125" y="330" width="50" height="3" rx="1.5" fill="#fff" fill-opacity=".55"/>`);
}

