// The coding-agent wrappers in learn/plugin/ (Claude Code plugin, Codex and
// Gemini CLI setups), the plugin list at .claude-plugin/marketplace.json, and
// the connect card's steps in learn/content/agent-signin.json, with the code route
// in agent-setup.json. Formats follow
// the agents' docs as read on 2026-12-05 (see each README).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { REPO } from './helpers/fake-backend.mjs';
import { AGENT_ENDPOINT, AGENT_SIGNIN_PATH, AGENT_SITE } from '../lib/agent-setup.mjs';
import { coachOutputs, COACH_SOURCE, COACH_TARGETS } from '../scripts/build-coach.mjs';

const read = (rel) => fs.readFileSync(path.join(REPO, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(REPO, rel));
const json = (rel) => JSON.parse(read(rel));

const PLUGIN_DIR = 'learn/plugin';
const MARKETPLACE = '.claude-plugin/marketplace.json';
const SETUP = 'learn/content/agent-setup.json';
const SIGNIN = 'learn/content/agent-signin.json';
const RAW_BASE = 'https://raw.githubusercontent.com/HandProtocol/handprotocol/main/';

function walk(rel) {
  const out = [];
  for (const e of fs.readdirSync(path.join(REPO, rel), { withFileTypes: true })) {
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) out.push(...walk(r));
    else out.push(r);
  }
  return out;
}
const PLUGIN_FILES = walk(PLUGIN_DIR);
const ALL_FILES = [...PLUGIN_FILES, MARKETPLACE];

// The small part of TOML the Codex config uses: comments, [tables], and
// key = "string" | integer | true | false. Anything else is an error.
export function parseTomlSubset(src) {
  const root = {};
  let table = root;
  src.split('\n').forEach((line, i) => {
    const s = line.replace(/^\s+|\s+$/g, '');
    if (!s || s.startsWith('#')) return;
    let m = /^\[([A-Za-z0-9_.-]+)\]$/.exec(s);
    if (m) {
      table = root;
      for (const k of m[1].split('.')) table = table[k] = table[k] || {};
      return;
    }
    m = /^([A-Za-z0-9_-]+)\s*=\s*(.+?)\s*(#.*)?$/.exec(s);
    if (!m) throw new Error(`line ${i + 1}: not understood: ${s}`);
    const v = m[2];
    let val;
    if (/^"([^"\\]|\\.)*"$/.test(v)) val = JSON.parse(v);
    else if (/^-?\d+$/.test(v)) val = Number(v);
    else if (v === 'true' || v === 'false') val = v === 'true';
    else throw new Error(`line ${i + 1}: value not understood: ${v}`);
    if (m[1] in table) throw new Error(`line ${i + 1}: ${m[1]} set twice`);
    table[m[1]] = val;
  });
  return root;
}

