// Every theme, mode and accent (awkward custom ones too) must stay readable. Run after editing themes.js or theme-look.js.
import {THEMES,ACCENTS} from "../web-src/app/themes.js";import {resolve,look,contrast,mix} from "../web-src/app/theme-look.js";
let n=0,low=[];const hex=t=>"#"+t.split(" ").map(x=>(+x).toString(16).padStart(2,"0")).join("");
const acc=["theme",...Object.keys(ACCENTS),"#000000","#ffffff","#ffff00","#0000ff","#808080","#ff0000","#00ff00","#123456"];
for(const theme in THEMES)for(const mode of ["dark","light"])for(const accent of acc)for(const bg of ["atmospheric","off"]){const v=look(resolve({theme,mode,accent,bg})).vars,ink=hex(v["--nx-w"]);n++;
 const T=[["accent/page",v["--nx-acc"],v["--nx-bg"]],["accent/card",v["--nx-acc"],v["--nx-surf"]],["accent2/page",v["--nx-acc2"],v["--nx-bg"]],["button",v["--nx-on"],v["--nx-fill"]],["text",ink,v["--nx-bg"]],["faint",mix(v["--nx-bg"],ink,.68),v["--nx-bg"]],["faint/card",mix(v["--nx-surf"],ink,.68),v["--nx-surf"]],["on dark",v["--nx-dacc"],"#141628"],["ok",v["--nx-ok"],v["--nx-surf"]],["bad",v["--nx-bad"],v["--nx-surf"]],["warn",v["--nx-warn"],v["--nx-surf"]]];
 for(const [k,a,b] of T){const c=contrast(a,b);if(c<4.5)low.push([theme,mode,accent,bg,k,c.toFixed(2)].join(" "))}}
console.log(`${n} looks, ${low.length} below 4.5:1`, low.slice(0, 8));
process.exit(low.length ? 1 : 0);
