// learn/content/agent-setup.json: how to connect each coding agent to the
// learn-mcp endpoint, shown on every course home after "Connect your coding
// agent" (learn.js). Checked here and merged into registry.js by the build.
//
//   [ { "key": "claude-code", "name": "Claude Code",
//       "steps": [ { "text": "...", "copy"?: "... {endpoint} ...",
//                    "link"?: "https://claude.ai/...{endpoint}", "label"?: "Button words" } ],
//       "fallback"?: [ { "text": "...", "copy"?: "... {endpoint} ... {token} ..." } ] } ]
//
// steps: the sign-in route (the app signs in to HAND Learn; nothing secret).
// fallback: the pasted code, for an app that takes one. In a step, {endpoint}
// becomes the endpoint URL (URL-encoded inside a link) and {token} the code
// just made, which only a fallback step may use; no other {placeholder}. A
// link is a button to an app's own add page, on AGENT_LINK_HOSTS only.

export const AGENT_KEY_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const AGENT_NAME_MAX = 40;
export const AGENT_STEPS = [1, 6];
export const AGENT_TEXT_MAX = 240;
export const AGENT_COPY_MAX = 800;
export const AGENT_PLACEHOLDERS = ['endpoint', 'token'];
export const AGENT_LINK_HOSTS = ['claude.ai', 'chatgpt.com'];
export const AGENT_LABEL_MAX = 40;
// Where learn-mcp answers, on the site's own origin (a rewrite; the older
// /.netlify/functions/learn-mcp is the same server).
export const AGENT_ENDPOINT_PATH = '/api/learn-mcp';
// The live endpoint the agent wrappers in learn/plugin/ point at (a test
// holds every wrapper to it; the card above uses the page's own origin).
export const AGENT_SITE = 'https://handprotocol.org';
export const AGENT_ENDPOINT = AGENT_SITE + AGENT_ENDPOINT_PATH;

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the file is usable.
export function validateAgentSetup(def) {
  if (!Array.isArray(def) || !def.length) return ['must be a non-empty JSON list of agents'];
  const errors = [];
  const keys = new Set();
  const [min, max] = AGENT_STEPS;
  def.forEach((a, i) => {
    const where = `agent ${a && isText(a.key) ? a.key : '#' + (i + 1)}`;
    if (!a || typeof a !== 'object' || Array.isArray(a)) { errors.push(`${where}: must be { key, name, steps }`); return; }
    if (!isText(a.key) || !AGENT_KEY_RE.test(a.key)) errors.push(`${where}: key must be lowercase letters, digits and hyphens`);
    else if (keys.has(a.key)) errors.push(`${where}: key is used twice`);
    if (isText(a.key)) keys.add(a.key);
    if (!isText(a.name) || a.name.length > AGENT_NAME_MAX) errors.push(`${where}: name is required, ${AGENT_NAME_MAX} characters at most`);
    for (const k of Object.keys(a)) if (!['key', 'name', 'steps', 'fallback'].includes(k)) errors.push(`${where}: unknown field "${k}"`);
    if (!Array.isArray(a.steps) || a.steps.length < min || a.steps.length > max) {
      errors.push(`${where}: steps must be a list of ${min} to ${max}`);
      return;
    }
    if (a.fallback !== undefined && (!Array.isArray(a.fallback) || a.fallback.length < min || a.fallback.length > max)) {
      errors.push(`${where}: fallback must be a list of ${min} to ${max}`);
      return;
    }
    const checkStep = (s, at, fallback) => {
      if (!s || typeof s !== 'object' || Array.isArray(s)) { errors.push(`${at}: must be { text, copy? }`); return; }
      if (!isText(s.text) || s.text.length > AGENT_TEXT_MAX) errors.push(`${at}: text is required, ${AGENT_TEXT_MAX} characters at most`);
      if (s.copy !== undefined && (!isText(s.copy) || s.copy.length > AGENT_COPY_MAX)) errors.push(`${at}: copy must be text, ${AGENT_COPY_MAX} characters at most`);
      for (const k of Object.keys(s)) if (!['text', 'copy', 'link', 'label'].includes(k)) errors.push(`${at}: unknown field "${k}"`);
      if (s.link !== undefined || s.label !== undefined) {
        let host = null;
        try { host = new URL(String(s.link).replace(/\{endpoint\}/g, 'x')).hostname; } catch (_) { /* not a URL */ }
        if (!isText(s.link) || !/^https:\/\//.test(s.link) || !AGENT_LINK_HOSTS.includes(host)) errors.push(`${at}: link must be https on ${AGENT_LINK_HOSTS.join(' or ')}`);
        if (!isText(s.label) || s.label.length > AGENT_LABEL_MAX) errors.push(`${at}: a link needs a label, ${AGENT_LABEL_MAX} characters at most`);
        if (fallback) errors.push(`${at}: a fallback step has no link`);
      }
      for (const field of ['text', 'copy', 'link', 'label']) {
        for (const [, name] of String(s[field] || '').matchAll(/\{([^{}\s]*)\}/g)) {
          // {43}: a count in a pattern the step checks the code against, not a placeholder.
          if (/^\d+(,\d*)?$/.test(name)) continue;
          if (!AGENT_PLACEHOLDERS.includes(name)) errors.push(`${at}: {${name}} is not a placeholder (use {endpoint} or {token})`);
          else if (name === 'token' && !fallback) errors.push(`${at}: {token} belongs in a fallback step (signing in needs no code)`);
        }
      }
    };
    a.steps.forEach((s, j) => checkStep(s, `${where} step ${j + 1}`, false));
    (a.fallback || []).forEach((s, j) => checkStep(s, `${where} fallback step ${j + 1}`, true));
  });
  return errors;
}
