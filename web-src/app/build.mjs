#!/usr/bin/env node
// Builds the sign-in, welcome, plans and setup-guide screens into
// dist/assets/NexusApp-<rev>.js (plus NexusBoot-<rev>.js), and wires them into
// the compiled app.
//
//   node web-src/app/build.mjs
//   node scripts/rev-dist.mjs r<N>     (afterwards, so browsers fetch the new files)
//
// The rest of the frontend only exists as the compiled bundle in dist/ (the
// Vite sources were lost), so this module plugs into it the same way
// web-src/watch does: React comes from the bundle's own vendor chunks, and a
// handful of exact strings in the compiled shell are rewritten to point at
// this module. Every rewrite is idempotent and fails loudly if its anchor has
// gone, so a silent half-wired build is not possible.
import { readdirSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

import { SECTIONS } from "./sections.js";
import { unthemeCompiled, themeCompiled, themeFiles, themePlugin } from "./theme-build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const dist = path.join(root, "dist");
const assets = path.join(dist, "assets");
const esbuild = createRequire(path.join(root, "package.json"))("esbuild");

const files = readdirSync(assets);
const find = (prefix) => {
  const f = files.find((x) => x.startsWith(prefix) && x.endsWith(".js"));
  if (!f) throw new Error(`no ${prefix}*.js in dist/assets`);
  return f;
};
const ledger = path.join(here, "themed.json");
unthemeCompiled(assets, ledger); // patches look for the original colours (theme-build.mjs)
const shellFile = find("index-");
const rev = /-(r\d+)\.js$/.exec(shellFile)?.[1] ?? "r0";
const emulationHub = find("EmulationHub-");

// How the compiled chunks get React: `var a=ft(gt(),1)` with ft and gt imported.
const sample = readFileSync(path.join(assets, emulationHub), "utf8");
const m = /var (\w+)=(\w+)\((\w+)\(\),1\)/.exec(sample);
if (!m) throw new Error("could not find the React import pattern in " + emulationHub);
const importOf = (local) => {
  for (const im of sample.matchAll(/import\{([^}]*)\}from"\.\/([^"]+)"/g)) {
    for (const spec of im[1].split(",")) {
      const [exp, , loc] = spec.trim().split(/\s+/);
      if ((loc ?? exp) === local) return { exp, file: im[2] };
    }
  }
  throw new Error(`no import for ${local} in ${emulationHub}`);
};
const toEsm = importOf(m[2]);
const reactReq = importOf(m[3]);
const reactModule = `
import { ${toEsm.exp} as __toESM } from "./${toEsm.file}";
import { ${reactReq.exp} as __react } from "./${reactReq.file}";
const React = __toESM(__react(), 1);
export default React;
export const { useState, useEffect, useRef, useMemo, useCallback, useDeferredValue, useLayoutEffect, lazy, Suspense, Fragment, createElement, memo } = React;
`;
const oldEmulation = `export const loadOldEmulationHub = () => import("./${emulationHub}").then((m) => ({ default: m.EmulationHub }));`;
const oldCloud = `export const loadOldCloudHub = () => import("./${find("CloudHub-")}").then((m) => ({ default: m.CloudHub }));`;
const emulatorPlayerFile = find("EmulatorPlayer-");
const emulatorPlayerModule = `export const loadEmulatorPlayer = () => import("./${emulatorPlayerFile}").then((m) => ({ default: m.t }));`;

const appOut = `NexusApp-${rev}.js`;
const bootOut = `NexusBoot-${rev}.js`;
await esbuild.build({
  entryPoints: [path.join(here, "index.jsx")],
  bundle: true, format: "esm", minify: true, target: "es2020",
  jsx: "transform", jsxFactory: "React.createElement", jsxFragment: "React.Fragment",
  outfile: path.join(assets, appOut), legalComments: "none",
  plugins: [themePlugin, {
    name: "host-bundle",
    setup(b) {
      b.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "host" }));
      b.onResolve({ filter: /^old-emulation$/ }, () => ({ path: "old-emulation", namespace: "host" }));
      b.onResolve({ filter: /^old-cloud$/ }, () => ({ path: "old-cloud", namespace: "host" }));
      b.onResolve({ filter: /^emulator-player$/ }, () => ({ path: "emulator-player", namespace: "host" }));
      b.onResolve({ filter: /^\.\/[\w-]+\.js$/, namespace: "host" }, (a) => ({ path: a.path, external: true }));
      b.onLoad({ filter: /.*/, namespace: "host" }, (a) => ({
        contents: a.path === "react" ? reactModule
          : a.path === "old-cloud" ? oldCloud
          : a.path === "emulator-player" ? emulatorPlayerModule
          : oldEmulation,
        loader: "js", resolveDir: here,
      }));
    },
  }],
});
await esbuild.build({
  entryPoints: [path.join(here, "boot.js")],
  bundle: true, format: "iife", minify: true, target: "es2020", outfile: path.join(assets, bootOut), legalComments: "none",
});
for (const f of readdirSync(assets)) {
  if ((/^NexusApp-r\d+\.js$/.test(f) && f !== appOut) || (/^NexusBoot-r\d+\.js$/.test(f) && f !== bootOut)) unlinkSync(path.join(assets, f));
}

// ── Wiring ──────────────────────────────────────────────────────────────
// patch(text, name, done, from, to): `done` is a string only the patched code
// contains. `from` may be a string or a RegExp matching the original.
const HAND_3U = "if((window.nxRuns?.nativeCore?.(t.platform)||!nxCanBrowser(t.platform)&&window.nxRuns?.phoneHere?.(t.platform))&&window.nxPhonePlay){window.nxPhonePlay(t);return}";
function patch(text, name, done, from, to) {
  if (text.includes(done)) return text;
  const hit = typeof from === "string" ? text.includes(from) : from.test(text);
  if (!hit) throw new Error(`patch "${name}": anchor not found`);
  const out = text.replace(from, () => to);
  if (!out.includes(done)) throw new Error(`patch "${name}": did not apply`);
  return out;
}
const APP = `"./${appOut}"`;
const anyApp = /"\.\/NexusApp-r\d+\.js"/g;

// 1. The sign-in form chunk becomes a re-export, so its importers
//    (ProfileManager, RemoteClientOnboarding, the shell) need no change.
writeFileSync(path.join(assets, find("AuthForm-")), `export{AuthForm as t}from${APP};\n`);

// 2. The app shell.
let shell = readFileSync(path.join(assets, shellFile), "utf8").replace(anyApp, APP);
const before = shell;

// Signed-out visitors on the web get the welcome page instead of the app
// (which asked them to choose HOST or CLIENT and loaded behind the question).
// Native and desktop clients, and browsers already set up as a client of
// another host, keep their own onboarding.
// The block is rebuilt on every run (it carries the module's file name), so
// the pattern matches both the original Jl and a previously wired one.
{
  const re = /(?:var NxLoad=\(\)=>import\("\.\/NexusApp-r\d+\.js"\),[\s\S]*?)?function Jl\(\)\{return \$s\?\(0,e\.jsx\)\(Ri,\{sessionId:\$s\.sessionId,initialTitle:\$s\.title\}\):\(0,e\.jsx\)\((?:Yl|NxRoot),\{\}\)\}/;
  if (!re.test(shell)) throw new Error('patch "welcome": anchor not found');
  shell = shell.replace(re, () =>
    `var NxLoad=()=>import(${APP}),` +
    `NxWelcome=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Welcome}))),` +
    `NxGate=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.TabGate}))),` +
    `NxSetup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.EmulationTab}))),` +
    `NxDrives=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.DrivesPage}))),` +
    `NxMyDrives=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.MyDrives}))),` +
    `NxHousehold=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Household}))),` +
    `NxDownloader=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.DownloaderSetup}))),` +
    `NxActivity=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.ActivityLog}))),` +
    `NxMiniGames=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.MiniGames}))),` +
    `NxGuides=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Guides}))),` +
    `NxAddGames=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.AddGames}))),` +
    `NxGetStarted=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.GetStarted}))),` +
    `NxScreens=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.ScreensInUse}))),` +
    `NxAdminUsers=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.AdminUsers}))),` +
    `NxConnections=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Connections}))),` +
    `NxShelf=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.GameShelf}))),` +
    `NxPhoneBackup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PhoneBackup}))),` +
    `NxUploadBar=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.UploadBar}))),` +
    `NxPause=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PauseAll}))),` +
    `NxGameSetup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.GameSetup}))),` +
    `NxPlayOverlay=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PlayOverlay}))),` +
    `NxPhonePlay=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PhonePlay}))),` +
    `NxWhere=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Where}))),` +
    `NxRemote=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.TvRemote}))),` +
    `NxLibrary=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.LibraryManager}))),` +
    `NxPlayTogether=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PlayTogetherModal}))),` +
    `NxHostSetup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.HostSetup}))),` +
    `NxProfiles=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.ProfileLayer})));` +
    // Welcome when: an ordinary browser tab on the host's own site, and either
    // nobody is signed in or the address carries a password-reset link.
    `function NxRoot(){var t=!1;try{var w=/^https?:$/.test(location.protocol)&&!to()&&!Fe()&&!Ht(location.hostname)&&(!zt()||String(zt()).indexOf(location.origin)===0);` +
    `t=w&&(!localStorage.getItem("nexus_token")||new URLSearchParams(location.search).has("reset"))}catch{}` +
    // Signed in: the app, with household profiles over it ("Who's watching?", the profile chip).
    `return t?(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxWelcome,{})}):(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(Yl,{}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxProfiles,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGetStarted,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxScreens,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGameSetup,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPlayOverlay,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPhonePlay,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPause,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxUploadBar,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxRemote,{})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPlayTogether,{})})]})}` +
    `function Jl(){return $s?(0,e.jsx)(Ri,{sessionId:$s.sessionId,initialTitle:$s.title}):(0,e.jsx)(NxRoot,{})}`);
}

