# Glyx — Architecture design

> Status: **1.0** · 2026-11-12. The original design was written 2026-10-28; the sections have been updated to match the code up to version 1.0. What was done and when: CHANGELOG.md; code conventions: code-structure.md.
> Glyx is a very light desktop dashboard, built on Tauri v2. Two editions build from the same codebase: **Minimal** (configured on the web, built-in widgets only) and **Advanced** (more can be installed from the gallery and third parties). Each widget is a **package** running in a sandbox. *Plugin* from now on means only one specific kind: a new capability for Glyx, with no UI of its own; see [extension-kinds.md](extension-kinds.en.md) for the kinds Widget, Mini App, Pet, Assistant, Plugin, Template, Theme.

---

## 1. Goals

| # | Goal | Measure |
|---|---|---|
| G1 | Very light | Exe file < 10 MB; RAM (the "Memory" column of Task Manager, WebView2 included) < 130 MB; CPU when idle < 0.2%. Real measurements in section 14.1 |
| G2 | Fast start | Dashboard shown (cached data) < 1 s |
| G3 | Extensible with plugins | Install/remove/update plugins while running, without rebuilding the app |
| G4 | Safe by default | Plugins are sandboxed; they can only use the permissions they declared and the user agreed to |
| G5 | Configuration in a file | One `glyx.yml` file; edit it and the app reloads by itself |
| G6 | Started in 1 minute | Pick a template and feeds on the web, click *Open in Glyx*, and the dashboard is there |

### Non-goals

- No server: Glyx is a single-user desktop app. The web configurator is only a static page and stores nothing.
- No cloud sync and no user accounts.
- No dynamically loaded native plugins (dll). See section 15.
- The first version only targets **Windows 10/11**. The code stays cross-platform but is not tested on macOS/Linux.

### Two editions

> The released edition is **Advanced**. Minimal still builds (`--no-default-features --features edition-minimal`, CI checks that it compiles), but the only difference is that it does not install packages from outside; the web configurator below is not done.

Both build from the same codebase, told apart by a Cargo feature (`edition-minimal` / `edition-advanced`). Configuration, SDK and built-in plugins are identical, so upgrading from Minimal to Advanced is just replacing the exe file.

| | **Glyx Minimal** | **Glyx Advanced** |
|---|---|---|
| Widgets | Built-in (`glyx.*`) | Built-in + third-party plugins |
| Editing configuration | Web configurator (section 9) or editing the file | Configurator embedded in the app (works offline) or editing the file |
| Plugin Store, signatures, permission dialog | No | Yes |
| Import config by deep link / file | Yes | Yes |
| Secrets (token, API key) | Entered in the app when a widget needs them | As Minimal |
| Target size | ~3–4 MB | ~5–8 MB |

The Minimal edition still runs plugins in a sandboxed iframe and still goes through the permission gate; it only has no path to install new plugins. Built-in plugins are granted the permissions declared in their manifest up front, except sensitive things such as the exact Claude quota: the user still has to turn those on (section 11.2b).

---

## 2. Architecture overview

```
┌──────────────────────────────── Glyx.exe (Tauri v2) ────────────────────────────────┐
│                                                                                     │
│  Rust host (trusted)                                                                │
│  ┌──────────────┐ ┌────────────────┐ ┌───────────────┐ ┌─────────────────────────┐  │
│  │ Config       │ │ Plugin Manager │ │ Permission    │ │ Services                │  │
│  │ glyx.yml     │ │ discover/      │ │ Gate          │ │ net proxy + cache       │  │
│  │ + watcher    │ │ install/verify │ │ (authoritative│ │ storage (KV/plugin)     │  │
│  └──────┬───────┘ └───────┬────────┘ │  check)       │ │ scheduler               │  │
│         │                 │          └───────┬───────┘ │ system info, openUrl    │  │
│         │                 │                  │         └────────────┬────────────┘  │
│  ┌──────┴─────────────────┴──────────────────┴──────────────────────┴───────────┐   │
│  │ IPC commands (main window only)      Custom protocol  plugin://<id>/<path>   │   │
│  └──────────────────────────────┬───────────────────────────────────┬───────────┘   │
│                                 │ invoke()                          │ serve files   │
│  WebView2 ──────────────────────┼───────────────────────────────────┼────────────── │
│  ┌──────────────────────────────┴──────────────┐                    │               │
│  │ Shell (trusted, vanilla TS)                 │                    │               │
│  │ layout · theme · settings · plugin store    │                    │               │
│  │ Bridge: postMessage ⇄ invoke                │                    │               │
│  │  ┌───────────────┐ ┌───────────────┐  ┌─────┴─────────┐         │               │
│  │  │ iframe sandbox│ │ iframe sandbox│  │ iframe sandbox│ ◄───────┘               │
│  │  │ glyx.rss #1   │ │ glyx.weather  │  │ 3rd-party     │  (untrusted)            │
│  │  └───────────────┘ └───────────────┘  └───────────────┘                         │
│  └─────────────────────────────────────────────┘                                    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

**Core principles**

1. **Rust is the authority on permissions.** The shell only forwards calls. Permission checks run in Rust, based on the plugin id the host itself assigned to the iframe, never trusting an id the plugin claims.
2. **Plugins never touch Tauri IPC.** The iframe runs with an opaque origin (`sandbox="allow-scripts allow-forms"`, no `allow-same-origin`; `allow-forms` is only there so the `submit` event reaches the page, while CSP `form-action 'none'` blocks every form submission to anywhere), so there is no `window.__TAURI__` and it cannot read the storage of the shell or of other plugins.
3. **The built-in widgets are plugins too** (namespace `glyx.*`). The basic build is just the host plus a few bundled plugins, so the plugin API is really used from day one.

### 2.1 The primitive operations

A plugin is sealed in its iframe: no network, no file access, no Tauri calls. All real work is done for it by the Rust host, after passing the permission gate. So the whole of Glyx comes down to a small set of primitive operations. Each widget is only a way of combining them, so adding a new widget does not touch the host.

| Operation | What it does | Implementation | Permission |
|---|---|---|---|
| **Fetch** | HTTP calls on the plugin's behalf: checks the domain allowlist, blocks internal IPs, timeout, TTL cache, merges duplicate requests | `svc::net`, `host.fetch()` | `net`, `net.lan` |
| **Scan** | Reads local data the plugin may not touch: Claude Code/Codex logs, the process list; reads incrementally by offset, then aggregates | `svc::ai_usage`, `host.aiUsage()` or the source `from: "aiUsage"` (docs/widget-data.md §4.3.4) | `ai.usage` |
| **Probe** | Machine figures: CPU, RAM, disk, uptime, network (speed, totals, adapter), battery | `svc::system`, `host.system()` or the source `from: "system"` | `system` |
| **Count** | Counts keystrokes and words in every app (Raw Input), grouped by 15 minutes for 90 days, then by hour and kept for good (so the widget can show 1Y, All). No key is stored | `svc::keys`, `host.keys()` or the source `from: "keys"` | `keys` |
| **Store** | A KV store per plugin; secrets live in Credential Manager | `svc::storage`, `host.storage` | `storage` |
| **Tick** | The single source of refresh rhythm, with jitter, stopped when hidden | `svc::scheduler`, `host.onRefresh()` | always |
| **Render** | Builds the layout from the configuration, one iframe per widget, passes the theme down | Shell, `plugin://` | always |
| **Gate** | Every call goes through here: `(plugin_id, capability, arg) → allow/deny` | `perm` | — |
| **Watch / Import** | Watches `glyx.yml` for hot reload; takes configuration through a deep link or a file, always shows a diff and makes a backup | `config`, `import` | — |

Side outputs: **Notify** (Windows notifications, the `notify` permission) and **OpenUrl** (http/https only).

**The common life cycle of every widget**

```
Tick ──► plugin.onRefresh()
           ├─ host.fetch / aiUsage / system / storage
           │    (postMessage → Shell → invoke → Gate → Service)
           └─ draws the DOM in the iframe ──► setStatus / notify / openUrl
```

**The built-in widgets are combinations**

| Widget | Combination |
|---|---|
| `glyx.rss`, `glyx.hackernews`, `glyx.weather`, `glyx.markets` | Tick → Fetch → parse → Render |
| `glyx.releases` | Tick → Fetch → Store (releases seen) → Render |
| `glyx.monitor` | Tick → Fetch to internal addresses (`net.lan`) → Store (history) → Render status |
| `glyx.system` | Tick → Probe → Render |
| `glyx.keys` | Tick → Count → grouped by local hour/day → Render |
| `glyx.claude-usage`, `glyx.chatgpt-usage` | Tick → Scan → aggregate → Render, plus Notify when the quota crosses a threshold |
| `glyx.clock`, `glyx.calendar`, `glyx.bookmarks` | Render |
| `glyx.todo` | Store → Render |

In short, Glyx is a permission-checked proxy (Fetch, Scan, Probe, Store), a rhythm counter (Tick) and a sandboxed display frame (Render), glued together by one YAML file. Splitting it this way is what lets G3 (installing plugins without rebuilding) and G4 (safe by default) be met at the same time. When a new capability is needed (for example WASM or a sidecar in phase 3), the way to do it is to add a primitive operation with a matching permission, not to open a path for plugins to reach the system themselves.

---

## 3. Components

### 3.1 Rust host (`src-tauri/`)

The table below lists the main blocks; the full list of files is in [code-structure.md](code-structure.en.md).

