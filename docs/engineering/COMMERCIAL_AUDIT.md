# Commercial plan: Phase A audit (2026-12-08)

Brief: subscriptions, cloud storage, Photo Vault, family storage, pricing, owner dashboard.
This is the audit only. Nothing was changed. Marks: **Have** (built and tested before), **Part**, **Missing**.

## The deciding fact: disk space

| Disk (this PC) | Free | Used for |
| --- | --- | --- |
| F: | 30 GB of 932 | My Cloud, and the Google Drive cache |
| G: | 76 GB of 931 | My Cloud second copies |
| C:, D:, E:, H:–K: | 9–45 GB each | System, ROMs, media, cache |

Every file is kept twice and 10 GB stays free on each disk, so about **43 GB** is usable for customers today.
One Starter customer (100 GB) needs 200 GB of disk. The proposed plans cannot be sold on this hardware.
The NAS (192.168.31.201) did not answer today; its free space is unknown. Both disks sit in one PC, so there is no off-site copy.

## What exists

| Area | State | Notes |
| --- | --- | --- |
| Plans | Have | `server/tiers.ts`: the owner creates plans (price, storage, features) on the Plans page. A plan past its end date falls back to Free on the server. |
| PayFast | Have, never charged for real | `server/payfast.ts`: signed checkout, ITN checked by signature, merchant, PayFast's own confirmation, amount, and once only. Monthly subscriptions extend the plan by one month plus 2 days' grace. |
| Failed payment | Part | Recorded; the plan simply runs to its end date. No reminder email. |
| Cancel / change plan | Missing | No way to cancel a PayFast subscription from SaveState; no upgrade/downgrade proration. |
| Payment history | Have | My Account and the owner's list. Receipts log exists; no PDF invoice. |
| Storage sales switch | Have | Server refuses to sell storage while disks can't back it. |
| Per-account storage | Have | `server/phone-backup.ts`: own folder per account or profile, quota on the server, 30-day bin, nothing deleted when a plan ends. |
| Upload | Have | 8 MB pieces, each with a SHA-256 checked on arrival; the whole file is read back and checked again before "saved". Resumes from the pieces received. Never overwrites. |
| Second copy | Have | `server/cloud-copies.ts`: copy on another disk, checked, with recovery after a disk loss. Same PC. |
| Duplicates | Part | Spotted by size and first 8 MB, not the full fingerprint. |
| "Verified and recoverable" | Part | Verified on arrival. No test that it opens, no later re-check, no per-file status in the page (the six states the brief asks for). |
| Originals | Have | Stored byte for byte; thumbnails kept separately (HEIC and video too). |
| Albums, sharing, devices, upload history | Missing | Date view and folders only. Public links were removed for safety. |
| Live Photos | Missing | The photo and its video arrive as two unrelated files. |
| iPhone background backup | Missing | The web app uploads only while the page is open and the screen on. The iOS project (`ios/`, Capacitor) is a thin shell around the website. True background backup needs native PhotoKit code, a Mac with Xcode and an Apple developer account. |
| Wi-Fi / charging only | Missing | Browsers can't tell reliably (iPhone not at all); native only. |
| Family | Part | "Family profiles" are sub-profiles inside one account, each with private files. Not separate accounts, no invitations, no shared allowance. |
| Owner business dashboard | Part | People, plans, payments and storage pages exist separately. No revenue, MRR or failure figures. |
| Malware scanning, data export, account deletion | Missing | Already listed as launch blockers. |
| Privacy policy and terms (POPIA) | Missing | Needs the owner. |

## Risks

1. Selling storage the disks can't hold. The server already blocks this; keep it.
2. Promising iPhone "automatic backup" from a web page. iOS stops it when the screen locks.
3. A second copy in the same PC is lost with the PC (theft, fire, power surge). Needs an off-site copy before paid storage.
4. PayFast has never processed a real charge here; the first one must be watched.
5. "Family" means something different today; changing it must not expose one profile's files to another.

## Recommended order

1. **Owner decisions** (below).
2. **B, subscriptions**: cancel, upgrade/downgrade, failed-payment reminders and grace, admin changes with an audit trail, the five plans as drafts. Can be built now, with sales off.
3. **C–D, storage and Photo Vault in the web app**: full-fingerprint duplicates, per-file backup status, open-test and nightly re-check, restore test, albums, private album sharing, upload history, devices list.
4. **E, iPhone**: the web app stays "keep this page open"; native background backup is a separate project once there is a Mac and an Apple account.
5. **G, family as real accounts** with a shared allowance.
6. **H–I**: pricing page and owner dashboard.
7. **J**: security, export, deletion, restore drills. Real phones.

## Owner decisions needed

- Where customer storage will live: new disks in this PC, the NAS (how much free space?), or a paid cloud such as Backblaze B2 for the off-site copy.
- Whether there is a Mac and an Apple developer account for an iPhone app.
- Prices. At R39 for 100 GB, each customer needs 200 GB of disk plus an off-site copy.
- Privacy policy and terms.

## Owner's answers (2026-12-08)

- Storage: new disks in this PC, plus an off-site copy in a paid cloud. Until they are in, storage sales stay off.
- iPhone: web app only for now; a native app later.
- Phase B starts on the branch, nothing live.

## Pilot plan (owner, 2026-12-09)

