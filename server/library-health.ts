// Fix My Library: a read-only account of why series and films are still
// incomplete, and one safe repair.
//
// Traced 2026-12-03: 11 series had aired episodes missing (The Simpsons 699,
// Adventure Time 78, Elementary 30, ...) and none of it was visible in one
// place. The causes, in the order they bit:
//   - the NAS drive (N:) came back "Unavailable" after a restart (Windows does
//     not reconnect mapped drives reliably at sign-in): 644 finished episodes
//     sat in Sonarr's queue as "Root folder missing";
//   - the download disk (K:) filled up, so the disk guard paused all 33
//     unfinished downloads;
//   - the deep search filters out every copy that would leave its disk under
//     50 GB free, and reported that as "no well-seeded copy found";
//   - series with more than 150 missing episodes are skipped by the deep search.
//
// report() changes nothing. The one repair, reconnectDrives(), reconnects a
// mapped network drive Windows shows as "Unavailable" with the sign-in already
// saved in Windows, then asks Sonarr and Radarr to try their imports again.
import path from "node:path";
import { readFile, readdir, stat, statfs } from "node:fs/promises";
import { execFile } from "node:child_process";

type ArrCfg = { sonarrUrl?: string; sonarrApiKey?: string; radarrUrl?: string; radarrApiKey?: string } | null;
type QbtCfg = { host: string } | null;

export interface LibraryHealthDeps {
  persistDir: string;
  loadArr: () => Promise<ArrCfg>;
  loadQbt: () => Promise<QbtCfg>;
  qbtLogin: (cfg: any) => Promise<string | null>;
  log: (level: string, msg: string) => void;
  /** True while everything is paused or a game runs: no repairs then. */
  hold?: () => boolean;
}

const GB = 1024 ** 3;
const gb = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : Math.round((n / GB) * 10) / 10);
const DEEP_SEARCH_MAX_MISSING = Number(process.env.NEXUS_DEEP_MAX_MISSING ?? 150) || 150;

