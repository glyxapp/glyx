# AI usage widgets

Two widgets, so you only add the one you use:

- `glyx.claude-usage`: Claude Code quota and tokens.
- `glyx.chatgpt-usage`: ChatGPT (Codex) quota.

They replace `glyx.ai-usage`. A `glyx.yml` that still names it keeps working: each old widget becomes the two new ones (only one if its `providers` listed one), and pills `glyx.ai-usage#claude` / `#codex` point at the matching widget. The file is rewritten the next time Glyx saves it.

| Data | Source | Accuracy |
|---|---|---|
| Claude 5h / weekly quota | Usage API, with your Claude Code CLI sign-in (**Sign in with Claude**) | Exact, same as Claude's usage page |
| Claude 5h / weekly quota, alternative | Claude Code's status line (terminal `claude` sessions only) | Exact |
| Claude 5h / weekly quota, fallback | What the Claude desktop app last noted for the same account (`plan-usage-history.json` in its own folder), used only when it is at least 15 minutes newer than the two above | Exact at the time the app wrote it; the reset time is kept only while still ahead |
| Claude plan | `~/.claude.json` (`oauthAccount.organizationRateLimitTier`), or `rateLimitTier` in the credentials | Exact |
| ChatGPT (Codex) 5h / weekly quota | Usage API with your Codex sign-in (`~/.codex/auth.json`, from the ChatGPT/Codex app or `codex login`), every 5 minutes; else Codex session logs (`~/.codex/sessions`) | Exact, same as the app's "Usage remaining" |
| Tokens today | Claude transcripts; Codex CLI logs (the ChatGPT app logs none, so the ChatGPT widget hides the line then) | Exact. Cache reads are listed separately because they are usually 99% of the total |

Glyx reads the Claude transcripts of the last 36 days once, then only what is appended. The token counts and times it found, and how far it read each file, are kept in `state\claude-usage.json` in the data folder (never a line of a transcript), so the next start reads only what is new instead of some hundred MB again. Delete the file and Glyx reads the transcripts from their start once more. The Codex sessions are kept the same way in `state\codex-usage.json`: per session file its time and size, its running totals (one per quarter of an hour, which gives the same days) and the rate limits it reported; a session whose file did not change is not read again.

Without an exact source, Glyx shows no Claude percentage, only token volume. An earlier estimate based on past usage showed 22% when the real value was 4%, so it was removed.

## Details panel

**⤢ Details** in the title bar opens a larger panel (`sdk/ai-usage.js`, `drawPanel`), the same for both widgets:

- Each quota window at full size: the percentage (used or left, as the `show` option says), the bar, when it resets as a time and a countdown, how much of the window has passed, the pace, and the other number.
- The weekly quota over the week and the share used per day, with ‹ › back through every past week the widget kept (state `weeks`).
- Tokens per day for 35 days, the days the host sends, with ‹ › to the days kept before them (state `days`); a day is taken from whichever counted more, the reading or the state, since a log that is gone counts less.
- The split of those days into input, output, cache write and cache read. The state keeps no cache reads, so for days that come only from it the cache read figure shows "–" rather than a sum that is too small.
- The tokens your other computers counted on the same days, from their synced copies of `days`, and the past weeks, those only another computer kept named by it.

Nothing in the panel is estimated where the card is not: it shows what the host read and what the states kept.

## Sign in with Claude (recommended)

1. In the Claude usage widget, click **Sign in with Claude**.
2. Glyx explains what happens in a Windows dialog. Click **Sign in**.
3. A console opens with `claude auth login --claudeai`, Anthropic's own sign-in. Finish it in the browser with the account you use in Claude.
4. Within a few seconds the widget shows "exact" percentages and reset times.

How Glyx handles the sign-in:

