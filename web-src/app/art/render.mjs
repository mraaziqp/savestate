// Paints the theme backgrounds (paint.html) in headless Chrome and saves them
// as WebP in art/themes: <name>.webp (1920×1080) and <name>-sm.webp (960×540).
//   node web-src/app/art/render.mjs [name ...]
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn } from "node:child_process"; import { fileURLToPath, pathToFileURL } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url)), out = path.join(here, "themes");
fs.mkdirSync(out, { recursive: true });
const chrome = process.env.CHROME ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const port = 9361;
const ch = spawn(chrome, ["--headless=new", `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), "paint-"))}`, "about:blank"], { stdio: "ignore" });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 40 && !ws; i++) { await wait(400); const l = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null); const p = l?.find((t) => t.type === "page"); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); }
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pend = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (e) => { const r = await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "paint failed"); return r.result?.result?.value; };
await send("Page.navigate", { url: pathToFileURL(path.join(here, "paint.html")).href }); await wait(1500);
const names = process.argv.slice(2).length ? process.argv.slice(2) : await ev("names");
for (const n of names) {
  const t = Date.now();
  const [big, small] = await ev(`paint(${JSON.stringify(n)})`);
  for (const [f, d] of [[`${n}.webp`, big], [`${n}-sm.webp`, small]]) fs.writeFileSync(path.join(out, f), Buffer.from(d.split(",")[1], "base64"));
  console.log(n.padEnd(10), `${Math.round(fs.statSync(path.join(out, `${n}.webp`)).size / 1024)} KB`, `${Math.round(fs.statSync(path.join(out, `${n}-sm.webp`)).size / 1024)} KB`, `${Date.now() - t} ms`);
}
ws.close(); ch.kill();
