// learn/content/agent-setup.json: how to connect each coding agent to the
// learn-mcp endpoint, shown on every course home after "Connect your coding
// agent" (learn.js). Checked here and merged into registry.js by the build.
//
//   [ { "key": "claude-code", "name": "Claude Code",
//       "steps": [ { "os"?: "unix", "text": "...", "copy"?: "... {endpoint} ... {token} ..." } ] } ]
//
// os is "unix" (Mac or Linux) or "windows", for a step that differs: the card
// then asks which computer it is and shows only those steps. Both must be there.
//
// In a step, {endpoint} becomes the endpoint URL and {token} the code just
// made; no other {placeholder} is allowed.

export const AGENT_KEY_RE = /^[a-z][a-z0-9-]{0,30}$/;
export const AGENT_NAME_MAX = 40;
export const AGENT_STEPS = [1, 6];
export const AGENT_TEXT_MAX = 240;
export const AGENT_COPY_MAX = 800;
export const AGENT_OS = ['unix', 'windows'];
export const AGENT_PLACEHOLDERS = ['endpoint', 'token'];
// Where learn-mcp answers, on the site's own origin.
export const AGENT_ENDPOINT_PATH = '/.netlify/functions/learn-mcp';
// The live endpoint the agent wrappers in learn/plugin/ point at (a test
// holds every wrapper to it; the card above uses the page's own origin).
export const AGENT_SITE = 'https://handprotocol.org';
export const AGENT_ENDPOINT = AGENT_SITE + AGENT_ENDPOINT_PATH;

// learn/content/agent-signin.json: one entry per app, for the card once sign-in
// from an app is open (learn-api's agent_tokens says so; until then the card
// above is what a learner sees).
//
//   [ { "key": "codex", "name": "Codex", "code"?: "codex",
//       "steps": [ { "text": "...", "copy"?: "... {endpoint} ...",
//                    "link"?: "https://claude.ai/...{endpoint}", "label"?: "Button words" } ] } ]
//
// A sign-in step never holds a code, so {endpoint} is the only placeholder
// (URL-encoded inside a link). code names the agent-setup.json entry whose
// steps are "Use a code instead", for an app that takes one. A link is a
// button to an app's own add page, on AGENT_LINK_HOSTS only.
export const AGENT_LINK_HOSTS = ['claude.ai'];
export const AGENT_LABEL_MAX = 40;
// The same server as AGENT_ENDPOINT_PATH, at its shorter address.
export const AGENT_SIGNIN_PATH = '/api/learn-mcp';

const isText = (v) => typeof v === 'string' && v.trim() !== '';

// Returns a list of problems; empty means the file is usable.
export function validateAgentSetup(def) {
  return validate(def, { fields: ['key', 'name', 'steps'], stepFields: ['text', 'copy', 'os'], placeholders: AGENT_PLACEHOLDERS });
}

// setup: the parsed agent-setup.json, for the entries "code" names.
export function validateAgentSignin(def, setup = []) {
  const errors = validate(def, { fields: ['key', 'name', 'steps', 'code'], stepFields: ['text', 'copy', 'link', 'label', 'os'], placeholders: ['endpoint'] });
  if (!Array.isArray(def)) return errors;
  const known = (Array.isArray(setup) ? setup : []).map((a) => a && a.key);
  def.forEach((a) => {
    if (!a || typeof a !== 'object') return;
    if (a.code !== undefined && !known.includes(a.code)) errors.push(`agent ${a.key}: code "${a.code}" is not in agent-setup.json`);
    (Array.isArray(a.steps) ? a.steps : []).forEach((s, j) => {
      if (!s || (s.link === undefined && s.label === undefined)) return;
      const at = `agent ${a.key} step ${j + 1}`;
      let url = null;
      try { url = new URL(String(s.link).replace(/\{endpoint\}/g, 'x')); } catch (_) { /* not a URL */ }
      if (!url || url.protocol !== 'https:' || !AGENT_LINK_HOSTS.includes(url.host)) errors.push(`${at}: link must be https on ${AGENT_LINK_HOSTS.join(' or ')}`);
      if (!isText(s.label) || s.label.length > AGENT_LABEL_MAX) errors.push(`${at}: a link needs a label, ${AGENT_LABEL_MAX} characters at most`);
    });
  });
  return errors;
}

function validate(def, { fields, stepFields, placeholders }) {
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
    for (const k of Object.keys(a)) if (!fields.includes(k)) errors.push(`${where}: unknown field "${k}"`);
    if (!Array.isArray(a.steps) || a.steps.length < min || a.steps.length > max) {
      errors.push(`${where}: steps must be a list of ${min} to ${max}`);
      return;
    }
    const oses = AGENT_OS.filter((os) => a.steps.some((s) => s && s.os === os));
    if (oses.length === 1) errors.push(`${where}: has steps for ${oses[0]} only; add the ${AGENT_OS.find((os) => os !== oses[0])} ones`);
    a.steps.forEach((s, j) => {
      const at = `${where} step ${j + 1}`;
      if (!s || typeof s !== 'object' || Array.isArray(s)) { errors.push(`${at}: must be { text, copy? }`); return; }
      if (!isText(s.text) || s.text.length > AGENT_TEXT_MAX) errors.push(`${at}: text is required, ${AGENT_TEXT_MAX} characters at most`);
      if (s.copy !== undefined && (!isText(s.copy) || s.copy.length > AGENT_COPY_MAX)) errors.push(`${at}: copy must be text, ${AGENT_COPY_MAX} characters at most`);
      if (s.os !== undefined && !AGENT_OS.includes(s.os)) errors.push(`${at}: os must be ${AGENT_OS.join(' or ')}`);
      for (const k of Object.keys(s)) if (!stepFields.includes(k)) errors.push(`${at}: unknown field "${k}"`);
      for (const field of stepFields) {
        for (const [, name] of String(s[field] || '').matchAll(/\{([^{}\s]*)\}/g)) {
          // {43}: a count in a pattern the step checks the code against, not a placeholder.
          if (/^\d+(,\d*)?$/.test(name)) continue;
          if (!placeholders.includes(name)) errors.push(`${at}: {${name}} is not a placeholder (use ${placeholders.map((p) => `{${p}}`).join(' or ')})`);
        }
      }
    });
  });
  return errors;
}
