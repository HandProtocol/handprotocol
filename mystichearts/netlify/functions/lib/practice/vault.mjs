// The sign-in page of a practice preview: a vault door with a number pad. Only a gate in practice sends it, and only then
// is its script named in the policy header (../../land3d.mjs). The live site's sign-in page is not built here.
//
// It is the ordinary sign-in page underneath: the same script runs first, with the emailed link, the invite's form and
// a host's own longer code, all kept in #ways. VAULT_JS runs after it, on the same page, and uses its send() and goIn().
export const VAULT_JS = `
(() => {
  const vault = $('vault'), ways = $('ways'), say = $('say'), dots = $('dots'), pad = $('pad'), who = $('who'), names = $('names'), MAX = 10;
  let code = '', busy = false;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const face = (on) => { vault.hidden = !on; ways.hidden = on; };
  face(!invite && !t);
  const draw = (told) => {
    dots.replaceChildren(...Array.from(code, () => document.createElement('i')));
    $('count').textContent = told ? (code.length === 1 ? '1 number entered' : code.length + ' numbers entered') : '';
  };
  const tell = (text, bad) => { say.textContent = text; vault.classList.toggle('bad', !!bad); };
  const add = (more) => { if (busy || !who.hidden) return; if (code.length + more.length > MAX) return tell('That is longer than any code here.', true); code += more; tell(''); draw(true); };
  const clear = () => { if (busy || !who.hidden) return; code = ''; tell('Cleared.'); draw(); };
  const wrong = (text) => { code = ''; draw(); tell(text, true); const d = $('door'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); };
  const back = () => { who.hidden = true; pad.hidden = false; code = ''; draw(); };
  const ask = (list) => {
    names.replaceChildren(...list.map((name, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'name'; b.textContent = name; b.addEventListener('click', () => enter(i)); return b; }));
    pad.hidden = true; who.hidden = false; tell('The code is right. Tap your name.'); names.firstChild.focus();
  };
  const open = () => { tell('The code is right. Opening.'); document.body.classList.add('unlocked'); setTimeout(goIn, still.matches ? 380 : 2350); };
  function enter(i) {
    if (busy) return; if (!code) return tell('Press the numbers of your code first.', true);
    busy = true; tell('Checking.');
    send('/3dland/api/enter', 'PUT', i === undefined ? { code } : { code, who: i }).then((r) => {
      if (r.ok && r.body.names) { busy = false; return ask(r.body.names); }
      if (r.ok) return open();
      busy = false; back(); wrong(r.body.error || 'Something went wrong. Try again in a moment.');
    }).catch(() => { busy = false; tell(LOST, true); });
  }
  // A press by hand leaves the focus where it is, so Enter on a keyboard afterwards sends the code and does not press the last number again.
  pad.addEventListener('mousedown', (ev) => ev.preventDefault());
  pad.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; if (b.id === 'clear') clear(); else if (b.id === 'go') enter(); else add(b.textContent); });
  $('notme').addEventListener('click', () => { if (!busy) { back(); tell(''); } });
  addEventListener('keydown', (ev) => {
    if (vault.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (/^[0-9]$/.test(ev.key)) { if (!ev.repeat) add(ev.key); }
    else if (ev.key === 'Backspace') { ev.preventDefault(); if (!busy && who.hidden && code) { code = code.slice(0, -1); tell(''); draw(true); } }
    else if (ev.key === 'Escape' || ev.key === 'Delete') clear();
    else if (ev.key === 'Enter' && who.hidden && !ev.target.closest('button')) enter();
  });
  addEventListener('paste', (ev) => {
    if (vault.hidden) return; const text = (ev.clipboardData.getData('text') || '').replace(/[\\s-]/g, '');
    if (!/^[0-9]+$/.test(text)) return tell('Only numbers open this door.', true);
    if (!busy && who.hidden) { code = ''; add(text); }
  });
  $('bymail').addEventListener('click', () => { face(false); $('lost').click(); });
  $('bylong').addEventListener('click', () => { face(false); show('host'); $('c').focus(); });
  $('tovault').addEventListener('click', () => { face(true); tell(''); $('title').focus(); });
})();
`;

