// One menu entry per area instead of one per page (2026-12-04: the menu had
// grown to 18 entries, five of them about photos and files). "Photos" holds
// Phone Backup, the Gallery and the Photo Booklet; "Files" holds Files &
// Uploads and My Drives. Each page keeps its own tab id, so links still work;
// this bar sits above them (wired in build.mjs, which also takes the merged
// pages out of the menu and keeps their group lit in the sidebar).
import React from "react";
import { goTab } from "./lib.jsx";

export const SECTIONS = {
  photos: { label: "Photos", tabs: [["phonebackup", "Phone Backup"], ["gallery", "Gallery"], ["photos", "Photo Booklet"]] },
  files: { label: "Files", tabs: [["myfiles", "Files & Uploads"], ["files", "My Drives"]] },
};
export const sectionOf = (tab) => Object.values(SECTIONS).find((s) => s.tabs.some(([id]) => id === tab)) ?? null;

export function SectionTabs({ tab }) {
  const section = sectionOf(tab);
  if (!section) return null;
  return (
    <nav aria-label={section.label} style={{ display: "flex", gap: 6, flexWrap: "wrap", padding: "4px 0 14px", maxWidth: 980 }}>
      {section.tabs.map(([id, label]) => {
        const on = id === tab;
        return (
          <button key={id} type="button" onClick={() => !on && goTab(id)} aria-current={on ? "page" : undefined}
            style={{
              border: `1px solid ${on ? "#a855f7" : "rgba(255,255,255,.12)"}`, background: on ? "#a855f7" : "rgba(255,255,255,.04)",
              color: on ? "#fff" : "rgba(244,245,251,.75)", borderRadius: 999, padding: "8px 16px", fontSize: 14, fontWeight: on ? 600 : 500, cursor: on ? "default" : "pointer",
            }}>
            {label}
          </button>
        );
      })}
    </nav>
  );
}
