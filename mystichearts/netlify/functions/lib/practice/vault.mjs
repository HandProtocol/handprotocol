// The sign-in page when the two short numbers are set (a practice preview, or LAND3D_SIMPLE on the live site): a pop-up book (book.mjs) that opens, and a vault door with a number pad that
// spins out of the paper house in it. Only then is its script named in the policy header (../../land3d.mjs).
//
// Three steps on the door: the email (it says whose account, and is written down; nothing is sent to it), the number,
// and, the first time an email is seen, what to call them. No step is a <form>: the script underneath shows and hides
// every form of the page by its own rules.
//
// It is the ordinary sign-in page underneath: the same script runs first, with the emailed link, the invite's form and
// a host's own longer code, all kept in #ways. VAULT_JS runs after it, on the same page, and uses its send() and goIn().
//
// VAULT_HEAD runs in the head, before anything is painted. It says two things on <html>: data-theme, the look last chosen
// on the page behind this door (viewer/theme.js keeps it, same key, same address; dark when none is), and data-open, how
// the book opens: "full" once in a browser session, "short" after that, "none" for less motion and for a link that skips
// the vault. At "none" nothing moves and all is in its place; the script ends every opening by setting it.
import { BOOK, BOOK_CSS, DEFS, MARK, TUNNEL, WORDS } from './book.mjs';

