# Download pipeline: trace and failure points

Traced 2026-12-03 on the owner's PC against live Sonarr, Radarr, qBittorrent and
SaveState data (read-only; `scripts/test-library-health.mjs` reproduces it).
Operating detail (ports, keys, policies) stays in HOSTING.md "Downloader".

## How a request becomes a library item

1. **Request.** A member presses Request on Discover / What to Watch
   (`/api/arr/requests`, server.ts). An admin approves it (`/api/arr/approve`)
   unless auto-approve applies. SaveState adds the series or film to Sonarr or
   Radarr with the release policy's quality profile.
2. **Search.** Sonarr/Radarr search every Prowlarr indexer (Prowlarr syncs its
   sites to them; FlareSolverr solves Cloudflare challenges for some sites).
3. **Grab.** The chosen release goes to qBittorrent (category `tv-sonarr` or
   `radarr`), saved under qBittorrent's default folder.
4. **Download.** qBittorrent downloads. SaveState's disk guard
   (`server/downloader.ts` `diskGuard`) pauses downloads under 5 GB free on
   qBittorrent's default folder and restarts them above 15 GB.
5. **Import.** When a torrent finishes, Sonarr/Radarr copy (or hard-link) the
   file into the series/film's root folder and rename it. The torrent keeps
   seeding until ratio 2 or 3 days.
6. **Library.** SaveState's media scan picks the file up; Movies & TV shows it.
7. **Repair loops.** Every 6 h the *deep search* (`downloader.ts deepSearch`)
   searches Prowlarr directly for seasons and films still missing, under
   alternative names, and pushes well-seeded copies to Sonarr/Radarr; it also
   switches titles with no acceptable 1080p copy to a 720p/1080p profile, and
   falls back to whole-season packs. `retryWantedArr` (server.ts) asks
   Sonarr/Radarr to search wanted items again.

## What was actually wrong (2026-12-03)

11 series had 879 aired episodes missing, and 10 films. Every one traced to a
cause below; none was a wrong match.

| # | Failure point | Evidence | Effect | Status |
| --- | --- | --- | --- | --- |
| 1 | The NAS drive N: came back "Unavailable" after a restart. Windows does not reliably reconnect mapped drives at sign-in, and nothing noticed. | `net use`: N: Unavailable; Sonarr queue: 644 × "Failed to import episode, Root folder missing" | Finished Elementary/Extinct episodes never reached the library | **Fixed:** SaveState reconnects such drives every 5 min (`server/library-health.ts reconnectDrives`) and asks Sonarr/Radarr to retry imports. Tested (`scripts/test-drive-reconnect.mjs`). |
| 2 | The download disk K: filled up (1 GB free of 476: Steam library 187 GB, projects 62 GB, downloads ~105 GB). | qBittorrent: 33 TV + films `stoppedDL`; disk guard paused them | Every unfinished download stopped | **Owner decision:** free space on K: or choose another download folder (G: has 134 GB free). |
| 3 | The deep search leaves out every copy that would leave its disk under 50 GB free, and reported it as "no well-seeded copy found (or not enough disk space)". F: has 35 GB free, so every series on F: was silently skipped. | `deep-search.json`: Adventure Time, Evil, The Body, Daredevil, Dirk Gently all "no well-seeded copy found (or not enough disk space)" | Missing seasons on F: never searched; the reason was hidden | **Fixed (honesty):** the result now says "found N copies, but too little room on the disk (X GB free; 50 GB is kept free)". The 50 GB rule itself is unchanged: changing it is a storage-policy decision. |
| 4 | Series with more than 150 missing episodes are skipped by the deep search. | The Simpsons: 699 missing | Never deep-searched (Sonarr's own search still runs) | Shown in Fix My Library ("Too many missing"). |
| 5 | Finished downloads Sonarr refuses ("Not an upgrade for existing episode file") stay in qBittorrent holding disk. | 102 such queue messages | Disk used for nothing | Existing `tidyQueue` removes them only with `NEXUS_ARR_TIDY=1` (off). Owner decision. |
| 6 | Indexers break (1337x, kickasstorrents removed 2026-11-16); FlareSolverr hangs. | History | Searches find nothing | Watchdog in place (`server/flaresolverr-watch.ts`). |

Not found: wrong matches. Sonarr/Radarr match by TVDB/TMDB ID, season and
episode; the deep search requires the title prefix, the season (or SxxEyy) and
a single season per pack. No duplicate episode files were found (Sonarr keeps
one file per episode).

## Fix My Library (new, read-only)

`GET /api/admin/library-health` (admins; `server/access.ts` `/api/admin/` rule)
and the "Fix my library" card at the top of Downloads > Downloader setup.

- Every place downloads and the library are written: free space (measured
  directly, not Sonarr's cached figure), reachable or not, network drive.
- Every monitored series with aired episodes missing: have/total, missing per
  season, and one plain reason with what fixes it, in priority order: folder
  unreachable → download disk full → finished but not imported → downloading →
  stalled → too many missing → disk too full to search → not found online →
  waiting.
- Films missing, finished downloads not imported, and files in the download
  folders no torrent owns (with sizes; never deleted).
- Built at most once a minute; `?fresh=1` rebuilds.

Not done yet (next steps, in order):

1. A per-file playability check (ffprobe) before an import counts as done.
2. Persistent job records for downloads (the shared job engine).
3. Disk-placement policy: pick the download folder by free space instead of
   one fixed folder (needs the owner's storage decision first).
