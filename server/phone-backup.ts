/**
 * Phone backup: a person's own photos and videos, kept on the host so they
 * can be deleted from the phone.
 *
 * Built for "I deleted it from my phone because SaveState said it was safe":
 *
 *   - Private. Each account (or household profile) has its own folder; the
 *     routes only ever read or write the caller's own folder. Nobody else in
 *     the app can list or open them (the host's owner can still open the
 *     folder on the PC itself).
 *   - Verified. The phone sends a SHA-256 fingerprint with every 8 MB piece;
 *     a piece that doesn't match is refused. When the file is put together,
 *     the server reads it back from disk and checks every piece again. Only
 *     then is the file reported as saved.
 *   - Never overwrites. Two different photos called IMG_0001.HEIC (iPhone
 *     numbers wrap at 9999) are both kept.
 *   - No duplicates. A file already saved (same size and same first piece)
 *     is recognised and skipped, so choosing the whole camera roll again
 *     only sends what is new; that is also how an interrupted backup resumes.
 *   - Room. Several folders on different disks can be listed
 *     (NEXUS_PHONE_BACKUP_DIRS); each new file goes to the one with the most
 *     free space, always leaving RESERVE free. When none has room the phone
 *     is told plainly and nothing is half-written.
 *
 * Layout: <root>/<owner>/<YYYY-MM>/<name>, a .fingerprints.jsonl per owner per
 * root, and <root>/.incoming/<uploadId>/ for pieces in transit.
 */
import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile, appendFile, unlink, open } from "node:fs/promises";
import { execFile } from "node:child_process";
import { pickFolder, measureAll } from "./storage-places.ts";

export const CHUNK = 8 * 1024 * 1024;
const RESERVE = 10 * 1024 ** 3;
const STALE_MS = 7 * 24 * 3600 * 1000;
const INCOMING = ".incoming";
const PRINTS = ".fingerprints.jsonl";
const TRASH = ".deleted";
const THUMBS = ".thumbs";
const BIN_MS = 30 * 24 * 3600 * 1000;

const TYPES: Record<string, string> = {
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".gif": "image/gif", ".webp": "image/webp",
  ".heic": "image/heic", ".heif": "image/heif", ".avif": "image/avif", ".dng": "image/x-adobe-dng",
  ".mov": "video/quicktime", ".mp4": "video/mp4", ".m4v": "video/mp4", ".3gp": "video/3gpp", ".webm": "video/webm",
};
export const kindOf = (name: string) => {
  const t = TYPES[path.extname(name).toLowerCase()] ?? "";
  return t.startsWith("image/") ? "photo" : t.startsWith("video/") ? "video" : "file";
};

