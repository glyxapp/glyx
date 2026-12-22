# Responsive: widgets, mini apps and the shell

Glyx runs in windows from 360 px (tauri.conf.json `minWidth`) to a 4K screen, a widget at every size it declares (docs/widget-sizes.md), a mini app on a page and in a window of its own. This document says what the platform does by itself, what a plugin has to do, and how to check. Related: [widget-sizes.md](widget-sizes.en.md) (size tiers, size classes), [grid.md](grid.en.md) (the grid, stacking), [widget-architecture.md](widget-architecture.en.md) §4.3 (fit).

## 1. Where it breaks

Measured on 2026-12-10 (411 cards, every `shapes`, windows 1920, 1282, 1100, 960, 760, 420 px):

- **Windows of 960–1100 px**: a 6-cell card has only 220–255 px, a 3-cell card 102–120 px, and the page does not stack yet (`MIN_COLUMN_PX` 220 in page-grid.js). Most faults are here, so the Widget lab has a 960 width.
- **A grid of `repeat(auto-fill, minmax(250px, 1fr))`**: in a frame narrower than 250 px the column stays 250 px and runs out to the right (Status). Write `minmax(min(250px, 100%), 1fr)`.
- **`nowrap` text in a flex row without `min-width:0`**: the row cannot shrink, the text pushes out (Keys mini, Weather's chart key).
- **A fixed card a little shorter than its content** (Vocabulary's quiz at 6×4, Countdown, Air): the content is cut at the bottom because no part may go.
- **The title bar under 600 px**: the buttons push each other out of the window, the page tabs shrink to 0.

## 2. What the platform does

The SDK (sdk/glyx-sdk.js `fitPage`) fits the content into the frame in order, each step only when the one before was not enough:

1. Parts outside their size classes are switched off (`data-min-w`, `data-max-w`, `data-min-h`, `data-max-h`, defaults by `data-part`).
2. Lists marked `data-fit` drop items from their end, each keeping at least one.
3. **Squeeze**: `html[data-squeeze="1"]` (glyx-sdk.css trims the top and bottom margins), then `"2"` (body text 12.5 px). A plugin adds its own steps under `html[data-squeeze]`: smaller gaps, a picture left out, one-line text.
4. Parts with the lowest `data-keep` (or the default of their `data-part`) are dropped one at a time; the lists get their items back after each.

Then the SDK **checks itself** (`auditFit`, 350 ms after the last fit): any text or block still past the right edge, the left edge, or the bottom (in a card; a panel or screen scrolls down, so only across counts there) that no box inside the page clips. The result is `html[data-overflow="x|y|xy"]` in the page, an `overflow` message to the host (the card gets `data-overflow`, `data-overflow-at`), and a `console.warn` line when the page runs in the Widget lab.

Decoration meant to reach past the edges (Media's blurred backdrop) is marked `data-bleed` or `aria-hidden="true"` so it is not counted.

The shell: under 600 px the title bar leaves out the Glyx name by the logo and the buttons that have another way in (Refresh all is F5 and the palette, full screen is F11; Edit layout, Pin, light or dark and Settings are always in the ⋯ button); the page tabs always keep room for about one tab, scroll with the wheel, and the open tab is always scrolled into sight.

## 3. What a plugin has to do

- Write CSS by `html[data-w]` × `html[data-h]` (widget-sizes.md §4.2), not by px or `data-size`. Within a class, use `@container` (the SDK sets `body{container-type:inline-size}`), e.g. to leave out the high and low when a mini card is under 96 px.
- Give each block a `data-part`, and what may go a `data-keep` (lower goes first). A list that may go entirely gets both `data-fit` and `data-keep`.
- Add squeeze steps of your own under `html[data-squeeze]` before information has to go.
- Never set a fixed minimum width larger than the frame: `minmax(min(Npx,100%),…)`, `max-width` rather than `width`, `min-width:0` on flex and grid children.
- The SDK's helpers: `.g-line` (one line, "…"), `.g-lines` (at most `--lines` lines), `.g-wrap` (a row that wraps), `.g-scroll-x` (a row that scrolls across with no scrollbar: the wheel scrolls it across, the selected item stays in sight; for a narrow screen's row of tabs), `.g-fill` (the block that takes the room left and gives it back first).
- A text-only notice (`data-part="notice"`) cuts itself to the card's height (8, 4, 2 lines by height class), with no CSS of its own.
- Declare only the `shapes` the widget has a layout for; a shape it cannot fit is taken out of `shapes` rather than left to spill.
- A mini app's screen: may scroll down, never across; check it at 420 px (the smallest window of its own) and at 360 px.

## 4. Checking

- **Widget lab** (Settings › About & updates › Developer mode): pick a width of 960, 1282 or 1920; a size that spills gets a dashed edge in the warning colour, a ⚠ on its caption, and a tooltip saying by how many px and at which element.
- **tools/responsive/check.mjs**: every widget at every shape, the shell and each mini app's screen, in windows from 1920 to 420 px, on a debug build run off screen with a temp config folder. It prints each spill, `--shots` keeps screenshots, `--json` the results; exit code 0 when nothing spills. Run it before a release and after adding or changing a widget's layout.

```
cd src-tauri && cargo build
node tools/responsive/check.mjs --plugins glyx.weather,glyx.status --widths 1282,960,420
```

Not yet: the Large text size and the tray popup mode in check.mjs; widgets that need an account (Jira, GitHub, Linear, Sentry, Home Assistant) are only measured on their "Needs setup" screen.