// Everything is measured in --d, the width of the door; a key is never under 48px.
const VAULT_CSS = `
body.v{display:grid;align-content:center;justify-items:stretch;padding:clamp(10px,2.5dvh,28px) 0 24px;height:auto;min-height:100%;overflow-x:hidden}
.v main{max-width:none;--d:max(316px,min(100vw - 20px,100dvh - 270px,430px))}
#vault{display:grid;justify-items:center}#vault[hidden]{display:none}
.v h1{text-align:center;font-size:clamp(1.55rem,4.2dvh,2.2rem);margin:0 0 clamp(8px,1.8dvh,20px);outline:0}
#ways,.foot{max-width:24rem;margin:0 auto;padding:0 24px}.foot{text-align:center}
#ways h2{font-weight:400;font-size:1.7rem;margin:0 0 .6rem}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#door{position:relative;width:var(--d);height:var(--d);perspective:calc(var(--d)*2.6);transform-origin:50% 52%}
#door svg{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible}
.jamb{filter:drop-shadow(0 10px 16px rgba(44,58,34,.32))}
.leaf{position:absolute;inset:3%;transform-origin:0 50%;transform-style:preserve-3d}
.edge,.steel,.wheel,.plate{position:absolute;border-radius:50%}
.edge{inset:0;background:#59614f;transform:translateZ(-9px);box-shadow:0 0 0 1px #3d4536}
.steel{inset:0;background:radial-gradient(circle,transparent 60%,rgba(44,58,34,.28) 70%,transparent 71%),conic-gradient(from 20deg,#eef0e8,#a9b09f 9%,#dfe2d8 19%,#8f9785 31%,#e6e9e0 43%,#a3aa98 54%,#f2f3ed 64%,#98a08e 77%,#d5d9cd 88%,#eef0e8);box-shadow:inset 0 0 0 1px #6d7563,inset 0 0 0 4px rgba(255,255,255,.35)}
.wheel{inset:0}
.plate{inset:6.4%;display:grid;place-items:center;background:radial-gradient(circle at 36% 20%,rgba(255,255,255,.6),transparent 46%),radial-gradient(circle,transparent 62%,rgba(44,58,34,.3)),repeating-radial-gradient(circle,rgba(44,58,34,.05) 0 1px,transparent 1px 3px),conic-gradient(from 20deg,#dfe2d8,#aab19f 9%,#d3d7cb 19%,#9aa28f 31%,#dcdfd5 43%,#a6ad9b 54%,#e4e7de 64%,#9da592 77%,#cdd2c4 88%,#dfe2d8);box-shadow:inset 0 2px 7px rgba(22,30,17,.5),0 0 0 1px #4d5544}
#pad,#who{display:grid;justify-items:center}#pad[hidden],#who[hidden]{display:none}
.show{display:flex;align-items:center;justify-content:center;gap:calc(var(--d)*.009);width:calc(var(--d)*.29);height:calc(var(--d)*.08);margin-bottom:calc(var(--d)*.014);box-sizing:border-box;padding:0 5px;border-radius:6px;background:#161e11;border:1.5px solid #c79a3b;box-shadow:inset 0 2px 5px #000}
.show i{flex:0 1 calc(var(--d)*.025);min-width:0;aspect-ratio:1;border-radius:50%;background:#f3cf7f;box-shadow:0 0 6px rgba(243,207,127,.65)}
.bad .show{border-color:#e2704d}
.keys{display:grid;grid-template-columns:repeat(3,auto);gap:calc(var(--d)*.005)}
.keys button{width:calc(var(--d)*.152);height:calc(var(--d)*.152);min-width:48px;min-height:48px;margin:0;padding:0;border-radius:50%;border:1.5px solid #1f2a18;background:radial-gradient(circle at 40% 24%,#5c7a43,#44602f 42%,#2c3a22);color:#f8f2e4;font:400 calc(var(--d)*.068)/1 Georgia,'Times New Roman',serif;box-shadow:inset 0 1px 1px rgba(255,255,255,.3),0 2px 3px rgba(22,30,17,.4);touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
.keys button:active{background:#2c3a22;transform:scale(.95)}
.keys #clear,.keys #go{font:600 max(12px,calc(var(--d)*.036))/1 system-ui,sans-serif}
.keys #clear{background:radial-gradient(circle at 40% 24%,#fffdf7,#f8f2e4 50%,#ddd3b9);color:#2c3a22}
.keys #go{background:radial-gradient(circle at 40% 28%,#e9c676,#c79a3b 60%,#ad8229);border-color:#6f5216;color:#1f2a18}
.v .plate button:focus-visible{outline:3px solid #fffdf7;outline-offset:-1px;box-shadow:0 0 0 5px #161e11;z-index:1}
#who{gap:10px;width:62%}#who p{margin:0;font-size:1.35rem}#names{display:grid;gap:10px;width:100%}
#who .name{margin:0;min-height:52px;font:400 1.25rem Georgia,'Times New Roman',serif}
#who .link{min-height:48px;font-size:1rem}
#say{font:1rem/1.4 system-ui,sans-serif;text-align:center;min-height:2.8em;margin:clamp(8px,1.6dvh,16px) 0 0;padding:0 20px;box-sizing:border-box;max-width:26rem}
.bad #say{color:#8a2f16;font-weight:600}
.v .small .link{min-height:48px;padding:.7rem 0}
#veil{position:fixed;inset:0;background:#f8f2e4;opacity:0;pointer-events:none;z-index:5}
.shake{animation:shake .42s ease-out}
@keyframes shake{15%,55%{transform:translateX(-7px)}35%,75%{transform:translateX(6px)}100%{transform:none}}
.unlocked{overflow:hidden}.unlocked .plate{pointer-events:none;animation:away .26s ease-in both}
.unlocked .wheel{animation:turn .85s .16s cubic-bezier(.5,0,.25,1) both}
.unlocked .pins{animation:away .3s .72s both}
.unlocked .leaf{animation:swing 1.05s 1s cubic-bezier(.45,.05,.3,1) both}
.unlocked #door{animation:into .85s 1.5s cubic-bezier(.6,0,.8,.6) both}
.unlocked #veil{animation:veil .4s 1.9s ease-in both}
.unlocked h1,.unlocked #say,.unlocked .foot{animation:away .3s 1.4s both}
@keyframes away{to{opacity:0}}
@keyframes turn{to{transform:rotate(225deg)}}
@keyframes swing{to{transform:rotateY(-112deg)}}
@keyframes into{to{transform:scale(3.4)}}
@keyframes veil{to{opacity:1}}
@media (prefers-reduced-motion:reduce){
.shake,.unlocked *{animation:none!important}.keys button:active{transform:none}
.unlocked #veil{opacity:1;transition:opacity .32s linear}}
`;

