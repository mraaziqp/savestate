// Runs the Fix My Library report (server/library-health.ts) against this PC's
// Sonarr, Radarr and qBittorrent, read-only, and checks its shape.
//   npx tsx scripts/test-library-health.mjs          report + checks
//   npx tsx scripts/test-library-health.mjs --json   the raw report
import { readFileSync } from "node:fs";
import path from "node:path";
import { createLibraryHealth, parseNetUse } from "../server/library-health.ts";

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) failed++; };

// parseNetUse: the three shapes Windows prints.
const sample = [
  "Status       Local     Remote                    Network",
  "-------------------------------------------------------------------------------",
  "Unavailable  N:        \\\\192.168.31.201\\Multimedia Microsoft Windows Network",
  "OK           Z:        \\\\nas\\share                Microsoft Windows Network",
  "             Y:        \\\\nas\\other                Microsoft Windows Network",
].join("\r\n");
const parsed = parseNetUse(sample);
check(parsed.length === 3, "net use: three drives read");
check(parsed[0].letter === "N:" && parsed[0].status === "Unavailable" && parsed[0].share === "\\\\192.168.31.201\\Multimedia", "net use: unavailable drive with its share");
check(parsed[1].status === "OK" && parsed[2].status === "", "net use: OK and blank status");

const arrCfg = (dir) => { try { const x = readFileSync(`C:/ProgramData/${dir}/config.xml`, "utf8"); return { url: `http://127.0.0.1:${/<Port>(\d+)/.exec(x)[1]}`, key: /<ApiKey>([^<]+)/.exec(x)[1] }; } catch { return null; } };
const S = arrCfg("Sonarr"), R = arrCfg("Radarr");
const lh = createLibraryHealth({
  persistDir: path.join(process.env.APPDATA ?? "", "NexusEmuHost"),
  loadArr: async () => ({ sonarrUrl: S?.url, sonarrApiKey: S?.key, radarrUrl: R?.url, radarrApiKey: R?.key }),
  loadQbt: async () => ({ host: "http://127.0.0.1:8100" }),
  qbtLogin: async () => "",
  log: (l, m) => console.log(`[${l}] ${m}`),
});
const t0 = Date.now();
const rep = await lh.report(true);
if (process.argv.includes("--json")) { console.log(JSON.stringify(rep, null, 2)); process.exit(0); }
console.log(`report built in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
check(rep.errors.length === 0, `no errors talking to the apps ${rep.errors.join("; ")}`);
check(rep.storage.length > 0, `${rep.storage.length} storage places checked`);
check(rep.series.every((s) => s.why && s.fix && s.missing > 0 && s.have + s.missing === s.total), "every incomplete series has a reason, a fix and consistent counts");
check(rep.series.every((s) => !/undefined|NaN/.test(s.why + s.fix)), "no undefined/NaN in the wording");
const again = await lh.report();
check(again === rep || again.at === rep.at, "a second report within a minute is the cached one");
console.log("\nSummary:", JSON.stringify(rep.summary));
for (const p of rep.storage) console.log(`  ${p.reachable ? `${p.freeGb} GB free` : "NOT REACHABLE"}  ${p.role}: ${p.path}${p.problem ? `  (${p.problem})` : ""}`);
for (const s of rep.series) console.log(`  ${s.title}: ${s.have}/${s.total}  [${s.kind}] ${s.why}`);
console.log(`  films missing: ${rep.films.length}; finished but not imported: ${rep.notImported.length}; untracked: ${rep.untracked.length} entries, ${rep.summary.untrackedGb} GB`);
for (const o of rep.untracked.slice(0, 8)) console.log(`    ${o.sizeGb} GB  ${o.path}`);
console.log(failed ? `\n${failed} check(s) failed` : "\nall checks passed");
process.exit(failed ? 1 : 0);