export const VAULT_HEAD = `
(() => {
  const root = document.documentElement, kept = (at, key) => { try { return window[at].getItem(key); } catch { return null; } };
  const look = kept('localStorage', 'mh-theme') === 'light' ? 'light' : 'dark';
  root.dataset.theme = look; document.querySelector('meta[name="theme-color"]').content = look === 'light' ? '#eeeef6' : '#161723';
  root.dataset.open = matchMedia('(prefers-reduced-motion: reduce)').matches || /invite=/.test(location.hash) || /[?&]t=/.test(location.search) ? 'none' : kept('sessionStorage', 'mh-book') ? 'short' : 'full';
})();
`;
export const VAULT_JS = `
(() => {
  const vault = $('vault'), ways = $('ways'), say = $('say'), dots = $('dots'), pad = $('pad'), mailstep = $('mailstep'), namestep = $('namestep'), em = $('em'), nm = $('nm'), MAX = 10;
  let code = '', busy = false;
  const step = (on) => { for (const el of [mailstep, pad, namestep]) el.hidden = el !== on; $('fix').hidden = on === mailstep; };
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const root = document.documentElement, moving = () => root.dataset.open !== 'none', settle = () => {
    root.dataset.open = 'none'; const left = document.querySelector('.c-left .l'); if (left) document.querySelector('.c-right .lie').append(left);   // see BOOK
  };
  const face = (on) => { settle(); vault.hidden = !on; ways.hidden = on; };
  if (invite || t) face(false);
  else if (moving()) {   // the opening ends by itself, or at the first tap or key; whatever that tap or key was for still counts
    try { sessionStorage.setItem('mh-book', '1'); } catch { /* a blocked store: it opens in full each time */ }
    const over = setTimeout(settle, 4000);
    Promise.all(vault.getAnimations({ subtree: true }).map((a) => a.finished)).then(settle, settle).finally(() => clearTimeout(over));
    addEventListener('keydown', settle, { capture: true, once: true });
    addEventListener('pointerdown', (ev) => {
      if (!moving()) return;
      const key = ev.target.closest('.keys button,.step button,.step input'), box = key && key.tagName === 'INPUT'; settle(); if (!key) return;
      if (!box) key.click();   // now: the key is about to jump to its place from under the finger, and the browser's own click would miss it
      const all = ['mousedown', 'click'], twice = (e) => { if (e.isTrusted) { e.stopPropagation(); e.preventDefault(); } }; for (const n of all) addEventListener(n, twice, true);
      addEventListener('pointerup', () => { if (box) key.focus(); setTimeout(() => { for (const n of all) removeEventListener(n, twice, true); if (box) key.focus(); }, 60); }, { once: true });
    }, { capture: true, once: true });
  } else settle();
  // The book leans a little towards a mouse. One transform, and only when the mouse moves.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches && !still.matches) {
    const tilts = document.querySelectorAll('.tilt'); let next = 0;
    addEventListener('pointermove', (ev) => { if (next || moving() || vault.hidden) return; next = requestAnimationFrame(() => { next = 0; const lean = 'rotateX(' + ((.5 - ev.clientY / innerHeight) * 5).toFixed(2) + 'deg) rotateY(' + ((ev.clientX / innerWidth - .5) * 9).toFixed(2) + 'deg)'; for (const el of tilts) el.style.transform = lean; }); });
  }
  const draw = (told) => {
    dots.replaceChildren(...Array.from(code, () => document.createElement('i')));
    $('count').textContent = told ? (code.length === 1 ? '1 number entered' : code.length + ' numbers entered') : '';
  };
  const tell = (text, bad) => { say.textContent = text; vault.classList.toggle('bad', !!bad); };
  const add = (more) => { if (busy || pad.hidden) return; if (code.length + more.length > MAX) return tell('That is longer than any code here.', true); code += more; tell(''); draw(true); };
  const clear = () => { if (busy || pad.hidden) return; code = ''; tell('Cleared.'); draw(); };
  const wrong = (text) => { code = ''; draw(); tell(text, true); const d = $('door'); d.classList.remove('shake'); void d.offsetWidth; d.classList.add('shake'); };
  const toMail = () => { code = ''; draw(); step(mailstep); em.focus(); };
  const toPad = () => {
    if (busy) return; em.value = em.value.trim(); if (!em.value || !em.checkValidity()) { tell('Enter your email, like name@example.com.', true); return em.focus(); }
    em.blur(); step(pad); code = ''; draw(); tell('Now the number you were given.');
  };
  const askName = (say) => { step(namestep); tell(say || 'Welcome. One more thing.', !!say); nm.focus(); };
  const open = () => { settle(); tell('The code is right. Opening.'); document.body.classList.add('unlocked'); setTimeout(goIn, still.matches ? 380 : 2350); };
  function enter(name) {
    if (busy) return; if (!code) return tell('Press the numbers of your code first.', true);
    busy = true; tell('Checking.');
    send('/3dland/api/enter', 'PUT', name === undefined ? { email: em.value, code } : { email: em.value, code, name }).then((r) => {
      if (r.ok && r.body.name) { busy = false; return askName(r.body.say); }
      if (r.ok) return open();
      busy = false; step(pad); wrong(r.body.error || 'Something went wrong. Try again in a moment.');
    }).catch(() => { busy = false; tell(LOST, true); });
  }
  const sendName = () => { if (!nm.value.trim()) { tell('Enter your name.', true); return nm.focus(); } enter(nm.value); };
  $('next').addEventListener('click', toPad); $('namego').addEventListener('click', sendName);
  // A press by hand leaves the focus where it is, so Enter on a keyboard afterwards sends the code and does not press the last number again.
  pad.addEventListener('mousedown', (ev) => ev.preventDefault());
  pad.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (!b) return; if (b.id === 'clear') clear(); else if (b.id === 'go') enter(); else add(b.textContent); });
  $('edit').addEventListener('click', () => { if (!busy) { toMail(); tell(''); } });
  addEventListener('keydown', (ev) => {
    if (vault.hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.target === em || ev.target === nm) { if (ev.key === 'Enter' && !ev.isComposing && !ev.repeat) { ev.preventDefault(); ev.target === em ? toPad() : sendName(); } return; }
    if (pad.hidden) return;
    if (/^[0-9]$/.test(ev.key)) { if (!ev.repeat) add(ev.key); }
    else if (ev.key === 'Backspace') { ev.preventDefault(); if (!busy && code) { code = code.slice(0, -1); tell(''); draw(true); } }
    else if (ev.key === 'Escape' || ev.key === 'Delete') clear();
    else if (ev.key === 'Enter' && !ev.target.closest('button')) enter();
  });
  addEventListener('paste', (ev) => {
    if (vault.hidden || pad.hidden) return; const text = (ev.clipboardData.getData('text') || '').replace(/[\\s-]/g, '');
    if (!/^[0-9]+$/.test(text)) return tell('Only numbers open this door.', true);
    if (!busy) { code = ''; add(text); }
  });
  $('bymail').addEventListener('click', () => { face(false); $('lost').click(); });
  $('bylong').addEventListener('click', () => { face(false); show('host'); $('c').focus(); });
  $('tovault').addEventListener('click', () => { face(true); tell(''); $('title').focus({ preventScroll: true }); });
})();
`;

