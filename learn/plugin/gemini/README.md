# Learn with HAND for Gemini CLI

Take your Learn with HAND course inside Gemini CLI. Gemini CLI reaches the course through its tools, and the coach notes in `GEMINI.md` tell it how to teach: one part at a time, you do each step for real, it checks off only what really happened, and it runs your checkpoints with your own answers.

## Connect by signing in

1. Paste this in a terminal (Terminal on a Mac, PowerShell on Windows):

   ```
   gemini mcp add --scope user --transport http hand-learn https://handprotocol.org/api/learn-mcp
   ```

2. Start Gemini CLI with `gemini` and type `/mcp auth hand-learn`. A Learn with HAND page opens in your browser: sign in with your Learn with HAND email and passcode and press **Sign in and allow**. Gemini CLI keeps the sign-in; there is no code to copy.

## Or use a code instead

If signing in does not work for you, make a code on the course site: open your course home, find **Connect your AI app**, choose Gemini CLI and press **Use a code instead** (the code shows only once). The card on the site fills your code into these commands for you. These steps use only what the Gemini CLI docs describe. Start Gemini CLI from a terminal opened after step 1, or the same one.

These steps use only what the Gemini CLI docs describe. Start Gemini CLI from a terminal opened after step 1, or the same one.

1. Save your code and connect Learn with HAND. Each command asks for your code instead of having it pasted into the command, so the code never lands in your shell history, and Gemini CLI's settings hold the variable's name, never the code.

   On a Mac or Linux, paste this in a terminal, then paste your code when it asks (nothing shows as you paste):

   ```
   printf 'Paste your Learn with HAND code and press Enter (it stays hidden): '; read -rs t; echo; if printf '%s' "$t" | grep -Eqx 'hl_[A-Za-z0-9_-]{43}'; then d=~/.config/hand-learn; mkdir -p "$d"; chmod 700 "$d"; (umask 077; printf "export HAND_LEARN_TOKEN='%s'\n" "$t" > "$d/env"); chmod 600 "$d/env"; l='gemini() { ( . ~/.config/hand-learn/env && command gemini "$@" ); } # hand-learn gemini'; eval "$l"; for f in ~/.zshrc ~/.bashrc; do grep -qsxF "$l" "$f" || echo "$l" >> "$f"; done; gemini mcp add --scope user --transport http --header 'Authorization: Bearer $HAND_LEARN_TOKEN' hand-learn https://handprotocol.org/api/learn-mcp; else echo 'That is not a Learn with HAND code, so nothing was saved. Copy the code from your course page (it starts with hl_) and run this again.'; fi; unset t
   ```

   It keeps the code in `~/.config/hand-learn/env`, a file only you can read, and adds one line to `~/.zshrc` and `~/.bashrc` so that only `gemini` loads it when it starts (the code is not put into every program your terminal runs).

   On Windows, paste this in PowerShell, then paste your code when it asks:

   ```
   $t = Read-Host 'Paste your Learn with HAND code'; if ($t -cmatch '^hl_[A-Za-z0-9_-]{43}$') { [Environment]::SetEnvironmentVariable('HAND_LEARN_TOKEN', $t, 'User'); $env:HAND_LEARN_TOKEN = $t; gemini mcp add --scope user --transport http --header 'Authorization: Bearer $HAND_LEARN_TOKEN' hand-learn https://handprotocol.org/api/learn-mcp } else { Write-Host 'That is not a Learn with HAND code, so nothing was saved. Copy the code from your course page (it starts with hl_) and run this again.' }
   ```

   It keeps the code in your Windows user environment variable `HAND_LEARN_TOKEN`. The Gemini CLI docs say any text in `settings.json` may name an environment variable as `$NAME`, and Gemini CLI fills it in when it starts; that is how the saved header reaches your code.

2. Add the coach notes to your project. In your project folder, on a Mac or Linux:

   ```
   curl -fsSL https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/gemini/GEMINI.md >> GEMINI.md
   ```

   On Windows, in PowerShell:

   ```
   Invoke-RestMethod https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/gemini/GEMINI.md | Add-Content GEMINI.md
   ```

   Both add to the end of `GEMINI.md` if you already have one. Run it once.

   What you are trusting: these commands fetch the coach notes from the `main` branch of HAND's public repository, the file `learn/plugin/gemini/GEMINI.md`, and your agent then follows them in this project. Only HAND's maintainers can change that file, and every change to it is public in the repository's history. Read what was added to `GEMINI.md` before your first session; if you would rather not fetch anything, copy the file from this folder by hand.

3. In the same folder, start Gemini CLI with `gemini` and say **Start my Learn with HAND course**. Type `/mcp` to see that `hand-learn` is connected, and `/memory show` to see the coach notes.

If you would rather edit the settings file yourself, this is the entry `gemini mcp add` writes, under `mcpServers` in `~/.gemini/settings.json`:

```json
"hand-learn": {
  "httpUrl": "https://handprotocol.org/api/learn-mcp",
  "headers": { "Authorization": "Bearer $HAND_LEARN_TOKEN" }
}
```

## The extension in this folder (not confirmed yet)

This folder is also a Gemini CLI extension (`gemini-extension.json` with the server and `GEMINI.md` as its context). Two things it relies on are not in the Gemini CLI docs, so treat it as untested:

- The docs say an extension's manifest must be at the top of what you install, and you install from a GitHub address or a folder on your computer. They say nothing about installing from a folder inside a bigger repository.
- The extension passes your code as `Bearer ${HAND_LEARN_TOKEN}` in a header. The docs describe environment variables being filled in for a server's `env` settings, not for its headers, so the code may not reach Learn with HAND this way.

If you want to try it, download the repository and install the folder:

```
git clone --depth 1 https://github.com/HandProtocol/handprotocol.git
gemini extensions install ./handprotocol/learn/plugin/gemini
```

Gemini CLI asks for your Learn with HAND code while it installs. If `/mcp` then shows `hand-learn` as disconnected, uninstall it (`gemini extensions uninstall hand-learn`) and use the way that works today.

## Change or remove

- New code: run step 1 again and paste the new code (remove the old entry first with `gemini mcp remove --scope user hand-learn`).
- Remove the code from your computer: on a Mac or Linux, delete `~/.config/hand-learn/env` and the line ending in `# hand-learn gemini` from `~/.zshrc` and `~/.bashrc`. On Windows, run `[Environment]::SetEnvironmentVariable('HAND_LEARN_TOKEN', $null, 'User')`.
- Remove: `gemini mcp remove --scope user hand-learn`, delete the Learn with HAND part of your `GEMINI.md`, and press **Disconnect** next to the agent on your course home.

## If it does not work

- `gemini mcp list` shows the server and whether it connects. If it does not, check that `HAND_LEARN_TOKEN` is set in the terminal you started Gemini CLI from (`test -n "$HAND_LEARN_TOKEN" && echo set || echo missing` on a Mac or Linux).
- A wrong or revoked code is refused. Gemini CLI may then try to open a browser sign in; Learn with HAND does not use one. Make a new code on your course home and set it as above.
- Google says Gemini CLI was replaced by Antigravity CLI on June 18th, 2026 for people on the unpaid tier and Google One. These steps are for Gemini CLI; we have not checked Antigravity CLI.

## For HAND

`GEMINI.md` here is made from `learn/plugin/coach.md` by `node learn/scripts/build-coach.mjs`. Edit the source, not the copy.
