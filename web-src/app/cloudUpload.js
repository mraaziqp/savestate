// My Cloud uploads, kept outside any page so they carry on while the person
// moves around the app, and only stop when they press Cancel.
//
//   - Pieces of 8 MB with a SHA-256 each (server/phone-backup.ts); a lost
//     connection, a sleeping phone or a restarting server is waited out for as
//     long as it takes, and only the pieces still missing are sent.
//   - A phone's browser stops a page that is closed or in the background;
//     nothing a web page does can change that on an iPhone. So up to KEEP
//     bytes of waiting files are also kept in the browser's own storage and
//     carry on by themselves when SaveState is opened again. That is capped
//     and given up at the first "no room", because the phone being backed up
//     is often the one that is full. For the rest, the names are remembered
//     and the person is asked to choose them again; the pieces that already
//     arrived are not sent twice.
//   - Everything remembered belongs to one account or profile and is never
//     sent for another.
import { token, store } from "./lib.jsx";
import { sha256 } from "./sha256.js";

const CHUNK = 8 * 1024 * 1024;
const KEEP = 300 * 1024 * 1024;
const FILES_AT_ONCE = 2;
const PIECES_AT_ONCE = 3;
const STALL = 90_000;
const LEFT = "nx_cloud_left";

const EMPTY = { running: false, finished: false, jobs: [], bytes: 0, sent: 0, speed: 0, eta: null, note: "", error: "", left: null };
let state = EMPTY;
const subs = new Set();
let shownAt = 0, shownTimer = 0;
function show(now) {
  const go = () => { shownTimer = 0; shownAt = Date.now(); measure(); subs.forEach((f) => f(state)); };
  if (now || Date.now() - shownAt > 250) { clearTimeout(shownTimer); go(); }
  else if (!shownTimer) shownTimer = setTimeout(go, 250);
}
export const uploads = {
  get: () => state,
  subscribe: (f) => { subs.add(f); return () => subs.delete(f); },
};

/** The signed-in account (and profile), so nothing is sent for someone else. */
export function whoAmI() {
  try {
    const p = JSON.parse(atob(token().split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    const id = p.userId ?? p.id ?? p.sub ?? p.username;
    return id ? `${id}|${p.profileId ?? ""}` : "";
  } catch { return ""; }
}

// ── Live figures ──
let samples = [];
function measure() {
  if (!state.jobs.length) return;
  let sent = 0, bytes = 0;
  for (const j of state.jobs) {
    if (j.state === "failed") continue;
    bytes += j.size;
    let live = 0; for (const n of j.live.values()) live += n;
    sent += j.state === "saved" || j.state === "already" ? j.size : Math.min(j.size, j.got + live);
  }
  const now = Date.now();
  // Speed is what really travelled: files skipped as already saved don't count.
  samples.push({ t: now, n: moved });
  while (samples.length > 2 && now - samples[0].t > 15_000) samples.shift();
  const span = (now - samples[0].t) / 1000;
  const speed = span >= 2 ? Math.max(0, (moved - samples[0].n) / span) : state.speed;
  state = { ...state, jobs: [...state.jobs], sent, bytes, speed: state.running ? speed : 0, eta: state.running && speed > 1000 ? (bytes - sent) / speed : null };
}
let moved = 0;

// ── Files kept in the browser, to carry on after a close ──
let dbp = null;
const db = () => (dbp ??= new Promise((ok, no) => {
  const r = indexedDB.open("nx-cloud-uploads", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("files", { keyPath: "id" });
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); r.onblocked = () => no(new Error("blocked"));
}).catch((e) => { dbp = null; throw e; }));
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction("files", mode); const r = fn(t.objectStore("files"));
    t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => no(t.error ?? new Error("storage"));
  });
};
const drop = (j) => { if (j.kept) { j.kept = false; tx("readwrite", (s) => s.delete(j.id)).catch(() => {}); } };
let keeping = false;
async function keepFiles() {
  if (keeping) return;
  keeping = true;
  const signal = ctrl?.signal;
  try {
    let used = state.jobs.reduce((n, j) => n + (j.kept ? j.size : 0), 0);
    for (const j of state.jobs) {
      if (!state.running || signal?.aborted) break;
      if (j.kept || !waiting(j) || used + j.size > KEEP) continue;
      await tx("readwrite", (s) => s.put({ id: j.id, who: j.who, folder: j.folder, name: j.name, lastModified: j.lastModified, file: j.file }));
      j.kept = true; used += j.size;
      if (!waiting(j) || signal?.aborted) drop(j);
    }
  } catch { /* no room or private mode: the names are still remembered */ } finally { keeping = false; }
  remember();
}
const waiting = (j) => j.state === "waiting" || j.state === "sending" || j.state === "checking";
function remember() {
  const rest = state.jobs.filter(waiting);
  if (!rest.length) return store.del(LEFT);
  const loose = rest.filter((j) => !j.kept);
  store.set(LEFT, JSON.stringify({ who: rest[0].who, folder: rest[0].folder, count: loose.length, names: loose.slice(0, 5).map((j) => j.name) }));
}