// 3p. The game launcher is asked once, not four times. Every request went to
//     127.0.0.1 and localhost on 17373 and 17374 at the same moment, so the one
//     launcher got each POST twice (a JSON one it couldn't read was sent again
//     as a form): Play could start two downloads of the same game. Now
//     127.0.0.1:17373 first; 17374 only when that can't be reached.
{
  const from = /function Ys\(\)\{const t=\["http:\/\/127\.0\.0\.1:17373","http:\/\/localhost:17373","http:\/\/127\.0\.0\.1:17374","http:\/\/localhost:17374"\];[\s\S]*?async function uo\(t\)\{const a=Ys\(\)\.map\(async n=>\{if\(!\(await Ge\(`\$\{n\}\/health`,\{method:"GET",timeoutMs:t\}\)\)\.ok\)throw new Error\(`\$\{n\} unhealthy`\);return!0\}\);try\{return await Promise\.any\(a\)\}catch\{return!1\}\}/;
  const to = 'function Ys(){const t=["http://127.0.0.1:17373","http://127.0.0.1:17374"];try{const a=(localStorage.getItem(lo)??"").trim();if(!a)return t;const n=a.split(/[\\s,;]+/).map(r=>r.trim().replace(/\\/+$/,"")).filter(r=>/^https?:\\/\\//i.test(r));return Array.from(new Set([...n,...t]))}catch{return t}}' +
    'async function co(t,a,n){let last={ok:!1,status:0,data:null};for(const i of Ys()){const l=`${i}${t}`;let d;try{d=await Ge(l,{method:"POST",contentType:"application/json",body:JSON.stringify(a),timeoutMs:n})}catch{continue}const f=await d.json().catch(()=>null);if(d.ok&&(f?.success??f?.ok??!0))return{ok:!0,status:d.status,data:f};if(f&&(f.error||f.success===!1))return{ok:!1,status:d.status,data:f};' +
    'const j=new URLSearchParams;for(const[k,w]of Object.entries(a))j.set(k,typeof w=="string"?w:JSON.stringify(w??""));let p;try{p=await Ge(l,{method:"POST",contentType:"application/x-www-form-urlencoded; charset=UTF-8",body:j.toString(),timeoutMs:n})}catch{continue}const b=await p.json().catch(()=>null);if(p.ok&&(b?.success??b?.ok??!0))return{ok:!0,status:p.status,data:b};if(b)return{ok:!1,status:p.status,data:b};last={ok:!1,status:p.status,data:null}}return last}' +
    'async function fc(t,a){for(const r of Ys()){try{const o=await Ge(`${r}${t}`,{method:"GET",timeoutMs:a});if(!o.ok)continue;return{ok:!0,data:await o.json().catch(()=>null)}}catch{}}return{ok:!1,data:null}}' +
    'async function uo(t){for(const n of Ys()){try{if((await Ge(`${n}/health`,{method:"GET",timeoutMs:t})).ok)return!0}catch{}}return!1}';
  shell = patch(shell, "launcher asked once", 'async function uo(t){for(const n of Ys())', from, to);
}

// 3q. A game card's small "Play" button let its click reach the card, whose
//     own click plays too: one press launched the game twice (seen as two
//     identical /launch requests, 2026-10-19).
{
  const file = path.join(assets, find("ConsoleHub-"));
  const text = readFileSync(file, "utf8");
  const out = patch(text, "card Play button plays once", 'l&&(0,e.jsxs)("button",{onClick:g=>{g.stopPropagation(),N()},',
    'l&&(0,e.jsxs)("button",{onClick:N,', 'l&&(0,e.jsxs)("button",{onClick:g=>{g.stopPropagation(),N()},');
  if (out !== text) writeFileSync(file, out);
}

// 3s. On a phone, Play never asks for the PC launcher (a phone has none):
//     consoles the browser runs play in the browser, consoles with an
//     Android emulator app go to that app (PhonePlay.jsx: download, then open
//     it in PPSSPP, NetherSX2, Dolphin, Azahar...). Play on a PSP game in
//     Games said "PSP games play through SaveState for Windows" on Android.
shell = patch(shell, "play router on phones", "if(window.nxRuns?.isPhone?.()){if(canBrowser)",
  "const canBrowser=!!(window.nxRuns?.runsOn?window.nxRuns.runsOn(t.platform).browser:!1);",
  'const canBrowser=!!(window.nxRuns?.runsOn?window.nxRuns.runsOn(t.platform).browser:!1);if(window.nxRuns?.isPhone?.()){if(canBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:t}}));return{ok:!0}}if(window.nxRuns.phoneHere?.(t.platform)&&window.nxPhonePlay){window.nxPhonePlay(t);return{ok:!0}}}');
{
  const file = path.join(assets, find("ConsoleHub-"));
  let ch = readFileSync(file, "utf8");
  const before = ch;
  const hand = "if(!nxCanBrowser(t.platform)&&window.nxRuns?.phoneHere?.(t.platform)&&window.nxPhonePlay){window.nxPhonePlay(t);return}";
  // 3u (below) widens the hand-over for the app's own player; a rebuild
  // finds that version here and leaves it be.
  const done = ch.includes(HAND_3U) ? HAND_3U : hand;
  ch = patch(ch, "vault play hands phone games to the emulator app", `const c=(0,s.useCallback)(async t=>{${done}`,
    "const c=(0,s.useCallback)(async t=>{if(y.isSupported&&nxCanBrowser(t.platform)){",
    `const c=(0,s.useCallback)(async t=>{${hand}if(y.isSupported&&nxCanBrowser(t.platform)){`);
  ch = patch(ch, "vault download hands phone games to the emulator app", `b=(0,s.useCallback)(async(t,d=!1)=>{if(X.current.has(t.id))return;${done}`,
    "b=(0,s.useCallback)(async(t,d=!1)=>{if(X.current.has(t.id))return;if(!nxCanBrowser(t.platform)&&!await _()){",
    `b=(0,s.useCallback)(async(t,d=!1)=>{if(X.current.has(t.id))return;${hand}if(!nxCanBrowser(t.platform)&&!await _()){`);
  // The hub loaded 2,000 games; the library passed 3,700 (2026-10-25) and
  // half of it was missing from the hub's systems and counts.
  ch = patch(ch, "hub loads every game", 'fetch("/api/games?limit=20000",{headers:ce()})',
    'fetch("/api/games?limit=2000",{headers:ce()})', 'fetch("/api/games?limit=20000",{headers:ce()})');
  // The launch screen said "Running emulator on local machine…" on a phone too.
  ch = patch(ch, "launch screen wording", "Getting the game ready…",
    'children:"Running emulator on local machine…"', 'children:"Getting the game ready…"');
  // Big Picture's Play: "PSP can't run in a browser. On a PC, install..." on a phone.
  ch = patch(ch, "big picture hands phone games to the emulator app", "onLaunch:async t=>{const d=l.find(n=>n.id===t);if(d&&",
    "onLaunch:async t=>{const d=l.find(n=>n.id===t);",
    "onLaunch:async t=>{const d=l.find(n=>n.id===t);if(d&&!nxCanBrowser(d.platform)&&window.nxRuns?.phoneHere?.(d.platform)&&window.nxPhonePlay){j(!1);window.nxPhonePlay(d);return}");
  if (ch !== before) writeFileSync(file, ch);
}
{
  const file = path.join(assets, find("LocalLibraryPanel-"));
  const text = readFileSync(file, "utf8");
  const done = text.includes(HAND_3U) ? HAND_3U : "if(!nxCanBrowser(t.platform)&&window.nxRuns?.phoneHere?.(t.platform)&&window.nxPhonePlay){window.nxPhonePlay(t);return}";
  const out = patch(text, "games tab hands phone games to the emulator app", done + "if(!nxCanBrowser(t.platform)){const nxHeavyLaunch=",
    "const X=(0,l.useCallback)(async t=>{if(!nxCanBrowser(t.platform)){const nxHeavyLaunch=",
    "const X=(0,l.useCallback)(async t=>{if(!nxCanBrowser(t.platform)&&window.nxRuns?.phoneHere?.(t.platform)&&window.nxPhonePlay){window.nxPhonePlay(t);return}if(!nxCanBrowser(t.platform)){const nxHeavyLaunch=");
  if (out !== text) writeFileSync(file, out);
}

// 3u. Phase 7: in the Android app, consoles SaveState plays itself (Game Boy,
//     GBA, SNES, NES, PSP: our own builds of their cores) go to the app's
//     player through PhonePlay, before the browser player or another app.
{
  const NATIVE = "window.nxRuns?.nativeCore?.(t.platform)";
  shell = patch(shell, "play router: the app's own player first", `if(${NATIVE}&&window.nxPhonePlay){window.nxPhonePlay(t);return{ok:!0}}if(canBrowser)`,
    "if(window.nxRuns?.isPhone?.()){if(canBrowser){",
    `if(window.nxRuns?.isPhone?.()){if(${NATIVE}&&window.nxPhonePlay){window.nxPhonePlay(t);return{ok:!0}}if(canBrowser){`);
  const oldHand = /if\(!nxCanBrowser\(t\.platform\)&&window\.nxRuns\?\.phoneHere\?\.\(t\.platform\)&&window\.nxPhonePlay\)\{window\.nxPhonePlay\(t\);return\}/g;
  const newHand = `if((${NATIVE}||!nxCanBrowser(t.platform)&&window.nxRuns?.phoneHere?.(t.platform))&&window.nxPhonePlay){window.nxPhonePlay(t);return}`;
  for (const prefix of ["ConsoleHub-", "LocalLibraryPanel-"]) {
    const file = path.join(assets, find(prefix));
    const before = readFileSync(file, "utf8");
    let t = patch(before, `${prefix} hands built-in consoles to the app's player`, `(${NATIVE}||!nxCanBrowser(t.platform)`, oldHand, newHand);
    if (prefix === "ConsoleHub-") {
      t = patch(t, "big picture: the app's own player first", "if(d&&(window.nxRuns?.nativeCore?.(d.platform)||",
        "if(d&&!nxCanBrowser(d.platform)&&window.nxRuns?.phoneHere?.(d.platform)&&window.nxPhonePlay)",
        "if(d&&(window.nxRuns?.nativeCore?.(d.platform)||!nxCanBrowser(d.platform)&&window.nxRuns?.phoneHere?.(d.platform))&&window.nxPhonePlay)");
    }
    if (t !== before) writeFileSync(file, t);
  }
  const file = path.join(assets, find("ExpandableDetail-"));
  const before = readFileSync(file, "utf8");
  let t = patch(before, "game page Play: the app's own player first", `f&&(${NATIVE}||!be(t.platform)&&window.nxRuns?.phoneHere?.(t.platform))?window.nxPhonePlay?.(t):`,
    "f&&!be(t.platform)&&window.nxRuns?.phoneHere?.(t.platform)?window.nxPhonePlay?.(t):",
    `f&&(${NATIVE}||!be(t.platform)&&window.nxRuns?.phoneHere?.(t.platform))?window.nxPhonePlay?.(t):`);
  t = patch(t, "game page play path: the app's own player first", `if(y){if(${NATIVE}&&window.nxPhonePlay){p(!1);window.nxPhonePlay(t);return}`,
    "if(y){if(p(!1),be(t.platform)){await Se();return}",
    `if(y){if(${NATIVE}&&window.nxPhonePlay){p(!1);window.nxPhonePlay(t);return}if(p(!1),be(t.platform)){await Se();return}`);
  if (t !== before) writeFileSync(file, t);
}

// 3t. Games panel on a phone: the search box shared a row with the console
//     chips and was squeezed to a sliver; on a narrow screen it gets its own
//     full-width line.
{
  const file = path.join(assets, find("LocalLibraryPanel-"));
  let lp = readFileSync(file, "utf8");
  const before = lp;
  const wide = 'style:typeof innerWidth<"u"&&innerWidth<640?{flexBasis:"100%",maxWidth:"none"}:void 0,';
  lp = patch(lp, "games search full width on phones", `(0,e.jsxs)("div",{${wide}className:"relative flex-1 min-w-[160px] max-w-xs"`,
    '(0,e.jsxs)("div",{className:"relative flex-1 min-w-[160px] max-w-xs"',
    `(0,e.jsxs)("div",{${wide}className:"relative flex-1 min-w-[160px] max-w-xs"`);
  lp = patch(lp, "local games search full width on phones", `(0,e.jsx)("input",{value:w,onChange:s=>R(s.target.value),${wide}`,
    '(0,e.jsx)("input",{value:w,onChange:s=>R(s.target.value),',
    `(0,e.jsx)("input",{value:w,onChange:s=>R(s.target.value),${wide}`);
  if (lp !== before) writeFileSync(file, lp);
}

// 3o. Phone cards ask for small covers (window.nxThumb in boot.js).
shell = patch(shell, "game cards small covers on phones", "(window.nxThumb||(u=>u))((t.boxArt",
  'p=(0,s.useMemo)(()=>o?null:(t.boxArt??"").trim()||`/api/art/${t.id}`,[t.boxArt,t.id,o])',
  'p=(0,s.useMemo)(()=>o?null:(window.nxThumb||(u=>u))((t.boxArt??"").trim()||`/api/art/${t.id}`),[t.boxArt,t.id,o])');
// The Games hub rows (two of them) draw boxArt straight.
{
  const from = 'src:c.boxArt,alt:c.title,className:"w-full h-full object-cover",loading:"lazy"';
  const to = 'src:(window.nxThumb||(u=>u))(c.boxArt),alt:c.title,className:"w-full h-full object-cover",loading:"lazy"';
  if (!shell.includes(to) && !shell.includes(from)) throw new Error('patch "games hub rows small covers": anchor not found');
  shell = shell.split(from).join(to);
}
{
  const thumbs = [
    ["ConsoleHub-", 'src:a.coverUrl??`/api/art/${encodeURIComponent(a.id)}`,alt:a.title,loading:"lazy"', 'src:(window.nxThumb||(u=>u))(a.coverUrl??`/api/art/${encodeURIComponent(a.id)}`),alt:a.title,loading:"lazy"'],
    ["LocalLibraryPanel-", 'src:t.coverUrl??`/api/art/${encodeURIComponent(t.id)}`,alt:t.title,', 'src:(window.nxThumb||(u=>u))(t.coverUrl??`/api/art/${encodeURIComponent(t.id)}`),alt:t.title,'],
  ];
  for (const [prefix, from, to] of thumbs) {
    const file = path.join(assets, find(prefix));
    const text = readFileSync(file, "utf8");
    const out = patch(text, `${prefix} small covers on phones`, "(window.nxThumb||(u=>u))(", from, to);
    if (out !== text) writeFileSync(file, out);
  }
}

// 3n. Games lists show where each game plays (Where.jsx): on a phone they
//     start on "This phone", so a PS2 game isn't offered where it can't run.
//     In the Browser Play tab, clicking a game launches directly in browser.
shell = patch(shell, "games hub where it plays", "onSelectGame:u=>(window.__nxForceBrowserPlay?",
  /(?:\(0,e\.jsx\)\(Wl,\{games:at,loading:Pt,[\s\S]*?isRemoteClient:t\}\)|\(0,e\.jsx\)\(s\.Suspense,\{fallback:\(0,e\.jsx\)\(Oa,\{\}\),children:\(0,e\.jsx\)\(NxWhere,\{games:at,render:nxG=>\(0,e\.jsx\)\(Wl,\{games:nxG,loading:Pt,[\s\S]*?isRemoteClient:t\}\)\}\)\}\))/,
  '(0,e.jsx)(s.Suspense,{fallback:(0,e.jsx)(Oa,{}),children:(0,e.jsx)(NxWhere,{games:at,render:nxG=>(0,e.jsx)(Wl,{games:nxG,loading:Pt,onPlatformSelect:u=>{qt("solo"),Wt(nxG.filter(M=>M.platform===u))},onSolo:()=>{qt("solo"),Wt(null)},onMultiplayer:()=>S("multiplayer"),onDiscover:()=>S("discover"),onScan:ca,isScanning:sa,onSelectGame:u=>(window.__nxForceBrowserPlay?window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:u}})):ce(u)),isRemoteClient:t})})})');
shell = patch(shell, "games grid where it plays", "onSelect:u=>(window.__nxForceBrowserPlay?",
  /(?:\(0,e\.jsx\)\(Nl,\{games:Bn\?\?at,loading:Pt,[\s\S]*?onScan:ca\}\)|\(0,e\.jsx\)\(NxWhere,\{games:Bn\?\?at,render:nxG=>\(0,e\.jsx\)\(Nl,\{games:nxG,loading:Pt,[\s\S]*?onScan:ca\}\)\}\))/,
  '(0,e.jsx)(NxWhere,{games:Bn??at,render:nxG=>(0,e.jsx)(Nl,{games:nxG,loading:Pt,isScanning:sa,gpFocusIdx:ft,onSelect:u=>(window.__nxForceBrowserPlay?window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:u}})):ce(u)),onScan:ca})})');

// A link to an admin page (?tab=cloud) sent admins to Movies & TV: the check
// "not an admin, so leave admin pages" ran before the account had loaded in
// a browser that had not cached it yet. It now waits for the account.
shell = patch(shell, "admin pages wait for the account", "(0,s.useEffect)(()=>{!Ee&&!re.loading&&Da.has(x)",
  "(0,s.useEffect)(()=>{!Ee&&Da.has(x)&&S(\"media\")", "(0,s.useEffect)(()=>{!Ee&&!re.loading&&Da.has(x)&&S(\"media\")");
shell = patch(shell, "admin pages wait for the account (deps)", "},[x,Ue,kt,Ee,re.loading])",
  "},[x,Ue,kt,Ee])", "},[x,Ue,kt,Ee,re.loading])");

// After Play, SaveState routes to browser or local play, announces each step,
// and offers the play-mode picker for dual-supported systems.
{
  const from = /(?:async function gc\(t(?:,\w+)?\)\{[\s\S]*?return nxR\}|async function gc\(t\)\{if\(!1&&oo&&!Fe\(\)\})/;
  const to = 'async function gc(t,nxOpt){if(window.__nxTvRemote?.isMirrorActive&&!nxOpt?.forceLocalOnPhone){window.__nxTvRemote.launchOnTv(t);return{ok:!0,mirror:!0}}if(nxOpt?.forceLocal){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"starting",mode:"local",game:t,retry:()=>gc(t,nxOpt)}}));const nxR=await nxGcInner(t);window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:nxR.ok?"started":"failed",mode:"local",game:t,result:nxR,retry:()=>gc(t,nxOpt)}}));return nxR}if(nxOpt?.forceBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:t}}));return{ok:!0}}const canBrowser=!!(window.nxRuns?.runsOn?window.nxRuns.runsOn(t.platform).browser:!1);const isMob=typeof navigator!=="undefined"&&(/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent)||(navigator.maxTouchPoints>0&&typeof screen!=="undefined"&&screen.width<=1024));if(isMob&&!nxOpt?.forceLocal){if(canBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:t}}));return{ok:!0}}if(window.nxPhonePlay){window.nxPhonePlay(t)}else{window.dispatchEvent(new CustomEvent("nexus:phone-play",{detail:{game:t}}))}return{ok:!0,phone:!0}}if(window.__nxForceBrowserPlay&&canBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:t}}));return{ok:!0}}let pref=null;try{pref=localStorage.getItem("nx_play_pref_"+String(t.platform).toLowerCase())}catch{}if(pref==="browser"&&canBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"browser",mode:"browser",game:t}}));return{ok:!0}}if(pref==="local"||!canBrowser){window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"starting",mode:"local",game:t,retry:()=>gc(t,{forceLocal:!0})}}));const nxR=await nxGcInner(t);window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:nxR.ok?"started":"failed",mode:"local",game:t,result:nxR,retry:()=>gc(t,{forceLocal:!0})}}));return nxR}window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"choose",game:t,launchLocal:()=>gc(t,{forceLocal:!0}),launchBrowser:()=>gc(t,{forceBrowser:!0})}}));return{ok:!0,choicePending:!0}}';
  shell = patch(shell, "central launch router with browser and local choice", "nxOpt?.forceLocal", from, to);
}
shell = patch(shell, "native launch returns the game's pid", "pid:n.data?.pid,emulator:n.data?.emulator",
  'return{ok:!0}}catch{return{ok:!1,error:"Could not contact local launcher"}}}',
  'return{ok:!0,pid:n.data?.pid,emulator:n.data?.emulator}}catch{return{ok:!1,error:"SaveState didn\\u2019t answer. Try again, or open Games > Set up games."}}}');
// SaveState Engine: Play asks the launcher to run the game inside SaveState
// (engine:true) unless the person chose RetroArch (localStorage nx_engine
// "off") or asked for RetroArch for this game just now (window.__nxEngineSkip).
// A launcher that has the engine answers with { engine: { port, key, ready } }
// and PlayOverlay plays it in EnginePlayer; older launchers ignore the flag.
shell = patch(shell, "native launch can use SaveState Engine", "engine:(()=>{const k=window.__nxEngineSkip",
  'relativePath:t.relativePath,token:localStorage.getItem("nexus_token")??""},6e4)',
  'relativePath:t.relativePath,token:localStorage.getItem("nexus_token")??"",engine:(()=>{const k=window.__nxEngineSkip===t.id;window.__nxEngineSkip=null;try{return!k&&localStorage.getItem("nx_engine")!=="off"}catch{return!k}})()},9e4)');
// While a game plays inside SaveState (EnginePlayer sets __nxGameOpen), the
// app's own controller navigation stands down: the controller is the game's.
shell = patch(shell, "controller navigation pauses during a game", "if(document.hidden||window.__nxGameOpen){ze=requestAnimationFrame(Dt);return}",
  "function Dt(t=performance.now()){if(document.hidden){ze=requestAnimationFrame(Dt);return}",
  "function Dt(t=performance.now()){if(document.hidden||window.__nxGameOpen){ze=requestAnimationFrame(Dt);return}");
shell = patch(shell, "native launch returns the engine session", "emulator:n.data?.emulator,engine:n.data?.engine",
  'return{ok:!0,pid:n.data?.pid,emulator:n.data?.emulator}',
  'return{ok:!0,pid:n.data?.pid,emulator:n.data?.emulator,engine:n.data?.engine}');

// Controller repeat timing: 120ms initial / 65ms repeat caused runaway skipping (15/sec).
// Damped to 360ms initial / 150ms repeat for smooth, console-grade navigation.
shell = patch(shell, "controller repeat timing", "xi=360,hi=150,", "xi=120,hi=65,", "xi=360,hi=150,");
// Controller navigation hook: delegate to custom 2D spatial navigation engine in boot.js
shell = patch(shell, "controller navigation hook", "window.__nxGamepadNav(u,",
  'gi((0,s.useCallback)(u=>{if(document.getElementById("ejs-game-container"))return;',
  'gi((0,s.useCallback)(u=>{if(document.getElementById("ejs-game-container"))return;if(window.__nxGamepadNav&&window.__nxGamepadNav(u,{x,te,ys,ft,S,Et,ce,_t}))return;');

// Play on a game card refused outright on https ("Open Nexus at
// http://your-host:3000 ... HTTPS blocks local launcher connections"), from
// before browsers could reach the launcher from https. They can (Set up games
// does), so it now asks the launcher like everything else does.
shell = patch(shell, "card play asks the launcher on https", "if(!1&&oo&&!Fe())return{ok:!1,error:",
  "if(oo&&!Fe())return{ok:!1,error:", "if(!1&&oo&&!Fe())return{ok:!1,error:");
for (const old of ['"Client launcher not running"', '"Client launcher not installed/running"']) {
  if (shell.includes(old)) shell = shell.split(old).join('"SaveState isn\u2019t answering on this computer. Open Games > Set up games to install or update it, and choose Allow if the browser asks to connect to apps on this computer."');
}

// Admin > Manage Users: every account and every group (AdminUsers.jsx). The
// old panel listed accounts only, and groups showed only to whoever made them.
shell = patch(shell, "manage users is the new screen", "NxAdminUsers,{})",
  'x==="users"&&Je&&(0,e.jsxs)("div",{className:"w-full max-w-2xl mx-auto space-y-2 py-2"',
  'x==="users"&&Je&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxAdminUsers,{})}),x==="users-old"&&Je&&(0,e.jsxs)("div",{className:"w-full max-w-2xl mx-auto space-y-2 py-2"');

// Upgrade / request-access screens over a tab that is not available.
// The "Update available — Install Update" prompt is for installed apps (the
// Android app, the old desktop app). A browser always runs the current site,
// and it was offered the Windows installer as an "update" once that
// installer's version passed the site's.
shell = patch(shell, "update prompt only in installed apps", "const M=async()=>{try{if(!_n()&&!window.__TAURI_INTERNALS__",
  "const M=async()=>{try{const U=await En();",
  "const M=async()=>{try{if(!_n()&&!window.__TAURI_INTERNALS__&&!window.__TAURI__&&!/electron/i.test(navigator.userAgent))return;const U=await En();");
// Remote Bridge drives the host (watcher, network); a member opening it by
// URL got two 403s and "Failed to load". Admins only, like Host Health.
shell = patch(shell, "remote bridge is admin-only", 'x==="handheld"&&Pe("manage_system")&&',
  'x==="handheld"&&(0,e.jsx)(rl,{})', 'x==="handheld"&&Pe("manage_system")&&(0,e.jsx)(rl,{})');
// Picking a game in quick search, or asking the assistant to launch one,
// started it on the host's PC for everyone. On a client (any browser not on
// the host's own address) it opens the game's page, where "How do you want
// to play?" offers what works on that device.
shell = patch(shell, "quick search opens the game on clients", "async u=>{if(Ft()){ce(u);return}ce(null);try{",
  "qn=(0,s.useCallback)(async u=>{ce(null);try{", "qn=(0,s.useCallback)(async u=>{if(Ft()){ce(u);return}ce(null);try{");
shell = patch(shell, "assistant opens the game on clients", 'if(Ft()){try{const g=await fetch("/api/games"',
  'if(J&&J!=="retroarch"&&ne){S("pcgames");return}if(U)try{',
  'if(J&&J!=="retroarch"&&ne){S("pcgames");return}if(Ft()){try{const g=await fetch("/api/games",{headers:{Authorization:`Bearer ${localStorage.getItem("nexus_token")??""}`},signal:le}).then(r=>r.json()),a=Array.isArray(g)?g:g.games??[],f=a.find(x=>x.id===U)||(q?a.find(x=>String(x.title).toLowerCase()===String(q).toLowerCase()):null);S("library");f&&ce(f)}catch{}return}if(U)try{');
shell = patch(shell, "tab gate", "(0,e.jsx)(NxGate,{tab:x})",
  `className:"relative flex-1 flex flex-col gap-8",children:[x==="library"&&`,
  `className:"relative flex-1 flex flex-col gap-8",children:[(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGate,{tab:x})}),x==="library"&&`);

// Plans tab.
shell = patch(shell, "plans", `import(${APP}).then(t=>({default:t.PlansPage}))`,
  /import\("\.\/PlansPage-[\w-]+\.js"\)\.then\(t=>\(\{default:t\.PlansPage\}\)\)/,
  `import(${APP}).then(t=>({default:t.PlansPage}))`);

// "Emulation Setup" is in everyone's menu but only rendered for admins, so
// members got an empty page. It now opens the setup guide for everyone, with
// the host's tools underneath for admins.
shell = patch(shell, "setup guide", `x==="emulation"&&(0,e.jsx)(NxSetup,{isAdmin:Pe("manage_system")})`,
  `x==="emulation"&&Pe("manage_system")&&(0,e.jsx)(Cl,{})`,
  `x==="emulation"&&(0,e.jsx)(NxSetup,{isAdmin:Pe("manage_system")})`);
shell = patch(shell, "emulation is not admin-only", `"users","access","cloud"`,
  `"users","access","emulation","cloud"])`, `"users","access","cloud"])`);

// Cloud: the two-account Drive file manager and upload jobs, with the old
// Cloud hub kept under "advanced". The menu entry was shown to everyone but
// only rendered for admins (an empty page for members); it is admin-only now.
shell = patch(shell, "cloud drives", `x==="cloud"&&Pe("manage_system")&&(0,e.jsx)(NxDrives,{})`,
  `x==="cloud"&&Pe("manage_system")&&(0,e.jsx)(La,{})`, `x==="cloud"&&Pe("manage_system")&&(0,e.jsx)(NxDrives,{})`);
shell = patch(shell, "cloud is admin-only in the menu", `brain:"manage_system",cloud:"manage_system"`,
  `brain:"manage_system"}`, `brain:"manage_system",cloud:"manage_system"}`);

shell = patch(shell, "cloud drives label", `{id:"cloud",icon:Xa,label:"Cloud Drives"`, `{id:"cloud",icon:Xa,label:"Cloud"`, `{id:"cloud",icon:Xa,label:"Cloud Drives"`);

shell = patch(shell, "cloud drives title", `cloud:"Cloud Drives",myfiles:"Files",`,`ql={myfiles:"Files",`, `ql={cloud:"Cloud Drives",myfiles:"Files",`);

// My Drives: every member can connect and manage their own cloud drives, at
// the top of what was "My Storage".

// Household profiles: the Profiles tab, and a menu that offers a profile
// only what it may open (boot.js sets window.__nxAllow).
shell = patch(shell, "profiles tab", `x==="household"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxHousehold,{})}),x==="plans"&&`,
  `x==="plans"&&(0,e.jsx)(dl,{onNavigate:S}),`, `x==="household"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxHousehold,{})}),x==="plans"&&(0,e.jsx)(dl,{onNavigate:S}),`);
shell = patch(shell, "profiles menu item", `{id:"household",icon:us,label:"Profiles"`,
  `{id:"plans",icon:xs,label:"Plans & Pricing"`, `{id:"household",icon:us,label:"Profiles",color:"#f472b6",glow:"rgba(244,114,182,0.25)"},{id:"plans",icon:xs,label:"Plans & Pricing"`);
shell = patch(shell, "profiles title", `household:"Profiles",cloud:"Cloud Drives",`, `ql={cloud:"Cloud Drives",`, `ql={household:"Profiles",cloud:"Cloud Drives",`);
shell = patch(shell, "profile menu filter", `C=(0,s.useCallback)(m=>{if(window.__nxAllow&&!window.__nxAllow.has(m))return!1;if(Mr.has(m))return y;`,
  `C=(0,s.useCallback)(m=>{if(Mr.has(m))return y;`, `C=(0,s.useCallback)(m=>{if(window.__nxAllow&&!window.__nxAllow.has(m))return!1;if(Mr.has(m))return y;`);
{
  const head = `className:"w-full flex items-center justify-between px-3 py-1.5 text-[9px] font-black uppercase tracking-[0.2em] text-white/35 hover:text-white/60 transition-colors",children:[(0,e.jsx)("span",{children:`;
  shell = patch(shell, "empty games heading", `style:x.length?void 0:{display:"none"},${head}"Games"`, `${head}"Games"`, `style:x.length?void 0:{display:"none"},${head}"Games"`);
  shell = patch(shell, "empty tools heading", `style:A.length?void 0:{display:"none"},${head}"System & Tools"`, `${head}"System & Tools"`, `style:A.length?void 0:{display:"none"},${head}"System & Tools"`);
}

// Downloads: the downloader setup and health card, for admins, above the downloads.
shell = patch(shell, "downloader setup", `x==="torrent"&&(0,e.jsxs)(e.Fragment,{children:[Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxDownloader,{})}),(0,e.jsx)(vl,{})]})`,
  `x==="torrent"&&(0,e.jsx)(vl,{})`, `x==="torrent"&&(0,e.jsxs)(e.Fragment,{children:[Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxDownloader,{})}),(0,e.jsx)(vl,{})]})`);

// Page titles: tabs missing from the title map showed their raw id
// ("Ai", "Phonebackup", "Become-host").
// Phone Backup: the private, checked backup (PhoneBackup.jsx, server/phone-backup.ts)
// replaces the old screen, which saved per browser and never showed the files again.
shell = patch(shell, "phone backup", `x==="phonebackup"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPhoneBackup,{})})`,
  `x==="phonebackup"&&(0,e.jsx)(Ml,{})`, `x==="phonebackup"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxPhoneBackup,{})})`);
shell = patch(shell, "page titles", `ai:"SaveState AI",phonebackup`,
  `ql={household:"Profiles",`,
  `ql={ai:"SaveState AI",phonebackup:"Phone Backup",remoteplay:"Remote Play","become-host":"Become a Host",party:"Watch Party",gallery:"Photos",photos:"Photo Booklet",matchmaker:"What to Watch",library:"Games",multiplayer:"Multiplayer",emulation:"Emulation Setup",storage:"Storage",activity:"Activity",settings:"Settings",controller:"Controller",logs:"Logs",profile:"Profile",plans:"Plans & Pricing",music:"Music",household:"Profiles",`);
shell = patch(shell, "ebooks title", `codex:"eBooks",`, `codex:"Codex",`, `codex:"eBooks",`);

// Music: the player lives inside the Music page, and the tab area unmounts a
// page when you leave it, so the song stopped on every tab change (and the
// keyless wrapper tried first did not survive it). The page is now mounted
// once at the app's root (NxMusicHost) and its DOM is moved into a slot on
// the Music tab, or into a hidden holder elsewhere, where only its fixed bar
// shows. Moving DOM never remounts React, so the audio keeps going.
// Each piece is checked on its own: the welcome block above is rebuilt on
// every run and drops the injected functions.
{
  const lazyName = /,(\w+)=\(0,s\.lazy\)\(\(\)=>\w+\(\(\)=>import\("\.\/MusicHub-/.exec(shell)?.[1];
  if (!lazyName) throw new Error('patch "music keeps playing": MusicHub import not found');
  if (!shell.includes("ref:NxMusicSlotRef")) {
    const m = /x==="music"&&\(0,e\.jsx\)\(\w+,\{\}\)/.exec(shell)
      ?? /\(x==="music"&&\(window\.__nxMusic=!0\),window\.__nxMusic\)&&\(0,e\.jsx\)\("div",\{className:x==="music"\?"":"nx-music-away",children:\(0,e\.jsx\)\(\w+,\{\}\)\}\)/.exec(shell);
    if (!m) throw new Error('patch "music slot": anchor not found');
    shell = shell.replace(m[0], () => 'x==="music"&&(0,e.jsx)("div",{ref:NxMusicSlotRef})');
  }
  if (!shell.includes("function NxMusicHost(")) {
    if (!shell.includes("function NxRoot(){")) throw new Error('patch "music host": NxRoot not found');
    shell = shell.replace("function NxRoot(){", () =>
      'function NxMusicSlotRef(t){window.__nxMusicSlot=t;window.dispatchEvent(new Event("nx:music-slot"))}'
      + 'function NxMusicHost(){const[on,setOn]=(0,s.useState)(!1),home=(0,s.useRef)(null),box=(0,s.useRef)(null);'
      + '(0,s.useEffect)(()=>{const place=()=>{const slot=window.__nxMusicSlot,b=box.current;if(!b||!home.current)return;'
      + 'if(slot){setOn(!0);if(b.parentNode!==slot)slot.appendChild(b);b.classList.remove("nx-music-away")}'
      + 'else{if(b.parentNode!==home.current)home.current.appendChild(b);b.classList.add("nx-music-away")}};'
      + 'place();window.addEventListener("nx:music-slot",place);return()=>{window.removeEventListener("nx:music-slot",place);const b=box.current;if(b&&home.current&&b.parentNode!==home.current)home.current.appendChild(b)}},[on]);'
      + `return (0,e.jsx)("div",{ref:home,children:(0,e.jsx)("div",{ref:box,className:"nx-music-away",children:on&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(${lazyName},{})})})})}`
      + 'function NxRoot(){');
  }
  shell = patch(shell, "music host at the root", "(0,e.jsx)(NxMusicHost,{})",
    "(0,e.jsx)(Yl,{}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxProfiles,{})})",
    "(0,e.jsx)(Yl,{}),(0,e.jsx)(NxMusicHost,{}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxProfiles,{})})");
}

// Activity log: live progress and receipts (ActivityLog.jsx), for everyone.
shell = patch(shell, "activity log tab", `x==="receipts"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxActivity,{})}),x==="household"&&`,
  `x==="household"&&`, `x==="receipts"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxActivity,{})}),x==="household"&&`);
shell = patch(shell, "activity log menu", `{id:"receipts",icon:xs,label:"Activity log"`,
  `{id:"household",icon:us,label:"Profiles"`, `{id:"receipts",icon:xs,label:"Activity log",color:"#22d3ee",glow:"rgba(34,211,238,0.25)"},{id:"household",icon:us,label:"Profiles"`);
shell = patch(shell, "activity log title", `receipts:"Activity log",`, `ql={ai:"SaveState AI",`, `ql={receipts:"Activity log",ai:"SaveState AI",`);
shell = patch(shell, "activity log is known", `"household","receipts"`, `"household"]`, `"household","receipts"]`);
// Mini Games: agent-builder games for everyone, upload for admins (MiniGames.jsx).
shell = patch(shell, "mini games tab", `x==="minigames"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxMiniGames,{})}),`,
  `x==="receipts"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxActivity,{})}),`,
  `x==="minigames"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxMiniGames,{})}),x==="receipts"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxActivity,{})}),`);
shell = patch(shell, "mini games menu", `{id:"minigames",icon:be,label:"Mini Games"`,
  `{id:"consoles",icon:be,label:"Play Offline",color:"#a855f7",glow:"rgba(168,85,247,0.25)"}`,
  `{id:"consoles",icon:be,label:"Play Offline",color:"#a855f7",glow:"rgba(168,85,247,0.25)"},{id:"minigames",icon:be,label:"Mini Games",color:"#f472b6",glow:"rgba(244,114,182,0.25)"}`);
shell = patch(shell, "mini games title", `minigames:"Mini Games",`, `ql={receipts:"Activity log",`, `ql={minigames:"Mini Games",receipts:"Activity log",`);
shell = patch(shell, "mini games is known", `"household","receipts","minigames"`, `"household","receipts"]`, `"household","receipts","minigames"]`);
// Help & guides: how to set up and use everything (Guides.jsx), for everyone.
shell = patch(shell, "guides tab", `x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),`,
  `x==="minigames"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxMiniGames,{})}),`,
  `x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),x==="minigames"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxMiniGames,{})}),`);
shell = patch(shell, "guides menu", `{id:"help",icon:xs,label:"Help & guides"`,
  `{id:"receipts",icon:xs,label:"Activity log",color:"#22d3ee",glow:"rgba(34,211,238,0.25)"}`,
  `{id:"receipts",icon:xs,label:"Activity log",color:"#22d3ee",glow:"rgba(34,211,238,0.25)"},{id:"help",icon:xs,label:"Help & guides",color:"#a3e635",glow:"rgba(163,230,53,0.25)"}`);
shell = patch(shell, "guides title", `help:"Help & guides",`, `ql={minigames:"Mini Games",`, `ql={help:"Help & guides",minigames:"Mini Games",`);
shell = patch(shell, "guides is known", `"receipts","minigames","help"`, `"household","receipts","minigames"]`, `"household","receipts","minigames","help"]`);
// Add games (admins): ROM files and folders into the library (AddGames.jsx).
shell = patch(shell, "add games tab", `x==="addgames"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxAddGames,{})}),`,
  `x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),`,
  `x==="addgames"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxAddGames,{})}),x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),`);
shell = patch(shell, "add games menu", `{id:"addgames",icon:be,label:"Add games"`,
  `{id:"minigames",icon:be,label:"Mini Games",color:"#f472b6",glow:"rgba(244,114,182,0.25)"}`,
  `{id:"minigames",icon:be,label:"Mini Games",color:"#f472b6",glow:"rgba(244,114,182,0.25)"},{id:"addgames",icon:be,label:"Add games",color:"#34d399",glow:"rgba(52,211,153,0.25)"}`);
shell = patch(shell, "add games is admin-only in the menu", `cloud:"manage_system",addgames:"manage_system"`,
  `cloud:"manage_system"}`, `cloud:"manage_system",addgames:"manage_system"}`);
shell = patch(shell, "add games title", `addgames:"Add games",`, `ql={help:"Help & guides",`, `ql={addgames:"Add games",help:"Help & guides",`);
// Games tab, full list: the game shelf (GameShelf.jsx): systems with counts,
// search, sorting and an A-Z strip, smooth with thousands of games. The
// hub’s system tiles open it on that system.
shell = patch(shell, "game shelf", "render:nxG=>(0,e.jsx)(NxShelf,{",
  "NxWhere,{games:Bn??at,render:nxG=>(0,e.jsx)(Nl,{games:nxG,loading:Pt,isScanning:sa,gpFocusIdx:ft,",
  "NxWhere,{games:at,render:nxG=>(0,e.jsx)(NxShelf,{games:nxG,platform:Bn?.[0]?.platform??null,loading:Pt,isScanning:sa,");
// The library's own bar (GameNav.jsx) has Browse to go back to the home, so
// the small "All my games" link above it goes; the bar needs the way back.
shell = patch(shell, "game shelf home", "NxShelf,{home:()=>{qt(\"hub\"),Wt(null)},",
  "(0,e.jsx)(NxShelf,{games:nxG,", "(0,e.jsx)(NxShelf,{home:()=>{qt(\"hub\"),Wt(null)},games:nxG,");
shell = patch(shell, "game shelf old back link", 'children:[(0,e.jsx)(s.Suspense,{fallback:(0,e.jsx)(Oa,{}),children:(0,e.jsx)(NxWhere,{games:at,render:nxG=>(0,e.jsx)(NxShelf,',
  /\(0,e\.jsxs\)\("button",\{onClick:\(\)=>\{qt\("hub"\),Wt\(null\)\},className:"flex items-center gap-1\.5 text-xs text-white\/40 hover:text-white transition-colors w-fit",children:\[\(0,e\.jsx\)\(un,\{className:"w-3\.5 h-3\.5"\}\)," (?:All my games|Game Hub)"\]\}\),/, "");
// Split-screen & local multiplayer in Game Hub genres:
shell = patch(shell, "split-screen in genre list", 'key:"splitscreen"',
  'Us=[{label:"🥊 Beat-em-up",key:"beat",',
  'Us=[{label:"👥 Play Together",key:"splitscreen",terms:["kart","smash","goldeneye","perfect dark","timesplitters","halo","battlefront","burnout","gran turismo","tekken","street fighter","mortal kombat","contra","metal slug","streets of rage","bomberman","party","fifa","nba","wwe","wwf","worms","double dragon","battletoads","turtles","gauntlet","tony hawk","twisted metal","split screen","splitscreen","multiplayer","f-zero","wipeout","ridge racer","micro machines","quake","unreal","doom","soulcalibur","virtua fighter","bloody roar","marvel vs","capcom vs","king of fighters","power stone","super monkey ball","crash team","ctr","diddy kong"]},{label:"🥊 Beat-em-up",key:"beat",');
shell = patch(shell, "genre click can trigger split-screen where mode", 'onClick:g.key==="splitscreen"?',
  'children:Us.map(g=>{const E=p[g.key]??0;return E===0?null:(0,e.jsxs)("button",{onClick:r,',
  'children:Us.map(g=>{const E=p[g.key]??0;return E===0?null:(0,e.jsxs)("button",{onClick:g.key==="splitscreen"?(ev)=>{try{window.dispatchEvent(new CustomEvent("nexus:where",{detail:"splitscreen"}))}catch{}r(ev)}:r,');
// Connections (admins): Jarvis, the Agent Builder and the NAS, live, with
// the log of what passes between them and SaveState (Connections.jsx).
shell = patch(shell, "connections tab", `x==="connections"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxConnections,{})}),`,
  `x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),`,
  `x==="connections"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxConnections,{})}),x==="help"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGuides,{})}),`);
shell = patch(shell, "connections menu", `{id:"connections",icon:xs,label:"Connections"`,
  `{id:"help",icon:xs,label:"Help & guides",color:"#a3e635",glow:"rgba(163,230,53,0.25)"}`,
  `{id:"help",icon:xs,label:"Help & guides",color:"#a3e635",glow:"rgba(163,230,53,0.25)"},{id:"connections",icon:xs,label:"Connections",color:"#60a5fa",glow:"rgba(96,165,250,0.25)"}`);
shell = patch(shell, "connections is admin-only in the menu", `connections:"manage_system"`,
  `addgames:"manage_system"}`, `addgames:"manage_system",connections:"manage_system"}`);
shell = patch(shell, "connections title", `connections:"Connections",`, `ql={addgames:"Add games",`, `ql={connections:"Connections",addgames:"Add games",`);
shell = patch(shell, "add games is known", `"addgames"`, `"household","receipts","minigames","help"]`, `"household","receipts","minigames","help","addgames"]`);
shell = patch(shell, "connections is known", `"connections"`, `"minigames","help","addgames"]`, `"minigames","help","addgames","connections"]`);
// Installed Library & Storage Manager (LibraryManager.jsx).
shell = patch(shell, "library tab", `x==="library"`,
  `x==="connections"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxConnections,{})}),`,
  `x==="library"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxLibrary,{})}),x==="connections"&&Pe("manage_system")&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxConnections,{})}),`);
shell = patch(shell, "library menu", `{id:"library",icon:be,label:"Storage & Library"`,
  `{id:"connections",icon:xs,label:"Connections",color:"#60a5fa",glow:"rgba(96,165,250,0.25)"}`,
  `{id:"connections",icon:xs,label:"Connections",color:"#60a5fa",glow:"rgba(96,165,250,0.25)"},{id:"library",icon:be,label:"Storage & Library",color:"#38bdf8",glow:"rgba(56,189,248,0.25)"}`);
shell = patch(shell, "library is admin-only in the menu", `library:"manage_system"`,
  `connections:"manage_system"}`, `connections:"manage_system",library:"manage_system"}`);
shell = patch(shell, "library is known", `"library"`, `"addgames","connections"]`, `"addgames","connections","library"]`);
// The sidebar's own arrow keys (up/down = next section) ran on every press,
// even ones the page's navigation had used (boot.js marks those handled): on
// a TV remote each press of Down on Discover switched to the next section, so
// nothing below the first row could be reached (2026-11-02).
shell = patch(shell, "sidebar keys yield", `c=v=>{if(v.defaultPrevented||m(v.target)`, `c=v=>{if(m(v.target))return;`, `c=v=>{if(v.defaultPrevented||m(v.target))return;`);
// The shell's own keyboard-to-controller listener (arrow keys and Enter as
// controller presses) ran the navigation a second time for every press
// boot.js had already handled: on a TV remote each press moved two steps,
// and a film's popup opened straight onto its second row (2026-11-02).
shell = patch(shell, "key presses once", `function Sn(t){if(t.defaultPrevented)return;const a=t.target;`, `function Sn(t){const a=t.target;`, `function Sn(t){if(t.defaultPrevented)return;const a=t.target;`);
// Browser play: on a phone-width window the sidebar's Left/Right switched to
// the next tab instead of moving in the game, and the key-to-controller
// listener only knew the EmulatorJS player (2026-12-13). A game has the keys.
shell = patch(shell, "sidebar keys leave games alone", `c=v=>{if(v.defaultPrevented||m(v.target)||window.__nxGameOpen||document.querySelector("#ejs-game-container,.nxe"))return;`,
  `c=v=>{if(v.defaultPrevented||m(v.target))return;`, `c=v=>{if(v.defaultPrevented||m(v.target)||window.__nxGameOpen||document.querySelector("#ejs-game-container,.nxe"))return;`);
// The account menu (avatar, bottom of the sidebar) took the sidebar's width:
// in the narrow icon sidebar its name, Account Settings, System & Info and
// Sign Out were cut to one or two letters (2026-12-13). Its own width now.
shell = patch(shell, "account menu own width", `"absolute bottom-full left-0 w-56 mb-2 rounded-2xl`,
  `"absolute bottom-full left-0 right-0 mb-2 rounded-2xl`, `"absolute bottom-full left-0 w-56 mb-2 rounded-2xl`);
shell = patch(shell, "controller keys leave games alone", `document.getElementById("ejs-game-container")||window.__nxGameOpen||document.querySelector(".nxe"))return;const r=`,
  `document.getElementById("ejs-game-container"))return;const r=`, `document.getElementById("ejs-game-container")||window.__nxGameOpen||document.querySelector(".nxe"))return;const r=`);

// Tabs the menu offers but deep links (?tab=) and in-app navigation refused.
shell = patch(shell, "known tabs", `"matchmaker","music","multiplayer","remoteplay","ai"`,
  `"cloud","phonebackup","matchmaker"]`, `"cloud","phonebackup","matchmaker","music","multiplayer","remoteplay","ai"]`);
shell = patch(shell, "profiles tab is known", `"remoteplay","ai","household"`, `"remoteplay","ai"]`, `"remoteplay","ai","household"]`);

// Media first: everyone lands on Movies & TV (client mode used to open Games),
// and the menu leads with watching, then listening and reading.

// Someone waiting for the host to approve them was sent back to the join
// screen on every visit, which hid the whole app (their own files, Discover,
// the setup guide, Plans). The Movies tab now says where the request stands.
shell = patch(shell, "no forced waiting screen", `if(!1&&(q==="pending"||q==="denied")){`,
  `if(q==="pending"||q==="denied"){try{localStorage.removeItem("nexus_remote_onboarding_v1")}catch{}`,
  `if(!1&&(q==="pending"||q==="denied")){try{localStorage.removeItem("nexus_remote_onboarding_v1")}catch{}`);

// "Fetching box art for 32 game(s)..." was announced whatever the server
// answered. It now appears only when a fetch really started (admins, and only
// when one is not already running).
shell = patch(shell, "honest box-art notice", "NxArt.started&&ae(`Fetching box art",
  "signal:AbortSignal.timeout(4e3)}).then(()=>{ae(`Fetching box art",
  "signal:AbortSignal.timeout(4e3)}).then(NxArt=>NxArt.json().catch(()=>({}))).then(NxArt=>{NxArt&&NxArt.started&&ae(`Fetching box art");

// "App updated - Reload" greeted every first-time visitor: a service worker
// claiming a page that had none fires the same event as a real update.
shell = patch(shell, "first-visit update notice", "__nxHadSW",
  `navigator.serviceWorker.addEventListener("controllerchange",()=>{if(console.log("[SW] New service worker activated"),`,
  `window.__nxHadSW=!!navigator.serviceWorker.controller,navigator.serviceWorker.addEventListener("controllerchange",()=>{if(!window.__nxHadSW){window.__nxHadSW=!0;return}if(console.log("[SW] New service worker activated"),`);
{
  const mArr = /pn=\[(\{id:"media".*?\})\],fn=\[/.exec(shell);
  if (!mArr) throw new Error('patch "menu order": media menu not found');
  const items = mArr[1].split(/,(?=\{id:")/);
  const idOf = (s) => /^\{id:"([\w-]+)"/.exec(s)?.[1];
  const order = ["media", "phonebackup", "matchmaker", "discover", "music", "codex", "party", "torrent", "gallery", "photos", "myfiles", "files", "cloud", "hosts", "friends", "household", "receipts", "plans"];
  const rank = (s) => { const i = order.indexOf(idOf(s)); return i < 0 ? order.length : i; };
  // Photos and Files are one entry each now (SectionTabs.jsx shows the pages inside).
  const merged = new Set(["gallery", "photos", "files"]);
  const kept = items.filter((s) => !merged.has(idOf(s))).map((s) =>
    idOf(s) === "phonebackup" ? s.replace(/label:"[^"]*"/, 'label:"Photos"') : idOf(s) === "myfiles" ? s.replace(/label:"[^"]*"/, 'label:"Files"') : s);
  const sorted = [...kept].sort((a, b) => rank(a) - rank(b));
  if (sorted.length !== kept.length) throw new Error('patch "menu order": lost an item');
  shell = shell.replace(mArr[0], `pn=[${sorted.join(",")}],fn=[`);
}

// The shell carries the app version in four places (the version shown in
// App Info, the update check, and the build id whose change makes browsers
// clear old caches once). It is stamped from package.json on every build.
{
  const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
  const current = /function \w+\(\)\{return"(\d+\.\d+\.\d+)"\}async function/.exec(shell)?.[1];
  if (!current) throw new Error('patch "app version": anchor not found');
  if (current !== version) shell = shell.split(`"${current}"`).join(`"${version}"`);
}

// Become a Host starts with one button that sets this PC up from inside the
// app (HostSetup.jsx; the launcher runs the installer and reports each step).
// People read the whole page, scrolled for the setup, downloaded a file and
// ran it (2026-11-12). The page's other sections stay below it.
// Members saw an empty page under Connections (it is drawn for admins only):
// the tab is an admin tab now.
shell = patch(shell, "connections admin only", '"access","cloud","connections"])',
  'Da=new Set(["activity","scanner","sync","vaults","forge","storage","hosthealth","settings","logs","users","access","cloud"])',
  'Da=new Set(["activity","scanner","sync","vaults","forge","storage","hosthealth","settings","logs","users","access","cloud","connections"])');
shell = patch(shell, "become a host one button","x===\"become-host\"&&(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxHostSetup,{})})",
  'x==="become-host"&&(0,e.jsx)(il,{}),',
  'x==="become-host"&&(0,e.jsxs)(e.Fragment,{children:[(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxHostSetup,{})}),(0,e.jsx)(il,{})]}),');
// Under the one button, the old page repeated it all in technical terms
// ("Make Me a Host", BYOC, LAN address, a three-tab guide). It folds away
// under "More about hosting" for anyone curious (2026-11-16).
shell = patch(shell, "become a host details", "More about hosting (for the technically curious)",
  'children:(0,e.jsx)(NxHostSetup,{})}),(0,e.jsx)(il,{})]}),',
  'children:(0,e.jsx)(NxHostSetup,{})}),(0,e.jsxs)("details",{style:{margin:"4px 24px 24px"},children:[(0,e.jsx)("summary",{style:{cursor:"pointer",color:"rgb(var(--nx-w))",fontSize:14,padding:"10px 0"},children:"More about hosting (for the technically curious)"}),(0,e.jsx)(il,{})]})]}),');

// Nothing listens on 127.0.0.1:17374 any more (the PowerShell launcher that
// used it is gone; the PC launcher and the app use 17373). Asking it anyway
// logged a refused connection on Remote Play whenever 17373 was slow
// (page audit, 2026-11-11). An address added in settings still counts.
shell = patch(shell, "launcher address list", 'const t=["http://127.0.0.1:17373"];try{const a=(localStorage.getItem(lo)',
  'const t=["http://127.0.0.1:17373","http://127.0.0.1:17374"];try{const a=(localStorage.getItem(lo)',
  'const t=["http://127.0.0.1:17373"];try{const a=(localStorage.getItem(lo)');

// Photos and Files sections (SectionTabs.jsx): the bar above their pages, the
// group lit in the sidebar while on any page of it, and the page titles.
shell = patch(shell, "section tabs component", "NxSection=(0,s.lazy)",
  "NxPhoneBackup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PhoneBackup}))),",
  "NxPhoneBackup=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.PhoneBackup}))),NxSection=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.SectionTabs}))),");

// The menu (2026-12-07): five places for everyone and Admin for the owner.
// sections.js lists the pages inside each; boot.js answers which page a place
// opens for this person. The old lists (pn, fn, Tr, As) stay in the file, unused,
// because earlier patches look for their text.
{
  const ico = (d) => `p=>(0,e.jsx)("svg",{className:p.className,style:p.style,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:2,strokeLinecap:"round",strokeLinejoin:"round","aria-hidden":!0,children:(0,e.jsx)("path",{d:"${d}"})})`;
  const hex = (rgb) => "#" + rgb.split(",").map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const item = (id, label, short, rgb, d) => `{id:"${id}",label:"${label}",short:"${short}",color:"${hex(rgb)}",glow:"rgba(${rgb},0.25)",icon:${ico(d)}}`;
  const nav = [
    item("home", "Home", "Home", "96,165,250", "M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"),
    item("phonebackup", "My Cloud", "Cloud", "192,132,252", "M7 19a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 10.5 4.3 4.3 0 0 1 17.5 19z"),
    item("media", "Media", "Media", "34,211,238", "M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM10 9v6l5-3z"),
    item("library", "Gaming", "Games", "244,114,182", "M7 7h10a5 5 0 0 1 5 5v1a4 4 0 0 1-7 2.6L14.5 15h-5l-.5.6A4 4 0 0 1 2 13v-1a5 5 0 0 1 5-5zM7 10v3M5.500 11.500h3M16 11h.01M18 13h.01"),
    item("account", "My Account", "Account", "52,211,153", "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0"),
    item("admin", "Admin", "Admin", "251,191,36", "M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"),
  ].join(",");
  shell = patch(shell, "nav list", "NxNav=[", "As=[{id:", `NxNav=[${nav}],As=[{id:`);
}
shell = patch(shell, "nav opens a place", "setActiveTab:nxA", "setActiveTab:a,user:n,onOpenDownloadPage:r,onLogout:o,onOpenSearch:i})=>{const[l,d]=",
  "setActiveTab:nxA,user:n,onOpenDownloadPage:r,onLogout:o,onOpenSearch:i})=>{const a=s.useCallback(m=>nxA(window.__nxFirst?.(m)??m),[nxA]);const[l,d]=");
shell = patch(shell, "nav items", "NxNav.filter(m=>", "pn.filter(m=>C(m.id))", 'NxNav.filter(m=>m.id==="admin"?y&&!window.__nxAllow:window.__nxNavOk?.(m.id)??!0)');
shell = patch(shell, "nav no games list", "x=s.useMemo(()=>[],[C])", "x=s.useMemo(()=>fn.filter(m=>C(m.id)),[C])", "x=s.useMemo(()=>[],[C])");
shell = patch(shell, "nav no tools list", "A=s.useMemo(()=>[],[C])", "A=s.useMemo(()=>Tr.filter(m=>C(m.id)),[C])", "A=s.useMemo(()=>[],[C])");
shell = patch(shell, "nav heading hidden", 'style:{display:"none"},onClick:()=>E(m=>({...m,media:!m.media}))', "onClick:()=>E(m=>({...m,media:!m.media}))", 'style:{display:"none"},onClick:()=>E(m=>({...m,media:!m.media}))');
{
  const lit = "c=(window.__nxSec?.(t)??t)===m.id";
  const old = 'c=({gallery:"phonebackup",photos:"phonebackup",files:"myfiles"}[t]??t)===m.id';
  shell = shell.split(old).join(lit).split("c=t===m.id").join(lit);
  if (!shell.includes(lit)) throw new Error('patch "section lit": anchor not found');
}
shell = patch(shell, "nav downloads badge", 'O=m.id==="admin"&&N>0?N:null', 'O=m.id==="torrent"&&N>0?N:null', 'O=m.id==="admin"&&N>0?N:null');
shell = patch(shell, "nav tagline", 'children:"Cloud, media & games"', 'children:"Media & Games"', 'children:"Cloud, media & games"');
shell = patch(shell, "readiness is for the owner", "y&&(0,e.jsx)($r,{})", "(0,e.jsx)($r,{})", "y&&(0,e.jsx)($r,{})");
// Phone bar: the same places, no Search or More (each page has its own).
shell = patch(shell, "phone bar search gone", '!1&&i&&(0,e.jsxs)("button",{"data-gpnav":"1",onClick:i,', 'i&&(0,e.jsxs)("button",{"data-gpnav":"1",onClick:i,', '!1&&i&&(0,e.jsxs)("button",{"data-gpnav":"1",onClick:i,');
shell = patch(shell, "phone bar places", "_.map(m=>{/*bar*/", "As.filter(m=>!window.__nxAllow||window.__nxAllow.has(m.id)).map(m=>{", "_.map(m=>{/*bar*/");
shell = patch(shell, "phone bar labels", 'children:m.short})]},m.id)}),!1&&(0,e.jsxs)("button",{onClick:()=>L(m=>!m)',
  'children:m.label})]},m.id)}),(0,e.jsxs)("button",{onClick:()=>L(m=>!m)', 'children:m.short})]},m.id)}),!1&&(0,e.jsxs)("button",{onClick:()=>L(m=>!m)');
shell = patch(shell, "phone bar label size", 'className:`text-[11px] font-bold leading-none relative z-10 ${c?', 'className:`text-[9px] font-bold leading-none relative z-10 ${c?', 'className:`text-[11px] font-bold leading-none relative z-10 ${c?');
// Arrow keys: from a page inside a place, step to the next place. Enter no
// longer reopens the place (it would leave the page a button was pressed on).
shell = patch(shell, "nav keys places", "ee=_.map(X=>X.id),oe=window.__nxSec", 'ee=[...As.map(X=>X.id),"more"],oe=j.current;', "ee=_.map(X=>X.id),oe=window.__nxSec?.(j.current)??j.current;");
shell = patch(shell, "nav keys current", "const X=ee.includes(oe)?oe:ee[0];", 'const X=ee.includes(oe)?oe:"more";', "const X=ee.includes(oe)?oe:ee[0];");
shell = patch(shell, "nav keys no drawer", 'else return;const Z=ee[R];a(Z);return}',
  'else if(v.key==="ArrowUp"){v.preventDefault(),L(!0);return}else if(v.key==="ArrowDown"){v.preventDefault(),L(!1);return}else if(v.key!=="Enter"&&v.key!=="NumpadEnter"&&v.key!==" ")return;const Z=ee[R];Z==="more"?L(Y=>!Y):(a(Z),L(!1));return}',
  'else return;const Z=ee[R];a(Z);return}');
shell = patch(shell, "nav keys deps", 'window.removeEventListener("keydown",c)},[a,S,_])', 'window.removeEventListener("keydown",c)},[a]);const P=', 'window.removeEventListener("keydown",c)},[a,S,_]);const P=');
shell = patch(shell, "nav keys leave selects", 'F.tagName==="SELECT"||F.tagName==="INPUT"', 'return F?F.tagName==="INPUT"', 'return F?F.tagName==="SELECT"||F.tagName==="INPUT"');
shell = patch(shell, "controller bumpers places", 'Ye=(0,s.useMemo)(()=>["home"', "Ye=(0,s.useMemo)(()=>Bs.filter(u=>Ee||!Da.has(u)),[Ee])",
  'Ye=(0,s.useMemo)(()=>["home","phonebackup","media","library","account",...Je?["admin"]:[]].filter(u=>u==="admin"||(window.__nxNavOk?.(u)??!0)),[Je])');
shell = patch(shell, "controller bumpers step", "const J=Ye.indexOf(window.__nxSec", 'const J=Ye.indexOf(x);if(u==="lb"){S(Ye[Math.max(0,J-1)]??Ye[0]??"media"),Et(0);return}if(u==="rb"){S(Ye[Math.min(Ye.length-1,J+1)]??Ye[Ye.length-1]??"media"),Et(0);return}',
  'const J=Ye.indexOf(window.__nxSec?.(x)??x),nxS=q0=>S(window.__nxFirst?.(q0)??q0);if(u==="lb"){nxS(Ye[Math.max(0,J-1)]??"home"),Et(0);return}if(u==="rb"){nxS(Ye[Math.min(Ye.length-1,J+1)]??"home"),Et(0);return}');

// Pages: Home, My Account, Admin, My videos, and the installed-library
// manager, which shared the id "library" with Games and so was drawn under
// everyone's games.
shell = patch(shell, "new pages known", 'Bs=["home","account","admin","myvideos","storagelib","brain",', 'Bs=["myfiles",', 'Bs=["home","account","admin","myvideos","storagelib","brain","myfiles",');
shell = patch(shell, "new admin pages", 'Da=new Set(["admin","storagelib","addgames","brain",', 'Da=new Set(["activity",', 'Da=new Set(["admin","storagelib","addgames","brain","activity",');
shell = patch(shell, "new titles", 'ql={home:"Home"', 'ql={library:"Storage & Library",', 'ql={home:"Home",account:"My Account",admin:"Admin",myvideos:"My videos",storagelib:"Installed library",');
shell = patch(shell, "land on home", 'Bs.includes(u)?u:"home"}catch{return"home"}', 'Bs.includes(u)?u:"media"}catch{return"media"}', 'Bs.includes(u)?u:"home"}catch{return"home"}');
shell = patch(shell, "members leave admin pages for home", 'Da.has(x)&&S("home")', 'Da.has(x)&&S("media")', 'Da.has(x)&&S("home")');
shell = patch(shell, "new page components", "NxHome=(0,s.lazy)", "NxPhoneBackup=(0,s.lazy)(",
  "NxHome=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Home}))),NxAccount=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Account}))),NxAdminHub=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.AdminHub}))),NxPhoneBackup=(0,s.lazy)(");
shell = patch(shell, "new pages drawn", 'x==="storagelib"&&Pe("manage_system")', 'x==="library"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxLibrary,{})}),',
  'x==="home"&&(0,e.jsx)(NxHome,{}),x==="account"&&(0,e.jsx)(NxAccount,{}),x==="admin"&&Pe("manage_system")&&(0,e.jsx)(NxAdminHub,{}),x==="myvideos"&&(0,e.jsx)(NxPhoneBackup,{key:"v",videosOnly:!0}),x==="storagelib"&&Pe("manage_system")&&(0,e.jsx)(NxLibrary,{}),');
// Gaming > Systems: the Compatibility Centre (Systems.jsx), for everyone.
shell = patch(shell, "systems page known", '"myfiles","systems",', 'Bs=["home","account","admin","myvideos","storagelib","brain","myfiles",', 'Bs=["home","account","admin","myvideos","storagelib","brain","myfiles","systems",');
shell = patch(shell, "systems page title", 'systems:"Systems",', 'ql={home:"Home",', 'ql={home:"Home",systems:"Systems",');
shell = patch(shell, "systems page component", "NxSystems=(0,s.lazy)", "NxHome=(0,s.lazy)(", "NxSystems=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.Systems}))),NxHome=(0,s.lazy)(");
shell = patch(shell, "systems page drawn", 'x==="systems"&&', 'x==="home"&&(0,e.jsx)(NxHome,{}),', 'x==="systems"&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxSystems,{})}),x==="home"&&(0,e.jsx)(NxHome,{}),');
// The bar of a section's pages sits above everything, the access gate included.
{
  const old = '/*NxSectionBar*/["phonebackup","gallery","photos","myfiles","files"].includes(x)&&(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxSection,{tab:x})}),';
  shell = shell.replace(old, "");
  shell = patch(shell, "section bar", "/*NxSectionBar2*/", "(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGate,{tab:x})}),",
    "/*NxSectionBar2*/(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxSection,{tab:x})}),(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxGate,{tab:x})}),");
}
// Connected drives only: the old storage hub below it offered an uploader
// that no longer exists and the host's shared folders.
shell = patch(shell, "connected drives page", 'x==="files"&&(0,e.jsx)(NxMyDrives,{})', 'x==="files"&&(0,e.jsxs)("div",{className:"space-y-8",children:[(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxMyDrives,{})}),(0,e.jsx)(ul,{}),(0,e.jsx)("div",{className:"border-t border-white/[0.06] pt-6",children:(0,e.jsx)(cl,{onNavigate:S})})]})', 'x==="files"&&(0,e.jsx)(NxMyDrives,{})');
shell = patch(shell, "games header without host load", '" games"]})]}),Je&&', /" games"\]\}\),\(0,e\.jsx\)\("span",\{children:"·"\}\),\(0,e\.jsxs\)\("span",\{children:\[bt\.cpu\.load,"% cpu"\]\}\),\(0,e\.jsx\)\("span",\{children:"·"\}\),\(0,e\.jsxs\)\("span",\{children:\[bt\.memory\.usedPercent,"% ram"\]\}\)\]\}\),Je&&/, '" games"]})]}),Je&&');
shell = patch(shell, "games inner tabs hidden", 'style:{display:"none"},className:"flex items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.07] backdrop-blur-sm",children:[(0,e.jsx)("button",{className:"px-4 py-2 rounded-xl bg-white text-black',
  'className:"flex items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.07] backdrop-blur-sm",children:[(0,e.jsx)("button",{className:"px-4 py-2 rounded-xl bg-white text-black',
  'style:{display:"none"},className:"flex items-center gap-1 p-1 rounded-2xl bg-white/[0.04] border border-white/[0.07] backdrop-blur-sm",children:[(0,e.jsx)("button",{className:"px-4 py-2 rounded-xl bg-white text-black');
shell = patch(shell, "scan and library setup are the owner's", 'style:document.documentElement.dataset.nxAdmin?void 0:{display:"none"},className:"flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:l,disabled:d,',
  'className:"flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:l,disabled:d,', 'style:document.documentElement.dataset.nxAdmin?void 0:{display:"none"},className:"flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:l,disabled:d,');
shell = patch(shell, "nav labels left", "hidden md:block relative z-10 text-left text-[13px]", "hidden md:block relative z-10 text-[13px]", "hidden md:block relative z-10 text-left text-[13px]");
// Gaming opens on GamesHome.jsx instead of the old hub's banners (2026-12-09).
shell = patch(shell, "games home component", "NxGamesHome=(0,s.lazy)", "NxAccount=(0,s.lazy)(", "NxGamesHome=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.GamesHome}))),NxLast=p=>(0,e.jsx)(\"div\",{style:{order:9},children:(0,e.jsx)(p.C,p)}),NxAccount=(0,s.lazy)(");
shell = patch(shell, "games home", "(0,e.jsx)(NxGamesHome,{", 'I=x?C[x]??[]:[];return(0,e.jsxs)("div",{className:"space-y-6 max-w-6xl"',
  'I=x?C[x]??[]:[];if(1)return(0,e.jsx)(NxGamesHome,{games:t,loading:a,play:f,all:()=>r(),platform:n,recent:b.recentlyPlayed,fresh:b.tryNew,setUp:N,setUpState:k,setUpText:y,scan:l,scanning:d,kinds:Us.filter(g=>p[g.key]>0).map(g=>({key:g.key,label:g.label,count:p[g.key],open:()=>{if(g.key==="splitscreen")window.dispatchEvent(new CustomEvent("nexus:where",{detail:"splitscreen"}));r()}}))});return(0,e.jsxs)("div",{className:"space-y-6 max-w-6xl"');
shell = patch(shell, "local folder offer last", "(0,e.jsx)(NxLast,{C:Ro,", "(0,e.jsx)(Ro,{onSetup", "(0,e.jsx)(NxLast,{C:Ro,onSetup");
shell = patch(shell, "games header for admins", 'Je&&(0,e.jsxs)("div",{className:"nx-admin-only flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:()=>S("access")', 'Je&&(0,e.jsxs)("div",{className:"flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:()=>S("access")', 'Je&&(0,e.jsxs)("div",{className:"nx-admin-only flex items-center gap-2",children:[(0,e.jsxs)("button",{onClick:()=>S("access")');
shell = patch(shell, "games count gone", 'className:"hidden items-center gap-3 text-[10px] font-mono text-white/30"', 'className:"hidden md:flex items-center gap-3 text-[10px] font-mono text-white/30"', 'className:"hidden items-center gap-3 text-[10px] font-mono text-white/30"');
// The page heading says what the menu and the bar say.
{
  const names = { ...Object.fromEntries(Object.values(SECTIONS).flatMap((s) => s.tabs.map((t) => [t.id, t.label]))), account: "My Account", media: "Media", library: "Gaming" };
  shell = shell.replace(/children:\(\{[^{}]*\}\)\[x\]\?\?ql\[x\]/, "children:ql[x]");
  shell = patch(shell, "page headings", ")[x]??ql[x]", "children:ql[x]??x.charAt(0)", `children:(${JSON.stringify(names)})[x]??ql[x]??x.charAt(0)`);
}
// (The old "Game Hub" back link, renamed "All my games" in r229, is removed above.)
// Theme Studio and the themed background (2026-12-09). The old one was a solid
// colour, a grid, four blurred orbs and a dark vignette over all of it.
shell = patch(shell, "appearance page known", '"brain","appearance",', '"storagelib","brain","myfiles",', '"storagelib","brain","appearance","myfiles",');
shell = patch(shell, "appearance title", 'appearance:"Appearance",', 'ql={home:"Home",', 'ql={home:"Home",appearance:"Appearance",');
shell = patch(shell, "appearance component", "NxTheme=(0,s.lazy)", "NxAccount=(0,s.lazy)(", "NxTheme=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.ThemeStudio}))),NxSide=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.SideStorage}))),NxAccount=(0,s.lazy)(");
shell = patch(shell, "appearance drawn", 'x==="appearance"&&', 'x==="home"&&(0,e.jsx)(NxHome,{}),', 'x==="home"&&(0,e.jsx)(NxHome,{}),x==="appearance"&&(0,e.jsx)(NxTheme,{}),');
// Get the app as a page in My Account (2026-12-12): the old side-menu button went with the new menu.
shell = patch(shell, "getapp page known", '"appearance","getapp",', '"brain","appearance",', '"brain","appearance","getapp",');
shell = patch(shell, "getapp component", "NxGetApp=(0,s.lazy)", "NxAccount=(0,s.lazy)(", "NxGetApp=(0,s.lazy)(()=>NxLoad().then(t=>({default:t.GetApp}))),NxAccount=(0,s.lazy)(");
shell = patch(shell, "getapp drawn", 'x==="getapp"&&', 'x==="appearance"&&(0,e.jsx)(NxTheme,{}),', 'x==="appearance"&&(0,e.jsx)(NxTheme,{}),x==="getapp"&&(0,e.jsx)(NxGetApp,{}),');
shell = patch(shell, "profile not boxed in", 'x==="profile"&&(0,e.jsxs)("div",{className:"w-full mx-auto space-y-6"', 'x==="profile"&&(0,e.jsxs)("div",{className:"w-full max-w-2xl mx-auto space-y-6"', 'x==="profile"&&(0,e.jsxs)("div",{className:"w-full mx-auto space-y-6"');
shell = patch(shell, "themed background", 'className:"nx-bg"', /style:\{background:"#06061A"\},children:\[\(0,e\.jsx\)\("div",\{className:"absolute inset-0 pointer-events-none",style:\{background:"radial-gradient\(ellipse 110%.{0,2200}?rgba\(0,0,0,0\.55\) 100%\)"\}\}\),/,
  'children:[(0,e.jsxs)("div",{className:"nx-bg","aria-hidden":!0,children:[(0,e.jsx)("i",{}),(0,e.jsx)("b",{})]}),');
// The side menu's foot shows how full My Cloud is; Get the App is in My Account.
shell = patch(shell, "side storage", "(0,e.jsx)(NxSide,{})", /\(0,e\.jsxs\)\("button",\{onClick:\(\)=>r\?\.\(\),className:"hidden md:flex items-center gap-2 px-3 py-2 rounded-xl transition-all w-full text-left".{0,900}?ml-auto flex-none"\}\)\]\}\),/,
  "(0,e.jsx)(s.Suspense,{fallback:null,children:(0,e.jsx)(NxSide,{})}),");
shell = patch(shell, "media title", 'media:"Media"', /media:"Movies(?: & TV)?"/, 'media:"Media"');
shell = patch(shell, "cloud title", 'phonebackup:"My Cloud"', /phonebackup:"(?:Photos|Phone Backup)"/, 'phonebackup:"My Cloud"');
shell = patch(shell, "booklet title", 'photos:"Photo albums",', /photos:"(?:Photos|Photo Booklet)",/, 'photos:"Photo albums",');
shell = patch(shell, "drives title", ',files:"Connected drives"', /,files:"(?:Files|My Drives)"/, ',files:"Connected drives"');

if (shell !== before) writeFileSync(path.join(assets, shellFile), shell);

// 3. The music player: stream URLs carry the token, for clients (the desktop
//    and Android apps) where the session cookie does not reach the host.
{
  const file = path.join(assets, find("MusicHub-"));
  let music = readFileSync(file, "utf8");
  const tok = "${(()=>{try{const k=localStorage.getItem(\"nexus_token\");return k?\"&token=\"+encodeURIComponent(k):\"\"}catch{return\"\"}})()}";
  const re = /\/api\/music\/stream\?rel=\$\{encodeURIComponent\((\w+)\.absPath\)\}(?!\$\{\(\(\)=>)/g;
  const next = music.replace(re, (all) => all + tok);
  if (!next.includes("&token=")) throw new Error('patch "music token": stream URL not found');
  if (next !== music) writeFileSync(file, next);
}

// 3b. Storage isn't given to every account (2026-10-28: 50 GB free for the
//     first 100 sign-ups only, else what a plan includes): the Storage page's
//     "Free Plan · 56 GB" badge promised it to everyone.
{
  const file = path.join(assets, find("StorageHub-"));
  const hub = readFileSync(file, "utf8");
  const next = patch(hub, "storage badge", `children:"Free Plan"}`, `children:"Free Plan · 56 GB"}`, `children:"Free Plan"}`);
  if (next !== hub) writeFileSync(file, next);
}

// 3a. Films and covers are signed in the same way: the session cookie covers
//     the browser, the token in the URL covers clients it does not reach.
for (const chunk of ["MediaHub-", "WatchParty-"]) {
  const file = path.join(assets, find(chunk));
  const hub = readFileSync(file, "utf8");
  const tok = "${(()=>{try{const k=localStorage.getItem(\"nexus_token\");return k?\"&token=\"+encodeURIComponent(k):\"\"}catch{return\"\"}})()}";
  // Not the HLS playlist: the player passes that through its own helper, which
  // adds the token, and two tokens in one URL are refused.
  const re = /\/api\/media\/(?:file|stream)\?rel=\$\{encodeURIComponent\([\w.]+\)\}(?!\$\{\(\(\)=>)/g;
  const next = hub.split(`/api/media/hls/playlist.m3u8?rel=\${encodeURIComponent(n.relPath)}${tok}`).join("/api/media/hls/playlist.m3u8?rel=${encodeURIComponent(n.relPath)}")
    .replace(re, (all) => all + tok);
  if (!next.includes("&token=")) throw new Error(`patch "media token": media URLs not found in ${chunk}`);
  if (next !== hub) writeFileSync(file, next);
}

// 3e. Movies & TV > upload: the planned, resumable folder uploader
//     (MediaUpload.jsx) replaces the three upload tiles, which stay in the
//     page but hidden so the chunk's own state code is untouched.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8").replace(anyApp, APP);
  const before = hub;
  const grid = `(0,e.jsxs)("div",{className:"grid md:grid-cols-3 gap-3",children:[(0,e.jsxs)("label",{className:\`rounded-2xl border border-white/15 p-5 bg-black/35`;
  hub = patch(hub, "new uploader", "(0,e.jsx)(nxUp(),{})",
    grid, `(0,e.jsx)(r.Suspense,{fallback:null,children:(0,e.jsx)(nxUp(),{})}),${grid.replace('className:"grid md:grid-cols-3 gap-3",', 'className:"grid md:grid-cols-3 gap-3",style:{display:"none"},')}`);
  const hubExport = /export\{(\w+) as MediaHub\};\s*$/.exec(hub)?.[0] ?? "";
  hub = patch(hub, "uploader loader", "function nxUp(){", hubExport || /export\{\w+ as MediaHub\};\s*$/,
    `var NxUpC;function nxUp(){return NxUpC||(NxUpC=(0,r.lazy)(()=>import(${APP}).then(t=>({default:t.MediaUploader}))))}${hubExport}`);
  hub = patch(hub, "uploader hint", "Episodes are grouped by show and season however the folders are laid out.",
    "For series, upload the entire show folder (for example: Game of Thrones/Season 01/S01E01.mkv). Nexus keeps folder structure and auto-categorizes episodes.",
    "Upload a show's folder or a whole collection. Episodes are grouped by show and season however the folders are laid out.");
  if (hub !== before) writeFileSync(file, hub);
}

// 3f. The game details window was a fixed-height box with a 48px title: on a
//     phone (and any short landscape screen) the Play button and details
//     were cut off with nothing to scroll. Its parts are tagged here and the
//     boot stylesheet turns it into one scrolling column on small screens.
{
  const file = path.join(assets, find("ExpandableDetail-"));
  let d = readFileSync(file, "utf8");
  const before = d;
  const tag = (name, cls, add) => { d = patch(d, name, `"${add} ${cls}`, `"${cls}`, `"${add} ${cls}`); };
  tag("game details on phones", "fixed inset-0 z-50 flex items-center justify-center p-4 md:p-12", "nx-detail-wrap");
  tag("game details box", "w-full max-w-6xl h-full max-h-[85vh] rounded-3xl overflow-hidden relative flex flex-col md:flex-row", "nx-detail");
  tag("game details side", "relative z-10 w-full md:w-[380px] p-8 flex flex-col glass-panel border-y-0 border-l-0 overflow-y-auto", "nx-detail-side");
  tag("game details main", "relative z-10 flex-1 p-8 md:p-12 overflow-hidden flex flex-col", "nx-detail-main");
  tag("game details title", "text-3xl md:text-5xl font-black leading-tight italic", "nx-detail-title");
  // "Open Nexus at http://your-host:3000 ... HTTPS blocks local launcher
  // connections" was shown on phones too, where there is no launcher at all.
  d = d.replace(/if\((\w+)&&!(\w+)\(\)\)\{(\w+)\("missing"\),(\w+)\(!0\),(\w+)\(\{status:"missing-launcher",detail:"Open Nexus at http:\/\/your-host:3000 on your local network — HTTPS blocks local launcher connections\."\}\);return\}/,
    (_, a, b, c, e, f) => `if(${a}&&!${b}()&&!/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent)){${c}("missing"),${e}(!0),${f}({status:"missing-launcher",detail:"To start PC emulators from the website, install the SaveState desktop app (Get the App): browsers can't start programs on this computer."});return}`);
  if (!d.includes("browsers can't start programs on this computer")) throw new Error('patch "launcher notice": anchor not found');
  // The facts come from the LaunchBox Games Database (gamedata.js withFacts).
  d = patch(d, "game details about heading", 'children:"About this game"})', 'children:"Metadata Analysis"})', 'children:"About this game"})');
  d = patch(d, "game details no description", '"No description on file for this game."', '"No description available."', '"No description on file for this game."');
  if (d !== before) writeFileSync(file, d);
}

// 3g. Music: a track that failed (a Drive file still being fetched, a dropped
//     connection) left the player "playing" silence; play() rejections were
//     swallowed. Errors are retried twice from the same point, then the track
//     is skipped with a notice; 15 s of buffering counts as an error.
{
  const file = path.join(assets, find("MusicHub-"));
  let mh = readFileSync(file, "utf8");
  const before = mh;
  mh = patch(mh, "music keeps playing", "__nxBase",
    'o.current.addEventListener("ended",()=>Ne.current()))',
    'o.current.addEventListener("ended",()=>Ne.current()),'
    + 'o.current.addEventListener("error",()=>{const a=o.current;if(!a||!a.__nxBase)return;a.__nxTries=(a.__nxTries||0)+1;const at=a.currentTime||0;'
    + 'if(a.__nxTries<=2){setTimeout(()=>{a.src=a.__nxBase+"&r="+Date.now();a.addEventListener("loadedmetadata",()=>{if(at>1)a.currentTime=at},{once:!0});a.play().catch(()=>{})},1500*a.__nxTries)}'
    + 'else{try{window.__nxNotice&&window.__nxNotice("music-skip","That track wouldn\'t play, so it was skipped.")}catch{}a.__nxBase="";Ne.current()}}),'
    + 'o.current.addEventListener("waiting",()=>{const a=o.current;clearTimeout(a.__nxStall);a.__nxStall=setTimeout(()=>{if(a&&!a.paused&&a.readyState<3)a.dispatchEvent(new Event("error"))},15e3)}),'
    + 'o.current.addEventListener("playing",()=>{clearTimeout(o.current.__nxStall);o.current.__nxTries=0}))');
  mh = patch(mh, "music remembers its source", "o.current.__nxBase=o.current.src",
    ',o.current.play().catch(()=>{}),N(!0),Be(t,!0),zt())',
    ',o.current.__nxBase=o.current.src,o.current.__nxTries=0,o.current.play().catch(r=>{r&&r.name==="NotAllowedError"&&N(!1)}),N(!0),Be(t,!0),zt())');
  mh = patch(mh, "music bar tag", '"nx-music-bar fixed bottom-0 left-0 right-0',
    '"fixed bottom-0 left-0 right-0 bg-[#0a0a14]/95 border-t border-white/10 backdrop-blur-2xl z-50',
    '"nx-music-bar fixed bottom-0 left-0 right-0 bg-[#0a0a14]/95 border-t border-white/10 backdrop-blur-2xl z-50');
  mh = patch(mh, "music admin purge", '"nx-admin-only flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-amber-500/40',
    '"flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-amber-500/40',
    '"nx-admin-only flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-amber-500/40');
  mh = patch(mh, "music admin scan", '"nx-admin-only flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-cyan-500/40',
    '"flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-cyan-500/40',
    '"nx-admin-only flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/15 text-white/60 hover:border-cyan-500/40');
  if (mh !== before) writeFileSync(file, mh);
}

// 3h. Video: a fatal network error made hls.js call startLoad() again at once,
//     for ever (the "load loop"), and media errors looped the same way. They
//     are now retried a few times with growing gaps, then the player falls back
//     to its direct stream. Auto quality hopped between 1080p, 720p and 480p,
//     and every hop starts a new transcode on the host (a stutter); it now
//     picks one level for the screen and only steps down after two stalls.
{
  const file = path.join(assets, find("MediaHub-"));
  let mh = readFileSync(file, "utf8");
  const before = mh;
  mh = patch(mh, "video retries with a limit", "a.__nxFixed=!0", "a.on(z.Events.ERROR,(y,I)=>{if(I?.fatal){if(I.type===z.ErrorTypes.NETWORK_ERROR){a.startLoad();return}if(I.type===z.ErrorTypes.MEDIA_ERROR){a.recoverMediaError();return}Re(Math.max(0,Math.floor(t.currentTime||0))),ut(!0)}})", "a.on(z.Events.ERROR,(y,I)=>{const R=a.__nx||(a.__nx={net:0,med:0,medAt:0,stalls:[]});if(!I?.fatal){if(I?.details===z.ErrorDetails.BUFFER_STALLED_ERROR&&a.__nxFixed&&a.currentLevel>0){const now=Date.now();R.stalls=R.stalls.filter(x=>now-x<6e4).concat(now);if(R.stalls.length>=2){R.stalls=[];a.nextLevel=a.currentLevel-1}}return}if(I.type===z.ErrorTypes.NETWORK_ERROR&&R.net<5){R.net++;setTimeout(()=>{try{a.startLoad()}catch{}},Math.min(15e3,1e3*2**(R.net-1)));return}if(I.type===z.ErrorTypes.MEDIA_ERROR&&R.med<3){const now=Date.now();R.med++;if(now-R.medAt<3e3)try{a.swapAudioCodec()}catch{}R.medAt=now;a.recoverMediaError();return}Re(Math.max(0,Math.floor(t.currentTime||0))),ut(!0)}),a.on(z.Events.FRAG_LOADED,()=>{a.__nx&&(a.__nx.net=0)}),a.on(z.Events.MANIFEST_PARSED,()=>{try{if(a.levels.length<2)return;const want=innerWidth<900?720:Math.min(1080,Math.max(720,(window.screen?.height||1080)*(window.devicePixelRatio||1)));let idx=0;a.levels.forEach((l,i)=>{if((l.height||0)<=want&&(l.height||0)>=(a.levels[idx].height||0))idx=i});a.startLevel=idx;a.currentLevel=idx;a.__nxFixed=!0}catch{}})");
  if (mh !== before) writeFileSync(file, mh);
}

// 3h2. Movies & TV for people who aren't technical (2026-11-16): the header
//      said "Nexus Stream Deck" and "auto-group episodes ... on clients", a
//      "Total" box counted photos too, a "Root" box showed a folder path (or
//      "-"), and the featured film or show was its file name ("the simpsons
//      s38e07 1080p web h264 cakes[EZTVx to]"). Now: plain words, the boxes
//      that mean something, and "The Simpsons · S38 E07" / "Michael (2026)".
{
  const file = path.join(assets, find("MediaHub-"));
  let mh = readFileSync(file, "utf8");
  const before = mh;
  mh = patch(mh, "movies header words", 'children:"Your library"',
    'children:"Nexus Stream Deck"', 'children:"Your library"');
  mh = patch(mh, "movies header subtitle", 'children:"Films and shows from your host. Pick up where you left off on any screen."',
    'children:"Upload complete folders, auto-group episodes, and watch instantly on clients."',
    'children:"Films and shows from your host. Pick up where you left off on any screen."');
  mh = patch(mh, "movies no total box", '[{label:"Videos",value:o?.videos??0},',
    '[{label:"Total",value:o?.total??0},{label:"Videos",value:o?.videos??0},', '[{label:"Videos",value:o?.videos??0},');
  mh = patch(mh, "movies root box for admins", '{className:"hidden md:block rounded-xl p-3 nx-admin-only",',
    '{className:"hidden md:block rounded-xl p-3",style:{background:"rgba(34,211,238,0.06)",border:"1px solid rgba(34,211,238,0.14)"},children:[(0,e.jsx)("p",{className:"text-[10px] text-cyan-300/70",children:"Root"',
    '{className:"hidden md:block rounded-xl p-3 nx-admin-only",style:{background:"rgba(34,211,238,0.06)",border:"1px solid rgba(34,211,238,0.14)"},children:[(0,e.jsx)("p",{className:"text-[10px] text-cyan-300/70",children:"Root"');
  mh = patch(mh, "featured title", 'children:nxNice(oe,je)}', 'children:je(oe.name)}', 'children:nxNice(oe,je)}');
  if (!mh.includes("function nxNice(")) {
    mh = "function nxNice(o,f){try{const n=String(o&&o.name||\"\").replace(/\\.[^.]+$/,\"\");if(o&&o.category===\"series\"&&o.seriesTitle){const t=String(o.seriesTitle).replace(/\\b[a-z]/g,c=>c.toUpperCase());return o.season!=null&&o.episode!=null?t+\" \\u00b7 S\"+String(o.season).padStart(2,\"0\")+\" E\"+String(o.episode).padStart(2,\"0\"):t}const m=/^(.*?)[\\s._([]+((?:19|20)\\d\\d)(?=[\\s._)\\]]|$)/.exec(n.replace(/^\\s*\\[[^\\]]*\\]\\s*[-\\u2013]?\\s*/,\"\"));if(m&&m[1].replace(/[._]+/g,\" \").trim().length>1)return m[1].replace(/[._]+/g,\" \").trim()+\" (\"+m[2]+\")\";return f?f(o.name):n}catch{return f?f(o&&o.name):o&&o.name}}\n" + mh;
  }
  if (mh !== before) writeFileSync(file, mh);
}

// 3h3. Hosts: "Manage Access & Invite Links" showed to people who can't
//      manage anything (a new account waiting for approval): admins only.
{
  const file = path.join(assets, find("HostDirectory-"));
  let hd = readFileSync(file, "utf8");
  const before = hd;
  hd = patch(hd, "manage access for admins", 'hover:bg-nexus-accent/15 transition-colors nx-admin-only",children:[(0,e.jsx)(B,{className:"w-4 h-4"})," Manage Access & Invite Links',
    'hover:bg-nexus-accent/15 transition-colors",children:[(0,e.jsx)(B,{className:"w-4 h-4"})," Manage Access & Invite Links',
    'hover:bg-nexus-accent/15 transition-colors nx-admin-only",children:[(0,e.jsx)(B,{className:"w-4 h-4"})," Manage Access & Invite Links');
  if (hd !== before) writeFileSync(file, hd);
}

// 3i. eBooks: the shelf stayed on a spinner until a cover lookup finished
//     (about 7 s), though the books had arrived in one; the lookup also ran
//     again on every focus and every 5 minutes. Books show at once and covers
//     are looked up once per visit. Cards are tagged for the book look in
//     the boot stylesheet (spine, page edges, lift on hover).
{
  const file = path.join(assets, find("CodexLibrary-"));
  let cx = readFileSync(file, "utf8");
  const before = cx;
  cx = patch(cx, "books show at once", "window.__nxCodexEnriched",
    "if(i(J(t)),t.some(c=>!c.coverUrl)&&",
    "if(i(J(t)),r(!1),!window.__nxCodexEnriched&&(window.__nxCodexEnriched=1)&&t.some(c=>!c.coverUrl)&&");
  cx = patch(cx, "book card look", '"nx-book relative overflow-hidden rounded-xl shadow-2xl aspect-[2/3]"',
    '"relative overflow-hidden rounded-xl shadow-2xl aspect-[2/3]"',
    '"nx-book relative overflow-hidden rounded-xl shadow-2xl aspect-[2/3]"');
  if (cx !== before) writeFileSync(file, cx);
}

// 3k. Profile (2026-12-12): a fixed 896 px column with acres of empty space on
//     a wide screen, and "Edit Profile" broke over two lines. Full width up to
//     the same 1152 px as other pages; buttons keep their label on one line.
{
  const file = path.join(assets, find("ProfileManager-"));
  let pm = readFileSync(file, "utf8");
  const before = pm;
  pm = patch(pm, "profile width", '"w-full max-w-6xl mx-auto space-y-6', '"max-w-4xl mx-auto space-y-6', '"w-full max-w-6xl mx-auto space-y-6');
  pm = pm.split("flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4").join("flex-1 sm:flex-initial flex items-center justify-center gap-2 whitespace-nowrap px-4")
    .split("whitespace-nowrap whitespace-nowrap").join("whitespace-nowrap");
  // Overview / Game saves / Devices / History ran off a phone's edge: wrap.
  pm = patch(pm, "profile tabs wrap", '"nx-pm-tabs flex gap-2',
    '"flex gap-2 border-b border-white/10 pb-3 overflow-x-auto scrollbar-none"', '"nx-pm-tabs flex gap-2 border-b border-white/10 pb-3 overflow-x-auto scrollbar-none"');
  if (pm !== before) writeFileSync(file, pm);
}

// 3j. Big Picture (Console Vault): opened filtered to the first console
//     alphabetically (3DS, 2 games), showed template text ("an iconic
//     Nintendo experience...") as every game's description, had only a faint
//     blur behind the hero, and let the page underneath show through at the
//     bottom. It opens on all games, shows the real description (or none),
//     the game's art as the backdrop with a large cover, above everything.
{
  const file = path.join(assets, find("ConsoleHub-"));
  let ch = readFileSync(file, "utf8");
  const before = ch;
  ch = patch(ch, "big picture starts on all", "/*nx-all*/", "c[0]&&j(c[0]),", "/*nx-all*/");
  ch = patch(ch, "big picture starts on all (2)", "/*nx-all2*/", "b[0]&&j(b[0]),", "/*nx-all2*/");
  ch = patch(ch, "big picture real description", 'const q=i?(i.metadata?.description||i.description||""):""',
    'const q=i?vt(i):""', 'const q=i?(i.metadata?.description||i.description||""):""');
  ch = patch(ch, "big picture hides empty description", 'children:i.title}),q&&(0,e.jsx)("p",{className:"text-xs md:text-sm text-white/60 line-clamp-3',
    'children:i.title}),(0,e.jsx)("p",{className:"text-xs md:text-sm text-white/60 line-clamp-3',
    'children:i.title}),q&&(0,e.jsx)("p",{className:"text-xs md:text-sm text-white/60 line-clamp-3');
  ch = patch(ch, "big picture above the page", '"nx-bp fixed inset-0 z-50 flex flex-col bg-[#05050a]',
    '"fixed inset-0 z-50 flex flex-col bg-[#05050a]', '"nx-bp fixed inset-0 z-50 flex flex-col bg-[#05050a]');
  ch = patch(ch, "big picture art", '"nx-bp-cover"',
    'className:"absolute inset-0 w-full h-full object-cover pointer-events-none filter blur-3xl scale-125"},i.id):null}),',
    'className:"absolute inset-0 w-full h-full object-cover pointer-events-none filter blur-3xl scale-125"},i.id):null}),i?.boxArt?(0,e.jsx)("img",{src:i.boxArt,alt:"",className:"nx-bp-cover"},i.id+"-cover"):null,');
  ch = patch(ch, "big picture stronger backdrop", "/*nx-bp-bg*/animate:{opacity:.45}", "animate:{opacity:.22}", "/*nx-bp-bg*/animate:{opacity:.45}");
  // The first game was only picked when the console filter changed, which
  // forcing the first console used to do; now it follows the list itself.
  ch = patch(ch, "big picture picks the first game", "||m(C[0])},[F,z,C])", "||m(C[0])},[F,z])", "||m(C[0])},[F,z,C])");
  // Big Picture treated every browser that wasn't the Android app as the
  // host, so a member's Play started the emulator on the host's PC
  // (2026-10-15). It now uses the app's own client test: any browser not on
  // the host's own address is a client and plays on its own device.
  ch = patch(ch, "big picture knows clients", "O as nxClientMode,",
    "j as pt,", "j as pt,O as nxClientMode,");
  ch = patch(ch, "big picture plays on the client", "R=(0,s.useMemo)(()=>!(pt()||nxClientMode()),[])",
    'R=(0,s.useMemo)(()=>!(pt()||(typeof localStorage<"u"?localStorage.getItem("nexus_setup_role"):null)==="client"),[])',
    "R=(0,s.useMemo)(()=>!(pt()||nxClientMode()),[])");
  // ?tab=consoles&bp=1 opens straight into Big Picture: the Sunshine entry
  // (Moonlight on a phone) and TV shortcuts land on the couch view.
  ch = patch(ch, "big picture from a link", '[F,j]=(0,s.useState)(()=>{try{return new URLSearchParams(location.search).get("bp")==="1"}catch{return!1}})',
    "[F,j]=(0,s.useState)(!1)", '[F,j]=(0,s.useState)(()=>{try{return new URLSearchParams(location.search).get("bp")==="1"}catch{return!1}})');
  // A member pressing Play on a PS2 or GameCube game without the desktop
  // launcher had the whole disc image downloaded into the browser, which
  // then can't run it. Say what to do instead, before downloading anything.
  const touch = find("touchLayouts-");
  ch = patch(ch, "big picture knows browser systems", "nxCanBrowser}from",
    'import{t as bt}from"./EmulatorPlayer-', `import{s as nxCanBrowser}from"./${touch}";import{t as bt}from"./EmulatorPlayer-`);
  ch = patch(ch, "big picture heavy games need the app", "!nxCanBrowser(d.platform)",
    "onLaunch:async t=>{const d=l.find(n=>n.id===t);d&&(R?",
    "onLaunch:async t=>{const d=l.find(n=>n.id===t);if(d&&!R&&!re.has(d.id)&&!nxCanBrowser(d.platform)&&!await _())throw new Error(`${String(d.platform).toUpperCase()} can't run in a browser. On a PC, install the SaveState desktop app once (Get the App); on a phone, open the game in Games and choose Stream from the host PC.`);d&&(R?");
  // A plan without "every console" plays the retro systems; for a PS2 game
  // it said nothing until the download was refused. Now it says so first.
  ch = patch(ch, "big picture checks the plan", "nexus:plan-needed",
    "onLaunch:async t=>{const d=l.find(n=>n.id===t);if(d&&!R&&",
    'onLaunch:async t=>{const d=l.find(n=>n.id===t);if(d&&!R&&!nxCanBrowser(d.platform)&&window.__nxPlanFeatures?.["games.full"]===!1){window.dispatchEvent(new CustomEvent("nexus:plan-needed",{detail:{message:`${String(d.platform).toUpperCase()} games play through the SaveState desktop app, which is part of a paid plan. Your plan plays the retro systems (NES, SNES, Game Boy, Mega Drive, PlayStation 1 and more) right in the browser.`}}));return}if(d&&!R&&');
  // Big Picture knew each game only by id, so a downloaded ROM was saved as
  // roms/<platform>/<id> (no name, no extension) and handed to the player
  // without one. Arcade emulators find the game by its file name (mslugx.zip)
  // and answered "Romset is unknown"; RetroArch can't pick a core without the
  // extension. The library's real file name now travels with each game.
  ch = patch(ch, "big picture keeps file names", "coverUrl:u.box_art??u.boxArt??null,fileName:",
    "coverUrl:u.box_art??u.boxArt??null}",
    'coverUrl:u.box_art??u.boxArt??null,fileName:String(u.relativePath??u.relative_path??"").split(String.fromCharCode(92)).join("/").split("/").pop()}');
  ch = patch(ch, "big picture caches under the file name", "relativePath:`roms/${t.platform}/${t.fileName||t.id}`",
    "relativePath:`roms/${t.platform}/${t.id}`", "relativePath:`roms/${t.platform}/${t.fileName||t.id}`");
  ch = patch(ch, "big picture launches the named file", "relativePath:`roms/${a.platform}/${a.fileName||a.id}`,fileName:a.fileName",
    "relativePath:`roms/${a.platform}/${a.id}`", "relativePath:`roms/${a.platform}/${a.fileName||a.id}`,fileName:a.fileName");
  // Play / Get on a Play Offline card always saved the game in the browser
  // first when the browser could store files, even with SaveState for Windows
  // running: a 4 GB PS2 disc went into the browser (which can't run it) and
  // nothing started. Consoles a browser can't run now go to the launcher;
  // without it the card says what to install instead of downloading.
  ch = patch(ch, "play offline: heavy games go to the launcher", "nxHeavyNeedsApp",
    "b=(0,s.useCallback)(async(t,d=!1)=>{if(X.current.has(t.id))return;",
    'b=(0,s.useCallback)(async(t,d=!1)=>{if(X.current.has(t.id))return;if(!nxCanBrowser(t.platform)&&!await _()){const nxHeavyNeedsApp=`${String(t.platform).toUpperCase()} games play through SaveState. Open Games > Set up games to install it (a one-time step), then press Play again.`;f(M=>new Map(M).set(t.id,{phase:"error",progress:0,received:0,total:0,speed:0,error:nxHeavyNeedsApp}));o?.(`Couldn\'t play ${t.title}: ${nxHeavyNeedsApp}`,"error",void 0,1e4);return}');
  ch = patch(ch, "play offline: browser storage only for browser games", "if(y.isSupported&&nxCanBrowser(t.platform)){try{const M=x(t),k=await y.downloadRomToDevice(",
    "if(y.isSupported){try{const M=x(t),k=await y.downloadRomToDevice(", "if(y.isSupported&&nxCanBrowser(t.platform)){try{const M=x(t),k=await y.downloadRomToDevice(");
  // The launcher getting the game ready (copying it to this PC) is the first
  // step the play panel shows, with its progress; a failure there shows too.
  ch = patch(ch, "play offline: getting ready shows in the play panel", 'phase:"preparing",game:ne(t)',
    "if(await _()){let M=0,k=Date.now();",
    'if(await _()){d&&window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"preparing",game:ne(t),retry:()=>b(t,d)}}));let M=0,k=Date.now();');
  ch = patch(ch, "play offline: a failed copy shows in the play panel", 'phase:"failed",game:ne(t),error:v.message',
    'catch(v){f(A=>new Map(A).set(t.id,{phase:"error",progress:0,received:0,total:0,speed:0,error:v.message??"Download failed"}))}finally{clearInterval(S),X.current.delete(t.id)}',
    'catch(v){d&&window.dispatchEvent(new CustomEvent("nexus:play",{detail:{phase:"failed",game:ne(t),error:v.message??"The game couldn\\u2019t be copied to this PC.",retry:()=>b(t,d)}}));f(A=>new Map(A).set(t.id,{phase:"error",progress:0,received:0,total:0,speed:0,error:v.message??"Download failed"}))}finally{clearInterval(S),X.current.delete(t.id)}');
  ch = patch(ch, "play offline: play heavy games through the launcher", "if(y.isSupported&&nxCanBrowser(t.platform)){",
    "c=(0,s.useCallback)(async t=>{if(y.isSupported){", "c=(0,s.useCallback)(async t=>{if(y.isSupported&&nxCanBrowser(t.platform)){");
  // A game card's error overlay: "Retry" wrapped to "Ret / ry" on a wide
  // screen, and "Manual Setup" opened the old folder form. It now opens Set
  // up games, which installs what's missing.
  ch = patch(ch, "game card retry stays on one line", 'whitespace-nowrap text-[9px] px-2 py-1 rounded-lg bg-red-500/20',
    'className:"text-[9px] px-2 py-1 rounded-lg bg-red-500/20', 'className:"whitespace-nowrap text-[9px] px-2 py-1 rounded-lg bg-red-500/20');
  ch = patch(ch, "game card error opens set up games", 'children:"Set up games"})]})]}),w==="error"',
    'i&&(0,e.jsx)("button",{onClick:g=>{g.stopPropagation(),i()},className:"text-[9px] px-2 py-1 rounded-lg bg-white/10 border border-white/20 text-white/70 hover:bg-white/20 transition-colors",children:"Manual Setup"})]})]}),w==="idle"',
    '(0,e.jsx)("button",{onClick:g=>{g.stopPropagation(),window.dispatchEvent(new CustomEvent("nexus:game-setup"))},className:"whitespace-nowrap text-[9px] px-2 py-1 rounded-lg bg-white/10 border border-white/20 text-white/70 hover:bg-white/20 transition-colors",children:"Set up games"})]})]}),w==="error"&&!1&&(0,e.jsx)("i",{}),w==="idle"');
  if (ch !== before) writeFileSync(file, ch);
}

// Controllers page heading still carried the old name ("Nexus App").
{
  const file = path.join(assets, find("ControllerSettings-"));
  const text = readFileSync(file, "utf8");
  const out = patch(text, "controllers page says SaveState", 'children:"Controller layout in SaveState"',
    'children:"Controller Layout — Nexus App"', 'children:"Controller layout in SaveState"');
  if (out !== text) writeFileSync(file, out);
}

// 3k. Game details on a member's PC. In a browser on https the panel declared
//     "desktop app missing" without asking the launcher (Chrome and Edge can
//     reach 127.0.0.1 from https), so the one-click launcher never counted.
//     Without it, "Play on this PC" was still marked Recommended for a GBA
//     game that plays right here, the working option sat second, and members
//     were shown the host's emulator-core status with an "Install Core & Play"
//     button for the host. Now the launcher is asked; when it isn't there,
//     "Play in this browser" comes first and is recommended for systems a
//     browser can run; host-only core controls are hidden from members; and
//     the cover shrinks on short screens so the choices are on screen.
{
  const file = path.join(assets, find("ExpandableDetail-"));
  let gd = readFileSync(file, "utf8");
  const before = gd;
  const BROWSER_FIRST = "!f&&y&&ue&&be(t.platform)";
  // The details' other Play path (from a card) said "can't run in a browser —
  // launching on your host PC instead" for a PSP game on an Android phone.
  gd = patch(gd, "game details play path hands phone games to the emulator app", "await Se();return}if(window.nxRuns?.phoneHere?.(t.platform)",
    "if(y){if(p(!1),be(t.platform)){await Se();return}c({text:",
    "if(y){if(p(!1),be(t.platform)){await Se();return}if(window.nxRuns?.phoneHere?.(t.platform)&&window.nxPhonePlay){window.nxPhonePlay(t);return}c({text:");
  gd = patch(gd, "game details asks the launcher", "if(!1&&bs&&!Rt()",
    "if(bs&&!Rt()", "if(!1&&bs&&!Rt()");
  gd = patch(gd, "game details explains a missing launcher", "Ready to play in this browser.",
    'detail:"Client launcher not running on this machine."',
    'detail:be(t.platform)?"Ready to play in this browser. For full speed and offline play, install the SaveState desktop app once (Get the App).":"Full-speed play on this PC needs the SaveState desktop app (Get the App, a one-time install). Until then, stream it from the host."');
  // On a phone that note talked about "this PC" and the desktop app.
  gd = patch(gd, "game details note on phones", "Plays right here on this phone",
    'detail:be(t.platform)?"Ready to play in this browser.',
    'detail:f?(be(t.platform)?"Plays right here on this phone, with touch controls.":`${(t.platform??"This system").toUpperCase()} is too heavy for a phone: choose Stream from the host PC and play it in Moonlight.`):be(t.platform)?"Ready to play in this browser.');
  gd = patch(gd, "game details hides host core status", '!f&&!y&&K&&K!=="unknown"&&', '!f&&K&&K!=="unknown"&&', '!f&&!y&&K&&K!=="unknown"&&');
  gd = patch(gd, "game details hides host core install", '!f&&!y&&K==="missing"&&!P&&', '!f&&K==="missing"&&!P&&', '!f&&!y&&K==="missing"&&!P&&');
  gd = patch(gd, "game details play options order", '"nx-playopts rounded-2xl',
    '"rounded-2xl border border-white/10 bg-white/[0.03] p-3 space-y-2",children:[(0,e.jsx)("p",{className:"text-[10px] font-black uppercase tracking-widest text-nexus-muted px-0.5",children:"How do you want to play?"})',
    '"nx-playopts rounded-2xl border border-white/10 bg-white/[0.03] p-3 space-y-2",children:[(0,e.jsx)("p",{className:"text-[10px] font-black uppercase tracking-widest text-nexus-muted px-0.5",children:"How do you want to play?"})');
  // Members whose plan plays only the retro systems hear it before choosing.
  gd = patch(gd, "game details plan note", "nx-plan-note",
    'children:"How do you want to play?"})',
    'children:"How do you want to play?"}),window.__nxPlanFeatures?.["games.full"]===!1&&!be(t.platform)&&(0,e.jsx)("p",{className:"nx-plan-note text-[11.5px] leading-snug text-amber-200/90 px-0.5",children:`${(t.platform??"This system").toUpperCase()} games are part of a paid plan (see Plans & Pricing). Your plan plays the retro systems right in the browser.`})');
  gd = patch(gd, "game details recommends what works (PC)", `&&!(${BROWSER_FIRST})&&(0,e.jsx)("span",{className:"text-[8.5px]`,
    '!(f&&!be(t.platform))&&(0,e.jsx)("span",{className:"text-[8.5px]',
    `!(f&&!be(t.platform))&&!(${BROWSER_FIRST})&&(0,e.jsx)("span",{className:"text-[8.5px]`);
  gd = patch(gd, "game details recommends what works (browser)", "nx-first ",
    'className:"w-full text-left px-3 py-2.5 rounded-xl border border-blue-500/25',
    `className:(${BROWSER_FIRST}?"nx-first ":"")+"w-full text-left px-3 py-2.5 rounded-xl border border-blue-500/25`);
  gd = patch(gd, "game details browser badge", '"Play in this browser",',
    '(0,e.jsx)("span",{className:"block text-[12px] font-bold text-blue-200",children:"Play in this browser"})',
    `(0,e.jsxs)("span",{className:"block text-[12px] font-bold text-blue-200",children:["Play in this browser",${BROWSER_FIRST}&&(0,e.jsx)("span",{className:"ml-2 text-[8.5px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded bg-blue-400/25 text-blue-100",children:"Recommended"})]})`);
  gd = patch(gd, "game details cover fits", '"nx-detail-cover w-full aspect-[3/4]',
    '"w-full aspect-[3/4] object-cover rounded-2xl shadow-2xl mb-8 border border-white/10"',
    '"nx-detail-cover w-full aspect-[3/4] object-cover rounded-2xl shadow-2xl mb-8 border border-white/10"');
  // "Stream from the host PC" starts the game on the host; the picture and the
  // controls travel through Sunshine and the Moonlight app (the site's own
  // JPEG feed is too slow for games). It said "streams the picture here" and
  // then "enjoy!", leaving someone on a phone elsewhere looking at nothing.
  gd = patch(gd, "stream option names Moonlight", "you see and play it in the free Moonlight app",
    '"Runs on the host and streams the picture here. Needs a steady connection."',
    '"Runs on the host PC; you see and play it in the free Moonlight app (Help & guides). Needs a steady connection."');
  gd = patch(gd, "stream option on phones names Moonlight", "the host runs it and the Moonlight app shows it here",
    '`The only way to play ${(t.platform??"this system").toUpperCase()} on a phone — the host runs the real emulator.`',
    '`The way to play ${(t.platform??"this system").toUpperCase()} on a phone: the host runs it and the Moonlight app shows it here.`');
  gd = patch(gd, "stream start tells where to look", "open Moonlight on this device",
    "c({text:`${l} is running — enjoy!`,success:!0})",
    "c({text:y?`${l} is running on the host PC — open Moonlight on this device and choose SaveState or Desktop to play it.`:`${l} is running — enjoy!`,success:!0})");
  // On a PC, "stream from the host" read "the only way to play PSP on a phone".
  gd = patch(gd, "game details stream wording on a PC", 'children:be(t.platform)||!f?"Runs on the host',
    'children:be(t.platform)?"Runs on the host', 'children:be(t.platform)||!f?"Runs on the host');
  // 3m. PSP, PS2, GameCube, Wii, 3DS, Dreamcast and Saturn have emulator
  //     apps for Android: on an Android phone "Play on this phone" downloads
  //     the game and opens it in that app (PhonePlay.jsx), where it said
  //     "far too heavy, stream it". iPhones still stream them.
  const PH = "window.nxRuns?.phoneHere?.(t.platform)";
  // A phone never has the PC launcher: asking 127.0.0.1 and localhost for it
  // cost two failed requests (and CORS errors) every time a game opened.
  gd = patch(gd, "game details skip the launcher on phones", "async function et(t,k){if(f)return null;",
    "async function et(t,k){for(const w of at())", "async function et(t,k){if(f)return null;for(const w of at())");
  gd = patch(gd, "phone play hands heavy games to an emulator app", "?window.nxPhonePlay?.(t):",
    "onClick:()=>{n(null),f?Se():y?Je():Re()}",
    `onClick:()=>{n(null),f&&!be(t.platform)&&${PH}?window.nxPhonePlay?.(t):f?Se():y?Je():Re()}`);
  gd = patch(gd, "phone play enabled with an emulator app", "f&&!be(t.platform)&&!window.nxRuns",
    "disabled:v||f&&de||f&&!be(t.platform),",
    `disabled:v||f&&de||f&&!be(t.platform)&&!${PH},`);
  gd = patch(gd, "phone play recommended with an emulator app", "!(f&&!be(t.platform)&&!window.nxRuns",
    "!(f&&!be(t.platform))&&!(",
    `!(f&&!be(t.platform)&&!${PH})&&!(`);
  gd = patch(gd, "phone play names the emulator app", "downloads here once, then opens there",
    '`${(t.platform??"This system").toUpperCase()} is far too heavy to emulate on a phone — stream it from the host instead.`',
    `${PH}?\`Plays on this phone in \${${PH}.map(a=>a.name).join(" or ")}: downloads here once, then opens there.\`:\`\${(t.platform??"This system").toUpperCase()} is too heavy for this phone: stream it from the host instead.\``);
  gd = patch(gd, "phone note names the emulator app", "in an emulator app on this phone",
    '`${(t.platform??"This system").toUpperCase()} is too heavy for a phone: choose Stream from the host PC and play it in Moonlight.`',
    `${PH}?\`\${(t.platform??"This system").toUpperCase()} plays in an emulator app on this phone (\${${PH}.map(a=>a.name).join(" or ")}): press Play on this phone.\`:\`\${(t.platform??"This system").toUpperCase()} is too heavy for a phone: choose Stream from the host PC and play it in Moonlight.\``);
  // One app can have several package names (Azahar's Play Store and GitHub
  // builds): name it once.
  gd = gd.split(`${PH}.map(a=>a.name).join(" or ")`).join(`[...new Set(${PH}.map(a=>a.name))].join(" or ")`);
  if (gd !== before) writeFileSync(file, gd);
}

// 3l. In-browser play never started (GBA: "loaded but isn't running", no
//     frames). EmulatorJS fetches EJS_biosUrl as one file, and it was given
//     the BIOS folder with no file name, which 404s; EmulatorJS stops with
//     "Network Error" before it requests the ROM. Only systems that need a
//     BIOS ask for one, by name, and only when the host has it. The cloud
//     save is likewise loaded only when there is one.
// Become a Host > Setup Guide told people to install RetroArch, clone
// "github.com/yourusername/nexusemu" and run npm start, none of which is how
// SaveState is set up (2026-11-08). It now gives the real steps: Docker, the
// one-command installer, then the first account becomes the owner.
{
  const file = path.join(assets, find("BecomeHost-"));
  let bh = readFileSync(file, "utf8");
  const before = bh;
  bh = patch(bh, "host setup steps", 'title:"Games need nothing else"',
    /title:"Install Node\.js",desc:"[^"]*",link:"https:\/\/nodejs\.org",linkLabel:"nodejs\.org"\},(\{icon:\(0,e\.jsx\)\(\w+,\{className:"w-5 h-5"\}\),)title:"Install RetroArch",desc:"[^"]*",link:"[^"]*",linkLabel:"retroarch\.com"\},(\{icon:\(0,e\.jsx\)\(\w+,\{className:"w-5 h-5"\}\),)title:"Download Nexus Host",desc:"[^"]*",cmd:"[^"]*"\},(\{icon:\(0,e\.jsx\)\(\w+,\{className:"w-5 h-5"\}\),)title:"Start the server",desc:"[^"]*",cmd:"[^"]*"\}/,
    'title:"Install Docker",desc:"Docker Desktop on Windows or Mac, or Docker on Linux and most NAS boxes. SaveState runs inside it with its own database.",link:"https://docs.docker.com/get-docker/",linkLabel:"docker.com"},'
    + '{icon:(0,e.jsx)(y,{className:"w-5 h-5"}),title:"Games need nothing else",desc:"Games play in SaveState\'s own player: no RetroArch or other emulators to install. Add BIOS files later in Set up games.",link:"/?tab=help&guide=host-games",linkLabel:"Emulators, BIOS and firmware"},'
    + '{icon:(0,e.jsx)(h,{className:"w-5 h-5"}),title:"Run the installer",desc:"It asks for your films, music and games folders and a port, then starts SaveState. Run it again any time to update.",cmd:"curl -fsSL https://savestate.co.za/install.sh | bash"},'
    + '{icon:(0,e.jsx)(S,{className:"w-5 h-5"}),title:"Open it and sign up",desc:"Open the address below (or the port you chose). The first account made on a new host becomes its owner.",cmd:"http://localhost:3000"}');
  bh = patch(bh, "host quick start label", "Quick start (Linux", "Quick Start (Zorin OS / Ubuntu)", "Quick start (Linux, NAS, or Windows with WSL)");
  bh = patch(bh, "host quick start note", "Needs Docker. On Windows", "Auto-installs Node.js, RetroArch, FFmpeg, and Nexus in one command", "Needs Docker. On Windows, run it in WSL (Ubuntu) with Docker Desktop running.");
  // Windows needs no Docker any more (scripts/install-host.ps1 brings its own
  // database), so it comes first; Docker stays for Linux and NAS boxes.
  // (Skipped once the button below has replaced it, or its anchor is gone.)
  if (!bh.includes('linkLabel:"Download SaveState Host"') && !bh.includes('title:"Windows: one button in the app"')) bh = patch(bh, "host setup windows first", 'title:"Windows: one command"',
    /title:"Install Docker",desc:"[^"]*",link:"https:\/\/docs\.docker\.com\/get-docker\/",linkLabel:"docker\.com"\}/,
    'title:"Windows: one command",desc:"Open PowerShell (Start menu, type PowerShell), paste this and press Enter. It installs everything SaveState needs, asks for your folders and opens SaveState. No Docker and no admin rights. Run it again to update.",cmd:"irm https://savestate.co.za/install-host.ps1 | iex"}');
  // A button, not a command (2026-11-09): people download and double-click.
  const inApp = bh.includes('title:"Windows: one button in the app"');
  if (!inApp) bh = patch(bh, "host setup windows button", 'linkLabel:"Download SaveState Host"',
    /title:"Windows: one command",desc:"[^"]*",cmd:"irm https:\/\/savestate\.co\.za\/install-host\.ps1 \| iex"\}/,
    'title:"Windows: download and double-click",desc:"Run SaveState-Host.exe. It installs everything SaveState needs (no Docker, no admin rights), asks for your films, music and games folders, and opens SaveState. The Start menu then has Open, Update and Uninstall.",link:"/api/downloads/host-setup",linkLabel:"Download SaveState Host"}');
  if (!inApp) bh = patch(bh, "host setup file name", "Run SaveState-Host.exe.", "Run SaveState-Host-Setup.exe.", "Run SaveState-Host.exe.");
  // The one-button setup in the app replaces the download (2026-11-15: no
  // file to download and run, just a button).
  bh = patch(bh, "host setup windows in the app", 'title:"Windows: one button in the app"',
    'title:"Windows: download and double-click",desc:"Run SaveState-Host.exe. It installs everything SaveState needs (no Docker, no admin rights), asks for your films, music and games folders, and opens SaveState. The Start menu then has Open, Update and Uninstall.",link:"/api/downloads/host-setup",linkLabel:"Download SaveState Host"}',
    'title:"Windows: one button in the app",desc:"In the SaveState app, press \\u201cSet up this PC as a host\\u201d at the top of this page. It installs everything by itself (no commands, no admin rights), asks for your folders with Windows\\u2019 own folder windows, and tells you when it\\u2019s ready.",link:"/api/downloads/desktop?platform=windows",linkLabel:"Get the SaveState app"}');
  bh = patch(bh, "host setup linux step", 'title:"Linux or a NAS"',
    /title:"Run the installer",desc:"[^"]*",cmd:"curl -fsSL https:\/\/savestate\.co\.za\/install\.sh \| bash"\}/,
    'title:"Linux or a NAS",desc:"Needs Docker (most NAS boxes have it in their app centre). It asks for your folders and a port, then starts SaveState. Run it again to update.",cmd:"curl -fsSL https://savestate.co.za/install.sh | bash"}');
  bh = patch(bh, "host quick start label 2", "Quick start (Linux or NAS)", "Quick start (Linux, NAS, or Windows with WSL)", "Quick start (Linux or NAS)");
  bh = patch(bh, "host quick start note 2", "On Windows, use the one-command install above", "Needs Docker. On Windows, run it in WSL (Ubuntu) with Docker Desktop running.", "Needs Docker. On Windows, use the one-command install above instead.");
  if (bh !== before) writeFileSync(file, bh);
}
{
  const file = path.join(assets, find("EmulatorPlayer-"));
  let ep = readFileSync(file, "utf8");
  const before = ep;
  ep = patch(ep, "browser play bios by name", "const nxBios=",
    'let d=`${a}/api/emulator/bios/serve/${t?`?token=${encodeURIComponent(t)}`:""}`;',
    'const nxBios={psx:"scph5501.bin",segaCD:"bios_CD_U.bin",neogeo:"neogeo.zip",arcade:"neogeo.zip",fbneo:"neogeo.zip"}[b],nxOk=async u=>{try{return(await fetch(u,{method:"HEAD"})).ok}catch{return!1}};let d=nxBios?`${a}/api/emulator/bios/serve/${nxBios}${t?`?token=${encodeURIComponent(t)}`:""}`:"";d&&!await nxOk(d)&&(d="");');
  // A downloaded copy (blob: address) has no file name, so EmulatorJS called
  // every such game "game": arcade sets weren't recognised and all of them
  // shared one save name. It gets the game's real file name (only for blob:
  // addresses, so saves of games loaded by URL keep their names).
  ep = patch(ep, "browser play names downloaded games", "window.EJS_gameName=",
    "window.EJS_gameUrl=s,",
    'window.EJS_gameUrl=s,String(s).startsWith("blob:")&&(window.EJS_gameName=r.fileName||String(r.relative_path||r.relativePath||"").split(String.fromCharCode(92)).join("/").split("/").pop()||void 0),');
  // Not only for blob: a game fetched straight from its URL (.../download)
  // reached FBNeo named "download", which it can't match to a romset
  // ("Romset is unknown" for King of Fighters '98 on a phone, 2026-10-18).
  ep = patch(ep, "browser play names every game", "window.EJS_gameUrl=s,(window.EJS_gameName=",
    'window.EJS_gameUrl=s,String(s).startsWith("blob:")&&(window.EJS_gameName=',
    "window.EJS_gameUrl=s,(window.EJS_gameName=");
  // 3q. Saves follow you (savesync.js): the host's save comes in when the
  //     game starts, and goes back while playing and when it closes.
  ep = patch(ep, "browser play syncs saves on start", "window.nxSaveSync?.start(r.id)",
    "window.EJS_onGameStart=V,",
    "window.EJS_onGameStart=(...nxA)=>{V(...nxA);try{window.nxSaveSync?.start(r.id)}catch{}},");
  ep = patch(ep, "browser play syncs saves on close", "window.nxSaveSync?.stop?.(),",
    "const t=window.EJS_emulator;t?.gameManager?.saveSaveFiles?.(),",
    "const t=window.EJS_emulator;window.nxSaveSync?.stop?.(),t?.gameManager?.saveSaveFiles?.(),");
  ep = patch(ep, "browser play forgets the name", '"EJS_biosUrl","EJS_gameName",', '"EJS_biosUrl",', '"EJS_biosUrl","EJS_gameName",');
  ep = patch(ep, "browser play bios only when set", "d&&(window.EJS_biosUrl=d),",
    "window.EJS_biosUrl=d,", "d&&(window.EJS_biosUrl=d),");
  // Neo Geo and Sega CD can't start without theirs: say so instead of a black screen.
  ep = patch(ep, "browser play names a missing bios", "/*nx-need-bios*/",
    "d&&(window.EJS_biosUrl=d),",
    '/*nx-need-bios*/if(!d&&nxBios&&/neogeo|neo geo|segacd|sega cd/i.test(String(r.platform))){J(!1),Q(!0),g(`${String(r.platform).toUpperCase()} games need the system BIOS (${nxBios}) to run in a browser, and this server doesn\'t have it yet. Stream it from the host instead, or ask the host to add it under Emulation Setup → BIOS.`);return}d&&(window.EJS_biosUrl=d),');
  ep = patch(ep, "browser play cloud save only when saved", "nxState=",
    'window.EJS_loadStateURL=`${a}/api/emulator/savestates/${encodeURIComponent(r.id)}/cloud?token=${encodeURIComponent(t)}`;',
    'window.EJS_loadStateURL=void 0;const nxState=`${a}/api/emulator/savestates/${encodeURIComponent(r.id)}/cloud?token=${encodeURIComponent(t)}`;await nxOk(nxState)&&(window.EJS_loadStateURL=nxState);');
  // A controller alone couldn't leave a game: only Guide (button 16) opened
  // the player's menu, and on Windows an Xbox pad's Guide goes to the Game
  // Bar, never the browser. Select + Start together opens it too, as Back +
  // Start does in the engine player.
  ep = patch(ep, "browser play menu on select and start", "d.buttons[8]?.pressed&&d.buttons[9]?.pressed",
    "const u=!!d.buttons[16]?.pressed;",
    "const u=!!d.buttons[16]?.pressed||!!(d.buttons[8]?.pressed&&d.buttons[9]?.pressed);");
  // The menu opened while Select + Start (or Guide) was still held, and the
  // shell's controller navigation, which also runs during browser play, then
  // read that held Start as "close the menu": whether the menu stayed open
  // came down to timing. Open it when the buttons are let go instead.
  ep = patch(ep, "browser play menu on release", "/*nx-menu-release*/",
    "if(!a&&u&&!s.get(d.index)){I();return}",
    "/*nx-menu-release*/if(!a&&!u&&s.get(d.index)){s.set(d.index,!1);I();return}");
  if (ep !== before) writeFileSync(file, ep);
}
// Neo Geo and arcade sets were mapped to fbalpha2012, which the EmulatorJS
// CDN no longer publishes, so the player refused them; FBNeo plays them.
{
  const file = path.join(assets, find("touchLayouts-"));
  let tl = readFileSync(file, "utf8");
  const before = tl;
  tl = patch(tl, "arcade plays on fbneo", 'arcade:"fbneo",mame:"mame2003",neogeo:"fbneo"',
    'arcade:"fbalpha2012",mame:"mame2003",neogeo:"fbalpha2012","neo geo":"fbalpha2012"',
    'arcade:"fbneo",mame:"mame2003",neogeo:"fbneo","neo geo":"fbneo"');
  // Atari 2600 and PC Engine asked for "stella" and "mednafen_pce_fast", which
  // the EmulatorJS CDN doesn't publish (it has stella2014 and mednafen_pce),
  // so both refused to start in the browser.
  tl = patch(tl, "atari 2600 plays on stella2014", 'atari2600:"stella2014"',
    'atari2600:"stella","atari 2600":"stella"', 'atari2600:"stella2014","atari 2600":"stella2014"');
  tl = tl.replaceAll(':"mednafen_pce_fast"', ':"mednafen_pce"');
  // The system registry (systems.js, as window.nxRuns.browserCore) decides the
  // core; this file's own table only answers for platforms the registry
  // doesn't know. scripts/test-gaming-registry.mjs checks the two agree.
  tl = patch(tl, "browser core from the registry", "nxRuns?.browserCore",
    'function _(n){return p[y(n)]??""}',
    'function _(n){const r=typeof window<"u"?window.nxRuns?.browserCore?.(n):void 0;return r===void 0?p[y(n)]??"":r??""}');
  if (tl !== before) writeFileSync(file, tl);
}

// 3b. Movies & TV showed every member the host's own controls (media root
//     picker, rescan, the metadata scraper), which only admins can use. They
//     are tagged here and hidden for everyone else by the boot script's CSS.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8");
  const before = hub;
  hub = patch(hub, "media root is admin-only", `className:"space-y-2 nx-admin-only",children:[(0,e.jsx)(Ln,{value:he,onChange:Je,placeholder:"Media root on host..."`,
    `className:"space-y-2",children:[(0,e.jsx)(Ln,{value:he,onChange:Je,placeholder:"Media root on host..."`,
    `className:"space-y-2 nx-admin-only",children:[(0,e.jsx)(Ln,{value:he,onChange:Je,placeholder:"Media root on host..."`);
  const scraper = `to-black/40 p-4 md:p-5",children:[(0,e.jsxs)("div",{className:"flex items-start justify-between gap-3 flex-wrap",children:[(0,e.jsxs)("div",{className:"space-y-1.5 max-w-2xl",children:[(0,e.jsx)("p",{className:"text-[10px] font-black uppercase tracking-[0.24em] text-cyan-300",children:"Gemini Media Scraper"`;
  hub = patch(hub, "scraper is admin-only", scraper.replace(`p-4 md:p-5"`, `p-4 md:p-5 nx-admin-only"`), scraper, scraper.replace(`p-4 md:p-5"`, `p-4 md:p-5 nx-admin-only"`));
  // Movies fetched the 510 KB video player 4 s after opening, to start films
  // faster. On a phone or with data saver it now loads when a film is played.
  hub = patch(hub, "video player preload skipped on phones", 'matchMedia("(max-width: 767px)").matches||navigator.connection?.saveData)&&setTimeout(()=>{import("./hls-',
    'typeof window<"u"&&setTimeout(()=>{import("./hls-',
    'typeof window<"u"&&!(matchMedia("(max-width: 767px)").matches||navigator.connection?.saveData)&&setTimeout(()=>{import("./hls-');
  // 3r. Deleting films never worked: the "Delete ...?" confirmation is a
  //     portal, and it sat inside AnimatePresence, which keeps only plain
  //     elements, so the dialog was dropped and nothing was ever deleted.
  //     It now renders outside it.
  hub = patch(hub, "delete confirmation shows", '(ve&&(0,Sr.createPortal)((0,e.jsx)(De.div,',
    '(0,e.jsx)(jt,{children:ve&&(0,Sr.createPortal)((0,e.jsx)(De.div,',
    '(ve&&(0,Sr.createPortal)((0,e.jsx)(De.div,');
  hub = patch(hub, "delete confirmation closes", '," Delete"]})]})]})}),document.body))',
    '," Delete"]})]})]})}),document.body)})',
    '," Delete"]})]})]})}),document.body))');
  // 3p. Every file type plays (server/videoprep.ts): a film with a prepared
  //     copy (webReady) plays it directly, on any host; any other file that
  //     isn't an MP4 or WebM goes through the server. Only eight extensions
  //     did before, so .mpg, .vob, .3gp, .ogv... were handed to the browser
  //     as they were and never started.
  hub = patch(hub, "player: any file type through the server", 'xt=!n.webReady&&(!["mp4","m4v","webm"].includes(Bt)',
    'xt=["mkv","avi","mov","wmv","flv","ts","mts","m2ts"].includes(Bt)||["mp4","m4v"].includes(Bt)&&!Nr',
    'xt=!n.webReady&&(!["mp4","m4v","webm"].includes(Bt)||["mp4","m4v"].includes(Bt)&&!Nr)');
  hub = patch(hub, "player: prepared copy plays directly", 'Ze=!n.webReady&&(xt||At)||',
    'Ze=xt||At||ue!=="auto"', 'Ze=!n.webReady&&(xt||At)||ue!=="auto"');
  // A film still being prepared (the NAS answers 503 "preparing") says so.
  hub = patch(hub, "player: says when a film is being prepared", 'window.__nxPrepMsg||"The stream stopped',
    'children:"The stream stopped responding after several retries"',
    'children:window.__nxPrepMsg||"The stream stopped responding after several retries"');
  if (hub !== before) writeFileSync(file, hub);
}

// 3c. The product is SaveState (savestate.co.za); the compiled app still
//     called itself NexusEmu. Only display text changes: a name followed by a
//     letter, "/", "\" or "-" is an identifier, folder or file name
//     (NexusEmuDesktop in a user-agent test, NexusEmu/bios on Android,
//     F:\NexusEmu\Games, NexusEmu-update.apk) and is left alone, as are the
//     virtual gamepad ids ("NexusEmu Remote P1") and log prefixes.
const BRAND = "SaveState";
const rebrand = (text) => text
  .replace(/Nexus Emu(?![A-Za-z])/g, BRAND)
  .replace(/NexusEmu(?![A-Za-z0-9/\\\-_]| Remote P|\])/g, BRAND);
for (const f of readdirSync(assets).filter((x) => x.endsWith(".js"))) {
  const file = path.join(assets, f);
  const text = readFileSync(file, "utf8");
  const next = rebrand(text);
  if (next !== text) writeFileSync(file, next);
}
for (const f of ["index.html", "manifest.webmanifest"]) {
  const file = path.join(dist, f);
  const text = readFileSync(file, "utf8");
  const next = rebrand(text);
  if (next !== text) writeFileSync(file, next);
}

// 3d. The player forgot volume, mute and playback speed between videos and
//     visits (speed was reset to 1x on every episode). They are kept now.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8");
  const before = hub;
  const num = (key, dflt) => `(()=>{try{const v=parseFloat(localStorage.getItem("${key}"));return Number.isFinite(v)&&v>0?v:${dflt}}catch{return ${dflt}}})()`;
  hub = patch(hub, "player remembers volume", `[Ke,qt]=(0,r.useState)(()=>${num("nexus_volume", 1)})`,
    "[Ke,qt]=(0,r.useState)(1)", `[Ke,qt]=(0,r.useState)(()=>${num("nexus_volume", 1)})`);
  hub = patch(hub, "player remembers mute", `[We,qe]=(0,r.useState)(()=>{try{return localStorage.getItem("nexus_muted")==="1"}catch{return!1}})`,
    "[We,qe]=(0,r.useState)(!1)", `[We,qe]=(0,r.useState)(()=>{try{return localStorage.getItem("nexus_muted")==="1"}catch{return!1}})`);
  hub = patch(hub, "player remembers speed", `[ge,ke]=(0,r.useState)(()=>${num("nexus_playback_rate", 1)})`,
    "[ge,ke]=(0,r.useState)(1)", `[ge,ke]=(0,r.useState)(()=>${num("nexus_playback_rate", 1)})`);
  hub = patch(hub, "speed kept between episodes", `Z(0),ke(${num("nexus_playback_rate", 1)}),`, "Z(0),ke(1),", `Z(0),ke(${num("nexus_playback_rate", 1)}),`);
  hub = patch(hub, "player saves volume and speed", "nexus_playback_rate\",String(ge))",
    "t&&(t.volume=Math.max(0,Math.min(1,Ke)),t.muted=We)},[Ke,We])",
    't&&(t.volume=Math.max(0,Math.min(1,Ke)),t.muted=We);try{localStorage.setItem("nexus_volume",String(Ke));localStorage.setItem("nexus_muted",We?"1":"0");localStorage.setItem("nexus_playback_rate",String(ge))}catch{}},[Ke,We,ge])');
  if (hub !== before) writeFileSync(file, hub);
}

// 3e. Movies & TV: the whole library (MediaLibrary.jsx). Films were only
//     reachable through search (the per-genre rows were empty: the library
//     sends no genres for films), and the series grid buried the page. The
//     component is pasted between markers, so editing it carries over.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8");
  const before = hub;
  const src = readFileSync(path.join(here, "MediaLibrary.jsx"), "utf8");
  const code = esbuild.transformSync(src, { loader: "jsx", jsxFactory: "__nxh", jsxFragment: "__nxFrag", minify: true, target: "es2020" }).code;
  const helpers = 'var __nxReact=r,__nxFrag=r.Fragment,__nxh=(t,p,...c)=>{const{key:k,...q}=p||{};if(c.length>1)return(0,e.jsxs)(t,{...q,children:c},k);if(c.length===1)q.children=c[0];return(0,e.jsx)(t,q,k)};';
  const block = `/*nx-library:start*/${helpers}${code}/*nx-library:end*/`;
  const old = /\/\*nx-library:start\*\/[\s\S]*?\/\*nx-library:end\*\//;
  if (old.test(hub)) hub = hub.replace(old, () => block);
  else {
    if (!hub.includes("function Qn({movies:n,seriesGroups:o,")) throw new Error('patch "library component": anchor not found');
    hub = hub.replace("function Qn({movies:n,seriesGroups:o,", () => `${block}function Qn({movies:n,seriesGroups:o,`);
  }
  hub = patch(hub, "library replaces the series grid", "(0,e.jsx)(NxLibrary,{movies:Qe,series:ee,",
    'ee.length>0&&(0,e.jsxs)("div",{className:"space-y-3",children:[(0,e.jsxs)("h3",{className:"text-sm font-black uppercase tracking-wider flex items-center gap-2",children:[(0,e.jsx)("span",{className:"w-1 h-3.5 rounded-full",style:{background:"linear-gradient(180deg, #A855F7, #6366f1)",boxShadow:"0 0 10px rgba(168,85,247,0.7)"}}),(0,e.jsx)(Vt,{className:"w-4 h-4 text-purple-300"}),(0,e.jsx)("span",{className:"text-gradient-accent",children:"TV Series"})]}),(0,e.jsx)("div",{className:"grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3",children:ee.map(([s,l])=>(0,e.jsx)(en,{title:s,episodes:l,onSelect:()=>Pe({title:s,episodes:l}),onDeleteSeries:ze},s))})]})',
    '(Qe.length>0||ee.length>0)&&(0,e.jsx)(NxLibrary,{movies:Qe,series:ee,Movie:Gt,Series:en,titleOf:kt,yearOf:mr,onPlayMovie:B,onDeleteMovie:Ce,onOpenMovie:Z,onOpenSeries:(s,l)=>Pe({title:s,episodes:l}),onDeleteSeries:ze})');
  hub = patch(hub, "media player supports remote play intent and TV dispatch",
    ",B=(0,r.useCallback)((s,l)=>{const m=l.findIndex(w=>w.id===s.id);nt(l),st(m>=0?m:0)},[])",
    ",B=(0,r.useCallback)((s,l)=>{if(window.__nxTvRemote?.isMirrorActive){window.__nxTvRemote.playOnTv(s,l);return;}const m=l.findIndex(w=>w.id===s.id);nt(l),st(m>=0?m:0)},[]);window.nxPlayMedia=(s,l)=>{const queue=l||[s];const m=queue.findIndex(w=>w.id===s.id);nt(queue);st(m>=0?m:0)}");
  if (hub !== before) writeFileSync(file, hub);
}

// 3f. Streaming quality: the film player assumed 1.5 Mbit/s at the start and
//     only stepped up when it measured 1.67x a level's bitrate, so on a
//     13 Mbit/s link films stayed at 720p from start to end. It now assumes
//     5 Mbit/s (starts at 720p, quickly) and steps up at hls.js's own 1.43x.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8");
  const before = hub;
  hub = patch(hub, "player starts from a realistic speed", "abrEwmaDefaultEstimate:5e6,", "abrEwmaDefaultEstimate:15e5,", "abrEwmaDefaultEstimate:5e6,");
  hub = patch(hub, "player steps up sooner", "abrBandWidthFactor:.8,abrBandWidthUpFactor:.7,", "abrBandWidthFactor:.8,abrBandWidthUpFactor:.6,", "abrBandWidthFactor:.8,abrBandWidthUpFactor:.7,");
  // The player fixes the quality from the screen when a film loads (and steps
  // down after two stalls a minute). Phones always got 720p, which is soft on
  // a 1080p+ phone in landscape: now 1080p when the browser reports a good
  // connection (4G/Wi-Fi at 5 Mbit/s or more, no data saver).
  hub = patch(hub, "phones get 1080p on a good connection", "const nxNet=navigator.connection;",
    "const want=innerWidth<900?720:Math.min(1080,Math.max(720,(window.screen?.height||1080)*(window.devicePixelRatio||1)));",
    "const nxNet=navigator.connection;const nxGood=!!nxNet&&!nxNet.saveData&&(nxNet.downlink||0)>=5;const want=innerWidth<900?(nxGood?1080:720):Math.min(1080,Math.max(720,(window.screen?.height||1080)*(window.devicePixelRatio||1)));");
  if (hub !== before) writeFileSync(file, hub);
}

// 3r. Browser player (EmulatorPlayer):
//   - Arcade games kept on a phone are stored as <game id>.zip, and FinalBurn
//     Neo knows a game only by its romset name ("mslug2.zip"): "Romset is
//     unknown" for Metal Slug 2 and KOF '98 on a phone. When the name is just
//     an id, the real one comes from the host (HEAD .../download, X-Rom-Name).
//   - On a phone the game turns to landscape by itself (window.nxLandscape in
//     boot.js): the Android app turns the screen even with auto-rotate off,
//     a browser goes full screen first (orientation lock needs it).
{
  const file = path.join(assets, find("EmulatorPlayer-"));
  let ep = readFileSync(file, "utf8");
  const before = ep;
  // Whatever opened the browser player for a console it can't run: on an
  // Android phone with an emulator app for it, that app gets the game.
  ep = patch(ep, "browser player hands phone games to the emulator app", "if(!b&&window.nxRuns?.phoneHere?.(r.platform)",
    "if(!b){J(!1),Q(!0),g(",
    'if(!b&&window.nxRuns?.phoneHere?.(r.platform)&&window.nxPhonePlay){J(!1),Q(!0),g(`${(r.platform||"").toUpperCase()} plays in this phone\'s emulator app: opening it there.`),window.nxPhonePlay(r),D.current();return}if(!b){J(!1),Q(!0),g(');
  // A copy kept on the phone by the Android app is an address the app serves
  // itself (_capacitor_file_); when the player couldn't read it, RetroArch
  // started with no game and showed its own "Load Content" menu (2026-10-21).
  // The copy is read here first; if that fails the game streams from the host
  // (the player shows its download progress) instead of starting empty.
  ep = patch(ep, "copies kept on the phone are read before the player starts", "const nxB=await fetch(O)",
    "let s;if(O)s=O;else if(k){",
    "let s;if(O){const nxB=await fetch(O).then(q=>q.ok?q.blob():null).catch(()=>null);if(nxB&&nxB.size>0){const o=URL.createObjectURL(nxB);B.current=o,s=o}}if(s);else if(k){");
  ep = patch(ep, "arcade romset name for copies kept on the phone", "const nxRomName=await(async()=>",
    "let s;if(O)s=O;",
    'const nxRomName=await(async()=>{const n=r.fileName||String(r.relative_path||r.relativePath||"").split(/[\\\\/]/).pop()||"";const m=/^([0-9a-f]{32})(\\.zip)?$/i.exec(n);if(!m)return null;try{const h=await fetch(`${a}/api/games/${m[1]}/download${t?`?token=${encodeURIComponent(t)}`:""}`,{method:"HEAD",signal:AbortSignal.timeout(8e3)});const x=h.headers.get("x-rom-name");return x?decodeURIComponent(x):null}catch{return null}})();let s;if(O)s=O;');
  ep = patch(ep, "arcade romset name used", "window.EJS_gameName=nxRomName||",
    '(window.EJS_gameName=r.fileName||String(r.relative_path||r.relativePath||"").split(String.fromCharCode(92)).join("/").split("/").pop()||void 0)',
    '(window.EJS_gameName=nxRomName||r.fileName||String(r.relative_path||r.relativePath||"").split(String.fromCharCode(92)).join("/").split("/").pop()||void 0)');
  // "Now Loading" covered EmulatorJS's own progress ("Download Game Data
  // 45%"), so a 30 s download looked like nothing happening. boot.js
  // (nxEjsStep) copies the player's real step and percentage into this line.
  ep = patch(ep, "browser player shows its real loading step", 'id:"nx-ejs-step"',
    '," ",b," core"]})',
    '," ",b," core"]}),(0,e.jsx)("div",{id:"nx-ejs-step",className:"nx-ejs-step","aria-live":"polite"})');
  ep = patch(ep, "browser games turn to landscape on phones", "window.nxLandscape?.(!0)",
    'if(x){try{screen.orientation?.lock?.("landscape")}catch{}return()=>{try{screen.orientation?.unlock?.()}catch{}}}',
    'if(x){try{window.nxLandscape?.(!0)}catch{}return()=>{try{window.nxLandscape?.(!1)}catch{}}}');
  // Arcade cores get the BIOS zip wrapped in a zip (server ?wrap=1): EmulatorJS
  // unpacks a BIOS before the core sees it, and FinalBurn Neo needs neogeo.zip
  // whole ("sp-s3.sp1, sm1.sm1 ... is missing" with all of them there).
  ep = patch(ep, "arcade BIOS kept as a zip", "wrap=1\");d&&!await nxOk(d)",
    'd&&!await nxOk(d)&&(d="");',
    'd&&/^(neogeo|mame|arcade|fbneo|fba)$/i.test(String(r.platform))&&(d+=(d.includes("?")?"&":"?")+"wrap=1");d&&!await nxOk(d)&&(d="");');
  // The "Rotate your device" cover turns the game sideways when tapped (a
  // browser only allows that from a tap; the Android app does it by itself).
  ep = patch(ep, "rotate cover turns the screen when tapped", "Tap to turn it sideways",
    'x&&Ke&&!C&&!m&&(0,e.jsx)("div",{className:"absolute inset-0 flex items-center justify-center bg-black/85 z-20",children:(0,e.jsxs)("div",{className:"text-center space-y-3 px-6",children:[(0,e.jsx)(tt,{className:"w-10 h-10 text-white/60 mx-auto animate-spin",style:{animationDuration:"3s"}}),(0,e.jsx)("p",{className:"text-white font-bold",children:"Rotate your device"}),(0,e.jsx)("p",{className:"text-sm text-white/50",children:"Landscape mode gives you the best experience"})]})})',
    'x&&Ke&&!C&&!m&&(0,e.jsx)("div",{className:"absolute inset-0 flex items-center justify-center bg-black/85 z-20",role:"button",onClick:()=>{try{window.nxLandscape?.(!0)}catch{}},children:(0,e.jsxs)("div",{className:"text-center space-y-3 px-6",children:[(0,e.jsx)(tt,{className:"w-10 h-10 text-white/60 mx-auto animate-spin",style:{animationDuration:"3s"}}),(0,e.jsx)("p",{className:"text-white font-bold",children:"Rotate your device"}),(0,e.jsx)("p",{className:"text-sm text-white/50",children:"Tap to turn it sideways, or turn your phone"})]})})');
  // The name lookup was cut off at 8 s while the game itself was downloading
  // (net::ERR_ABORTED in a phone test): 15 s, then the game list, which has
  // every game's path.
  ep = patch(ep, "arcade romset name falls back to the game list", "nxRomList",
    '{method:"HEAD",signal:AbortSignal.timeout(8e3)});const x=h.headers.get("x-rom-name");return x?decodeURIComponent(x):null}catch{return null}})();',
    '{method:"HEAD",signal:AbortSignal.timeout(15e3)});const x=h.headers.get("x-rom-name");if(x)return decodeURIComponent(x)}catch{}try{const nxRomList=await fetch(`${a}/api/games`,{signal:AbortSignal.timeout(15e3)}).then(q=>q.json());const it=(Array.isArray(nxRomList)?nxRomList:nxRomList.games||[]).find(q=>String(q.id)===m[1]);return String(it?.relativePath||it?.relative_path||"").split(/[\\\\/]/).pop()||null}catch{return null}})();');
  if (ep !== before) writeFileSync(file, ep);
}

// 3s. On a phone a Genesis game showed the Master System pad ("1", "2", no
//     Start), so most games couldn't get past their title screen (2026-11-11).
//     Genesis, Sega CD and 32X named no EmulatorJS layout, and EmulatorJS then
//     took Genesis Plus GX's first system, the Master System. They name their
//     own: A, B, C and Start.
{
  const file = path.join(assets, find("touchLayouts-"));
  let tl = readFileSync(file, "utf8");
  const before = tl;
  tl = patch(tl, "genesis touch layout", 'genesis:{label:"Genesis",ejsControlScheme:"segaMD"',
    'genesis:{label:"Genesis",ejsControlScheme:null', 'genesis:{label:"Genesis",ejsControlScheme:"segaMD"');
  tl = patch(tl, "sega cd touch layout", 'segacd:{label:"Sega CD",ejsControlScheme:"segaCD"',
    'segacd:{label:"Sega CD",ejsControlScheme:null', 'segacd:{label:"Sega CD",ejsControlScheme:"segaCD"');
  tl = patch(tl, "32x touch layout", 'sega32x:{label:"Sega 32X",ejsControlScheme:"sega32x"',
    'sega32x:{label:"Sega 32X",ejsControlScheme:null', 'sega32x:{label:"Sega 32X",ejsControlScheme:"sega32x"');
  if (tl !== before) writeFileSync(file, tl);
}

// 4. index.html loads the boot script ahead of the app.
{
  const file = path.join(dist, "index.html");
  let html = readFileSync(file, "utf8").replace(/\s*<script type="module" crossorigin src="\/assets\/NexusBoot-r\d+\.js"><\/script>/g, "");
  const tag = `<script type="module" crossorigin src="/assets/${bootOut}"></script>`;
  const at = html.indexOf('<script type="module"');
  if (at < 0) throw new Error("index.html: no module script to load the boot script ahead of");
  html = html.slice(0, at) + tag + "\n    " + html.slice(at);
  writeFileSync(file, html);
}

// 4a. Get the App: the pop-up behind "Install App" is now the download
//     centre (DownloadCentre.jsx), which reads the release manifest
//     (/api/downloads/manifest) instead of hard-coded labels, and shows a
//     download only for a package the release check verified. The chunk
//     becomes a re-export, like AuthForm, so its importers need no change.
writeFileSync(path.join(assets, find("AppDownloadPage-")), `export{DownloadCentre as AppDownloadPage}from${APP};\n`);

// 4a1. Games tab cards (LocalLibraryPanel): Play fetched the whole game into
//      the browser's memory and opened the browser player, for every console.
//      A 4 GB PS2 disc never started. Consoles a browser can't run now go to
//      SaveState for Windows (the same launch as everywhere else), or say what
//      to install.
{
  const file = path.join(assets, find("LocalLibraryPanel-"));
  let ll = readFileSync(file, "utf8");
  const before = ll;
  const touchFile = find("touchLayouts-");
  ll = patch(ll, "games tab knows the launcher", "nxLaunchNative",
    'import{L as M,d as K,h as A}from"./index-', 'import{L as M,d as K,h as A,S as nxLaunchNative,y as nxLauncherUp}from"./index-');
  ll = patch(ll, "games tab knows browser systems", "nxCanBrowser}from",
    'import{t as W}from"./EmulatorPlayer-', `import{s as nxCanBrowser}from"./${touchFile}";import{t as W}from"./EmulatorPlayer-`);
  ll = patch(ll, "games tab heavy games use the launcher", "nxHeavyLaunch",
    "const X=(0,l.useCallback)(async t=>{if(!g.has(t.id)){",
    'const X=(0,l.useCallback)(async t=>{if(!nxCanBrowser(t.platform)){const nxHeavyLaunch=await nxLauncherUp(1500).catch(()=>!1);if(!nxHeavyLaunch){x(`${String(t.platform).toUpperCase()} games play through SaveState. Open Games > Set up games to install it, then press Play again.`);return}const r0=await nxLaunchNative({id:t.id,title:t.title,platform:t.platform,relativePath:t.relativePath}).catch(e0=>({ok:!1,error:e0?.message}));if(!r0?.ok)x(`Couldn\'t start ${t.title}: ${r0?.error??"SaveState didn\'t answer"}`);return}if(!g.has(t.id)){');
  // The Host Library asked for 500 games and searched only those: with 3,791
  // in the library PSP vanished from it and "Daxter" matched nothing
  // (2026-10-25). It loads them all, draws the first 300 matches (each card
  // animates in; 3,791 at once stalled a phone) and says how to find the rest.
  ll = patch(ll, "host library loads every game", 'fetch("/api/games",{headers:B(),signal:o.signal})',
    'fetch("/api/games?limit=500",{headers:B(),signal:o.signal})', 'fetch("/api/games",{headers:B(),signal:o.signal})');
  ll = patch(ll, "host library draws the first 300 matches", "children:O.slice(0,300).map((t,o)=>{",
    "children:(0,e.jsx)(M,{children:O.map((t,o)=>{", "children:(0,e.jsx)(M,{children:O.slice(0,300).map((t,o)=>{");
  ll = patch(ll, "host library card animation capped", "delay:Math.min(o,30)*.01",
    "transition:{delay:o*.01,duration:.2}", "transition:{delay:Math.min(o,30)*.01,duration:.2}");
  ll = patch(ll, "host library says how to find the rest", "search or pick a console to find the rest",
    '!c&&O.length>0&&(0,e.jsx)("div",{className:"grid grid-cols-3',
    '!c&&O.length>300&&(0,e.jsx)("p",{className:"text-center text-xs text-white/40 py-2",children:`Showing 300 of ${O.length}: search or pick a console to find the rest.`}),!c&&O.length>0&&(0,e.jsx)("div",{className:"grid grid-cols-3');
  if (ll !== before) writeFileSync(file, ll);
}

// 4a2. Windows Defender's machine-learning rule (Trojan:Script/ObfusScript.A!ml)
//      took the minified invite page for an obfuscated script and deleted it
//      from dist (2026-10-17), so invite links broke. The same code written out
//      readably passes; it is kept that way.
{
  const file = path.join(assets, find("InviteRedeemer-"));
  const text = readFileSync(file, "utf8");
  if (!text.startsWith("// SaveState: the invite page")) {
    const pretty = esbuild.transformSync(text, { format: "esm", loader: "js", minify: false }).code;
    writeFileSync(file, `// SaveState: the invite page (opened from an invite link).\n${pretty}`);
  }
}

// 4b. Error messages people can read. Screens built their errors from the
//     status code ("HTTP 403", "Server returned 500", "Server 404"); each of
//     those now asks window.__nxHttpText (boot.js) for a sentence.
{
  const RAW = /`(?:Server returned|Server|HTTP|Download failed:) ?\$\{([A-Za-z_$][\w$]*)\.status\}`/g;
  let swapped = 0;
  for (const f of readdirSync(assets).filter((n) => n.endsWith(".js") && !/^Nexus(App|Boot)-/.test(n))) {
    const file = path.join(assets, f);
    const text = readFileSync(file, "utf8");
    if (!RAW.test(text)) continue;
    RAW.lastIndex = 0;
    const next = text.replace(RAW, (_m, v) => { swapped++; return `(window.__nxHttpText?window.__nxHttpText(${v}.status):"Error "+${v}.status)`; });
    writeFileSync(file, next);
  }
  // "Launch failed (HTTP 500)", "Update check failed: HTTP 404": the same
  // sentence, with the old wording kept for when boot.js isn't there.
  const LABELLED = /`((?:Chunk \$\{[\w$]+\} )?[A-Za-z][^`$\\]*?)(?: \(|: )HTTP \$\{([A-Za-z_$][\w$]*)\.status\}(\)?\.?)`/g;
  for (const f of readdirSync(assets).filter((n) => n.endsWith(".js") && !/^NexusBoot-/.test(n))) {
    const file = path.join(assets, f);
    const text = readFileSync(file, "utf8");
    if (!LABELLED.test(text)) continue;
    LABELLED.lastIndex = 0;
    const next = text.replace(LABELLED, (_m, words, v) => { swapped++; return `(window.__nxHttpText?window.__nxHttpText(${v}.status):\`${words} (\${${v}.status})\`)`; });
    writeFileSync(file, next);
  }
  if (swapped) console.log(`plain error messages: ${swapped} replaced`);
}

