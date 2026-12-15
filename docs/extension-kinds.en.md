# Product kinds and the role of Glyx

> Status: **Direction settled, mostly done** (2026-11-10 → 11-12, details in §8): `contributes` in the manifest (`apiVersion` 3), Mini App (screen in `page` and `window`, launcher, `apps:` in `glyx.yml`), Pet in the dashboard (Beagle in the Gallery), Assistant (built in), Plugin (command palette, `commands`, `services`, `events`, `host.commands.run`), package themes, the Gallery by kind. **Not done:** `accounts`. · Related: [DESIGN.md](DESIGN.en.md) §1 (goals), §4 (plugin model), §13.1 (tray, pill), [widget-architecture.md](widget-architecture.en.md) §6 (display modes), [themes.md](themes.en.md), [packs.md](packs.en.md), [catalogs.md](catalogs.en.md).

## 1. The problem

Today Glyx has one sentence: *"Every widget is a plugin"* (DESIGN.md, top of the file). The two words point to the same thing, so the app and the docs both mix them up:

- The Gallery calls a code package **"Widget sources"**, Add widget calls it a widget, Rust calls it a plugin.
- Something that is not a card (Beagle, a dog to play with) still has to be made a widget, take a cell, and sit between Weather and Jira.
- Things that need a large screen (learning vocabulary, watching TV, long notes) are squeezed into `panel`, an overlay of 12 × 14 cells inside the dashboard.
- Things with no interface (a shared Jira account, a command, a background task) have nowhere to belong.

We need a set of **kinds** users can understand: *what* they are getting, *where* it lives, and *what it does for them*. From that, the role of Glyx has to be restated too.

## 2. The kinds

A **package** (a `.zip` with `manifest.json`, installed with `glyx://install`, listed in a catalog) is the technical unit. Users do not see packages. They see the **things** a package brings, and each thing belongs to exactly one kind:

