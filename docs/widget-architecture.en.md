# Widget architecture

This document describes what parts a widget is made of, how each part behaves when the widget changes size, where actions (buttons, toolbar, search box) go, where state lives, and what the contract between host, SDK and plugin is. The goal is a model general enough that outsiders who write widgets with the SDK can still handle their own cases, not only the 14 built-in widgets.

Read with: [widget-sizes.md](widget-sizes.en.md) (size tiers, the 24 × 16 grid, what the host has done), [grid.md](grid.en.md) (the grid, `data-fit`, `data-bottom`), [DESIGN.md](DESIGN.en.md) §4 (manifest, permissions, SDK; the host now speaks apiVersion 3, the full surface is in `sdk/glyx-sdk.d.ts`). Data kept apart from plugins (language packs, images, downloaded themes): [packs.md](packs.en.md).

Mockup: [ui/anatomy.html](ui/anatomy.html) (launch `ui-mockup`, http://localhost:5180/anatomy.html): Weather, Markets, Tech news in every declared shape, exact px at 1282, each part outlined by role, the header lays out actions by space and overflows into ⋯ (the *Mở ⋯* button), the symbol search panel of Markets.

Section 13 is the review round: the gaps found, the adjustments and the new order of work.

Status marks: **[done]** is in the code, **[proposed]** is not done yet.

## 1. Three layers

| Layer | Where | Owns |
|---|---|---|
| **Host** (shell) | `src/` | card frame, header, system buttons, size on the grid, expanded panel, ⋯ menu, writing `glyx.yml`, permissions |
| **SDK** | `sdk/glyx-sdk.js`, `.css`, `.d.ts` | the contract: size events, `data-*` attributes, the adaptation mechanisms, the API to call the host, type and colour tokens |
| **Plugin** | `plugins/<id>/` | data, the content parts, the rules for which part shows at which size, handling actions |

The rule for dividing work: **what is the same in every widget, the host or the SDK does**; the plugin only declares. A plugin does not draw its own refresh button, measure whether there is still room for a toolbar, or write its own "hide the last rows one by one" logic. It says "this is the toolbar, this is the list, this part matters more than that one", and the rest runs by itself.

Plugins run in a sandboxed iframe (`allow-scripts allow-forms`, opaque origin; forms are only heard by the page, CSP `form-action 'none'` does not let them be sent). Everything outside the iframe (header, ⋯ menu, expanded panel) must be drawn by the host; the plugin only controls them through the SDK. This is why the header and actions must be a declarative API, not free HTML.

## 2. Anatomy of a widget

```
┌─ Frame (host) ────────────────────────────────────────────────┐
│ ● TITLE            [plugin toolbar]         ⤢  ↻  ⚙  ⋯       │ ← Header (host)
├───────────────────────────────────────────────────────────────┤
│  Body (plugin, iframe)                                        │
│  ┌ hero ──────────────┐ ┌ detail ─────────────────────────┐   │
│  │  ☁ 28°             │ │ Hà Nội · Overcast · H30 L25     │   │
│  └────────────────────┘ └─────────────────────────────────┘   │
│  ┌ series ───────────────────────────────────────────────┐    │
│  │ Now 12h 14h 16h 18h ...                               │    │
│  └───────────────────────────────────────────────────────┘    │
│  ┌ collection ───────────────────────────────────────────┐    │
│  │ Sa ☁ 31°  Su ☁ 30°  Mo ☀ 29° ...                       │    │
│  └───────────────────────────────────────────────────────┘    │
│  footer: Weather data by Open-Meteo.com          (data-bottom) │
└───────────────────────────────────────────────────────────────┘
       ╰ resize grip (host)        ╰ status dot + error strip (host)
```

### 2.1 Frame, drawn by the host

- **Card:** background (`card` / `plain` / `tinted`), border, rounded corners, its own accent, density, text size (Settings › Appearance). **[done]**
- **Resize grip** on the bottom edge, snapping to tiers. **[done]**
- **Status dot** in the header: green ok, yellow loading, red error. **[done]**
- **Error strip** (`.w-err`) under the header on `setStatus("error")`, a "Needs setup" block when required configuration is missing. **[done]**

### 2.2 Header, drawn by the host

From the left:

1. **Status dot** + **title** (cut with `…` when narrow). **[done]**
2. **Plugin toolbar** (section 5): the actions the plugin declares, drawn by the host **[done]** (`src/actions.js`). RSS still draws its own toolbar in the iframe with `setHeader({ inline: true })` until it is moved (batch 3).
3. **System buttons:** ↻ refresh **[done]**, ⚙ settings **[done]**, ⋯ overflow menu **[done]**. Panel (section 6) **[done]**, opened by the plugin's `panel` action or `host.openPanel`; a separate ⤢ expand button of the host **[proposed]**. Hidden when the pointer is not over it, as now.

The header is 30 px high. At 2 rows high or mini width, the header only shows on hover (`head-hover`, widget-sizes.md §4.5) **[done]**; then the plugin toolbar also only shows on hover, or all goes into ⋯.

### 2.3 Body, drawn by the plugin

The body is the plugin's page, exactly as high as the frame, never scrolling on the dashboard (grid.md §4.1). It is built from **parts**. Each part has **one role**; the role decides how that part adapts to size (section 3).

### 2.4 Overlays, drawn by the host

- **⋯ menu:** actions with no room left in the header, plus Refresh and Widget settings. **[done]**
- **Expanded panel:** the widget opens large in an overlay on the dashboard, allowed to scroll, for search, the detail of one item, see all (section 6). **[done]**
- **Native confirm dialog** of the operating system (already there for Claude sign-in, AI usage setup). **[done]**

Small popovers inside the iframe (tooltip, short dropdown) are fine, but only when they fit in the frame. Anything that needs more room than the frame uses the panel.

## 3. Parts and roles

Each part in the body is given a role with `data-part="<role>"` **[done]** (already in the SDK, see the end of the section). The SDK uses the role to apply the default adaptation mechanisms; the plugin can still override with CSS.

| Role | What it is | Examples | Default adaptation |
|---|---|---|---|
| `glance` | One number or one summary line, meaningful on its own | 28°, 10:42, CPU 13 %, 5h 42 % | always shown; text scales with `--rows` (24–64 px); the only thing at mini |
| `hero` | The main part, large, seen at a look | time + date, temperature + icon + place, the Timer ring, the calendar sheet | scales with `--rows`; on top in a narrow column, to the left when wide |
| `detail` | Secondary information, as label–value or small lines | H/L, humidity, wind; Ultra plan; time zones | hidden when there is not enough room (low priority) |
| `series` | A series over time or categories, its number of cells grows with width | next hours, 7 days, hourly bar chart, sparkline | cells = `floor(width / minimum cell size)`; hidden at `line` height |
| `collection` | A list or grid of items, the number of items by room | news, stock symbols, tasks, services, bookmarks | `data-fit`: drop items from the end; at `half` width and up split into 2 columns |
| `chart` | A drawing that fills the remaining room | CPU graph, price chart, clock face | `flex:1`, redrawn at the real size (`onSize`) |
| `controls` | Controls inside the body (not the toolbar) | Start/Skip of Timer, the "Add a task" box, minute chips | always shown if the widget is a tool; shrinks to icons when narrow |
| `footer` | Source line, update time, totals | "as of 10:10", Open-Meteo credit, "3 left" | `data-bottom`: sticks to the bottom; hidden at `line` height, turned into a `title` |
| `media` | Image, video, slides that fill the frame (added after the review, 13.1d) | RSS news image, slides, camera image | `object-fit: cover`, ratio by the frame; hidden first when room is short at `narrow` × `short` |
| `notice` | Something the user needs to do (added after the review, 13.1d) | "Sign in with Claude", "1 feed failed", "API key needed" | always shown, over low-priority parts; at small sizes shrinks to ⚠ on the glance |

Two roles are required for **every** widget: `glance` (for the mini size, the pill and the tray icon) and at least one main content part (`hero` or `collection`). The other roles are optional.

Already in the SDK **[done]**: `data-part` with defaults by role (section 4.3), `.glance` / `.hero-num`, `media` filling the frame with `object-fit: cover`, `chart` filling the remaining room, `footer` sticking to the bottom like `data-bottom`, `notice` in the warning colour. Chart colour tokens `--series-1..6`, `--up`, `--down`, `--grid-line` change with the theme.

A role is not a fixed HTML tag: a part can be a `<div>`, `<ul>`, `<svg>`. The SDK only reads attributes.

## 4. Size and the content ladder

### 4.1 Four numbers in the manifest

```json
"size": {
  "shapes": ["3x2", "6x2", "6x4", "12x2", "6x8", "12x4", "12x8", "24x4"],
  "default": "6x8",
  "adaptive": false
}
```

- `shapes`: the tier shapes for which the widget has its own layout. **[done]**
- **min / max**: need not be written, they are the bounding box of `shapes`. **[done]**
- `default`: the size when first added. Pick the smallest size at which the widget looks "complete" (widget-sizes.md §7). **[done]**
- `adaptive`: the widget has a `collection` part or can page, so it can be shorter than its content. **[done]**

### 4.2 The content ladder

Each widget has a **content ladder**: the list of parts in order of priority, and for each size class which parts show, in what form. This is the table a plugin must work out before writing code (section 9 has the ladders of the 14 widgets).

Example, Weather:

| Part | mini 3×2 | tiny 6×2 | small 6×4 | medium 6×8 | medium · wide 12×4 | large 12×8 | large · strip 24×4 |
|---|---|---|---|---|---|---|---|
| glance (temperature) | **28°** + icon | 28° + icon | in hero | in hero | in hero | in hero | in hero |
| hero | | + place | icon 48, 40 px, place, condition | as small | on the left | top left | block 1 |
| detail | | | H/L | H/L + 6 figure cells | H/L | 6 figure cells | H/L, rain % |
| series: next hours | | | 4 hours | 6 hours | | 12-hour chart | block 2: 12 hours |
| collection: 7 days | | | | | 7 days on the right | 7 days under the chart | block 3: 7 days |
| footer (Open-Meteo) | `title` | `title` | small line | small line | small line | small line | small line |

Read by column: **mini has only the temperature, medium has today's weather by hour, large has the whole week**. Read by row: each part **appears at one class** and then **grows** (4 hours → 6 hours → 12-hour chart); no part disappears on its own when the widget gets bigger.

Three rules for every ladder:

1. **Add, do not enlarge.** One tier up shows the next part in the ladder. Only `glance` and `hero` are enlarged with `--rows`, and they have a ceiling (64 px).
2. **Change direction with width, change amount with height.** At `half` / `full` width the parts are laid out as columns side by side (hero left, collection right); taller adds items to `series` / `collection`.
3. **An off-tier size falls back to the tier below.** 6×6 uses the 6×4 ladder plus the extra room for `collection` / `chart` (widget-sizes.md §3.3).

### 4.3 Five adaptation mechanisms

In the order the SDK applies them. A normal plugin only needs mechanism 1 and markers for 3 and 4.

| # | Mechanism | What the plugin does | Status |
|---|---|---|---|
| 1 | **Show/hide by size class** | `data-min-w="half"`, `data-min-h="short"`, `data-max-h="line"` on a part; the SDK sets `data-off`. Defaults by role: `footer`, `detail`, `series` need `short` height | **[done]** |
| 2 | **Change layout with width** | CSS on `html[data-w]`: `narrow` stacks, `half` / `full` split into columns | **[done]** (the attributes); the plugin writes its own CSS |
| 3 | **Fill the list** | `data-fit` on a `collection` part; the SDK drops items from the end until it fits | **[done]** |
| 4 | **Drop by priority** | `data-keep="1..9"` on parts; if it still overflows after step 3 the SDK hides (`data-dropped`) the part with the smallest number first, on equal numbers the lower part first, and gives items back to the list after each drop. Defaults by role: `footer` 2, `media` 3, `detail` 4, `series` 5, `chart` 6; `glance`, `hero`, `collection`, `controls`, `notice` are never dropped, unless given a `data-keep` of their own. Before this step the SDK squeezes (`html[data-squeeze]`), and last it checks what still spills (`data-overflow`, docs/responsive.md §2) | **[done]** (only when the widget has a fixed height) |
| 5 | **Scale the main element** | class `.glance` / `.hero-num`, or `var(--glance-size)` / `var(--hero-size)`: the SDK computes from the card's px (glance 20–64 px, 40 % of the height / 24 % of the width; hero 24–64 px, 30 % / 16 %) | **[done]** |

Mechanism 4 is the safety net for outside plugins: write a single layout, number the priorities, and the widget still never overflows at small sizes. For a good layout at each size use 1 and 2.

Never: scrolling inside the card, text smaller than 11.5 px, cutting a list row in half, or leaving half the frame empty at large sizes (better not to declare that size in `shapes`).

### 4.4 Two rows high and the pill are one

At `line` height (72 px, no header) the widget only has room for **one summary line**. That line is exactly what the widget puts on the tray icon and the floating pill (DESIGN.md §13.1), so both share one source **[done]**:

```js
host.glance({ emoji: "☁", text: "28°", sub: "Hà Nội · Overcast
H 30° · L 25°", trend: "up" });
host.glance({ text: "42%", rows: [{ name: "5h", value: "42%", progress: 42, level: "warn" }, { name: "7d", value: "18%", progress: 18 }] }, "claude");
host.glance(null);            // clear
```

- The type is the pill's `Label` (`text`, `sub`, `icon`, `rows`, `progress`, `level`, `tooltip`, `channel`) plus two fields: `emoji` (the SDK draws it as `icon`) and `trend` (`up` / `down`). It reuses `Label` rather than a new type (`value` / `unit` as in the first draft of 13.1e): the pill already has enough structured fields, and 7 plugins already fill them.
- Sent to the tray / pill like `label.set`. If `glyx.yml` does not put the widget on the tray or a pill, that part is quietly ignored and the rest still runs.
- The old `host.label.set` writes to the same place, so every plugin that already set a label (Weather, Markets, System, Typing, Timer, Claude / ChatGPT usage) gets the mini and `line` layouts at once without changing a line.
- **Default glance layout:** when the widget is `line` high or `mini` wide, has a glance (channel `""`, else the first channel), and the page has **no** visible `data-part="glance"` part, the SDK replaces the whole page with its own layout: one row (icon, large text, arrow, sub line or the `rows` as small bars, a `progress` bar) at `line` height; a centred stack at `mini` width when taller. Text colour follows `level`. A plugin that wants to draw the small size itself puts a `glance` part that shows at that size.
- The host uses the glance as the card's `aria-label` (widget name + text + sub line), for screen readers.
- Not done: choosing the channel for a mini widget in Settings (13.1f); for now it is always channel `""` or the first channel.

## 5. Actions

### 5.1 Four kinds

| Kind | Examples | Who draws | Where |
|---|---|---|---|
| **System** | refresh, settings, expand, remove | host | header, ⋯ menu |
| **The widget's** | List / Grid, range 1D / 5D / 1M, tabs Top / New, pages ‹ ›, "12 new stories", find a symbol | drawn by the host, declared by the plugin **[done]** (5.2) | header (toolbar), overflowing into ⋯ |
| **On an item** | open a story, hide a story, tick a task, open a service | plugin | in the body, shown on hover over the item |
| **Input** | search, add a task, add a symbol, change the minutes | plugin | in the body if there is room, else in the panel |

### 5.2 Declaring the widget's actions

Declared statically in the manifest (so the host can draw them even before the plugin has loaded, and so the ⋯ menu, shortcuts and Settings all know them), updated dynamically through the SDK **[done]**, except `key` (shortcut) and `confirm`, still proposals (13.7):

```json
"actions": {
  "search": { "kind": "button", "icon": "search", "label": "Find a symbol", "panel": "search" },
  "range":  { "kind": "choice", "label": "Chart range", "config": "range",
              "options": { "1d": "1D", "5d": "5D", "1mo": "1M", "1y": "1Y" } },
  "layout": { "kind": "choice", "label": "Layout", "variant": true, "icons": { "list": "list", "cards": "grid" } },
  "fresh":  { "kind": "button", "label": "New stories", "badge": true, "hidden": true }
}
```

```js
host.actions.on("fresh", () => goNewest());
host.actions.update("fresh", { hidden: false, badge: 12 });   // "12 new"
host.actions.update("page", { text: "2 / 42", disabled: false });
```

The kinds:

| `kind` | Drawn as | Value |
|---|---|---|
| `button` | an icon or text button, can have a badge | a click event |
| `toggle` | an on/off button | `true` / `false` |
| `choice` | a segmented button (≤ 4 options) or a select menu | a key in `options` |
| `pager` | ‹ `2 / 42` › | current page, total |
| `tabs` | a row of tabs under the header (HN Top / New / Best…) | a key |

Value bindings:

- `config: "<key>"`: the choice is written straight to the widget's `config.<key>` in `glyx.yml` (with the same schema check as Settings). The toolbar and Settings always agree.
- `variant: true`: the choice is the widget's variant (List / Grid of RSS, List / Cards of Markets).
- `panel: "<route>"`: a click opens the panel at that route (section 6).
- `fullscreen: true`: a click gives the widget the whole screen, another takes it back (settings.en.md, *Full screen*).
- `menu: true`: always in the ⋯ menu, not drawn on the title bar, for a choice for which the page also has its own button in the body (Typing: the time range and Keys/Words/Both have buttons on the chart; the ⋯ menu is their place when the card is too short to have those buttons).
- None of these: **session state** (section 7), kept by the plugin itself.

### 5.3 Where actions go by size

The host lays out actions by **priority** (declaration order) in the room left in the header after the title; what does not fit goes into ⋯. No plugin has to measure room.

| Width class | Header | Body |
|---|---|---|
| `full` / `half` | all actions, `choice` as a segmented button with text | input right in the body (search box, add-task box) |
| `narrow` | the first 2–3 actions, as icons; the rest in ⋯ | input shrinks to one line, or a button that opens the panel |
| `mini` / `line` height | only ⋯ (shown on hover) | none; a click on the body opens the panel |

`tabs` only show from `short` height; below that, the selected tab is a `choice` item in ⋯.

## 6. Display modes and the panel

The same plugin page can run in several **modes** **[done]**, read through `host.mode` (`"card" | "panel" | "headless" | "pet" | "assistant"`, `sdk/glyx-sdk.d.ts`) and `html[data-mode]`:

| Mode | Frame | Scroll | Used for |
|---|---|---|---|
| `card` | a cell on the grid | no | default |
| `panel` | an overlay of ~ 12 × 14 cells in the middle of the window (at least 560 × 520 px), with its own header and close button | **yes** | search, the detail of one item, see all, quick edits |
| `headless` | a hidden iframe nobody sees; render does not run, only glance, `onData`, `onTick` (widget-data.md §5.1.4) | no | a widget on the tray or a pill while it is on another page |
| `pet` | the page of a pet on the dashboard ([extension-kinds.md](extension-kinds.en.md) §4), @experimental | no | pet |
| `assistant` | the page of the assistant in its drawer on the right ([assistant.md](assistant.en.md) §4) | no | assistant |

The glance (`host.glance()`) is not a mode: it has no DOM; the host draws it into the pill, the tray icon, the default `line` size, from the card or the headless frame.

The panel is a second copy of the plugin page (a new iframe, the same `storage`, the same config), opened at a **route**:

```js
host.openPanel("search");                 // from an action { panel: "search" } or called directly
host.openPanel("detail", { id: "FPT" });  // click a symbol
// in the panel:
host.route;  // { name: "detail", params: { id: "FPT" } }
host.closePanel({ added: "FPT" });        // hands the result to the card: host.onPanelResult(cb)
```

Three routes should become familiar across widgets:

- `search`: find and pick (stock symbol, city, GitHub repo, time zone).
- `detail`: one item made large (a symbol with the full chart, a story with a large image and description, a service with its latency history).
- `all`: the whole list, not limited by the frame, scrollable (every story, every task, every bookmark).

A click on the body at `mini` / `line` size opens the default route (`manifest.panel.default`, usually `all` or `detail`). So a small size is never a dead end: there is always a way to the full content.

## 7. State

| Kind | Lives in | Changed by | Examples |
|---|---|---|---|
| **Configuration** | `glyx.yml` (`config`, `variant`, `rows`, `cols`…) | Settings; `config:` / `variant:` actions | the symbol list, city, feeds, chart range |
| **User data** | declared state (`host.state`, docs/widget-data.md §4.4), or the old `host.storage` (per widget or per shared key) | actions in the body | tasks in To-do, hidden stories, read stories, laps |
| **Session** | the page's memory | unbound toolbar | the RSS page being viewed, the open HN tab, the slide being shown |
| **Cache** | the source of `host.widget` (`@src/…`), the old `host.cache` / state `kind: "cache"`, its own file `data\cache\<plugin>.json` | refresh | the last read, to show at once when the app opens |

Rules:

- What the user expects to **still be there after reopening the app** is configuration or data, not session. Today two places differ: the HN tab only lives for the session (`main.js`: "for this session only"), and the List / Grid button of RSS changes the layout but does not write the variant. With declared `actions`, both become `config:` / `variant:`.
- The card and the panel share configuration and data; session state is not shared, unless the plugin passes it through `openPanel(params)` / `closePanel(result)`.
- A plugin does not write `glyx.yml` itself outside the keys declared in `actions`. Adding a symbol from the search panel is `host.config.patch({ symbols: [...] })`, only allowed for keys with `"quick": true` in the schema **[done]**, and the host checks it as when Settings is saved.

## 8. Data, refresh and size

- **Fetch once, draw by size.** `onRefresh` (or `load` of a `host.widget` source) fetches data; `onSize` (or `render` with `changed: ["size"]`) only redraws from the data already there. A size change does not touch the network.
- **The exception when a size needs more data:** if the widget grows and needs more than what was fetched (Markets from 2 to 12 symbols, one chart request per symbol), fetch the missing part, not everything again. Shrinking does not drop data already there.
- **Do not fetch for a part that never shows:** a widget whose largest `shapes` entry is 6×4 does not need a 7-day forecast. Decide by `shapes`, not by the current size, so enlarging does not have to wait.
- **The refresh period** does not depend on size (`manifest.refresh`, `refresh:` in `glyx.yml`). **[done]**
- **Declared sources (`host.widget`).** The widget declares a `source` (`load`, `key`, `each`, `every`, `keep`) in place of `onRefresh` + `host.cache`: the host keeps the last data of each key in `data\cache\<plugin>.json` (shared between instances with the same key), says which frame runs `load` (`source.claim`, with a lease), keeps the schedule per key (`svc/source.rs`, period: the instance's `refresh:` > `every` > `manifest.refresh`), backs off on errors (30 s, 1 minute, 2 minutes, 5 minutes, then the period), stays still when offline, and keeps old data up to `keep` on errors. Changing an option used only in drawing (not in `key`) does not reload; opening the page draws at once from the cache, and does not reload while the cache is newer than half the period. The mark and the sentence "Showing the data of HH:MM" are written by the host from the source's state. Several named sources (`sources`): Markets has `quotes` for the card (one part per symbol, adding a symbol loads only that symbol) and `detail` for the panel, keyed by the route and the selected range; only the first source follows the instance's `refresh:`. The age ("3 minutes ago", today or yesterday) runs on the `tick` of `host.widget`, not on its own `setInterval`. Details: [widget-data.md](widget-data.en.md) §4.3, §5.2, §12.3, §12.5. **[done, batch 3: RSS, Releases; batch 5: Hacker News, Markets, Weather, Exchange rates and every declared widget, Monitor; batch 6: System, Typing, Clock, Claude usage, ChatGPT usage, Timer, Calendar; batch 8: To-do, Vocab (state, no source)]**; plugins using `onRefresh` run as before. No built-in plugin still calls `host.cache`.
- **Sources the host provides.** `source: { from: "system" | "keys" | "aiUsage" | "clock", args }` has no `load`: the host reads on the widget's period itself (`svc/provided.rs`) and pushes to every frame of the key, even when the widget is on another page; the two System widgets share one sampling loop so they do not drift apart, Typing is pushed every second while typing, AI usage keeps the last read so the app draws at once on opening. `onData` runs at each push, `runner` is true in exactly one frame of each widget: the threshold notifications of AI usage run there; the warning border (`setPresence`) of System and AI usage is computed in `glance` (card or hidden frame, not panel), so a reloaded page sees it at once from the data held. Changing `refresh:` makes the SDK `peek` again, and the host reads on the new period at once. `clock` reads nothing, it only tells the host the page's `tick` rhythm. Details: [widget-data.md](widget-data.en.md) §4.3.4, §12.6. **[done, batch 6]**
- **A widget on another page with a label route (tray, pill).** The shell runs it in a hidden frame (`mode: "headless"`, at most 8, `src/headless.js`): it does not draw, but it receives data, ticks, `onData`, and sends the glance, so the label does not freeze. When the window is hidden, the host sends `glyx:clock` (at the start of each minute; every second for a frame with a seconds `clock` tick) to the frames with a label route, because the browser throttles the timers of a hidden page. **[done, batch 6]**
- **Alarms.** `host.alarm.set(name, at, { title, body })`: the host keeps the time and shows a notification at the right moment, even when the window is hidden or the page is not running, and survives a restart if still in the future; the page listens with `onAlarm`. Timer uses it for the end-of-time bell. **[done, batch 6]**
- **Read-only data folder.** While the data folder is being moved, or when the chosen folder is gone, every write to it (store, alarms, keystroke counts, prefs, plugin installs) is refused with `READ_ONLY` before anything changes; the cache still changes in memory. A strip under the title bar offers *Retry*, *Use the default folder*, *Run read-only*; when a widget's write is refused, the card's error strip says why. The first time a new version opens old data, it copies `data\` to `data.bak-<ts>` once; `maxAge`/`max` trim daily. Details: [widget-data.md](widget-data.en.md) §5.4, §12.7. **[done, batch 7]**
- **Refused writes, old and new plugins.** Store full (`QUOTA_EXCEEDED`), value too large (`TOO_LARGE`): the operation is dropped from the page and the card's error strip says so, with a button that opens *Settings › Widget data* at the plugin's row. A page running code older than its data (`STALE_CODE`, an install over it): the shell reloads that frame once per version. A plugin taken back to a version older than its data: reads work, writes get `READ_ONLY` "This data was made by a newer version of the plugin.". To-do and Vocab run on `host.widget` (the host's tick while the window is hidden); Bookmarks adds/removes links with the list operations of `config.patch`, and the config backups of those small edits are merged within 5 minutes; *Duplicate* copies state declared `copyOnDuplicate`; the preview in the drawer writes state to a draft layer in memory; removing a widget in Edit layout has Undo. Details: [widget-data.md](widget-data.en.md) §12.8. **[done, batch 8]**

## 9. Loading, empty and error states by size

| State | mini / `line` | small | medium and up |
|---|---|---|---|
| Loading for the first time | glance is a faded "–" | skeleton of the hero | skeleton of every part shown at that size |
| Has old data, refreshing | as normal, yellow dot | as normal | as normal |
| Error, has old data | old data, red dot, `title` is the error | old data + a one-line error strip | old data + error strip |
| Error, no data | red "!", click opens Settings | a one-line message + Retry | message, cause, Retry, Open settings |
| Empty (no items) | glance "0" or "–" | one line "No …" | that line + a create action (Add a task, Add a symbol) |
| Needs configuration | "⚙" | "Set up" | the host's "Needs setup" block **[done]** |

The host already has the error strip and the "Needs setup" block. **[proposed]** The SDK has `host.setStatus("empty", { action })` and draws a default skeleton from the roles of the parts (hero: one block, collection: bars).

## 10. Applied to each widget

For each widget: the parts (by role), actions, input, state, panel, and a summary of the content ladder from small to large. The detailed size of each shape is in widget-sizes.md §5; here it is the architecture.

### 10.1 Weather

- **Parts:** glance (temperature + icon) · hero (icon, temperature, place, condition) · detail (H/L, rain, humidity, wind, UV, sunrise/sunset) · series (next hours) · collection (7 days) · footer (Open-Meteo, required by CC BY).
- **Actions:** switch units °C / °F (`choice`, `config: units`, in ⋯). Change city: `button`, `panel: "search"`.
- **Panel:** `search` (find a city, writes `config.location`); `detail` **[done, 0.4]** (`plugins/glyx.weather/detail.js`): 10 days to pick from; the picked one has a chart by the hour (temperature, rain, wind, UV) and 8 figure tiles. Opened by the *Details* button or a click on the card; a click on a day of the card opens it at that day. The extra figures load only while the panel is open (source `detail`).
- **Ladder:** temperature → + place → + H/L and 4 hours → + figures, 6 hours → + 7 days → 12-hour chart + 7 days.
- **Merging variants:** `compact`, `full`, `week` become one layout by size; keep the old variant names to read an old `glyx.yml` (mapped to the nearest `shapes`).

### 10.2 Markets

- **Parts:** glance (first symbol: price + %) · collection (the symbols: name, sparkline, price, %; in Cards, cards with a chart) · footer ("Today · as of 10:10").
- **Actions:** find a symbol (`button`, `panel: "search"`) · chart range 1D / 5D / 1M / 6M / 1Y (`choice`, `config: range`) · List / Cards (`choice`, `variant`).
- **Input:** the symbol search box. At `half` width and up and `tall` height: the search box sits right above the list, and results replace the list for a while. Narrower: a 🔍 icon in the header opens the panel.
- **Panel:** `search` (search by symbol / name at Yahoo and DNSE; pick → see `detail`, or "Add to list" writes `config.symbols` through `config.patch`) · `detail` (one symbol: a large chart with axes, high/low, volume, change the range) · a click on a row of the card also opens `detail`.
- **Ladder:** first symbol → 1 symbol + sparkline → 2 symbols → 5 symbols → 2 columns / 3 × 2 cards → 6 × 2 cards with axes.
- **Data:** fetch charts only for the number of symbols shown (section 8).

### 10.3 RSS

- **Parts:** glance (number of new stories, newest title) · collection (stories: list, grid, headlines, slides) · footer ("More stories", lower pages).
- **Actions:** "N new stories" (`button`, badge, only shown when there are some) · hidden stories / Undo (`button`, only shown when there are some) · page ‹ 2 / 42 › (`pager`) · refresh (system) · List / Grid (`choice`, `variant`). At `narrow`: "N new" and the pager remain, List / Grid goes into ⋯.
- **On an item:** open the story (browser), hide the story (×), mark as read.
- **Panel:** `all` (every story, scrolling, filtered by source) · `detail` (large image, description, source, open button).
- **Ladder:** 1 scrolling headline (strip) → 3 headlines → 4 stories with images → 2 × 2 grid → lead story + cards → newspaper page (gigantic, its own page).
- **Today:** the toolbar is drawn in the iframe with `setHeader({ inline: true })`; moving to `actions` removes the measuring of `--head-left` / `--head-right`.

### 10.4 Hacker News

- **Parts:** glance (top story: points) · collection (stories: title, site, points, author, comments).
- **Actions:** feed Top / New / Best / Ask / Show / Job (`tabs`, `config: feed`; today it only lives for the session).
- **On an item:** open the story, open the comments.
- **Panel:** `all`; `detail` (top comments, open on HN).
- **Ladder:** strip of 1 story → 2 stories → 6 stories → meta on the same line → 18 stories.

### 10.5 Clock

- **Parts:** glance (time) · hero (large time, date, week) · detail (day progress bar) · collection (time zones) · chart (analog face).
- **Actions:** 12 / 24 hours (`toggle`, `config: hour24`, in ⋯), show seconds (`toggle`, `config: seconds`).
- **Panel:** `search` (add a time zone) · `all` (every time zone with a day/night bar, to compare meeting times).
- **Ladder:** time → time + date → + day bar → + time zones (a right column when wide) → analog face + 8 zones.

### 10.6 Timer

- **Parts:** glance (time left, phase) · hero (the ring) · detail (phase, round 2/4, rounds today) · controls (Start / Pause, Skip, Reset, Lap; minute chips) · collection (stopwatch laps).
- **Actions:** switch mode Pomodoro / Timer / Stopwatch (`choice`, `variant`, in ⋯).
- **Input:** any number of minutes (the "…" chip): in the body from small; at mini it opens the panel.
- **Ladder:** number + ▶ → small ring → ring + buttons → large ring + chips + pomodoro dots → ring + chips + laps side by side.
- **Special:** controls are the main part, so even mini has the ▶ / ❚❚ button (click on the glance).
- **Time up:** the host's alarm (`host.alarm`), so the notification comes on time even when Glyx is in the tray; the pill counts every second thanks to the host's tick while the window is hidden ([widget-data.md](widget-data.en.md) §12.6).

### 10.7 Claude usage, ChatGPT usage

- **Parts:** glance (5h %) · hero (plan) · series (5h, 7d bars) · collection (Today: tokens, cost, by model) · footer (exact / estimate · now).
- **Actions:** Sign in, Renew, Remove status line of Claude are the plugin's system actions, shown in the body when needed (a state, not a toolbar).
- **Panel:** `detail` (7-day history by hour, by model).
- **Ladder:** 5h % → 5h + 7d mini → plan + two bars → + Today → two columns.
- **Constraint:** the two widgets have the same part structure at every size (grid.md rule 4).

### 10.8 System

- **Parts:** glance (CPU %) · series (CPU, RAM: bar + 5-minute trace) · collection (drives) · chart (CPU / RAM graph of the Graph variant) · footer (uptime, cores, threads).
- **Actions:** Bars / Graph (`choice`, `variant`).
- **New configuration:** the metric for the glance at mini (`cpu` / `ram` / `disk`), shared with the label channel.
- **Panel:** `detail` (the processes using the most CPU / RAM, if there is a permission for it later).
- **Ladder:** CPU % → CPU ring → CPU, RAM, system drive → + traces, every drive, uptime → three blocks across → large graph.

### 10.9 Typing (Keys)

- **Parts:** glance (keys today) · hero (total + compared with yesterday) · series (by hour / 7 days) · detail (wpm, goal, busiest hour).
- **Actions:** keys / words (`choice`, `config: metric`) · Today / Week (`choice`, `variant`).
- **Ladder:** number → number + 7 columns → total + 24-hour chart → + goal, kv → today + week.

### 10.10 Calendar

- **Parts:** glance (date + lunar date) · hero (calendar sheet: large solar date, lunar date) · chart (month / week grid) · detail (can chi, solar term, auspicious hours) · collection (upcoming events, countdowns).
- **Actions:** ‹ Today › (`pager` of the month; session) · Month / Week / Day (`choice`, `variant`).
- **Panel:** `detail` (one day: full lunar calendar, events) · `search`/add a countdown date (`config.patch events`).
- **Ladder:** "30 · 21/9 ÂL" (ÂL: lunar) → small calendar sheet → calendar sheet + next event → month (or the full calendar sheet) → month + upcoming → month + calendar sheet + upcoming.

### 10.11 Monitor

- **Parts:** glance ("3/3 up", coloured by the worst service) · collection (services: dot, name, history bars, ms) · chart (latency) · footer ("2 / 2 up · checked 10:41").
- **Actions:** check now (system refresh).
- **Panel:** `detail` (one service: 24-hour history, last outage) · add a service (`config.patch targets`).
- **Ladder:** "3/3 up" → grid of dots → 2 services → 6 → two columns → + chart.

### 10.12 To-do

- **Parts:** glance ("3 tasks left") · controls (the "Add a task" box) · collection (tasks) · footer (progress, "Clear finished").
- **Actions:** Clear finished (`button`, only shown when there are finished tasks, in ⋯ when narrow).
- **On an item:** tick, edit (double-click), delete, drag to reorder.
- **Input:** the add-task box is always at the top of the body from small; at mini there is none, a click opens the `all` panel.
- **Ladder:** tasks left → input box + 2 tasks → 7 tasks + footer → two columns (open / done).

### 10.13 Bookmarks

- **Parts:** collection (groups → links; as a list or an icon grid). Glance: there is no number to summarise, so mini is 3×4 with the first 4 icons (no 3×2).
- **Actions:** List / Grid (`choice`, `variant`) · groups (`tabs` when there are ≥ 2 groups and it is narrow).
- **Panel:** `all` (every group) · add a link (`config.patch links`).
- **Ladder:** a row of icons → 1 group → stacked groups → groups as columns → start page band.

### 10.14 Releases

- **Parts:** glance (number of new releases not yet seen) · collection (repo, tag, date, "new" mark) · detail (first line of the release notes, when wide).
- **Actions:** mark all as seen (`button`, only shown when there are new releases).
- **Panel:** `detail` (full release notes) · add a repo (`search` on GitHub, `config.patch repos`).
- **Ladder:** 2 releases → 6 releases → two columns → + release notes.

### 10.15 Summary

| Widget | Toolbar (actions) | Search / input | Panel | Session state to turn into configuration |
|---|---|---|---|---|
| Weather | units, change city | city | search, detail | |
| Markets | find a symbol, range, List / Cards | symbol | search, detail | |
| RSS | N new, hidden, pager, List / Grid | | all, detail | List / Grid → variant |
| Hacker News | feed tabs | | all, detail | tab → `config.feed` |
| Clock | 12 / 24, seconds | time zone | search, all | |
| Timer | mode | minutes | | |
| Claude / ChatGPT | | | detail | |
| System | Bars / Graph | | detail | |
| Typing | keys / words, Today / Week | | | |
| Calendar | ‹ Today ›, Month / Week / Day | countdown date | detail | |
| Monitor | | service | detail | |
| To-do | Clear finished | task | all | |
| Bookmarks | List / Grid, groups | link | all | |
| Releases | mark all seen | repo | detail | |

This table shows what the API needs: **`choice` bound to config/variant** (9 widgets), **a `search` panel** (6), **a `detail` panel** (9), **`config.patch`** (7), **badge** (RSS, Releases). No widget needs a free popover outside the frame, so the panel is enough.

## 11. The SDK contract for widget authors

### 11.1 A minimal widget that works at every size

```html
<!doctype html>
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-sdk.js"></script>

<div data-part="hero">
  <b class="glance" id="temp">–</b>
  <span data-min-w="narrow" id="place"></span>
</div>
<ul data-part="collection" data-fit data-min-h="short" id="days"></ul>
<div data-part="footer" data-bottom data-min-h="short" class="faint small">Data: example.com</div>

<script>
  let data = null;
  host.onRefresh(async () => {
    data = await host.fetchJson("https://example.com/now");
    host.glance({ text: `${data.temp}°`, sub: data.place });
    draw();
  });
  host.onSize(draw);
  function draw() {
    if (!data) return;
    temp.textContent = `${data.temp}°`;
    place.textContent = data.place;
    days.replaceChildren(...data.days.map((d) => Object.assign(document.createElement("li"), { textContent: `${d.name} ${d.max}°` })));
  }
</script>
```

```json
"size": { "shapes": ["3x2", "6x2", "6x4", "6x8", "12x4"], "default": "6x4", "adaptive": true }
```

Without a single line of size-based CSS, the widget still: has only the temperature at 3×2 (`place` needs `narrow`), has the place at 6×2, has the list of days from `short` height, the list drops rows by itself, the footer sticks to the bottom, the pill / tray has the temperature.

### 11.2 The API surface

The full list, with types and comments, is **`sdk/glyx-sdk.d.ts`** (apiVersion 3): it is the contract, and the only place that lists every member of `host`; `test/sdk/contract.test.mjs` keeps it in step with `glyx-sdk.js`. The table below is only a map by group to know where to look; when a name is here but not in the d.ts, the d.ts is right. The compatibility rules are in §14.

| Group | Has (see the d.ts) |
|---|---|
| Data model | `host.widget(def)` (source, state, `render`, `glance`, `onData`/`onState`/`onTick`/`onAlarm`), `host.state`, `host.partial`, `host.reject`, `host.hash`: [widget-data.md](widget-data.en.md) §4 |
| Size | `host.size` (`cols`, `rows`, `px`, `fixed`, `w`, `h`, `tier`), `host.onSize`, `html[data-size/w/h/tier]`, `--cols`, `--rows`, `--glance-size`, `--hero-size`, `@container`; `host.visible`, `host.onVisibility`, `host.animateChanges` |
| Adaptation | `data-fit`, `data-bottom`, `host.fit()`, `data-part`, `data-min-w/h`, `data-max-w/h`, `data-keep` |
| Header, actions | `manifest.actions`, `host.actions.on/update/choose`, `host.setHeader({ refresh, inline, focus })`, `host.focused`, `manifest.itemActions` + `host.items.on`, `host.setPresence`, `host.celebrate` |
| Panel, mini app | `host.openPanel(route, params)`, `host.route`, `host.closePanel(result)`, `host.onPanelResult`, `host.mode` (`card`, `panel`, `headless`, `pet`, `assistant`), `host.surface`, `host.openApp`, `host.addCard` |
| Status | `host.setStatus(status, message, { at, stale })` (`host.widget` sends it itself) |
| Summary | `host.glance(glance, channel)`, `host.label.set/clear/emoji/svg` |
| Configuration | `host.config()`, `host.config.patch()` (`quick` keys, list operations) |
| Data and machine | `fetch`, `fetchJson`, `storage` (and `storage.widget`), `cache` (old), `system`, `media` + `media.command`, `keys`, `aiUsage`, `packs`, `alarm`, `notify`, `openUrl`, `clipboard.write`, `onDrop` |
| Dialogs | `host.toast`, `host.confirm` |
| Between packages | `host.video`, `host.commands.on/run`, `host.emit`, `host.share`, `host.pet`, `host.assistant` (some @experimental) |
| General | `host.apiVersion`, `host.pluginApiVersion`, `host.supports` (feature names: widget-data.md §4.10), `host.locale`, `host.timeZone`, `host.t`, `host.strings(table)` (returns `T(key, vars)`: the page's text by key, `{name}` replaced by `vars.name`), `host.el(tag, className, ...children)` (a new element; children are elements or text, `null` and `""` skipped), `host.onTheme`, `host.onTick`, `host.refresh`, `host.onRefresh`, `host.resize`, `host.log` |

Still **[proposed]**: the `"empty"` state with an action and a default skeleton; choosing the glance channel for a mini widget in Settings (13.1f); the host's ⤢ expand button (2.2).

### 11.3 Checklist for a new widget

1. Write the **content ladder** (table 4.2) before writing code: the parts, the roles, which part appears at which class.
2. Have a `glance`. If there is truly nothing to summarise (Bookmarks), drop 3×2 from `shapes`.
3. Every part has `data-part`; every non-core part has `data-min-*` or `data-keep`.
4. Lists are a `collection` with `data-fit`; the footer has `data-bottom`.
5. Actions are declared in `manifest.actions`; do not draw your own toolbar. A choice the user expects to stay after reopening gets `config:` / `variant:`.
6. What needs more room than the frame (search, detail, see all) goes into the panel. A click at the smallest size opens the panel.
7. Draw from the data already there in `onSize`; only touch the network in `onRefresh`.
8. Test at every shape in `shapes`, at 1282 and 1920 px, with empty, failing and long data (very long names, 0 items, 100 items): the **Widget lab** (turn on *Developer mode* in Settings › About & updates, then *Widget lab* there or *Open in Widget lab* in a widget's menu; section 13.13) does this.

## 12. Order of work (first draft; the version after the review is in 13.9)

The host part first, because the 14 widgets and every outside widget will rely on it; then move each widget in the three batches already set (widget-sizes.md, answers given earlier).

1. **Adaptive SDK:** `data-part`, `data-min-*`, `data-keep`, `--glance-size` / `--hero-size`. Pure SDK, the host is not touched.
2. **`host.glance()`** and the default `line` layout, wired to the label / pill.
3. **`manifest.actions`** + the host draws the toolbar, overflowing into ⋯, the `config:` / `variant:` bindings. Move RSS off `setHeader({ inline })`.
4. **Panel** (`openPanel`, route, result) and `host.config.patch`.
5. **Empty state, skeleton.**
6. Move the widgets: batch 1 (Clock, Timer, usage, System, Typing), batch 2 (Weather, Calendar, Markets), batch 3 (lists). For each widget: `shapes`, content ladder, `actions`, panel if any.

Steps 1 and 2 are enough for batch 1. Markets' symbol search and Weather's city change need steps 3 and 4.

## 13. Review

A second look at the model of sections 1–12 from three sides: the end user (the person arranging the dashboard), the widget author (using the SDK), and the host itself (performance, security, maintenance). Each item: **problem**, **adjustment**, and a priority:

- **P0**: without it the model is wrong or widgets break in common cases; done with steps 1–4.
- **P1**: without it users or widget authors are blocked on a real need; done right after moving the 14 widgets.
- **P2**: worth doing, not urgent.

### 13.1 The size and part model

**a. Size classes are computed in cells, but content needs px. P0.**
Rows are a fixed 29 px, while cells stretch: 6×4 is 303 × 158 at 1282 but 462 × 158 at 1920. The same `narrow` class, one and a half times as wide. Three cases where classes by cell are plainly wrong:
- **The widget's own text size** (Settings › Text size, `zoom` 0.9–1.15): at Large, 6×4 only has the room of 5×3.5; the content overflows while the class still says `narrow · short`.
- **Stacked page** when the window is narrow: the widget gets 24 cells (`full`) but is really only 500 px.
- **A very wide window** (2560): 6 cells are already 650 px, enough for the `half` layout.

Adjustment **[done]**: the host sends the card's px (`context.px`), and the SDK computes the class from the **effective px** (px divided by the text size's `zoom`), with thresholds set between the cell sizes of a 1282 window so that there the result is exactly the table by cells: `mini` < 276 (5 cells = 250, 6 cells = 303), `narrow` < 488 (9 cells = 462, 10 cells = 514), `half` < 910 (17 cells = 884, 18 cells = 937), `full`; `line` < 156 (3 rows = 115, 4 rows = 158), `short` < 328 (7 rows = 287, 8 rows = 330), `tall` < 672 (15 rows = 631, 16 rows = 674), `screen`. The height thresholds equal the tier sizes, minus only 2 px for rounding, not lower like the width thresholds. Reason: rows stretch with the window (docs/grid.md §2.3), so at 1530 px a 3-row card is 139 px high. With the old threshold of 136, that card got the `short` layout, made for 158 px, and its bottom was cut. A larger text size (zoom > 1) only lowers the class when the room left is closer to the tier below: the lowering thresholds sit between the tier sizes (the geometric mean of 145 | 303 | 620 | 1254 px across and 72 | 158 | 330 | 674 px down: width 210, 433, 882; height 107, 228, 472), and never raise the class compared with normal text size. The thresholds above sit just under the tier sizes, so if they were used, at Large every tier shape would drop one class (6×8 becomes 263 × 287, `mini · short`) and get a layout made for half its room. A smaller text size still counts by effective px as above. In a window narrower than 1282 px, a card is narrower than the tier size of its number of cells. Then the card keeps the class of its cell count until the room left is closer to the class below (again with the midway thresholds 210, 433, 882). Example: in a 1084 px window, a 6-cell card 249 px wide is still `narrow`. Before, that card got the `mini` layout (made for 145 px): Timer lost its controls, Weather had its bottom cut. `host.size` has `px: { width, height }`. The size picker and `shapes` still count in cells (that is a matter of grid layout); only the layout inside reads px. `body` has `container-type: inline-size` (width only, so the page height still follows the content), so CSS `@container` can be used.

**b. "Fit content" does not match the tiers. P0.**
A non-`adaptive` widget with Height = *Fit content* is exactly as high as its content: 5, 7, 9 rows, exactly what the size tiers want to avoid. Adjustment: when the plugin has `shapes`, *Fit content* means **the smallest shape in `shapes` (same width class) that holds the content**, not any number of rows. Plugins without `shapes` keep the old way.

**c. Changing the variant makes the current size invalid. P0.**
Each variant has its own `shapes` (Calendar Month 6×8 switched to Day). Adjustment: on a variant change the host moves the widget to the nearest shape in the new variant's `shapes` (same width, nearest height), and says so in Settings before saving.

**d. Two roles are missing. P0.**
`media` (image, slide, camera) and `notice` (sign-in needed, missing API key, a failing source). Today they are pushed into `hero` / `detail`, so the hiding rules are wrong: a sign-in prompt gets hidden as "low priority". Added to the table in section 3.

**e. `glance` is only text. P0.**
The pill already has `progress`, `level` (DESIGN.md §13.1). For the host to draw the mini size itself for a widget that does not write a mini layout (progress ring, up/down arrow, warning colour), `glance` needs structured fields: `value`, `unit`, `label`, `progress`, `trend`, `level`, `icon`. The example in 4.4 is fixed.

**f. One widget, several glances. P1.**
System has CPU, RAM, drives; Markets has several symbols. Today labels have channels (`glyx.system#cpu`). Adjustment: `host.glance(channel, data)`; a mini widget picks the channel in Settings (the same list as for the pill).

### 13.2 Interaction

**a. A header shown only on hover: dead on a touch screen. P0.**
Windows has tablets and touch screens; `head-hover` and the "shown on hover" buttons on items cannot be touched. Adjustment: one tap on a widget with a hidden header shows the header for 3 seconds; a long press opens ⋯. Actions on items have a replacement in the right-click / long-press menu (13.2b).

**b. No right-click menu. P1.**
A right click in the iframe gives the WebView2 menu. Windows users are used to right-clicking for "Copy", "Open in browser", "Hide story". Adjustment: items have `data-item="<id>"` and the plugin declares `itemActions` (open, copy, hide, delete…); the host draws a consistent right-click menu and hover buttons, and sends `host.onItemAction(cb)`. Keyboard: Shift+F10 / the Menu key.

Nowhere in the window gives the browser menu any more (Back, Reload, Save as, Print, Inspect), `src/context-menu.js`:
- **In a widget, outside an item**: the SDK sends `{ type: "cardMenu", x, y, copy }` (only in `card` mode, and only when the page has not called `preventDefault` itself); the host opens the widget's menu right where the click was: *Copy* (the text selected in the page) if any, every `actions`, Refresh, *Focus on this widget* (or *Back to the dashboard*), Widget settings. That is the ⋯ / long-press menu (`actions.js openMenu(true, at)`). A right click on the card header gives this menu too; a card that cannot run (wrong configuration, missing option) only has Widget settings.
- **Empty space of the dashboard, the title bar**: the page menu: Add widget…, Edit layout, Refresh all, Settings (not there during Edit layout). The ⋯ button at the end of the title bar (`watchMoreButton`) has Edit layout, the window's mode (on top, pinned to the desktop, unpinned), light or dark, then Settings last under a line as in the page menu; during Edit layout only light or dark, in the tray popup no mode.
- **Buttons, dialogs, menus**: nothing. Tabs, launcher tiles, `data-item` items keep their own menus.
- **Text input boxes, selected text**: the WebView2 menu, but `src-tauri/src/webview_menu.rs` only leaves Cut, Copy, Paste, Select all, Undo, Redo, spelling fixes; elsewhere it shows nothing. This applies to every webview of the app (main window, mini app window, overlay), so the mini app screens, the pet and the assistant too. The release build also turns off the browser keys (F5 / Ctrl+R reloading the app, Alt+← going back, Ctrl+P printing, Ctrl+Shift+I DevTools); the debug build keeps the keys and *Inspect*.

**c. Keyboard and screen readers. P1.**
There is no Tab order between widgets yet, no shortcuts, no labels for screen readers. Adjustment: the host gives Tab between cards, Enter into the iframe, Esc out; `actions` have a `key` (shortcut while the widget has focus); `glance` is the card's `aria-label`; respect `prefers-reduced-motion` (RSS slides moving on their own, the second hand).

**d. Destructive actions and undo. P1.**
Clear finished, deleting a task, hiding a story need a confirmation or an undo; today each plugin does its own (RSS has its own Undo). Adjustment: `host.toast(text, { action: "Undo" })` drawn consistently in a corner of the dashboard; `host.confirm(text)` uses the host's dialog (an iframe cannot open `confirm()` properly).

**e. Drag and drop and the clipboard. P2.**
Drop a URL on Bookmarks, drop text on To-do, copy a symbol's price, copy the time in another zone. Adjustment: a `clipboard.write` permission; `data-drop="url,text"` on the receiving part, and the host passes the dropped data to `host.onDrop`.

**f. Clicking a notification leads nowhere. P2.**
`host.notify` of Monitor, usage: clicking the Windows toast only opens the app. Adjustment: `notify(title, body, { panel: "detail", params })` to open the right panel directly.

**g. Clicking refresh shows nothing. P1.**
Claude / ChatGPT usage answer in under a second, and within 15 s of the previous API call they return the same old numbers: the green dot blinks too fast to see, "exact · now" stays as it was. Adjustment: the ↻ button spins while refreshing and tells the result; the page tells the shell with `{ type: "refreshed" }` (13.26).

### 13.3 Data and state

**a. An empty screen when the app opens. P0.**
Each widget fetches its own data at start; while waiting there is an empty frame or "–". A dashboard meant for a quick look that opens empty for 1–3 seconds fails its purpose. Adjustment: the SDK has `host.cache.get/set` (or saves the last `onRefresh` result itself when the plugin turns on `cache: true`), draws the old data at once with a yellow dot, then replaces it when new data comes. The "as of" footer takes the time of the cache.

**b. Time passes without a refresh. P1.**
"35m" in RSS, the Calendar countdown, "checked 10:41", the clock hands: they need updating every minute without touching the network. Plugins today use their own `setInterval` (DESIGN.md §7.3 says they should not). Adjustment: `host.onTick("minute" | "second", cb)`, aligned to the start of the minute, sent by the scheduler, stopped when the window is hidden like refresh.

**c. Language and formats. P1.**
The manifest already has `{ en, vi }` labels, but the plugin page does not know the user's language, time zone, number format. Adjustment: `host.locale` (`vi-VN`), `host.timeZone`, `html[lang]`; a convention for strings in plugins: `host.t({ en, vi })`.

**d. Light theme and chart colours. P1.**
The shell has a light theme; plugins only have text and background tokens. Charts pick their own colours, so they differ from each other and are dark in the light theme. Adjustment: add the tokens `--series-1..6`, `--up`, `--down`, `--grid-line` to the SDK CSS, changing with the theme.

**e. Several instances of one widget and shared data. P1.**
Two To-dos on the same `list` share tasks; three Markets with the same symbols; RSS hides a story "in every instance". Today each plugin sets its own storage keys. Adjustment: `host.storage` has two clear scopes, `widget` (default) and `shared` (every instance of the plugin), and `host.storage.onChange(key, cb)` so one instance sees what another just changed (tick a task in one To-do, the other To-do updates).

**f. Hide when there is nothing to say. P2.**
Monitor when everything is fine, Timer when it is not running, Releases when there is no new release: they take room without news. Adjustment: `host.setPresence("quiet" | "normal" | "alert")`. `quiet` shrinks the widget to its smallest size (if the page turns on *Auto-collapse*), `alert` changes the card border to the `level` colour and can expand back to the old size. Never hide completely, so the layout does not jump.

### 13.4 Layout for the end user

**a. Picking a size without seeing it first. P1.**
The *Size* row in Settings only draws rectangles. Adjustment: the manifest has `previews: { "6x4": "previews/6x4.png", ... }` (ready-made screenshots), and the gallery and the size picker show the images. Long term: take them automatically from a preview frame when adding a widget.

**b. Pick the size right when adding. P1.**
*+ Add widget* adds at `size.default`, and then Settings must be opened to change it. Adjustment: the last step of *Add widget* is picking the shape (with images), defaulting to the shape that fits the column's free room (widget-sizes.md §4.7).

**c. Stack: several widgets in one cell. P2.**
A narrow column that should hold Weather, Calendar and Clock. Adjustment: a *stack* cell holds a few widgets of the same size, switched with dots or the mouse wheel, switching by itself on a timer or to a widget in `alert` (13.3f). This is the best way to keep a 16-row dashboard and still have a lot of content.

**d. One widget, two places. P2.**
The same widget (same data, same configuration) wanted on the Home page at 3×2 and on the News page at 24×16. Today two widgets must be made with the configuration copied by hand. Adjustment: "Show on another page" makes a reference (`ref: <id>`) with its own size.

### 13.5 Widget authors

**a. No place to test a widget at every size. P0.**
Today one has to edit `glyx.yml`, drag the size, rebuild. Nobody tests all 8 shapes × 2 window widths × empty / failing / long data. Adjustment: a **Widget lab** page in the app (Settings › Developer): pick a plugin in the folder, show it at every shape in `shapes` side by side (like `docs/ui/sizes.html` but with real iframes), a 1282 / 1920 switch, Text size, theme, and a fake `host` sending empty / failing / slow data. Reloads by itself when a file in the plugin folder changes.

**b. API versions. P0.**
`actions`, `panel`, `glance`, `data-part` are new; a widget written for a new host that runs on an old host breaks silently. Adjustment: `apiVersion: 2` for these parts; `host.supports("panel")` for feature detection; an old host that meets a higher `apiVersion` says "Glyx needs an update" instead of running halfway.

**c. The barrier to writing simple widgets. P1.**
Very many needs are just "take a number from a JSON URL and show it" (gold price, subscriber count, room temperature from Home Assistant, today's order count). Writing HTML + JS + a manifest is too much. Adjustment: **declared widgets**, no JS needed, drawn by the host without an iframe:
```json
{ "id": "me.gold", "name": "Giá vàng", "kind": "data",
  "source": { "url": "https://api.example.com/gold", "every": "15m" },
  "glance": { "value": "$.sjc.sell", "unit": "₫", "label": "SJC bán", "trend": "$.sjc.change" },
  "collection": { "items": "$.brands", "title": "{name}", "value": "{sell}" } }
```
It gets every size from mini to medium by role on its own, because the host knows the role of each field. This is perhaps the feature that widens the user base most.

**d. Frameworks and package size. P2.**
Authors will use React / Svelte. The SDK needs to run as an ES module (`import { host } from "/_sdk/glyx-sdk.mjs"`), have full TypeScript types (the `d.ts` is still missing a lot today), and a starter template (`npm create glyx-widget`). A budget rule: the plugin page < 300 KB, no scripts loaded from outside (the iframe's CSP already blocks them).

**e. Signing in to outside services. P2.**
Releases needs a GitHub token to avoid the 60 requests/hour limit; Calendar wants Google Calendar. Today there is a secret field (`secret`) for a token pasted by hand. Later adjustment: `host.oauth(provider)` for a few providers, the token kept by the host, the plugin only gets requests signed through `host.fetch`.

### 13.6 Host: performance, security

**a. One iframe per widget, two with a panel. P1.**
Each iframe is a WebView2 document; 20 widgets already cost memory (DESIGN.md §14). The panel creates a second iframe. Adjustment: panels share one reused "panel host" iframe that reloads the plugin page at the route; closing the panel frees it. Declared widgets (13.5c) have no iframe. A widget on a page not shown does not load its iframe until the page is opened (except label sources).

**b. A panel posing as a system dialog. P1.**
The panel is drawn by the plugin and could imitate a sign-in dialog of Glyx or Windows. Adjustment: the panel frame is drawn by the host, always has the plugin's name and icon in the title bar, which the plugin cannot hide; a panel is never full screen.

**c. `config.patch` and a hand-edited file. P1.**
The user edits `glyx.yml` by hand at the same time as a `config:` action writes the file. Settings already uses `rev` to detect conflicts; `config.patch` must use the same mechanism, and on a conflict read again and apply again once, never overwrite.

**d. A resource budget per widget. P2.**
A faulty widget can hog the CPU (a drawing loop, a `requestAnimationFrame` that never stops). Adjustment: the host measures CPU / memory per iframe (WebView2 has per-frame figures), warns in Settings ("this widget uses 12 % CPU"), and pauses a widget that stays over the limit for long.

### 13.7 Adjustments to the earlier sections

Fixed directly:

- Section 3: added the roles `media`, `notice` (13.1d).
- Section 4.4: a structured `glance` (13.1e).

To fix while doing the work (written here so it is not lost):

- Section 4.3 mechanism 1 and section 11.2: size classes computed from effective px (13.1a), `host.size.px`, `container-type`.
- Section 4.1: *Fit content* by `shapes` (13.1b); a variant change moves to the nearest shape (13.1c).
- Section 5.2: `actions` gain `key` (shortcut), `confirm: "<question>"`, a `menu` kind (sub-list); add `itemActions` (13.2b).
- Section 6: the panel has a title bar drawn by the host with the plugin name (13.6b); one shared iframe (13.6a).
- Section 7: storage has `widget` / `shared` scopes and `onChange` (13.3e); the startup cache (13.3a).
- Section 9: the `quiet` / `alert` states (13.3f).
- Section 11.3 checklist: add "test with the Widget lab", "touchable (not only hover)", "light theme", "Vietnamese and English".

### 13.8 Not done, and why

- **A widget setting its own size** (the plugin calls `host.resize(cols, rows)`): breaks the tiers' self-fitting rule; a widget may only *ask* through `setPresence`, and the user or the page decides.
- **Free popovers spilling outside the card**: every need in the 14 widgets fits in the panel or a menu; allowing spill opens the door to a widget covering other widgets and faking the host's UI.
- **Plugins drawing HTML in the header**: keeps the header consistent and safe; the existing `setHeader({ inline })` is only a transition path for RSS, removed once `actions` exist.
- **Free communication between widgets** (event bus): hard to secure and hard for users to understand; shared `storage` + `onChange` (13.3e) is enough for the real case (two To-dos on one list).
- **Scrolling inside the card**: the rule stays; to see everything, use the `all` panel.

### 13.9 Order of work, the version after the review

| Step | Content | Section |
|---|---|---|
| 1 ✓ | Adaptive SDK: `data-part` (adding `media`, `notice`), `data-min-*`, `data-keep`, classes by effective px, `host.size.px`, `container-type`, `--series-*` tokens | 4.3, 13.1a, 13.3d |
| 2 ✓ | Structured `host.glance()` + default `line` / mini layout, wired to the pill; glance channels (picking the channel in Settings not done) | 4.4, 13.1e, 13.1f |
| 3 ✓ | Startup cache, `onTick`, `host.locale`; `shared` storage + `onChange` | 13.3a–c, 13.3e |
| 4 ✓ | *Fit content* by `shapes`; a variant change moves to the nearest shape | 13.1b, 13.1c |
| 5 ✓ | **Widget lab**; the SDK as an ES module, full `d.ts` | 13.5a, 13.5d |
| 6 ✓ | Move widgets, batch 1 (Clock, Timer, usage, System, Typing) | widget-sizes.md |
| 7 ✓ | `manifest.actions` + ⋯ + touch / long press; `apiVersion: 2`, `host.supports` | 5, 13.2a, 13.5b |
| 8 ✓ | Panel (shared iframe, host frame) + `config.patch` with `rev`; clicking a notification opens the panel (not done, 13.16) | 6, 13.6a–c, 13.2f |
| 9 ✓ | Move widgets, batch 2 (Weather, Calendar, Markets) and batch 3 (lists) | 10 |
| 10 ✓ | `itemActions` + right-click menu, `toast`, `confirm`, keyboard (in part, 13.18); `clipboard.write` (the *Copy* item), dropping URLs / text (`data-drop`) | 13.2b–e |
| 11 ✓ | Picking the size when adding a widget, previewed with the running widget itself (13.19) | 13.4a–b |
| 12 ✓ | Declared widgets (`kind: "data"`), the *Exchange rates* sample (13.20) | 13.5c |
| 13 ✓ | `setPresence("alert")`: card border by `level`, the pill blinks once (13.21) | 13.3f |
| 14 ✓ | **Stack**: several widgets in one cell, switching dots, mouse wheel, jumping by itself to a widget in `alert` (13.22) | 13.4c |
| later | `quiet` + Auto-collapse, one widget referenced on two pages, OAuth, resource budget | 13.3f, 13.4d, 13.5e, 13.6d |

**Picked up into this batch** (after looking at the cost again): shared storage + `onChange`, the SDK ES module, clicking a notification opens the panel, clipboard and drag and drop, `alert`, Stack. The reason for each is in 13.10.

Two large changes from the first draft: **the Widget lab comes before moving widgets** (so each widget is tested at every size as it is written, instead of building the app and dragging by hand), and **declared widgets** became a goal of their own, because they are the shortest path for users to make their own widgets.

### 13.10 Picking up "later" items into this batch

Each "later" item looked at again by **value to the user** and **cost once the earlier steps exist** (many items get much cheaper once the panel, `itemActions` and `glance` exist).

| Item | Value | Cost after the earlier steps | Decision |
|---|---|---|---|
| `shared` storage + `onChange` (13.3e) | Two To-dos on the same list update each other; RSS hides stories in every instance; Markets share the symbol list | Small: add a scope in `svc::storage`, the host sends events to the iframes of the same plugin | **Picked**, step 3 |
| SDK ES module, full `d.ts` (13.5d) | Widget authors can use React / Svelte / TS at once | Small: wrap the existing file, write types for the new API (which must be written anyway) | **Picked**, step 5 |
| Clicking a notification opens the panel (13.2f) | Monitor reports an outage → a click shows that service's history | Very small once the panel exists: add `{ panel, params }` to `notify` | **Picked**, step 8 |
| Clipboard + drag and drop (13.2e) | Copy a price, copy a time; drop a link on Bookmarks, drop text on To-do | Small: *Copy* is a built-in `itemAction` of the host; dropping only needs the host to take `drop` on the card and pass it into the iframe | **Picked**, step 10 |
| `alert` (13.3f) | A look at the dashboard shows at once what needs attention (service down, quota 95 %, overdue task) | Small: `glance.level` already exists, only the card border and the pill blink are added | **Picked**, step 13 |
| **Stack** (13.4c) | The largest in the group: keeps a 16-row dashboard while holding three times the content; fits the size tiers (every widget in a stack has the same shape) | Medium: a "widget holding widgets" kind in `glyx.yml`, iframes only loaded for the card shown (the same mechanism as hidden pages in 13.6a), Edit layout drags cards into / out of a stack | **Picked**, step 14, after `alert` exists (so the stack jumps by itself to the widget needing attention) |
| `quiet` + Auto-collapse (13.3f) | Yes, but | A widget shrinking by itself makes the page layout jump, against the "self-fitting" idea; needs testing with real users first | **Later**; Stack covers most of this need without the layout jumping |
| One widget on two pages (13.4d) | Yes | Medium to large: `glyx.yml` needs a notion of reference, Settings edits one place and changes two, what about deleting; easily confusing | **Later**; for now Settings has *Duplicate to page…* (copies the configuration) |
| OAuth (13.5e) | Yes (GitHub, Google Calendar) | Large and sensitive: sign-in flow, token storage, token refresh, each provider in its own way | **Later**; the secret field with a token pasted by hand is still enough for technical users |
| CPU / memory budget (13.6d) | Protection once there are third-party widgets | Needs WebView2 per-frame figures, whose reliability is not yet clear | **Later**, done when the registry opens to third-party plugins |

Result: six items go into this batch; the four left each have a concrete reason (the layout jumps, a hard data model, security sensitivity, or not needed before third-party plugins exist), and two of them have a stopgap (*Duplicate to page…*, pasting a token by hand).

### 13.11 Step 3 done

- **Startup cache** (13.3a): `host.cache.get(key)` → `{ value, at }` or `null`, `host.cache.set(key, value)`. No permission needed: it only keeps what the widget already had, per widget (`@cache/<id>/<key>`; from batch 2 of docs/widget-data.md it lives in its own `data\cache\<plugin>.json`, 4 MB, oldest removed first, not counted in the 1 MB). How to use it: on the `init` refresh draw the old copy at once (yellow dot because the refresh is running), then fetch new data, `cache.set`, draw again. Every widget that fetches data uses it (13.24).
- **Tick** (13.3b): `host.onTick("second" | "minute", cb)`, aligned to the start of the second / minute, stopped while the page is hidden (`visibilitychange`), called once at once when shown again. It runs in the SDK of each iframe, not through the Rust scheduler as first proposed: simpler, and still within the rule of DESIGN.md §7.3 (stop when the window is hidden). Clock uses `onTick("minute")` and `onTick("second")` (registered when seconds are on); each handler checks the configuration itself because `onTick` has no unregister. Timer keeps its own `setInterval`: that loop is what sees a round end and sends the notification while Glyx is in the tray, when `onTick` has stopped. (Batch 6 of [widget-data.md](widget-data.en.md), §12.6: the `tick` of `host.widget` together with the host's tick while the window is hidden (`glyx:clock`) replace these `onTick` calls; Timer announces time up with `host.alarm` and only keeps a 200 ms loop for the Stopwatch sweep while running and visible. Batch 8, §12.8: the old-style `host.onTick` also listens to `glyx:clock` and returns a function to stop listening; To-do and Vocab moved to the `tick` of `host.widget`.)
- **Language** (13.3c): `host.locale` (the system language sent by the shell, also the `<html lang>`), `host.timeZone`, `host.t({ en, vi })` picks by the exact language, the base language, English, then the first one. When the app has its own language setting, the shell only needs to send that value.
- **Two storage scopes** (13.3e): the default keys stay shared by every widget of the plugin (keeping the old behaviour, no data lost); `host.storage.widget.*` belongs to the widget alone (`@w/<id>/<key>`). Keys starting with `@` are reserved for the host. `host.storage.onChange(cb)`: when a widget sets or removes a shared key, the shell tells the other widgets of the same plugin on the page, the card when its own panel writes, and the open panel when a card writes. To-do already uses it: tick in one To-do, and the other To-do on the same list updates at once; Vocab sees marks made in the *Tất cả từ* panel at once.
- **Cleaning up when a widget is removed:** a widget removed through Settings or a template takes its `@w/<id>/` to the 7-day trash and has its cache removed (`settings::trash_removed_later`: after 3 s, during which the host still answers the removed widget's page so its last write is not refused and goes to the trash with the rest; if the id comes back it goes in at once; secrets are removed after 10 s), so they do not pile up in the 1 MB, Undo or *Restore* can bring them back, and a new widget does not get an id still in the trash (docs/widget-data.md §12.2). Editing `glyx.yml` by hand does not clean up, so cutting and pasting a widget across two saves loses no data; the rest can be removed in *Settings › Widget data*. A widget without an `id` that a save from Settings would renumber (removing or moving a widget before it, removing a page) has its old id written to the file (`settings::keep_auto_ids`), so it does not read another widget's data by mistake. The Widget lab's preview cards write to a layer in memory over the real storage (`Storage::lab_*`): they see the user's data but cannot change it, and each time the lab opens it starts again from the real data.

### 13.12 Step 4 done

- ***Fit content* by `shapes`** (13.1b, `grid.js shapeRows`): when a plugin has `shapes` and the widget has an automatic height, the row count falls on the heights of the shapes in the same width class as the widget (if no shape is in the same class, every shape is considered):
  - an `adaptive` widget takes the **lowest shape that holds** the content, but no higher than `size.default`; when the content is taller it takes the highest shape not above `size.default` and drops the excess itself (lists, `data-keep`). (The first version took the highest shape *not above* the content; step 6 showed that it lowered ChatGPT usage, which needs 3 rows, to the 2-row one-line layout, and that a layout that grows with the frame never shrank; see 13.14.)
  - a non-`adaptive` widget takes the **lowest shape that holds** the content; when the content is taller than every shape it is exactly as high as the content (off-tier, but never cut).
  - The dashboard knows the real width after layout (`data-cells`) and computes again when the width changes; Edit layout computes from the column's cells.
  - A height set by the user (`rows`) stays as it is.
- **Changing the variant** (13.1c, `grid.js nearestShape`, Settings): when the new variant has no shape for the current size, Settings moves the widget to the nearest shape (the same width class if any, then the nearest width, then the nearest height, the lower one on a tie), and the *Size* row says so ("Week has no layout for 6×8: moved to 6×4"). When no shape suits the column, it also says that a wider column suits it. This also applies when picking a template with a variant.
- Tested with temporary `shapes` for Calendar (in the build only): the day shape lands exactly on 8 rows; the month shape needs 10 rows so it goes up to the 16 shape, capped at the current `max` of 14. That is the job of the Calendar move (batch 2): the upcoming list becomes a `collection` with `data-fit`, Calendar becomes `adaptive`, and the month fits 6×8.
- No plugin declares `shapes` yet, so nothing has changed on the current dashboard; each plugin declares them when it is moved (steps 6, 9).

### 13.13 Step 5 done

**Widget lab** (`src/lab.js`, while *Developer mode* is on (`developer.rs`, in this computer's prefs): opened from Settings › About & updates › *For widget makers*, from *Open in Widget lab* in a widget's ⋯ and right-click menus, or the `glyx:lab` event with `{ plugin }`): an overlay like the Gallery, showing one plugin at every shape of the selected variant, side by side.

- **Shapes:** the variant's `size.shapes`; for a plugin that has not declared them, every tier shape within its `min` / `max` (and the lab says so).
- **Each shape is a real iframe** of the plugin, getting `context` as on the dashboard: cells, rows, the card's px in a **1282 or 1920** window, `fixed`, `locale`; the header hidden at small sizes, the header on the same row (`inline`) as on the dashboard.
- **Text size** S / M / L and **theme** App / Dark / Light (both the card and the plugin page).
- **Data** Live / Slow / Error: outside calls (`fetch`, `system`, `keys`, `aiUsage`) run for real, slowed by 2.5 s, or fail with `NETWORK`; `config`, `storage`, `cache` always run for real, so the "error but has old data" state can be seen too.
- **The lab's instance** (`bridge.rs lab_open`, `lab~<plugin>`): does not write to `glyx.yml`, uses the configuration of the plugin's first widget on the dashboard (so the user's real data shows), else the defaults, then the first template; if required fields are still missing the lab says so.
- **Reloads** with the *Reload* button and each time the app comes back into focus (edit a plugin file in an editor, come back and see it), and when a new version of the plugin is installed (`lab_plugins` carries `version`).
- **View Data** (*Show: Data*, docs/widget-data.md §11.3, §12.5): the widget at *standard* size (and *Open a second frame*: two pages of one widget, to see them move together), next to the state table (value, `rev`, size, read through the lab's overlay) and the source table (key, part, age, size, error, retries; the `lab_sources` command). *Act offline*, *Fail next load*, *Make 1 day old* only affect the lab's instance, in the lab's memory.
- At 1920 px the shelf is scaled down with `transform`, not `zoom`: `zoom` makes the page in the iframe measure its own px wrong (RSS thought it only had room for 1 story).

**The SDK as an ES module:** `import { host } from "/_sdk/glyx-sdk.mjs"` (loaded with the SDK, returns `window.host`), types in `glyx-sdk.d.mts`. `glyx-sdk.d.ts` adds `setHeader({ inline })`.

**What the lab showed** (first run):

- Weather (Full variant) at 12×8 and 24×8 is just the 6×8 layout stretched: work for batch 2.
- At 2 rows high, the error strip takes all the content's room. **Fixed in the shell:** a `head-hover` widget (2 rows high or mini wide) does not show the error strip, only the red dot, and the error is the card's tooltip (section 9).
- RSS List leaves an empty gap under the list at 6×8, 12×8, and only 1 story at 6×4: work for batch 3.

### 13.14 Step 6 done: batch 1

Five plugins declare `size.shapes`, `size.default`, are `adaptive`, and have their own layouts by `data-w` × `data-h` (each shape tested in the Widget lab, at 1282 px):

| Plugin | Shapes | Default | Notes |
|---|---|---|---|
| Clock (digital) | 3×2, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×4 | 1 line: time + short date, from 12 cells time zones on the same line; 6×4 has no zones; half a page wide: time zones as a right column. Has its own `data-part="glance"`. |
| Clock (analog) | 3×4, 6×4, 6×8, 12×8 | | 3×4 only the clock face; 6×8 a 150 px face on top; 12×8 a 200 px face + large time + time zones |
| Clock (compact) | 3×2, 6×2, 12×2, 12×4 | | always one line |
| Timer | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4 (+ 6×16 stopwatch) | 6×4 | 3×2 number + round ▶ / ❚❚ button; 3×4 only the ring, click the ring to start / stop; 1 line a horizontal bar in place of the ring; 6×4 three minute chips; 6×8 large ring, all chips, pomodoro dots, laps; 12×4 chips (Timer) or laps (Stopwatch) in the right column. Moved to `adaptive`: the ring scales with the frame. |
| Claude / ChatGPT usage | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4 | 6×4 | 1 line and 3×4: the SDK's glance layout (from the label); 6×4 plan + two bars; 6×8 adds Today and tokens by type (input, output, cache); 12×4 bars left, Today right. The two plugins share CSS. |
| System | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×8 | 1 line and 3×4: glance (CPU + RAM); 6×4 CPU, RAM, system drive (drive C always first, other drives dropped as needed); 6×8 adds traces, every drive that fits, uptime; 12×4 three columns; 12×8 large traces left, drives right. Moved to `adaptive`. |
| Typing | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×4 | 1 line and 3×4: glance; 6×4 total + chart; 6×8 adds goal, figures, notes; wide: chart left, figures right. The Week variant drops its `min` of 8 cells. |

General changes that came up during the work:

- **The *Fit content* rule for `adaptive` widgets** (13.12, fixed): take the lowest shape that holds the content, capped at `size.default`. The first version (the highest shape not above the content) had two bugs seen on the dashboard: ChatGPT usage, which needs 3 rows, was lowered to 2 (the glance layout); and Timer (not yet `adaptive` then) had a ring that grows with the frame, so at 8 rows it "needed" exactly 8 rows and never shrank. The rule drawn from it: **a layout that grows with the frame means the widget must be `adaptive` and have a `size.default`**.
- **SDK, default glance:** a 1-line mini with a label of several rows (usage, System) shows the total as text (23 %) instead of a bar with no room left for the number.
- **The Home page** after the move: the left column Clock 4 + Timer 4 + Timer 4 + Lunar calendar 8 = 16 rows, a fit without stretching anything.

A limit of the Widget lab that showed: Typing in the lab always counts 0, because the key counter only turns on when there is a Typing widget on the dashboard; the lab's instance does not turn it on.

### 13.15 Step 7 done

- **`manifest.actions`** (`plugins.rs`): id → `{ kind, label, icon?, icons?, options?, config?, variant?, default?, hidden? }`, in priority order. Rust checks `kind` (`button`, `toggle`, `choice`, `pager`, `tabs`), `label`, the `options` of `choice` / `tabs`, that `config` is an option of the plugin, and that each option of a `variant` action is a variant. The bridge also sends `actionValues`: the current value of actions bound to an option (`config` with defaults filled in) or to the variant.
- **Shell** (`src/actions.js`, `src/actions.css`): draws the actions in the title row, always shown (not only on hover, because they carry state), at the row's end with ⋯ last: the card's own buttons, shown under the pointer, come before them, so a card at rest has no empty places between or after what it shows. Laid out **greedily by priority**: an item that fits stays, one that does not goes into ⋯ and the next item is tried (dropping from the end of the list would let a wide first item push a later item that fits into ⋯ too; seen in Markets). A widget that hides its title (2 rows high, mini wide, *Title bar: Hide*) has every action in ⋯. The ⋯ menu has choices as radio items, toggles as ✓, the pager as two items, then Refresh and Widget settings; it closes on Esc, a click outside, or when the window loses focus. Redrawn when the header changes size or the card changes class.
- **Saving:** a `config:` action writes the widget's `config.<key>` to `glyx.yml` through the same path as Settings (`saveWidget`, with `rev`); `variant: true` writes `variant` (the widget reloads). Other actions send `{ event: "action", data: { id, value } }` to the plugin.
- **SDK:** `host.actions.on(id, cb)`, `host.actions.update(id, { hidden, disabled, badge, text, value, first, last })`, `host.supports(feature)`, `apiVersion: 2`. A touch in the plugin page reports `touch` (the shell shows the hidden header for 3 seconds) and a 550 ms long press reports `longpress` (opens ⋯ with every action), because the shell does not see fingers on the iframe.
- **API 2:** the host accepts plugins with `apiVersion` 1 and 2; higher reports "needs plugin API N; this Glyx supports up to 2" (when scanning plugins and when importing).
- **Plugins moved:** Hacker News: the feed tabs became `tabs` bound to `config.feed`, the tabs drawn in the page removed, so the chosen feed stays after reopening the app (section 7 had noted it as off); `showTabs: false` hides the action. Markets: the chart range (`choice`, `config.range`) and List / Cards (`choice`, `variant`, icons ☰ ▦).
- **Tested in the app:** Markets 6 cells wide keeps List / Cards in the title row, the chart range goes into ⋯; picking 5D writes `glyx.yml`, the dashboard reloads, the menu marks 5D; picked 1D again.
- **Not tested on screen:** the Hacker News tabs (not on the test dashboard; the manifest passes the Rust check), touch and long press (touch cannot be simulated through DevTools here). The Widget lab does not draw actions in its cards yet.
- **Left for later steps:** moving RSS off `setHeader({ inline })` to `actions` (batch 3); `key`, `confirm`, the `menu` kind; `itemActions` (step 10).

### 13.16 Step 8 done

- **Panel** (`src/panel.js`): `host.openPanel(route, params)` (from the card, or from the panel itself to change route), or an action with `panel: "<route>"`, opens the widget's page in an overlay on the dashboard (at most 760 × 640 px), one panel at a time, one iframe. **The host's frame**: a title bar with the widget name, the route, and always the plugin id (`glyx.markets`) so a panel cannot fake a dialog of Glyx or Windows (13.6b); closed with ✕, Esc, or a click outside. The page knows it is in the panel through `host.mode === "panel"`, `host.route` (`{ name, params }`), `html[data-mode="panel"]`; it may scroll and lists are not cut. The panel's calls go through the widget (same options, storage, cache). `host.closePanel(result)` closes it and hands the result to the card (`host.onPanelResult`).
- **`host.config.patch(patch)`**: Rust checks it (only options with `"quick": true`, values through the schema on the merged configuration, only widgets on the dashboard, not a lab instance), then the shell saves as Settings does (`saveWidget`, with `rev`; on a clash it reports `CONFLICT`). The widget refreshes with `"config"`.
- **Markets** uses both: the ⌕ *Find a symbol* action (`panel: "search"`): search by symbol or name at Yahoo, with a "VN symbol" row (DNSE) when a symbol is typed; *View* goes to `detail`, *Add* writes `symbols` with `config.patch` and closes. A click on a symbol on the card opens `detail` (instead of opening the browser): price, a 240 px chart, changing the range right in the panel, low / high / reference price, *Add to list*, *Find another*, open Yahoo or FireAnt. `symbols` has `"quick": true`.
- **Tested in the app:** opened the panel from ⌕; searching "FPT" gives 7 Yahoo symbols and the VN symbol row (already there shows *In your list*); *View* goes to the detail; *Add* `FPT.VN` writes `glyx.yml` (the card shows 5 symbols), then `config.patch` restored the old list; `config.patch({ range })` is refused with `PERMISSION_DENIED`.
- **Note:** `host.config()` returns the configuration with defaults filled in, so a list written back through `config.patch` includes default values (`source: yahoo`). Harmless, but `glyx.yml` gets longer; default values could be dropped on save.
- **Not done:** clicking a notification opens the panel (13.2f): Tauri's notification plugin on Windows does not report back when the user clicks the toast; another way is needed (Glyx's own notifications, or activating the app through the `glyx://` protocol). Clicking a widget at mini / 1-line size to open the default panel (section 6) is not done either: the manifest needs to declare a default route.

### 13.17 Step 9 done: batches 2 and 3

Every built-in plugin now declares `size.shapes` (variants with their own shapes), `size.default`, and is `adaptive`. Each shape tested in the Widget lab, measured with a script: no frame overflows, no part is dropped at a declared size.

| Plugin | Shapes | Layout |
|---|---|---|
| Weather (Full) | 3×2, 3×4, 6×2, 12×2, 6×4, 6×6, 6×8, 6×16, 12×4, 12×6, 12×8, 24×4 | 1 line and mini: glance (label). 6×4 current + 4 hours; 6×8 + figures, 7 hours; 6×16 + 7 days; 12×4 current │ 7 days across; 12×8 current, figures, hours on the left, 7 days + credit on the right; 24×4 current │ hours │ 7 days. The Open-Meteo credit becomes a tooltip at low sizes. Week, Compact stay variants with their own shapes. |
| Calendar | Month 3×2, 6×2, 12×2, 6×8, 6×16, 12×8; Week 6×2, 12×2, 12×4, 24×4; Day 3×2, 3×4, 6×2, 6×4, 6×8 | Calendar calls `host.glance` (date, lunar date, next event) for the 1-line and mini sizes. Month 6×8 only the month calendar, 6×16 adds the day sheet and upcoming, 12×8 month │ day sheet + upcoming; Week wide: week │ upcoming; Day 6×4 a compact calendar sheet. |
| Markets | List 3×2 … 24×8; Cards 12×4, 12×8, 12×16, 24×8 | Small sizes: glance (first symbol). Low Cards: lower card charts; the "as of" line is a `footer`, dropped when room is short. |
| To-do, Releases | 6×4, 6×8, 6×16, 12×4, 12×8 | half a page wide: two columns |
| Hacker News | 6×4, 6×8, 6×16, 12×4, 12×8, 12×16 | the existing layout by width |
| Monitor | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 6×16, 12×4, 12×8 | calls `host.glance` ("2/2", "all up · avg 120 ms", coloured by the worst service) for small sizes |
| Bookmarks | 3×4, 6×2, 12×2, 24×2, 6×4, 6×8, 12×4, 12×8, 24×4 | 1 line: every link as a row of icons; 3×4: the first 4 icons |
| RSS | List, Headlines 6×4 … 12×16; Grid, Slides 12×8 … 24×16 | The self-drawn toolbar (formerly `setHeader({ inline })`) became `manifest.actions`: *N new*, page ‹ › (`pager`), *N hidden* / *Back to stories*, *Undo*, List / Grid bound to the **variant** (formerly kept apart in storage per feed, now saved to `glyx.yml` and in step with Settings). Refresh uses the host's button. |

General fixes that came up during the work:

- **Fit content never picks the 1-line size** (`grid.js shapeRows`): ChatGPT usage, measured before it had data, landed on 2 rows; there the glance layout fills the frame, so the next measurement still "needed" 2 rows and it got stuck. The 1-line size is now only there when the user picks it.
- **The Home page after batches 2 and 3:** the three columns all end at row 20 (4+4+4+8, 12+8, 4+4+4+8) without stretching any widget.
- Left: RSS has no glance yet (the 12×2 ticker in widget-sizes.md §5.15), Hacker News, Releases, To-do have no `glance` yet so no 1-line size; `config.patch` can carry default values along (13.16).

### 13.18 Step 10 done

- **The item menu** (`src/item-menu.js`): an element with `data-item="<id>"` opens the host's menu on a right click, the Menu key or Shift+F10 (on the focused item), or a long press on a touch screen. The menu has the `manifest.itemActions` (id → `{ label, confirm? }`; Rust checks them when scanning plugins), filtered by `data-item-actions` if present; then *Open* and *Copy link* when the item has a link (`data-url` or an `<a href>` inside), *Copy* when it has `data-copy`. An action with `confirm` asks first with the host's dialog. The plugin listens through `host.items.on(id, cb)`.
- **`host.toast(text, { action })`**: a short message at the bottom of the dashboard, 6 seconds, kept while hovered; returns `true` when the action (Undo) is clicked. **`host.confirm(text, { ok })`**: the host's dialog, the question always starting with the widget name; returns `true` on agreement.
- **Clipboard:** *Copy* in the menu needs no permission (the user chose it); `host.clipboard.write(text)` needs the `clipboard` permission. Both write through Win32 on the Rust side (`svc/clipboard.rs`), not through `navigator.clipboard`: a page may only write while it has focus, and after a click in a widget's iframe the dashboard page does not have it (seen in testing: "Document is not focused").
- **Drag and drop:** an element with `data-drop="url text"` takes links or text dropped on it (outlined while dragged over) and calls `host.onDrop({ kind, value, target })`. Runs entirely in the iframe, not through the host (`dragDropEnabled: false` so WebView2 does not hold it back).
- **Renamed:** the SDK's "part dropped for lack of room" mark (step 1) was `data-drop`, the same as the drag-and-drop attribute: the SDK removed the To-do list's `data-drop` at every page layout. The internal mark is now `data-dropped`.
- **Plugins:** RSS: the menu *Hide this story* / *Show this story again*, *Open*, *Copy link*, *Copy* (the title). To-do: *Done / not done*, *Edit*, *Delete*; deleting (× or the menu) and *Clear finished* show a toast with *Undo*, and the task comes back in its old place; text dropped on the list becomes a new task (first line). Bookmarks: a dropped link is added to `links` (`"quick": true`, `config.patch`), the menu *Remove from links* asks again.
- **Tested in the app:** the menu of an RSS story (right click and the Menu key), *Hide this story* then *Undo* on the title row, *Copy link* (the Windows clipboard has the right link), `host.confirm` (Cancel → `false`), toast (Undo → `true`), text dropped on To-do in the lab and then deleted.
- **Not done:** Tab between cards and `actions` shortcuts (`key`), `prefers-reduced-motion` (13.2c); the Widget lab does not answer `toast`, `confirm`, item menus yet (they do not show in the lab); dropping links on Bookmarks not tested (not on the test dashboard, and the lab cannot write `glyx.yml`).

### 13.19 Step 11 done

- **The size step** (`src/add-size.js`): in *Add widget*, after picking a plugin the *Size* box shows: its sizes that fit the column (`sizeChoices`, the same list as the *Size* row in the widget pane, now ordered small to large: half column first, full column after), each size a tile drawn to scale, and on the right **the running widget itself** at the chosen size, not an image: a lab copy (`lab_open`), drawn with `previewCard` split out of the Widget lab (`src/lab.js`), scaled down to fit 360×300.
- **The preselected size:** the tallest full-column size that does not go over the rows left in the column's 16-row band (`freeRows`, computed from the last page layout), skipping 2-row sizes; so the column with the new widget ends right on the line. If there is none, the plugin's default size. A note under the list says why that size was chosen.
- **Saving:** *Add widget* (or Enter) writes `rows` / `cols` to the new widget; picking exactly the default size writes nothing, so the widget stays *Fit content*. *Back*, Esc or a click outside goes back to the plugin list without adding anything. A plugin with only one size that suits the column skips this step.
- **The preview** uses the options of an existing widget of the same plugin, or the defaults (as the lab does), so a plugin that needs configuration (RSS with no feed yet) shows its own empty state correctly.
- **Tested in the app:** added Clock to the right column of the Home page: the box shows 3×2, 6×2, 6×4, 6×8, with 6×8 preselected (*Fills the 12 rows left…*); picking 6×4 redraws the preview at 300×158 px; *Back* closes the box, the widget count does not change. The Widget lab still draws every Clock shape after `previewCard` was split out.
- **Not done:** actually clicking *Add widget* not tested in the app (it would write to the user's `glyx.yml`); the preview does not yet follow the page's theme / text size.

### 13.20 Step 12 done

Declared widgets: only a `manifest.json`, no HTML, no JS. A built-in example: `plugins/glyx.rates` (exchange rates).

```json
{ "id": "me.hn", "name": "HN front page", "version": "1.0.0", "apiVersion": 2, "kind": "data",
  "source": { "url": "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage={count}", "every": "10m" },
  "collection": { "items": "$.hits", "title": "{title}", "value": "{points}",
                  "sub": "{author} · {num_comments} comments", "url": "{url}" },
  "config": { "count": { "type": "number", "default": 20, "label": "Stories" } } }
```

- **`source`**: `url`, `every` (default `15m`), `headers` (optional). A `{key}` in them is a widget option, URL-encoded; an option at the **start** of the URL (`{base}/api/states`) is the base address and is kept as is. Options of type `secret` can be used in `headers` (`"Authorization": "Bearer {token}"`), so Home Assistant and APIs with keys work while the key stays in Credential Manager: the page only puts in the secret's stand-in, and the host replaces it with the key when sending ([settings.md §6.1](settings.en.md)).
- **`glance`**: `value` (a path, required), `unit`, `prefix`, `label`, `sub`, `trend` (a path to a number: positive ▲ green, negative ▼ red), `trendUnit`, `decimals`, `compact` (1.2K), `emoji`.
- **`collection`**: `items` (a path to an array, required), `title` (required), `value`, `sub`, `url` (http/https makes the item a link, with *Open* / *Copy link* in the right-click menu), `max` (default 50). When `items` points at an object, the `{key}` / `{value}` pairs are listed, all of them or only the keys in `keys` (an array, `"A, B"`, or an option `"{others}"`), in that order.
- **`credit`**: `{ "text", "url"? }`, the credit line the data source requires (`glyx.rates`: "Rates By Exchange Rate API"). It is the `footer` part at the bottom of the card, a link when it has a `url` (http/https); at one line high it becomes the widget's tooltip.
- **Paths and templates:** `$` is the whole response, `$.a.b[0]` or `$.a.b.0` is one value; a `{key}` in a path is an option (`"$.rates.{to}"`). Text with `{path}` is filled from the response (`glance`) or from each item (`collection`); a name not found there is taken from the options (`"1 {from} in {to}"`). Numbers are formatted by `host.locale`: whole numbers from 100, two decimals from 1, three significant digits below 1. Text in `glance` and `collection` (`label`, `sub`, `title`, …) can be `{ "en": …, "vi": … }`, picked with `host.t` like the labels in `config`.
- **The host fills in the rest** (`Manifest::fill_data`, when reading the folder and when installing a package): `refresh` from `source.every` (fastest 30 s); the `net` permission is the host of `source.url`, or `$config.<key>` when the URL starts with an option (a plugin that declares `net` itself keeps it; the LAN still needs `"net.lan": true`); `size` is `3x2 … 12x8` with a list, or `3x2 … 12x4` with only a glance, `adaptive`, default 6×4 / 6×2. Rust checks the declaration (`check_data`): missing `source.url`, missing both `glance` and `collection`, `glance.value`, `collection.items` / `title`, an unknown `kind`.
- **The page:** unlike 13.5c ("drawn by the host, no iframe"), a declared widget still runs in an iframe like every plugin: its `plugin://<id>/index.html` is `sdk/data-widget.html` with the declaration inserted (`protocol.rs`; the page cannot read `manifest.json` itself because of `connect-src 'none'`), drawn by `sdk/data-widget.js` through `host.fetch`. So it has everything from steps 1–11: size classes and `data-part` (`hero` + `collection` with `data-fit`), the glance at 1 line / mini and for the pill, side by side from `half`, the startup cache, error states, the Widget lab, permissions checked on the Rust side. From batch 5 of [widget-data.md](widget-data.en.md) (§12.5), `source` is a `host.widget` source: the key is the filled-in URL and headers (header values hashed), the host keeps the **raw** response (1 day on errors), and the selected parts are computed when drawing; a request carrying a secret gets a cache entry of the widget's own, and changing the secret reloads at once (`config.secrets`); the old "view" `host.cache` is in the `obsolete` list the host adds by itself to every declared widget. Authors of declared widgets do not have to change anything. Dropping the iframe to save memory is left for later, when there is a resource budget (13.6d).
- **Tested in the app:** Exchange rates in the Widget lab in all seven shapes (main number, unit, the list of other currencies cut by room, side by side at 12×4), the lab's *Error* mode gives an error on every card; a user plugin with only a manifest (HN front page above, installed in the plugin folder and then removed): links, sub lines, the list cut, the glance taking the first item.
- **Not done:** charts (`series`), non-JSON responses (CSV, XML), POST. Warning thresholds (`glance.alert`) exist since step 13 (13.21).

### 13.21 Step 13 done

- **`host.setPresence("alert" | "normal", { level, reason })`** (SDK, `supports("presence")`): `level` is `"warn"` or `"error"` (default), `reason` is the card's tooltip. The SDK only sends when the state changes, so the plugin can call it at every refresh. `"quiet"` does not exist yet (still later, 13.10).
- **The card** (`src/main.js` `setPresence`, `src/actions.css`): `data-alert="warn|error"`, a border and an inner ring in the level's colour, plus an outer ring fading over 1.6 s when the alert starts (off with `prefers-reduced-motion`). The widget's error still takes precedence as the tooltip. When the widget page reloads the alert is cleared, and the plugin sets it again at its first refresh. The Widget lab draws alerts exactly like the dashboard.
- **The pill blinks once** when an alert starts or gets worse (warn → error), not at every refresh: the shell calls `pill_alert` (Rust, `bridge.rs`), `LabelHost::alert` finds the pills showing that widget (`label.pills`), `overlay::flash` tints the pill background one third towards the level's colour with a border in that colour for 0.9 s and then draws it normally again (a timer of the overlay window). The progress bar in the pill keeps its colour. The tray does not blink yet.
- **Widgets that use it:** Monitor (a target down: `error` with its name; slow: `warn`), Claude usage and ChatGPT usage (from 80 %: `warn`, from 95 %: `error`, the same thresholds as the pill colour), and declared widgets through **`glance.alert`**: one rule or a list `{ "above": n, "below": n, "level": "warn" | "error", "reason": "USD at {rates.VND}" }`, the first matching rule wins; the main number changes colour by level and the glance (pill) carries `level`.
- **Tested in the app:** `setPresence` through the iframe of Claude usage (error) and ChatGPT usage (warn): card border, tooltip, and the Claude pill turning red and back to normal (screenshots during and after the 0.9 s); a real refresh of the widget brings the card back to `normal`. A declared widget with `glance.alert` (USD > 25 000 → `warn`) in the Widget lab: yellow border and yellow number in all five shapes.
- **Not done:** a dot on the tab of a page with a widget in alert (widgets on a page not shown do not run, 13.6a; from batch 6 of [widget-data.md](widget-data.en.md), a widget with a label route still runs in a headless frame and its alert makes the pill blink), the tray blinking, Stack jumping by itself to a widget in alert (step 14).

### 13.22 Step 14 done

- **In `glyx.yml`:** a widget gains a `stack: <name>` key. Widgets **next to each other in the page's widget list** (before the free grid: in one column) with the same name share one place, the place of the first widget, and take turns showing there. There is no "widget holding widgets" kind: each widget is still an item in the column as before, keeping its `id`, configuration, secrets, pill; Edit layout does not change (dragging a widget out of the group makes it a separate card, as they are no longer next to each other). Different from the proposal in 13.10 but much smaller: Rust only adds `WidgetCfg.stack` and passes it into the layout.
- **On the dashboard** (`src/main.js`: `renderPage`, `relayout`, `showStack`): a group of two widgets or more takes one cell, as high as the tallest card in the group (so whichever card shows is not cut), as wide as the first card. All cards are placed on top of each other in the same grid cell; cards not shown are hidden (`visibility: hidden`, `inert`) but **still run**, so they can still raise alerts. So a stack saves room, not memory (unlike the idea of "only loading the iframe of the card shown" in 13.10).
- **Switching cards:** one dot per card right after the title (click to switch), the mouse wheel on the title bar or on the widget's page (the SDK reports `wheel` to the host when `context.stacked`, unless there is a scrollable part under the pointer or it is in the panel), one card per wheel turn (400 ms). The card shown is remembered per window (`localStorage`; losing it does no harm).
- **Alerts:** a card whose alert starts or gets worse (13.21) shows itself; the dot of a card in alert carries the level's colour, so it can be seen even when that card is not shown.
- **Settings:** the widget settings pane has a *Stack* row: *Own place* / *With the one above* (only when there is a widget above and the widget is one column wide). On: this widget and the one above take the stack name of the one above, or its `id`. Off: removes this widget's name, and that of the neighbouring widget if it is left alone with that name. When a save meets a conflict, the changes touching other widgets are not moved automatically (`retarget`).
- **Tested in the app:** put ChatGPT usage in a stack with Claude usage through the settings pane: one cell, two dots, the column below moves up; clicked a dot, used the mouse wheel in the widget's page (the `wheel` event in the iframe), and `setPresence("alert")` on the hidden card: that card shows, yellow dot. Turned the stack off through the settings pane: `glyx.yml` went back byte for byte to what it was.
- **Not done:** switching on a timer (later, only useful in pinned desktop mode), loading the iframe only for the card shown. Edit layout and dragging into a stack: 13.23.

### 13.23 Stack in Edit layout, and a review of the Edit layout screen

**Stack** (`src/layout-edit.js`):
- A stack is **one card**: the title *Stack · n*, a body listing each widget, as high as the tallest widget and as wide as the first, as on the dashboard. Dragging the card moves the whole group; dragging the bottom edge sets `rows` for every widget in the group; dragging the right edge sets the width for the whole group (`sameWidth`). × asks and then removes the whole group.
- **Into a stack:** drop a card (or a stack) on the **middle** of another one-column card: the target card lights its border and shows *Stack here*; both take the stack name of the target card (or its `id`), the dropped widget going after. Dropping at the top / bottom edge / the sides still moves it as before.
- **Out of a stack:** drag a row of the list somewhere else (or onto another card to join that stack), or ↥ to give it its own place right below. A stack left with one widget becomes a normal card; on save, a stack name no neighbour shares is dropped.
- Every drop place and Alt+arrow counts by **card** (`cardsOf`, `insertCard`), so no action inserts a widget in the middle of a stack and splits it by accident.
- **Tested in the app:** dragged ChatGPT usage onto Claude usage (*Stack here* while dragging, then a *Stack · 2* card); ↥ then Undo; dragged a row out below Markets; Done (the dashboard has the stack, `glyx.yml` has `stack:` on two widgets), then put `glyx.yml` back as it was; Cancel writes nothing.

**Review of the screen** and fixed:
- *Even bottoms* wrapped to two lines and was cut; when on it was filled solid like *Done*. Now it is one line, a toggle button with ✓ and a light colour.
- The help line took two lines of the toolbar. Now it is one short line (the full sentence in the tooltip), with "onto a card to stack" added.
- The dashed column frame sat under the cards: the cards hid its border, and in places a card stuck out of the frame. Now a column is a background band 5 px wider than the cards on each side, and its border only shows while dragging into the column.
- A column's cell count only showed for columns with a size set by hand, and it was the number written (13/24), not the number of cells the column really got (12/24 when the columns add up to more than 24). Now every column shows its real cell count.
- The add-column button was a short dashed cell with only a +. Now it is as high as the columns, with the text *Add column*.
- The × of every page tab was always shown (an empty page was deleted without asking). Now it only shows on hover or focus on the tab.
- Added: **a screen-end line** every 16 rows (dashed, labelled *16 rows* in the *Add column* lane), the very line the size set is designed to fit; a look shows which card crosses the screen edge.
- Card body: the size and tier (`6×4 small`) in bold, then *fits content* / *fixed at n rows* and the limits; the plugin name only shows when it differs from the title, instead of repeating the title.

**Then, two more things:**
- **A drop fits the screen** (`fitScreen`): a card just dropped (moved within the page, not onto a tab or into a stack) that crosses the screen-end line by a little takes the next smaller size it has a layout for (every widget in a stack must have it), so that it ends exactly on the line or at most 2 rows from it. A plugin that cannot shrink itself does not go below its content height. It is the same step as the move, so Undo restores the height too. The card shows *Fits the screen: 8 → 4 rows* for 3 seconds. Dragging the bottom edge by hand is never changed. Tested: Lunar calendar (6×8, starting at row 12) dropped at the end of the left column became 6×4, the column ending at row 16.
- **Bug: a card could not be dragged up into an empty space:** cards were laid out by row, left to right within a row; a card spanning several columns (System, the third card of the middle column, covering the right column too) was laid out before the third card of the right column (Markets), so Markets always sat under System and the space next to Weather was never filled. Now within each row, one-column cards are laid out before multi-column cards (`masonry.js` `byRow` at the time, shared by the dashboard and Edit layout; `masonry.js` was removed when the page became a free 24-cell grid, now `src/grid.js`). Tested with `pack` itself on the Home layout: Markets moved from row 28 to row 8 (under ChatGPT, next to Weather), System kept its place.
- **Preview while dragging** (`previewFit`): each time the drop place changes, the page is laid out on a copy as a trial (`arrange`, the layout computation split out of `place()`, shared by both, *Even bottoms* included), and then the same deciding function as on drop (`fitRows`) is asked. If dropping there would shrink the card, the line marking the drop place carries the label *Fits the screen: 8 → 4 rows*; otherwise it is a plain line as before. Moving to a column of another width (the card may change its cell count) shows nothing rather than guess. Dragging a widget out of a stack is previewed too.
- **Limits on shrinking** (added after testing): at least 4 rows and no less than half the height. Tested in the app, Calendar 6×8 dropped at the end of a column was about to shrink to 6×2 (only the glance left), against the self-fitting rule never to pick a one-line size; now it stays as it is.
- **Tested in the app** (drag then Esc, no drop, nothing changed): Tech news *12 → 8 rows*, Weather *8 → 4 rows*, Clock, Timer, Lunar calendar, Claude usage, a stack, System without a label, Calendar no longer shrunk.

### 13.24 The built-in widgets use the full SDK

A review of the 16 built-in widgets against SDK v2 (the list of gaps was checked again before fixing; where the checker rejected a point it was left as is, with the reason noted in the code).

- **`apiVersion: 2`** in every manifest. Metadata only: the host serves the same SDK for 1 and 2.
- **Language:** each page has a `STR` table `{ en, vi }` and `const T = host.strings(STR)`: `T(key, vars)` picks the text with `host.t` and then replaces `{name}` with `vars.name`, as in Vocabulary. Elements are built with `const el = host.el` (`el(tag, className, ...children)`), not `innerHTML` for data. These two `const` lines sit right after `STR`, before any code that runs when the page loads (unlike `function`, `const` is not hoisted). Dates, times and numbers use `Intl` with `host.locale`, times by `host.timeZone`. Text in CSS `content` moved into the page. The labels, descriptions and value labels of `config` are `{ en, vi }` (the Settings form translates them). Variant labels, preset names, action labels (and choice names), itemActions (and the `confirm` question), the channel names of `labels` and the `group` of config are `{ en, vi }` too (13.25). Declared widgets: the text in `glance` / `collection` can be `{ en, vi }` (13.20).
- **`host.glance`** replaces `host.label.set/clear`, on the same channels, except Claude / ChatGPT usage: multi-row pills with their own SVG icons, and `label.set` feeds the same glance state, so changing it would make no difference. The SDK now takes the channel as the second parameter (`glance(g, channel)`); before, it was ignored when setting. Clock, RSS, Bookmarks have a new glance: the card name for screen readers; Calendar, Monitor, Releases add the `label` permission to reach the tray / pill.
- **`host.onTick`** for "5 minutes ago", countdowns, the day change: Clock, Calendar, To-do, Releases, Hacker News, RSS, Weather (Claude / ChatGPT usage refresh every minute so they do not need it). Own timers kept: the Timer loop (13.11), the slide and ticker rhythm of RSS (8 s; `onTick` only has seconds / minutes). (Batch 6 of [widget-data.md](widget-data.en.md): Clock, Calendar, Timer and Claude / ChatGPT usage use the `tick` of `host.widget`; the AI usage countdown runs by the minute.)
- **`host.cache`** in every widget that fetches data: Markets, Hacker News, Releases, RSS, Claude / ChatGPT usage (added to Weather and the declared widgets, which already had it). The old copy is drawn before the first fetch and never over a newer copy; when data is too old it says since when (the error of a declared widget: *… Showing the data of 14:05*). (Later replaced by `host.widget` sources, with the "Showing the data of" sentence written by the host: RSS, Releases in batch 3, Markets, Hacker News, Weather, declared widgets, Monitor in batch 5, System, Claude / ChatGPT usage in batch 6 of [widget-data.md](widget-data.en.md).)
- **Size attributes replace blanket hiding CSS** (`body>:not(.gl){display:none}`): the other parts carry `data-min-w="narrow"` / `data-min-h="short"`, only where the result is exactly as before. `shows()` is a rectangle in the width × height grid, so OR conditions (the glance shown at one line OR mini), px thresholds within one class, and rules by `data-variant` stay in CSS. Notices, lists, footers have their `data-part`.
- **Actions and item menus replace buttons in the body:** Calendar (pager by variant + *Today*, hidden when already on today), Releases (*Mark all as seen*, only when there are new releases), To-do (*Clear finished*), Claude usage (*Remove status line*). Right-click menus (`data-item`, `data-url`, `data-copy`) for symbols in Markets, stories in Hacker News, releases in Releases, slides in RSS.
- **Data bugs fixed:** Timer saves its state per widget (`storage.widget`), so two widgets of the same kind no longer overwrite each other; the old shared key is only read during the first 60 s after the move, so existing widgets keep their running time while widgets added later start fresh. Releases and RSS write *seen* with a serial read–modify–write, not overwriting the marks of another widget.
- **Tested:** the Widget lab (`src/lab.js` with a fake host) at every shape of every variant, en-US dark against screenshots from before the fix, vi-VN dark, vi-VN light, vi-VN large text; `cargo test`. Not tested in the real app: actions on the title bar (the lab does not draw them), right-click menus, the cache on restart, sync between two widgets.
- **Not done:** the new panels (Weather change city, release notes, Hacker News all / detail); merging the Weather variants; the °C/°F choice in ⋯ (the shell has no menu-only actions yet).

### 13.25 Manifest text by language

- **Which fields:** besides the `config` labels (already there), the shell now translates `variants.*.label` / `description`, `actions.*.label` and the names in `options`, `itemActions.*.label` / `confirm`, `presets[].name` / `description` / `title`, the channel names in `labels`, and the `group` of config. Each field is a string or `{ "en": …, "vi": … }`, picked with `text()` of `src/form.js` (the exact language, the base language, English, then the first one), in the same system language the widget gets through `host.locale`. Since 2026-12-15 so are the plugin's `name` and `description`: Rust reads them as `Text` (`plugins.rs`; any other form refuses the manifest, `name: must be text, or { "en": … }`) and gives them out as one text in the language of Windows (`lang.rs`), so every title and message the host makes from a name (a card, a dialog, the Permissions table) is in one language; the shell also gets `texts: { name, description }` with every language, for search (`Manifest::for_shell`). A Gallery catalog may write names that way too (`gallery.js` `localize`). `summary` (one short line, at most 90 characters in each language, `SUMMARY_MAX`) is a `Text` too: the cards of Add widget, the Gallery, Mini apps and Services & commands show it, and the whole `description` is in the widget's About and a card's tooltip.
- **Where:** the tooltips and ⋯ menu of actions, the tab / segment names (`src/actions.js`); the right-click menu and confirm questions (`src/item-menu.js`); *Add widget*, the built-in presets, *Display*, tray / pill in Settings (`src/settings.js`); the Widget lab (`src/lab.js`). Search in *Add widget* matches every language of a preset (`allText`), so "Key count" still comes up while using Vietnamese.
- **A preset's `title`** is saved to `glyx.yml` in the language at the time it was added: `WidgetCfg.title` is a string, and the user can edit the title like for any widget.
- **`group`** groups by the English text (`text(group, "en")`), because each field carries its own object.
- **Rust** (`check_extras`, `is_text`): those fields take a non-empty string or an object of one text per language; otherwise it warns the plugin author as before. Test `translated_text`.
- **The shell's own text** (*Refresh*, *Widget settings*, the pager's *‹ Previous* / *Next ›*, *Open*, *Copy link*) is still English like the rest of the app: the shell has no translation of its own yet.

### 13.26 Feedback on refresh

- **The card's ↻ button** (`manualRefresh`, `src/main.js`): spins while refreshing, at least 600 ms, with `aria-busy`; clicking again while it spins does nothing. When done the button turns into a result mark for 1.5 s, in a light colour like the other icons, not a toast: ✓ (`--ok`, *Updated*) when there is new data, an "=" mark (`--dim`, *Up to date*) when the data did not change, ⚠ (`--warn`) with the reason as the tooltip on an error (sign-in expired, network lost…). The result is read out to screen readers through an `aria-live` region (`#live`). The *Refresh* item in ⋯ takes the same path. A page that never answers (old SDK, dead page): after 20 s it stops spinning, with no mark.
- **The `refreshed` message** (page → shell): `{ type: "refreshed", result: "new" | "same" | "error", message? }`, sent by the SDK after a `"manual"` refresh sent by the shell (not the host's rhythm, not the plugin's `host.refresh()`). A `host.widget` page: when every part of that claim is done (put, fail, skip, or the awaited data has arrived), "error" if the card's state has an error (except `PARTIAL`, `fault` included), "new" if the data of a part differs from before, else "same"; the `generatedAt` of a snapshot does not count as a change. A click before the gate (§4.6): reported after the claim at the gate. An old `onRefresh` page: "new" when the handlers are done, "error" when one throws (it does not know whether the data changed). The shell ignores this message when it is not waiting.
- **The ↻ button on the title bar and F5** (`refreshAllNow`): spins until every card has answered or 20 s have passed; the cards do not spin and have no mark of their own; when done the text *Updated just now* lights up for a while.
- **Claude / ChatGPT usage:** the source line reads "exact · checking…" while refreshing (caught with `host.onRefresh("manual")`), then "exact · just now" for 10 s, or "exact · checked 8 s ago" with the tooltip "figures are fetched at most once every 15 seconds" when the host reuses the figures of the previous API call (`FRESH_API_INTERVAL`). The `aiUsage` snapshot gains `claudeCheckedAt` / `codexCheckedAt` (`svc/ai_usage/mod.rs`): when the API was last called, unlike `asOf` (when the figures were written, which may come from the status line or the log).
- **Numbers and bars move when they change:** `host.animateChanges(root?)` (SDK, `glyx-sdk.css`): after a render rebuilds elements, an element with `data-anim="<key>"` whose value differs from last time has its bar (`style.width`) and ring (`stroke-dasharray`) run to the new value in 300 ms ease-out, and numbers (text) flash in the accent colour for 800 ms. Never on the first draw; off with `prefers-reduced-motion`. Claude / ChatGPT usage use it for the numbers, bars, rings and today's tokens.
- **Tests:** `test/sdk/widget.test.mjs` (*refreshed: …*): new / error / offline, same (skip, and `aiUsage` differing only in `generatedAt`), a widget with no source, a click before the gate, an `onRefresh` page.

### 13.27 The host's video player (`host.video`) and Retro TV

- **Why the player belongs to the host:** the plugin page runs in an iframe with `sandbox="allow-scripts"` (opaque origin, no storage), CSP `frame-src 'none'`, and opens with `referrerpolicy="no-referrer"`. The YouTube player needs storage and a referrer (without them it reports error 153), so it cannot run nested in the plugin page, and loosening the sandbox (`allow-same-origin`) would break the isolation between plugins. So the shell draws its own `youtube-nocookie.com` iframe over the card, exactly where the page says the screen is (`src/video.js`). The page never touches YouTube.
- **Permission:** `permissions.video: ["youtube"]` (Rust checks the provider name when scanning plugins; the install dialog says "Play YouTube videos you choose"). `video.load` goes through Rust (`perm::check_video`): the right provider, an id of the right form (video 11 characters, playlist 12–64 characters `[A-Za-z0-9_-]`), so the player address carries nothing else. The shell's CSP adds `frame-src https://www.youtube-nocookie.com`. WebView2 runs with the default autoplay rules: the player iframe has `allow="autoplay"` and the shell window already has user activation from the moment it opens (measured on WebView2 156, empty profile), so the player autoplays with sound; if not, the player starts muted (`autoMuted`) and Unmute from the page turns sound back on. The plugin page gets `Permissions-Policy: autoplay=()`: its own sound (Web Audio, `<audio>`) only starts from a click in that page itself.
- **SDK:** `host.video.load({ id, kind, volume, muted })`, `screen(el, { look: "crt", mono, radius, pauseHidden })` (the position is sent as fractions of the page, so large / small text or a card size change still lines up; sent again when `el` changes size; `pauseHidden`, default `true`: when the card is behind another card in a stack the player pauses and resumes when shown again, with `false` it keeps playing in the background), `play`, `pause`, `mute`, `unmute`, `volume(0–100)`, `seek`, `next`, `previous`, `osd(text)`, `hide`, `onState(cb)`. Only on the card (`UNSUPPORTED` in the panel and headless).
- **Behaviour:** the player takes no mouse input (`pointer-events: none`): clicks and wheel events fall to the page, and the page's controls drive the player. The picture only shows while playing or paused, so while tuning, on an error or when off, what the page draws (static, test card) shows through. If it cannot play with sound after 2.5 seconds, it mutes and plays. When the page reloads the player is dropped; when the card is covered (another card of the stack on top) it stops. `look: "crt"`: scanlines, dark edges, a glare; `mono`: a grey picture. `osd`: a line of green VCR-style text in a corner of the screen, drawn by the host because the page cannot draw over the player.
- **The `glyx.tv` plugin:** channels are a list of YouTube links (videos, live, shorts, playlists) in `channels` (`"quick": true`: dropping a YouTube link on the TV adds a channel). CH / VOL knobs (click, mouse wheel, arrow keys), ◀ ▶, a power button, click the screen to pause / play, the mouse wheel on the screen to change channel. Channel, volume and power live in the widget's `tv` state. Static is drawn on a canvas, the static sound with WebAudio (no files loaded). Three variants: Wood, Space age, Monochrome. Sizes 6×4 (only the screen and a strip of buttons), 6×8 and 12×16 (control panel under the screen), 12×8 (panel on the right).
- **Tested:** in a browser with a fake shell page (no sandbox, because the test browser blocks iframes with `sandbox`): three sizes, three variants, changing channel (static → picture), power, OSD. **Not tested in the app** (real WebView2): whether YouTube accepts the referrer `http://tauri.localhost`, the autoplay flags, and whether `--disable-gpu` makes the video stutter.

#### 13.27.1 Retro TV: styles, finding videos, new videos, adding by link

- **Changing style:** the `style` action (choice, `variant: true`, in the ⋯ menu) switches between Wood, Space age, Silver (new, 80s silver plastic) and Black and white; the `scanlines` toggle (bound to the `scanlines` option) turns scanlines and the curved glass on the picture on / off (`look: "plain"` for the host's player).
- **Panel** (`panel.js`, four routes with tabs): *Search* finds videos, channels, playlists; *New videos* is the new videos of the YouTube channels on the TV (or of one channel, `params.id`); *Add link* pastes a link, previews the title (oEmbed), then *Add to the set* or *Play now*; *Channels* is the channel list, to play or remove (`$removeAt` + `$expect`). The panel has no player: *Play* closes the panel, and the card plays that video outside the channel list (the LCD shows ▶, ◀ ▶ go back to the old channel).
- **YouTube channels as TV channels:** links `/@handle`, `/channel/UC…`, `/c/…`, `/user/…` play the channel's uploads playlist (`UU` + the rest of the id), newest first. A handle is turned into an id through the channel page (cached 30 days).
- **New videos:** the channel's RSS (`/feeds/videos.xml`, 15 videos), no key needed. The card counts videos newer than the `seen` mark in the `tv` state and shows the number on the ★ button (`actions.update("latest", { badge })`), refreshed every 30 minutes; opening *New videos* moves the mark forward and the badge goes away. The first time, the existing videos count as seen.
- **Search:** without a key it reads the `ytInitialData` of the youtube.com results page (`videoRenderer`, `channelRenderer`, `lockupViewModel` playlists); with a YouTube Data API key (the `apiKey` option, of type secret) it asks the API. Reading the page can break when YouTube changes the page, or when it meets a cookie consent page in Europe: the panel says so and suggests adding a key.
- **Extra permissions:** `net: www.youtube.com, www.googleapis.com`, `images: *.ytimg.com, yt3.ggpht.com, yt3.googleusercontent.com` (thumbnails).
- **Tested in the browser lab:** searched "vaporwave 80s" (videos, playlists), Play from the results, Add link of a channel `@LofiGirl` (saved with `config.patch`), New videos of that channel, Play a new video, played channel 06 (playlist `UUSJ4…`), the Silver variant. Not tested: the real ★ badge (the lab has no state), the host's ⋯ menu with `style` / `scanlines`, and everything in the app.
- **TV styles with a preview:** the ◐ button opens the *TV style* tab of the panel: four small TVs (copies of the TV on the card, the styles written on `.tv[data-look]` instead of `html[data-variant]`, so they can stand side by side) with the playing video's picture on the screen, and a checkbox to turn scanlines on / off (`scanlines` is now `"quick": true`). Picking a style closes the panel and the card calls `host.actions.choose("style", look)`: a new SDK API; the shell (`actions.js choose`) only takes an option the manifest declares and saves it as when the user picks it on the title bar.
- **Volume:** dragging the VOL knob up / right makes it louder (the mouse wheel and arrow keys still work), a click without dragging mutes; ten lights under the knob show the level, and the label turns into a red MUTE when muted. While dragging, the player and TV follow at once, and the state is written on release. Measured in the lab: the YouTube player reported volume 60 → 26 after one drag.
- **The Modern style and channel buttons:** the `modern` variant: a 16:9 screen (`--ar`), a thin bezel drawn around the screen, no cabinet, no scanlines (`look: "plain"`, no static sound), a thin control bar under the screen in the theme's colours. The CH knob is gone: channels change with a pair of CH ▼ ▲ buttons shaped for each style (bakelite-style ivory for Wood, round orange for Space age, black rubber with red arrows for Silver, grey for Black and white, plain arrows for Modern); the mouse wheel on the buttons or on the screen still changes channel. Volume is set in the manner of each style's era (`.vol-ctl`, CSS picks one): a rotary knob (Wood), a vertical thumbwheel (Space age), VOL − + buttons held for continuous change (Silver), a metal-capped lever (Black and white), a thin slider (Modern); the mouse wheel on any of these changes the volume, and the VOL text is the mute button (turning into a red MUTE). Level lights show next to the knob, the wheel and the buttons; the lever and the slider fill in the set part themselves. Measured in the lab: Silver's + button 60 → 65, Space age's wheel up to 83. The preview tiles in *TV style* are taller (6:5) so the whole control group shows.
- **No YouTube UI showing** (`video.js`, `shell.css`): the iframe is taller than the screen by `--crop` (56–96 px) at both ends, so YouTube's title bar (top) and logo (bottom) are outside the frame; the video fits the width so no picture is lost. YouTube shows its ⏮ ❚❚ button group for about the first 4 seconds of play (measured in the lab): during that time the host "warms up", showing the video's thumbnail (`i.ytimg.com`, added to the `img-src` of the shell's CSP) brightening like an old tube, and only then shows the real picture (`WARM_MS` 4.2 s). Paused: the overlay is that image darkened with "❚❚ PAUSE" in the style of a tape deck, covering YouTube's pause screen. The page knows the picture is up through `shown` in `onState`.
- **Renaming and styles (0.3.0):** the widget is named **TV** (not "Retro TV"): retro is only some of the styles. The default style is Modern. *Space age* becomes **Starship** (the variant key is still `space`): the screen on a science-fiction spaceship, a dark shell with a grid, a HUD frame glowing at the four corners, a 16:9 picture with `look: "holo"` (blue lines, a scan beam running down, blue OSD; new in `host.video.screen`), blue static while tuning, a "beep" in place of the static sound, a neon volume bar with a diamond knob. Clicking the screen no longer pauses (it only turns on a TV that is off), so YouTube's pause screen never shows. The video name only shows in Modern and Starship; the old TVs only show the channel number, and a video picked from the panel shows "AV". Channel buttons by style: ivory piano keys 1–8 (Wood, the key of the channel being watched pressed in; ▼ ▲ only with more than 8 channels), a flat touch strip (Silver), chrome rocker switches (Black and white), touch buttons with a glowing edge (Starship), plain arrows (Modern). Volume: a knob (Wood), − + buttons (Silver), a thumbwheel (Black and white), a thin slider (Modern), a neon bar (Starship).
- **Starship redone as a cockpit layout** (not the screen + control box mould of the other styles): a HUD line at the top (`VIEWSCREEN ▸ CH 04`, the name, a blinking signal bar); the screen in a bevelled frame with a blue–pink edge, above a gauge running across the hull; a trapezoid console under the screen with a power ring for the volume (an arc lit by level, the number in the middle, dragged like a knob, "M" when muted), a hexagon cell per channel (the one being watched lit), spectrum bars jumping while playing; a scrolling telemetry line at the bottom (comms, sector, name, stardate, volume, channel number). A narrow card drops the spectrum bars, a short card keeps only the screen and the channel buttons. The host's `holo` layer is lighter (no more blue tint on the picture).
- **Starship tighter:** on a wide card (ratio ≥ 5:4, taller than 200 px) the page is a grid, the console split into two wings on either side of the screen above the gauge (left: the volume ring, the spectrum bars; right: the channel cells, the power button), the height going to the screen (12×8 in the lab: a 414×233 screen instead of about 300×175). A thinner frame (8 px edge, 14 px bevelled corners), smaller margins. **Covering while buffering:** when the player is playing but has to wait for data (`buffering`), YouTube shows its buttons again; the host covers it with the "warm-up" frame as at the start, until 4.2 s after play resumes (measured in the lab: it only covered once at the start, not repeatedly).
- **Pause button and video name (0.3.1):** a ❚❚ / ▶ button next to the power button in every style (shaped like that style's channel buttons; in Starship it sits in the right wing); when paused the host covers the picture with the video image and "❚❚ PAUSE", never YouTube's pause screen; when the TV is off this button is dimmed. The power button is still clearly visible when off (Modern: a red ring instead of a faded dot). The video name is hidden by default in every style (LCD, HUD, telemetry line, OSD when playing a video picked from the panel); the `showName` option ("Show the video's name on the set", `quick`, the *Video names* toggle in the ⋯ menu) turns it on. A narrow 6×8 card drops the volume light strip so the channel keys sit in one row; a 6×4 card scales the buttons down.
- **Starship with a fine edge:** the thick bevelled frame is gone; the screen is a pane of glass with a 1 px glowing line around it (blue into pink) and a faint halo, 5 px rounding; 3 px margin around the screen, 4–6 px outer margin. In the lab: 12×8 a 436×246 screen, 6×8 262 px wide.
- **Channel number keys removed:** the piano keys 1–8 (Wood) and the hexagon cells (Starship) are gone entirely, because a TV can have many videos; every style changes channel with ▼ ▲ shaped for the style, the mouse wheel on the screen, or by picking directly in the panel's *Channels* tab. **Thinner bezels** in every style: a 6 px shell (was 10), a 4 px frame around the screen (was 8), a narrower control panel; Starship 3–4 px outer margin, 2 px around the screen.
- **Two mismatches with the SDK fixed:** `host.actions.choose` on an action bound to an option now goes through the same path as `host.config.patch` (`actionEnv.patchOption`: Rust `bridge.rs patchable` only takes options with `"quick": true`, never secrets or options naming a host), so a page cannot change an option the user has not allowed it to change itself; variants still change as on a click. The Widget lab and the preview tile when adding a widget (`lab.js`) return `UNSUPPORTED` for every `video.*` (before, `video.load` passed the Rust check so the page waited forever for a picture that never came, while the other commands were refused by Rust); the TV then shows the channel's image (a video: its thumbnail; a YouTube channel: the thumbnail of the newest video) in place of static. **Tests:** `perm.rs video_ids` (provider, id form, the id carrying nothing extra into the address), `plugins.rs video_providers`, `bridge.rs options_a_widget_may_change`, `test/sdk/video.test.mjs` (load, screen by fractions and only sent on change, commands, onState, actions.choose).
- **Bare focus (SDK):** the context has `focused` (the window is shrunk to this widget): `host.focused`, `html[data-focused]`. `host.setHeader({ focus: "bare" })` asks for bare focus: when focused, the shell drops the window background and border (`body.focus-bare`), drops the card's background, border and shadow, turns the title bar into an overlay only shown on hover (the window can still be dragged, and the back-to-dashboard button and Esc still work), and the iframe takes the whole card. Any widget can use it; TV uses it and drops its page margins when `data-focused`, so only the TV is left on the desktop. **TV sizes:** 6×8 dropped (a 4:3 or 16:9 TV in a portrait card gets distorted); 6×4, 12×8 (default), 12×16 remain. At 6×4 every style is a screen the full height of the card and a thin strip of buttons on the right (channel number, ▼ ▲, pause, power), 3 px margins.
- **Bare focus really transparent and always on top:** the bare focus rules use `!important` (on purpose, to override the window background, the card background, the glass, `::before/::after` and `.deco` of every skin); on entering bare focus Windows also drops the frosted glass layer (`backdrop:none`). Every widget in focus keeps the window above other apps (by default), with a pin button on the title bar of the focused card to turn it off / on (remembered on the computer, `localStorage` `glyx.focus.onTop`); leaving focus, `window_action("reapply-mode")` restores the user's window mode (normal, on top, pinned to the desktop) and the glass layer. Permission `core:window:allow-set-always-on-top`. Only a widget that asks for `focus: "bare"` (TV) is transparent; other widgets still have a card in focus. **TV sizes:** standard 12×8, medium 6×4, minimal 6×4 (before, standard and medium were both 12×8).
- **Bare focus without an edge:** the card, the iframe and the window have square corners in bare focus (before, the card's rounded corners cut the plugin page into a rounded edge); Windows 11 draws a 1 px border, a shadow and rounded corners itself for windows without a title bar, so entering bare focus calls `setShadow(false)`, and leaving it `setShadow(true)` (permission `core:window:allow-set-shadow`). **The ⋯ menu and item menus** (`.act-menu`) are no taller than the window (`max-height: 100vh - 16px`, scrollable): in the small window of focus, long menus used to lose their bottom part.
- **Focus kept across a rebuild:** `renderPage` used to leave focus before rebuilding the cards, so changing the TV style, turning on an option, or adding a channel from the panel all took the window back to the dashboard. Now `refocus(id)` moves focus to the new card (same size, the window stays still); it only leaves when the widget is no longer on the page. **Modern like a remote:** the buttons are a dark rounded glass bar with its own colours (readable on any background and on the desktop of bare focus), only shown on hover over the TV or when a button has keyboard focus; its place is kept so the TV does not jump.
- **A pin button with a clear state:** on, it has a light accent background and an accent icon; off, it is faded and struck through; `aria-pressed`; no toast (the icon change is enough). A 3×4 size was tried and dropped: the TV is too small to use.
- **Resize: a TV dropped at 6×4 jumped back to 6×8; the widget above on the left changed size.** (1) The TV page fills the frame (`body` at 100% height, `.tv` stretching), so the "content" the SDK measures (`naturalHeight`) always equalled the frame height: dragged to 4 rows the content was 4 rows, the shell showed "fits its content" and saved `fixed: false`; the frame was rebuilt at `defaultHeight` 330 px, the TV reported 330 px, and it became 8 rows. Now `.tv` is `position:fixed` within the page margins (the SDK skips fixed elements when measuring) and a hidden `.sizer` at a 2.3:1 ratio is the content: 6 cells wide is about 4 rows, 12 cells about 8. (2) `smartLayout` with `changed` on a page that fits the screen: when pushing down did not fit, it re-laid the column band holding the widget, then the whole page, and every non-fixed widget (including widgets fixed through `shapes`) could change size, the widget above included (an old test even expected Typing, above ChatGPT, to shrink from 8 to 4). Now widgets wholly above or wholly to the left of the resized widget keep their size (`kept`: `hRange` only its own size, `wcost` infinite for other sizes); if the band does not fit, it keeps the push-down (the page longer than the screen, and the shell asks to scroll), and no longer re-lays the whole page. Tests: `smart-layout.test.mjs` fixes the ChatGPT test and adds "never resizes the ones above it or left of it".

## 14. Plugin API compatibility (from 1.0)

From version 1.0, outsiders write packages against `sdk/glyx-sdk.d.ts`, so every change follows the rules below.

- **The contract is `glyx-sdk.d.ts`.** What is in it (except items marked `@experimental`) is kept for the whole 1.x major version: not renamed, not changed in meaning, not removed. What is not in it (internal functions for built-in widgets, such as `aiUsageSetup`) can change at any time. `test/sdk/contract.test.mjs` compares the `.d.ts` with the SDK, with the shell's bridge and `bridge.rs`.
- **`@experimental`** (pet, `commands.run`, `addCard`, `share({texts})`, `video`, `packs`): usable, but may change between two 1.x versions; the CHANGELOG records each change.
- **Only add, never change.** New functions, options, return fields and error codes are all additions. `ErrorCode` is open (`| (string & {})`): widgets must cope with unknown codes.
- **`apiVersion`** is the gate: the host runs packages whose `apiVersion` is in the set it supports (currently 1–3), and refuses higher ones with the reason "Glyx needs an update". `apiVersion` goes up when a host version adds something an old host would silently ignore, leaving the package half working: a new meaningful manifest key (like `contributes` in 3), a new permission, a new option type. Adding an SDK function does not need a bump: widgets use `host.supports(feature)` to find out.
- **`minGlyx`** (optional, semver): the oldest Glyx version the package runs on, for things `apiVersion` is not fine-grained enough for (a function added in 1.2). An older host marks the package *incompatible* with the reason, on install and on load.
- **Unknown keys in the manifest** (top-level keys, permissions, option types) are warnings for the author (`check_extras`, Widget lab), not errors, so a package written for a later version can still be installed on an earlier one when it does not need that thing. A mistyped permission therefore shows up instead of being lost silently.
- **One SDK for every package.** The page gets `host.pluginApiVersion` (the apiVersion in its manifest); if a behaviour must later differ, the SDK branches on that number rather than change the behaviour of old packages.
- **Removing an API** (only in a later major version): mark it `@deprecated` in the `.d.ts` and the CHANGELOG at least one 1.x version before, and keep it working until the end of 1.x.
