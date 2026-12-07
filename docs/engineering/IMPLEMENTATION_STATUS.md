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

### 2026-12-03 (evening): owner approvals, phone backup, storage switching (r220)

Owner approved: deploy Fix My Library, use G: for downloads, turn on queue
clean-up (`NEXUS_ARR_TIDY=1`), and asked for a safe phone backup, automatic
switching to a folder with room, and flags for what is safe to delete.

Completed:
- Security: Photo Booklet album ids are checked; `..` (as `%2E%2E`) let any
  uploader delete or write beside the data folder (server.ts, photos routes).
- `server/phone-backup.ts` + `web-src/app/PhoneBackup.jsx` replace the old
  Phone Backup (per-browser folder, overwrote same-name files, never showed
  files again, nothing checked). Private per account, SHA-256 per 8 MB piece,
  read-back check before "safe to delete", duplicates skipped, resumable,
  never overwrites, files viewable and downloadable.
- `server/storage-places.ts`: choose the folder with most room. Used by phone
  backup (`NEXUS_PHONE_BACKUP_DIRS`) and by the download disk guard
  (`NEXUS_DOWNLOAD_FOLDERS`): when the download disk is under 15 GB free,
  qBittorrent's folder switches to another listed disk with 50 GB+ free and
  unfinished downloads are moved there.
- Fix My Library lists finished downloads that are safe to delete (imported,
  out of the queue, library copies present) with a Remove button that checks
  each again.
- Deployed: PC and NAS servers, web r220.

Verified:
- `npx tsx scripts/test-phone-backup.mjs`: 23/23 (round trip byte-identical,
  duplicate skipped, same-name kept, damaged piece refused, resume, privacy
  between accounts, traversal refused, out-of-room refused, folder choice).
- Live on the PC: a 9 MB upload through the running server saved, checked,
  read back identical (test file removed); `%2E%2E`, `..` album ids give 400
  (curl --path-as-is); Phone Backup screen renders at phone width as the
  owner, no console errors.
- Live: the guard switched downloads K: (1 GB free) → G: (134 GB free) and
  moved 40 unfinished downloads (server log, qBittorrent preferences).
- Fix My Library found 26 safe-to-delete downloads (53.6 GB).

Not done / found:
- The 26 safe-to-delete downloads were not removed: the tool's permission
  check wants the owner's click (Fix my library > Remove them).
- savestate.co.za went down (530, tunnel lost the edge) about 9 minutes after
  39 downloads restarted with no upload limit. qBittorrent's alternative speed
  mode (10 KB/s up) was switched on; the tunnel had not recovered when this
  was written. Not proven to be the cause.
- Not tested on a real iPhone: whether Safari hands over originals (HEIC,
  full-quality video) or converted copies.
- Phone backups and downloads now share G:.

## Task register

| # | Task | Stage | State |
| --- | --- | --- | --- |
| 1 | Repository audit vs breakdown | 0 | Done |
| 2 | Download pipeline trace | 2 | Done |
| 3 | Read-only library reconciliation (Fix My Library) | 2 | Done, deployed |
| 4 | Network drive self-repair | 8 | Done, deployed |
| 5 | Emulator compatibility report | 3 | Done |
| 6 | Setup automation audit | 4 | Next |
| 7 | Playability check before import counts | 2 | To do |
| 8 | Shared persistent job engine (extend existing receipts/live sources) | 1 | To do |
| 9 | Download folder chosen by free space | 5 | Done (NEXUS_DOWNLOAD_FOLDERS), live |
| 10 | Test games for PS1/DS/3DS/Saturn/32X | 3 | Needs owner (legal dumps or homebrew) |
| 11 | Android rebuild at current version + second phone | 6 | To do |
| 12 | TURN relay for cross-home play | 7 | Needs owner (cost) |
| 13 | Secret rotation | 12 | Needs owner |
| 14 | Private, verified phone backup | 2 | Done, deployed; needs an iPhone test |
| 15 | Safe-to-delete flags | 2 | Done, deployed |
| 16 | Upload limit so downloads can't starve the tunnel | 8 | To do |
| 17 | Five-place menu, My Cloud, owner Admin page (LAUNCH_READINESS.md) | 12 | Built and tested, not deployed |
