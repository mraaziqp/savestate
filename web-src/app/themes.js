// Theme Studio's one list of themes, palettes, wallpapers and controls. To add
// a theme, add an entry here and run `node scripts/test-themes.mjs`: the
// studio, saved settings and every page pick it up (the server only checks a
// name's shape). Customers' own choices sit on top, in theme.js.
//
// Each theme: name, collection, about, mode, accents, palettes and the
// settings it starts with. Palettes are [page, top of gradient, cards, text,
// light 1, light 2, light 3]. A theme without a light palette is always dark
// (and the other way round).

export const COLLECTIONS = [
  ["premium", "Premium", "Sophisticated, minimal and polished"],
  ["future", "Futuristic", "Luminous, technical, a little dramatic"],
  ["gaming", "Gaming", "Fun and nostalgic, never cheap"],
  ["cinema", "Cinematic", "Rich, dark and made for film"],
  ["colour", "Colourful", "Expressive colour, carefully balanced"],
  ["minimal", "Minimal and light", "Bright, calm and clean"],
  ["living", "Living", "Animated backgrounds that move gently"],
];

const pal = (a) => a && { bg: a[0], bg2: a[1], surf: a[2], ink: a[3], glow: [a[4] ?? a[1], a[5] ?? a[4] ?? a[1], a[6] ?? a[4] ?? a[1]] };
// Every collection has its own way of drawing things; a theme changes what it needs.
const BASE = {
  premium: { bg: "atmospheric", intensity: "subtle", card: "glass", density: "comfortable", motion: "subtle", font: "modern", fx: "none", radius: "round", edge: "hairline" },
  future: { bg: "atmospheric", intensity: "medium", card: "glass", density: "comfortable", motion: "subtle", font: "modern", fx: "none", radius: "soft", edge: "glow" },
  gaming: { bg: "atmospheric", intensity: "medium", card: "elevated", density: "comfortable", motion: "subtle", font: "gaming", fx: "none", radius: "soft", edge: "glow" },
  cinema: { bg: "gradient", intensity: "subtle", card: "soft", density: "comfortable", motion: "subtle", font: "classic", fx: "grain", radius: "soft", edge: "hairline" },
  colour: { bg: "atmospheric", intensity: "strong", card: "glass", density: "comfortable", motion: "subtle", font: "rounded", fx: "none", radius: "round", edge: "none" },
  minimal: { bg: "solid", intensity: "subtle", card: "flat", density: "comfortable", motion: "subtle", font: "simple", fx: "none", radius: "soft", edge: "hairline" },
  living: { bg: "atmospheric", intensity: "medium", card: "glass", density: "comfortable", motion: "full", font: "modern", fx: "none", radius: "round", edge: "glow" },
};
function T(col, name, about, acc, acc2, dark, light, set = {}, extra = {}) {
  const mode = set.mode ?? (dark ? "dark" : "light");
  const t = { name, col, about, mode, acc, acc2, set: { ...BASE[col], art: "", wallpaper: "none", ...set }, ...extra };
  delete t.set.mode;
  if (dark) t.dark = pal(dark);
  if (light) t.light = pal(light);
  if (!dark) t.only = "light";
  else if (!light) t.only = "dark";
  return t;
}

