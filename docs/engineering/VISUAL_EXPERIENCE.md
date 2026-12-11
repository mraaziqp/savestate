# Visual experience, Theme Studio and personalisation (r230, 2026-12-11)

Branch `visual/studio`. **Deployed live as web r230 and pushed on 2026-12-11** (main a5758a1). Before deploy, all checks ran on the isolated test host (localhost:3111) in headless Chrome. No real phone was used.

Builds on THEMES_AND_REDESIGN.md (r229). Same engine, extended rather than replaced.

## The audit

### Images
- **Game art:** all 13,837 games point at `/api/art/<id>`, a public route. In a 60-game sample on the live server, 26 came back as the server's drawn title card rather than real art. The route works; the real art was never found.
- **Games with no art at all:** 1,541 games have no `box_art`. Their shelf cards showed plain text on an empty block. **This was the main "missing images" cause.** Cards now ask `/api/art/<id>` anyway, which returns a designed cover and starts a search for real art.
- **Pages checked for failed images:** films, Discover, games, Home and profile, as owner and member, at 390 and 1280 px. No broken images were found. Images still pending were lazy ones below the fold, which is expected.
- **No other causes found:** there is no content security policy, the apps load the site itself (same origin), and the service worker doesn't cache art.
- **Older compiled pages** showed the browser's broken-image icon when anything failed.

### "Childish" look
The default theme's Home banner was a cartoon of pink hills and a moon (`wallpapers/hills.svg`). Gaming fell back to a cartoon planet. Both are gone: the old names are mapped to new art (`RENAMED` in themes.js), and the SVG files stay only so old saved looks still resolve.

## What was built

| Area | Files |
| --- | --- |
| 71 themes in 7 collections (Premium, Futuristic, Gaming, Cinematic, Colourful, Minimal and light, Living). Each has its own palette, background, panels, corners, edges, lettering and effect. | `web-src/app/themes.js` |
| New settings: corners, edges, page width, panel see-through, text size, second colour, effect with speed and amount, Home banner picture, and the wallpaper's position, zoom, brightness, colour, blur, opacity, fit and which pages it shows on | `theme-look.js` |
| Account, device and trial layers; previewing; keeping; device-only looks; per-sign-in storage | `theme.js` |
| Device storage: the wallpaper lives in IndexedDB as a file (never base64 in settings); also holds device settings, favourites, recently used, saved looks, and export/import | `device.js` |
| Animated backgrounds on one canvas (stars, warp, particles, bokeh, energy, waves, digital rain, plasma, spectrum) | `fx.js` |
| Effects drawn in CSS (grain, paper, scanlines, horizon grid, circuit, pixels, aurora, flowing colour, colour drift); edge styles; lettering; the motion system | `theme.css` |
| Theme gallery and Personalisation Studio | `ThemeStudio.jsx` |
| Images: shimmer while loading, fade in, one retry, then a designed stand-in (game cover in console colours, film poster, avatar, collection) | `imagery.jsx`, `standin.js`, `boot.js` (also covers the older compiled pages) |
| 22 backgrounds, each at 1920×1080 (8–290 KB) and 960×540 for phones (3–70 KB) | `art/paint.html` and `art/render.mjs` → `art/themes/` → `dist/assets/savestate/themes/` |

### Theme names
Two names in the brief were changed so no brand is implied: "Dolby Atmos-inspired" became **Surround**, and "IMAX-inspired" became **Giant Screen**.

The five existing theme IDs are kept, so saved looks still work:
- `cinematic` is now **SaveState** (the default)
- `oled` is now **Obsidian**
- `classic` is now **Midnight Executive**
- `gamer` is now **Cyber Nexus**
- `minimal` is now **Minimal Grey**

### Privacy: own wallpapers
- A picture chosen from the device is resized in the browser and stored in IndexedDB under the sign-in's ID. It is never sent anywhere.
- `PUT /api/appearance/wallpaper` now answers 410.
- `GET` and `DELETE` remain for pictures saved by r229 and earlier. The studio offers "Keep it on this device only" (it fetches the picture, stores it locally, then deletes it from the account) or "remove it from your account".
- The account never receives `wallpaper: "mine"` or the picture's position and filter settings.

### Device and account
- The default is **Same on all my devices**: a kept theme goes to the account.
- **This device has its own look** keeps looks on this device only.
- The device's own picture always stays on the device, whichever is chosen.
- Saved looks, favourites and recently used are per device and per sign-in.
- Exported looks are settings only. Importing one that referred to an own picture explains that it has to be chosen again.

### Performance
- The canvas runs at no more than 30 frames a second, at half or three-quarter size.
- It stops when the page is hidden, when a game or film is playing (fullscreen, the emulator container, video overlays) and when movement is Reduced to None.
- At Minimal movement it draws one still frame.
- **Performance** under This device: Automatic turns effects and blur off on devices with 4 cores or fewer, 3 GB of memory or less, or Save-Data on. The other choices are Best looks and Smoothest.
- The boot bundle grew from 64 to 99 KB, uncompressed.

### Motion
- Four levels: Full, Reduced, Minimal and None.
- The device's "reduce motion" setting forces Minimal.
- Pages fade and rise as they arrive, page parts come in one after another, the side menu shows an animated marker, and cards lift on hover. All of this stops under None.

### Server change
`server/appearance.ts` accepts the new settings: card `outline`, motion `minimal`, the new fonts, `radius`, `edge`, `width`, `accent2`, `fx`, `art`, `text`, `panel`, `fxd` and `fxs`. Unknown values are still dropped, and the upload code was removed. No database change.

## Verified (test host)

| Check | Result |
| --- | --- |
| Contrast, every theme × mode × accent (including awkward custom ones) | 5,396 looks, none below 4.5:1 (`scripts/test-themes.mjs`) |
| Every theme on Home at 1280 px | 71 of 71 drawn; no sideways scrolling; no errors |
| Light themes with pictures | The Home banner uses the page colour and dark text (fixed after the first pass) |
| Personalisation (`wall.mjs`) | 21/21: picture previews, zoom and blur apply, never uploaded, account clean, stored in IndexedDB, survives reload, hidden from another account on the same browser, cancel, keep to account, device-only look kept off the account and surviving reload, saved look, import preview and own-picture notice, remove, upload route 410, device reduced motion → Minimal |
| Images at 390 and 1280 px, owner and member | 0 broken |
| Phone (390 px) | Studio, gallery and Home checked; the preview layout was fixed |

## Not done
- **Artwork from Agent Builder:** Agent Builder can draw through its local ComfyUI, but its API needs an agent key. Minting a key was blocked pending the owner's approval. The 22 backgrounds were therefore painted in code instead; `art/paint.html` is the source, and `node web-src/app/art/render.mjs` redraws them. Once a key is approved, generated pictures can replace any file in `art/themes/` under the same name.
- **Profile:** the page is still the older compiled one, restyled by the new system but not rebuilt. Statistics there come from the existing endpoints.
- **Real devices:** no real phone, tablet or TV was used. iOS Safari's IndexedDB limits in private browsing make the picture last one visit (the studio says so if storing fails).
- **Real art:** the 26-in-60 sample of games without real art is a matching problem on the server's art search. It is not fixed here.

## Deploy (when approved)
Build as usual (`node scripts/rev-dist.mjs r230`, then `node web-src/app/build.mjs`) and commit `dist/` together with `themed.json`. The server needs a restart for the `appearance.ts` change.
