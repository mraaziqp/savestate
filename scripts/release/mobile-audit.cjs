// Mobile audit: opens the live site in headless Chrome as a given account at
// phone and tablet widths, visits each screen, and reports per screen:
// horizontal overflow (page wider than the screen), console errors, and
// whether the screen drew anything. Screenshots go to the given folder.
//
//   node scripts/release/mobile-audit.cjs <userId> <outDir> [site]
//
// Signs in by minting a short-lived token for that account with the server's
// JWT secret (.env); the token is never printed or saved.
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const root = path.resolve(__dirname, "..", "..");
const jwt = require(path.join(root, "node_modules", "jsonwebtoken"));
const env = Object.fromEntries(fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const [userId, outDir, site = "https://savestate.co.za"] = process.argv.slice(2);
if (!userId || !outDir) { console.log("usage: node scripts/release/mobile-audit.cjs <userId> <outDir> [site]"); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const token = jwt.sign({ userId, username: "audit" }, env.JWT_SECRET, { expiresIn: "30m" });
const WIDTHS = [320, 360, 375, 390, 412, 430, 768];
const TABS = (process.env.TABS || "media,music,codex,library,downloader,phonebackup,photos,profile").split(",");
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), "maudit-"));
  const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", ["--headless=new", "--remote-debugging-port=9334", `--user-data-dir=${prof}`, "about:blank"], { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 40 && !ws; i++) {
    await wait(500);
    const list = await fetch("http://127.0.0.1:9334/json").then((r) => r.json()).catch(() => null);
    const page = list?.find((t) => t.type === "page");
    if (page) ws = new WebSocket(page.webSocketDebuggerUrl);
  }
  await new Promise((r) => ws.addEventListener("open", r));
  let id = 0; const pending = new Map(); let errors = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d.result ?? d.error); pending.delete(d.id); }
    if (d.method === "Runtime.exceptionThrown") errors.push(d.params.exceptionDetails?.exception?.description?.split("\n")[0] ?? d.params.exceptionDetails?.text);
    if (d.method === "Runtime.consoleAPICalled" && d.params.type === "error") errors.push(d.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 200));
  });
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.value;
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Network.setUserAgentOverride", { userAgent: IPHONE_UA });
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send("Page.navigate", { url: site });
  await wait(5000);
  await evalJs(`localStorage.setItem("nexus_token", ${JSON.stringify(token)}); localStorage.setItem("nexus_onboarded","1"); true`);
  const rows = [];
  for (const w of WIDTHS) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: w >= 768 ? 1024 : 844, deviceScaleFactor: 1, mobile: w < 768 });
    await send("Page.navigate", { url: site });
    await wait(9000);
    for (const tab of TABS) {
      errors = [];
      await evalJs(`window.dispatchEvent(new CustomEvent("nexus:navigate-tab", { detail: { tab: ${JSON.stringify(tab)} } })); true`);
      await wait(Number(process.env.WAIT || 7000));
      const r = await evalJs(`(() => {
        const W = window.innerWidth, doc = document.documentElement;
        const wide = [...document.querySelectorAll("body *")].filter((e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.right > W + 2 && getComputedStyle(e).position !== "fixed"; });
        return { scroll: doc.scrollWidth, W, wide: wide.slice(0, 3).map((e) => (e.className && typeof e.className === "string" ? e.tagName + "." + e.className.split(" ")[0] : e.tagName) + "@" + Math.round(e.getBoundingClientRect().right)),
          text: document.body.innerText.length, heading: (document.querySelector("h1,h2,h3")?.innerText ?? "").slice(0, 40) };
      })()`);
      const shot = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(outDir, `${w}-${tab}.png`), Buffer.from(shot.data, "base64"));
      const overflow = r.scroll > r.W + 2;
      rows.push({ width: w, tab, overflow, wide: r.wide, errors: [...new Set(errors)].slice(0, 3), drew: r.text > 200 });
      console.log(`${String(w).padStart(4)} ${tab.padEnd(12)} ${overflow ? `OVERFLOW ${r.scroll}>${r.W} ${r.wide.join(" ")}` : "fits"}${errors.length ? ` | errors: ${[...new Set(errors)].slice(0, 2).join(" / ")}` : ""}${r.text > 200 ? "" : " | (little or nothing drawn)"}`);
    }
  }
  fs.writeFileSync(path.join(outDir, "audit.json"), JSON.stringify(rows, null, 2));
  ws.close(); chrome.kill();
  setTimeout(() => { try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} process.exit(rows.some((r) => r.overflow || r.errors.length) ? 1 : 0); }, 1500);
})();