// ── Requests ──
const stopped = () => Object.assign(new Error("Cancelled"), { cancelled: true });
function request(method, url, body, headers, signal, onBytes) {
  return new Promise((ok, no) => {
    if (signal.aborted) return no(stopped());
    const x = new XMLHttpRequest();
    x.open(method, url);
    x.setRequestHeader("Authorization", `Bearer ${token()}`);
    for (const [k, v] of Object.entries(headers ?? {})) x.setRequestHeader(k, v);
    let timer, done = false;
    const end = (fn, v) => { if (done) return; done = true; clearTimeout(timer); signal.removeEventListener("abort", quit); fn(v); };
    const quit = () => { end(no, stopped()); x.abort(); };
    // A phone that slept leaves requests that never answer.
    const alive = () => { clearTimeout(timer); timer = setTimeout(() => { end(ok, { status: 0, data: null }); x.abort(); }, STALL); };
    x.upload.onprogress = (e) => { alive(); onBytes?.(e.loaded); };
    x.onload = () => { let d = null; try { d = JSON.parse(x.responseText); } catch { /* not json */ } end(ok, { status: x.status, data: d }); };
    x.onerror = x.ontimeout = () => end(ok, { status: 0, data: null });
    signal.addEventListener("abort", quit);
    alive();
    x.send(body);
  });
}
const post = (url, body, signal) => request("POST", url, JSON.stringify(body), { "Content-Type": "application/json" }, signal);

/** Waits, but starts again at once when the connection or the page comes back. */
function rest(ms, signal) {
  return new Promise((ok, no) => {
    const clean = () => { clearTimeout(t); window.removeEventListener("online", go); document.removeEventListener("visibilitychange", vis); signal.removeEventListener("abort", quit); };
    const go = () => { clean(); ok(); };
    const vis = () => { if (!document.hidden) go(); };
    const quit = () => { clean(); no(stopped()); };
    const t = setTimeout(go, ms);
    window.addEventListener("online", go); document.addEventListener("visibilitychange", vis); signal.addEventListener("abort", quit);
    if (signal.aborted) quit();
  });
}
const away = (s) => s === 0 || s === 408 || s === 429 || s === 502 || s === 503 || s === 504 || (s >= 520 && s <= 530);
let troubles = 0;
function setNote(note) { if (state.note !== note) { state = { ...state, note }; show(true); } }
/** Tries for as long as it takes while the server can't be reached; gives up only on a real refusal. */
async function steady(run, signal) {
  let bad = 0;
  for (let n = 0; ; n++) {
    const r = await run();
    if (r.status >= 200 && r.status < 300) { if (n) { troubles = Math.max(0, troubles - 1); } if (!troubles) setNote(""); return r.data; }
    if (n === 0) troubles++;
    if (away(r.status)) setNote(navigator.onLine === false ? "No connection. It carries on by itself when you're back online." : "Can't reach SaveState right now. Still trying…");
    else if ((r.status === 500 || r.data?.retry) && ++bad < 6) { /* tried again below */ }
    else { troubles = Math.max(0, troubles - 1); if (!troubles) setNote(""); throw Object.assign(new Error(r.data?.error ?? r.data?.message ?? `That didn't work (code ${r.status}).`), { status: r.status, data: r.data }); }
    try { await rest(Math.min(20_000, 1500 * 2 ** Math.min(n, 5)), signal); } catch (e) { troubles = 0; throw e; }
  }
}

