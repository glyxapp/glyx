# Glyx — Config & Settings design

> Status: **Draft v0.1** · 2026-10-28 · Supplements DESIGN.md §4.2 (manifest), §5 (`glyx.yml`), §6 (data locations), §9 (configurator).

This document settles: where configuration data lives, the app and widget schemas, the Settings screen in the app, and the write path from the UI down to the file without breaking files users wrote by hand.

---

## 1. Principles

| # | Principle | Consequence |
|---|---|---|
| S1 | **`glyx.yml` is the single source of truth for what can be shared.** The UI is just another way to edit that file. | There is no "hidden setting" in the UI that the file cannot express. Export/share link = exactly that file. |
| S2 | **What is tied to the computer is not in the file.** Window position, pill positions, autostart, granted permissions, secrets. | Sending your config to someone else does not carry your screen positions, tokens or permissions. |
| S3 | **Errors are contained.** A YAML syntax error or a wrong app field keeps the old config (as now). A wrong config of *one widget* makes only that widget report an error. | Typing `limit: abc` in RSS by mistake does not stop the whole dashboard. |
| S4 | **One form renderer, generated from the schema.** The same module serves Settings in the app and the web configurator. | Third-party plugins get a settings form for free, with no UI to write. |
| S5 | **No extra WebView.** Settings is a panel in the `main` window, not a new window (G1). | |

---

## 2. Four storage layers

```
%APPDATA%\Glyx\
├── glyx.yml                 (1) Shareable config: theme, window, label, general, pages/widgets
├── glyx.yml.bak             the copy before the latest write from the UI / import
├── backup\glyx-<ts>.yml     the 10 most recent copies (rotating)
├── backup\data\<ts>.<pc>.json    snapshot of your data (kind user) of each computer, same stamp as the yml written then, only when something changed
├── state\                   (2) Computer state, written by the app, users need not edit it
│   ├── window.json          position/size/screen of the main window for each mode
│   ├── overlay.json         position of each pill, click-through, hidden overlay  (moved from data\overlay.json)
│   ├── grants.json          (planned, not there: permissions are checked against the installed manifest, which the user agreed to at install)
│   ├── prefs.json           autostart, dismissed warnings, open page, last opened Settings page, gallery catalogs added, Developer mode
│   ├── backups.json         data snapshots of this computer: the computer's `id`, the rev of each key at the last snapshot, `last`, `depth`, `gaps` (widget-data.md §8.8)
│   └── data-bak.json        whether this data folder has been checked for an older Glyx's files, and the copy made then (widget-data.md §9.5)
├── data\
│   ├── <plugin>\           (3) Plugin KV storage, one file per key: user data, marks, positions (16 MB; the old single file <plugin>.json is kept as <plugin>.json.v2)
│   ├── cache\<plugin>.json  (3) Plugin cache, can be rebuilt (4 MB, oldest cleaned up automatically)
│   └── trash\<plugin>.json  (3) Own data of removed widgets, kept 7 days for Undo / Restore
└── data.bak-<ts>\           a one-time copy of the files of data\ (without cache\, trash\), made before a newer Glyx first writes to a folder an older Glyx used; Glyx does not delete it
Windows Credential Manager   (4) Secrets: target "Glyx/<plugin>/<widget id>/<field>"
```

Rules for classifying a new setting:

1. Would someone using my config want this value? Yes → (1). No → (2).
2. Is it harmful if exposed (token, password, cookie)? Yes → (4), whatever the answer to 1.
3. Does the plugin produce it while running (cache, read marks, history)? → (3).

Examples: `theme.accent` → (1). Autostart → (2), because importing someone else's config must not turn autostart on for my computer. `shortcut` → (1), it is a preference and sharing it does no harm. `ai.usage.exact` → (2) `grants.json`, because it is consent to a permission.

### 2.1 The config folder and the data folder

(1) and the backups are the **config folder**; (2), (3), `claude-status\` and `plugins\` (installed plugins) are the **data folder**. By default both are `%APPDATA%\Glyx`. Each folder can be moved on its own in *Settings › Widget data*, from the *glyx.yml* and *Widget data* boxes of its map (`locations.rs`):

- The config folder suits OneDrive/Dropbox for several computers to share; the data folder belongs to one computer, so leave it on the computer.
- Moving = copying the files to the new folder, writing `%APPDATA%\Glyx\location.json` (`{ "config": ..., "data": ... }`, the only file that never moves), deleting the old copy, then restarting Glyx. Choosing the default again removes that key; with no key left the file is deleted.
- If the new folder already has `glyx.yml` (or `data\`/`state\`), Glyx does not overwrite it but asks whether to use the existing files ("adopt"); in that case the current files stay where they were. A folder holding anything else of a name being moved (a `backup\` of the user's own in a cloud folder's root) counts as taken too: nothing of Glyx's is merged into it. The copies are written through to the disk before the old ones are deleted.
- Moving the data folder: Glyx shows a toast before moving, flushes every batched write to disk, then makes the data folder **read-only** (widget-data.md §5.4): from then until the restart, every write (state, `storage.*`, trash, alarms, `prefs.json`, backup snapshots, `keys.json`, `overlay.json`, `claude-status\`, plugin installs) is rejected with `READ_ONLY` or skipped, and the cache changes only in memory; so nothing is written (or a folder recreated) in the old place after the copy. A write rejected in the moment before the restart is lost. If the move fails, the folder takes writes again as before.
- If the chosen config folder no longer exists (a drive removed, a share or a drive that mounts after sign-in), Glyx shows the default folder for that run and reports it in Diagnostics, but writes nothing there: no sample `glyx.yml` is made, Settings saves are refused (`READ_ONLY`, *your config folder … is not available*), and this computer's own option values (`device-config.json`) are not pruned for widgets the default folder lacks. Restart Glyx once the folder is back.
- If the chosen **data** folder no longer exists, Glyx does **not** silently write to the default folder (the two copies would drift apart): it reads the default folder but runs read-only (sources still run, cache only in memory; pages writing state get `READ_ONLY`, the widget's error strip says why), and a strip under the title bar asks: *Retry* (if the folder is back, restart to use it; if not, say it is still missing), *Use the default folder* (asks again, then removes the `data` key from `location.json`; the default folder takes writes at once without a restart, and widgets reload), *Run read-only* (hides the strip for this run). *Folders* shows the line *Data folder not available: read-only* with *Retry* / *Use default folder* (`data_folder`).
- `glyx --claude-statusline` also reads `location.json` to write to the right `claude-status\`; when the chosen data folder no longer exists, it writes nothing.
- `data.bak-<ts>\` (widget-data.md §9.5): *Folders* has a *Data from before the upgrade* line for each copy, with *Delete* (`storage_clean` `old-data:<name>`). When a data file has an `@meta.format` newer than the app understands (Glyx was downgraded and then upgraded again through another version), *Folders* reports *Data from a later version of Glyx* and that line also has *Put back…* (`data_restore_old`: copies that copy's files over `data\`, then restarts).

*Widget data* on the same page lists each plugin's data by kind (yours, per widget, marks and positions, cache, other keys), each part cleared or reset on its own, along with the trash (restoring removed widgets within 7 days) and a button that clears every widget's cache (docs/widget-data.md §8.7). The *Move your data* line has *Export…* (a `.glyx.json` bundle: your data, optionally with positions and marks, plus glyx.yml verbatim; never cache, secrets, `state\`) and *Import…* (choose a file; it takes the same path as a file dropped on the window). Each *Your data* line has *Export…* (a bundle of only that line, without glyx.yml), *Merge…* (keys by pattern such as a To-do list: merge into another line with the same state, or rename) and *Delete…*.

Config backup with data: each time Settings or an import writes glyx.yml, if a `kind: "user"` key has changed rev since the previous snapshot, Glyx snapshots your data into `backup\data\<ts>.<pc>.json` (a random id of this computer: Restore pairs a config backup only with a snapshot of the computer doing the restore, never with one from another computer sharing the config folder) (over 5 MB it writes only the changed plugins, pointing `base` at the previous copy; at most 16 copies chained, then a full copy again). The *Back up your data with the config* switch (in the *Config backups* group, on by default, stored in `state\prefs.json` `backupData`) turns this off, since the config folder may be synced; unticking it asks whether to delete the snapshots this computer has left there (*Clean up › Data backups from this computer* can also delete them, only this computer's); a config backup made while it is off, with data changed, goes with no snapshot (`state\backups.json` `gaps`, this computer's own), and the *Widget data* caption says data is backed up only when the switch is on. *Restore* asks *Restore your data from then too?* (*Config and data* / *Config only*) with counts when the matching snapshot has something to give back: shared data is merged, not replaced; a widget's own data is given back only to the backup's widgets this computer no longer has. A missing or damaged snapshot does not block restoring the config: Restore asks as for *Config only* and says the data from then cannot be restored. Widgets the backup lacks go to the trash; backup widgets that are in the trash come back with their data (only what they took into the trash, nothing more from the snapshot).

Import: a `.glyx.json` bundle is recognised by its content (`"format": "glyx-bundle"`), even when it arrives through a `glyx://import` link, and is never read as a template. A file with another `format` (for example a `backup\data\<ts>.json` snapshot, `glyx-data`) is rejected with a pointer to Restore. *Merge…* is offered only on lines that a widget has reported as in use or not in use, and refuses when the two lines hold two different values (only one may stay) or when a line still has imported data waiting for a widget.

*Clean up* deletes: old config backups (the newest is kept; Claude Code settings backups are kept), state files of Claude Code sessions idle for more than a day, and the WebView2 cache (`clear_all_browsing_data`; no plugin uses `localStorage`).

> Fixes a contradiction in DESIGN.md §5: the example there has `window.position` / `window.size` in `glyx.yml`, while §6 puts them in `state/window.json`. Settled per §6: these two fields are removed from the file.

---

## 3. The `glyx.yml` schema

### 3.1 The app part

The keys the host reads (`config.rs` `Config`):

