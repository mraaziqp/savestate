// Tests reconnectDrives() (server/library-health.ts) on Windows without touching
// real drives: it adds a remembered-but-disconnected Y: pointing at the given
// share (what a mapped drive looks like after a restart that didn't restore
// it), checks SaveState reconnects it, then removes Y: again.
//   (run from PowerShell or cmd: under Git Bash, `net use` sees a different session)
//   npx tsx scripts/test-drive-reconnect.mjs \\192.168.31.201\Multimedia
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createLibraryHealth } from "../server/library-health.ts";

const share = process.argv[2];
if (process.platform !== "win32" || !share) { console.log("usage (Windows): npx tsx scripts/test-drive-reconnect.mjs \\\\server\\share"); process.exit(2); }
const LETTER = "Y:";
const run = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return String(e.stdout ?? "") + String(e.stderr ?? ""); } };
if (existsSync(`${LETTER}\\`) || /\bY:\s/.test(run("net", ["use"]))) { console.log("Y: is in use on this PC; not touching it"); process.exit(2); }

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };
const reg = (args) => run("reg", args);
try {
  // A remembered network drive, as Windows stores it.
  reg(["add", "HKCU\\Network\\Y", "/v", "RemotePath", "/t", "REG_SZ", "/d", share, "/f"]);
  reg(["add", "HKCU\\Network\\Y", "/v", "ConnectionType", "/t", "REG_DWORD", "/d", "1", "/f"]);
  reg(["add", "HKCU\\Network\\Y", "/v", "ProviderName", "/t", "REG_SZ", "/d", "Microsoft Windows Network", "/f"]);
  reg(["add", "HKCU\\Network\\Y", "/v", "ProviderType", "/t", "REG_DWORD", "/d", "131072", "/f"]);
  reg(["add", "HKCU\\Network\\Y", "/v", "UserName", "/t", "REG_SZ", "/d", "", "/f"]);
  const before = run("net", ["use"]);
  check(/Y:\s/.test(before) && !existsSync(`${LETTER}\\`), "Y: is remembered but not connected");

  const lh = createLibraryHealth({
    persistDir: process.env.TEMP, loadArr: async () => null, loadQbt: async () => null, qbtLogin: async () => null,
    log: (l, m) => console.log(`  [${l}] ${m}`),
  });
  const fixed = await lh.reconnectDrives();
  check(fixed.some((f) => f.startsWith("Y:")), `reconnectDrives reported ${JSON.stringify(fixed)}`);
  check(existsSync(`${LETTER}\\`), "Y: can be read now");
  check(!fixed.some((f) => /^[A-X]:/.test(f) && !/^N:/.test(f)), "no other drive was touched");
  const again = await lh.reconnectDrives();
  check(!again.some((f) => f.startsWith("Y:")), "a second pass leaves a working drive alone");
} finally {
  run("net", ["use", LETTER, "/delete", "/y"]);
  reg(["delete", "HKCU\\Network\\Y", "/f"]);
  check(!/\bY:\s/.test(run("net", ["use"])), "Y: removed again");
}
console.log(failed ? `${failed} check(s) failed` : "all checks passed");
process.exit(failed ? 1 : 0);
