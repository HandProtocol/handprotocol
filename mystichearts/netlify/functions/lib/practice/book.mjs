// The pop-up book behind the vault door of a practice preview: a cover, two page blocks and a paper house that stands up
// from the fold. Drawn here, in SVG and CSS; nothing is fetched. The house is a paper likeness made up for this screen:
// no measurement, plan or picture of the real one is in it.
//
// How it is built. .lie is the open spread, 1000 units wide (--u is one unit) and 650 deep, the spine down its middle.
// A layer is two halves that meet at the spine, each hinged to its own page at --b units from the back edge, --h tall,
// turned --v degrees so the middle comes towards you (or, under nought, the ends do). At rest everything is where it
// belongs; the opening (vault.mjs, html[data-open=full]) only says where things come from.
import { MYSTIC, HEARTS } from './title.mjs';

const LEAF = 'M50 96C16 80 9 40 26 10c14 11 21 26 24 42 3-16 10-31 24-42 17 30 10 70-24 86z';
export const MARK = `<svg viewBox="-50 -46 200 200"><circle cx="50" cy="54" r="78" fill="none" stroke="url(#foil)" stroke-width="2.500"/><path fill="url(#foil)" d="${LEAF}"/></svg>`;   // the back of the vault
export const DEFS = `<svg class="defs" width="0" height="0" aria-hidden="true"><defs>
<linearGradient id="foil" x1="0" y1="0" x2="1" y2="1"><stop class="f1" offset="0"/><stop class="f2" offset=".38"/><stop class="f3" offset=".62"/><stop class="f1" offset=".82"/><stop class="f2" offset="1"/></linearGradient>
<linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a3f7d"/><stop offset=".34" stop-color="#84609c"/><stop offset=".62" stop-color="#cf7f98"/><stop offset=".84" stop-color="#f0a797"/><stop offset="1" stop-color="#ffd0a8"/></linearGradient>
<linearGradient id="lit" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe3b8"/><stop offset="1" stop-color="#f6a987"/></linearGradient>
</defs></svg>`;

const half = (side, x, { name, b, h, v, i, art }) => `<div class="up ${name}" style="--b:${b};--h:${h};--v:${v};--i:${i}"><svg viewBox="${x} 0 500 ${h}" preserveAspectRatio="none">${art}</svg></div>`;
const n = (count, f) => Array.from({ length: count }, (_, i) => f(i)).join('');
const glass = (x, y, w, h, bars = 1) => `<path class="trim" d="M${x - 5} ${y - 5}h${w + 10}v${h + 10}h${-w - 10}z"/><path fill="url(#lit)" d="M${x} ${y}h${w}v${h}h${-w}z"/><path class="bar" d="${n(bars, (i) => `M${x + (w / (bars + 1)) * (i + 1)} ${y}v${h}`)}"/>`;
const oak = (x, y, s) => `<g transform="translate(${x} ${y}) scale(${s})"><path class="trunk" d="M-7 0C-5-30-6-50-9-74l-22-22 5-4 24 18 2-34h8l1 32 22-22 5 5-24 27C8-50 8-26 12 0z"/><path class="oak" d="M-70-92c-16-20 0-42 18-42 0-24 26-34 42-22 14-16 42-10 46 10 24-4 40 20 26 40 8 20-14 32-30 24-12 14-32 12-40 0-14 12-32 8-38-4-10 4-20 2-24-6z"/><path class="oak2" d="M-46-108c-6-14 8-26 20-22 4-14 24-18 32-6 14-8 32 2 30 16-26-12-54-6-82 12z"/></g>`;

