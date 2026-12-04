// Phone Backup manage routes: thumbnails (HEIC + video), rename, delete to the
// bin, restore, purge, and that one person can't reach another's files.
// Run: node scripts/test-phone-backup-manage.mjs <ffmpeg path> <sample.heic> [sample.mp4]
import { build } from "esbuild";
import express from "express";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const [ffmpeg, heicFile, videoFile] = process.argv.slice(2);
const tmp = await mkdtemp(path.join(os.tmpdir(), "pbm-"));
const out = path.resolve(".test-pb-manage.mjs");
await build({ entryPoints: ["server/phone-backup.ts"], bundle: true, platform: "node", format: "esm", packages: "external", outfile: out, logLevel: "error" });
const { registerPhoneBackup } = await import(pathToFileURL(out).href);

const roots = [path.join(tmp, "a"), path.join(tmp, "b")];
const app = express();
registerPhoneBackup(app, {
  roots,
  callerOf: async (req) => { const u = req.headers["x-user"]; return u ? { authed: true, userId: String(u), username: String(u) } : null; },
  log: () => {},
  ffmpeg: async () => ffmpeg || null,
});
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (user, method, url, body, headers = {}) => {
  const r = await fetch(base + url, { method, headers: { "x-user": user, ...(body && !(body instanceof Uint8Array) ? { "content-type": "application/json" } : {}), ...headers }, body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, type, data: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
async function upload(user, name, bytes) {
  const s = await call(user, "POST", "/api/phone/mine/start", { name, size: bytes.length, firstHash: sha(bytes.subarray(0, 8 * 1024 * 1024)), lastModified: Date.parse("2026-03-10") });
  if (s.data.already) return s.data.path;
  for (let i = 0; i < s.data.totalChunks; i++) {
    const piece = bytes.subarray(i * s.data.chunkSize, (i + 1) * s.data.chunkSize);
    await call(user, "PUT", `/api/phone/mine/${s.data.uploadId}/chunk?index=${i}`, new Uint8Array(piece), { "x-chunk-sha256": sha(piece) });
  }
  const f = await call(user, "POST", `/api/phone/mine/${s.data.uploadId}/finish`, {});
  return f.data.path;
}

let pass = 0, fail = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); ok ? pass++ : fail++; };
const isJpeg = (b) => Buffer.isBuffer(b) && b[0] === 0xff && b[1] === 0xd8;

const heic = await readFile(heicFile);
const p1 = await upload("wife", "IMG_0001.HEIC", heic);
check(p1 === "2026-03/IMG_0001.HEIC", `HEIC saved as ${p1}`);
let list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
check(list.count === 1 && list.thumbs === true && Array.isArray(list.bin), "list shows it, thumbnails on, bin present");

const t = await call("wife", "GET", `/api/phone/mine/thumb?path=${encodeURIComponent(p1)}`);
check(t.status === 200 && isJpeg(t.data), `HEIC thumbnail is a JPEG (${t.data.length} bytes)`);
const tl = await call("wife", "GET", `/api/phone/mine/thumb?path=${encodeURIComponent(p1)}&size=l`);
check(tl.status === 200 && isJpeg(tl.data) && tl.data.length > t.data.length, "large view is a bigger JPEG");

if (videoFile) {
  const pv = await upload("wife", "clip.mp4", await readFile(videoFile));
  const tv = await call("wife", "GET", `/api/phone/mine/thumb?path=${encodeURIComponent(pv)}`);
  check(tv.status === 200 && isJpeg(tv.data), "video thumbnail is a JPEG");
}

// Someone else can't see, preview, rename or delete it.
check((await call("other", "GET", "/api/phone/mine?fresh=1")).data.count === 0, "another account sees none of her files");
check((await call("other", "GET", `/api/phone/mine/thumb?path=${encodeURIComponent(p1)}`)).status === 404, "another account can't preview it");
check((await call("other", "POST", "/api/phone/mine/rename", { path: p1, name: "x" })).status === 404, "another account can't rename it");
await call("other", "POST", "/api/phone/mine/delete", { paths: [p1] });
check((await call("wife", "GET", "/api/phone/mine?fresh=1")).data.files.some((f) => f.path === p1), "another account's delete did nothing");
check((await call("", "GET", "/api/phone/mine")).status === 401, "signed out: refused");
check((await call("wife", "GET", `/api/phone/mine/thumb?path=${encodeURIComponent("../../a/wife/2026-03/IMG_0001.HEIC")}`)).status === 404, "path tricks refused");
const evil = await call("wife", "POST", "/api/phone/mine/rename", { path: p1, name: "../../evil" });
check(evil.data.path === "2026-03/evil.HEIC", `a name with folders in it stays in her folder (${evil.data.path})`);

// Rename keeps the extension and the "checked" mark.
const rn = await call("wife", "POST", "/api/phone/mine/rename", { path: evil.data.path, name: "Beach day" });
check(rn.data.ok && rn.data.name === "Beach day.HEIC", `renamed to ${rn.data.name}`);
list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
const renamed = list.files.find((f) => f.name === "Beach day.HEIC");
check(!!renamed && renamed.verified, "still marked saved and checked after rename");
const again = await call("wife", "POST", "/api/phone/mine/start", { name: "IMG_0001.HEIC", size: heic.length, firstHash: sha(heic.subarray(0, 8 * 1024 * 1024)) });
check(again.data.already === true, "the same photo chosen again is recognised as already saved");

// Delete → bin → restore → delete → purge.
const del = await call("wife", "POST", "/api/phone/mine/delete", { paths: [renamed.path] });
list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
check(del.data.moved === 1 && !list.files.some((f) => f.path === renamed.path) && list.bin.length === 1, "delete moves it to Recently deleted");
check(list.bin[0].expires - list.bin[0].at === 30 * 86400000, "kept 30 days");
const bt = await call("wife", "GET", `/api/phone/mine/thumb?bin=${list.bin[0].id}`);
check(bt.status === 200 && isJpeg(bt.data), "deleted item still has a preview");
check((await call("other", "GET", `/api/phone/mine/thumb?bin=${list.bin[0].id}`)).status === 404, "another account can't preview her bin");
const rs = await call("wife", "POST", "/api/phone/mine/restore", { ids: [list.bin[0].id] });
list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
check(rs.data.restored === 1 && list.files.some((f) => f.path === renamed.path && f.verified) && list.bin.length === 0, "put back where it was, still checked");
await call("wife", "POST", "/api/phone/mine/delete", { paths: [renamed.path] });
list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
check((await call("other", "POST", "/api/phone/mine/purge", { all: true })).data.deleted === 0, "another account can't empty her bin");
const pg = await call("wife", "POST", "/api/phone/mine/purge", { ids: [list.bin[0].id] });
list = (await call("wife", "GET", "/api/phone/mine?fresh=1")).data;
check(pg.data.deleted === 1 && list.bin.length === 0, "deleted for good");
const fresh = await call("wife", "POST", "/api/phone/mine/start", { name: "IMG_0001.HEIC", size: heic.length, firstHash: sha(heic.subarray(0, 8 * 1024 * 1024)) });
check(!fresh.data.already, "after deleting for good, the photo can be backed up again");

server.close();
await rm(tmp, { recursive: true, force: true }); await rm(out, { force: true });
console.log(fail ? `${fail} FAILED, ${pass} passed` : `all ${pass} checks passed`);
process.exit(fail ? 1 : 0);
