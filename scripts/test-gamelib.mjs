// Tests for web-src/app/gamelib.js: how file names group into games.
//   node scripts/test-gamelib.mjs
import { parseRomName, groupGames, groupKey, displayTitle, versionLabel, normTitle } from "../web-src/app/gamelib.js";

let pass = 0, fail = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  ok ? pass++ : fail++;
  if (!ok) console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
};
const g = (relativePath, platform = "snes", extra = {}) => ({ id: relativePath, title: relativePath.split("/").pop().replace(/\.[^.]+$/, ""), relativePath, platform, ...extra });

// Parsing
eq("region", parseRomName("./SNES/Super Metroid (Japan, USA) (En,Ja).zip").regions, ["Japan", "USA"]);
eq("languages", parseRomName("./SNES/Theme Park (Europe) (En,Fr,De).zip").languages, ["En", "Fr", "De"]);
eq("revision", parseRomName("./N64/Zelda (USA) (Rev 2).z64").revision, "2");
eq("disc", parseRomName("./PSX/Final Fantasy VII (USA) (Disc 2).chd").disc, 2);
eq("disc of", parseRomName("./PSX/Metal Gear Solid (Europe) (Disc 1 of 2).chd").discTotal, 2);
eq("goodtools", parseRomName("./N64/Tetrisphere (U) [!].z64").regions, ["USA"]);
eq("goodtools alt is not Australia", parseRomName("./N64/Game (E) [a1].z64").regions, ["Europe"]);
eq("hack", parseRomName("./SNES/Super Mario World (USA) [h1].zip").distinct, ["Modified"]);
eq("beta", parseRomName("./SNES/Star Fox 2 (Japan) (Beta).zip").distinct, ["Prototype"]);
eq("article", parseRomName("./DC/Next Tetris, The - On-Line Edition (USA).chd").base, "The Next Tetris - On-Line Edition");
eq("stored GoodTools title", parseRomName("./x/Tetrisphere.z64", "Tetrisphere U !").base, "Tetrisphere");
eq("not a code: Street Fighter II", parseRomName("./x/a.zip", "Street Fighter II").base, "Street Fighter II");
eq("aftermarket kept", parseRomName("./GB/Hermano (World) (v1.1) (Aftermarket) (Unl).gb").version, "1.1");
eq("disc outside brackets", parseRomName("./DC/Shenmue Disc 2.chd").disc, 2);
eq("norm", normTitle("The Legend of Zelda: A Link to the Past"), "legend of zelda a link to the past");

eq("store demo", parseRomName("./DC/Aero Dancing (Japan) (Tentou Taikenban).chd").distinct, ["Demo"]);
eq("compilation", parseRomName("./A26/Space War (32 in 1).bin").distinct, ["Compilation"]);

// Grouping
const lib = [
  g("./SNES/Super Metroid (Japan, USA) (En,Ja).zip"),
  g("./SNES/Super Metroid (Europe) (En,Fr,De).zip"),
  g("./SNES/Super Metroid (USA) [h1].zip"),
  g("./SNES/Super Metroid (Japan) (Beta).zip"),
  g("./PSX/Final Fantasy VII (USA) (Disc 1).chd", "psx"),
  g("./PSX/Final Fantasy VII (USA) (Disc 2).chd", "psx"),
  g("./PSX/Final Fantasy VII (USA) (Disc 3).chd", "psx"),
  g("./PSX/Final Fantasy VII (Europe) (Disc 1).chd", "psx"),
  g("./GBA/Final Fantasy VI Advance (USA).gba", "gba"),
  g("./SNES/Final Fantasy VI (Japan).zip"),
  g("./SNES/Final Fantasy III (USA) (Rev 1).zip"),
  g("./SNES/Final Fantasy III (USA).zip"),
  g("./GB/Tetris (World) (Rev 1).gb", "gb"),
  g("./GB/Tetris (Japan) (En).gb", "gb"),
  g("./GENESIS/Tetris.zip", "genesis"),
  g("./SNES/Donkey Kong Country (USA).zip"),
  g("./Copy/Donkey Kong Country (USA).zip", "snes", { boxArt: "/x.png" }),
  g("./SNES/Donkey Kong Country 2 - Diddy's Kong Quest (USA).zip"),
  g("./GBA/Pokemon - Fire Red Version (USA).gba", "gba"),
  g("./GBA/Pokemon - Leaf Green Version (USA).gba", "gba"),
  { id: "mame1", title: "Metal Slug", relativePath: "./NEOGEO/mslug.zip", platform: "neogeo" },
  { id: "mame2", title: "Metal Slug 2", relativePath: "./NEOGEO/mslug2.zip", platform: "neogeo" },
];
const groups = groupGames(lib);
const find = (t, p) => groups.filter((x) => x.title === t && (!p || x.plat === p));
eq("Super Metroid: one game for the retail copies", find("Super Metroid").length, 3);
eq("Super Metroid retail: 2 versions", find("Super Metroid").find((x) => !x.kind.length).versions.length, 2);
eq("Super Metroid prefers USA", versionLabel(find("Super Metroid").find((x) => !x.kind.length).primary), "Japan, USA · En, Ja");
eq("hack apart", find("Super Metroid").some((x) => x.kind.includes("Modified")), true);
eq("beta apart", find("Super Metroid").some((x) => x.kind.includes("Prototype")), true);
const ff7 = find("Final Fantasy VII", "psx")[0];
eq("FF7: one game", find("Final Fantasy VII", "psx").length, 1);
eq("FF7: 2 versions (USA, Europe)", ff7.versions.length, 2);
eq("FF7 USA: 3 discs in order", ff7.versions[0].games.map((x) => parseRomName(x.relativePath).disc), [1, 2, 3]);
eq("FF7 starts on disc 1", parseRomName(ff7.primary.relativePath).disc, 1);
eq("FF VI on GBA and SNES stay apart", groups.filter((x) => /^Final Fantasy VI( Advance)?$/.test(x.title)).length, 2);
eq("FF III: latest revision first", find("Final Fantasy III")[0].versions.length, 2);
eq("Tetris GB one game, Genesis another", [find("Tetris", "gb").length, find("Tetris", "genesis").length], [1, 1]);
eq("same file twice: one version, the copy with art", find("Donkey Kong Country")[0].versions[0].primary.relativePath, "./Copy/Donkey Kong Country (USA).zip");
eq("DKC 2 is its own game", find("Donkey Kong Country 2 - Diddy's Kong Quest").length, 1);
eq("Fire Red and Leaf Green apart", groups.filter((x) => /Pokemon/.test(x.title)).length, 2);
eq("arcade titles from the set's stored title", [find("Metal Slug").length, find("Metal Slug 2").length], [1, 1]);
eq("display title", displayTitle(g("./N64/Mike Piazza_s Strike Zone (U) [!].z64", "n64")), "Mike Piazza s Strike Zone");
eq("group key", groupKey(g("./SNES/Super Metroid (Europe).zip")), "snes|super metroid");

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
