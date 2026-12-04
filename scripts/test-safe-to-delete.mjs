// "Remove them" in Fix My Library (server/library-health.ts removeSafe):
// runs the real code against stand-in Sonarr/Radarr and qBittorrent servers
// and throwaway files, and checks that only downloads whose every video is in
// the library at the same size are ever deleted. Nothing real is touched.
//   npx tsx scripts/test-safe-to-delete.mjs
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { mkdtemp, mkdir, rm, truncate, writeFile, unlink } from "node:fs/promises";
import { createLibraryHealth } from "../server/library-health.ts";

const MB = 1024 * 1024;
const tmp = await mkdtemp(path.join(os.tmpdir(), "safe-del-"));
const dl = path.join(tmp, "downloads");
const lib = path.join(tmp, "library");
await mkdir(dl, { recursive: true }); await mkdir(lib, { recursive: true });
const file = async (p, size) => { await mkdir(path.dirname(p), { recursive: true }); await writeFile(p, ""); await truncate(p, size); return p; };

// name → { torrent, files (in the download), imported (library paths), queued, app }
const H = (c) => c.repeat(40);
const cases = {
  A: { why: "film, imported, same size", expect: true, cat: "radarr", files: [["A.mkv", 40 * MB]], lib: [["Films/A.mkv", 40 * MB]] },
  B: { why: "pack, only 1 of 2 episodes imported", expect: false, cat: "tv-sonarr", files: [["B/E01.mkv", 50 * MB], ["B/E02.mkv", 51 * MB]], lib: [["TV/B/E01.mkv", 50 * MB]] },
  C: { why: "library copy missing", expect: false, cat: "tv-sonarr", files: [["C.mkv", 40 * MB]], lib: [["TV/C.mkv", 40 * MB, "missing"]] },
  D: { why: "library copy a different size", expect: false, cat: "tv-sonarr", files: [["D.mkv", 40 * MB]], lib: [["TV/D.mkv", 39 * MB]] },
  E: { why: "still in Sonarr's queue", expect: false, cat: "tv-sonarr", files: [["E.mkv", 40 * MB]], lib: [["TV/E.mkv", 40 * MB]], queued: true },
  F: { why: "not finished downloading", expect: false, cat: "tv-sonarr", files: [["F.mkv", 40 * MB]], lib: [["TV/F.mkv", 40 * MB]], progress: 0.5 },
  G: { why: "'library copy' is the download's own file", expect: false, cat: "radarr", files: [["G.mkv", 40 * MB]], lib: [], importOwn: true },
  H: { why: "not a TV or film download (games)", expect: false, cat: "games", files: [["H.mkv", 40 * MB]], lib: [["TV/H.mkv", 40 * MB]] },
  I: { why: "pack with a sample, both episodes imported", expect: true, cat: "tv-sonarr", files: [["I/E01.mkv", 50 * MB], ["I/E02.mkv", 52 * MB], ["I/Sample/i-sample.mkv", 35 * MB]], lib: [["TV/I/E01.mkv", 50 * MB], ["TV/I/E02.mkv", 52 * MB]] },
  J: { why: "never imported", expect: false, cat: "tv-sonarr", files: [["J.mkv", 40 * MB]], lib: [] },
};
const torrents = [];
const history = {};
for (const [k, c] of Object.entries(cases)) {
  const hash = H(k.toLowerCase());
  const top = c.files[0][0].includes("/") ? c.files[0][0].split("/")[0] : c.files[0][0];
  for (const [n, s] of c.files) await file(path.join(dl, n), s);
  const imported = [];
  for (const [n, s, flag] of c.lib) { const p = path.join(lib, n); if (flag !== "missing") await file(p, s); imported.push(p); }
  if (c.importOwn) imported.push(path.join(dl, c.files[0][0]));
  torrents.push({ hash, name: top, category: c.cat, progress: c.progress ?? 1, save_path: dl, content_path: path.join(dl, top), size: c.files.reduce((n, f) => n + f[1], 0), state: "stoppedUP" });
  history[hash.toUpperCase()] = imported.map((p) => ({ eventType: "downloadFolderImported", data: { importedPath: p } }));
  c.hash = hash;
}

const deleted = [];
const json = (res, body) => { res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x");
  if (u.pathname === "/api/v3/queue") return json(res, { records: Object.values(cases).filter((c) => c.queued).map((c) => ({ downloadId: c.hash.toUpperCase() })) });
  if (u.pathname === "/api/v3/history") return json(res, { records: history[u.searchParams.get("downloadId")] ?? [] });
  if (u.pathname === "/api/v2/torrents/info") return json(res, torrents);
  if (u.pathname === "/api/v2/app/preferences") return json(res, { save_path: dl });
  if (u.pathname === "/api/v2/torrents/files") {
    const c = Object.values(cases).find((x) => x.hash === u.searchParams.get("hash"));
    return json(res, (c?.files ?? []).map(([n, s]) => ({ name: n, size: s })));
  }
  if (u.pathname === "/api/v2/torrents/delete") {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { const p = new URLSearchParams(b); deleted.push({ hashes: p.get("hashes").split("|"), deleteFiles: p.get("deleteFiles") }); res.end("Ok."); });
    return;
  }
  json(res, []);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;

const lh = createLibraryHealth({
  persistDir: tmp,
  loadArr: async () => ({ sonarrUrl: base, sonarrApiKey: "k", radarrUrl: base, radarrApiKey: "k" }),
  loadQbt: async () => ({ host: base }), qbtLogin: async () => "",
  log: () => {},
});

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };
try {
  // 1. Asking to remove every download: only the safe ones go.
  const all = Object.values(cases).map((c) => c.hash);
  const r = await lh.removeSafe(all);
  const gone = new Set(deleted.flatMap((d) => d.hashes));
  for (const [k, c] of Object.entries(cases)) check(gone.has(c.hash) === c.expect, `${k}: ${c.why} → ${c.expect ? "removed" : "kept"}`);
  check(deleted.length === 1 && deleted[0].deleteFiles === "true", "one delete request to qBittorrent, for the safe ones only");
  // A film and a pack: each listed in the result
  check(r.removed.length === 2, `result names ${r.removed.length} removed downloads`);

  // 2. Checked again at the moment of removing: a library file that vanished since the report blocks it.
  deleted.length = 0;
  await unlink(path.join(lib, "Films/A.mkv"));
  await lh.removeSafe([cases.A.hash]);
  check(deleted.length === 0, "A's library copy deleted after the report: A is no longer removed");

  // 3. Hashes not asked for are never removed.
  deleted.length = 0;
  await lh.removeSafe([cases.B.hash]);
  check(deleted.length === 0, "asking only for an unsafe download removes nothing");
  await lh.removeSafe([]);
  check(deleted.length === 0, "asking for nothing removes nothing");
} finally {
  server.close();
  await rm(tmp, { recursive: true, force: true });
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
