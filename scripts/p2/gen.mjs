// Writes web/p/2/index.html. The drawings come from hands.mjs; the words are the live /p/ page's.
// p2.css and p2.js beside it are written by hand.
import fs from 'node:fs';
import { hand, pts, d, POSES } from './hands.mjs';
// Run from anywhere: node scripts/p2/gen.mjs   (the site has no build step; the output is committed)
const WEB = new URL('../../web/', import.meta.url);
const OUT = new URL('p/2/index.html', WEB);
// The bar and the footer links are the live /p/ page's, taken as they are.
const live = fs.readFileSync(new URL('p/index.html', WEB), 'utf8');
const nav = live.slice(live.indexOf('<nav class="nav"'), live.indexOf('</nav>') + 6);
const foot = live.slice(live.indexOf('<div class="footer__links">'), live.indexOf('</footer>'));
const PAPER = '#f3eee2';

// ---- props ----
const wrench = `<g class="prop"><path d="M44 263L366 223" stroke="${PAPER}" stroke-width="27" stroke-linecap="round" fill="none"/><circle cx="40" cy="264" r="31" fill="${PAPER}"/><circle cx="40" cy="264" r="13" class="hole"/><circle cx="368" cy="222" r="38" fill="${PAPER}"/><path class="hole" d="M362 207l52-7 3 30-52 6z"/></g>`;
const cuff = `<g class="prop"><clipPath id="edcuff"><rect x="160" y="358" width="94" height="56"/></clipPath><rect x="160" y="358" width="94" height="56" fill="${PAPER}"/><g clip-path="url(#edcuff)" stroke-width="13"><path d="M150 388l40-40M176 436l90-90" stroke="#3558d6"/><path d="M150 414l66-66M202 436l64-64" stroke="#c8321f"/></g></g>`;
const snips = `<g class="prop" stroke="${PAPER}" stroke-width="6" stroke-linecap="round" fill="none"><path d="M150 58q-12-8-10-24"/><path d="M178 44q2-14 14-20"/><path d="M212 62q14-4 18-18"/></g><circle class="prop" cx="181" cy="212" r="9" fill="${PAPER}"/>`;
const feathers = `<g class="prop" stroke="${PAPER}" stroke-width="27" stroke-linecap="round" fill="none"><path d="M226 240L282 58"/><path d="M236 244L346 96"/><path d="M244 250L384 150"/><path d="M250 262L396 214"/></g>`;
const halo = `<ellipse class="prop" cx="150" cy="74" rx="50" ry="14" transform="rotate(-10 150 74)" fill="none" stroke="${PAPER}" stroke-width="9"/>`;
function lights() {
  const P = [[-70, 96], [82, 214], [140, 100], [192, 78], [250, 98], [298, 148], [470, 70]];
  let wire = `M${P[0][0]} ${P[0][1]}`, bulbs = '', nb = 0;
  for (let k = 0; k < P.length - 1; k++) {
    const [a, b] = [P[k], P[k + 1]], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const sag = len * 0.34, c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + sag];
    wire += `Q${c[0].toFixed(0)} ${c[1].toFixed(0)} ${b[0]} ${b[1]}`;
    const n = len > 120 ? 4 : 2;
    for (let j = 1; j <= n; j++) { const t = j / (n + 1), x = (1 - t) ** 2 * a[0] + 2 * t * (1 - t) * c[0] + t * t * b[0], y = (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * c[1] + t * t * b[1]; bulbs += `<g class="bulb" style="--n:${nb++}"><circle cx="${x.toFixed(0)}" cy="${(y + 7).toFixed(0)}" r="15" fill="#ffd27a" opacity=".22"/><circle cx="${x.toFixed(0)}" cy="${(y + 7).toFixed(0)}" r="7" fill="#ffd98a"/></g>`; }
  }
  return `<g class="lights"><path class="prop" d="${wire}" fill="none" stroke="${PAPER}" stroke-width="3" stroke-linecap="round"/>${bulbs}</g>`;
}
const tiles = (() => { let s = ''; [[-12, 0], [-12, 1], [-12, 2], [-12, 3], [-12, 4], [44, 0], [44, 1], [44, 2], [44, 3], [44, 4]].forEach(([y, c]) => { const x = 44 + c * 56; const on = y === 44 && c === 2; const lent = y === -12 && (c === 1 ? '#a47cff' : c === 3 ? '#ff8fb1' : ''); s += lent ? `<rect x="${x}" y="${y}" width="48" height="48" rx="11" fill="${lent}"/>` : on ? `<rect x="${x}" y="${y}" width="48" height="48" rx="11" class="tile-on"/><path d="M${x + 13} ${y + 25}l8 8 15-17" fill="none" stroke="#0a0a0b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>` : `<rect x="${x + 1.5}" y="${y + 1.5}" width="45" height="45" rx="10" fill="none" stroke="${PAPER}" stroke-opacity=".55" stroke-width="3"/>`; }); return `<g class="prop">${s}</g>`; })();
const taco = (id) => `<g class="prop" transform="rotate(-8 205 180)"><path d="M112 156a93 93 0 0 0 186 0z" fill="#f6c453"/><path d="M122 154q11-20 22 0t22 0 22 0 22 0 22 0 22 0 22 0" fill="none" stroke="#4fae54" stroke-width="13" stroke-linecap="round"/><circle cx="160" cy="146" r="9" fill="#e8452c"/><circle cx="214" cy="144" r="9" fill="#e8452c"/><circle cx="262" cy="148" r="8" fill="#e8452c"/><path d="M140 176a70 70 0 0 0 130 0" fill="none" stroke="#d99a2b" stroke-width="5" stroke-linecap="round"/></g><use href="#${id}t" class="h-ink" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="40"/>`;
const dots = ['#4c7dff', '#f0503a', '#f5b800', '#a47cff', '#2ec4a6', '#ff8fb1', '#b8e04a'].map((c, i) => { const p = [[200, 246], [176, 214], [226, 216], [200, 186], [158, 180], [244, 182], [200, 150]][i]; return `<circle cx="${p[0]}" cy="${p[1]}" r="15" fill="${c}"/>`; }).join('');

