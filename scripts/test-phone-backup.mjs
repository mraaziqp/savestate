// Phone backup (server/phone-backup.ts) and folder choice (server/storage-places.ts),
// against temporary folders: nothing real is touched.
//   npx tsx scripts/test-phone-backup.mjs
import express from "express";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { mkdtemp, readFile, rm, readdir } from "node:fs/promises";
import { registerPhoneBackup, CHUNK, safeName, monthOf } from "../server/phone-backup.ts";
import { pickFolder, foldersFromEnv } from "../server/storage-places.ts";
import { chooseDownloadFolder } from "../server/downloader.ts";

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

const rootA = await mkdtemp(path.join(os.tmpdir(), "pb-a-"));
const rootB = await mkdtemp(path.join(os.tmpdir(), "pb-b-"));
const app = express();
registerPhoneBackup(app, {
  roots: [rootA, rootB],
  callerOf: async (req) => {
    const u = req.headers["x-test-user"];
    return u ? { authed: true, userId: String(u), username: `user${u}` } : { authed: false };
  },
  log: () => {},
});
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const call = async (user, method, p, body, headers = {}) => {
  const r = await fetch(base + p, { method, headers: { "x-test-user": user, ...(body && !Buffer.isBuffer(body) ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? (Buffer.isBuffer(body) ? body : JSON.stringify(body)) : undefined });
  const ct = r.headers.get("content-type") ?? "";
  return { status: r.status, body: ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
async function backup(user, name, data, opts = {}) {
  const first = sha(data.subarray(0, Math.min(CHUNK, data.length)));
  const s = await call(user, "POST", "/api/phone/mine/start", { name, size: data.length, lastModified: Date.UTC(2025, 6, 4), firstHash: first });
  if (s.status !== 200 || s.body.already) return s;
  for (let i = 0; i < s.body.totalChunks; i++) {
    if (opts.stopAfter != null && i > opts.stopAfter) return s;
    if (s.body.received.includes(i)) continue;
    const piece = data.subarray(i * CHUNK, (i + 1) * CHUNK);
    const r = await call(user, "PUT", `/api/phone/mine/${s.body.uploadId}/chunk?index=${i}`, piece, { "X-Chunk-Sha256": sha(piece) });
    if (r.status !== 200) return r;
  }
  return call(user, "POST", `/api/phone/mine/${s.body.uploadId}/finish`, {});
}

try {
  // Names and months
  check(safeName("../../etc/passwd") === "passwd" && safeName("CON.jpg") === "_CON.jpg" && safeName(".hidden.jpg") === "hidden.jpg", "unsafe names are cleaned");
  check(monthOf(Date.UTC(2025, 6, 4)) === "2025-07" && /^\d{4}-\d{2}$/.test(monthOf("nonsense")), "months from the phone's date, this month if unknown");

  // A 20 MB video in three pieces, saved and checked
  const video = crypto.randomBytes(20 * 1024 * 1024 + 123);
  const r1 = await backup("1", "IMG_0001.MOV", video);
  check(r1.status === 200 && r1.body.verified && r1.body.path === "2025-07/IMG_0001.MOV", `multi-piece video saved and checked (${JSON.stringify(r1.body).slice(0, 120)})`);
  const back = await call("1", "GET", `/api/phone/mine/file?path=${encodeURIComponent("2025-07/IMG_0001.MOV")}`);
  check(Buffer.isBuffer(back.body) && sha(back.body) === sha(video) && r1.body.sha256 === sha(video), "what comes back is byte-for-byte what was sent");

  // Same file again: recognised, not sent
  const r2 = await backup("1", "IMG_0001.MOV", video);
  check(r2.status === 200 && r2.body.already === true, "the same file chosen again is skipped as already saved");

  // A different photo with the same name: both kept
  const r3 = await backup("1", "IMG_0001.MOV", crypto.randomBytes(5000));
  check(r3.status === 200 && r3.body.path === "2025-07/IMG_0001 (2).MOV", "a different file with the same name is kept beside it, never overwriting");

  // A damaged piece is refused
  const photo = crypto.randomBytes(300_000);
  const s = await call("1", "POST", "/api/phone/mine/start", { name: "IMG_0002.HEIC", size: photo.length, firstHash: sha(photo) });
  const bad = Buffer.from(photo); bad[10] ^= 0xff;
  const rBad = await call("1", "PUT", `/api/phone/mine/${s.body.uploadId}/chunk?index=0`, bad, { "X-Chunk-Sha256": sha(photo) });
  check(rBad.status === 400 && rBad.body.retry === true, "a piece damaged on the way is refused and marked to send again");
  const rEarly = await call("1", "POST", `/api/phone/mine/${s.body.uploadId}/finish`, {});
  check(rEarly.status === 409, "finishing with pieces missing is refused");

  // Interrupted, then resumed
  const big = crypto.randomBytes(3 * CHUNK + 7);
  await backup("1", "IMG_0003.MOV", big, { stopAfter: 0 });
  const again = await call("1", "POST", "/api/phone/mine/start", { name: "IMG_0003.MOV", size: big.length, firstHash: sha(big.subarray(0, CHUNK)) });
  check(JSON.stringify(again.body.received) === "[0]", "an interrupted backup resumes from the pieces already received");
  const r4 = await backup("1", "IMG_0003.MOV", big);
  check(r4.body.verified === true, "and finishes, checked");

  // Private: another account sees nothing of user 1's
  const other = await call("2", "GET", "/api/phone/mine");
  const peek = await call("2", "GET", `/api/phone/mine/file?path=${encodeURIComponent("2025-07/IMG_0001.MOV")}`);
  check(other.body.count === 0 && peek.status === 404, "another account can't list or open them");
  const finishOther = await call("2", "POST", `/api/phone/mine/${s.body.uploadId}/finish`, {});
  check(finishOther.status === 404, "another account can't touch an upload in progress");
  const anon = await call("", "GET", "/api/phone/mine");
  check(anon.status === 401, "not signed in: refused");
  const trav = await call("1", "GET", `/api/phone/mine/file?path=${encodeURIComponent("../../u-2/2025-07/x")}`);
  const trav2 = await call("1", "GET", `/api/phone/mine/file?path=${encodeURIComponent("2025-07/../../../etc")}`);
  check(trav.status === 404 && trav2.status === 404, "paths outside one's own folder are refused");

  // Listing
  const mine = await call("1", "GET", "/api/phone/mine?fresh=1");
  check(mine.body.count === 3 && mine.body.files.every((f) => f.verified), `listing shows the 3 saved files, all checked (${mine.body.count})`);

  // Cancel clears the pieces; asking twice for the same finish keeps one good copy
  const cb = crypto.randomBytes(5000), ch = sha(cb);
  const cs = await call("1", "POST", "/api/phone/mine/start", { name: "cancel.jpg", size: cb.length, firstHash: ch });
  await call("1", "PUT", `/api/phone/mine/${cs.body.uploadId}/chunk?index=0`, cb, { "X-Chunk-Sha256": ch });
  await call("2", "POST", `/api/phone/mine/${cs.body.uploadId}/cancel`, {});
  const kept = await call("1", "POST", "/api/phone/mine/start", { name: "cancel.jpg", size: cb.length, firstHash: ch });
  check(kept.body.received?.length === 1, "another account can't cancel an upload");
  await call("1", "POST", `/api/phone/mine/${cs.body.uploadId}/cancel`, {});
  const gone = await call("1", "POST", "/api/phone/mine/start", { name: "cancel.jpg", size: cb.length, firstHash: ch });
  check(gone.body.received?.length === 0, "cancel clears the pieces already sent");
  await call("1", "POST", `/api/phone/mine/${cs.body.uploadId}/cancel`, {});

  // Too big for any disk: refused up front, nothing written
  const huge = await call("1", "POST", "/api/phone/mine/start", { name: "huge.mov", size: 2 ** 52, firstHash: sha(Buffer.from("x")) });
  check(huge.status === 507 && /out of (room|space)/i.test(huge.body.error), "a file with no room anywhere is refused up front");

  // No pieces left behind
  const left = [...await readdir(path.join(rootA, ".incoming")).catch(() => []), ...await readdir(path.join(rootB, ".incoming")).catch(() => [])];
  check(left.length === 1, `only the deliberately unfinished upload is still in progress (${left.length})`);

  // ── Folder choice ──
  const free = { "G:\\dl": 134e9, "K:\\dl": 1e9, "F:\\dl": 36e9, "H:\\dl": null };
  const measure = async (f) => free[f];
  check((await pickFolder(Object.keys(free), 0, 10e9, measure))?.folder === "G:\\dl", "pickFolder: the folder with most room");
  check((await pickFolder(["K:\\dl", "F:\\dl"], 30e9, 10e9, measure)) === null, "pickFolder: none when nothing has room");
  check((await chooseDownloadFolder("K:\\dl", Object.keys(free), measure))?.folder === "G:\\dl", "downloads on full K: switch to G:");
  check((await chooseDownloadFolder("K:\\dl", ["K:\\dl", "F:\\dl"], measure)) === null, "no switch when no other disk has 50 GB free");
  check((await chooseDownloadFolder("G:\\dl", ["G:\\other", "K:\\dl"], measure)) === null, "no switch to another folder on the same disk");
  check(JSON.stringify(foldersFromEnv(" G:\\a ; ;K:\\b;g:\\A")) === JSON.stringify(["G:\\a", "K:\\b"]), "folder lists: blanks and repeats dropped");
} finally {
  server.close();
  await rm(rootA, { recursive: true, force: true });
  await rm(rootB, { recursive: true, force: true });
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
