# Free-grid page layout: Smart layout by content

Mockup: [free-grid.html](free-grid.html) (launch `ui-mockup`, http://localhost:5180/free-grid.html).

## 1. Order of priority

Smart layout weighs things in exactly the order below. Each level weighs 10 000 times the next, so a lower level, however large, never beats a higher one.

| Level | What | How it is handled |
|---|---|---|
| 1 | **Fixed widgets** keep the size the user chose | Placed like every widget, but only at that size. They deviate only when there is no other way, and then as little as possible |
| 2 | **Full content** | Content is never cut (a clock face, a month calendar). If something must be dropped, it is dropped from the least important widget: loss × importance `p`. Loss grows faster than linear (`loss × (1 + loss)`), so it is spread over several widgets instead of piled on one. Small losses do not count at this level |
| 3 | **No wasted space**, and **small losses** | Each widget takes the fewest cells that still show everything ("if it can shrink without losing information, shrink it"). The page has as few rows as possible: each page row counts as half a row of empty cells. A small loss weighs the same as empty cells: 20 × `p` × the share lost |
| 3' | When **one widget is resized**: the other widgets **stay put** | Moving a widget by one cell or one row costs one row of empty cells, so the change stays within its column |
| 4 | **Tidy** | Columns 6, 8, 12, 16, 18 or 24 cells wide; an even number of rows; two widgets side by side split evenly; each widget at the width it was designed for (manifest `size.default`) |
| 5 | **Keep the old place** | Between two layouts equal at every level above, pick the one closer to the current page |

The steps you described fit into those levels:
- **Fixed first:** level 1.
- **Shrink when no information is lost:** level 3 when level 2 is zero.
- **Shrinking that loses information is weighed later:** level 2 sits above level 3.
- **When cells run short, adjust to lose the least:** level 2 when the page has a fixed height (Fit screen).

## 2. Why widgets are not placed one at a time

We tried exactly that step by step: Fixed widgets packed first, then each widget in reading order, each at the smallest size that loses no information, at the highest, leftmost free spot; then the accepted loss raised step by step until everything fits, and the spare space given back.

- **Dynamic:** 31 rows, 90 empty cells, Tech news squeezed to 8 cells wide.
- **Fit screen:** Tech news, Markets and Services had to be cut to 1 item.

Placing cards one at a time, a card placed early does not know what a later card needs, so it leaves holes. So the levels are solved **all at once and exactly**: the page is cut into columns (their widths add up to 24); each column is a stack of rows, each row 1 widget or 2 widgets side by side; widgets keep reading order (down a column, then on to the next column). For each page height H, dynamic programming finds the cut with the lowest cost by level. Every column ends exactly at row H, so there are no holes and the bottom is even.

## 3. A widget's content

Each widget, at each width, gives:

- **full:** the number of rows to show everything.
- **Lists** (`data-fit`): the number of items and the rows per item. Wider means a title fits on one line. At least 1 item is always kept.
- **Droppable parts** (`data-part`, `data-keep`): footer, detail, series, media, chart. Parts with a low `keep` go first; each part frees some rows.
- **`p`:** how much showing everything matters (3: a clock face, a month calendar; 1: a news list).
- **minW / maxW:** the narrowest still usable, the widest the content can still fill.

The loss at a size w×h is computed exactly the way the SDK shrinks the page itself: list items are cut first, then parts are dropped by `keep`. Each item cut loses `1/item count`; each part dropped loses `0.15 × keep`. If it still does not fit, the content is cut, which counts as unacceptable.

A **small loss** is:
- a part that is rarely needed, such as a footer (`keep` ≤ 2);
- the last items of a list, up to 1/5 of the items (at least 1).

It is weighed against empty space (level 3) instead of against content (level 2), at a rate of 20 × `p` × the share lost, counted in empty cells:

| Small loss | Counts as |
|---|---|
| The 13th story of Tech news (`p` 1) | about 2 empty cells |
| The Today part of a usage widget (`p` 2) | 12 cells |
| The week bar of Clock (`p` 3) | 18 cells |

So a page 3 rows shorter (36 cells at the page-row price) is worth hiding those things for, and a page one row shorter is not.

### 3.1 Measuring in the app: `measure` (added)

The shell sends `{ event: "measure", data: { seq, widths: [px…] } }` to a widget's page; the SDK replies `{ type: "measured", seq, profile }`. For each width, the SDK:

1. Sets the page to that width and the matching size classes for a moment (`data-w`, `data-h`, `data-tier`). Tall enough that nothing is dropped for lack of height, and with the `min-height` of `body` taken off for the moment so the content's real height is measured, even when blocks sit side by side.
2. Measures:
   - `height`: the height of all the content.
   - `lists`: for each `data-fit` list, the number of items and the average height of one item.
   - `parts`: the droppable parts, with `keep` and the height of each, ordered from least needed.
3. Puts the page back as it was. The plugin is told nothing.

On the shell side, `measureWidget(id, cells)` in `src/main.js` turns those numbers into rows. It works out the widget's page width from the number of cells, minus the card's border and padding.

Tried on real widgets:
- **Claude usage:** a Today list of 5 items × 28 px. Narrow, it is 233 px tall; from 560 px up it lays out in two columns and is only 158 px.
- **System:** a list of 3 drives × 39 px, a `keep 2` footer 27 px tall; 272 px narrow, 210 px wide.
- After measuring, the page returns to exactly the size classes and style it had.

**Limits:** only what CSS does by size class can be measured. A plugin that rebuilds its layout by script in `onSize` is not called during a measurement. `p` is not in the manifest yet: it needs adding, for example as `size.priority`, defaulting by widget kind.

## 4. Results on the mockup

| Case | Result |
|---|---|
| Home, Dynamic | 24 rows, exactly the designed layout, 0% empty; 2/13 stories and the Today part of the two usage widgets hidden, all small losses. A second click changes nothing. Before the small-loss level: 27 rows, everything shown |
| Home, Fit screen 24×16 | The content needs more cells than the screen has. Nothing is cut; extra parts and list items are dropped from the least important widgets first, then spread out; Clock and Calendar keep everything |
| Resize Markets → 6×4 | Only ChatGPT usage and Calendar change, the page keeps 24 rows |
| Resize Clock → 6×8 | Only Timer and Focus change (the preset bar is dropped), the page keeps 24 rows |
| Resize Tech news → 12×8; Weather → 6×8 | Only System and Services change, the page keeps 24 rows |
| Time | Smart layout about 0.6 s in Dynamic (it tries many heights); a resize about 0.15 s; Fit screen about 10 ms |

## 5. Consequences of a strict order of priority

- **Large content outranks page height; small losses do not.** Hiding half a list or a part with `keep` 3 or more is never traded for space; hiding the last few items or a footer is, if the page gets noticeably shorter.
- **Smart layout may rearrange the whole page** when that leaves less empty space, because "keep the old place" is the lowest level. Resizing one widget is the opposite: keeping places comes right after content.
- **Fixed widgets with odd sizes** (5 or 10 cells) force odd columns to match, so the page gets longer (Mess it up: 34 rows, 15% empty).

## 6. Still to do

- Run Smart layout in a Web Worker. In Dynamic it takes 0.6 s because it tries many page heights; it could try only around the best height.
- Widgets spanning several columns in the middle of the page: split the page into horizontal bands, each band split into columns again.
- Rows with 3 widgets side by side.
- Add `size.priority` to the manifest, then connect `measureWidget` to the app's Smart layout when moving to the free grid.

## 7. In the app

Applied (`src/smart-layout.js`, tests `node --test test/shell/smart-layout.test.mjs`). Running on the real Home page needed a few things the mockup did not show:

- **Measure the short card layout too.** Measured at the tall size class, Claude usage needs 9 rows because of its Today block; the plugin hides that block itself when the card is short, so 4 rows are in fact enough. The `measure` command now also measures `compact` (the `short` class). The difference is a droppable part with `keep` 1, that is, a small loss.
- **Below the short layout is the one-line layout.** The SDK uses the `short` class only when the frame is at least 156 px tall. In a 1280 px window, 3 rows are only about 115 px, so a 3-row card shows the one-line layout (made for 2 rows) and leaves a row empty. Smart layout used to think a 3-row Lunar calendar showed the short layout, so column 2 had an empty strip inside the card. The `measure` command now also returns `shortPx`, which the app turns into a number of `short` rows. Below that number of rows, the card counts as showing the one-line layout: it loses the rest (loss 1, like losing a whole list), and an empty row under it counts double an empty row at the bottom of a column. So the card takes 2 rows and the column ends a row early.
- **Only use sizes the widget has a layout for.** A size between two shapes (Timer 6×6, Vocabulary 3×8) shows the smaller layout and leaves an empty patch. Now an Auto widget takes a size outside its shapes only when the alternative loses more than 30 times a content list. A Fixed widget that has to give way falls back to its shape: a normal resize costs the number of cells changed, a size outside the shapes costs 10 cells more, and the height may change too, not only the width. A Fixed size outside the plugin's min/max is not kept as it is. A Fit screen page, when saved, records exactly what is shown: positions, and the sizes of Fixed widgets (Auto widgets record only their position, except a widget just resized).
- **A Fit screen page keeps your arrangement while it fits the screen.** Smart layout splits the page into columns, each row one widget or two widgets that fill the column. So it cannot express every placement: a 3×2 card next to a 6×2 card under a 12-cell row is sent back to its old place. Also, Smart layout runs again at every page load or window resize. Now a saved arrangement is used as it is if it fits the screen; Smart layout rearranges only when the page overflows, for example when the window gets smaller or a widget grows. Drag and drop is the same: the widget stays exactly where it is dropped if the page still fits.
- **A resize on a Fit screen page touches only that widget's column.** A resize used to make Smart layout rearrange the whole page. The Home page has Tech news spanning two columns, a placement Smart layout cannot express, so ChatGPT growing by 2 rows moved Lunar calendar to another column, pushed System down and swapped the two Timers. Now: the widgets right below are pushed down, and if the page still fits, that is all; if it overflows, only the band of columns holding that widget (between two vertical lines no widget crosses) is rearranged, for example Typing falls back to its 4-row size; only when that band cannot fit is the whole page rearranged. Reading order also follows columns: within a band, it is cut into rows where no widget crosses, and each row is cut into columns again (it used to read by rows, so System cut into Claude's column).
- **Columns may end early.** When the heights of Fixed widgets do not add up evenly, forcing every column to reach the bottom made Auto widgets swell (Timer at 14 rows). Now a column may stop early: empty rows at the bottom count as empty cells, plus a little for an uneven bottom.
- **Cut content is a very heavy penalty, not "impossible".** Otherwise a page made only of Fixed sizes has no solution that keeps every Fixed size, and the algorithm would have to distort them.
- **Auto widgets are at least 5 cells wide.** 3–4 cells only when the user sets it (mini).
- **When one widget is resized, the other widgets are compared with themselves as they are now:** getting worse costs, getting better is not counted, so they stay put unless they must make room (a Timer that is being cut is not "fixed on the side" while you only try a size for Markets). The page may grow by at most 10 rows so widgets below move down instead of being squeezed.
- **Measure before opening Edit layout:** while the editor is open, the dashboard is hidden and its iframes can no longer be measured, so Smart layout in the editor uses the measurements taken while the dashboard was still shown.

Measured on the real Home page, resizing Markets:
- **6×4** (the current size): nothing changes.
- **6×8:** Calendar and System move down 4 rows, the page goes from 22 → 26 rows.
- **6×2:** those two widgets move up.

Each computation takes about 120 ms. A whole-page Smart layout in the editor takes about 0.7 s.