| Module | Responsibility | Main crates |
|---|---|---|
| `main.rs`, `window` | Start-up, registering IPC commands; window, tray, display modes, global shortcuts, single instance, autostart | `tauri`, `tauri-plugin-single-instance`, `tauri-plugin-autostart`, `tauri-plugin-global-shortcut` |
| `config` | Reads/validates `glyx.yml`, watches the file and sends the `glyx:config` event | `serde`, `yaml_serde`, `notify` |
| `plugins` | Scans built-in + user plugins, parses and validates manifests, checks `apiVersion` (`API_VERSION`) | `serde_json` |
| `import` (`import/mod.rs`, `import/diff.rs`) | Installs packages from zip/URL: download, checks sha256 and the signed catalog (`catalog.rs`), guards against zip-slip, unpacks; plus the other imports (see the last row) | `zip`, `sha2`, `minisign-verify` |
| `installer` | What the installer/uninstaller (`hooks.nsh`) asks Glyx to do: `glyx --uninstall`, `--installed` | — |
| `protocol` | Handler for `plugin://` (`http://plugin.localhost/<folder>/<path>`): serves static files and the SDK (`/_sdk/`), sets CSP + MIME, blocks path traversal | `tauri` (`register_asynchronous_uri_scheme_protocol`) |
| `perm` | Gate: `(plugin_id, capability, arg) → allow/deny`, against the installed manifest | — |
| `bridge` | The `plugin_call` command: passes each method to a service, `openUrl` included (`open_url`, http/https only) | `tauri-plugin-opener` |
| `svc::net` | HTTP proxy: checks the domain allowlist, blocks internal IPs, timeout, size limit, TTL cache | `reqwest` (rustls), `tokio` |
| `svc::storage` | A KV store per plugin, folder `data\<plugin>\` (`disk.rs`), batched writes, quota | `serde_json` |
| `scheduler` | Sends refresh ticks on each widget's interval; when hidden only widgets on the tray/pill still tick | `tokio` |
| `svc::system` | CPU/RAM/disk/uptime | `sysinfo` |
| `svc::keys` | Counts keys through Raw Input (`RIDEV_INPUTSINK`, a message-only window), saves `state/keys.json` every minute. A word = letters/digits followed by Space, Enter, Tab, `, . ; /`, an arrow key or Esc; Backspace takes one letter off; keys pressed while holding Ctrl/Alt/Win are shortcuts. Keys sent by software (UniKey, SendInput) have no device and are ignored. While typing (the last key less than 10 s ago), the scheduler refreshes widgets with the `keys` permission every second; the first key after a pause wakes the scheduler at once. The speed (`lastMinute`) is the count of the last 60 seconds | `windows` |
| `svc::ai_usage` | Aggregates the quota, tokens and session count of Claude Code and Codex from local logs and the process list (section 11) | `sysinfo`, `zstd`, `notify` |
| `import` | Takes the `glyx://import` deep link or a dropped file, diffs against the current configuration, makes a backup before writing | `tauri-plugin-deep-link`, `flate2` |

### 3.2 Shell (`src/`, plain ES modules, no build)

- No UI framework, no bundler: WebView2 loads the modules in `src/` directly. The original "< 50 KB" goal no longer holds (version 1.0 is about 700 KB of uncompressed JS); the parts used only when opened (Settings, Edit layout, Gallery, Widget lab, palette, launcher, import) load with `import()` so the first draw only needs the dashboard.
- **Layout engine:** builds pages, columns and widgets from the configuration Rust sends up; each widget instance is an `<iframe>`.
- **Bridge:** takes `message` from an iframe, looks up `event.source` to get the `instanceId` (a map the shell keeps itself), then calls `invoke("plugin_call", { instanceId, method, args })` and returns the result through `postMessage`.
- **Theme:** passes CSS variables (colours, fonts, radius) down to the iframes through the `theme` event.
- **System screens:** the import dialog (both editions). The Advanced edition also has Settings (which is the embedded web configurator), the Plugin Store and the permission confirm dialog. The Minimal edition replaces these screens with an *Edit config* button that opens the web configurator with the current configuration.

### 3.3 Plugin SDK (`sdk/`)

- Made of `glyx-sdk.js` (one script, about 2900 lines: bridge, `host.widget`, size measuring, menus, pet) and `glyx-sdk.css` (basic styles by theme); `glyx-sdk.mjs` only re-exports for module pages.
- The host serves these two files at `/_sdk/` on the plugin's origin (`protocol.rs`). A plugin only needs `<script src="/_sdk/glyx-sdk.js"></script>` and `<link rel="stylesheet" href="/_sdk/glyx-sdk.css">`; it does not have to bundle the SDK itself.
- There is a type definition file `glyx-sdk.d.ts` for plugin authors. It is the API contract; the compatibility rules are in [widget-architecture.md §14](widget-architecture.en.md).

---

## 4. The package model

> This section was written when every package was a widget. In the code, a package is still called a `plugin` (`plugins.rs`, `manifest.json`, `plugins/`); to the user, a package is what it brings: a widget, and later a mini app, a pet, an assistant, a plugin ([extension-kinds.md](extension-kinds.en.md)).

### 4.1 Package structure

```
hackernews-1.2.0.glyx        (really a zip file)
├── manifest.json
├── index.html               (entry)
├── main.js
├── style.css
├── icon.svg
└── README.md
```

A declared widget (`"kind": "data"`) only needs `manifest.json`: the host serves its page (docs/widget-architecture.md §13.20).

Size limits: a downloaded package is at most 12 MB, at most 16 MB after unpacking (raised from 4/8 MB for pets with sprites, [extension-kinds.md](extension-kinds.en.md) §4) (counted in real unpacked bytes, not the sizes declared in the zip), and at most 300 files.

### 4.2 Manifest

```json
{
  "id": "community.hackernews",
  "name": "Hacker News",
  "version": "1.2.0",
  "apiVersion": 1,
  "description": "Top stories from Hacker News",
  "author": "someone",
  "license": "MIT",
  "entry": "index.html",
  "icon": "icon.svg",
  "permissions": {
    "net": ["hacker-news.firebaseio.com"],
    "storage": true
  },
  "refresh": { "default": "10m", "min": "1m" },
  "size": { "minHeight": 120, "defaultHeight": 320 },
  "config": {
    "limit":     { "type": "number",  "default": 15, "min": 1, "max": 50, "label": "Số bài" },
    "showScore": { "type": "boolean", "default": true }
  }
}
```

**Rules**

- `id` is reverse-DNS, made only of `[a-z0-9.-]`. The prefix `glyx.` is reserved for official plugins.
- `name` and `description` are a string or one per language (`{ "en": "Notes", "vi": "Ghi chú" }`): Glyx shows the one in the language of Windows, else English, and searches them all ([widget-architecture.md](widget-architecture.en.md) §13.25).
- `summary` (optional, the same kind of text): one short line, at most 90 characters in each language, where a card has room for one (Add widget, the Gallery, Mini apps, Services & commands); `description` is the whole of it, in the widget's About and on hover over a card. Without it a card shows `description` cut to 3 lines; a longer one is said to the author.
- `screenshots` (optional): `[{ "src": "shots/month.webp", "caption"?: text }]`, at most 8 pictures in the package (webp, png, jpg), for the plugin's detail page ([plugin-detail.md](plugin-detail.en.md)).
- `apiVersion` must be in the set the host supports; otherwise the plugin is marked *incompatible* and is not loaded. The host now speaks API 3: version 3 adds `contributes`, what a package brings besides widgets (mini apps, pets, assistants, plugins); see [extension-kinds.md](extension-kinds.en.md) §2.2 and §8.
- Data types in `config`: `string | number | boolean | enum | string[] | url | secret`. This schema serves two purposes: validating `glyx.yml` and generating the form in Settings.
- Values of type `secret` are never written to the YAML. The host keeps them in **Windows Credential Manager** and the YAML holds nothing; or the YAML says `${env:NAME}` to take it from an environment variable. Details in [settings.md §6](settings.en.md).

### 4.3 Permissions

| Permission | Meaning | Default |
|---|---|---|
| `net: [domains]` | `host.fetch` to the domains in the list; `*.example.com` matches subdomains | None |
| `net.lan: true` | Allows calls to private/loopback addresses (192.168.x, 10.x, localhost), used to monitor internal servers | **Red warning** |
| `images: [domains]` | Shows images from these domains, in addition to the domains in `net` (an image is a request too, section 12); `"*"` is every https site, for example thumbnails of feeds the user added | Only the fixed domains in `net` |
| `storage: true` | Its own KV store, 16 MB quota (one file per key, one state value at most 1 MB) | None |
| `system: true` | CPU/RAM/disk/uptime, network speed and adapter addresses, battery | None |
| `media: true` | Sees what is playing in any app through Windows media controls (app, track name, artist, cover, position) and plays, pauses, skips tracks (`svc::media`, `host.media()`) | None |
| `video: ["youtube"]` | The shell draws the provider's player (currently only `"youtube"`) over the widget's card (`host.video`). The player is a frame of the shell; the widget's page never calls the provider itself (`perm.rs` `check_video`) | None |
| `clipboard: true` | Writes text to the clipboard with `host.clipboard.write` (`svc::clipboard`). Copy in an item's menu does not need this permission | None |
| `keys: true` | Keystroke counts and words typed in every app, per 15 minutes. Never knows which keys; the host only listens to the keyboard while the dashboard has a widget with this permission | None |
| `notify: true` | Sends Windows notifications. The title always starts with the widget name so a plugin cannot pose as another app; at most 5 per minute per widget, title 80 characters, body 240 characters | None |
| `label: true` | Shows the widget on the tray icon, the progress bar on the taskbar button and a floating pill (section 13.1). Only takes effect for widgets named in `label.tray` / `label.pills` | None |
| `ai.usage: ["claude", "codex"]` | Gets aggregated figures from `svc::ai_usage` (tokens, quota %, session count, project names). The plugin does not read files directly | None |
| `cursor: true` | A pet listens to the pointer position on the dashboard while it is shown, and the host asks it which points are its own ([extension-kinds.md](extension-kinds.en.md) §4) | None |
| `share: true` | The assistant reads the summaries of the widgets the user allows in Settings › Assistant, and also the content of what the user marks in mini apps that declare `share.text` (Notes: notes marked *Assistant can read*, at most 10, 24000 characters) ([extension-kinds.md](extension-kinds.en.md) §4.5) | None; each widget, app and note is off by default |
| `commands: ["<plugin>/<command>"]` | Runs commands with `input` of other packages through `host.commands.run`, at most 16 (`perm.rs` `check_command`, once per 300 ms per widget); when not from a user action it asks first. The calling package only learns whether the command could run ([extension-kinds.md](extension-kinds.en.md) §5) | None |
| *(always)* | `config`, `theme`, `openUrl` (http/https only; at most 3 in a row per package, then 1 every 2 s; without a user action, or from a frame nobody sees, it asks first), `resize`, `log` | — |

When a plugin is installed, or when an update **adds** new permissions, the host shows a dialog for the user to agree: on install, `import/mod.rs` compares the new package's permissions with the installed package's and puts the added ones (`added`) in the dialog. There is no separate file of agreed permissions: agreeing is installing the package, and at every call Rust (`perm.rs`) checks against the installed package's manifest.

**Asking for more** (every plugin, `host.permissions`, `bridge/permissions.rs`). A plugin gets more than it had in two ways only:

