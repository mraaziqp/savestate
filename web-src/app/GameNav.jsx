// Gaming > My games: the bar at the top of both the home and the full
// library, laid out like Media's (a row of places, then one search box), so
// the two read as one page. Browse is the home; the others open the library
// already narrowed. The home and the library are separate compiled views
// (build.mjs "games home" / "game shelf"), so a choice made on the home is
// handed to the library through `handoff`, read once when the library opens.
import React, { useEffect, useRef } from "react";
import { isPhone } from "./devices.js";

export const handoff = { system: null, query: "", genre: "", focus: false };

// The home's "Kinds of game" used to send this event before opening the list.
if (typeof window !== "undefined") {
  window.addEventListener("nexus:where", (e) => {
    if (e?.detail === "splitscreen" || e?.detail === "playtogether") handoff.system = "@playtogether";
  });
}

const CSS = `
.gnav{display:flex;flex-direction:column;gap:12px;margin-bottom:4px}
.gnav-modes{display:flex;gap:8px;overflow-x:auto;scrollbar-width:none;padding:2px}
.gnav-modes::-webkit-scrollbar{display:none}
.gnav-modes button{flex:none;display:inline-flex;align-items:center;gap:7px;min-height:40px;padding:0 16px;border-radius:999px;border:1px solid rgb(255 255 255 / .1);background:rgb(255 255 255 / .07);color:rgb(255 255 255 / .85);font:700 14px/1 system-ui;cursor:pointer;transition:background .15s,border-color .15s}
.gnav-modes button:hover{background:rgb(255 255 255 / .13)}
.gnav-modes button[aria-current=page]{background:var(--nx-fill);border-color:transparent;color:var(--nx-on)}
.gnav-modes button b{font-weight:600;font-size:12px;opacity:.6}
.gnav-search{position:relative;display:flex;gap:6px}
.gnav-search svg{position:absolute;left:14px;top:50%;transform:translateY(-50%);opacity:.4;pointer-events:none}
.gnav-search input{flex:1;min-width:0;padding:12px 14px 12px 42px;border-radius:14px;border:1px solid rgb(255 255 255 / .12);background:rgb(255 255 255 / .06);color:#fff;font-size:15px;outline:none;transition:border-color .15s,background .15s}
.gnav-search input::placeholder{color:rgb(255 255 255 / .38)}
.gnav-search input:focus{border-color:var(--acc);background:rgb(255 255 255 / .09)}
.gnav-search .gnav-kb{flex:none;min-width:48px;border-radius:14px;border:1px solid rgb(255 255 255 / .12);background:rgb(255 255 255 / .06);color:#fff;font-size:18px;cursor:pointer}
@media(max-width:640px){.gnav-modes{margin:0 -4px;padding:2px 4px}.gnav-modes button{min-height:38px;padding:0 14px;font-size:13px}}
`;

/**
 * mode: "browse" | "all" | "@fav" | "@playtogether" | "@recent" | "@mobile".
 * go(mode) switches place; search is { value, onChange, onKeyboard, total, loading, inputRef }.
 */
// Switching between the home and the library swaps the whole view, so the
// button just pressed is gone: the new bar puts the focus back on its twin,
// with the controller outline if a controller was in use.
let refocus = null;

export function GameNav({ mode, go, counts = {}, admin = false, tools, onTools, search }) {
  const root = useRef(null);
  useEffect(() => {
    if (!refocus) return;
    const { id, pad } = refocus;
    refocus = null;
    const b = root.current?.querySelector(`[data-mode="${id}"]`);
    if (!b) return;
    if (pad) { document.querySelectorAll(".nx-controller-focus").forEach((x) => x.classList.remove("nx-controller-focus")); b.classList.add("nx-controller-focus"); }
    b.focus({ preventScroll: true });
  }, []);
  const press = (id) => { refocus = { id, pad: !!document.querySelector(".nx-controller-focus") }; go(id); };
  const item = (id, label, n) => (
    <button key={id} type="button" data-mode={id} aria-current={mode === id ? "page" : undefined} onClick={() => press(id)}>
      {label}{n != null && <b>{n.toLocaleString()}</b>}
    </button>
  );
  // Games that play on a phone: on a phone it's the first thing after All.
  const phone = isPhone();
  const mobile = counts.mobile > 0 && item("@mobile", phone ? "📱 Plays on this phone" : "📱 On phones", counts.mobile);
  return (
    <div className="gnav" ref={root} role="navigation" aria-label="My games">
      <style>{CSS}</style>
      <div className="gnav-modes" role="group" aria-label="Show">
        {item("browse", "Browse")}
        {item("all", "All games", counts.all)}
        {phone && mobile}
        {counts.fav > 0 && item("@fav", "♥ Favourites", counts.fav)}
        {counts.recent > 0 && item("@recent", "Recently played", counts.recent)}
        {counts.together > 0 && item("@playtogether", "👥 2+ players", counts.together)}
        {!phone && mobile}
        {admin && onTools && <button type="button" aria-pressed={!!tools} onClick={onTools}>Library tools</button>}
      </div>
      {search && (
        <div className="gnav-search">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input ref={search.inputRef} type="search" value={search.value} onChange={(e) => search.onChange(e.target.value)}
            placeholder={search.loading ? "Loading games…" : `Find any of ${Number(search.total ?? 0).toLocaleString()} games…`} aria-label="Search games" />
          {search.onKeyboard && <button type="button" className="gnav-kb" aria-label="On-screen keyboard" title="On-screen keyboard (for controllers)" onClick={search.onKeyboard}>⌨</button>}
        </div>
      )}
    </div>
  );
}