| Kind | What it is | Where | When it runs | Examples |
|---|---|---|---|---|
| **Widget** | A small card to *glance at*, placed on a page | A cell on the grid; pill and tray when it publishes a label | While its page is open, or while it is publishing a pill | Weather, Markets, CI status, Clock |
| **Mini App** | **Widget + its own screen**: a card to glance at; click it to open it and *use* it | A card on the grid; the screen fills a page or its own window | The card runs like a widget; the screen runs when the user opens it and stops when closed | Vocab (today's word card, opens for review), TV, Notes |
| **Pet** | A *character* to play with, outside the grid; not a card, not an app | In the dashboard (above the cards, the mouse passes through except where it is drawn) | When turned on; one pet at a time | Beagle |
| **Assistant** | An AI helper that reminds, summarises and answers | A drawer on the right of the dashboard | When opened; one assistant at a time, beside the pet | Glyx's Assistant, with the user's own key |
| **Plugin** | A new ability for Glyx, *with no interface of its own* | Settings, command palette, background | According to what it provides | A shared Jira account, an "Add todo" command, a gold price alert running in the background |
| **Template** | A ready-made dashboard: pages, widgets, theme | Gallery › Templates | Once, when used | "Developer desk", "Investor" |
| **Theme** | Look: colours, fonts, decoration, animated background | Settings › Appearance | Always | Paper, Neon, Tết |

Two things are **not kinds**, because users do not choose them on their own:

- **Setup** (preset): a widget with settings already filled in ("Hanoi weather"). It is a way of adding a widget, not a new kind.
- **Pack**: extra downloaded data for something that already exists (a Japanese vocabulary pack, Beagle's sprites). It shows inside that thing, as today (`packs.md`).

### 2.1 The test for choosing a kind

1. Is it a *character* to play with, living outside the grid? → **Pet**. A helper to ask, in a drawer? → **Assistant**.
2. Is placing it on the grid and glancing at it enough? → **Widget**.
3. Does it have a card to glance at, but also need a large screen to *do a task* for a few minutes or more? → **Mini App**.
4. No interface of its own, only lets Glyx (or other things) do more? → **Plugin**.
5. Runs nothing, only arranges things that exist? → **Template**. Only changes the look? → **Theme**.

### 2.2 One package, many things

A package declares what it **brings** (`contributes`), instead of a single `kind`:

```json
{
  "id": "glyx.notes",
  "apiVersion": 3,
  "contributes": {
    "apps": [{
      "id": "notes",
      "widget": {},
      "screen": { "entry": "index.html", "route": "notes", "surfaces": ["page", "window"] }
    }],
    "commands": [{
      "id": "capture",
      "label": { "en": "Add to Notes inbox", "vi": "Thêm vào Ghi nhanh" },
      "prefix": ["note", "ghi"],
      "input": { "placeholder": { "en": "What to note down", "vi": "Nội dung cần ghi" } }
    }]
  }
}
```

The app's `widget` is `{}`: the card's page, sizes and options are those of the manifest itself (`entry`, default `index.html`, `size`, `config` at the root), so a package has at most one widget, either in `widgets` or in an app (`plugins.rs` `Contributes`, `check_contributes`). The screen is `screen.entry` (it can be the card's own page) opened at the route `screen.route`.

Everything in one package shares `storage`, config and permissions. An old package without `contributes` is still a widget, as today. No plugin has to change.

## 3. Mini App

### 3.1 Widget + its own screen

A mini app has **two faces** of the same thing:

- **Widget**: the glancing face. Placed on the grid like any widget, with all sizes, pill, setup. For example the Vocab card shows today's word.
- **Screen** (`screen`): the working face. Opens when the card is clicked or from the launcher. For example Vocab's review screen.

**The widget is the default and comes first.** Add widget, the Gallery and the plugin-writing guide all treat a mini app with a widget as normal. A mini app *may* have only a screen (leave `widget` out), for example a tool used only when needed. In that case:

- It can only be opened from the launcher, the command palette and the tray menu.
- The catalog checker (the website's `tools/build.py`) notes "no widget". It does not block, only notes.

The screen replaces today's `panel` (widget-architecture.md §6) when the content needs more than the 12 × 14 cell overlay. A widget without a screen still uses `panel` as before.

### 3.2 The surfaces of a screen

| Surface | What it is | Note |
|---|---|---|
| `page` | Fills a whole page of the dashboard, like a tab | No extra WebView |
| `window` | Its own window, with a taskbar button, resizable | One extra WebView, only while open |

### 3.3 Where it opens from

- Clicking its widget (the default route, like today's `panel.default`).
- **Launcher**: a new button in the title bar, next to *Add widget*, opens a grid of installed mini apps. The grid takes the page's place like a tab of its own (`src/launcher.js`): clicking a tile opens the app's screen (⧉ in the tile's corner: open in its own window); clicking a page's tab, clicking the button again or Esc returns to the page.
- The command palette (Plugin of the `commands` kind, section 5), the tray menu, a shortcut key if the user assigns one.
- From the widget's code: `host.openApp()`.
- **From outside Glyx** (done 2026-11-10, `src-tauri/src/app_launch.rs`): the link `glyx://app?plugin=<id>&surface=window`. A running Glyx receives it through single-instance (without bringing the dashboard up); if Glyx is not running, it starts and opens the app when the dashboard is ready (`app_pending`). The app opens through its card on a page, or without a card through the app's own instance (§3.6); an app that needs setup is reported in the dashboard.
  - **Desktop shortcut**: the ⤓ button on an app tile in the Mini apps grid creates `<app name>.lnk` on the Desktop (the real Desktop folder, even when it is in OneDrive), pointing to Glyx itself with that link, with Glyx's icon.
  - **Jump list** of the Glyx taskbar button (right click): a "Mini apps" section, one line per app that can open (apps with a card on a page first, then apps that open without a card), updated every time the layout changes (`app_jump_list`, at most 10). Each app carries its launcher icon (`src/app-icons.js`): `src/jump-list.js` draws it as a 16-48 px PNG, `app_launch.rs` packs it into an `.ico` in `%APPDATA%\Glyx\jump-icons\` (named by content hash; a changed icon is a new file, leftover files are cleaned up). The **Tasks** section: *Search and commands* (`glyx://palette`), one line per package prefix (at most 4, Glyx's first: *Add to Notes inbox* opens the command palette with `note: ` typed in, *Today's note* with `today: `), *Add a widget* (`glyx://add-widget`), *Settings* (`glyx://settings`). A link only opens a view (`open_view`, waiting for the shell if Glyx has just started: `view_pending`); `?text=` is only typed in (at most 200 characters), the user still has to press Enter.
  - A separate icon for each app (instead of Glyx's icon) is for later: it needs an `.ico` file in the package.

### 3.4 Several apps at once (done 2026-11-10)

- **One copy per app** (`src/screen.js`, by plugin): opening it again from another widget of the same app, from the launcher or the command palette brings the open copy to the front.
- **A `page` app becomes a tab** after the page tabs (`#appTabs`): clicking a page tab returns to the dashboard, the app stays as it is behind; clicking the app's tab goes back to it; ✕ or Esc closes only the app being shown.
- **Paused when no one is looking:** a page app that is behind, or a minimised window (`screen.rs` calls `window::set_webview_seen` to tell WebView2 it is not visible, so `screen-window.js` only has to listen to `visibilitychange`), receives `context.visible: false`; the SDK stops drawing, and when shown again it receives `refresh: "resume"`.
- **At most 3 separate windows** (`MAX_WINDOWS`): for a fourth, Glyx asks which one to close, or to open it inside Glyx.
- **Remembers the size and position** of each app's window, and reopens the windows that were open when Glyx quit (`screen.rs`, `state/prefs.json` `screens`; turned off in Settings › General › *Reopen mini app windows*). Closing with ✕ forgets; quitting Glyx remembers. A saved position outside every screen is dropped.
- **The launcher** shows "Running in a window / in Glyx", and clicking goes to the running copy.

**Concurrent reads and writes.** Several apps (and several frames of one app: card, screen, panel, hidden frame) writing at once stay correct: every state write is applied under the store's lock, with a `rev` that never decreases, atomic `ops`/`patch`, and `cas` reporting `CONFLICT` so `update()` retries (widget-data.md §4.4.1); each write sends an event to every frame of the package, including a screen in its own window. Remaining limits, for later:
- The old `storage.set` (not state) is last writer wins: an app should use state when writing from several frames.
- Calls from a separate window go through the main window's JS: if the main window is busy or hidden, the app window slows down with it. The fix: let `screen.html` call `plugin_call` directly (needs its own bridge, with the same permission checks).
- One lock for every package, disk writes batched from 300 ms to 2 s: enough for human pace, not yet for dense writes (drag and drop 60 times a second).

### 3.5 SDK

A mini app's widget is a normal widget. The screen uses the same SDK (`host.*`, sandboxed iframe, permissions in the manifest), plus `host.surface` (`page` | `window`) and `host.close()`.

### 3.6 Opening without a card (2026-11-11)

Before, every way into a mini app (the tile in Mini apps, "Open …" in the command palette, shortcuts, the jump list, windows reopened when Glyx starts) needed one of the app's cards running on a page: without a Notes card the Notes tile was dimmed, "Its widget is not on a page", and it could not open. Now:

- **Every mini app with a widget has its own instance**, `@app:<plugin>` (`config.rs` `app_id`, `state.rs` `build_apps`), built at every reload like a service (`package_instance`), card or not. It is the app's widget with the manifest's **default options**; secrets are looked up by that id, so there are none. An app with a required option that has no default has its instance blocked (`setup`): the tile in Mini apps says "Needs setup", the command palette shows it dimmed; Diagnostics does not warn (`Runtime::issues_blocked`), since nothing is wrong on the page.
- **Its options are saved in `glyx.yml` under `apps:`** (`config.rs` `AppCfg`), by package: `apps: { glyx.calendar: { config: { events: [...] } } }`, present only once the screen has saved something. A `config.patch` from it is checked like a card's (`quick` options, schema, list ops) against `apps.<plugin>.config` (`bridge.rs` `saved_options`); the shell saves it with `saveWidget` like a card's, `settings.js` finds the place through `apps.js` `appAt` (`/apps/<plugin>`, creating the entry on the first write, without an `id`). So the lunar calendar without a card can add/remove your dates, and Vocab without a card can move to the next level and switch Learn/Review. `build_apps` builds the instance from it on top of the defaults; if the schema rejects an option the instance is blocked (`invalid`) and Diagnostics reports "apps.<plugin> in glyx.yml". Changing an option changes its `configRev`, and an open screen receives `refresh: "config"` (`screen.js` `closeScreensOf`, `apps.js` `screenFate`; a card's screen does the same). There is no Settings pane for it: edit from the screen, or add a card. Uninstalling leaves the `apps:` entry, just as it leaves cards on the page; reinstalling uses it again.
- **The id matches no widget**: it has `@` and `:`, and `valid_widget_id` rejects both. It goes everywhere a widget id goes: `plugin_call` (`state.resolve`), the `glyx:state` event (`tellScreens` by `s.w.id`), separate windows (`screen.rs` binds the plugin + that id, `may_call` compares the exact string), the `"apps"` entry of `layout_get` (running: like a card's config, with `app`; blocked: `status`, `error`, no `app`).
- **Widget storage of its own**: `@w/@app:<plugin>/<k>`, `@cache/@app:<plugin>/<k>`. Vocab opened without a card starts fresh progress; Notes shares all notes (notes are at plugin scope). Settings › Data lists it as "<name>, opened from Mini apps (@app:<plugin>)", treats it as in use while the app is installed, and offers Reset (`reset_target_ok`); the daily sweep of `obsolete` keys does the same (`backup.rs` `sweep_on`): its old keys wait for migration like a card's, and are not deleted after a week away.
- **Choosing the instance** (`src/apps.js`, pure, tested): the first running card on a page if there is one (as before), otherwise `@app:<plugin>`. The launcher, the command palette (`appCommands`), `glyx://app` links (`openAppOf`), the jump list (`jumpApps`) and reopened windows (`reopenTarget`) share it; a window remembered as `@app:` reopens on a card once there is one (options the user set on the card); `app_launch.rs` (`app_surfaces`, `reopened`) chooses the same way to know whether a link lands in a separate window. The tile of an app with no card still has *Add its widget…*.
- **Adding or removing a card while a card-less screen is open**: that screen stays (the app's own instance still exists), and remains the app's only copy until closed; the next opening follows the card.
- **A package's commands run in the app's own hidden frame** when there is no card (2026-11-11): `layout_get` adds `src` (the package's widget page, `bridge.rs` `app_cards`) to running `"apps"` entries, `headless.js` takes `@app:` like a card, and the command palette finds where to run with `apps.js` `commandTarget` (the first running widget on a page, including plain widgets like To-do; otherwise `@app:`; if blocked, the command is dimmed, "needs setup first").
- **Uninstall**: the instance is gone at the next reload, `layout.apps` no longer has it, `closeScreensOf` closes the screen; plugin data stays as before ("not installed" in Settings › Data); its remembered windows and jump list line are skipped without a message.
- **Not counted**: packs (`packs::wanted` skips it, so Vocab without a card does not download a pack by itself; Settings may call that pack unused), keystroke counting (`counts_keys` skips it), tray and pills (`find_widget` cannot call `@app:`), per-widget data export/import (`backup.rs` filters by `valid_widget_id`, so `@app:` rows do not go along; Notes loses nothing since its data is at plugin scope). The scheduler may tick an `@app:` that has `refresh` when there is no screen; harmless, no built-in app has `refresh` yet.

### 3.7 A card of the package itself (`host.addCard`, 2026-11-11)

The widget or screen of a package with a widget can put **a card of that same package** on a page, with the user choosing the page and size: Notes › ⋯ › *Put on dashboard* / "Đưa lên dashboard" makes the open note a card of its own (option `name` = the note's id, title = the note's name). No manifest permission is needed, since it runs only from a user action and every step is a host dialog; the interface does not call it "pin" or "sticky" (Notes already has Pin).

- **SDK**: `host.addCard({ config, title })` → call `card.add` `{ config, title, gesture }` (`gesture` as for `openUrl`), with no time limit; `supports("card")`. Returns `{ added: true, id }`, `{ added: false, existing }` (such a card exists already and the user did not add another) or `{ added: false }` (the user backed out).
- **Rust checks first** (`perm.rs` `card_args`): the package is that of the calling widget, so only packages with a widget; not from a pet, an assistant, a service or the Widget lab (`PERMISSION_DENIED`). Each option must be in the manifest's `config` (`BAD_ARGS`), must not be a secret or an option the host makes (`locked_option`, set only by Settings; `PERMISSION_DENIED`), the whole set is at most 4 KB, and it passes the schema with the defaults for the rest, with no required option missing (`BAD_ARGS`: such a card would only say "Needs setup"). The title is trimmed, control characters dropped, at most 80 characters. Returns `{ plugin, config, title }` to the shell.
- **Shell** (`main.js` answer() → `extensions.js` `afterCall` → `add-card.js`): no gesture gives `NO_GESTURE`, already asking for another card gives `BUSY`. The main window comes to the front (`window_action "show"`), so a call from Notes' separate window asks in the main window, where the card will appear. If a card of the package with those options is already on a page (`apps.js` `findCard`, cards turned off not counted): "“{title}” is on {page} already." with *Show it*, *Add another*, *Cancel*. With several pages it asks for the page (`choosePage`, the current page preselected), then the size (`add-size.js` `chooseSize`, as in Add widget, previewed by a lab instance with those options). The card goes at the end of the page: `{ plugin, id, title, config, cols, rows? }`, the new id is an unused `<last part of the package id>-<n>`, including ids in the trash (`apps.js` `freeId`, `config.js` `takenIds`). If `glyx.yml` changes meanwhile, it saves again on the new version if the page still exists under that name (the id is picked again so it is free), otherwise it reports and does not save. When done, a toast "“{title}” is on {page} now" with *Show* (goes to that page, scrolls to the card, outlines it once).
- A mini app's separate window does not call `plugin_call` for `card.add` (`screen.rs` `shell_only`); it goes up to the main window like `config.patch`.
- **Not yet**: the card keeps the note's name from when it was added and does not follow a rename; deleting the note leaves the card empty (typing in it recreates that id), as before.

## 4. Pet

### 4.1 What it is

A character with a personality, living **beside** the dashboard, to play with: it walks around, sleeps, reacts to the mouse and to events. Beagle; later a cat, a plant that grows with the number of tasks done. It takes no cell on the grid, does not appear in Add widget, and is not in the Gallery's widget or plugin lists.

The **Assistant** (§4.5, [assistant.en.md](assistant.en.md)) is a kind of its own, not a pet: an AI helper that reminds, summarises and answers, in a drawer on the right. A pet and an assistant live side by side, one of each at a time.

Manifest:

```json
"contributes": { "pets": [{ "id": "beagle", "name": "Beagle", "entry": "index.html", "preview": "preview.webp" }] }
```

- `entry` (required): the pet's page. `name` (optional): otherwise the package's name.
- `preview` (optional): a picture in the package (`webp`, `png`, `jpg`, `gif`, `svg`; `plugins.rs` rejects anything else), shown on the pet's card in Settings › Pet; without it, the package's icon.
- An assistant is declared the same way, without `preview`: `"contributes": { "assistants": [{ "id": "assistant", "name": "Assistant", "entry": "index.html" }] }`.

A pet or an assistant **comes with no widget** (settled 2026-11-10). A package brings a pet or an assistant, not both, and no `widgets` or `apps`; besides it, only what it needs to run (data packs, `actions`, `config`). To see what the pet is doing, look at the pet itself; there is no card on the grid.

### 4.2 Where

A pet lives **on the desktop** by default: a clear window of its own over the primary screen's work area (not the taskbar), with no frame, always on top, out of the taskbar, never taking the focus (`pet_window.rs`). The window loads the shell's `pet.html`, where the pet's page runs in a sandboxed iframe as on the dashboard (`src/pet-window.js`). Every call of the page goes up to the main window over events (`glyx:pet` up, `glyx:pet-host` down) and is answered there as the pet's (`src/pet.js`, `src/pet-desktop.js`); the pet's window may only listen, emit to a window and call `pet_through` (`capabilities/pet.json`).

The window lets the mouse through to the desktop (`set_ignore_cursor_events`) everywhere but where the pet draws. A window that lets it through hears no move, so a thread of the host reads where the pointer is about 30 times a second (`glyx:pet-cursor`, in the window's logical px). The page tests it against `host.pet.hit`'s areas, or asks a page with the `cursor` permission ("probe"), and takes the mouse while it is on the pet. The right-click menu is drawn in the pet's window; *Pet settings…* brings Glyx's window forward.

`pet.frameOnly: true` keeps the pet **inside Glyx's window**: an iframe covering the `.dash` area, above the cards, below panels and dialogs, taking the mouse only where it is drawn. There it steps out of sight while Settings, the Gallery, Widget lab or a dialog is open. One pet shows at a time, wherever it is.

### 4.3 In the app

- **Settings › Pet** (in the *Preferences* group; "Thú cưng" in the Vietnamese UI): the pet is picked from an album, a row of cards that scrolls sideways: *None* first, then each installed pet with its preview picture (or its icon), and *More in the Gallery*, which opens Gallery › Pets. The row is a radio group: the arrow keys move, the one chosen is pressed. *None* hides the pet there and keeps its options (`hidden`). With a pet chosen: the *Only inside Glyx's window* switch (`frameOnly`), then the pet's options. Saved with Settings' Save (`src/pet-settings.js` `petPage`).
- **Gallery › Pets**: a tab of its own, separate from widgets and plugins. The catalog has no separate list: the tab takes from `sources`, filtered by each entry's `kinds` (`pet`, §8 step 7).
- Right click on the pet: its `actions` (Throw the ball, Go to sleep…), *Hide the pet*, *Pet settings…* (`src/pet.js`). A `button` goes to the page (`host.actions.on`); a `toggle` bound to an option (`config`) shows a ✓ as the option is and saves it there, as a widget's does, and the page renders again with it (Beagle's *Play on its own* and *Sound*). A page that takes the right-click for itself has no such menu, so leave it to the host.
- `glyx.yml` has `pet: { plugin, config?, share?, hidden?, frameOnly? }` (`config.rs` `SlotCfg`, the same type as `assistant:`; `plugin` is the package that brings the pet). Glyx reads an older file's `companion:` as `pet:` and leaves out its `where:` (`config.rs` `legacy_pet`); the file is written so at the next Save. Templates do not carry the pet (import uses only their pages and look, `import/mod.rs` `prepare_pages`); a `.glyx.json` bundle carrying the whole glyx.yml does.

### 4.4 SDK

A pet uses the same `host.*` as a widget (`host.mode` is `"pet"`), plus `host.pet` (`sdk/glyx-sdk.d.ts`, `supports("pet")`):

- `host.pet.stage` → `{ width, height, floor }`: the stage size in px (the screen's work area on the desktop, the dashboard's area with `frameOnly`), `floor` is the bottom edge.
- `host.pet.hit(rects)`: the areas `[{ x, y, w, h }]` that take the mouse; outside them, the mouse passes through. Moved away from under a pointer that rests, they let it through at once. `null`: wherever it is drawn takes the mouse (needs the `cursor` permission; the host asks the page point by point). What covers the whole page is the stage, not the pet: there only a canvas's pixels that are not clear take the mouse, and a canvas the page cannot read takes none. Pictures drawn on a canvas taint it, the package's own too (the frame's origin is opaque), so a pet that draws pictures on a canvas over its whole stage declares its areas, as Beagle does.
- `host.pet.onCursor(cb)`: the cursor position `{ x, y }` on the stage. Only with the `cursor` permission, and only while the pet is shown. The install dialog states this permission clearly.
- `host.pet.onEvent(cb)`: shared events `{ name, from }` sent by widgets (`host.emit`, section 5, `events`) or by the host (`alert` when a card turns to an error). For example on `timer.done` Beagle barks. Events carry no data, so the pet does not learn what a widget contains.
- `host.pet.save(patch)`: saves the pet's own options, like a widget's `config.patch`.

An assistant's page (`host.mode` `"assistant"`) has `host.assistant` instead: `host.assistant.shared()`, the summaries that widgets the user allowed to share have shared (the `share` permission, section 4.5), and `host.assistant.save(patch)`.

### 4.5 Assistant

A kind of its own (§2), described here since it was built in the same round as Pet (settled 2026-11-10). Its place, a drawer beside the pet: [assistant.en.md](assistant.en.md) (built, 2026-12-03).

**What it can do**

- Reminders by time or by event ("rest your eyes after 50 minutes", "meeting at 14:00"), no AI needed.
- Answers and chat with an AI model, **only when the user has entered their own key**.
- Summarises what is on the dashboard ("anything notable today?") from data that widgets *choose to share* (below), without reading into widget iframes.

**Keys and network**

- The key is a `secret` in the assistant's config, kept in Credential Manager (DESIGN §4.2, settings.md §6). Never written to `glyx.yml`, never carried by templates.
- Requests go straight from the user's computer to the provider, through `host.fetch` with the `net` permission declared in the manifest (`api.anthropic.com`, `api.openai.com`…). No Glyx server in between (DESIGN §1), no telemetry.
- Without a key the Assistant still runs, with only the reminders. Settings › Assistant states which parts need a key.

**Providers** (settled 2026-11-10: both from the start)

| | Anthropic | OpenAI |
|---|---|---|
| Host called | `api.anthropic.com` (Messages API) | `api.openai.com` (Responses API) |
| Key | The user's API key, one separate secret per provider | as on the left |
| Model | Chosen from the list of models the provider returns (`GET /v1/models`); default Claude Opus 5.5 (`claude-opus-5-5`, effort `medium`, `fallbacks: "default"` on refusal) | Chosen from the list the provider returns; the default is what the user picks the first time |

- The user picks one provider in use in Settings › Assistant. With keys for both, they can switch back and forth, and the conversation is kept.
- Both providers go through one shared layer in the Assistant's code (`chat(messages, { stream })`). The other parts, such as reminders, `share`, request limits, do not know which provider is in use.
- The model list is read from the API, not hard-coded, so new models appear without a Glyx update.
- The Claude Code sign-in that Glyx uses to read quota (DESIGN §11.3) is **not** used for the Assistant. That token is only for reading quota; chat always uses the API key the user entered.

**Data the Assistant sees**

- By default the Assistant sees only what the user types to it, plus shared events (`events`, with no data).
- Summarising the dashboard needs the new `share` permission (settled 2026-11-10: done in the first round). This permission comes with a contract on the widget side:
  - The widget's manifest declares `"share": { "summary": { "en": "Overdue and due-today tasks", "vi": "Việc quá hạn và đến hạn hôm nay" } }`: what *kind* of information it shares, in words for people.
  - At run time, the widget calls `host.share([{ text: "3 việc quá hạn" }, ...])`. At most 5 lines, 160 characters each, text only. Calling again replaces everything. A widget that does not declare `share` has the call rejected.
  - The host keeps the latest copy for each widget in memory, not on disk. The Assistant reads it with `host.assistant.shared()` → `[{ widget, name, page, lines, at }]`, only for widgets the user allowed.
  - Settings › Assistant › *What the assistant can see*: the list of widgets that declare `share`, one switch each, **off** by default. A widget that does not declare it does not appear here, and the Assistant sees nothing of it.
  - Secrets, tokens, iframe content never go through `share`: only the lines the widget writes itself.
  - **Full content (`share.text`, 2026-11-11).** A mini app with a widget may also declare `"text": { "en": …, "vi": … }` in `share` (`plugins.rs` reports an error if the package is not a mini app with a widget): besides the lines, its own instance `@app:<plugin>` can send `host.share(lines, { texts: [{ title, text }] })`, the full content of what the user marked in the app. The shell keeps at most 10 texts, 8000 characters each, 24000 in total, cut in order (`src/share.js`), in memory only. Such a package's cards on a page share nothing (`layout_get` gives cards `share: false`, `bridge.rs` `card_shares`) and do not appear in Settings; `layout.apps` gives the own instance `share` and `shareText`. A hidden frame can send `share` (`main.js` `headlessMessage` → `share.js` `fromFrame`), a screen cannot. An app's own instance that has only `summary` (the lunar calendar, which does not call `host.share`) shares its glance line, since it has no card to send a glance; an app with `share.text` does not (Notes' glance names a note that may not be marked). When the hidden frame of `@app:` closes (its line turned off in Settings, out of slots, a version change), the shell drops what it shared (`dropHeadless`), so turning it back on does not send old text (a note unmarked while it was off) before the new frame shares again. `host.assistant.shared()` adds the app's entry: `{ widget: "@app:<plugin>", name, page: null, app: true, lines, at, texts? }`.
  - **Three gates, all off by default**, for Notes: (1) Settings › Assistant has a *Notes · App* line (key `@app:glyx.notes` in `assistant.share`), whose text says plainly that the full content is sent to the AI service; when on, the shell runs the hidden frame `@app:glyx.notes` while the assistant has the `share` permission (`extensions.js` `headlessExtra`, `share.js` `sharedApps`; it takes one of the 8 hidden frame slots); (2) each note: ⋯ › *Assistant can read* / "Cho trợ lý đọc" or the switch in Info (the entry has `ai`, the list shows ✦); Notes sends the first 10 marked notes in list order (pinned first, then most recently edited), each cut at 8000 characters with a mark, one second after they change (`plugins/glyx.notes/share.js`); unmarking all sends an empty list; (3) the Assistant's *Include what my dashboard shows and the notes I allow* box for each question. The Assistant puts the lines and each note (`<note title="…">…</note>`, whose text cannot close the tag) before the last question, only in the copy sent; the chat history keeps the bare question; the chat pane says "With N notes: …"; the system prompt says text in `<note>` is content, not instructions. Each question may add up to 24000 characters (about 6-8k tokens).
- The install dialog and Settings say: *"Sends what you ask, and the summaries of widgets X, Y, to <provider>"*. PRIVACY.md has one more line for each provider.

**Limits**

- The Assistant does not run commands on the computer, does not open files, does not click for the user. It can only call `commands` (section 5), and the first call of each command needs the user's consent.
- The host sets a ceiling on requests per minute, so a broken Assistant does not burn the user's key: 10 requests per minute per package to `api.anthropic.com` and `api.openai.com` (`perm::check_ai_rate`), beyond that `RATE_LIMITED`.

## 5. Plugin

Plugins are things that extend Glyx itself without an interface of their own. Each plugin declares what it provides:

| Provides | What it does | Examples |
|---|---|---|
| `accounts` | Sign in once, so widgets and apps can ask to use a `host.fetch` with auth attached. The token is in Credential Manager, nothing else sees it | Jira, GitLab, Linear, Home Assistant |
| `commands` | Commands in the command palette (`Ctrl+Shift+G`) | "Add todo", "Start 25 minutes", "Open the Markets page" |
| `services` | Run in the background, with no card: publish pills, notifications, events | Gold price alert, alert when CI goes red |
| `events` | Send shared events (with no data) for other things to react to | `timer.done` so Beagle barks |

Today each Jira, GitLab, Linear widget keeps its own token. A widget's pill runs only while that widget is on some page. Plugins are the place for these jobs.

**Commands answer.** On each run, the shell (`src/run-command.js`) sends `{ event: "command", data: { id, text, seq } }` to exactly one frame (a card, or a hidden frame, `@app:` included) and waits for an answer `{ type: "commandDone", seq, ok, say, open }` from that same frame (`e.source` must be the frame that received the command; an answer from another frame is ignored). The SDK answers on behalf of the handler: `host.commands.on(id, cb)`, where `cb({ text })` (may be async) returning `false` or `{ ok: false, say }` is a failure, throwing is a failure with the error's message, `{ say }` says what was done, `{ open: true }` opens the package's app; returning `undefined` (old handlers) is a success; no handler at all is a failure. `say` is at most 160 characters. No answer within 8 s gives "did not answer in time; it may still have done it" (it may have been done, so running it again may add it twice); a frame that does not come up within 10 s gives "did not start". The command palette stays open while waiting ("Sending to <package>…"); on failure it stays with the typed text ("Not done: <say>", Enter runs it again, Esc closes); on success it closes, opens the app on `open`, otherwise shows `say` if there is one. Esc while waiting closes the palette; a late failure is still reported.

**Quick capture (`prefix`).** A command with `input` may declare `prefix`: 1-3 words matching `^[a-z][a-z0-9]{1,11}$` (checked by `plugins.rs`, only with `input`). Typing `note: gọi lại Nam` or `note gọi lại Nam` in the command palette makes the first line that command with the text after the first word, and Enter runs it at once without asking for text (`src/commands.js` `prefixMatches`: the first word matches exactly one prefix, case-insensitive; the text keeps its diacritics; missing text is allowed only with `input.optional`; two packages with the same prefix give two lines, Glyx's package first then by id, each line naming its package; the prefix line comes first only when there is a `:` after the first word or no other line matches, so typing "ghi chú hôm nay" still gives *Ghi chú hôm nay* first). The input box suggests the first available prefix ("Type a command, or note: …"). To-do has `todo`, `viec` (still needs a To-do card).

**From another app, back to that app.** Ctrl+Shift+G while Glyx is hidden, minimised or behind another app (`window.rs` `return_kind`): before showing the window, Rust remembers the window that had focus and Glyx's state, then sends `glyx:palette` `{ quick: true }`. When the quick palette finishes a package command, or on Esc / a click outside, it calls `window_action "palette-back"`: Glyx returns to how it was (hidden, minimised, or left behind) and the previous window gets focus back (`SetForegroundWindow`; Windows may refuse, for example for an app running as admin, in which case focus goes to the next window). Opening a mini app (an "Open …" line or a command returning `open`) opens it in its own window if the app has one, then `"palette-hide"` (only returns Glyx to how it was, with focus on the app window just opened). `openScreen` returns where the app opened: `"window"` only after `screen_window` answers (the window is built), and only then `"palette-hide"`; with `"page"` (the window limit dialog chose "Open it in Glyx instead") Glyx stays; with `null` (Cancel, the window could not open) `"palette-back"`. Glyx's own lines (pages, Settings…) stay in Glyx. A quick palette left open while the user goes to another app (the main window loses focus, no command running) becomes Glyx's palette: Esc or a click outside after that only closes the palette; when Glyx is shown with Ctrl+Alt+G or the tray, Rust drops the return record (`toggle`). Esc while a command is running closes the palette but keeps the return until there is an answer: on success `"palette-back"` (or `"palette-hide"` if the user has gone to another app); on failure `"palette-stay"` (shows Glyx, drops the record) and reports it with the typed text. A command that does not answer in time (`late`) gives the line "No answer from <package>: it may have done it", and Enter does not send it again (edit the text before running again), so it is not added twice. Ctrl+Shift+G again while the palette is open keeps one palette, and the palette becomes quick if this time it came from another app. The whole dashboard still flashes into view; a separate window for the command palette is a larger job, not done.

**A package running another package's commands (`host.commands.run`, 2026-11-11).** This is the only path from one widget to another; no package reads another package's data. A package declares in its manifest the commands it may run: `permissions.commands: ["glyx.todo/add", "glyx.calendar/add"]` (each entry `<plugin-id>/<command-id>`, at most 16; `plugins.rs` reports malformed entries). The install dialog lists them (`perm.rs`, "Run these commands of other packages…"), Settings › Plugins has a *Commands of other packages* group ("Can use: To-do › Add a task, Lịch âm › Add a date"). SDK: `host.commands.run(plugin, id, text)` → call `commands.run` `{ plugin, id, text, gesture }` (`gesture` as for `openUrl`), with no time limit. Rust checks first (`perm.rs` `check_command`): the entry is in the calling package's `permissions.commands` (otherwise `PERMISSION_DENIED`), the target package is installed (`NOT_INSTALLED`), the target package declares that command with `input` (`BAD_ARGS`), the text is trimmed, newlines become spaces, control characters are dropped, 1-300 characters (`BAD_ARGS`), once per 300 ms per widget (`RATE_LIMITED`, key `cmd:<instance>` of `open_limiter`); it returns `{ plugin, id, text, name, label }` (`name` is the app's name, otherwise the package's) to the shell. The shell continues through a hook after `plugin_call` (`main.js` answer() → `extensions.js` `afterCall` → `run-command.js` `runFor`): without a gesture it asks the user ("Run To-do › Add a task with "…"?", `CANCELLED` on Cancel); it finds where to run like the command palette (`apps.js` `commandTarget`: the first running card, otherwise `@app:`; none gives `NO_CARD`, blocked gives `BLOCKED`); it runs with `runCommand` (waiting 15 s for an answer). A failure gives `FAILED` with the target package's `say` (at most 200 characters), a frame that does not come up gives `NOT_RUN`; on success the caller gets only `{ name, title }` (the title of the widget that ran it), and on timeout also `sent: true` (it may have been done). The target's `say` and `open` on success do not go back to the caller. A mini app's separate window does not call `plugin_call` for `commands.run` (`screen.rs` `shell_only`): without a gesture the window asks right there (naming the command by id, since the window does not know the package name), then sends it up to the main window as agreed (`screen-calls.js` `dialog`). The gesture flag is reported by the frame itself, so it is only a light check like `openUrl`'s; the real checks are `permissions.commands` (which the user sees at install), the rate limit, and the target command checking its own text. Commands that take text: To-do *Add a task* (fails when the host cannot save), Lịch âm *Add a date* (`2026-12-24 Noel`, `12-24 Noel` every year, `L 01-15 Rằm`; dates that do not exist such as 30/2 are rejected with a message in the user's language; saved with `config.patch` `$append` into the card or `apps.glyx.calendar`).

**Plugins may not** run code in the main window, add buttons to the shell, or change the interface of other things. They still run in a hidden sandboxed iframe, like the headless widgets that run for pills today.

## 6. The role of Glyx

### 6.1 Today

*"A dashboard that lives on your desktop"* (README). Glyx **is** a dashboard: a grid of cards, a YAML file, and plugins are how you get more cards.

### 6.2 Proposal

For users, Glyx is still **a dashboard on the desktop** (section 6.4). Inside, when designing, Glyx is **a home for small applications on the desktop**: light, safe, ready to use. The dashboard is the main screen. Mini apps, pets, the assistant and plugins are things that open from it.

| Glyx does | What others do |
|---|---|
| **Runtime**: sandbox, permissions, storage, secrets, safe network, SDK, RAM and CPU budget | Widget, Mini App, Pet, Assistant, Plugin |
| **Shell**: dashboard, launcher, command palette, pill, tray, Settings | Template, Theme |
| **Distribution**: gallery, signed catalogs, install, update, uninstall | Their own catalogs (`catalogs.md`) |

The short version: **widgets to look at, mini apps to use, pets for company, an assistant to ask, plugins so Glyx can do more.**

### 6.3 What does not change

The goals in DESIGN.md §1 are still hard constraints. The new role holds only if it does not break them:

- **G1, ultra light**: a mini app's screen does not run until opened. `window` adds a WebView only while shown. At most one pet and one assistant at a time; the assistant's frame loads at its first open. Idle RAM (dashboard only) stays under 130 MB.
- **G4, safe by default**: one sandbox, one set of permissions for every kind. No kind has a permission a widget does not have, except `cursor` for pets.
- **G5, config in a file**: `glyx.yml` has `apps:` (options of a mini app opened without a card, §3.6), `pet:` (§4.3), `assistant:` ([assistant.en.md](assistant.en.md)) and `services:` (background plugins: on, config, §5). Templates do not carry these sections (only pages and look, `import/mod.rs` `prepare_pages`); a `.glyx.json` bundle carrying the whole glyx.yml does.
- **No server, no account.** A Jira account in `accounts` is an account with that service, not a Glyx account.

### 6.4 Risks

- **A blurred position.** "A home for small applications" is vaguer than "dashboard". **Settled (2026-11-10): keep dashboard.** The first sentence of the README and the website stays *"A dashboard that lives on your desktop"*. Mini apps, pets and plugins appear only from the second sentence, as things the dashboard can open. For example: *"Pin widgets to glance at, open mini apps when you need more, and add plugins that teach Glyx new tricks."* "A home for small applications" in section 6.2 is the internal model for people writing code, not the line that introduces Glyx to users.
- **Scope creep.** Mini apps and the Assistant can easily become "any app at all". The boundary: no file system permission, no native code, no server. Something that needs more should be an app of its own.
- **The Minimal and Advanced editions.** The Minimal edition has only built-in things. **Settled (2026-11-10):** Minimal has built-in widgets, mini apps, the assistant and themes, with the launcher and the command palette; installing from outside stays in Advanced only. What is built in must be light; Beagle is not built in (section 7).

## 7. Rearranging what exists

| Now a widget | Proposal | Why |
|---|---|---|
| `glyx.pet` (Beage) | **Pet**, named **Beagle** | Not a widget, not an app: a character to play with. Not shown in Add widget, not in the Gallery's widget or plugin lists. Leaves the installer (7.8 MB of the 9.8 MB total of `plugins/`); downloaded from Gallery › Pets, sprites split into a pack |
| `cleon.vocab` | **Mini App** (widget + review screen) | The card shows today's word; review needs its own screen |
| `glyx.tv` | **Mini App** (widget + screen in `window`) | The card plays a channel; watching large needs a resizable window |
| `glyx.notes` | **Mini App** (widget + editing screen) | The card shows a note; long notes do not fit a card |
| `glyx.jira`, `glyx.gitlab`, `glyx.linear`, `glyx.github`, `glyx.home-assistant` | Widget + **Plugin** (`accounts`) | One sign-in for every widget of the same service |
| `glyx.timer`, `glyx.todo`, `glyx.habits` | Widget + **Plugin** (`commands`, `events`) | Start the timer or add a todo without opening the dashboard |
| The other widgets | Widget | As today |

In the app:

- **Add widget** keeps only widgets and setups. A mini app's widget can still be added here, labelled "Mini App".
- **Launcher** (new) for mini apps.
- **Settings › Pet** (new) for pets, **Settings › Assistant** for the assistant.
- **Settings › Plugins** (new) for plugins.
- **Gallery** has the tabs Templates, Widgets, Mini Apps, Pets, Plugins, Themes (shown as *Services & commands* and *Skins* since 2026-12-15, docs/settings.md §7.2). The "Widget sources" tab goes away: users do not choose packages, they choose things in packages. Installing a thing installs its whole package.

## 8. Proposed order

1. **Words first** (done 2026-11-10): the README, DESIGN.md §4 and the UI stop calling packages "plugin" or "widget source" in front of users; the Gallery tab "Widget sources" becomes "Widgets" (tabs for the other kinds are added when the kind exists). Strings for package authors (manifest errors, SDK, Widget lab) and names in code (`plugin`, `plugins/`, `sources`) stay as they are until step 2.
2. **`contributes` in the manifest** (done 2026-11-10), read alongside the old manifest (`plugins.rs`). Add widget filters by kind. Details of what was done:
   - `apiVersion` 3 is the first version with `contributes`. A package that declares `contributes` must say `"apiVersion": 3` or later, so Glyx 1.0 rejects it ("needs plugin API 3") instead of running a pet as a widget.
   - An unknown key in `contributes` breaks the manifest (`deny_unknown_fields`). `check_contributes` rejects: a wrong or duplicate id; more than one widget per package (the widget is the page, sizes and options at the manifest root, in `widgets` or in an app with `widget`); an app missing `screen.entry` or with `surfaces` other than `page`, `window`; a pet or an assistant missing `entry`, a pet's `preview` that is not a picture, a pet together with an assistant, or either together with a widget or app; a command missing `label`. A page missing from `entries()` is also rejected, both at install and at load.
   - The manifest sent to the shell has `kinds` (`widget`, `app`, `pet`, `assistant`, `plugin`, `theme`), computed from `contributes`. Add widget and the Gallery's Widgets tab show only packages with `widget`; a catalog entry without `kinds` counts as a widget. A widget in `glyx.yml` pointing to a package with no widget is blocked, with the message "has no widget to put on a page".
   - Not yet: running app screens, pets, plugins (steps 3 to 5). The glyx.org catalog needs `build.py` (website repo) to write `kinds` for each package once there are packages that are not widgets.
3. **Mini App** (widget + screen in `page` and `window`), with the launcher. Move Vocab as the first example. Done 2026-11-10:
   - The screen runs **like the widget's panel** (`src/screen.js`): the same `host.mode` "panel", with a route (`screen.route`, default `all`), every call answered as for that widget, so it shares options, storage, cache and has no permission the widget lacks. Adds `host.surface` (`page` | `window`). A page that already draws a panel can draw a screen.
   - `page`: covers the whole window below the title bar, with no header of its own: its tab in the title bar is drawn by the host (status dot, app name, package name on hover, *Open in a window*, ✕, the same in its right-click menu), Esc closes it.
   - `window`: a separate Tauri window (`screen.rs`, label `screen-<plugin>`, capability `screen`: events and `plugin_call`, no other command). The window loads `src/screen.html` + `screen-window.js`: it holds the app's sandboxed frame. Calls that need no shell UI are made by the window itself through `plugin_call` (`src/screen-calls.js`), as its widget, with the frame id the main window sends along with `load`; `screen_window` binds the window to that widget, and `bridge.rs` rejects every call from this window made as another widget, another plugin or a frame that is not `panel:` (`screen::may_call`). `toast`, `confirm`, `openUrl`, `video.*`, `config.patch` and plugin storage (not `scope: "widget"`) still go through the `glyx:screen` / `glyx:screen-host` events for the main window to answer; state, source, theme, context still come from the main window. Closing the window makes the main window release the frame. The app's commands have ACL permissions (`src-tauri/build.rs`), the main window is granted all of them (`capabilities/main.json`).
   - Opened from: the ↗ button in the card header (`cfg.app`, from `plugins.rs` `app_card`), `host.openApp(surface?)` (`supports("app")`), and the **launcher** (the grid button in the title bar, `src/launcher.js`). A widget on another page can still open it (by id). For an app whose widget is on no page, the launcher offers *Add its widget…* (Add widget opens with the search filled in). Screen-only apps are listed but cannot run yet: a screen always needs a widget to answer on its behalf.
   - Vocab: `apiVersion` 3, `contributes.apps` with `screen.entry` being its own `index.html`, opened at the `study` route (a spaced review session of word cards, typing the word once remembered, daily progress and streak, an overview page with a daily goal, quests, weekly XP and badges; the states `srs`, `days`, `studyPrefs`, `trophies`, `misses`, `best` only the screen opens, with `host.state`); the Play tab at the `play` route (60-second Speed, Match pairs, practising often-missed words, reviewing learned words; games do not change the review schedule, wrongly answered words collect in `misses` and enter the review schedule only through a normal Practice session; records in `best`); the word list (filter, search, details, the Often missed filter) at the `all` route, one tab away; the Progress page (12-week study calendar, badges, achievements) at the `progress` route; a word's page (`detail`) has a 7-box memory ladder, Practise this word, words sharing a character (Chinese, Japanese) and ← → along the list that opened it. The card has an extra `quiz` style (Quick quiz: one word, three meanings, a streak of right answers and a record; the quiz is saved in the card's `quiz` state, and does not open `srs`, `days` or `studyPrefs`) (0.10.0).
   - Not yet checked in the real app: the `window` window (needs Tauri running). The `page` frame and the launcher were checked in a test page.
4. **Pet**, in the dashboard. Beagle leaves the installer and goes to Gallery › Pets. The same round has a light built-in **Assistant**: reminders without a key, chat with a key (Anthropic and OpenAI), and the `share` permission to summarise the dashboard. The widget-side `share` contract (`host.share`) is done in the same round, applied first to the built-in widgets with data worth summarising: todo, habits, calendar, agenda, markets, gold, weather, status, CI (github, gitlab), jira, linear. Done 2026-11-10:
   - `glyx.yml` has `pet: { plugin, config?, share?, hidden? }` (`config.rs` `SlotCfg`). The pet runs as an instance of its own, id `@pet` (`state.rs` `build_pet`): options are checked like a widget's, secrets are stored under that id. `layout_get` returns `pet` (page, permissions, `shareWith`); the assistant is `assistant:`, `@assistant`, `build_assistant` the same way.
   - In the dashboard (`src/pet.js`): one frame covering the dashboard, above the cards. The mouse passes through everywhere except where it is drawn. With the `cursor` permission, the host asks the page point by point (`probe`; the SDK checks by itself: the element under the cursor, non-transparent pixels on a canvas) and the page can listen to the cursor. A pet without that permission must declare the areas that take the mouse (`host.pet.hit`), which the host checks itself, so the page does not know where the cursor is until it is over the pet. Right click (when the page does not handle it) opens the host's menu: `actions`, *Hide the pet*, *Pet settings…*.
   - SDK: `host.pet` (`stage`, `hit`, `onCursor`, `onEvent`, `save`), `host.assistant` (`shared`, `save`); widgets have `host.emit` (`timer.done`, `todo.done`, `habit.done`, `celebrate`; the host sends `alert` itself when a card turns to an error) and `host.share`. Timer, To-do, Habits already send events.
   - `share`: the widget declares `manifest.share.summary`; the shared lines are `host.share(...)`, or its glance line if it does not call it. The shell keeps them in memory. Declared for todo, habits, calendar, agenda, markets, gold, weather, status, github, gitlab, jira, linear.
   - **Settings › Pet** and **Settings › Assistant** (`src/pet-settings.js`): choose the pet in an album, the assistant with a switch (*None* or off hides the one there and keeps its options, `hidden`), options and key, the assistant's *What the assistant can see* list (off by default); saved with Settings' Save.
   - **Beagle**: `packages/cleon.beagle` (outside `plugins/`, not in the installer), `contributes.pets` with a `preview`, the `cursor` permission. The package limit was raised to 12 MB download, 16 MB unpacked (Beagle is 7.0 MB compressed).
   - **Assistant** (`plugins/glyx.assistant`): reactions to events (`timer.done`…); chat through `host.fetch` (raw HTTP, since the sandboxed page has no network of its own, so the providers' SDKs cannot be used). Anthropic: `POST /v1/messages`, `anthropic-version: 2026-10-21`, `claude-opus-5-5` by default, `fallbacks: "default"` (`server-side-fallback-2026-07-01`), handles `stop_reason: "refusal"`. OpenAI: `POST /v1/responses`. `host.fetch` gains `timeout` (at most 110 s). The chat history is in memory only.
   - The Gallery › Pets tab: done 2026-11-12, see below.
5. **Plugin**: `commands` and the command palette first, then `services`, `events`, `accounts`. Done 2026-11-10 (except `accounts`):
   - **Command palette** (`src/palette.js`): Ctrl+K inside Glyx, Ctrl+Shift+G from any app (`window.rs`, shows the window and then opens the palette). Glyx's commands: go to a page, Add widget, Settings, Gallery, Mini apps, open each mini app's screen, light/dark, refresh. Package commands: `contributes.commands` `{ id, label, input?: { placeholder, optional } }`; a command with `input` asks for text first, a command with `prefix` runs from one line (`note: …`, section 5, *Quick capture*); from another app, it goes back to that app when done.
   - A package command runs in one of the package's widgets (`src/run-command.js` `runCommand`): its card if shown and ready, otherwise a hidden frame opened for that command (kept for one minute), and for a mini app without a card its own instance `@app:` (section 3.6). A package with no widget to run in: the command is dimmed, "add its widget first". Each run has one answer (section 5, *Commands answer*). SDK: `host.commands.on(id, ({ text }) => ...)`.
   - Available: To-do *Add a task*, Timer *Start the timer* (minutes, empty uses the setting), Lịch âm *Add a date* (0.4.1). To-do and Timer moved to `apiVersion` 3 with `contributes.widgets` + `commands`. A package can run another package's commands that take `input` with `host.commands.run` when it declares `permissions.commands` (section 5).
   - Notes (0.4, `plugins/glyx.notes/quick.js`): *Add to Notes inbox* / *Thêm vào Ghi nhanh* (`note:`, `ghi:`) adds a line to the `inbox` note ("Inbox" / "Ghi nhanh", created the first time; renaming or pinning keeps the id), *Today's note* (`today:`, `homnay:`; text optional) opens the day's note `day-YYYY-MM-DD` by `host.timeZone` (titled with the long date in `host.locale`, the entry has `day`) with `{ open: true }` after writing `prefs.last`, or adds a line to it. The added line: `[ ] x` becomes `- [ ] x`, a line that already has a list marker stays as is, anything else becomes `- x`, at most 1000 characters; written at the end with compare-and-set (`state.cas`), the writer of that note on the same page saves first and then takes the new text as if from another page; over 20000 characters or with storage full it gives `{ ok: false, say }`. It runs in the hidden frame `@app:glyx.notes` (never drawn: the index comes from `w.state`). Old day notes with nothing written (not pinned) are dropped when *Today's note* runs. The screen has a *Today* button (Alt+T).
   - Notes (0.5, `plugins/glyx.notes/send.js`) sends a line to another package with `host.commands.run`, declaring `permissions.commands: ["glyx.todo/add", "glyx.calendar/add"]`: *Add to To-do* (Ctrl+Shift+T) sends the text of an unfinished task (`- [ ] …`, Markdown marks removed, at most 300 characters), *Add date to Lịch âm* (Ctrl+Shift+L) sends `"<date> <name>"` for a line with a date (`2026-12-24`; `24/12/2026` and `24/12` in the day/month order of `host.locale`, without a year it is the next occurrence, once; `L 01-15` lunar; a date that does not exist stops it; the name is the line without the date and marks, at most 60 characters, and the note's name if nothing is left). Available in ⋯ and by key, and in the status bar when the cursor is on that line ("→ To-do", "→ Lịch âm"). With several lines selected it sends them one by one, at most 20, 320 ms apart (the host accepts one every 300 ms); if too long has passed since the key or click, it stops and asks *Send the rest* rather than letting the host ask line by line. The note does not change. Errors are worded for the user (no To-do card yet, not installed, needs setup); `NOT_RUN` and `FAILED` have *Retry*, which sends what was not sent.
   - **Service**: `contributes.services` `{ id, entry, name? }` (one per package, `entry` required). `glyx.yml` has `services: [{ plugin, config?, hidden? }]`; each service is an instance `@svc:<plugin>` (`state.rs` `build_service`, sharing `package_instance` with the pet), with options and secrets like a widget. The shell runs it in a hidden frame (`mode: "headless"`), not counted in the ceiling of 8 headless widgets. The tray or a pill calls it by plugin id or `@svc:<plugin>` (`find_widget`); Tray & pills lists it.
   - **Settings › Services & commands** (`src/plugins-settings.js`, called Settings › Plugins until 2026-12-15): turn each service on/off, options and keys, *Apply*; the list of the packages' commands.
   - Sample package `packages/cleon.uptime`: checks an address every few minutes, Up/Down on a pill, a notification on change.
   - `events` exists since step 4 (`host.emit`).
   - **`accounts` later**: today each service (Jira, GitLab, Linear, GitHub, Home Assistant) is used by only one widget, so a shared sign-in saves nothing yet. Do it when a service has two widgets or more.
   - Not yet checked in the real app: the global shortcut, commands running in a hidden frame, services. The command palette was checked in a test page.
6. User themes (`themes.md` §5) come last, because foreign CSS in the main window needs careful review. Done 2026-11-10: `contributes.themes`, kind `theme`, CSS checked in `skin_css.rs` (details in themes.md §5), the skin shows in Settings › Appearance and the page's skin menu like a built-in skin, sample package `packages/cleon.dusk`. Not yet: fonts in packages, a code deco layer for package skins.

7. **Gallery by kind** (done 2026-11-12): the tabs Templates, Widgets, Mini apps, Pets, Plugins, Themes (`src/gallery.js` `TABS`, `tabItems`). No list is added to the catalog: every tab except Templates takes from `sources`, filtered by each entry's `kinds` (catalog.rs already keeps `kinds`; an entry without `kinds` is a widget). A package that is both a widget and an app is in both tabs; installing from either tab installs the whole package. An empty tab says plainly that the catalog has nothing of that kind yet. Settings › Gallery has a Browse button for each tab; Settings › Plugins has "Find more plugins", which opens the Plugins tab. The website (`glyx-website/tools/build.py`) writes `kinds` for each package, computed like `compute_kinds`, and checks the pages of apps, pets, assistants, services instead of only `entry`.

## 9. Questions to settle

1. ~~Names of the kinds~~: settled, **Widget, Mini App, Pet, Assistant, Plugin, Template, Theme**.
2. ~~Positioning~~: settled, keep "dashboard" as the first sentence (section 6.4).
3. ~~Mini apps in the Minimal edition~~: settled, yes (section 6.4).
4. ~~Beage~~: settled, it is a **Pet**, named **Beagle**, out of the installer (section 7).
5. ~~Mini App~~: settled, it is widget + its own screen; the widget comes first, a screen only is still allowed (section 3.1).
6. ~~Pet with a widget~~: settled, **no**. A pet or assistant package has no `widgets` or `apps`; `plugins.rs` rejects a package that declares both (section 4.1).
7. ~~The Assistant branch~~: settled, **build the Assistant too**, in the same round as Pet (sections 4.5, 8).
8. ~~AI providers~~: settled, **Anthropic and OpenAI from the start** (section 4.5, *Providers*).
9. ~~The `share` permission~~: settled, **done in the first round**, with the Assistant (sections 4.5, 8).
