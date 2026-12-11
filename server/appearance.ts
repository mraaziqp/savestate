/**
 * Theme Studio: how SaveState looks for one person.
 *
 * One row per account, or per household profile (a child's theme is theirs,
 * not the parent's). Own wallpapers are kept on the device, not here; the
 * wallpaper column only holds pictures saved by older versions until removed.
 * Every request works on the caller's own row; no route takes a user id.
 */
import type express from "express";
import expressLib from "express";
import type { Caller } from "./access.ts";


const ONE_OF: Record<string, string[]> = {
  mode: ["auto", "light", "dark"],
  bg: ["solid", "gradient", "atmospheric", "minimal", "off"],
  intensity: ["off", "subtle", "medium", "strong"],
  density: ["compact", "comfortable", "spacious"],
  card: ["flat", "soft", "elevated", "glass", "outline"],
  motion: ["off", "minimal", "subtle", "full"],
  sidebar: ["expanded", "compact", "auto"],
  font: ["modern", "simple", "classic", "rounded", "gaming", "compact"],
  radius: ["sharp", "soft", "round", "pill"],
  edge: ["none", "hairline", "glow", "neon", "gold", "rgb", "pixel"],
  width: ["narrow", "normal", "wide", "full"],
};
/** Numbers with their range. The wallpaper's own position and filters are not here: they stay on the device. */
const RANGE: Record<string, [number, number]> = { dim: [70, 95], text: [85, 125], panel: [35, 100], fxd: [0, 100], fxs: [25, 200] };
/** Only known settings survive; anything odd is dropped, never stored. Theme,
 *  accent and wallpaper names are checked by shape, so a new one needs no server change. */
export function cleanPrefs(raw: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  for (const [k, list] of Object.entries(ONE_OF)) if (typeof r[k] === "string" && list.includes(r[k] as string)) out[k] = r[k] as string;
  if (typeof r.theme === "string" && /^[a-z]{2,20}$/.test(r.theme)) out.theme = r.theme;
  if (typeof r.accent === "string" && /^([a-z]{2,20}|#[0-9a-f]{6})$/i.test(r.accent)) out.accent = r.accent.toLowerCase();
  if (typeof r.wallpaper === "string" && /^[a-z-]{2,20}$/.test(r.wallpaper) && r.wallpaper !== "mine") out.wallpaper = r.wallpaper;
  if (typeof r.accent2 === "string" && /^#[0-9a-f]{6}$/i.test(r.accent2)) out.accent2 = r.accent2.toLowerCase();
  if (typeof r.art === "string" && /^[a-z]{0,20}$/.test(r.art)) out.art = r.art;
  if (typeof r.fx === "string" && /^[a-z]{2,12}$/.test(r.fx)) out.fx = r.fx;
  for (const [k, [lo, hi]] of Object.entries(RANGE)) if (typeof r[k] === "number" && Number.isFinite(r[k])) out[k] = Math.min(hi, Math.max(lo, Math.round(r[k] as number)));
  return out;
}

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

  // Own wallpapers stay on the device they were chosen on (the app keeps them
  // in the browser's storage). Nothing new is taken in here; a picture saved
  // by an older version can still be fetched once (to move it) and removed.
  app.put("/api/appearance/wallpaper", guard(async (_req, res) => {
    res.status(410).json({ error: "Your own wallpaper now stays on your device. Update SaveState and choose it again." });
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
