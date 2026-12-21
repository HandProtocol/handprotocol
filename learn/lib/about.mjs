// What the "How these lessons are made" page (/academy/about/) is built from,
// and the copy rule it and the terms page keep: no AI model is named (koH
// 2026-12-11; HAND's stance is "bleeding edge and sovereign", using leading
// and experimental models). One exception, koH the same day: the about page
// says the lessons are built with Claude (ABOUT_PAGE_NAMES). Add "revised
// with ChatGPT" (and ChatGPT here) only once a ChatGPT pass has happened.

// Names of AI models and the companies known by them. Matched as whole
// words, any case. Plain English words that are also model names (opus,
// sonnet, haiku, phi) are left out: they would catch ordinary prose.
export const MODEL_NAMES = [
  'Claude', 'Anthropic', 'ChatGPT', 'GPT', 'OpenAI', 'Gemini', 'Gemma', 'Bard',
  'Llama', 'Mistral', 'Mixtral', 'Qwen', 'DeepSeek', 'Grok', 'Copilot', 'Kimi',
];
// The only names the about page may say (see the header). The terms page says none.
export const ABOUT_PAGE_NAMES = ['Claude'];
const MODEL_RE = new RegExp(`\\b(?:${MODEL_NAMES.join('|')})(?:[-\\s]?\\d[\\w.]*)?\\b`, 'gi');

// Every model name in the readable parts of a page (text, and the
// attributes people read: content, title, alt, aria-label). Link targets
// are not read as words: a course home's URL may carry a product's name.
export function modelNamesIn(html) {
  const s = String(html).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ');
  const attrs = [...s.matchAll(/\s(?:content|title|placeholder|aria-label|alt)="([^"]*)"/g)].map((m) => m[1]);
  const text = [s.replace(/<[^>]*>/g, ' '), ...attrs].join(' ');
  return [...new Set((text.match(MODEL_RE) || []).map((m) => m.trim()))];
}

// A chapter's source list: the <li> items of its section headed "Sources"
// (each course writes one per chapter; marketing-pro has them all). Inner
// HTML as written, links and all. [] when the chapter has none.
export function chapterSources(html) {
  const m = /<section\b[^>]*>\s*<h2\b[^>]*>\s*Sources\s*<\/h2>([\s\S]*?)<\/section>/i.exec(String(html));
  if (!m) return [];
  return [...m[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].map((x) => x[1].replace(/\s+/g, ' ').trim());
}

// The links in a source list, for the test that every one reaches the page.
export const sourceLinks = (items) => items.flatMap((i) => [...i.matchAll(/href="([^"]+)"/g)].map((m) => m[1]));
