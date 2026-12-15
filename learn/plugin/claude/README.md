# Learn with HAND for Claude Code

Take your Learn with HAND course inside Claude Code. The plugin reads your progress, teaches the next lesson one part at a time, has you do each step for real, checks off what you really did and runs your checkpoints. Your progress shows on the course site too.

You need Claude Code and a Learn with HAND account. There is no code to copy: you sign in to Learn with HAND once, in your browser.

## Install in three steps

1. In a terminal (Terminal on a Mac, PowerShell on Windows), add HAND's plugin list:

   ```
   claude plugin marketplace add HandProtocol/handprotocol --sparse .claude-plugin learn/plugin/claude
   ```

   `--sparse` downloads only the plugin folders, not the whole HAND repository.

2. Install the plugin:

   ```
   claude plugin install hand-learn@hand-protocol
   ```

3. Start Claude Code in your project folder with `claude`, type `/mcp`, choose hand-learn and choose **Authenticate**. A Learn with HAND page opens in your browser: sign in with your Learn with HAND email and passcode and press **Sign in and allow**.

   Then say **Start my Learn with HAND course**. You can also type `/hand-learn:next` any time to pick up where you left off.

## Your sign-in

- Claude Code keeps the sign-in in your computer's secure storage. Your passcode never reaches Claude Code.
- To stop Claude Code from reaching your course, press **Disconnect** next to it under Connected apps on your course home. Signing out everywhere on the course site ends it too.

## Remove it

```
claude plugin uninstall hand-learn@hand-protocol
claude plugin marketplace remove hand-protocol
```

The second line also removes HAND's plugin list. Press **Disconnect** next to it on your course home too.

## If it does not work

- Type `/mcp` in Claude Code. hand-learn shows as needing authentication until you sign in, and again after you disconnect it on the course site: choose **Authenticate** and sign in again.
- If Claude Code says a command or option is unknown, update Claude Code and try again.
- If the plugin list will not download, try step 1 without `--sparse` and the folders after it.

## Without the plugin

If you only want the course tools, without the coach skill, this adds them; then type `/mcp` in Claude Code and choose **Authenticate** to sign in:

```
claude mcp add --transport http --scope user hand-learn https://handprotocol.org/api/learn-mcp
```

## Or use a code instead

If signing in does not work for you, find **Connect your AI app** on your course home, choose Claude Code and press **Use a code instead** (the code shows only once). This saves the code in your own Claude Code settings file (`~/.claude.json`) and in your shell history, which is why signing in is better:

```
claude mcp add --transport http --scope user hand-learn https://handprotocol.org/api/learn-mcp --header "Authorization: Bearer YOUR_CODE"
```

To remove it later: `claude mcp remove hand-learn`, then press **Disconnect** next to it on your course home.

## For HAND

- The coach text is made from `learn/plugin/coach.md`. Edit that file, then run `node learn/scripts/build-coach.mjs`. A test fails if the copies are out of date.
- The plugin list is `.claude-plugin/marketplace.json` at the top of this repository. Claude Code only looks for it there.
- Bump `version` in `.claude-plugin/plugin.json` when the plugin changes, or people who installed it keep the old one.
- Check the plugin with `claude plugin validate ./learn/plugin/claude`.
