/**
 * Theme Studio: how SaveState looks for one person.
 *
 * One row per account, or per household profile (a child's theme is theirs,
 * not the parent's). The wallpaper sits in the same row, so it is as private
 * as the account, is in the database backup, and has no file path to guess.
 * Every request works on the caller's own row; no route takes a user id.
 */
import type express from "express";
import expressLib from "express";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Caller } from "./access.ts";

const MAX_UPLOAD = 12 * 1024 * 1024;
const MAX_STORED = 2 * 1024 * 1024;

const ONE_OF: Record<string, string[]> = {
  mode: ["auto", "light", "dark"],
  bg: ["solid", "gradient", "atmospheric", "minimal", "off"],
  intensity: ["off", "subtle", "medium", "strong"],
  density: ["compact", "comfortable", "spacious"],
  card: ["flat", "soft", "elevated", "glass"],
  motion: ["off", "subtle", "full"],
  sidebar: ["expanded", "compact", "auto"],
  font: ["modern", "simple", "classic"],
};
/** Only known settings survive; anything odd is dropped, never stored. Theme,
 *  accent and wallpaper names are checked by shape, so a new one needs no server change. */
export function cleanPrefs(raw: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const [k, list] of Object.entries(ONE_OF)) if (typeof r[k] === "string" && list.includes(r[k] as string)) out[k] = r[k] as string;
  if (typeof r.theme === "string" && /^[a-z]{2,20}$/.test(r.theme)) out.theme = r.theme;
  if (typeof r.accent === "string" && /^([a-z]{2,20}|#[0-9a-f]{6})$/i.test(r.accent)) out.accent = r.accent.toLowerCase();
  if (typeof r.wallpaper === "string" && /^[a-z-]{2,20}$/.test(r.wallpaper)) out.wallpaper = r.wallpaper;
  if (typeof r.dim === "number" && Number.isFinite(r.dim)) out.dim = Math.min(95, Math.max(70, Math.round(r.dim)));
  return out;
}
const isImage = (b: Buffer) => b.length > 64 && ((b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)
  || b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  || (b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP"));

export type AppearanceDeps = {
  query: <T = any>(sql: string, params?: unknown[]) => Promise<T[] | null>;
  dbUp: () => boolean;
  callerOf: (req: express.Request) => Promise<Caller>;
  ffmpeg?: () => Promise<string | null>;
  log: (level: string, msg: string) => void;
};

export function registerAppearance(app: express.Express, deps: AppearanceDeps) {
  let ready = false;
  async function schema(): Promise<boolean> {
    if (ready) return true;
    if (!deps.dbUp()) return false;
    ready = !!(await deps.query(`CREATE TABLE IF NOT EXISTS user_appearance (
      owner TEXT PRIMARY KEY, prefs JSONB NOT NULL DEFAULT '{}'::jsonb, wallpaper BYTEA, wallpaper_id TEXT,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`));
    return ready;
  }
  const guard = (h: (req: express.Request, res: express.Response, owner: string) => Promise<unknown>) =>
    async (req: express.Request, res: express.Response) => {
      try {
        const c = await deps.callerOf(req).catch(() => null);
        const owner = !c?.authed || c.stale ? "" : c.profile ? `p-${c.profile.id}` : c.userId ? `u-${c.userId}` : c.host ? "host" : "";
        if (!owner) return res.status(401).json({ error: "Please sign in" });
        if (!(await schema())) return res.status(503).json({ error: "Your look can't be saved right now. Please try again shortly." });
        await h(req, res, owner);
      } catch (e: any) {
        deps.log("ERROR", `Appearance: ${req.method} ${req.path}: ${e?.message ?? e}`);
        if (!res.headersSent) res.status(500).json({ error: "That didn't work. Please try again." });
      }
    };
  const must = <T,>(rows: T[] | null): T[] => { if (!rows) throw new Error("database query failed"); return rows; };

  app.get("/api/appearance", guard(async (_req, res, owner) => {
    const r = must(await deps.query<{ prefs: unknown; wallpaper_id: string | null }>("SELECT prefs, wallpaper_id FROM user_appearance WHERE owner = $1", [owner]))[0];
    res.setHeader("Cache-Control", "no-store");
    res.json({ prefs: r ? cleanPrefs(r.prefs) : null, wallpaperId: r?.wallpaper_id ?? null });
  }));

  app.put("/api/appearance", expressLib.json({ limit: "8kb" }), guard(async (req, res, owner) => {
    const prefs = cleanPrefs(req.body?.prefs);
    must(await deps.query(`INSERT INTO user_appearance (owner, prefs) VALUES ($1, $2::jsonb)
      ON CONFLICT (owner) DO UPDATE SET prefs = EXCLUDED.prefs, updated_at = NOW() RETURNING owner`, [owner, JSON.stringify(prefs)]));
    res.json({ ok: true, prefs });
  }));

  /** Re-drawn by ffmpeg: at most 1920 px, and nothing but pixels left (no location, no camera data). */
  async function redraw(body: Buffer): Promise<Buffer | null> {
    const ffmpeg = await deps.ffmpeg?.().catch(() => null);
    // No ffmpeg: the app already sends a small JPEG drawn by the browser.
    if (!ffmpeg) return body[0] === 0xff && body.length <= MAX_STORED ? body : null;
    const dir = await mkdtemp(path.join(os.tmpdir(), "nx-wall-"));
    try {
      const from = path.join(dir, "in"), to = path.join(dir, "out.jpg");
      await writeFile(from, body);
      const ok = await new Promise<boolean>((done) => execFile(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", "-max_pixels", "60000000", "-i", from, "-frames:v", "1",
        "-vf", "scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease", "-map_metadata", "-1", "-q:v", "5", to], { timeout: 20_000, windowsHide: true }, (e) => done(!e)));
      return ok ? await readFile(to).catch(() => null) : null;
    } finally { await rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }
  let drawing = 0;
  app.put("/api/appearance/wallpaper", expressLib.raw({ type: () => true, limit: MAX_UPLOAD }), guard(async (req, res, owner) => {
    const body = req.body as Buffer;
    if (!Buffer.isBuffer(body) || !isImage(body)) return res.status(415).json({ error: "Choose a photo: JPEG, PNG or WebP." });
    if (drawing >= 2) return res.status(429).json({ error: "Busy for a moment. Please try again." });
    drawing++;
    const out = await redraw(body).finally(() => { drawing--; });
    if (!out || out.length > MAX_STORED) return res.status(415).json({ error: "That picture couldn't be read. Try another one." });
    const id = Date.now().toString(36);
    must(await deps.query(`INSERT INTO user_appearance (owner, wallpaper, wallpaper_id) VALUES ($1, $2, $3)
      ON CONFLICT (owner) DO UPDATE SET wallpaper = EXCLUDED.wallpaper, wallpaper_id = EXCLUDED.wallpaper_id, updated_at = NOW() RETURNING owner`, [owner, out, id]));
    res.json({ ok: true, wallpaperId: id, bytes: out.length });
  }));
  app.get("/api/appearance/wallpaper", guard(async (_req, res, owner) => {
    const r = must(await deps.query<{ wallpaper: Buffer | null }>("SELECT wallpaper FROM user_appearance WHERE owner = $1", [owner]))[0];
    if (!r?.wallpaper) return res.status(404).json({ error: "No picture saved" });
    res.setHeader("Content-Type", "image/jpeg");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.end(r.wallpaper);
  }));
  app.delete("/api/appearance/wallpaper", guard(async (_req, res, owner) => {
    must(await deps.query("UPDATE user_appearance SET wallpaper = NULL, wallpaper_id = NULL, updated_at = NOW() WHERE owner = $1 RETURNING owner", [owner]));
    res.json({ ok: true });
  }));
}
