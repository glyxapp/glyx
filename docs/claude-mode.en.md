# Claude mode (glyx.claude-mode)

[Tiếng Việt](claude-mode.md)

A mini app that switches Claude Code between **the plan's quota (subscription)** and **an API key**.

## Why

Claude Code uses `ANTHROPIC_API_KEY` whenever it finds one, even while signed in with a plan, and bills the key. To use the plan the key has to go; to use API credit it has to come back. The app does that in one click.

## Where Claude Code finds a key

In order:

1. `env.ANTHROPIC_API_KEY` in `~/.claude/settings.json` (or `CLAUDE_CONFIG_DIR`): put into its environment at start, over every other.
2. The user's Windows variables (`HKCU\Environment`).
3. The machine's Windows variables (`HKLM\...\Session Manager\Environment`).

An `apiKeyHelper` in settings.json also makes Claude Code use a key; the app says it is there and leaves it.

## What the app does

- **API key**: puts the key where the user chose (option `place`: `settings`, the default, or `user`) and takes it out of the other, so there is one.
- **Subscription**: takes the key out of settings.json and the user's variables. The machine's variable needs an administrator: the app says so and gives the PowerShell line to run.
- The key is kept in Windows Credential Manager (`Glyx/glyx.claude-mode/@claude/apiKey`), so switching back needs no pasting. When none is kept yet, switching to Subscription keeps the one in use first.
- A page sees only the key's last four characters; a key goes to the host one way (`claudeAuth.set`, `claudeAuth.saveKey`).
- The app's page also shows **usage** that can be trusted: the plan's 5-hour and weekly quota from Anthropic's usage API (only when `source` is `server`, never an estimate), and tokens of the last 7 days counted from Claude Code's logs on this PC (either mode, cache reads left out), through `host.aiUsage`. No API cost: there is no exact source without a Console admin key.

| Place | Who sees the key | When it takes effect |
|---|---|---|
| settings.json | Claude Code only | A new Claude Code session, at once |
| Windows variables (user) | Every program (SDKs, scripts) | Programs started after; open terminals, VS Code, the Claude app must be started again |

A running Claude Code session keeps the mode it started with. `/status` in Claude Code says which it uses. The first time it meets a new key, Claude Code may ask whether to use it.

## Host side

`src-tauri/src/svc/ai_usage/claude_auth.rs`, methods `claudeAuth.status|set|saveKey|forgetKey` (bridge/feeds.rs). Only a `glyx.*` package that comes with Glyx and declares `ai.usage: ["claude"]` may call them (`perm::check_ai_usage_privileged`), as `aiUsage.setup`. Not in `glyx-sdk.d.ts`.
