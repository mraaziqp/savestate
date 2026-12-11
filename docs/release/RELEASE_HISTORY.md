# Release history

## 1.0.92 (web r229, engine 0.6.6), 2026-12-11

- New look and simpler menu (Home, My Cloud, Media, Gaming, My Account, owner
  Admin), Theme Studio, My Cloud storage, plans and billing groundwork
  (pilot prices drafted, storage sales still off), Gaming > Systems page.
- Games are free on every plan and can't be put behind one (some emulator
  cores forbid paid use).
- Windows app: SNES, Mega Drive / Sega CD and Master System / Game Gear run
  on GPL cores (bsnes, clownmdemu, smsplus) built by SaveState.
- Engine 0.6.6: a game widening its picture mid-frame no longer crashes the
  engine (heap corruption in Tetris).
- Launcher: a game found on the PC by title must belong to that console (a
  Mega Drive Tetris opened a Neo Geo, then an Atari 2600 file).
- Privacy: members no longer receive the host PC's file paths; the film
  compression tools are owner-only; Switch keys and firmware owner-only.
- Tested: Windows app upgrade and in-app play on this PC, fresh host install,
  browser games on 10 consoles, billing/accounts/My Cloud suites, public
  downloads match their checksums. Not tested: Linux package, Android app,
  real phones. NAS not updated (it stopped answering on the network).

## 1.0.91 update (web r223, host package rebuilt), 2026-12-04

- Fix My Library "Remove them": a download counts as safe only when every
  video in it is in the library at exactly the same size, outside the
  download's own folder (it used to need only "something was imported").
  Checked again for just the chosen downloads when Remove is pressed.
  Stand-in test 15/15; live cross-check 34 safe, 13 kept, 0 mismatches.
- The report answers within Cloudflare's limit (was over 400 s: it summed a
  games folder on the slow E: disk).
- Watchdog: a slow Google Drive no longer counts as missing (it restarted
  Drive 8 times on 4 December and stalled the server each time).
- Members' consoles no longer log a refused admin-only storage summary.
- Desktop, Linux and Android packages unchanged from 1.0.91.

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
