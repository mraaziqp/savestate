// Checks the download centre's device detection (web-src/app/DownloadCentre.jsx).
//   npx tsx scripts/release/test-download-centre.mjs
import { detectPlatform } from "../../web-src/app/DownloadCentre.jsx";

const cases = [
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15", 5, "ios"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", 5, "ios"], // iPad asks for the desktop site
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", 0, "mac"],
  ["Mozilla/5.0 (Linux; Android 14; SM-S711B) AppleWebKit/537.36 Chrome/131 Mobile", 5, "android"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131", 0, "windows"],
  ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131", 0, "linux"],
  ["Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36", 0, "linux"],
  ["curl/8.5", 0, ""],
];
let failed = 0;
for (const [ua, touch, want] of cases) {
  const got = detectPlatform(ua, touch);
  console.log(`${got === want ? "PASS" : "FAIL"}  ${want || "(unknown)"} ← ${ua.slice(0, 60)}${touch ? " (touch)" : ""}${got === want ? "" : ` got ${got}`}`);
  if (got !== want) failed++;
}
console.log(failed ? `${failed} failed` : "all checks passed");
process.exit(failed ? 1 : 0);
