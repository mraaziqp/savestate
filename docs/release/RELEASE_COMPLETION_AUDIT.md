# Release completion audit

Started 2026-12-03 23:50 (owner's release brief). Facts checked on the
machine, not taken from the handover.

## Starting point

| What | Found |
| --- | --- |
| Branch | `completion/stage-0`, 4 commits ahead of `main` (e6d359d, release 1.0.90), not pushed |
| Working tree | clean apart from this release work |
| Release version | 1.0.90 in package.json → bumped to **1.0.91** for this release |
| Web revision | r220 live on PC and NAS → **r221** for this release |
| Server | dist/server.mjs built from 1a7700a (r220) |
| Public site | 530 from 22:52; root cause below; restored 23:47 |
| NAS | healthy, r220, its standby tunnel served the site during the outage |
| Android | Capacitor shell (`android/`), signed by `build-apk.ps1` with the keystore named in `.env` (`NEXUS_APK_KEYSTORE`, kept outside the repo). Last APK **1.0.80**; certificate SHA-256 `f59c14d3…94d9` (docs/release/android-signing-cert.sha256). No AAB build exists. |
| iOS | `ios/App` Capacitor project exists. No Mac on this network, so it cannot be built or signed here; no Apple Developer account details found. |
| Linux | `.deb` only (scripts/linux/build-deb.sh in WSL Ubuntu 22.04); no AppImage/RPM |
| Windows desktop | Tauri NSIS installer (scripts/windows/build-desktop.mjs); a thin client that loads the live site plus the local game launcher |
| Windows host | `SaveState-Host.exe` (setup program) + `SaveState-Host-<v>.zip` (site, server, Postgres runner, node_modules, 13 cores) |
| Downloads | `/api/downloads/{apk,apk-info,desktop,host-info,vita,ios-profile}` each find "the newest file" by name; no manifest, checksums only for the host package |
| Test devices | No Android phone attached (adb: none), no Android emulator installed, no iPhone, no Mac |

## The 3 December outage (Part 2)

Proven, in order:

1. 22:42 the server was restarted for r220. The disk guard switched downloads
   K: → G: and qBittorrent began moving 40 unfinished downloads to G:.
2. 22:47–22:56 the server logged four stalls "blocked … waiting on a disk"
   (43 s, 10 s, 24 s, 10 s), then nothing more: it froze for good at about
   22:56 (still listening, 0 CPU, memory paged out).
3. 22:52 both tunnel connectors on the PC (SaveState's and Agent Builder's)
   lost Cloudflare with TLS handshake timeouts; SaveState's never logged
   again.
4. The watchdog (run-host.ps1) logged nothing after 22:42: its loop was
   stuck too, so it neither restarted the frozen server nor the tunnel.
5. 23:38 the NAS standby tunnel took the site (20/20 checks OK).
6. 23:47 (owner approved) the frozen server and the watchdog task were
   restarted; the PC tunnel reconnected.

Ruled out: **upload saturation**. The connection measured ~10 MB/s upload
(two 25 MB tests to Cloudflare); qBittorrent was using ~1 MB/s. Port
exhaustion: 948 TCP connections against 16,384 ports. RAM: 2.4 GB free,
not exhausted.

Not proven: which disk call froze the server and the watchdog. The common
factor is heavy disk work (40 downloads moving onto G:).

Repairs:
- Watchdog: a server that runs but stops answering for ~2 minutes is
  restarted; the library-path check can no longer hang the loop
  (scripts/windows/test-watchdog-health.ps1, 7/7). Live from the next
  watchdog restart (this release's deploy).
- qBittorrent: upload limit 2 MB/s (about 20 % of the measured upload),
  alternative speed mode off. It is qBittorrent's own setting (Tools >
  Options > Speed), so it stays where the owner can change it.

## Platform table

See INSTALLER_MATRIX.md for the per-build evidence; this table is updated
as each step finishes.

| Platform | Before | This release | Built | Tested |
| --- | --- | --- | --- | --- |
| Web app | r220 | r221 | Yes | Yes (mobile audit, owner and member) |
| Windows desktop | 1.0.90 | 1.0.91 | Yes | Yes (upgrade) |
| Windows host | 1.0.90 | 1.0.91 | Yes | Yes (fresh, reinstall, uninstall) |
| Linux (.deb) | 1.0.90 | 1.0.91 | Yes | No (no Linux to install on) |
| Android (.apk) | 1.0.80 | 1.0.91 | Yes | No (no phone attached) |
| iPhone / iPad | web app | web app + Home Screen guide | n/a | Chrome with iPhone size only |
| Native iOS | none | none (needs a Mac and an Apple Developer account) | No | No |
