<div align="center">

<img src="src-tauri/icons/app-icon.svg" width="88" alt="Glyx logo">

# Glyx

**A dashboard that lives on your desktop.** News, weather, servers and your AI quota in one tiny Windows app, configured with one YAML file, where every widget runs in its own sandbox.

5 MB exe · ~120 MB RAM including WebView2 · near-zero idle CPU · no account, no telemetry

[![CI](https://github.com/glyxapp/glyx/actions/workflows/ci.yml/badge.svg)](https://github.com/glyxapp/glyx/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/glyxapp/glyx?style=flat-square&color=7aa2f7&labelColor=11141c)](https://github.com/glyxapp/glyx/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/glyxapp/glyx/total?style=flat-square&color=7aa2f7&labelColor=11141c)](https://github.com/glyxapp/glyx/releases)
[![Windows 10 | 11](https://img.shields.io/badge/Windows-10%20%7C%2011-7aa2f7?style=flat-square&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAyNCAyNCI%2BPHBhdGggZmlsbD0iI2ZmZiIgZD0iTTAgMGgxMXYxMUgwek0xMyAwaDExdjExSDEzek0wIDEzaDExdjExSDB6TTEzIDEzaDExdjExSDEzeiIvPjwvc3ZnPg%3D%3D&labelColor=11141c)](#install)
[![Built with Tauri 2](https://img.shields.io/badge/built%20with-Tauri%202-7aa2f7?style=flat-square&logo=tauri&labelColor=11141c)](https://tauri.app)
[![License: MIT](https://img.shields.io/github/license/glyxapp/glyx?style=flat-square&color=7aa2f7&labelColor=11141c)](LICENSE)

</div>

<p align="center">
  <img src="docs/media/tour.webp" width="900" alt="A tour of Glyx: dashboards for AI work (Claude and ChatGPT usage, typing, a focus timer), an evening page with a painted weather scene, work and study pages, the lunar calendar and servers, then the Portfolio, Vocabulary and Notes mini apps and the command palette, each in its own skin">
</p>

---

## Why Glyx

- **Lightweight.** Built on Tauri v2 and WebView2 with a vanilla JS shell. The release exe is about 5 MB, and the whole app sits around 120 MB in Task Manager with 6 widgets open. Idle CPU is about 0.04%.
- **One config file.** Everything lives in `glyx.yml`. Save the file and the dashboard reloads; only the widgets that changed are rebuilt. A broken file never wipes your dashboard: Glyx keeps the last good config and shows the error with its line number.
- **Widgets that can't misbehave.** Each widget runs in its own sandboxed iframe with no direct network or file access. A widget can only call the hosts and features its manifest declares, and those are enforced by the Rust host on every call.
- **Local-first.** No Glyx server, no telemetry, no sign-in. Widgets only reach the services they show data from; [PRIVACY.md](PRIVACY.md) lists every request and every file Glyx reads.

## Widgets

| Widget | What it shows | Permissions |
|---|---|---|
| `glyx.clock` | Local time, week number and other time zones with their offset | none |
| `glyx.timer` | Pomodoro with a daily goal, a one-tap timer and a stopwatch with laps; shows the time left in the tray and notifies when a round ends | `storage`, `label`, `notify` |
| `glyx.weather` | Conditions, the next 12 hours and a 7-day forecast from Open-Meteo (no API key) | `net`, `label` |
| `glyx.scene` | The weather as a painted view: a cabin by a lake under the sky of your place, with its sun and moon by the hour, its clouds, rain, snow and fog, and the hours ahead | `net`, `label` |
| `glyx.system` | CPU, memory and disk usage with the last few minutes as a chart | `system`, `label` |
| `glyx.keys` | Keys pressed and words typed in any app, with words per minute, by hour today or by day for the week; never which keys | `keys`, `label` |
| `glyx.rss` | RSS, Atom and JSON feeds merged into one list; save stories, a Read later list, hide stories, shuffle the feed | `net` (your feeds), `images`, `storage` |
| `glyx.hackernews` | Top, new, best, Ask, Show and job stories from Hacker News; opened stories grey out, save stories for later, shuffle the feed | `net`, `storage` |
| `glyx.monitor` | Uptime, latency and recent history of HTTP endpoints, including servers on your LAN; notifies when one goes down or comes back | `net`, `net.lan`, `storage`, `notify`, `label` |
| `glyx.claude-usage` | Claude Code quota (weekly, and 5-hour on plans that have one) and tokens today, from its logs and, while you are signed in to Claude Code, its usage API; notifies at 80% and 95% | `ai.usage`, `label`, `storage`, `notify` |
| `glyx.chatgpt-usage` | ChatGPT (Codex) 5-hour and weekly quota, same as the app's "Usage remaining"; notifies at 80% and 95% | `ai.usage`, `label`, `storage`, `notify` |
| `glyx.calendar` | Month, week or tear-off day view with Vietnamese lunar dates, can chi and good hours, and a countdown to your own solar or lunar dates | `label` |
| `glyx.markets` | Stocks, indices, currencies and crypto with a price chart, from Yahoo Finance, plus Vietnamese stocks, indices and futures from DNSE (no API key) | `net`, `label` |
| `glyx.rates` | What one currency is worth in others, every 6 hours from open.er-api.com (ExchangeRate-API, no API key). Written as a data widget: a manifest and no code | `net` (open.er-api.com, from its `source`) |
| `glyx.releases` | Latest releases of GitHub repositories; new ones stay marked until opened | `net`, `images`, `storage`, `label` |
| `glyx.bookmarks` | Your links in groups, as a list or a grid of tiles | none |
| `glyx.todo` | A small checklist kept on this computer | `storage` |
| `glyx.notes` | Notes saved as you type: a card for the pinned or latest note (or the one it names), and a screen to write in (list, search, pin, light Markdown) on the dashboard or in a window | `storage`, `clipboard`, `label`, `commands` (To-do and Calendar) |
| `glyx.gold` | Vietnamese gold prices (SJC, DOJI, PNJ, Bảo Tín) to buy and sell, today's change and a 30-day chart, plus world gold, from vang.today (no API key) | `net`, `label` |
| `glyx.air` | Air quality index (US or European AQI) now and for the next 24 hours, with PM2.5, PM10 and other pollutants against the WHO guideline, from Open-Meteo (no API key) | `net`, `label` |
| `glyx.github` | Pull requests waiting for your review, your own with their checks and reviews, and issues assigned to you, with a personal access token | `net`, `images`, `label` |
| `glyx.network` | Download and upload speed now and over the last minutes, in Mbps or MB/s, with the adapter, its address and what moved since Windows started | `system`, `label` |
| `glyx.git` | A repository's branch, what waits to be pushed or pulled and the files changed; as an app, the changes line by line, staging by file or hunk, commits, branches, history, comparing two branches, stashes, fetch, pull and push, with the Git installed on this PC and only in the folders you add | `git` (only for the app that comes with Glyx), `storage`, `clipboard`, `label` |
| `glyx.media` | What is playing in any app (Spotify, a browser, Media Player…) with its cover and progress, and buttons to play, pause and skip, through Windows' media controls | `media`, `label` |
| `glyx.battery` | How full the laptop battery is, charging or not, the time left and the last half hour; notifies when it runs low | `system`, `label`, `notify` |
| `glyx.mic-camera` | Which programs use the microphone or the camera right now; its pill shows only while one is in use | `system`, `label`, `notify` |
| `glyx.claude-code` | Your Claude Code sessions: working, waiting for a permission or an answer, done; notifies when it is your turn (through hooks you turn on from the card) | `ai.usage`, `label`, `notify` |
| `glyx.agenda` | Your meetings from calendar subscription links (iCal / ICS: Google Calendar's secret address, Outlook's published calendar), now and next with a countdown, Join for Teams, Meet, Zoom and Webex, and reminders | `net` (the calendar links you add), `notify`, `label` |
| `glyx.gitlab` | Merge requests waiting for your review, your own with their pipeline and approvals, and issues assigned to you, on gitlab.com or your own instance, with a personal access token | `net` (gitlab.com or your instance), `net.lan`, `images`, `label` |
| `glyx.linear` | Linear issues assigned to you that are not done, by state, most urgent first, with due dates, cycle and project, with a personal API key | `net`, `label` |
| `glyx.jira` | Jira Cloud issues assigned to you, or any JQL search, by status category, with priority and due dates, with your email and an API token | `net` (your Jira site), `label` |
| `glyx.status` | Whether the cloud services you depend on (Claude, OpenAI, GitHub, Cloudflare, Vercel, npm…) are up, with their open incidents and planned maintenance, from their public status pages; notifies when a new incident opens | `net`, `storage`, `notify`, `label` |
| `glyx.home-assistant` | Entities of your Home Assistant on the local network with their state; tap to turn lights, switches, fans and toggles on or off (long-lived access token) | `net` (your Home Assistant), `net.lan`, `label` |
| `glyx.bank-rates` | Vietcombank's exchange rates (cash buy, transfer buy, sell) for the currencies you pick, with the change since the day before and the time of the bank's list (no API key) | `net`, `label` |
| `glyx.breaks` | Reminds you to stand up after a long stretch at the keyboard (and, if you like, to rest your eyes every 20 minutes); a pause without typing counts as a break | `keys`, `storage`, `notify`, `label` |
| `glyx.habits` | Daily habits to tick off, every day or a few times a week, with streaks, this week's progress and a heatmap of the last weeks | `storage`, `label` |
| `glyx.on-this-day` | What happened on today's date in history from Wikipedia (selected events, events, births, deaths or holidays), in English or Vietnamese, with pictures | `net`, `images`, `label` |
| `glyx.picture-of-the-day` | A photo a day filling the card, from Bing, NASA's Astronomy Picture of the Day or Wikimedia Commons, with its title and credit; go back through earlier days | `net`, `images`, `label` |
| `glyx.tv` | Your YouTube channels on a TV in the look you like (old sets, a modern screen or a starship's viewscreen), with what is new from them and a search for videos; YouTube's player plays them in its privacy-enhanced mode | `video`, `net`, `images`, `storage` |
| `glyx.countdown` | Days, or hours and minutes, to your dates: once, every year, every lunar year (death anniversaries, Tết), the 1st and 15th of every lunar month, every month (payday), some weekdays or every day at a time (the end of the work day); reminds you days before | `notify`, `label` |
| `glyx.free-games` | Games free to keep now on Epic Games Store, Steam, GOG and other stores, with what they usually cost and when the offer ends, from GamerPower (no API key) | `net`, `images`, `label` |
| `glyx.football` | Your teams' next match in your time with a reminder before kick-off, their last result, and today's matches of the competitions you pick with live scores (Premier League, La Liga, Champions League, World Cup, Vietnam in the AFF Cup and Asian qualifiers), from ESPN (no API key) | `net`, `images`, `notify`, `label` |
| `glyx.spending` | What you spend, typed the way you say it (35k phở, 1,2tr tiền điện, +15tr lương): this month against your budget, today, by category (guessed from the words, or named with #) and the latest entries; add from the command palette with `chi …`. Kept on this computer, no bank connected | `storage`, `label` |
| `glyx.certs` | When the TLS certificates of your sites and the domains themselves run out, from certificate transparency logs (Cert Spotter, crt.sh) and the registries' RDAP, with no key and nothing installed on the servers; reminds you weeks before | `net`, `notify`, `label` |
| `glyx.sentry` | Unresolved Sentry issues seen most in the last day or week, with their events, users and which are new, on sentry.io or your own Sentry, with an auth token | `net` (your Sentry), `net.lan`, `label` |
| `glyx.ai-cost` | What your organization spent on the Claude API and the OpenAI API this month, against a budget, day by day and by model, from their cost APIs with an admin key of each | `net`, `label` |
| `glyx.datalink` | A number with its chart, and a list, from any JSON or CSV link (a Google Sheet published as CSV, your own API), picked by a path, a cell or a column's name | `net` (your link), `net.lan`, `label` |

### Mini apps

Some widgets open into a full app of their own, in a tab beside your pages or in a window: Notes, Lịch âm, Authenticator, Network and Claude mode. Portfolio, Vocabulary and Ôn thi GPLX are in the gallery (below).

<p align="center">
  <img src="docs/media/mini-apps.webp" width="900" alt="Four mini apps: Portfolio with its value chart and daily rise and fall, Vocabulary's study session, Notes with Markdown, and the lunar calendar">
</p>

### From the gallery

These do not come with Glyx, so the installer stays small for those who do not use them: add them from *Gallery › Mini apps*, or from the welcome on a first run.

| Widget | What it shows | Permissions |
|---|---|---|
| `cleon.vocab` | Words to learn by level in English (CEFR), Chinese (HSK) or Japanese (JLPT), with their meaning, an example and the word read aloud; study sessions with spaced review, games, a word of the day and a quick quiz card | `storage`, `label` |
| `cleon.portfolio` | What you hold, worth now: Vietnamese stocks (DNSE), stocks, funds and coins (Yahoo Finance), gold by the tael (vang.today) and anything else at a price you type in. A table of buys, sales, dividends and fees (open it in Settings › Data, or as CSV) makes each position at its average cost, with the gain realized and not yet, today's change and each one's share; amounts can stay blurred until you point at them. A mini app: the value over time against its cost and against the VN-Index and gold, each day's rise and fall, a daily report (copied as CSV); price alerts; `dt:` in the command palette | `net`, `label`, `storage`, `notify`, `clipboard` |
| `cleon.gplx` | Ôn thi GPLX: the 600 questions of Vietnam's driving theory test as the Cục Cảnh sát giao thông published them, with their pictures; a card asks one at a time, and its mini app studies them by chapter and takes mock tests made as the real one is for each licence | `storage`, `label` |

## Window modes

| Mode | Behavior |
|---|---|
| `normal` | A regular window on the taskbar |
| `top` | A regular window kept above other apps |
| `widget` | Borderless and translucent, pinned below other windows, like a live wallpaper |
| `tray` | Only a tray icon; click it to pop the dashboard up from the corner |

Press **Ctrl+Alt+G** anywhere to show or hide the dashboard. Widgets can also show a short label outside it: one in the tray icon, and any number as small pills floating over other apps, for example the current temperature or your Claude quota.

## Install

Download `Glyx_x.y.z_x64-setup.exe` from [GitHub Releases](https://github.com/glyxapp/glyx/releases/latest) and run it. It installs for your user only, no administrator rights needed.

The installer is not code-signed yet, so the first time Windows SmartScreen says *Windows protected your PC*: choose **More info › Run anyway**. Updates after that install from inside Glyx and are checked against Glyx's own signing key. To check a download yourself, see [docs/install.en.md §5](docs/install.en.md).

To uninstall, use *Settings › Apps › Installed apps › Glyx*. Your `glyx.yml` and widget data stay unless you tick *Delete the application data*. Either way, a Claude Code status line set by Glyx goes back to what you had before.

### Code signing policy

Free code signing provided by [SignPath.io](https://about.signpath.io), certificate by [SignPath Foundation](https://signpath.org).

Signed releases are built from this repository by GitHub Actions; nothing built on a personal machine is signed.

| Role | Members |
|---|---|
| Committers and reviewers | [Cleon](https://github.com/cleondev) |
| Approvers | [Cleon](https://github.com/cleondev) |

Privacy: Glyx has no telemetry and sends nothing to its makers. It contacts other services only for the features and widgets you use; [PRIVACY.md](PRIVACY.md) lists every one.

## Configuration

On first run Glyx creates `%APPDATA%\Glyx\glyx.yml`. Edit it in any editor:

```yaml
theme:
  preset: dark          # dark | light | system | time
  accent: "#7aa2f7"

window:
  mode: normal          # normal | top | widget | tray
  opacity: 1.0
  backdrop: auto        # behind a see-through window: auto (clear) | none | blur | mica | acrylic

label:
  tray: glyx.weather    # show this widget in the tray icon
  pills:                # and these as small floating pills
    - glyx.system#cpu

# Each page is a grid 24 cells across: x is a widget's first cell (0-23), cols how many it
# spans (3-24). Leave them out and the widget goes where it fits.
pages:
  - name: Home
    widgets:
      - plugin: glyx.clock
        x: 0
        cols: 6
      - plugin: glyx.weather
        x: 0
        cols: 6
        config:
          location: Hanoi
      - plugin: glyx.system
        x: 0
        cols: 6
      - plugin: glyx.rss
        title: Tech news
        refresh: 15m
        x: 6
        cols: 18
        config:
          limit: 12
          feeds:
            - https://hnrss.org/frontpage
            - https://www.theverge.com/rss/index.xml
```

A complete example is in [`src-tauri/sample.glyx.yml`](src-tauri/sample.glyx.yml).

## Sync between your computers

*Settings › Sync* keeps what you make in widgets, and if you like your dashboard, the same on your computers. Everything is sealed on your computer before it leaves; neither the folder nor the server can read it.

- **Through a folder, with no server:** a network share, or a folder OneDrive, Dropbox or Syncthing carries. See [the guide](docs/guides/sync-through-a-folder.md) ([Tiếng Việt](docs/guides/sync-through-a-folder.vi.md)).
- **Through a server you run:** sign in with an account, manage computers on a web page, get earlier versions back. See [`glyx-sync`](src-tauri/crates/sync-server/README.md).

## Build from source

Glyx targets **Windows 10/11** for now. The code stays cross-platform, but macOS and Linux are untested.

Requirements: [Rust](https://rustup.rs) (rustup installs the version `src-tauri/rust-toolchain.toml` names, the one CI builds with), [Node.js](https://nodejs.org) 22+, and the WebView2 runtime (already installed on Windows 11).

```bash
npm install
npm run dev      # run with hot reload
npm run build    # build the NSIS installer into src-tauri/target/release/bundle
npm test         # the tests of the shell, the SDK and the built-in widgets
```

The host's tests run with `cargo test --workspace` in `src-tauri` (the app and the sync server's crate). Where code goes and how it is named: [docs/code-structure.en.md](docs/code-structure.en.md).

Glyx checks GitHub Releases for new versions and installs them when you click *Update & restart*. To publish a release, see [docs/updates.en.md](docs/updates.en.md).

Glyx comes in two editions built from the same code:

- **Advanced** (default, the one released): also installs widgets from glyx.org, `glyx://install` links or dropped `.zip` packages, into `%APPDATA%\Glyx\plugins`. A package listed in the gallery's signed catalog is verified against it; any other shows where it comes from and its SHA-256, says it could not be verified, and asks before installing.
- **Minimal**: built-in widgets only. Build it with `npx tauri build -- --no-default-features --features edition-minimal`.

## Write a widget

A widget is a package: a folder with a `manifest.json` and a web page. No build step is needed.

```
my.counter/
├── manifest.json
├── index.html
└── main.js
```

```json
{
  "id": "my.counter",
  "name": "Counter",
  "version": "0.1.0",
  "apiVersion": 2,
  "permissions": { "net": ["api.github.com"] },
  "refresh": { "default": "10m", "min": "1m" },
  "config": {
    "repo": { "type": "string", "default": "tauri-apps/tauri", "label": "Repository" }
  }
}
```

```html
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<div id="stars" class="muted">Loading…</div>
<script src="/_sdk/glyx-sdk.js"></script>
<script src="main.js"></script>
```

```js
host.onRefresh(async () => {
  const { repo } = await host.config();
  const data = await host.fetchJson(`https://api.github.com/repos/${repo}`);
  document.getElementById("stars").textContent = `★ ${data.stargazers_count}`;
});
```

The SDK gives you `host.fetch`, `host.storage`, `host.system`, `host.openUrl`, `host.notify`, status badges and theme variables, plus title-row actions, item menus, toasts, panels, a start-up cache and a summary for the tray and pills (`host.glance`). A page lays itself out for its size with the classes the SDK sets on `<html>` and the parts it marks (`data-part`, `data-fit`). Types are in [`sdk/glyx-sdk.d.ts`](sdk/glyx-sdk.d.ts), the built-in widgets in [`plugins/`](plugins/) are good examples to copy, and *Settings › About & updates › Developer mode* turns on the Widget lab, which shows a widget at every size it declares, and DevTools (F12) in Glyx's windows.

A widget that shows a number or a list from a JSON API needs no page at all: give the manifest `"kind": "data"`, a `source` URL and what to show. [`plugins/glyx.rates`](plugins/glyx.rates/manifest.json) is a complete example, and [docs/widget-architecture.md §13.20](docs/widget-architecture.en.md) lists every field (Vietnamese).

### Permissions

| Permission | Allows |
|---|---|
| `net: [hosts]` | `host.fetch` to those hosts (`*.example.com` matches subdomains; a wildcard over a public suffix such as `*.com` is refused). `$config.url` allows the host of the address entered in the widget's settings, and only its port when that address names one |
| `net.lan: true` | Requests to private and loopback addresses |
| `storage: true` | A private key-value store: 16 MB per plugin in all, at most 1 MB for each state its manifest declares |
| `system: true` | CPU, memory, disk and uptime |
| `notify: true` | Windows notifications, at most 5 a minute per widget, titled with the widget's name |
| `keys: true` | How many keys are pressed and words typed, in any app; never which keys |
| `label: true` | A short label in the tray icon or a floating pill, when `glyx.yml` names the widget in `label.tray` or `label.pills` |
| `ai.usage: [...]` | Aggregated Claude Code / Codex usage from the host |
| `clipboard: true` | `host.clipboard.write`: put text on the clipboard. *Copy* in a widget's right-click menu needs no permission, since you pick it yourself |
| `images: [hosts]` | Pictures from those hosts besides the ones in `net` (`"*"` for any https site), such as feed thumbnails. A picture is a request too, so without this a page cannot load one from elsewhere |
| `media: true` | `host.media`: what is playing in any app (Windows media controls: app, title, artist, cover, position), and play, pause or skip it |
| `video: ["youtube"]` | `host.video`: a YouTube player that Glyx draws over the widget; the page itself never reaches YouTube |
| `cursor: true` | For a pet: where the pointer is over the dashboard while it shows (`host.pet.onCursor`) |
| `share: true` | For an assistant: the summaries widgets share (`host.assistant.shared()`), only of the widgets you turn on in *Settings › Assistant* |
| `commands: ["plugin/command"]` | `host.commands.run`: run those commands of other packages with some text, at most 16; without a click or key in the widget, you are asked first |

Calling `fetch` directly, or calling a host outside the allowlist, is blocked.

An option of type `secret`, such as a token or API key, is entered in the widget's settings and kept in Windows Credential Manager, never in `glyx.yml`. A `secret` can also be a field of a list's rows (one private link per calendar): the file then holds a reference, `${secret:<id>}`, and the value stays in Credential Manager. People who edit the file by hand can write `${env:NAME}` to read it from an environment variable. The widget's page gets a stand-in from `host.config()`, never the secret: Glyx swaps it for the secret in a `host.fetch` URL, header or body sent to a host the widget may reach, and encodes `auth: { basic: [user, token] }` itself.

## How it works

```
Glyx.exe (Tauri v2)
├── Rust host        config + file watcher, package loader, permission gate,
│                    network proxy with cache, storage, scheduler, system info
└── WebView2
    ├── Shell        layout, theme, bridge (vanilla JS)
    └── Widgets      one sandboxed iframe per widget, served from plugin://
                     and talking to the shell over postMessage
```

The full design, including the security model and measured performance, is in [`docs/DESIGN.en.md`](docs/DESIGN.en.md) ([Tiếng Việt](docs/DESIGN.md)).

## Roadmap

- **Now (v1.0):** built-in widgets that lay themselves out for every size on a 24-column grid, stacks, data widgets with no code, hot-reload config, in-app settings, multiple pages, drag-and-drop layout, window modes, tray and pill labels, moments, a command palette, mini apps (Notes, Vocabulary, Lịch âm, Portfolio, Authenticator, Network, Claude mode; Ôn thi GPLX from the gallery) in a tab or a window of their own, an assistant that answers in a drawer with your own AI key, pets, background plugins, package skins, and a gallery of templates and packages (and other catalogs you add), installed from glyx.org, links or files.
- **Next:** a notification inbox, a shared news index, more widgets and packages, macOS and Linux builds. Designs in [docs/](docs/), written in Vietnamese with an English copy of each (`*.en.md`).

## Contributing

Glyx is young. Bug reports, ideas for widgets, mini apps and pets, and pull requests are all welcome. [CONTRIBUTING.md](CONTRIBUTING.md) says how to set up, what to check before a pull request, and to open an issue before a large change. Security problems go privately through [SECURITY.md](SECURITY.md). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE). Data sources and other people's work Glyx builds on are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); what changed in each version is in [CHANGELOG.md](CHANGELOG.md).