- Glyx never runs an OAuth flow of its own and never pretends to be Claude Code. Claude Code's CLI signs in and saves `~/.claude/.credentials.json`.
- Glyx reads the access token in Rust only. It never reaches plugins or logs, and is only sent to `api.anthropic.com` (`/api/oauth/usage`, the endpoint behind Claude Code's `/usage`).
- The API is called at most every 5 minutes (15 seconds when you click the widget's refresh button), and only while the dashboard is visible or the widget is in the tray or a pill. Glyx reads the usage for the widget (every minute by default, also while the widget is on another page) and keeps the last reading, so the widget shows it at once when Glyx starts; a window past its reset shows 0% right away.
- Quota alerts (`alertAt`) are sent once per threshold and window, even with two widgets of the same quota.
- Glyx never refreshes the token. The access token lasts about 8 hours, and the CLI renews it only when it next calls the API (`claude auth status` does not). So after a night without Claude Code the sign-in is expired. Using Claude Code in the Claude desktop app does not renew it either: the app has a sign-in of its own.
- When it is expired, the widget and pills keep the last numbers (saved in `%APPDATA%\Glyx\claude-status\usage-api.json`, so they survive a restart). The pill note shows how old they are, e.g. "8h ago", instead of the reset time.
- **Renew** fixes it: Glyx runs `claude -p` once, hidden, in the temp folder, with Haiku, no tools, no MCP servers, no settings and without the `CLAUDE*`/`ANTHROPIC_*` variables of a Claude Code session Glyx may have been started from, so the CLI renews the token. That costs a few tokens of your quota. The widget's **Renew the Claude sign-in by itself** option (`autoRenew`, on by default) does this whenever a reading finds the sign-in expired, about every 8 hours, and waits 30 minutes after a try that failed; turn it off to renew only when you click **Renew** on the card. **Sign in again** stays available if Renew fails, for example when the refresh token (about a month) has expired too.
- The endpoint is not officially documented. If it changes, the widget shows an error instead of a wrong number.

Verified on 2026-10-28: after signing in, the widget showed 5h 5% (resets 19:40) and weekly 6% (resets Tue 23:00), matching Claude's usage page.

## Status line (alternative for terminal sessions)

Claude Code passes `rate_limits` to its status line command, and `glyx.exe --claude-statusline` can be that command. It stores only the session id, working directory, model id and `rate_limits` in `%APPDATA%\Glyx\claude-status\`.

**The Claude desktop app's Code tab does not run status line commands** (verified 2026-10-28), so this only helps if you use `claude` in a terminal. If Glyx set up the status line earlier, the widget offers **Remove status line**, which restores your previous one from `%APPDATA%\Glyx\backup\`.

## Claude Code sessions

The `glyx.claude-code` widget lists your Claude Code sessions and says when one waits for you. **Connect** on the card adds one hook to `~/.claude/settings.json`, after a confirmation, for five events: `UserPromptSubmit`, `Notification`, `Stop`, `StopFailure`, `SessionEnd`. Your own hooks stay as they are, and *Disconnect from Claude Code* in the ⋯ menu (or uninstalling Glyx) takes only Glyx's out.

Each hook runs `glyx --claude-hook`, which writes one small file per session in `claude-sessions\` of the data folder and ends: the session's id, the name of its project folder, the state, the time and the path of the transcript. It never writes the prompt, the answer or the question. A session's file goes when the session ends, or after 12 hours without news.

| State | From |
|---|---|
| Working | a prompt was sent |
| Asks for permission, Has a question | Claude Code's own notification of it |
| Done, Stopped on an error | the answer ended, or could not |
| Quiet | it was working, and nothing was heard from it for 30 minutes (stopped with Esc, for one) |

The hook prints nothing, so it adds nothing to the conversation, and it never answers for you: permissions are still given in Claude Code.

Limits:

- A session shows from its next prompt after connecting. If one that was already open does not, start it again.
- Claude Code has no event for "the question was answered". Glyx takes it from the transcript growing again, so the change back to Working can come a few seconds late.
- On Windows Claude Code runs hooks through Git Bash. Without Git installed it uses PowerShell, where this command does not run: the widget then stays empty, and Claude Code itself goes on as before.
