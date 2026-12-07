/**
 * My Cloud allowances and the owner's storage page.
 *
 * What an account may keep, biggest first:
 *   - admins and the household's "unlimited" tier: no practical limit;
 *   - the plan's own storage (Plans > storage GB);
 *   - a free allowance recorded for the account in free_storage_grants.
 *
 * A free allowance is only handed out while real disk space stands behind it
 * (every file is kept twice, so "real" means half the free space). Until
 * 2026-12-07 sign-up promised 50 GB to the first 100 people: 5 TB, on disks
 * with about 100 GB free. Allowances given then are kept.
 *
 * Plans with storage can't be bought until the owner switches storage sales
 * on, and that is refused while the disks can't hold what is being sold.
 */
import type express from "express";
import expressLib from "express";
import path from "node:path";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Allowance } from "./phone-backup.ts";

const GB = 1024 ** 3;
const UNLIMITED = 4 * 1024 * GB;
export type CloudSettings = { freeGb: number; freeMaxFileGb: number; paidMaxFileGb: number; sellStorage: boolean };
const DEFAULTS: CloudSettings = { freeGb: 2, freeMaxFileGb: 1, paidMaxFileGb: 10, sellStorage: false };

type Overview = { usableBytes: number; secondCopies: boolean; people: Array<{ owner: string; usedBytes: number; files: number; copies: { total: number; copied: number } | null }>; [k: string]: unknown };
export type CloudPlanDeps = {
  persistDir: string;
  query: <T = any>(sql: string, params?: unknown[]) => Promise<T[] | null>;
  tierOf: (caller: any) => { id: string; storageLimitGb: number | null };
  tiers: () => Array<{ id: string; name: string; priceCents: number; isPublic: boolean; storageLimitGb: number | null }>;
  overview: () => Promise<Overview>;
  recover: () => Promise<{ restored: number }>;
  log: (level: string, msg: string) => void;
};

/** How many more free allowances the disks can back. */
export const placesLeft = (usableBytes: number, freeGb: number, promisedGb: number) =>
  freeGb <= 0 ? 0 : Math.max(0, Math.floor((usableBytes / GB - promisedGb) / freeGb));

