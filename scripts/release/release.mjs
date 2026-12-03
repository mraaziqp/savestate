#!/usr/bin/env node
// SaveState release check and manifest.
//
//   node scripts/release/release.mjs            check only: prints the report, writes nothing public
//   node scripts/release/release.mjs --build    build the server and every package first, then check
//   node scripts/release/release.mjs --publish  check, and when every gate passes write
//                                               releases/updates/release-manifest.json (the download page reads it)
//
// The version is package.json's; the web revision is dist/index.html's -rN.
// A package is stale (and the release fails) when it is missing, carries a
// different version, or, for the host package, carries a different site or
// server than dist/. Test results come from docs/release/test-results.json
// ({ "<item id>": { "version": "1.0.91", "result": "pass", "date": "...", "what": "..." } });
// an item is shown as "tested" only with a pass recorded for this version.
//
// The manifest holds file names, sizes, checksums and wording; never paths on
// this PC or anything from .env.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const updates = path.join(root, "releases", "updates");
const args = new Set(process.argv.slice(2));
const version = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version;
const indexHtml = readFileSync(path.join(root, "dist", "index.html"), "utf8");
const rev = /-r(\d+)\.js/.exec(indexHtml)?.[1];
if (!rev) throw new Error("No web revision in dist/index.html");
const tests = (() => { try { return JSON.parse(readFileSync(path.join(root, "docs", "release", "test-results.json"), "utf8")); } catch { return {}; } })();

const run = (cmd, a, opts = {}) => execFileSync(cmd, a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, ...opts });
const sha256 = (file) => new Promise((ok, fail) => {
  const h = createHash("sha256");
  createReadStream(file).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex"))).on("error", fail);
});
const shaOfText = (t) => createHash("sha256").update(t).digest("hex");

// ── Build ──
if (args.has("--build")) {
  const step = (name, cmd, a) => { console.log(`==> ${name}`); execFileSync(cmd, a, { cwd: root, stdio: "inherit" }); };
  step("server (node22)", process.execPath, [path.join(root, "node_modules", "esbuild", "bin", "esbuild"), "server.ts", "--bundle", "--platform=node", "--target=node22", "--format=esm", "--packages=external", "--outfile=dist/server.mjs", "--log-level=warning"]);
  step("Windows desktop", process.execPath, ["scripts/windows/build-desktop.mjs"]);
  step("Windows host package", process.execPath, ["scripts/windows/build-host.mjs"]);
  step("Linux package (WSL)", "wsl", ["-e", "sh", "-c", "cd /mnt/" + root[0].toLowerCase() + root.slice(2).replace(/\\/g, "/") + " && sh scripts/linux/build-deb.sh"]);
  step("Android", "powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts/windows/build-apk.ps1"]);
}

// ── Check ──
const items = [];
const problems = [];
const today = new Date().toISOString().slice(0, 10);
const tested = (id) => tests[id]?.version === version && tests[id]?.result === "pass" ? tests[id] : null;
const compat = (id, untestedText) => {
  const t = tested(id);
  return t ? { compat: "tested", compatText: `Tested ${t.date}: ${t.what}` } : { compat: "untested", compatText: untestedText };
};
async function fileItem(id, file, fields, verify) {
  const full = path.join(updates, file);
  if (!existsSync(full)) {
    problems.push(`${id}: ${file} is missing`);
    items.push({ id, ...fields, version, status: "not-built" });
    return;
  }
  const st = statSync(full);
  let why = null;
  try { why = await verify(full); } catch (e) { why = `could not be checked: ${e.message.split("\n")[0]}`; }
  if (why) problems.push(`${id}: ${why}`);
  items.push({
    id, ...fields, version, file, url: `/updates/${encodeURIComponent(file)}`, size: st.size, sha256: await sha256(full),
    built: st.mtime.toISOString(), date: st.mtime.toISOString().slice(0, 10), status: why ? "stale" : "verified",
  });
}

// Windows desktop app (Tauri, NSIS)
await fileItem("windows-desktop", `SaveState-Setup-${version}.exe`, {
  title: "SaveState for Windows", summary: "The app for your Windows PC: films, shows, music and games, with controllers.",
  arch: "64-bit (x64)", type: "Installer (.exe)", kind: "installer",
  requirements: "Windows 10 or 11, 64-bit, 4 GB RAM.",
  install: ["Download and open the file.", "If Windows says it protected your PC, choose More info, then Run anyway.", "Follow the steps; SaveState opens when it's done.", "Sign in with your SaveState account."],
  update: "Download the newer version and open it: it installs over the old one and keeps your settings.",
  ...compat("windows-desktop", "Built and checked; not yet tested on another PC"),
}, async (f) => {
  const v = run("powershell", ["-NoProfile", "-Command", `(Get-Item -LiteralPath '${f}').VersionInfo.ProductVersion`]).trim();
  return v.startsWith(version) ? null : `installer says version ${v || "?"}, release is ${version}`;
});