// ---- the seven ----
const from = (pose) => 'data-from="' + ['p', 'r', 'm', 'i', 't'].map((f) => d(pts(pose, f))).join('|') + '"';
const P = [
  { id: 'precisionfix', n: 'PrecisionFix Mobile', c: '#4c7dff', pose: 'grip', where: 'Austin, Texas', status: 'Live',
    line: 'Alex is a young mechanic building a business on quality work. Mercedes-trained, he comes to you, with a written price first.',
    did: ['What HAND facilitated', 'The site in English and Spanish, a booking calendar, and his Google listing.'],
    go: ['https://precisionfixmobile.com/', 'Check it out'], tf: 'rotate(-22 200 250) translate(-6 -18)', art: (id, fr) => hand({ id, pose: 'grip', arm: 420, under: wrench, attrs: fr }) },
  { id: 'eds-barbershop', n: 'Ed’s Barber Shop', c: '#f0503a', pose: 'snip', where: 'Montopolis Drive, Austin', status: 'Live',
    line: 'Fades, beards, kids’ cuts and color, in English and Spanish. Two shops, and Angela runs them.',
    did: ['What HAND facilitated', 'A bilingual site with both shops, directions, hours and the team’s work.'], next: 'We’d love to help with marketing. Sponsors would make that possible.',
    go: ['https://eds-barbershop.com/', 'Check it out'], img: ['eds.webp', 'Ed’s Barber Shop, with red, white and blue stripes along the roof', 1040, 780],
    tf: 'rotate(14 200 250) translate(2 -4)', art: (id, fr) => hand({ id, pose: 'snip', arm: 420, cuff, over: snips, attrs: fr }) },
  { id: 'streetangel', n: 'The Street Angel', c: '#f5b800', pose: 'wing', where: 'San Antonio, Texas', status: 'In process',
    line: 'Mandelyn Reese takes kindness to the street: outreach, a Hollywood talk show, healing work and coaching.',
    did: ['What HAND is facilitating', 'A new home for her work, with booking and a way to keep up with everyone she meets.'], next: 'Finishing it together, then launch.',
    go: ['https://www.thestreetangel.com/', 'See her site today'], tf: 'rotate(-6 200 250) translate(-14 22)', art: (id, fr) => feathers + hand({ id, pose: 'wing', arm: 420, over: halo, attrs: fr }) },
  { id: 'mystichearts', n: 'Mystic Hearts', c: '#a47cff', pose: 'posts', where: 'East Austin, Texas', status: 'Live',
    line: 'Ten acres of healing land. A sober, interfaith home where people gather to heal, to practice, and to live closer to the land and each other.',
    did: ['What HAND facilitated', 'The site, the gatherings calendar, and the way the practitioners keep in step.'], next: 'Growing the circle of people who come to the land.',
    go: ['https://mysticheartshealing.com/', 'Visit the land'], img: ['mh.webp', 'The pergola at Mystic Hearts at dusk, strung with lights', 1120, 840],
    tf: 'translate(4 26)', art: (id, fr) => hand({ id, pose: 'posts', arm: 420, over: lights(), attrs: fr }) },
  { id: 'kohsi', n: 'Kohsi', c: '#2ec4a6', pose: 'point', where: 'Online', status: 'Live',
    line: 'A Reciprocate that gives back to the others. Kohsi keeps booking, people and daily operations in one place.',
    did: ['What HAND facilitated', 'The support behind it. In return, Kohsi runs booking for Mystic Hearts and Three Hands Healing.'], next: 'Being there for more of the projects in this hand.',
    go: ['https://kohsi.net/', 'Check it out'], tf: 'translate(-2 64)', art: (id, fr) => hand({ id, pose: 'point', arm: 420, under: tiles, attrs: fr }) },
  { id: 'threehandshealing', n: 'Three Hands Healing', c: '#ff8fb1', pose: 'flat', where: 'Austin, in the Mystic Hearts collective', status: 'Live',
    line: 'Maria’s healing practice, for body, mind, and the animals you love.',
    did: ['What HAND facilitated', 'Her new site, booking on her own page, and a console she runs herself.'], next: 'An app her clients can keep on their phones.',
    go: ['https://3handshealing.com/', 'Check it out'], img: ['thh.webp', 'Maria laughing in a stone archway with a red door', 1120, 840],
    tf: 'translate(52 78) scale(.74)', art: (id, fr) => `<g class="prop" transform="rotate(-25 207 470)" style="--c:#e0607f">${hand({ id: id + 'a', pose: 'flat', arm: 420 })}</g><g class="prop" transform="rotate(25 207 470)" style="--c:#ffc2d4">${hand({ id: id + 'b', pose: 'flat', arm: 420 })}</g>` + hand({ id, pose: 'flat', arm: 420, attrs: fr }) },
  { id: 'food-truck', n: 'A family food truck', c: '#b8e04a', pose: 'hold', where: 'East Austin, Texas', status: 'Next in line',
    line: 'Chef-made burgers and tacos, from one family’s truck. We’ll name them when they’re ready.',
    go: ['/#contact', 'Get in touch'], tf: 'rotate(-10 200 250) translate(0 22)', art: (id, fr) => hand({ id, pose: 'hold', arm: 420, over: taco(id), attrs: fr }) },
];

