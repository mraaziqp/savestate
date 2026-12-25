/**
 * My Cloud (it began as Phone Backup, hence /api/phone/mine): a person's own
 * photos, videos and files, kept on the host so they can be deleted from the
 * phone. Photos and videos sort themselves by month; everything else goes in
 * folders the person makes ("Files/...").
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
 *   - Limits. Each account has an allowance (deps.allowance). Over it, new
 *     uploads are refused; nothing already saved is ever removed or locked.
 *   - Two disks. A second copy goes to another disk (cloud-copies.ts).
 *
 * Layout: <root>/<owner>/<YYYY-MM>/<name>, <root>/<owner>/Files/<folders>/<name>, a .fingerprints.jsonl per owner per
 * root, and <root>/.incoming/<uploadId>/ for pieces in transit.
 */
import express from "express";
import crypto from "node:crypto";
import path from "node:path";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, stat, writeFile, appendFile, unlink, open, rmdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { pickFolder, measureAll, diskOf } from "./storage-places.ts";
import { createCopies, type Kept } from "./cloud-copies.ts";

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
  ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".ogg": "audio/ogg", ".flac": "audio/flac",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8",
};
const FILES = "Files";
const MONTH = /^\d{4}-\d{2}$/;
const MAX_DEPTH = 8;
export const kindOf = (name: string) => {
  const t = TYPES[path.extname(name).toLowerCase()] ?? "";
  return t.startsWith("image/") ? "photo" : t.startsWith("video/") ? "video" : t.startsWith("audio/") ? "audio" : "file";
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

/** A folder inside Files, as its parts; null when it isn't one ("" is Files itself). */
export function folderParts(raw: unknown): string[] | null {
  const parts = String(raw ?? "").split("/").filter(Boolean);
  if (parts.length > MAX_DEPTH || parts.some((p) => p.startsWith(".") || safeName(p) !== p)) return null;
  return parts;
}
/** "2026-11/IMG_1.HEIC" or "Files/Work/cv.pdf" as parts; null for anything else. */
function fileParts(rel: string): string[] | null {
  const parts = rel.split("/");
  const name = parts[parts.length - 1];
  if (parts.length < 2 || !name || name.startsWith(".") || safeName(name) !== name) return null;
  if (MONTH.test(parts[0])) return parts.length === 2 ? parts : null;
  if (parts[0] !== FILES) return null;
  const dirs = parts.slice(1, -1);
  return dirs.some((d) => !d) || !folderParts(dirs.join("/")) ? null : parts;
}
const dirOfRel = (rel: string) => rel.slice(0, rel.lastIndexOf("/"));

const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");

export type Allowance = { quotaBytes: number; maxFileBytes: number };
type Person = { owner: string; label: string; caller: any };
type Who = Person | null;
export type PhoneBackupDeps = {
  /** Folders to keep backups in, best first for reading; new files go where there is most room. */
  roots: string[];
  /** The signed-in caller (server/access.ts callerOf). */
  callerOf: (req: express.Request) => Promise<any>;
  log: (level: string, msg: string) => void;
  /** How much this caller may keep, and the biggest single file. Not given: no limit. */
  allowance?: (caller: any) => Promise<Allowance>;
  /** Everyone sharing this caller's allowance (an account and its household profiles), as owner ids. */
  sharers?: (caller: any) => Promise<string[]>;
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
    return owner ? { owner, label: c.profile?.name ?? c.username ?? owner, caller: c } : null;
  }
  const guard = (h: (req: express.Request, res: express.Response, w: Person) => Promise<unknown>) =>
    async (req: express.Request, res: express.Response) => {
      try {
        const w = await who(req);
        if (!w) return res.status(401).json({ error: "Please sign in" });
        await h(req, res, w);
      } catch (e: any) {
        // The message can hold a folder on the host: that goes in the log only.
        deps.log("ERROR", `My Cloud: ${req.method} ${req.path}: ${e?.message ?? e}`);
        if (!res.headersSent) res.status(500).json({ error: e?.code === "ENOSPC" ? "SaveState is out of space right now. Nothing was lost; please try again later." : "That didn't work. Please try again." });
      }
    };

  // ── What an owner has saved (all roots), cached briefly ──
  type Item = { path: string; name: string; month: string; folder: string | null; size: number; mtime: number; kind: string; root: string; verified: boolean };
  const cache = new Map<string, { at: number; items: Item[]; folders: string[]; prints: Map<string, Print>; byPath: Map<string, Print> }>();
  async function saved(owner: string, fresh = false) {
    const hit = cache.get(owner);
    if (hit && !fresh && Date.now() - hit.at < 30_000) return hit;
    const items: Item[] = [];
    const prints = new Map<string, Print>();
    const byPath = new Map<string, Print>();
    const folders = new Set<string>();
    for (const root of roots) {
      const base = path.join(root, owner);
      for (const line of (await readFile(path.join(base, PRINTS), "utf8").catch(() => "")).split("\n")) {
        try { const p = JSON.parse(line) as Print; prints.set(`${p.size}:${p.first}`, p); byPath.set(p.path, p); } catch { /* blank or torn line */ }
      }
      for (const month of await readdir(base).catch(() => [] as string[])) {
        if (!MONTH.test(month)) continue;
        for (const name of await readdir(path.join(base, month)).catch(() => [] as string[])) {
          if (name.startsWith(".")) continue;
          const st = await stat(path.join(base, month, name)).catch(() => null);
          if (!st?.isFile()) continue;
          const rel = `${month}/${name}`;
          items.push({ path: rel, name, month, folder: null, size: st.size, mtime: st.mtimeMs, kind: kindOf(name), root, verified: byPath.has(rel) });
        }
      }
      const walk = async (dir: string, folder: string, depth: number): Promise<void> => {
        for (const d of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
          if (d.name.startsWith(".")) continue;
          const inner = folder ? `${folder}/${d.name}` : d.name;
          if (d.isDirectory()) { if (depth < MAX_DEPTH) { folders.add(inner); await walk(path.join(dir, d.name), inner, depth + 1); } continue; }
          const st = await stat(path.join(dir, d.name)).catch(() => null);
          if (!st?.isFile()) continue;
          const rel = `${FILES}/${inner}`;
          const when = new Date(st.mtimeMs);
          items.push({ path: rel, name: d.name, month: `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, "0")}`, folder, size: st.size, mtime: st.mtimeMs, kind: kindOf(d.name), root, verified: byPath.has(rel) });
        }
      };
      await walk(path.join(base, FILES), "", 0);
    }
    items.sort((a, b) => b.month.localeCompare(a.month) || b.mtime - a.mtime);
    const out = { at: Date.now(), items, folders: [...folders].sort((a, b) => a.localeCompare(b)), prints, byPath };
    cache.set(owner, out);
    return out;
  }
  /** Where a saved file of this owner lives, or null. */
  async function locate(owner: string, rel: string): Promise<string | null> {
    return (await locateIn(owner, rel))?.file ?? null;
  }

  // ── Allowance: saved files, the bin, and uploads under way all count ──
  async function incomingBytes(owner: string, except = ""): Promise<number> {
    let n = 0;
    for (const root of roots) for (const id of await readdir(path.join(root, INCOMING)).catch(() => [] as string[])) {
      if (id === except) continue;
      const meta = await readFile(path.join(root, INCOMING, id, "meta.json"), "utf8").then(JSON.parse, () => null);
      if (meta?.owner === owner) n += Number(meta.size) || 0;
    }
    return n;
  }
  async function usage(owner: string, fresh = false): Promise<number> {
    const s = await saved(owner, fresh);
    return s.items.reduce((n, i) => n + i.size, 0) + (await binOf(owner)).reduce((n, b) => n + b.size, 0);
  }
  /** What counts against this person's allowance: their own files and those of everyone sharing it. */
  async function usedAgainst(w: Person): Promise<number> {
    const ids = new Set([w.owner, ...((await deps.sharers?.(w.caller).catch(() => null)) ?? [])].map((o) => String(o).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80)).filter(Boolean));
    let n = 0;
    for (const o of ids) n += await usage(o).catch(() => 0);
    return n;
  }
  const allowanceOf = async (w: Person): Promise<Allowance> => (await deps.allowance?.(w.caller)) ?? { quotaBytes: Number.MAX_SAFE_INTEGER, maxFileBytes: Number.MAX_SAFE_INTEGER };
  // One change at a time per person: two uploads started together can't both
  // take the last of an allowance, and two renames can't cross.
  const turns = new Map<string, Promise<unknown>>();
  function inTurn<T>(owner: string, fn: () => Promise<T>): Promise<T> {
    const run = (turns.get(owner) ?? Promise.resolve()).catch(() => {}).then(fn);
    turns.set(owner, run);
    run.catch(() => {}).finally(() => { if (turns.get(owner) === run) turns.delete(owner); });
    return run;
  }

  // ── Second copies on another disk ──
  const copies = createCopies(roots, RESERVE);
  const copyState = new Map<string, { total: number; copied: number; at: number }>();
  /** Items binned before the fingerprint moved into the bin still have theirs in the main list. */
  const printOfBinned = (b: Binned, s: { items: Item[]; byPath: Map<string, Print> }) => b.print ?? (s.items.some((i) => i.path === b.path) ? null : s.byPath.get(b.path) ?? null);
  async function keptOf(owner: string): Promise<Kept[]> {
    const s = await saved(owner, true);
    const out: Kept[] = [];
    for (const i of s.items) { const p = s.byPath.get(i.path); if (p && p.size === i.size) out.push({ path: i.path, sha256: p.sha256, size: i.size, root: i.root, file: path.join(i.root, owner, ...i.path.split("/")) }); }
    for (const b of await binOf(owner)) { const p = printOfBinned(b, s); if (p && p.size === b.size) out.push({ path: b.path, sha256: p.sha256, size: b.size, root: b.root, file: b.file }); }
    return out;
  }
  /** Deletes one binned item for good, with its fingerprint and second copy. */
  async function destroy(owner: string, b: Binned) {
    const p = printOfBinned(b, await saved(owner, true));
    await rm(path.dirname(b.file), { recursive: true, force: true });
    if (p && !b.print) await repoint(b.root, owner, b.path, null);
    cache.delete(owner);
    if (p && !(await keptOf(owner)).some((k) => k.sha256 === p.sha256)) await copies.drop(owner, p.sha256);
  }
  const copyTimers = new Map<string, NodeJS.Timeout>();
  let copying: Promise<unknown> = Promise.resolve();
  const syncCopies = (owner: string) => (copying = copying.catch(() => {}).then(async () => {
    const r = await copies.sync(owner, await keptOf(owner));
    copyState.set(owner, { ...r, at: Date.now() });
    if (copies.enabled && r.copied < r.total) deps.log("WARN", `My Cloud: ${owner} has ${r.total - r.copied} file(s) without a second copy (no room on another disk?)`);
  }).catch((e) => deps.log("WARN", `My Cloud second copies: ${e?.message ?? e}`)));
  function copySoon(owner: string) {
    clearTimeout(copyTimers.get(owner));
    const t = setTimeout(() => { copyTimers.delete(owner); void syncCopies(owner); }, 20_000);
    t.unref?.(); copyTimers.set(owner, t);
  }

  // ── List ──
  app.get("/api/phone/mine", guard(async (req, res, w) => {
    const s = await saved(w.owner, req.query.fresh === "1");
    const places = await measureAll(roots);
    const best = Math.max(0, places.reduce((n, p) => Math.max(n, (p.free ?? 0) - RESERVE), 0));
    const a = await allowanceOf(w);
    const used = await usedAgainst(w);
    if (req.query.summary === "1") return res.json({ count: s.items.length, usedBytes: used, quotaBytes: a.quotaBytes, recent: s.items.slice().sort((x, y) => y.mtime - x.mtime).slice(0, 6).map(({ root: _r, ...i }) => i), thumbs: !!(await deps.ffmpeg?.().catch(() => null)) });
    res.json({
      owner: w.label, count: s.items.length, bytes: s.items.reduce((n, i) => n + i.size, 0),
      usedBytes: used, quotaBytes: a.quotaBytes, maxFileBytes: a.maxFileBytes, hostFull: best === 0,
      roomBytes: Math.max(0, Math.min(best, a.quotaBytes - used)), chunkSize: CHUNK, folders: s.folders,
      files: s.items.slice(0, Math.min(20000, Number(req.query.limit) || 20000)).map(({ root: _r, ...i }) => i),
      bin: (await binOf(w.owner)).map(({ root: _r, file: _f, print: _p, ...b }) => ({ ...b, expires: b.at + BIN_MS })),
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

  app.post("/api/phone/mine/start", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const size = Number(req.body?.size);
    const first = String(req.body?.firstHash ?? "").toLowerCase();
    if (!Number.isSafeInteger(size) || size < 0) return res.status(400).json({ error: "Invalid size" });
    if (!/^[a-f0-9]{64}$/.test(first)) return res.status(400).json({ error: "Missing fingerprint" });
    const name = safeName(req.body?.name);
    // A folder means "keep it in Files"; none means a photo or video, kept by month.
    const inFolder = req.body?.folder != null ? folderParts(req.body.folder) : undefined;
    if (inFolder === null) return res.status(400).json({ error: "That folder name can't be used" });
    const s = await saved(w.owner);
    const known = s.prints.get(`${size}:${first}`);
    if (known && (await locate(w.owner, known.path))) return res.json({ already: true, path: known.path });

    const id = idOf(w.owner, size, first);
    const total = Math.max(1, Math.ceil(size / CHUNK));
    const a = await allowanceOf(w);
    const gb = (n: number) => `${(n / 1024 ** 3).toFixed(n < 10 * 1024 ** 3 ? 1 : 0)} GB`;
    if (size > a.maxFileBytes) return res.status(413).json({ error: `This file is ${gb(size)}. The biggest file your plan takes is ${gb(a.maxFileBytes)}.`, tooBig: true });
    const used = (await usedAgainst(w)) + (await incomingBytes(w.owner, id));
    if (used + size > a.quotaBytes) return res.status(413).json({ error: a.quotaBytes > 0
      ? `Your storage is full (${gb(used)} of ${gb(a.quotaBytes)} used). Everything you've saved is still here. Delete something and empty Recently deleted, or see Plans for more space.`
      : "Your account doesn't include storage yet. See Plans.", quota: true });
    let inc = await findIncoming(id);
    if (!inc) {
      // Pieces and the finished file sit on the same disk for a moment.
      const place = await pickFolder(roots, size * 2, RESERVE);
      if (!place) {
        deps.log("WARN", `My Cloud is out of room: ${w.label} could not save ${gb(size)}`);
        return res.status(507).json({ error: "SaveState is out of space for new uploads right now. Keep this on your device and try again later.", full: true });
      }
      const meta = { owner: w.owner, name, size, total, first, month: monthOf(req.body?.lastModified), ...(inFolder ? { dir: [FILES, ...inFolder].join("/") } : {}), started: Date.now() };
      await mkdir(tmpDir(place.folder, id), { recursive: true });
      await writeFile(path.join(tmpDir(place.folder, id), "meta.json"), JSON.stringify(meta));
      inc = { root: place.folder, meta };
    }
    if (inc.meta.owner !== w.owner) return res.status(409).json({ error: "Upload clash, try again" });
    res.json({ uploadId: id, chunkSize: CHUNK, totalChunks: total, received: await receivedPieces(tmpDir(inc.root, id), total) });
  })));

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
  // One at a time per upload: a phone that lost the answer asks again, and two
  // runs would write the same file over each other.
  const finishing = new Set<string>();
  app.post("/api/phone/mine/:id/finish", express.json(), guard(async (req, res, w) => {
    const id = String(req.params.id);
    if (!/^[a-f0-9]{32}$/.test(id)) return res.status(400).json({ error: "Bad upload" });
    if (finishing.has(id)) return res.status(503).json({ error: "Still checking the saved copy", busy: true });
    finishing.add(id);
    try { return await finish(req, res, w, id); } finally { finishing.delete(id); }
  }));
  /** The person pressed Cancel: the pieces sent so far go, so they don't fill the disk for a week. */
  app.post("/api/phone/mine/:id/cancel", guard(async (req, res, w) => {
    const id = String(req.params.id);
    if (!/^[a-f0-9]{32}$/.test(id)) return res.status(400).json({ error: "Bad upload" });
    const inc = finishing.has(id) ? null : await findIncoming(id);
    if (inc && inc.meta.owner === w.owner) await rm(tmpDir(inc.root, id), { recursive: true, force: true });
    res.json({ ok: true });
  }));
  async function finish(req: express.Request, res: express.Response, w: Person, id: string) {
    const inc = await findIncoming(id);
    if (!inc || inc.meta.owner !== w.owner) return res.status(404).json({ error: "Upload not found: start it again" });
    const { meta, root } = inc;
    const dir = tmpDir(root, id);
    const got = await receivedPieces(dir, meta.total);
    if (got.length !== meta.total) return res.status(409).json({ error: "Some pieces are missing", received: got });
    const hashes: string[] = [];
    for (let i = 0; i < meta.total; i++) hashes.push((await readFile(path.join(dir, `${i}.sha`), "utf8")).trim());

    const where: string = meta.dir ?? meta.month;
    const destDir = path.join(root, w.owner, ...where.split("/"));
    await mkdir(destDir, { recursive: true });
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
    const { finalName, rel } = await inTurn(w.owner, async () => {
      const finalName = await freeName(meta.name, async (n) => !!(await locate(w.owner, `${where}/${n}`)));
      const rel = `${where}/${finalName}`;
      await mkdir(destDir, { recursive: true });
      await rename(partial, path.join(destDir, finalName));
      await appendFile(path.join(root, w.owner, PRINTS), JSON.stringify({ path: rel, size: meta.size, first: meta.first, sha256, at: Date.now() } satisfies Print) + "\n");
      await rm(dir, { recursive: true, force: true });
      cache.delete(w.owner);
      return { finalName, rel };
    });
    copySoon(w.owner);
    deps.log("INFO", `Phone backup: ${w.label} saved ${rel} (${(meta.size / 1024 ** 2).toFixed(1)} MB, checked)`);
    res.json({ ok: true, verified: true, path: rel, name: finalName, size: meta.size, sha256 });
  }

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
    const parts = fileParts(rel);
    if (!parts) return null;
    for (const root of roots) {
      const file = path.join(root, owner, ...parts);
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
  type Binned = { print: Print | null; id: string; path: string; name: string; size: number; at: number; kind: string; root: string; file: string };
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
        out.push({ print: info.print ?? null, id, path: info.path, name: info.name, size: st.size, at: Number(info.at) || 0, kind: kindOf(info.name), root, file });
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
    if (!["photo", "video"].includes(kindOf(where.file))) return res.status(404).json({ error: "No preview" });
    const st = await stat(where.file);
    const name = crypto.createHash("sha1").update(`${key}|${st.size}|${Math.round(st.mtimeMs)}|${big ? "l" : "s"}`).digest("hex");
    const out = await makeThumb(where.file, path.join(where.root, w.owner, THUMBS, name.slice(0, 2), `${name}.jpg`), big, kindOf(where.file) === "video");
    if (!out) return res.status(404).json({ error: "No preview" });
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("Cache-Control", "private, max-age=604800");
    res.setHeader("X-Content-Type-Options", "nosniff");
    createReadStream(out).on("error", () => res.destroy()).pipe(res);
  }));

  app.post("/api/phone/mine/rename", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const rel = String(req.body?.path ?? "");
    const where = await locateIn(w.owner, rel);
    if (!where) return res.status(404).json({ error: "Not found" });
    const ext = path.extname(where.file);
    let wanted = safeName(String(req.body?.name ?? "").trim());
    if (!wanted || wanted === "file") return res.status(400).json({ error: "Type a name" });
    if (path.extname(wanted).toLowerCase() !== ext.toLowerCase()) wanted += ext;
    const month = dirOfRel(rel);
    if (wanted === path.basename(where.file)) return res.json({ ok: true, path: rel, name: wanted });
    const finalName = await freeName(wanted, async (n) => !!(await locateIn(w.owner, `${month}/${n}`)));
    const to = `${month}/${finalName}`;
    await rename(where.file, path.join(path.dirname(where.file), finalName));
    await repoint(where.root, w.owner, rel, to);
    cache.delete(w.owner); copySoon(w.owner);
    res.json({ ok: true, path: to, name: finalName });
  })));

  app.post("/api/phone/mine/delete", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const list = (Array.isArray(req.body?.paths) ? req.body.paths : []).map(String).slice(0, 1000);
    if (!list.length) return res.status(400).json({ error: "Nothing chosen" });
    let moved = 0;
    const prints = (await saved(w.owner, true)).byPath;
    for (const rel of list) {
      const where = await locateIn(w.owner, rel);
      if (!where) continue;
      const id = crypto.randomBytes(8).toString("hex");
      const dir = path.join(where.root, w.owner, TRASH, id);
      await mkdir(dir, { recursive: true });
      const name = path.basename(where.file);
      await writeFile(path.join(dir, "info.json"), JSON.stringify({ path: rel, name, at: Date.now(), print: prints.get(rel) ?? null }));
      await rename(where.file, path.join(dir, name));
      await repoint(where.root, w.owner, rel, null);
      moved++;
    }
    cache.delete(w.owner);
    deps.log("INFO", `Phone backup: ${w.label} moved ${moved} item(s) to the bin`);
    res.json({ ok: true, moved });
  })));

  app.post("/api/phone/mine/restore", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
    let restored = 0;
    for (const b of (await binOf(w.owner)).filter((x) => ids.has(x.id))) {
      if (!fileParts(b.path)) continue;
      const month = dirOfRel(b.path);
      const finalName = await freeName(b.name, async (n) => !!(await locateIn(w.owner, `${month}/${n}`)));
      const destDir = path.join(b.root, w.owner, ...month.split("/"));
      await mkdir(destDir, { recursive: true });
      await rename(b.file, path.join(destDir, finalName));
      if (b.print) await appendFile(path.join(b.root, w.owner, PRINTS), JSON.stringify({ ...b.print, path: `${month}/${finalName}` }) + "\n");
      else if (finalName !== b.name) await repoint(b.root, w.owner, b.path, `${month}/${finalName}`);
      await rm(path.dirname(b.file), { recursive: true, force: true });
      restored++;
    }
    cache.delete(w.owner); copySoon(w.owner);
    res.json({ ok: true, restored });
  })));

  app.post("/api/phone/mine/purge", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const all = req.body?.all === true;
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
    let gone = 0;
    for (const b of await binOf(w.owner)) {
      if (!all && !ids.has(b.id)) continue;
      await destroy(w.owner, b);
      gone++;
    }
    deps.log("INFO", `Phone backup: ${w.label} deleted ${gone} item(s) for good`);
    res.json({ ok: true, deleted: gone });
  })));

  // ── Folders (inside Files) ──
  app.post("/api/phone/mine/folder", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const parts = folderParts(req.body?.folder);
    if (!parts?.length) return res.status(400).json({ error: "Type a folder name (no / or special characters)." });
    if ((await saved(w.owner)).folders.length >= 2000) return res.status(400).json({ error: "That's the most folders an account can have." });
    const place = await pickFolder(roots, 0, 0);
    if (!place) return res.status(507).json({ error: "SaveState's storage isn't reachable right now. Try again later." });
    await mkdir(path.join(place.folder, w.owner, FILES, ...parts), { recursive: true });
    cache.delete(w.owner);
    res.json({ ok: true, folder: parts.join("/") });
  })));

  /** Moves files into a folder of Files; each stays on the disk it is on. */
  app.post("/api/phone/mine/move", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const parts = folderParts(req.body?.folder);
    const list = (Array.isArray(req.body?.paths) ? req.body.paths : []).map(String).slice(0, 1000);
    if (!parts || !list.length) return res.status(400).json({ error: "Nothing to move" });
    const dir = [FILES, ...parts].join("/");
    let moved = 0;
    for (const rel of list) {
      const where = await locateIn(w.owner, rel);
      if (!where || dirOfRel(rel) === dir) continue;
      const name = await freeName(path.basename(where.file), async (n) => !!(await locateIn(w.owner, `${dir}/${n}`)));
      const dest = path.join(where.root, w.owner, ...dir.split("/"));
      await mkdir(dest, { recursive: true });
      await rename(where.file, path.join(dest, name));
      await repoint(where.root, w.owner, rel, `${dir}/${name}`);
      moved++;
    }
    cache.delete(w.owner); copySoon(w.owner);
    res.json({ ok: true, moved });
  })));

  /** Removes a folder that has nothing in it (its files are deleted to the bin first, by the page). */
  app.post("/api/phone/mine/folder/remove", express.json(), guard((req, res, w) => inTurn(w.owner, async () => {
    const parts = folderParts(req.body?.folder);
    if (!parts?.length) return res.status(400).json({ error: "Which folder?" });
    const folder = parts.join("/");
    const s = await saved(w.owner, true);
    if (s.items.some((i) => i.folder === folder || i.folder?.startsWith(`${folder}/`))) return res.status(409).json({ error: "That folder still has files in it." });
    // Deepest first, and only ever empty ones (rmdir refuses the rest).
    const all = [...s.folders.filter((f) => f === folder || f.startsWith(`${folder}/`))].sort((a, b) => b.length - a.length);
    for (const root of roots) for (const f of all) await rmdir(path.join(root, w.owner, FILES, ...f.split("/"))).catch(() => {});
    cache.delete(w.owner);
    res.json({ ok: true });
  })));

  // ── For the owner's storage page (numbers only, never file names) ──
  const owners = async () => {
    const set = new Set<string>();
    for (const root of roots) for (const d of await readdir(root, { withFileTypes: true }).catch(() => [])) if (d.isDirectory() && !d.name.startsWith(".")) set.add(d.name);
    return [...set];
  };
  async function overview() {
    const places = await measureAll(roots);
    const free = places.map((p) => Math.max(0, (p.free ?? 0) - RESERVE));
    const total = free.reduce((a, b) => a + b, 0);
    // Every file is kept twice, on different disks, so the biggest disk can
    // only be matched by what the others hold.
    const usable = copies.enabled ? Math.min(total / 2, total - Math.max(...free)) : total;
    const people = await Promise.all((await owners()).map(async (o) => ({ owner: o, usedBytes: await usage(o), files: (await saved(o)).items.length, copies: copyState.get(o) ?? null })));
    return { disks: places.map((p) => ({ disk: diskOf(p.folder).toUpperCase(), freeBytes: p.free })), reserveBytes: RESERVE, usableBytes: Math.floor(usable), secondCopies: copies.enabled, people };
  }
  /** After a disk is lost or replaced: puts back every file that survives only as a second copy. */
  async function recover() {
    let restored = 0;
    const names = new Set(await owners());
    for (const root of roots) for (const o of await readdir(path.join(root, ".copies")).catch(() => [] as string[])) names.add(o);
    for (const o of names) await inTurn(o, async () => {
      const have = new Set((await keptOf(o)).map((k) => k.sha256));
      const freePath = async (rel: string) => {
        if (!fileParts(rel)) return null;
        const dir = dirOfRel(rel);
        return `${dir}/${await freeName(rel.slice(dir.length + 1), async (n) => !!(await locateIn(o, `${dir}/${n}`)))}`;
      };
      for (const b of await copies.recover(o, have, freePath)) {
        const st = await open(path.join(b.root, o, ...b.path.split("/")), "r");
        const head = Buffer.alloc(Math.min(CHUNK, b.size));
        try { await st.read(head, 0, head.length, 0); } finally { await st.close(); }
        await appendFile(path.join(b.root, o, PRINTS), JSON.stringify({ path: b.path, size: b.size, first: sha(head), sha256: b.sha256, at: Date.now() } satisfies Print) + "\n");
        restored++;
      }
      cache.delete(o);
    });
    deps.log("INFO", `My Cloud: ${restored} file(s) put back from second copies`);
    return { restored };
  }
  const syncAll = async () => { for (const o of await owners()) await syncCopies(o); };
  setTimeout(() => void syncAll(), 5 * 60_000).unref?.();
  setInterval(() => void syncAll(), 6 * 3600_000).unref?.();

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
            await inTurn(owner, () => destroy(owner, b)).catch(() => {});
          }
        }
      }
    }
  }, 6 * 3600_000).unref?.();

  deps.log("INFO", `Phone backup folders: ${roots.join("; ")}`);
  return { overview, recover, usage, syncCopies };
}