// --d is the width of the vault, --w of the open book. An upright screen has the vault standing on the front of the book;
// a wide one has it beside the book. A key is never under 44px.
const VAULT_CSS = `
html{--bg:#161723;--ink:#f6f5ff;--soft:#c3c4d7;--line:#414252;--card:#282936;--field:#191a25;--edge:#8586a0;--acc:#a6a5ff;--fill:#5752ba;--on:#fff;--bad:#ffc4b9;--focus:#e9e8ff;
--f1:#e4e3ff;--f2:#a6a5ff;--f3:#6f6bd6;--cloth:#2a2b3d;--weave:#ffffff0c;--groove:#0a0a1859;--rimline:#6a69a8;--leaf1:#8f8db0;--leaf2:#dcdaee;--glow:#7a5a9a4d;--under:#05050eb3;
--jamb:#20212e;--steel:#34354a;--steel2:#282936;--plate:#1d1e2b;--key:#363850;--key2:#2b2c40;--keyline:#55577a;--well:#0f101a;--tick:#7c7bb8;color-scheme:dark}
html[data-theme=light]{--bg:#eeeef6;--ink:#191a25;--soft:#4b4c61;--line:#d3d4e1;--card:#fff;--field:#fff;--acc:#5752ba;--bad:#8f1f1a;--focus:#3d389b;
--f1:#a19eff;--f2:#6a65d0;--f3:#4a45a8;--cloth:#fbfbff;--weave:#191a250b;--groove:#5752ba2e;--rimline:#a9a8d6;--leaf1:#b9b8cf;--leaf2:#fff;--glow:#c9a0c94d;--under:#33335a59;
--jamb:#dcdcee;--steel:#fff;--steel2:#e6e6f3;--plate:#fbfbff;--key:#fff;--key2:#eeeef8;--keyline:#a9aac6;--well:#eeeef6;--tick:#8482cc;color-scheme:light}
body.v{display:block;height:auto;min-height:100%;padding:0;background:var(--bg);color:var(--ink);font:16px/1.5 Inter,system-ui,sans-serif;overflow-x:hidden}
.v main{max-width:none;min-height:100dvh;display:grid;align-content:center;overflow:clip}
#vault{--d:clamp(290px,42dvh,min(100vw - 24px,460px));--w:clamp(200px,(100dvh - var(--d) - 192px)*1.62,min(86vw,820px));--sh:calc(var(--w)*.62);--top:calc(var(--w)*.2);--cx:0px;--cy:calc(var(--d)*.42);--k:1.5;--rx:38deg;--fx:0px;--fy:calc(var(--d)*-.56);--ix:0px;
display:grid;grid-template:"title" "scene" "door" "say" "foot"/100%;justify-items:center;padding:6px 0}#vault[hidden]{display:none}
.v h1{grid-area:title;width:min(68vw,calc(var(--d)*.76));margin:0;outline:0;position:relative;z-index:2}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#fly{grid-area:door;position:relative;z-index:1;width:var(--d);height:var(--d)}
#fly::before{content:'';position:absolute;inset:-3% -7% -11%;background:radial-gradient(closest-side,var(--under) 74%,transparent)}
#door{position:absolute;inset:0;perspective:calc(var(--d)*2.6)}
#coin{position:absolute;inset:0;transform-style:preserve-3d}
#coin svg{position:absolute;inset:0;width:100%;height:100%;display:block;overflow:visible}.jamb,.rear,.edge,.steel,.wheel,#coin svg{pointer-events:none}
.jamb,.rear{position:absolute;inset:0;border-radius:50%;background:var(--jamb);transform:translateZ(-12px);box-shadow:inset 0 0 0 1.5px var(--f2)}
.rear{transform:translateZ(-13px) rotateY(180deg);background:linear-gradient(150deg,var(--steel),var(--steel2))}
.leaf{position:absolute;inset:3.500%;transform-origin:0 50%;transform-style:preserve-3d}
.edge,.steel,.wheel,.plate{position:absolute;border-radius:50%}
.edge{inset:0;background:var(--rimline);transform:translateZ(-8px)}
.steel{inset:0;background:linear-gradient(150deg,var(--steel),var(--steel2) 70%);box-shadow:inset 0 0 0 1px var(--keyline)}
.wheel{inset:0}
.plate{inset:5.500%;transform:translateZ(1px);display:grid;place-items:center;background:linear-gradient(160deg,var(--plate),var(--jamb));box-shadow:0 3px 10px rgba(5,5,14,.45),0 0 0 1px var(--keyline)}
.ticks{fill:none;stroke:var(--tick);stroke-width:1.6}.ticks2{fill:none;stroke:url(#foil);stroke-width:3}.ring{fill:none;stroke:url(#foil);stroke-width:5.5}.ringe{fill:none;stroke:#0a0a18;stroke-opacity:.3;stroke-width:8}
.nob{fill:url(#foil);stroke:var(--jamb);stroke-width:1.5}.hinge{fill:var(--steel);stroke:var(--keyline);stroke-width:1.5}.pins rect{fill:url(#foil)}
#pad,.step{display:grid;justify-items:center}#pad[hidden],.step[hidden],#fix[hidden]{display:none}
.show{display:flex;align-items:center;justify-content:center;gap:calc(var(--d)*.012);width:calc(var(--d)*.36);height:calc(var(--d)*.08);margin-bottom:calc(var(--d)*.016);box-sizing:border-box;padding:0 6px;border-radius:99px;background:var(--well);box-shadow:inset 0 0 0 1px var(--keyline)}
.show:empty::before{content:'Enter your code';font-size:clamp(12px,calc(var(--d)*.034),15px);color:var(--soft);white-space:nowrap}
.show i{flex:0 1 calc(var(--d)*.026);min-width:0;aspect-ratio:1;border-radius:50%;background:var(--acc)}
.bad .show{box-shadow:inset 0 0 0 2px var(--bad)}
.keys{display:grid;grid-template-columns:repeat(3,auto);gap:calc(var(--d)*.007) calc(var(--d)*.014)}
.keys button{width:calc(var(--d)*.152);height:calc(var(--d)*.152);min-width:44px;min-height:44px;margin:0;padding:0;border-radius:50%;border:0;background:linear-gradient(var(--key),var(--key2));color:var(--ink);font:450 calc(var(--d)*.062)/1 Inter,system-ui,sans-serif;box-shadow:0 0 0 1px var(--keyline),0 2px 4px rgba(5,5,14,.35);touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent}
.keys button:active{background:var(--acc);color:var(--bg);transform:scale(.94)}
.keys #clear,.keys #go{font:600 max(12.500px,calc(var(--d)*.036))/1 Inter,system-ui,sans-serif}
.keys #clear{background:none;box-shadow:none;color:var(--soft)}
.keys #go{background:var(--fill);color:var(--on);box-shadow:0 0 0 1px var(--f2),0 2px 4px rgba(5,5,14,.35)}
.v button:focus-visible,.v input:focus-visible{outline:3px solid var(--focus);outline-offset:2px;z-index:1}
.step{gap:10px;width:70%}.step label{margin:0;text-align:center;font-size:1.15rem;font-weight:550}
.step input{min-height:48px;padding:.6rem .8rem;text-align:center;font:1rem Inter,system-ui,sans-serif}
.step button{margin:0;min-height:48px;background:var(--fill);color:var(--on);font:600 1.05rem Inter,system-ui,sans-serif}
#say{grid-area:say;display:grid;place-content:center;text-align:center;font-size:1rem;line-height:1.35;min-height:2.7em;margin:4px 0 0;padding:0 16px;box-sizing:border-box;max-width:27rem}
.bad #say{color:var(--bad);font-weight:600}
.v .small{font-size:.94rem;opacity:1;color:var(--soft)}
#vault .foot{grid-area:foot;margin:0;text-align:center;display:flex;flex-wrap:wrap;justify-content:center;column-gap:22px}.foot span{white-space:nowrap}
.v .small .link{min-height:44px;padding:.5rem 0;font-size:inherit;color:var(--ink);text-decoration-color:var(--acc);text-underline-offset:.2em}
#ways{box-sizing:border-box;width:100%;max-width:27rem;margin:0 auto;padding:24px}#waiting{text-align:center;margin:0}
#ways h2{font-weight:550;letter-spacing:-.03em;font-size:1.7rem;margin:0 0 .6rem}
.v input{background:var(--field);border-color:var(--edge);color:var(--ink)}
.v form button,.v .name{background:var(--fill);color:var(--on);font-family:Inter,system-ui,sans-serif}
.v label{font-family:inherit}.v #note{font-family:inherit}
#veil{position:fixed;inset:0;background:var(--bg);opacity:0;pointer-events:none;z-index:5}
@media (min-aspect-ratio:1/1){
#vault{--d:clamp(290px,47dvh,min(31vw,460px));--w:min(53vw,(100dvh - 40px)*1.12,1100px);--sh:calc(var(--w)*.74);--top:calc(var(--w)*.2);--cx:calc(var(--d)*.5 + 1vw);--cy:calc(var(--w)*-.13);--k:1.16;--rx:28deg;--fx:calc(var(--d)*-.5 - var(--w)*.53);--fy:calc(var(--w)*.21);--ix:calc(var(--w)*-.5 - 1vw);
grid-template:"scene ." 1fr "scene title" "scene door" "scene say" "scene foot" "scene ." 1fr/var(--w) var(--d);justify-content:center;align-items:center;column-gap:2vw;padding:0}
.v h1{width:calc(var(--d)*.86);margin-bottom:calc(var(--d)*.05)}#vault .foot{display:grid}}
@media (min-aspect-ratio:1/1) and (max-height:520px){
#vault{--d:clamp(280px,76dvh,320px);--w:min(100vw - var(--d) - 70px,(100dvh - 66px)*1.22);--k:.95;--cy:0px;grid-template:"scene title" "scene door" "foot say"/1fr var(--d);column-gap:10px;padding:0 14px 0 8px}
.scene{align-self:start}.v h1{width:calc(var(--d)*.6);margin-bottom:4px}#say{margin:0;padding:0;font-size:.875rem;line-height:1.25;min-height:44px}#vault .foot{display:flex}.v #vault .small{font-size:.875rem;column-gap:14px}}
${BOOK_CSS}
/* The vault's own way in: a spinning disc from the doors of the house, then the wheel turns on and clicks home. */
[data-open=full] #fly{animation:fly .92s 1.36s cubic-bezier(.5,.08,.2,1) both,show .1s 1.36s linear both}
[data-open=full] #coin{animation:spin .98s 1.36s cubic-bezier(.35,.35,.25,1) both}
[data-open=full] .wheel{animation:home .9s 1.58s cubic-bezier(.2,.7,.25,1) both}
[data-open=full] #fly::before{animation:show .3s 2.1s both}
[data-open=full] h1{animation:up .5s 1.75s cubic-bezier(.2,.7,.3,1) both}
[data-open=full] :is(#say,.foot){animation:show .35s 2.1s both}
[data-open=short] #coin{animation:nod .5s cubic-bezier(.2,.75,.3,1) both}
[data-open=short] .wheel{animation:home .6s cubic-bezier(.2,.7,.25,1) both}
@keyframes fly{from{transform:translate(var(--fx),var(--fy)) scale(.05)}}
@keyframes spin{from{transform:rotateX(50deg) rotateY(-360deg) rotateZ(-200deg)}}
@keyframes home{0%{transform:rotate(-230deg)}82%{transform:rotate(9deg)}100%{transform:none}}
@keyframes nod{from{transform:rotateX(0deg) rotateY(-50deg) rotateZ(-40deg)}}
@keyframes up{from{opacity:0;transform:translateY(14px)}}
.shake{animation:shake .42s ease-out}
@keyframes shake{15%,55%{transform:translateX(-7px)}35%,75%{transform:translateX(6px)}100%{transform:none}}
/* The number was right: the wheel turns, the door swings, and we go in through the cut-paper rings behind it. */
.unlocked,.unlocked main{overflow:hidden}.unlocked .plate{pointer-events:none}.unlocked .plate>*{animation:away .26s ease-in both}
.unlocked .wheel{animation:turn .85s .12s cubic-bezier(.5,0,.25,1) both}
.unlocked .pins{animation:away .3s .68s both}
.unlocked .leaf{animation:swing 1s .92s cubic-bezier(.45,.05,.3,1) both}
.unlocked #fly{z-index:4;animation:into .95s 1.4s cubic-bezier(.6,0,.8,.6) both}
.unlocked .t1{animation:past .95s 1.4s cubic-bezier(.6,0,.8,.6) both;--z:1.25}.unlocked .t2{animation:past .95s 1.4s cubic-bezier(.6,0,.8,.6) both;--z:1.6}
.unlocked .t3{animation:past .95s 1.4s cubic-bezier(.6,0,.8,.6) both;--z:2.1}.unlocked .t4{animation:past .95s 1.4s cubic-bezier(.6,0,.8,.6) both;--z:2.8}
.unlocked #veil{animation:veil .38s 1.95s ease-in both}
.unlocked :is(h1,#say,.foot){animation:away .3s 1.3s both}
@keyframes away{to{opacity:0}}
@keyframes turn{to{transform:rotate(225deg)}}
@keyframes swing{to{transform:rotateY(-79deg)}}
@keyframes into{to{transform:translate(var(--ix),0) scale(4)}}
@keyframes past{to{transform:scale(var(--z))}}
@keyframes veil{to{opacity:1}}
@media (prefers-reduced-motion:reduce){
#vault *,.shake,.unlocked *{animation:none!important;transition:none!important}.keys button:active{transform:none}
.unlocked #veil{opacity:1;transition:opacity .32s linear}}
`;

