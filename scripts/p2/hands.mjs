// Authoring tool for /p/2/: one hand, built from a palm, an arm and five fingers.
// Each finger is three points (root, knuckle, tip). A pose is five fingers.
// Run by gen.mjs, which writes the drawings into web/p/2/index.html.
export const W = { t: 40, i: 33, m: 34, r: 32, p: 28 };
const ORDER = ['p', 'r', 'm', 'i', 't'];
const ROOT = { t: [152, 298], i: [160, 226], m: [194, 220], r: [228, 224], p: [258, 238] };
// tips/knuckles per pose; root is shared unless a pose gives 3 points
export const POSES = {
  open:  { t: [[108, 268], [80, 226]], i: [[151, 166], [143, 108]], m: [[193, 152], [192, 86]], r: [[235, 160], [243, 102]], p: [[272, 190], [287, 146]] },
  flat:  { t: [[118, 262], [104, 214]], i: [[158, 166], [157, 108]], m: [[193, 154], [193, 90]], r: [[228, 160], [229, 104]], p: [[260, 190], [263, 144]] },
  grip:  { t: [[172, 262], [226, 268]], i: [[158, 188], [164, 246]], m: [[194, 182], [198, 248]], r: [[229, 186], [231, 250]], p: [[259, 204], [259, 256]] },
  snip:  { t: [[190, 280], [234, 272]], i: [[150, 160], [134, 96]], m: [[202, 150], [214, 84]], r: [[230, 192], [232, 250]], p: [[259, 206], [259, 258]] },
  wing:  { t: [[112, 276], [84, 252]], i: [[168, 160], [208, 100]], m: [[218, 162], [276, 118]], r: [[254, 184], [316, 158]], p: [[276, 214], [330, 204]] },
  posts: { t: [[106, 262], [82, 214]], i: [[150, 164], [140, 100]], m: [[193, 150], [192, 78]], r: [[238, 160], [250, 98]], p: [[276, 192], [298, 148]] },
  point: { t: [[186, 274], [230, 262]], i: [[158, 160], [156, 92]], m: [[194, 186], [198, 250]], r: [[229, 190], [231, 252]], p: [[259, 206], [259, 258]] },
  hold:  { t: [[150, 250], [176, 214]], i: [[150, 178], [140, 132]], m: [[190, 166], [186, 114]], r: [[234, 172], [240, 122]], p: [[270, 198], [284, 158]] },
  cup:   { t: [[110, 272], [92, 232]], i: [[148, 176], [132, 128]], m: [[186, 162], [176, 106]], r: [[228, 164], [226, 108]], p: [[264, 190], [270, 142]] },
  pinch: { t: [[150, 252], [170, 206]], i: [[160, 176], [176, 150]], m: [[200, 162], [206, 108]], r: [[238, 170], [250, 120]], p: [[270, 198], [290, 160]] },
  wave:  { t: [[104, 272], [72, 236]], i: [[146, 168], [130, 112]], m: [[190, 152], [184, 86]], r: [[236, 158], [244, 98]], p: [[276, 188], [296, 142]] },
};
export const pts = (pose, f) => [ROOT[f], ...POSES[pose][f]];
export const d = (p) => `M${p[0][0]} ${p[0][1]}L${p[1][0]} ${p[1][1]}L${p[2][0]} ${p[2][1]}`;
const PALM = 'M172 204h62a46 46 0 0 1 46 46v52a46 46 0 0 1-46 46h-54a46 46 0 0 1-46-46v-60a38 38 0 0 1 38-38z';

// id: unique prefix. arm: length below the palm. under/over: extra drawing below/above the fingers.
export function hand({ id, pose = 'open', arm = 260, under = '', over = '', cuff = '', cls = '', attrs = '' }) {
  const fingers = ORDER.map((f) => {
    const p = pts(pose, f);
    return `<path id="${id}${f}" d="${d(p)}" stroke-width="${W[f]}"/>`;
  }).join('');
  const uses = ORDER.map((f) => `<use href="#${id}${f}" class="h-rim" stroke-width="${W[f] + 9}" clip-path="url(#${id}c)"/><use href="#${id}${f}" class="h-ink" stroke-width="${W[f]}"/>`).join('');
  return `<g class="h ${cls}" data-pose="${pose}" data-id="${id}" ${attrs}><defs><clipPath id="${id}c"><path d="${PALM}"/></clipPath><g class="h-f" fill="none" stroke-linecap="round" stroke-linejoin="round">${fingers}</g></defs>` +
    `<path class="h-arm" d="M207 318V${330 + arm}" fill="none" stroke-width="94" stroke-linecap="butt"/>${cuff}` +
    `<path class="h-palm" d="${PALM}"/><path class="h-line" d="M170 236q44 6 52 40t-14 58" fill="none"/>${under}` +
    `<g fill="none" stroke-linecap="round" stroke-linejoin="round">${uses}</g>${over}</g>`;
}