async function arr(url: string, key: string, p: string, ms = 30_000): Promise<any> {
  const r = await fetch(`${url.replace(/\/$/, "")}/api/v3/${p}`, { headers: { "X-Api-Key": key }, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
  return r.json();
}

/** Windows mapped drives from `net use`: letter, share, and whether Windows says it works. */
export function parseNetUse(text: string): { letter: string; share: string; status: string }[] {
  const out: { letter: string; share: string; status: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\S+)?\s+([A-Z]:)\s+(\\\\\S+)/.exec(line);
    if (m) out.push({ status: m[1] ?? "", letter: m[2], share: m[3] });
  }
  return out;
}
const netUse = (args: string[]) => new Promise<{ ok: boolean; text: string }>((done) =>
  execFile("net", ["use", ...args], { windowsHide: true, timeout: 60_000 }, (err, stdout, stderr) => done({ ok: !err, text: `${stdout}${stderr}` })));

/** Top-level entries of a folder with their total size; skips what can't be read. */
async function sizeOf(p: string, budget: { files: number }): Promise<number> {
  const st = await stat(p).catch(() => null);
  if (!st) return 0;
  if (!st.isDirectory()) { budget.files--; return st.size; }
  let total = 0;
  for (const e of await readdir(p).catch(() => [] as string[])) {
    if (budget.files <= 0) break;
    total += await sizeOf(path.join(p, e), budget);
  }
  return total;
}

export function createLibraryHealth(deps: LibraryHealthDeps) {
  let cached: { at: number; body: Promise<any> } | null = null;
  let building: Promise<any> | null = null;
  let lastGood: any = null;
  const lastFix = new Map<string, number>();

  async function qbtTorrents(): Promise<{ list: any[]; savePath: string | null }> {
    const cfg = await deps.loadQbt().catch(() => null);
    const cookie = cfg ? await deps.qbtLogin(cfg).catch(() => null) : null;
    if (!cfg || cookie === null) return { list: [], savePath: null };
    const headers = cookie ? { Cookie: cookie } : {};
    const get = (p: string) => fetch(`${cfg.host}/api/v2/${p}`, { headers, signal: AbortSignal.timeout(15_000) }).then((r) => r.json());
    const [list, prefs] = await Promise.all([get("torrents/info").catch(() => []), get("app/preferences").catch(() => null)]);
    return { list: Array.isArray(list) ? list : [], savePath: prefs?.save_path ?? null };
  }

  async function freeAt(p: string): Promise<number | null> {
    const s = await statfs(p).catch(() => null);
    return s ? s.bavail * s.bsize : null;
  }

  async function build() {
    const at = Date.now();
    const cfg = await deps.loadArr().catch(() => null);
    const [{ list: torrents, savePath }, guardRaw, deepRaw, netText] = await Promise.all([
      qbtTorrents(),
      readFile(path.join(deps.persistDir, "disk-guard.json"), "utf8").catch(() => "{}"),
      readFile(path.join(deps.persistDir, "deep-search.json"), "utf8").catch(() => "{}"),
      process.platform === "win32" ? netUse([]).then((r) => r.text) : Promise.resolve(""),
    ]);
    const guardPaused = new Set<string>((() => { try { return JSON.parse(guardRaw).paused ?? []; } catch { return []; } })());
    const tried: Record<string, { at: number; result: string }> = (() => { try { return JSON.parse(deepRaw).tried ?? {}; } catch { return {}; } })();
    const drives = parseNetUse(netText);
    const brokenDrives = drives.filter((d) => !/^OK$/i.test(d.status));

    // ── Storage: every place downloads and the library are written ──
    const storage: any[] = [];
    const seen = new Set<string>();
    const addPlace = async (role: string, p: string, _accessible?: boolean, reported?: number) => {
      const k = `${role}|${p.toLowerCase()}`;
      if (seen.has(k)) return;
      seen.add(k);
      // Measured here, not taken from Sonarr: its figure lags a drive that was
      // just reconnected ("N:\\Series" read as missing a minute after it was back).
      const measured = await freeAt(p.replace(/\\\\/g, "\\"));
      const f = measured ?? (reported != null && Number.isFinite(reported) && reported > 0 ? reported : null);
      const drive = /^[A-Z]:/i.test(p) ? drives.find((d) => d.letter.toUpperCase() === p.slice(0, 2).toUpperCase()) : undefined;
      const ok = f != null;
      const downloads = role.startsWith("Downloads");
      storage.push({
        role, path: p, freeGb: ok ? gb(f) : null, reachable: ok, network: drive?.share ?? null,
        problem: !ok ? (drive ? `The network drive ${drive.letter} (${drive.share}) is not connected` : "This folder can't be reached")
          : f! < 5 * GB ? (downloads ? "Nearly full: downloads to it are paused" : "Nearly full: new episodes and films can't be added to it")
          : f! < 50 * GB ? (downloads ? "Low on space" : "Low on space: the automatic search skips big copies for it") : null,
      });
    };
    if (savePath) await addPlace("Downloads go to", savePath);
    for (const t of torrents) if (t.progress < 1 && t.save_path) await addPlace("Downloads go to", t.save_path);

    const series: any[] = [];
    const films: any[] = [];
    const notImported: any[] = [];
    const errors: string[] = [];
    const byHash = new Map(torrents.map((t: any) => [String(t.hash).toLowerCase(), t]));

    // What one queue record's torrent is doing, in plain words.
    const torrentState = (t: any) => {
      if (!t) return null;
      if (t.progress >= 1) return "finished";
      if (guardPaused.has(t.hash) || (/^(paused|stopped)DL$/.test(t.state) && (storage.find((s) => s.path === t.save_path)?.freeGb ?? 99) < 5)) return "paused-disk";
      if (t.state === "error" || t.state === "missingFiles") return "error";
      if (/^(paused|stopped)DL$/.test(t.state)) return "paused";
      if (t.state === "stalledDL" || (t.num_seeds === 0 && t.dlspeed === 0)) return "no-seeders";
      return "downloading";
    };

    // ── TV ──
    if (cfg?.sonarrUrl && cfg.sonarrApiKey) {
      const S = { url: cfg.sonarrUrl, key: cfg.sonarrApiKey };
      try {
        const [all, roots, queue] = await Promise.all([
          arr(S.url, S.key, "series"), arr(S.url, S.key, "rootfolder"),
          arr(S.url, S.key, "queue?pageSize=2000&includeEpisode=true", 60_000),
        ]);
        for (const r of roots) await addPlace("TV library", r.path, r.accessible, Number(r.freeSpace));
        const qBy = new Map<number, any[]>();
        for (const q of queue.records ?? []) qBy.set(q.seriesId, [...(qBy.get(q.seriesId) ?? []), q]);
        const now = Date.now();
        for (const s of all) {
          const eps: any[] = await arr(S.url, S.key, `episode?seriesId=${s.id}`).catch(() => []);
          const aired = eps.filter((e) => e.seasonNumber > 0 && e.airDateUtc && Date.parse(e.airDateUtc) < now && e.monitored);
          const missingEps = aired.filter((e) => !e.hasFile);
          if (!missingEps.length || !s.monitored) continue;
          const bySeason: Record<number, number> = {};
          for (const e of missingEps) bySeason[e.seasonNumber] = (bySeason[e.seasonNumber] ?? 0) + 1;
          const root = roots.find((r: any) => s.path.toLowerCase().startsWith(String(r.path).toLowerCase().replace(/\\\\/g, "\\")))
            ?? roots.find((r: any) => s.path.slice(0, 2).toLowerCase() === String(r.path).slice(0, 2).toLowerCase());
          const rootPlace = root ? storage.find((p) => p.role === "TV library" && p.path === root.path) : null;
          const qs = qBy.get(s.id) ?? [];
          const counts: Record<string, number> = {};
          const msgs = new Map<string, number>();
          for (const q of qs) {
            const t = byHash.get(String(q.downloadId ?? "").toLowerCase());
            const st = q.trackedDownloadState === "importBlocked" || q.trackedDownloadState === "importPending" ? "import-blocked" : torrentState(t) ?? "queued";
            counts[st] = (counts[st] ?? 0) + 1;
            for (const m of (q.statusMessages ?? []).flatMap((x: any) => x.messages ?? [])) msgs.set(m, (msgs.get(m) ?? 0) + 1);
            if (st === "import-blocked" && t?.progress >= 1 && !notImported.some((n) => n.hash === t.hash)) {
              notImported.push({ hash: t.hash, name: t.name, sizeGb: gb(t.size), app: "Sonarr", reason: (q.statusMessages ?? []).flatMap((x: any) => x.messages ?? [])[0] ?? q.errorMessage ?? "Waiting to be imported" });
            }
          }
          const deep = Object.entries(tried).filter(([k]) => k.startsWith(`tv:${s.id}:`)).map(([k, v]) => ({ season: Number(k.split(":")[2]), result: v.result, at: v.at }));
          // The one reason that matters most, and what fixes it.
          let why: string, fix: string, kind: string;
          const rootMissing = [...msgs.keys()].some((m) => /root folder missing/i.test(m));
          if (rootPlace ? !rootPlace.reachable : rootMissing) {
            kind = "storage"; why = `Its folder can't be reached${rootPlace?.network ? ` (network drive ${rootPlace.path.slice(0, 2)} is not connected)` : ""}, so finished episodes can't be put in the library.`;
            fix = rootPlace?.network ? "SaveState reconnects the drive by itself; if it keeps failing, check the NAS is switched on." : "Check the drive holding this series is plugged in.";
          } else if (counts["paused-disk"]) {
            kind = "disk"; why = `${counts["paused-disk"]} download(s) are paused because the download disk is nearly full.`;
            fix = "SaveState moves downloads to another download folder with room when one is listed (NEXUS_DOWNLOAD_FOLDERS); otherwise free space on the download disk.";
          } else if (counts["import-blocked"]) {
            const top = [...msgs].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
            kind = "import"; why = `${counts["import-blocked"]} finished download(s) weren't added to the library${top ? `: "${top}"` : "."}`;
            fix = /not enough free space/i.test(top) ? `The disk holding this series is full${rootPlace ? ` (${rootPlace.path}: ${rootPlace.freeGb ?? 0} GB free)` : ""}. Free space on it, or give Sonarr a root folder on a disk with room. Removing safe downloads frees the download disks, not this one.`
              : /root folder missing/i.test(top) ?"The folder can be reached again; Sonarr retries these within a few minutes." : /not an upgrade/i.test(top) ? "The library already has better copies of those episodes; these downloads can be removed." : "Open Sonarr's Activity page to see each one.";
          } else if (counts["downloading"]) {
            kind = "downloading"; why = `${counts["downloading"]} download(s) on the way.`; fix = "Nothing to do.";
          } else if (counts["no-seeders"] || counts["paused"] || counts["error"]) {
            kind = "stalled"; why = `${(counts["no-seeders"] ?? 0) + (counts["paused"] ?? 0) + (counts["error"] ?? 0)} download(s) not moving (nobody sharing them, paused, or an error).`;
            fix = "They carry on when people share them again; a stuck one can be removed so another copy is searched for.";
          } else if (missingEps.length > DEEP_SEARCH_MAX_MISSING) {
            kind = "too-many"; why = `${missingEps.length} episodes missing: more than the automatic search takes on for one series (${DEEP_SEARCH_MAX_MISSING}).`;
            fix = "Search it one season at a time in Sonarr.";
          } else if (deep.some((d) => /not enough disk space|too little room/i.test(d.result))) {
            kind = "space"; why = "The automatic search skipped copies because the series' disk would be left with too little room.";
            fix = "Free space on that disk, or move the series to a disk with more room.";
          } else if (deep.length) {
            const last = deep.sort((a, b) => b.at - a.at)[0];
            kind = "not-found"; why = `No suitable copy found online yet (last tried ${new Date(last.at).toISOString().slice(0, 10)}: ${last.result}).`;
            fix = "SaveState looks again every 6 hours.";
          } else { kind = "waiting"; why = "Waiting for the next automatic search."; fix = "SaveState looks again every 6 hours."; }
          series.push({
            id: s.id, title: s.title, have: aired.length - missingEps.length, total: aired.length, missing: missingEps.length,
            missingBySeason: bySeason, folder: s.path, queue: counts, kind, why, fix, deepSearch: deep.slice(0, 6),
          });
        }
      } catch (e: any) { errors.push(`Sonarr: ${e.message}`); }
    }

    // ── Films ──
    if (cfg?.radarrUrl && cfg.radarrApiKey) {
      const R = { url: cfg.radarrUrl, key: cfg.radarrApiKey };
      try {
        const [movies, roots, queue] = await Promise.all([arr(R.url, R.key, "movie", 60_000), arr(R.url, R.key, "rootfolder"), arr(R.url, R.key, "queue?pageSize=1000", 60_000)]);
        for (const r of roots) await addPlace("Film library", r.path, r.accessible, Number(r.freeSpace));
        const qBy = new Map<number, any>((queue.records ?? []).map((q: any) => [q.movieId, q]));
        for (const m of movies) {
          if (!m.monitored || m.hasFile || !m.isAvailable) continue;
          const q = qBy.get(m.id);
          const t = q ? byHash.get(String(q.downloadId ?? "").toLowerCase()) : null;
          const st = q ? (q.trackedDownloadState === "importBlocked" ? "import-blocked" : torrentState(t) ?? "queued") : null;
          const deep = tried[`movie:${m.id}`];
          if (st === "import-blocked" && t?.progress >= 1) notImported.push({ hash: t.hash, name: t.name, sizeGb: gb(t.size), app: "Radarr", reason: (q.statusMessages ?? []).flatMap((x: any) => x.messages ?? [])[0] ?? "Waiting to be imported" });
          films.push({
            id: m.id, title: `${m.title} (${m.year})`, state: st ?? "not-found",
            why: st === "paused-disk" ? "Paused: the download disk is nearly full." : st === "downloading" ? "Downloading." : st === "import-blocked" ? "Downloaded but not added to the library." : st === "no-seeders" ? "Nobody is sharing it right now." : st ? "Queued." : deep ? `Not found yet (last tried ${new Date(deep.at).toISOString().slice(0, 10)}: ${deep.result}).` : "Waiting for the next automatic search.",
          });
        }
      } catch (e: any) { errors.push(`Radarr: ${e.message}`); }
    }

    // ── Files in the download folders that no download owns ──
    const orphans: any[] = [];
    const owned = new Set(torrents.map((t: any) => String(t.content_path ?? path.join(t.save_path ?? "", t.name ?? "")).toLowerCase()));
    const ownedNames = new Set(torrents.map((t: any) => String(t.name ?? "").toLowerCase()));
    // Only TV and film download folders: a games folder (E:\ROMS\...) is huge,
    // on a slow disk, and not the downloader's business.
    const mediaTorrent = (t: any) => /sonarr|radarr|tv|movie|film/i.test(String(t.category ?? ""));
    for (const dir of new Set([savePath, ...torrents.filter(mediaTorrent).map((t: any) => t.save_path)].filter(Boolean) as string[])) {
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        const full = path.join(dir, name);
        if (owned.has(full.toLowerCase()) || ownedNames.has(name.toLowerCase()) || /^(incomplete|temp)$/i.test(name)) continue;
        if ([...ownedNames].some((n) => n && (name.toLowerCase().startsWith(n) || n.startsWith(name.toLowerCase().replace(/\.(mkv|mp4|avi|!qb)$/i, ""))))) continue;
        const st = await stat(full).catch(() => null);
        orphans.push({ path: full, sizeGb: gb(await sizeOf(full, { files: 5000 })), modified: st ? new Date(st.mtimeMs).toISOString().slice(0, 10) : null });
      }
    }
    orphans.sort((a, b) => (b.sizeGb ?? 0) - (a.sizeGb ?? 0));
    series.sort((a, b) => b.missing - a.missing);
    const safe = await safeToDelete(torrents, cfg).catch((e) => { errors.push(`Safe-to-delete check: ${e.message}`); return [] as SafeItem[]; });

    return {
      at,
      summary: {
        seriesIncomplete: series.length, episodesMissing: series.reduce((n, s) => n + s.missing, 0),
        filmsMissing: films.length, notImported: notImported.length,
        storageProblems: storage.filter((s) => s.problem).length + brokenDrives.length,
        untrackedGb: Math.round(orphans.reduce((n, o) => n + (o.sizeGb ?? 0), 0)),
        safeToDelete: safe.length, safeToDeleteFreesGb: Math.round(safe.reduce((n, s) => n + s.freesGb, 0) * 10) / 10,
      },
      storage, networkDrives: drives, series, films, notImported, untracked: orphans.slice(0, 200), safeToDelete: safe, errors,
    };
  }

  // ── Safe to delete ──
  // A finished download is safe to remove when Sonarr/Radarr recorded copying
  // it into the library, it has left their queue, and every file they copied
  // is still there. The library keeps its own copy; only the download and its
  // seeding go. It frees space only when the library is on another disk
  // (a same-disk import is a hard link).
  const VIDEO = /\.(mkv|mp4|m4v|avi|mov|wmv|ts|m2ts|webm|mpg|mpeg)$/i;
  const SAMPLE = /(^|[\\/._ -])sample([\\/._ -]|$)/i;
  const norm = (p: string) => path.resolve(p.replace(/\\\\/g, "\\")).toLowerCase().replace(/[\\/]+$/, "");
  /** A torrent's files (name, size), or null if qBittorrent can't be asked. */
  async function qbtFiles(hash: string): Promise<any[] | null> {
    const q = await deps.loadQbt().catch(() => null);
    const cookie = q ? await deps.qbtLogin(q).catch(() => null) : null;
    if (!q || cookie === null) return null;
    const r = await fetch(`${q.host}/api/v2/torrents/files?hash=${encodeURIComponent(hash)}`, { headers: cookie ? { Cookie: cookie } : {}, signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const j = r?.ok ? await r.json().catch(() => null) : null;
    return Array.isArray(j) ? j : null;
  }
  type SafeItem = { hash: string; name: string; app: string; sizeGb: number; freesGb: number; savePath: string; importedTo: string[]; why: string };
  async function safeToDelete(torrents: any[], cfg: any): Promise<SafeItem[]> {
    const apps = [
      { app: "Sonarr", cat: /sonarr|tv/i, url: cfg?.sonarrUrl, key: cfg?.sonarrApiKey },
      { app: "Radarr", cat: /radarr|movie|film/i, url: cfg?.radarrUrl, key: cfg?.radarrApiKey },
    ].filter((a) => a.url && a.key);
    const out: SafeItem[] = [];
    for (const a of apps) {
      const queue = await arr(a.url, a.key, "queue?pageSize=2000", 60_000).catch(() => null);
      if (!queue) continue;   // unknown queue: say nothing rather than guess
      const queued = new Set((queue.records ?? []).map((q: any) => String(q.downloadId ?? "").toLowerCase()));
      for (const t of torrents) {
        if (t.progress < 1 || !a.cat.test(String(t.category ?? "")) || queued.has(String(t.hash).toLowerCase())) continue;
        const hist = await arr(a.url, a.key, `history?downloadId=${String(t.hash).toUpperCase()}&pageSize=200`).catch(() => null);
        const imported = [...new Set<string>((hist?.records ?? []).filter((r: any) => r.eventType === "downloadFolderImported")
          .map((r: any) => String(r.data?.importedPath ?? "")).filter(Boolean))];
        if (!imported.length) continue;
        const sizes = await Promise.all(imported.map((p) => stat(p).then((s) => (s.isFile() ? s.size : -1), () => -1)));
        if (sizes.some((n) => n <= 0)) continue;
        // The library copies must not be the download's own files (removing the
        // download would then remove them too).
        const own = norm(String(t.content_path || path.join(String(t.save_path ?? ""), String(t.name ?? ""))));
        if (!own || imported.some((p) => { const q = norm(p); return q === own || q.startsWith(own + "\\") || q.startsWith(own + "/"); })) continue;
        // Every video in the download must be in the library as a file of exactly
        // the same size: then nothing is lost, even from a season pack that was
        // only partly imported.
        const files = await qbtFiles(t.hash);
        if (!files) continue;
        const videos = files.filter((f: any) => VIDEO.test(f.name) && !SAMPLE.test(f.name) && f.size >= 30 * 1024 * 1024);
        if (!videos.length) continue;
        const left = [...sizes];
        if (!videos.every((v: any) => { const i = left.indexOf(v.size); if (i < 0) return false; left.splice(i, 1); return true; })) continue;
        const sameDisk = imported.every((p) => p.slice(0, 2).toLowerCase() === String(t.save_path ?? "").slice(0, 2).toLowerCase());
        out.push({
          hash: t.hash, name: t.name, app: a.app, sizeGb: gb(t.size) ?? 0, freesGb: sameDisk ? 0 : (gb(t.size) ?? 0), savePath: t.save_path,
          importedTo: imported.slice(0, 5),
          why: `${a.app} copied ${videos.length === 1 ? "its video" : `all ${videos.length} of its videos`} into the library, and each library copy is there at exactly the same size.`,
        });
      }
    }
    return out.sort((x, y) => y.freesGb - x.freesGb || y.sizeGb - x.sizeGb);
  }

  /** Removes downloads from qBittorrent (with their files) after checking each is still safe to delete. */
  async function removeSafe(hashes: string[]): Promise<{ removed: string[]; freedGb: number }> {
    const want = new Set(hashes.map((h) => String(h).toLowerCase()));
    const [cfg, { list }] = await Promise.all([deps.loadArr().catch(() => null), qbtTorrents()]);
    // Each chosen download is checked again now, and only those: quick, so the
    // page never times out while removing.
    const chosen = list.filter((t: any) => want.has(String(t.hash).toLowerCase()));
    const safe = (await safeToDelete(chosen, cfg)).filter((s) => want.has(String(s.hash).toLowerCase()));
    if (!safe.length) return { removed: [], freedGb: 0 };
    const q = await deps.loadQbt().catch(() => null);
    const cookie = q ? await deps.qbtLogin(q).catch(() => null) : null;
    if (!q || cookie === null) return { removed: [], freedGb: 0 };
    const r = await fetch(`${q.host}/api/v2/torrents/delete`, {
      method: "POST", headers: { Referer: q.host, ...(cookie ? { Cookie: cookie } : {}) },
      body: new URLSearchParams({ hashes: safe.map((s) => s.hash).join("|"), deleteFiles: "true" }), signal: AbortSignal.timeout(30_000),
    }).catch(() => null);
    if (!r?.ok) return { removed: [], freedGb: 0 };
    cached = null;
    const freedGb = Math.round(safe.reduce((n, s) => n + s.freesGb, 0) * 10) / 10;
    deps.log("INFO", `Removed ${safe.length} download(s) already in the library (frees ${freedGb} GB): ${safe.map((s) => s.name).join("; ")}`);
    return { removed: safe.map((s) => s.name), freedGb };
  }

  /** Read-only report; built at most once a minute. */
  /**
   * The report, rebuilt at most once a minute. A rebuild can take minutes on a
   * busy PC; the page must never wait past Cloudflare's 100 s limit, so after
   * 2 s the last finished report is returned (marked stale) while the new one
   * carries on, and with none yet the caller is told to try again shortly.
   */
  function report(fresh = false) {
    if (fresh || !cached || Date.now() - cached.at > 60_000) {
      if (!building) {
        const body = build();
        building = body;
        cached = { at: Date.now(), body };
        body.then((r) => { lastGood = r; }, () => { cached = null; }).finally(() => { building = null; });
      }
    }
    const body = cached!.body;
    const timeout = (ms: number) => new Promise<any>((done) => setTimeout(() => done(null), ms));
    return Promise.race([body, timeout(lastGood ? 2_000 : 80_000)]).then((r) => {
      if (r) return r;
      if (lastGood) return { ...lastGood, stale: true };
      throw new Error("Still checking the library: try again in a minute.");
    });
  }

  /** Reconnects mapped network drives Windows lists as not OK, with the sign-in Windows already holds. */
  async function reconnectDrives(): Promise<string[]> {
    if (process.platform !== "win32" || deps.hold?.()) return [];
    const drives = parseNetUse((await netUse([])).text).filter((d) => !/^OK$/i.test(d.status));
    const fixed: string[] = [];
    for (const d of drives) {
      // Some status words ("Disconnected") mean Windows reconnects on first use: try reading it first.
      if (await stat(`${d.letter}\\`).then(() => true, () => false)) continue;
      if (Date.now() - (lastFix.get(d.letter) ?? 0) < 4 * 60_000) continue;
      lastFix.set(d.letter, Date.now());
      await netUse([d.letter, "/delete", "/y"]);
      const r = await netUse([d.letter, d.share, "/persistent:yes"]);
      if (r.ok && (await stat(`${d.letter}\\`).then(() => true, () => false))) {
        fixed.push(`${d.letter} (${d.share})`);
        deps.log("INFO", `Reconnected the network drive ${d.letter} (${d.share})`);
      } else {
        deps.log("WARN", `Network drive ${d.letter} (${d.share}) is not connected and could not be reconnected: ${r.text.trim().split(/\r?\n/).pop()}`);
      }
    }
    if (fixed.length) {
      cached = null;
      const cfg = await deps.loadArr().catch(() => null);
      for (const [url, key] of [[cfg?.sonarrUrl, cfg?.sonarrApiKey], [cfg?.radarrUrl, cfg?.radarrApiKey]]) {
        if (!url || !key) continue;
        await fetch(`${url.replace(/\/$/, "")}/api/v3/command`, { method: "POST", headers: { "X-Api-Key": key, "Content-Type": "application/json" }, body: JSON.stringify({ name: "RefreshMonitoredDownloads" }), signal: AbortSignal.timeout(15_000) }).catch(() => {});
      }
    }
    return fixed;
  }

  function start() {
    if (process.platform !== "win32") return;
    setTimeout(() => void reconnectDrives().catch(() => {}), 90_000).unref?.();
    setInterval(() => void reconnectDrives().catch(() => {}), 5 * 60_000).unref?.();
    // Kept ready in the background, so the Fix my library card opens at once
    // (a full check takes about a minute on this PC).
    setTimeout(() => void report(true).catch(() => {}), 2 * 60_000).unref?.();
    setInterval(() => void report(true).catch(() => {}), 10 * 60_000).unref?.();
  }

  return { report, reconnectDrives, start, removeSafe };
}