```yaml
theme:
  skin: glyx                  # glyx | paper | ocean | nasa | aurora | neon | liquid | lofi | mecha | project | hextech | mochi | nature | tet | phosphor (docs/themes.md), or <package>/<id>; glyx is not written
  motion: full                # full | reduced | off: the scene behind the dashboard moves, stays still, or is absent; full is not written
  speed: normal               # relaxed | normal | snappy: how fast Glyx's own panels, menus and buttons move; normal is not written
  preset: dark                # dark | light | system | time (light from sunrise to late afternoon, dark from sunset); ignored for a skin with only one scheme
  accent: "#7aa2f7"

window:
  mode: normal                # normal | top | widget | tray
  opacity: 1.0                # 0.2–1.0
  backdrop: auto              # auto or none (= clear, the desktop fully visible) | blur | mica | acrylic: blurs what is behind; Mica/Acrylic become a solid colour when the window is not focused
  frames: fade                # fade | keep: card borders, the window edge and card shadows fade with opacity, or stay as the skin draws them; fade is not written
  desktop: cards              # cards | window: pinned to the desktop (mode: widget), only the cards on the wallpaper (no window background, backdrop or picture) or the whole window as in the other modes; cards is not written

label:                        # DESIGN §13.1
  tray: glyx.weather
  pills:
    - glyx.system#cpu                          # source only
    - { source: glyx.weather, detail: minimal } # or a source with this pill's own detail level
    - { source: "@smart", from: [glyx.claude-code, glyx.timer] } # the smart pill: the source that matters most now (DESIGN §13.1)
  overlay:
    corner: bottom-right      # top-left | top-right | bottom-left | bottom-right
    detail: full              # minimal | compact | full | hover (old files wrote `notes: show | hover | hide`, still read)

pages: [ ... ]                # §3.2

pet:                          # docs/extension-kinds.md §4: a pet living on the dashboard; absent = none (an older file's `companion:` is read as `pet:`)
  plugin: cleon.beagle        # the package that brings it (`contributes.pets`)
  config: { ... }             # its options; its keys are in Credential Manager (`@pet`)
  hidden: false               # off, options kept

assistant:                    # docs/assistant.md: the assistant in a drawer on the right (✦, Ctrl+J); absent = none
  plugin: glyx.assistant      # a package that brings `contributes.assistants`
  config: { provider: anthropic }   # its keys are in Credential Manager (`@assistant`), not here
  share: [weather-1]          # ids of the widgets whose summaries the assistant may read (`share` permission), all off until turned on in Settings › Assistant
  hidden: false               # off, options kept

services:                     # docs/extension-kinds.md §5: background plugins, no card; one entry per package with `contributes.services`
  - plugin: glyx.status
    config: { ... }
    hidden: false

apps:                         # docs/extension-kinds.md §3.6: options of a mini app opened when none of its cards exist, by package
  glyx.calendar: { config: { ... } }

moments:                      # docs/moments.md: each moment runs from its time to the next moment
  - name: Night
    at: "21:00"               # HH:MM
    days: every               # every | weekdays | weekend | [mon, …, sun]
    page: Night               # page opened when the moment starts; absent = keep the open page
    theme: { skin: lofi }     # skin, preset, accent; over the app's theme, under a page's own skin
```

What is **not** added to the file: autostart, window position, size (→ `state/`). Custom fonts: later, no real need yet.

**Planned, not done (the host does not read them, nor warn):** the `# yaml-language-server: $schema=…` line and `glyx.schema.json` (§3.5); `version: 1` for numbered migrations (today old files are recognised by content: `config.rs` `columns_to_grid` turns columns into the grid, `migrate` replaces retired plugins); `general.shortcut` (shortcuts are hard-coded in `window.rs`: Ctrl+Alt+G, Ctrl+Shift+G), `general.language` (the shell and widgets follow the system language), `general.pauseWhenHidden`; `theme.density` and `theme.radius` (density exists only per widget, `style.density`, §3.6). The intent for `version`: absent means `1`; when the schema changes incompatibly, the host migrates `n → n+1` in memory and rewrites the file only when the user saves from the UI.

### 3.2 The widget part

Each widget has two separate groups of fields:

```yaml
- plugin: glyx.rss
  # --- Host group: every widget has it, the host understands and handles it ---
  id: tech-news               # stable identifier (§3.3)
  title: Tech news            # default: manifest.name
  refresh: 15m                # default: manifest.refresh.default; always >= manifest.refresh.min
  x: 6                        # starting cell on the page's 24-cell grid (0–23; up to 35 or 47 when the page has a `grid`); absent = first place that fits (§3.6)
  y: 0                        # row; absent = placed in list order into the highest place that fits
  cols: 12                    # width, cells out of 24 (3–24, not narrower than the plugin's `size.min`); absent = the plugin's default size
  rows: 8                     # height, grid rows (2–60); absent = shrinks to content (§3.6)
  fixed: true                 # size chosen by the user: Smart layout keeps it, only moves it; absent = Auto
  variant: grid               # display style, a key of manifest.variants (§4.4)
  style:                      # own look (§3.6)
    accent: "#e0af68"
  hidden: false               # turns the widget off without removing it from the file (no iframe built); More › Turn off in the drawer, Turn on in Edit layout
  # --- Plugin group: only the plugin understands it, validated against manifest.config ---
  config:
    limit: 12
    feeds: [https://hnrss.org/frontpage]
```

The host never puts its own keys into `config`, and the plugin cannot read the host group except `title` (through `host.config()` → `{ ...config }`, as now).

### 3.3 Stable widget ids

Today the instance id is the position (`p0c1w2`). Dragging and dropping in Settings would change the id, and with it: secrets lose their link, `label.pills` point to the wrong place, widgets' own state gets mixed up. The new rules:

- A widget with `id` → instance id = `id`.
- Without `id` → the host generates `<plugin-short>-<n>` (for example `rss-1`) **in memory**, in order of appearance. Stable enough for hand-written files.
- The first time the UI writes a widget (add, edit, drag and drop), it writes `id` into the file too. From then on the id is fixed even when the widget moves.
- Secrets and references always use the id written in the file. A widget that needs a secret but has no `id` in the file → the UI writes `id` before saving the secret.

### 3.4 Environment variables

A string in `config` may be `${env:NAME}`: the host replaces it with the environment variable at resolve time, and writes the value nowhere. For people writing the file by hand who do not want a token in the YAML. Applies only to fields of type `secret` and `string`; URLs do not accept it, so the `$config.*` allowlist (DESIGN §4.3) cannot be steered indirectly. Only the user can put `${env:` in: a widget's `host.config.patch`, `actions.choose` and `host.addCard` with `${env:` anywhere are rejected (`PERMISSION_DENIED`), and the host removes `${env:` from defaults, presets and suggested values in the manifest (`Manifest::prepare`); otherwise a widget could write `${env:GITHUB_TOKEN}` into its own `string` option and read it back.

### 3.5 JSON Schema

> **Not done.** The host does not generate this file yet, and `sample.glyx.yml` has no modeline; what follows is the design.

The host generates `glyx.schema.json` from the Rust structs (`schemars`) and adds the `config` schema of each installed plugin (`if plugin = X then config = ...`). It is written to `%APPDATA%\Glyx\glyx.schema.json` whenever the plugin list changes, and the sample file has the line `# yaml-language-server: $schema=./glyx.schema.json`. Opening `glyx.yml` in VS Code gives autocomplete and red underlines, with nothing else needed.

### 3.6 Look and layout of each widget

These fields belong to the host group (not in `config`), so every plugin has them, including third-party plugins that write nothing extra.

```yaml
pages:
  - name: Home
    mode: fit                 # dynamic (default, height per widgets, scrolls) | fit (exactly one screen)
    grid: 48                  # columns of the grid: 24 (default) | 36 | 48, for large screens (docs/grid.md §7)
    theme: { skin: neon }     # new: this page's skin instead of the app's (right click the tab)
    widgets:                  # in reading order
      - plugin: glyx.clock
        variant: analog       # default: the manifest's first variant
        x: 0
        y: 0
        cols: 6
        rows: 6
        fixed: true
        style:
          accent: "#e0af68"   # own accent colour; absent = the app's colour
          background: tinted  # card (default) | plain (transparent, no border) | tinted (background tinted with the accent)
          header: false       # hides the title bar; it shows when the mouse is over the widget
          density: compact    # comfortable (default) | compact
          fontSize: large     # small | medium (default) | large
```