const round = (n, r1, r2, skip = 0) => Array.from({ length: n }, (_, i) => { if (skip && i % skip === 0) return ''; const a = (i / n) * Math.PI * 2, c = Math.sin(a), s = -Math.cos(a); return `M${(200 + c * r1).toFixed(1)} ${(200 + s * r1).toFixed(1)}L${(200 + c * r2).toFixed(1)} ${(200 + s * r2).toFixed(1)}`; }).join('');
const HINGES = '<svg viewBox="0 0 400 400"><g class="hinge"><rect x="2" y="116" width="13" height="44" rx="4"/><rect x="2" y="240" width="13" height="44" rx="4"/></g></svg>';
const RIM = `<svg viewBox="0 0 376 376"><g class="pins" transform="translate(-12 -12)">${[60, 90, 120].map((a) => `<rect x="193" y="4" width="14" height="13" rx="3" transform="rotate(${a} 200 200)"/>`).join('')}</g></svg>`;
const WHEEL = `<svg viewBox="0 0 376 376"><g transform="translate(-12 -12)"><path class="ticks" d="${round(80, 185.5, 180, 10)}"/><path class="ticks2" d="${round(8, 185.5, 178)}"/><circle class="ringe" cx="200" cy="201.500" r="173"/><circle class="ring" cx="200" cy="200" r="173"/>
${Array.from({ length: 8 }, (_, i) => `<rect class="nob" x="185" y="21" width="30" height="12" rx="6" transform="rotate(${22.5 + i * 45} 200 200)"/>`).join('')}</g></svg>`;

