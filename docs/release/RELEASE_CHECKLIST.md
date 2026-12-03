# Release checklist and tracker

States: Not started · In progress · Blocked · Built · Tested · Released.
"Released" only after the public download returns the checked file.

## How to cut a release

1. Bump `version` in package.json.
2. Site: `node web-src/app/build.mjs`, then `node scripts/rev-dist.mjs r<N+1>`.
   Never `vite build`; never replace dist/ wholesale.
3. `node scripts/release/release.mjs --build` (server, Windows desktop,
   Windows host package, Linux in WSL, Android). Android needs
   `NEXUS_APK_KEYSTORE` / `NEXUS_APK_KEYSTORE_PASSWORD` in .env and the
   same keystore as before: a different key stops existing phones updating.
4. Run the tests (below) and record each pass in
   `docs/release/test-results.json` for the new version.
5. `node scripts/release/release.mjs --publish`: refuses to publish when any
   package is missing, carries another version, or the host package carries
   another site or server than dist/.
6. Deploy: PC server (watchdog restarts it), NAS (Node 18 bundle + dist
   assets), then check `/api/downloads/manifest` and every download's
   SHA-256 from outside.
7. Commit, push (GCM_INTERACTIVE=auto), RELEASE_HISTORY.md.

## Tests per release

| Test | Command | Notes |
| --- | --- | --- |
| Phone backup | `npx tsx scripts/test-phone-backup.mjs` | 23 checks |
| Watchdog | `powershell -File scripts\windows\test-watchdog-health.ps1` | 7 checks |
| Library report | `npx tsx scripts/test-library-health.mjs` | live, read-only |
| Multiplayer | `node scripts/test-multiplayer.mjs` | 34 checks |
| Mobile pages | `node scripts/release/mobile-audit.cjs <userId> <outDir>` | 7 widths × 8 screens |
| Access rules | `AUDIT_ADMIN_ID=<id> node scripts/audit-routes.cjs` | |

## Tracker: release 1.0.91 (r221)

| Task | State | Evidence / blocker |
| --- | --- | --- |
| Public site restored | Released | 23:47 restart; 20/20 and 10/10 public checks |
| Watchdog: restart a server that stops answering | Released | test-watchdog-health 7/7; live since 01:21 |
| qBittorrent upload limit (2 MB/s) | Released | preference read back; uplink 10 MB/s measured |
| Web r221 (download centre) | Released | mobile audit 112 checks, 0 overflow |
| Windows desktop 1.0.91 | Released | upgrade test; public download SHA-256 matches |
| Windows host 1.0.91 | Released | fresh install / reinstall / uninstall test; public SHA-256 matches |
| Linux .deb 1.0.91 | Built | published, SHA-256 matches; not install-tested (WSL down: Hyper-V unavailable) |
| Android APK 1.0.91 | Built | published, same signing key as 1.0.80; not tested on a phone |
| Android AAB (Play Store) | Not started | no Play Console listing |
| Native iOS | Blocked | needs a Mac with Xcode and an Apple Developer account |
| iPhone web + Home Screen guide | Built | guide in the download centre; real-iPhone test pending |
| Phone Backup on a real iPhone (HEIC/video originals) | Blocked | needs an iPhone |
| Download centre + manifest | Released | /api/downloads/manifest live on PC and NAS |
| Release orchestrator | Released | scripts/release/release.mjs |
| NAS | Released | r221, 1.0.91 manifest and files, checksums match |
| Remote-control security (9) and Mario Kart 64 play tests | Blocked | those scripts lived in a temporary folder that was cleared; to be rebuilt |
| Member console noise (LibraryManager) | Built | fixed in source; ships with r222 |
