# Plugin toolkit: formatting, interface, charts, dev server

> Status: **Done** (2026-11-28) · Adds to [widget-architecture.en.md](widget-architecture.en.md) (SDK), [data-tables.en.md](data-tables.en.md) (tables), [widget-data.en.md](widget-data.en.md) (state, sources).

Writing Portfolio (an investment mini app) showed that a fairly complex app spends most of its effort on things every app needs: formatting amounts and dates, tabs, figure cards, tables, input fields, charts, and a place to try a plugin without building Glyx. This document covers those things, which are now in the SDK.

## 1. `host.format`

Numbers, money, percentages and dates in the user's language (`host.locale`) and the dashboard's time zone. `supports("format")`.

| Function | Example (vi-VN) |
|---|---|
| `money(v, "VND")` | `1.234.567 ₫` |
| `money(v, "VND", { short: true })` | `95k`, `1,2 tr`, `1,25 tỷ` (English: `95K ₫`, `1.2M ₫`, `1.25B ₫`) |
| `money(v, "USD")` | `59.306,40 US$` |
| `money(v, cur, { signed: true })` | `+5.000 ₫`, `−2 tr` |
| `number(v, { digits, min, compact })` | `1.234,57` |
| `percent(p, { digits, signed })` | `+12,3%`; a number that rounds to 0 has no sign (`0,0%`) |
| `date(d, { style, time })` | `28/11/2026`; `style: "long"` `28 tháng 11, 2026`; `"weekday"` `Th 7, 28/11/2026` |
| `relative(when)` | `5 phút trước`, `in 2 days` |
| `parseNumber(text)` | `"95.000"` 95000, `"1,5"` 1.5, `"1.234,5"`, `"1,234.5"`, `"95k"`, `"1,2tr"`, `"1.5 tỷ"`; `null` when it is not a number |

`parseNumber` reads numbers the way Vietnamese users type them: a dot followed by a group of three digits is a thousands separator (`95.000`), unless a unit follows (`1.5tr` is 1.5 million); with both marks present, the last one is the decimal mark. Tests: `test/sdk/format.test.mjs`.

## 2. Shared interface (`glyx-sdk.css`, prefix `g-`)

Pieces a mini app screen often uses, built on theme tokens so they follow every skin, light and dark:

| Class | What it is |
|---|---|
| `.g-tabs` > `button.g-tab[aria-selected]` | Tabs, the selected tab underlined |
| `.g-seg` > `button[aria-pressed]` | Pick one of a few (VND/USD, 1M/3M/1Y) |
| `.g-kpis` > `.g-kpi` > `span` + `b` + `small` | Figure cards; `.g-kpi.up` / `.down` colored by rise or fall |
| `.g-card` (> `h3`) | A block with a background |
| `table.g-table` (`th.num`, `td.num` right-aligned) | Table |
| `label.g-field` > `span` + `input`/`select`/`textarea` | A labelled input field |
| `.g-up`, `.g-down` | Rising, falling text |
| `.g-chart`, `.g-tip`, `.g-legend` | For charts (§3) |
| `header.g-apphead` > `h1` (+ `.g-grow`, `.btn.primary`) | The screen's header: the app's name (icon + 19px/600), its tools, one primary button at the right |
| `.g-page` (`.narrow`) | The page's width and side padding (`--page-max`, `--page-max-narrow`, `--page-px`) |
| `.g-answer` | The one big figure under the header (`--answer-size`) |
| `nav.g-nav` > `a`/`button[aria-current]` | A side nav or rail, the open one filled with `--sel-bg` |
| `button.g-switch[role=switch][aria-checked]` (or `input[type=checkbox].g-switch`) | On/off switch, 36×20 |
| `button.g-icon-btn[aria-label]` (`.sm`) | Icon-only button, 32px (28px small); give it an `aria-label` |
| `.g-chip` (`button.g-chip[aria-pressed]`) | A tag, or a filter |
| `.g-menu[role=menu]` > `button.g-mi[role=menuitem]` (`.danger`, `hr`) | A menu |
| `.g-empty` > `.g-empty-icon` + `h2` + `p` + `.g-empty-actions` | An empty state with its way in (`.small` in a side column) |
| `.g-eyebrow`, `kbd` | A small uppercase heading; a key |
| `.g-sr` | Text only a screen reader reads |

The `g-` prefix keeps plugin classes from clashing with them. Example of use: `examples/module-widget/index.html`.

Selected is a plain fill, never a colored edge or ring: `--sel-bg` for the open item of a list or nav, `--sel-bg-quiet` for a tab, segment or cell. A field's edge is `--field-border` (3:1 against the page); `--border` is for dividers. Sizes come from the shell's scale: `--fs-tag` 11, `--fs-eyebrow` 11.5, `--fs-meta` 12, `--fs-desc` 12.5, `--fs-label` 13, `--fs-text` 13.5, `--fs-title` 19. The shared controls have one focus ring (2px accent), kept by the skins that cut corners.

`host.ui` is for the keyboard and screen readers: `keepFocus(root, draw)` runs a draw that rebuilds `root` and gives the focus back to the element that had it (found by `id` or `data-key`), so a screen that redraws on a poll or after an answer does not drop the focus to the page; `tabs(list, { onSelect, vertical })` makes `role=tab` buttons the ARIA tabs pattern (one in the Tab order, arrows, Home, End); `announce(text, { assertive })` says a change (Copied, Saved, Right/Wrong, an error) through a live region.

