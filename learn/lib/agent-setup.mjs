// learn/content/agent-setup.json: how to connect each coding agent to the
// learn-mcp endpoint, shown on every course home after "Connect your coding
// agent" (learn.js). Checked here and merged into registry.js by the build.
//
//   [ { "key": "claude-code", "name": "Claude Code",
//       "steps": [ { "text": "...", "copy"?: "... {endpoint} ... {token} ..." } ] } ]
//
// In a step, {endpoint} becomes the endpoint URL and {token} the code just
// made; no other {placeholder} is allowed.

export const AGENT_KEY_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const AGENT_NAME_MAX = 40;
export const AGENT_STEPS = [1, 6];
export const AGENT_TEXT_MAX = 240;
export const AGENT_COPY_MAX = 800;
export const AGENT_PLACEHOLDERS = ['endpoint', 'token'];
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
    for (const k of Object.keys(a)) if (!['key', 'name', 'steps'].includes(k)) errors.push(`${where}: unknown field "${k}"`);
    if (!Array.isArray(a.steps) || a.steps.length < min || a.steps.length > max) {
      errors.push(`${where}: steps must be a list of ${min} to ${max}`);
      return;
    }
    a.steps.forEach((s, j) => {
      const at = `${where} step ${j + 1}`;
      if (!s || typeof s !== 'object' || Array.isArray(s)) { errors.push(`${at}: must be { text, copy? }`); return; }
      if (!isText(s.text) || s.text.length > AGENT_TEXT_MAX) errors.push(`${at}: text is required, ${AGENT_TEXT_MAX} characters at most`);
      if (s.copy !== undefined && (!isText(s.copy) || s.copy.length > AGENT_COPY_MAX)) errors.push(`${at}: copy must be text, ${AGENT_COPY_MAX} characters at most`);
      for (const k of Object.keys(s)) if (!['text', 'copy'].includes(k)) errors.push(`${at}: unknown field "${k}"`);
      for (const field of ['text', 'copy']) {
        for (const [, name] of String(s[field] || '').matchAll(/\{([^{}\s]*)\}/g)) {
          // {43}: a count in a pattern the step checks the code against, not a placeholder.
          if (/^\d+(,\d*)?$/.test(name)) continue;
          if (!AGENT_PLACEHOLDERS.includes(name)) errors.push(`${at}: {${name}} is not a placeholder (use {endpoint} or {token})`);
        }
      }
    });
  });
  return errors;
}