export const THEMES = {
  // ── Premium ──
  cinematic: T("premium", "SaveState", "The signature look: midnight indigo, violet light and soft glass", "#8b7bff", "#45d4f0",
    ["#0b1030", "#1a1d52", "#161b45", "#f3f4ff", "#6d5cff", "#1f7fd1", "#9a4ae0"], ["#f3f3fd", "#e4e3fb", "#ffffff", "#191a38", "#b9a9ff", "#a9d6ff", "#f0b9f2"],
    { intensity: "medium", art: "signature", wallpaper: "signature", dim: 84, edge: "glow" }, { signature: true }),
  oled: T("premium", "Obsidian", "True black, crisp edges, nothing in the way", "#4cc9f0", "#8ea2ff",
    ["#000000", "#000000", "#0f1013", "#ffffff", "#12324a", "#1b1f4a", "#12324a"], null, { bg: "solid", intensity: "off", card: "flat", font: "simple", art: "obsidian", radius: "soft" }),
  classic: T("premium", "Midnight Executive", "Deep navy, brass and an editorial serif", "#c9a25f", "#9fb3c8",
    ["#10141f", "#1a2236", "#1a2133", "#f3efe6", "#8a6a35", "#2b3a5a", "#6b5636"], ["#f7f4ee", "#ece5d8", "#fffdf8", "#232018", "#e3cfa4", "#cfd8e6", "#ecdcb8"],
    { bg: "gradient", card: "elevated", font: "classic", art: "peaks" }),
  aurora: T("premium", "Aurora", "Polar light over a quiet night", "#2ee6b6", "#8b7bff",
    ["#071a24", "#0d2f3a", "#0f2630", "#eefbf8", "#1fbf9b", "#3a6fd8", "#7c4dff"], ["#eef8f6", "#d8efea", "#ffffff", "#0f2a27", "#a7ead9", "#b9c9f5", "#cdbdff"],
    { intensity: "medium", art: "aurora", wallpaper: "aurora", dim: 82 }),
  titanium: T("premium", "Titanium", "Brushed metal greys, cool and exact", "#9fb4c8", "#d6dde6",
    ["#16191d", "#23272d", "#22262c", "#f2f4f7", "#46505c", "#2f3640", "#5a6673"], ["#eef0f3", "#dfe3e8", "#fbfcfd", "#181b20", "#cfd6de", "#dfe5ec", "#c5ced8"],
    { bg: "gradient", card: "elevated", font: "simple", art: "chrome" }),
  noir: T("premium", "Noir", "Black, white and nothing else", "#e8e8e8", "#a0a0a0",
    ["#0a0a0a", "#151515", "#161616", "#f5f5f5", "#333333", "#222222", "#3a3a3a"], null, { bg: "gradient", card: "flat", font: "classic", fx: "grain", wallpaper: "noir", dim: 86, art: "noir" }),
  sapphire: T("premium", "Sapphire", "Jewel blue with a cool shine", "#4d8dff", "#7fd3ff",
    ["#06122e", "#0b2257", "#0e1d45", "#eef4ff", "#1d5cff", "#2b9bff", "#5a3dff"], ["#eef3fc", "#d9e5fa", "#ffffff", "#0d1c3d", "#a9c4ff", "#b3defc", "#c4b8ff"],
    { intensity: "medium", art: "ocean" }),
  graphite: T("premium", "Graphite", "Charcoal with a single warm signal colour", "#ff7a45", "#c9c9cc",
    ["#1c1d20", "#26272b", "#26282c", "#ededee", "#4a3a30", "#2c2d31", "#3a3b40"], ["#f1f1f2", "#e4e4e6", "#fbfbfb", "#1d1e21", "#f3d2c2", "#dedee2", "#e7e7ea"],
    { bg: "gradient", card: "soft", font: "simple" }),
  arctic: T("premium", "Arctic", "Ice, daylight and deep calm", "#1677c8", "#13a3b7",
    ["#0b1622", "#12263a", "#13233a", "#eaf5ff", "#2b78c8", "#1aa0b8", "#5a8fd8"], ["#f2f7fb", "#dcebf6", "#ffffff", "#10243a", "#bfe3ff", "#d6ecff", "#c9d8ff"],
    { mode: "light", wallpaper: "frost", dim: 80, art: "frost" }),
  platinum: T("premium", "Platinum", "Silver light with a warm undertone", "#5b5f73", "#8a7a5a",
    ["#18181b", "#24242a", "#232328", "#f3f3f5", "#55555f", "#3a3a42", "#6a6250"], ["#f1f1f3", "#e2e3e8", "#fbfbfc", "#1b1c20", "#d8d9e0", "#e6e6ea", "#e5dccb"],
    { mode: "light", bg: "gradient", card: "elevated", art: "chrome" }),
  monochrome: T("premium", "Monochrome", "Strict black on white, or white on black", "#111111", "#555555",
    ["#111111", "#111111", "#1b1b1b", "#ffffff", "#2a2a2a", "#2a2a2a", "#2a2a2a"], ["#ffffff", "#ffffff", "#ffffff", "#111111", "#e5e5e5", "#e5e5e5", "#e5e5e5"],
    { mode: "light", bg: "solid", card: "flat", font: "simple", radius: "sharp", edge: "hairline" }),

  // ── Futuristic ──
  gamer: T("future", "Cyber Nexus", "Blue-violet glass over a circuit grid", "#00d1ff", "#b05cff",
    ["#070b1c", "#10183a", "#0f1530", "#eaf6ff", "#00b7ff", "#7a3cff", "#00e0c6"], ["#f2f6ff", "#dfe7ff", "#ffffff", "#0c1430", "#a8dcff", "#d2b8ff", "#a6f0e6"],
    { fx: "circuit", wallpaper: "cyber", dim: 86, art: "cyber", edge: "neon" }),
  neongrid: T("future", "Neon Grid", "A glowing horizon grid in magenta and cyan", "#ff4fd8", "#29e6ff",
    ["#0a0618", "#1a0b3a", "#160f30", "#f7f0ff", "#ff2fd0", "#6a2bff", "#00e5ff"], null, { fx: "grid", radius: "sharp", edge: "neon", art: "synthwave" }),
  quantum: T("future", "Quantum", "Connected points of light drifting in the dark", "#6f8cff", "#22e2ff",
    ["#050814", "#0d1430", "#0e1328", "#e8f0ff", "#3f6bff", "#00d4ff", "#8a5cff"], null, { fx: "particles", art: "signature" }),
  holographic: T("future", "Holographic", "Iridescent foil and pastel chrome", "#b59cff", "#7ef9ff",
    ["#0d0f1f", "#1f1838", "#1a1a33", "#f8f6ff", "#7ef9ff", "#ff9cf3", "#b59cff"], ["#f6f3ff", "#e9e1ff", "#ffffff", "#1d1838", "#c8fbff", "#ffd1f8", "#ddd0ff"],
    { wallpaper: "holo", dim: 84, art: "holo" }),
  synthwave: T("future", "Synthwave", "An eighties dusk over a neon horizon", "#ff4fa8", "#ffb347",
    ["#120726", "#2c0b4a", "#22103f", "#fff1fb", "#ff3fa4", "#7a2cff", "#ff9a3c"], null, { font: "gaming", wallpaper: "synthwave", dim: 80, art: "synthwave" }),
  cyberpunk: T("future", "Cyberpunk", "Hazard yellow, hot pink and scanlines", "#f5e100", "#05d9e8",
    ["#0b0b10", "#1a1420", "#17151d", "#fffbe6", "#f5e100", "#ff2a6d", "#05d9e8"], null, { fx: "scan", font: "gaming", radius: "sharp", edge: "neon", art: "cyber" }),
  horizon: T("future", "Digital Horizon", "Ocean-blue data and slow waves", "#19b6ff", "#2fe0b5",
    ["#041321", "#0a2c4a", "#0a223a", "#e9f7ff", "#00a6ff", "#00e0b0", "#3b5bff"], null, { fx: "waves", art: "ocean" }),
  flux: T("future", "Quantum Flux", "Violet energy, pink sparks", "#a27bff", "#ff6bb5",
    ["#08061a", "#1b0f3f", "#171032", "#f3f0ff", "#9b5cff", "#ff5ca8", "#36d1ff"], null, { fx: "energy", art: "signature" }),
  circuit: T("future", "Neon Circuit", "Green traces on a deep board", "#19f0a8", "#3cc8ff",
    ["#031512", "#062b25", "#08231f", "#e8fff9", "#00ffa3", "#00b3ff", "#00ffa3"], null, { fx: "circuit", font: "gaming", edge: "neon" }),
  hyperdrive: T("future", "Hyperdrive", "Stars streaming past at speed", "#7d96ff", "#c3d0ff",
    ["#03040c", "#0b1030", "#0c1026", "#eef3ff", "#5a7dff", "#a8b8ff", "#9d6bff"], null, { fx: "warp", art: "galaxy" }),

  // ── Gaming ──
  arcade: T("gaming", "Arcade", "Cabinet glow on a late night", "#ffbe0b", "#ff5d8f",
    ["#0c0a1a", "#1d1238", "#1a1430", "#fff6ea", "#ff4d6d", "#ffbe0b", "#3a86ff"], null, { wallpaper: "arcade", dim: 85, art: "arcade" }),
  retroconsole: T("gaming", "Retro Console", "Warm console grey with red buttons", "#d13b3f", "#5a5fc2",
    ["#1e1f24", "#2a2b33", "#2b2c34", "#f1efe9", "#4a3b3d", "#2f3040", "#3a3b48"], ["#e6e3dc", "#d8d4ca", "#f4f2ed", "#232326", "#cfcac0", "#d9d6ce", "#c9c4ba"],
    { mode: "light", bg: "solid", card: "elevated", edge: "none", radius: "soft" }),
  rgbarena: T("gaming", "RGB Arena", "Every colour at once, under control", "#00ff88", "#ff3d7f",
    ["#07070c", "#12121c", "#12121a", "#f4f4ff", "#ff0055", "#00ff88", "#0088ff"], null, { fx: "spectrum", edge: "rgb", wallpaper: "arena", dim: 86, art: "arena" }),
  esports: T("gaming", "Esports", "Stage red, team blue, sharp corners", "#ff4655", "#4cc3ff",
    ["#0a0f1a", "#111c33", "#111a2c", "#f2f6ff", "#ff4655", "#1f6fff", "#ff4655"], null, { radius: "sharp", edge: "hairline", art: "arena" }),
  pixelworld: T("gaming", "Pixel World", "Crisp pixels at dusk", "#5bd16a", "#f2c14e",
    ["#12162b", "#1f2a4d", "#1b2342", "#f4f1e8", "#5bd16a", "#3c7bd9", "#f2c14e"], null, { fx: "pixels", radius: "sharp", edge: "pixel", wallpaper: "pixel", dim: 82, art: "pixel" }),
  gameover: T("gaming", "Game Over", "Red on black, insert coin", "#ff3047", "#ff9a3c",
    ["#0a0000", "#1e0306", "#1a0507", "#fff0f0", "#ff1f3d", "#5a0010", "#ff6a00"], null, { fx: "scan", edge: "neon", radius: "sharp" }),
  nextgen: T("gaming", "Next Generation", "Clean white light on console blue", "#3d8bff", "#bcd6ff",
    ["#060b18", "#0c1a36", "#0f1a33", "#f5f8ff", "#2f7bff", "#8fb4ff", "#1a3cff"], ["#f3f6fc", "#e1e9f8", "#ffffff", "#0b1630", "#bcd3ff", "#e2ecff", "#a9bfff"],
    { font: "modern", card: "glass", radius: "round", fx: "particles", art: "signature" }),
  consolewars: T("gaming", "Console Wars", "Red corner, blue corner", "#ff4d4d", "#4d7dff",
    ["#0c0d16", "#191322", "#161724", "#f6f6ff", "#ff3b3b", "#3b6bff", "#8a3bff"], null, { art: "arena" }),
  eightbit: T("gaming", "8-Bit", "A tiny palette, big character", "#ff004d", "#29adff",
    ["#0f1020", "#0f1020", "#1a1c3a", "#f8f8f8", "#ff004d", "#29adff", "#00e436"], null, { bg: "solid", fx: "pixels", radius: "sharp", edge: "pixel", art: "pixel" }),
  bosslevel: T("gaming", "Boss Level", "Molten pink and a hint of danger", "#ff2e88", "#ffb000",
    ["#0d0510", "#2a0a24", "#1f0a1c", "#fff3f8", "#ff2e88", "#8a00ff", "#ff7a00"], null, { fx: "energy" }),

  // ── Cinematic ──
  cinemanoir: T("cinema", "Cinema Noir", "Black and white light through blinds", "#d9c9a3", "#a8a39a",
    ["#0b0b0c", "#18181a", "#17171a", "#f3f1ec", "#3a3630", "#222224", "#2f2c27"], null, { wallpaper: "noir", dim: 86, art: "noir" }),
  hollywood: T("cinema", "Hollywood", "Old-studio glamour in red and gold", "#e8b75a", "#f07f5a",
    ["#160b0b", "#2d1414", "#261212", "#fff4e6", "#e0b25a", "#8a1c1c", "#f2d08a"], null, { wallpaper: "cinema", dim: 84, art: "cinema", edge: "gold" }),
  surround: T("cinema", "Surround", "Deep black and sweeping sound lines", "#c7c9d9", "#6c7cff",
    ["#050507", "#0e0e14", "#111117", "#f2f2f7", "#2a2a3a", "#3a4aff", "#1a1a22"], null, { fx: "waves", card: "flat", font: "modern" }),
  darkroom: T("cinema", "Darkroom", "Safelight red, prints drying", "#ff5a47", "#ffb199",
    ["#120404", "#220707", "#1c0808", "#ffe9e3", "#ff2a1a", "#5a0a05", "#ff6a4a"], null, {}),
  filmstudio: T("cinema", "Film Studio", "Teal and orange, graded for the big screen", "#ff9a4d", "#3cc9c9",
    ["#0c1418", "#14232a", "#142127", "#eef5f4", "#1f8a8a", "#e07a2e", "#1f5f8a"], null, { art: "cinema" }),
  redcarpet: T("cinema", "Red Carpet", "Velvet red with gold trim", "#ff3b5c", "#f0c36a",
    ["#1a0509", "#3a0b16", "#2c0a12", "#fff1f2", "#e01e3c", "#f0c36a", "#8a0a1c"], null, { edge: "gold", art: "cinema" }),
  giantscreen: T("cinema", "Giant Screen", "Pure black and blue, built for big pictures", "#3b82ff", "#7fd0ff",
    ["#000000", "#070a12", "#0b0f19", "#ffffff", "#2f6bff", "#00c2ff", "#1a2a4a"], null, { card: "flat", density: "spacious", font: "modern", radius: "sharp", fx: "none" }),
  silverscreen: T("cinema", "Silver Screen", "Silver halide greys, soft and grainy", "#d8d8d2", "#a7b0bb",
    ["#1b1c1f", "#2c2d31", "#2a2b2f", "#f5f5f3", "#4a4a4e", "#3a3b40", "#55565b"], ["#ecebe7", "#dddcd6", "#f8f7f4", "#1e1e1c", "#d2d1cb", "#e3e2dd", "#cfcfca"], { art: "noir" }),
  studioblack: T("cinema", "Studio Black", "A matte black stage, warm key light", "#ffd166", "#ef476f",
    ["#080808", "#101010", "#131313", "#fafafa", "#3a2e14", "#1a1a1a", "#3a1420"], null, { card: "flat", radius: "sharp", font: "simple", fx: "none" }),
  cinemagold: T("cinema", "Cinema Gold", "Black lacquer and gold leaf", "#e0b64f", "#f5e3b0",
    ["#0f0c07", "#22190b", "#1d160b", "#fbf3e1", "#c9a24a", "#6b4e16", "#f2d58a"], null, { wallpaper: "gold", dim: 86, art: "gold", edge: "gold" }),

  // ── Colourful ──
  sunset: T("colour", "Sunset", "Coral, magenta and the last of the light", "#ff8a5c", "#ff5c9e",
    ["#1a0f2e", "#3b1746", "#2a1438", "#fff3ec", "#ff7a59", "#ff3d8b", "#8a4dff"], ["#fff4ee", "#ffe0d4", "#ffffff", "#3a1626", "#ffc2a8", "#ffb8d6", "#d9c2ff"],
    { wallpaper: "sunset", dim: 80, art: "sunset" }),
  tropical: T("colour", "Tropical", "Deep leaf green and mango", "#2ee69b", "#ffc15c",
    ["#04201a", "#0a3a2c", "#0b2e25", "#ecfff6", "#19d38a", "#ffb84d", "#0fb5a8"], null, { wallpaper: "tropical", dim: 82, art: "tropical" }),
  electricviolet: T("colour", "Electric Violet", "Ultraviolet, turned all the way up", "#b266ff", "#ff66e0",
    ["#12052e", "#2a0a66", "#1f0b4a", "#f7f0ff", "#8f00ff", "#c04dff", "#5a00ff"], null, { fx: "bokeh" }),
  coralreef: T("colour", "Coral Reef", "Warm coral in clear blue water", "#ff7f6e", "#3fd8e0",
    ["#062030", "#0b3a4f", "#0b2f40", "#effcff", "#ff6f61", "#00b4c6", "#ffb199"], ["#effafb", "#d6f1f3", "#ffffff", "#0b2a33", "#ffc9c2", "#a8e8ee", "#ffdccf"], { fx: "bokeh", art: "ocean" }),
  emerald: T("colour", "Emerald", "Green silk and soft highlights", "#2fd59a", "#a7f3d0",
    ["#03180f", "#06301e", "#072619", "#eafff4", "#10b981", "#047857", "#34d399"], null, { wallpaper: "emerald", dim: 84, art: "emerald" }),
  rosegold: T("colour", "Rose Gold", "Blush, copper and warm metal", "#f0a7a0", "#f3c6a5",
    ["#1e1416", "#3a2327", "#2d1d20", "#fff4f1", "#e8a5a0", "#b76e79", "#f3c6a5"], ["#fbf1ee", "#f4dcd6", "#ffffff", "#3a2326", "#f3c4bd", "#e9c0c7", "#f8dcc6"], { art: "sunset" }),
  ocean: T("colour", "Ocean", "Light falling through blue water", "#38bdf8", "#5eead4",
    ["#031a2e", "#06365a", "#072b47", "#ecf8ff", "#0ea5e9", "#0369a1", "#22d3ee"], ["#eef8fd", "#d4eefa", "#ffffff", "#062b45", "#a8dcf7", "#bfe0f2", "#b4f0f5"],
    { wallpaper: "ocean", dim: 82, art: "ocean", fx: "waves" }),
  purpledream: T("colour", "Purple Dream", "Lavender haze and soft orchid", "#c39bff", "#f5a3f0",
    ["#1a0f33", "#2e1a5c", "#261650", "#f8f3ff", "#c084fc", "#f0abfc", "#818cf8"], ["#f7f2ff", "#ebdfff", "#ffffff", "#2a1650", "#dcc4ff", "#f7cdf4", "#cdd0ff"], { fx: "bokeh", art: "holo" }),
  liquidchrome: T("colour", "Liquid Chrome", "Molten silver with an ice-blue edge", "#cfd6e0", "#9ad7ff",
    ["#15171c", "#2a2e36", "#23262d", "#f5f7fa", "#5a6270", "#9ad7ff", "#3a404c"], null, { wallpaper: "chrome", dim: 84, art: "chrome", edge: "hairline", font: "modern" }),
  rainbow: T("colour", "Rainbow Spectrum", "The whole spectrum, gently", "#ff6b8b", "#5ee0c8",
    ["#0d0d17", "#1a1530", "#17152a", "#fafaff", "#ff5f6d", "#ffc371", "#47cacc"], null, { edge: "rgb", fx: "flow" }),

  // ── Minimal and light ──
  purewhite: T("minimal", "Pure White", "White paper, black ink, one blue", "#2f54eb", "#0f766e",
    null, ["#ffffff", "#ffffff", "#ffffff", "#121316", "#eceef2", "#eceef2", "#eceef2"]),
  softlight: T("minimal", "Soft Light", "Morning light on warm white", "#6a5acd", "#0e7490",
    ["#1c1b19", "#262522", "#262522", "#f3f1ec", "#3a3630", "#2f2d29", "#3a3630"], ["#f6f5f2", "#eeece6", "#fffefb", "#24231f", "#e9e3f3", "#e3eef0", "#efe8dc"], { mode: "light", card: "soft", bg: "minimal" }),
  scandinavian: T("minimal", "Scandinavian", "Birch, linen and moss green", "#4a6b5d", "#b0703c",
    null, ["#f4f1ec", "#e9e4dc", "#fbf9f6", "#2b2a27", "#dfe7e1", "#efe2d3", "#e5e1d8"], { font: "modern" }),
  paper: T("minimal", "Paper", "Cream paper and printer's ink", "#8a4b2f", "#3b6e8f",
    null, ["#f5f0e6", "#ece4d4", "#fbf8f1", "#2a2620", "#e8dcc6", "#dfe5e8", "#eadfca"], { font: "classic", fx: "paper", wallpaper: "paper", dim: 86 }),
  minimal: T("minimal", "Minimal Grey", "Clean, light and quiet", "#3b5bdb", "#0b7285",
    ["#17181b", "#17181b", "#202125", "#f1f2f4", "#5a6070", "#5a6070", "#5a6070"], ["#f2f3f5", "#e7e9ed", "#ffffff", "#1b1d22", "#dfe3ee", "#dfe3ee", "#dfe3ee"],
    { mode: "light", density: "spacious", motion: "off" }),
  frost: T("minimal", "Frost", "Frosted glass and pale ice", "#1d6fb8", "#0e8a9a",
    null, ["#eef5fa", "#dbe9f3", "#fbfdff", "#13283a", "#cfe6f7", "#e0eef7", "#d6e2f5"], { card: "glass", bg: "minimal", wallpaper: "frost", dim: 78 }),
  softsand: T("minimal", "Soft Sand", "Warm dunes in the afternoon", "#b0632d", "#6b7a3a",
    null, ["#f6efe4", "#ecdcc4", "#fffaf2", "#3a2e1f", "#f1d9b5", "#e9e0c8", "#f3e2c8"], { card: "soft", wallpaper: "sand", dim: 82, art: "sand" }),
  cleanslate: T("minimal", "Clean Slate", "Blue-grey slate, tidy and calm", "#334e68", "#2f855a",
    ["#1e2933", "#25323e", "#26333f", "#eef2f6", "#3a4a5a", "#2f3e4c", "#3a4a5a"], ["#eef1f4", "#e2e7ec", "#ffffff", "#1e2933", "#d5dee7", "#dbe6df", "#dde3ea"], { mode: "light" }),
  warmneutral: T("minimal", "Warm Neutral", "Clay, oat and terracotta", "#a05a3c", "#5b6b4a",
    null, ["#f3eee8", "#e8dfd5", "#fcf9f5", "#2f2a25", "#ead8c9", "#e0e3d4", "#efe2d6"], { card: "soft" }),
  glassminimal: T("minimal", "Glass Minimal", "Light glass panels over soft colour", "#4f46e5", "#0891b2",
    ["#12131c", "#1c1e2c", "#1c1e2a", "#f1f2fa", "#3a3f8a", "#1a5a6a", "#4a3a8a"], ["#eef0f6", "#dfe3f0", "#ffffff", "#1a1d2b", "#c9cdf7", "#bfe7f1", "#e0ccf5"],
    { mode: "light", card: "glass", bg: "atmospheric", radius: "round" }),

  // ── Living ──
  livingaurora: T("living", "Living Aurora", "Northern lights that slowly breathe", "#2ee6b6", "#a77bff",
    ["#041419", "#0a2a33", "#0c222b", "#eefbf8", "#1fdba5", "#3a8fd8", "#8c5cff"], null, { fx: "aurora", art: "aurora" }),
  cosmic: T("living", "Cosmic", "Twinkling stars in a violet nebula", "#a274ff", "#ff6ad5",
    ["#05030f", "#120a2b", "#110b24", "#f2eeff", "#7b2cff", "#ff3fd1", "#2c7bff"], null, { fx: "stars", wallpaper: "galaxy", dim: 86, art: "galaxy" }),
  particles: T("living", "Particle Universe", "Thousands of drifting points of light", "#6aa8ff", "#b38cff",
    ["#04060f", "#0b1230", "#0c1128", "#eaf0ff", "#3a6aff", "#8a6aff", "#2ab0ff"], null, { fx: "particles", fxd: 80 }),
  fluid: T("living", "Fluid Motion", "Soft colour shapes flowing past", "#8f8cff", "#ff7ab8",
    ["#0a0d24", "#1a1450", "#151339", "#f2f1ff", "#ff5ca8", "#5c7cff", "#3ce0d0"], null, { fx: "flow", intensity: "strong" }),
  energy: T("living", "Energy Field", "Lines of current in blue and green", "#22d3ff", "#3dffb5",
    ["#020b14", "#04203a", "#061a2e", "#e6f8ff", "#00e5ff", "#0066ff", "#00ffa8"], null, { fx: "energy" }),
  digitalrain: T("living", "Digital Rain", "Falling green code", "#2bff88", "#b7ffcf",
    ["#010a05", "#03170b", "#04140a", "#e3ffe9", "#00ff6a", "#007a33", "#00ff6a"], null, { fx: "rain", font: "gaming", radius: "sharp" }),
  galaxy: T("living", "Galaxy", "A slow-turning spiral of stars", "#9d8cff", "#6fd3ff",
    ["#070616", "#1a1240", "#151033", "#f3f0ff", "#6a4cff", "#2a8aff", "#b04cff"], null, { fx: "stars", wallpaper: "galaxy", dim: 78, art: "galaxy" }),
  plasma: T("living", "Plasma", "Molten colour, always shifting", "#ff5ccf", "#ffb35c",
    ["#12041f", "#2a0838", "#200a2e", "#fff0fb", "#ff3ccf", "#ff9a3c", "#7a2cff"], null, { fx: "plasma" }),
  waves: T("living", "Abstract Waves", "Layered lines rolling like a tide", "#4db2ff", "#8c7bff",
    ["#06142b", "#0d2b55", "#0d2246", "#eef6ff", "#1f7fff", "#6a5cff", "#1fc8ff"], null, { fx: "waves" }),
  spectrum: T("living", "Dynamic Spectrum", "Colour that drifts round the wheel", "#ff7ab0", "#5ed5ff",
    ["#0b0b14", "#16142c", "#15142a", "#fafaff", "#ff5c8a", "#5c9cff", "#5cffc8"], null, { fx: "hue", edge: "rgb" }),
};
export const DEFAULT = "cinematic";

