// The few Netlify API calls the database-key flow makes (lib/db-key.mjs),
// with a personal access token the owner pastes for that one request.
//
// The token controls the owner's whole Netlify account, so: it is only ever
// an argument here, never a module variable, never stored, never logged, and
// never echoed back (logs carry the method, the path without its query, and
// the status; Netlify's own error text is not passed through).
//
// Docs (checked 2026-11-09, open-api.netlify.com):
//   GET   /sites/{site_id}                                → { account_id, name, … }
//   GET   /accounts/{account_id}/env/{key}?site_id=…      → { key, scopes, values: [{ context, context_parameter }] }
//   PATCH /accounts/{account_id}/env/{key}?site_id=…      { context, value, context_parameter? }
//   POST  /accounts/{account_id}/env?site_id=…            [{ key, values: [{ context, value }] }]
//         (no `scopes`: naming them is refused below Netlify's Pro plan)
//   DELETE /accounts/{account_id}/env/{key}?site_id=…
//   POST  /sites/{site_id}/builds                         → { id, deploy_id, … }
// SITE_ID is one of the three read-only variables Netlify gives functions at
// runtime (with URL and SITE_NAME): docs.netlify.com/build/functions/environment-variables.

export const NETLIFY_API = 'https://api.netlify.com/api/v1';
export const NETLIFY_NEW_TOKEN_URL = 'https://app.netlify.com/user/applications/personal';

// Never throws: { ok, status, data } | { ok:false, status?, reason }.
export async function netlifyRequest(token, method, path, body) {
  if (!token) return { ok: false, reason: 'netlify-no-token' };
  const headers = { Authorization: `Bearer ${token}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  try {
    const res = await fetch(`${NETLIFY_API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = res.status === 204 ? null : await res.json().catch(() => null);
    if (!res.ok) {
      console.warn(`[netlify] ${method} ${path.split('?')[0]} → ${res.status}`);
      return { ok: false, status: res.status, reason: `netlify-${res.status}` };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    console.warn(`[netlify] ${method} ${path.split('?')[0]} failed`);
    return { ok: false, reason: 'netlify-unreachable' };
  }
}

const q = (siteId) => `?site_id=${encodeURIComponent(siteId)}`;
const enc = encodeURIComponent;

export const netlify = {
  site: (token, siteId) => netlifyRequest(token, 'GET', `/sites/${enc(siteId)}`),
  getEnv: (token, account, siteId, key) => netlifyRequest(token, 'GET', `/accounts/${enc(account)}/env/${enc(key)}${q(siteId)}`),
  setEnvValue: (token, account, siteId, key, { context, value, context_parameter }) =>
    netlifyRequest(token, 'PATCH', `/accounts/${enc(account)}/env/${enc(key)}${q(siteId)}`, context_parameter ? { context, value, context_parameter } : { context, value }),
  createEnv: (token, account, siteId, key, value) =>
    netlifyRequest(token, 'POST', `/accounts/${enc(account)}/env${q(siteId)}`, [{ key, values: [{ context: 'all', value }] }]),
  deleteEnv: (token, account, siteId, key) => netlifyRequest(token, 'DELETE', `/accounts/${enc(account)}/env/${enc(key)}${q(siteId)}`),
  build: (token, siteId) => netlifyRequest(token, 'POST', `/sites/${enc(siteId)}/builds`, {}),
};
