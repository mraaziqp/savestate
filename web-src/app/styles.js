// Styles for the screens in this module (sign-in, welcome, plans, setup
// guide). Shipped with the module because the app's compiled Tailwind only
// contains the classes the lost sources used. Everything is scoped under .nxa.
export const CSS = `
.nxa{--bg:var(--nx-bg);--panel:var(--nx-surf);--panel2:var(--nx-surf);--line:rgb(var(--nx-w) / .13);--text:rgb(var(--nx-w));--dim:rgb(var(--nx-w) / .78);
  --faint:rgb(var(--nx-w) / .7);--acc:var(--nx-acc);--acc2:var(--nx-acc2);--hot:var(--nx-fill);--ok:var(--nx-ok);--warn:var(--nx-warn);--bad:var(--nx-bad);
  color:var(--text);font-family:var(--font-sans);font-size:15px;line-height:1.5;-webkit-font-smoothing:antialiased;text-align:left}
.nxa *{box-sizing:border-box}
.nxa h1,.nxa h2,.nxa h3,.nxa p{margin:0}
.nxa button{font:inherit;color:inherit;cursor:pointer}
.nxa button:disabled{cursor:default;opacity:.55}
.nxa a{color:var(--acc);text-decoration:none}
.nxa a:hover{text-decoration:underline}
.nxa :focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.nxa-dim{color:var(--dim)}
.nxa-faint{color:var(--faint)}
.nxa-row{display:flex;align-items:center;gap:10px}
.nxa-wrap{flex-wrap:wrap}
.nxa-grow{flex:1;min-width:0}
.nxa-spin{animation:nxaSpin .8s linear infinite}
@keyframes nxaSpin{to{transform:rotate(360deg)}}
@keyframes nxaRise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}

.nxa-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 18px;border-radius:calc(var(--nx-r)*.7);border:1px solid var(--line);
  background:rgba(255,255,255,.08);font-weight:600;font-size:14px;white-space:nowrap;transition:background .15s,border-color .15s,transform .1s}
.nxa-btn:hover:not(:disabled){background:rgba(255,255,255,.12);border-color:rgba(255,255,255,.2)}
.nxa-btn:active:not(:disabled){transform:scale(.98)}
.nxa-btn.primary{background:var(--nx-fill);border-color:transparent;color:var(--nx-on)}
.nxa-btn.primary:hover:not(:disabled){filter:brightness(1.08);background:var(--nx-fill)}
.nxa-btn.big{padding:13px 20px;font-size:15px;border-radius:14px;width:100%}
.nxa-btn.sm{min-height:38px;padding:0 13px;font-size:13px}
.nxa-btn.danger{color:var(--bad);border-color:rgba(251,113,133,.3)}
.nxa-btn.danger:hover:not(:disabled){background:rgba(251,113,133,.12)}
.nxa-btn.ok{color:var(--ok);border-color:rgba(52,211,153,.35);background:rgba(52,211,153,.1)}
.nxa-link{background:none;border:0;padding:0;color:var(--acc);font-weight:700;font-size:13px}
.nxa-link:hover{text-decoration:underline}

.nxa-field{display:flex;flex-direction:column;gap:6px}
.nxa-field>label,.nxa-label{font-size:12px;font-weight:700;color:var(--dim)}
.nxa-field>label i{font-style:normal;font-weight:500;color:var(--faint)}
.nxa-input{width:100%;padding:12px 14px;border-radius:12px;border:1px solid var(--line);background:rgba(0,0,0,.32);color:var(--text);
  font:inherit;font-size:15px;outline:0;transition:border-color .15s,box-shadow .15s}
.nxa-input::placeholder{color:var(--faint)}
.nxa-input:focus{border-color:var(--acc);box-shadow:0 0 0 3px rgba(34,211,238,.16)}
.nxa-input.bad{border-color:var(--bad)}
.nxa-input.sm{padding:8px 10px;font-size:13px;border-radius:9px}
select.nxa-input{appearance:none;padding-right:28px;background-image:linear-gradient(45deg,transparent 50%,var(--dim) 50%),linear-gradient(135deg,var(--dim) 50%,transparent 50%);
  background-position:calc(100% - 15px) 55%,calc(100% - 10px) 55%;background-size:5px 5px;background-repeat:no-repeat}
select.nxa-input option{background:var(--nx-surf);color:rgb(var(--nx-w))}
.nxa-inwrap{position:relative}
.nxa-inwrap .nxa-input{padding-right:44px}
.nxa-eye{position:absolute;right:6px;top:50%;transform:translateY(-50%);background:none;border:0;padding:8px;color:var(--dim);border-radius:8px;display:flex}
.nxa-eye:hover{color:var(--text)}
.nxa-hint{font-size:12px;color:var(--faint);display:flex;align-items:center;gap:6px;min-height:16px}
.nxa-hint.ok{color:var(--ok)}
.nxa-hint.bad{color:var(--bad)}
.nxa-hint.warn{color:var(--warn)}
.nxa-meter{display:flex;gap:4px;margin-top:2px}
.nxa-meter i{flex:1;height:4px;border-radius:4px;background:rgba(255,255,255,.1);transition:background .2s}
.nxa-note{display:flex;gap:10px;align-items:flex-start;padding:11px 13px;border-radius:12px;font-size:13px;border:1px solid var(--line);background:rgba(255,255,255,.04)}
.nxa-note.bad{color:var(--bad);background:rgba(251,113,133,.1);border-color:rgba(251,113,133,.3)}
.nxa-note.ok{color:var(--ok);background:rgba(52,211,153,.09);border-color:rgba(52,211,153,.3)}
.nxa-note.warn{color:var(--warn);background:rgba(251,191,36,.08);border-color:rgba(251,191,36,.28)}
.nxa-note svg{flex:none;margin-top:1px}

/* sign-in */
.nxa-auth{display:flex;flex-direction:column;gap:16px;animation:nxaRise .25s ease}
.nxa-auth.card{padding:28px;border-radius:22px;border:1px solid var(--line);background:linear-gradient(180deg,rgba(255,255,255,.06),rgba(255,255,255,.02));
  box-shadow:0 24px 64px rgba(0,0,0,.5);backdrop-filter:blur(18px)}
.nxa-auth h2{font-size:22px;font-weight:700;letter-spacing:-.01em}
.nxa-auth form{display:flex;flex-direction:column;gap:14px}
.nxa-tabs{display:flex;padding:4px;gap:4px;border-radius:13px;background:rgba(0,0,0,.35);border:1px solid var(--line)}
.nxa-tabs button{flex:1;padding:9px 10px;border:0;border-radius:10px;background:none;font-weight:700;font-size:13px;color:var(--dim)}
.nxa-tabs button.on{background:rgba(255,255,255,.12);color:var(--text)}
.nxa-auth-foot{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:13px}

/* welcome */
.nxa-welcome{position:fixed;inset:0;z-index:5000;overflow:auto;background:var(--nx-bgimg),var(--nx-bg)}
.nxa-welcome-in{min-height:100%;display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:56px;align-items:center;
  max-width:1120px;margin:0 auto;padding:48px 28px}
.nxa-brand{display:flex;align-items:center;gap:12px;font-weight:700;letter-spacing:.14em;font-size:13px;text-transform:uppercase}
.nxa-brand span{width:38px;height:38px;border-radius:12px;display:grid;place-items:center;color:var(--nx-on);background:var(--nx-fill);letter-spacing:0}
.nxa-welcome h1{font-size:clamp(30px,4.4vw,50px);line-height:1.08;font-weight:600;letter-spacing:-.03em;margin:26px 0 14px;
  font-family:var(--nx-display)}
.nxa-welcome-lede{font-size:17px;color:var(--dim);max-width:460px}
.nxa-points{display:grid;gap:14px;margin-top:30px;max-width:460px}
.nxa-point{display:flex;gap:14px;align-items:flex-start}
.nxa-point>span{flex:none;width:38px;height:38px;border-radius:11px;display:grid;place-items:center;background:rgba(255,255,255,.06);border:1px solid var(--line);color:var(--acc)}
.nxa-point b{display:block;font-size:14.5px}
.nxa-point p{font-size:13px;color:var(--dim)}
.nxa-welcome-side{width:100%;max-width:430px;justify-self:end}
.nxa-welcome-links{display:flex;gap:18px;justify-content:center;margin-top:18px;font-size:13px;flex-wrap:wrap}
@media (max-width:860px){
  .nxa-welcome-in{grid-template-columns:1fr;gap:28px;padding:28px 18px 40px}
  .nxa-welcome-side{justify-self:stretch;max-width:none}
  .nxa-points{display:none}
  .nxa-welcome h1{margin-top:18px}
}

/* pages */
.nxa-page{width:100%;max-width:1180px;margin:0 auto;padding:0 0 56px;display:flex;flex-direction:column;gap:var(--nx-gap)}
.nxa-card{border:1px solid var(--nx-cardline);border-radius:var(--nx-r);background:var(--nx-card);box-shadow:var(--nx-cardshadow);-webkit-backdrop-filter:var(--nx-cardblur);backdrop-filter:var(--nx-cardblur);padding:var(--nx-pad)}
.nxa-card h3{font-size:18px;font-weight:600}
.nxa-card-head{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap;margin-bottom:14px}
.nxa-sub{font-size:13px;color:var(--dim);margin-top:3px}
.nxa-seg{display:inline-flex;padding:4px;gap:4px;border-radius:12px;background:rgba(0,0,0,.35);border:1px solid var(--line);flex-wrap:wrap}
.nxa-seg button{padding:8px 14px;border:0;border-radius:9px;background:none;font-weight:700;font-size:13px;color:var(--dim);display:flex;align-items:center;gap:7px}
.nxa-seg button.on{background:rgba(255,255,255,.12);color:var(--text)}
.nxa-pill{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:700;border:1px solid var(--line);color:var(--dim);white-space:nowrap}
.nxa-pill.ok{color:var(--ok);border-color:rgba(52,211,153,.35);background:rgba(52,211,153,.08)}
.nxa p,.nxa small{overflow-wrap:anywhere}
@media (max-width:640px){.nxa-pill{white-space:normal;max-width:100%}}
.nxa-pill.warn{color:var(--warn);border-color:rgba(251,191,36,.35);background:rgba(251,191,36,.08)}
.nxa-pill.acc{color:var(--acc);border-color:rgba(34,211,238,.35);background:rgba(34,211,238,.08)}
.nxa-pill.bad{color:var(--bad);border-color:rgba(251,113,133,.35);background:rgba(251,113,133,.08)}
.nxa-count{min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:var(--bad);color:#fff;font-size:11px;font-weight:700;display:inline-grid;place-items:center}

/* the pages of a section */
.nxa-bar{display:flex;gap:26px;border-bottom:1px solid var(--line);overflow-x:auto;scrollbar-width:none;position:relative}
.nxa-bar::-webkit-scrollbar{display:none}
.nxa-bar button{flex:none;background:none;border:0;padding:0 0 2px;min-height:46px;font-size:15px;font-weight:500;color:var(--dim);border-bottom:2px solid transparent}
.nxa-bar button:hover{color:var(--text)}
.nxa-bar button[aria-current]{color:var(--text);font-weight:600;border-color:var(--acc)}
.nxa-bar :focus-visible{outline-offset:-3px!important}
.hm-app{display:flex;gap:14px;align-items:center;flex-wrap:wrap}.hm-app>span:nth-child(2){flex:1;min-width:200px}.hm-app b{display:block}.hm-app-acts{display:flex;gap:14px;align-items:center;flex-wrap:wrap}
@media (max-width:640px){.nx-pm-tabs{flex-wrap:wrap;overflow:visible}.nxa-bar{flex-wrap:wrap;gap:0 20px;overflow:visible}.nxa-bar button{min-height:40px;font-size:14px}}

/* home */
.hm h1,.hm h2{font-family:var(--nx-display);font-weight:600;letter-spacing:-.02em}
.hm{gap:calc(var(--nx-gap)*1.4)}
.hm-hero{position:relative;overflow:hidden;border-radius:calc(var(--nx-r)*1.35);min-height:340px;display:flex;align-items:flex-end;background:var(--nx-card);border:1px solid var(--nx-cardline);box-shadow:var(--nx-cardshadow)}
.hm-art{position:absolute;inset:0;background:var(--nx-art) center 60%/cover;animation:nxFade .6s ease both}
@media(max-width:900px){.hm-art{background-image:var(--nx-art-sm,var(--nx-art))}}
.hm-art::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,rgb(var(--nx-bgc) / .92),rgb(var(--nx-bgc) / .74) 45%,rgb(var(--nx-bgc) / .05) 78%),linear-gradient(0deg,rgb(var(--nx-bgc) / .6),transparent 50%)}
.hm-in{position:relative;padding:clamp(20px,3vw,40px);width:min(100%,560px)}
.hm-in h1{font-size:clamp(28px,3.6vw,44px);line-height:1.1;overflow-wrap:anywhere}
.hm-in>p{font-size:17px;color:rgb(var(--nx-w) / .88);margin-top:8px}
.hm-acts{display:flex;gap:12px;flex-wrap:wrap;margin-top:22px;min-height:50px}.hm-acts .nxa-btn.big{width:auto;min-height:50px;padding:0 24px}
.hm-meter{margin-top:22px;max-width:360px}
.hm-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;margin-bottom:14px}.hm-head h2{font-size:20px}.hm-head .nxa-link{min-height:32px;font-weight:500;font-size:14px}
.hm-two{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:calc(var(--nx-gap)*1.4)}
.hm-show{position:relative;max-height:290px;display:grid;place-items:center;width:100%;aspect-ratio:21/10;border:0;padding:0;border-radius:var(--nx-r);overflow:hidden;background:var(--nx-surf);text-align:left}
.hm-show>svg{align-self:start;margin-top:min(13%,60px);opacity:.7}
.hm-show>img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.hm-show>img.hm-blur{filter:blur(22px) saturate(1.2) brightness(.85);transform:scale(1.15)}.hm-show>img.hm-poster{inset:14px auto 14px 14px;width:auto;height:calc(100% - 28px);aspect-ratio:2/3;border-radius:calc(var(--nx-r)*.6);box-shadow:0 10px 30px rgb(0 0 0 / .45)}.hm-show:has(.hm-poster){container-type:size}.hm-show:has(.hm-poster) .hm-cap{padding-left:calc((100cqh - 28px)*2/3 + 30px);background:linear-gradient(90deg,transparent,rgb(6 7 18 / .5) 40%,rgb(6 7 18 / .75)),linear-gradient(0deg,rgb(6 7 18 / .85),transparent);inset:0;align-content:end}
.hm-cap{position:absolute;inset:auto 0 0;padding:56px 20px 18px;background:linear-gradient(0deg,rgb(6 7 18 / .92),rgb(6 7 18 / .6) 55%,transparent);display:grid;gap:3px}
.hm-cap b{font-family:var(--nx-display);font-size:20px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hm-cap i,.hm-cap u{display:block;height:5px;border-radius:5px}.hm-cap i{background:rgb(255 255 255 / .28);margin-top:8px}.hm-cap u{background:#fff}
.hm-more{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,140px));gap:12px;margin-top:12px}
.hm-more button{display:block;align-self:start;border:0;background:none;padding:0;text-align:left;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hm-more span,.hm-games button>span:first-child{display:grid;place-items:center;overflow:hidden;border-radius:calc(var(--nx-r)*.6);background:var(--nx-surf)}
.hm-more span{aspect-ratio:2/3;margin-bottom:6px}.hm-more small{display:block;font-size:12px}.hm-more img,.hm-games img{width:100%;height:100%;object-fit:cover}
.hm-games{display:grid;gap:12px}.hm-games button{display:flex;align-items:center;gap:16px;border:0;background:none;padding:0;text-align:left;border-radius:calc(var(--nx-r)*.6)}
.hm-games button>span:first-child{width:112px;height:84px;flex:none}.hm-games b,.hm-go b{display:block;font-weight:600;font-size:16px}
.hm-pics{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:8px}
.hm-gos{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:var(--nx-gap)}
.hm-go{display:flex;align-items:center;gap:18px;text-align:left;min-height:96px}.hm-go>span{flex:1}.hm-go>svg:first-child{color:var(--acc)}
.hm-side{display:none;width:100%;text-align:left;border:0;background:rgb(var(--nx-w) / .06);border-radius:calc(var(--nx-r)*.8);padding:12px 14px}
@media(min-width:768px){.hm-side{display:block}}
@media(max-width:640px){.hm-art::after{background:linear-gradient(0deg,rgb(var(--nx-bgc) / .95),rgb(var(--nx-bgc) / .78) 60%,rgb(var(--nx-bgc) / .25))}.hm-acts .nxa-btn.big{flex:1 1 100%}.hm-pics{grid-template-columns:repeat(3,minmax(0,1fr))}.hm-more{grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}.hm-more button{font-size:12px}}

/* plans */
.nxa-tiers{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:16px}
.nxa-tier{position:relative;border:1px solid var(--line);border-radius:var(--nx-r);padding:22px;background:var(--nx-card);display:flex;flex-direction:column;gap:14px}
.nxa-tier.current{border-color:var(--tc,var(--acc));box-shadow:0 0 0 1px var(--tc,var(--acc)) inset,0 18px 50px rgba(0,0,0,.35)}
.nxa-tier-name{font-size:18px;font-weight:700;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.nxa-tier-name i{width:10px;height:10px;border-radius:99px;background:var(--tc,var(--acc))}
.nxa-price{font-size:30px;font-weight:700;letter-spacing:-.02em}
.nxa-price small{font-size:13px;font-weight:600;color:var(--dim);letter-spacing:0}
.nxa-list{list-style:none;margin:0;padding:0;display:grid;gap:8px;font-size:13px}
.nxa-list li{display:flex;gap:8px;align-items:flex-start}
.nxa-list li svg{flex:none;margin-top:2px;color:var(--ok)}
.nxa-list li.off{color:var(--faint)}
.nxa-list li.off svg{color:var(--faint)}

/* tables */
.nxa-scroll{overflow-x:auto;margin:0 -4px;padding:0 4px}
.nxa-table{width:100%;border-collapse:collapse;font-size:13px}
.nxa-table th{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--faint);padding:8px 10px;text-align:left;white-space:nowrap}
.nxa-table td{padding:10px;border-top:1px solid var(--line);vertical-align:middle}
.nxa-table th.c,.nxa-table td.c{text-align:center}
.nxa-table tr.group td{border-top:0;padding-top:16px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--acc)}
.nxa-check{width:20px;height:20px;accent-color:var(--nx-acc);cursor:pointer}
.nxa-check:disabled{opacity:.3;cursor:default}
.nxa-switch{position:relative;width:38px;height:22px;border-radius:99px;border:0;background:rgba(255,255,255,.16);padding:0;transition:background .15s;flex:none}
.nxa-switch::after{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:99px;background:#fff;transition:transform .15s}
.nxa-switch.on{background:var(--acc)}
.nxa-switch.on::after{transform:translateX(16px)}
.nxa-form{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.nxa-form .wide{grid-column:1/-1}
.nxa-user{display:flex;align-items:center;gap:10px;min-width:150px}
.nxa-avatar{width:30px;height:30px;border-radius:99px;display:grid;place-items:center;font-weight:700;font-size:12px;color:var(--nx-on);background:var(--nx-fill);flex:none}

/* locked tab + setup guide */
.nxa-locked{display:flex;flex-direction:column;align-items:center;text-align:center;gap:14px;padding:56px 20px;max-width:520px;margin:0 auto;animation:nxaRise .25s ease}
.nxa-locked>span{width:64px;height:64px;border-radius:20px;display:grid;place-items:center;background:rgba(255,255,255,.06);border:1px solid var(--line);color:var(--warn)}
.nxa-locked h2{font-size:22px;font-weight:700}
.nxa-gate-on ~ *{display:none !important}
.nxa-steps{counter-reset:nxa;display:grid;gap:12px}
.nxa-step{counter-increment:nxa;display:flex;gap:14px;align-items:flex-start}
.nxa-step::before{content:counter(nxa);flex:none;width:28px;height:28px;border-radius:99px;display:grid;place-items:center;font-weight:700;font-size:13px;
  background:var(--nx-fill);color:var(--nx-on)}
.nxa-step>div>b{display:block}
/* The app's base CSS makes every svg a block; icons inside text stay inline. */
.nxa p svg,.nxa a svg,.nxa span svg,.nxa li svg{display:inline-block;vertical-align:-2px}
.nxa-step p{font-size:13px;color:var(--dim);margin-top:2px}
.nxa-sys{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.nxa-sys button{display:flex;flex-direction:column;gap:3px;align-items:flex-start;padding:11px 13px;border-radius:13px;border:1px solid var(--line);background:rgba(255,255,255,.03);text-align:left}
.nxa-sys button:hover{background:rgba(255,255,255,.08)}
.nxa-sys button.on{border-color:var(--acc);background:rgba(34,211,238,.08)}
.nxa-sys button b{font-size:13.5px}
.nxa-sys button small{font-size:11px;color:var(--faint)}
.nxa-kv{display:grid;grid-template-columns:130px 1fr;gap:8px 14px;font-size:13px}
.nxa-kv dt{color:var(--faint);font-weight:700}
.nxa-kv dd{margin:0;min-width:0}
.nxa-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.08);word-break:break-all}
.nxa-files{display:grid;gap:8px}
.nxa-file{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:11px;border:1px solid var(--line);background:rgba(0,0,0,.2);font-size:13px}
.nxa-file small{display:block;color:var(--faint);font-size:11.5px;margin-top:2px;word-break:break-all}
.nxa-progress{height:8px;border-radius:8px;background:rgba(255,255,255,.08);overflow:hidden}
.nxa-progress i{display:block;height:100%;border-radius:8px;background:linear-gradient(var(--nx-acc),var(--nx-acc));transition:width .4s}
.nxa-progress.moving i{background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.22) 0 8px,transparent 8px 16px),linear-gradient(var(--nx-acc),var(--nx-acc));background-size:22px 22px,100% 100%;animation:nxaFlow .8s linear infinite}
.nxa-progress.stuck i{background:linear-gradient(90deg,#f87171,#fb923c)}
.nxa-progress.slow i{background:linear-gradient(90deg,#fbbf24,#f59e0b)}
.nxa-progress.idle{background-image:repeating-linear-gradient(135deg,rgba(255,255,255,.05) 0 6px,transparent 6px 12px)}
@keyframes nxaFlow{to{background-position:22px 0,0 0}}
@keyframes nxaPulse{0%,100%{box-shadow:0 0 0 0 rgba(52,211,153,.6)}50%{box-shadow:0 0 0 6px rgba(52,211,153,0)}}
.nxa-state{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;padding:3px 9px;border-radius:999px;border:1px solid}
.nxa-state i{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block}
.nxa-state.move{color:#34d399;border-color:rgba(52,211,153,.35);background:rgba(52,211,153,.08)}.nxa-state.move i{animation:nxaPulse 1.4s ease-out infinite}
.nxa-state.slow{color:#fbbf24;border-color:rgba(251,191,36,.35);background:rgba(251,191,36,.08)}
.nxa-state.stuck{color:#f87171;border-color:rgba(248,113,113,.4);background:rgba(248,113,113,.1)}
.nxa-state.wait,.nxa-state.pause{color:#94a3b8;border-color:rgba(148,163,184,.3);background:rgba(148,163,184,.06)}
.nxa-files{margin:6px 0 0;padding:0;list-style:none;font-size:12px;color:var(--faint,#8a93a6)}
.nxa-files li{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (prefers-reduced-motion:reduce){.nxa-progress.moving i,.nxa-state.move i{animation:none}}
.nxa-who{position:fixed;inset:0;z-index:5000;display:grid;place-items:center;padding:24px 16px;background:var(--nx-bgimg),var(--nx-bg);overflow:auto}
.nxa-who-in{display:grid;justify-items:center;gap:28px;max-width:900px;width:100%}
.nxa-who-in h1{margin:0;font-size:clamp(26px,5vw,44px);font-weight:700;letter-spacing:-.02em}
.nxa-who-grid{display:flex;flex-wrap:wrap;justify-content:center;gap:22px}
.nxa-who-tile{display:grid;justify-items:center;gap:10px;background:none;border:0;color:var(--dim);font-weight:700;font-size:15px;cursor:pointer;padding:6px;border-radius:18px}
.nxa-who-name{display:flex;align-items:center;gap:6px}
.nxa-who-tile:hover,.nxa-who-tile:focus-visible{color:var(--text)}
.nxa-who-tile:hover .nxa-who-av,.nxa-who-tile:focus-visible .nxa-who-av{outline:3px solid #fff;outline-offset:3px;transform:scale(1.04)}
.nxa-who-av{display:inline-grid;place-items:center;border-radius:22%;flex:none;color:#fff;font-weight:700;box-shadow:0 10px 30px rgba(0,0,0,.45);transition:transform .15s}
.nxa-who-pin{display:grid;justify-items:center;gap:14px;text-align:center;max-width:420px;width:100%}
.nxa-who-pin h2,.nxa-who-pin h3{margin:0}
.nxa-who-chip{position:fixed;right:16px;bottom:16px;z-index:4500;display:flex;align-items:center;gap:10px;padding:6px 6px 6px 8px;border-radius:14px;background:rgba(21,23,42,.92);border:1px solid var(--line);box-shadow:0 12px 34px rgba(0,0,0,.5);backdrop-filter:blur(8px);font-size:13px}
.nxa-who-chip span{display:grid;line-height:1.2}
.nxa-who-chip small{color:var(--faint);font-size:11px}
.nxa-who-pick{width:38px;height:38px;border-radius:10px;border:1px solid var(--line);background:rgba(0,0,0,.25);font-size:20px;cursor:pointer}
.nxa-who-pick.on{border-color:var(--acc);background:rgba(34,211,238,.15)}
.nxa-who-dot{width:24px;height:24px;border-radius:50%;border:2px solid transparent;cursor:pointer}
.nxa-who-dot.on{border-color:#fff}
.nxa-who-card{border-left:4px solid var(--pc,var(--acc))}
@media (max-width:767px){.nxa-who-chip{bottom:76px;right:10px}}
@media (max-width:640px){.nxa-row{flex-wrap:wrap}}
@media (max-width:640px){.nxa-kv{grid-template-columns:1fr;gap:2px 0}.nxa-kv dd{margin-bottom:8px}.nxa-card{padding:16px}}
`;