// ── One file ──
const LOST = "Your phone no longer has a copy of this ready. Choose it again.";
const read = (blob) => blob.arrayBuffer().catch(() => { throw Object.assign(new Error(LOST), { lost: true }); });
let pieces = 0; const pieceQueue = [];
const takePiece = () => new Promise((ok) => { if (pieces < PIECES_AT_ONCE) { pieces++; ok(); } else pieceQueue.push(ok); });
const givePiece = () => { const n = pieceQueue.shift(); if (n) n(); else pieces--; };

async function sendFile(j, signal) {
  j.state = "sending"; j.why = ""; show(true);
  const first = await sha256(await read(j.file.slice(0, Math.min(CHUNK, j.size))));
  const startBody = { name: j.name, size: j.size, lastModified: j.lastModified, firstHash: first, ...(j.folder != null ? { folder: j.folder } : {}) };
  const begin = () => steady(() => post("/api/phone/mine/start", startBody, signal), signal);
  for (let round = 0; ; round++) {
    let up = await begin();
    j.uploadId = up.uploadId;
    if (up.already) { j.state = round ? "saved" : "already"; j.path = up.path; return; }
    const sizeOf = (i) => Math.min(up.chunkSize, j.size - i * up.chunkSize);
    const have = new Set(up.received ?? []);
    j.got = [...have].reduce((n, i) => n + sizeOf(i), 0); j.live.clear(); show();
    const todo = Array.from({ length: up.totalChunks }, (_, i) => i).filter((i) => !have.has(i));
    const lane = new AbortController();
    const quit = () => lane.abort(); signal.addEventListener("abort", quit); if (signal.aborted) quit();
    try {
      await Promise.all(Array.from({ length: Math.min(PIECES_AT_ONCE, todo.length) }, async () => {
        while (todo.length) {
          await takePiece();
          try {
            if (lane.signal.aborted) throw stopped();
            const i = todo.shift();
            if (i == null) return;
            const buf = await read(j.file.slice(i * up.chunkSize, i * up.chunkSize + sizeOf(i)));
            const h = await sha256(buf);
            await steady(() => {
              j.live.set(i, 0);
              return request("PUT", `/api/phone/mine/${up.uploadId}/chunk?index=${i}`, buf, { "Content-Type": "application/octet-stream", "X-Chunk-Sha256": h }, lane.signal,
                (n) => { moved += Math.max(0, n - (j.live.get(i) ?? 0)); j.live.set(i, n); show(); });
            }, lane.signal);
            j.live.delete(i); j.got += buf.byteLength; show();
          } catch (e) { lane.abort(); throw e; } finally { givePiece(); }
        }
      })).catch((e) => { throw signal.aborted ? stopped() : e; });
      // The server puts it together, reads it back and checks it. A big video
      // can take longer than the connection allows, so an answer that got lost
      // is asked about ("is it saved?") rather than starting the work twice.
      j.state = "checking"; show(true);
      const r = await post(`/api/phone/mine/${up.uploadId}/finish`, {}, signal);
      if (r.status >= 200 && r.status < 300 && r.data?.verified) { j.state = "saved"; j.path = r.data.path; return; }
      if (away(r.status)) {
        const until = Date.now() + 15_000 + (j.size / (10 * 1024 * 1024)) * 1000;
        while (Date.now() < until) {
          await rest(5000, signal);
          up = await begin();
          if (up.already) { j.state = "saved"; j.path = up.path; return; }
        }
      } else if (round >= 4 || !(r.status === 404 || r.status === 409 || r.status === 500)) {
        throw Object.assign(new Error(r.data?.error ?? "SaveState couldn't confirm this one."), { status: r.status, data: r.data });
      } else await rest(2000, signal);
    } catch (e) {
      // The upload was cleared on the server: begin this file again.
      if (!(e.status === 404 && round < 4)) throw e;
    } finally { signal.removeEventListener("abort", quit); j.live.clear(); }
    j.state = "sending"; show(true);
  }
}

// ── The queue ──
let ctrl = null, lock = null, release = null;
async function screenOn() { try { if (!document.hidden && state.running) lock = await navigator.wakeLock?.request("screen"); } catch { /* not offered */ } }
const leaving = (e) => { e.preventDefault(); e.returnValue = ""; };
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (!document.hidden && state.running) void screenOn(); });

