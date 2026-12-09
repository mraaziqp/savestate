#!/usr/bin/env node
// Billing end to end against a TEST host, with a stand-in PayFast. Never
// point this at a real host: it rewrites plan dates in the database.
//
//   BILLING_BASE=http://localhost:3111 BILLING_HOST_JSON=<test host's host.json> node scripts/test-billing.mjs
//
// The test host must run with PAYFAST_MERCHANT_ID, PAYFAST_MERCHANT_KEY,
// PAYFAST_PASSPHRASE (made-up values) and NEXUS_PAYFAST_TEST_URL pointing at
// MOCK_PORT below, so nothing ever reaches PayFast and no money moves.
// Storage sales must be on (cloud-settings.json on the test host).
// Accounts: an admin and a member (BILLING_ADMIN / BILLING_MEMBER, password
// BILLING_PASSWORD).
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { Client } = require("pg");

const BASE = process.env.BILLING_BASE || "http://localhost:3111";
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(BASE)) { console.error("Refusing: BILLING_BASE must be a local test host."); process.exit(2); }
const MOCK_PORT = Number(process.env.BILLING_MOCK_PORT || 3199);
const PASS = process.env.BILLING_PASSWORD || "";
const ADMIN = process.env.BILLING_ADMIN || "owner1";
const MEMBER = process.env.BILLING_MEMBER || "member1";
const hostCfg = JSON.parse(fs.readFileSync(process.env.BILLING_HOST_JSON, "utf8"));
const env = JSON.parse(fs.readFileSync(process.env.BILLING_TEST_ENV, "utf8"));
const GB = 1024 ** 3;

let pass = 0, fail = 0;
const ok = (cond, what, extra) => { if (cond) { pass++; console.log(`  ok   ${what}`); } else { fail++; console.log(`  FAIL ${what}${extra !== undefined ? `  -> ${typeof extra === "string" ? extra : JSON.stringify(extra)}` : ""}`); } };

// ── Stand-in PayFast ──
const cancels = [];
let validate = "VALID";
const mock = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    if (req.url.startsWith("/eng/query/validate")) { res.end(validate); return; }
    const m = req.url.match(/^\/subscriptions\/([\w-]+)\/cancel/);
    if (m && req.method === "PUT") { cancels.push({ token: m[1], headers: req.headers }); res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ code: 200, status: "success", data: { response: true } })); return; }
    res.statusCode = 404; res.end("no");
  });
});
await new Promise((r) => mock.listen(MOCK_PORT, "127.0.0.1", r));

