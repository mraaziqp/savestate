// The bar above each page: the other pages of the same section (sections.js).
// Less-used ones sit behind "More"; pages a person can't open aren't offered.
import React, { useState, useEffect } from "react";
import { goTab } from "./lib.jsx";
import { SECTIONS, ADMIN_PAGES, sectionOf, openTabs } from "./sections.js";
import { useEntitlements } from "./TabGate.jsx";

const pill = (on) => ({
  border: `1px solid ${on ? "#a855f7" : "rgba(255,255,255,.12)"}`, background: on ? "#a855f7" : "rgba(255,255,255,.04)", color: on ? "#fff" : "rgba(244,245,251,.75)",
  borderRadius: 999, padding: "9px 16px", fontSize: 14, fontWeight: on ? 600 : 500, cursor: on ? "default" : "pointer", whiteSpace: "nowrap", flex: "none",
});

export function SectionTabs({ tab }) {
  const me = useEntitlements();
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [tab]);
  const key = sectionOf(tab);
  if (!key || !me) return null;
  if (key === "admin") {
    if (tab === "admin" || !me.isAdmin) return null;
    const label = ADMIN_PAGES.flatMap(([, p]) => p).find(([id]) => id === tab)?.[1];
    return <nav aria-label="Admin" style={{ display: "flex", gap: 10, alignItems: "center", paddingBottom: 14 }}>
      <button type="button" style={pill(false)} onClick={() => goTab("admin")}>‹ Admin</button><span style={{ color: "rgba(244,245,251,.6)", fontSize: 14 }}>{label}</span></nav>;
  }
  const tabs = openTabs(key, me, window.__nxAllow);
  if (tabs.length < 2 && (tab === "media" || tabs.some((t) => t.id === tab))) return null;
  const first = tabs.filter((t) => !t.more || t.id === tab);
  const rest = tabs.filter((t) => t.more && t.id !== tab);
  const btn = (t) => <button key={t.id} type="button" style={pill(t.id === tab)} aria-current={t.id === tab ? "page" : undefined} onClick={() => t.id !== tab && goTab(t.id)}>{t.label}</button>;
  return (
    <nav aria-label={SECTIONS[key].label} style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: -12 }}>
      {first.map(btn)}
      {rest.length > 0 && <button type="button" style={{ ...pill(false), borderStyle: "dashed" }} aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>}
      {more && rest.map(btn)}
    </nav>
  );
}