const roll = P.map((p, i) => `<li style="--c:${p.c};--i:${i}"><a href="#${p.id}"><svg viewBox="40 60 340 900" aria-hidden="true" focusable="false">${hand({ id: 'r' + i, pose: p.pose, arm: 1500 })}</svg><span>${p.n}</span></a></li>`).join('\n        ');

const arts = P.map((p, i) => {
  const prev = i ? P[i - 1].pose : 'open';
  const ext = /^http/.test(p.go[0]);
  const dl = p.did ? `<dl><div><dt>${p.did[0]}</dt><dd>${p.did[1]}</dd></div>${p.next ? `<div><dt>Next</dt><dd>${p.next}</dd></div>` : ''}</dl>` : '';
  const img = p.img ? `\n        <figure class="print"><img src="/p/img/${p.img[0]}" alt="${p.img[1]}" width="${p.img[2]}" height="${p.img[3]}" loading="lazy" decoding="async"></figure>` : '';
  return `<article class="proj${p.img ? ' proj--photo' : ''}" id="${p.id}" style="--c:${p.c}" aria-labelledby="${p.id}-name">
        <div class="proj__fig" aria-hidden="true"><svg viewBox="36 24 328 328" focusable="false"><g transform="${p.tf}">${p.art('h' + i, from(prev))}</g></svg></div>
        <div class="proj__words">
          <p class="meta"><span class="no">${i + 1}<i>/7</i></span><span class="where">${p.where}</span><span class="status${p.status === 'Live' ? ' status--live' : ''}">${p.status}</span></p>
          <h2 id="${p.id}-name">${p.n}</h2>
          <p class="line">${p.line}</p>
          ${dl}
          <a class="go" href="${p.go[0]}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ''}>${p.go[1]}${ext ? `<span class="sr-only">: ${p.n} (opens in a new tab)</span>` : ''}</a>
        </div>${img}
      </article>`;
}).join('\n      ');

const vessel = `<svg viewBox="0 30 400 400" focusable="false" aria-hidden="true"><g transform="translate(-66 56) rotate(-24 207 348)">${hand({ id: 'va', pose: 'cup', arm: 70 })}</g><g transform="translate(466 56) scale(-1 1) rotate(-24 207 348)">${hand({ id: 'vb', pose: 'cup', arm: 70 })}</g><g class="prop">${dots}</g></svg>`;
const wave = `<svg viewBox="0 0 400 400" focusable="false" aria-hidden="true"><g class="waver" transform="rotate(12 207 420)">${hand({ id: 'w', pose: 'wave', arm: 300 })}</g></svg>`;
const placing = `<svg viewBox="0 0 400 400" focusable="false" aria-hidden="true"><g class="placer">${hand({ id: 'pl', pose: 'flat', arm: 600 })}</g></svg>`;

