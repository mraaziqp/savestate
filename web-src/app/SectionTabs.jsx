// The bar above each page: the other pages of the same section (sections.js).
// Less-used ones sit behind "More"; pages a person can't open aren't offered.
import React, { useState, useEffect, useRef } from "react";
import { goTab, useStyles } from "./lib.jsx";
import { SECTIONS, ADMIN_PAGES, sectionOf, openTabs } from "./sections.js";
import { useEntitlements } from "./TabGate.jsx";

export function SectionTabs({ tab }) {
  useStyles();
  const me = useEntitlements();
  const [more, setMore] = useState(false);
  const bar = useRef(null);
  const key = sectionOf(tab);
  useEffect(() => {
    setMore(false);
    window.__nxTheme?.section(key ?? tab); // the background's light, per place
    document.documentElement.setAttribute("data-nx-tab", tab);
  }, [tab, key]);
  // On a phone the bar slides: bring the open page's name into view.
  useEffect(() => { const b = bar.current, on = b?.querySelector("[aria-current]"); if (on) b.scrollLeft = on.offsetLeft - 60; }, [tab, me]);
  if (!key || !me) return null;
  if (key === "admin") {
    if (tab === "admin" || !me.isAdmin) return null;
    const label = ADMIN_PAGES.flatMap(([, p]) => p).find(([id]) => id === tab)?.[1];
    return <nav aria-label="Admin" className="nxa nxa-bar"><button type="button" onClick={() => goTab("admin")}>‹ Admin</button><button type="button" aria-current="page">{label}</button></nav>;
  }
  const tabs = openTabs(key, me, window.__nxAllow);
  if (tabs.length < 2 && (tab === "media" || tabs.some((t) => t.id === tab))) return null;
  const first = tabs.filter((t) => !t.more || t.id === tab);
  const rest = tabs.filter((t) => t.more && t.id !== tab);
  const btn = (t) => <button key={t.id} type="button" aria-current={t.id === tab ? "page" : undefined} onClick={() => t.id !== tab && goTab(t.id)}>{t.label}</button>;
  return (
    <nav ref={bar} aria-label={SECTIONS[key].label} className="nxa nxa-bar">
      {first.map(btn)}
      {more && rest.map(btn)}
      {rest.length > 0 && <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"}</button>}
    </nav>
  );
}
