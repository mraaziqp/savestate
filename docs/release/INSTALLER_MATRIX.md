# Installer matrix: release 1.0.91 (web r221), 2026-12-04

Every file below was checked by `scripts/release/release.mjs` (version inside
the package, host package's site and server identical to dist/, 13 cores,
Android signing key unchanged) and downloaded back from savestate.co.za with
a matching SHA-256 and size.

| Platform | File | Size | SHA-256 (first 16) | Built | Tested |
| --- | --- | --- | --- | --- | --- |
| Windows desktop | SaveState-Setup-1.0.91.exe | 22.6 MB | see manifest | Yes | **Yes**: silent upgrade over 1.0.90 on Windows 10, registered 1.0.91 in the same folder, app opens, its launcher answers (SaveState Engine on). Not tested: a PC that never had SaveState; uninstall. |
| Windows host | SaveState-Host-1.0.91.zip (+ SaveState-Host.exe setup) | 141.6 MB | see manifest | Yes | **Yes**: fresh unattended install into an empty folder (Node.js, package, ffmpeg each checked), served r221 with 13 cores; reinstall kept its data; uninstall stopped and removed it. Same PC, separate folder and port; not a separate clean PC. |
| Linux | savestate_1.0.91_amd64.deb | 43.3 MB | see manifest | Yes (Git Bash + pack-deb.mjs; WSL would not start: Hyper-V unavailable) | **No**: no Linux machine or WSL available to install it on. Version read from the package. |
| Android | SaveState-1.0.91.apk (arm64-v8a, armeabi-v7a, x86_64) | 13.5 MB | see manifest | Yes, signed with the existing key (certificate f59c14d3…94d9, same as 1.0.80) | **No**: no phone attached and no emulator installed. |
| Android AAB | — | — | — | No | Not built: no Play Store listing exists. |
| PS Vita | SaveState-Vita-1.1.vpk | 2.1 MB | see manifest | Unchanged since 1.1 | No (never tested on a Vita) |
| iPhone / iPad | web app (Home Screen) | — | — | n/a | Screens checked in Chrome with an iPhone user agent at 320–430 px; **not on a real iPhone/Safari** |
| Native iOS app | — | — | — | No | Needs a Mac with Xcode and an Apple Developer account; `ios/App` exists but has never been built here. |

The authoritative list with full checksums is
`/api/downloads/manifest` (file: releases/updates/release-manifest.json).