// Saved looks from before r230 named pictures that have been redrawn.
export const RENAMED = { hills: "signature", planet: "galaxy", sea: "ocean", mountains: "peaks", forest: "tropical", city: "cyber" };

export const ACCENTS = { violet: ["Violet", "#8b6cff"], blue: ["Electric blue", "#3d8bff"], cyan: ["Cyan", "#22c7e6"], emerald: ["Emerald", "#1fbf83"], rose: ["Rose", "#f2588b"], amber: ["Amber", "#f59e0b"], gold: ["Gold", "#c9a25f"], coral: ["Coral", "#ff7f6e"], lime: ["Lime", "#8ad334"], white: ["Silver", "#d9dde6"] };
// Two colours chosen together: [name, main, second].
export const PALETTES = [
  ["Ice", "#4d8dff", "#7fd3ff"], ["Aurora", "#2ee6b6", "#8b7bff"], ["Sunset", "#ff8a5c", "#ff5c9e"],
  ["Gold leaf", "#e0b64f", "#f5e3b0"], ["Neon", "#ff4fd8", "#29e6ff"], ["Forest", "#2fd59a", "#ffc15c"], ["Ember", "#ff4655", "#ffb000"],
  ["Lavender", "#c39bff", "#f5a3f0"], ["Mono", "#e8e8e8", "#a0a0a0"], ["Ocean", "#38bdf8", "#5eead4"], ["Retro", "#ffbe0b", "#ff5d8f"],
];

