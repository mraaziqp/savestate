/**
 * Game facts for the Gaming pages: genres, a short description, release year,
 * developer, publisher, players and co-op, and a front cover, from
 * server/data/game-metadata.json (built by scripts/build-game-metadata.mjs
 * from the LaunchBox Games Database, exact title matches only).
 *
 * The file is read the first time it is asked for, not at start-up, and
 * without blocking: a host that never opens Gaming never holds it in memory.
 * Missing file = no facts (the pages say less, nothing breaks).
 */
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export type GameFacts = {
  id: number; n: string; y?: number; g?: string[]; dev?: string; pub?: string;
  d?: string; mp?: number; co?: 0 | 1; box?: string;
};
type MetaFile = { builtAt: string; source: { name: string; url: string; images: string }; games: Record<string, GameFacts> };

const FILE_CANDIDATES = () => [
  path.join(process.cwd(), "server", "data", "game-metadata.json"),
  path.join(process.cwd(), "data", "game-metadata.json"),
];
let loaded: { file: MetaFile; at: number; mtime: number } | null = null;
let loading: Promise<MetaFile | null> | null = null;

export async function gameMeta(): Promise<MetaFile | null> {
  if (loaded && Date.now() - loaded.at < 10 * 60_000) return loaded.file;
  if (loading) return loading;
  loading = (async () => {
    for (const f of FILE_CANDIDATES()) {
      const st = await stat(f).catch(() => null);
      if (!st?.isFile()) continue;
      if (loaded && loaded.mtime === st.mtimeMs) { loaded.at = Date.now(); return loaded.file; }
      try {
        const file = JSON.parse(await readFile(f, "utf8")) as MetaFile;
        if (!file?.games) continue;
        loaded = { file, at: Date.now(), mtime: st.mtimeMs };
        liteCache = null;
        return file;
      } catch { /* a half-written file: try the next */ }
    }
    return loaded?.file ?? null;
  })().finally(() => { loading = null; });
  return loading;
}

export async function factsFor(key: string): Promise<GameFacts | null> {
  const m = await gameMeta();
  return m?.games[key] ?? null;
}

/** LaunchBox's front cover for a game, as a URL; null when it has none. */
export async function coverUrlFor(key: string): Promise<string | null> {
  const m = await gameMeta();
  const f = m?.games[key];
  if (!f?.box || !/^[a-z0-9-]+\.(?:png|jpe?g)$/i.test(f.box)) return null;
  return `${m!.source.images.replace(/\/?$/, "/")}${encodeURIComponent(f.box)}`;
}

/**
 * The library-wide index the Gaming pages filter and group with: no
 * descriptions or covers (those come per game), so it stays small.
 *   key -> [year, genres, max players, co-op (1/0/-1 unknown), publisher]
 */
let liteCache: { builtAt: string; body: string } | null = null;
export async function liteIndex(): Promise<{ builtAt: string; body: string } | null> {
  const m = await gameMeta();
  if (!m) return null;
  if (liteCache && liteCache.builtAt === m.builtAt) return liteCache;
  const games: Record<string, [number, string[], number, number, string]> = {};
  for (const [k, f] of Object.entries(m.games)) games[k] = [f.y ?? 0, f.g ?? [], f.mp ?? 0, f.co ?? -1, f.pub ?? ""];
  liteCache = { builtAt: m.builtAt, body: JSON.stringify({ builtAt: m.builtAt, source: m.source.name, games }) };
  return liteCache;
}
