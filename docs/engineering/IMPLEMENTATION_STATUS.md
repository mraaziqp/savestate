# Implementation status and task register

The working register for the completion programme (owner's brief, 2026-12-03).
Sources of truth not repeated here: HOSTING.md (operations),
SAVESTATE_ENGINE_SPEC.md (engine), DOWNLOAD_ENGINE.md, EMULATOR_COMPATIBILITY.md.

## Baseline check (2026-12-03)

The 3 December breakdown matched the repository: release 1.0.90, web r219,
`main` clean at e6d359d, no commits by other agents since 16 November. One
correction: PS1, DS and 3DS run on libretro's own cores on Windows, not
SaveState builds (those are held back untested).

Live state found during the audit:

- N: (NAS) was "Unavailable" again after a restart; reconnected.
- K: (download disk) is full: 1 GB free; all unfinished downloads are paused.
- NAS SaveState is running and took over the site for 2 minutes on
  2026-12-03 15:40 while the PC restarted (failover works).
- The session's temporary helper scripts had been cleared; nothing lost from
  the repo.

## Session log

### 2026-12-03: Stage 0 + first deliverable (branch `completion/stage-0`)

Completed:
- Download pipeline traced end to end; six failure points found
  (DOWNLOAD_ENGINE.md).
- Emulator compatibility report (EMULATOR_COMPATIBILITY.md).
- `server/library-health.ts`: read-only Fix My Library report
  (`GET /api/admin/library-health`) and the "Fix my library" card in
  Downloads > Downloader setup (`web-src/app/Downloader.jsx`).
- Network drive self-repair: mapped drives Windows lists as not connected are
  reconnected every 5 min with the sign-in Windows holds, then Sonarr/Radarr
  retry imports (`POST /api/admin/library-health/reconnect` for the button).
- Deep search says whether nothing was found or copies were left out for disk
  room (`server/downloader.ts`).

Verified:
- `npx tsx scripts/test-library-health.mjs`: 8/8 checks pass against live data
  (report in 14 s; 11 series, 879 episodes, 10 films; every series has a
  reason and a fix).
- `npx tsx scripts/test-drive-reconnect.mjs \\192.168.31.201\Multimedia`
  (from PowerShell): 6/6 pass; a disconnected remembered drive is reconnected,
  a working one is left alone, nothing else touched.
- Server builds for node22 (PC) and node18 (NAS); new screen compiles.

Not done:
- Not deployed (the brief asks for approval before production deployment).
  The screen has not been seen in the running app yet.
- Playability check, job engine, storage placement policy.

Risks: reconnecting runs `net use X: /delete` before reconnecting a drive that
Windows already lists as not working; a drive that is merely slow to answer
is read first and left alone.

## Task register

| # | Task | Stage | State |
| --- | --- | --- | --- |
| 1 | Repository audit vs breakdown | 0 | Done |
| 2 | Download pipeline trace | 2 | Done |
| 3 | Read-only library reconciliation (Fix My Library) | 2 | Done, not deployed |
| 4 | Network drive self-repair | 8 | Done, not deployed |
| 5 | Emulator compatibility report | 3 | Done |
| 6 | Setup automation audit | 4 | Next |
| 7 | Playability check before import counts | 2 | To do |
| 8 | Shared persistent job engine (extend existing receipts/live sources) | 1 | To do |
| 9 | Download folder chosen by free space | 5 | Needs owner's storage decision |
| 10 | Test games for PS1/DS/3DS/Saturn/32X | 3 | Needs owner (legal dumps or homebrew) |
| 11 | Android rebuild at current version + second phone | 6 | To do |
| 12 | TURN relay for cross-home play | 7 | Needs owner (cost) |
| 13 | Secret rotation | 12 | Needs owner |
