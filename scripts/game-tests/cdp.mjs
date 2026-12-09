// Headless Chrome over the DevTools protocol, for the test host (localhost:3111).
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn } from "node:child_process";
export const B = "http://localhost:3111";
export const L = process.env.GAME_TEST_DIR ?? path.resolve("..");
export const out = L + "/shots"; fs.mkdirSync(out, { recursive: true });
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export const login = async (u) => (await (await fetch(B + "/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: u, password: process.env.GAME_TEST_PASSWORD }) })).json()).token;

export async function browser({ port = 9345, ua, touch = false } = {}) {
  const ch = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--autoplay-policy=no-user-gesture-required", "--host-resolver-rules=MAP savestate.co.za 127.0.0.1:9", `--remote-debugging-port=${port}`, `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), "gx-"))}`, "about:blank"], { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 40 && !ws; i++) { await wait(500); const l = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => null); const p = l?.find((t) => t.type === "page"); if (p) ws = new WebSocket(p.webSocketDebuggerUrl); }
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pend = new Map(); const log = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d.result ?? d.error); pend.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") log.push("EXC " + String(d.params.exceptionDetails?.exception?.description ?? d.params.exceptionDetails?.text).slice(0, 300));
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") log.push("ERR " + d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 200));
    if (d.method === "Network.responseReceived" && d.params.response.status >= 400) log.push(d.params.response.status + " " + d.params.response.url.replace(B, "").slice(0, 100));
    if (d.method === "Page.javascriptDialogOpening") send("Page.handleJavaScriptDialog", { accept: true });
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  await send("Page.enable"); await send("Runtime.enable"); await send("Network.enable");
  if (ua) await send("Emulation.setUserAgentOverride", { userAgent: ua });
  if (touch) { await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }); } else {
  // A desktop without a touch screen (headless Chrome reports 2 touch points otherwise).
  await send("Emulation.setTouchEmulationEnabled", { enabled: false, maxTouchPoints: 0 }).catch(() => null);
  await send("Emulation.setEmitTouchEventsForMouse", { enabled: false }).catch(() => null);
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "try{Object.defineProperty(Navigator.prototype,'maxTouchPoints',{get:()=>0})}catch(e){}" });
  }
  const ev = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (n) => { const s = await send("Page.captureScreenshot", { format: "jpeg", quality: 55 }); fs.writeFileSync(out + "/" + n + ".jpg", Buffer.from(s.data, "base64")); return s.data.length; };
  const png = async () => (await send("Page.captureScreenshot", { format: "png" })).data;
  const size = (w, h, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile });
  const signIn = async (tok, tab) => {
    await send("Page.navigate", { url: B + "/" }); await wait(2500);
    await ev(`localStorage.clear();localStorage.setItem("nexus_token",${JSON.stringify(tok)});localStorage.setItem("nexus_setup_role","host");localStorage.setItem("nexus_initialized","true");localStorage.setItem("nexus_remote_onboarding_v1","1");localStorage.setItem("nx_browser_keyhint","9");location.href="/?tab=${tab}"`);
    await wait(8000);
  };
  // Press the first visible button/link whose text starts with `x`.
  const press = async (x, { exact = false } = {}) => ev(`(()=>{const want=${JSON.stringify(x)};const b=[...document.querySelectorAll("button,a,[role=button]")].filter(b=>{const r=b.getBoundingClientRect();return r.width>0&&r.height>0}).find(b=>{const s=(b.innerText||b.getAttribute("aria-label")||"").trim();return ${exact} ? s===want : s.startsWith(want)});if(!b)return false;b.scrollIntoView({block:"center"});b.click();return true})()`);
  const text = async () => String(await ev("document.body.innerText")).split("\n").filter(Boolean).join(" | ");
  const buttons = async () => ev("[...document.querySelectorAll('button,a,[role=button]')].filter(b=>b.getBoundingClientRect().width>0).map(b=>(b.innerText||b.getAttribute('aria-label')||'').trim().replace(/\\s+/g,' ').slice(0,40)).filter(Boolean)");
  const key = async (k, code, keyCode, hold = 120) => {
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    await wait(hold);
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  };
  const close = () => { try { ws.close(); } catch {} ch.kill(); };
  return { send, ev, shot, png, size, signIn, press, text, buttons, key, log, close };
}
