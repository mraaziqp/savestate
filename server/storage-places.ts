/**
 * Choosing a folder with room.
 *
 * Downloads and phone backups can each be given several folders on different
 * disks. New work goes to the folder whose disk has the most free space, as
 * long as that leaves a safety margin; when no folder has room, the caller is
 * told so instead of filling a disk.
 *
 * Configured as a ";"-separated list in an environment variable
 * (NEXUS_DOWNLOAD_FOLDERS, NEXUS_PHONE_BACKUP_DIRS). Free space is measured
 * with statfs (async, so a slow or sleeping disk never blocks a request).
 */
import path from "node:path";
import { statfs } from "node:fs/promises";

export type Place = { folder: string; free: number | null };

export function foldersFromEnv(value: string | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of String(value ?? "").split(";")) {
    const f = raw.trim();
    if (!f) continue;
    const key = path.resolve(f).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

/** Free bytes for the disk holding `folder` (or its nearest existing parent); null if unreadable. */
export async function freeBytes(folder: string): Promise<number | null> {
  let p = path.resolve(folder);
  for (let i = 0; i < 6; i++) {
    const s = await statfs(p).catch(() => null);
    if (s) return Number(s.bavail) * Number(s.bsize);
    const up = path.dirname(p);
    if (up === p) break;
    p = up;
  }
  return null;
}

/** The disk a folder is on, for "is this the same disk" checks ("G:" or "/" or "\\\\server\\share"). */
export function diskOf(folder: string): string {
  const r = path.resolve(folder);
  return (path.parse(r).root || r).replace(/[\\/]+$/, "").toLowerCase();
}

/**
 * The folder to use for something of `need` bytes, keeping `reserve` free on
 * its disk afterwards: the one with the most free space. Null when none has
 * room.
 */
export async function pickFolder(folders: string[], need: number, reserve: number,
  measure: (f: string) => Promise<number | null> = freeBytes): Promise<Place | null> {
  const places: Place[] = [];
  for (const folder of folders) places.push({ folder, free: await measure(folder) });
  const ok = places.filter((p) => p.free != null && p.free - need >= reserve);
  ok.sort((a, b) => (b.free ?? 0) - (a.free ?? 0));
  return ok[0] ?? null;
}

/** Every folder with its free space, for showing in the app. */
export async function measureAll(folders: string[], measure: (f: string) => Promise<number | null> = freeBytes): Promise<Place[]> {
  return Promise.all(folders.map(async (folder) => ({ folder, free: await measure(folder) })));
}