- Invite-only: 5 to 7 customers or households, at most 1 TB of customer allowances at first.
- Storage, planned: a QNAP 4-bay with two 4 TB drives in RAID 1 (about 4 TB usable, 2.5 TB of it for customers long term); RAID 6 with four drives later. RAID is not a backup: an independent second copy is still needed.
- Internet 100/50 Mbps: about 2 to 3 HD streams away from home at once.
- Prices: Starter R49 / 100 GB, Plus R89 / 250 GB, Family R159 / 500 GB, Vault R279 / 1 TB (monthly). A founder discount is allowed but not promised as permanent.
- Customer allowances against the ceiling: measure at 50%, prepare more storage at 70%, stop raising allowances at 80%, stop new storage sales at 90%.
- Alerts: a customer at 80% of their plan; the pool at 70% and 80%; drive errors; failed backup jobs; NAS or PC unreachable.
- No uptime promise. Irreplaceable photos are not offered as a reliable backup until the independent second copy exists and a restore from it has been tested.

## Phase B: plans and billing (2026-12-09, branch launch/simplify, not live)

Built (server/billing.ts, server/payfast.ts, web-src/app/Billing.jsx, Plans.jsx):

- Cancel renewal from the Plans page: the PayFast subscription is stopped through PayFast's API; the plan runs to its end date, then the account is on Free. Nothing is deleted.
- Change plan: moving up goes to checkout and the unused part of the old plan is credited as extra days; the old subscription stops once the new one is paid. Moving down (or to Free) is scheduled for the end of the paid period.
- Failed renewal: PayFast's FAILED notice (or no renewal arriving) gives 7 days' grace in total, a banner, an email, and an entry for the owner. A later successful charge clears it. A paid subscription row is no longer overwritten by a failure or cancellation (it could not be stopped afterwards).
- Pilot rules on the server: storage plans by invitation (per-account switch), a ceiling in GB for all paid allowances, sales of storage refused at 90%. These sit on top of the existing master switch (Admin > My Cloud: "sell storage"), which stays off.
- Alerts: hourly check; the owner is emailed once per level per month for the pool (70/80/90%) and for any customer over 80%; the customer is emailed too. Shown at the top of the owner's Billing tab. Drive errors, backup-job failures and "host unreachable" are not covered here (they need monitoring outside the app).
- Owner Billing tab: monthly renewing income, last 12 months, plans with people and renewals, payment problems, capacity bar and ceiling, invite switches, history of every plan change (purchases, renewals, grace, cancellations, owner changes with a reason).
- "Add the suggested plans as drafts": creates Starter/Plus/Family/Vault hidden and unpriced plans are filled in; plans that are public, priced or in use are left alone.
- An account's household profiles count against the account's allowance (phone-backup.ts `sharers`). Profiles cannot open My Cloud yet, so this is a safeguard for later.

Tested: scripts/test-billing.mjs, 47 checks, against a local test host with a stand-in PayFast (no real money, nothing reaches PayFast). Plans page and Billing tab clicked through in headless Chrome at 390 and 1280 px (cancel reached the stand-in; upgrade went to checkout; no sideways scroll).

Not tested: a real PayFast sandbox or live subscription cancel (the API call follows PayFast's documented signing, but only the stand-in has answered it); emails (no Resend key on the test host); the hourly sweep's timing (its functions are exercised by the test through the same code paths except the timer).

New settings: `pilot-settings.json` in the data folder (written by the Billing tab). Test-only env: `NEXUS_PAYFAST_TEST_URL` (never set on a real host). Database: additive only (plan_changes, billing_notices; users.next_tier, payment_issue_at, storage_invited; payments.cancelled_at).

## Games: launch and controls check (2026-12-09, branch only)

Tested on the local test host with ten real games from the owner's library (scripts/game-tests). Desktop, keyboard and a virtual controller: Pac-Man (Atari 2600), Super Mario Land (GB), Pokemon Fire Red (GBA), Aladdin and Tetris (Mega Drive), Alex Kidd and Arcade Smash Hits (Master System), Dr Mario 64 (N64), 2020 Super Baseball (Neo Geo, with its BIOS), Super Turrican (SNES). Every one starts, shows a picture, opens the menu with Esc and with Select+Start, exits to the library from the controller, and the controller then moves around the library. Phone (390 px, touch): Super Mario Land and Dr Mario 64 start, the on-screen pad works, Exit returns to the library, no sideways scroll.

Fixed:
- Select+Start sometimes opened the menu and closed it again at once (the app's own controller navigation also runs during browser play and read the held Start as "close"). The menu now opens when the buttons are let go.
- Atari 2600 and PC Engine never started in the browser: they asked the EmulatorJS CDN for cores it doesn't publish (stella, mednafen_pce_fast instead of stella2014, mednafen_pce).
- Security: the owner's Switch prod.keys/title.keys could be fetched by any member through the BIOS route, and a ProdKeys zip and firmware zips were listed and downloadable as games. Members now get only the console BIOS files browser play needs; keys, firmware and anything else in the BIOS folder are owner-only; non-games can't be downloaded. **Live (r227) still has the old behaviour until this branch is deployed; treat those keys as exposed.**
- Consoles read from folder names before file names ("(Wii)" and "(Switch Online)" SNES games, a Game Gear translation by "Aeon Genesis", Genesis zips stored as arcade, the "Sega Master Digital System" folder). Titles lose leftover dump tags ("Dr Mario 64 U !").
- Gaming home said "Last played a while ago" for games never played.

PC-app consoles (PS2, GameCube, PSP, Dreamcast, 3DS, PS3): not started in this pass (it would open emulators on the owner's desktop). The read-only launch check finds the game files; on the real PC the emulators, cores (citra, flycast, ppsspp, dolphin in C:\RetroArch-Win64\cores), RPCS3 and the PS2 BIOS (Documents\PCSX2\bios) are present. Switch still needs the owner's own keys and firmware in Ryujinx. Not tested: PS1, NDS, Sega CD, PC Engine and Atari 7800 in the browser (no test game copied), real phones, real controllers.

Not fixed: members' film thumbnails still carry the host's full file path; a member's page makes one refused call to an owner-only reclassify endpoint (harmless).
