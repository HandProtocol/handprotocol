# Sources checked for the rebuilt Claude Code course (checked 2026-12-05)

Format: file | claim | URL. Every URL was opened in full, not read from a search snippet.

- setup.html | desktop app install links (macOS, Windows x64, Windows ARM64), sign in, Code tab, paid plan needed, no CLI or Node needed for the Code tab | https://code.claude.com/docs/en/desktop-quickstart and https://code.claude.com/docs/en/overview
- setup.html, start-here.html | paid plan required (Pro, Max, Ultra, Team or Enterprise), link to pricing | https://claude.com/pricing
- setup.html | desktop first session: environment selector (top entry in the Local group), project folder control, "Open folder...", model picker, Auto/Manual/Accept edits/Plan selector, diff indicator such as +12 -1, Ctrl+` terminal | https://code.claude.com/docs/en/desktop-quickstart
- setup.html | terminal install commands (macOS/Linux curl line, Windows PowerShell irm line, Windows CMD line), `claude --version`, open a new terminal window, PATH fix pointer | https://code.claude.com/docs/en/overview
- setup.html | opening a terminal (macOS Cmd+Space, type Terminal; Windows Win+X), PowerShell vs CMD prompt difference, `cd` then `claude`, login in browser, Esc interrupts, exit with `exit` or Ctrl+D twice, /help | https://code.claude.com/docs/en/terminal-guide
- setup.html, start-here.html | Git for Windows recommended on native Windows (Claude Code uses PowerShell without it); desktop Code tab does not need it separately | https://code.claude.com/docs/en/overview and https://code.claude.com/docs/en/terminal-guide
- setup.html, start-here.html | macOS 13 or later, Windows 10 version 1809 or later | https://code.claude.com/docs/en/terminal-guide
- setup.html | view files in an editor (VS Code extension exists; Command Palette "Open in New Tab") | https://code.claude.com/docs/en/overview
- prompting.html, start-here.html | permission modes: Manual (default), Accept edits, Plan, Auto, Bypass permissions; Shift+Tab cycles in the terminal; /plan prefix; plan approval options; terminal and VS Code sessions start in auto mode | https://code.claude.com/docs/en/permission-modes and https://code.claude.com/docs/en/best-practices
- prompting.html | desktop selector lists Manual, Accept edits, Plan, Auto (when available), Bypass permissions | https://code.claude.com/docs/en/desktop
- prompting.html | multi-line input (backslash then Enter, Ctrl+J, Shift+Enter in some terminals), paste image (Ctrl+V; Alt+V on Windows), Esc stops, queue by typing and pressing Enter, Ctrl+S stash and restore, Esc Esc rewind, Option+P / Alt+P model switch | https://code.claude.com/docs/en/interactive-mode
- prompting.html | desktop: stop button or Esc, type a correction and press Enter, + button or drag and drop for images and files | https://code.claude.com/docs/en/desktop and https://code.claude.com/docs/en/desktop-quickstart
- prompting.html, context.html | /rewind (aliases /undo, /checkpoint), menu options (Restore code and conversation, Restore conversation, Restore code, Summarize from here, Summarize up to here, Never mind), limits (Bash-only changes, subagent edits not restored, not a replacement for git) | https://code.claude.com/docs/en/checkpointing
- prompting.html | /model picker and aliases by size, /effort levels low to max, default is medium on current models | https://code.claude.com/docs/en/model-config and https://code.claude.com/docs/en/best-practices
- prompting.html | specific prompts, paste screenshots, @ to add a file, interview-first technique, Esc early, two failed corrections then /clear | https://code.claude.com/docs/en/best-practices
- context.html | what fills the context window, /context, /compact with focus, automatic compaction, /clear between tasks, send reading to a subagent, what survives compaction (CLAUDE.md re-read from disk) | https://code.claude.com/docs/en/context-window
- context.html | CLAUDE.md locations, /init, /memory, target under 200 lines, "context, not enforced", auto memory, "ask Claude to add this to CLAUDE.md" | https://code.claude.com/docs/en/memory
- context.html | keep CLAUDE.md short: only what Claude cannot work out from the code; test "could it find this by reading the code" | https://code.claude.com/docs/en/best-practices
- context.html | /resume, /clear [name], /compact, /context, /usage, /help, /init, /plan, /model, /effort commands exist | https://code.claude.com/docs/en/commands
- context.html | /rename and `claude --resume <name>`, `claude --continue` | https://code.claude.com/docs/en/best-practices
- connectors.html | MCP in plain words, `claude mcp add --transport http ...`, `claude mcp list`, `/mcp`, browser sign-in (Authenticate), scopes local/project/user, remove, tool names take space in context | https://code.claude.com/docs/en/mcp-quickstart
- connectors.html | desktop: + then Connectors / Browse connectors; manage on the Connectors tab under Customize or Plugins | https://code.claude.com/docs/en/desktop
- connectors.html | when a tool has a CLI that is usually the easiest way in; MCP for tools without one; turn off servers you do not use | https://code.claude.com/docs/en/best-practices
- skills.html | what a skill is, SKILL.md with name and description, personal and project folders, direct and automatic invoking, /skills menu, installing through plugins and /plugin, review third-party skills (allowed-tools, shell lines) | https://code.claude.com/docs/en/skills
- skills.html | skills are cheaper on context than CLAUDE.md (name and description load, body loads when used); disable-model-invocation for side-effect skills | https://code.claude.com/docs/en/best-practices
- skills.html | desktop: + then Plugins / Browse plugins; type / for the slash menu | https://code.claude.com/docs/en/desktop
- subagents.html | own context window, only a summary returns, built-in Explore and Plan and general-purpose, ask in plain words, parallel example, foreground vs background, /tasks, Ctrl+B, cost counts toward usage limits, /agents, .claude/agents and ~/.claude/agents | https://code.claude.com/docs/en/sub-agents
- subagents.html | desktop Background tasks pane lists subagents and lets you open or stop them | https://code.claude.com/docs/en/desktop
- subagents.html | subagent edits are not restored by /rewind | https://code.claude.com/docs/en/checkpointing
- loop-engineering.html | /goal syntax, separate model checks the condition after each turn, status with /goal, /goal clear, one measurable end state, stated check, constraints, turn bound, evaluator only sees what Claude shows, runs unattended only with auto mode, pauses on usage limit, works in desktop | https://code.claude.com/docs/en/goal
- loop-engineering.html | give Claude a pass or fail check; ask for evidence (command and output); /verify; /code-review in a fresh subagent | https://code.claude.com/docs/en/best-practices
- loop-engineering.html | /loop repeats a prompt on a time interval (contrast with /goal) | https://code.claude.com/docs/en/goal
- build-the-app.html | plan mode before a big build, /plan, interview-me prompt writing a spec file, start a fresh session to build from the spec | https://code.claude.com/docs/en/best-practices
- build-the-app.html | Browser pane shows your app when a dev server runs in the desktop app | https://code.claude.com/docs/en/desktop-quickstart
- build-the-app.html | Netlify drop and site-name steps are from today's lessons; not Claude Code docs, see VERIFY in the file | none