// 4b2. Media opens on films, not on counts. The owner's disk and artwork tools
//      are behind a "Library tools" button; the rows below are unchanged.
{
  const file = path.join(assets, find("MediaHub-"));
  let hub = readFileSync(file, "utf8");
  hub = patch(hub, "media head", 'className:"nx-mhead relative', 'className:"relative rounded-2xl md:rounded-3xl overflow-hidden",style:{border:"1px solid rgba(34,211,238,0.18)"', 'className:"nx-mhead relative rounded-2xl md:rounded-3xl overflow-hidden",style:{border:"1px solid rgba(34,211,238,0.18)"');
  hub = patch(hub, "media title gone", 'className:"nx-mold flex items-start justify-between gap-3"', /className:"flex items-start justify-between gap-3",children:\(0,e\.jsxs\)\("div",\{children:\[\(0,e\.jsx\)\("p",\{className:"text-\[10px\] font-black uppercase tracking-\[0\.24em\] text-cyan-300",children:"Your library"/,
    'className:"nx-mold flex items-start justify-between gap-3",children:(0,e.jsxs)("div",{children:[(0,e.jsx)("p",{className:"text-[10px] font-black uppercase tracking-[0.24em] text-cyan-300",children:"Your library"');
  hub = patch(hub, "media counts gone", 'className:"nx-mold grid grid-cols-4', 'className:"grid grid-cols-4 md:grid-cols-6 gap-2 md:gap-3",children:[[{label:"Videos"', 'className:"nx-mold grid grid-cols-4 md:grid-cols-6 gap-2 md:gap-3",children:[[{label:"Videos"');
  hub = patch(hub, "media tools button", "nx-mtool", /\$\{we==="search"\?"bg-cyan-400 text-black":"bg-white\/10 hover:bg-white\/15"\}`,children:"Search"\}\)\]/,
    '${we==="search"?"bg-cyan-400 text-black":"bg-white/10 hover:bg-white/15"}`,children:"Find new"}),(0,e.jsx)("button",{onClick:()=>document.documentElement.toggleAttribute("data-nx-tools"),className:"nx-admin-only nx-mtool flex-none px-3 py-1.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15",children:"Library tools"})]');
  hub = patch(hub, "media hero", "nx-mhero nx-dark", 'className:"w-full text-left rounded-2xl md:rounded-3xl overflow-hidden border border-white/10 relative group min-h-[220px]', 'className:"nx-mhero nx-dark w-full text-left rounded-2xl md:rounded-3xl overflow-hidden border border-white/10 relative group min-h-[220px]');
  hub = patch(hub, "media hero no file size", "!1&&oe.size>0&&", "oe.size>0&&", "!1&&oe.size>0&&");
  hub = patch(hub, "media hero picture", '(0,e.jsx)("i",{hidden:!0})', '(0,e.jsx)("div",{className:"absolute inset-0 bg-gradient-to-br from-cyan-500/20 via-blue-500/10 to-black"})', '(0,e.jsx)("i",{hidden:!0})');
  hub = patch(hub, "where files are for admins", 'rt("cloud"),className:`nx-admin-only flex-none', 'rt("cloud"),className:`flex-none', 'rt("cloud"),className:`nx-admin-only flex-none');
  writeFileSync(file, hub);
  const mf = path.join(assets, find("MusicHub-"));
  let mu = readFileSync(mf, "utf8");
  mu = patch(mu, "music name", '" Your music"', '" NEXUS MUSIC"', '" Your music"');
  mu = patch(mu, "music heading plain", 'className:"text-2xl font-bold flex items-center gap-2"', 'className:"text-2xl font-black bg-gradient-to-r from-purple-400 via-pink-500 to-cyan-400 bg-clip-text text-transparent flex items-center gap-2"', 'className:"text-2xl font-bold flex items-center gap-2"');
  mu = patch(mu, "music on the page", "flex flex-col min-h-full text-white select-none", "flex flex-col min-h-full bg-[#07070d] text-white select-none", "flex flex-col min-h-full text-white select-none");
  mu = patch(mu, "music head on the page", '"z-30 border-b border-white/[0.06] px-4 md:px-6 pb-3 space-y-3"', '"sticky top-0 z-30 bg-[#07070d]/95 backdrop-blur-xl border-b border-white/[0.06] px-4 md:px-6 pt-5 pb-3 space-y-3"', '"z-30 border-b border-white/[0.06] px-4 md:px-6 pb-3 space-y-3"');
  mu = patch(mu, "music counts plain", '" songs"]', '" tracks · ",I.length," linked devices"]', '" songs"]');
  mu = patch(mu, "music tabs plain", '{id:"collection",label:"Songs"}', '{id:"collection",label:"🎵 Collection"},{id:"discover",label:"🔍 Discover"},{id:"devices",label:"📱 Devices"},{id:"playlists",label:"📋 Playlists"},{id:"feed",label:"🌐 Feed"}',
    '{id:"collection",label:"Songs"},{id:"discover",label:"Discover"},{id:"devices",label:"Devices"},{id:"playlists",label:"Playlists"},{id:"feed",label:"Feed"}');
  mu = patch(mu, "music disk space for admins", 'title:"Host Storage Capacity",className:"nx-admin-only ', 'title:"Host Storage Capacity",className:"', 'title:"Host Storage Capacity",className:"nx-admin-only ');
  writeFileSync(mf, mu);
  for (const [chunk, list] of [["SetupRoleChooser-", [["Next-Gen Retro Gaming Hub", "Your cloud, media and games"], ["Choose how you want to use Nexus", "Choose how you want to use SaveState"], ["Connect to a Nexus host", "Connect to a SaveState host"]]], ["CodexLibrary-", [['tracking-tight text-white",children:"Nexus Codex"', 'tracking-tight text-white",children:"Your books"'], ["import titles into Nexus Codex.", "import titles."]]], ["PCGameHub-", [['"Your Gaming Library":"Nexus PC"', '"Your gaming library":"On this server"'], ['children:"PC Game Hub"', 'children:"PC games"']]]]) {
    const cf = path.join(assets, find(chunk));
    let c = readFileSync(cf, "utf8");
    for (const [a, b] of list) c = patch(c, `plain names: ${b}`, b, a, b);
    writeFileSync(cf, c);
  }
  // Profile: plain words, and no row of noughts for someone who hasn't played.
  const pf = path.join(assets, find("ProfileManager-"));
  let pm = readFileSync(pf, "utf8");
  pm = patch(pm, "profile counts when there are some", "hidden:!(i?.summary?.gamesPlayed||f.length)", 'className:"grid grid-cols-2 sm:grid-cols-4 gap-3",', 'hidden:!(i?.summary?.gamesPlayed||f.length),className:"grid grid-cols-2 sm:grid-cols-4 gap-3",');
  for (const [a, b] of [['["overview","Dashboard"]', '["overview","Overview"]'], ['"Cloud Saves ("', '"Game saves ("'], ['"Pairing & Access"', '"Devices"'], ['["activity","Timeline"]', '["activity","History"]'], ['"Administrator":"Verified Player"', '"Administrator":"Member"'],
    ["Launch games from Emulation Hub to track playtime.", "Play something and it shows up here."]]) pm = patch(pm, `profile words: ${b}`, b, a, b);
  writeFileSync(pf, pm);
  // Movement "Off", and the device's own reduced-motion setting, also stop the animations run from script.
  const vf = path.join(assets, find("vendor-motion-"));
  writeFileSync(vf, patch(readFileSync(vf, "utf8"), "movement off", "dataset.nxMotion", "et.instantAnimations||et.skipAnimations||", 'et.instantAnimations||et.skipAnimations||document.documentElement.dataset.nxMotion==="off"||matchMedia("(prefers-reduced-motion:reduce)").matches||'));
}

// 4c. Colours become theme variables, last of all (theme-build.mjs).
themeFiles(dist, here);
console.log(`themed colours in the old pages: ${themeCompiled(assets, ledger)}`);

// 5. Every chunk must still parse. A patch that lands mid-expression (a
//    `const` after a comma) broke the whole site once (2026-10-15); stop here
//    instead of publishing it.
for (const f of readdirSync(assets).filter((n) => n.endsWith(".js"))) {
  try {
    esbuild.transformSync(readFileSync(path.join(assets, f), "utf8"), { format: "esm", loader: "js", logLevel: "silent" });
  } catch (err) {
    throw new Error(`${f} no longer parses: ${String(err?.errors?.[0]?.text ?? err?.message ?? err)}`);
  }
}

const kb = (f) => (readFileSync(path.join(assets, f)).length / 1024).toFixed(1);
console.log(`built ${appOut} (${kb(appOut)} KB) and ${bootOut} (${kb(bootOut)} KB); wired into ${shellFile}, AuthForm, MusicHub and index.html`);
