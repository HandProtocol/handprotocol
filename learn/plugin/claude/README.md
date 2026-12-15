# Learn with HAND for Claude Code

Take your Learn with HAND course inside Claude Code. The plugin reads your progress, teaches the next lesson one part at a time, has you do each step for real, checks off what you really did and runs your checkpoints. Your progress shows on the course site too.

You need Claude Code and a Learn with HAND account. Your code comes from the course site: open your course home, find **Connect your coding agent**, press **Make my code**, and copy the code it shows (it shows only once).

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

3. Start Claude Code in your project folder with `claude`. If it does not ask for your Learn with HAND code on its own, paste this to open the box, then paste your code and save:

   ```
   /plugin configure hand-learn@hand-protocol
   ```

   Quit Claude Code and start it again, then say **Start my Learn with HAND course**. You can also type `/hand-learn:next` any time to pick up where you left off.

## Your code

- Claude Code keeps the code in your computer's secure storage, not in a settings file, and it is never in this repository.
- To change it (for example after you revoke a code on the course site and make a new one), paste `/plugin configure hand-learn@hand-protocol` in Claude Code, put in the new code, then quit and start Claude Code again.
- To stop an agent from reaching your course, press **Revoke** next to it under Connected agents on your course home.

## Remove it

```
claude plugin uninstall hand-learn@hand-protocol
claude plugin marketplace remove hand-protocol
```

The second line also removes HAND's plugin list. Revoke the code on the course site too.

## If it does not work

- Type `/mcp` in Claude Code. The Learn with HAND server shows as failed when the code is missing, wrong or revoked. Make a new code on your course home and set it as above.
- If Claude Code says a command or option is unknown, update Claude Code and try again.
- If the plugin list will not download, try step 1 without `--sparse` and the folders after it.

## Without the plugin

If you only want the course tools, without the coach skill, this one command connects them. It saves the code in your own Claude Code settings file (`~/.claude.json`), so prefer the plugin:

```
claude mcp add --transport http hand-learn https://handprotocol.org/.netlify/functions/learn-mcp --header "Authorization: Bearer YOUR_CODE"
```

The code also lands in your shell history this way. To remove it later: `claude mcp remove hand-learn`, then press **Revoke** next to the agent on your course home.

## For HAND

- The coach text is made from `learn/plugin/coach.md`. Edit that file, then run `node learn/scripts/build-coach.mjs`. A test fails if the copies are out of date.
- The plugin list is `.claude-plugin/marketplace.json` at the top of this repository. Claude Code only looks for it there.
- Bump `version` in `.claude-plugin/plugin.json` when the plugin changes, or people who installed it keep the old one.
- Check the plugin with `claude plugin validate ./learn/plugin/claude`.
