# HAND Learn for Gemini CLI

Take your HAND Learn course inside Gemini CLI. Gemini CLI reaches the course through its tools, and the coach notes in `GEMINI.md` tell it how to teach: one part at a time, you do each step for real, it checks off only what really happened, and it runs your checkpoints with your own answers.

Your code comes from the course site: open your course home, press **Connect your coding agent**, choose Gemini CLI and copy the code (it shows only once). The card on the site fills your code into these commands for you.

## The way that works today

These steps use only what the Gemini CLI docs describe.

1. Connect HAND Learn. The same on every computer:

   ```
   gemini mcp add --scope user --transport http --header "Authorization: Bearer YOUR_CODE" hand-learn https://handprotocol.org/.netlify/functions/learn-mcp
   ```

   This saves the server, with your code, in your own `~/.gemini/settings.json`. That file is on your computer only.

2. Add the coach notes to your project. In your project folder, on a Mac or Linux:

   ```
   curl -fsSL https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/gemini/GEMINI.md >> GEMINI.md
   ```

   On Windows, in PowerShell:

   ```
   Invoke-RestMethod https://raw.githubusercontent.com/HandProtocol/handprotocol/main/learn/plugin/gemini/GEMINI.md | Add-Content GEMINI.md
   ```

   Both add to the end of `GEMINI.md` if you already have one. Run it once.

3. In the same folder, start Gemini CLI with `gemini` and say **Start my HAND Learn course**. Type `/mcp` to see that `hand-learn` is connected, and `/memory show` to see the coach notes.

If you would rather edit the settings file yourself, this is the entry `gemini mcp add` writes, under `mcpServers` in `~/.gemini/settings.json`:

```json
"hand-learn": {
  "httpUrl": "https://handprotocol.org/.netlify/functions/learn-mcp",
  "headers": { "Authorization": "Bearer YOUR_CODE" }
}
```

## The extension in this folder (not confirmed yet)

This folder is also a Gemini CLI extension (`gemini-extension.json` with the server and `GEMINI.md` as its context). Two things it relies on are not in the Gemini CLI docs, so treat it as untested:

- The docs say an extension's manifest must be at the top of what you install, and you install from a GitHub address or a folder on your computer. They say nothing about installing from a folder inside a bigger repository.
- The extension passes your code as `Bearer ${HAND_LEARN_TOKEN}` in a header. The docs describe environment variables being filled in for a server's `env` settings, not for its headers, so the code may not reach HAND Learn this way.

If you want to try it, download the repository and install the folder:

```
git clone --depth 1 https://github.com/HandProtocol/handprotocol.git
gemini extensions install ./handprotocol/learn/plugin/gemini
```

Gemini CLI asks for your HAND Learn code while it installs. If `/mcp` then shows `hand-learn` as disconnected, uninstall it (`gemini extensions uninstall hand-learn`) and use the way that works today.

## Change or remove

- New code: run step 1 again with the new code (remove the old one first with `gemini mcp remove --scope user hand-learn`).
- Remove: `gemini mcp remove --scope user hand-learn`, delete the HAND Learn part of your `GEMINI.md`, and press **Revoke** next to the agent on your course home.

## If it does not work

- `gemini mcp list` shows the server and whether it connects.
- A wrong or revoked code is refused. Gemini CLI may then try to open a browser sign in; HAND Learn does not use one. Make a new code on your course home and set it as above.
- Google says Gemini CLI was replaced by Antigravity CLI on June 18th, 2026 for people on the unpaid tier and Google One. These steps are for Gemini CLI; we have not checked Antigravity CLI.

## For HAND

`GEMINI.md` here is made from `learn/plugin/coach.md` by `node learn/scripts/build-coach.mjs`. Edit the source, not the copy.