// Pictures drawn for SaveState (assets/savestate/themes/<id>.webp, plus a
// smaller -sm copy for phones); the rest are CSS.
export const ART = ["signature", "aurora", "obsidian", "cyber", "synthwave", "holo", "arcade", "cinema", "gold", "sunset", "tropical", "emerald", "chrome", "galaxy", "paper", "frost", "sand", "peaks", "arena", "pixel", "ocean", "noir"];
export const ART_NAMES = { signature: "Signature nebula", aurora: "Aurora", obsidian: "Obsidian", cyber: "Night city", synthwave: "Synthwave", holo: "Holographic", arcade: "Arcade", cinema: "Cinema", gold: "Art deco gold", sunset: "Sunset sea", tropical: "Tropical", emerald: "Emerald silk", chrome: "Liquid chrome", galaxy: "Galaxy", paper: "Paper", frost: "Frost", sand: "Dunes", peaks: "Blue hour peaks", arena: "Arena", pixel: "Pixel dusk", ocean: "Ocean light", noir: "Noir" };
export const artUrl = (id, small = false) => `/assets/savestate/themes/${id}${small ? "-sm" : ""}.webp`;
export const WALLPAPERS = {
  ...Object.fromEntries(ART.map((id) => [id, [ART_NAMES[id], "art"]])),
  mesh: ["Indigo mesh", "radial-gradient(60% 50% at 20% 20%,#5b3fd8 0,transparent 70%),radial-gradient(50% 60% at 80% 30%,#1f7fd1 0,transparent 70%),radial-gradient(60% 50% at 50% 100%,#9a4ae0 0,transparent 70%),#0b1030"],
  dusk: ["Dusk", "linear-gradient(160deg,#33206b,#b0408f 45%,#f59a52)"],
  lagoon: ["Lagoon", "linear-gradient(160deg,#062a4f,#1668a8 55%,#5fd0d6)"],
  slate: ["Slate", "linear-gradient(180deg,#2b3340,#11151b)"],
  facets: ["Facets", "conic-gradient(from 210deg at 70% 30%,#1b1c4d,#4b3fb5,#22588f,#151943,#5d3a9a,#1b1c4d)"],
};

