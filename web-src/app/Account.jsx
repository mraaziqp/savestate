// My Account: plan, storage, payments, and the few other things about you.
import React, { useState, useEffect } from "react";
import { useStyles, api, Icon, goTab, money, when } from "./lib.jsx";
import { useEntitlements } from "./TabGate.jsx";
import { StorageMeter, usePbStyles } from "./PhoneBackup.jsx";

const LINKS = [["appearance", "star", "Appearance", "Themes, colours and wallpaper"], ["getapp", "down", "Get the app", "For your phone or computer"], ["friends", "users", "Friends", "People you watch and play with"],
  ["pair-remote", "chip", "Phone as a remote", "Control this screen from your phone"],
  ["receipts", "refresh", "Activity", "Your uploads and downloads"], ["ai", "star", "Ask SaveState AI", "Find something to watch or play"]];
const STATUS = { complete: "Paid", paid: "Paid", failed: "Failed", cancelled: "Cancelled" };

export function Account() {
  useStyles(); usePbStyles();
  const me = useEntitlements();
  const [cloud, setCloud] = useState(null);
  const [pay, setPay] = useState([]);
  useEffect(() => {
    api("/api/phone/mine?summary=1").then(setCloud, () => {});
    api("/api/payments/mine").then((r) => setPay(r.payments ?? []), () => {});
  }, []);
  const signOut = async () => {
    await api("/api/auth/logout", { method: "POST", body: {} }).catch(() => {});
    try { localStorage.removeItem("nexus_token"); } catch { /* private mode */ }
    window.location.href = "/";
  };
  return (
    <div className="nxa nxa-page" style={{ maxWidth: 820 }}>
      <div className="nxa-card">
        <div className="nxa-row nxa-wrap" style={{ justifyContent: "space-between", marginBottom: 16 }}>
          <div><p className="nxa-label">YOUR PLAN</p><h3 style={{ fontSize: 22 }}>{me ? (me.isAdmin ? "Owner" : me.tier?.name) : "…"}</h3>
            {me?.expiresAt && <p className="nxa-sub">Runs until {new Date(me.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}</p>}</div>
          <button className="nxa-btn" onClick={() => goTab("plans")}>See plans</button>
        </div>
        {cloud && <StorageMeter used={cloud.usedBytes} quota={cloud.quotaBytes} />}
        <p className="nxa-faint" style={{ fontSize: 12.5, marginTop: 10 }}>If a plan ends or your storage fills up, nothing is deleted. You can still open and download everything; only new uploads wait.</p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(230px,1fr))", gap: 10 }}>
        {LINKS.filter(([id]) => id !== "pair-remote" || !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)).map(([id, icon, t, d]) => <button key={id} className="nxa-card" style={{ margin: 0, textAlign: "left", display: "flex", gap: 12, alignItems: "center" }} onClick={() => id === "pair-remote" ? window.dispatchEvent(new Event("nexus:pair-remote")) : goTab(id)}>
          <Icon name={icon} size={18} /><span><b style={{ display: "block" }}>{t}</b><span className="nxa-dim" style={{ fontSize: 13 }}>{d}</span></span></button>)}
      </div>
      {pay.length > 0 && <div className="nxa-card"><h3 style={{ marginBottom: 8 }}>Payments</h3>{pay.map((p) => <div key={p.id} className="nxa-row" style={{ justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--line)" }}>
        <span>{when(p.updated_at)}</span><span className="nxa-dim">{STATUS[p.status] ?? p.status}</span><b>{money(p.amount_cents)}</b></div>)}</div>}
      <div><button className="nxa-btn danger" onClick={signOut}>Sign out</button></div>
    </div>
  );
}
