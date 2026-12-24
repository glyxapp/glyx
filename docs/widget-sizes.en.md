# Widget sizes

> **Update:** pages no longer have columns (docs/ui/free-grid-layout.md): "half column / whole column" below now means cells on the page's 24-cell grid, and *Even bottoms* is gone. The manifest has an extra `size.priority` (1–3, default 2): how important it is to show the full content, so Smart layout trims the lowest widgets first (3: clock, calendar, timer; 1: rss, hackernews, markets, releases, monitor, todo, bookmarks, keys).

Design document for widget sizes on the 24-column grid (docs/grid.md), with a mockup in [ui/sizes.html](ui/sizes.html): the size tiers, which sizes each widget supports, what content each size shows, and the process when adding a new widget. Replaces sections 4.2–4.3 of grid.md (min/max and layout by size); section 4.1 (no scrolling, `adaptive`, `data-fit`, `data-bottom`) stays.

## 1. The problem

The grid is right (24 columns, 29 px rows, gap 14), but widget heights are still decided by content: Clock 6, Timer 5, Calendar 10, Markets 7, System 9 rows... These numbers have no relation to each other, so the total of one column almost never matches the total of the column next to it. *Even bottoms* (`masonry.js growToLine`, `alignBottoms`) has to stretch widgets to make up for it, and the more it has to make up, the more it shows: lists stretched by a few lines nobody needs, a gap in the last card.

The fix is not better bottom alignment, but choosing sizes so that they **fit by themselves**: almost any arrangement gives equal columns, and what is left over is so small that a list showing one more line is enough.

## 2. The screen is 24 × 16

In the default 1282 × 820 window, the dashboard area holds exactly **24 columns × 16 rows** (1254 × 674 px). Call this 24 × 16 block a **band**. A page is one or more bands stacked: the first band is the first screen, the second band starts at row 17. A taller window shows part of the next band, a wider window makes cells wider; the number of cells and rows of each widget does not change.

Px by cells / rows (width `k·cell + (k−1)·14`, height `29h + 14(h−1)`):

| Cells (width) | 6 | 8 | 10 | 12 | 16 | 24 |
|---|---|---|---|---|---|---|
| at 1282 px | 303 | 409 | 514 | 620 | 831 | 1254 |
| at 1920 px | 462 | 635 | 808 | 953 | 1302 | 1892 |

| Rows (height) | 2 | 4 | 6 | 8 | 12 | 16 |
|---|---|---|---|---|---|---|
| px | 72 | 158 | 244 | 330 | 502 | 674 |
| body (minus header 30 + bottom margin 12) | 30 | 116 | 202 | 288 | 460 | 632 |
| body with the header hidden (`no-head`, 12 margin top and bottom) | 48 | 134 | | | | |

## 3. The size tiers

### 3.1 The base cell and the doubling rule

The base cell is **6 × 4** (¼ of the width, ¼ of a band; 303 × 158 px). Each tier is twice the previous one, like A paper sizes: two widgets of the same tier side by side or stacked are exactly one widget of the tier above.

| Tier | Area (base cells) | Shapes (width × height) | at 1282 px |
|---|---|---|---|
| **mini** | ¼ | 3×2 | 145 × 72 |
| **tiny** | ½ | 6×2 · 3×4 | 303 × 72 · 145 × 158 |
| **small** | 1 | 6×4 · 12×2 | 303 × 158 · 620 × 72 |
| **medium** | 2 | 6×8 · 12×4 · 24×2 | 303 × 330 · 620 × 158 · 1254 × 72 |
| **large** | 4 | 12×8 · 6×16 · 24×4 | 620 × 330 · 303 × 674 · 1254 × 158 |
| **huge** | 8 | 12×16 · 24×8 | 620 × 674 · 1254 × 330 |
| **gigantic** | 16 | 24×16, only for a single-widget page (3.4) | 1254 × 674 |

Written on two axes, the tiers are the diagonals:

| | width 3 (half column) | width 6 (¼) | width 12 (½) | width 24 (whole page) |
|---|---|---|---|---|
| **height 2** (one line) | mini | tiny | small · strip | medium · banner |
| **height 4** (low block) | tiny · square | small | medium · wide | large · strip |
| **height 8** (half screen) | – | medium · upright | large | huge · wide |
| **height 16** (whole screen) | – | large · column | huge · upright | gigantic |

Width has only four levels 3, 6, 12, 24 and height four levels 2, 4, 8, 16, all powers of 2 times a constant. That is the whole trick:

