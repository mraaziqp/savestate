// The AI model server on this PC (Ollama, for the Agent Builder and Jarvis):
// held off for as long as any reason wants it off ("pause all", "a game"),
// and started again once the last reason lets go, but only when it was SaveState
// that stopped it. A loaded model takes 4-6 GB of an 8 GB graphics card even
// when Ollama's own list says nothing is loaded (its runner, llama-server,
// keeps the weights), so it is stopped, not just asked to let go. The Agent
// Builder's "model-server" hold (data/host-holds.json) keeps its launcher and
// Jarvis from starting it again meanwhile. Reasons are kept on disk, so a
// restart in the middle of a game or a pause still starts it again afterwards.
import path from "node:path";
import os from "node:os";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { execFile, spawn } from "node:child_process";

/** This process's environment without SaveState's own settings (.env keys, ports). */
export async function cleanEnv() {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const dotenv = await readFile(path.join(process.cwd(), ".env"), "utf8").catch(() => "");
  for (const line of dotenv.split(/\r?\n/)) { const k = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1]; if (k) delete env[k]; }
  for (const k of Object.keys(env)) if (/^(PORT|HOST|URLS|HTTPS?_PORTS|ASPNETCORE_.*|DOTNET_URLS|NODE_.*|NEXUS_.*|UV_THREADPOOL_SIZE)$/i.test(k)) delete env[k];
  return env;
}

export type ModelServer = ReturnType<typeof createModelServer>;