const around = (n, at) => Array.from({ length: n }, (_, i) => `<g transform="rotate(${(360 / n) * i + at} 200 200)">`);
const JAMB = `<svg class="jamb" viewBox="0 0 400 400" aria-hidden="true"><defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f8f2e4"/><stop offset=".62" stop-color="#f1d79a"/><stop offset="1" stop-color="#d9ad52"/></linearGradient>
<clipPath id="hole"><circle cx="200" cy="200" r="186"/></clipPath></defs>
<circle cx="200" cy="200" r="199" fill="#2c3a22"/><circle cx="200" cy="200" r="194" fill="none" stroke="#c79a3b" stroke-width="1.6"/>
<g clip-path="url(#hole)"><path fill="url(#sky)" d="M0 0h400v400H0z"/><circle cx="286" cy="128" r="22" fill="#fffdf7"/>
<path fill="#8c9c6c" d="M0 236q90-44 190-20t210-26v210H0z"/><path fill="#64794a" d="M0 262q120-26 230-8t170-14v160H0z"/>
<path fill="#2c3a22" d="M96 184l104-56 104 56v6H96z"/><path fill="#fffaf0" d="M108 190h184v76H108z"/><path fill="#2c3a22" d="M184 206h32v60h-32z"/><path fill="#f3cf7f" d="M188 210h24v56h-24z"/>
<path fill="#e5b655" stroke="#2c3a22" stroke-width="3" d="M124 208h40v30h-40zM236 208h40v30h-40z"/><path stroke="#2c3a22" stroke-width="2" d="M144 208v30M256 208v30"/>
<path fill="#e9d9ae" d="M188 266h24l74 134H114z"/><path fill="#44602f" d="M0 310q70-22 150 4l-34 86H0zM400 300q-80-14-152 12l38 88h114z"/>
<circle cx="200" cy="200" r="186" fill="none" stroke="#161e11" stroke-opacity=".45" stroke-width="9"/></g>
<g fill="#8f9785" stroke="#2c3a22" stroke-width="1.5"><rect x="3" y="118" width="13" height="42" rx="5"/><rect x="3" y="240" width="13" height="42" rx="5"/></g></svg>`;
const WHEEL = `<svg viewBox="0 0 376 376" aria-hidden="true"><defs><linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f0d08a"/><stop offset=".45" stop-color="#c79a3b"/><stop offset="1" stop-color="#8f6a1f"/></linearGradient></defs>
<g transform="translate(-12 -12)">${around(4, 45).map((g) => `${g}<rect x="193" y="34" width="14" height="150" rx="5" fill="url(#brass)" stroke="#6f5216"/></g>`).join('')}
<circle cx="200" cy="200" r="169" fill="none" stroke="#6f5216" stroke-width="11"/><circle cx="200" cy="200" r="169" fill="none" stroke="url(#brass)" stroke-width="9"/>
${around(8, 22.5).map((g) => `${g}<rect x="182" y="22.500" width="36" height="16" rx="8" fill="url(#brass)" stroke="#6f5216"/></g>`).join('')}
<circle cx="200" cy="200" r="42" fill="url(#brass)" stroke="#6f5216"/><circle cx="200" cy="200" r="26" fill="#44602f" stroke="#f0d08a" stroke-width="2"/></g></svg>`;
const BOLTS = `<svg viewBox="0 0 376 376" aria-hidden="true"><g transform="translate(-12 -12)" fill="#79816e" stroke="#4d5544">${around(16, 0).map((g) => `${g}<circle cx="200" cy="18.500" r="3.400"/></g>`).join('')}</g>
<g class="pins" transform="translate(-12 -12)" fill="url(#brass)" stroke="#6f5216">${[60, 90, 120].map((a) => `<rect x="194" y="5" width="12" height="11" rx="2" transform="rotate(${a} 200 200)"/>`).join('')}</g></svg>`;

