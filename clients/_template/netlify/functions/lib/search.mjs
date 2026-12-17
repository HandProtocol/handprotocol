// The engine's `search` section (config.search): what the owner may change
// about how search engines and link previews see the site, without a deploy.
// A stored value wins over site.config.mjs `seo`; an empty one changes nothing,
// so a site that opts in and fills in nothing renders the same bytes.
//
//   pages      one row per page: title, description, share photo, kept out of search
//   business   type, areas served, price range, social profiles, address, hours
//   redirects  old address → a page on this site, answered 301 by lib/render.mjs
//
// The address and the hours are `private: true`: they may be a home address or
// a note in progress, so they leave this document only through the page's
// structured data, and only when the owner chose to show them.
//
// This module imports nothing from the engine, so lib/blocks.mjs, lib/site.mjs
// and lib/render.mjs can all use it.

export const SEARCH_SECTION = 'search';

// schema.org LocalBusiness types an owner would recognise. Another type stays
// possible in site.config.mjs seo.type ("As the site was set up").
const TYPES = [
  ['LocalBusiness', 'Local business (general)'], ['ProfessionalService', 'Professional service'], ['HealthAndBeautyBusiness', 'Health and beauty'],
  ['BeautySalon', 'Beauty salon'], ['HairSalon', 'Hair salon or barber'], ['NailSalon', 'Nail salon'], ['DaySpa', 'Day spa'], ['TattooParlor', 'Tattoo studio'],
  ['MedicalBusiness', 'Medical practice'], ['Dentist', 'Dentist'], ['ExerciseGym', 'Gym or fitness studio'], ['Restaurant', 'Restaurant'], ['CafeOrCoffeeShop', 'Café'],
  ['Bakery', 'Bakery'], ['BarOrPub', 'Bar'], ['FoodEstablishment', 'Other food business'], ['Store', 'Shop'], ['ClothingStore', 'Clothing shop'], ['Florist', 'Florist'],
  ['AutoRepair', 'Auto repair'], ['AutoDetailing', 'Auto detailing'], ['HomeAndConstructionBusiness', 'Home and construction'], ['GeneralContractor', 'General contractor'],
  ['Electrician', 'Electrician'], ['Plumber', 'Plumber'], ['HousePainter', 'House painter'], ['HVACBusiness', 'Heating and cooling'], ['RoofingContractor', 'Roofer'],
  ['MovingCompany', 'Moving company'], ['LegalService', 'Legal service'], ['AccountingService', 'Accounting'], ['FinancialService', 'Financial service'],
  ['InsuranceAgency', 'Insurance'], ['RealEstateAgent', 'Real estate'], ['LodgingBusiness', 'Lodging'], ['EntertainmentBusiness', 'Entertainment'],
  ['TravelAgency', 'Travel and tours'], ['ChildCare', 'Child care'], ['AnimalShelter', 'Animal shelter'],
];
const SHOW = [{ value: '', label: 'As the site was set up' }, { value: 'show', label: 'Show' }, { value: 'hide', label: 'Do not show' }];
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function searchSection() {
  return {
    key: SEARCH_SECTION,
    label: 'Found in search',
    help: 'Optional. Anything left empty stays as it is on the site now.',
    fields: [
      {
        key: 'pages', type: 'list', label: 'Pages in search', max: 60, help: 'One row per page you want to word yourself.',
        item: [
          { key: 'path', type: 'text', label: 'Page address, for example / or /about', max: 200 },
          { key: 'title', type: 'text', label: 'Title in search results', max: 70 },
          { key: 'description', type: 'textarea', label: 'Description in search results', max: 200 },
          { key: 'image', type: 'text', label: 'Share photo (the photo’s id)', max: 36 },
          { key: 'hide', type: 'toggle', label: 'Keep this page out of search' },
        ],
      },
      { key: 'business_type', type: 'select', label: 'Kind of business', options: [{ value: '', label: 'As the site was set up' }, ...TYPES.map(([value, label]) => ({ value, label }))] },
      { key: 'areas', type: 'list', label: 'Areas served', max: 30, item: [{ key: 'name', type: 'text', label: 'City or region', max: 80 }] },
      { key: 'price_range', type: 'text', label: 'Price range, for example $$ or $60-$120', max: 60 },
      { key: 'socials', type: 'list', label: 'Profiles elsewhere', max: 20, help: 'Full links, starting with https://', item: [{ key: 'url', type: 'text', label: 'Link', max: 300 }] },
      { key: 'show_address', type: 'select', label: 'Address in search results', options: SHOW },
      { key: 'address_street', type: 'text', label: 'Street', max: 120, private: true, help: 'Only you see this unless the address is set to Show.' },
      { key: 'address_city', type: 'text', label: 'City', max: 80, private: true },
      { key: 'address_region', type: 'text', label: 'State or region', max: 60, private: true },
      { key: 'address_postal', type: 'text', label: 'Postal code', max: 20, private: true },
      { key: 'address_country', type: 'text', label: 'Country, for example US', max: 20, private: true },
      { key: 'show_hours', type: 'select', label: 'Hours in search results', options: SHOW },
      {
        key: 'hours', type: 'list', label: 'Hours', max: 21, private: true, help: 'Only used when the hours are set to Show.',
        item: [
          { key: 'day', type: 'select', label: 'Day', options: DAYS },
          { key: 'opens', type: 'text', label: 'Opens, for example 09:00', max: 10 },
          { key: 'closes', type: 'text', label: 'Closes, for example 17:00', max: 10 },
        ],
      },
      {
        key: 'redirects', type: 'list', label: 'Old addresses', max: 300, help: 'Sends an old address on this site to a page that exists now.',
        item: [
          { key: 'from', type: 'text', label: 'Old address, for example /old-page', max: 300 },
          { key: 'to', type: 'text', label: 'Goes to, for example /about', max: 300 },
        ],
      },
    ],
  };
}

