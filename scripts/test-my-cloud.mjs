// My Cloud: folders, documents, allowances, second copies and disk recovery,
// and the rules for free places and selling storage.
// Run: node scripts/test-my-cloud.mjs   (two temp folders on two different disks)
import { build } from "esbuild";
import express from "express";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { mkdtemp, readdir, rm, mkdir, readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const outs = ["phone-backup", "cloud-plan"].map((n) => [n, path.resolve(`.test-${n}.mjs`)]);
for (const [n, o] of outs) await build({ entryPoints: [`server/${n}.ts`], bundle: true, platform: "node", format: "esm", packages: "external", outfile: o, logLevel: "error" });
const { registerPhoneBackup } = await import(pathToFileURL(outs[0][1]).href);
const { createCloudPlan, placesLeft } = await import(pathToFileURL(outs[1][1]).href);
const A = await mkdtemp(path.join(os.tmpdir(), "cloud-a-"));
const B = await mkdtemp(path.join(path.resolve("."), ".test-cloud-b-"));
const MB = 1024 * 1024;
const quota = { ann: 3 * MB, bob: 50 * MB, big: 50 * MB, none: 0 };
const app = express();
const cloud = registerPhoneBackup(app, {
  roots: [A, B], log: () => {},
  callerOf: async (req) => (req.headers["x-user"] ? { authed: true, userId: String(req.headers["x-user"]), username: String(req.headers["x-user"]) } : null),
  allowance: async (c) => ({ quotaBytes: quota[c.userId] ?? 0, maxFileBytes: 20 * MB }),
});
const server = app.listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const call = async (u, method, url, body, headers = {}) => {
  const raw = body instanceof Uint8Array;
  const r = await fetch(base + url, { method, headers: { "x-user": u, ...(body && !raw ? { "content-type": "application/json" } : {}), ...headers }, body: raw ? body : body ? JSON.stringify(body) : undefined });
  const t = r.headers.get("content-type") ?? "";
  return { status: r.status, h: r.headers, data: t.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const post = (u, url, b) => call(u, "POST", `/api/phone/mine/${url}`, b);
const list = async (u) => (await call(u, "GET", "/api/phone/mine?fresh=1")).data;
async function put(u, name, bytes, folder) {
  const s = await post(u, "start", { name, size: bytes.length, folder, firstHash: sha(bytes.subarray(0, 8 * MB)) });
  if (s.status !== 200 || s.data.already) return s;
  for (let i = 0; i < s.data.totalChunks; i++) { const p = bytes.subarray(i * 8 * MB, (i + 1) * 8 * MB); await call(u, "PUT", `/api/phone/mine/${s.data.uploadId}/chunk?index=${i}`, new Uint8Array(p), { "x-chunk-sha256": sha(p) }); }
  return post(u, `${s.data.uploadId}/finish`, {});
}
let pass = 0, fail = 0;
const check = (ok, what, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${JSON.stringify(extra)}`}`); ok ? pass++ : fail++; };
const rnd = (n) => crypto.randomBytes(n);

// Folders and documents
check((await post("bob", "folder", { folder: "Work/2026" })).status === 200, "make a folder inside a folder");
const cv = rnd(5000);
const up = await put("bob", "cv.pdf", cv, "Work/2026");
check(up.data.path === "Files/Work/2026/cv.pdf" && up.data.verified, "a document goes into its folder, checked", up.data);
let l = await list("bob");
check(l.folders.join() === "Work,Work/2026" && l.files[0].folder === "Work/2026" && l.files[0].kind === "file", "listed with its folder", l.folders);
let f = await call("bob", "GET", "/api/phone/mine/file?path=Files/Work/2026/cv.pdf");
check(f.status === 200 && f.data.equals(cv) && f.h.get("content-type") === "application/pdf", "opens, byte for byte");
check((await call("ann", "GET", "/api/phone/mine/file?path=Files/Work/2026/cv.pdf")).status === 404, "another account can't open it");
await put("bob", "page.html", Buffer.from("<script>alert(1)</script>"), "");
f = await call("bob", "GET", "/api/phone/mine/file?path=Files/page.html");
check(/^attachment/.test(f.h.get("content-disposition")) && f.h.get("content-type") === "application/octet-stream", "an uploaded web page downloads, never runs");
for (const bad of ["../x", "a/../../b", ".hidden", "C:", "a\\b", "con"]) check((await post("bob", "folder", { folder: bad })).status === 400, `folder name refused: ${bad}`);
for (const bad of ["Files/../../u-ann/x", "Files/.deleted/x", "../A/x", "Files//cv.pdf", "Files"]) check((await call("bob", "GET", `/api/phone/mine/file?path=${encodeURIComponent(bad)}`)).status === 404, `path refused: ${bad}`);
const photo = rnd(4000); const ph = await put("bob", "a.jpg", photo);
check(/^\d{4}-\d{2}\/a\.jpg$/.test(ph.data.path), "a photo still files itself by month", ph.data);
check((await post("bob", "move", { paths: [ph.data.path, "Files/page.html"], folder: "Work" })).data.moved === 2, "move two things into a folder");
l = await list("bob");
check(l.files.filter((x) => x.folder === "Work").length === 2 && l.files.every((x) => x.verified), "moved, and still marked checked");
check((await post("bob", "rename", { path: "Files/Work/page.html", name: "notes" })).data.path === "Files/Work/notes.html", "rename inside a folder");
check((await post("bob", "folder/remove", { folder: "Work" })).status === 409, "a folder with files isn't removed");
check((await post("ann", "folder/remove", { folder: "Work" })).data.ok && (await list("bob")).folders.length === 2, "another account can't remove it");

// Same name after deleting: the old one's fingerprint stays its own
await post("bob", "delete", { paths: ["Files/Work/a.jpg"] });
const second = rnd(4100); await put("bob", "a.jpg", second, "Work");
await cloud.syncCopies("u-bob");
l = await list("bob");
await post("bob", "purge", { ids: [l.bin[0].id] });
l = await list("bob");
check(l.files.find((x) => x.path === "Files/Work/a.jpg")?.verified, "deleting an old a.jpg for good leaves the new a.jpg checked");

// Allowance
check((await put("ann", "one.bin", rnd(2 * MB), "")).status === 200, "inside the allowance: saved");
let over = await put("ann", "two.bin", rnd(2 * MB), "");
check(over.status === 413 && over.data.quota, "over the allowance: refused", over);
check((await call("ann", "GET", "/api/phone/mine/file?path=Files/one.bin")).status === 200, "what was saved still opens");
await post("ann", "delete", { paths: ["Files/one.bin"] });
check((await put("ann", "three.bin", rnd(2 * MB), "")).status === 413, "Recently deleted still counts");
await post("ann", "purge", { all: true });
const racers = await Promise.all([1, 2, 3].map(() => { const b = rnd(2 * MB); return post("ann", "start", { name: "r.bin", size: b.length, folder: "", firstHash: sha(b) }); }));
check(racers.filter((r) => r.status === 200).length === 1, "three at once can't share the last of the space", racers.map((r) => r.status));
quota.ann = MB / 2;
check((await put("ann", "y", rnd(MB), "")).status === 413 && (await put("bob", "x", rnd(10), "")).status === 200, "a smaller plan stops uploads, for that account only");
check((await put("none", "x", rnd(10), "")).status === 413, "no allowance: refused");
check((await put("big", "x", rnd(21 * MB), "")).data.tooBig === true, "a file over the plan's size limit is refused");

// Second copies and a lost disk
await cloud.syncCopies("u-bob");
let o = await cloud.overview();
const bob = o.people.find((p) => p.owner === "u-bob");
check(o.secondCopies && bob.copies.copied === bob.copies.total && bob.copies.total === (await list("bob")).count, "every file has a second copy on the other disk", bob);
const before = (await list("bob")).files.map((x) => x.path).sort();
const home = (await readdir(A)).includes("u-bob") && (await readdir(path.join(A, "u-bob"))).includes("Files") ? A : B;
await rm(home, { recursive: true, force: true }); await mkdir(home);
check((await list("bob")).count < before.length, "a disk dies and is swapped for an empty one");
await cloud.syncCopies("u-bob");
const rec = await cloud.recover();
l = await list("bob");
check(rec.restored > 0 && JSON.stringify(l.files.map((x) => x.path).sort()) === JSON.stringify(before), `recovery puts back all ${before.length} files where they were`, [rec, l.files.map((x) => x.path), before]);
f = await call("bob", "GET", "/api/phone/mine/file?path=Files/Work/2026/cv.pdf");
check(f.data.equals(cv) && l.files.every((x) => x.verified), "byte for byte, and marked checked");
check((await cloud.recover()).restored === 0, "running recovery again changes nothing");
await post("bob", "delete", { paths: l.files.map((x) => x.path) }); await post("bob", "purge", { all: true });
let left = 0; for (const r of [A, B]) left += (await readdir(path.join(r, ".copies", "u-bob")).catch(() => [])).filter((n) => n.length === 64).length;
check(left === 0, "deleted for good means the second copies go too", left);

// Free places, and selling storage
const GB = 1024 ** 3;
check(placesLeft(36 * GB, 2, 0) === 18 && placesLeft(36 * GB, 2, 36) === 0 && placesLeft(5 * GB, 2, 10) === 0 && placesLeft(36 * GB, 0, 0) === 0, "free places follow real disk space");
const grants = new Map([["old", 50]]);
let usable = 4 * GB; let tiers = [];
const dir = await mkdtemp(path.join(os.tmpdir(), "cloud-p-"));
const plan = createCloudPlan({ persistDir: dir, log: () => {}, recover: async () => ({ restored: 0 }), tiers: () => tiers,
  tierOf: (c) => c.tier ?? { id: "free", storageLimitGb: null }, overview: async () => ({ usableBytes: usable, secondCopies: true, people: [] }),
  query: async (q, p) => {
    if (/ALTER TABLE/.test(q)) return [];
    if (/sum\(gb\),0/.test(q)) return [{ n: [...grants].filter(([k]) => k !== "old").reduce((n, [, g]) => n + g, 0) }];
    if (/^SELECT gb/.test(q)) return grants.has(p[0]) ? [{ gb: grants.get(p[0]) }] : [];
    if (/^INSERT/.test(q)) { grants.set(p[0], p[1]); return [{}]; }
    return [];
  } });
const q = async (c) => (await plan.allowance(c)).quotaBytes / GB;
const three = await Promise.all(["n1", "n2", "n3"].map((userId) => q({ userId })));
check(three.filter((x) => x === 2).length === 2 && three.filter((x) => x === 0).length === 1, "room for two free places: the third waits", three);
check((await q({ userId: "old" })) === 50, "an allowance given before is kept");
check((await q({ userId: "old", tier: { id: "plus", storageLimitGb: 100 } })) === 100, "a plan's storage replaces a smaller free one");
const padm = express(); plan.register(padm); const ps = padm.listen(0);
const set = (b) => fetch(`http://127.0.0.1:${ps.address().port}/api/admin/cloud/settings`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
const paid = { id: "plus", name: "Plus", priceCents: 4900, isPublic: true, storageLimitGb: 100 };
check(plan.saleBlock(paid) !== null && plan.saleBlock({ ...paid, storageLimitGb: null }) === null && plan.saleBlock({ ...paid, storageLimitGb: null, isPublic: false }) !== null, "storage plans and hidden plans can't be bought");
tiers = [paid];
check((await set({ sellStorage: true })).status === 409, "storage can't go on sale without the disk space for it");
usable = 200 * GB;
check((await set({ sellStorage: true })).status === 200 && plan.saleBlock(paid) === null, "with the space, the owner can switch it on");
check((await set({ freeGb: -1 })).status === 400 && JSON.parse(await readFile(path.join(dir, "cloud-settings.json"), "utf8")).sellStorage === true, "bad numbers refused, settings saved");

ps.close(); server.close();
for (const d of [A, B, dir, ...outs.map((x) => x[1])]) await rm(d, { recursive: true, force: true });
console.log(fail ? `${fail} FAILED, ${pass} passed` : `all ${pass} checks passed`);
process.exit(fail ? 1 : 0);
