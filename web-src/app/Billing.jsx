// Billing on the Plans page (server/billing.ts).
//
// Members: what they're on, when it renews or ends, storage used, payment
// history, cancel, and changing plan (up now with credit, down at the end).
// Owner: money in, who is paying, failed payments, the pilot's storage
// ceiling and invitations, alerts, and the history of every plan change.
import React, { useState, useEffect, useCallback } from "react";
import { api, Icon, Note, money, PERIOD, when } from "./lib.jsx";

const GB = 1024 ** 3;
const longDay = (d) => new Date(d).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
const gb = (bytes) => (bytes >= 10 * GB ? Math.round(bytes / GB) : (bytes / GB).toFixed(1));

function useJson(url, on = true) {
  const [s, setS] = useState({ data: null, error: null });
  const load = useCallback(async () => {
    if (!on) return;
    try { setS({ data: await api(url), error: null }); } catch (e) { setS((o) => ({ data: o.data, error: e.message, status: e.status })); }
  }, [url, on]);
  useEffect(() => { load(); }, [load]);
  return { ...s, reload: load };
}

// ── Member ──────────────────────────────────────────────────────────────
/** The account holder's plan, with cancel. Returns null for profiles and signed-out visitors. */
export function MyPlanCard({ reloadKey, onChanged }) {
  const b = useJson(`/api/billing/me?k=${reloadKey ?? 0}`);
  const hist = useJson("/api/payments/mine");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const [showHist, setShowHist] = useState(false);
  if (!b.data) return b.error && b.status !== 401 ? <Note kind="bad">{b.error}</Note> : null;
  const d = b.data;
  const paid = d.plan.priceCents > 0 && d.expiresAt;
  const limitGb = d.plan.storageGb;
  const usedPct = limitGb && d.usedBytes != null ? Math.min(100, Math.round((d.usedBytes / (limitGb * GB)) * 100)) : null;

  async function cancel() {
    if (!window.confirm(`Stop renewing ${d.plan.name}? You keep it until ${longDay(d.expiresAt)}, then your account goes back to Free. Nothing you've saved is deleted.`)) return;
    setBusy(true); setMsg(null);
    try { const r = await api("/api/billing/cancel", { method: "POST" }); setMsg({ kind: "ok", text: r.message }); b.reload(); onChanged?.(); }
    catch (e) { setMsg({ kind: "bad", text: e.message }); } finally { setBusy(false); }
  }
  const payments = hist.data?.payments ?? [];
  return (
    <div className="nxa-card" data-testid="my-plan">
      <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <p className="nxa-label">BILLING</p>
          <h3 style={{ fontSize: 18, marginTop: 2 }}>{d.plan.name}{d.plan.priceCents > 0 && <span className="nxa-dim" style={{ fontWeight: 400 }}> · {money(d.plan.priceCents)}{PERIOD[d.plan.period] ?? ""}</span>}</h3>
          <p className="nxa-sub" style={{ margin: "4px 0 0" }}>
            {!paid ? "Free plan. No payments."
              : d.paymentIssue ? <>Your last payment didn't go through. The plan keeps working until <b>{longDay(d.expiresAt)}</b>.</>
              : d.renews ? <>Renews automatically. Paid up until <b>{longDay(d.expiresAt)}</b>.</>
              : <>Won't renew. Ends on <b>{longDay(d.expiresAt)}</b>, then Free{d.next ? <>; you chose <b>{d.next.name}</b> after that</> : null}.</>}
          </p>
        </div>
        <div className="nxa-row nxa-wrap">
          {d.paymentIssue && <span className="nxa-pill bad">Payment problem</span>}
          {paid && d.renews && <button className="nxa-btn sm" disabled={busy} onClick={cancel}>{busy ? <Icon name="spinner" size={13} /> : <Icon name="x" size={13} />} Cancel renewal</button>}
          {payments.length > 0 && <button className="nxa-btn sm" onClick={() => setShowHist((v) => !v)} aria-expanded={showHist}><Icon name="info" size={13} /> Payments</button>}
        </div>
      </div>
      {d.usedBytes != null && (
        <div style={{ marginTop: 12 }}>
          <div className="nxa-row" style={{ justifyContent: "space-between", fontSize: 13 }}>
            <span>My Cloud: <b>{gb(d.usedBytes)} GB</b> used{limitGb ? ` of ${limitGb} GB` : ""}</span>
            {usedPct != null && <span className="nxa-dim" style={{ color: usedPct >= 90 ? "#fb7185" : usedPct >= 80 ? "#fbbf24" : undefined }}>{usedPct}%</span>}
          </div>
          {usedPct != null && <div className="nxa-bar" style={{ marginTop: 6, height: 6, borderRadius: 4, background: "rgba(127,127,127,.25)", overflow: "hidden" }}
            role="progressbar" aria-valuenow={usedPct} aria-valuemin={0} aria-valuemax={100} aria-label="Storage used">
            <i style={{ display: "block", height: "100%", width: `${usedPct}%`, background: usedPct >= 90 ? "#fb7185" : usedPct >= 80 ? "#fbbf24" : "var(--nx-acc, #22d3ee)" }} />
          </div>}
        </div>
      )}
      {d.storage.inviteOnly && !d.storage.invited && <p className="nxa-faint" style={{ fontSize: 12, marginTop: 10 }}>Storage plans are by invitation while SaveState is small.</p>}
      {msg && <div style={{ marginTop: 10 }}><Note kind={msg.kind}>{msg.text}</Note></div>}
      {showHist && (
        <div className="nxa-scroll" style={{ marginTop: 10 }}>
          <table className="nxa-table"><thead><tr><th>When</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
            <tbody>{payments.map((p) => (
              <tr key={p.id}><td className="nxa-dim">{when(p.updated_at)}</td><td>{p.tier_id}{p.recurring ? " (monthly)" : ""}</td><td>{money(p.amount_cents)}</td><td>{p.status}</td></tr>
            ))}</tbody></table>
        </div>
      )}
    </div>
  );
}

/**
 * Before paying for a plan: ask the server what the change means. A move down
 * is scheduled for the end of the paid period (after the member confirms);
 * a move up goes to checkout, with the days left credited.
 * Resolves true when the caller should go on to checkout.
 */
export async function planChange(tier) {
  let r;
  try { r = await api("/api/billing/change", { method: "POST", body: { tierId: tier.id } }); }
  catch (e) { if (e.status === 401) return true; throw e; } // profiles and older hosts: plain checkout
  if (r.action === "schedule") {
    if (!window.confirm(`${r.message}${r.over ? `\n\n${r.over}` : ""}\n\nGo ahead?`)) return false;
    const done = await api("/api/billing/change", { method: "POST", body: { tierId: tier.id, confirm: true } });
    window.alert(done.message);
    return false;
  }
  if (r.action === "checkout" && (r.creditDays > 0 || r.over)) {
    return window.confirm(`${r.message}${r.over ? `\n\n${r.over}` : ""}\n\nContinue to payment?`);
  }
  return true;
}

// ── Owner ───────────────────────────────────────────────────────────────
const LEVEL = { info: "", warn: "warn", bad: "bad" };
const CAP = { ok: ["ok", "Room to grow"], prepare: ["", "Plan more disks"], "stop-growing": ["warn", "Don't raise allowances"], full: ["bad", "Storage sales stopped"] };

export function BillingAdmin() {
  const o = useJson("/api/admin/billing/overview");
  const ch = useJson("/api/admin/billing/changes");
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState("");
  const [ceiling, setCeiling] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => { if (o.data) setCeiling(String(o.data.pilot.ceilingGb)); }, [o.data?.pilot?.ceilingGb]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (key, fn) => {
    setBusy(key); setMsg(null);
    try { const r = await fn(); if (r?.message) setMsg({ kind: "ok", text: r.message }); await Promise.all([o.reload(), ch.reload()]); }
    catch (e) { setMsg({ kind: "bad", text: e.message }); } finally { setBusy(""); }
  };
  if (!o.data) return o.error ? <Note kind="bad">{o.error} <button className="nxa-link" onClick={o.reload}>Try again</button></Note> : <p className="nxa-dim"><Icon name="spinner" /> Loading billing…</p>;
  const d = o.data;
  const [capCls, capLabel] = CAP[d.capacity.state] ?? ["", d.capacity.state];
  const yearCents = d.revenue.reduce((s, m) => s + (m.cents || 0), 0);
  const people = d.people.filter((p) => !q.trim() || `${p.username} ${p.display_name ?? ""}`.toLowerCase().includes(q.trim().toLowerCase()));
  const tierName = (id) => d.plans.find((p) => p.id === id)?.name ?? id ?? "Free";

  return (
    <>
      {msg && <Note kind={msg.kind}>{msg.text}</Note>}
      {d.alerts.map((a, i) => <Note key={i} kind={LEVEL[a.level]}>{a.text}</Note>)}

      <div className="nxa-card" data-testid="billing-overview">
        <div className="nxa-card-head"><div><h3>Money</h3><p className="nxa-sub">From PayFast payments this host has confirmed. Monthly income counts only plans that renew by themselves.</p></div>
          <button className="nxa-btn sm" onClick={() => { o.reload(); ch.reload(); }}><Icon name="refresh" size={13} /> Refresh</button></div>
        <div className="nxa-row nxa-wrap" style={{ gap: 24 }}>
          <div><p className="nxa-label">MONTHLY, RENEWING</p><b style={{ fontSize: 22 }}>{money(d.mrrCents)}</b></div>
          <div><p className="nxa-label">LAST 12 MONTHS</p><b style={{ fontSize: 22 }}>{money(yearCents)}</b></div>
          <div><p className="nxa-label">PAYMENT PROBLEMS</p><b style={{ fontSize: 22 }}>{d.grace.length}</b></div>
        </div>
        <div className="nxa-scroll" style={{ marginTop: 14 }}>
          <table className="nxa-table"><thead><tr><th>Plan</th><th>Price</th><th>Storage</th><th className="c">People</th><th className="c">Renewing</th><th>Status</th></tr></thead>
            <tbody>{d.plans.map((p) => (
              <tr key={p.id}><td><b>{p.name}</b></td><td>{p.priceCents > 0 ? `${money(p.priceCents)}${PERIOD[p.period] ?? ""}` : "Free"}</td>
                <td>{p.storageGb ? `${p.storageGb} GB` : "-"}</td><td className="c">{p.people}</td><td className="c">{p.renewing}</td>
                <td><span className={`nxa-pill ${p.isPublic ? "ok" : "warn"}`}>{p.isPublic ? "On sale" : "Draft"}</span>{p.paymentIssues > 0 && <span className="nxa-pill bad" style={{ marginLeft: 6 }}>{p.paymentIssues} unpaid</span>}</td></tr>
            ))}</tbody></table>
        </div>
        <div className="nxa-row nxa-wrap" style={{ marginTop: 12 }}>
          <button className="nxa-btn sm" disabled={!!busy} onClick={() => act("plans", () => api("/api/admin/billing/suggested-plans", { method: "POST" }))}>
            {busy === "plans" ? <Icon name="spinner" size={13} /> : <Icon name="plus" size={13} />} Add the suggested plans as drafts</button>
          <span className="nxa-faint" style={{ fontSize: 12 }}>Starter R49 / 100 GB, Plus R89 / 250 GB, Family R159 / 500 GB, Vault R279 / 1 TB. Hidden until you publish them under Tiers.</span>
        </div>
      </div>

      <div className="nxa-card" data-testid="billing-capacity">
        <div className="nxa-card-head"><div><h3>Customer storage</h3>
          <p className="nxa-sub">The total of every paid plan's allowance, against what you've decided you can back. Sales of storage stop by themselves at {d.pilot.stopAt}%.</p></div>
          <span className={`nxa-pill ${capCls}`}>{capLabel}</span></div>
        <div className="nxa-row" style={{ justifyContent: "space-between", fontSize: 13 }}><span><b>{d.capacity.allocatedGb} GB</b> promised of {d.capacity.ceilingGb} GB</span><span>{d.capacity.pct}%</span></div>
        <div style={{ marginTop: 6, height: 8, borderRadius: 4, background: "rgba(127,127,127,.25)", overflow: "hidden" }} role="progressbar" aria-valuenow={d.capacity.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Customer storage promised">
          <i style={{ display: "block", height: "100%", width: `${Math.min(100, d.capacity.pct)}%`, background: d.capacity.pct >= 90 ? "#fb7185" : d.capacity.pct >= 70 ? "#fbbf24" : "var(--nx-acc, #22d3ee)" }} />
        </div>
        <form className="nxa-row nxa-wrap" style={{ marginTop: 14 }} onSubmit={(e) => { e.preventDefault(); act("ceil", () => api("/api/admin/billing/pilot", { method: "PUT", body: { ceilingGb: Number(ceiling) } })); }}>
          <label className="nxa-row" style={{ gap: 8 }}>Most I'll promise customers, GB
            <input className="nxa-input sm" style={{ width: 110 }} inputMode="numeric" value={ceiling} onChange={(e) => setCeiling(e.target.value.replace(/\D/g, "").slice(0, 7))} aria-label="Customer storage ceiling in GB" /></label>
          <button type="submit" className="nxa-btn sm" disabled={!!busy || !ceiling || Number(ceiling) === d.pilot.ceilingGb}>Save</button>
          <span className="nxa-row" style={{ gap: 8, marginLeft: "auto" }}>
            <button type="button" className={`nxa-switch ${d.pilot.inviteOnly ? "on" : ""}`} role="switch" aria-checked={d.pilot.inviteOnly} aria-label="Storage plans by invitation only"
              disabled={!!busy} onClick={() => act("inv", () => api("/api/admin/billing/pilot", { method: "PUT", body: { inviteOnly: !d.pilot.inviteOnly } }))} />
            {d.pilot.inviteOnly ? "By invitation only" : "Anyone can buy storage"}
          </span>
        </form>
      </div>

      {d.pilot.inviteOnly && (
        <div className="nxa-card" data-testid="billing-invites">
          <div className="nxa-card-head"><div><h3>Invitations</h3><p className="nxa-sub">Only people switched on here can buy a storage plan.</p></div>
            <input className="nxa-input sm" style={{ maxWidth: 200 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search people" aria-label="Search people" /></div>
          <div className="nxa-scroll" style={{ maxHeight: 320 }}>
            <table className="nxa-table"><thead><tr><th>Person</th><th>Plan</th><th className="c">Invited</th></tr></thead>
              <tbody>{people.map((p) => (
                <tr key={p.id} style={{ opacity: busy === p.id ? 0.6 : 1 }}><td><b>{p.display_name || p.username}</b> <span className="nxa-faint">{p.username}</span></td><td>{tierName(p.user_tier)}</td>
                  <td className="c"><button className={`nxa-switch ${p.storage_invited ? "on" : ""}`} role="switch" aria-checked={!!p.storage_invited} aria-label={`${p.username} may buy storage`}
                    disabled={!!busy} onClick={() => act(p.id, () => api(`/api/admin/billing/invite/${p.id}`, { method: "PUT", body: { invited: !p.storage_invited } }))} /></td></tr>
              ))}{!people.length && <tr><td colSpan={3} className="nxa-dim">No one matches.</td></tr>}</tbody></table>
          </div>
        </div>
      )}

      {(d.grace.length > 0 || d.failures.length > 0) && (
        <div className="nxa-card">
          <div className="nxa-card-head"><div><h3>Payment problems</h3><p className="nxa-sub">A failed renewal gives {d.pilot.graceDays} days' grace and an email. Nothing is deleted when a plan ends.</p></div></div>
          <div className="nxa-scroll"><table className="nxa-table"><thead><tr><th>Person</th><th>Plan</th><th>What</th><th>When</th></tr></thead>
            <tbody>
              {d.grace.map((g) => <tr key={`g${g.id}`}><td><b>{g.username}</b></td><td>{tierName(g.user_tier)}</td><td><span className="nxa-pill warn">In grace</span></td><td className="nxa-dim">until {longDay(g.tier_expires_at)}</td></tr>)}
              {d.failures.map((f) => <tr key={f.id}><td><b>{f.username ?? "(deleted)"}</b></td><td>{tierName(f.tier_id)}</td><td><span className="nxa-pill bad">{f.status === "amount_mismatch" ? "Wrong amount" : "Failed"}</span> {money(f.amount_cents)}</td><td className="nxa-dim">{when(f.updated_at)}</td></tr>)}
            </tbody></table></div>
        </div>
      )}

      <div className="nxa-card">
        <div className="nxa-card-head"><div><h3>Plan changes</h3><p className="nxa-sub">Every purchase, renewal, cancellation, grace period and change you make by hand.</p></div></div>
        {!(ch.data?.changes ?? []).length ? <p className="nxa-dim">{ch.error ?? "Nothing yet."}</p> : (
          <div className="nxa-scroll" style={{ maxHeight: 380 }}><table className="nxa-table"><thead><tr><th>When</th><th>Person</th><th>What</th><th>From</th><th>To</th><th>By</th></tr></thead>
            <tbody>{ch.data.changes.map((c) => (
              <tr key={c.id}><td className="nxa-dim" style={{ whiteSpace: "nowrap" }}>{when(c.at)}</td><td><b>{c.username ?? "?"}</b></td><td>{c.kind}{c.reason ? <div className="nxa-faint" style={{ fontSize: 12 }}>{c.reason}</div> : null}</td>
                <td>{tierName(c.from_tier)}{c.from_expires ? <div className="nxa-faint" style={{ fontSize: 12 }}>{longDay(c.from_expires)}</div> : null}</td>
                <td>{tierName(c.to_tier)}{c.to_expires ? <div className="nxa-faint" style={{ fontSize: 12 }}>{longDay(c.to_expires)}</div> : null}</td><td className="nxa-dim">{c.actor}</td></tr>
            ))}</tbody></table></div>
        )}
      </div>
    </>
  );
}