export function searchDefaults() {
  return Object.fromEntries(searchSection().fields.map((f) => [f.key, f.type === 'list' ? [] : '']));
}

const rows = (v) => (Array.isArray(v) ? v.filter((r) => r && typeof r === 'object') : []);
const text = (v) => String(v == null ? '' : v).trim();

// --- pages -------------------------------------------------------------------

export function normalizePath(p) {
  const s = text(p);
  return s.length > 1 && s.endsWith('/') ? s.slice(0, -1) : s;
}

// The stored row for a route, or null. The first row for a page counts.
export function pageSearch(content, path = '/') {
  const sec = content && content[SEARCH_SECTION];
  return (sec && rows(sec.pages).find((r) => normalizePath(r.path) === path)) || null;
}

export function hiddenFromSearch(content, path) {
  const row = pageSearch(content, path);
  return Boolean(row && row.hide);
}

// --- business facts ----------------------------------------------------------

const HTTPS = /^https:\/\/[^\s"'<>]+$/i;
const COUNTRY = /^[A-Za-z]{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

// config.seo with the owner's stored values on top. The same object comes
// back when nothing is stored.
export function searchFacts(content, seo) {
  const s = content && content[SEARCH_SECTION];
  if (!s || typeof s !== 'object') return seo;
  const out = { ...seo };
  if (text(s.business_type)) out.type = text(s.business_type);
  const areas = rows(s.areas).map((r) => text(r.name)).filter(Boolean);
  if (areas.length) out.areaServed = areas;
  if (text(s.price_range)) out.priceRange = text(s.price_range);
  const socials = rows(s.socials).map((r) => text(r.url)).filter((u) => HTTPS.test(u));
  if (socials.length) out.sameAs = socials;
  if (s.show_address === 'hide') {
    out.address = null;
    out.geo = null; // a pin on the map is the address too
  } else if (s.show_address === 'show') {
    const a = {
      streetAddress: text(s.address_street), addressLocality: text(s.address_city), addressRegion: text(s.address_region),
      postalCode: text(s.address_postal), addressCountry: COUNTRY.test(text(s.address_country)) ? text(s.address_country).toUpperCase() : '',
    };
    const given = Object.fromEntries(Object.entries(a).filter(([, v]) => v));
    if (Object.keys(given).length) {
      out.address = { '@type': 'PostalAddress', ...given };
      out.geo = null; // the configured pin belongs to the configured address
    }
  }
  if (s.show_hours === 'hide') out.hours = [];
  else if (s.show_hours === 'show') {
    const hours = rows(s.hours).filter((h) => DAYS.includes(h.day) && TIME.test(text(h.opens)) && TIME.test(text(h.closes)));
    if (hours.length) out.hours = hours.map((h) => ({ dayOfWeek: h.day, opens: text(h.opens), closes: text(h.closes) }));
  }
  return out;
}

// --- redirects ---------------------------------------------------------------

// The compared spelling of an address: decoded, lower case, no trailing slash.
export function redirectKey(path) {
  let p = normalizePath(path);
  try { p = decodeURIComponent(p); } catch (_) { /* a stray % stays as typed */ }
  return normalizePath(p).toLowerCase();
}

// Addresses the engine or the host answers. A redirect never touches them.
const RESERVED = /^\/(admin|api|assets|img|booking|review|\.netlify|\.well-known|calendar\.ics|sitemap\.xml|robots\.txt|favicon[^/]*|index\.html)(\/|$)/i;
// A path on this site: one leading slash (two, or a backslash, is another host to a browser).
const FROM = /^\/[^/\\\s?#"'<>][^\\\s?#"'<>]*$/;
const TO = /^\/(?:[^/\\\s"'<>][^\\\s"'<>]*)?$/;
const hasControl = (s) => [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

function redirectProblem(row, routes) {
  const from = text(row.from), to = text(row.to);
  const key = redirectKey(from);
  if (!FROM.test(from) || hasControl(key) || key.startsWith('//') || key.includes('\\')) return `“${from}” is not an address on this site. Write it like /old-page, without the domain or a ?.`;
  if (RESERVED.test(key)) return `“${from}” is used by the site itself.`;
  if (routes.some((r) => redirectKey(r) === key)) return `“${from}” is a page on the site now, so it cannot be sent elsewhere.`;
  let decoded = to;
  try { decoded = decodeURIComponent(to); } catch (_) { /* checked as typed */ }
  if (!TO.test(to) || hasControl(decoded) || /^\/[/\\]/.test(decoded)) return `“${to}” is not an address on this site. Write it like /about.`;
  return '';
}

const target = (to) => redirectKey(to.split(/[?#]/)[0] || '/');

// { key → to } of the rows that hold up: valid, first one wins, none in a loop.
export function redirectMap(content, routes = ['/']) {
  const map = new Map();
  for (const r of rows(content && content[SEARCH_SECTION] && content[SEARCH_SECTION].redirects)) {
    if (!redirectProblem(r, routes) && !map.has(redirectKey(r.from))) map.set(redirectKey(r.from), text(r.to));
  }
  return map;
}

function follow(map, key) {
  const seen = new Set([key]);
  let to = map.get(key);
  while (map.has(target(to))) {
    const next = target(to);
    if (seen.has(next)) return null; // a loop
    seen.add(next);
    to = map.get(next);
  }
  return to;
}

// Where an unknown address goes, or null. A chain (/a → /b → /c) is followed
// here, so a visitor and a crawler get one hop.
export function redirectFor(content, pathname, routes = ['/']) {
  const map = redirectMap(content, routes);
  const key = redirectKey(pathname);
  return map.has(key) ? follow(map, key) : null;
}

// --- checks before a publish ---------------------------------------------------

// What is wrong with a sanitized search section, as [{ path, message }].
// Empty rows are fine (the editor adds a row before it is filled in).
export function searchProblems(search, { routes = ['/'], mediaIds = null } = {}) {
  const out = [];
  const bad = (path, message) => out.push({ path: `${SEARCH_SECTION}.${path}`, message });
  if (!search || typeof search !== 'object') return out;
  const seenPages = new Set();
  for (const r of rows(search.pages)) {
    const p = normalizePath(r.path);
    if (!p && !r.title && !r.description && !r.image && !r.hide) continue;
    if (!routes.includes(p)) bad('pages', `“${p}” is not a page on this site. The pages are ${routes.join(', ')}.`);
    else if (seenPages.has(p)) bad('pages', `The page ${p} is listed twice.`);
    seenPages.add(p);
    if (r.image && mediaIds && !mediaIds.includes(r.image)) bad('pages', `The share photo for ${p} is not one of the site’s photos.`);
  }
  for (const r of rows(search.socials)) if (text(r.url) && !HTTPS.test(text(r.url))) bad('socials', `“${text(r.url)}” needs to be a full link that starts with https://`);
  if (text(search.address_country) && !COUNTRY.test(text(search.address_country))) bad('address_country', 'The country is two letters, for example US.');
  for (const r of rows(search.hours)) {
    if (!text(r.opens) && !text(r.closes)) continue;
    if (!TIME.test(text(r.opens)) || !TIME.test(text(r.closes))) bad('hours', `${r.day}: write times like 09:00 and 17:00.`);
  }
  const map = new Map();
  for (const r of rows(search.redirects)) {
    if (!text(r.from) && !text(r.to)) continue;
    const problem = redirectProblem(r, routes);
    if (problem) { bad('redirects', problem); continue; }
    if (map.has(redirectKey(r.from))) { bad('redirects', `“${text(r.from)}” is listed twice.`); continue; }
    map.set(redirectKey(r.from), text(r.to));
  }
  for (const key of map.keys()) if (follow(map, key) === null) { bad('redirects', `“${key}” ends up going in a circle.`); break; }
  return out;
}
