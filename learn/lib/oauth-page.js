// The Learn with HAND page a learner sees when their own AI app asks to connect
// (OAuth's authorization step): sign in with the Learn email and passcode,
// then Allow or Not now. Pure: it turns facts into HTML and a
// Content-Security-Policy. No script at all; one inline style block by
// nonce; the form posts only here and to the one place the app gets the
// learner back to.

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// The authorization request travels through the page as hidden fields and
// is checked again in full when the form comes back.
const CARRIED = Object.freeze(['response_type', 'client_id', 'redirect_uri', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope']);

// default-src 'none': no script, no fetch, no frame, no font; form-action
// names this site and the app's return address (a browser checks the
// redirect after a form post against it).
function consentCsp({ nonce, returnOrigin }) {
  const targets = ["'self'"];
  if (returnOrigin && /^https?:\/\/[A-Za-z0-9.[\]:-]+$/.test(returnOrigin)) targets.push(returnOrigin);
  return [
    "default-src 'none'",
    `style-src 'nonce-${nonce}'`,
    "img-src 'self'",
    `form-action ${targets.join(' ')}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
}

const STYLE = `
:root{--bg:#F8F7F4;--card:#FFFFFF;--text:#111827;--muted:#4B5563;--line:#E5E7EB;--accent:#B45309;--accent-hover:#92400E;--rose:#9F1239;--rose-bg:#FFF1F2;--focus:#2563EB}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 Inter,'Inter Fallback',system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}
main{max-width:34rem;margin:0 auto;padding:2.5rem 1.25rem 3rem}
.brand{font:600 .8rem/1 'JetBrains Mono',ui-monospace,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;color:var(--muted);margin:0 0 1.5rem}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:1.5rem}
h1{font-size:1.45rem;line-height:1.25;margin:0 0 .75rem}
p{margin:0 0 .9rem}
ul{margin:0 0 1rem;padding-left:1.2rem}
li{margin:.25rem 0}
.facts{border-top:1px solid var(--line);border-bottom:1px solid var(--line);padding:.75rem 0;margin:1rem 0;font-size:.95rem;color:var(--muted)}
.facts strong{color:var(--text)}
label{display:block;font-weight:600;margin:.9rem 0 .3rem}
input[type=email],input[type=password]{width:100%;min-height:44px;padding:.55rem .7rem;border:1px solid #9CA3AF;border-radius:8px;font:inherit;background:#fff;color:var(--text)}
input:focus-visible,button:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.25rem}
button{min-height:44px;padding:.6rem 1.2rem;border-radius:8px;font:inherit;font-weight:600;cursor:pointer}
.allow{background:var(--accent);border:1px solid var(--accent);color:#fff}
.allow:hover{background:var(--accent-hover)}
.deny{background:#fff;border:1px solid #9CA3AF;color:var(--text)}
.error{background:var(--rose-bg);border:1px solid #FDA4AF;color:var(--rose);border-radius:8px;padding:.7rem .9rem;margin:0 0 1rem}
.note{font-size:.9rem;color:var(--muted);margin-top:1.25rem}
.done h1{margin-bottom:.5rem}
`;

function shell({ nonce, title, body }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="same-origin">
<title>${esc(title)}</title>
<style nonce="${esc(nonce)}">${STYLE}</style>
</head>
<body>
<main>
<p class="brand">Learn with HAND</p>
${body}
</main>
</body>
</html>
`;
}

// facts: clientFacts() from learn/lib/oauth.js. params: the request's own
// parameters (carried as hidden fields). error: words to show, or null.
// email: the address typed last time, so a wrong passcode keeps it.
function renderConsent({ nonce, action, facts, params, error = null, email = '' }) {
  const name = esc(facts.name);
  const hidden = CARRIED.filter((k) => typeof params[k] === 'string')
    .map((k) => `<input type="hidden" name="${k}" value="${esc(params[k])}">`).join('\n');
  const whoLine = facts.kind === 'cimd'
    ? `<p><strong>${name}</strong> (checked with ${esc(facts.documentHost)}) wants to connect to your Learn with HAND account.</p>`
    : `<p>An app calling itself <strong>${name}</strong> wants to connect to your Learn with HAND account. The name is the app's own words; where it sends you back is the part to check.</p>`;
  const returns = facts.loopback
    ? 'an app on this computer'
    : facts.returnsTo;
  const body = `<div class="card">
<h1>Connect ${name} to Learn with HAND</h1>
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
${whoLine}
<p>Once you allow it, it can:</p>
<ul>
<li>see your courses and where you are in them</li>
<li>read the lessons with you</li>
<li>check off things you did for real</li>
<li>send your checkpoint answers</li>
<li>ask a person at HAND for help when you say so</li>
</ul>
<p class="facts">After you choose, you go back to: <strong>${esc(returns)}</strong>.<br>It never sees your passcode. Disconnect it any time on your course home.</p>
<p><strong>Only go on if you just started this from your own app.</strong> If someone sent you here, choose Not now.</p>
<form method="post" action="${esc(action)}">
${hidden}
<label for="email">Your Learn with HAND email</label>
<input id="email" name="email" type="email" autocomplete="email" required maxlength="254" value="${esc(email)}">
<label for="passcode">Your passcode</label>
<input id="passcode" name="passcode" type="password" autocomplete="current-password" required maxlength="1024">
<div class="actions">
<button class="allow" type="submit" name="decision" value="allow">Sign in and allow</button>
<button class="deny" type="submit" name="decision" value="deny" formnovalidate>Not now</button>
</div>
</form>
<p class="note">What your app checks off is reported by your app, on your word. HAND does not watch your computer.</p>
</div>`;
  return shell({ nonce, title: `Connect ${facts.name} to Learn with HAND`, body });
}

// Sign-in is built but not switched on (migration 068): said plainly, with
// nothing to fill in.
function renderNotOpen({ nonce }) {
  const body = `<div class="card done">
<h1>Signing in from an app is not open yet</h1>
<p>You can still take every course at <a href="/learn/">Learn with HAND</a>, and connect an app with a code from your course home.</p>
</div>`;
  return shell({ nonce, title: 'Learn with HAND: not open yet', body });
}

// A request that cannot go back to the app (unknown app, wrong return
// address): said here, never redirected.
function renderProblem({ nonce, message }) {
  const body = `<div class="card done">
<h1>This connection cannot start</h1>
<p class="error" role="alert">${esc(message)}</p>
<p>Go back to your app and start connecting again. If it keeps happening, use "I'm stuck" on your course page and a person at HAND will help.</p>
</div>`;
  return shell({ nonce, title: 'Learn with HAND: connection problem', body });
}

module.exports = { CARRIED, consentCsp, renderConsent, renderProblem, renderNotOpen, esc };