## 3. Charts (`/_sdk/glyx-charts.js`)

A separate script, loaded when needed: `<script src="/_sdk/glyx-charts.js"></script>` after the SDK, then use `GlyxCharts` (types in `glyx-sdk.d.ts`). SVG, colors from the theme, a vertical line and a table of values on hover, redrawn when the frame changes width.

```js
const chart = GlyxCharts.line(el, {
  x: days,
  series: [{ name: "Giá trị", values }, { name: "Vốn", values: costs, dash: true }],
  band: [0, 1],                        // area between two lines: --up when the first line is above, --down when below
  format: (v) => host.format.money(v, "VND", { short: true }),
  xFormat: (d) => host.format.date(d),
});
chart.update({ series });              // redraw with new data
GlyxCharts.bars(el, { labels, values, format });   // bars from 0: above 0 in --up, below 0 in --down; or one color (`color`)
```

One axis only (never two scales on one chart); round axis ticks (1, 2, 2.5, 5 × 10ⁿ, `GlyxCharts.ticks`); line colors in the order `--accent`, `--series-4`, `--series-3`… fixed per line, not by rank. Portfolio's charts are where it came from. Tests: `test/sdk/plugin-dev.test.mjs` (axis ticks).

## 4. Trying a plugin without Glyx

### 4.1 Dev server

```
node tools/plugin-dev/server.mjs packages/cleon.portfolio [port]
```

Open `http://localhost:5170`. The plugin's page runs the **real SDK** in a sandboxed iframe as in Glyx; the surrounding page plays the shell (`tools/plugin-dev/harness.js`), and `host-core.mjs` answers the SDK's calls as the shell and host do: options (defaults from the manifest, `config.patch` only for `quick` options), `fetch` through the server and only to hosts listed in `permissions.net`, storage, state (merge rules taken from `glyx-sdk.js` itself), tables (`db.*`, checked with the SDK's rules), sources (a page: every key the page asks for is fetched by it), toasts, notifications, alarms, clipboard (written to the right-hand column).

Top bar: card or mini app screen, size, light or dark, Vietnamese or English, *Refresh*, *Reset data*, and running one of the package's commands (`contributes.commands`) with typed text, as in the command palette. Options and state are kept in the browser's `localStorage`, per plugin. `?trace=1` logs every call (sources and state included). `?sandbox=0` drops the sandbox for embedded browsers that do not load sandboxed iframes (Claude's browser pane blocks them); the page then shares an origin with the outer page, which Glyx never allows.

The sources Glyx provides answer made-up readings (`tools/plugin-dev/samples.mjs`): `keys` and `aiUsage`, with the permission they need, the same for the same hour, so Typing and the AI usage widgets can be seen here, card and panel. Not available here: the `system` source, packs, video, secrets, real labels, the pet, the assistant; calls to them return `UNSUPPORTED`.

### 4.2 Mock host for tests

```js
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";
const p = await mockHost("packages/cleon.portfolio", { locale: "vi-VN" });
const done = await p.command("add", "mua 100 FPT 95k");   // { ok, say }
p.rows("txns");      // the table's rows, with ids
p.state("prices");   // the value of a state
p.said;              // [["toast", "Đã lưu"], ["notify", …]]
p.run("sums")        // a page function (a global of the script)
```

The real SDK and the plugin's scripts (in the order of the page's `<script src>`) run in a Node VM, with a fake DOM that accepts every operation without laying out the page, and `host-core.mjs` answers. Good for testing what a plugin keeps and does (state, tables, commands, toasts), not how it looks. Only classic scripts run: a plugin written in modules tests its modules directly (§5). Tests: `test/sdk/plugin-dev.test.mjs`.

## 5. Plugins written as ES modules

`examples/module-widget` (Reading log): a log of books read, an example with all the pieces above.

```html
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-charts.js"></script>
<script type="module" src="main.js"></script>
```
```js
import { host } from "/_sdk/glyx-sdk.mjs";   // the same SDK as <script>, returns its `host`
import { monthsOf, parseBook } from "./book.js";
```

- A `books` table (`shape: "table"`, the `done` field with `index: true`), written with `insert`, read with `query`.
- A `book: Dế Mèn, 120` command from the command palette.
- Numbers and dates with `host.format`, a bar chart with `GlyxCharts.bars`, figure cards with `.g-kpi`.
- The computations are in `book.js`, a pure module that tests import directly.

Run: `node tools/plugin-dev/server.mjs examples/module-widget`. Install into Glyx like any package (the folder into `plugins\` in the data folder, or a zip through the Gallery).

## 6. Two traps removed

- **A `<form>` in a plugin page.** Plugin iframes used to have only `allow-scripts`, so a form never submitted, and even the `submit` event did not reach the page: Portfolio's *Lưu* (Save) button did nothing and reported nothing. Now it is `sandbox="allow-scripts allow-forms"` everywhere the shell builds a plugin frame; the plugin page's CSP still has `form-action 'none'`, so a form cannot submit anywhere; only the page hears `submit` (and should call `preventDefault`). Test `every plugin frame is sandboxed alike` (`test/repo/structure.test.mjs`).
- **`host.toast` more than 5 times a minute.** The sixth call used to reject with `RATE_LIMITED`, which usually nobody caught (a page saying "Đã lưu" (Saved) after each quick write). Now it resolves to `null` and shows nothing (falsy, as a toast whose button was not used is `false`: a page that offered Undo in it can tell the two apart and offer it another way, as Notes does on its own message line); other errors still reject.