// Windows host: the small setup program and the complete package it installs
const hostZip = `SaveState-Host-${version}.zip`;
await fileItem("windows-host", hostZip, {
  title: "SaveState Host for Windows", summary: "Turn a Windows PC into a SaveState host: your own library, accounts and game streaming for your household.",
  arch: "64-bit (x64)", type: "Complete host package (.zip)", kind: "package",
  requirements: "Windows 10 or 11, 64-bit, 8 GB RAM, 20 GB free disk space, plus room for your films and games.",
  install: ["On the host PC, download SaveState-Host.exe from savestate.co.za/updates/SaveState-Host.exe and run it.", "It downloads this package, checks it, and sets everything up: no commands to type.", "Open http://localhost:3000 on that PC and create the owner account."],
  update: "Hosts update themselves to the newest package; existing films, games, accounts and settings are kept.",
  ...compat("windows-host", "Built and checked; installer not re-tested on a fresh PC for this version"),
}, async (f) => {
  const meta = JSON.parse(readFileSync(path.join(updates, `SaveState-Host-${version}.json`), "utf8"));
  if (meta.file !== hostZip) return `SaveState-Host-${version}.json points at ${meta.file}`;
  const tarExe = path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe");
  const list = run(tarExe, ["-tf", f]);
  const html = run(tarExe, ["-xOf", f, "dist/index.html"]);
  const zipRev = /-r(\d+)\.js/.exec(html)?.[1];
  if (zipRev !== rev) return `carries web r${zipRev}, the site is r${rev}`;
  // Same revision number is not enough: the app itself must be the same file.
  for (const name of readdirSync(path.join(root, "dist", "assets")).filter((n) => /^(NexusApp|NexusBoot|index-[^.]+)-r\d+\.js$/.test(n))) {
    const inZip = execFileSync(tarExe, ["-xOf", f, `dist/assets/${name}`], { maxBuffer: 64 * 1024 * 1024 });
    if (shaOfText(inZip) !== shaOfText(readFileSync(path.join(root, "dist", "assets", name)))) return `carries a different ${name} than dist/`;
  }
  const srv = execFileSync(tarExe, ["-xOf", f, "dist/server.mjs"], { maxBuffer: 256 * 1024 * 1024 });
  if (shaOfText(srv) !== shaOfText(readFileSync(path.join(root, "dist", "server.mjs")))) return "carries a different server build than dist/server.mjs";
  // The cores travel zipped: releases/cores/windows/x86_64/<name>_libretro.dll.zip.
  const cores = list.split(/\r?\n/).filter((l) => /^(\.\/)?releases\/cores\/windows\/x86_64\/[^/]+_libretro\.dll\.zip$/i.test(l)).length;
  const expected = readdirSync(path.join(root, "releases", "cores", "windows", "x86_64")).filter((n) => /_libretro\.dll\.zip$/i.test(n)).length;
  if (!expected || cores !== expected) return `carries ${cores} emulator cores, releases/cores/windows/x86_64 has ${expected}`;
  return null;
});

// Linux desktop app (.deb)
await fileItem("linux-desktop", `savestate_${version}_amd64.deb`, {
  title: "SaveState for Linux", summary: "The app for Ubuntu, Debian, Linux Mint and similar.",
  arch: "64-bit (amd64)", type: "Package (.deb)", kind: "installer",
  requirements: "Ubuntu 22.04 or newer, Debian 12, Linux Mint 21 (64-bit). Other distributions are not supported.",
  install: ["Download the file.", "Open it: your Software app offers to install it (or run: sudo apt install ./savestate_*.deb).", "Find SaveState in your apps menu."],
  update: "Download and open the newer package; it replaces the old one.",
  ...compat("linux-desktop", "Built and checked; tested only on Ubuntu 22.04 under WSL"),
}, async (f) => {
  const v = debField(readFileSync(f), "Version");
  return v === version ? null : `package says version ${v}, release is ${version}`;
});

