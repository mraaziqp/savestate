# Game launch tests (test host only)

Headless Chrome against a local test host on localhost:3111 (never the live site; savestate.co.za is blocked in the browser).
Accounts member1/owner1 on the test host; password in GAME_TEST_PASSWORD. GAME_TEST_DIR is where screenshots go (default ..).

- gall.mjs [title,title]: every browser-playable game in the test library, desktop with a virtual controller.
  Per game: tile, Play in this browser, started, picture, keys change the picture, Esc menu, Resume,
  Select+Start menu, Down x4 + A exits, controller moves focus in the library.
- gphone.mjs "Title": 390x844 touch phone: Play on this phone, rotate prompt, on-screen Start/A change the picture, Exit to library, no sideways scroll.

Last run 2026-12-09 (r229 + fixes): all 10 browser consoles pass on desktop; phone passes for Game Boy and N64.