- **Height:** in a column, widgets have heights in {2, 4, 8, 16}. Sums of these numbers hit 16 very often (4+4+8, 8+8, 2+2+4+8, 4+4+4+4...), and when they do not, what is missing is always a multiple of 2 and is exactly a smaller tier. For example a column of 4+8 = 12 has exactly one *small* free.
- **Width:** 3 + 3 = 6, 6 + 6 = 12, 12 + 12 = 24: two narrow widgets side by side (a *shelf* of the old column packer, `masonry.js`, now removed) are exactly one widget of the next wider tier, and have the same height so the shelf's bottom is straight.
- Users do not have to compute anything: they pick a size from the tier list, arrange freely, and the columns "happen" to end on the same row.

The mockup [docs/ui/sizes.html](ui/sizes.html) (launch `ui-mockup`, http://localhost:5180/sizes.html) draws the tier table to scale and the six layouts of section 6, with a 1282 / 1920 px switch, the grid and tier colours; under each layout is a check of empty / overlapping cells.

### 3.2 Width 3: half a column

Width 3 exists only at heights 2 and 4: narrower and taller than that, no content fits (a 145 px column 330 px tall). This is the place for **one number**: "28° ☁", "CPU 13%", "5h 42%", a small clock face, a calendar page.

- No header: at 3×2 the body has only 48 px left, at 3×4 the header would take 20% of the height. The widget's name shows on hover (`no-head`).
- Always in pairs: two minis side by side are a tiny, four minis (2 × 2) are a small. The size picker offers 3 cells only when the widget is in a shelf or when the column has exactly half left free.
- In px: 3 cells are 145 px at 1282, 184 at 1600, 238 at 1920. In an 1100 px window only 122 px are left, close to the SDK's 120 px limit, so `MIN_COLS` goes down from 5 to 3 **only for** widgets that declare a 3×… shape; other widgets keep a minimum of 5.
- 4 is not added as a tier of its own: 4 belongs to the thirds family (4 → 8 → 24), and placed in a 6 column it leaves 2 unusable cells. The general rule is **narrow widget = half a column**: 3 in a 6 column, 4 in an 8 column, 5 in a 10 column. That way ⅓ columns still get half-column widgets without adding a tier.

### 3.3 Columns of 8 and 10

The ⅓ layout (8 · 8 · 8) and 3·5·4 (6 · 10 · 8) still work. A widget takes the column's width (or half of it), and its height still follows the tiers. Content is chosen not by the exact number of cells but by **width class**:

| Width class | Cells | at 1282 px | Designed as |
|---|---|---|---|
| `mini` | 3–5 | 145–250 | width 3 |
| `narrow` | 6–9 | 303–462 | width 6 |
| `half` | 10–17 | 514–883 | width 12 |
| `full` | 18–24 | 937–1254 | width 24 |

| Height class | Rows | Designed as |
|---|---|---|
| `line` | 2–3 | height 2: one line |
| `short` | 4–7 | height 4 |
| `tall` | 8–15 | height 8 |
| `screen` | 16+ | height 16 |

A widget only needs designs for the cells of table 3.1 it supports. Off-tier sizes (6×6, 8×10, dragged by hand) fall into the nearest class below, and the rest is filled by a `flex:1` body, lists showing more lines (`data-fit`), the main element scaling with `--rows` (grid.md section 3). No size displays wrongly; there are only "nice" sizes and "still fine" sizes.

### 3.4 Gigantic only for a page of its own

24×16 is the whole screen: the widget is then the page, no longer a cell on the dashboard. So:

- On a page with several widgets, the largest tier is **huge** (12×16, 24×8). The size picker shows gigantic only when the widget is the only one on its page.
- At gigantic, content is **split into columns**, not stretched: text blocks are at most about 70 characters a line; at 1920 px (width 1892) columns are added rather than lines made longer.
- Only RSS supports it now (the *Tin tức* page). Gigantic is not changed to 16 or 18 cells: those numbers are outside the doubling sequence, and nothing fits the remaining 8 or 6 cells.

### 3.5 Half tiers

Heights 6 and 12 (1½ and 3 base cells) are not tiers. They can still be dragged to, but defaults, presets and sample pages do not use them, because a single 6 alone in a column leaves a 2-row offset. If really needed (a slightly longer list), use them in pairs: 6 + 6 + 4, 12 + 4.

A widget with a layout of its own for height 6 may declare 6×6 and 12×6 in `shapes` (Weather). Both stay in the `short` class; the page tells them from 6×4 and 12×4 with `@container page (min-height: …)`.

### 3.6 Three main layouts

Among its shapes, each widget picks three main layouts, declared in `size.layouts`:

- **standard**: shows the full information, as compact as possible. Usually 6×8; horizontal widgets (RSS, Calendar *week*, Markets *cards*) use 12×8 or 12×4.
- **medium**: just enough, usually 6×4.
- **minimal**: the minimum, to fill an empty cell: 3×2, or 6×2 for lists (one line needs room for the title).

```json
"size": {
  "shapes": ["3x2", "6x2", "6x4", "6x8", "12x4"],
  "layouts": { "standard": "6x8", "medium": "6x4", "minimal": "3x2" }
}
```

A variant with its own shapes declares its own set in `variants.<name>.size.layouts`. A variant only for large sizes (Weather *week*) may have only `standard` and `medium`. Rust reports a manifest error when a name is not one of the three above, or a shape is not in the variant's `shapes` (`plugins.rs check_extras`).

The host uses them in:

- The *Layout* tab of widget settings: these three shapes come first, labelled *Standard* / *Medium* / *Minimal*; the other shapes are grouped under *More sizes*.
- The size step of *Add widget*: these three shapes come first, with names.
- Widget lab: the caption of each shape names its layout. The *Data: Sample* mode returns sample data for calls where the lab copy has no real data (`keys`: the keystroke counter runs only when a Typing widget is on the dashboard). *Show: Data* puts the widget in its *standard* shape next to its state and sources (docs/widget-data.md §11.3).

## 4. What the host does

The host part is done (sections 4.1–4.7); the plugins' manifests do not declare `shapes` yet and have no layouts by class; that is the next step, done for each plugin following section 5.

### 4.1 Manifest: `size.shapes`

```json
"size": {
  "shapes": ["3x2", "3x4", "6x2", "6x4", "12x2", "6x8", "12x4", "12x8"],
  "default": "6x8",
  "adaptive": true
}
```

`shapes` are the shapes of table 3.1 for which the plugin has its own layout. A variant sets its own in `variants.<name>.size.shapes`. If `min` / `max` are not given, they are the bounding box of `shapes`; if given, they win (`plugins.rs size_limits`, `grid.js sizeLimits`). Rust checks each shape is a tier shape (`plugins.rs tier_shape`: 3, 6, 12, 24 cells × 2, 4, 8, 16 rows, width 3 only at height 2 or 4; plus the two half tiers 6×6 and 12×6, §3.5) and reports a manifest error when it finds the plugin. The bridge sends `shapes` together with `minSize` / `maxSize` to the shell.

### 4.2 SDK

Besides `html[data-size]`, `--cols`, `--rows`: `html[data-w="mini|narrow|half|full"]`, `html[data-h="line|short|tall|screen"]` and `html[data-tier]` (the tier from those two classes, even for off-tier sizes). The class is computed from the card's real px divided by the widget's font size, not from the number of cells; a large font size lowers the class only when the space left is closer to the tier below, so 6×8 at Large is still `narrow · tall` (widget-architecture.md §13.1a). `host.size` gains `w`, `h`, `tier`; `glyx-sdk.d.ts` has types for `host.size`, `host.onSize`, `host.fit`. Plugin CSS should be written by `data-w` × `data-h`, not by `data-size`.

### 4.3 The size picker

Widget settings, under *Layout*, have a **Size** section (`src/settings.js` `layoutSection`): each tile is the widget itself running at that size (a lab instance with the widget's options), scaled down, with `cells×rows` and the tier name. The sizes offered are the plugin's `shapes` within `[min, max]`; for a plugin that declares no `shapes`, they are ¼, ⅓, ½ of the page at 2 / 4 / 8 / 16 rows (6×2, 6×4, 6×8, 8×4, 8×8, 12×4, 12×8, 12×16). The three main layouts (`size.layouts`, §3.6) come first, named; the other sizes are under *More sizes*. Clicking a tile sets `cols`, `rows` and `fixed: true`; the Fixed switch returns the widget to Auto (Smart layout picks the size). The *Now* line says the card's current size on the dashboard. Under the tiles is *Custom size* (`src/custom-size.js`): two number boxes, cells × rows, taking any size within the plugin's `[min, max]`, as dragging a card's edge with Alt does. A number out of the limits is brought within them on leaving the box. A size that is not one of the `shapes` shows the layout of the size class below it (§3.3).

**When adding a widget** (`src/add-size.js` `chooseSize`, widget-architecture.md §13.4b): after the plugin is chosen, the *Size* step shows the same sizes, with the widget running at the selected size; the preselected size is the plugin's `size.default`, or the tallest size that still fits the free part of the 16-row screen. *Custom size* is here too. Choosing a size puts the widget on the page with `cols`, `rows` and Fixed.

Not done: gigantic shown only when the page is empty.

### 4.4 Dragging edges

Dragging the bottom edge (dashboard and Edit layout) snaps to the nearest height for which the widget has a layout at that width (`grid.js snapRows`): `shapes` with the same number of cells, failing that `shapes` of the same width class (§3.3), failing that the tiers 2 / 4 / 8 / 16; always within `[min, max]`. Dragging the right edge in Edit layout snaps to the nearest width in `shapes` (`snapCols`); a plugin without `shapes` snaps to ¼ ⅓ ½ ⅔ ¾ and the whole page (6, 8, 12, 16, 18, 24 cells) when within 1 cell (`layout-edit.js` `NEAT_W`). Hold **Alt** to drag freely. Dragging an edge is a user-set size: the widget becomes Fixed.

### 4.5 Hiding the header at small sizes

A widget 2 rows tall or 3–5 cells wide (the `mini` class, counted in cells of 24 even when the page is stacked) gets `head-hover`: the header shows on hover, like *Title bar: Hide* (shell.css shares the style with `no-head`). At 3 rows the header stays: tried in the app, ChatGPT usage (3 rows, two bars) lost its title without needing the space. There is no manifest flag to keep the header; one will be added if a plugin needs it.

### 4.6 `MIN_COLS`

`cols` in `glyx.yml` is valid from 3 to 24 (`state.rs`). A widget's real minimum width is its `min`: used when written in the manifest, otherwise the bounding box of `shapes` (3 if there is a width-3 shape), and with nothing declared 5 cells × 2 rows (`plugins.rs` `MIN_SIZE`, `grid.js` `MIN_COLS`).

### 4.7 History: *Even bottoms*

When pages still had columns, *Even bottoms* (`growToLine`, `EVEN_GAP`, `alignBottoms`) stretched cards so the columns ended on one row. A page is now a free 24-cell grid (grid.md, `docs/ui/free-grid-layout.md`): cards do not overlap, a card in the way moves down, empty space is filled by ✦ *Smart layout* (`src/smart-layout.js`: Auto cards get a size chosen by content, then grow into the space left, only within the width class and height class of a shape they have) or by a *Fit screen* page. An old `alignBottoms` in the file is dropped when saving from Edit layout.

## 5. Each widget

Notation: **bold** is the default size. Sizes are in cells × rows; in an 8 or 10 cell column, read "6" as "the whole column". Lists use `data-fit`, so line counts are the numbers at 1282 px, growing and shrinking with the window.

Reference line heights: kv 26 px, one-line story 30, two-line story 46, story with a small image 64, stock ticker 48.

### 5.1 Overview

*min → max* is the bounding box of the first variant's `shapes` (the manifest does not give `size.min` / `size.max`, `plugins.rs size_limits`), so it may not be a real shape (Weather 24×16 bounds 24×4 and 6×16). *Tier* is the tier of the smallest and largest shapes in `shapes`.

| Widget | Tier | Default | Adaptive | min → max (computed) |
|---|---|---|---|---|
| Clock | mini → large | 6×4 | yes (time zones) | 3×2 → 12×8 |
| Timer | mini → medium | 6×4 | yes (ring scales with the frame) | 3×2 → 12×8 |
| Claude / ChatGPT usage | mini → medium | 6×4 | yes (Today) | 3×2 → 12×8 |
| Weather | mini → large | 6×8 | yes | 3×2 → 24×16 |
| Calendar | mini → large | 6×8 (month) | yes (upcoming) | 3×2 → 12×16 |
| System | mini → large | 6×8 | yes (drives) | 3×2 → 12×8 |
| Typing (Keys) | mini → large | 6×4 | yes | 3×2 → 12×8 |
| Monitor | mini → large | 6×4 | yes | 3×2 → 12×16 |
| Markets | mini → huge | 6×8 | yes | 3×2 → 24×16 |
| To-do | mini → large | 6×8 | yes | 3×2 → 12×16 |
| Bookmarks | tiny → large | 6×8 | yes | 3×2 → 24×8 |
| Releases | mini → large | 6×8 | yes | 3×2 → 12×16 |
| Hacker News | tiny → huge | 6×8 | yes | 6×2 → 12×16 |
| RSS | tiny → gigantic | 12×8 | yes | 6×2 → 12×16; grid, slides 6×2 → 24×16 |
| Vocabulary | mini → large | 6×4 | yes (grid) | 3×2 → 12×8; grid 6×4 → 24×16 |

General rules:

- **"Gauge" widgets** (Clock, Timer, usage, System, Typing): one main number. They have a mini shape (3×2) and a square (3×4); best at small, at most large; larger is only magnification, with nothing new to show.
- **"Table" widgets** (Weather, Calendar, Markets): they have an extra time dimension or many tickers, so they grow to large / huge by adding columns (7-day forecast, events, chart cards).
- **"List" widgets** (Todo, Releases, HN, RSS, Monitor, Bookmarks): `adaptive`, with no "right" size, only a different number of lines. They do not go down to tiny (one line is not enough for an item and the toolbar), unless there is a summary number to show (Monitor: "3/3 up").
- **Only RSS goes to gigantic:** a news page is the only thing that can fill the whole screen and still make sense.

### 5.2 Clock

Variants `digital`, `analog`, `compact`. `compact` is exactly the tiny / small · strip size of digital; this variant can be dropped once the tiers exist.

| Size | Content |
|---|---|
| 3×2 mini | only "10:42" at 26 px |
| 3×4 tiny · square | an 84 px analog face, or digital time + weekday and date on two lines |
| 6×2 tiny | no header: time at 28 px, on the same line as "Fri 30/10 · W44" |
| **6×4** small | time at 48 px, date + week, a day progress bar. Analog: a 100 px face on the left, digital time and date on the right |
| 12×2 small · strip | time, date, then time zones on the same line ("Tokyo 12:42 · London 04:42") until there is no room |
| 6×8 medium · upright | time at 56 px, date, day bar, up to 5 time zones (`data-fit`). Analog: a 150 px face in the middle, 2–3 zones below |
| 12×4 medium · wide | time at 56 px on the left; time zones as columns on the right (up to 3) |
| 12×8 large | a 200 px analog face on the left with digital time; on the right up to 8 time zones, each with its offset and a day/night dot |

### 5.3 Timer

Three variants (`pomodoro`, `timer`, `stopwatch`) share one frame; only the "extra" part differs: pomodoro round dots, minute chips, the lap list.

| Size | Content |
|---|---|
| 3×2 mini | the number at 26 px + a small ▶ / ❚❚ button |
| 3×4 tiny · square | an 84 px ring with the number in the middle; click the ring to Start / Pause |
| 6×2 tiny | no header: number at 28 px, a phase colour dot (Focus/Break), ▶ / ❚❚ button |
| **6×4** small | a 100 px ring on the left; on the right: phase, meta ("round 2/4 · 3/8 today"), Start + Reset as icon buttons. Timer: the first 3 chips replace the meta. Stopwatch: Lap button, latest lap |
| 12×2 small · strip | a horizontal progress bar instead of the ring, number and buttons on the same line |
| 6×8 medium · upright | a 160 px ring at the top centre; below: phase + meta, pomodoro dots, 6 chips 3×2, buttons. Stopwatch: lap list (`data-fit`) |
| 12×4 medium · wide | a 116 px ring; middle column phase, meta, buttons; right column 3×2 chips or laps |

Larger than medium is not supported.

### 5.4 Claude / ChatGPT usage

The two widgets have **the same structure** at every size (grid.md rule 4), so placed side by side they line up row by row.

| Size | Content |
|---|---|
| 3×2 mini | "5h 42%" + one bar |
| 3×4 tiny · square | two small 5h and 7d rings side by side |
| 6×2 tiny | no header: short name, two mini 5h / 7d bars, % of the higher bar |
| **6×4** small | plan; 5h bar; 7d bar (% on the right, reset time in small text under the bar). Today hidden |
| 12×2 small · strip | 5h and 7d side by side on one line |
| 6×8 medium · upright | like small, plus Today (tokens, estimated cost, by model) and the alert marks on the bars |
| 12×4 medium · wide | 5h and 7d on the left, Today on the right |

### 5.5 Weather

Variants `full`, `week`, `compact` should merge into one layout by size: `compact` = tiny / small · strip, `week` = the wide shapes.

| Size | Content |
|---|---|
| 3×2 mini | icon + temperature |
| 3×4 tiny · square | icon, temperature at 36 px, high / low |
| 6×2 tiny | icon, temperature, place |
| 6×4 small | 48 icon + 40 px temperature + place, condition, high/low; a row of the next 4 hours |
| 6×6 half tier | as 6×4, plus 3 figure tiles (rain, humidity, wind) and all 7 hour columns |
| 12×2 small · strip | one line: icon, temperature, place, high/low, rain % |
| **6×8** medium · upright | as in the current screenshot: now, 6 figure tiles 2×3, the next 6 hours, Open-Meteo credit |
| 12×4 medium · wide | now on the left, 7 days on the right |
| 12×6 half tier | now and the 6 figure tiles on top; the next hours and 7 days below |
| 24×2 medium · banner | now + the next 12 hours on one line |
| 12×8 large | now + figures on the left; on the right a 12-hour and 7-day temperature / rain chart |
| 24×4 large · strip | now, 12 hours, 7 days laid out horizontally as three blocks |

The Open-Meteo credit must remain at every size (CC BY): at tiny / strip it is a `title` on the temperature and a line in Settings.

### 5.6 Calendar

Variants `month`, `week`, `day` stay (they differ in intent, not only in size), but each variant has shapes by tier. The "upcoming" list is the `adaptive` part (`data-fit`), showing as much as fits.

| Size | Content |
|---|---|
| 3×2 mini | a large "30" + "Fri · lunar 21/9" |
| 3×4 tiny · square | a tear-off page: large solar date, weekday, lunar date |
| 6×2 tiny (every variant) | "Fri 30/10 · lunar 21/9 · 99 days to Tết" |
| 6×4 small · day | large solar date + weekday on the left; lunar date, can chi month, nearest event on the right |
| 12×2 small · week | 7 day cells in a row, today in bold, dots for days with events |
| **6×8** medium · month | navigation, 6 weeks, a small lunar date under each day (if on); "upcoming" if there is room |
| 6×8 medium · day | the "Lịch âm" page in the screenshot: solar date, lunar date, can chi of day/month, solar term, auspicious hours, 1 event |
| 12×4 medium · week | 7 day columns with lunar dates and event names; upcoming in the right column |
| 12×8 large · month | month on the left; on the right a condensed day page + the upcoming list |
| 6×16 large · column | month at the top, below it the day page and upcoming (up to 8). Replaces the 6×10 Calendar in the right column of the screenshot |

### 5.7 System

| Size | Content |
|---|---|
| 3×2 mini | one metric (`cpu` / `ram` / a drive, chosen in Settings, like the label channel): "CPU 13%" + bar |
| 3×4 tiny · square | a gauge ring for that metric |
| 6×2 tiny | mini CPU and RAM bars, two numbers |
| 6×4 small | CPU, Memory, system drive; the faint graph and the uptime line hidden |
| 12×2 small · strip | CPU · RAM · drive C across one line |
| **6×8** medium · upright | CPU and Memory with faint graphs, every drive (`data-fit`), uptime at the bottom (`data-bottom`) |
| 12×4 medium · wide | three horizontal blocks: CPU, Memory, Disks |
| 12×8 large (graph) | 5-minute CPU and Memory graphs on the left; drives, uptime, cores/threads/clock on the right |

Make System `adaptive` (the drive list `data-fit`): a computer with 4 drives as in the screenshot would need 9 rows, so at 6×8 the last drive gives way instead of forcing the widget off-tier.

### 5.8 Typing (Keys)

| Size | Content |
|---|---|
| 3×2 mini | "12,340 keys" |
| 3×4 tiny · square | a large "12.3k", 7 small day columns |
| 6×2 tiny | "12,340 keys · 52 wpm" |
| **6×4** small | today's total + compared with yesterday; a 24-hour chart 40 px tall |
| 12×2 small · strip | total, comparison, goal progress on one line |
| 6×8 medium · upright | like small, a taller chart, plus the goal and kv (wpm, keys/word, busiest hour) |
| 12×4 medium · wide | hourly chart on the left, kv on the right. Variant `week`: 7 day columns |
| 12×8 large | today by hour at the top, 7 days below, kv on the right |

### 5.9 Monitor

| Size | Content |
|---|---|
| 3×2 mini | "● 3/3 up", coloured by the worst service |
| 3×4 tiny · square | a grid of dots, one per service, + the up count |
| 6×2 tiny | "3/3 up · 120 ms", a status dot per service |
| **6×4** small | 2 services (name, latency, history bars), a summary at the bottom |
| 12×2 small · strip | each service a "pill" (dot + name + ms) strung along one line |
| 6×8 medium · upright | about 6 services + summary |
| 12×4 medium · wide | services split into two columns |
| 12×8 large | like medium, history bars twice as long, plus a latency chart of the slowest service |
| 6×16 large · column | about 14 services |

### 5.10 Markets

Variants `list` and `cards`.

| Size | Content |
|---|---|
| 3×2 mini | first ticker: name + % (coloured) |
| 3×4 tiny · square | first ticker: name, price, %, sparkline |
| 6×2 tiny | first ticker: name, price, % (coloured) |
| 6×4 small | 2 tickers; the "as of" footer hidden |
| 12×2 small · strip | ticker tape: tickers one after another, each name + price + % |
| **6×8** medium · upright | about 5 tickers (name/symbol, sparkline, price + %), footer at the bottom |
| 12×4 medium · wide | list: 2 columns of tickers. Cards: 3 cards in a row |
| 24×2 medium · banner | ticker tape across the whole page |
| 12×8 large | list: long sparklines, plus a day high/low column. Cards: 3 × 2 cards |
| 6×16 large · column | about 12 tickers |
| 12×16 huge · upright / 24×8 huge · wide | cards: 3 × 4 or 6 × 2 cards, charts with axes |

### 5.11 To-do

| Size | Content |
|---|---|
| 6×4 small | input box + 2 tasks |
| **6×8** medium · upright | input box, about 7 tasks, progress bar and "Clear finished" at the bottom |
| 12×4 medium · wide | input box at the top, tasks in two columns |
| 12×8 large | two columns: remaining / done |
| 6×16 large · column | about 17 tasks |

### 5.12 Bookmarks

| Size | Content |
|---|---|
| 3×4 tiny · square (grid) | the first 2 × 2 icons |
| 6×2 tiny (grid) | one row of icons, no header, first group |
| 6×4 small | list: one group. Grid: 2 rows of icons |
| 12×2 small · strip | one row of icons from every group, separated by thin rules |
| **6×8** medium · upright | list: groups stacked. Grid: icons with labels, by group |
| 12×4 medium · wide | groups as columns side by side |
| 24×2 medium · banner | a "start page" bar across the whole page |
| 12×8 large | groups in 3–4 columns |
| 24×4 large · strip | a grid of large icons, every group in one strip |

### 5.13 Releases

| Size | Content |
|---|---|
| 6×4 small | 2 releases (repo, tag, date) |
| **6×8** medium · upright | about 6 releases, a "new" mark |
| 12×4 medium · wide | two columns |
| 12×8 large | each release gets the first line of its release notes |
| 6×16 large · column | about 13 releases |

### 5.14 Hacker News

Variants `list` (title + meta) and `compact` (title only).

| Size | Content |
|---|---|
| 6×4 small | tabs + 2 stories (list) or 3 stories (compact) |
| **6×8** medium · upright | tabs + about 6 stories (list) / 9 (compact) |
| 12×4 medium · wide | tabs + 3 stories, meta on the same line to the right of the title |
| 12×8 large | tabs + about 8 stories, meta on the same line |
| 6×16 large · column | about 13 stories |
| 12×16 huge · upright | about 18 stories, meta on the same line |

### 5.15 RSS

Variants `list`, `grid`, `headlines`, `slides`. The toolbar sits in the title row (`setHeader({ inline: true })`), so it costs no row at any size.

| Size | Content |
|---|---|
| 6×4 small | headlines: 3 titles. list: 2 stories, no images |
| 12×2 small · strip | ticker: one headline, rotating like slides |
| 6×8 medium · upright | list: about 4 stories with small images. headlines: about 9 |
| 12×4 medium · wide | slides: image on the left 40%, source + title on the right. headlines: 2 columns, 6 stories |
| **12×8** large | grid: lead story on the left half, 3 headlines on the right half (or 2 × 2 cards). list: about 4 stories with large images. slides: full-bleed image |
| 6×16 large · column | list: about 9 stories; headlines: about 20 |
| 24×4 large · strip | grid: 4 cards in a row |
| 12×16 huge · upright | grid: lead story + 2 × 2 cards + headlines |
| 24×8 huge · wide | grid: lead story + 4 cards on both sides |
| 24×16 gigantic (page of its own) | a newspaper page: large lead story, 7 cards, a column of headlines on the right (the *Tin tức* page) |

### 5.16 Vocabulary

One language pack (`packs/<lang>`, built with `tools/vocab/build.mjs`) per language; the same page draws every language, following the pack's script: Latin (IPA on its own line), Han (pinyin over each character, coloured by tone), Japanese (furigana over kanji). The widget has its own two glance parts (`#line`, `#tile`), so the SDK does not draw the default glance.

| Size | Content |
|---|---|
| 3×2 mini | emoji + word |
| 3×4 tiny · square | emoji (Latin script) or the word with ruby, meaning on two lines |
| 6×2 tiny | word · pronunciation · meaning · 🔊 on one line |
| **6×4** small | emoji on the left; word, part of speech, 🔊, pronunciation, Sino-Vietnamese, meaning; footer: level · position, number of words learned |
| 12×2 small · strip | like 6×2, plus part of speech, an example sentence, level · position |
| 6×8 medium · upright | centre column: large emoji, word, pronunciation, Sino-Vietnamese, meaning, example sentence with translation |
| 12×4 medium · wide | card on the left, example sentence on the right |
| 12×8 large | card on the left; examples and "Next" (Word of the day: "Previous days") on the right |

Variant `grid`: the level's words as 96 px tiles, learned words faded, paged with a `page` pager by the number of tiles that fit the frame. Panels `all` (search without diacritics or tone marks: "xuesheng", "taberu", "tao") and `detail` (each character with its Sino-Vietnamese reading).

## 6. The Home page by tier

The current screenshot (columns 6 · 12 · 6), rewritten by tier in one 16-row band:

```
 6                12                             6
┌──────────┐┌──────────────────────────┐┌──────────┐
│ Clock    ││                          ││ Markets  │  4
│ 6×4      ││  Tech news (RSS grid)    ││ 6×4      │
├──────────┤│  12×8 large              │├──────────┤
│ Timer    ││                          ││ Claude   │  4
│ 6×4      ││                          ││ 6×4      │
├──────────┤├────────────┬─────────────┤├──────────┤
│          ││            │             ││          │
│ Lịch âm  ││ System     │ Weather     ││ Calendar │  8
│ 6×8      ││ 6×8        │ 6×8         ││ 6×8      │
│          ││            │             ││          │
└──────────┘└────────────┴─────────────┘└──────────┘
 4+4+8 = 16   8 + 8 = 16                  4+4+8 = 16
```

No widget is stretched, no column needs *Even bottoms*. Swap any two widgets of the same tier, or replace Clock + Timer with one 6×8 Weather, and the columns still end at row 16.

Compared with the screenshot: Timer drops the minute chips at small (3 left); System at 6×8 hides the fourth drive instead of being 9 rows tall; Calendar drops the upcoming list (move to 6×16 to keep it); Markets keeps 2 tickers at small.

### 6.1 Sample layouts

All six are in the mockup [sizes.html](ui/sizes.html) (`#home`, `#mini`, `#thirds`, `#banner`, `#desk`, `#news`), each filling all 384 cells of the band, with no cell empty or overlapping.

| Layout | Columns | Widgets (width × height) | Total per column |
|---|---|---|---|
| Home | 6 · 12 · 6 | as in the diagram above | 16 · 16 · 16 |
| With minis | 6 · 12 · 6 | left: Clock, Weather, CPU, Claude 3×2 (2 × 2), Timer 6×4, To-do 6×8. Middle: Weather 12×4, Markets cards 12×4, News 12×8. Right: Calendar 6×8, Services 6×4, Typing 3×4 + Lịch 3×4 | 2+2+4+8 · 4+4+8 · 8+4+4 |
| Even thirds | 8 · 8 · 8 | left: Clock 8×4, Weather 8×8, four minis 4×2 (CPU, Claude, Services, Typing). Middle: News list 8×16. Right: Calendar 8×8, To-do 8×8 | 4+8+2+2 · 16 · 8+8 |
| Top banner | 24, then 6 · 12 · 6 | Markets ticker 24×2; left Clock 6×2, Timer 6×4, To-do 6×8; middle Bookmarks 12×2, Weather 12×4, Tech news 12×8; right CPU + Claude 3×2, ChatGPT 6×4, Calendar 6×8 | 2 + (2+4+8) in every column |
| Desk | 12 · 12 | left: Markets cards 12×8, Releases 6×8 + To-do 6×8. Right: Hacker News 12×16 | 8+8 · 16 |
| Tin tức | 24 | RSS grid 24×16 (gigantic, page of its own) | 16 |

What the samples show:

- **Minis fill odd spots:** four 3×2 minis are exactly one 6×4 small, so a corner of many small numbers does not throw the columns off.
- **8-cell columns** use 4×2 half columns instead of 3×2; the content is identical since it is the same `mini` width class.
- **A 24×2 banner** takes 2 rows from every column at once; the remaining 14 = 2 + 4 + 8 are still existing tiers.
- **Upright huge 12×16** is the largest size on a page with several widgets; gigantic appears only on the *Tin tức* page.

## 7. When adding a new widget

1. **Classify:** gauge (one number), table (several dimensions), or list. The class decides the largest tier (5.1).
2. **Write the core content** (what must remain at the smallest size) and **the extra content** in order of priority. Each tier up takes the next part in that order, rather than enlarging what is already there.
3. **Choose shapes** from table 3.1. At least: one narrow shape (6×4 or 6×8) so it fits a ¼ column. Mini / square shapes (3×2, 3×4) when the widget has a number that can stand alone. Wide shapes (12×2, 12×4) only when the content can be laid out in rows, not merely spread wider. Gigantic only when the widget can carry a whole page (3.4).
4. **Write CSS by `data-w` × `data-h`**, not by `data-size`, so off-tier sizes still fall into the nearest layout. At height 2 and width 3, design without a header (a 48 px body at height 2).
5. **Lists are `adaptive`**, marked `data-fit`; footers are marked `data-bottom`. A widget that is not `adaptive` must measure that its content fits the body of each shape (the table in section 2) at 1282 px, because the host will not let it be shorter than its content and it will go off-tier.
6. **Default:** the smallest tier at which the widget looks "complete", usually small (gauges) or medium · upright (tables, lists). Never default to a half tier (6, 12 rows).
7. **Try** each declared shape in the mockup (`docs/ui/sizes.html`: add a draw function to `S` and put the widget into a layout) at 1282 and 1920 px: no overflow, no gap larger than one line of content.