export const FX = [["none", "None"], ["grain", "Film grain"], ["paper", "Paper"], ["scan", "Scanlines"], ["grid", "Horizon grid"], ["circuit", "Circuit"], ["pixels", "Pixels"],
  ["aurora", "Aurora"], ["flow", "Flowing colour"], ["hue", "Colour drift"], ["bokeh", "Bokeh"], ["stars", "Stars"], ["warp", "Warp"], ["particles", "Particles"], ["energy", "Energy"], ["waves", "Waves"], ["rain", "Digital rain"], ["plasma", "Plasma"], ["spectrum", "Spectrum"]];
// Effects drawn on a canvas (fx.js); the rest are CSS.
export const CANVAS_FX = ["bokeh", "stars", "warp", "particles", "energy", "waves", "rain", "plasma", "spectrum"];

// [key, label, options]: the choices shown as buttons.
export const CONTROLS = {
  mode: ["Light or dark", [["light", "Light"], ["dark", "Dark"], ["auto", "Match my device"]]],
  bg: ["Background", [["atmospheric", "Atmospheric"], ["gradient", "Gradient"], ["minimal", "Minimal"], ["solid", "Plain colour"], ["off", "None"]]],
  intensity: ["Lighting", [["off", "Off"], ["subtle", "Subtle"], ["medium", "Medium"], ["strong", "Strong"]]],
  card: ["Panels", [["flat", "Flat"], ["soft", "Soft"], ["elevated", "Raised"], ["glass", "Glass"], ["outline", "Outline"]]],
  radius: ["Corners", [["sharp", "Sharp"], ["soft", "Soft"], ["round", "Round"], ["pill", "Extra round"]]],
  edge: ["Edges", [["none", "None"], ["hairline", "Fine line"], ["glow", "Glow"], ["neon", "Neon"], ["gold", "Gold"], ["rgb", "Colour cycle"], ["pixel", "Pixel"]]],
  density: ["Spacing", [["compact", "Compact"], ["comfortable", "Comfortable"], ["spacious", "Spacious"]]],
  width: ["Page width", [["narrow", "Narrow"], ["normal", "Normal"], ["wide", "Wide"], ["full", "Full"]]],
  sidebar: ["Side menu", [["auto", "Automatic"], ["expanded", "Wide"], ["compact", "Icons only"]]],
  font: ["Lettering", [["modern", "Modern"], ["simple", "Default"], ["rounded", "Rounded"], ["classic", "Editorial"], ["gaming", "Gaming"], ["compact", "Compact"]]],
  motion: ["Movement", [["full", "Full"], ["subtle", "Reduced"], ["minimal", "Minimal"], ["off", "None"]]],
};
// Settings that belong to this device only: never sent to the account.
export const DEVICE_KEYS = ["wx", "wy", "wz", "wb", "wbl", "wo", "wf", "wsc", "wsat"];
// Effect presets: lighting, speed, density.
export const FX_PRESETS = [["Calm", { intensity: "subtle", fxs: 60, fxd: 35, motion: "subtle" }], ["Balanced", { intensity: "medium", fxs: 100, fxd: 55, motion: "full" }], ["Vivid", { intensity: "strong", fxs: 140, fxd: 85, motion: "full" }]];
