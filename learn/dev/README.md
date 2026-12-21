# HAND Academy: local stack for end-to-end tests

A throwaway backend on 127.0.0.1 only: Postgres (the Supabase image, every
migration through 061, then 064 to 069), PostgREST in front of it the way
Supabase runs it (the `command` schema exposed, a 1000-row cap on reads), and a
small node server that serves `web/`, applies the `/academy/*` headers from
`netlify.toml` (so the real Content-Security-Policy is enforced) and the
`/academy` and `/learn` redirects, and runs `learn-api`, `learn-mcp` and `learn-oauth` at
`/.netlify/functions/<name>`. It proxies `/rest/v1/*` to PostgREST, so the
functions' `SUPABASE_URL` is the server itself.

Needs podman, node, and for the browser journeys Playwright (default
`~/.cache/design-kit/node_modules/playwright`, or set `PLAYWRIGHT_DIR`).

```bash
export LEARN_E2E_DIR=/tmp/learn-e2e   # where ports, the run-time JWT and logs live (outside the repo)
learn/dev/stack.sh up                 # start everything; prints the site URL
node --test learn/dev/e2e/api.e2e.mjs # HTTP journeys: every action, limits, old tabs, the agent endpoint
node --test learn/dev/e2e/oauth.e2e.mjs # the sign-in door for a learner's own app, through the real page
node learn/dev/e2e/browser.e2e.mjs --shots /some/dir   # browser journeys at 1280 and 390
learn/dev/stack.sh down               # stop and remove everything
```

Other commands: `stack.sh rest-stop` / `rest-start` (take PostgREST away and
back), `stack.sh server` (restart only the node server after a code change),
`stack.sh psql [psql args]` (a prompt in a terminal; with a file piped in it
runs the file and exits, for example
`stack.sh psql -v ON_ERROR_STOP=1 -q < some.sql`).

Two stacks at once: give each its own `LEARN_E2E_DIR`. The pod and container
names are made from that folder (or from `LEARN_E2E_NAME` if set), written to
`$LEARN_E2E_DIR/stack.env` as `PG_CONTAINER` and `REST_CONTAINER`, and the
journeys read them from there, so one run never touches the other's
containers, ports or database. Every command (`down` too) acts only on the
stack of the `LEARN_E2E_DIR` it is given.

The switch journey runs on a throwaway switched copy, never this worktree:

```bash
git clone -q --shared --branch feat/learn-engine "$PWD" /tmp/switch-copy
(cd /tmp/switch-copy && node learn/scripts/switch-to-rebuilt-course.mjs --apply)
node learn/dev/e2e/switch.e2e.mjs --copy /tmp/switch-copy
rm -rf /tmp/switch-copy
```

Safe by construction: no production URL or key is anywhere here. The JWT
secret, the `service_role` JWT and the coach password are made fresh on every
`up` and kept only in `$LEARN_E2E_DIR/stack.env`. The server runs with every
Telegram, Resend and email variable unset, so no alert or email can leave the
machine (both senders skip quietly when unconfigured). Test accounts use
`@example.com`. The journeys are not part of `node --test learn/tests/*.test.mjs`.
