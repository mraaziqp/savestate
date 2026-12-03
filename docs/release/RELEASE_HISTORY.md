# Release history

## 1.0.91 (web r221), 2026-12-04

- Phone Backup rebuilt: private per account, every piece and the finished
  file checked before "safe to delete", duplicates skipped, never overwrites,
  resumable, files viewable by month.
- Downloads move to a disk with room on their own; Fix My Library lists
  downloads that are safe to delete; network drive self-repair.
- Photo Booklet: an album id of ".." could delete or write beside the data
  folder (fixed).
- Get the App is now a download centre: reads the release manifest, suggests
  the right download for the device, shows version, size and SHA-256.
- Watchdog restarts a server that runs but stops answering (the 3 December
  outage).
- Release check and manifest (scripts/release/release.mjs).
- Packages: Windows app, Windows host, Linux .deb, Android APK (first new APK
  since 1.0.80, same signing key).

## 1.0.90 (web r219), 2026-12-03

Windows app, Linux package and Windows host package; see the git log.
