// What belongs to this device and never leaves it: the person's own wallpaper
// (IndexedDB, as a picture file, never base64 in settings), the wallpaper's
// position and filters, whether this device follows the account's look or has
// its own, saved looks, favourites and recently used themes.
//
// Everything is kept per sign-in ("who"), so two people sharing a browser
// never see each other's pictures.
const DB = "savestate-device", STORE = "walls";
let dbp = null;
function open() {
  if (dbp) return dbp;
  dbp = new Promise((ok, no) => {
    if (!("indexedDB" in window)) return no(new Error("This browser can't keep pictures on the device."));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error("Device storage isn't available (private browsing?)."));
  }).catch((e) => { dbp = null; throw e; });
  return dbp;
}
const tx = async (mode, f) => {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
    const r = f(s);
    t.oncomplete = () => ok(r?.result);
    t.onerror = t.onabort = () => no(t.error ?? new Error("Device storage refused that."));
  });
};
const quota = (e) => /quota/i.test(String(e?.name) + String(e?.message))
  ? new Error("This device is out of room for pictures. Free some space or choose a smaller picture.") : e;

export const wall = {
  /** { blob, name, added } or null. */
  async get(who) { if (!who) return null; try { return (await tx("readonly", (s) => s.get(who))) ?? null; } catch { return null; } },
  async put(who, blob, name = "") {
    if (!who) throw new Error("Sign in first.");
    try { await tx("readwrite", (s) => s.put({ blob, name, added: Date.now() }, who)); } catch (e) { throw quota(e); }
  },
  async drop(who) { if (who) await tx("readwrite", (s) => s.delete(who)).catch(() => {}); },
};

const KEY = (who) => `nx_dev:${who}`;
const blank = () => ({ sync: "account", own: null, over: {}, perf: "auto", fav: [], recent: [], looks: [] });
export function readDevice(who) {
  try { return { ...blank(), ...(JSON.parse(localStorage.getItem(KEY(who)) || "null") ?? {}) }; } catch { return blank(); }
}
export function writeDevice(who, d) {
  if (!who) return;
  try { localStorage.setItem(KEY(who), JSON.stringify(d)); } catch { /* private mode: lasts this visit */ }
}

/** A low-powered device, or one asking to save data: lighter effects by default. */
export const weakDevice = () => {
  const n = navigator;
  return !!(n.connection?.saveData || (n.deviceMemory && n.deviceMemory <= 3) || (n.hardwareConcurrency && n.hardwareConcurrency <= 4));
};

/** A picture from the file picker, made a sensible size for a wallpaper. Stays on this device. */
export async function prepareWallpaper(file) {
  const okType = /^image\/(jpeg|png|webp|avif|gif|bmp)$/i.test(file.type) || /\.(jpe?g|png|webp|avif)$/i.test(file.name);
  if (!okType) throw new Error("Choose a JPG, PNG, WebP or AVIF picture.");
  if (file.size > 60 * 1024 * 1024) throw new Error("That picture is too big. Choose one under 60 MB.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error("That picture couldn't be opened here. Try a JPG or PNG.")); img.src = url; });
    const k = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const enc = (type, q) => new Promise((ok) => c.toBlob((b) => ok(b), type, q));
    const b = (await enc("image/webp", 0.86)) ?? (await enc("image/jpeg", 0.86));
    if (!b) throw new Error("That picture couldn't be read.");
    return { blob: b, w: c.width, h: c.height };
  } finally { URL.revokeObjectURL(url); }
}

/** A saved look as a file: settings only, never the person's own picture. */
export function exportLook(name, prefs) {
  const { wallpaper, ...rest } = prefs ?? {};
  const out = { savestate: "look", version: 1, name, prefs: { ...rest, ...(wallpaper && wallpaper !== "mine" ? { wallpaper } : {}) }, ownPicture: wallpaper === "mine" };
  return new Blob([JSON.stringify(out, null, 2)], { type: "application/json" });
}
/** Reads an exported look; resolve() later drops anything it doesn't know. */
export async function importLook(file) {
  if (file.size > 64 * 1024) throw new Error("That isn't a SaveState look file.");
  let d; try { d = JSON.parse(await file.text()); } catch { throw new Error("That isn't a SaveState look file."); }
  if (d?.savestate !== "look" || typeof d.prefs !== "object" || !d.prefs || Array.isArray(d.prefs)) throw new Error("That isn't a SaveState look file.");
  const prefs = {};
  for (const [k, v] of Object.entries(d.prefs)) if (/^[a-z0-9]{1,12}$/i.test(k) && (typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && v.length <= 24)) prefs[k] = v;
  return { name: String(d.name ?? "Imported look").slice(0, 40), prefs, ownPicture: !!d.ownPicture };
}
