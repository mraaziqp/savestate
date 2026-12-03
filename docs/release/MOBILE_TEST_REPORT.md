# Mobile test report: web r221, 2026-12-04

`node scripts/release/mobile-audit.cjs <userId> <outDir>`: headless Chrome
with an iPhone (iOS 17.5 Safari) user agent, touch, widths 320, 360, 375,
390, 412, 430 and 768 px; screens Movies & TV, Music, eBooks, Games,
Downloads, Phone Backup, Photos, Profile.

| Account | Checks | Wider than the screen | Errors | Notes |
| --- | --- | --- | --- | --- |
| Owner (admin) | 56 | 0 | 0 | |
| Member (free plan) | 56 | 0 | 2 (console) | Games/Phone Backup logged "Only administrators can see the installed library": a member screen asks for an admin-only summary. Harmless (the refusal is correct); the log is silenced in source (LibraryManager.jsx) and ships with the next web revision. Movies at 320/360 px was still loading after 6 s on the first visit (spinner); it draws at every other width. |

Download centre device detection: `npx tsx scripts/release/test-download-centre.mjs` 8/8
(iPhone, iPad asking for the desktop site, Mac, Android, Windows, Linux, ChromeOS, unknown).

## Phone Backup

| Check | Result |
| --- | --- |
| Byte-identical round trip, multi-piece video, duplicate skipped, same name kept, damaged piece refused, resume, privacy between accounts, out of room | 23/23 (`scripts/test-phone-backup.mjs`) |
| Live upload through the running server | Pass (2026-12-03, 9 MB, read back identical, test file removed) |
| Screen at phone width, owner | Pass (390 px screenshot) |
| **Real iPhone Safari: does it hand over the original HEIC/HEVC or a converted copy?** | **Not tested**: needs an iPhone. Until then the page tells people to back up one video and check it before deleting anything. |
| Android Chrome / Android app | Not tested: no device |

## Not covered here

Touch gestures, the on-screen keyboard, background/foreground switching and
real network drops on a phone: these need a real device.