// Prose of a Markdown file: no fenced code, inline code or HTML comments.
const proseOfMarkdown = (md) => md
  .replace(/^---\n([\s\S]*?)\n---\n/, '$1\n')
  .replace(/<!--[\s\S]*?-->/g, ' ')
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/`[^`\n]*`/g, ' ');

const TOOL_NAMES = [...read('netlify/functions/learn-mcp.js').matchAll(/^\s+name: '(learn_[a-z_]+)',$/gm)].map((m) => m[1]);
const INSTRUCTION_FILES = [COACH_SOURCE, ...COACH_TARGETS.map((t) => t.rel), 'learn/plugin/claude/skills/next/SKILL.md'];

describe('every config file parses', () => {
  test('JSON and TOML files, and json code blocks in the READMEs', () => {
    const jsonFiles = ALL_FILES.filter((f) => f.endsWith('.json'));
    const tomlFiles = ALL_FILES.filter((f) => f.endsWith('.toml'));
    assert.ok(jsonFiles.length >= 4 && tomlFiles.length >= 1);
    for (const f of jsonFiles) assert.doesNotThrow(() => json(f), f);
    for (const f of tomlFiles) assert.doesNotThrow(() => parseTomlSubset(read(f)), f);
    for (const f of ALL_FILES.filter((x) => x.endsWith('.md'))) {
      for (const [, body] of read(f).matchAll(/```json\n([\s\S]*?)```/g)) {
        const text = body.trim().startsWith('"') ? `{${body}}` : body;
        assert.doesNotThrow(() => JSON.parse(text), `${f}: ${body.slice(0, 40)}`);
      }
    }
  });
  test('the TOML reader refuses what it does not know', () => {
    assert.deepEqual(parseTomlSubset('# c\n[a.b]\nx = "y"\nn = 2\nt = true\n'), { a: { b: { x: 'y', n: 2, t: true } } });
    assert.throws(() => parseTomlSubset('x = [1]'), /value not understood/);
    assert.throws(() => parseTomlSubset('x = "a"\nx = "b"'), /set twice/);
  });
});

describe('Claude Code plugin', () => {
  const manifest = json('learn/plugin/claude/.claude-plugin/plugin.json');
  const mcp = json('learn/plugin/claude/.mcp.json');
  const market = json(MARKETPLACE);

  test('plugin.json: a name Claude Code accepts, and no setting for a code (the learner signs in)', () => {
    assert.equal(manifest.name, 'hand-learn');
    assert.match(manifest.name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.doesNotMatch(manifest.name, /^(claude|anthropic|anthropics|cc-plugin)-|^(claude|anthropic|anthropics|claude-code|claude-mods)$/);
    for (const k of ['version', 'description', 'author']) assert.ok(manifest[k], k);
    assert.ok(manifest.author.name);
    assert.equal(manifest.userConfig, undefined);
  });
  test('.mcp.json: one remote http server and no header, so Claude Code signs in (OAuth) on its 401', () => {
    const servers = Object.entries(mcp.mcpServers);
    assert.equal(servers.length, 1);
    const [name, s] = servers[0];
    assert.equal(name, 'learn');
    assert.equal(s.type, 'http');
    assert.equal(s.url, AGENT_ENDPOINT);
    assert.equal(s.headers, undefined);
  });
  test('skills have a name and a description that fits', () => {
    const dirs = fs.readdirSync(path.join(REPO, 'learn/plugin/claude/skills'));
    assert.deepEqual(dirs.sort(), ['hand-learn', 'next']);
    for (const d of dirs) {
      const md = read(`learn/plugin/claude/skills/${d}/SKILL.md`);
      const fm = /^---\n([\s\S]*?)\n---\n/.exec(md);
      assert.ok(fm, d);
      assert.match(fm[1], new RegExp(`^name: ${d}$`, 'm'));
      const desc = /^description: (.+)$/m.exec(fm[1]);
      assert.ok(desc && desc[1].length <= 1536, d);
    }
  });
  test('marketplace.json at the repository root lists the plugin by a path inside the repository', () => {
    assert.ok(market.name && market.owner && market.owner.name && Array.isArray(market.plugins));
    assert.match(market.name, /^[A-Za-z0-9][A-Za-z0-9._-]*$/);
    assert.doesNotMatch(market.name, /claude|anthropic|official|^claudeai-/i);
    assert.equal(market.plugins.length, 1);
    const [entry] = market.plugins;
    assert.equal(entry.name, manifest.name);
    assert.match(entry.source, /^\.\//);
    assert.ok(!entry.source.includes('..') && !entry.source.includes('\\'));
    assert.equal(entry.source, './learn/plugin/claude');
    assert.ok(exists(`${entry.source.slice(2)}/.claude-plugin/plugin.json`));
    assert.equal(entry.version, undefined, 'version lives in plugin.json only');
  });
});

describe('Codex and Gemini CLI', () => {
  test('Codex config.toml and the README agree: sign in first, the code as the fallback', () => {
    const toml = parseTomlSubset(read('learn/plugin/codex/config.toml'));
    assert.deepEqual(Object.keys(toml.mcp_servers), ['hand_learn']);
    const s = toml.mcp_servers.hand_learn;
    assert.equal(s.url, AGENT_ENDPOINT);
    assert.equal(s.bearer_token_env_var, undefined);
    assert.equal(s.http_headers, undefined);
    const readme = read('learn/plugin/codex/README.md');
    assert.ok(readme.includes(`codex mcp add hand_learn --url ${AGENT_ENDPOINT}\n`));
    assert.ok(readme.indexOf('codex mcp login hand_learn') < readme.indexOf('--bearer-token-env-var HAND_LEARN_TOKEN'));
  });
  test('Gemini extension: manifest fields, the server, a declared setting for the code, its context file', () => {
    const ext = json('learn/plugin/gemini/gemini-extension.json');
    assert.match(ext.name, /^[a-z0-9-]+$/);
    assert.ok(ext.version && ext.description);
    assert.ok(exists(`learn/plugin/gemini/${ext.contextFileName}`));
    const servers = Object.values(ext.mcpServers);
    assert.equal(servers.length, 1);
    assert.equal(servers[0].httpUrl, AGENT_ENDPOINT);
    assert.equal(servers[0].trust, undefined);
    // No header and no setting: Gemini CLI signs in on the 401 (/mcp auth hand-learn).
    assert.equal(servers[0].headers, undefined);
    assert.equal(ext.settings, undefined);
    assert.match(read('learn/plugin/gemini/README.md'), /\/mcp auth hand-learn/);
  });
});

describe('one endpoint, no secrets', () => {
  test('every learn-mcp address in the wrappers is the one endpoint', () => {
    assert.equal(AGENT_ENDPOINT, `${AGENT_SITE}${AGENT_SIGNIN_PATH}`);
    assert.match(read('netlify/functions/learn-mcp.js'), new RegExp(`const SITE = '${AGENT_SITE}';`));
    let seen = 0;
    for (const f of ALL_FILES) {
      for (const [url] of read(f).matchAll(/https?:\/\/[^\s"'`<>);\]]*learn-mcp[^\s"'`<>);\]]*/g)) {
        assert.equal(url, AGENT_ENDPOINT, f);
        seen++;
      }
    }
    assert.ok(seen >= 6);
    for (const f of ['learn/plugin/claude/.mcp.json', 'learn/plugin/codex/config.toml', 'learn/plugin/gemini/gemini-extension.json']) {
      assert.ok(read(f).includes(AGENT_ENDPOINT), f);
    }
    // The card fills in the page's own origin instead.
    assert.doesNotMatch(read(SETUP) + read(SIGNIN), /learn-mcp/);
  });
  test('no token and no fixed Authorization value anywhere', () => {
    const placeholders = ['${user_config.learn_token}', '${HAND_LEARN_TOKEN}', '$HAND_LEARN_TOKEN', 'YOUR_CODE', '{token}'];
    for (const f of [...ALL_FILES, SETUP]) {
      const text = read(f);
      assert.doesNotMatch(text, /hl_[A-Za-z0-9_-]{20,}/, f);
      for (const [, value] of text.matchAll(/Authorization\\?["']?\s*:\s*\\?["']?Bearer\s+([^"'\s\\]+)/g)) {
        assert.ok(placeholders.includes(value), `${f}: Authorization: Bearer ${value}`);
      }
      assert.doesNotMatch(text, /Authorization\\?["']?\s*:\s*\\?["']?(?!Bearer\s)[A-Za-z0-9]/, f);
    }
  });
});