export const vaultPage = ({ style, forms, script }) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="theme-color" content="#161723"><title>Private page | Mystic Hearts</title>
<script>${VAULT_HEAD}</script>
<style>${style}${VAULT_CSS}</style></head><body class="v">${DEFS}<main>
<section id="vault" aria-labelledby="title"><h1 id="title" tabindex="-1">${WORDS}<span class="sr">Mystic Hearts</span></h1>
${BOOK}
<div id="fly"><div id="door"><div id="coin"><div class="rear" aria-hidden="true">${MARK}</div><div class="jamb" aria-hidden="true">${TUNNEL}${HINGES}</div><div class="leaf"><div class="edge"></div><div class="steel"></div><div aria-hidden="true">${RIM}</div><div class="wheel" aria-hidden="true">${WHEEL}</div>
<div class="plate"><div id="mailstep" class="step"><label for="em">Your email</label><input id="em" type="email" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" maxlength="254" aria-describedby="say"><button type="button" id="next">Next</button></div>
<div id="pad" hidden role="group" aria-label="Number pad: enter your code"><div class="show" id="dots" aria-hidden="true"></div>
<div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button">${n}</button>`).join('')}<button type="button" id="clear">Clear</button><button type="button">0</button><button type="button" id="go">Enter</button></div></div>
<div id="namestep" class="step" hidden><label for="nm">What should we call you?</label><input id="nm" autocomplete="name" maxlength="40" spellcheck="false"><button type="button" id="namego">Come in</button></div></div></div></div></div></div>
<p id="say" role="status">It shows the hosts who came. Nothing is sent to it.</p><p class="sr" id="count" role="status"></p>
<p class="small foot"><span id="fix" hidden>Wrong email? <button type="button" class="link" id="edit">Change it</button></span> <span>Hosts: <button type="button" class="link" id="bymail">get a link</button> or <button type="button" class="link" id="bylong">use a long code</button></span></p></section>
<div id="ways" hidden><h2>Another way in</h2><p id="line"></p>
${forms}
<p class="small"><button type="button" class="link" id="tovault">Back to the vault door</button></p></div>
<p class="small" id="waiting" role="status"></p></main><div id="veil"></div>
<script>${script}</script><script>${VAULT_JS}</script></body></html>`;