async function run() {
  ctrl = new AbortController();
  const signal = ctrl.signal;
  samples = []; troubles = 0;
  state = { ...state, running: true, finished: false, note: "", error: "", left: null }; show(true);
  window.addEventListener("beforeunload", leaving);
  // Another tab opening doesn't pick up the same files while this one is sending.
  navigator.locks?.request("nx-cloud-upload", { ifAvailable: true }, (l) => l && new Promise((ok) => { release = ok; })).catch(() => {});
  void screenOn(); remember(); void keepFiles();
  const tick = setInterval(() => show(), 1000);
  const worker = async () => {
    for (;;) {
      const j = state.jobs.find((x) => x.state === "waiting");
      if (!j || signal.aborted) return;
      if (whoAmI() !== j.who) { state = { ...state, error: "You signed in as someone else, so this upload stopped." }; ctrl.abort(); return; }
      try { await sendFile(j, signal); drop(j); } catch (e) {
        if (e.cancelled || signal.aborted) { if (waiting(j)) j.state = "waiting"; return; }
        if (e.status === 401) { j.state = "waiting"; state = { ...state, error: "Please sign in again. Your upload carries on after that." }; ctrl.abort(); return; }
        j.state = "failed"; j.why = e.message || "Upload failed"; drop(j);
      }
      remember(); show(true);
    }
  };
  // Files added while the last ones finish are picked up too.
  do await Promise.all(Array.from({ length: FILES_AT_ONCE }, worker)); while (!signal.aborted && state.jobs.some((j) => j.state === "waiting"));
  clearInterval(tick); window.removeEventListener("beforeunload", leaving);
  release?.(); release = null;
  try { await lock?.release(); } catch { /* gone already */ } lock = null;
  state = { ...state, running: false, finished: !signal.aborted, note: "" };
  remember(); show(true);
}

let seq = 0;
export function addUploads(list, folder = null) {
  const who = whoAmI();
  const jobs = Array.from(list).map((x) => {
    const f = x.file ?? x;
    return { id: x.id ?? `${Date.now()}-${seq++}-${Math.random().toString(36).slice(2, 7)}`, who, file: f, name: x.name ?? f.name, size: f.size, lastModified: x.lastModified ?? f.lastModified,
      folder: x.file ? x.folder : folder, kept: !!x.file, state: "waiting", why: "", got: 0, live: new Map() };
  });
  if (!jobs.length) return;
  const same = (a, b) => a.name === b.name && a.size === b.size && a.lastModified === b.lastModified && a.folder === b.folder;
  if (state.running) {
    state = { ...state, jobs: [...state.jobs, ...jobs.filter((n) => !state.jobs.some((o) => waiting(o) && same(o, n)))] };
    show(true); remember(); void keepFiles();
  } else { moved = 0; state = { ...EMPTY, jobs }; void run(); }
}
export function retryFailed() {
  for (const j of state.jobs) if (j.state === "failed") { j.state = "waiting"; j.why = ""; }
  if (!state.running) void run(); else show(true);
}
/** The person pressed Cancel: nothing more is sent and nothing is remembered. What is saved stays saved. */
export function cancelUploads() {
  const saved = state.jobs.filter((j) => !waiting(j));
  ctrl?.abort();
  // Pieces already sent for unfinished files are cleared on the server too.
  for (const j of state.jobs) if (waiting(j) && j.uploadId) fetch(`/api/phone/mine/${j.uploadId}/cancel`, { method: "POST", keepalive: true, headers: { Authorization: `Bearer ${token()}` } }).catch(() => {});
  for (const j of state.jobs) drop(j);
  tx("readwrite", (s) => s.clear()).catch(() => {});
  state = { ...state, jobs: saved, left: null }; store.del(LEFT); show(true);
}
export function clearUploads() { if (!state.running) { state = EMPTY; store.del(LEFT); show(true); } }

/** Opening SaveState: carry on with what was still waiting. */
let resumed = false;
export async function resumeUploads() {
  const who = whoAmI();
  if (resumed || !who) return;
  resumed = true;
  const free = navigator.locks ? await navigator.locks.request("nx-cloud-upload", { ifAvailable: true }, async (l) => !!l).catch(() => true) : true;
  if (!free || state.running) return;
  let left = null; try { left = JSON.parse(store.get(LEFT, "null")); } catch { /* damaged */ }
  let rows = [];
  if (typeof indexedDB !== "undefined") rows = (await tx("readonly", (s) => s.getAll()).catch(() => [])) ?? [];
  if (state.running) return;
  const mine = rows.filter((r) => r.who === who && r.file);
  if (mine.length) addUploads(mine);
  if (left?.who === who && left.count > 0) { state = { ...state, left }; show(true); }
}