// ── Helpers ──
const pfEncode = (v) => encodeURIComponent(v).replace(/%20/g, "+").replace(/[!'()*~]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const paramString = (pairs) => pairs.map(([k, v]) => `${k}=${pfEncode(String(v).trim())}`).join("&");
const sign = (pairs) => crypto.createHash("md5").update(paramString(pairs) + `&passphrase=${pfEncode(env.PAYFAST_PASSPHRASE)}`).digest("hex");

async function call(method, path, { token, body } = {}) {
  const r = await fetch(BASE + path, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = await r.json().catch(() => null);
  return { status: r.status, data };
}
async function login(username) {
  const r = await call("POST", "/api/auth/login", { body: { username, password: PASS } });
  if (!r.data?.token) throw new Error(`login ${username}: ${r.status} ${JSON.stringify(r.data)}`);
  return { token: r.data.token, id: String(r.data.user?.id ?? r.data.userId ?? "") };
}
async function itn(paymentId, status, amount, extra = []) {
  const pairs = [["m_payment_id", paymentId], ["pf_payment_id", String(Math.floor(Math.random() * 1e9))], ["payment_status", status], ["item_name", "test"],
    ["amount_gross", amount], ["merchant_id", env.PAYFAST_MERCHANT_ID], ...extra];
  const body = paramString(pairs) + `&signature=${sign(pairs)}`;
  await fetch(BASE + "/api/payments/payfast/notify", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  await new Promise((r) => setTimeout(r, 900)); // the host answers first and works after
}
const db = new Client({ host: "127.0.0.1", port: hostCfg.dbPort, user: "savestate", password: hostCfg.dbPassword, database: "savestate" });
await db.connect();
const q = async (sql, p = []) => (await db.query(sql, p)).rows;

let adminToken = "";
try {
  const admin = await login(ADMIN);
  adminToken = admin.token;
  const member = await login(MEMBER);
  const mid = member.id || (await q("SELECT id::text FROM users WHERE username=$1", [MEMBER]))[0].id;
  // Start clean: member on Free, not invited, no payments; pilot defaults.
  const FREE = (await q("SELECT id FROM plan_tiers WHERE is_default LIMIT 1"))[0]?.id ?? "free";
  await q("UPDATE users SET user_tier=$2, tier_expires_at=NULL WHERE id=$1", [mid, FREE]);
  await q("UPDATE users SET next_tier=NULL, payment_issue_at=NULL, storage_invited=FALSE WHERE id=$1", [mid]).catch(() => null); // columns appear on first use
  await q("DELETE FROM payments WHERE user_id=$1", [mid]).catch(() => null);
  await q("DELETE FROM plan_changes WHERE user_id=$1", [mid]).catch(() => null);
  await q("DELETE FROM billing_notices WHERE user_id=$1", [mid]).catch(() => null);

  // Storage sales have their own master switch (cloud-plan.ts), which refuses to
  // turn on without enough disk. The test host has it set in its cloud-settings.json.
  const cloud = (await call("GET", "/api/admin/cloud", { token: admin.token })).data;
  if (!cloud?.settings?.sellStorage) throw new Error("Storage sales are off on this test host: put {\"sellStorage\": true} in its cloud-settings.json and restart it.");

  console.log("Access");
  ok((await call("GET", "/api/admin/billing/overview", { token: member.token })).status === 403, "a member can't open the owner's billing");
  ok((await call("POST", "/api/admin/billing/suggested-plans", { token: member.token })).status === 403, "a member can't create plans");
  ok((await call("PUT", `/api/admin/billing/invite/${mid}`, { token: member.token, body: { invited: true } })).status === 403, "a member can't invite themself");
  ok((await call("GET", "/api/billing/me")).status === 401, "signed out: no billing");

  console.log("Owner sets up the pilot");
  let r = await call("POST", "/api/admin/billing/suggested-plans", { token: admin.token });
  ok(r.status === 200, "suggested plans created", r.data);
  r = await call("PUT", "/api/admin/billing/pilot", { token: admin.token, body: { inviteOnly: true, ceilingGb: 1024 } });
  ok(r.status === 200 && r.data.pilot.ceilingGb === 1024, "ceiling 1 TB, invite only");
  let o = (await call("GET", "/api/admin/billing/overview", { token: admin.token })).data;
  const starter = o.plans.find((p) => p.id === "starter"), plus = o.plans.find((p) => p.id === "plus");
  ok(starter?.priceCents === 4900 && starter.storageGb === 100 && !starter.isPublic, "Starter: R49, 100 GB, hidden draft", starter);
  ok(plus?.priceCents === 8900 && plus.storageGb === 250, "Plus: R89, 250 GB", plus);
  // Publish Starter and Plus for the test (via the existing tier editor).
  for (const id of ["starter", "plus"]) await call("PATCH", `/api/admin/plans/tiers/${id}`, { token: admin.token, body: { isPublic: true } });

  console.log("Invitation and capacity");
  r = await call("POST", "/api/payments/payfast/checkout", { token: member.token, body: { tierId: "starter" } });
  ok(r.status === 409 && /invitation/i.test(r.data?.error), "not invited: checkout refused", r.data);
  ok((await call("PUT", `/api/admin/billing/invite/${mid}`, { token: admin.token, body: { invited: true } })).status === 200, "owner invites the member");
  await call("PUT", "/api/admin/billing/pilot", { token: admin.token, body: { ceilingGb: 100 } });
  r = await call("POST", "/api/payments/payfast/checkout", { token: member.token, body: { tierId: "starter" } });
  ok(r.status === 409 && /no room/i.test(r.data?.error), "ceiling reached: checkout refused", r.data);
  await call("PUT", "/api/admin/billing/pilot", { token: admin.token, body: { ceilingGb: 1024 } });

  console.log("Buy Starter");
  r = await call("POST", "/api/payments/payfast/checkout", { token: member.token, body: { tierId: "starter" } });
  ok(r.status === 200 && r.data.url.startsWith(`http://127.0.0.1:${MOCK_PORT}`), "checkout goes to the stand-in PayFast", r.data?.url);
  const f = Object.fromEntries(r.data.fields ? Object.entries(r.data.fields) : []);
  ok(f.subscription_type === "1" && f.amount === "49.00", "a monthly subscription for R49.00", f);
  const pay1 = f.m_payment_id;
  validate = "INVALID";
  await itn(pay1, "COMPLETE", "49.00", [["token", "tok-starter-0001"]]);
  ok((await q("SELECT user_tier FROM users WHERE id=$1", [mid]))[0].user_tier === FREE, "a notice PayFast doesn't confirm changes nothing");
  validate = "VALID";
  await itn(pay1, "COMPLETE", "10.00", [["token", "tok-starter-0001"]]);
  ok((await q("SELECT status FROM payments WHERE id=$1", [pay1]))[0].status === "amount_mismatch", "wrong amount: not applied");
  await q("UPDATE payments SET status='pending' WHERE id=$1", [pay1]);
  await itn(pay1, "COMPLETE", "49.00", [["token", "tok-starter-0001"]]);
  let u = (await q("SELECT user_tier, tier_expires_at FROM users WHERE id=$1", [mid]))[0];
  const days = (d) => (new Date(d).getTime() - Date.now()) / 86_400_000;
  ok(u.user_tier === "starter" && days(u.tier_expires_at) > 31 && days(u.tier_expires_at) < 34, "paid: Starter for a month plus 2 days' grace", u);
  let me = (await call("GET", "/api/billing/me", { token: member.token })).data;
  ok(me?.plan.id === "starter" && me.renews === true && me.paymentIssue === false, "member sees Starter, renewing", me);

  console.log("Upgrade to Plus: what's left of Starter is credited");
  r = await call("POST", "/api/billing/change", { token: member.token, body: { tierId: "plus" } });
  ok(r.data?.action === "checkout" && r.data.creditDays >= 17 && r.data.creditDays <= 19, "about 18 days' credit (32 days × 49/89)", r.data);
  r = await call("POST", "/api/payments/payfast/checkout", { token: member.token, body: { tierId: "plus" } });
  const pay2 = r.data?.fields?.m_payment_id;
  await itn(pay2, "COMPLETE", "89.00", [["token", "tok-plus-0002"]]);
  u = (await q("SELECT user_tier, tier_expires_at FROM users WHERE id=$1", [mid]))[0];
  ok(u.user_tier === "plus" && days(u.tier_expires_at) > 48 && days(u.tier_expires_at) < 52, "Plus for a month + 2 days + the credit", { ...u, days: days(u.tier_expires_at) });
  ok(cancels.some((c) => c.token === "tok-starter-0001") && !cancels.some((c) => c.token === "tok-plus-0002"), "Starter's subscription stopped at PayFast, Plus kept", cancels.map((c) => c.token));
  const c0 = cancels.find((c) => c.token === "tok-starter-0001");
  ok(c0 && c0.headers["merchant-id"] === env.PAYFAST_MERCHANT_ID && /^[a-f0-9]{32}$/.test(c0.headers.signature) && c0.headers.version === "v1", "the stop request is signed");

  console.log("Monthly renewal, then a failed one");
  const before = (await q("SELECT tier_expires_at FROM users WHERE id=$1", [mid]))[0].tier_expires_at;
  await itn(pay2, "COMPLETE", "89.00", [["token", "tok-plus-0002"]]);
  const after = (await q("SELECT tier_expires_at FROM users WHERE id=$1", [mid]))[0].tier_expires_at;
  ok(Math.round(days(after) - days(before)) >= 30, "a renewal adds a month", { before, after });
  // Make the plan nearly over, then PayFast reports a failed charge.
  await q("UPDATE users SET tier_expires_at=NOW() + interval '1 hour' WHERE id=$1", [mid]);
  await itn(pay2, "FAILED", "89.00", [["token", "tok-plus-0002"]]);
  u = (await q("SELECT user_tier, tier_expires_at, payment_issue_at FROM users WHERE id=$1", [mid]))[0];
  ok(u.payment_issue_at && u.user_tier === "plus" && days(u.tier_expires_at) > 4.9 && days(u.tier_expires_at) < 5.2, "failed charge: 5 more days of grace, plan kept", u);
  ok((await q("SELECT status FROM payments WHERE id=$1", [pay2]))[0].status === "paid", "the subscription is still known (not overwritten by the failure)");
  me = (await call("GET", "/api/billing/me", { token: member.token })).data;
  ok(me?.paymentIssue === true, "member is told about the payment problem");
  o = (await call("GET", "/api/admin/billing/overview", { token: admin.token })).data;
  ok(o.grace.some((g) => g.username === MEMBER), "owner sees them in grace");
  ok(o.failures.some((x) => x.username === MEMBER), "owner sees the failed charge");
  ok((await q("SELECT 1 FROM billing_notices WHERE user_id=$1 AND kind='renewal-failed'", [mid])).length === 1, "one failed-payment notice");
  await itn(pay2, "FAILED", "89.00", [["token", "tok-plus-0002"]]);
  ok(days((await q("SELECT tier_expires_at FROM users WHERE id=$1", [mid]))[0].tier_expires_at) < 5.2, "a second failure doesn't add more grace");
  await itn(pay2, "COMPLETE", "89.00", [["token", "tok-plus-0002"]]);
  u = (await q("SELECT payment_issue_at, tier_expires_at FROM users WHERE id=$1", [mid]))[0];
  ok(!u.payment_issue_at && days(u.tier_expires_at) > 30, "the retry goes through: problem cleared", u);

  console.log("Downgrade waits for the end of the paid period");
  r = await call("POST", "/api/billing/change", { token: member.token, body: { tierId: "starter" } });
  ok(r.data?.action === "schedule", "moving down is scheduled, not immediate", r.data);
  const nc = cancels.length;
  r = await call("POST", "/api/billing/change", { token: member.token, body: { tierId: "starter", confirm: true } });
  u = (await q("SELECT user_tier, next_tier FROM users WHERE id=$1", [mid]))[0];
  ok(r.data?.action === "scheduled" && u.user_tier === "plus" && u.next_tier === "starter", "Plus kept until it ends; Starter chosen next", u);
  ok(cancels.length === nc + 1 && cancels.at(-1).token === "tok-plus-0002", "Plus stops renewing");

  console.log("Cancel, expiry, nothing deleted");
  me = (await call("GET", "/api/billing/me", { token: member.token })).data;
  ok(me?.renews === false, "after stopping, the plan shows it won't renew");
  r = await call("POST", "/api/billing/cancel", { token: member.token });
  ok(r.status === 200, "cancel again is harmless", r.data);
  const files = (await q("SELECT COUNT(*)::int AS n FROM users WHERE id=$1", [mid]))[0].n;
  await q("UPDATE users SET tier_expires_at=NOW() - interval '1 minute' WHERE id=$1", [mid]);
  me = (await call("GET", "/api/billing/me", { token: member.token })).data;
  ok(me?.plan.id !== "plus" && me.plan.priceCents === 0, "after the end date the member is on Free", me?.plan);
  ok(files === 1 && (await q("SELECT COUNT(*)::int AS n FROM users WHERE id=$1", [mid]))[0].n === 1, "account kept");

  console.log("Family profiles and My Cloud");
  await q("UPDATE users SET user_tier='starter', tier_expires_at=NOW() + interval '10 days' WHERE id=$1", [mid]);
  await new Promise((r) => setTimeout(r, 1500));
  const prof = await call("POST", "/api/household", { token: member.token, body: { name: "BillingTestKid" } });
  const pid = prof.data?.profile?.id ?? prof.data?.id;
  ok(prof.status === 200 && pid, "a family profile is created", prof.data);
  const kid = (await call("POST", `/api/household/${pid}/enter`, { token: member.token, body: {} })).data?.token;
  ok(!!kid, "and entered");
  const ks = await call("GET", "/api/phone/mine?summary=1", { token: kid });
  ok(ks.status === 403, "a profile can't open My Cloud (it belongs to the account holder)", ks.status);
  ok([401, 403].includes((await call("GET", "/api/billing/me", { token: kid })).status), "a profile can't manage the plan");
  await call("DELETE", `/api/household/${pid}`, { token: member.token });

  console.log("Audit trail");
  const log = await q("SELECT kind, actor FROM plan_changes WHERE user_id=$1 ORDER BY at", [mid]);
  const kinds = log.map((l) => l.kind);
  for (const k of ["purchase", "renewal", "grace", "downgrade-scheduled"]) ok(kinds.includes(k), `recorded: ${k}`, kinds);
  r = await call("PUT", `/api/admin/plans/users/${mid}`, { token: admin.token, body: { tier: "starter", expiresAt: null, reason: "test: given by hand" } });
  ok((await q("SELECT 1 FROM plan_changes WHERE user_id=$1 AND kind='admin' AND reason LIKE 'test:%'", [mid])).length === 1, "a change by the owner is recorded with the reason");
  r = await call("GET", "/api/admin/billing/changes", { token: admin.token });
  ok(r.data?.changes?.some((c) => c.username === MEMBER), "owner can read the history");
} catch (e) {
  fail++; console.log(`  FAIL crashed: ${e?.stack ?? e}`);
} finally {
  // Put the test accounts back on Free and the drafts back out of sale.
  await q("UPDATE users SET user_tier=COALESCE((SELECT id FROM plan_tiers WHERE is_default LIMIT 1),'free'), tier_expires_at=NULL, next_tier=NULL, payment_issue_at=NULL, storage_invited=FALSE WHERE username=$1", [MEMBER]).catch(() => null);
  for (const id of ["starter", "plus"]) await call("PATCH", `/api/admin/plans/tiers/${id}`, { token: adminToken, body: { isPublic: false } }).catch(() => null);
  await db.end(); mock.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
