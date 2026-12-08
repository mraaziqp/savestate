// Theme Studio's one list of themes, accents and wallpapers. To add a theme,
// add an entry here and release: the studio, the saved settings and every page
// pick it up (the server only checks a name's shape). Nothing here is editable
// by customers; their choices sit on top, in theme.js.
//
// dark / light: bg the page, bg2 the top of its gradient, surf menus and cards,
// ink the text, glow the three lights of the atmospheric background.
// set: the controls this theme starts with.
export const THEMES = {
  cinematic: {
    name: "Cinematic", about: "Midnight blue, violet light, soft glass", mode: "dark", acc: "#8b6cff", acc2: "#4fd3f2",
    dark: { bg: "#0e1232", bg2: "#1b1c4d", surf: "#1b1f4a", ink: "#f4f5ff", glow: ["#7c5cff", "#2b78c8", "#b04ae0"] },
    light: { bg: "#f3f3fd", bg2: "#e4e3fb", surf: "#ffffff", ink: "#191a38", glow: ["#b9a9ff", "#a9d6ff", "#f0b9f2"] },
    set: { bg: "atmospheric", intensity: "medium", density: "comfortable", card: "glass", motion: "subtle", font: "modern", art: "hills" },
  },
  minimal: {
    name: "Minimal", about: "Clean, light and quiet", mode: "light", acc: "#3b5bdb", acc2: "#0b7285",
    dark: { bg: "#17181b", bg2: "#17181b", surf: "#202125", ink: "#f1f2f4", glow: ["#5a6070", "#5a6070", "#5a6070"] },
    light: { bg: "#fafafa", bg2: "#fafafa", surf: "#ffffff", ink: "#1b1d22", glow: ["#dfe3ee", "#dfe3ee", "#dfe3ee"] },
    set: { bg: "solid", intensity: "subtle", density: "spacious", card: "flat", motion: "off", font: "simple", art: "" },
  },
  classic: {
    name: "Classic", about: "Charcoal, bronze and a serif", mode: "dark", acc: "#c9a25f", acc2: "#b9b2a3",
    dark: { bg: "#1b1a19", bg2: "#262422", surf: "#292725", ink: "#f5f1e8", glow: ["#8a6a35", "#4b463f", "#6b5636"] },
    light: { bg: "#f7f3ea", bg2: "#efe8d9", surf: "#fffdf8", ink: "#2a251d", glow: ["#e3cfa4", "#ddd6c6", "#ecdcb8"] },
    set: { bg: "gradient", intensity: "subtle", density: "comfortable", card: "elevated", motion: "subtle", font: "classic", art: "mountains" },
  },
  oled: {
    name: "OLED", about: "True black, high contrast", mode: "dark", only: "dark", acc: "#4cc9f0", acc2: "#8ea2ff",
    dark: { bg: "#000000", bg2: "#000000", surf: "#101114", ink: "#ffffff", glow: ["#12324a", "#1b1f4a", "#12324a"] },
    set: { bg: "solid", intensity: "off", density: "comfortable", card: "flat", motion: "subtle", font: "simple", art: "" },
  },
  gamer: {
    name: "Gamer", about: "Deep dark with neon light", mode: "dark", acc: "#a45cff", acc2: "#22e0ff",
    dark: { bg: "#0a0716", bg2: "#1b0d38", surf: "#1a1232", ink: "#f6f2ff", glow: ["#a02cff", "#0c8dff", "#12c8e6"] },
    light: { bg: "#f5f0ff", bg2: "#e6dbff", surf: "#ffffff", ink: "#1c1036", glow: ["#d3a8ff", "#9fd4ff", "#a6f0fb"] },
    set: { bg: "atmospheric", intensity: "strong", density: "comfortable", card: "elevated", motion: "full", font: "modern", art: "planet" },
  },
};
export const DEFAULT = "cinematic";

export const ACCENTS = { violet: ["Violet", "#8b6cff"], blue: ["Electric blue", "#3d8bff"], cyan: ["Cyan", "#22c7e6"], emerald: ["Emerald", "#1fbf83"], rose: ["Rose", "#f2588b"], amber: ["Amber", "#f59e0b"], gold: ["Gold", "#c9a25f"] };

// Pictures are files in wallpapers/ (drawn for SaveState); the rest is CSS.
export const WALLPAPERS = {
  hills: ["Dusk hills", "art"], sea: ["Night sea", "art"], mountains: ["Mountains", "art"], forest: ["Forest", "art"], city: ["City", "art"], planet: ["Planet", "art"],
  aurora: ["Aurora", "linear-gradient(120deg,#0b3b5a,#1f8a7a 35%,#5a4fcf 70%,#25114f)"],
  sunset: ["Sunset", "linear-gradient(160deg,#33206b,#b0408f 45%,#f59a52)"],
  ocean: ["Ocean", "linear-gradient(160deg,#062a4f,#1668a8 55%,#5fd0d6)"],
  waves: ["Waves", "repeating-radial-gradient(ellipse at 20% 120%,#2b2a78 0 40px,#3a39a0 42px 80px,#24236a 82px 120px)"],
  facets: ["Facets", "conic-gradient(from 210deg at 70% 30%,#1b1c4d,#4b3fb5,#22588f,#151943,#5d3a9a,#1b1c4d)"],
};

export const CONTROLS = [
  ["mode", "Light or dark", [["light", "Light"], ["dark", "Dark"], ["auto", "Match my device"]]],
  ["bg", "Background", [["atmospheric", "Atmospheric"], ["gradient", "Gradient"], ["minimal", "Minimal"], ["solid", "Plain colour"], ["off", "None"]]],
  ["intensity", "Background strength", [["off", "Off"], ["subtle", "Subtle"], ["medium", "Medium"], ["strong", "Strong"]]],
  ["card", "Cards", [["flat", "Flat"], ["soft", "Soft"], ["elevated", "Raised"], ["glass", "Glass"]]],
  ["density", "Spacing", [["compact", "Compact"], ["comfortable", "Comfortable"], ["spacious", "Spacious"]]],
  ["font", "Lettering", [["modern", "Modern"], ["simple", "Simple"], ["classic", "Classic"]]],
  ["motion", "Movement", [["off", "Off"], ["subtle", "Subtle"], ["full", "Full"]]],
  ["sidebar", "Side menu", [["auto", "Automatic"], ["expanded", "Wide"], ["compact", "Icons only"]]],
];