const SKY = `<path class="rim" d="M12 500C4 330 60 250 118 232c4-58 72-92 122-60 22-76 118-104 178-52C452 58 560 40 612 98c56-34 130-8 146 52 62-18 118 24 116 80 72 26 122 118 114 270z"/>
<path fill="url(#dusk)" d="M22 500C16 338 70 262 126 242c2-56 68-86 118-52 22-76 116-102 176-48C456 70 556 52 608 112c54-34 126-6 140 54 62-18 116 20 114 74 70 26 122 112 116 260z"/>
<path fill="#ffe9cc" d="M700 330a46 46 0 1 0 .1 0z"/><path fill="#ffe9cc" fill-opacity=".22" d="M700 306a70 70 0 1 0 .1 0z"/>
<g fill="#fff">${[[300, 200, 3], [352, 150, 2.4], [430, 176, 3.4], [505, 112, 2.6], [560, 168, 3], [640, 150, 2.2], [240, 262, 2.4], [470, 236, 2], [708, 214, 3], [800, 250, 2.4], [390, 262, 2.2], [590, 238, 2.2]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
<path fill="#5d4a86" fill-opacity=".55" d="M40 392c40-44 92-36 112-10 26-30 86-26 104 8 40-12 70 6 76 26H34z"/><path fill="#b27aa6" d="M40 384c40-44 92-36 112-10 26-30 86-26 104 8 40-12 70 6 76 26H34z"/>
<path fill="#5d4a86" fill-opacity=".4" d="M640 440c30-40 86-34 104-8 34-26 88-14 98 14 40-8 80 6 92 32H634z"/><path fill="#dd96a4" d="M640 432c30-40 86-34 104-8 34-26 88-14 98 14 40-8 80 6 92 32H634z"/>`;
const HILLS = `<path class="hill" d="M10 165C20 90 110 40 220 62c90 18 130 44 210 26C530 62 610 8 730 26c130 18 240 60 262 139z"/><path class="cut" d="M10 165C20 90 110 40 220 62c90 18 130 44 210 26C530 62 610 8 730 26c130 18 240 60 262 139"/>`;
const SIDE = `${oak(92, 210, 1.16)}${oak(196, 210, .82)}
<path class="shed" d="M800 210V120l92-54 92 54v90z"/><path class="line" d="${n(9, (i) => `M${818 + i * 18} 210V112`)}"/><path class="roof2" d="M786 128l106-66 106 66-6 12-100-60-100 60z"/><path class="cut" d="M786 128l106-66 106 66"/>${glass(826, 146, 30, 34)}${glass(928, 146, 30, 34)}<path class="trim" d="M876 148h32v62h-32z"/>`;
const ridge = (x, top, h, k) => `<path class="${k}" d="M${x} ${h}V${h - 128}L500 ${top}l${500 - x} ${h - 128 - top}V${h}z"/><path class="seam" d="${n(17, (i) => { const at = x + 26 + i * ((948 - 2 * x) / 16); return `M${at.toFixed(0)} ${h}V${(top + 12 + Math.abs(at - 500) * ((h - 128 - top) / (500 - x))).toFixed(0)}`; })}"/><path class="cut" d="M${x} ${h - 128}L500 ${top}l${500 - x} ${h - 128 - top}"/>`;
const FRONT = `<path class="wall" d="M222 330V188L500 34l278 154v142z"/><path class="line" d="${n(29, (i) => { const x = 240 + i * 18.6; return `M${x.toFixed(1)} 330V${(44 + Math.abs(x - 500) * .554).toFixed(0)}`; })}"/>
<path class="stone" d="M222 330v-34h556v34z"/><path class="stones" d="M222 313h556M250 296v17M306 296v17M362 296v17M640 296v17M696 296v17M752 296v17M278 313v17M334 313v17M390 313v17M612 313v17M668 313v17M724 313v17"/>
<path class="roof" d="M196 196L500 20l304 176-9 20L500 48 205 216z"/><path class="cut" d="M196 196L500 20l304 176"/>
${glass(452, 88, 96, 48, 3)}${glass(256, 232, 58, 46)}${glass(686, 232, 58, 46)}${glass(376, 226, 44, 104)}${glass(580, 226, 44, 104)}
${glass(446, 222, 50, 108)}${glass(504, 222, 50, 108)}<path class="knob" d="M490 280v12M510 280v12"/>`;
const PORCH = `<path class="post" d="M286 206V96h14v110zM700 206V96h14v110z"/><path class="arch" d="M262 112C330 30 420 4 500 4s170 26 238 108l-18 12C664 58 580 34 500 34s-164 24-220 90z"/><path class="ribs" d="${[-20, -16, -12, -8, -4, 0, 4, 8, 12, 16, 20].map((k) => { const t = k / 22, x = 500 + t * 238, y = 4 + 108 * Math.abs(t) ** 1.9; return `M${x.toFixed(0)} ${y.toFixed(0)}L${(500 + t * 222).toFixed(0)} ${(y + 29).toFixed(0)}`; }).join('')}"/><path class="cut" d="M262 112C330 30 420 4 500 4s170 26 238 108"/>`;
const blades = (x0, x1) => { let d = `M${x0} 70`; for (let x = x0, k = 0; x < x1; x += 13, k++) d += `L${x + 5} ${[34, 18, 42, 10, 28, 38, 22][k % 7]}L${x + 13} ${[56, 50, 60, 48, 54][k % 5]}`; return `${d}V70z`; };
const GRASS = `<path class="grass" d="${blades(34, 338)}"/><path class="grass" d="${blades(664, 966)}"/><g class="bloom">${[[80, 26], [148, 20], [214, 30], [286, 24], [716, 22], [790, 30], [858, 18], [922, 28]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="6.500"/>`).join('')}</g>`;
const LAYERS = [
  { name: 'sky', b: 74, h: 500, v: -4, i: 7, art: SKY }, { name: 'far', b: 180, h: 165, v: -3, i: 1, art: HILLS }, { name: 'side', b: 300, h: 210, v: 0, i: 2, art: SIDE },
  { name: 'back', b: 338, h: 318, v: 3, i: 3, art: ridge(214, 14, 318, 'roof2') }, { name: 'mid', b: 398, h: 318, v: 3, i: 4, art: ridge(206, 14, 318, 'roof3') },
  { name: 'house', b: 458, h: 330, v: 3, i: 5, art: FRONT }, { name: 'porch', b: 520, h: 206, v: 3, i: 6, art: PORCH }, { name: 'grass-up', b: 606, h: 70, v: -2, i: 6.5, art: GRASS }];
const ups = (side, x) => LAYERS.map((l) => half(side, x, l)).join('');

const GROUND = `<path class="g1" d="M0 0h1000v650H0z"/><path class="g2" d="M0 250c180-50 320 20 500-8s330-44 500 6v402H0z"/><path class="g3" d="M0 430c160-36 300 12 500-4s360-24 500 10v214H0z"/>
<path class="yard" d="M292 440h416l14 96H278z"/><path fill="url(#lit)" fill-opacity=".62" d="M446 452h108l34 84H412z"/><path class="way" d="M412 536h176c16 40 70 74 96 114H316c26-40 80-74 96-114z"/><path class="way2" d="M404 562h192M384 590h232M352 620h296"/>`;
const shade = '<i class="sh s1"></i><i class="sh s2"></i><i class="sh s3"></i>';
const sheet = (side, x) => `<div class="face"><svg viewBox="${x} 0 500 650" preserveAspectRatio="none">${GROUND}</svg>${shade}<i class="gut"></i></div>${ups(side, x)}`;
const COVER = `<svg viewBox="0 0 500 650"><path class="cloth" d="M0 0h500v650H0z"/><path class="weave" d="${n(33, (i) => `M0 ${i * 20 + 8}h500`)}${n(25, (i) => `M${i * 20 + 8} 0v650`)}"/><path class="groove" d="M34 0v650"/>
<g fill="none" stroke="url(#foil)"><path stroke-width="3.500" d="M62 34h404v582H62z"/><path stroke-width="1.200" d="M72 44h384v562H72z"/></g>
<g fill="none" stroke="url(#foil)" stroke-linecap="round" stroke-linejoin="round"><path stroke-width="5" d="M140 330V244l124-84 124 84v86M128 252l136-93 136 93"/><path stroke-width="5" d="M166 330v-28q98-88 196 0v28"/><path stroke-width="3" d="M116 330h296M136 344h256M168 358h192"/></g>
<path fill="url(#foil)" transform="translate(227 214) scale(.74)" d="${LEAF}"/><path class="vein" d="M264 284v-32"/>
<g fill="url(#foil)"><path transform="translate(${264 - MYSTIC.w * .56} 462) scale(1.12)" d="${MYSTIC.d}"/><path transform="translate(${264 - HEARTS.w * .56} 562) scale(1.12)" d="${HEARTS.d}"/></g></svg>`;
const ENDS = `<svg viewBox="0 0 500 650"><path class="end" d="M0 0h500v650H0z"/><g class="mot">${n(30, (i) => `<path transform="translate(${28 + (i % 5) * 96 + (Math.floor(i / 5) % 2) * 34} ${36 + Math.floor(i / 5) * 102}) scale(.4)" d="${LEAF}"/>`)}</g></svg>`;

const room = (cls, inside) => `<div class="cam ${cls}"><div class="tilt"><div class="lie">${inside}</div></div></div>`;
// Three rooms with the same camera, one in front of the other, so no browser has to work out which sheet hides which while
// they turn (Firefox gets it wrong with all of it in one). Once open, the script puts the left block in the right one's room.
export const BOOK = `<div class="scene" aria-hidden="true"><i class="glow"></i><i class="table"></i>
${room('c-cover', `<div class="cover"><div class="out">${COVER}<i class="sheen"></i></div><div class="in">${ENDS}</div><i class="lip"></i></div>`)}
${room('c-right', `<div class="blk r"><i class="board"></i><i class="lip"></i><i class="edge-f"></i><i class="edge-s"></i>${sheet('r', 500)}</div>`)}
${room('c-left', `<div class="blk l"><div class="flip"><i class="edge-f"></i><i class="edge-s"></i>${sheet('l', 0)}</div><div class="behind">${ENDS}</div></div>`)}</div>`;

// The words above the vault, in the cover's own letters. The heading's text is beside it for a screen reader.
export const WORDS = `<svg class="words" viewBox="-2 -74 632 102" aria-hidden="true"><path d="${MYSTIC.d}"/><path transform="translate(334 0)" d="${HEARTS.d}"/></svg>`;

// Behind the door, a tunnel book: rings of cut paper, one behind the other, and the house small at the end of them.
const hole = (r, wob) => { let d = 'M-20-20h440v440H-20z'; const pts = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return [200 + Math.cos(a) * (r + (i % 2 ? wob : 0)), 200 + Math.sin(a) * (r + (i % 2 ? wob : 0))]; }); pts.forEach((p, i) => { const q = pts[(i + 1) % 24], m = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]; d += i ? '' : `M${((pts[23][0] + p[0]) / 2).toFixed(1)} ${((pts[23][1] + p[1]) / 2).toFixed(1)}`; d += `Q${p[0].toFixed(1)} ${p[1].toFixed(1)} ${m[0].toFixed(1)} ${m[1].toFixed(1)}`; }); return `${d}z`; };
export const TUNNEL = `<div class="tunnel"><svg viewBox="0 0 400 400"><path fill="url(#dusk)" d="M0 0h400v400H0z"/><circle cx="246" cy="196" r="17" fill="#ffe9cc"/><path fill="#6b568f" d="M0 236q90-34 200-12t200-14v190H0z"/><path fill="#474a75" d="M0 262q110-20 210-4t190-10v152H0z"/>
<path fill="#2b2c44" d="M140 226l60-36 60 36v6H140z"/><path fill="#4b4d66" d="M148 230l52-31 52 31v40H148z"/><path fill="url(#lit)" d="M188 244h24v26h-24zM160 244h16v12h-16zM224 244h16v12h-16zM190 214h20v10h-20z"/><path fill="none" stroke="#a6a5ff" stroke-width="4" d="M168 252q32-28 64 0"/><path fill="#ffd0a8" fill-opacity=".5" d="M188 270h24l40 130H148z"/></svg>
${[[92, 15, '#585b8d'], [119, 16, '#444672'], [146, 15, '#33345a'], [171, 12, '#26273f']].map(([r, w, c], i) => `<svg class="t${i + 1}" viewBox="0 0 400 400"><path fill="#0d0e1b" fill-opacity=".34" fill-rule="evenodd" transform="translate(0 7)" d="${hole(r, w)}"/><path fill="${c}" stroke="#c9c8ff" stroke-opacity=".5" stroke-width="1.500" fill-rule="evenodd" d="${hole(r, w)}"/></svg>`).join('')}</div>`;

export const BOOK_CSS = `
.defs{position:absolute}.f1{stop-color:var(--f1)}.f2{stop-color:var(--f2)}.f3{stop-color:var(--f3)}
.scene{position:relative;grid-area:scene;width:var(--w);height:var(--sh);--u:calc(var(--w)/1000);pointer-events:none}
.scene i{position:absolute;display:block}.scene svg{display:block;width:100%;height:100%}
.cam{position:absolute;left:0;top:var(--top);width:100%;height:calc(var(--u)*650);perspective:calc(var(--w)*2.3);perspective-origin:50% 0}
.c-cover{z-index:0}.c-right{z-index:1}.c-left{z-index:2}
.tilt,.lie,.blk,.flip,.cover{position:absolute;inset:0;transform-style:preserve-3d}
.tilt{transition:transform .5s cubic-bezier(.2,.7,.3,1)}
/* Laid out larger than it is shown, so the browser keeps the paper sharp while it moves. */
.lie{inset:-30%;--u:calc(var(--w)*1.6/1000);--t:calc(var(--u)*30);--e:calc(var(--u)*8);transform:translate3d(0,0,0) rotateX(56deg) rotateY(0deg) rotateZ(0deg) scale3d(.625,.625,.625)}
.blk,.cover{left:50%;right:0}.flip,.behind,.out,.in,.face{position:absolute;inset:0}
.l,.cover{transform-origin:0 50%}
.l{transform:rotateY(-180deg)}.flip{transform:rotateY(180deg)}
.behind{transform:translateZ(var(--t))}
.face{overflow:hidden;background:#30365a}
.r .face{border-radius:0 calc(var(--u)*8) calc(var(--u)*8) 0}.l .face{border-radius:calc(var(--u)*8) 0 0 calc(var(--u)*8)}
.board{inset:calc(var(--u)*-10);left:0;background:#5752ba;transform:translateZ(calc(var(--t)*-1));border-radius:0 calc(var(--u)*14) calc(var(--u)*14) 0;box-shadow:inset 0 0 0 calc(var(--u)*2.5) var(--rimline)}
.edge-f{left:0;right:0;bottom:0;height:var(--t);transform-origin:50% 100%;transform:rotateX(-90deg) translateY(100%);background:repeating-linear-gradient(var(--leaf1) 0 1px,var(--leaf2) 1px 2.4px)}
.edge-s{top:0;bottom:0;right:0;width:var(--t);transform-origin:100% 50%;transform:rotateY(90deg) translateX(100%);background:var(--leaf1)}
.l .edge-s{right:auto;left:0;transform-origin:0 50%;transform:rotateY(-90deg) translateX(-100%)}
.cover{transform:rotateY(-180deg)}
.out,.in{inset:calc(var(--u)*-10);left:0;overflow:hidden;border-radius:0 calc(var(--u)*14) calc(var(--u)*14) 0;transform:translateZ(calc(var(--t) + var(--e)))}
.in{transform:translateZ(calc(var(--t) + .5px))}
.lip{left:0;right:calc(var(--u)*-10);bottom:calc(var(--u)*-10);height:var(--e);background:var(--rimline);transform-origin:50% 100%;transform:translateZ(var(--t)) rotateX(-90deg)}.r .lip{transform:translateZ(calc(0px - var(--t) - var(--e))) rotateX(-90deg)}
.gut{top:0;bottom:0;left:0;width:22%;background:linear-gradient(90deg,rgba(13,14,34,.55),transparent)}.l .gut{left:auto;right:0;transform:scaleX(-1)}
.sheen{inset:-10% 0;width:46%;background:linear-gradient(100deg,transparent,rgba(233,232,255,.2) 45%,rgba(233,232,255,.05) 60%,transparent);transform:translateX(-120%);opacity:0}
.up{position:absolute;left:0;width:100%;height:calc(var(--h)*var(--u));top:calc((var(--b) - var(--h))*var(--u));transform-origin:0 100%;transform:translateZ(.6px) rotateZ(calc(var(--v)*-1deg)) rotateX(-90deg)}
.l .up{transform-origin:100% 100%;transform:translateZ(.6px) rotateZ(calc(var(--v)*1deg)) rotateX(-90deg)}
.sh{left:0;right:0;height:16%;background:linear-gradient(rgba(12,12,34,.55),transparent);transform-origin:50% 0}
.s1{top:11%;height:20%;opacity:.8}.s2{top:70%;right:36%;height:11%;background:radial-gradient(100% 100% at 0 0,rgba(12,12,34,.7) 40%,transparent)}.s3{top:46%;left:52%;height:9%;background:radial-gradient(50% 100% at 50% 0,rgba(12,12,34,.6) 40%,transparent)}.l .s2{right:0;left:36%;background:radial-gradient(100% 100% at 100% 0,rgba(12,12,34,.7) 40%,transparent)}.l .s3{left:-2%;right:46%}
.glow{inset:-12% -6% -24%;background:radial-gradient(closest-side,var(--glow),transparent)}
.table{left:-7%;right:-7%;top:calc(var(--top) + var(--u)*190);height:calc(var(--u)*500);background:radial-gradient(closest-side,var(--under) 30%,transparent)}
.rim{fill:#d9d6f4}.cut{fill:none;stroke:#e4e1ff;stroke-opacity:.62;stroke-width:2.6;stroke-linejoin:round}.line{fill:none;stroke:#20223a;stroke-opacity:.32;stroke-width:1.5}.seam{fill:none;stroke:#fff;stroke-opacity:.07;stroke-width:2}
.hill{fill:#676099}.l .hill{fill:#5c5690}.trunk{fill:#2a2843}.oak{fill:#4a4f83;stroke:#c9c6f2;stroke-opacity:.45;stroke-width:2}.oak2{fill:#5f6499}
.shed{fill:#585f80}.roof2{fill:#2c2e4a}.roof3{fill:#363856}.l .roof2{fill:#262841}.l .roof3{fill:#2f314c}.roof{fill:#1e1f33}.wall{fill:#595c7c}.l .wall{fill:#4c4f6d}
.stone{fill:#7c7d9a}.l .stone{fill:#6d6e8a}.stones{fill:none;stroke:#3e405c;stroke-width:1.6}.trim{fill:#191a2b}.bar{fill:none;stroke:#191a2b;stroke-width:3.4}.knob{fill:none;stroke:#191a2b;stroke-width:3}
.post{fill:#1a1b2d}.arch{fill:#8a89dc}.l .arch{fill:#7675c9}.ribs{fill:none;stroke:#3a3885;stroke-opacity:.6;stroke-width:2.4}.grass{fill:#6d72ae;stroke:#d5d3ff;stroke-opacity:.4;stroke-width:1.4}.l .grass{fill:#6166a0}.bloom{fill:#f2a7a4}
.g1{fill:#464a7c}.g2{fill:#3d4270}.g3{fill:#353a64}.yard{fill:#565a86}.way{fill:#6a6a9c}.way2{fill:none;stroke:#4a4b7a;stroke-width:2.5}
.cloth{fill:var(--cloth)}.weave{fill:none;stroke:var(--weave);stroke-width:1}.groove{fill:none;stroke:var(--groove);stroke-width:9}.vein{fill:none;stroke:var(--cloth);stroke-width:3}.end{fill:#5752ba}.mot{fill:#7470d6}
.words{display:block;width:100%;height:auto;fill:var(--ink)}
.tunnel{position:absolute;inset:4%;border-radius:50%;overflow:hidden}.tunnel svg{position:absolute;inset:0;width:100%;height:100%}
/* The opening. From: a closed book, facing you. */
[data-open=full] .lie{animation:lie 1.05s .28s cubic-bezier(.5,.02,.2,1) both}
[data-open=full] .c-cover{animation:under .57s linear}
[data-open=full] .cover{animation:turn-over .9s .28s cubic-bezier(.45,.05,.25,1) both}
[data-open=full] .l{animation:turn-over .86s .42s cubic-bezier(.45,.05,.25,1) both}
[data-open=full] .sheen{animation:sheen .5s .02s ease-in-out both}
[data-open=full] .up{animation:rise .62s calc(1.02s + (7 - var(--i))*.05s) cubic-bezier(.3,1.5,.45,1) both}
[data-open=full] .l .up{animation-name:rise-l}
[data-open=full] .sky{animation:rise-sky .62s .86s cubic-bezier(.3,1.4,.45,1) both}
[data-open=full] .l .sky{animation-name:rise-sky-l}
[data-open=full] .sh{animation:cast .5s 1.1s ease-out both}
[data-open=full] .glow{animation:show .8s .8s ease-out both}
[data-open=full] .table{animation:show .7s .5s ease-out both}
@keyframes lie{from{transform:translate3d(calc(var(--cx) - var(--w)*.25*var(--k)),var(--cy),0) rotateX(var(--rx)) rotateY(-20deg) rotateZ(4deg) scale3d(calc(var(--k)*.625),calc(var(--k)*.625),calc(var(--k)*.625))}}
@keyframes under{from,to{z-index:3}}
@keyframes turn-over{from{transform:rotateY(0deg)}}
@keyframes sheen{from{transform:translateX(-120%);opacity:1}to{transform:translateX(300%);opacity:1}}
@keyframes rise{from{transform:translateZ(calc(var(--u)*2.4*var(--i))) rotateZ(0deg) rotateX(0deg)}}
@keyframes rise-l{from{transform:translateZ(calc(var(--u)*2.4*var(--i))) rotateZ(0deg) rotateX(0deg)}}
@keyframes rise-sky{from{transform:translateZ(calc(var(--u)*18)) rotateZ(0deg) rotateX(-180deg)}}
@keyframes rise-sky-l{from{transform:translateZ(calc(var(--u)*18)) rotateZ(0deg) rotateX(-180deg)}}
@keyframes cast{from{transform:scaleY(0)}}
@keyframes show{from{opacity:0}}
`;
