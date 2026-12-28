# Privacy

Glyx has no account, no server of its own and no telemetry: nothing is ever sent to the people who make Glyx. Some features do talk to other services or read files on your PC, though. This page lists all of them, so you can decide which widgets to use.

## What leaves your PC

Every request below comes from your PC directly, so the service sees your IP address. Requests made for widgets send the user agent `Glyx/<version>`.

| When | Sent to | What is sent |
|---|---|---|
| Checking for updates: 30 seconds after start, then at most every 6 hours. Turn it off in Settings › About & updates › *Check automatically* | `github.com` | A request for the latest release |
| Downloading a Vocabulary language or picture pack: when a Vocabulary widget needs one, or you pick *Download again* in Settings › Widget data | `github.com` (this version's release) | A request for that pack |
| Opening Settings › Gallery | `glyx.org` | A request for the catalog, its signature and its screenshots |
| *Send feedback* in the tray menu or Settings › About & updates | `glyx.org`, in your browser | The page `glyx.org/feedback/` with your Glyx version and language in the address. A note goes on only when you send it from that page: to a Google Form, anonymous unless you give an email. Screenshots, when you add them, are kept by glyx.org (Cloudflare Workers KV, 180 days) behind a random link only the reader of the feedback has; the form for pictures that Google hosts asks you to sign in |
| Opening a `glyx://` link or a gallery item | The site in the link | A request for that template, widget or package |
| Opening Add widget | `glyx.org` | A request for the catalog and its signature, to list the widgets you can add, and the screenshots it shows (once in 10 minutes) |
| Installing a widget | `glyx.org` | A request for the catalog and its signature, to check the package against it (once in 10 minutes) |
| Opening the Gallery or Add widget, or installing a widget, with catalogs you added in Settings › Gallery › Catalogs | The sites of those catalogs | A request for each catalog (and its signature, when you gave its key) and its screenshots (once in 10 minutes) |
| `glyx.assistant`, when you choose an AI and add your key | `api.anthropic.com` or `api.openai.com` | What you ask, and the summaries of the widgets you turn on under *Settings › Assistant › What the assistant can see* (off for each widget until you do), with your key. Nothing is sent without a question from you |
| `glyx.tv` | `www.youtube-nocookie.com`, `www.youtube.com`, `i.ytimg.com` | The channels and videos you set; YouTube's player plays them in its privacy-enhanced mode. Without a YouTube API key, what you type in *Find a video* goes to `www.youtube.com`'s search |
| *Find a video* in `glyx.tv`, when you set a YouTube Data API key | `www.googleapis.com` (YouTube Data API) | What you type in the search, with your key |
| Typing a place in a widget's settings (`glyx.weather`, `glyx.scene`, `glyx.air` and any widget whose place field offers suggestions) | `geocoding-api.open-meteo.com` | What you have typed so far, from the second letter, to suggest matching places. This happens before you save anything |
| `glyx.weather`, `glyx.scene` | `open-meteo.com` | The place name or coordinates you set |
| `glyx.markets` | `query1.finance.yahoo.com`, `services.entrade.com.vn` (DNSE) | The symbols you follow |
| `glyx.rates` | `open.er-api.com` | The currency you convert from |
| `glyx.hackernews` | `hacker-news.firebaseio.com` | Which list you show |
| `glyx.releases` | `api.github.com` | The repositories you follow, and your GitHub token if you set one |
| `glyx.github` | `api.github.com` | Your GitHub token, and the sections and filter you set |
| `glyx.gold` | `www.vang.today` | Which kind of gold the chart shows |
| `glyx.air` | `open-meteo.com` | The place name or coordinates you set |
| `glyx.rss` | Your feeds, and the Vietnamese news sites you pick from its catalog | Requests for those feeds |
| `glyx.monitor` | The addresses you set, including ones on your network | Requests to those addresses |
| *Fetch*, *Pull*, *Push* and deleting a remote branch in `glyx.git`, only when you click them | The remotes of your own repository, as its Git configuration names them | What `git fetch`, `git pull` and `git push` send: Glyx runs the Git installed on your PC, which signs in with the credentials Git already has. Glyx itself sends nothing and never sees those credentials |
| `glyx.network` records outages from the first time one of its internet views (a card or the app) is opened, and at each start of Glyx after that, until you turn off *Record outages* in the Network app | Your router; the public DNS server of one Vietnamese provider (Viettel, VNPT or FPT, whichever answers fastest on your network); an Amazon Web Services address in Singapore (`dynamodb.ap-southeast-1.amazonaws.com`, or `ec2.ap-northeast-1.amazonaws.com` in Tokyo when that one does not answer) | A ping (ICMP echo) to the router and the provider's server, and a connection to Amazon's that is closed before anything is sent, only to time it. Once a minute; every 10 seconds while the app is open, every 5 while an outage is going on; every 5 minutes on a metered connection or while Windows saves battery. Nothing of yours is in them |
| *Test the speed* in `glyx.network`, only when you click it | `speed.cloudflare.com` | Requests that download up to 250 MB and upload up to 100 MB of filler data for a few seconds, to time them |
| *Public IP › Show* in `glyx.network`, only when you click it | `speed.cloudflare.com` | One request for the address the Internet sees your computer at, and its provider (`/meta`); the answer is kept 2 minutes in memory |
| *Tools › Check an address* in `glyx.network`, only when you click Ping, Trace route, DNS lookup or Check port | The address you type, the routers on the way to it, and your DNS server | Four pings; pings with a rising time-to-live, which the routers on the way answer; a DNS question; one TCP connection to the port you give, closed at once |
| *Internet › Connection › Compare DNS* in `glyx.network`, only when you click Compare | Your DNS servers, your provider's, `1.1.1.1` (Cloudflare), `8.8.8.8` (Google), `9.9.9.9` (Quad9) | Eight DNS questions each, for google.com, facebook.com, youtube.com and vnexpress.net |
| A device picked on *Local network* in `glyx.network` | That device, on your own network only | Four pings, and a TCP connection to each of 12 usual ports (web, SSH, Remote Desktop, file sharing, printers, cameras), closed at once |
| `glyx.agenda` | The hosts of the calendar links you add (e.g. `calendar.google.com`, `outlook.office365.com`) | A request for each calendar link (the links are kept in Windows Credential Manager, not in `glyx.yml`) |
| `glyx.gitlab` | `gitlab.com`, or the GitLab address you set | Your GitLab token, and the sections you show |
| `glyx.linear` | `api.linear.app` | Your Linear API key, and the kinds of state and team you set |
| `glyx.jira` | The Jira site you set (`*.atlassian.net`) | Your email and Jira API token, and the JQL search you set |
| `glyx.status` | The status pages of the services you pick (`status.claude.com`, `www.githubstatus.com`, `www.cloudflarestatus.com` and the others its manifest lists), and any status page you add | Requests for those pages' summaries |
| `glyx.home-assistant` | The Home Assistant address you set, usually on your network | Your access token, the entities you list, and the one you tap to toggle |
| `glyx.bank-rates` | `portal.vietcombank.com.vn` | A request for the bank's exchange rate list |
| `glyx.on-this-day` | `en.wikipedia.org` or `vi.wikipedia.org` | Today's date and the kind of entries shown |
| `glyx.free-games` | `www.gamerpower.com` | The stores and kind of giveaway you pick |
| `glyx.football` | `site.api.espn.com`, and `a.espncdn.com` for the crests | The competitions you pick and the teams you follow |
| `cleon.portfolio` | `services.entrade.com.vn` (DNSE), `query1.finance.yahoo.com`, `www.vang.today` | The symbols you hold, and the currencies they are in. Quantities and what you paid never leave your PC |
| `glyx.certs` | `api.certspotter.com`, and `crt.sh` when it does not answer; the RDAP server of each domain's registry (`rdap.verisign.com`, `rdap.publicinterestregistry.org` and the others its manifest lists) | The sites and domains you list |
| `glyx.sentry` | The Sentry address you set (`sentry.io` by default) | Your auth token, the organization, projects and search you set |
| `glyx.ai-cost` | `api.anthropic.com`, `api.openai.com` | The admin keys you add (kept in Windows Credential Manager), to read your organization's cost reports |
| `glyx.datalink` | The link you set, including one on your network; for a published Google Sheet, Google's `*.googleusercontent.com` it redirects to | A request for that link, with your bearer token if you set one |
| `glyx.picture-of-the-day` | `www.bing.com`, `science.nasa.gov`, or `en.wikipedia.org` / `vi.wikipedia.org`, as you pick | The Bing edition you chose, or the date of the picture shown |
| `glyx.claude-usage`, while you are signed in to Claude Code | `api.anthropic.com` | Your Claude Code access token, at most every 5 minutes, to read the same quota Claude Code's `/usage` shows |
| The *Renew* button of `glyx.claude-usage` | Anthropic, through the Claude Code CLI | One tiny `claude -p` prompt, which makes Claude Code renew its sign-in |
| The page of `glyx.claude-mode`, while you are signed in to Claude Code | `api.anthropic.com` | The same call as `glyx.claude-usage` (shared with it, at most every 5 minutes), for your plan's quota |
| `glyx.chatgpt-usage`, while you are signed in to Codex | `chatgpt.com` | Your Codex access token, at most every 5 minutes, to read the same quota Codex's `/status` shows |
| Pictures inside widgets, such as feed thumbnails | The site that hosts each picture | A request for that picture |

The two access tokens are read by Glyx's own code, are only sent to the service that issued them, and never reach a widget or a log. Glyx never signs you in or renews a token itself; Claude Code and Codex do.

Widgets you install yourself (Glyx Advanced) can only reach the hosts their manifest lists. Glyx shows those, with every other permission, before you install one.

**Send on LAN** (the built-in `glyx.drop` app, and any widget with the `lan` permission) talks only to devices on your local network, never to the Internet, and not at all on a network Windows calls Public:

- While its page is open, or always if you choose so in Settings › Local network, this computer announces its name (the Windows computer name, or the one you set), its kind and the fingerprint of a certificate it makes for itself, on LocalSend's multicast group (224.0.0.167:53317), and answers devices that ask. No account, sync id or user name goes out.
- Files go only to the device you pick (in Windows' picker, or dropped on the app, then confirmed in Glyx's own dialog), after its user accepts; messages only to a computer you paired by comparing a 6-digit code, or as a text to a LocalSend device whose user accepts it. Two computers of your sync group pair without a code: each proves it holds the group's key, and the key itself never goes over the network. Glyx asks you in its own dialog before any file or text comes in; received files go to `Downloads\Glyx` (or the folder you pick) with Windows' downloaded-from-elsewhere mark. Your conversations stay on this computer (they are not synced).
- *Share by link* opens a plain HTTP port on your local address for 15 minutes (or until you stop it): only devices of your network, only with the 6-digit PIN shown on your screen, only the files you picked.
- Settings › Local network lists every app that uses it and what it did, and turns each permission off.

Glyx turns off Microsoft SmartScreen inside its own window (WebView2), so the addresses of the pages it shows are not sent to Microsoft. Its window only ever shows Glyx's own files and its widgets; links open in your default browser, where SmartScreen and your browser's protection still apply.

## What Glyx reads on your PC

| What | Read by | Kept |
|---|---|---|
| Claude Code logs, `~/.claude/projects/**/*.jsonl` | `glyx.claude-usage` | Only the token counts and times of each response, and how far each log was read, in `state\claude-usage.json` for 36 days, so Glyx reads only what is new the next time it starts. The text of prompts and answers is skipped and never stored or sent |
| `~/.claude.json` and `~/.claude/.credentials.json` | `glyx.claude-usage` | Your plan name, and the access token used as described above |
| The Claude desktop app's own note of your usage (`plan-usage-history.json` in its folder) | `glyx.claude-usage`, when it is newer than what Glyx knows | Nothing: the percentages and times are read and shown |
| What Claude Code tells Glyx's hooks, only after you turn them on | `glyx.claude-code` | For each session its id, project folder name, state, time and the path of its transcript, in `claude-sessions\` on this PC, until the session ends or for 12 hours. Never prompts, answers or questions |
| Codex logs, `~/.codex/sessions/` | `glyx.chatgpt-usage` | Only token counts, times and rate limits, kept per session file in `state\codex-usage.json` for 36 days, so Glyx reads only the sessions that changed the next time it starts. The text of prompts and answers is skipped and never stored or sent |
| `~/.codex/auth.json` | `glyx.chatgpt-usage` | The access token used as described above |
| CPU, memory, disk and uptime | `glyx.system` | The last few minutes, in memory |
| Network speed and totals, adapter names and addresses | `glyx.network` | The last 30 minutes of speeds, in memory and the widget's cache |
| How the network answers (the pings above), the Wi-Fi's name and signal or the cable | `glyx.network`, while it records outages | The outages (when, how long, at which hop) and each hour's ping times, for 30 days, in `state\netwatch.jsonl`; the last half hour of pings in memory only. Not in `glyx.yml` or a backup |
| The devices on your network (address, maker, name), the ports this PC listens on and the programs that hold them, with their command lines | `glyx.network`, only while its Local network or This computer view is open, or the *port* command runs | The devices' hardware addresses already seen and the names you give them, in the app's data, so a new one can be marked; ports and programs are shown, never stored or sent |
| The repositories you add to `glyx.git`, through the Git installed on your PC: the branch, the names of changed files, their differences, the history, the branches and stashes | `glyx.git`, only while its card's page or its screen is open | Nothing of them: read and shown; a file you edit there is written back to your own folder, nowhere else. The list of folders you added is in `state\git-repos.json`, on this PC only, never in `glyx.yml`, a backup or sync |
| The battery's level and state | `glyx.battery` | The last 30 minutes, in memory and the widget's cache |
| Which programs use the microphone or camera, from Windows' own record of it (the registry keys behind Settings › Privacy) | `glyx.mic-camera`, only while its widget is on the dashboard | Nothing: the names are read and shown, never stored or sent. Glyx does not open the microphone or the camera |
| What is playing in any app (Windows media controls: app, title, artist, album, cover, position) | `glyx.media`, only while a Now playing widget is on the dashboard | Nothing: read every 2 seconds and shown, never stored or sent |
| Your keyboard, in every app | `glyx.keys`, only while a Typing widget is on the dashboard | How many keys were pressed and words finished: per 15 minutes for the last 90 days, and per hour before that, kept in `state\keys.json` until you delete that file. Never which keys, so it cannot be turned back into text. Keys typed into apps running as administrator are not seen |

## What Glyx changes outside its own folder

- **Claude Code's status line.** For the exact Claude quota, Glyx can set itself as Claude Code's status line in `~/.claude/settings.json`. It only does so after you confirm, keeps a copy of your previous settings (without their `env`, where an API key may be) in the `backup` folder beside `glyx.yml`, and puts your own status line back when you turn it off.
- **Claude Code's hooks.** When you press *Connect* on the Claude Code widget and confirm, Glyx adds its own hooks to `~/.claude/settings.json`, beside yours, and takes only its own out when you disconnect or uninstall.
- **Claude mode.** When you switch Claude Code to an API key, Glyx writes `ANTHROPIC_API_KEY` into the `env` of `~/.claude/settings.json` or into your Windows user variables (`HKCU\Environment`), whichever you pick, and takes it out of both when you switch back to your plan. The key you paste is kept in Windows Credential Manager (`Glyx/glyx.claude-mode/@claude/apiKey`) so switching back needs no pasting; the app's page sees only its last four characters. Glyx sends the key nowhere: Claude Code uses it. A variable set for the whole machine is only reported, never changed.
- **Your repositories.** The Git app changes a repository you added only when you click (stage, commit, switch a branch, discard, stash, pull…), by running the Git installed on your PC in that folder, as typing the command would; your repository's own hooks run as they do then. Glyx writes no file there itself, and never opens a repository's file with a program.
- **The clipboard.** Text goes on it when you pick *Copy* in a widget's menu, or when a widget that has the `clipboard` permission copies something. Glyx never reads the clipboard.
- **Windows.** Start with Windows (when you turn it on), the `glyx://` link handler, and two shortcuts that work from any app: Ctrl+Alt+G shows or hides Glyx, Ctrl+Shift+G opens its command palette (each only when no other app holds it).
- **Shortcuts and the taskbar.** A desktop shortcut for a mini app, only when you click ⤓ on its tile; the *Mini apps* and *Tasks* lists when you right-click Glyx on the taskbar, with their icons kept in `%APPDATA%\Glyx\jump-icons\`. Uninstalling Glyx removes the shortcuts it made.

## What Glyx stores

Everything lives in `%APPDATA%\Glyx\` (or the folders you chose in Settings › Widget data):

- `glyx.yml`, your configuration, with `glyx.yml.bak` and dated copies in `backup\`; in `backup\data\`, copies of your own data (tasks, notes, rows) as it was, made each day it changed and before Glyx deletes or merges any of it. A second copy of `backup\` goes to a folder of your choice only when you pick one in Settings › Backup
- `data\`, what each widget keeps, such as your to-do list
- `state\`, preferences such as where the overlay pills sit, the typing counts, the token counts read from Claude Code's logs, the Network app's record of outages, and the folders you added to the Git app
- `claude-status\`, the Claude quota from Claude Code's status line, pruned after 8 days
- `plugins\`, widgets you installed

Glyx also writes its own warnings and errors, such as a file it could not save, to `%LOCALAPPDATA%\app.glyx.desktop\logs\glyx.log`, at most 1 MB. What widgets log, and what they show, never goes into it.

Tokens and API keys you enter in a widget's settings go to Windows Credential Manager, under names starting with `Glyx/`, never into `glyx.yml`. Removing the widget removes them. The key that seals the data a widget keeps sealed is there too (`Glyx/@host/@seal/data`); it leaves this computer only in a recovery key you save yourself, sealed with your passphrase, and so do the Authenticator's accounts, only in a backup you save the same way.

Sync is off until you turn it on in Settings › Sync, and goes only to the sync server whose address you type there. What is sent: your own data of the widgets you sync (for some, each computer's own numbers, which your other computers get to read: the tokens per day and past weeks of Claude usage and ChatGPT usage) and, if you choose, glyx.yml, each sealed on this computer with a key the server never has; with them, this computer's name, its public keys, and your login if you use an account (never the password: a key made from it on this computer). The server sees how many blocks there are, their sizes (rounded up to a step, so a line more in a note does not show), when they change, and this computer's address. It keeps the write before each change for a while (30 days unless whoever runs it says otherwise), as sealed as the rest, so a value can be brought back. If you sign in to the server's own page in a browser, the password is turned into a key in that page and only the key is sent; the page loads nothing from elsewhere. Synced through a folder instead (Settings › Sync › Through a folder), nothing goes to a server: Glyx writes the same sealed files into the folder you choose, with each computer's public key and, sealed, its name. Whoever keeps or carries that folder (a file server, OneDrive, Dropbox) sees how many files there are, their sizes and when they change. This computer's sync keys are in Windows Credential Manager (`Glyx/@host/@sync/…`); Leave removes them.

Uninstalling Glyx leaves `%APPDATA%\Glyx\` in place; delete it to remove everything. Settings › Widget data can also clean up each part.