describe('coach instructions', () => {
  test('the three copies are made from coach.md and are up to date', () => {
    const outs = coachOutputs(REPO);
    assert.deepEqual([...outs.keys()].sort(), COACH_TARGETS.map((t) => t.rel).sort());
    for (const [rel, text] of outs) assert.equal(read(rel), text, `${rel} is stale: run node learn/scripts/build-coach.mjs`);
    const body = read(COACH_SOURCE).split('{{connection_help}}');
    assert.equal(body.length, 2);
    for (const t of COACH_TARGETS) {
      const copy = read(t.rel);
      assert.ok(copy.includes(body[0]) && copy.includes(body[1]) && copy.includes(t.connectionHelp), t.rel);
    }
  });
  test('plain ASCII, so a PowerShell append keeps it intact', () => {
    for (const f of INSTRUCTION_FILES) assert.doesNotMatch(read(f), /[^\x09\x0a\x0d\x20-\x7e]/, f);
  });
  test('every tool named exists, and every tool is named', () => {
    assert.equal(TOOL_NAMES.length, 6);
    for (const f of INSTRUCTION_FILES) {
      for (const [name] of read(f).matchAll(/\blearn_[a-z_]+/g)) assert.ok(TOOL_NAMES.includes(name), `${f}: ${name}`);
    }
    for (const f of [COACH_SOURCE, ...COACH_TARGETS.map((t) => t.rel)]) {
      for (const name of TOOL_NAMES) assert.match(read(f), new RegExp(`\\b${name}\\b`), `${f} never names ${name}`);
    }
  });
  test('the rules that matter are in the text', () => {
    const t = read(COACH_SOURCE);
    for (const must of [
      /Call learn_status first/, /first name/, /one section at a time/, /Never paste a whole module/,
      /Never invent course content/, /what is on their screen/, /in this session/, /Never check off/,
      /one at a time/, /never answer for the learner/, /unchanged/, /test out/, /two honest tries/,
      /Only if they say yes, call learn_stuck/, /door/, /"not sure"/, /explain in one plain sentence/,
      /Never repeat, print or ask for the learner's Learn with HAND code or sign-in/, /Never ask for their passcode or any password/,
      /"What changed\?"/, /"How did you check it\?"/, /what_changed and how_checked/, /Never send file contents/,
    ]) assert.match(t, must);
  });
});