- **A permission its manifest does not declare**: never at run time (`permissions.request` answers `UNDECLARED`). Only a new version that declares it gets it, and that version goes through the install dialog, which names what it adds (`added`). So if version 1 does not ask for permission A, it never has A; if version 2 adds A, the user sees A in the update's dialog and it installs only if they agree (tests `an_update_that_asks_for_more_says_so`, `a_permission_comes_with_the_version_that_declares_it`).
- **A permission it declares that the user turned off** in Settings › Permissions (`perm.rs` `REVOCABLE`: `lan` scope by scope, `commands` command by command, `net.lan`, `clipboard`, `media`, `keys`): the plugin may ask for it back with `host.permissions.request(perm, scope?)`, only from a click in a page the user sees (`frame-calls.js`, else `NO_GESTURE`). Glyx asks in its own dialog (*Allow* / *Don't allow*); yes turns it on as Settings would, written to the access log. After a no, the same ask is answered no at once, without a dialog, for 10 minutes. One it has is `{ granted: true }` with no question. `host.permissions.list()` says which are on.

An update never turns back on a permission the user turned off: only the user does, in Settings or when the plugin asks.

### 4.4 SDK API (apiVersion 1)

The exact Claude quota is no longer a separate permission (`ai.usage.exact` in the draft): it comes from the Claude Code sign-in or the statusline (section 11.2b), and only built-in widgets can call the commands that turn it on.

This is the surface of apiVersion 1. The full current surface (apiVersion 3; version 2 added `actions`, panel, `glance`, `cache`, `onTick`, `items`, ..., version 3 added `contributes`) is in `sdk/glyx-sdk.d.ts`, the single source of the API; docs/widget-data.md §4 explains each part.

```ts
interface GlyxHost {
  // Data
  config<T = Record<string, unknown>>(): Promise<T>;
  fetch(url: string, init?: { method?: "GET" | "POST"; headers?: Record<string,string>;
        body?: string; cacheTtl?: string }): Promise<{ status: number; headers: Record<string,string>; text: string }>;
  fetchJson<T>(url: string, init?: ...): Promise<T>;
  storage: { get<T>(k: string): Promise<T | null>; set(k: string, v: unknown): Promise<void>; delete(k: string): Promise<void> };
  system(): Promise<{ cpu: number; memUsed: number; memTotal: number; disks: {...}[]; uptime: number }>;
  aiUsage(): Promise<AiUsageSnapshot>;   // needs the ai.usage permission, see section 11.4

  // Lifecycle
  onRefresh(cb: (reason: "init" | "interval" | "manual" | "config") => void | Promise<void>): void;
  // Refresh now. Like the shell's refresh (the card's button, *Refresh all* in the ⋯ menu, F5/Ctrl+R): in this round
  // fetch and aiUsage send `fresh: true` and the host skips the cache (fetch only reuses results < 5 s old,
  // aiUsage calls the quota API again, at most every 15 s). `{ fresh: false }` only redraws from the cache.
  refresh(opts?: { fresh?: boolean }): void;
  onTheme(cb: (vars: Record<string,string>) => void): void;   // the SDK applies the CSS vars itself, cb is optional

  // UI
  openUrl(url: string): Promise<void>;
  resize(height?: number): void;          // with no argument the SDK measures by itself with ResizeObserver
  setStatus(s: "ok" | "loading" | "error", message?: string): void;  // the shell draws a badge on the widget header
  label: {                                // needs the label permission and a name in label.tray/pills, see section 13.1
    set(l: { channel?: string; icon?: string; text?: string; sub?: string; tooltip?: string;
             progress?: number; level?: "ok" | "warn" | "error";
             rows?: { name: string; value: string; progress?: number; level?: string; note?: string;
                      spark?: number[] }[] }): Promise<void>;
    clear(channel?: string): Promise<void>;
    emoji(ch: string, size?: number): string;            // PNG icon from a colour emoji
    svg(markup: string, size?: number): Promise<string>;  // PNG icon from SVG
  };
  notify(title: string, body?: string): Promise<void>;
  log(level: "debug"|"info"|"warn"|"error", ...args: unknown[]): void;
}
declare const host: GlyxHost;
```

**Bridge protocol** (postMessage, versioned):

```
iframe → shell : { glyx: 1, id: <reqId>, method: "fetch", args: [...] }
shell  → iframe: { glyx: 1, id: <reqId>, ok: true, result: ... } | { ..., ok: false, error: { code, message } }
shell  → iframe: { glyx: 1, event: "refresh" | "theme" | "config", data: ... }
shell  → iframe: { glyx: 1, event: "measure", data: { seq, widths: [px, ...] } }
iframe → shell : { glyx: 1, type: "measured", seq, profile: [{ width, height, compact, lists: [{ items, height }], parts: [{ part, keep, height }] }] }
```

`measure` (for Smart layout, docs/ui/free-grid-layout.md §3.1): the SDK temporarily sets the page to each width with the matching size class, measures the height of all the content (`height`, a tall size class) and of the short card layout (`compact`, the `short` class: the parts the CSS hides when short), the `data-fit` lists (item count, the height of one item) and the droppable parts (`data-part` / `data-keep`), then puts the page back as it was without telling the plugin. The shell (`main.js measureWidget`) turns px into rows.

Standard error codes (`ErrorCode` in `sdk/glyx-sdk.d.ts`): `PERMISSION_DENIED`, `NET_BLOCKED`, `NET_ERROR`, `TIMEOUT`, `TOO_LARGE`, `QUOTA_EXCEEDED`, `RATE_LIMITED`, `BAD_ARGS`, `HTTP_ERROR`, `CONFLICT`, `INTERNAL`, plus the codes of calls the user answers (`CANCELLED`, `BUSY`, `NO_GESTURE`, `NOT_SAVED`), of commands and packages (`NOT_FOUND`, `UNSUPPORTED`, `NOT_INSTALLED`, `FRAME_CLOSED`, `NO_CARD`, `BLOCKED`, `NOT_RUN`, `FAILED`) and of state (`READ_ONLY`, `PARTIAL`…). The full list is in the `.d.ts`; it is open, and widgets must cope with unknown codes (widget-architecture.md §14).

---

## 5. The `glyx.yml` configuration

```yaml
theme:
  preset: dark            # dark | light | system
  accent: "#7aa2f7"

window:
  mode: widget            # normal | top | widget | tray
  position: { x: 40, y: 40 }
  size: { width: 1200, height: 800 }
  opacity: 1.0

label:                    # see section 13.1
  tray: glyx.weather
  pills: [glyx.system#cpu, glyx.claude-usage]

pages:
  - name: Home
    columns:
      - size: small
        widgets:
          - plugin: glyx.weather
            config: { location: "Hanoi" }
          - plugin: glyx.system
      - size: full
        widgets:
          - plugin: glyx.rss
            title: Tech news
            refresh: 15m
            config:
              feeds:
                - https://hnrss.org/frontpage
                - https://www.theverge.com/rss/index.xml
          - plugin: community.hackernews
            config: { limit: 20 }
```

- **Grid:** the example above uses the `columns` form of the draft. From 1.0 each page is a 24-cell grid (`x`, `y`, `cols`, `rows` per widget, [grid.md](grid.en.md), `src-tauri/sample.glyx.yml`); the host still reads the old form and converts it at start-up.
- **Location:** `%APPDATA%\Glyx\glyx.yml`. On the first run, the host creates a sample file.
- **Format:** the app reads both `glyx.yml` and `glyx.json` (the same schema, published as a JSON Schema). The web configurator exports JSON. On import, the app writes it back as YAML and keeps the old copy in `glyx.yml.bak`.
- **Reload:** the host watches the file with a 300 ms debounce, then validates. If the file is valid it sends a diff to the shell, and the shell rebuilds only the widgets that changed. On an error it keeps the old configuration and shows an error banner with the line number.
- **The Settings UI** edits this file directly (YAML round-trip). Comments can be lost when the app writes the file back; this is a known limit, see open question Q3.
- **The detailed design** of the configuration and Settings (storage layers, widget schema, secrets, the Settings screens, the write flow): [settings.md](settings.en.md). Following it, `window.position` / `window.size` in the example above moved to `state/window.json` (section 6).

---

## 6. Where data lives

```
<install dir>\resources\plugins\glyx.*\     built-in plugins (read-only, updated with the app)
%APPDATA%\Glyx\                           (can be changed in Settings › Data; state\location.json)
├── glyx.yml, glyx.yml.bak, backup\        config and its copies (backups.rs)
├── plugins\<id>\                         packages the user installed (can override a built-in with the same id)
├── state\                                prefs.json, keys.json, overlay, alarm, window position
├── data\<plugin>\                        each plugin's storage, one folder (widget-data.md §5.3.7)
├── packs\                                downloaded packs (packs.md)
├── claude-status\                        quota from Claude Code's statusline, cleaned after 8 days
└── jump-icons\                           icons of the taskbar jump list
%LOCALAPPDATA%\app.glyx.desktop\          logs\glyx.log (at most 1 MB), WebView2 data
```

---

## 7. Main flows

### 7.1 Start-up

1. Check single instance; if an instance is already running, focus the old window and exit.
2. Read `glyx.yml`, scan plugins, check manifests and `apiVersion`.
3. Create the window by `window.mode`; the shell gets `{ layout, plugins, theme }`.
4. The shell creates iframes `src="plugin://<id>/<entry>?i=<instanceId>"`.
5. The plugin shakes hands through the SDK (`ready`), then the host sends `theme`, `config` and `refresh("init")`.
6. The first request returns the old cache at once (stale-while-revalidate) to meet goal G2.

### 7.2 Installing a plugin

```
Store/zip ──► download to temp ──► sha256 matches the registry? ──► valid signature?
          ──► unpack into temp (block ../, symlinks, size limit) ──► validate manifest
          ──► permission dialog ──(agreed)──► atomic rename into plugins\<id>\
          ──► save grants ──► send the plugins-changed event (no restart needed)
```

- Implemented for the gallery (`catalog.rs`): packages are not signed one by one; the `catalog.json` of glyx.org is signed (`catalog.json.sig`, `tauri signer sign` with the release key, checked against `plugins.updater.pubkey` through `minisign-verify`); each source in the catalog records the `sha256` of its zip. A package matching the sha256, id and version of the signed catalog is "From the Glyx gallery"; a package downloaded from the gallery's own address with a different sha256 is refused; the rest (private packages, a catalog that cannot be read or a signature that does not match) can be installed, with an "unverified" warning and the reason. A catalog the user adds with a public key is checked the same way; a catalog without a key vouches for no package ([catalogs.md](catalogs.en.md) §6).
- A zip **without a signature**, installed from a local file: allowed, but an "unverified" warning is shown.
- Removing a plugin: deletes the folder and the grants. The data `data\<id>.json` is kept unless the user ticks "delete data".

### 7.3 Refresh and saving resources

- **The Rust scheduler is the single source of rhythm.** Plugins should not use their own `setInterval`; the SDK warns once in the log when a page uses it.
- The main window is deliberately always "visible" to WebView2 (hidden frames must keep running), so the shell reports it itself: when the window is hidden, every card, panel, screen and pet gets `visible: false`; `host.visible` / `host.onVisibility(cb)` tell the page, `onTick` stops (except hidden frames running for the tray, pills), and the 1 s rhythm of `host.widget` becomes 1 minute.
- When the window is minimised, hidden to the tray, or the screen is locked: ticks stop. When shown again: the overdue widgets are refreshed.
- Exception: widgets named in `label.tray` / `label.pills` (section 13.1) still tick while the window is hidden, so the tray icon and pills do not freeze. Their iframes keep running in WebView2 in low-memory mode.
- ±10% jitter is added so that many widgets do not hit the network at the same moment.
- The net cache is shared by key (URL + headers). Two widgets on the same feed cost only one request.

---

## 8. Registry and distribution

> The original design below (a multi-version `index.json`, per-package signatures, self-updating packages) is not done. What is done is the gallery: the `catalog.json` of glyx.org is signed once, and each package records its `sha256` (section 7.2, [catalogs.md](catalogs.en.md)); packages do not update themselves, the user clicks *Update* in the Gallery.

**`index.json`** (hosted on GitHub Pages or a custom URL):

```json
{
  "schema": 1,
  "generated": "2026-10-28T00:00:00Z",
  "plugins": [
    {
      "id": "community.hackernews",
      "name": "Hacker News",
      "description": "Top stories from Hacker News",
      "latest": "1.2.0",
      "versions": [
        { "version": "1.2.0", "apiVersion": 1,
          "url": "https://.../community.hackernews-1.2.0.glyx",
          "sha256": "…", "signature": "…minisign…", "permissions": { "net": ["hacker-news.firebaseio.com"] } }
      ]
    }
  ]
}
```

- `index.json` has its own signature (`index.json.minisig`). The public key of the official registry is built into the binary.
- The user can add other registries, for example a company's internal registry, with its public key. Two different registries may not use the same `id`.
- Updates: the host checks once a day or when the user clicks. A plugin updates itself if it **adds no new permission**; if it adds one, the user must be asked.
- The app itself updates through `tauri-plugin-updater` (in phase 3).

---

## 9. Web configurator

A static page (GitHub Pages, for example `glyx.app/configure`), no backend, no accounts. All processing runs in the browser.

### 9.1 Flow

1. **Template:** pick a ready-made template (Dev, Vietnamese news, Server ops, AI dev...) or start from an empty page.
2. **Layout:** pages, columns, drag and drop widgets.
3. **Widgets:** configuration forms generated from the `config` schema in the manifest of each built-in plugin.
4. **Feeds:** pick from the catalog, enter a URL, connect a self-hosted aggregator or import OPML (section 10).
5. **Export**, one of three ways:
   - **Open in Glyx:** the deep link `glyx://import?c=<base64url(deflate(json))>`. A configuration larger than ~32 KB switches to a file download.
   - **Download `glyx.json`:** drop it on the Glyx window, or pick *Import config…* in the tray menu.
   - **Copy share link:** the configuration is in the fragment `#c=...` so it is never sent to a server. The recipient opens the link and sees exactly that dashboard, and can keep editing it.

The other direction: the *Edit config* button in the app opens the configurator with the current configuration in the fragment (every reference to secrets removed).

### 9.2 Live preview

The configurator runs **the built-in plugins' own code** in iframes, with a fake host (`mock-host.js`) returning sample data instead of calling the network. So the preview on the web looks exactly like the app without rewriting the UI. Feeds in the catalog use sample snapshots made by CI (section 10.1). Feeds entered by hand use fake data, because the browser is blocked by CORS.

### 9.3 Principles

- The web has no input box for secrets. A field of type `secret` only shows the note "enter it in the app".
- No analytics, no cookies.
- The Advanced edition embeds this very build in the app (running offline, writing straight to the configuration), so there is only **one** editor to maintain.
- Every import goes through the diff dialog in the app (section 12).

---

### 9.4 Import in the app (implemented, `src-tauri/src/import/mod.rs`)

- **Three kinds:**
  - **Template:** one or more pages, written like a `glyx.yml`. Using a template **adds** its pages next to yours; it never replaces the whole dashboard (that belongs to Settings › Backups and the configuration of a bundle). Link `glyx://import?c=<base64url(deflate-raw(json))>` or `glyx://import?url=<https>`.
  - **Widget:** one configured widget. Link `glyx://add?w=...` or `glyx://add?url=...`.
  - **Source:** a `.zip` plugin package (Full edition only). Link `glyx://install?url=...`, optionally with `&sha256=<hex>`: the downloaded package must have exactly that SHA-256, otherwise it is refused and nothing is installed. The gallery adds `sha256` itself when the catalog has that field.
  - **Pack** [proposed]: a package with only data for one plugin (Vocab's language packs, illustrations), which the user chooses to download in the app. See [packs.md](packs.en.md).
  - **Bundle** (`"format": "glyx-bundle"`, exported from Settings › Data): only opened from Settings › Widget data › Import or a dropped file; behind a `glyx://` link it is refused (`BUNDLE_BY_LINK`). By default it only merges data; replacing `glyx.yml` with the bundle's configuration needs a separate tick, *Replace my dashboard with its glyx.yml*. The summary also lists the pet, the assistant, services, mini apps, tray, pills, window; an import never turns on `pet.share` or `assistant.share`, and the secrets of a pet, assistant or service whose configuration the bundle changes are removed.
- **Ways in:**
  - `glyx://` links. The scheme is registered each time the app starts (HKCU). If Glyx is running, the link is passed to that instance through single-instance.
  - Dropping a file on the window (HTML5 drop, sent through `import_file`).
  - Passing a file path when running `glyx.exe`.
- **Recognising the file:**
  - A `.zip` is a source.
  - A document with `plugin` and no `pages` is a widget.
  - The rest is a template. A template must have `pages` (as a list) and at least one page, otherwise it is refused. (A bundle's glyx.yml is still read as a configuration replacing the whole file: there `pages: []` is accepted, and the summary lists every page removed.)
  - A `glyx://import` link whose content is a widget is added as a widget. The other direction does not apply: a template behind an `add` link is never used as a template.
- **Downloading by `url`:**
  - HTTPS to public hosts only. Checked again after each redirect, at most 5.
  - Templates and widgets at most 512 KB; packages at most 12 MB.
- **Source packages:**
  - At most 300 files and 8 MB after unpacking.
  - Paths escaping the folder are refused.
  - `manifest.json` sits at the root or in exactly one subfolder.
  - A valid id, not in `glyx.*`, the right `apiVersion`, an entry file present, a valid schema.
  - Installed into `plugins/<id>`: written to a temporary folder, then renamed. The old version (if any) is replaced, and the dialog says clearly that it is an update.
- **Never applied by itself.** The shell shows a dialog of its own for each kind:
  - **Template** (`prepare_pages`): the list of pages to add and the widget count. A page with the same name as one of yours (case-insensitive) is added as "News 2". The template's widgets lose their `id` and get new ids when applied (`fresh_id`, avoiding ids in the trash too), so they start empty.
    - The template's **look** (`theme`, and `moments` when you have no moment yet, pointing to the new page names) is a separate tick box *Also use its look*, off by default, with its own diff. If you already have moments, the template's moments are dropped, with a warning.
    - Never used: the template's window mode, `label` (tray, pills), pet, assistant, services, apps.
  - **Widget:** pick a page. The widget is added to the column with the fewest widgets.
  - **Source:** lists the permissions in words, with an option to also add a widget at once. On an update, permissions the installed version does not have are marked **New**. A version older than the installed one shows as "Go back to …" with a warning (versions compared by semver, `cmp_version`).
- **Warnings:**
  - Source not installed.
  - The URL points into the local network.
- **Apply:**
  - Templates and widgets use `apply_to_file` (`Insert /pages/-`, and `Set /theme`, `/moments` when the look is chosen), so the auto-numbered ids of your widgets are kept. Only a bundle's glyx.yml (`use_template`) overwrites the file. `import_apply` also takes `look`.
  - Both make backups as when saving from Settings (`glyx.yml.bak` and the `backup/` folder).
- **If the shell is not ready yet** (for example a link that just started the app), the shell calls `import_pending` after the first load to get the dialog back.
- **Gallery:** the catalog on glyx.org (repo `glyxapp/website`).
  - `tools/build.py` packs `sources/<id>` into zips, checks the templates and widgets, then generates `catalog/catalog.json`.
  - The `/templates/` and `/widgets/` pages read that file.
  - `tools/capture-previews.mjs` takes preview screenshots (`catalog/previews/`) from a real Glyx dev build, run in isolation. While capturing, RSS story images and the AI session list are turned off so the published images contain no press photos or folders on the computer.
- **The gallery in the app** (`src/gallery.js`, the *Settings › Gallery* item and a link in the "Add widget" box):
  - Reads the catalog through `gallery_catalog`. Has Templates / Widgets tabs, a search box, tag filters and preview images that can be enlarged.
  - Gallery widgets are in *Add widget* (settings.md §7.4), next to installed widgets: each widget is a chip on its plugin's card. Clicking the chip makes `gallery_widget` read the `glyx://add` link, check it like an import, and the widget is added like a preset.
  - The button on each card opens the same `glyx://` link the website uses, so it goes through the same check and confirm flow.
  - The source button's label follows the install state (`gallery_installed`): Install / Update from x (only when the catalog version is newer) / Installed; a source installed from outside (not built-in) also has Uninstall (`plugin_uninstall`, also on the Add widget card), its widgets stay on the page and the data is kept until Widget data deletes it.
  - A widget chip sends the card's plugin along to `gallery_widget`; the setup of another plugin is refused.
  - There is an "Import a file…" button.
- **Running an isolated dev build** (debug build only):
  - `GLYX_CONFIG_DIR` uses a separate config folder and skips single-instance. Together with its own `WEBVIEW2_USER_DATA_FOLDER`.
  - `GLYX_CATALOG_FILE` reads a local catalog instead of glyx.org.
  - Catalogs other than glyx.org: the user adds them in Settings › Gallery › Catalogs (saved in `state/prefs.json`, not in glyx.yml); their items show together, marked "from <name>", with a *From* filter; only a catalog with a public key entered by the user vouches for packages. See [catalogs.md](catalogs.en.md).
- **Examples and tests in the real app:** `examples/imports/` has one example for each kind of import, and `test-app.mjs` runs them on an isolated dev build (see the README there).

## 10. Feed sources

The `glyx.rss` widget takes feeds from four sources, and can mix several sources in one widget.

### 10.1 The built-in catalog

- The file `catalog/feeds.json` in the registry repo. Anyone can send a PR to add a feed.
- Each entry has: `id`, `name`, `url`, `site`, `lang`, `category`, `icon`, `sample` (a snapshot of the 5 latest stories).
- CI runs weekly: fetches each feed, updates `sample`, and marks it `dead` after 3 failures in a row (that feed is hidden from the configurator).
- The app does not depend on the catalog at run time: the configuration only stores feed URLs; the catalog only serves the picking.

### 10.2 URLs entered by hand

Takes any RSS, Atom or JSON Feed, internal feeds included. A feed at a private address needs the `net.lan` permission, and the import dialog warns about it separately.

### 10.3 Self-hosted aggregators

| Kind | Connection | Benefit |
|---|---|---|
| Miniflux | REST API + API key | Syncs read state with the phone |
| FreshRSS | Google Reader API | As above |
| RSSHub | Just a feed URL | Makes feeds for sites without RSS |

The API key is entered in the app and kept in Credential Manager.

### 10.4 OPML

OPML import/export to move to and from Feedly, Inoreader, NetNewsWire... Available in both the web configurator and the app. The OPML file is parsed right in the browser, not uploaded anywhere.

---

## 11. AI usage (Claude Code, Codex)

Two built-in widgets, `glyx.claude-usage` and `glyx.chatgpt-usage` (split from the old `glyx.ai-usage`, because not everyone uses both), show quota and tokens. The session list has been removed. All data is taken **locally**. By default the widget makes no network calls and reads no credentials.

### 11.1 Data sources

| Information | Source | Accuracy |
|---|---|---|
| Claude tokens by session, day, model | `~/.claude/projects/**/*.jsonl`, the `usage` field (input, output, cache creation/read, thinking) | Exact |
| Equivalent cost | Tokens × the API price table (`pricing.json` packed with the app, updated with each release) | Estimate, labelled "API-equivalent" |
| Claude quota % (5 hours / week) | Default: estimated by 5-hour blocks from the local logs. Option: the exact endpoint (11.3) | Estimate, or exact if 11.3 is on |
| Codex quota % (5 hours / week) | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl.zst`: the `event_msg` records with `payload.type = "token_count"` hold `payload.rate_limits.primary` / `secondary` (`used_percent`, `window_minutes` 300 / 10080, `resets_at` as epoch) and `plan_type`. Cumulative tokens are in `payload.info.total_token_usage`; `input_tokens` includes `cached_input_tokens` and `cache_write_input_tokens`, so Glyx splits them out as for Claude | Exact (returned by the server). Verified on 2026-10-28 |
| Number of running sessions | The process list (11.2), combined with transcripts written in the last 2 minutes | Exact if filtered correctly |
| A session's project name | The `cwd` field in the transcript | Exact |

### 11.2 Counting sessions

Measured on a real computer (2026-10-28):

- 16 `claude.exe` belonging to the desktop app (`WindowsApps\Claude_*`).
- 16 `claude.exe` belonging to Claude Code (`%APPDATA%\Claude\claude-code\<version>\`).
- 2 `codex.exe`.

Counting by file name would give 32 "Claude sessions", entirely wrong. A look at the process tree shows that the desktop app starts one `claude-code\<version>\claude.exe` for each open session (idle sessions included). The two `codex.exe` are the backend of the ChatGPT app, not sessions. The counting rules:

1. **Open:** a root process whose path contains `\claude-code\` or `\.local\bin\claude.exe`. For Codex, a `codex.exe` outside `\OpenAI\Codex\`, that is, only the CLI counts.
2. **Active:** a transcript or rollout written in the last 2 minutes. The session list shows the sessions with activity in the last 30 minutes, with the project name taken from `cwd`.

### 11.2b Update v0.1.1 (2026-10-28)

After user feedback that the Claude figures were wrong, three changes:

- **The exact Claude quota comes through a statusline bridge.** Claude Code passes `rate_limits` (5h and 7d: `used_percentage`, `resets_at`) to the statusline command. `glyx.exe --claude-statusline` itself plays that command: it saves the figures to `%APPDATA%\Glyx\claude-status\` and exits at once, without opening a window. No need to touch credentials, and no need for Node.
- **Turned on with one click.** The widget has a "Show exact quota" button. Glyx shows a native dialog (a plugin cannot draw or click it on the user's behalf), backs up `settings.json`, keeps the old statusline to restore, and keeps the key order (`serde_json` with `preserve_order`). The "Turn off" button restores the old configuration. Details in `docs/ai-usage.md`.
- **Verified limit:** the Code tab of the desktop app does not run the statusline (setting on, a new session opened, messages sent, but no record; the desktop app's log holds no quota either). So the exact figures are only there for `claude` sessions run in a terminal.
- **Main source: the "Sign in with Claude" button.** Glyx opens `claude auth login --claudeai` (Anthropic's official sign-in, not posing as an OAuth client), then reads the access token in `.credentials.json` (only Rust reads it) to call `/api/oauth/usage` at most every 5 minutes. Glyx never refreshes it itself: when the token is about to expire, Glyx runs `claude auth status` so the CLI refreshes it. Verified to match Claude's usage panel: 5h 5% (reset 19:40), week 6% (reset Tuesday 23:00). The statusline bridge is now only a fallback for terminal sessions.
- **Estimated % removed.** Comparing with the highest block in 8 days gave 22% while the real value was 4%. When there is no real figure, no % is shown any more, only the token amount.
- **The plan name** (for example "Ultra", "Max"; the old tier `max_20x` now shows as Ultra, `max_5x` as Max) is taken from `oauthAccount.organizationRateLimitTier` in `~/.claude.json`.
- **Sessions counted by log activity, no longer by process.** The desktop app keeps a process for every session opened since it started, idle ones included. The new levels: *working* (written within 60 seconds), *recent* (within 30 minutes), *today*.
- **Today's tokens show cache reads separately.** On the test computer, 509M of a total 516M tokens were cache reads.

### 11.3 Exact Claude quota (opt-in)

> **Update:** tried on a real computer. The token in `.credentials.json` has `expiresAt = 0` and the API returns 401, because the desktop app does not use this file. The approach below does not work for users signed in through the desktop app, so it has been replaced by the statusline bridge (section 11.2b).

Claude Code's `/usage` command gets the quota % through an endpoint **without official documentation**, using the OAuth token in `~/.claude/.credentials.json`. Glyx only uses this endpoint when the user turns on `ai.usage.exact` in Settings:

- The token is only read in Rust, never reaches a plugin or the log. The plugin only gets the % figure.
- Called at most once every 5 minutes, and only while the window is shown.
- If the endpoint fails or changes format, Glyx falls back to estimate mode by itself and shows an "est." badge.

### 11.4 Implementing `svc::ai_usage`

- The first time, it scans all transcripts once (a real computer has about 1,300 files), then saves `(file, offset, mtime)` to `cache/ai_usage.idx`.
- After that it only watches files changed in the last 7 days with `notify`, reading on from the saved offset. `.zst` files are unpacked as a stream.
- Scans processes every 10 seconds while the window is shown, stops when hidden.
- Warns (notification and tray icon colour change) when the quota crosses the configured thresholds, by default 80% and 95%. Each threshold is reported only once per quota window.

The `AiUsageSnapshot` data type is in `sdk/glyx-sdk.d.ts`.

### 11.5 How the Claude quota is estimated (v0.1)

Claude Code's logs hold no quota information, so Glyx estimates it as follows:

- **Weighted tokens:** every kind of token is converted to input tokens by Anthropic's price ratios: `input + output×5 + cache_write×1.25 + cache_read×0.1`. So sessions that use a lot of cache are not inflated. Each response is counted only once, keyed by `message.id` + `requestId`.
- **The 5-hour window:** as ccusage does it, a block starts at the top of the hour of the first request after the previous block ended.
- **Percentage:**
  - If the widget has a `budget5h` / `budget7d` configuration, it is computed against that budget.
  - If not, the 5-hour window is compared with the user's highest block in 8 days, labelled "estimate vs your 8-day peak". The 7-day window only shows the weighted token count.
- **Codex:** if `resets_at` has passed it shows 0% with a "reset" label, because the log is only a snapshot at the time of writing.

**Measured on the test computer:** reading the 46 Claude transcripts changed in the last 8 days (689 files, 1.9 GB in all) together with the Codex logs.

- One incremental scan takes 58 ms.
- `glyx.exe` grows by about 5 MB.
- Scanned again at most every 10 seconds.

**Alerts:** a notification when crossing an `alertAt` threshold (default 80% and 95%), each threshold once per quota window; the thresholds already reported are kept in the widget's storage with the reset time.

**Not done:** the cost converted to USD (needs a price table per model).

---

## 12. Security model

| Threat | Measure |
|---|---|
| A plugin calls Tauri IPC / reads system files | The iframe has an opaque origin, Tauri capabilities are only granted to the `main` window with the shell's origin, the shell's CSP. The app's commands have ACL permissions (`build.rs`): the `main` window has all of them; a mini app screen window (`screen-*`) only has events and `plugin_call`, tied to its widget (`screen.rs`) |
| A plugin poses as another plugin | The shell identifies the plugin through `event.source`, never trusting an id sent by the plugin; Rust looks up `instanceId → pluginId` |
| A plugin sends data to a strange domain | All network goes through `host.fetch`. The iframe's CSP sets `connect-src 'none'`, blocking direct `fetch`/`XHR`/`WebSocket`; `img-src` only includes the fixed domains in `net` and `images` |
| SSRF into the internal network | The proxy resolves DNS, then blocks private/loopback/link-local IPs unless `net.lan` is granted; checked again after each redirect |
| Exfiltration through images | Each plugin's `img-src` only includes the fixed domains in `net` and `images` (`perm::image_sources`). A plugin that needs thumbnails from anywhere declares `images: ["*"]`, shown clearly in the install dialog ("Show images from any website"); for that plugin, the data it can read can still leave through images, but secrets cannot (the row below) |
| Exfiltration through WebRTC | CSP does not govern `RTCPeerConnection` (the page sets its own STUN/TURN servers). Every frame of every Glyx window runs `NO_WEBRTC` (`window.rs`) before the page's scripts, removing `RTCPeerConnection` and the `RTC*` objects; Glyx does not use WebRTC. The flag `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` also blocks UDP. Plugin pages send `x-dns-prefetch-control: off` |
| Exfiltration through a resource hint | CSP does not govern `<link rel="preconnect">` nor `<link rel="prerender">`. Measured 2026-12-22 on a debug build (WebView2 159), from the frame of a plugin that declared no host: `preconnect` makes the browser look the host's name up and open a connection to it (a name can carry a few dozen bytes to that domain's name server); `prerender` has the browser load the address in a hidden page of its own (NoStatePrefetch), a whole `GET` with the path and query the page chose, to any host. `fetch`, an image, `dns-prefetch`, `prefetch`, `preload`, `modulepreload`: 0 connections. (A first measurement, to a listener on this computer, saw a bare connection for `prerender` too: the browser cuts a request to a local address after it connected. Told that the listener is a site on the internet, `--ip-address-space-overrides`, the request arrives.) Two measures (`egress.rs`). **The proxy:** the WebView reaches the network only through a proxy the host runs on `127.0.0.1` (`--proxy-server`, with `--proxy-bypass-list=<-loopback>` so that this computer's and the local link's addresses go through it too; the same arguments for every window, `window.rs browser_args`). It tunnels (`CONNECT`), reads nothing of what goes through, and opens a tunnel only to a host and port an https request was made to in the last 5 minutes. WebView2 tells the host of every request a page of ours makes, after the page's CSP let it through (`WebResourceRequested`, asked for every frame and worker; seen for the shell, plugins' frames, the YouTube frame and each hop of a redirect), so what a page may load loads as before, from any website for a plugin with `images: ["*"]`; a connection nothing asked for is refused before its name is looked up, and with a proxy the WebView looks no name up itself. **No prerender:** WebView2 does not tell of the request a prerender makes, so the proxy alone would let one through to a host some page asked for in those minutes (measured: the request arrives). The browser argument `--enable-features=NoStatePrefetchHoldback` (`tauri.conf.json`) stops prerender altogether. `tools/smoke/egress.mjs` tries it in the app, on https sites of its own on this computer: both hints open 0 connections to a host nobody asked for, a prerender sends no request to a host that was asked for, a picture loads, also behind a redirect to another host, and with `--online` a YouTube video plays; the check fails with either measure taken away (`--without proxy`, `--without holdback`). **The network's own proxy:** the WebView is told of this proxy alone and no longer reads Windows' proxy settings, so the proxy reads them (`egress/upstream.rs`, with Windows' own reader, WinHTTP: a proxy named by hand with its list of hosts that go straight, a setup script, or one found on the network; read again every minute, a script's answer kept 5 minutes per host, a network with no script not asked again for 10) and opens a tunnel it let through by way of the proxy they name (`tunnel_through`): the WebView's `CONNECT` goes to it as it came and its answer back as it comes. A proxy that asks who is there (407) is answered by the WebView itself on the same connection, and each further request on that connection is read first and goes on only as a `CONNECT` to the same host, so the way through the gate never leads to another. Asked only for a host a page did ask for (a setup script may look the name up to choose). `tools/smoke/egress.mjs --upstream` tries it in the app through a proxy made there: the pictures come through it, and it is never asked for a host no page asked for. Not tried against a real network's proxy: signing in to one (the WebView sees `127.0.0.1` as its proxy, so Kerberos has no name to ask a ticket for; NTLM and a password asked for should work), a proxy reached over TLS or SOCKS (passed over: the tunnel then goes straight). The host's own requests still use no proxy (`svc/net.rs`); the updater does. What it costs: the browser's own background requests are refused (seen: `config.edge.skype.com`); through a proxy the browser uses no HTTP/3; plain `http://` is refused (no page of ours may load it); WebView2 does not tell of a WebSocket, so one opens only to a host and port an https request was made to (none of our pages uses one; not tried). The proxy's port is kept from one start to the next (`%LOCALAPPDATA%\app.glyx.desktop\webview-proxy-port`), since the browser of a Glyx that just closed may still be there when the next one starts, and WebView2 refuses other arguments on the same data folder. Left: the hosts asked for are not kept per frame, so a frame can open a bare connection to a host another frame just loaded from (no name of its choosing, no request); `NoStatePrefetchHoldback` is the browser's own name and may go with an update of WebView2 (the smoke check tells), and then a prerender reaches the hosts pages asked for in the last minutes, and no others. Tried and not used: a resolver rule (`--host-resolver-rules`; it does stop both hints, but it is fixed when the browser starts, and cannot follow `images: ["*"]`); the profile preference `net.network_prediction_options: 2` (stops `preconnect`, not `prerender`); `--disable-preconnect`, `--dns-prefetch-disable`, turning the features `NoStatePrefetch`, `Prerender2`, `PrerenderFallbackToPreconnect` and the Blink feature `LinkPrerender` off, and the DevTools protocol's `Page.setPrerenderingAllowed` (none stops the prerender request) |
| Malicious zip (zip-slip, bomb) | Paths normalised, `..` and symlinks forbidden, limits on the file count and total size |
| A package altered in transit | sha256 + a minisign signature; HTTPS only |
| A plugin hangs or burns CPU | Iframes share a renderer, so one cannot be killed alone. `watchdog.js`: a page not `ready` after 15 s is "did not start" (a late `ready` clears the report itself). Every 30 s the shell `ping`s every ready frame (parked cards, cards hidden in a stack and hidden frames included), grouped by renderer (the main window; each mini app window a group). Within a group: if no frame `pong`s, the renderer is held (an endless loop in one page holds the whole shared renderer, without telling which page): nobody is removed, and the shell reports once that "a widget is busy"; a frame that stays silent while other frames of the same group answer, two rounds in a row, is removed (`about:blank`; a parked card is dropped from parked) and reported as "stopped responding" with Reload; a removed hidden frame reloads itself after 1 minute, then doubling up to 15 minutes. Tested in the app: Clock hung for 50 s, all 13 cards stayed as they were. The SDK sends uncaught errors to the host's log |
| A plugin pesters the user | The decision to ask is in `frame-calls.js`: a frame nobody sees (hidden, parked, minimised screen, pet) counts as having no user action, so `openUrl` and `commands.run` always ask; one pending question per widget (`BUSY`), at most 5 `confirm` and 5 `toast` per minute; `confirm` from a hidden frame is refused. Rust limits `openUrl` (3 in a row, then 1 every 2 s) and `commands.run` per package |
| A package's skin fakes the UI | A package skin's CSS only applies to its own skin (`skin_css.rs`), and is turned off while a trust dialog (import, permissions, confirm) is open, so it cannot hide warnings or relabel buttons |
| Secrets leak | Secrets are kept in Credential Manager. A plugin page never holds a secret: `config()` returns a stand-in (`__glyx_secret_<field>__`), `host.fetch` replaces it with the secret when sending to a domain in the allowlist (checked at every hop) and turns the secret in the response back into the stand-in ([settings.md §6.1](settings.en.md)). Secrets are not written to the log |
| Malicious import links (deep link, share link, file) | Never applied by themselves. A diff is always shown, internal URLs get their own warning, and the configuration is backed up before writing |
| AI usage data leaks (project names, tokens) | Only plugins with the `ai.usage` permission get it; the data never leaves the computer; the exact Claude quota is off by default and only turned on when the user signs in to Claude themselves or agrees to install the statusline in a native dialog (sections 4.4, 11.2b), not a permission a plugin can declare |

**CSP for plugin documents** (set by the protocol handler through a header, `protocol.rs` `plugin_csp`). `<own>` is the plugin's own folder and the SDK folder, not the whole origin: every plugin shares one origin, so a page can only load the scripts, styles, images and packs of its own package and the SDK, never those of another package:

```
<own> = http://plugin.localhost/<plugin folder>/ http://plugin.localhost/_sdk/
        plugin://localhost/<plugin folder>/ plugin://localhost/_sdk/

default-src 'none'; script-src <own>; style-src <own> 'unsafe-inline';
img-src <own> data: <https://domains of net and images, or https: when images has "*">;
font-src <own> data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'
```

> WebView2 note: on Windows, Tauri serves custom protocols as `http://plugin.localhost/...`, so the CSP lists both forms. Module scripts in an iframe with origin `null` need the header `Access-Control-Allow-Origin: *`, so the handler adds it (together with `permissions-policy: autoplay=()` and `X-Content-Type-Options: nosniff`).

---

## 13. Window modes

| Mode | Behaviour |
|---|---|
| `normal` | A normal window, with a frame and shown on the taskbar |
| `top` | Like `normal` but always above other applications (`always_on_top`), even when it loses focus. Exclusive fullscreen games, the Start menu and the UAC screen can still cover it |
| `widget` | No frame, hidden from the taskbar, always below other windows (`always_on_bottom`), with transparency, dragged by the header |
| `tray` | Only a tray icon. A click pops the dashboard up at a screen corner; it hides itself when it loses focus |

The pin row of the title bar's ⋯ menu cycles `normal` → `top` → `widget` → `normal`; its name says the next step (*Keep on top of other apps*, *Pin to the desktop*, *Unpin from the desktop*). In `tray` the row is not there.

The default global shortcut is `Ctrl+Alt+G` to show/hide the dashboard (`tauri-plugin-global-shortcut`). The tray menu has Show / hide, *Pills ›* (Show pills, Click-through), *glyx.yml ›* (Reload, Edit, Open its folder), Start with Windows, Quit.

### 13.1 Labels outside the dashboard: tray icon and floating pills

Goal: a quick look at a few numbers (temperature, CPU, RAM, AI quota %) without opening the dashboard. The weather box on the left of the taskbar is the Widgets Board button with content supplied by MSN; third-party apps cannot put anything there. Placing a window over the taskbar (as TrafficMonitor does) was ruled out, because it has to fight explorer for room and breaks easily after each Windows update. Glyx shows in two places:

- **Tray icon** (`label.tray`, one source, `label.rs`):
  - The host draws at most 4 characters (for example `29°`) with GDI into a 32×32 icon, the text colour following the taskbar theme (`SystemUsesLightTheme`). With `progress` it also draws a coloured bar at the bottom of the icon (green / yellow on `warn` / red on `error`).
  - Tooltip: at most 120 characters, `sub` by default.
  - Progress on the taskbar button (`ITaskbarList3` through `set_progress_bar`): only visible in `normal` mode.
- **Floating pills** (`label.pills`, as many as wanted, `overlay/`): each pill is a layered Win32 window, all running on one thread of their own. A pill is drawn with GDI, then `UpdateLayeredWindow` with per-pixel alpha, so each pill costs about as much as an icon, not another WebView. A message-only "host" window keeps the timers and syncs the pill list.
  - Style `WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE`: no taskbar button, no stealing focus.
  - The content has two forms, both with a PNG icon on the left. Colours follow `theme.preset` (`system` reads `AppsUseLightTheme`).
    - **Large number:** a large `text`, `sub` (at most 2 lines × 40 characters), and a progress bar at the bottom if there is one. Suits a single number, for example the temperature.
    - **By row** (`rows`, at most 3 rows): each row has a name, its own bar (or a small chart with `spark`), a bold value and a faded note, with the columns aligned. Suits several numbers of the same kind, for example Claude `5h ▰▱▱ 9% 19:40` / `7d ▰▱▱ 7% Tue 23:00`. This form came about because Claude's large-number form ("8%" with a small line "5h 8% · 7d 7%") was hard to read. The mockups of the options are in `docs/ui/pills.html`.
  - Level of detail (`detail`, set for all in `overlay.detail` or per pill):
    - `minimal`: only the icon and the large `text` (row pills too if they have a `text`; if not, as `compact`).
    - `compact`: rows without the faded notes; the large-number form keeps only the first `sub` line.
    - `full` (default): shows everything.
    - `hover`: like `compact`, becoming `full` on hover; the pill grows towards the middle of the screen. Windows sends a false `WM_MOUSELEAVE` when the pill changes size right under a pointer that is not moving, so the host checks the pointer position again before shrinking the pill, and a 1.5 s timer catches mouse-leaves that were missed.
    - Old files using `notes` (`show` / `hide` / `hover`) are still read, as `full` / `compact` / `hover`; Settings writes them back as `detail` on save.
  - Settings applies tray and pill changes to the screen as soon as they are edited (`settings_preview_label`), without writing the file yet; Cancel restores them.
  - The tray icon: Windows draws it at 16-24 px, so the text uses Bahnschrift SemiBold Condensed (~1.5 times as tall as Segoe UI at the same width) and drops `%` when the value has 3 characters or more; the tooltip keeps the full unit.
  - Stacking: pills not yet dragged away are stacked from `overlay.corner` in the order of `pills`, 8 px apart, by each pill's real height.
  - Mouse: click to show/hide the dashboard; drag to move, and a drop near an edge (24 px) snaps to the edge, one on the taskbar stays on it (`overlay/bar.rs`: midway across, owned by the taskbar so it is always in front of it); a right click opens a menu (Show / hide Glyx, Click-through, Hide pills, and a quiet line saying where to undo them). Dragging is tracked with `GetMessagePos`, because `GetCursorPos` can lag behind the WM_MOUSEMOVE being handled.
  - The position of each pill (by source name), click-through and which pills are hidden are saved in `data/overlay.json`. A pill is anchored to its nearest edge, so when the text gets longer it grows towards the middle of the screen.
  - The default corner is bottom right. Top right was ruled out because it covers the close/minimise buttons of a maximised window.
  - `hideFullscreen` (on by default): hidden while a full-screen app, game or presentation runs (`SHQueryUserNotificationState`, checked every 1.5 s).
  - `hideFromCapture`: `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` so pills do not end up in screenshots or screen sharing.
  - Click-through and "Hide pills" apply to every pill and make them unclickable, so the tray menu has *Pills › Show pills* to undo both.
  - No fighting for z-order with other topmost windows (Task Manager…): Windows orders them itself, and the window placed later is on top.

**Sources and channels.** A source has the form `<widget>#<channel>`:
- `<widget>` is the widget's `id` (a new field, optional, must be unique), or a plugin id (then the first widget of that plugin is taken).
- `#<channel>` is optional. A widget can send several labels, one per channel (`host.label.set({ channel: "claude", ... })`); with no channel written it is the default channel `""`. For example `glyx.system` gives separate CPU and RAM pills. A channel nobody shows is taken by the host and ignored.

```yaml
label:
  tray: glyx.weather
  pills:
    - glyx.weather
    - glyx.system             # glyx.system: channel "" (CPU + RAM, two rows), cpu, ram
    - glyx.claude-usage
    - glyx.chatgpt-usage
  overlay:
    corner: bottom-right      # where stacking starts; a dragged pill keeps its saved position
    opacity: 0.92
    hideFullscreen: true
    hideFromCapture: false
    detail: full              # minimal | compact | full | hover; a pill can override it: { source: ..., detail: minimal }
```

Content options are in the widget's `config`, declared in the manifest so the configurator shows them as dropdowns:

| Widget | Option | Values |
|---|---|---|
| `glyx.claude-usage`, `glyx.chatgpt-usage` | `resetFormat` | `both` → `Tue 23:00 · in 6d 4h` (default; the pill, ring and strip show only the time) · `clock` → `19:40`, `Tue 23:00` · `countdown` → `in 57m`, `in 6d 4h`. Also in the ⋯ menu, next to `show` (Used / Left) |
| `glyx.system` | `cpuDetail` | `threads` → `12 threads` (default) · `clock` → `2.5 GHz` · `none` |
| `glyx.system` | `cpuGraph` | `bar` (default) · `spark` → a chart of the last 12 measurements (about 1 minute) |

`host.system()` also returns `cpuThreads`, `cpuCores` and `cpuMhz`. The clock speed is the figure Windows reports, close to the base clock, not the boost clock actually running.

**How CPU % is computed.** `sysinfo` reads the PDH counter `\Processor(_Total)\% Idle Time` and takes 100 − idle, averaged between two calls (about 5 s at the refresh rhythm of `glyx.system`). The clock speed is read only once at start-up: calling `refresh_cpu_frequency()` at each measurement breaks the usage figure. In that case Glyx reported 100% while the Windows counter was only about 5% (cross-checked with `Get-Counter` on 2026-10-28). This figure matches `% Processor Time`. Task Manager on Windows 10/11 uses `% Processor Utility`, which takes boost clocks into account, so under heavy load Task Manager often shows higher and updates every second. Glyx is a 5 s average, so it is steadier.

**The smart pill.** The special source `@smart` is one pill that shows, at each moment, one of the sources in its `from`:

```yaml
    - { source: "@smart", from: [glyx.claude-code, glyx.timer, glyx.media] }
```

Any label may carry a `stage`: `alert` (waits for the user), `now` (under way), `soon` (coming up, or just over), `idle` (always there, nothing pressing), `none` (nothing to show: not set up, nothing playing). Left out, it follows `level`: `error` is `alert`, `warn` is `soon`, anything else `idle`. The pill shows the label with the highest `stage`; of two alike, the source further ahead in `from` wins. When a widget in `from` is removed, only its name leaves the list. `label.rs` (`foremost`) chooses.

**Icons.** The plugin sends `icon` as `data:image/png;base64,...`. The host checks the PNG signature and a 16 KB limit, then decodes it with WIC (built into Windows, no extra library), scales it to 22 px by DPI and caches it. A plugin does not need to make PNGs itself: the SDK has `host.label.emoji("⛅")` and `host.label.svg(markup)`, which draw on a canvas right in the iframe and return a PNG. Because the drawing is done by Chromium, colour emoji still show even though the host draws with GDI. Built-in: weather uses emoji by WMO code, system uses chip/RAM stick icons in SVG, claude-usage and chatgpt-usage use generic marks (not the companies' logos).

**Permission.** The plugin must declare the `label` permission, and only widgets named in `label.tray` / `label.pills` can call `host.label.set/clear`; other widgets get `PERMISSION_DENIED`. The host ignores duplicate updates and limits each (widget, channel) to 2 per second. When the configuration changes, the labels of widgets no longer used are cleared and spare pills are closed.

Known limits:
- Windows 11 by default puts new tray icons in the overflow menu (^). The user must turn Glyx on in *Settings → Personalization → Taskbar → Other system tray icons*.
- At 100% DPI the tray icon is only 16×16 px, so 2 characters read best.
- The source widget must be on the page (tab) being shown, because the shell only builds the iframes of the current page. Otherwise the label keeps its last value.
- When the Windows theme changes, colours are computed again at the next update.
- Text in pills is drawn with GDI so there are no colour emoji; emoji can only be used as the `icon`.
- GDI may read the string buffer even when the length is 0, and the pointer of an empty `Vec` is dangling. So every call that measures or draws text skips empty strings; this bug once made the app segfault when a row had no `note`.

---

## 14. Performance budget

| Item | How |
|---|---|
| Binary | `[profile.release] opt-level="s", lto=true, codegen-units=1, strip=true, panic="abort"`; unused Tauri features turned off; `reqwest` with rustls only |
| Shell JS | Plain JS (ES modules), no framework, no bundler; about 700 KB uncompressed, the parts used only when opened load with `import()` (section 3.2) |
| Iframe | Lazy loading of widgets outside the viewport (`loading="lazy"`); the cards of a page just left keep running (`parked.js`), at most 24 cards for 15 minutes, before being torn down, so coming back does not reload them. When the window is hidden, cards get `visible: false` and `onTick` stops |
| Network | TTL cache, stale-while-revalidate, duplicate requests make only one call |
| Idle | No ticks while hidden; no animations running in the background |
| Measuring | The `glyx --bench` command measures cold start and RAM after 60 s, put into CI in phase 2 |
| GPU | WebView2 runs with `--disable-gpu` (declared in `tauri.conf.json`). The dashboard is almost static, so CPU rendering is enough |
| SmartScreen | Also in `additionalBrowserArgs`: `--disable-features=msSmartScreenProtection`, on purpose. WebView2's SmartScreen sends the addresses of the pages opened to Microsoft for checking, but Glyx's WebView never opens outside pages: the shell is the app's own files, iframes are only `plugin.localhost` (CSP `frame-src`), links open in the default browser (`host.openUrl`, opener), and the update installer is downloaded by Rust and its signature checked. Turning it off removes one connection to Microsoft without losing any protection. `msWebOOUI` and `msPdfOOUI` are Edge's out-of-process UI parts (PDF viewer, popups), which the app does not use |
| When hidden | Sets `MemoryUsageTargetLevel = Low` for WebView2, back to `Normal` when shown again |

### 14.1 Real measurements (v0.1, 2026-10-28)

A Windows 11 computer, 12 CPU threads, release build, 6 built-in widgets, measured after the app had settled for about 25 seconds.

| Configuration | Private bytes | Task Manager "Memory" | Notes |
|---|---|---|---|
| Default | 278 MB | — | The GPU process alone took 121 MB |
| `--disable-gpu` (in use) | 180 MB | ~122 MB | The GPU process down to 26 MB |
| + `--in-process-gpu` in place of `--disable-gpu` | 237 MB | — | No gain |
| + merged renderers (`--renderer-process-limit=1`, `site-per-process` off) | 189 MB | — | WebView2 still keeps 2 renderers, no effect |
| + V8 `--lite-mode` | 186 MB | — | No effect |
| Hidden to the tray for 25 s | 176 MB | ~125 MB | The renderer's working set drops from 156 to 55 MB, but private bytes do not |

- **Release exe file:** 5.0 MB.
- **CPU when idle:** 0.04% while shown, 0.1–0.17% while hidden.
- **Breakdown in the configuration in use (private):** WebView2 browser 43 MB, shell renderer 40 MB, plugin renderer 32 MB (the plugin iframes share one renderer), GPU 26 MB, glyx.exe 16 MB, network 13 MB, storage 8 MB.
- **The floor:** the WebView2 runtime alone (browser, GPU, network, storage, crashpad) already costs about 90 MB private. So the original 80 MB goal cannot be met with WebView2. Going lower would mean dropping WebView2, for example moving to a native UI, and giving up the HTML plugin model with it.

#### Per widget, parked cards and the pet (1.5.0, 2026-12-21)

A debug build (its `glyx.exe` is a few MB bigger than a release one; WebView2 is the same), each measurement a Glyx of its own with its own `GLYX_CONFIG_DIR` and WebView2 profile, off screen (`GLYX_OFFSCREEN`), the DevTools port open. Cards are 12×8; private bytes of `glyx.exe` plus every WebView2 process under it, after about 20 seconds. Runs differ by about ±5–10 MB. Widgets that fetch from the network loaded real data; the usage widgets (claude-usage, chatgpt-usage, ai-cost, claude-mode) were left out, as they call the provider's API with the real account.

**Baseline:** an empty page, 135 MB, of which the shell renderer is 41 MB.

**One widget alone on the page (MB above the empty page):**

| Widget | +MB | Notes |
|---|---|---|
| tv | 168 | Adds a third renderer (about 105 MB), likely an embedded player on another origin |
| scene | 142 | Plugin renderer about 120 MB |
| releases, hackernews, weather, status | 53–55 | |
| rss, air, on-this-day, free-games, markets, calendar | 44–49 | |
| about 25 others | 28–43 | todo, clock, git, battery lowest (28–31) |
| github, gitlab, jira, linear, sentry, home-assistant, monitor, datalink, assistant | 1–5 | Not set up, so they stop at the setup screen with no frame |

Most of those 30–40 MB is the plugin renderer's fixed cost (about 25–30 MB), paid only for the first widget. A widget's JS heap is about 1.5 MB.

**Many widgets on one page:** 14 cards (weather ×2, keys ×2, calendar ×2, todo, system, scene, rss, releases, markets, countdown, bookmarks) take 327 MB (renderers 108 + 91), 192 MB above the empty page, about 10 MB a card on average, where the separate measurements add up to nearly 700 MB. Without scene, 303 MB: among other widgets, scene adds only about 24 MB.

**Parked cards (`parked.js`):** four pages (7, 6, 1 and 0 cards).

| Step | Cards shown | Cards parked | Total |
|---|---|---|---|
| Opened on page 1 | 7 | 0 | 249 MB |
| → page 2 | 6 | 7 | 270 MB |
| → page 3 | 1 | 13 | 266 MB |
| → page 4 (empty) | 0 | 14 | 253 MB |
| → page 1 | 7 | 7 | 257 MB |

A parked card costs about 3 MB, less than a shown one since it is not drawn. Lowering the 24 cards / 15 minutes limit would save a few tens of MB at most, and going back to a page would load it again.

**Pet (cleon.beagle, empty page):** no pet 138 MB; pet shown 212 MB (+74: the `pet.html` window with a renderer of its own, about 41 MB, and the pet's frame in another, about 24 MB); pet `hidden: true` 135 MB (+0, no window and no frame). A shown pet costs about as much as 7 ordinary widgets.

**Takeaway:** past the WebView2 floor and the two renderers, each widget or parked card adds a few MB. What costs a lot is what brings another renderer or window: a shown pet, tv, and to a lesser degree scene.

---

## 15. Decisions and rejected options

| Decision | Reason | Rejected |
|---|---|---|
| Tauri v2 + WebView2 | Flexible HTML/CSS, small binary | Electron (too heavy), egui (hard to make look good, hard to write plugin UI) |
| Plugin = web bundle in a sandboxed iframe | Safe, can be written in HTML/JS, no build needed | Web Components in the same origin (no isolation), Rust dlls (unstable ABI, a crash takes the app down) |
| Network proxy in Rust | Permission control, shared cache, no CORS trouble | Letting plugins `fetch` directly (cannot be controlled, CORS errors) |
| YAML config | Easy to read, easy to share | UI only (hard to back up and hard to diff) |
| WASM / sidecar plugins | Later (phase 3), only when there is a real need | — |
| Labels outside the dashboard through the tray icon and native floating pills (section 13.1) | Official APIs; pills drawn with GDI cost almost no RAM | Widgets Board (needs MSIX, not shown on the taskbar), DeskBand (dropped on Windows 11), a window over the taskbar (fights explorer for room, breaks easily on Windows updates), DLL injection into explorer (blocked by antivirus, against the no-dll rule), pills as a second WebView (costs RAM, breaks G1) |

---

## 16. Repo structure

Naming conventions and where files go: `docs/code-structure.md`.

```
Glyx/
├── src/                     shell (plain ES modules, no build): main.js the dashboard and the postMessage bridge,
│                            settings.js / app-settings.js / layout-edit.js, config.js (reads, writes glyx.yml),
│                            dialog.js, dom.js, import-ui.js, grid.js, smart-layout.js, panel.js, lab.js…,
│                            themes/ (skins, effects, weather, wallpaper)
├── src-tauri/
│   ├── tauri.conf.json, capabilities/ (main.json, screen.json), windows/ (NSIS hooks, signing)
│   ├── Cargo.toml, rust-toolchain.toml   workspace: the app and crates/sync-server; compiler pinned for every build command
│   ├── crates/sync-server/  the sync server (glyx-sync), its own crate (docs/sync.md)
│   └── src/
│       ├── main.rs          start-up, Tauri plugins, the command list (build.rs reads the list from here)
│       ├── bridge.rs        shell commands and plugin_call (the shell ↔ plugin bridge)
│       ├── bridge/          call.rs (methods by name, who calls, dispatch), data.rs, feeds.rs, acts.rs
│       ├── config.rs, schema.rs, state.rs, locations.rs, plugins.rs, perm.rs, limit.rs, protocol.rs
│       ├── settings/        patch.rs (edits glyx.yml), backups.rs, data.rs (Settings › Data)
│       ├── import/          mod.rs (links, files, packages), diff.rs (summary and rekey)
│       ├── catalog.rs, backup.rs, packs.rs, updater.rs, installer.rs
│       ├── window.rs, label.rs, scheduler.rs, wallpaper.rs, webview_menu.rs, egress.rs
│       ├── settle.rs        before quitting: the pages send what they still hold
│       ├── overlay/         floating pills (mod.rs, paint.rs)
│       ├── screen.rs, app_launch.rs   mini app windows, glyx://app links, shortcuts and the jump list
│       ├── skin_css.rs      checks the skin CSS of packages
│       ├── prefs.rs, files.rs, stamp.rs, error.rs
│       └── svc/             services for plugins: net, storage/, source, provided, system, keys, media,
│                            alarm, clipboard, secret, ai_usage/ (Claude Code's statusline included)
├── sdk/                     glyx-sdk.js, glyx-sdk.mjs, .d.ts / .d.mts, glyx-sdk.css, fonts/, data-widget.*,
│                            ai-usage.js (the shared card of Claude/ChatGPT usage, not part of the host API)
├── plugins/glyx.<name>/     built-in widgets: manifest.json, index.html, main.js
├── test/shell/, test/sdk/   JS tests (`npm test`), not packaged
├── tools/                   data builders: vocab/, lunar/, patterns/; brand/ (logo), weather/ (weather scenes)
├── examples/imports/        sample templates and widget packages
├── packages/                packages not built in, published to the glyx.org gallery (cleon.beagle, cleon.dusk, cleon.uptime)
├── site/                    the glyx.org site
└── docs/
```

---

## 17. Roadmap

> The roadmap of the original design, kept to show the original intent. Most of Phase 1 and 2 is in 1.0 (except the web configurator, self-hosted aggregators, `glyx-pack`); app self-update is there too. The real status: CHANGELOG.md.

### Phase 1: Glyx Minimal + web configurator

- [ ] Tauri v2 frame, three window modes, tray, single instance, autostart
- [ ] Config `glyx.yml` / `glyx.json`: load, validate, hot reload, create a sample file
- [ ] The `plugin://` protocol, sandboxed iframes, bridge, permission gate
- [ ] Services: net proxy and cache, storage, scheduler, system, openUrl, ai_usage
- [ ] SDK v1 (js/css/d.ts) and `mock-host.js`
- [ ] Built-in plugins: `glyx.rss`, `glyx.weather` (Open-Meteo), `glyx.system`, `glyx.hackernews`, `glyx.clock`, `glyx.monitor`, `glyx.claude-usage`, `glyx.chatgpt-usage`
- [x] Import: deep links `glyx://import` / `add` / `install`, dropping files, confirm dialog, backup (section 9.4)
- [ ] Web configurator: 5 steps, preview with the mock host, 3 ways to export; a starting catalog of about 50 feeds; OPML

**Done when:**
- From opening the configurator page to a running dashboard takes under 1 minute.
- Idle RAM < 80 MB, installer < 4 MB.
- A plugin calling `fetch` directly or calling a domain outside its allowlist is blocked.
- The Claude Code / Codex session counts match reality on the test computer.
- Editing the configuration updates the dashboard within 1 s.

### Phase 2: Glyx Advanced

- The `edition-advanced` build feature: Plugin Store, registry, minisign signatures, plugin self-update
- Configurator embedded in the app; secrets kept in Credential Manager
- Third-party plugins, the `glyx-pack` tool, the `PLUGIN_API.md` documentation, a plugin template
- The exact Claude quota (`ai.usage.exact`, opt-in)
- Self-hosted aggregators (Miniflux, FreshRSS) with read-state sync
- Several pages (tabs), drag and drop to arrange widgets right in the app

### Phase 3: Advanced

- WASM plugins (Extism) for background processing
- Sidecar plugins (stdio JSON-RPC) with a trust warning, for example a widget watching an in-house database
- App self-update (`tauri-plugin-updater`), macOS/Linux builds

---

## 18. Open questions

| # | Question | Default proposal |
|---|---|---|
| Q1 | Where does the official registry live? | A GitHub repo `glyx-plugins` + GitHub Pages |
| Q2 | Block `img-src https:` against exfiltration? | Blocked: `img-src` follows `net` and the `images` permission (sections 4.3, 12). An image proxy through the host, so thumbnails still show without `images: ["*"]`: later |
| Q3 | Must the Settings UI keep comments when writing YAML? | v1 accepts losing comments, asks again before the first write and makes a backup; see [settings.md](settings.en.md) §8.2 |
| Q4 | May a plugin take over the whole page (full-page app)? | Later; v1 only has widgets |
| Q5 | Source code licence? | MIT |
| Q6 | Domain for the web configurator? | GitHub Pages first, buy a domain later |
| Q7 | Use the exact Claude quota endpoint, given it is undocumented? | Yes, but opt-in, and falling back to the estimate on errors (section 11.3) |
| Q8 | ~~Where does Codex keep its session logs, and in what format?~~ | **Resolved:** see section 11.1. The logs are `sessions/**/rollout-*.jsonl.zst`; at first the folder looked empty only because the search was for the `.jsonl` extension |