/** A file name from a phone, made safe: no folders, no hidden or reserved names. */
export function safeName(raw: unknown): string {
  let n = path.basename(String(raw ?? "").replace(/\\/g, "/")).normalize("NFC")
    .replace(/[\u0000-\u001f<>:"/\\|?*]/g, "_").trim().replace(/[. ]+$/, "").replace(/^\.+/, "");
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = `_${n}`;
  return n.slice(0, 180) || "file";
}

/** "2026-11" from a phone's lastModified (ms), or this month. */
export function monthOf(ms: unknown): string {
  const d = new Date(Number(ms));
  const ok = Number.isFinite(d.getTime()) && d.getFullYear() >= 1990 && d.getTime() <= Date.now() + 86400000;
  const w = ok ? d : new Date();
  return `${w.getFullYear()}-${String(w.getMonth() + 1).padStart(2, "0")}`;
}

/** "Lecture.mp4" → "Lecture (2).mp4" until `taken` says it is free. */
export async function freeName(name: string, taken: (n: string) => Promise<boolean>): Promise<string> {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  let out = name;
  for (let n = 2; await taken(out); n++) out = `${stem} (${n})${ext}`;
  return out;
}

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

type Who = { owner: string; label: string } | null;
export type PhoneBackupDeps = {
  /** Folders to keep backups in, best first for reading; new files go where there is most room. */
  roots: string[];
  /** The signed-in caller (server/access.ts callerOf). */
  callerOf: (req: express.Request) => Promise<any>;
  log: (level: string, msg: string) => void;
  /** ffmpeg, for thumbnails (HEIC photos, videos); none means no thumbnails. */
  ffmpeg?: () => Promise<string | null>;
};

type Print = { path: string; size: number; first: string; sha256: string; at: number };

export function registerPhoneBackup(app: express.Express, deps: PhoneBackupDeps) {
  const roots = deps.roots.map((r) => path.resolve(r));

  async function who(req: express.Request): Promise<Who> {
    const c = await deps.callerOf(req).catch(() => null);
    if (!c?.authed || c.stale) return null;
    const raw = c.profile ? `p-${c.profile.id}` : c.userId ? `u-${c.userId}` : c.host ? "host" : "";
    const owner = String(raw).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
    return owner ? { owner, label: c.profile?.name ?? c.username ?? owner } : null;
  }
  const guard = (h: (req: express.Request, res: express.Response, w: { owner: string; label: string }) => Promise<unknown>) =>
    async (req: express.Request, res: express.Response) => {
      try {
        const w = await who(req);
        if (!w) return res.status(401).json({ error: "Please sign in" });
        await h(req, res, w);
      } catch (e: any) {
        if (!res.headersSent) res.status(500).json({ error: String(e?.message ?? e) });
      }
    };

  // ── What an owner has saved (all roots), cached briefly ──
  type Item = { path: string; name: string; month: string; size: number; mtime: number; kind: string; root: string; verified: boolean };
  const cache = new Map<string, { at: number; items: Item[]; prints: Map<string, Print> }>();
  async function saved(owner: string, fresh = false) {
    const hit = cache.get(owner);
    if (hit && !fresh && Date.now() - hit.at < 30_000) return hit;
    const items: Item[] = [];
    const prints = new Map<string, Print>();
    const verifiedPaths = new Set<string>();
    for (const root of roots) {
      const base = path.join(root, owner);
      for (const line of (await readFile(path.join(base, PRINTS), "utf8").catch(() => "")).split("\n")) {
        try { const p = JSON.parse(line) as Print; prints.set(`${p.size}:${p.first}`, p); verifiedPaths.add(p.path); } catch { /* blank or torn line */ }
      }
      for (const month of await readdir(base).catch(() => [] as string[])) {
        if (!/^\d{4}-\d{2}$/.test(month)) continue;
        for (const name of await readdir(path.join(base, month)).catch(() => [] as string[])) {
          if (name.startsWith(".")) continue;
          const st = await stat(path.join(base, month, name)).catch(() => null);
          if (!st?.isFile()) continue;
          const rel = `${month}/${name}`;
          items.push({ path: rel, name, month, size: st.size, mtime: st.mtimeMs, kind: kindOf(name), root, verified: verifiedPaths.has(rel) });
        }
      }
    }
    items.sort((a, b) => b.month.localeCompare(a.month) || b.mtime - a.mtime);
    const out = { at: Date.now(), items, prints };
    cache.set(owner, out);
    return out;
  }
  /** Where a saved file of this owner lives, or null. */
  async function locate(owner: string, rel: string): Promise<string | null> {
    const m = /^(\d{4}-\d{2})\/([^/\\]+)$/.exec(rel);
    if (!m || m[2].startsWith(".") || safeName(m[2]) !== m[2]) return null;
    for (const root of roots) {
      const p = path.join(root, owner, m[1], m[2]);
      if (await stat(p).then((s) => s.isFile(), () => false)) return p;
    }
    return null;
  }

  // ── List ──
  app.get("/api/phone/mine", guard(async (req, res, w) => {
    const s = await saved(w.owner, req.query.fresh === "1");
    const places = await measureAll(roots);
    const best = places.reduce((n, p) => Math.max(n, (p.free ?? 0) - RESERVE), 0);
    res.json({
      owner: w.label, count: s.items.length, bytes: s.items.reduce((n, i) => n + i.size, 0),
      roomBytes: Math.max(0, best), chunkSize: CHUNK,
      files: s.items.slice(0, Math.min(20000, Number(req.query.limit) || 20000)).map(({ root: _r, ...i }) => i),
      bin: (await binOf(w.owner)).map(({ root: _r, file: _f, ...b }) => ({ ...b, expires: b.at + BIN_MS })),
      thumbs: !!(await deps.ffmpeg?.().catch(() => null)),
    });
  }));

  // ── Start (or resume) one file ──
  const idOf = (owner: string, size: number, first: string) => sha(Buffer.from(`${owner}|${size}|${first}`)).slice(0, 32);
  const tmpDir = (root: string, id: string) => path.join(root, INCOMING, id);
  async function findIncoming(id: string): Promise<{ root: string; meta: any } | null> {
    for (const root of roots) {
      const meta = await readFile(path.join(tmpDir(root, id), "meta.json"), "utf8").then(JSON.parse, () => null);
      if (meta) return { root, meta };
    }
    return null;
  }
  async function receivedPieces(dir: string, total: number): Promise<number[]> {
    const have = new Set(await readdir(dir).catch(() => [] as string[]));
    const got: number[] = [];
    for (let i = 0; i < total; i++) if (have.has(`${i}.part`) && have.has(`${i}.sha`)) got.push(i);
    return got;
  }

  app.post("/api/phone/mine/start", express.json(), guard(async (req, res, w) => {
    const size = Number(req.body?.size);
    const first = String(req.body?.firstHash ?? "").toLowerCase();
    if (!Number.isSafeInteger(size) || size < 0) return res.status(400).json({ error: "Invalid size" });
    if (!/^[a-f0-9]{64}$/.test(first)) return res.status(400).json({ error: "Missing fingerprint" });
    const name = safeName(req.body?.name);
    const s = await saved(w.owner);
    const known = s.prints.get(`${size}:${first}`);
    if (known && (await locate(w.owner, known.path))) return res.json({ already: true, path: known.path });

    const id = idOf(w.owner, size, first);
    const total = Math.max(1, Math.ceil(size / CHUNK));
    let inc = await findIncoming(id);
    if (!inc) {
      // Pieces and the finished file sit on the same disk for a moment.
      const place = await pickFolder(roots, size * 2, RESERVE);
      if (!place) {
        const free = (await measureAll(roots)).reduce((n, p) => Math.max(n, p.free ?? 0), 0);
        return res.status(507).json({ error: `The host is out of room for backups (${(free / 1024 ** 3).toFixed(1)} GB free, ${RESERVE / 1024 ** 3} GB is always kept free). Ask the host to free space.`, full: true });
      }
      const meta = { owner: w.owner, name, size, total, first, month: monthOf(req.body?.lastModified), started: Date.now() };
      await mkdir(tmpDir(place.folder, id), { recursive: true });
      await writeFile(path.join(tmpDir(place.folder, id), "meta.json"), JSON.stringify(meta));
      inc = { root: place.folder, meta };
    }
    if (inc.meta.owner !== w.owner) return res.status(409).json({ error: "Upload clash, try again" });
    res.json({ uploadId: id, chunkSize: CHUNK, totalChunks: total, received: await receivedPieces(tmpDir(inc.root, id), total) });
  }));

  // ── One piece, with its fingerprint ──
  app.put("/api/phone/mine/:id/chunk", express.raw({ type: () => true, limit: CHUNK + 1024 }), guard(async (req, res, w) => {
    const id = String(req.params.id);
    const i = Number(req.query.index);
    const want = String(req.headers["x-chunk-sha256"] ?? "").toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(id) || !Number.isInteger(i) || i < 0) return res.status(400).json({ error: "Bad piece" });
    if (!/^[a-f0-9]{64}$/.test(want)) return res.status(400).json({ error: "Missing piece fingerprint" });
    const inc = await findIncoming(id);
    if (!inc || inc.meta.owner !== w.owner) return res.status(404).json({ error: "Upload not found: start it again" });
    if (i >= inc.meta.total) return res.status(400).json({ error: "Piece out of range" });
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const expected = i === inc.meta.total - 1 ? inc.meta.size - i * CHUNK : CHUNK;
    if (body.length !== expected) return res.status(400).json({ error: `Piece ${i} arrived incomplete (${body.length} of ${expected} bytes): it is sent again`, retry: true });
    const got = sha(body);
    if (got !== want) return res.status(400).json({ error: `Piece ${i} was damaged on the way: it is sent again`, retry: true });
    if (i === 0 && got !== inc.meta.first) return res.status(400).json({ error: "This is not the file that was started" });
    const dir = tmpDir(inc.root, id);
    await writeFile(path.join(dir, `${i}.part.tmp`), body);
    await rename(path.join(dir, `${i}.part.tmp`), path.join(dir, `${i}.part`));
    await writeFile(path.join(dir, `${i}.sha`), got);
    res.json({ ok: true });
  }));

  // ── Put together, read back, check, and keep ──
  app.post("/api/phone/mine/:id/finish", express.json(), guard(async (req, res, w) => {
    const id = String(req.params.id);
    if (!/^[a-f0-9]{32}$/.test(id)) return res.status(400).json({ error: "Bad upload" });
    const inc = await findIncoming(id);
    if (!inc || inc.meta.owner !== w.owner) return res.status(404).json({ error: "Upload not found: start it again" });
    const { meta, root } = inc;
    const dir = tmpDir(root, id);
    const got = await receivedPieces(dir, meta.total);
    if (got.length !== meta.total) return res.status(409).json({ error: "Some pieces are missing", received: got });
    const hashes: string[] = [];
    for (let i = 0; i < meta.total; i++) hashes.push((await readFile(path.join(dir, `${i}.sha`), "utf8")).trim());

    const destDir = path.join(root, w.owner, meta.month);
    await mkdir(destDir, { recursive: true });
    const finalName = await freeName(meta.name, async (n) => !!(await locate(w.owner, `${meta.month}/${n}`)));
    const partial = path.join(destDir, `.${id}.partial`);
    const out = createWriteStream(partial);
    try {
      for (let i = 0; i < meta.total; i++) {
        await new Promise<void>((ok, fail) => {
          const rs = createReadStream(path.join(dir, `${i}.part`));
          rs.on("error", fail); rs.on("end", () => ok()); rs.pipe(out, { end: false });
        });
      }
      await new Promise<void>((ok, fail) => { out.on("error", fail); out.end(() => ok()); });
    } catch (e) { out.destroy(); await unlink(partial).catch(() => {}); throw e; }

    // Read it back from disk: what is stored must be what the phone sent.
    const whole = crypto.createHash("sha256");
    const fh = await open(partial, "r");
    let bad = -1;
    try {
      const st = await fh.stat();
      if (st.size !== meta.size) bad = -2;
      const buf = Buffer.alloc(CHUNK);
      for (let i = 0; bad === -1 && i < meta.total; i++) {
        const len = i === meta.total - 1 ? meta.size - i * CHUNK : CHUNK;
        const { bytesRead } = await fh.read(buf, 0, len, i * CHUNK);
        const piece = buf.subarray(0, bytesRead);
        whole.update(piece);
        if (bytesRead !== len || sha(piece) !== hashes[i]) bad = i;
      }
    } finally { await fh.close(); }
    if (bad !== -1) {
      await unlink(partial).catch(() => {});
      await rm(dir, { recursive: true, force: true });
      deps.log("WARN", `Phone backup: ${meta.name} for ${w.label} failed its read-back check (${bad === -2 ? "size" : `piece ${bad}`}); not kept`);
      return res.status(500).json({ error: "The saved copy didn't match what was sent, so it was not kept. Please back it up again.", retry: true });
    }
    const sha256 = whole.digest("hex");
    await rename(partial, path.join(destDir, finalName));
    const rel = `${meta.month}/${finalName}`;
    await appendFile(path.join(root, w.owner, PRINTS), JSON.stringify({ path: rel, size: meta.size, first: meta.first, sha256, at: Date.now() } satisfies Print) + "\n");
    await rm(dir, { recursive: true, force: true });
    cache.delete(w.owner);
    deps.log("INFO", `Phone backup: ${w.label} saved ${rel} (${(meta.size / 1024 ** 2).toFixed(1)} MB, checked)`);
    res.json({ ok: true, verified: true, path: rel, name: finalName, size: meta.size, sha256 });
  }));

  // ── Open or download one's own file ──
  app.get("/api/phone/mine/file", guard(async (req, res, w) => {
    const file = await locate(w.owner, String(req.query.path ?? ""));
    if (!file) return res.status(404).json({ error: "Not found" });
    const st = await stat(file);
    const name = path.basename(file);
    const type = TYPES[path.extname(name).toLowerCase()];
    const inline = !!type && req.query.download !== "1";
    res.setHeader("Content-Type", inline ? type : "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `${inline ? "inline" : "attachment"}; filename="${name.replace(/[^\x20-\x7E]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, max-age=86400");
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ""));
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start); end = Math.min(end, st.size - 1);
      if (start > end) { res.setHeader("Content-Range", `bytes */${st.size}`); return res.status(416).end(); }
      res.status(206).setHeader("Content-Range", `bytes ${start}-${end}/${st.size}`);
      res.setHeader("Content-Length", String(end - start + 1));
      createReadStream(file, { start, end }).on("error", () => res.destroy()).pipe(res);
      return;
    }
    res.setHeader("Content-Length", String(st.size));
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }));

  // ── Manage: thumbnails, rename, delete (to a 30-day bin), restore ──
  //
  // Thumbnails are made by ffmpeg, which reads iPhone HEIC photos and videos
  // alike (browsers other than Safari can't show HEIC at all). They are kept
  // in <root>/<owner>/.thumbs, keyed by path, size and time, so a renamed
  // file gets a fresh one. Deleting moves the file into
  // <root>/<owner>/.deleted/<id>/ with a note of where it came from: same
  // disk, so instant, and it can be put back for 30 days.
  async function locateIn(owner: string, rel: string): Promise<{ root: string; file: string } | null> {
    const m = /^(\d{4}-\d{2})\/([^/\\]+)$/.exec(rel);
    if (!m || m[2].startsWith(".") || safeName(m[2]) !== m[2]) return null;
    for (const root of roots) {
      const file = path.join(root, owner, m[1], m[2]);
      if (await stat(file).then((s) => s.isFile(), () => false)) return { root, file };
    }
    return null;
  }
  /** Points the fingerprint of `from` at `to` (or drops it), so "already saved" and the check mark follow a rename. */
  async function repoint(root: string, owner: string, from: string, to: string | null) {
    const f = path.join(root, owner, PRINTS);
    const text = await readFile(f, "utf8").catch(() => null);
    if (text == null) return;
    const lines = text.split("\n").filter(Boolean).flatMap((line) => {
      try { const p = JSON.parse(line) as Print; if (p.path !== from) return [line]; return to ? [JSON.stringify({ ...p, path: to })] : []; } catch { return [line]; }
    });
    await writeFile(`${f}.tmp`, lines.join("\n") + (lines.length ? "\n" : ""));
    await rename(`${f}.tmp`, f);
  }
  type Binned = { id: string; path: string; name: string; size: number; at: number; kind: string; root: string; file: string };
  async function binOf(owner: string): Promise<Binned[]> {
    const out: Binned[] = [];
    for (const root of roots) {
      const bin = path.join(root, owner, TRASH);
      for (const id of await readdir(bin).catch(() => [] as string[])) {
        if (!/^[a-f0-9]{16}$/.test(id)) continue;
        const info = await readFile(path.join(bin, id, "info.json"), "utf8").then(JSON.parse, () => null);
        if (!info?.path || !info?.name) continue;
        const file = path.join(bin, id, info.name);
        const st = await stat(file).catch(() => null);
        if (!st?.isFile()) continue;
        out.push({ id, path: info.path, name: info.name, size: st.size, at: Number(info.at) || 0, kind: kindOf(info.name), root, file });
      }
    }
    return out.sort((a, b) => b.at - a.at);
  }

  const thumbing = new Map<string, Promise<string | null>>();
  let running = 0;
  const queue: (() => void)[] = [];
  const slot = async () => { if (running >= 2) await new Promise<void>((r) => queue.push(r)); running++; };
  const release = () => { running--; queue.shift()?.(); };
  function makeThumb(file: string, out: string, big: boolean, video: boolean): Promise<string | null> {
    const hit = thumbing.get(out);
    if (hit) return hit;
    const job = (async () => {
      if (await stat(out).then((s) => s.size > 0, () => false)) return out;
      const ffmpeg = await deps.ffmpeg?.().catch(() => null);
      if (!ffmpeg) return null;
      await mkdir(path.dirname(out), { recursive: true });
      const vf = big ? "scale=1600:1600:force_original_aspect_ratio=decrease" : "scale=360:360:force_original_aspect_ratio=increase,crop=360:360";
      const tmp = `${out}.${process.pid}.tmp.jpg`;
      const run = (seek: boolean) => new Promise<boolean>((done) => {
        execFile(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...(seek ? ["-ss", "1"] : []), "-i", file, "-frames:v", "1", "-vf", vf, "-q:v", big ? "3" : "5", tmp],
          { windowsHide: true, timeout: 60_000 }, (e) => done(!e));
      });
      await slot();
      try {
        let ok = await run(video);
        if (!ok || !(await stat(tmp).then((s) => s.size > 0, () => false))) ok = video && (await run(false));
        if (!ok || !(await stat(tmp).then((s) => s.size > 0, () => false))) { await unlink(tmp).catch(() => {}); return null; }
        await rename(tmp, out);
        return out;
      } finally { release(); }
    })().finally(() => thumbing.delete(out));
    thumbing.set(out, job);
    return job;
  }

  app.get("/api/phone/mine/thumb", guard(async (req, res, w) => {
    const big = req.query.size === "l";
    let where: { root: string; file: string } | null = null;
    let key = "";
    if (req.query.bin) {
      const b = (await binOf(w.owner)).find((x) => x.id === String(req.query.bin));
      if (b) { where = { root: b.root, file: b.file }; key = `bin/${b.id}`; }
    } else {
      key = String(req.query.path ?? "");
      where = await locateIn(w.owner, key);
    }
    if (!where) return res.status(404).json({ error: "Not found" });
    const st = await stat(where.file);
    const name = crypto.createHash("sha1").update(`${key}|${st.size}|${Math.round(st.mtimeMs)}|${big ? "l" : "s"}`).digest("hex");
    const out = await makeThumb(where.file, path.join(where.root, w.owner, THUMBS, name.slice(0, 2), `${name}.jpg`), big, kindOf(where.file) === "video");
    if (!out) return res.status(404).json({ error: "No preview" });
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=604800");
    res.setHeader("X-Content-Type-Options", "nosniff");
    createReadStream(out).on("error", () => res.destroy()).pipe(res);
  }));

  app.post("/api/phone/mine/rename", express.json(), guard(async (req, res, w) => {
    const rel = String(req.body?.path ?? "");
    const where = await locateIn(w.owner, rel);
    if (!where) return res.status(404).json({ error: "Not found" });
    const ext = path.extname(where.file);
    let wanted = safeName(String(req.body?.name ?? "").trim());
    if (!wanted || wanted === "file") return res.status(400).json({ error: "Type a name" });
    if (path.extname(wanted).toLowerCase() !== ext.toLowerCase()) wanted += ext;
    const month = rel.slice(0, 7);
    if (wanted === path.basename(where.file)) return res.json({ ok: true, path: rel, name: wanted });
    const finalName = await freeName(wanted, async (n) => !!(await locateIn(w.owner, `${month}/${n}`)));
    const to = `${month}/${finalName}`;
    await rename(where.file, path.join(path.dirname(where.file), finalName));
    await repoint(where.root, w.owner, rel, to);
    cache.delete(w.owner);
    res.json({ ok: true, path: to, name: finalName });
  }));

  app.post("/api/phone/mine/delete", express.json(), guard(async (req, res, w) => {
    const list = (Array.isArray(req.body?.paths) ? req.body.paths : []).map(String).slice(0, 1000);
    if (!list.length) return res.status(400).json({ error: "Nothing chosen" });
    let moved = 0;
    for (const rel of list) {
      const where = await locateIn(w.owner, rel);
      if (!where) continue;
      const id = crypto.randomBytes(8).toString("hex");
      const dir = path.join(where.root, w.owner, TRASH, id);
      await mkdir(dir, { recursive: true });
      const name = path.basename(where.file);
      await writeFile(path.join(dir, "info.json"), JSON.stringify({ path: rel, name, at: Date.now() }));
      await rename(where.file, path.join(dir, name));
      moved++;
    }
    cache.delete(w.owner);
    deps.log("INFO", `Phone backup: ${w.label} moved ${moved} item(s) to the bin`);
    res.json({ ok: true, moved });
  }));

  app.post("/api/phone/mine/restore", express.json(), guard(async (req, res, w) => {
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
    let restored = 0;
    for (const b of (await binOf(w.owner)).filter((x) => ids.has(x.id))) {
      const month = b.path.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      const finalName = await freeName(b.name, async (n) => !!(await locateIn(w.owner, `${month}/${n}`)));
      const destDir = path.join(b.root, w.owner, month);
      await mkdir(destDir, { recursive: true });
      await rename(b.file, path.join(destDir, finalName));
      if (finalName !== b.name) await repoint(b.root, w.owner, b.path, `${month}/${finalName}`);
      await rm(path.dirname(b.file), { recursive: true, force: true });
      restored++;
    }
    cache.delete(w.owner);
    res.json({ ok: true, restored });
  }));

  app.post("/api/phone/mine/purge", express.json(), guard(async (req, res, w) => {
    const all = req.body?.all === true;
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
    let gone = 0;
    for (const b of await binOf(w.owner)) {
      if (!all && !ids.has(b.id)) continue;
      await rm(path.dirname(b.file), { recursive: true, force: true });
      await repoint(b.root, w.owner, b.path, null);
      gone++;
    }
    deps.log("INFO", `Phone backup: ${w.label} deleted ${gone} item(s) for good`);
    res.json({ ok: true, deleted: gone });
  }));

  // Pieces of backups nobody finished are cleared after a week; the bin
  // after 30 days.
  setInterval(async () => {
    for (const root of roots) {
      for (const id of await readdir(path.join(root, INCOMING)).catch(() => [] as string[])) {
        const st = await stat(path.join(root, INCOMING, id)).catch(() => null);
        if (st && Date.now() - st.mtimeMs > STALE_MS) await rm(path.join(root, INCOMING, id), { recursive: true, force: true }).catch(() => {});
      }
      for (const owner of await readdir(root).catch(() => [] as string[])) {
        if (owner.startsWith(".")) continue;
        for (const b of await binOf(owner).catch(() => [] as Binned[])) {
          if (b.root === root && Date.now() - b.at > BIN_MS) {
            await rm(path.dirname(b.file), { recursive: true, force: true }).catch(() => {});
            await repoint(b.root, owner, b.path, null).catch(() => {});
          }
        }
      }
    }
  }, 6 * 3600_000).unref?.();

  deps.log("INFO", `Phone backup folders: ${roots.join("; ")}`);
}
