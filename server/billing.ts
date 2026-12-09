/**
 * Billing: what a customer can do with their plan, and what the owner sees.
 *
 *   - Cancel: stops the PayFast subscription; the plan runs to its end date.
 *   - Change: a dearer plan is bought now and the unused part of the old one
 *     is credited as extra days (payfast.ts grant()); a cheaper plan waits
 *     until the current one ends, and its renewal is stopped meanwhile.
 *   - A renewal that doesn't arrive: 7 days' grace (2 from the grant, 5 more
 *     here), an email, then the plan falls back to Free. Nothing is deleted;
 *     over the allowance, new uploads wait (phone-backup.ts).
 *   - Every plan change, by whoever, goes in plan_changes.
 *   - The pilot: storage is sold by invitation, and all allowances together
 *     stay under a ceiling the owner sets (default 1 TB), with warnings at
 *     70% / 80% and sales frozen at 90%.
 *
 * Nothing here trusts the browser: plan, price, end date and allowance are
 * read from the database and tiers.ts on every request.
 */
import type express from "express";
import expressLib from "express";
import path from "node:path";
import { readFile, rename, writeFile } from "node:fs/promises";
import type { Caller } from "./access.ts";
import { receipt } from "./receipts.ts";

type Tier = { id: string; name: string; priceCents: number; period: "free" | "month" | "year" | "once"; isPublic: boolean; isDefault: boolean; storageLimitGb: number | null; maxProfiles: number | null; tagline: string; perks: string[]; sortOrder: number };

export type BillingDeps = {
  persistDir: string;
  query: <T = any>(sql: string, params?: unknown[]) => Promise<T[] | null>;
  dbUp: () => boolean;
  callerOf: (req: express.Request) => Promise<Caller>;
  tiers: () => Tier[];
  tierById: (id: string) => Tier | undefined;
  reloadTiers: () => Promise<unknown>;
  cancelSubscription: (token: string) => Promise<{ ok: boolean; message: string }>;
  /** Bytes an account keeps in My Cloud (its profiles included). */
  usedBytes: (userId: string) => Promise<number>;
  invalidateUser: (userId: string) => void;
  sendEmail: (to: string, subject: string, html: string) => Promise<boolean>;
  publicUrl: () => string;
  log: (level: string, msg: string) => void;
};

const GB = 1024 ** 3;
const DAY = 86_400_000;
export type PilotSettings = { inviteOnly: boolean; ceilingGb: number; warnAt: number; stopAt: number; graceDays: number };
const PILOT: PilotSettings = { inviteOnly: true, ceilingGb: 1024, warnAt: 70, stopAt: 90, graceDays: 7 };

/** The suggested launch plans. Created as hidden drafts; the owner publishes them. */
export const SUGGESTED = [
  { id: "starter", name: "Starter", priceCents: 4900, storageLimitGb: 100, maxProfiles: null, sortOrder: 10, tagline: "Photo and video backup for one person",
    perks: ["Photo and video backup, originals kept", "Folders and documents", "Everything in Free"] },
  { id: "plus", name: "Plus", priceCents: 8900, storageLimitGb: 250, maxProfiles: null, sortOrder: 11, tagline: "More room for a growing library",
    perks: ["Files up to 10 GB each", "Everything in Starter"] },
  { id: "family", name: "Family", priceCents: 15900, storageLimitGb: 500, maxProfiles: 5, sortOrder: 12, tagline: "One allowance for the household",
    perks: ["Up to 5 family profiles", "Everything in Plus"] },
  { id: "vault", name: "Vault", priceCents: 27900, storageLimitGb: 1024, maxProfiles: 5, sortOrder: 13, tagline: "1 TB for everything you keep",
    perks: ["Everything in Family"] },
];

/** Rand per day a plan is worth: what credits the unused part of a plan. */
export const perDay = (t: { priceCents: number; period: string } | undefined) =>
  !t || t.priceCents <= 0 ? 0 : t.period === "month" ? t.priceCents / 30 : t.period === "year" ? t.priceCents / 365 : 0;

