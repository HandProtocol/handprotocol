# HAND Learn for Codex

Take your HAND Learn course inside Codex. Codex reaches the course through its tools, and the coach notes in `AGENTS.md` tell it how to teach: one part at a time, you do each step for real, it checks off only what really happened, and it runs your checkpoints with your own answers.

Your code comes from the course site: open your course home, press **Connect your coding agent**, choose Codex and copy the code (it shows only once). The card on the site fills your code into these commands for you.

## 1. Save your code

Codex reads your code from an environment variable named `HAND_LEARN_TOKEN`.

On a Mac or Linux, paste this in a terminal. It saves the code for new terminal windows and for this one:

```
for f in ~/.zshrc ~/.bashrc; do echo 'export HAND_LEARN_TOKEN="YOUR_CODE"' >> "$f"; done; export HAND_LEARN_TOKEN="YOUR_CODE"
```

On Windows, paste this in PowerShell:

```
[Environment]::SetEnvironmentVariable("HAND_LEARN_TOKEN", "YOUR_CODE", "User"); $env:HAND_LEARN_TOKEN = "YOUR_CODE"
```

The code then sits in your own shell settings (or your Windows user settings) in plain text, on your computer only.

## 2. Connect HAND Learn

The same on every computer:

```
codex mcp add hand_learn --url https://handprotocol.org/.netlify/functions/learn-mcp --bearer-token-env-var HAND_LEARN_TOKEN
```

This writes the same entry as [`config.toml`](config.toml) in this folder into `~/.codex/config.toml`. If you prefer, copy that file's lines there yourself.

## 3. Add the coach notes to your project

In your project folder, on a Mac or Linux:

```
curl -fsSL https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/codex/AGENTS.md >> AGENTS.md
```

On Windows, in PowerShell:

```
Invoke-RestMethod https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/codex/AGENTS.md | Add-Content AGENTS.md
```

Both add to the end of `AGENTS.md` if you already have one. Run it once.

## 4. Start

In the same folder, start Codex with `codex` and say **Start my HAND Learn course**. Type `/mcp` in Codex to see that `hand_learn` is connected.

## Change or remove

- New code: run step 1 again with the new code (on a Mac or Linux, first delete the old `export HAND_LEARN_TOKEN` lines from `~/.zshrc` and `~/.bashrc`), then start Codex again.
- Remove: `codex mcp remove hand_learn`, delete the HAND Learn part of your `AGENTS.md`, and press **Revoke** next to the agent on your course home.

## If it does not work

- `codex mcp list` shows the server. If the tools are missing in Codex, check that `HAND_LEARN_TOKEN` is set in the terminal you started Codex from (`test -n "$HAND_LEARN_TOKEN" && echo set || echo missing` on a Mac or Linux, `if ($env:HAND_LEARN_TOKEN) { "set" } else { "missing" }` in PowerShell).
- A wrong or revoked code is refused. Make a new code on your course home and save it as in step 1.

## For HAND

`AGENTS.md` here is made from `learn/plugin/coach.md` by `node learn/scripts/build-coach.mjs`. Edit the source, not the copy.
