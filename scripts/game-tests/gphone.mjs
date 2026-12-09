// A phone (390x844, touch): open a game, check the on-screen pad, tap Start/A, leave the game.
import { browser, login, wait } from "./cdp.mjs";
const b = await browser({ touch: true, ua: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36" });
await b.size(390, 844, true);
const title = process.argv[2] || "Super Mario Land";
const r = { title };
await b.signIn(await login("member1"), "library"); await wait(3000);
r.tile = await b.press(title);
if (!r.tile) { await b.press("All 10 games"); await wait(4000); r.tile = await b.ev(`(()=>{const e=[...document.querySelectorAll("button,[role=button]")].find(e=>e.getBoundingClientRect().width>0&&e.innerText.includes(${JSON.stringify(title)}));if(!e)return false;e.scrollIntoView({block:"center"});e.click();return true})()`); }
await wait(2500);
r.buttons = (await b.ev(`[...document.querySelectorAll("button")].filter(e=>e.getBoundingClientRect().width>0).map(e=>e.innerText.trim().split("\\n")[0]).filter(s=>/play|stream|install/i.test(s))`));
r.play = await b.press("Play on this phone") || await b.press("Play in this browser");
for (let i = 0; i < 40; i++) { await wait(1000); if (await b.ev("!!window.EJS_emulator?.started")) { r.startedAfter = i; break; } }
await wait(5000);
r.sideScroll = await b.ev("document.documentElement.scrollWidth > innerWidth + 2");
r.touchPad = await b.ev(`(()=>{const v=document.querySelector(".ejs_virtualGamepad_parent, [class*=virtualGamepad], .nx-touch, [data-touch-pad]");if(!v)return null;const r=v.getBoundingClientRect();return {cls:String(v.className).slice(0,60),w:Math.round(r.width),h:Math.round(r.height),shown:getComputedStyle(v).display!=="none"}})()`);
// Tap the on-screen buttons labelled START and A, if present.
const tap = async (label) => {
  const p = await b.ev(`(()=>{const e=[...document.querySelectorAll("#ejs-game-container *")].find(e=>e.children.length===0&&e.textContent.trim().toUpperCase()===${JSON.stringify(label)}&&e.getBoundingClientRect().width>0);if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  if (!p) return false;
  await b.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: p.x, y: p.y, id: 1, radiusX: 5, radiusY: 5, force: 1 }] }); await wait(400);
  await b.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await wait(500);
  return true;
};
const shot = () => b.ev(`(async()=>{try{const d=await window.EJS_emulator.gameManager.screenshot();let h=0;for(const v of d)h=(h*31+v)|0;return h}catch(e){return String(e).slice(0,60)}})()`);
r.rotatePrompt = /Rotate your device/.test(await b.ev("document.body.innerText"));
await b.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 200, y: 300, id: 1 }] }); await wait(100); await b.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await wait(1000);
r.rotateGone = !/Rotate your device/.test(await b.ev("document.body.innerText"));
const h1 = await shot();
r.found = await b.ev(`[...document.querySelectorAll("#ejs-game-container *")].filter(e=>e.children.length===0&&/^(start|a)$/i.test(e.textContent.trim())).map(e=>e.tagName+"."+String(e.className).slice(0,40)+" "+Math.round(e.getBoundingClientRect().y))`);
r.overlay = await b.ev(`(()=>{const e=document.elementFromPoint(200,700);let p=e;const chain=[];for(let i=0;i<4&&p;i++){chain.push(p.tagName+"."+String(p.className).slice(0,70)+" ["+(p.innerText||"").slice(0,60).replace(/\\n/g,"/")+"] op="+getComputedStyle(p).opacity+" bg="+getComputedStyle(p).backgroundColor);p=p.parentElement}return chain})()`);
r.atPoint = await b.ev(`[...document.querySelectorAll(".b_start,.b_a")].map(e=>{const r=e.getBoundingClientRect();const t=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return e.className.split(" ").pop()+" -> "+(t===e?"itself":t?.tagName+"."+String(t?.className).slice(0,50)+" pe="+getComputedStyle(e).pointerEvents)})`);
await b.ev(`window.__tl=[];for(const t of ["touchstart","pointerdown","mousedown"])document.addEventListener(t,e=>window.__tl.push(t+":"+String(e.target.className).slice(0,30)),true)`);
r.tapStart = await tap("START"); await wait(1500); r.tapA = await tap("A"); await wait(1500); r.tapStart2 = await tap("START"); await wait(3000);
r.events = await b.ev("window.__tl");
r.frameBytes = [h1, await shot()];
await b.shot("phone-" + title.replace(/\W+/g, "_"));
// Leaving: the player's top bar has a menu / close control for touch users.
r.topButtons = await b.ev(`[...document.querySelectorAll(".fixed.z-\\\\[200\\\\] button")].filter(e=>e.getBoundingClientRect().width>0&&e.getBoundingClientRect().y<80).map(e=>(e.innerText.trim()||e.title||e.getAttribute("aria-label")||"?").slice(0,30))`);
r.exitTapped = await b.ev(`(()=>{const e=[...document.querySelectorAll("button")].find(e=>(e.title||e.getAttribute("aria-label")||"").startsWith("Exit to library"));if(!e)return false;e.click();return true})()`); await wait(3000);
r.backInLibrary = !(await b.ev("!!window.EJS_emulator?.started")) && /My games/.test(await b.ev("document.body.innerText"));
r.sideScrollAfter = await b.ev("document.documentElement.scrollWidth > innerWidth + 2");
b.close(); console.log(JSON.stringify(r, null, 1)); process.exit(0);
