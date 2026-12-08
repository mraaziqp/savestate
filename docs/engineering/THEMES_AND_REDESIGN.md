# Redesign and Theme Studio (2026-12-09)

Branch `launch/simplify`, web r229. **Not deployed: the live site is still r227.**
All checks ran on a separate test host with its own database, in Chrome. No real phone, tablet or TV was used.

## How themes work

- `web-src/app/themes.js` is the one list of themes, accents, wallpapers and controls. Adding a theme is one entry there, then `node scripts/test-themes.mjs`.
- `theme-look.js` turns choices into CSS variables and shifts any accent until it reads at 4.5:1 or better.
- `theme.js` runs in the page. A preview is never saved until "Keep this look", and that includes a new wallpaper picture.
- `theme.css` holds the shared rules. `theme-build.mjs` rewrites fixed colours at build time. `themed.json` records what it replaced in the old compiled pages: commit it together with `dist/`.
- `server/appearance.ts` stores one row per account or family profile (`user_appearance`, created on first use). No route takes a user id.
- Players and text on pictures are dark in every theme: give such an area the class `nx-dark`.

## Verified

| Area | Result |
| --- | --- |
| Presets | Cinematic (default), Minimal, Classic, OLED, Gamer |
| Controls | Mode, 7 accents and custom, background, strength, spacing, cards, movement, side menu, lettering, 11 wallpapers, own picture, fade |
| Preview | Live, follows to other pages, Cancel, reload drops it, Keep, reset; no page reload |
| Saving | Second browser gets the same look; switching account never shows the last person's; signed out shows the default |
| Wallpaper | SVG, broken and over-12 MB files refused; redrawn without camera data; other accounts get 404, signed out gets refused |
| Readability | 320 combinations, none below 4.5:1; text checked on real pages at 390, 820, 1440 and 2560 px |
| Keyboard and movement | Visible focus, Enter chooses; reduced motion stops everything |
| Failure | Server down or damaged saved look: default look, app works |
| Weight | About 25 KB more (compressed) plus 63 KB of fonts; the remembered theme is on before the page draws |
| Still working | Upload, HEIC, folders, move, bin, file viewer, film playback, mini games |

## Redesign

- Home: greeting banner, add photos, real storage used, continue watching, recently played, latest photos.
- My Cloud: photo search by name or month; files as grid or list.
- Media: opens on a featured film. Disk and file-location tools are the owner's. Delete buttons are hidden from members (the server already refused them).
- Gaming: last game played, consoles, recently played, something new. Set-up notices sit below; scanning and installing emulators are the owner's.
- My Account: Appearance added; "Install App" and "Get the App" live here. Profile drops the row of zeros.
- Page headings now match the menu.

## Not done or not checked

- A retro console game was not launched in the new look (the test host has no ROMs). Its player uses the same always-dark rule as the film player.
- Real iPhone, Android, tablet, TV and Linux laptop.
- Older problem: film entries carry the full Windows path (including the PC user name) to invited members' browsers. Changing it touches watch progress and deleting, so it needs its own change.
- Profile still holds game history and devices, separate from the Account overview.
- Owner tools are recoloured, not redesigned. People can scroll sideways slightly on a phone.
- The blockers in LAUNCH_READINESS.md still stand before selling storage.

## Deploy

As in LAUNCH_READINESS.md, with `r229` in place of `r228`. Commit `web-src/app/themed.json` with `dist/`.
