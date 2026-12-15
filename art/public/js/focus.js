// The progress strip on the Daily page: one column a day, a stack of watercolour segments per
// project sized by that day's changed lines, coloured by its pigment. Hover, focus or a first tap
// shows the day's top projects; a click (or a second tap) opens that day's piece. The legend below
// filters the strip to one project's focus over time.
import { stripColumns, columnHeight, activeProjects } from './progress.js';
import { fmt, deltaText, nameForSlug, weekFocus, mapOrder, plural, monthName } from './state.js';
import { dayLabel } from './days.js';

const $ = id => document.getElementById(id);
const GREY = '#8d867b'; // a slug with no pool (Develop): pencil grey
const SPAN = 120; // the tallest column, px

export function initFocus({ days, data }){
  const strip = $('strip'), scroller = $('strip-scroll'), detail = $('strip-detail'), legend = $('legend');
  const projects = data?.projects || [];
  const nameOf = Object.fromEntries(projects.map(p => [p.slug, p.name]));
  const colourOf = Object.fromEntries(projects.map(p => [p.slug, p.color]));
  const changeOn = Object.fromEntries(days.map(e => [e.date, e.changes || {}]));
  const name = slug => nameForSlug(slug, nameOf);
  let only = null, picked = null, cols = [];

  const week = weekFocus(days, days[0]?.date);
  $('week-focus').textContent = week.length ? `Most focus this week: ${week.map(name).join(', ')}` : 'A quiet week.';

  function describe(date){
    const c = Object.entries(changeOn[date] || {}).filter(([slug]) => !only || slug === only)
      .sort((a, b) => (b[1][0] + b[1][1]) - (a[1][0] + a[1][1]));
    if (!c.length) return only ? `${name(only)}: no change` : 'a quiet day';
    return c.slice(0, 3).map(([slug, [a, r]]) => `${name(slug)} ${deltaText(a, r)}`).join(' · ') + (c.length > 3 ? ` and ${plural(c.length - 3, 'more project')}` : '');
  }
  function show(a){
    if (!a) return;
    const date = a.dataset.date;
    detail.replaceChildren();
    const b = document.createElement('b'); b.textContent = dayLabel(date) + ': ';
    const t = document.createTextNode(describe(date) + '. ');
    const link = document.createElement('a'); link.href = a.href; link.textContent = 'Open this piece';
    detail.append(b, t, link);
  }

  function render(){
    cols = stripColumns(days, { only });
    const max = Math.max(0, ...cols.map(c => c.total));
    const items = cols.map((c, i) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'col'; a.href = `/#day=${c.date}&seed=${c.seed}`; a.dataset.date = c.date;
      a.tabIndex = -1;
      a.setAttribute('aria-label', `${dayLabel(c.date)}: ${c.total ? fmt(c.total) + ' lines changed, ' + describe(c.date) : describe(c.date)}`);
      a.style.setProperty('--h', columnHeight(c.total, max, { span: SPAN }) + 'px');
      for (const s of c.segs){
        const seg = document.createElement('i');
        seg.style.setProperty('--c', colourOf[s.slug] || GREY);
        seg.style.setProperty('--n', String(s.n));
        a.append(seg);
      }
      if (!c.total) a.classList.add('quiet');
      li.append(a);
      // The first day of each month carries its name under the strip.
      if (c.date.endsWith('-01') || i === 0){
        const m = document.createElement('span'); m.className = 'm'; m.setAttribute('aria-hidden', 'true');
        // The same short month names as the painting and the film (Sep, not Sept).
        m.textContent = c.date.slice(5, 7) === '01' || i === 0 ? monthName(c.date.slice(0, 7), { short: true }) : monthName(c.date.slice(0, 7), { short: true }).slice(0, 3);
        li.append(m);
      }
      return li;
    });
    strip.replaceChildren(...items);
    const last = strip.lastElementChild?.firstElementChild;
    const keep = picked && strip.querySelector(`a[data-date="${picked}"]`);
    (keep || last)?.setAttribute('tabindex', '0');
    show(keep || last);
  }

  // Today sits at the right; older days are a scroll to the left.
  function toEnd(){ scroller.scrollLeft = scroller.scrollWidth; }

  // Keyboard: one tab stop, the arrow keys move between days.
  strip.addEventListener('keydown', e => {
    const a = e.target.closest('a.col');
    if (!a) return;
    const all = [...strip.querySelectorAll('a.col')], i = all.indexOf(a);
    const j = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: all.length - 1, PageUp: i - 30, PageDown: i + 30 }[e.key];
    if (j === undefined) return;
    e.preventDefault();
    const n = all[Math.max(0, Math.min(all.length - 1, j))];
    a.tabIndex = -1; n.tabIndex = 0; n.focus(); n.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  strip.addEventListener('focusin', e => { const a = e.target.closest('a.col'); if (a){ picked = a.dataset.date; show(a); } });
  strip.addEventListener('pointerover', e => { if (e.pointerType !== 'mouse') return; const a = e.target.closest('a.col'); if (a) show(a); });
  // A first tap on a touch screen shows the day; a second tap on the same day opens it.
  let touched = false;
  strip.addEventListener('pointerdown', e => { touched = e.pointerType !== 'mouse'; });
  strip.addEventListener('click', e => {
    const a = e.target.closest('a.col');
    if (!a || !touched) return;
    if (picked !== a.dataset.date || !a.classList.contains('picked')){
      e.preventDefault();
      strip.querySelector('a.picked')?.classList.remove('picked');
      a.classList.add('picked'); picked = a.dataset.date; show(a);
    }
  });

  // The legend: every project that changed somewhere, in colour-map order; one press filters.
  const active = new Set(activeProjects(days).map(p => p.slug));
  const order = mapOrder(projects).map(p => p.slug).filter(s => active.has(s));
  for (const s of active) if (!order.includes(s)) order.push(s); // Develop and other pool-less slugs last
  const chip = (slug, label) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip';
    b.setAttribute('aria-pressed', String(slug === only));
    if (slug){ const sw = document.createElement('span'); sw.className = 'dot'; sw.setAttribute('aria-hidden', 'true'); sw.style.setProperty('--c', colourOf[slug] || GREY); b.append(sw); }
    b.append(document.createTextNode(label));
    b.addEventListener('click', () => {
      only = only === slug ? null : slug;
      for (const c of legend.children) c.setAttribute('aria-pressed', String((c.dataset.slug || null) === only));
      render(); toEnd();
    });
    if (slug) b.dataset.slug = slug;
    return b;
  };
  legend.replaceChildren(chip(null, 'All projects'), ...order.map(s => chip(s, name(s))));

  render();
  requestAnimationFrame(toEnd);
}