/** A field of a .deb's control file, read directly (ar → control.tar.gz → control), no dpkg needed. */
function debField(buf, field) {
  if (buf.subarray(0, 8).toString() !== "!<arch>\n") throw new Error("not a .deb");
  for (let off = 8; off + 60 <= buf.length;) {
    const name = buf.subarray(off, off + 16).toString().trim().replace(/\/$/, "");
    const size = Number(buf.subarray(off + 48, off + 58).toString().trim());
    const body = buf.subarray(off + 60, off + 60 + size);
    if (name.startsWith("control.tar")) {
      if (!name.endsWith(".gz")) throw new Error(`${name} is not gzip`);
      const tar = gunzipSync(body);
      for (let t = 0; t + 512 <= tar.length;) {
        const n = tar.subarray(t, t + 100).toString().replace(/\0.*$/s, "");
        const len = parseInt(tar.subarray(t + 124, t + 136).toString().replace(/\0.*$/s, "").trim() || "0", 8);
        if (!n) break;
        if (n.replace(/^\.\//, "") === "control") {
          const text = tar.subarray(t + 512, t + 512 + len).toString();
          return new RegExp(`^${field}:\\s*(.+)$`, "m").exec(text)?.[1].trim() ?? null;
        }
        t += 512 + Math.ceil(len / 512) * 512;
      }
    }
    off += 60 + size + (size % 2);
  }
  return null;
}

// Android
await fileItem("android", `SaveState-${version}.apk`, {
  title: "SaveState for Android", summary: "The app for Android phones, tablets and TV boxes.",
  arch: "arm64 (games), also installs on 32-bit ARM and x86_64", type: "App (.apk)", kind: "installer",
  requirements: "Android 7 or newer.",
  install: ["Download the file on the phone.", "Open it. If Android asks, allow installing apps from your browser.", "Tap Install, then Open, and sign in."],
  update: "Download and open the newer file: it updates the app and keeps your sign-in.",
  ...compat("android", "Built and signed; not yet tested on a phone for this version"),
}, async (f) => {
  const sdk = process.env.ANDROID_HOME || path.join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk");
  const bt = readdirSync(path.join(sdk, "build-tools")).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  const badging = run(path.join(sdk, "build-tools", bt, "aapt2.exe"), ["dump", "badging", f]);
  const v = /versionName='([^']+)'/.exec(badging)?.[1];
  if (v !== version) return `app says version ${v}, release is ${version}`;
  const certs = run("cmd", ["/c", path.join(sdk, "build-tools", bt, "apksigner.bat"), "verify", "--print-certs", f]);
  const cert = /certificate SHA-256 digest: ([0-9a-f]+)/.exec(certs)?.[1];
  const expected = readFileSync(path.join(root, "docs", "release", "android-signing-cert.sha256"), "utf8").trim();
  return cert === expected ? null : `signed with a different key (${cert?.slice(0, 16)}…): existing installs could not update`;
});

// PS Vita (its own version numbers)
const vpk = readdirSync(updates).filter((n) => /^SaveState-Vita-[\d.]+\.vpk$/.test(n)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
if (vpk) {
  const full = path.join(updates, vpk);
  const st = statSync(full);
  items.push({ id: "vita", title: "SaveState for PS Vita", summary: "For a Vita with HENkaku or Ensō.", kind: "installer",
    version: /([\d.]+)\.vpk$/.exec(vpk)[1], file: vpk, url: `/updates/${encodeURIComponent(vpk)}`, size: st.size, sha256: await sha256(full),
    date: st.mtime.toISOString().slice(0, 10), arch: "PS Vita", type: "VPK", status: "verified",
    requirements: "A PS Vita with HENkaku or Ensō and VitaShell.",
    install: ["Copy the VPK to the Vita (VitaShell's USB or FTP mode).", "Open it in VitaShell and install."],
    update: "Install the newer VPK over the old one.", compat: "untested", compatText: "Built; not tested on a real Vita" });
}

// iPhone / iPad and every other browser: the web app itself
const webTested = tested("web");
items.push({ id: "ios-web", kind: "web", title: "SaveState on iPhone and iPad", version, status: "verified", rev: `r${rev}`,
  summary: "Use SaveState in Safari and add it to your Home Screen: it opens full screen like an app.",
  arch: "iOS / iPadOS 16 or newer", type: "Web app", requirements: "Safari on iOS or iPadOS 16 or newer.",
  install: ["Open savestate.co.za in Safari and sign in.", "Tap the Share button (the square with an arrow).", "Tap Add to Home Screen, then Add.", "Open SaveState from its new icon."],
  update: "Nothing to do: it is always the newest version.",
  ...(tested("ios-web") ? compat("ios-web", "") : { compat: "untested", compatText: "Checked in an iPhone-sized browser; not yet on a real iPhone" }) });
items.push({ id: "web", kind: "web", title: "SaveState in your browser", version, status: "verified", rev: `r${rev}`,
  summary: "Nothing to install: open savestate.co.za in Chrome, Edge, Firefox or Safari.",
  arch: "Any", type: "Web app", requirements: "A current browser.", install: ["Open savestate.co.za and sign in."],
  update: "Nothing to do: it is always the newest version.",
  ...(webTested ? compat("web", "") : { compat: "untested", compatText: "Page audits pending for this version" }) });

// ── Report ──
const report = { version, web: `r${rev}`, checked: new Date().toISOString(), items: items.map(({ id, version: v, status, file, size, sha256: s, compat: c }) => ({ id, version: v, status, file, size, sha256: s, compat: c })), problems };
console.log(`SaveState ${version}, web r${rev}`);
for (const it of items) console.log(`  ${it.status.padEnd(9)} ${it.id.padEnd(16)} ${it.file ?? "(web)"}${it.size ? ` ${(it.size / 1024 ** 2).toFixed(1)} MB` : ""} ${it.compat}`);
for (const p of problems) console.log(`  PROBLEM  ${p}`);
writeFileSync(path.join(root, "docs", "release", "last-release-check.json"), JSON.stringify(report, null, 2) + "\n");

if (args.has("--publish")) {
  if (problems.length) { console.log("Not published: fix the problems above first."); process.exit(1); }
  const manifest = { version, web: `r${rev}`, server: version, published: new Date().toISOString(), date: today,
    notes: `SaveState ${version}`, items };
  writeFileSync(path.join(updates, "release-manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  console.log("Published releases/updates/release-manifest.json");
}
process.exit(problems.length ? 1 : 0);