**Free grid** ([ui/free-grid-layout.md](ui/free-grid-layout.en.md)).
- Each page is a grid 24 cells across (or 36, 48: the page's `grid`, docs/grid.md §7), rows of 29 px or more, kept in proportion to the cells (docs/grid.md §2.3), gap 14 px; a widget is `x`, `y`, `cols`, `rows` on that grid. There are no more page columns, `span` or `alignBottoms`.
- Widgets never overlap: a widget whose written place overlaps an earlier widget is pushed down, and widgets float up when there is space above. Widgets without `y` are placed, in list order, in the highest place that fits them (from their `x` if given). So hand-written files and imported widgets need no coordinates.
- If `x + cols` exceeds the page's columns, the widget is moved left, with a warning.
- When the window is so narrow that a 6-cell widget is under 220 px, all widgets are stacked in reading order; a page of 36 or 48 columns is first shown on 24 for the time being.
- Click the Glyx logo in the title bar (`title-bar.js watchLogo`) to go to the first page of the profile shown, scrolled to its top. A mini app or the Mini apps grid shown steps behind (the app stays open in its tab), the Gallery and Widget lab close. It does nothing while the layout is edited. Held and dragged, the logo still moves the window.
- The title bar in a narrow window (down to 360 px, the least width): under 600 px *Refresh all* (F5) and *Full screen* (F11) leave it and the logo loses its name; under 440 px the logo goes and the profile's name is cut short; under 400 px *Minimize* goes (the taskbar does it). *Close* always stays in the window. Over a mini app its tab keeps its room and is scrolled into sight; the pages' tabs give way, and under 440 px the profile's button waits on the dashboard.
- A `fit` page: Smart layout rearranges it (without writing the file) when the page opens, when the window is resized and when content changes, so the page is always exactly one screen.

**Height (`rows`).**
- Without `rows` (or `height`): the widget takes the fewest rows that hold its content (`host.resize()`), rounded up to whole rows.
- With a number (2–60): the widget is exactly that many rows tall, the iframe fills it and never scrolls. Smart layout and Fit write `rows` for Auto widgets too, at the size they chose.
- An old `height` in px is still read, converted to the nearest number of rows; saving again turns it into `rows`. An old `width` in px likewise, converted to `cols`.
- On the dashboard, drag the bottom edge to set the number of rows (one row per step, 43 px in a 1280 window, snapping to the nearest height for which the widget has a layout at that width, for example 4 or 8 rather than 6; a widget that declares no sizes snaps to the tiers 2, 4, 8, 16; Alt, or holding the mouse still for 2 seconds during the drag, to drag freely). The card edge follows the mouse px by px; a dashed frame with a size label (for example "6×4 · small", or "fits its content" at exactly the content height) shows where releasing will snap, and releasing midway slides the edge there. The widget becomes *Fixed*, and the widgets around it move as little as possible (Smart layout, tiers keep their place). Double-click the bottom edge to return to *Auto*. While the edge is at another size than the one it would snap to, the frame shows a hint; held still, a line runs around the frame and closes when the 2 seconds are up (`hold-free.js`).
- The ⤢ button next to the minimise button in the app's title bar, or F11 (`title-bar.js`, command `window_action` `fullscreen`): the whole Glyx window covers the full screen. F11 goes round three steps: the window → *full* (the title bar still shown, without minimise and close) → *max* (the title bar hidden too) → the window. In *max* the title bar slides down when the mouse reaches the screen's top edge (or the keyboard's focus goes into it, or one of its menus is open). ⤡, or Esc when no menu, dialog or mini app is open, returns straight to the window from either. Dragging the title bar or the logo does not move the window in full screen: a few pixels off, Windows no longer takes it for full screen and puts the taskbar over its bottom. Not saved; hidden in tray mode. Out of full screen the title bar is shown (pinned to the desktop, `window.mode: widget`, as a card of its own), unless *Auto-hide the title bar* in the ⋯ menu, or Shift+F11, is on (`window.autoHideTitle: true`, kept in glyx.yml): then it lies over the page in every mode but the tray popup, as in *max*, and comes down when the mouse reaches the window's top edge (a 10 px strip, as the window is seldom at the screen's). The window's own buttons (⤢, minimise, close) then stay in the top right corner, smaller (30×24 px each), in a 24 px strip kept for them (`--ctl-strip`, `placeButtons`; the page's top margin reaches 12 px into it, `--ctl-tuck`, so the buttons are midway between the window's edge and the first row of cards) so they cover no button of a card or a mini app; the mouse on them does not bring the title bar down. When the bar comes down it runs on under them and they grow to its height, on its ground, each in its own column so that none slides under the pointer; going from the bar to them keeps it there (`.bar-held`, `watchButtons`). While the title bar is hidden, a mini app, the Mini apps grid, the Gallery and Widget lab take its room too (up to the strip of the buttons, where there is one), and it comes down over them. Both keys work while a card or a mini app has the keyboard as well (the host takes them: `webview_menu.rs`, event `glyx:bar-key`). The page's right-click menu (on its free space) has the window's mode as the ⋯ menu has it (*Keep on top of other apps*, *Pin to desktop*, *Unpin from the desktop*), so the mode changes with the title bar out of sight.
- The ⤡ button in a widget's title bar (`main.js toggleFocus`, *Focus*): the window shrinks to fit that widget exactly, and the widget keeps its size (px, cells, rows) so the plugin keeps its layout; the app's title bar and the other widgets are hidden, and dragging the widget's title bar moves the window. The ⤢ button or Esc returns the window to its old size, place (and maximised state); an Esc that closes something over the widget (a menu, its panel, a dialog) closes that alone. Focus is not saved in `glyx.yml`; while it lasts the page is not rearranged, and a page redraw (config change) leaves Focus first.
- *Full screen* for one widget (`focus.js fillScreen`; every widget's right-click menu, or an action with `fullscreen: true`, as glyx.scene has): the window covers the screen as with F11 and the card fills the window, the same page, not loaded again (`body.focus-full`, the context has `focused`). The card's title shows for a few seconds, then hides, and comes back when the mouse reaches the top edge. Esc (in the widget's page too, except while typing in a field), F11 or the same button goes back; a window that was full screen before stays so. In the tray popup the card only fills the popup. Not saved.
- On the dashboard, drag the **title bar** to move a widget (`main.js dragToMove`). It counts as a drag only once the mouse has moved more than 6 px, and the buttons on the title bar do not start a drag.
  - While dragging, a dashed frame follows the mouse; the left edge snaps to ¼ ⅓ ½ ⅔ ¾ of the page and to the edges of other widgets (Alt to drag freely). The page previews the result of dropping there right away: the dragged widget (faded) sits in the new place, the other widgets slide to theirs; the widget lands exactly where the dashed frame is, and a card already there is pushed down as on a normal page; a Fit screen page stays like that if it still fits the screen, and only when it overflows is it rearranged by Smart layout, with widgets moving as little as possible, as when resizing. A Fixed widget narrower than the column (a 3×2 card in a 6-cell column) can stand alone, with the cell beside it left empty, rather than being sent back to its old place. Dropping saves exactly what is shown. Esc cancels, and everything slides back.
  - **Overflowing the screen on a Fit screen page:** if moving or resizing makes the page longer than one screen, on release Glyx asks *Let it scroll* or *Keep one screen* (`main.js askScroll`). *Let it scroll*: the page becomes `dynamic` (`mode` removed from the page, in the same write as the positions), every widget stays exactly in place, the page can scroll; Undo restores both the positions and `mode: fit`. *Keep one screen*: as before, Smart layout packs the widgets around it to fit. Esc or a click outside: nothing changes.
  - **A `dynamic` page:** the widget lands exactly where dropped, the widgets it overlaps move down, the others float up as in Edit layout.
  - **A `fit` page:** the drop place is the new reading order. Dropping on another widget's place puts it before that widget when dragging up, after it when dragging down. Smart layout rearranges the page and the positions are written to the file.
  - Saved right on drop. The notice has an *Undo* button (6 seconds, kept while the mouse is over it) that puts every widget of the page back. Resizing with the bottom edge also has *Undo*.
  - Dragging is not possible when the window is pinned to the desktop (`window.mode: widget`), or when the page is stacked in one column (tray, narrow window). Merging stacks, moving to another page or arranging the whole page are still done in Edit layout.

**Auto and Fixed (`fixed`).**
- *Auto* (default): ✦ Smart layout and ⇕ Fit may choose the widget's size. The size they choose is written to `rows`/`cols` and the dashboard shows exactly that size; the widget is still Auto, so next time Smart layout can choose again. An Auto widget without `rows` is as tall as its content, measured with the SDK's `measure` command.
- *Fixed*: the size is the user's; moving or resizing other widgets keeps a Fixed widget's size and only moves it. ✦ Smart layout and ⇕ Fit rearrange the whole page and drop Fixed. Choosing a size in the drawer, dragging a card edge in Edit layout, or the bottom edge on the dashboard all make the widget Fixed.
- ⇕ *Fit* (Edit layout): the page fills exactly one screen, with no gaps and no scrolling. The old Smart layout (by content) arranges every widget within the screen's rows (old Fixed sizes are not kept), then each widget stretches down and right into the empty space around it, within the plugin's limits (a plugin with `shapes` takes only one of those shapes). Every widget becomes Auto at its new size. If it cannot fit one screen, it reports so and changes nothing. One Undo restores everything.

**Converting old files.** Files written by columns (`pages[].columns[].widgets[]`) are converted once when the app opens (`settings::upgrade_file`, `config::columns_to_grid`), after a backup like every write:
- Widgets keep their order (left column first, top to bottom), `x` = the column's starting cell (computed as the old dashboard did: S/M/L = 6/8/10 cells, Fill splits the rest, old px values converted to cells), `cols` = its own `cols`, or the column width, or the columns it `span`s.
- A widget with `rows`, `height`, `cols` or `width` set by the user gets `fixed: true`.
- `y` is not written: on the first draw the widgets place themselves as above. `alignBottoms` is dropped.
- Imported files (templates) written by columns are converted the same way before being compared and applied.

**Style.**
- `accent` changes `--accent` / `--accent-soft` of the card and of the iframe.
- `density` sets `html[data-density]` in the iframe. `glyx-sdk.css` has compact versions of `.list`, `.kv`, `.meter`.
- `fontSize` scales the whole plugin page up or down (`zoom` 0.9 / 1 / 1.15).
- The shell sends these values down to the iframe in the `theme` event, so changing style needs no widget reload.

**Variant.**
- The shell sends a `context` event `{ variant, fixed }` before the first refresh.
- The SDK sets `html[data-variant]` (so a variant can be CSS only) and `host.variant` (so the plugin can branch in JS).
- Changing the variant reloads the iframe.

Errors in `variant`, `height`, `rows`, `cols`, `width` or `style` are widget-level errors (§5.1): only that widget is blocked.

---

## 4. Plugin config schema (manifest)

Extends the existing `manifest.config` (DESIGN §4.2). The order of keys in the manifest = the order shown on the form.

### 4.1 Types

| `type` | Value | Form control | Own properties |
|---|---|---|---|
| `string` | string | text input | `placeholder`, `maxLength`, `multiline`, `suggest`, `choices` (`pattern`: planned, not done, the host does not check it) |
| `number` | number | number input (a slider when both `min` and `max` are given: planned, not done) | `min`, `max`, `step`, `unit` |
| `boolean` | bool | switch | |
| `enum` | one value | segmented (≤ 4) / dropdown | `values`, `labels` |
| `enum[]` | several values | checkbox group | `values`, `labels` |
| `string[]` | array of strings | list with add/remove/drag | `maxItems`, `suggest`, `choices` (for each row) |
| `url` / `url[]` | http(s) URL | like string / string[], URL checked | `schemes` (default `["https","http"]`), `suggest`, `choices` |
| `duration` | `30s`, `5m`… | input + suggestions | `min` |
| `color` | `#rrggbb` | color picker | |
| `timezone` | IANA tz | searchable combobox | |
| `secret` | string | password input, the value is never shown again | §6 |
| `list` | array of objects | up to 3 short fields: each item one line under a row of column names; more: each item a summary line, clicked to open a sub-form. Drag the ⠿ handle (or arrow keys) to reorder; the part of `label` in brackets (for example a hint) shows under the list | **`item`**: map field → spec (required) |

`list` has no `item` today (clock `zones`, monitor `targets`), so the form does not know what to build. Declaring `item` is required:

```json
"targets": {
  "type": "list",
  "label": "Targets",
  "default": [],
  "item": {
    "name": { "type": "string", "label": "Name" },
    "url":  { "type": "url", "label": "URL", "required": true }
  }
}
```

### 4.2 Common properties

| Property | Meaning |
|---|---|
| `label` | Label on the form. May be an object `{ "en": "...", "vi": "..." }` |
| `description` | A small caption line under the control |
| `default` | Default value; without it the field is "empty" |
| `required` | When empty, the widget is in the *needs setup* state (§5.3), and `onRefresh` is not called |
| `group` | Group name; fields of the same group sit in one block with a heading. May be `{ "en", "vi" }`; grouping is by the English text, so every field of a group must have the same `en` text |
| `advanced` | Hidden behind "Show advanced" |
| `deprecated` | `true`: no longer on the form; a value an older file has stays valid and untouched. For an option a plugin dropped after a release |
| `retired` | (`enum` only) values still valid in a file but no longer offered on the form, unless the widget has one of them now. For a choice a plugin dropped after a release |
| `device` | `true`: the value belongs to each computer (a drive, a city), kept in `state\device-config.json` by widget id and laid over glyx.yml when config loads, so a dashboard shared through sync does not carry it to another computer (docs/sync.md §6.4). The user can choose the same for any other option with the *Only on this computer* box under the options |
| `when` | Shown only when another field has a value, for example `{ "units": "fahrenheit" }`. An array means one of the values, for example `{ "source": ["all", "topic"] }`. Only equality is supported, no expressions |

`suggest` gives a suggestion box while typing. There is one kind today, `"place"`: from the second character, the app queries Open-Meteo's geocoding and shows up to 8 matching places under the box (name, province, country, in the computer's language). Choosing a place (mouse, or ↑↓ then Enter) fills the box with that place's name and its coordinates into the widget's `latitude`, `longitude` options if it has them. Typing a new name by hand clears those two options, since they belong to the earlier choice. The request goes through `plugin_call` `fetch` on behalf of the widget being edited (`src/place-suggest.js`), so only widgets with `geocoding-api.open-meteo.com` in `net` get suggestions; for the rest the box is plain text. `form.js` makes no network calls itself: the app passes the suggestion function into `renderForm` (the `suggest` parameter). Weather, Weather scene and Air quality use it for `location`.

A second kind, `"feed"`, is for a feed address (`url`, `url[]`): type a site's address (`theverge.com`, `https://vnexpress.net`) and, once typing pauses a moment, the app reads that page and suggests the feeds it links to with `<link rel="alternate" type="application/rss+xml">` (Atom, RDF and JSON Feed too); an address that is a feed already gets no suggestion; a page that links no feed has the usual places tried (`/feed`, `/rss`, `/feed.xml`, `/rss.xml`, `/atom.xml`, `/index.xml`). While it looks, *Looking for feeds on …* shows under the box; when it finds none or cannot open the page, it says so. The page is read by the app (the `feed_find` command, `src-tauri/src/feed_find.rs`), not by the widget: a widget may reach only the hosts of the URLs in its options, and the feed picked becomes one of them. As for an import, the app reads only public HTTPS pages, never an address on the local network. RSS uses it for `feeds`.

A third kind, `"status"`, is for a status page's address (`url`, `url[]`): type a company's name or site (`Zoom`, `zoom.us`) and, once typing pauses, the app asks the places such pages usually are (`status.<site>`, `<name>status.com`, `www.<name>status.com`, `status.<name>.com`, `.io`, `.ai`, `<name>.statuspage.io`) for an Atlassian Statuspage or incident.io summary (`/api/v2/summary.json`), all at once, and suggests each page found once, named as the page names itself without the "Status" around it, at the address it answers at in the end (status.zoom.us sends to www.zoomstatus.com: that one is offered, so the widget reaches it with no redirect). While it looks, *Looking for a status page for …* shows; when it finds none, it says so. The app asks (the `status_find` command, `src-tauri/src/status_find.rs`), public HTTPS only, as `"feed"` does. Service status uses it for `custom`.

A fourth kind, `"server"`, is for a server's address (`url`, including a field of a `list`'s item): as soon as the empty box gets the focus, the app suggests the web servers on this computer (the ports it listens on that answer HTTP, named by the project folder or the program, `http://localhost:5173`) and on its network (the devices already in Windows' ARP table on this computer's /24 whose ports 80, 443, 8080, 8443, 5000, 8006, 3000 or 9000 take a connection, named as the network's DNS names them, else *Router* or the maker; nothing is read from a device, and the network is not swept). It looks once a minute at most (the `server_find` command, `src-tauri/src/server_find.rs`); typing narrows what it found. An address typed without its scheme is offered written out: `http://` for an IP address, `localhost` or a name of the local network (`nas.local`), `https://` for a site. Monitor uses it for its targets' `url`; the pick fills the target's name too (below).

`choices` (`string`, `url`, `string[]`, `url[]`) is a list of ready-made values, each `{ "value", "label", "detail"? }` (`label` and `detail` may be `{ "en", "vi" }`). Clicking into the empty box shows them all under it, with the `detail` and the site of the value; typing narrows them by name, `detail` (in both languages) and value, accents and case aside. Picking one puts its `value` in the box; in a list, one another row holds is not offered again. `suggest`'s suggestions come before the matching `choices`. Unlike `suggest`, `choices` is in the manifest, so the form shows them itself, in the web configurator too. A field of a `list`'s item may have them as well; a choice's `set` (`{ "name": "GitHub" }`) then fills the item's other fields that are still empty, so a name typed by hand stays. RSS uses it for `feeds`: the catalog's feeds, by topic. Service status for `custom`: about 85 more status pages, by topic (AI, work, developer tools, cloud, sites, payments, games), whose names the widget knows. Monitor for its targets' `url`: well-known services and Vietnamese sites, each naming the target.

### 4.3 Label channels

So that a widget's Settings can show "Show in tray / pill" per channel, the manifest declares channels instead of leaving them in `description`:

```json
"permissions": { "label": true },
"labels": { "": "CPU + RAM", "cpu": "CPU", "ram": "RAM" }
```

Channels can also come from config: the key `$config.<list>[].<field>` means each row of the list `<list>` (in the widget's config, or the manifest's default) is a channel, and the channel name is that row's `<field>` value. `glyx.markets` uses `"$config.symbols[].symbol": "Symbol"`, so each ticker has its own label: `label.pills: [markets#FPT, markets#VNINDEX]`.

### 4.4 Display styles and ready-made presets

```json
"variants": {
  "list":      { "label": "List", "description": "Headlines with a thumbnail" },
  "grid":      { "label": "Grid", "description": "Cards with large images" },
  "headlines": { "label": "Headlines", "description": "Titles only" }
},
"presets": [
  { "name": "Tin Việt Nam", "description": "VnExpress and Tuổi Trẻ", "title": "Tin mới", "variant": "grid",
    "config": { "feeds": ["https://vnexpress.net/rss/tin-moi-nhat.rss", "https://tuoitre.vn/rss/tin-moi-nhat.rss"] } }
]
```

- **`variants`**: the key order is the order shown in Settings, and the first key is the default. Each variant needs a `label`.
- **`presets`**: each preset is a preset set of `title` / `variant` / `style` / `config`. Used in two places:
  - The *Templates* section in the drawer: replaces the draft `config`, `variant`, `style` and `title`, saved when the drawer closes.
  - The *Add widget* box (§7.4): adds a new widget from a preset.
- The host checks presets when loading the plugin: the variant must exist, `config` must match the schema. If not, a warning is shown to the plugin author.
- **Text by language:** a variant's `label` / `description`, a preset's `name` / `description` / `title`, channel names in `labels`, plus `label` / `options` of `actions` and `label` / `confirm` of `itemActions` may be a string or `{ "en": "...", "vi": "..." }`; the shell picks by system language like `config` labels. A preset's `title` is saved to `glyx.yml` in the language at the time the widget is added. Search in *Add widget* matches every language of a preset. So may the plugin's own `name` and `description` (since 2026-12-15): a Vietnamese Glyx says *Ghi chú*, and "notes" still finds it (*Add widget*, the Gallery, the command palette).
- An option no longer used can be marked `"deprecated": "<reason>"`. That option is still validated and the plugin can still read it, but the form no longer shows it. Example: RSS's `layout`, replaced by variants.

Built-in today:

| Plugin | Variants | Presets |
|---|---|---|
| glyx.clock | digital, analog, compact | World clock, Asia offices, Desk clock |
| glyx.timer | pomodoro, timer, stopwatch | Pomodoro 25/5, Deep work 50/10, Kitchen timer, Stopwatch |
| glyx.keys | today, week | Key count, Word count, Week of writing, Keys and words |
| glyx.calendar | month, week, day | Holidays (VN), Lịch âm hôm nay |
| glyx.weather | full, week, compact | Hà Nội, TP. Hồ Chí Minh, Hà Nội, 7 days, Đà Nẵng, compact |
| glyx.scene | — | Hà Nội, TP. Hồ Chí Minh |
| glyx.system | bars, graph | — |
| glyx.rss | list, grid, headlines, slides | Tech news, Tin Việt Nam, Thời sự Việt Nam, Chứng khoán, Công nghệ Việt Nam, Thể thao Việt Nam, VnExpress, Vietnam news (English), Developer blogs |
| glyx.hackernews | list, compact | Show HN, Ask HN |
| glyx.markets | list, cards | Crypto, Big tech, Chứng khoán VN, Tỷ giá & vàng |
| glyx.releases | — | Frontend, AI tools |
| glyx.bookmarks | list, grid | — |
| glyx.monitor | — | Public services, Developer services |
| glyx.gold | — | SJC bars, Gold rings |
| glyx.air | — | Hà Nội, TP. Hồ Chí Minh |
| glyx.notes | — | Scratchpad |
| glyx.status | — | AI services, Web developer, Work apps |
| glyx.bank-rates | — | US dollar, Travel in Asia |
| glyx.breaks | — | Stand up every 50 min, Eyes and legs |
| glyx.on-this-day | — | Born on this day, Ngày này năm xưa |
| glyx.picture-of-the-day | — | Astronomy picture, Wikimedia picture |
| glyx.tv | modern, space, wood, silver, mono | — |
| glyx.countdown | — | Tết and holidays (VN), Family dates (lunar), Work week, Exam day |
| glyx.free-games | — | PC games, Every store, Free loot |
| glyx.football | — | Premier League, Vietnam national team, Champions League night |
| cleon.vocab | card, daily, grid, quiz | English A1, English word of the day, English A2 grid, Chinese HSK 1, Chinese HSK 1, traditional, Japanese N5, Japanese N5 self-test, English quick quiz |

The preset names given here are the English `name` (or the only string) in the manifest.

`glyx.rss` has a `source` option: `feeds` (URLs entered by hand, the default), or taken from the list of Vietnamese papers in `plugins/glyx.rss/catalog.js`: `all` (a mix of the latest news), `category` (by category: current affairs, business, sport…), `topic` (by topic: stocks, real estate, football…), `paper` (one paper); or from sites elsewhere (in English), in the catalog too: `world` (by topic: tech, world news, business, science, AI, programming, sports, games), `site` (one site: BBC, The Guardian, The Verge…). `papers` limits it to some Vietnamese papers. The catalog's domains are declared in advance in `permissions.net`.

RSS's *Slides* variant shows one story at a time, with a large full-bleed image, the title over the image, ‹ › buttons and one bar per story, moving on after 8 seconds (grid.md §6). RSS stories are paged: `limit` is the number of stories per page, `pages` the number of pages shown at first (default 3). The pager sits both above and below the list; while there are stories left, the last page has *More stories* to open one more page (the number of stories is still limited by what the feed returns, usually 20–50 per feed). The mode buttons (List/Grid, refresh, hidden stories) are in the top bar. On each load, stories not seen in the previous load (remembered per feed set, up to 400 stories) get an accent dot and are counted in "N new"; clicking it returns to the first page and hides the counter, and the dots stay until the next load or until the story is opened. The first load of a widget marks nothing. Every page is as tall as the tallest one, so paging does not make the widgets below jump. The × button on each story hides it (with *Undo*; "N hidden" opens the list of hidden stories to show them again), and a hidden story makes room for the next one. `mute` hides stories containing given words or phrases, ignoring diacritics and case. Stories with the same title across papers keep only the newest copy, with "+N". Hidden and opened stories (shown faded) are kept in the plugin's storage, shared by every RSS widget, for 30 days.

Each RSS story also has a clock button (*Read later*) and a bookmark (*Save*) next to the × button, shown on hover or when tabbed to, and in the story's right-click menu (in slides and the ticker there is only the menu). "N saved" and "N to read" in the top bar open the lists of saved and read-later stories, including stories that have left the feed; opening a story in Read later marks it read (✓, moved to the end) and it leaves the list by itself after 7 days. These two lists are user data: backed up with `glyx.yml`, never expiring on their own (widget-data.md §7.1, §12.9). `order: newest | shuffle` (default `newest`): `shuffle` shuffles stories by a seed of the widget, keeping the order across loads and restarts; the ⇄ *Reshuffle* button in the top bar makes a new order.

`glyx.hackernews`: opened stories are shown faded in every HN widget (kept 7 days); the bookmark at the end of the meta line saves a story, and "N saved" in the top bar opens the list of saved stories. `order: feed | shuffle` (default `feed`): `shuffle` picks at random among the first 30 stories of the section by the widget's seed, and ⇄ *Reshuffle* changes the order.

`cleon.vocab`: each word is *known* (✓), *learning* (◐) or *new*. The card has two buttons ✓ and ◐ in the top bar (keys `K`, `L`), and a word's right-click menu has both; the *All words* panel filters *All · Learning · New · Known*. The word of the day is chosen from words not yet known (learning or new). With `order: shuffle`, the ⇄ *Reshuffle* button on the card reshuffles and goes to the first word of the new order.

---

## 5. Validation and error reporting

### 5.1 Three levels

| Level | Examples | Handling |
|---|---|---|
| **File** | Broken YAML, `window.opacity: 5`, duplicate id, unknown skin of a page (`pages[].theme.skin`) | Keep the old config; a red banner on the dashboard with line/column, *Open glyx.yml*, *Restore last backup* (the newest that reads, `settings_backups` `valid`) and *Remove the broken part* when Glyx finds a smallest part whose removal lets the rest read (`settings/repair.rs` `config_repair_plan`; never all of `pages`, a page with widgets or a whole widget list). Removing it is a `settings_apply` `remove` like any save: backup first, revision check, asked before comments are lost |
| **Widget** | `limit: "abc"`, `limit: 500` (max 50), a bad URL, a plugin that does not exist | Only that widget shows an error card: `config.limit: must be ≤ 50`, a *Fix in settings* button. Other widgets run normally |
| **Warning** | an unknown key in `config`, a `refresh` below `min` (already raised), a `label` pointing to a widget that does not exist; a value this Glyx version does not know in `theme.preset`, `theme.skin`, `theme.motion`, `window.mode`, `window.backdrop`, `label.overlay.corner`, `detail` (for example `theme.preset: blue`, or a skin from a newer version): the default is used for this run and the file is left as it is (`config.rs` `defaults_for_unknown`) | Blocks nothing. Shown in Settings → Diagnostics and counted on the Settings icon. A warning of an unknown value has *Use default* (`issues.fixes`, `Config::warning_paths`): asked first, then the value is taken out of the file, as a newer Glyx on a computer sharing the file may have written it |

An unknown key in `config` is only a warning, not deleted: a newer plugin version may have renamed the field, and deleting it silently would lose the user's data.

### 5.2 Order in which a widget's config is resolved

```
manifest default  →  value in glyx.yml  →  ${env:…}  →  secret from Credential Manager
        └──────────────── validate against the schema ────────┘  →  host.config()
```

Validation is in Rust (one place). The form in the UI validates again on the client side only to report errors instantly; the result from Rust is final.

### 5.3 Widget states

`ok` · `loading` · `error` (reported by the plugin through `setStatus`) · **`invalid`** (wrong config, §5.1) · **`setup`** (a `required` field or a secret missing). The two new states are set by the host, and the plugin's iframe is not built until `invalid`/`setup` clears, so no resources are spent and the plugin does not have to check for itself.

---

## 6. Secrets

- A `type: "secret"` field is never read from or written to `glyx.yml`. If the file has a raw value there, the host **does not use it** and reports a widget error "a secret must be entered in Settings or use `${env:…}`", so nobody shares a token by accident through a share link.
- Stored in Credential Manager, target `Glyx/<plugin>/<widget id>/<field>`, calling `CredWriteW` / `CredReadW` / `CredDeleteW` directly through the existing `windows` crate (no added `keyring`). The value is stored as UTF-8, at most 2560 bytes.
- A field at the top level of `config`, or a field of a row in a top-level `list` (§6.2), may be a `secret`; deeper than that, the manifest is reported as an error. Only a widget with an `id` in the file can have secrets: the drawer writes `id` before saving, and `secret_set` refuses a widget without an `id`. That way a new widget that happens to get the id of a deleted widget does not inherit its token.
- Deleting a widget from the UI (any `settings_apply` that drops a widget) also deletes its secrets; orphaned secrets (widgets deleted by hand in the file) will be listed in Diagnostics for cleanup (not done).
- The form shows only `••••••  [Change] [Remove]`, and never returns the value to the shell. The `secret_set` IPC goes one way only, into Rust.
- Export / share link / *Edit config* on the web: secrets are not in the file, so they are naturally not exposed. The receiver sees the widget in the `setup` state.
- Both editions (Minimal and Advanced) can enter secrets in widget settings (DESIGN §2 already says "Entered in the app when the widget needs it").

### 6.1 Secrets in the plugin page

The plugin page never holds a secret, so that a plugin (or a library it embeds) cannot send a token anywhere other than the domains the user agreed to.

- `host.config()` returns each set secret as a stand-in `__glyx_secret_<field>__` (`svc::secret::hide`). An unset secret is absent as before, so `if (cfg.token)` still means the same.
- `host.fetch` replaces stand-ins with the secret in the URL (encoded like `encodeURIComponent`), headers and body (`svc::secret::reveal`), right before sending. The request still goes through the allowlist at every hop, so a secret only reaches domains in `net`; after a redirect to another host, only `Accept`, `Accept-Language`, `Content-Type` are still sent.
- Responses (text, final URL, headers) and error messages have secrets replaced back with stand-ins (`svc::secret::redact`), in case an API echoes the request (errors with the URL, debug endpoints). Secrets under 6 characters are not replaced back, since they easily match ordinary text.
- Widget data (`kind: "data"`) joins `{token}` into `source.headers` in the page, so it too only joins the stand-in; the host replaces it when sending.
- The stand-in is the same for every value, so the page does not know a secret has changed. `config.secrets` returns fingerprints of the set secrets (`svc::secret::fingerprint`: SipHash with a random key each time Glyx runs, which cannot be reversed; `""` when there is none); the SDK compares it at every `"config"` refresh and reloads every source when it changes ([widget-data.md](widget-data.en.md) §12.5).
- Limit: the stand-in must stay whole in the string sent. A plugin that transforms the secret itself (Basic auth with `btoa(user + ":" + token)`, HMAC signing) can only transform the stand-in, so that does not work.
- Basic auth is therefore done by the host: `host.fetch(url, { auth: { basic: [user, token] } })` (each part may be a stand-in). The bridge replaces the stand-ins first and then encodes (`net::basic_auth`, RFC 7617) into an `Authorization` header, sent only to the request's host (after a redirect to another host it is dropped like every unsafe header), and the base64 string is also replaced back if the response echoes it. Having both `auth.basic` and an `Authorization` header gives `BAD_ARGS`. Jira Cloud uses this (email + API token). HMAC signing is not available yet.


### 6.2 Secrets in list rows

A list may have a `secret` field in `item` (Agenda's private calendar links: each calendar one link, and the link is a password). The value is not in the file, and does not follow the row's position, but a reference that travels with the row:

- The file has `url: ${secret:<id>}`, `<id>` being 6–32 lowercase letters and digits, created by the form (12 random characters, `crypto.getRandomValues`) when the value is first entered. Credential Manager keeps the value at `Glyx/<plugin>/<widget id>/<list>/<id>`. Reordering or deleting other rows never makes a row take another row's secret.
- `secret_set` accepts the key `<list>/<id>` (`svc::secret::is_row_key`: a list with a secret field, an id of the right form) along with top-level fields. The form sends `null` for the saved secret of a deleted row (or the row's *Remove* button), and drops a deleted row's newly entered secret from the draft before saving. A row deleted by hand in the file leaves an orphaned secret, as in §6.
- `fill` (`svc::secret::fill`): `${secret:<id>}` is read from Credential Manager; if it is not on this computer (a file from another computer), the field is absent, so a `required` field puts the widget in `setup`. `${env:NAME}` works as at the top level. A raw value in the file is rejected as in §6.
- `settings_get` reports the saved `<list>/<id>` keys in `secrets`; deleting a widget deletes them too (`secret_fields`, `delete_removed_secrets`). Import treats a plugin with secrets in rows as a plugin with secrets (changing ids when needed, as in §6).
- The page gets stand-ins by row position, `__glyx_secret_<list>_<i>_<field>__` (`row_stand_in`), the same across runs so a source keyed by it keeps its cache; when the value changes the fingerprint changes and the source reloads (§6.1). A list option with a secret field is locked against `config.patch` and actions (`locked_option`), so the page cannot write a row carrying a value into the file.
- The stand-in is **the whole URL**: when a `host.fetch` URL starts with a stand-in, the value is put in as is (not percent-encoded), and `webcal://` / `webcals://` are read as `https://`. Elsewhere in a URL it is still encoded as in §6.1. The `net` permission `$config.<list>.<field>` is checked against the real value.
- The form on the web (the configurator, which has no `secrets`) only notes "enter in the app"; Settings shows `••••••••  [Change] [Remove]` as in §6, and the list's summary line never shows a secret or its reference.
---

## 7. The Settings interface

### 7.1 Two entry points

| Entry point | Opens |
|---|---|
| The ⚙ button in the title bar, *Open Settings* in the command palette, *Settings* in Glyx's Tasks on the taskbar (link `glyx://settings`, `app_launch.rs` `open_view`, `src/jump-list.js`) | **App settings**: a panel covering the whole window, sections on the left, content on the right |
| The ⋯ button on a widget header → *Settings*, or clicking an error/setup card | **Widget settings**: a drawer on the right, with the dashboard still visible for preview |

### 7.2 App settings

```
┌──────────────┬──────────────────────────────────────────────────────┐
│ General      │ Appearance                                           │
│ Appearance  ◀│                                                      │
│ Dashboard    │ Theme        ( Dark | Light | System )               │
│ Tray & pills │ Accent       [■ #7aa2f7]  ● ● ● ● ●  (5 suggestions) │
│ Plugins   ᴬ  │ Density      ( Comfortable | Compact )               │
│ Privacy      │ Corner radius ──●────── 10 px                        │
│ Data         │ Window opacity ─────────● 100%                       │
│ Diagnostics 2│                                                      │
│ About        │                                         [Open YAML]  │
└──────────────┴──────────────────────────────────────────────────────┘
```

The initial design (the sketch above and the table below); what was actually built is in the *Done* table that follows.

| Section | Content | Written to |
|---|---|---|
| General | Window mode, shortcuts (key capture box), language, start with Windows, pause when hidden | file; autostart → `state/prefs.json` + registry Run |
| Appearance | Theme, accent, density, radius, opacity | file |
| Dashboard | Page list: add/rename/delete/reorder; each page: number and kind of columns, widget list dragged between columns, an *Add widget* button (choose from installed plugins, see description + permissions) | file |
| Tray & pills | Source of the tray icon (dropdown widget#channel), pill list ordered by drag, corner, opacity, hideFullscreen, hideFromCapture, a *Reset pill positions* button | file; reset → `state/overlay.json` |
| Plugins ᴬ | Advanced edition only: Plugin Store, updates, uninstall | — |
| Privacy | Permissions granted to each plugin (revocable), `ai.usage.exact`, `net.lan`, the list of domains each plugin may call | `state/grants.json` |
| Data | Open config folder, Import…, Export `glyx.json`, Copy share link, backup list with *Restore* | — |
| Diagnostics | Errors and warnings of §5.1, orphaned secrets, incompatible plugins | — |
| About | Version, edition, file paths, license | — |

**Done (v0.1, `src/app-settings.js`).** The ⚙ button in the title bar opens a panel covering the whole window. Each section is a page of its own (the left bar picks the page, the open one highlighted); within a page, rows are grouped into cards: name + description on the left, control on the right. Segmented choices have a description that changes with the selected choice.

| Section | Content | Written to |
|---|---|---|
| General | Window mode (Window / Always on top / Desktop widget / Tray popup); Start with Windows; Reopen mini app windows | `/window`; autostart through `app_autostart`, applied at once, not in the file |
| Appearance | Colors: skin ([themes.md](themes.en.md)), *Light or dark* (`theme.preset`: Dark / Light / Same as Windows / By time of day), motion (Full / Still / Off), speed (Relaxed / Normal / Snappy), accent (default per theme, 6 suggested colours, a custom colour), wallpaper (this computer's, not in the file) and an accent taken from the wallpaper. Transparency: background effect (Clear / Blur / Mica / Acrylic), window opacity | `/theme`, `/window` |
| Moments | The moments of the day, one card per moment: time, name, days, the profile and page opened ([profiles.en.md](profiles.en.md) §5), the theme it brings ([moments.md](moments.en.md) §6, `src/moments-settings.js`); saved with the panel's *Save* | `/moments` |
| Tray & pills | One page of two parts (`src/tray-settings.js` `labelPage`), each under its name: *Tray icon*, then *Pills*. A link to the old `pills` page opens this one at Pills (`app-settings.js` `MOVED`). **Tray icon:** at the top, an enlarged end of the taskbar: the Glyx icon as Windows receives it (text, `%` dropped beyond 2 characters, a bar coloured by level) and its tooltip, with real values from `label_shown`; *None* gives the plain Glyx icon. Below that is *Value in the tray*. A change shows at once on the real tray, before the file is written. **Pills:** at the top, a scaled-down screen: pills stacked from the starting corner, each with the real value it shows (`label_shown`: large text and a sub-line, or rows of name/bar/value/note) by detail level and opacity, as blocks when there is no value yet; click a corner to change the starting corner. The pill list (number, source + detail level, up/down, delete; *+ Add a pill…* picks the source directly); *Style* (default detail level, starting corner, opacity, hideFullscreen, hideFromCapture) shows only when there are pills. The image is refreshed every 2 seconds while the page is open | `/label` |
| Pet | Which pet lives on the dashboard, picked from an album of cards (*None*, each installed pet with its preview, *More in the Gallery*), and its options ([extension-kinds.md](extension-kinds.en.md) §4, `src/pet-settings.js` `petPage`). Saved with Save | `/pet` |
| Assistant | The assistant: on or off, AI, keys, the widgets it may read ([assistant.md](assistant.en.md), `src/pet-settings.js` `assistantPage`). Saved with Save | `/assistant` |
| Services & commands | The plugins' services (on, configure, off), the list of commands and how to call them; which plugin may run another's commands is only a line leading to *Permissions › Commands*, not listed twice ([extension-kinds.md](extension-kinds.en.md) §5, `src/plugins-settings.js`); saved with its own *Apply* button, at once | `/services` |
| Permissions | One page of tabs (`src/access-settings.js` `permissionsPage`): *Overview* (a table, a plugin a row and a kind of permission a column; a column's name opens its tab; under it, the plugin picked), *Local network* (this computer's Send on LAN, devices, the `lan` and `net.lan` permissions), *Keyboard*, *What is playing*, *Clipboard*, *Commands*. The tab open is kept when the page is drawn again; a link to an old page (`lan`, `keys`…) opens its tab. Switches write at once ([lan-drop.md](lan-drop.en.md) §6.3 to §6.5) | `state/` (`access_cmd.rs`) |
| Gallery | Templates / Widgets, each line with *Browse*: closes Settings (like *Cancel*) then opens the gallery at the right tab ([DESIGN.md](DESIGN.en.md) §9) | — |
| Diagnostics | File errors (with *Remove the broken part*, *Restore last backup*, *Open glyx.yml*, §5.1), blocked widgets (with *Open settings* and *Remove*, with Undo for a widget on a page), warnings (with *Use default* for an unknown value), third-party plugins asking to take over the data of an old id (`formerly`, *Allow* → `data_adopt`); the number of issues shows in the left bar | — |
| Widget data | *Where your things are* (`src/data-overview.js`): a map whose boxes open the config file (*Open file*), the config and data folders, *Change…* / *Use default* (§2.1, `storage_move`, restart), a read-only data folder (*Retry* / *Use default folder*, `data_folder`), `data.bak-<ts>` (*Put back…* / *Delete*, `data_restore_old`); *Widget data* (*Export…* / *Import…*: `data_export`, `data_import_pick`; *Merge…*: `storage_merge_key`) and *Clean up* (`storage_info` / `storage_clean`, `widget_restore`) | — |
| Backup | How the backups stand (the newest, *Automatic*: `data_backup`, *Back up now*), where they are kept (this computer, another disk, off this computer through sync) and *Restore* in tabs: *Data*, *Config* (`settings_backups`, `settings_restore_preview`, `settings_restore` with `mode` `data` / `config`), *Off this computer*; *Sealed data*, folded (`src/data-backups.js`, `src/data-seals.js`) | restoring glyx.yml: backs up the current file then overwrites it, merging data if chosen |
| Sync | [sync.en.md](sync.en.md) §10 (`src/sync-settings.js`, `src/sync-setup.js`, `src/sync-data.js`) | `state/sync.json` |
| Gallery › Catalogs | glyx.org (fixed) and the catalogs added on this computer: name, URL, *Signed* / *Not signed* / read error, *Remove*; *Add catalog…* (URL, public key for a signed catalog). Written at once, without waiting for *Save* ([catalogs.md](catalogs.en.md)) | `state/prefs.json` (`catalogs`) |
| About & updates | Version, *Check now*, *Update & restart* with a progress bar, *Check automatically* ([updates.md](updates.en.md)); updates for the widgets and mini apps installed ([catalogs.md §8](catalogs.en.md)); *Feedback* ([feedback.md](feedback.en.md)); *For widget makers*: the *Developer mode* switch (the Widget lab here and in a widget's menu, DevTools in every window: `developer.rs`), and *Widget lab* while it is on | `state/prefs.json` (`autoUpdateCheck`, `developer`) |

- Theme and opacity show as soon as they are chosen; *Cancel* restores them. Everything else on the *Preferences* pages is written only on *Save*; *Save* is enabled only when something changed, and the panel footer says *Unsaved changes*. Only the parts that really changed are written, so default values are not written into the file needlessly.
- What is written at once, without *Save* (mostly this computer's own: Start with Windows, Reopen mini app windows, the wallpaper, Check automatically, Developer mode, Backup's *Automatic*, the permission and LAN switches), carries the *Applies now* tag. On the pages where nothing waits for *Save* (Gallery, Permissions, Sync, Backup, Widget data, Diagnostics, About & updates; Services & commands has a service's own *Apply* button), the footer says so instead of speaking of *Save* (`app-settings.js` `AT_ONCE`).
- Label sources come from `manifest.labels` (§4.3) of widgets with the `label` permission. Sources written as a plugin id (`glyx.weather`) are still understood and kept verbatim if unchanged. Choosing a widget with no `id` in the file writes its `id` along with it.
- The order of pages in the left bar (`src/app-settings.js` `sections`), 14 pages in 4 groups with a hairline between them, so the whole list fits a window 700 px tall: General, Appearance, Moments, Tray & pills, Pet, Assistant (what is yours); Gallery, Services & commands, Permissions (what you add and what it may do); Sync, Backup, Widget data (your data); Diagnostics, About & updates. The search is in the middle of the bar at the top. Until 2026-12-15 there were 19: Tray icon and Pills apart, Plugins, six Permissions pages, Gallery in a *Get more* group.
- **Words** (made one on 2026-12-15, in both languages; one meaning each):
  - **Skin** is the whole look (Glyx, Paper, Neon…), the Gallery's *Skins* tab too; **Light or dark** (*Sáng hoặc tối*) is its scheme (`theme.preset`). *Theme* (*Chủ đề*) no longer names either.
  - **Plugin** is anything installed: a widget, a mini app, a pet, a service. **Services & commands** (*Dịch vụ & lệnh*) is what runs without a card: the Settings page and the Gallery tab carry that name. Vietnamese keeps *gói* for data packs (`Downloaded packs`) only, never for a plugin, the host's words included (`locales/vi/host.js`).
  - *Tuỳ chọn* is only a widget's *Options* tab. The ⋯ buttons (title bar, card, mini app) are *More* / *Xem thêm*, a mini app's menu *Thao tác cho {name}*; the drawer's footer button *Actions* / *Thao tác*.
  - Vietnamese calls the desktop *màn hình nền*; *dashboard* stays.
  - *Permissions › Overview*'s table: the `net.lan` column is *Devices on the network* (*Thiết bị trong mạng*, as that part of the Local network tab is named), the `lan` column *Send and receive on LAN* (*Gửi và nhận trong LAN*), not the Send on LAN plugin's name; the last column and the line under the table are *Built in* (*Quyền cố định*): what goes with the plugin, taken back only by removing it.
  - The drawer's section names and a plugin's option groups are in sentence case, as App settings' are, not capitals; every fold (`<details>`: Only on this computer, More sizes) opens with a folded group's chevron (`.as-chev`), not the browser's triangle.
  - A plugin's name by language: `name` (and `description`) in a manifest takes `{ en, vi }` as a preset's name does, so the built-in plugins have Vietnamese names: *Nghỉ giải lao*, *Ghi chú*, *Gửi trong LAN*, *Lịch âm* (its mini app's name). Proper names stay (GitHub, Jira, RSS, TV, Authenticator). The built-in plugins' descriptions have a Vietnamese text too, and a short line (`summary`) for cards, the whole of it in About.
- Not done: shortcuts, language, app-wide density/radius, Privacy. Import/Export is only for widget data now (`.glyx.json` bundles); exporting glyx.yml on its own and *Copy share link* are not there yet.

### 7.3 Widget settings

```
                               ┌─ [◎] Tech news ─────────────────── ✕ ┐
                               │      RSS · glyx.rss                 │
                               │ [Options] Appearance Layout Tray & pills About │
                               ├─────────────────────────────────────┤
                               │ ┌ ▤ Start from a template      ▾ ┐ │
                               │ └ 9 ready-made setups           ┘ │
                               │ Title                               │
                               │  [Tech news                      ]  │
                               │ Feed URLs                           │
                               │  [https://hnrss.org/frontpage ] ↑ ✕ │
                               │  [https://www.theverge.com/...] ↑ ✕ │
                               │  + Add URL                          │
                               │ Show images                    [●]  │
                               │ Refresh every            [15m    ]  │
                               ├─────────────────────────────────────┤
                               │ [Actions ▾]           [Cancel][Save]│
                               └─────────────────────────────────────┘

  Appearance: DISPLAY (variant cards) · CARD: Accent (app colour, 6 colours, custom),
              Background (Card|Plain|Tinted), Title bar (Always|On hover),
              Density, Text size: labels on the left, buttons on the right
  Layout:     SIZE: two switches first, at a fixed height whatever the widget: Fixed size (off = Auto, fits its
              content; with size limits), Stack with <the widget before it in glyx.yml> (one shared cell,
              as wide as that widget). Then the line "Now 6×4 small, fixed. Shows 5 of 7 items." (its real place
              on the dashboard and how much content shows), then the size tiles, as tall as the widget's layout.
  Tray & pills: only when the plugin has the label permission: one line per channel, Tray | Pill switches
  About:      description, plugin + version, plugin id, widget id, data sources (credit), every permission in words (domains follow the draft config)
  Actions ▾:  Duplicate · Move to page › <other pages> · Turn off / Turn on · Remove
```

- **Size:** the plugin's three main layouts (*Standard*, *Medium*, *Minimal*; manifest `size.layouts`, [widget-sizes.md](widget-sizes.en.md) §3.6) come first, the other sizes grouped under *More sizes*, and last *Custom size*, where any size (cells × rows) within the plugin's limits is typed. Each size is a tile with the widget really running at that size, scaled down to fit the tile; sizes of the same height share a row and the same scale, so their widths can be compared. Choosing a size makes the widget *Fixed*, and the dashboard shows the new place at once: other widgets move as little as possible by Smart layout, compared with when the drawer opened (changing only when they must make room). The new place is written on *Save*; *Cancel* restores it.
- **Tabs:** the tabs share the width equally, instead of one long scrolling page; the open tab is remembered (localStorage) for next time. If a plugin option has an error, the *Options* tab has a red dot. Templates fold into a box at the top of *Options*; once one is applied, the box shows the template's name until the drawer closes.
- **Live preview:** each valid change on the form sends `settings_preview` (§8). The widget rebuilds with the draft config at once, before the file is written. An option's error shows under it, but not while it is being typed in: `zoom.us` is no URL yet, and a suggestion may still come. A new error there waits until the user leaves the field; one already shown follows the typing and goes once it is fixed (form.js `setErrors`).
- **Cancel / Save:** every change shows on the dashboard at once (a preview, not written). The drawer footer has *Cancel* and *Save*, like App settings.

  | Situation | Save | ✕ / Esc | Click outside |
  |---|---|---|---|
  | Just opened, nothing changed | dimmed | closes | closes |
  | Changed | lit: writes then closes (Ctrl+S) | like *Cancel*: drops changes, closes | does not close, the *Save* button shakes slightly as a reminder |

  If an option still needs fixing (a wrong refresh interval), *Save* does not close the drawer but points to the error. Opening another widget's settings while there are changes saves them first. The drawer footer used to be *Revert* / *Done* and every way of closing saved: *Revert* was there right after opening with nothing done, and ✕ saved, the opposite of App settings and Edit layout.
- **Tray & pills (Show outside the dashboard):** from `manifest.labels` (including channels generated from config, following the draft config), one line per channel with *Tray* and *Pill* switches. Turning on/off shows at once through `settings_preview_label`, and *Cancel* restores; *Save* writes `label.tray` / `label.pills`, and also writes the widget's `id` if it has none. The tray holds only one value, so turning it on here replaces the old source (the tab says what it currently is). Order, detail level and pill style stay in App settings › Tray & pills.
- **Permissions:** read-only. With `net: ["$config.feeds"]` it lists the domains computed from the draft config, so the user sees that adding a new feed lets the widget call that extra domain.
- **Actions:** a menu opening above the button, grouping actions on the whole widget. Each action saves the changes pending in the drawer, then closes the drawer. *Remove* is a button of its own beside it, not in the menu.
  - *Duplicate:* inserts a copy (with the draft changes, a new `id` `<plugin>-<n>`, without `stack`/`hidden`/`y`) right after the widget in the list, after the widgets of the same stack; the copy takes the first place that fits, then its settings open. Secrets cannot be copied (Settings cannot read them back), so the user is told to enter them again.
  - *Move to page:* moves the widget to the end of the other page's list with a `move` patch, dropping `y` so it takes the first place that fits. Writes `id` if missing so that the tray, pills and secrets still find it; leaves the stack (a stack left with one widget loses its name).
  - *Turn off / Turn on:* writes or removes `hidden: true` (§3.2). A turned-off widget builds no iframe, does not refresh, and does not count toward the `keys` permission; the dashboard skips it. Edit layout still draws it, faded, with a dashed border, an *Off* label and a *Turn on* button.
- **Remove** (beside *Actions*): asks for confirmation in the footer, saying more if the widget has secrets.

### 7.4 Adding a widget

The **+** button in the title bar (after the Mini apps button; formerly a *+ Add widget* row at the end of the page, taking up a page row) opens one screen for every widget, installed or from the gallery on glyx.org (`pickWidget` in `src/settings.js`; mockup `docs/ui/add-widget.html`).
- On the left are the categories, with the number of plugins in each; the category chosen last time is remembered in `localStorage`. At the bottom (*More in the Gallery*) are *Page templates* and *More widgets*, which open the Gallery at that tab.
- On the right are cards, one per plugin, in the same card style as the Gallery:
  - At the top is a preview: the plugin really running (a lab instance, `previewCard` of `src/lab.js`) at the size of its own closest to a 16:10 frame, scaled down, not clickable. A card builds its preview only when scrolled to.
  - Name, category, description, and a source line: *Installed*, *Installed · N setups from glyx.org*, or *Not installed · … is on glyx.org*.
  - Ready-made setups as chips: the plugin's presets (§4.4) and the gallery's widgets for that plugin (marked ◆). Hovering a chip changes the preview: a preset runs for real with its options (`lab_open` with `config`), a gallery widget uses a screenshot. Clicking a chip adds that setup; *Add* adds it with default options.
  - A gallery widget is read through `gallery_widget` and added like a preset (through the size step, onto the right page). It is checked like an import: reading environment variables is rejected; pointing at the local network opens the import confirmation dialog to warn.
  - A plugin not installed yet (only on the gallery) has an *Install…* button, which opens the package install confirmation as in the Gallery. An edition without Advanced says *Needs Glyx Advanced*.
- *On other pages* (in the list on the left, when there are any) lists the widgets of the other pages, by page and, with two profiles or more, its profile first; *Show here too* places that widget on this page as well, written `use: <its id>`, the same card with its options and data (docs/profiles.md §6.3, `src/widget-again.js`). Its drawer says *Also on …*; its size and place are its own, and *Remove* takes it off this page only.
- An *All / Installed / From glyx.org* filter next to the search box. The search box (key `/`) filters by name, description and setup names.
- The catalog is read once per app run (`loadCatalog` in `src/gallery.js`). If glyx.org cannot be reached, the installed widgets still show.
- The manifest declares two optional fields:
  - `icon`: the name of a built-in icon (`clock`, `calendar`, `hourglass`, `rss`, `flame`, `tag`, `news`, `chart`, `cloud-sun`, `cpu`, `pulse`, `keyboard`, `sparkle`, `chat`, `bookmark`, `checklist`; these are the `w-<name>` symbols in `src/index.html`), or an emoji. Without it, the first letter of the name is used.
  - `category`: `time`, `news`, `data` (markets and weather), `system` (system and AI) or `productivity`. Any other value or none goes to *Other*.
- The next step chooses the size (`src/add-size.js`): the plugin's sizes on the 24-cell grid, with the widget running at the selected size; the default is the plugin's `size.default`. Choosing another size makes the widget *Fixed*.
- Once chosen, the widget is inserted at the end of the page's list with a new `id` (`<plugin-short>-<n>`), without `y` so it takes the first place that fits, and that is all: its title is the plugin's name (or the setup's), its options the defaults, and nothing more is asked.
- Only a widget left in the *setup* state, a `required` field empty (for example monitor needing a target) or a secret missing, opens its settings drawer right after the dashboard reloads, at the *Options* tab and that field, so it is filled in right away; closing the drawer before filling it keeps the widget in the *setup* state.

### 7.5 Edit layout

The *Edit layout* button in the title bar turns on arranging mode right on the dashboard (`src/layout-edit.js`). There is no need to open App settings to arrange things.

- **Widgets** show as light cards, with no iframe, placed on the 24-cell grid (shown faintly behind) exactly as on the dashboard. So drag and drop is smooth and no plugin has to reload before saving.
- **Drag and drop with pointer events**, not HTML5 drag and drop: WebView2 hands HTML5 drags to Tauri's file drop handler, so those events never reach the page. `dragDropEnabled` is also turned off in `tauri.conf.json`.
  - Drag a card anywhere: the left edge snaps to the edges of other cards and to ¼ ⅓ ½ ⅔ ¾ of the page (an accent vertical line), Alt to drag freely. A dashed frame shows where it will drop; overlapped cards move down and every card floats up, during the drag itself. Dragging close to the top/bottom edge scrolls the page.
  - Drop onto the middle of another card to stack (§13.22 of widget-architecture.md); drop onto a tab to move the widget to that page (into the first place that fits).
  - Drag the **right edge** or **bottom edge** of a card to set `cols` / `rows` (within the widget's `min`–`max`; width and height snap to the nearest size for which the widget has a layout; a widget that declares no sizes snaps widths to 6, 8, 12, 16, 18, 24 cells and heights to the tiers 2, 4, 8, 16; Alt, or holding the mouse still for 2 seconds during the drag, to drag freely): the card becomes *Fixed*. The edge follows the mouse, and a dashed frame with a size label shows where releasing will snap. Double-click the edge to return to *Auto*.
  - The *Auto* / *Fixed* label on each card: click to toggle.
  - Esc cancels a drag in progress. Keyboard: Alt+arrow moves a card by one cell or one row.
- **Grid** sets the columns of the page being edited (`grid`: 24, 36 or 48); its menu says how many px a 6×4 card is on each, and dims the ones this window is too narrow for. More columns: the cards get smaller and none moves. Fewer, with no room left: the page is laid out again, the cards keeping their sizes (docs/grid.md §7). While the pages of a profile have different grids, the menu says cards change size from tab to tab and offers *Use {n} columns on every page*: it says beforehand how many pages change and how many are laid out again, is one Undo step for all, and is written only on *Done*. A new page takes the grid of the page shown. *Grid…* in a tab's right-click menu opens Edit layout on that page with this menu open.
- **Dynamic / Fit screen** sets the `mode` of the page being edited. Fit screen has an "end of screen" line and runs Smart layout at once.
- **✦ Smart layout** arranges the whole page to fill the screen with the size tiers ([widget-sizes.md](widget-sizes.en.md) §3.1; `smart-layout.js tierLayout`), every widget, Fixed ones included (old Fixed sizes are not kept). As many widgets as possible get medium (6×8, 12×4 or 24×2), more important widgets first (`size.priority`: clock, calendar, timer are 3; default 2; news, markets, todo… are 1; ties go by reading order); the rest get small (6×4, 12×2). A widget with no medium shape but larger shapes (TV: 6×4, 12×8, 12×16) takes the smallest of those instead of medium (TV 12×8), if the page has room. If everything at small still does not fit, the least important widget goes down to tiny then mini, one tier at a time, largest widget first; a Dynamic page does not go below small but grows by one screen (four at most). Widgets take only shapes for which the plugin has a layout. Then the widgets stretch into the remaining space as with ⇕ Fit: first up to a larger shape the plugin has, then further but only within the width class × height class of a shape the plugin has (widget-sizes.md §3.3; widgets that declare no shapes stretch freely); what cannot be filled stays empty, rather than stretching a 6×4 TV into a 6×16 column. After that every widget is Auto. Switching a page to Fit screen runs Smart layout the same way. When done it reports the number of rows, which widgets have content cut off, the number of hidden items and the percentage of empty space. It can be undone like any change.
- **Undo / Redo** (Ctrl+Z, Ctrl+Y) for every change in the editing session.
- **Pages:** click to open, double-click to rename, drag a tab to reorder, × to delete (asking again if the page still has widgets), *+ Page* to add. Outside Edit layout, the header always shows the page tabs with a `+` button: clicking it adds an empty page (`widgets: []`) at the end right away, opens it and lets you name it; double-click a tab to rename it. These two actions save straight to `glyx.yml` (`insert /pages/-`, `set /pages/<i>/name`).
- **Adding / removing widgets:** *+ Add widget* (blank or from a preset) and × on the card. Changes stay in the draft until *Done* is clicked.
- **Saving:** *Done* sends exactly one `set /pages` op, every widget with `x`, `y`, `cols` (and `rows`, `fixed` when present). *Cancel* asks again if there are changes, then drops them all.
- **Stable ids (§3.3):** before writing, the editor recomputes generated ids. A widget whose id would change because the order changed (for example `rss-2` becoming `rss-1`) gets its old `id` written into the file, so pills, secrets and storage do not point to the wrong widget.

### 7.6 The Minimal edition

Proposed change from DESIGN §2: **both editions have App settings and Widget settings in the app**. Reasons: the form generated from the schema is the same module as the web configurator (S4), adding it to the shell costs little (estimated < 15 KB of JS), and making users open a browser just to change the weather city is too heavy. The only difference left between the two editions is the Plugin Store / third-party plugins. The web configurator remains the main path for the first time (templates, catalog feed).

---

## 8. Write path and IPC

### 8.1 Commands

| Command | In | Out |
|---|---|---|
| `settings_get` | — | `{ rev, path, format: "yaml" \| "json", config, parseError, widgetIds, trashed, adopt, secrets: { <widgetId>: [saved fields] }, plugins: { <id> → manifest }, issues: { error, warnings, blocked }, commentsWillBeLost }`. `config` is the file as it would be written (columns converted to the grid, retired plugins replaced by new ones), not the running config; secrets have only field names, never values |
| `settings_head` | — | `settings_get` without `secrets`, `plugins`, `adopt`, `issues`: the file, `rev` and widget ids, for small writes (dragging a card, the theme button), without reading Credential Manager or manifests |
| `plugin_manifests` | — | `{ <id> → manifest }` of every installed plugin, from the running config, reading no file: for the launcher, the palette and the jump list |
| `settings_preview` | `{ widgetId, config }`, `config: null` to return to the saved config | `{ applied, errors, missing, warnings, hosts }`. The draft config is used (for exactly one instance, in memory) only when there are no errors and nothing is missing; widget state written during the preview sits in a draft layer, dropped when the preview ends |
| `settings_preview_label` | `{ label }` (a draft `label:`), `null` to return to the saved one | The list of new instances that must run to have labels; the tray and pills change at once, without writing the file (the *Tray & pills* page) |
| `label_shown` | — | `{ tray, pills: { <source> → label } }`: what the tray and each pill are showing, by the running route (including the `settings_preview_label` draft); `null` when the widget has not sent a label yet. Settings › Tray & pills draws its pictures from this |
| `settings_apply` | `{ rev, ops: Patch[], dropComments?, quick? }` | `{ rev, issues }`, or the error `CONFLICT` (the file changed on disk), `COMMENTS_WOULD_BE_LOST` (writing would lose comments; `dropComments` to agree, `"always"` to remember), `INVALID` (broken file, or an invalid result) |
| `secret_set` | `{ widgetId, values: { <field>: string \| null } }`, `null` deletes; `widgetId` may also be `@pet`, `@assistant` or `@svc:<plugin>` | `null`; config reloads |
| `app_autostart` | `{ enable? }`; without `enable` it only reads | `bool`, whether it is on (registry Run through `tauri-plugin-autostart`, not in the file) |

`Patch` follows a reduced JSON Patch (`settings/patch.rs`): `{ op: "set" | "insert" | "remove" | "move", path: "/pages/0/widgets/2/config/limit", value?, from? }`; `move` needs `from`, `insert` also takes `duplicateOf` (the widget is a copy of that other widget, widget-data.md §5.4). The UI never sends the whole file; it sends the changes.

### 8.2 Writing the file

```
settings_apply(rev, ops)
  ├─ read the file again from disk → hash ≠ rev ?  → CONFLICT (the user just edited the file in an editor)
  ├─ apply ops to the in-memory Value → validate (§5)  → file-level error? → INVALID, nothing written
  ├─ write:  file → glyx.yml.bak + backup\glyx-<ts>.yml ; write glyx.tmp ; rename over (atomic)
  ├─ mark "this write was made by the app" so the watcher ignores its own event
  └─ reload → send the diff to the shell
```

- **CONFLICT**: the UI reloads `settings_get`, reapplies pending changes onto the new version if they do not touch the same path, and asks the user if they do.
- **Comments in YAML (Q3).** `yaml_serde` (formerly `serde_yaml_ng`) does not keep comments. The approach in v1:
  1. The first write from the UI to a file with comments the user wrote (other than the sample header): a dialog *"Saving from Settings removes the comments in glyx.yml. The current version is kept in glyx.yml.bak."* with *Save anyway* / *Open file instead* / a *Don't ask again* tick (→ `state/prefs.json`).
  2. Write back in a fixed key order (struct order, `config` in manifest order) so diffs between writes stay small.
  3. The `ops` interface allows replacing this later with a format-preserving writer (editing exactly the text span of a path) with no change to the UI.

### 8.3 Reload by diff

Today a reload rebuilds the whole page. Change to: the host compares old/new instances by instance id (§3.3):

| Change | What the shell does |
|---|---|
| Only `config` / `refresh` | Sends a `config` event into the running iframe; the SDK calls `onRefresh("config")`. The iframe is not rebuilt |
| `title`, `height`, `collapsed` | Edits the header DOM / height |
| Add, remove, move, change `plugin` | Builds/removes exactly that element; a moved widget keeps its iframe (node move) if the WebView allows it, otherwise it is rebuilt |
| `theme` | The `theme` event as now |
| `window`, `label` | As now (`apply_mode`, `label.reconfigure`) |

Goal: saving one field in Settings → the widget updates in < 200 ms, without the whole dashboard flashing.

---

## 9. Plugins editing their own config (later, Phase 2)

Some widgets want quick actions right on the widget (clock adding a time zone, RSS switching List/Grid). Proposal: `host.config.update(partial)`:

- Edits only that instance's own `config`, only keys with `"inline": true` in the manifest.
- Goes through `settings_apply` itself (validate, backup, conflict), limited to once per 2 s.
- No new permission needed, since it does not go beyond the instance; but `url`/`url[]` fields used in `$config.*` cannot be edited, since that would let the plugin widen its own network allowlist.

Not done in Phase 1: no widget needs it yet, and everything can already be done through the settings drawer.

---

## 10. Changes from the current code

> The plan at the time of the draft, kept as history. Most of it is done; `version`, `general`, `theme.density/radius`, the `$schema` modeline and JSON Schema (step 7) are still not (§3.1, §3.5).

| Place | Work |
|---|---|
| `config.rs` | Add `version`, `general`, `theme.density/radius`, `WidgetCfg.collapsed/hidden`, `height: "auto"`. Split validation into file / widget / warning levels. Atomic writes + rotating backups. A flag to skip watcher events for the app's own writes |
| `state.rs` | Instance id from `id` or `<plugin>-<n>` instead of `p{}c{}w{}`. Validate `config` against the schema, producing `invalid`/`setup` states. Diff instances on reload |
| `plugins.rs` | Parse a typed `config` schema (`item`, `when`, `group`…) instead of a raw `Map<String, Value>`; `labels` |
| new `settings/` | `settings_get/preview/preview_label/apply`, `secret_set`, `app_autostart`, applying `Patch` |
| new `svc/secret.rs` | Credential Manager through the `windows` crate, target `Glyx/<plugin>/<id>/<field>`; `fill()` fills secrets and `${env:NAME}` before checking the schema |
| `label.rs`, `overlay.rs` | Read/write `state/overlay.json` instead of `data/overlay.json` (migrated once) |
| `src/` shell | App settings panel, Widget settings drawer, Edit layout, a shared form renderer (`src/form.js`, imported as the same file by the web configurator) |
| built-in manifests | `list` gets `item` (clock `zones`, monitor `targets`), `labels` added for system/ai-usage/weather, bilingual `label` |
| `sample.glyx.yml` | Add `version: 1`, the `$schema` modeline, remove extra comments |
| DESIGN.md | §2 edition table (§7.6 here), §5 drop `window.position/size`, §6 add `state/prefs.json`, `state/overlay.json`, `backup/`; Q3 points to §8.2 |

### Proposed order of work

1. Stable widget ids + schema validation + `invalid`/`setup` states (the base for everything after).
2. `settings_get/apply` + atomic writes/backups/conflicts.
3. Widget settings drawer + form renderer + preview.
4. ~~App settings~~ (main part done, §7.2).
5. Secrets (Credential Manager) + `${env:}`.
6. Reload by diff. ~~Drag-and-drop Edit layout~~ (done, §7.5).
7. JSON Schema + modeline.

---

## 11. Open questions

| # | Question | Proposed default |
|---|---|---|
| C1 | Does the Minimal edition have Settings in the app (§7.6)? | Yes |
| C2 | Is a comment-preserving YAML writer needed in v1? | No; a warning dialog + backup, with the `ops` interface for replacing it later |
| C3 | Is KV storage (`data/<plugin>.json`) split per instance? Two RSS widgets share it today | Yes, once ids are stable: key `<plugin>/<widget id>`; plugins still call `storage.get(k)` as before |
| C4 | Does `language` also translate the `label` in third-party plugin manifests? | Yes if the plugin provides a multilingual object, otherwise the original string is used |
| C5 | Allow several config files (profiles: work/home)? | Later. Could be done with `include:` or by choosing a file from the tray menu |
