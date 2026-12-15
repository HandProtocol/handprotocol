# Learn with HAND for Codex

Take your Learn with HAND course inside Codex. Codex reaches the course through its tools, and the coach notes in `AGENTS.md` tell it how to teach: one part at a time, you do each step for real, it checks off only what really happened, and it runs your checkpoints with your own answers.

## 1. Connect Learn with HAND by signing in

Paste this in a terminal (Terminal on a Mac, PowerShell on Windows). It adds Learn with HAND and opens a Learn with HAND page in your browser: sign in with your Learn with HAND email and passcode and press **Sign in and allow**. Codex keeps the sign-in in its own store; there is no code to copy.

```
codex mcp add hand_learn --url https://handprotocol.org/api/learn-mcp
```

If no page opened, paste this and sign in on the page it opens:

```
codex mcp login hand_learn
```

On a computer with no browser, paste `codex mcp login hand_learn --no-browser` and open the address it prints on another device.

## 1b. Or use a code instead

If signing in does not work for you, make a code on the course site: open your course home, find **Connect your AI app**, choose Codex and press **Use a code instead** (the code shows only once). The card on the site fills your code into these commands for you.

Codex reads your code from an environment variable named `HAND_LEARN_TOKEN`; its own settings name the variable, never the code. Each command below asks for your code instead of having it pasted into the command, so the code never lands in your shell history.

On a Mac or Linux, paste this in a terminal, then paste your code when it asks (nothing shows as you paste):

```
printf 'Paste your Learn with HAND code and press Enter (it stays hidden): '; read -rs t; echo; if printf '%s' "$t" | grep -Eqx 'hl_[A-Za-z0-9_-]{43}'; then d=~/.config/hand-learn; mkdir -p "$d"; chmod 700 "$d"; (umask 077; printf "export HAND_LEARN_TOKEN='%s'\n" "$t" > "$d/env"); chmod 600 "$d/env"; l='codex() { ( . ~/.config/hand-learn/env && command codex "$@" ); } # hand-learn codex'; eval "$l"; for f in ~/.zshrc ~/.bashrc; do grep -qsxF "$l" "$f" || echo "$l" >> "$f"; done; codex mcp add hand_learn --url https://handprotocol.org/api/learn-mcp --bearer-token-env-var HAND_LEARN_TOKEN; else echo 'That is not a Learn with HAND code, so nothing was saved. Copy the code from your course page (it starts with hl_) and run this again.'; fi; unset t
```

It keeps the code in `~/.config/hand-learn/env`, a file only you can read, and adds one line to `~/.zshrc` and `~/.bashrc` so that only `codex` loads it when it starts (the code is not put into every program your terminal runs). Running it again replaces the code and resets the file to only-you; the line is added only once.

On Windows, paste this in PowerShell, then paste your code when it asks:

```
$t = Read-Host 'Paste your Learn with HAND code'; if ($t -cmatch '^hl_[A-Za-z0-9_-]{43}$') { [Environment]::SetEnvironmentVariable('HAND_LEARN_TOKEN', $t, 'User'); $env:HAND_LEARN_TOKEN = $t; codex mcp add hand_learn --url https://handprotocol.org/api/learn-mcp --bearer-token-env-var HAND_LEARN_TOKEN } else { Write-Host 'That is not a Learn with HAND code, so nothing was saved. Copy the code from your course page (it starts with hl_) and run this again.' }
```

It keeps the code in your Windows user environment variable `HAND_LEARN_TOKEN`.

## 2. What step 1 wrote

`codex mcp add` writes the same entry as [`config.toml`](config.toml) in this folder into `~/.codex/config.toml`. If you prefer, copy that file's lines there yourself.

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

What you are trusting: these commands fetch the coach notes from the `main` branch of HAND's public repository, the file `learn/plugin/codex/AGENTS.md`, and your agent then follows them in this project. Only HAND's maintainers can change that file, and every change to it is public in the repository's history. Read what was added to `AGENTS.md` before your first session; if you would rather not fetch anything, copy the file from this folder by hand.

## 4. Start

In the same folder, start Codex with `codex` and say **Start my Learn with HAND course**. Type `/mcp` in Codex to see that `hand_learn` is connected.

## Change or remove

- New code: run step 1 again and paste the new code, then start Codex again.
- Remove the code from your computer: on a Mac or Linux, delete `~/.config/hand-learn/env` and the line ending in `# hand-learn codex` from `~/.zshrc` and `~/.bashrc`. On Windows, run `[Environment]::SetEnvironmentVariable('HAND_LEARN_TOKEN', $null, 'User')`.
- Remove: `codex mcp remove hand_learn`, delete the Learn with HAND part of your `AGENTS.md`, and press **Disconnect** next to the agent on your course home.

## If it does not work

- `codex mcp list` shows the server. If the tools are missing in Codex, check that `HAND_LEARN_TOKEN` is set in the terminal you started Codex from (`test -n "$HAND_LEARN_TOKEN" && echo set || echo missing` on a Mac or Linux, `if ($env:HAND_LEARN_TOKEN) { "set" } else { "missing" }` in PowerShell).
- A wrong or revoked code is refused. Make a new code on your course home and save it as in step 1.

## For HAND

`AGENTS.md` here is made from `learn/plugin/coach.md` by `node learn/scripts/build-coach.mjs`. Edit the source, not the copy.
