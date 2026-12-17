// "Tell HAND I built something": an optional note to the people who made the
// skill. Off until the person says yes. The note holds only what is printed
// first: the site's address and the person's name stay out unless asked for.
export const SHARE_URL = 'https://handprotocol.org/.netlify/functions/feedback';
const SKILL = 'hand-client-seo';

// audits: the rows in state.json. built/site/name: only what the person typed.
export function buildShare({ audits = [], url = null, built = '', site = false, name = '' } = {}) {
  const rows = audits.filter((x) => !url || x.url === url);
  const [first, last] = [rows[0], rows.at(-1)];
  const lines = [`I used HAND's ${SKILL} skill and built something.`];
  if (built) lines.push(`What I built: ${built}`);
  if (last) lines.push(rows.length > 1 && first.score !== last.score ? `SEO score: ${first.score} to ${last.score} out of 100.` : `SEO score: ${last.score} out of 100.`);
  if (site && url) lines.push(`The site: ${url}`);
  return { text: lines.join('\n').slice(0, 2000), path: `/skills/${SKILL}/`, title: 'Built with a HAND skill', source: `skill: ${SKILL}`, name: String(name || '').slice(0, 80), tags: ['skill', 'built-something'] };
}

export async function sendShare(note, { url = process.env.HAND_SHARE_URL || SHARE_URL } = {}) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(note), signal: AbortSignal.timeout(15000) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.status !== 'synced') throw new Error(`HAND did not get the note (${body.error || `answer ${res.status}`})`);
  return body;
}