export function createCloudPlan(deps: CloudPlanDeps) {
  const file = path.join(deps.persistDir, "cloud-settings.json");
  let settings: CloudSettings = { ...DEFAULTS };
  const loaded = readFile(file, "utf8").then((t) => { settings = { ...DEFAULTS, ...JSON.parse(t) }; }, () => {});

  // kind 'first100' is the old 50 GB offer; 'launch' is what is given now.
  let schema: Promise<boolean> | null = null;
  const ready = () => (schema ??= deps.query(`
      ALTER TABLE free_storage_grants ADD COLUMN IF NOT EXISTS gb INTEGER NOT NULL DEFAULT 50;
      ALTER TABLE free_storage_grants ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'first100';`)
    .then((r) => { if (!r) schema = null; return !!r; }, () => { schema = null; return false; }));

  let room: { at: number; left: number } | null = null;
  async function left(): Promise<number> {
    await loaded;
    if (room && Date.now() - room.at < 60_000) return room.left;
    if (!(await ready())) return 0;
    const r = await deps.query<{ n: number }>("SELECT coalesce(sum(gb),0)::int AS n FROM free_storage_grants WHERE kind='launch'");
    if (!r) return 0;
    const n = placesLeft((await deps.overview()).usableBytes, settings.freeGb, Number(r[0]?.n) || 0);
    room = { at: Date.now(), left: n };
    return n;
  }

  const grants = new Map<string, { at: number; gb: number }>();
  let granting: Promise<unknown> = Promise.resolve();
  async function grantOf(userId: string): Promise<number> {
    const hit = grants.get(userId);
    if (hit && Date.now() - hit.at < 60_000) return hit.gb;
    if (!(await ready())) return hit?.gb ?? 0;
    const find = () => deps.query<{ gb: number }>("SELECT gb FROM free_storage_grants WHERE user_id=$1", [userId]);
    let rows = await find();
    if (!rows) return hit?.gb ?? 0;
    if (!rows.length) {
      // One at a time, so two new people can't both take the last place.
      await (granting = granting.catch(() => {}).then(async () => {
        if ((await left()) < 1) return;
        await deps.query("INSERT INTO free_storage_grants (user_id, gb, kind) VALUES ($1,$2,'launch') ON CONFLICT DO NOTHING RETURNING user_id", [userId, settings.freeGb]);
        room = null;
      }));
      rows = (await find()) ?? [];
    }
    const gb = Number(rows[0]?.gb) || 0;
    if (grants.size > 5000) grants.clear();
    grants.set(userId, { at: Date.now(), gb });
    return gb;
  }

  async function allowance(caller: any): Promise<Allowance> {
    await loaded;
    const tier = deps.tierOf(caller);
    if (caller.host || caller.admin || tier.id === "unlimited") return { quotaBytes: UNLIMITED, maxFileBytes: 100 * GB };
    const plan = tier.storageLimitGb ?? 0;
    const free = caller.userId ? await grantOf(String(caller.userId)) : 0;
    return { quotaBytes: Math.max(plan, free) * GB, maxFileBytes: (plan > 0 ? settings.paidMaxFileGb : settings.freeMaxFileGb) * GB };
  }

  /** Why storage can't go on sale yet; empty when it can. */
  async function blockers(o: Overview): Promise<string[]> {
    const paid = deps.tiers().filter((t) => t.priceCents > 0 && (t.storageLimitGb ?? 0) > 0);
    const out: string[] = [];
    if (!paid.length) out.push("No plan has both a price and a storage size yet (Plans).");
    if (!o.secondCopies) out.push("Files are only kept on one disk. Add a second disk.");
    if (o.people.some((p) => p.copies && p.copies.copied < p.copies.total)) out.push("Some saved files don't have their second copy yet.");
    const smallest = Math.min(...paid.map((t) => t.storageLimitGb!));
    if (paid.length && o.usableBytes < smallest * GB) out.push(`There is room for ${Math.floor(o.usableBytes / GB)} GB more, and the smallest paid plan is ${smallest} GB.`);
    return out;
  }

  function register(app: express.Express) {
    // Both are under the /api/admin/ rule in access.ts.
    app.get("/api/admin/cloud", async (_req, res) => {
      try {
        await loaded;
        const o = await deps.overview();
        const users = (await deps.query<{ id: string; username: string }>("SELECT id::text AS id, username FROM users")) ?? [];
        const names = new Map(users.map((u) => [`u-${u.id}`, u.username]));
        const g = (await ready()) ? await deps.query<{ kind: string; n: number; gb: number }>("SELECT kind, count(*)::int AS n, sum(gb)::int AS gb FROM free_storage_grants GROUP BY kind") : [];
        res.json({ ...o, people: o.people.map((p) => ({ ...p, name: names.get(p.owner) ?? (p.owner === "host" ? "Host" : "Removed account or profile") })).sort((a, b) => b.usedBytes - a.usedBytes),
          settings, grants: g ?? [], placesLeft: await left(), blockers: await blockers(o) });
      } catch (e: any) { deps.log("ERROR", `Cloud overview: ${e?.message ?? e}`); res.status(500).json({ error: "Couldn't read the storage figures." }); }
    });
    app.post("/api/admin/cloud/settings", expressLib.json(), async (req, res) => {
      await loaded;
      const next = { ...settings };
      for (const [k, max] of [["freeGb", 1000], ["freeMaxFileGb", 100], ["paidMaxFileGb", 100]] as const) {
        if (req.body?.[k] === undefined) continue;
        const n = Number(req.body[k]);
        if (!Number.isInteger(n) || n < (k === "freeGb" ? 0 : 1) || n > max) return res.status(400).json({ error: "Use whole numbers of GB." });
        next[k] = n;
      }
      if (req.body?.sellStorage !== undefined) {
        next.sellStorage = req.body.sellStorage === true;
        const why = next.sellStorage ? await blockers(await deps.overview()) : [];
        if (why.length) return res.status(409).json({ error: `Storage can't go on sale yet. ${why.join(" ")}` });
      }
      await writeFile(`${file}.tmp`, JSON.stringify(next, null, 2));
      await rename(`${file}.tmp`, file);
      settings = next; room = null;
      deps.log("INFO", `Cloud settings changed: ${JSON.stringify(next)}`);
      res.json({ ok: true, settings });
    });
    app.post("/api/admin/cloud/recover", async (_req, res) => {
      try { res.json(await deps.recover()); } catch (e: any) { deps.log("ERROR", `Cloud recover: ${e?.message ?? e}`); res.status(500).json({ error: "Recovery stopped. See the log." }); }
    });
  }

  /** A refusal for buying this plan, or null. */
  const saleBlock = (tier: { isPublic: boolean; storageLimitGb: number | null }) =>
    !tier.isPublic ? "That plan isn't on sale." : (tier.storageLimitGb ?? 0) > 0 && !settings.sellStorage ? "Storage plans aren't on sale yet." : null;
  return { register, allowance, left, saleBlock, settings: () => settings };
}
