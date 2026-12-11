/**
 * Host paths stay on the host. Members' browsers used to receive full Windows
 * paths (C:\Users\<name>\nexus-cloud-media\movies\...) in the media library,
 * recommendations, watch progress and shared folders. For anyone who isn't an
 * admin, every JSON answer now carries an alias instead:
 *
 *   C:\Users\<name>\nexus-cloud-media\movies\Film.mkv  ->  @r9\movies\Film.mkv
 *   D:\Films\Film.mkv  (outside every known root)    ->  @vD\Films\Film.mkv
 *
 * Folder and file names after the root are kept (pages read show and season
 * names from them). Aliases are worked out from the root list, not stored, so
 * they survive a restart. Anything a page sends back (query string or JSON
 * body) is expanded to the real path before a route sees it.
 */
import path from "node:path";

const ALIAS = /^@(r(\d+)|v([A-Za-z]))(?=$|[\\/])/;

export function createPathAlias(roots: () => string[]) {
  let cache: { key: string; list: Array<{ root: string; lower: string; i: number }> } | null = null;

  /** The roots, outermost first: the alias hides as little of the folder layout as possible. */
  function list() {
    const raw = roots().filter(Boolean).map((r) => path.win32.normalize(path.resolve(r)).replace(/[\\/]+$/, ""));
    const key = raw.join("|");
    if (cache?.key === key) return cache.list;
    const l = raw.map((root, i) => ({ root, lower: root.toLowerCase(), i }));
    cache = { key, list: [...l].sort((a, b) => a.root.length - b.root.length) };
    return cache.list;
  }

  function aliasOne(p: string): string {
    const norm = p.replace(/\//g, "\\");
    const lower = norm.toLowerCase();
    for (const r of list()) {
      if (lower === r.lower || lower.startsWith(r.lower + "\\")) return `@r${r.i}` + p.slice(r.root.length);
    }
    return `@v${p[0].toUpperCase()}` + p.slice(2);
  }

  /** A string as a member may see it. */
  function hide(s: string): string {
    if (s.length < 3 || s.indexOf(":") < 0) return s;
    if (/^[A-Za-z]:[\\/]/.test(s)) return aliasOne(s);
    // A path inside a message ("Couldn't read C:\Users\..."): roots first, then any drive.
    let out = s;
    for (const r of [...list()].reverse()) {
      if (out.toLowerCase().includes(r.lower)) out = out.replace(new RegExp(r.root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), `@r${r.i}`);
    }
    return out.replace(/(^|[^A-Za-z0-9])([A-Za-z]):[\\/](?![\\/])/g, (_m, pre, d) => `${pre}@v${d.toUpperCase()}\\`);
  }

  /** An alias back to the real path (anything else unchanged). */
  function expand(s: string): string {
    const m = ALIAS.exec(s);
    if (!m) return s;
    if (m[2] !== undefined) {
      const r = list().find((x) => x.i === Number(m[2]));
      return r ? r.root + s.slice(m[0].length) : s;
    }
    return `${m[3].toUpperCase()}:` + (s.slice(m[0].length) || "\\");
  }

  function deep(v: unknown, f: (s: string) => string, depth = 0): unknown {
    if (typeof v === "string") return f(v);
    if (depth > 40 || v == null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map((x) => deep(x, f, depth + 1));
    if (Buffer.isBuffer(v) || v instanceof Date) return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) out[k] = deep(x, f, depth + 1);
    return out;
  }

  /** Changes `v` in place where it can (req.query, req.body). */
  function expandInPlace(v: any, depth = 0) {
    if (depth > 40 || v == null || typeof v !== "object") return;
    for (const k of Object.keys(v)) {
      const x = v[k];
      if (typeof x === "string") { if (x.startsWith("@")) v[k] = expand(x); }
      else expandInPlace(x, depth + 1);
    }
  }

  return { hide, expand, hideAll: (v: unknown) => deep(v, hide), expandInPlace };
}