/** Extra time on the new plan for what was left of the old one. */
export function creditMs(oldTier: { priceCents: number; period: string } | undefined, newTier: { priceCents: number; period: string }, remainingMs: number) {
  const a = perDay(oldTier), b = perDay(newTier);
  if (a <= 0 || b <= 0 || remainingMs <= 0) return 0;
  return Math.floor(remainingMs * (a / b));
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS plan_changes (
    id BIGSERIAL PRIMARY KEY, user_id UUID NOT NULL, actor TEXT NOT NULL, kind TEXT NOT NULL,
    from_tier TEXT, to_tier TEXT, from_expires TIMESTAMPTZ, to_expires TIMESTAMPTZ,
    reason TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE INDEX IF NOT EXISTS idx_plan_changes_user ON plan_changes(user_id, at DESC);
  CREATE TABLE IF NOT EXISTS billing_notices (
    user_id UUID NOT NULL, kind TEXT NOT NULL, ref TEXT NOT NULL, sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, kind, ref));
  ALTER TABLE users ADD COLUMN IF NOT EXISTS next_tier TEXT;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_issue_at TIMESTAMPTZ;
  ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_invited BOOLEAN NOT NULL DEFAULT FALSE;
  ALTER TABLE payments ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
`;

export function createBilling(deps: BillingDeps) {
  const file = path.join(deps.persistDir, "pilot-settings.json");
  let pilot: PilotSettings = { ...PILOT };
  const loaded = readFile(file, "utf8").then((t) => { pilot = { ...PILOT, ...JSON.parse(t) }; }, () => {});

  let schema: Promise<boolean> | null = null;
  const ready = () => (schema ??= (async () => (deps.dbUp() && !!(await deps.query(SCHEMA))) || (schema = null, false))());

  /** Write down a plan change. Never throws: a missing audit line must not undo a payment. */
  async function audit(e: { userId: string; actor: string; kind: string; fromTier?: string | null; toTier?: string | null; fromExpires?: Date | string | null; toExpires?: Date | string | null; reason?: string }) {
    if (!(await ready())) return;
    await deps.query("INSERT INTO plan_changes (user_id, actor, kind, from_tier, to_tier, from_expires, to_expires, reason) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
      [e.userId, e.actor.slice(0, 80), e.kind, e.fromTier ?? null, e.toTier ?? null, e.fromExpires ?? null, e.toExpires ?? null, (e.reason ?? "").slice(0, 300)]).catch(() => null);
  }

  /** Each notice once per (person, kind, ref). */
  async function notify(userId: string, kind: string, ref: string, subject: string, html: string) {
    const fresh = await deps.query("INSERT INTO billing_notices (user_id, kind, ref) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING user_id", [userId, kind, ref]);
    if (!fresh?.length) return false;
    const u = (await deps.query("SELECT username, email FROM users WHERE id=$1", [userId]))?.[0];
    receipt({ kind: "plan", userId, title: subject, status: kind === "renewal-failed" ? "warn" : "ok" });
    if (!u?.email) return true;
    const name = String(u.username ?? "").replace(/[<>&"]/g, "");
    await deps.sendEmail(u.email, subject, `<p>Hi ${name},</p>${html}<p><a href="${deps.publicUrl()}/?tab=plans">Open your plan</a></p><p>SaveState</p>`).catch(() => false);
    return true;
  }
  const day = (d: Date | string | number) => new Date(d).toLocaleDateString("en-ZA", { day: "numeric", month: "long", year: "numeric" });

  async function subsOf(userId: string) {
    return (await deps.query<{ id: string; tier_id: string; subscription_token: string }>(
      "SELECT id, tier_id, subscription_token FROM payments WHERE user_id=$1 AND recurring AND subscription_token IS NOT NULL AND status='paid' AND cancelled_at IS NULL ORDER BY updated_at DESC", [userId])) ?? [];
  }
  /** Stop every live subscription of this person (except `keep`). */
  async function stopRenewals(userId: string, keep?: string) {
    let stopped = 0, failed = "";
    for (const s of await subsOf(userId)) {
      if (s.subscription_token === keep) continue;
      const r = await deps.cancelSubscription(s.subscription_token).catch((e) => ({ ok: false, message: String(e?.message ?? e) }));
      if (r.ok) { stopped++; await deps.query("UPDATE payments SET cancelled_at=NOW() WHERE id=$1", [s.id]); }
      else { failed = r.message; deps.log("WARN", `Billing: could not stop subscription ${s.id}: ${r.message}`); }
    }
    return { stopped, failed };
  }

  // ── The pilot's storage ceiling ──
  async function allocated() {
    const rows = await deps.query<{ user_tier: string; n: number }>(
      "SELECT user_tier, COUNT(*)::int AS n FROM users WHERE user_tier IS NOT NULL AND (tier_expires_at IS NULL OR tier_expires_at > NOW()) GROUP BY user_tier");
    let gb = 0;
    for (const r of rows ?? []) { const t = deps.tierById(r.user_tier); if (t && !t.isDefault && t.priceCents > 0 && t.storageLimitGb) gb += t.storageLimitGb * r.n; }
    return gb;
  }
  async function capacity() {
    await loaded;
    const gb = await allocated();
    const pct = pilot.ceilingGb > 0 ? Math.round((gb / pilot.ceilingGb) * 100) : 100;
    const state = pct >= pilot.stopAt ? "full" : pct >= 80 ? "stop-growing" : pct >= pilot.warnAt ? "prepare" : "ok";
    return { allocatedGb: gb, ceilingGb: pilot.ceilingGb, pct, state };
  }
  /** Why this person may not buy this plan now (for payfast.ts), or null. */
  async function storageBlock(userId: string, tier: Tier): Promise<string | null> {
    if (!tier.storageLimitGb || tier.priceCents <= 0) return null;
    await loaded;
    if (pilot.inviteOnly) {
      const u = (await deps.query<{ storage_invited: boolean }>("SELECT storage_invited FROM users WHERE id=$1", [userId]))?.[0];
      if (!u?.storage_invited) return "Storage plans are by invitation while SaveState is small. Ask the owner for a place.";
    }
    const c = await capacity();
    const mine = deps.tierById(String((await deps.query("SELECT user_tier FROM users WHERE id=$1", [userId]))?.[0]?.user_tier ?? ""));
    const extra = tier.storageLimitGb - (mine && mine.priceCents > 0 ? mine.storageLimitGb ?? 0 : 0);
    if (extra > 0 && ((c.allocatedGb + extra) / c.ceilingGb) * 100 >= pilot.stopAt) return "There's no room for new storage plans right now. Please try again later.";
    return null;
  }

  /** What the owner should know about now: the storage pool and customers near their plan's limit. */
  async function alerts() {
    const out: Array<{ level: "info" | "warn" | "bad"; kind: string; text: string; userId?: string }> = [];
    const c = await capacity();
    if (c.state === "full") out.push({ level: "bad", kind: "pool", text: `Customer storage is ${c.pct}% allocated (${c.allocatedGb} of ${c.ceilingGb} GB). New storage plans are stopped.` });
    else if (c.state === "stop-growing") out.push({ level: "warn", kind: "pool", text: `Customer storage is ${c.pct}% allocated. Don't raise anyone's allowance; add disks before selling more.` });
    else if (c.state === "prepare") out.push({ level: "info", kind: "pool", text: `Customer storage is ${c.pct}% allocated. Time to plan more disks.` });
    const paying = await deps.query<{ id: string; username: string; user_tier: string }>(
      "SELECT id, username, user_tier FROM users WHERE user_tier IS NOT NULL AND (tier_expires_at IS NULL OR tier_expires_at > NOW())");
    for (const u of paying ?? []) {
      const t = deps.tierById(u.user_tier);
      if (!t?.storageLimitGb || t.priceCents <= 0) continue;
      const used = await deps.usedBytes(String(u.id)).catch(() => 0);
      const pct = Math.round((used / (t.storageLimitGb * GB)) * 100);
      if (pct >= 80) out.push({ level: pct >= 100 ? "bad" : "warn", kind: "customer", userId: String(u.id), text: `${u.username} is using ${pct}% of ${t.name} (${(used / GB).toFixed(1)} of ${t.storageLimitGb} GB).` });
    }
    return out;
  }
  const owner = async () => (await deps.query<{ id: string }>("SELECT id FROM users WHERE role IN ('ultra_admin','superadmin','admin') AND email IS NOT NULL ORDER BY (role='ultra_admin') DESC, created_at LIMIT 1"))?.[0]?.id;

  // ── Renewals that don't arrive, and reminders ──
  async function sweep() {
    if (!(await ready())) return;
    // Pilot alerts: the owner hears about the pool once per level per month; a customer at 80% once per month.
    const month = new Date().toISOString().slice(0, 7);
    const ownerId = await owner();
    for (const a of await alerts()) {
      if (a.kind === "pool" && ownerId) await notify(String(ownerId), "pool", `${a.level}-${month}`, "SaveState storage: action needed", `<p>${a.text}</p>`);
      if (a.kind === "customer" && a.userId) {
        await notify(a.userId, "storage-80", month, "Your SaveState storage is nearly full", "<p>You're using over 80% of your plan's storage. Nothing is deleted; when it's full, new uploads wait. You can move to a bigger plan from your plan page.</p>");
        if (ownerId) await notify(String(ownerId), "customer-80", `${a.userId}-${month}`, "A SaveState customer is near their limit", `<p>${a.text}</p>`);
      }
    }
    // A subscription past its end date (2 days' grace already included) with no new payment: 5 more days and an email.
    const late = await deps.query<{ id: string; user_tier: string; tier_expires_at: Date }>(
      `SELECT u.id, u.user_tier, u.tier_expires_at FROM users u
        WHERE u.tier_expires_at < NOW() AND u.tier_expires_at > NOW() - interval '1 day' AND u.payment_issue_at IS NULL
          AND EXISTS (SELECT 1 FROM payments p WHERE p.user_id=u.id AND p.recurring AND p.status='paid' AND p.cancelled_at IS NULL AND p.tier_id=u.user_tier)`);
    for (const u of late ?? []) await renewalFailed(String(u.id), "no renewal arrived");
    // Plans that won't renew, ending in 3 days.
    const ending = await deps.query<{ id: string; user_tier: string; tier_expires_at: Date }>(
      `SELECT u.id, u.user_tier, u.tier_expires_at FROM users u
        WHERE u.tier_expires_at BETWEEN NOW() AND NOW() + interval '3 days'
          AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.user_id=u.id AND p.recurring AND p.status='paid' AND p.cancelled_at IS NULL AND p.tier_id=u.user_tier)`);
    for (const u of ending ?? []) {
      const t = deps.tierById(u.user_tier); if (!t || t.priceCents <= 0) continue;
      const next = (await deps.query("SELECT next_tier FROM users WHERE id=$1", [u.id]))?.[0]?.next_tier;
      const nt = next ? deps.tierById(next) : null;
      await notify(String(u.id), "ending", new Date(u.tier_expires_at).toISOString().slice(0, 10), `Your ${t.name} plan ends on ${day(u.tier_expires_at)}`,
        nt ? `<p>You chose to move to <b>${nt.name}</b> after that. Open your plan to pay for it; until then your account goes back to Free.</p>`
          : `<p>After that your account goes back to Free. Nothing you've saved is deleted; new uploads wait while you're over the free allowance.</p>`);
    }
  }
  async function renewalFailed(userId: string, why: string) {
    if (!(await ready())) return;
    const u = (await deps.query<{ user_tier: string; tier_expires_at: Date | null }>("SELECT user_tier, tier_expires_at FROM users WHERE id=$1", [userId]))?.[0];
    if (!u) return;
    const extra = Math.max(0, pilot.graceDays - 2);
    const r = await deps.query<{ tier_expires_at: Date }>(
      `UPDATE users SET payment_issue_at=COALESCE(payment_issue_at, NOW()),
         tier_expires_at = GREATEST(COALESCE(tier_expires_at, NOW()), NOW()) + make_interval(days => $2::int)
       WHERE id=$1 AND payment_issue_at IS NULL RETURNING tier_expires_at`, [userId, extra]);
    if (!r?.length) return;
    deps.invalidateUser(userId);
    await audit({ userId, actor: "system", kind: "grace", fromTier: u.user_tier, toTier: u.user_tier, fromExpires: u.tier_expires_at, toExpires: r[0].tier_expires_at, reason: why });
    const t = deps.tierById(u.user_tier);
    await notify(userId, "renewal-failed", new Date(r[0].tier_expires_at).toISOString().slice(0, 10), "Your SaveState payment didn't go through",
      `<p>We couldn't take this month's payment for your <b>${t?.name ?? "SaveState"}</b> plan. It keeps working until <b>${day(r[0].tier_expires_at)}</b>. Check your card with PayFast, or pay again from your plan page.</p><p>Nothing you've saved will be deleted.</p>`);
    deps.log("WARN", `Billing: ${userId} renewal failed (${why}); grace until ${day(r[0].tier_expires_at)}`);
  }
  const timer = setInterval(() => { void sweep().catch((e) => deps.log("WARN", `Billing sweep: ${e?.message ?? e}`)); }, 60 * 60_000);
  timer.unref?.();
  setTimeout(() => { void sweep().catch(() => {}); }, 90_000).unref?.();

  // ── Routes ──
  function register(app: express.Express) {
    const me = async (req: express.Request, res: express.Response) => {
      const c = await deps.callerOf(req);
      if (!c.authed || !c.userId || c.profile) { res.status(401).json({ error: "Sign in with the account holder's sign-in to manage the plan." }); return null; }
      if (!(await ready())) { res.status(503).json({ error: "Plans can't be changed right now. Try again in a minute." }); return null; }
      return c;
    };
    const stateOf = async (userId: string) => {
      const u = (await deps.query<any>("SELECT user_tier, tier_expires_at, next_tier, payment_issue_at, storage_invited FROM users WHERE id=$1", [userId]))?.[0];
      const live = u?.user_tier && (!u.tier_expires_at || new Date(u.tier_expires_at).getTime() > Date.now());
      const tier = (live && deps.tierById(u.user_tier)) || deps.tiers().find((t) => t.isDefault) || deps.tiers()[0];
      const subs = await subsOf(userId);
      return { u, tier, renews: subs.some((s) => s.tier_id === tier.id), expiresAt: live && u.tier_expires_at ? new Date(u.tier_expires_at).toISOString() : null };
    };

    app.get("/api/billing/me", async (req, res) => {
      const c = await me(req, res); if (!c) return;
      const s = await stateOf(c.userId!);
      const next = s.u?.next_tier ? deps.tierById(s.u.next_tier) : null;
      const cap = await capacity();
      res.json({
        plan: { id: s.tier.id, name: s.tier.name, priceCents: s.tier.priceCents, period: s.tier.period, storageGb: s.tier.storageLimitGb },
        expiresAt: s.expiresAt, renews: s.renews, paymentIssue: !!s.u?.payment_issue_at && !!s.expiresAt,
        next: next ? { id: next.id, name: next.name } : null, usedBytes: await deps.usedBytes(c.userId!).catch(() => null),
        storage: { inviteOnly: pilot.inviteOnly, invited: !!s.u?.storage_invited, open: cap.state !== "full" },
      });
    });

    app.post("/api/billing/cancel", async (req, res) => {
      const c = await me(req, res); if (!c) return;
      const s = await stateOf(c.userId!);
      if (!s.renews) {
        await deps.query("UPDATE users SET next_tier=NULL WHERE id=$1", [c.userId]);
        return res.json({ ok: true, message: s.expiresAt ? `Your plan isn't set to renew. It runs until ${day(s.expiresAt)}.` : "Your plan isn't set to renew." });
      }
      const r = await stopRenewals(c.userId!);
      if (r.failed && !r.stopped) return res.status(502).json({ error: "PayFast didn't stop the payments. Nothing has changed; please try again, or ask the owner." });
      await deps.query("UPDATE users SET next_tier=NULL WHERE id=$1", [c.userId]);
      await audit({ userId: c.userId!, actor: c.username ?? "member", kind: "cancel", fromTier: s.tier.id, toTier: s.tier.id, fromExpires: s.expiresAt, toExpires: s.expiresAt });
      receipt({ kind: "plan", userId: c.userId!, title: `${s.tier.name}: renewal stopped`, detail: s.expiresAt ? `Runs until ${day(s.expiresAt)}` : "" });
      res.json({ ok: true, message: s.expiresAt ? `Done. No more payments. ${s.tier.name} runs until ${day(s.expiresAt)}, then your account goes back to Free. Nothing is deleted.` : "Done. No more payments." });
    });

    /** What choosing another plan means, before paying. */
    app.post("/api/billing/change", expressLib.json({ limit: "4kb" }), async (req, res) => {
      const c = await me(req, res); if (!c) return;
      const to = deps.tierById(String(req.body?.tierId ?? ""));
      if (!to || (!to.isPublic && !to.isDefault)) return res.status(404).json({ error: "That plan isn't on offer." });
      const s = await stateOf(c.userId!);
      if (to.id === s.tier.id) return res.status(400).json({ error: "That's your plan already." });
      const used = await deps.usedBytes(c.userId!).catch(() => 0);
      const over = to.storageLimitGb != null && used > to.storageLimitGb * GB ? `You keep ${(used / GB).toFixed(1)} GB, more than ${to.name}'s ${to.storageLimitGb} GB. Nothing is deleted, but new uploads will wait until you're under it.` : null;
      const paidNow = s.expiresAt && s.tier.priceCents > 0;
      const confirm = req.body?.confirm === true;
      // Down (or to Free): the current plan runs out first.
      if (paidNow && perDay(to) < perDay(s.tier)) {
        if (!confirm) return res.json({ action: "schedule", on: s.expiresAt, over, message: `${s.tier.name} runs until ${day(s.expiresAt!)}. Its renewal stops now${to.priceCents > 0 ? `, and you pay for ${to.name} then` : ""}.` });
        const r = await stopRenewals(c.userId!);
        if (r.failed && !r.stopped) return res.status(502).json({ error: "PayFast didn't stop the current payments. Nothing has changed; please try again." });
        await deps.query("UPDATE users SET next_tier=$2 WHERE id=$1", [c.userId, to.isDefault ? null : to.id]);
        await audit({ userId: c.userId!, actor: c.username ?? "member", kind: "downgrade-scheduled", fromTier: s.tier.id, toTier: to.id, fromExpires: s.expiresAt, toExpires: s.expiresAt });
        return res.json({ ok: true, action: "scheduled", message: `Done. ${s.tier.name} runs until ${day(s.expiresAt!)}${to.priceCents > 0 ? `; then pay for ${to.name} from this page (we'll email you)` : ", then your account is on Free"}.` });
      }
      if (to.priceCents <= 0) return res.status(400).json({ error: "You're on Free already." });
      const block = await storageBlock(c.userId!, to);
      if (block) return res.status(409).json({ error: block });
      const credit = paidNow ? Math.floor(creditMs(s.tier, to, new Date(s.expiresAt!).getTime() - Date.now()) / DAY) : 0;
      res.json({ action: "checkout", over, creditDays: credit,
        message: credit > 0 ? `${to.name} starts as soon as you've paid. The ${credit} day${credit === 1 ? "" : "s"} left on ${s.tier.name} are added to it, and ${s.tier.name}'s payments stop.` : `${to.name} starts as soon as you've paid.` });
    });

    // ── Owner ──
    app.get("/api/admin/billing/overview", async (_req, res) => {
      if (!(await ready())) return res.status(503).json({ error: "Database unavailable." });
      const tiers = deps.tiers();
      const rows = await deps.query<{ user_tier: string; n: number; renewing: number; issue: number }>(
        `SELECT u.user_tier, COUNT(*)::int AS n,
                COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM payments p WHERE p.user_id=u.id AND p.recurring AND p.status='paid' AND p.cancelled_at IS NULL))::int AS renewing,
                COUNT(*) FILTER (WHERE u.payment_issue_at IS NOT NULL)::int AS issue
           FROM users u WHERE u.tier_expires_at IS NULL OR u.tier_expires_at > NOW() GROUP BY u.user_tier`);
      const plans = tiers.map((t) => { const r = rows?.find((x) => x.user_tier === t.id); return { id: t.id, name: t.name, priceCents: t.priceCents, period: t.period, isPublic: t.isPublic, storageGb: t.storageLimitGb, people: r?.n ?? 0, renewing: r?.renewing ?? 0, paymentIssues: r?.issue ?? 0 }; });
      const mrr = plans.reduce((s, p) => s + (p.priceCents > 0 ? (p.period === "year" ? p.priceCents / 12 : p.period === "month" ? p.priceCents : 0) * (p.renewing || 0) : 0), 0);
      const months = await deps.query<{ month: string; cents: number; n: number }>(
        `SELECT to_char(date_trunc('month', updated_at), 'YYYY-MM') AS month, SUM(amount_cents)::int AS cents, COUNT(*)::int AS n FROM payments
          WHERE status='paid' AND updated_at > NOW() - interval '12 months' GROUP BY 1 ORDER BY 1`);
      // Failed first payments, wrong amounts, and failed monthly charges of live subscriptions (payment_events).
      const failures = await deps.query(`SELECT * FROM (
          SELECT p.id, p.tier_id, p.amount_cents, p.status, p.updated_at, u.username FROM payments p LEFT JOIN users u ON u.id=p.user_id
           WHERE p.status IN ('failed','amount_mismatch')
          UNION ALL
          SELECT e.provider_payment_id AS id, p.tier_id, COALESCE(e.amount_cents, p.amount_cents) AS amount_cents, 'failed' AS status, e.received_at AS updated_at, u.username
            FROM payment_events e JOIN payments p ON p.id=e.payment_id LEFT JOIN users u ON u.id=p.user_id
           WHERE e.status='FAILED' AND p.status='paid') f ORDER BY updated_at DESC LIMIT 20`);
      const grace = await deps.query(`SELECT id, username, user_tier, tier_expires_at FROM users WHERE payment_issue_at IS NOT NULL AND tier_expires_at > NOW() ORDER BY tier_expires_at`);
      const people = await deps.query("SELECT id, username, display_name, user_tier, storage_invited FROM users ORDER BY lower(username) LIMIT 500");
      res.json({ plans, mrrCents: Math.round(mrr), revenue: months ?? [], failures: failures ?? [], grace: grace ?? [], capacity: await capacity(), pilot, alerts: await alerts(), people: people ?? [] });
    });

    app.get("/api/admin/billing/changes", async (req, res) => {
      if (!(await ready())) return res.status(503).json({ error: "Database unavailable." });
      const user = String(req.query.user ?? "");
      const rows = await deps.query(
        `SELECT c.*, u.username FROM plan_changes c LEFT JOIN users u ON u.id=c.user_id ${user ? "WHERE c.user_id::text=$1" : ""} ORDER BY c.at DESC LIMIT 200`, user ? [user] : []);
      res.json({ changes: rows ?? [] });
    });

    app.put("/api/admin/billing/pilot", expressLib.json({ limit: "4kb" }), async (req, res) => {
      await loaded;
      const b = req.body ?? {};
      const next = { ...pilot };
      if (typeof b.inviteOnly === "boolean") next.inviteOnly = b.inviteOnly;
      if (Number.isFinite(Number(b.ceilingGb))) next.ceilingGb = Math.max(0, Math.min(1_000_000, Math.round(Number(b.ceilingGb))));
      pilot = next;
      await writeFile(file + ".tmp", JSON.stringify(pilot, null, 2)).then(() => rename(file + ".tmp", file));
      res.json({ ok: true, pilot, capacity: await capacity() });
    });

    app.put("/api/admin/billing/invite/:id", expressLib.json({ limit: "1kb" }), async (req, res) => {
      if (!(await ready())) return res.status(503).json({ error: "Database unavailable." });
      const on = req.body?.invited === true;
      const r = await deps.query("UPDATE users SET storage_invited=$2 WHERE id::text=$1 RETURNING id, username", [req.params.id, on]);
      if (!r?.length) return res.status(404).json({ error: "No such account." });
      res.json({ ok: true });
    });

    app.post("/api/admin/billing/suggested-plans", async (_req, res) => {
      if (!(await ready())) return res.status(503).json({ error: "Database unavailable." });
      const made: string[] = [], kept: string[] = [];
      for (const p of SUGGESTED) {
        const old = deps.tierById(p.id);
        // An existing plan is only filled in if it is a hidden, unpriced draft nobody is on.
        const users = old ? Number((await deps.query("SELECT COUNT(*)::int AS n FROM users WHERE user_tier=$1", [p.id]))?.[0]?.n ?? 0) : 0;
        if (old && (old.isPublic || old.priceCents > 0 || users > 0)) { kept.push(p.name); continue; }
        const r = await deps.query(
          `INSERT INTO plan_tiers (id, name, tagline, price_cents, currency, period, sort_order, is_default, is_public, storage_limit_gb, max_profiles, perks)
           VALUES ($1,$2,$3,$4,'ZAR','month',$5,FALSE,FALSE,$6,$7,$8)
           ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name, tagline=EXCLUDED.tagline, price_cents=EXCLUDED.price_cents, period='month', sort_order=EXCLUDED.sort_order,
             storage_limit_gb=EXCLUDED.storage_limit_gb, max_profiles=EXCLUDED.max_profiles, perks=EXCLUDED.perks, updated_at=NOW() RETURNING id`,
          [p.id, p.name, p.tagline, p.priceCents, p.sortOrder, p.storageLimitGb, p.maxProfiles, JSON.stringify(p.perks)]);
        if (r?.length) made.push(p.name);
      }
      await deps.reloadTiers();
      res.json({ ok: true, made, kept, message: `${made.length ? `Ready as hidden drafts: ${made.join(", ")}.` : ""}${kept.length ? ` Left as they were: ${kept.join(", ")}.` : ""} Publish them on the Plans page when storage is ready.`.trim() });
    });
  }

  return { register, audit, renewalFailed, stopRenewals, storageBlock, capacity, sweep, ready };
}
