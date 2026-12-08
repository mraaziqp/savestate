# Launch readiness (2026-12-07)

Branch `launch/simplify`. This report covers r228; the new look and themes (r229) are in THEMES_AND_REDESIGN.md. **Not deployed: the live site is still r227.**
Verdict: ready for a small invited launch of the free tier once deployed. Not ready to sell storage.

Marks: **V** completed and verified (on a separate test host with its own database) ·
**I** implemented, not yet verified · **P** planned, not implemented · **B** blocked.

1. **Original features.** About 41 menu entries across Media, Games and System & Tools.
2. **Consolidated (V).** Phone Backup + Files → My Cloud. Music, Books, Discover, What to watch, Watch party, Requests, Albums, Shared files → Media. Mini games, Play together, PC & Steam, Set up, Play offline, Remote play, Controllers → Gaming. Plan, Profile, Family profiles, Help, Friends, Activity, AI, Get the app → My Account.
3. **Removed or retired (V).** The old per-user uploader (answers 410; it held no files), the guessable public file links, the old storage hub, the second tab row inside Games, CPU/RAM figures on Games, the floating TV PIN badge (TVs keep it; elsewhere it opens from My Account). Photo Gallery left the menu; its link still opens. No data was deleted.
4. **Moved to Admin (V).** People, invites, who did what, downloads set-up, add games, scanner, installed library, Google Drive, media storage, health, connections, settings, vaults, cores, sync, API keys, other hosts, set up another host, logs.
5. **Navigation (V).** Home · My Cloud · Media · Gaming · My Account, plus Admin for the owner. Page ids are unchanged, so old links work.
6. **Free and paid.**

   | | Free | Paid (hidden drafts, R0, not on sale) |
   | --- | --- | --- |
   | My Cloud | 2 GB, 1 GB per file (owner can change) | Plan's storage size, 10 GB per file |
   | Mini games, own games, connected drives, saves, profiles | Yes | Yes |
   | Every console on any screen | No | Plus, Family, Unlimited |
   | The host's films, music, books, games | By personal invitation only, never sold | Same |

   The 18 earlier accounts keep their 50 GB allowance on paper.
7. **Storage findings.** F: 51 GB and G: about 46 GB free. With 10 GB kept free per disk and two copies of each file, about 36 GB is usable: roughly 18 new 2 GB places. Older accounts were promised 900 GB in total. New places are only given while real space backs them.
8. **Storage architecture (V).** Each person's files on one disk, checked by fingerprint, with a second copy on another disk. A 30-day bin. Quota counts files, bin and running uploads. Recovery after a disk failure puts files back from the copies. Both disks are in one PC: this is not off-site backup, and the page says so.
9. **Security.** Closed in code (V on the test host, still open on r227 until deployed): guessable public links; folders "shared with users" readable without a film invite; storage admin routes; checkout accepting hidden plans (I: the test host has no PayFast); server paths in error messages. Verified: another account gets 404 for a file, anonymous 401, admin routes 403.
10. **Mobile (V at 390 px in Chrome).** Five-item bottom bar, no sideways scroll on customer pages. Real iPhone and Android: not tested.
11. **Payments.** PayFast is wired; billing history added (V, empty list only). No real charge tested. Storage sales are off, and the server refuses to switch them on while blockers remain (V).
12. **Tests.** `test-my-cloud.mjs` 46/46. `test-phone-backup-manage.mjs` 23/23. Every page opened as owner, invited member and plain sign-up at 390 and 1280 px: no page errors; members are sent from admin pages to Home. Through the real page: JPG, HEIC, video and document upload, folder, preview, move, folder delete to bin.
13. **Defects.** Who-did-what and Installed library scroll sideways on a phone (owner only). On a new host the browser logs a harmless service-worker "Not found". `/api/media/series` and the profile activity log answer 404 (older calls, nothing visible breaks). On the host PC itself, members see Invite and Upload ROM buttons on Games; the server decides who may use them.
14. **Disabled on purpose.** Storage sales; paid plans (hidden); old uploader.
15. **Deployment checklist.**
    1. Back up the database and `dist/server.mjs`.
    2. Build the server, restart it, check `/api/health`.
    3. `node scripts/rev-dist.mjs r228`, then `node web-src/app/build.mjs`.
    4. Open as owner, member and plain account; check 403/404 on admin routes and other people's files.
    5. Watch the first second-copy run in Admin.
    6. Push, rebuild the host package, update the NAS.
    Roll back: restore `server.mjs` and the r227 `dist/` from git. The new database columns do no harm to the old version.
16. **Files changed.** `git diff --stat 69061e7..launch/simplify`. New: server/cloud-copies.ts, server/cloud-plan.ts, web-src/app/{sections.js,Home,Account,AdminHub}.jsx, scripts/test-my-cloud.mjs.
17. **Database.** Adds columns only: `free_storage_grants.gb`, `free_storage_grants.kind`, `games.file_size` (already present live). Back up first anyway.
18. **Blockers.**
    - B: privacy policy and terms (POPIA), needs the owner.
    - B: more disk space and an off-site copy before selling storage.
    - B: plan prices and sizes.
    - P: delete-my-account and export-my-data.
    - P: malware scanning of uploads.
    - I: real iPhone, Android and Linux laptop.
    - Recommended: secret rotation.
