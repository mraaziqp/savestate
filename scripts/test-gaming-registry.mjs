// Checks the system registry (web-src/app/systems.js) against every other
// place that knows about consoles, and that each core it names really exists.
//
//   node scripts/test-gaming-registry.mjs [path/to/touchLayouts-*.js]
//
// Network: HEAD requests to cdn.emulatorjs.org only (is each browser core
// published?). Reads files; changes nothing. Exit code 1 on any failure.
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const reg = await import(pathToFileURL(path.join(root, "web-src/app/systems.js")).href);
const dev = await import(pathToFileURL(path.join(root, "web-src/app/devices.js")).href);
const server = readFileSync(path.join(root, "server.ts"), "utf8");
const launcher = readFileSync(path.join(root, "client-launcher.cjs"), "utf8");

let pass = 0, fail = 0;
const notes = [];
const ok = (cond, what) => { if (cond) pass++; else { fail++; console.log("FAIL", what); } };
const STATUSES = new Set(["verified", "supported", "experimental", "partial", "planned", "unsupported"]);
const DEVICES = ["browser", "windows", "android", "ios", "mac", "linux"];

// 1. Every entry is complete and honest: a status per device, a date on every "verified".
for (const s of reg.SYSTEMS) {
  for (const d of DEVICES) {
    const r = s.runtime?.[d];
    ok(r && STATUSES.has(r.status), `${s.id}.${d} has a valid status`);
    if (r?.status === "verified") ok(/^\d{4}-\d\d-\d\d$/.test(r.tested ?? ""), `${s.id}.${d} verified has a test date`);
  }
}

// 2. Browser cores are published on the EmulatorJS CDN (what the player loads).
const published = new Map();
async function onCdn(core) {
  if (!published.has(core)) {
    const r = await fetch(`https://cdn.emulatorjs.org/stable/data/cores/${core}-wasm.data`, { method: "HEAD", signal: AbortSignal.timeout(15000) }).catch(() => null);
    published.set(core, !!r?.ok);
  }
  return published.get(core);
}
const browserCores = new Set();
for (const id of reg.browserSystems()) {
  const b = reg.systemById(id).runtime.browser;
  browserCores.add(b.core);
  for (const c of Object.values(b.byPlatform ?? {})) browserCores.add(c);
}
for (const c of browserCores) ok(await onCdn(c), `browser core "${c}" is published on the EmulatorJS CDN`);

// 3. devices.js agrees (it derives from the registry; this catches a stale hand-written copy).
for (const id of reg.browserSystems()) ok(dev.runsOn(id).browser, `devices.js plays ${id} in the browser`);
for (const s of reg.SYSTEMS) if (!reg.browserSystems().includes(s.id)) ok(!dev.runsOn(s.id).browser, `devices.js does not offer ${s.id} in the browser`);

// 4. The compiled player's own table: wherever the registry answers, the core it
//    gives is published; where it doesn't, the player's fallback must be.
const tlPath = process.argv[2] ?? (() => {
  const dir = path.join(root, "dist", "assets");
  const f = existsSync(dir) ? readdirSync(dir).find((n) => n.startsWith("touchLayouts-")) : null;
  return f ? path.join(dir, f) : null;
})();
if (tlPath && existsSync(tlPath)) {
  const tl = readFileSync(tlPath, "utf8");
  const table = tl.match(/var p=\{([^}]*)\}/)?.[1] ?? "";
  ok(/nxRuns\?\.browserCore/.test(tl), "player asks the registry for its core (build.mjs patch applied)");
  for (const [, k, v] of table.matchAll(/"?([a-z0-9 \-]+)"?:"([a-z0-9_]+)"/g)) {
    const fromReg = dev.browserCore(k);
    if (fromReg === undefined) {
      // Unknown to the registry: the player falls back to its own table. Only a
      // problem if that platform is offered in the browser (devices.js).
      if (dev.runsOn(k).browser) ok(await onCdn(v), `fallback core "${v}" for "${k}" is published`);
      else notes.push(`player table "${k}" -> ${v}: not offered in the browser`);
    } else if (fromReg && fromReg !== v) notes.push(`player table "${k}" -> ${v}, registry -> ${fromReg} (registry wins)`);
  }
} else notes.push("no compiled touchLayouts file given: player table not checked");