describe('the connect card', () => {
  // Each app's sign-in steps, with the code route it names as its fallback.
  const setup = json(SIGNIN).map((a) => ({ ...a, ...(a.code ? { fallback: json(SETUP).find((c) => c.key === a.code).steps } : {}) }));
  const market = json(MARKETPLACE);
  const pluginId = `${json('learn/plugin/claude/.claude-plugin/plugin.json').name}@${market.name}`;

  const allSteps = (a) => [...a.steps, ...(a.fallback || [])];
  test('every step is one thing to paste, press or do, and the card never asks to type an address', () => {
    for (const a of setup) {
      for (const s of allSteps(a)) {
        assert.doesNotMatch(s.text, /https?:\/\/|\{endpoint\}|\{token\}/, `${a.key}: ${s.text}`);
        for (const [, ph] of `${s.text} ${s.copy || ''}`.matchAll(/\{([^{}\s]*)\}/g)) assert.ok(['endpoint', 'token'].includes(ph) || /^\d+$/.test(ph), ph);
      }
      // The address is always there to copy or in a button, never to type
      // (the Claude Code plugin carries it in its own .mcp.json).
      if (a.key !== 'claude-code') assert.ok(a.steps.some((s) => (s.copy || '').includes('{endpoint}') || (s.link || '').includes('{endpoint}')), a.key);
      assert.equal(a.steps[a.steps.length - 1].copy, 'Start my Learn with HAND course', a.key);
      // Signing in needs no code; a code appears only in a fallback step.
      assert.ok(a.steps.every((s) => !`${s.copy || ''}${s.link || ''}`.includes('{token}')), `${a.key}: a sign-in step holds no code`);
      assert.match(a.steps.map((s) => s.text).join(' '), /sign in|Authenticate/i, a.key);
    }
  });
  test('Claude Code steps install this plugin from this repository, then sign in with /mcp', () => {
    const cc = setup.find((a) => a.key === 'claude-code');
    const copies = cc.steps.map((s) => s.copy);
    const add = copies.find((c) => c && c.startsWith('claude plugin marketplace add '));
    assert.ok(add.startsWith('claude plugin marketplace add HandProtocol/handprotocol '));
    const sparse = add.split(' --sparse ')[1].split(' ');
    assert.ok(sparse.includes('.claude-plugin'));
    assert.ok(sparse.some((p) => market.plugins[0].source.slice(2).startsWith(p)));
    assert.ok(copies.includes(`claude plugin install ${pluginId}`));
    assert.ok(copies.includes('/mcp'));
    assert.ok(!copies.includes(`/plugin configure ${pluginId}`), 'the plugin has no setting for a code any more');
    assert.ok(read('learn/plugin/claude/README.md').includes(add));
    // The fallback: the code in one command, with the endpoint.
    assert.ok(cc.fallback.some((s) => s.copy === 'claude mcp add --transport http --scope user hand-learn {endpoint} --header "Authorization: Bearer {token}"'));
  });
  test('Claude (claude.ai and desktop) is one button to its own add box, with the address as the fallback', () => {
    const claude = setup.find((a) => a.key === 'claude');
    assert.equal(claude.fallback, undefined, 'claude.ai takes no pasted code');
    const link = claude.steps.find((s) => s.link);
    assert.equal(link.link, 'https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Learn%20with%20HAND&connectorUrl={endpoint}');
    assert.ok(claude.steps.some((s) => s.copy === '{endpoint}'));
    for (const key of ['chatgpt', 'gemini']) {
      const a = setup.find((x) => x.key === key);
      assert.equal(a.fallback, undefined, key);
      assert.ok(a.steps.some((s) => s.copy === '{endpoint}'), key);
    }
  });
  test('Codex and Gemini CLI sign in first; their code fallback connects the endpoint with the code', () => {
    const codex = setup.find((a) => a.key === 'codex');
    assert.ok(codex.steps.some((s) => s.copy === 'codex mcp add hand_learn --url {endpoint}'));
    assert.ok(codex.steps.some((s) => s.copy === 'codex mcp login hand_learn'));
    const adds = codex.fallback.map((s) => s.copy).filter((c) => c.includes('codex mcp add'));
    assert.equal(adds.length, 2);
    for (const c of adds) {
      // The add runs only once the pasted code has the token's shape (the line ends in the refusal).
      assert.match(c, /codex mcp add hand_learn --url \{endpoint\} --bearer-token-env-var HAND_LEARN_TOKEN(;| \}) else /, c);
      assert.ok(!c.includes('{token}'));
    }
    const gemini = setup.find((a) => a.key === 'gemini-cli');
    assert.ok(gemini.steps.some((s) => s.copy === 'gemini mcp add --scope user --transport http hand-learn {endpoint}'));
    assert.ok(gemini.steps.some((s) => s.copy === '/mcp auth hand-learn'));
    const gAdds = gemini.fallback.map((s) => s.copy).filter((c) => c.includes('gemini mcp add'));
    assert.equal(gAdds.length, 2);
    // Single quotes: the shell leaves $HAND_LEARN_TOKEN alone, Gemini CLI fills it in from the environment.
    for (const c of gAdds) assert.ok(/gemini mcp add --scope user --transport http --header 'Authorization: Bearer \$HAND_LEARN_TOKEN' hand-learn \{endpoint\}(;| \}) else /.test(c), c);
    for (const a of [codex, gemini]) {
      assert.ok(a.fallback.every((s) => !s.copy.includes('{token}')), `${a.key}: the code is never in a pasted command`);
      assert.ok(a.fallback.some((s) => /read -rs t;/.test(s.copy)) && a.fallback.some((s) => /Read-Host/.test(s.copy)), a.key);
    }
  });
  test('the Mac and Linux fallback keeps the code in a file only the learner can read, loaded only by the agent, added once to each shell file', () => {
    for (const key of ['codex', 'gemini-cli']) {
      const a = setup.find((x) => x.key === key);
      const step = a.fallback[0];
      const tool = key === 'codex' ? 'codex' : 'gemini';
      assert.ok(step.copy.includes('d=~/.config/hand-learn; mkdir -p "$d"; chmod 700 "$d"; (umask 077; printf'), key);
      assert.ok(step.copy.includes('> "$d/env"); chmod 600 "$d/env";'), key);
      assert.ok(step.copy.includes(`l='${tool}() { ( . ~/.config/hand-learn/env && command ${tool} "$@" ); } # hand-learn ${tool}'`), key);
      assert.ok(step.copy.includes('grep -qsxF "$l" "$f" || echo "$l" >> "$f"'), key);
      assert.ok(!/export HAND_LEARN_TOKEN;/.test(step.copy), 'the code is not exported into the shell');
      assert.match(step.text, /~\/\.config\/hand-learn\/env/);
      assert.match(step.text, /To remove it/);
      assert.match(a.fallback[1].text, /To remove it/);
    }
  });
  test('every file the card or a README downloads is in the repository', () => {
    let seen = 0;
    for (const f of [SETUP, ...PLUGIN_FILES.filter((x) => x.endsWith('.md'))]) {
      for (const [url] of read(f).matchAll(/https:\/\/raw\.githubusercontent\.com\/[^\s"'`)]+/g)) {
        assert.ok(url.startsWith(RAW_BASE), url);
        assert.ok(exists(url.slice(RAW_BASE.length)), `${f}: ${url}`);
        seen++;
      }
    }
    assert.ok(seen >= 4);
  });
});