const stone = (amt, what, rows) => `<li>
            <h3><span>${amt}</span></h3>
            <div>
              <p>${what}</p>
              <details><summary>What it pays for<span class="sr-only">: ${amt}</span></summary><ul>${rows.map(([a, b]) => `<li><span>${a}</span><span>${b}</span></li>`).join('')}</ul></details>
            </div>
          </li>`;

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <!-- A second take on /p/ for koH to look at: not linked, not in the sitemap, not indexed. -->
  <meta name="robots" content="noindex">
  <title>Every project is a hand | HAND Protocol</title>
  <meta name="description" content="Meet the small businesses and communities HAND brings people, tools and support together for.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Source+Serif+4:ital,wght@0,400;0,500;1,400&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/foundation-campaign/style.css?v=20261215">
  <link rel="stylesheet" href="/p/2/p2.css?v=1">
  <link rel="icon" type="image/svg+xml" href="/assets/favicon.svg">
  <meta name="theme-color" content="#0a0a0b">
  <script>document.documentElement.classList.add('js')</script>
</head>
<body>
  <a class="skip-link" href="#main">Skip to content</a>

  ${nav}

  <main id="main">
    <section class="top" aria-labelledby="title">
      <div class="container">
        <h1 id="title">Every project <span>is a hand.</span></h1>
        <p class="lede">HAND brings people, tools and support together for small businesses and communities. Pick a hand to meet one.</p>
      </div>
      <ol class="roll" id="projects" aria-label="Projects">
        ${roll}
      </ol>
    </section>

    <section class="projects" aria-label="The projects">
      ${arts}
    </section>

    <section class="vessel" aria-labelledby="vessel-title">
      <div class="container">
        <div class="vessel__fig">${vessel}</div>
        <div class="vessel__words">
          <h2 id="vessel-title">HAND is a vessel.</h2>
          <p>We campaign for funds to share out to projects as operational support. When a project says HAND facilitated something, we brought together the people, the tools and the support. The work belongs to the project.</p>
          <p class="aside">We intend to form a council that selects the projects. It isn’t in place yet. <a href="/governance/">How HAND is governed</a></p>
        </div>
      </div>
    </section>

    <section class="raise" id="give" aria-labelledby="raise-title">
      <div class="container">
        <div class="raise__ask">
          <h2 id="raise-title">The first stones</h2>
          <p>One raise for HAND, in three steps. Ongoing work like marketing gets costly for any good business. Contributors make it possible for HAND to support more of them.</p>
        </div>
        <div class="stones-wrap">
        <div class="raise__hand" aria-hidden="true">${placing}</div>
        <ol class="stones">
          ${stone('$33,000', 'Makes HAND official, plus work on the projects', [['Federal filing and Texas registration', '$1,875'], ['Legal counsel and bylaws', '$7,200'], ['Domain, hosting and infrastructure', '$4,500'], ['Brand identity and foundation site', '$4,500'], ['Insurance setup', '$1,500'], ['Admin cushion', '$2,425'], ['Project websites and branding', '$11,000']])}
          ${stone('$77,000', 'The first stone, plus six months of work', [['The first stone', '$33,000'], ['Ongoing legal and compliance', '$7,700'], ['Core infrastructure, tools and insurance', '$3,300'], ['Six-month part-time program lead', '$33,000']])}
          ${stone('$222,000', 'Full launch, and twelve months alongside the projects', [['Filing, compliance and legal', '$22,000'], ['Pilot websites, branding and ongoing support', '$33,000'], ['Core infrastructure, tools and insurance', '$11,000'], ['Twelve-month part-time program lead and operations', '$100,000'], ['Pilot program development and matching', '$33,000'], ['AI proof of concept', '$11,000'], ['Contingency and opportunity fund', '$12,000']])}
        </ol>
        </div>
        <div class="raise__give">
          <a href="/fund/" class="go go--main">Give to HAND</a>
          <p class="small">HAND isn’t incorporated yet and hasn’t applied for 501(c)(3) status. Gifts are not tax-deductible.</p>
        </div>
      </div>
    </section>
  </main>

  <footer class="footer">
    <div class="container">
      <a class="hello" href="/#contact"><span class="hello__hand">${wave}</span><span class="hello__words">Say hello. <span>A real person writes back.</span></span></a>
        ${foot}
  </footer>

  <script src="/discovery/nav.js" defer></script>
  <script src="/p/2/p2.js?v=1" defer></script>
  <script defer src="/assets/visit-beacon.js"></script>
  <script defer src="/assets/feedback-widget.js?v=4" data-source="Projects page (proposal 2)" data-avoid=".go, .stones summary, .hello"></script>
</body>
</html>
`;
fs.writeFileSync(OUT, html);
console.log('wrote', OUT.pathname, html.length);