// 5. The server's core-availability aliases resolve to published cores for every browser core.
const aliasBlock = server.match(/const EJS_CORE_ALIASES[^{]*\{([\s\S]*?)\};/)?.[1] ?? "";
const aliases = Object.fromEntries([...aliasBlock.matchAll(/^\s*([a-z0-9_]+):\s*'([a-z0-9_]+)'/gm)].map((m) => [m[1], m[2]]));
for (const c of browserCores) {
  const cands = [aliases[c], c].filter(Boolean);
  let any = false; for (const x of cands) if (await onCdn(x)) { any = true; break; }
  ok(any, `server availability check finds "${c}"`);
}

// 6. Windows: "verified" systems on the engine use our own published build.
const winCores = JSON.parse(readFileSync(path.join(root, "releases/cores/windows/x86_64/cores.json"), "utf8"));
for (const s of reg.SYSTEMS) {
  const w = s.runtime.windows;
  if (w.core && w.status === "verified") ok(!!winCores[w.core], `windows ${s.id}: verified on "${w.core}", which is our own published build`);
  if (w.core && !winCores[w.core]) notes.push(`windows ${s.id}: "${w.core}" is libretro's build, not ours`);
  if (w.external) notes.push(`windows ${s.id}: runs through an outside program (${w.external})`);
}

// 7. Android: every phone core in the registry (and devices.js) exists in releases/cores/android.
const androidFiles = new Set(readdirSync(path.join(root, "releases/cores/android")).filter((f) => f.endsWith("_libretro_android.so")).map((f) => f.replace("_libretro_android.so", "")));
for (const [id, core] of Object.entries(reg.androidCores())) ok(androidFiles.has(core), `android ${id}: "${core}" phone build exists`);
for (const [k, core] of Object.entries(dev.NATIVE_CORES)) ok(androidFiles.has(core), `devices.js NATIVE_CORES ${k}: "${core}" phone build exists`);

// 8. System files browser play needs are ones the BIOS route serves to members.
const memberBlock = (server.match(/const REQUIRED_BIOS[\s\S]*?\n\};/)?.[0] ?? "") + (server.match(/const MEMBER_BIOS = new Set\(\[[\s\S]*?\]\.map/)?.[0] ?? "");
const memberFiles = new Set([...memberBlock.matchAll(/"([A-Za-z0-9_.\-]+\.(?:bin|zip|pce|img|rom))"/g)].map((m) => m[1].toLowerCase()));
for (const id of reg.browserSystems()) {
  const s = reg.systemById(id);
  if (s.bios?.need !== "required" || !s.bios.files?.length) continue;
  const names = s.bios.files.map((f) => f.name.toLowerCase());
  ok(s.bios.anyOne ? names.some((n) => memberFiles.has(n)) : names.every((n) => memberFiles.has(n)), `${id}: its required system files can be served to members for browser play`);
}
// ...and keys/firmware are never in that list.
ok(![...memberFiles].some((n) => /keys|\.pup$|^firmware.*\.(zip|7z|rar)$/.test(n)), "no keys or firmware packages are served to members");

// 9. Launcher: systems verified on the engine with an own build run there before any outside emulator.
const engineFirst = launcher.match(/const ENGINE_FIRST = new Set\(\[([^\]]*)\]/)?.[1] ?? "";
for (const id of ["gamecube", "ps2", "psp"]) ok(engineFirst.includes(`'${id}'`), `launcher plays ${id} in the SaveState Engine first`);

// 10. Licences: every core the registry names has a recorded licence; non-commercial ones are listed.
const used = new Set();
for (const s of reg.SYSTEMS) for (const d of ["browser", "windows", "android"]) {
  const r = s.runtime[d];
  if (r.core && ["verified", "supported", "experimental", "partial"].includes(r.status)) { used.add(r.core + " (" + d + " " + s.id + ")"); ok(!!reg.CORE_LICENCE[r.core], `licence recorded for ${r.core}`); }
  for (const c of Object.values(r.byPlatform ?? {})) ok(!!reg.CORE_LICENCE[c], `licence recorded for ${c}`);
}
const nc = [...used].filter((u) => reg.CORE_LICENCE[u.split(" ")[0]] === "nc");
console.log(`non-commercial cores still in use (${nc.length}): ${nc.join(", ") || "none"}`);

for (const n of notes) console.log("note", n);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
