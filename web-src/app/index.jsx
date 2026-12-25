// Entry for dist/assets/NexusApp-<rev>.js. The app shell lazy-loads these
// (see build.mjs for where each one is wired in):
//   Welcome       signed-out visitors on the web
//   AuthForm      the sign-in form inside the app (Profile, client onboarding)
//   PlansPage     the Plans tab: pricing for members, the plans console for admins
//   TabGate       upgrade / request-access screens over a tab that is not available
//   EmulationTab  Games > Emulation Setup: the setup guide, plus host tools for admins
//   MiniGames     Games > Mini Games: agent-builder games, upload and publish keys
//   Guides        Help & guides: how to set up and use everything
//   AddGames      Games > Add games (admins): ROM files and folders into the library
//   GetStarted    after sign-up: profile, then join / connect / host / explore
//   ScreensInUse  "all your screens are in use" / "part of a paid plan", over the app
//   AdminUsers    admin: every account and every group (Manage Users)
//   GameSetup     "Set up games": consoles, the Windows app, system files, games
//   PlayOverlay   after Play: getting ready, starting, playing, closed or failed (retry)
//   PhonePlay     Play on this phone: PSP, PS2, GameCube... into an Android emulator app
//   Where         "where it plays" filter over the Games lists (this phone, PC, browser)
export { Welcome } from "./Welcome.jsx";
export { AuthForm } from "./AuthForm.jsx";
export { PlansPage } from "./Plans.jsx";
export { TabGate } from "./TabGate.jsx";
export { SetupGuide as EmulationTab } from "./SetupGuide.jsx";
export { DrivesPage } from "./Drives.jsx";
export { MyDrives } from "./MyDrives.jsx";
export { PhoneBackup } from "./PhoneBackup.jsx";
export { UploadBar } from "./UploadProgress.jsx";
export { DownloadCentre, GetApp } from "./DownloadCentre.jsx";
export { Household, ProfileLayer } from "./Household.jsx";
export { DownloaderSetup } from "./Downloader.jsx";
export { MediaUploader } from "./MediaUpload.jsx";
export { ActivityLog } from "./ActivityLog.jsx";
export { MiniGames } from "./MiniGames.jsx";
export { Systems } from "./Systems.jsx";
export { Guides } from "./Guides.jsx";
export { AddGames } from "./AddGames.jsx";
export { GetStarted } from "./GetStarted.jsx";
export { ScreensInUse } from "./ScreensInUse.jsx";
export { AdminUsers } from "./AdminUsers.jsx";
export { GameSetup } from "./GameSetup.jsx";
export { PlayOverlay } from "./PlayOverlay.jsx";
export { PhonePlay } from "./PhonePlay.jsx";
export { Where, isSplitScreenGame, isLocalCoopGame, hasCoopCampaign, isLocalCompetitiveGame, isSharedScreenGame, isPlayTogetherGame, getMultiplayerBadge } from "./Where.jsx";
export { Connections } from "./Connections.jsx";
export { GameShelf } from "./GameShelf.jsx";
export { PauseAll } from "./PauseAll.jsx";
export { TvRemote } from "./TvRemote.jsx";
export { LibraryManager } from "./LibraryManager.jsx";
export { ControllerTester } from "./ControllerTester.jsx";
export { BackupCentre } from "./BackupCentre.jsx";
export { QADashboard } from "./QADashboard.jsx";
export { HostWizard } from "./HostWizard.jsx";
export { HostSetup } from "./HostSetup.jsx";
export { PlayTogetherModal } from "./PlayTogetherModal.jsx";
export { SectionTabs } from "./SectionTabs.jsx";
export { GamesHome } from "./GamesHome.jsx";
export { ThemeStudio } from "./ThemeStudio.jsx";
export { Home, SideStorage } from "./Home.jsx";
export { Account } from "./Account.jsx";
export { AdminHub } from "./AdminHub.jsx";
