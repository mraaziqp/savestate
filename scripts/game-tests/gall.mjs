// Every game on the test host, in the browser player inside the app:
// opens from its tile, the core starts and draws, keys and a controller reach
// it, the menu opens from the keyboard and from the controller (Select+Start),
// Exit to Library returns to Gaming, and the library can be moved through with
// a controller afterwards.
import { browser, login, wait } from "./cdp.mjs";
const UA = process.env.UA || "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
const only = process.argv[2] ? process.argv[2].split(",") : null;
const b = await browser({ ua: UA });
// A virtual controller the page and EmulatorJS both read through navigator.getGamepads().
await b.send("Page.addScriptToEvaluateOnNewDocument", { source: `
  (()=>{const mk=()=>({id:"Xbox 360 Controller (XInput STANDARD GAMEPAD)",index:0,connected:true,mapping:"standard",timestamp:0,
    buttons:Array.from({length:17},()=>({pressed:false,touched:false,value:0})),axes:[0,0,0,0]});
  window.__pad=mk();window.__padOn=false;
  const real=navigator.getGamepads?navigator.getGamepads.bind(navigator):()=>[];
  navigator.getGamepads=()=>window.__padOn?[Object.assign({},window.__pad,{timestamp:performance.now()}),null,null,null]:real();
  window.__padSet=(btns,on)=>{for(const k of btns){window.__pad.buttons[k]={pressed:on,touched:on,value:on?1:0}}};})();` });
const pad = async (btns, hold = 160) => { await b.ev(`window.__padSet(${JSON.stringify(btns)},true)`); await wait(hold); await b.ev(`window.__padSet(${JSON.stringify(btns)},false)`); await wait(160); };
// The game's own picture (EmulatorJS's screenshot of the core's frame): how much of it isn't black, and a fingerprint.
const frame = () => b.ev(`(async()=>{try{const d=await window.EJS_emulator.gameManager.screenshot();const bm=await createImageBitmap(new Blob([d],{type:"image/png"}));
  const c=new OffscreenCanvas(bm.width,bm.height);const x=c.getContext("2d");x.drawImage(bm,0,0);const p=x.getImageData(0,0,bm.width,bm.height).data;
  let lit=0,h=0;for(let i=0;i<p.length;i+=16){const v=p[i]+p[i+1]+p[i+2];if(v>40)lit++;h=(h*31+v)|0}return {w:bm.width,h:bm.height,lit:+(lit/(p.length/16)).toFixed(3),hash:h}}catch(e){return {err:String(e).slice(0,80)}}})()`);

await b.size(1280, 800);
const tok = await login("member1");
await b.signIn(tok, "library");
const games = (await (await fetch("http://localhost:3111/api/games", { headers: { Authorization: "Bearer " + tok } })).json());
const list = (games.games ?? games).filter((g) => !String(g.relativePath).startsWith("./demo")).filter((g) => !only || only.some((o) => g.title.startsWith(o)));
const results = [];
for (const g of list) {
  const r = { game: g.title, platform: g.platform, core: g.coreId };
  b.log.length = 0;
  try {
    await b.ev(`location.href="/?tab=library"`); await wait(6000);
    r.tile = await b.press(g.title);
    if (!r.tile) { r.viaAll = await b.press("All " + (games.games ?? games).length.toLocaleString() + " games") || await b.press("All Games"); await wait(4500); r.tile = await b.press(g.title) || await b.ev(`(()=>{const e=[...document.querySelectorAll("button,[role=button]")].find(e=>e.getBoundingClientRect().width>0&&e.innerText.includes(${JSON.stringify(g.title)}));if(!e)return false;e.scrollIntoView({block:"center"});e.click();return true})()`); }
    await wait(2500);
    r.playButton = await b.press("Play in this browser");
    let started = false;
    for (let i = 0; i < 60 && !started; i++) { await wait(1000); started = !!(await b.ev("!!window.EJS_emulator?.started")); }
    r.started = started;
    r.ejsCore = await b.ev("window.EJS_core");
    const errText = await b.ev(`([...document.querySelectorAll(".ejs_error_text")].map(e=>e.innerText).join(" ")||"").slice(0,160)`);
    if (errText) r.emuMessage = errText;
    if (started) {
      await wait(6000);
      const f1 = await frame();
      r.frame = f1;
      // Keyboard: Start (Enter) and A (Z in this player) a few times.
      for (const [k, c, kc] of [["Enter", "Enter", 13], ["z", "KeyZ", 90], ["Enter", "Enter", 13], ["z", "KeyZ", 90]]) { await b.key(k, c, kc, 150); await wait(700); }
      await wait(2500);
      const f2 = await frame();
      r.changedAfterKeys = f1.hash !== f2.hash;
      r.litAfterKeys = f2.lit;
      await b.shot(`ga-${g.platform}-${g.title.replace(/\W+/g, "_").slice(0, 20)}`);
      // Keyboard menu: Escape opens, Escape again closes (resume).
      await b.key("Escape", "Escape", 27); await wait(1200);
      r.menuByKeyboard = /Exit to Library/.test(await b.text());
      await b.press("Resume Game"); await wait(1000);
      r.menuClosed = !/Resume Game/.test(await b.text());
      // Controller: plug it in, play a little, then Select+Start for the menu.
      await b.ev("window.__padOn=true;window.dispatchEvent(new Event('gamepadconnected'))"); await wait(1500);
      await pad([9]); await wait(800); await pad([0]); await wait(800);
      await pad([8, 9], 300); await wait(1500);
      r.menuByController = /Exit to Library/.test(await b.text());
      if (r.menuByController) {
        // Down to "Exit to Library" (the 5th entry), then A.
        for (let i = 0; i < 4; i++) await pad([13]);
        await pad([0]); await wait(3000);
      } else {
        await b.press("Exit to Library"); await wait(3000);
      }
      r.exited = !(await b.ev("!!document.querySelector('.fixed.z-\\\\[200\\\\]') && !!window.EJS_emulator?.started")) && /My games/.test(await b.text());
      r.canvasLeft = await b.ev("document.querySelectorAll('canvas').length");
      // Back in the library: the controller moves the focus.
      const f0 = await b.ev("document.activeElement?.innerText?.slice(0,30)||document.activeElement?.tagName");
      await pad([15]); await wait(400); await pad([15]); await wait(400); await pad([13]); await wait(600);
      const fA = await b.ev("document.activeElement?.innerText?.slice(0,30)||document.activeElement?.tagName");
      const ring = await b.ev("!!document.querySelector('[data-gp-focus], .gp-focus, .nx-gp-focus, :focus-visible')");
      r.libraryPadNav = { before: f0, after: fA, focusVisible: ring };
      await b.ev("window.__padOn=false");
    }
  } catch (e) { r.error = String(e?.message ?? e).slice(0, 200); }
  r.problems = [...new Set(b.log)].filter((l) => !/savestates\/[^/]+\/cloud|\/api\/savefile\/|sw\.js|reclassify|device-info|active-displays/.test(l)).slice(0, 6);
  results.push(r);
  console.log(JSON.stringify(r));
}
b.close();
process.exit(0);
