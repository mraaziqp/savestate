# Platform compatibility

"Supported" means a release was installed and used on that platform.
Games per system: docs/engineering/EMULATOR_COMPATIBILITY.md.

| Platform | Status | Evidence |
| --- | --- | --- |
| Windows 10 / 11 (x64) app | Supported | 1.0.91 upgrade on Windows 10, 2026-12-04 |
| Windows 10 / 11 host | Supported | 1.0.91 fresh install / reinstall / uninstall test, 2026-12-04 |
| Ubuntu 22.04 (amd64) | Built; last installed 1.0.90 under WSL | No Linux install test for 1.0.91 |
| Other Linux distributions | Not supported | Never tested |
| Android 7+ phones (arm64) | App installs; games tested on one phone (Galaxy S23 FE, 1.0.74–1.0.80) | 1.0.91 not yet installed on a device |
| Android TV / other ABIs | APK carries armeabi-v7a and x86_64 so it installs; games run in the app only on arm64 | |
| iPhone / iPad | Web app in Safari + Home Screen | Real-device test pending |
| Native iOS app | Not available | Needs a Mac, Xcode and an Apple Developer account |
| macOS | Web app only | No macOS build exists |
| PS Vita | VPK published | Never tested on hardware |
| Browsers (Chrome, Edge, Firefox, Safari) | Supported | Page audits each release (Chrome) |
