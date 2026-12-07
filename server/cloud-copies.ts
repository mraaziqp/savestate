/**
 * My Cloud's second copy: every saved file is also kept on another disk.
 *
 * People delete photos from their phone because SaveState says they are safe,
 * so one failing disk must not lose them. Copies are stored by content
 * (<root>/.copies/<owner>/<sha256>), which means renaming or moving a file
 * never touches its copy. index.jsonl beside them says what each one was
 * called, so recover() can rebuild a lost disk's files from the copies alone.
 *
 * It is a second disk in the same PC, not an off-site backup: fire, theft or
 * a power surge can still take both.
 */
import path from "node:path";
import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import { diskOf, pickFolder } from "./storage-places.ts";

export const COPIES = ".copies";
export type Kept = { path: string; sha256: string; size: number; root: string; file: string };

const exists = (f: string, size?: number) => stat(f).then((s) => s.isFile() && (size == null || s.size === size), () => false);
const hashFile = (f: string) => new Promise<string>((ok, fail) => {
  const h = crypto.createHash("sha256");
  createReadStream(f).on("error", fail).on("data", (d) => h.update(d)).on("end", () => ok(h.digest("hex")));
});
async function copyChecked(from: string, to: string, sha256: string): Promise<boolean> {
  await mkdir(path.dirname(to), { recursive: true });
  const tmp = `${to}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    await copyFile(from, tmp);
    if ((await hashFile(tmp)) !== sha256) { await unlink(tmp).catch(() => {}); return false; }
    await rename(tmp, to);
    return true;
  } catch { await unlink(tmp).catch(() => {}); return false; }
}

export function createCopies(roots: string[], reserve: number) {
  const dirOf = (root: string, owner: string) => path.join(root, COPIES, owner);
  const enabled = new Set(roots.map(diskOf)).size > 1;

  async function copyOf(owner: string, k: Kept): Promise<boolean> {
    for (const r of roots) if (diskOf(r) !== diskOf(k.root) && await exists(path.join(dirOf(r, owner), k.sha256), k.size)) return true;
    return false;
  }

  type Line = { path: string; sha256: string; size: number };
  async function readIndex(root: string, owner: string): Promise<Map<string, Line>> {
    const m = new Map<string, Line>();
    for (const line of (await readFile(path.join(dirOf(root, owner), "index.jsonl"), "utf8").catch(() => "")).split("\n")) {
      try { const k = JSON.parse(line); if (/^[a-f0-9]{64}$/.test(k.sha256) && typeof k.path === "string") m.set(k.sha256, k); } catch { /* blank or torn line */ }
    }
    return m;
  }
  async function writeIndex(root: string, owner: string, m: Map<string, Line>) {
    const f = path.join(dirOf(root, owner), "index.jsonl");
    await writeFile(`${f}.tmp`, [...m.values()].map((k) => JSON.stringify(k) + "\n").join(""));
    await rename(`${f}.tmp`, f);
  }

  /**
   * Makes missing copies and notes where each file is now. It never removes a
   * copy: a dead or swapped disk looks exactly like "everything was deleted".
   * Only drop(), called when a person deletes for good, does that.
   */
  async function sync(owner: string, kept: Kept[]): Promise<{ total: number; copied: number }> {
    if (!enabled) return { total: kept.length, copied: 0 };
    let copied = 0;
    for (const k of kept) {
      if (await copyOf(owner, k)) { copied++; continue; }
      const place = await pickFolder(roots.filter((r) => diskOf(r) !== diskOf(k.root)), k.size, reserve);
      if (place && await copyChecked(k.file, path.join(dirOf(place.folder, owner), k.sha256), k.sha256)) copied++;
    }
    for (const r of roots) {
      if (!(await readdir(dirOf(r, owner)).catch(() => null))) continue;
      const m = await readIndex(r, owner);
      for (const k of kept) m.set(k.sha256, { path: k.path, sha256: k.sha256, size: k.size });
      await writeIndex(r, owner, m);
    }
    return { total: kept.length, copied };
  }

  /** The person deleted this for good: its copy goes too. */
  async function drop(owner: string, sha256: string) {
    for (const r of roots) {
      await unlink(path.join(dirOf(r, owner), sha256)).catch(() => {});
      const m = await readIndex(r, owner);
      if (m.delete(sha256)) await writeIndex(r, owner, m);
    }
  }

  /** Puts back files that exist only as a copy. Returns what was restored. */
  async function recover(owner: string, have: Set<string>, freePath: (rel: string) => Promise<string | null>): Promise<Array<Line & { root: string }>> {
    const back: Array<Line & { root: string }> = [];
    for (const r of roots) for (const k of (await readIndex(r, owner)).values()) {
      if (have.has(k.sha256)) continue;
      const from = path.join(dirOf(r, owner), k.sha256);
      if (!(await exists(from, k.size))) continue;
      const rel = await freePath(k.path);
      const place = rel ? await pickFolder(roots.filter((x) => diskOf(x) !== diskOf(r)), k.size, reserve) ?? await pickFolder(roots, k.size, reserve) : null;
      if (rel && place && await copyChecked(from, path.join(place.folder, owner, ...rel.split("/")), k.sha256)) { have.add(k.sha256); back.push({ ...k, path: rel, root: place.folder }); }
    }
    return back;
  }
  return { enabled, sync, drop, recover };
}