export const vaultPage = ({ style, forms, script }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Private page | Mystic Hearts</title>
<style>${style}${VAULT_CSS}</style></head><body class="v"><main>
<section id="vault" aria-labelledby="title"><h1 id="title" tabindex="-1">Enter your code</h1>
<div id="door">${JAMB}<div class="leaf"><div class="edge"></div><div class="steel"></div>${BOLTS}<div class="wheel">${WHEEL}</div>
<div class="plate"><div id="pad" role="group" aria-label="Number pad"><div class="show" id="dots" aria-hidden="true"></div>
<div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button">${n}</button>`).join('')}<button type="button" id="clear">Clear</button><button type="button">0</button><button type="button" id="go">Enter</button></div></div>
<div id="who" role="group" aria-labelledby="whose" hidden><p id="whose">Who is it?</p><div id="names"></div><button type="button" class="link" id="notme">Start again</button></div></div></div></div>
<p id="say" role="status"></p><p class="sr" id="count" role="status"></p>
<p class="small foot">No code? <button type="button" class="link" id="bymail">Get a sign-in link by email</button><br>Made a longer code? <button type="button" class="link" id="bylong">Use it here</button></p></section>
<div id="ways" hidden><h2>Another way in</h2><p id="line"></p>
${forms}
<p class="small"><button type="button" class="link" id="tovault">Back to the vault door</button></p></div>
<p class="small foot" id="waiting" role="status"></p></main><div id="veil"></div>
<script>${script}</script><script>${VAULT_JS}</script></body></html>`;