describe('copy rules for the wrappers', () => {
  const files = PLUGIN_FILES.filter((f) => f.endsWith('.md'));
  test('no em dash anywhere, no "--" in prose, never "client", no model names or prices', () => {
    assert.ok(files.length >= 8);
    for (const f of [...files, MARKETPLACE, 'learn/plugin/claude/.claude-plugin/plugin.json', 'learn/plugin/gemini/gemini-extension.json']) {
      const text = read(f);
      assert.doesNotMatch(text, /—/, f);
      const prose = f.endsWith('.md') ? proseOfMarkdown(text) : text;
      assert.deepEqual((prose.match(/.{0,30}--.{0,30}/g) || []), [], f);
      assert.doesNotMatch(prose, /\bclients?\b/i, f);
      assert.doesNotMatch(prose, /\b(opus|sonnet|haiku|gpt-?\d|o\d-mini|gemini \d|claude \d)/i, f);
      assert.doesNotMatch(prose, /[$£€]\d/, f);
    }
  });
  test('the prose check sees prose and skips code', () => {
    const p = proseOfMarkdown('---\nname: x\n---\na `--x` b\n```\n--y\n```\n<!-- -- -->c -- d');
    assert.deepEqual(p.replace(/\s+/g, ' ').trim(), 'name: x a b c -- d');
  });
});
