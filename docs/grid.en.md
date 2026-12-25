# A cell grid for the dashboard

> **Update:** pages no longer have columns. Each page is a free 24-cell grid (36 or 48 when the page asks, §7); a widget has `x`, `y`, `cols`, `rows` and Auto/Fixed; ✦ Smart layout arranges by content. See [ui/free-grid-layout.en.md](ui/free-grid-layout.en.md) and docs/settings.md §3.6. The part below (number of columns, row height, window size, the no-scroll rule) still holds; the parts about page columns, `span`, masonry and *Even bottoms* are history.

Mockup: [docs/ui/grid.html](ui/grid.html), opened with the `ui-mockup` launch (http://localhost:5180/grid.html), with switches for 8/12/16/24 columns, 72/29 px rows, and two layouts to compare; press *Hiện lưới* (Show grid) to see the cells. The arithmetic in 2.1–2.2: `node docs/ui/grid-calc.mjs`.

## 1. Why the current page is uneven

Measured on the Home page, window 1282 × 820 px (screenshot at 125 %):

| Problem | Measurement |
|---|---|
| Three columns of 300 + 650 + 350 px, plus gaps and margins, 1356 px wide | 74 px wider than the window: the right column is cut off (Markets prices, the *Today* line of Claude usage) |
| Height decided by content | Clock 245, Focus 185, Timer 214, Claude 162, ChatGPT 132, Markets 293: no common multiple, so bottom edges never line up |
| *Even bottoms* stretches the last card of each column | the bottoms are equal, but the stretched part is empty background |
| Lists with a fixed number of rows (`limit`) | RSS with 12 items as a grid is twice the screen's height; a widget's height has nothing to do with the space it takes |
| Two widgets of the same kind with different structure | Claude has a *Today* line, ChatGPT does not, so side by side they are misaligned |

The root of all five: width is in fixed px, height follows content, and content does not know how much room it gets. Stretching after the layout (shelf fill, *Even bottoms*) only hides the symptom.

## 2. The grid

**Proposal: 24 flexible columns, 29 px rows, 14 px gaps and margins.** A widget takes `w × h` cells; defaults and templates use multiples of 2 (that is, a 12 × 72 px grid), and odd steps are there when needed.

### 2.1 Comparing column counts

At a 1282 px window (Home page), gap 14:

| | 8 | 12 | 16 | 24 |
|---|---|---|---|---|
| Cell / drag step | 145 / 159 px | 92 / 106 | 65 / 79 | 39 / 53 |
| Usable widths (240 px to half the page) | 303, 462, 620 | 303, 409, 514, 620 | 303, 382, 462, 541, 620 | 250, 303, 356, 409, 462, 514, 567, 620 |
| S 300 / M 400 / L 520 (current columns) | +3 / +62 / −59 | +3 / +9 / −6 | +3 / −18 / +21 | +3 / +9 / −6 |
| Even divisions of the page | ½ ¼ | ½ ⅓ ¼ ⅙ | ½ ¼ ⅛ | ½ ⅓ ¼ ⅙ ⅛ |
| Layout ¼ ½ ¼ | exact | exact | exact | exact |
| Layout 3 · 5 · 4 twelfths, System + Services each half of the middle column | 8/12 widgets off | 2 off (half of 5 columns) | 8/12 off | exact |

Reading the table:

- **8 is coarse**, just as it feels: nothing between 303 and 462, M 400 and L 520 are 60 px off, and it cannot be divided in three.
- **16 is out:** there is no ⅓, so neither three even columns nor 3 · 5 · 4 can be placed; more columns without any useful extra fraction.
- **12** fits S/M/L within ±9 px and has ½ ⅓ ¼ ⅙. Its only gap is halving an odd area (half of 5 columns), and the drag step is 106 px.
- **24** contains all of 12 (every 12-column layout is a 24-column layout with the numbers doubled), adds the half steps (356, 462, 567) and can halve any area. Drag step 53 px.

A fine grid costs no space: a gap appears only between two widgets, not between two cells of the same widget. A 6/24 widget is exactly as wide as 3/12 (303 px at 1282) at every window size. The only cost of 24 is that 1–4 cells are too narrow to use (39–198 px), so the minimum width is 5 cells (250 px at 1282; 216 px at 1100, still above the SDK's 120 px), and the editor does not allow dragging narrower.

### 2.2 Comparing row heights

Gap 14 stays; step = row + 14. Deviation from the measured content heights (Clock 245, Focus 185, Timer 214, Claude 162, ChatGPT 132, Markets 293, System 150, Services 120):

| Row | Step | Mean deviation | Note |
|---|---|---|---|
| 72 | 86 | 21 px | Focus −27, Timer +30, Markets +37, Services +38 |
| 36 | 50 | 12 px | does not fit 72: two rows of 36 are 86, not 72 |
| 29 | 43 | 9 px | **two rows of 29 + gap = exactly one row of 72**, so the 86 px rhythm holds with even numbers |
| 22 | 36 | 11 px | finer without fitting better |

A 29 row is half a 72 row, the same relation as 24 columns to 12: the coarse grid still sits inside it.

| h | 4 | 5 | 6 | 8 | 10 | 12 | 16 |
|---|---|---|---|---|---|---|---|
| px | 158 | 201 | 244 | 330 | 416 | 502 | 674 |

### 2.3 Window size

- Flexible cells: `cell = (W − 28 − 23 × 14) / 24`. 1282 → 39 px, 1600 → 52, 1920 → 65. A 6-cell widget: 303, 382, 463 px.
- **Rows keep their ratio to cells** (`grid.js fitRow`). Before, rows were always 29 px. As the window widened, cells got flatter: at 2560 px, a 3×2 widget was 304 px wide, the same as a 6×2 widget at 1282. Now the row step is the cell step × 43/53, the ratio at 1282 px, so 3×2, 3×4, 6×4 keep their shape. Two limits:
  - 16 rows are never taller than the dashboard area.
  - A row is never lower than 29 px.
  - A window only slightly taller than that ratio (at most 20%, `STRETCH`): rows stretch so 16 rows reach the bottom, instead of leaving an empty strip under the grid. For example a 1280 × 791 window: 31.75 px rows instead of 29 px (7% taller). Before, the limit was 15%, so the default 1282 × 822 window (dashboard about 777 px, 16% taller) kept 29 px rows and left an empty strip about a row and a half high. In a much taller window rows still follow the ratio, so shapes are not stretched.

  In single-column mode (tray, narrow window), rows stay 29 px. An old `height` (px) is still converted to rows at 29 px, so a widget's row count does not change with the window size.

  | Window (logical px, taskbar excluded) | Cell | Row | Row step / cell step | 6×4 | Rows that fit the screen |
  |---|---|---|---|---|---|
  | 1280 × 820, default | 39 | 29 | 0.82 | 303 × 158 | 17 |
  | FHD 100 %, maximised (1920 × 1032) | 65 | 46 | 0.76 | 463 × 226 | 16 |
  | FHD 125 %, maximised (1536 × 824) | 49 | 33 | 0.74 | 367 × 174 | 16 |
  | FHD 150 %, maximised (1280 × 688) | 39 | 29 | 0.82 | 303 × 158 | **14** |
  | QHD 100 % or 4K 150 %, maximised (2560 × 1392) | 92 | 69 | 0.78 | 623 × 318 | 16 |
  | Ultrawide 3440 × 1392, maximised | 129 | 69 | **0.58** | 843 × 318 | 16 |

  On every 16:9 screen, at every scaling, the ratio stays within 0.74–0.82, and when maximised 16 rows fit the screen exactly. Two cases remain off: a low screen (FHD 150 %: only 14 rows, because rows do not go below 29 px) and ultrawide (rows hit the screen's ceiling, so cells stay flat). Widget content does not scale up with the cell, so a larger cell gives the widget more breathing room.
- An 820 px screen holds exactly 16 rows (674 px). The proposed Home page (5) ends every column at row 16.
- A window so narrow that a page column falls below 220 px: every widget stacks into one column, in column order. (The first version halved the cell count to 12 columns, but cells became twice as wide, so columns stayed as narrow as before; tried at 700 px, Calendar was cut by 78 px, so it was dropped.)

### 2.4 Checking again

Tables 2.1 and 2.2 are the output of `node docs/ui/grid-calc.mjs` (width `k·cell + (k−1)·14`, height `h·row + (h−1)·14`). The mockup counts misaligned widgets and measures content overflow at every combination of 8/12/16/24 × 72/29: no widget overflows; only the number of misaligned widgets differs, as in the tables.

## 3. Rules for widget content

Each widget gets its cell size from the host (`html[data-size="6x6"]`, variables `--cols`, `--rows`, `host.onSize`) and has its own layout for each size it supports. A widget that does not set `rows` still fits its content, rounded up to the number of rows that holds it.

1. **The body always fills the cell.** The header is a fixed 30 px; the body is `flex:1`. Blocks in the body use `justify-content:space-between` or a flexible area (image, chart, countdown ring), never bunched at the top with empty space below.
2. **Lists work out their own row count.** RSS, Markets, Monitor, Todo, Releases, Hacker News, Bookmarks: rows per page = `floor(body height / row height)`. `limit` becomes an upper bound, not the number of rows shown. Less than one row left over is spread evenly into the spacing between rows.
3. **The main element scales with the cell.** Time, countdown ring, temperature, lunar date use `clamp()` on `--rows`: 6×4 small, 6×6 medium, 12×6 large. A wider cell adds columns of information (time zones to the right, 7-day forecast), not stretching what is there.
4. **Same kind, same structure.** Claude and ChatGPT usage have the same lines (plan, 5h, 7d, Today), so two widgets side by side line up row by row.
5. **Type has only four sizes:** display (time, temperature: 24–64 px, weight 300), title 15/600, body 13.5, secondary 12 (`--faint`). Inner margins 14 px on the sides, 12 px at the bottom.

## 4. Sizes for each widget

Unit: cells of the 24 × 29 px grid. At 1282 px: width 5 = 250, 6 = 303, 8 = 409, 12 = 620; height 2 = 72, 3 = 115, 4 = 158, 6 = 244, 8 = 330, 12 = 502.

### 4.1 Never scroll

A widget has no scrollbar at any size (`glyx-sdk.css`: `html{overflow:hidden}`). So that content is not cut off, each plugin declares in its manifest:

```json
"size": { "defaultHeight": 360, "min": "5x4", "max": "24x40", "adaptive": true },
"variants": { "grid": { "label": "Grid", "size": { "min": "8x8", "max": "24x40" } } }
```

- `min` / `max`: `"<cells>x<rows>"`, the smallest and largest size at which the plugin can still lay out its content meaningfully. A variant can set its own (`variants.<name>.size`). Undeclared means 5×2 to 24×60. Rust checks the format and `min ≤ max` when it finds the plugin (`plugins.rs check_extras`).
- `adaptive`: the plugin shrinks its own content when it is lower than its content (fewer rows, paging). Without this flag, the host **never** lets the widget be lower than its content, even if the user drags or writes a smaller `rows`: nothing is cut off.
- `default`: the size when first added, and for an `adaptive` widget without `rows`, the maximum height: the rest goes to further pages. So a long feed does not make the whole page long (RSS 12×10, Hacker News 8×10, Markets 6×10, Releases / Todo / Bookmarks / Monitor 6×8).

The plugin's page is exactly as tall as the frame (`body{min-height:100vh}`), with blocks stacked from the top. The surplus from rounding up to rows (at most 42 px) sits at the bottom, unless the plugin marks a footer-like line with `data-bottom` (a total, "checked …"): that line goes down to the card's bottom, the surplus sits above it, and the footers of widgets side by side line up. Spreading every block evenly (`space-between`) was tried but made odd gaps between blocks (Clock), so it was dropped. The height reported to the host is the sum of the blocks (not counting the automatic margin of `data-bottom`; counting it would make the widget grow forever), and the SDK watches each block, not `body`, so it reports also when the content gets shorter.

> History: *Even bottoms* was dropped along with page columns, and `masonry.js` is gone (widget-sizes.md §4.7). A page is now a free grid: cards do not overlap, a card in the way moves down, gaps are filled with ✦ Smart layout. The paragraph below describes the old version.

*Even bottoms* (`masonry.js growToLine`, then `alignBottoms`): in a column that ends early, the missing rows go to one widget in the column that **still has content not fully shown** (a list with rows dropped, news being paged) and whose height the user has not fixed, at any position in the column; the widgets below move down. That widget is told it is `fixed` and fills the extra space with content (RSS shows more rows of news). In a column without such a widget, the last card is stretched, with the extra space above its `data-bottom` footer. Tried on the Home page: Tech news went from 10 to 17 rows (two more rows of news), the right column stretched Calendar by 1 row, all four columns ended at row 27; the layout editor gave the same result. The first attempt stretched only the last card, and the middle column (System + Weather) got about 300 px of empty background; the second gave the space to any `adaptive` widget, and Claude usage (with nothing more to show) got the extra rows, so now only a widget with more content is chosen.

The host applies the limits wherever the size changes: dragging the bottom edge on the dashboard, dragging in Edit layout (width too, no narrower than `min`), the *Height* field in Settings (the input's min/max are the widget's limits). The rows a widget gets (`grid.js effectiveRows`): the `rows` set, or the rows that fit its content, clamped to `[min, max]`; for a plugin that is not `adaptive`, no fewer than the rows that fit its content.

An `adaptive` widget lower than its content is told it is `fixed` (SDK `host.size.fixed`, `html[data-fixed]`) and fits itself into the frame:

- **Lists:** put `data-fit` on the container (`<ul data-fit>`). When `fixed`, the SDK hides the last items one by one (`data-cut`) until the whole page fits the frame, including any footer after the list; each list keeps at least one item, and the list at the end of the page gives way first. It runs again when the frame changes size and when the plugin redraws the list; `host.fit()` to call it by hand.
- **RSS:** pages by the number of items that fit the frame, not by `limit`; every item can be reached with the pager at the top, and the bottom bar is hidden. List and Headlines add items until full (`fitPages`). Grid first works out how many rows of cards fit the frame (cards at least 150 px), then the rows share the height evenly and images scale (`object-fit: cover`) to fill: the "add until full" way left half the frame empty when the next item had an image (a card with an image is 280 px tall).
- While a widget is shrunk, the host accepts a content height only when it **grows**; otherwise the widget would expand, overflow, then shrink, in a loop.

### 4.2 Limits for each widget

> Sections 4.2 and 4.3 will be replaced by the size steps in [widget-sizes.en.md](widget-sizes.en.md) (tiny → gigantic, heights 2/4/8/16 so columns fit the 24 × 16 band by themselves).

Chosen from the measured content height (section 1), and the core must remain at the smallest size. The maximum width is usually the whole grid, because content can stretch horizontally; the maximum height is as far as content can still fill, beyond which there is only empty space.

| Widget | Min | Max | Adaptive | At the smallest size | Note |
|---|---|---|---|---|---|
| Clock (digital) | 5×4 | 12×10 | yes (time zones) | time, date, week; time zones dropped from the bottom up | compact 5×2–12×4 (one line); analog 5×4–12×10 |
| Timer | 5×4 | 12×8 | no | countdown ring + buttons | stopwatch up to 12×14 (lap list) |
| Claude / ChatGPT usage | 5×3 | 12×8 | yes (Today line) | plan, 5h and 7d bars | |
| Markets | 5×3 | 24×24 | yes | 1 symbol (name, sparkline, price) | cards from 8×4 |
| RSS list | 5×4 | 24×40 | yes (paging) | 2 items + top bar | grid from 8×8, headlines from 5×3 |
| Hacker News | 5×4 | 24×40 | yes | tabs + 2 items | |
| Releases | 5×3 | 24×30 | yes | 1 release | |
| Todo | 5×3 | 12×30 | yes | input field + 1 task | |
| Bookmarks | 5×2 | 24×20 | yes (by group) | 1 group | |
| Monitor | 5×3 | 12×20 | yes | 1 service + summary | |
| System | 5×4 | 12×10 | no | CPU, RAM, disk | |
| Keys | 5×4 | 24×10 | no | keystrokes today | week from 8×4 |
| Calendar | 5×4 | 24×14 | no | | month 6×7–12×14 (6 weeks + month name), week 8×4–24×8, day 5×4–8×10 |
| Weather | 5×2 | 24×12 | no | | full 6×6–24×12, week 8×4–24×8, compact 5×2–12×4 |

The non-`adaptive` widgets above keep exactly their content (the host does not allow them lower); the per-size layouts in table 4.3 are the next step, done plugin by plugin.

### 4.3 Layout by size (proposal for each plugin)

| Widget | Size (w×h) | Content by size |
|---|---|---|
| Clock | 6×2, 6×4, **6×6**, 12×6 | 6×2: time + date on one line. 6×4: time, date, 1 time zone. 6×6: up to 3 zones. 12×6: 64 px time on the left, time zones as a column on the right |
| Timer (all 3 kinds) | 6×2, 6×4, **6×5** | 6×2: number + Start. 6×4: 100 px ring + name, lap, buttons (Reset becomes an icon). 6×5: 116 px ring, plus 3×2 presets (a "…" cell to enter minutes) |
| Claude / ChatGPT usage | 6×2, **6×4**, 8×4 | 6×2: name + 5h bar + two numbers. 6×4: plan, 5h, 7d, Today spread evenly. 8×4: adds the reset time to the right of each bar |
| Markets | 6×6, **6×8**, 8×8, 12×8 (cards) | Symbols = rows that fit the cell (6×8: 4 symbols). A row: name/symbol, sparkline, price + %; at 8 cells the sparkline is longer |
| RSS list | 6×8, **8×12**, 12×12 | Items per page worked out automatically (8×12 with images: about 7) |
| RSS grid | **12×12**, 18×12 | 12×12: main item + 2 small items; 18×12: main item + 4 small items |
| RSS headlines | 6×6, **6×8**, 6×12 | Each line 30 px; 6×8 about 9 items |
| System | **6×4**, 6×6 (graph), 12×4 | 6×4: CPU, Memory, Disk; 6×6: adds a 60-second graph; 12×4: three gauges side by side |
| Monitor | **6×4**, 6×8 | Services = rows that fit the cell, the last row is "2 / 2 up" |
| Calendar month | 6×7, **6×8**, 12×8 | 6×7: days only; 6×8: adds lunar dates; 12×8: adds an event list on the right |
| Calendar day (Lunar calendar) | 6×4, **6×8** | 6×4: solar date + lunar date; 6×8: adds the sexagenary day name and upcoming events with a countdown |
| Weather | 6×2, 6×6, **12×8** | 6×2: icon, temperature, place. 6×6: now + 5 hours + 4 days. 12×8: now + 8 hours + 7 days |
| Todo, Bookmarks, Releases, Hacker News | 6×6, **6×8**, 12×8 | Lists by rule 2 |
| Keys | **6×4**, 12×6 | 6×4: today + compared with yesterday; 12×6: chart by hour |

## 5. The Home page on the grid

Two layouts in the mockup, both with 16 rows for the first screen and 8 rows below:

| Column | ¼ ½ ¼ (6 · 12 · 6) | 3 · 5 · 4 twelfths (6 · 10 · 8) |
|---|---|---|
| A | Clock 6×6, Focus 6×5, Timer 6×5; Lunar calendar 6×8 | as on the left |
| B | Tech news 12×12, System 6×4 + Services 6×4; Weather 12×8 | Tech news 10×12, System 5×4 + Services 5×4; Weather 10×8 |
| C | Claude 6×4, ChatGPT 6×4, Markets 6×8; Calendar 6×8 | same widgets, 8 wide (409 px): Markets has room for full prices |

## 6. Done

- **Config** (`config.rs`, `state.rs`): a page column has `size` as a cell count 1–24, or `small` / `medium` / `large` (6 / 8 / 10), `full`; an old px number (160–1600) is read as the cells it takes at a 1282 px window. A widget has `rows` (2–60) in place of `height` and `cols` (5–24) in place of `width`; old px `height` / `width` can still be read (`grid.js pxToRows`, `pxToCells`), and every place that writes (dragging, Edit layout, Settings) writes `rows` / `cols` and drops the old field.
- **Layout** (`main.js relayout`): a 24-column CSS grid, 29 px rows. Each widget is placed at its `x`, `y` in `glyx.yml` (without them, in the first place that fits), `cols` wide, `rows` high or by content, moved down instead of overlapping (`ownPlaces`, `src/smart-layout.js` `placeAll`); a *Fit screen* page uses Smart layout's places. Every edge sits on a grid line. When a 6-cell widget is narrower than 220 px (`page-grid.js MIN_COLUMN_PX`), the whole page stacks in reading order. (The previous version: `masonry.js`'s `pack()` by page columns, *Even bottoms*, rows of narrow widgets; dropped.)
- **SDK:** `host.size` (`{ cols, rows, fixed }`), `host.onSize`, `html[data-size]`, `--cols`, `--rows`; `data-fit` and `host.fit()` (4.1).
- **Manifest:** `size.min`, `size.max`, `size.adaptive`, `size.default`, `variants.<name>.size` (4.1, 4.2).
- **Plugins:** RSS pages by the frame; the lists of Markets, Hacker News, Releases, Todo, Bookmarks, Monitor, Clock's time zones, and the Today line of Claude/ChatGPT usage use `data-fit`.

- **Inline header:** `host.setHeader({ inline: true })` puts the plugin's page under the title row, so the plugin's toolbar sits on the same row as the widget's name instead of taking a row of its own; the host reports where the title ends and where the header buttons begin (`--head-left`, `--head-right`, `html[data-inline]`). RSS uses it for List, Grid, Headlines.
- **RSS Slides:** a new variant, one item at a time with a large full-bleed image, source · time and title over the image, ‹ › buttons and a tick for each item; advances by itself after 8 seconds, pauses while the mouse is over it, keys ← →. Items with images first, items without images on the accent colour. 8×6 to 24×16; fills the frame when fixed, 16:9 when automatic.
- **WebView2:** a fully transparent iframe keeps old pixels when its content shrinks (seen as a trace of the old card under the new one); `glyx-sdk.css` gives `html` an almost transparent background.

### 6.1 Tried in the real app

Release app, WebView2 with the DevTools port open (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=…`), measuring the DOM of the dashboard and of each iframe, screenshots through DevTools, resizing the real window to 1294, 1500, 1000, 700, 520 px and back. At every size: no widget overflows or is cut off, no scrollbars; 700 and 520 px stack. Slides: ‹ ›, clicking a tick, and advancing after 8 seconds all work.

Remaining: per-size layouts (4.3) for each plugin. Widgets side by side on one row (System + Services) are the same height, so the shorter one has empty space between its list and footer.

## 7. Grids of 36 and 48 columns

On a large screen, 24 columns make the cards larger rather than add room: at QHD a 6×4 card is 623 px wide, twice the size it is drawn for. So each page has its own number of columns (`grid: 36` or `48` in `glyx.yml`; absent is 24): the *Grid* button in Edit layout, beside Dynamic / Fit screen. Mockup: [ui/grid-density.html](ui/grid-density.html).

The size of a 6×4 card and the rows that fit the screen, in a maximised window at 100 %:

| Screen | 24 columns | 36 columns | 48 columns |
|---|---|---|---|
| FHD (1920) | 463 × 229, 16 rows | **304 × 158**, 22 rows | 224 × 158, 22 rows, rather tight |
| QHD (2560) | 623 × 319, 16 rows | 410 × 208, 24 rows | **304 × 158**, 31 rows |
| 4K (3840) | 943 × 499, 16 rows | 624 × 328, 24 rows | 464 × 242, 32 rows |

- **The cards get smaller, their places stay.** Going to more columns, every widget keeps its `x`, `y`, `cols` and `rows`; room opens at the right and below. A widget is still at most 24 cells wide, so plugins need no change: their size in px is what it was (the SDK picks a layout by px).
- **Back to fewer columns:** when a widget no longer has room, the page is laid out again in reading order at the same sizes (`page-grid.js reflow`). One Undo step.
- **One grid for the profile.** With different grids, cards change size from tab to tab, so the *Grid* menu says so and can give every page of the profile the grid of the page being edited. It is not in Settings: changing the grid edits the layout, and going to fewer columns and back does not bring the old places back; in Edit layout each page can be looked at, and there are Undo and Cancel. Pages of another profile are left alone: they may be another computer's, with another screen. A *Fit screen* page that no longer fits is laid out again by the dashboard when it shows it. A new page takes the grid of the page shown.
- **Rows are still 29 px or more.** So 48 columns at QHD have 31 rows, not 32. Any lower and a 4-row card falls under the SDK's 156 px and changes to its one-line layout.
- **A narrow window.** When a 6-cell card of that grid is narrower than 220 px (48 columns: under 1886 px), the page is shown on 24 columns for the time being, with a line that says so. Cards cannot be moved then and nothing is written: the places in `glyx.yml` are still those of the 48 (`grid.js COLS` is the page's grid, `SHOWN` the columns drawn). A *Fit screen* page scrolls then, as a Dynamic one.
- **✦ Smart layout** uses all of the page's columns, and may leave some free at the right when there are few widgets. Resizing a widget on a Dynamic page of 36 or 48 columns only pushes the widgets in its way.
- **An older Glyx** (over sync, or opening the file again) does not know `grid`: it keeps the field, brings widgets past cell 24 inside while it runs, and writes new places only when the user drags or edits that page there.

Checks: `test/shell/page-grid.test.mjs`, and `node tools/smoke/grid.mjs` on the real app.
