// SaveState Compatibility Service: how every system runs on every kind of
// device (the registry in web-src/app/systems.js), plus what this host has
// ready: its own engine cores published, and whether the system files a
// system needs are present. Members see readiness as yes/no only: never
// paths, never which files the owner has.
//
// Architecture: docs/engineering/SAVESTATE_GAMING_ENGINE.md.
import type { Express, Request, Response } from "express";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { SYSTEMS, REGISTRY_VERSION } from "../web-src/app/systems.js";

type Firmware = "none-needed" | "ready" | "missing" | "optional-missing" | "owner-supplied";

export interface GamingDeps {
  /** Folders the BIOS route serves system files from, best first. */
  biosDirs: () => Promise<string[]>;
  neoGeoBios: () => Promise<{ ok: boolean }>;
  ps2Bios: () => Promise<{ file: string | null } | null>;
  releasesDir: string;
}

const READY_TTL = 60_000;

export function createGaming(deps: GamingDeps) {
  let cache: { at: number; value: Record<string, unknown> } | null = null;

  async function coresJson(sub: string): Promise<Record<string, { tested?: boolean; commit?: string; builtAt?: string }>> {
    try { return JSON.parse(await readFile(path.join(deps.releasesDir, "cores", sub, "cores.json"), "utf8")); } catch { return {}; }
  }

  async function biosNames(): Promise<Set<string>> {
    const names = new Set<string>();
    for (const dir of await deps.biosDirs().catch(() => [])) {
      try { for (const f of await readdir(dir)) names.add(f.toLowerCase()); } catch { /* not there */ }
    }
    return names;
  }

  async function firmwareFor(s: any, names: Set<string>): Promise<Firmware> {
    const need = s.bios?.need ?? "none";
    if (["ps3", "switch", "xbox", "wiiu"].includes(s.id)) return need === "none" ? "none-needed" : "owner-supplied";
    if (s.id === "neogeo") return (await deps.neoGeoBios().catch(() => ({ ok: false }))).ok ? "ready" : "missing";
    if (s.id === "ps2") return (await deps.ps2Bios().catch(() => null))?.file ? "ready" : "missing";
    if (need === "none" || need === "varies" || !s.bios?.files?.length) return "none-needed";
    const files: string[] = s.bios.files.map((f: { name: string }) => f.name.toLowerCase());
    const have = s.bios.anyOne ? files.some((f) => names.has(f)) : files.every((f) => names.has(f));
    if (have) return "ready";
    return need === "optional" ? "optional-missing" : "missing";
  }

  /** The whole registry with this host's readiness, cached for a minute. */
  async function systems() {
    if (cache && Date.now() - cache.at < READY_TTL) return cache.value;
    const [win, android, names] = await Promise.all([coresJson("windows/x86_64"), coresJson("android"), biosNames()]);
    const out = [];
    for (const s of SYSTEMS as any[]) {
      const r = s.runtime;
      out.push({
        id: s.id, name: s.name, maker: s.maker, formats: s.formats,
        firmware: await firmwareFor(s, names),
        firmwareFiles: s.bios?.files?.map((f: { name: string; note?: string }) => ({ name: f.name, note: f.note ?? null })) ?? [],
        firmwareHow: s.bios?.how ?? null,
        runtime: r,
        ownBuild: {
          windows: !!(r.windows.core && win[r.windows.core]),
          android: !!(r.android.core && android[r.android.core]),
        },
      });
    }
    const value = { version: REGISTRY_VERSION, checkedAt: new Date().toISOString(), systems: out };
    cache = { at: Date.now(), value };
    return value;
  }

  function register(app: Express) {
    app.get("/api/gaming/systems", async (_req: Request, res: Response) => {
      try { res.json(await systems()); } catch (e) { res.status(500).json({ error: "Couldn't read the system list" }); }
    });
  }

  return { register, systems };
}
