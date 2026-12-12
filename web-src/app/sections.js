// The app's map: five places for everyone, plus Admin for the owner, and the
// pages inside each. One list drives the menu (build.mjs), the bar above each
// page (SectionTabs.jsx), what a household profile sees (boot.js) and the
// owner's Admin page (AdminHub.jsx). Page ids never change, so old links work.
//
// need: "media" / "games" = people the host invited to that library;
//       "admin" = the owner. more: behind the "More" button.
export const SECTIONS = {
  home: { label: "Home", tabs: [{ id: "home", label: "Home" }] },
  phonebackup: { label: "My Cloud", short: "Cloud", tabs: [
    { id: "phonebackup", label: "My Cloud" },
    { id: "files", label: "Connected drives" },
  ] },
  media: { label: "Media", tabs: [
    { id: "media", label: "Movies & TV", need: "media" },
    { id: "music", label: "Music", need: "media" },
    { id: "codex", label: "Books", need: "media" },
    { id: "discover", label: "Discover", need: "media" },
    { id: "myvideos", label: "My videos" },
    { id: "matchmaker", label: "What to watch", need: "media", more: true },
    { id: "party", label: "Watch party", need: "media", more: true },
    { id: "torrent", label: "Requests & downloads", need: "media", more: true },
    { id: "photos", label: "Photo albums", need: "media", more: true },
    { id: "myfiles", label: "Shared files", need: "media", more: true },
  ] },
  library: { label: "Gaming", short: "Games", tabs: [
    { id: "library", label: "My games" },
    { id: "minigames", label: "Mini games" },
    { id: "multiplayer", label: "Play together", need: "games" },
    { id: "pcgames", label: "PC & Steam", need: "games" },
    { id: "emulation", label: "Set up" },
    { id: "systems", label: "Systems" },
    { id: "consoles", label: "Play offline", need: "games", more: true },
    { id: "remoteplay", label: "Play from the host PC", need: "games", more: true },
    { id: "controller", label: "Controllers", more: true },
    { id: "addgames", label: "Add games", need: "admin", more: true },
  ] },
  account: { label: "My Account", short: "Account", tabs: [
    { id: "account", label: "Overview" },
    { id: "appearance", label: "Appearance" },
    { id: "plans", label: "Plan" },
    { id: "profile", label: "Profile" },
    { id: "household", label: "Family profiles" },
    { id: "getapp", label: "Get the app" },
    { id: "help", label: "Help" },
  ] },
  admin: { label: "Admin", need: "admin", tabs: [{ id: "admin", label: "Admin" }] },
};

// Pages reached from a page rather than the bar; they light up their section.
const INSIDE = { gallery: "media", playlists: "media", manual: "library", friends: "account", receipts: "account", info: "account", ai: "account" };

export const ADMIN_PAGES = [
  ["People and money", [
    ["users", "People", "Accounts, roles, suspend, plans"],
    ["access", "Invites", "Invite people to your films and games"],
    ["plans", "Plans & payments", "Prices, what each plan includes, PayFast"],
    ["activity", "Who did what", "Sign-ins and usage"],
  ]],
  ["Library", [
    ["torrent", "Downloads", "What's downloading, and the set-up"],
    ["addgames", "Add games", "ROM files and folders"],
    ["scanner", "Scanner", "New files waiting to be sorted"],
    ["storagelib", "Installed library", "Where games are kept, moving them"],
    ["cloud", "Google Drive", "Your drives, uploads and checks"],
    ["storage", "Media storage", "Disks and tiers"],
  ]],
  ["System", [
    ["hosthealth", "Health", "Is everything running"],
    ["connections", "Connections", "Jarvis, Agent Builder, NAS"],
    ["settings", "Settings", "Host settings"],
    ["vaults", "Vaults", "ROM folders"],
    ["forge", "Cores", "Emulator cores"],
    ["sync", "Sync", "Copying between devices"],
    ["brain", "API keys", "Brain API and keys"],
    ["hosts", "Other hosts", "Hosts you can join"],
    ["become-host", "Set up another host", "Install SaveState on another PC"],
    ["logs", "Logs", "Live server log"],
  ]],
];

const OF = {};
for (const [, pages] of ADMIN_PAGES) for (const [id] of pages) OF[id] = "admin";
Object.assign(OF, INSIDE);
for (const [key, s] of Object.entries(SECTIONS)) for (const t of s.tabs) OF[t.id] = key;
export const sectionOf = (tab) => OF[tab] ?? null;

/** May this person open this page? me: /api/plans/me (null while loading). */
export function mayOpen(t, me, allow) {
  if (allow && !allow.has(t.id)) return false;
  if (!t.need) return true;
  if (me?.isAdmin) return true;
  return t.need !== "admin" && !!me?.access?.[t.need];
}
export const openTabs = (key, me, allow) => (SECTIONS[key]?.tabs ?? []).filter((t) => mayOpen(t, me, allow));