export function createModelServer(deps: {
  persistDir: string;
  ollamaUrl: string;
  /** The Agent Builder's folder (for its hold file); null when it is not on this PC. */
  agentBuilderDir: string | null;
  log: (level: string, msg: string) => void;
}) {
  const file = path.join(deps.persistDir, "model-server.json");
  let reasons = new Set<string>();
  let stoppedHere = false;
  const loaded = readFile(file, "utf8").then((t) => {
    const j = JSON.parse(t);
    reasons = new Set((j.reasons ?? []).map(String));
    stoppedHere = !!j.stopped;
  }).catch(() => {});
  const save = () => writeFile(file, JSON.stringify({ reasons: [...reasons], stopped: stoppedHere })).catch(() => {});

  const holdsFile = deps.agentBuilderDir ? path.join(deps.agentBuilderDir, "data", "host-holds.json") : null;
  async function setHold(on: boolean) {
    if (!holdsFile) return;
    const holds = await readFile(holdsFile, "utf8").then((t) => JSON.parse(t) as Record<string, unknown>).catch(() => ({} as Record<string, unknown>));
    if (on) holds["model-server"] = { since: new Date().toISOString(), by: `SaveState (${[...reasons].join(", ")})` };
    else delete holds["model-server"];
    await writeFile(holdsFile, JSON.stringify(holds)).catch(() => {});
  }

  const ollamaUp = () => fetch(`${deps.ollamaUrl}/api/tags`, { signal: AbortSignal.timeout(4000) }).then((r) => r.ok, () => false);
  const runnerAlive = () => new Promise<boolean>((resolve) => {
    if (process.platform !== "win32") return resolve(false);
    execFile("tasklist", ["/NH", "/FO", "CSV"], { windowsHide: true, timeout: 15_000 },
      (_e, out) => resolve(/^"(ollama|llama-server|ollama app)\.exe"/im.test(String(out ?? ""))));
  });
  const killAll = () => new Promise<void>((done) => {
    if (process.platform !== "win32") return done();
    // Every Ollama process (the server, its tray app) and the model runner.
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-Process | Where-Object { $_.Name -match '^(ollama|llama-server)' } | Stop-Process -Force -ErrorAction SilentlyContinue"],
      { windowsHide: true, timeout: 20_000 }, () => done());
  });

  /** Stops it when it is running; true when something was stopped. */
  async function stopNow(): Promise<boolean> {
    const up = await ollamaUp();
    if (!up && !(await runnerAlive())) return false;
    if (up) {
      // Let go of the models first (a clean unload), then stop the server.
      const names = await fetch(`${deps.ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(5000) })
        .then((r) => r.json()).then((j: any) => (j.models ?? []).map((m: any) => String(m.name))).catch(() => [] as string[]);
      for (const name of names) {
        await fetch(`${deps.ollamaUrl}/api/generate`, { method: "POST", body: JSON.stringify({ model: name, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
      }
    }
    await killAll();
    return true;
  }

  // "stoppedHere" stays set until the server is really back: a game that
  // starts again while it is coming back (several in a row) must not make
  // SaveState forget that it owes the restart (it did, 2026-11-15).
  const backUp = async () => { stoppedHere = false; await save(); deps.log("INFO", "AI model server is back"); };
  async function startNow() {
    // The Agent Builder's launcher brings it back once the hold is gone; when
    // nothing does within 40 s, it is started here, set up as its Host Manager does.
    for (let i = 0; i < 8; i++) { if (await ollamaUp()) return backUp(); await new Promise((r) => setTimeout(r, 5000)); }
    if (reasons.size) return; // held again meanwhile: started when that lets go
    const exe = [path.join(process.env.LOCALAPPDATA ?? "", "Programs", "Ollama", "ollama.exe"), "C:\\Program Files\\Ollama\\ollama.exe"].find((p) => existsSync(p));
    if (!exe) return;
    const env = { ...(await cleanEnv()), OLLAMA_CONTEXT_LENGTH: process.env.OLLAMA_NUM_CTX || "16384", OLLAMA_FLASH_ATTENTION: "1", OLLAMA_KV_CACHE_TYPE: "q8_0", OLLAMA_MAX_LOADED_MODELS: "1" };
    if (process.platform === "win32") {
      // With a hidden console, not detached: detached gives it no console at all, and then every helper Ollama
      // starts (a GPU probe, llama-server for each model load) opened its own visible window over whatever was on
      // screen, right after a game (2026-12-10). Start-Process -WindowStyle Hidden gives it a hidden console its
      // helpers share; PowerShell exits at once and the server is not tied to this process. As the Agent Builder
      // starts it (spawnHidden in its src/utils/Ollama.ts).
      const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
      spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command",
        `Start-Process -FilePath ${quote(exe)} -ArgumentList 'serve' -WindowStyle Hidden -WorkingDirectory ${quote(path.dirname(exe))}`],
        { stdio: "ignore", windowsHide: true, env }).unref();
    } else {
      spawn(exe, ["serve"], { cwd: path.dirname(exe), detached: true, stdio: "ignore", env }).unref();
    }
    for (let i = 0; i < 12; i++) { await new Promise((r) => setTimeout(r, 5000)); if (await ollamaUp()) return backUp(); }
    deps.log("WARN", "AI model server did not come back; it is started again next time a game ends");
  }

  let busy: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>) => { const p = busy.then(fn, fn); busy = p.catch(() => {}); return p; };

  /**
   * Holds the model server off for `reason` (on) or lets go (off). Resolves
   * true when holding stopped it just now (on), or when letting go started
   * it again (off).
   */
  function hold(reason: string, on: boolean): Promise<boolean> {
    return serial(async () => {
      await loaded;
      if (on) {
        const fresh = !reasons.has(reason);
        reasons.add(reason);
        if (fresh) await setHold(true);
        const stopped = await stopNow();
        if (stopped) { stoppedHere = true; deps.log("INFO", `AI model server stopped (${[...reasons].join(", ")}); it starts again afterwards`); }
        await save();
        return stopped;
      }
      if (!reasons.delete(reason)) return false;
      let started = false;
      if (!reasons.size) {
        await setHold(false);
        if (stoppedHere) { started = true; void startNow().catch(() => {}); deps.log("INFO", "AI model server starting again"); }
      } else await setHold(true);
      await save();
      return started;
    });
  }

  // A restart still owed from before this server started (killed mid-game).
  setTimeout(() => { void loaded.then(() => { if (!reasons.size && stoppedHere) void startNow().catch(() => {}); }); }, 60_000).unref?.();

  // Something may start it while held (a tray app, a manual start).
  setInterval(() => {
    if (!reasons.size) return;
    void serial(async () => { if (reasons.size && (await ollamaUp()) && (await stopNow())) { stoppedHere = true; await save(); } });
  }, 20_000).unref?.();

  // Memory guard. The Agent Builder keeps its model loaded for 30 minutes after
  // each use, and a 14b split between the graphics card and RAM holds about
  // 12 GB of RAM in its runner. With that idle, Windows paged SaveState out to
  // the E: disk and the server froze for minutes (2026-12-04). So: a model
  // nobody has used for 5 minutes (1 minute when free RAM is under 3 GB) is
  // unloaded. Ollama finishes any answer still being written before it lets go,
  // and loads it again on the next request. A runner left behind with nothing
  // loaded (it keeps the weights: see the top of this file) is stopped once it
  // has done no work for a minute, which a runner still loading a model would.
  let lastStamp = "";
  let lastChange = Date.now();
  let emptySince = 0;
  let runnerCpu = -1;
  const runnerStats = () => new Promise<{ id: number; cpu: number; mb: number } | null>((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-Process llama-server -ErrorAction SilentlyContinue | ForEach-Object { '{0} {1} {2}' -f $_.Id, [int]$_.TotalProcessorTime.TotalSeconds, [int]($_.PrivateMemorySize64/1MB) }"],
      { windowsHide: true, timeout: 20_000 }, (_e, out) => {
        const rows = String(out ?? "").trim().split(/\r?\n/).filter(Boolean).map((l) => l.trim().split(/\s+/).map(Number));
        if (rows.length !== 1 || rows[0].length !== 3 || rows[0].some((n) => !Number.isFinite(n))) return resolve(null);
        resolve({ id: rows[0][0], cpu: rows[0][1], mb: rows[0][2] });
      });
  });
  const guard = setInterval(() => {
    if (process.platform !== "win32" || reasons.size) return;
    void serial(async () => {
      const ps: any = await fetch(`${deps.ollamaUrl}/api/ps`, { signal: AbortSignal.timeout(5000) }).then((r) => r.json(), () => null);
      if (!ps) { emptySince = 0; runnerCpu = -1; return; }
      const models: any[] = ps.models ?? [];
      const stamp = models.map((m) => `${m.name}@${m.expires_at}`).join("|");
      if (stamp !== lastStamp) { lastStamp = stamp; lastChange = Date.now(); }
      const idleMin = (Date.now() - lastChange) / 60_000;
      const freeGb = os.freemem() / 2 ** 30;
      if (models.length) {
        emptySince = 0; runnerCpu = -1;
        if (idleMin < 5 && !(freeGb < 3 && idleMin >= 1)) return;
        for (const m of models) {
          await fetch(`${deps.ollamaUrl}/api/generate`, { method: "POST", body: JSON.stringify({ model: m.name, keep_alive: 0 }), signal: AbortSignal.timeout(20_000) }).catch(() => null);
        }
        deps.log("INFO", `AI model unloaded after ${Math.round(idleMin)} min unused (${freeGb.toFixed(1)} GB RAM free); it loads again when next asked`);
        lastChange = Date.now();
        return;
      }
      if (!emptySince) emptySince = Date.now();
      const runner = await runnerStats();
      if (!runner || runner.mb < 1024) { runnerCpu = -1; return; }
      const quiet = runnerCpu >= 0 && runner.cpu - runnerCpu <= 1;
      runnerCpu = runner.cpu;
      if (!quiet || Date.now() - emptySince < 60_000) return;
      await new Promise<void>((done) => execFile("taskkill", ["/PID", String(runner.id), "/F"], { windowsHide: true, timeout: 15_000 }, () => done()));
      deps.log("INFO", `Stopped Ollama's idle model runner (${(runner.mb / 1024).toFixed(1)} GB held with no model loaded)`);
      emptySince = 0; runnerCpu = -1;
    });
  }, 60_000);
  guard.unref?.();

  return { hold, held: () => reasons.size > 0, reasons: () => [...reasons], stoppedHere: () => stoppedHere };
}
