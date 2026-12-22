# Widget data: props, state, render

> Status: **Done, rounds 0–8** (12.1–12.8 record what was done and where it differs from the design; what is still open is in 12.8 and 13) · 2026-11-02 · Supplements [widget-architecture.md](widget-architecture.en.md) §7 (State), §8 (Data, refresh and size), §13.3 (Data and state), and [settings.md](settings.en.md) §2 (Four storage tiers). · *[Tiếng Việt](widget-data.md) is the original; when the two differ, the Vietnamese one holds.*

This document settles the widget data model in the React style: **props** are the configuration plus data from sources (the host keeps the refresh schedule, the cache, and old data on error), **state** is data the widget keeps itself (per widget or per plugin; kinds `user`, `state`, `cache`), and **render = f(props, state)**. It describes the API, the life cycle of a source, of state and of a widget instance, how it applies to the 17 built-in plugins, the host's part, the new *Settings › Data & backups* screen, and the order of work.

Read with: [DESIGN.md](DESIGN.en.md) §4 (manifest, permissions, SDK), [settings.md](settings.en.md) §2 (config and data folders), [widget-architecture.md](widget-architecture.en.md) §6 (panel), §13.3a (cache at app start), §13.3b (tick), §13.3e (several instances of one widget).

Notation: **[exists]** is already in the code, **[proposed]** is not done (at the time of writing; after round 8 the steps of 4.9 and 5.1.1 are all done, except where stated). File paths are from the repo root; `file:line` is the line of the code at the time of writing, so many have drifted.

Plugins are not tied to React or a virtual DOM. `render` is still a function that changes the real DOM itself, measures itself and redraws itself; the SDK only decides **when** to call it and **with what**.

---

## 1. Background

### 1.1 What exists

| Thing | Where | Behaviour | |
|---|---|---|---|
| `host.storage` | `sdk/glyx-sdk.js:564-574`, `src-tauri/src/bridge.rs:157-169` | The plugin's KV, needs the `storage` permission. A shared key, or `@w/<id>/<k>` with `scope: "widget"` (`bridge.rs:356-366`). Keys are 1–128 UTF-8 **bytes** (`k.len() <= 128`, `bridge.rs:368-373`; `todo:Việc nhà` takes 16 bytes for 13 characters); keys starting with `@` belong to the host. | **[exists]** |
| `host.storage.onChange` | `src/main.js:1321-1325`, `glyx-sdk.js:475-476` | After a `set`/`delete` of a shared key, the shell sends `{event:"storage", key}` to the **other** running widgets of the plugin on the open page. Only the key; the receiver has to read it again. | **[exists]** |
| `host.cache` | `bridge.rs:170-177`, `glyx-sdk.js:579-582` | A widget's last data: `@cache/<id>/<k>` = `{value, at}`, no permission needed. The SDK swallows errors of `cache.set` (`glyx-sdk.js:581`). | **[exists]** |
| Storage file | `src-tauri/src/svc/storage/` | One file `data/<plugin>.json` per plugin, read lazily on the first call (`storage.rs:76-88`); each write rewrites the whole file through tmp + rename (`storage.rs:27-39, 95-101`). A 1 MB quota for **everything** of the plugin: shared keys, `@w/`, `@cache/` (`storage.rs:11, 31`). A broken file is renamed `.damaged` (`storage.rs:81-84`). | **[exists]** |
| Network cache | `src-tauri/src/svc/net.rs` | In memory, default TTL 60 s, 5 s with `fresh`, requests to the same URL merged, only status < 400 kept, lost when the app closes, no old data returned on error (`net.rs:19-22, 129-150`). Timeout 15 s, connect 8 s (`net.rs:107-108`). | **[exists]** |
| Refresh | `glyx-sdk.js:50-89`, `src-tauri/src/scheduler.rs` | Reasons `init` > `config` > `manual` > `interval`; one refresh runs at a time; over 90 s becomes an error. The scheduler runs every second, jitter ±10 %, first run after one period (`scheduler.rs:42-47, 57-64`). With the window hidden, only widgets with a label route run (`scheduler.rs:31-33`). | **[exists]** |
| Tick | `glyx-sdk.js:116-145, 584-589` | A timer in the SDK, aligned to the start of the second/minute, stops when the page is hidden, catches up once when shown again, cannot be unsubscribed. | **[exists]** |
| Cleanup when a widget is removed | `src-tauri/src/settings/`, `storage.rs:54-65` | Only when saving from Settings or on import: compares the `(plugin, id)` pairs before/after, deletes `@cache/<id>/` and `@w/<id>/`. Shared keys stay. | **[exists]** |
| *Settings › Data & backups* | `settings/, 596-607`, `src/app-settings.js:376-412` | One row per plugin: file size, "in use" or "no longer on the dashboard", a *Clear* button that deletes **the whole file**. Backup only covers `glyx.yml` (`settings/`). | **[exists]** |

### 1.2 Problems

**V1. Each plugin rewrites the loop "fetch, cache, draw at once, keep the old on error" itself.** Weather (`plugins/glyx.weather/main.js:341-374`), RSS (`plugins/glyx.rss/main.js:927-936, 1006`), Hacker News (`plugins/glyx.hackernews/main.js:170-183`), Releases (`plugins/glyx.releases/main.js:351-377`), Markets (`plugins/glyx.markets/main.js:173-190`), System (`plugins/glyx.system/main.js:125-142`), Claude/ChatGPT usage (`plugins/glyx.claude-usage/main.js:490-497`), data widget (`sdk/data-widget.js:293, 309-325`). Each one checks "does the cached data match the configuration" with its own key (`feedsKey` in RSS, `{feed}` in HN, `{range, keys}` in Markets), revives `Date` itself, writes the line "error, showing data from HH:MM" itself. The data widget also caches a view formatted for the locale, not keyed by configuration (`data-widget.js:83, 95, 293, 312-318`).

**V2. Hand-written read–modify–write, and updates are still lost.** The host only has separate `get` and `set` (`bridge.rs:157-168`), no merge or compare-and-set. Vocab keeps `pending` and a `saving` chain (`packages/cleon.vocab/main.js:174-200`), To-do has a `queue` (`plugins/glyx.todo/main.js:65-81`), Releases has `inTurn` (`plugins/glyx.releases/main.js:207-208`). All three are sequential only **within one page**; two widgets, or a card and its panel, still interleave between `get` and `set` and lose a mark.

**V3. The panel writes and its card does not know.** The panel calls through `answer(w, …)` with the card's own `w` (`src/panel.js:64`). The shell skips the sender when it sends `storage` (`o !== w`, `src/main.js:1324`), and the panel is not in `byId`, so a card cannot hear its own panel, and the panel hears no one. Vocab has to re-check on `pointerenter`, `onPanelResult`, the minute tick and a 10-minute refresh (`packages/cleon.vocab/main.js:731, 768-784`).

**V4. Valuable data and cache are mixed.** The same file, the same quota, the same *Clear* button. Vocab's learned words and To-do's tasks sit next to 40 KB of RSS's cached stories. A cache write can push a user-data write into `QUOTA_EXCEEDED`, and cache write errors are swallowed (`glyx-sdk.js:581`). Settings does not know "63 words learned", only "34 KB".

**V5. Plugin data has no backup and does not go with the config.** Backup only copies `glyx.yml` (`settings/`). Importing a file only replaces the config (`src-tauri/src/import/mod.rs`; at the time of writing `import.rs:628-675`, now split into `import/`). The data folder belongs to one computer (settings.md §2.1). On another computer, To-do's tasks, learned words and hidden stories are lost. Bookmarks is the opposite: the links are in the config, so they go along (`plugins/glyx.bookmarks/manifest.json:15-31`).

**V6. Renumbering ids swaps data (an existing bug).** Two RSS widgets without an `id` on one page: A is `rss-1`, B is `rss-2` (`src-tauri/src/state.rs:244-271`). Removing A in the drawer only sends `{op:"remove", path:"/pages/0/widgets/0"}` (`src/settings.js:1313`) and does not pin B's id. After saving, B becomes `rss-1`. `delete_removed_storage` sees `{rss-1, rss-2}` before and `{rss-1}` after, so it deletes `@w/rss-2/` and `@cache/rss-2/`, which is B's real data, and B reads A's data at `@w/rss-1/` (`settings/, 209-213`). Editing by hand and reordering widgets without an id swaps data the same way (comment in `settings/`).

**V7. No life schedule for data.** Keys derived from parameters are never cleaned up: RSS's `seen:<URL list>` for every feed set ever used, old `layout:<feeds>`, `todo:<old name>` when `list` changes, the Widget lab instances `lab~<plugin>~<hash>` (`bridge.rs:517-553`; `widget_keys` does not contain lab ids, `settings/`). The key `seen:${feedsKey}` can exceed 128 bytes and break silently because the error is caught (`plugins/glyx.rss/main.js:994, 1005`).

**V8. Removing a widget loses it at once, with no Undo.** The drawer asks for confirmation and then deletes (`src/settings.js:1310-1316`); `settings_apply` deletes `@w` and `@cache` at once (`settings/`). Restoring a config backup brings the widget back but not its data (`settings/`).

**V9. Plugins update without a data version.** The manifest has no storage schema or data version (`src-tauri/src/plugins.rs:15-80`). Installing over an existing plugin changes the folder in place (`import/mod.rs`; at the time of writing `import.rs:693-723`), but `reuse()` keeps the old iframe running the old code (`src/main.js:381-382`). Renaming the plugin `glyx.ai-usage` to `claude`/`chatgpt` left an orphaned `glyx.ai-usage.json` (`src-tauri/src/config.rs:453-492`).

**V10. A widget not on the open page does not run.** `renderPage` only builds the current page (`src/main.js:324-378`); ticks of widgets on other pages are dropped (`main.js:1098-1100`), including a widget that supplies a label to the tray or a pill.

### 1.3 Real numbers

`%APPDATA%\Glyx\data\glyx.rss.json` on the dev computer: **625 KB, 61 % of the quota**.

| Key | Size | Real kind |
|---|---|---|
| `@w/rss-N/seen` | 14–45 KB per widget | state ("new" marks) |
| `@cache/rss-N/stories` | 30–40 KB per widget | cache |
| `seen:<URLs joined by spaces>` | up to 34 KB per feed set | state, mostly orphaned |
| `hidden`, `opened` | a few KB | state limited to 30 days / 400 items |
| `layout:<feeds>` | small | garbage from an old version |
| `@cache/lab~glyx.rss…/…` | 30–40 KB per preview | Widget lab garbage |

Four or five more RSS widgets and it hits `QUOTA_EXCEEDED`, and since every write ends with `.catch(() => {})`, the user sees nothing. `glyx.markets.json` 5 KB, `glyx.rates.json` 0.6 KB, `glyx.releases.json` 161 B.

---

## 2. Goals and non-goals

### 2.1 Goals

| # | Goal | Measured by |
|---|---|---|
| M1 | The plugin **declares** sources and state; the host handles the schedule, the cache, old data on error, and keeping instances in step. | RSS, Weather, HN can drop all their `cache.get/set` code, cache-key comparison and date revival (section 7). |
| M2 | Writing state is **atomic on the host**; every frame of the plugin sees it at once, including the card of the very panel that wrote. | Vocab drops `pending`, `saving`, `catchUp`; a test where two frames each `add` 1000 times loses no item (section 11). |
| M3 | The host knows the **kind** of each key: `user` is valuable, `state` is UI position, `cache` can be rebuilt. | Settings shows "63 words learned", clearing the cache does not touch `user`, reset per widget. |
| M4 | `user` data has a backup along with the config, can be exported/imported, survives a change of computer. | A `.glyx.json` bundle carries config + `user`; restoring a backup brings To-do's tasks back. |
| M5 | A widget instance's id is stable and kept by the host; removing, moving to another page or duplicating does not swap data. | The V6 test is red today, green after round 1. |
| M6 | Break nothing: add to apiVersion 2, `host.supports()` to probe, the old API keeps running and is rewritten on the new layer. | The 17 built-in plugins run unchanged after rounds 1–3. |
| M7 | The cache gets a quota separate from `user`/`state`; the host trims by `maxAge`/`max` itself. | With the same dev dashboard, `glyx.rss.json` is under 150 KB. |

### 2.2 Non-goals

- **No virtual DOM, no JSX, no framework.** `render` is a plain function that changes the real DOM. A plugin that prefers to draw on events (`onRefresh`, `onSize`) still can.
- **No sync over the network.** There is no Glyx server. Changing computers means exporting/importing a bundle, or a synced config folder (OneDrive) carrying the backups.
- **No database.** It stays a JSON KV per plugin; only atomic writes and splitting files by kind are added.
- **The plugin's `load` does not run in Rust.** "The host owns the source" means the host keeps the schedule, the cache, the status and merges requests; `load` still runs in the plugin page (RSS needs `DOMParser` and `catalog.js`, `plugins/glyx.rss/main.js:125-168`). The exception is sources the host supplies itself (`system`, `keys`, `aiUsage`, section 4.3.4).
- **Plugin data is not encrypted.** Secrets stay in Credential Manager (settings.md §2).
- **Third-party plugins are not forced to move.** A plugin that only uses `storage`/`cache` keeps running; Settings puts its keys under "Other data".

---

## 3. Model

### 3.1 Four things

| Thing | What it is | Who owns it | Lives in | Example |
|---|---|---|---|---|
| **props.config** | The widget instance's configuration | the user (through Settings / `glyx.yml`) | `glyx.yml` | feed, ticker symbol, `limit`, `list` |
| **props.data** | Data fetched from a source according to the config | the **host** keeps the schedule, cache, status; the plugin supplies `load` | the host's cache (file `cache/<plugin>.json`) | RSS stories, forecast, prices, CPU snapshot |
| **state** | Data the widget produces itself | the **plugin** changes it; the host stores, merges, broadcasts, trims | the plugin's data file (or the cache, if `kind: "cache"`) | learned words, To-do tasks, hidden stories, page being viewed |
| **view** | Session state, in memory only | the plugin | JS variables | slide being shown, field being edited, Undo stack |

`render(props, state, view)` draws. `render` makes no network calls, writes no state, sends no notifications. Side work (writing state from new data, notify) goes through an **effect** (`onData`, section 4.5).

### 3.2 One-way flow

```
                 ┌──────────────── glyx.yml ─────────────────┐
                 │ config (props)    stable instance id      │
                 └───────┬───────────────────────────────────┘
                         │ config, configRev
                         ▼
 ┌─ HOST (Rust + shell) ───────────────────────────────────────────────────────┐
 │                                                                             │
 │  Schedule ──► "turn due (key, reason)" ──► frame runs load ────────────┐    │
 │   every, keep, backoff, resume/online,     (one frame per key)         │    │
 │   merged by (plugin, source, hash(key))                                │    │
 │                                                                        ▼    │
 │  Source cache cache/<plugin>.json  {key, at, data, error, errAt} ◄── source.put
 │        │                                                                    │
 │        │ sends "source" to every frame with the same key                    │
 │        ▼                                                                    │
 │  State store data/<plugin>.json    @meta, declared keys, @at/…              │
 │        ▲   state.patch / ops / cas (atomic, under a Mutex lock)             │
 │        │   sends "state" {name, key, value, rev} to EVERY plugin frame      │
 └────────┼───────────────────────────────────┬────────────────────────────────┘
          │                                   │ data, status, state, changed
          │                                   ▼
 ┌─ PLUGIN (iframe, SDK host.widget) ──────────────────────────────────────────┐
 │  user event ──► state.X.patch(...) ─────────┘                               │
 │                                                                             │
 │  render({ data, status, config, state, view, size, now, changed })          │
 │     └► change the real DOM, measure, glance                                 │
 │  onData({ data, prev, state }) ──► state.X.patch(...)   (effect, no draw)   │
 └─────────────────────────────────────────────────────────────────────────────┘
```

Three rules:

1. **Data flows down, intent flows up.** The plugin does not change its copy of `data` or `state` and then draw; it sends a `patch`, the SDK applies it at once to the local copy (optimistically), the host applies it to the stored copy and then broadcasts the merged value to every frame, the sender included.
2. **One source of truth for each thing.** Config: `glyx.yml`. Data: the host's cache. State: the host's state store. View: the plugin page.
3. **Render can run again at any time.** The same input gives the same DOM. The SDK can call it again on a change of size, theme or `now` without a network call (widget-architecture.md §8).

### 3.3 Scope × kind

`scope` says **who shares it**, `kind` says **how valuable it is**.

| | `kind: "user"` | `kind: "state"` | `kind: "cache"` |
|---|---|---|---|
| Meaning | Made by the user, a pity to lose | UI position, seeds, seen marks; losing it is a mild nuisance | Can be rebuilt from the source or from `user` |
| `scope: "plugin"` | learned words (Vocab), tasks (To-do), saved stories (RSS) | hidden/opened stories (RSS), seen releases (Releases), Monitor history, thresholds already notified (AI), word of the day (Vocab: has `past` for 7 days and a chain picked from yesterday, cannot be rebuilt) | (rare) a precomputed copy of `user`, can be rebuilt |
| `scope: "widget"` | (rare) one instance's own list | page being viewed, card position (Vocab `at:`), shuffle seed, running clock (Timer) | System's 5-minute history |
| Stored in | `data/<plugin>.json` | `data/<plugin>.json` | `cache/<plugin>.json` |
| Quota | 16 MB shared with `state`, **never deleted by the host on its own** | 16 MB shared with `user`; the host trims by `maxAge`/`max` | 4 MB of its own; the host may delete the oldest when full |
| Backup with the config | **yes** | no | no |
| Export/import (`.glyx.json`) | **yes**, with merge rules | optional ("include positions and seen marks") | no |
| *Clear cache* | kept | kept | deleted |
| *Reset widget* | kept (unless `scope: "widget"` and the user chooses) | the `scope: "widget"` part is deleted | the widget's part is deleted |
| When the widget is removed | `scope: "widget"`: to the trash for 7 days | `scope: "widget"`: to the trash for 7 days (Undo gives back RSS's `seen`, `page`) | `scope: "widget"`: deleted |

Source data (props.data) is always `cache`, keyed by `(plugin, source, hash(key))`, not by instance.

### 3.4 Classifying a new key

Like the rule in settings.md §2, ask in order:

1. Can it be fetched again from the network or recomputed from other data? Yes → a **source** (if it follows the config) or `kind: "cache"`.
2. Did the user put effort into making it (typing, marking, saving), and is it a pity to lose? Yes → `kind: "user"`.
3. Otherwise → `kind: "state"`. If it grows over time, it must have `maxAge` or `max`.
4. Do all instances of the plugin need to see the same value? Yes → `scope: "plugin"`. No → `scope: "widget"`.
5. Only needed within the session (Undo, slide being shown, field being edited)? → a JS variable, not declared.

Examples: RSS's "read" mark is `state` (a small pity, expires by itself after 30 days); "read later" is `user` (the user saved it on purpose). Monitor history is `state` with `max: 30`. A running Timer clock is per-widget `state` **without** `maxAge`.

### 3.5 Which config goes into the source key

`key(config)` returns only the fields that **change the network request**. Fields that only change how it is drawn do not go into the key, so changing them only redraws.

| Plugin | In `key` | Not in `key` (`render` only) |
|---|---|---|
| RSS | each resolved URL (`resolveFeeds`) is one part (`each`); `key` left at the default (empty, 4.3.2) | `mute`, `limit`, `pages`, `showImages`, variant |
| Hacker News | `feed` | `limit` (fetch 30, cut when drawing), `hotScore`, `showTabs` |
| Markets | `range`, each symbol is one part (`each`) | the symbol's `name`, order |
| Weather | coordinates or place name, `units` | variant, number of days shown |
| Releases | `prereleases`, each repo is one part | `limit` |
| Rates (data widget) | URL with options filled in, headers | locale, `decimals` |

Consequence: changing RSS's `mute` does not reload the feed; switching HN tabs back and forth draws at once from the cache because the host keeps several keys per instance (section 5.2.6).

---

## 4. API

Everything below is **[exists]** (rounds 1–8) in `sdk/glyx-sdk.d.ts` and `sdk/glyx-sdk.js` (present since apiVersion 2; the host now says 3, `API_VERSION` in `plugins.rs`); where the code differs from the sketch here is recorded in 12.x. A plugin probes with `host.supports("widget")`. The `ts` blocks below follow `sdk/glyx-sdk.d.ts`, with comments translated and shortened; the d.ts is the contract, and when they differ, the d.ts is right.

The word `key` has four meanings in this document, told apart by where it stands: (1) `SourceDef.key(config)` returns any value, which the host **hashes** into the source cache key; (2) `StateDef.key(config)` returns a **string** that is the storage key of the state; (3) `"key": "known:*"` in `manifest.state` is a **pattern** matching those storage keys; (4) the `key` of a part in `each` (the part key, `partKey`). Likewise, the plugin manifest's `kind` (`"kind": "data"`) differs from a state's `kind` (`user` / `state` / `cache`); "state of kind `state`" means marks and UI positions (3.3).

### 4.1 `host.widget(def)`

```ts
/** Declares a widget in the props/state/render model (docs/widget-data.md). Called once, at the top of the page. */
widget<C = WidgetConfig, D = unknown, S extends StateShape = {}>(def: WidgetDef<C, D, S>): WidgetHandle<C, D, S>;

export type WidgetSize = GlyxHost["size"];
export type WidgetConfig = Record<string, unknown>;
export type DeepPartial<T> = T extends object ? { [K in keyof T]?: DeepPartial<T[K]> | null } : T;

export interface WidgetDef<C, D, S extends StateShape> {
  /** One source (the common case). Without it the widget has no props.data. With `each`, D = Record<partKey, P> (4.3). */
  source?: SourceDef<C, D, any>;
  /** [round 5] Several named sources; render receives `sources[name]`. Not used together with `source`. */
  sources?: SourceDefs<C>;   // Record<string, SourceDef<C, any, any>>
  /** Named state. Names must be in manifest.state: the code only adds functions and defaults (4.4). */
  state?: { [K in keyof S]: StateDef<C, S[K]> };
  /** Redraw rhythm by the clock, no network call. A function is recomputed when config, variant or a state changes (Timer ticks every second while running). */
  tick?: TickUnit | null | ((ctx: { config: C; variant: string | null; state: StateHandles<S> }) => TickUnit | null);
  /** View (the plugin's JS variables) that `SourceDef.key` needs, for example the level chosen in the panel. The SDK reads it again on `invalidate("view")`. */
  view?(): unknown;
  /** Draws. Changes the real DOM. Writes no state, makes no network call, sends no notification. */
  render(args: RenderArgs<C, D, S>): void;
  /** Summary for tray/pill/mini, separate from render so it runs even when the frame is hidden (section 5.1.4). Synchronous, pure. */
  glance?(args: GlanceArgs<C, D, S>): Glance | Glance[] | null;
  /** SVG for glance: the SDK calls `host.label.svg` for each entry once before the first glance, then passes them in `GlanceArgs.icons`. */
  icons?: Record<string, string>;
  /** Side work after a successful load, and after each push of a host source (4.3.4): write state from the data, notify. */
  onData?(args: DataEffectArgs<C, D, S>): void | Promise<void>;
  /** Side work when a state changes (from any frame). */
  onState?(args: StateEffectArgs<C, D, S>): void | Promise<void>;
  /** Side work by the clock (each `tick`, even when the frame is hidden or headless): a new day, rotating the card. */
  onTick?(args: TickEffectArgs<C, D, S>): void | Promise<void>;
  /** An alarm of this widget is due (`host.alarm.set`, 6.2), on time, even when the window is hidden: the time-up bell. */
  onAlarm?(args: AlarmEffectArgs<C, D, S>): void | Promise<void>;
  /** true makes the SDK postpone render (for example while a row is being edited). The SDK calls again after focusout/pointerup, at the latest after 30 s. */
  hold?(): boolean;
}

export type TickUnit = "second" | "minute" | "hour" | "day";

export interface WidgetHandle<C, D, S extends StateShape> {
  /** The states, as args.state in render. */
  readonly state: StateHandles<S>;
  /** The current config (past the start gate), for handlers outside render. */
  readonly config: C;
  /** The source data being drawn (for handlers outside render: item action, buttons). */
  readonly data: D | null;
  readonly status: SourceStatus;
  /** Asks for the source to be refreshed (like the ↻ button). fresh defaults to true. */
  refresh(opts?: { fresh?: boolean; source?: string }): Promise<void>;
  /** Redraws at once with the current input (after the view changed). "view" also recomputes source keys that use `view`. */
  invalidate(reason?: string): void;
}
```

One small helper is added, `host.hash(text: string, bytes = 8): string`: SHA-256 cut to `bytes` bytes, encoded as base64url without padding (8 bytes → 11 characters). It is synchronous, so the SDK implements SHA-256 in plain JS (`crypto.subtle` only has an asynchronous version) and remembers about the 1000 latest results, because RSS hashes every story on every draw. Plugins use it to shorten long keys (story URL, feed list) into short stable keys.

`host.widget` replaces `onRefresh` + `onSize` + `onTheme` + `storage.onChange` + `cache` + `onTick`. Work by the clock goes into `def.onTick`, not into `render`. A plugin may still call the old APIs as well (`actions.on`, `items.on`, `onDrop`, `openPanel`); their handlers only change `state` or the view and then `invalidate()`. Their handlers never run before the start gate opens (4.6).

### 4.2 Arguments of render

```ts
export interface RenderArgs<C, D, S extends StateShape> {
  /** The data of `source`, or null when there is nothing yet (first time, no cache). With `each`: `{ [partKey]: P }`, only the parts that have data. */
  data: D | null;
  /** The status of `source`. */
  status: SourceStatus;
  /** When `sources` is declared: the data and status of each source. */
  sources: Record<string, { data: unknown | null; status: SourceStatus }>;
  config: C;
  variant: string | null;
  /** "card" on the dashboard, "panel" in the panel. Render never runs in a headless frame (4.6). */
  mode: "card" | "panel";
  route: { name: string; params: unknown } | null;
  size: WidgetSize;            // as host.size today
  state: StateHandles<S>;      // .value read synchronously, already loaded
  now: Date;                   // the time of this draw, by tick
  locale: string;
  timeZone: string;
  /** The first draw of this page. */
  first: boolean;
  /** Why it redraws, merged from every change since the previous draw. */
  changed: Changed[];
}

export type Changed =
  | "init" | "data" | "status" | "config" | "variant" | "size" | "theme"
  | "now" | "mode" | "route" | "view"
  | `state.${string}` | `data.${string}`   // data.<source name> with `sources`; data.<part> with `each`
  | (string & {});

export interface SourceStatus {
  /** load is running (first time or refresh). Old data stays in `data`. */
  loading: boolean;
  /** The data shown is no longer fresh: from a cache not yet confirmed in this session and older than `every`, or the last load failed. */
  stale: boolean;
  /** The error of the last load, null if it succeeded. Old data (if still within `keep`) stays in `data`. */
  error: { code: string; message: string; at: number } | null;
  /** The time of the data shown (epoch ms), null when there is none. */
  at: number | null;
  /** Where the data came from. */
  from: "none" | "cache" | "load";
  /** The reason of the load running or just run. */
  reason: RefreshReason | null;
  /** The next scheduled refresh (epoch ms), null when there is no schedule. */
  next: number | null;
  /** With `each`: the status of each part, by part key. */
  parts?: Record<string, Omit<SourceStatus, "parts">>;
}
```

With `each`, the overall status is merged from `parts`:

| Field | Merge |
|---|---|
| `loading` | some part is running |
| `error` | no part has data and some part failed: the error of the most recent failed part. Some part failed but there is still data: `{code: "PARTIAL", message: "k/n parts failed", at}`. No part failed: null |
| `stale` | some part shown is `stale` |
| `at` | the **oldest** `at` among the parts shown |
| `from` | `"load"` if every part shown has been confirmed in this session, otherwise `"cache"`; no part has data: `"none"` |
| `next` | the earliest `next` |

`PARTIAL` gives a green dot (the data is still usable) and no error strip; a plugin that wants to say "2 feeds failed" reads `Object.values(status.parts).filter((p) => p.error)`.

The mapping to the host's dot and error strip (widget-architecture.md §9); the SDK sends `setStatus` by this table itself, the plugin does not call it:

| `data` | `loading` | `error` | `stale` | Dot | Error strip | Hint for render |
|---|---|---|---|---|---|---|
| null | true | null | – | yellow | no | skeleton |
| null | false | yes | – | red | error + Retry | message, cause |
| yes | true | – | – | yellow | no | draw normally |
| yes | false | null | false | green | no | draw normally |
| yes | false | null | true | light green | no | "as of HH:MM" in the footer |
| yes | false | yes | true | red | "Error. Showing data from HH:MM" (written by the host) | draw normally |

The line "Showing the data of …" that Weather (`main.js:369-373`) and the data widget (`data-widget.js:319-325`) assemble themselves is written by the host from `status.error` and `status.at`.

### 4.3 Sources

```ts
/**
 * D: the data render, onData, glance receive. P: the data of one `load`.
 * Without `each`: P = D. With `each`: D = Record<partKey, P>, and `load`, `trim`, `valid`, `revive`, `prev` work on one part P.
 */
export interface SourceDef<C, D, P = D> {
  /**
   * Fetches data. Runs in the plugin page. Returns plain JSON data (no Date, no Map): `P` is "full".
   * Got only part of it: return `host.partial(data, message)`. Has data but not as good as the old: `host.reject(message)`.
   * Throwing keeps the old data on the host.
   */
  load?(ctx: LoadCtx<C, P>): Promise<P | LoadResult<P>>;
  /** A source the host supplies, no `load` needed (section 4.3.4). */
  from?: HostSource;
  /** Arguments for a host source: a value, or a function of config and now, recomputed each tick and each host push (a change changes the source key, for example a new day). */
  args?: unknown | ((ctx: { config: C; now: Date }) => unknown);
  /**
   * The fields that change the request. Default: the whole config; with `each`: empty (the part key is enough). The host hashes it (SHA-256, 16 hex)
   * so any length is fine. Returning `null` keeps the source from running (panel not open yet). `view` is `def.view()`.
   */
  key?: (config: C, ctx: { route: WidgetRoute; variant: string | null; view: unknown }) => unknown;
  /** Splits the source into parts (repo, feed, symbol). Each part has its own cache, error, keep. */
  each?: (config: C) => Array<{ key: string; [k: string]: unknown }>;
  /**
   * The default period. Precedence: the instance's `refresh:` in glyx.yml > `every` > `manifest.refresh.default`.
   * Set `every` only when the source does not follow the manifest's `refresh`. "0" = only on init/manual/config/route.
   */
  every?: Duration;
  /** How long old data stays usable on error or offline. Default "1d". "forever" for static data. */
  keep?: Duration | "forever";
  /** After how long `status.stale` turns on (when there is no error). Default = the real period (after the precedence above); period "0" means never. */
  staleAfter?: Duration;
  /** Cuts the data before it is cached (RSS keeps 60 stories). The data in memory stays complete. */
  trim?(data: P): P;
  /** Is the cached data still usable at `now`? (Weather: not once the forecast's last hour has passed.) */
  valid?(data: P, ctx: { at: number; now: Date; config: C }): boolean;
  /** [round 6] Adjusts cached data for `now` before drawing (AI usage: a window past resetsAt goes to 0). Recomputed every minute. */
  revive?(data: P, ctx: { at: number | null; now: Date; config: C }): P;
  /**
   * What the data itself says is wrong at its source (AI usage: the quota API failed): shown in the card's error line,
   * the data is still drawn, `status.error.code` is `FAULT`. null when nothing is wrong.
   */
  fault?(data: P, ctx: { config: C }): string | null;
  /**
   * Shared between instances of the same plugin with the same key. Default true; always false when the plugin has no `storage`.
   * A function decides by config: false for a request carrying a secret, because the secret's stand-in is the same for every token.
   */
  shared?: boolean | ((config: C) => boolean);
}

export interface LoadCtx<C, P> {
  config: C;
  /** host.fetch carrying this run's `fresh` and `signal`. Helper functions must take it as a parameter. */
  fetch: GlyxHost["fetch"];
  fetchJson: GlyxHost["fetchJson"];
  /** The previous data of this key (with `each`: of this part), to fetch what is missing. */
  prev: P | null;
  /** With `each`: the part being fetched. */
  part?: { key: string; [k: string]: unknown };
  /** `def.view()` at the time this run's key was computed. */
  view: unknown;
  reason: RefreshReason;
  fresh: boolean;
  /**
   * Aborted when the key changes, when the lease runs out (5.2.5) or after 90 s. `ctx.fetch` called after the abort throws `ABORTED`;
   * a request in flight cannot be stopped (host.fetch has no way to cancel), but the SDK drops the result of an aborted load.
   */
  signal: AbortSignal;
}

declare const LOAD_RESULT: unique symbol;
/** Made by `host.partial(data, message)` and `host.reject(message)`; the plugin does not build it itself. */
export interface LoadResult<P> {
  readonly [LOAD_RESULT]: true;
  data?: P;
  /** "partial": used, but status.error records a minor error. "reject": not as good as the old, keep the old, count as an error. */
  quality: "partial" | "reject";
  error: string;
}

export type Duration = string;   // "30s", "10m", "1h", "1d", "30d"
export type HostSource = "system" | "keys" | "aiUsage" | "clock";
export type SourceDefs<C> = Record<string, SourceDef<C, any, any>>;
export type WidgetRoute = { name: string; params: unknown } | null;
```

There is no `remember` (the number of old keys kept per instance, designed in the draft): the host already keeps an old key's entry in the cache file until no frame uses it **and** it is past `keep`, so going back to a recently used key draws at once from `peek` (12.5).

#### 4.3.1 Semantics

- `load` returning `P` means "full". Throwing means failure; the host keeps the old data if it is still within `keep`.
- `host.partial(data, message)` is for a source **not** split into parts that got only part of its data: the new data replaces the old, `status.error` records `message`, the dot is green. With `each`, each part succeeds or fails on its own; "3/5 feeds fetched" is the merged status `PARTIAL` (4.2), replacing RSS's hand-written `notice` (`plugins/glyx.rss/main.js:1008-1011`).
- `host.reject(message)` is for "the id list was fetched but every item failed" (HN, `plugins/glyx.hackernews/main.js:182`): the host keeps the old data and counts it as an error.
- With `each`, the host calls `load` per part (at most 6 in parallel) and stores each part. A failed part keeps the old data of **that part**. `data` is `{ [partKey]: P }`. Adding a Markets symbol fetches only that symbol (as in widget-architecture.md §8 line 278).
- Data must be JSON. Dates are stored as ms numbers or ISO strings. `trim` runs before storing. A cache entry over 512 KB after `trim` is refused with `TOO_LARGE`, written to the log, and the data is still used in the session.

#### 4.3.2 Keys and cache

- Cache key: `(plugin, source name, sha256(normalised JSON of key(config, ctx)))[:16]`, plus `partKey` with `each`. The 128-byte limit is gone (V7).
- With `each`, the default `key` is empty: a part's cache key is `(plugin, source, hash(""), partKey)`, so changing an option used only when drawing (RSS's `mute`, `limit`) does not change the key. The plugin sets `key` when the config changes the **content** of every part (Markets: `key: (c) => c.range`).
- `shared: true` (default): two instances of the same plugin with the same key use one cache entry and one `load`. A duplicated instance draws at once.
- Old keys stay in the cache (until no instance uses them and they are past `keep`): switching HN tabs `top → new → top` draws `top` at once from the cache (there is no `remember`, 4.3).
- The cache is cleaned when no instance uses a key **and** it is past `keep`, or when `data\cache\<plugin>.json` goes over 4 MB (oldest first).

#### 4.3.3 Several sources

**[round 5]** `sources: { list: {...}, detail: {...} }`. `render` receives `sources.list.data`. Each source has its own schedule in `svc/source.rs` (5.2.2); the widget instance's `refresh:` applies only to the first source, the others follow their own `every`. A panel's source can be keyed by `route.params`: `key: (config, { route }) => route?.params?.symbol`; changing the route only recomputes the key (reason `route`, 5.2.2) and does not reload a source whose key did not change. A source keyed by view reads `ctx.view` (Vocab: the level chosen in the panel, 7.2), and the plugin calls `invalidate("view")` when that view changes. A source whose `key` returns `null` does not run (panel not open yet).

#### 4.3.4 Sources supplied by the host

| `from` | The host does | `args` | `data` | Replaces |
|---|---|---|---|---|
| `"system"` | One shared sampler, on a steady beat by period (4.3; System's manifest: 5 s, minimum 2 s), keeps a `history` ring buffer in the host's cache | `{ history: { window: "5m", max: 60 } }` | `{ now: SystemSnapshot, history: [{t, cpu, ram, rx, tx, bat}] }` (`now.net`, `now.battery`: Network, Battery) | `host.system()` + System's self-recorded history (`plugins/glyx.system/main.js:122-142`); ends the CPU% skew from several instances asking (`src-tauri/src/svc/system.rs:27-30`) |
| `"keys"` | Pushes while typing (every second) and at midnight; counts go in 15 s steps: the running step is not counted, each plugin reads once per step (`svc/keys.rs` `STEP_SECS`), so the page cannot know when a key was pressed | `({ now }) => ({ since: midnight(now) })` | `KeysSnapshot` | `host.keys()` on each 1 s refresh (`plugins/glyx.keys/main.js`) |
| `"aiUsage"` | As `svc/ai_usage/` caches today (10 s / 5 min / 15 s when fresh, `src-tauri/src/svc/ai_usage/mod.rs:26-29`) | `(config) => ({ tzOffsetMinutes, budget5h, budget7d })` | `AiUsageSnapshot` | `host.aiUsage()` + the `last` cache |
| `"clock"` | Fetches nothing, only supplies `now` by `tick` | – | null | – |

A host source needs no `load` and runs even when there is no frame (section 5.1.4). On each host push, `onData` runs in every frame with that key, with `runner` true in exactly one frame (the first frame the host saw for the key, moving to another frame when it closes). The period of `system` follows the precedence in 4.3 (the instance's `refresh:`, then `manifest.refresh`), so the plugin does not set `every`. Permissions are as before: `system`, `keys`, `ai.usage` in the manifest.

### 4.4 State

State can be used outside `host.widget` too (rounds 1–2, section 12), so a plugin can move over gradually without rewriting its drawing:

```ts
/**
 * Handle of a state declared in the manifest, loaded and migrated when the promise resolves.
 * `key`: the computed storage key (state with the pattern "todo:*"). When the key changes (To-do changes `list`), call host.state again with the new key;
 * the old handle keeps running for the old key, call `close()` to stop listening.
 */
state<T>(name: string, opts?: { key?: string; default?: T | (() => T); migrate?: StateDef<WidgetConfig, T>["migrate"]; legacy?: StateDef<WidgetConfig, T>["legacy"] }): Promise<StateHandle<T> & { close(): void }>;
```

Example of use in 7.4 (To-do, round 2).

A state declaring `"shape": "table"` with `fields` is a **table**: a map of rows whose fields have declared types; the host checks every write, there are `db.*` (insert, update, delete, query) and `host.db(name)`, and Settings opens it to view, edit, export and import CSV. See [data-tables.md](data-tables.en.md).

```ts
export type StateShape = Record<string, unknown>;

/** The declaration part, only in manifest.state (JSON). There is no declaration in code (4.8). */
export interface StateDecl {
  scope: "widget" | "plugin";
  kind: "user" | "state" | "cache";
  /**
   * The shape of the value, which decides the merge:
   *  "value": replace the whole value (default);
   *  "map":   an object key → value, merged per entry, null deletes the entry; the host records each entry's time;
   *  "set":   a set of strings/numbers, add/remove operations;
   *  "list":  an array of objects with an `id`, insert/update/remove/move operations by id.
   */
  shape?: "value" | "map" | "set" | "list";
  // The manifest also has "key": a key pattern ("todo:*"); in code `key` is a function (StateDef.key), so it is not here.
  /** Data version. Increase it when the shape changes (a shape change changes the key, 5.3.3); migrate runs before the first draw. */
  version?: number;
  /** "map"/"set"/"list": drop entries older than this (by the time the host recorded). */
  maxAge?: Duration;
  /** "map"/"set"/"list": keep at most this many entries, newest first. */
  max?: number;
  /** "map": when two writes hit the same entry, keep the larger value by this field (Releases). Also applies on bundle import (9.4). */
  keepMax?: string;
  /** Name shown in Settings. */
  label?: LocalText;
  /** Count line shown in Settings, {n} is the number of entries: { en: "{n} words known", vi: "{n} từ đã thuộc" }. */
  count?: LocalText;
  /** When duplicating a widget: copy widget-scope state to the new instance (default false: start from default). Since round 8 (12.8). */
  copyOnDuplicate?: boolean;
}

/**
 * The code part, for a name present in manifest.state: only `default` and the functions. A name not in the manifest
 * makes every call to it fail with `UNDECLARED` (4.8, 4.9).
 */
export interface StateDef<C, T> {
  /** The value when nothing is stored yet. A function runs once and the result is stored (random seed). */
  default: T | (() => T);
  /**
   * Storage key, by config. Defaults to the state's name. Returns a string, for example `todo:${config.list}`; compute it **exactly as the old code
   * did** when declaring over an old key (including `.trim()`). The manifest declares the matching pattern ("todo:*") so Settings can list it.
   */
  key?: (config: C) => string;
  migrate?(old: unknown, from: number, ctx: { config: C; legacy(key: string): Promise<unknown> }): T | Promise<T>;
  /**
   * Old key(s) to read once when the state is still empty (moving from the old storage, section 9.3). A string may contain `{id}` (the instance id).
   * Read through `state.legacy`, which allows keys up to 4096 bytes, never writes, never deletes. An outer array: tried in order, take the first key
   * with a value, `migrate(value, 0, ctx)`. A function returning `string[]`: read every key at once, `migrate` receives
   * `{ [key]: value }` of the keys that have a value (Monitor: `(c) => c.targets.map((t) => `history:${t.url}`)`).
   */
  legacy?: string | ((config: C) => string | string[]) | Array<string | ((config: C) => string)>;
  /** "map"/"set"/"list": the time (ms) of an entry without `@at` (old data), for trimming by `maxAge`/`max` (5.3.6). */
  atOf?(item: unknown, id: string): number | null;
}

export type LocalText = string | { en: string; vi?: string; [lang: string]: string | undefined };

export interface StateHandle<T> {
  /** The current value, synchronous: the host's `base` with the pending operations applied on top (4.4.1). Loaded before the first draw. */
  readonly value: T;
  /** The key's write version number (of `base`), increased on every write on the host, never decreased. */
  readonly rev: number;
  /** The real storage key (after `key(config)`), for debugging. */
  readonly storageKey: string;
  get(): Promise<T>;
  /** Replaces the whole value. */
  set(value: T): Promise<void>;
  /**
   * Merges on the host (JSON Merge Patch, RFC 7386): objects merge recursively, null deletes a field, arrays are replaced.
   * With shape "map": { k: v } sets an entry, { k: null } deletes an entry.
   */
  patch(p: Partial<T> | Record<string, unknown>): Promise<void>;
  /** "set": add/remove elements. "list": operations by id. Atomic, applied to the stored value. */
  ops(ops: StateOp[]): Promise<void>;
  /** Read–modify–write with a version check: fn runs on the newest value, retried up to 5 times on CONFLICT. */
  update(fn: (current: T) => T): Promise<void>;
  delete(): Promise<void>;          // back to default; rev still increases
  /**
   * Listens for changes (all frames). Not needed inside host.widget: render runs by itself with changed "state.<name>".
   * `by` is computed by the SDK from the event's `{instance, frame}` (5.3.5); `"sync"` when the change came from another
   * computer of the user, and `device` is that computer (sync.md §11.3).
   */
  onChange(cb: (value: T, info: { rev: number; by: StateChangeBy; device?: { id: string; name: string } | null }) => void): () => void;
  /**
   * A state declaring `"sync": "device"` (each computer keeps its own copy, sync.md §6.1, §11.2): the copy of every computer, this computer
   * first (`me`, its value is `value`). Read only; [] for every other state; one element while sync is not turned on.
   */
  readonly devices: { id: string; name: string; me: boolean; value: T | null; at: number | null }[];
  /** Stops listening (the handle of a key the page no longer shows). */
  close(): void;
}

export type StateChangeBy = "self" | "widget" | "panel" | "other" | "host" | "sync";

export type StateOp =
  | { op: "add"; values: Array<string | number> }                 // set
  | { op: "remove"; values: Array<string | number> }              // set
  | { op: "insert"; item: { id: string; [field: string]: unknown }; at?: number | "start" | "end" | { after: string } }  // list; id already there: does nothing
  | { op: "update"; id: string; patch: Record<string, unknown> }  // list; shallow Merge Patch: null deletes a field
  | { op: "remove"; ids: string[] }                               // list
  | { op: "move"; id: string; to: number | "start" | "end" | { after: string } };   // list

export type StateHandles<S extends StateShape> = { readonly [K in keyof S]: StateHandle<S[K]> };
```

`insert` with an `id` already in the list does nothing (the old entry keeps its place and content), so pressing "Read later" twice does not duplicate the entry, and the invariant "one id, one entry" that `update`, `remove`, `move` rely on always holds. To replace the content, use `update`. `at` defaults to `"end"`.

#### 4.4.1 Write semantics

| Operation | The host does, under the plugin's lock | When to use |
|---|---|---|
| `set(v)` | replaces the value, `rev += 1` | small values, one writer (card position) |
| `patch(p)` | reads the stored copy, Merge Patch, trims by `maxAge`/`max`, writes | maps of marks (RSS `hidden`), nested settings |
| `ops([...])` | applies each operation to the stored copy; an operation that cannot apply (missing id) is skipped, no error | sets (Vocab `known`), lists with ids (To-do) |
| `update(fn)` | SDK: reads `{value, rev}` → `fn` → `state.cas(rev, value)`; the host refuses with `CONFLICT` if `rev` changed; the SDK retries up to 5 times | merge rules the host does not have (for example merging two lists by content); Releases' "only forward" uses `keepMax` |
| `host.states.write([{ state, set / cas + rev / patch / ops / delete }, …])` | several states of the plugin under one hold of the lock and one save, all or nothing (`state.write`, at most 32, each key once, no `cache`); other computers receive them together (sync.md §7.10) | a note's body and the index that names it (Notes, at every save: the body with `cas` plus `rev`, as `update`) |

Guarantees:

- Every write on a plugin goes through one `Mutex` (like `Storage::with` today, `storage.rs:76-88`), so two frames never interleave between read and write.
- **`base` and `pending`.** For each state the SDK keeps `base` (the value the host confirmed, with the highest `(epoch, rev)` seen) and `pending`, the list of operations sent without a reply yet. The displayed value (`value`) = `pending` applied in order on top of `base`. A new operation is added to `pending` and drawn at once (optimistically, `changed: ["state.<name>"]`). Every value from the host, whether a reply or a `glyx:state` event from another frame, only replaces `base` and then re-applies `pending`; since replies and app events travel on two channels with no order between them (`plugin_call` is an async command, `bridge.rs:118`), op1's event arriving before op2's reply does not make op2 vanish. The reply to an operation removes it from `pending`. A failed operation is removed from `pending`, the SDK redraws, rejects to the plugin's `catch`, and reports it itself on the card's error line (`wrote` in `sdk/glyx-sdk.js`; it does not swallow errors as `glyx-sdk.js:581` did), for **every** error code, because most plugins swallow the rejection: `READ_ONLY`, `QUOTA_EXCEEDED`, `TOO_LARGE`, `STALE_CODE` show the host's sentence as it is; `INTERNAL` (disk error) and codes unknown to the SDK show "Could not save (the host's sentence). Your last change was not kept." / "Không lưu được (…). Thay đổi vừa rồi chưa được giữ lại."; `TIMEOUT`, `CONFLICT`, `BAD_ARGS`, `UNDECLARED`, `PERMISSION_DENIED` show that sentence without the host's sentence (that one is meant for plugin authors). A `CONFLICT` that is retried reports nothing (the first four tries of `update`, the first value another page saved first); only an `update` that gives up reports, and an `update` that cannot read the stored copy reports too. The report line is kept per state (name + key): it goes away when a later write of **that same state** succeeds or the host replaces that state's value (`by: "host"`), not because of a write to another state; the card shows the newest line still standing. A refused `host.storage.set`/`delete` (old API) reports the same way, per key; `host.cache.set` does not (the data can be rebuilt, it is only logged once).
- **Order.** The operations of **one** frame reach the host in the order sent. The queue sits in the **shell** (`answer`, `src/main.js:1307`): the SDK gives each write a `seq` and sends it at once without waiting for the reply; the shell passes them to Rust in order of that frame's `seq`. The shell's queue survives the iframe being removed (page change `main.js:369`, variant or preview change `main.js:1342-1348`, reload when the plugin changes), so a write that has left the iframe is not lost; only a write the shell has not received is lost. Between frames, the order is the order the host receives them.
- **`rev` never decreases.** `delete`, *Reset*, *Delete all*, importing a bundle, restoring a backup all write `rev = old rev + 1`. The rev is kept in `@meta.rev` even when the key has been deleted. Deleting the whole file (*Delete all*, `Storage::clear`, `storage.rs:68-74`) keeps `@meta`, or writes a new `@meta.epoch` when it cannot be kept. The SDK compares `(epoch, rev)`: a different `epoch` always replaces `base`; with the same `epoch` only a higher rev is taken. An event with `by: "host"` always replaces `base`.
- **`v` per write.** Every state write (`set`, `patch`, `ops`, `cas`) carries `v` = the `version` of the caller's declaration (default 1). The host refuses with `STALE_CODE` when `v < @meta.v[key]` and `v` is lower than the `version` of the installed plugin: a frame running old code (installed over, 5.4) cannot write an old-shape value over a migrated key; the shell reloads that frame (once per plugin version, 12.8). A `v` equal to the installed version but still lower than `@meta.v` means a downgraded plugin: `READ_ONLY` (9.5). A write through the old `storage.*` into a declared key carries `v = 1`.
- `keepMax: "date"` on `shape: "map"`: when patching an existing entry, the host keeps the value with the larger `date`. Releases uses `{ [repo]: { tag, date } }` and drops `inTurn`.

#### 4.4.2 On disk

| State | Key in the file | File |
|---|---|---|
| `scope: "plugin"`, default `key` | `<name>` (for example `hidden`) | `data/<plugin>.json` |
| `scope: "plugin"`, `key(config)` | the value of `key` (for example `todo:Việc nhà`, `known:en`) | `data/<plugin>.json` |
| `scope: "widget"` | `@w/<id>/<name or key>` | `data/<plugin>.json` |
| `kind: "cache"` | as above (`scope: "widget"` is also `@w/<id>/…`) | `cache/<plugin>.json` |
| time of each entry (`map`/`set`/`list`) | `@at/<key>` = `{ entry: ms }` (widget key: `@at/@w/<id>/<k>`) | the same file as the key |
| version, rev, declaration | `@meta` = `{ format, epoch, v: {key: n}, rev: {key: n}, seen: {key: {instance, at}}, migrated: {key: [id…]}, decl: <manifest.state at write time>, plugin: <version> }` | `data/<plugin>.json` |

A state key **is the same as the old storage key** when the value keeps its shape (`hidden`, `opened`, `todo:<list>`, `known:<language>`). Moving to the new model often needs no data copy: the declaration only describes what is there. The key must be computed **exactly as the old code computed it** (To-do: `(list || "default").trim()`, `plugins/glyx.todo/main.js:312`). A state that **changes shape** is stored under a new key, reads the old key once through `legacy` and leaves the old key alone (5.3.3, 9.5). `@meta.decl` keeps a snapshot of the declaration so Settings can read it even after the plugin is uninstalled (section 5.4).

### 4.5 Effects and glance

```ts
export interface DataEffectArgs<C, D, S extends StateShape> {
  data: D;                  // with `each`: every part present, `{ [partKey]: P }`
  prev: D | null;           // the previous data of the same key (same shape as data)
  config: C;
  state: StateHandles<S>;
  source: string;           // source name
  part?: string;            // with `each`: the part just `put` or `fail`
  mode: "card" | "panel" | "headless";
  /** With `each`: true when every part of this claim has `put` or `fail`. Without `each`: always true. */
  complete: boolean;
  /** true in exactly one frame per load (the frame that ran load), or per host push (4.3.4). Use it for notify. */
  runner: boolean;
}

export interface TickEffectArgs<C, D, S extends StateShape> {
  now: Date; unit: TickUnit; data: D | null; config: C; state: StateHandles<S>; variant: string | null;
  /** true in exactly one frame of the instance (card, then headless, then panel): work that must run once per tick. */
  runner: boolean;
}

export interface AlarmEffectArgs<C, D, S extends StateShape> {
  /** The alarm's name (`host.alarm.set(name, at, …)`) and its set time `at` (epoch ms). */
  name: string; at: number;
  now: Date; data: D | null; config: C; state: StateHandles<S>; variant: string | null;
  runner: boolean;
}

export interface StateEffectArgs<C, D, S extends StateShape> {
  name: keyof S & string;
  value: unknown;
  prev: unknown;
  by: StateChangeBy;
  config: C;
  state: StateHandles<S>;
}

// In the d.ts, the parameters of onTick, onAlarm, onState and glance are written inline in WidgetDef; the names here are only for reading.
export interface GlanceArgs<C, D, S extends StateShape> {
  data: D | null; status: SourceStatus; config: C; state: StateHandles<S>; now: Date; variant: string | null;
  /** Glance does not run in the panel. */
  mode: "card" | "headless";
  /** `def.icons` passed through host.label.svg (System: `icons.cpu`, `icons.ram`). */
  icons: Record<string, string>;
}
```

- `onData` runs once per frame for each successful load (with `each`: per part), and for each push of a host source, **after** the state has been updated and **before** that round's render. State written in `onData` is merged into the same draw. Work that needs **every** part (seeding RSS's `seen`) goes after `if (complete)`.
- Notify, and all work that must run exactly once per check (Monitor down/up, AI over a threshold, System's CPU warning), goes in `onData` after `if (runner)`, not in `render`: render is skipped when the frame is hidden or headless.
- `onTick` runs on each `tick` in every frame, including headless and while the window is hidden (tick from the host, 5.1.4). State written by the clock (Vocab's new day, rotating the card; Timer running out) goes here, after `if (runner)`.
- `glance` is pure and synchronous: no DOM, no await. SVG needed for glance is declared in `def.icons`. The SDK compares the JSON with the previous one and only sends it when it differs (replacing the hand-written key comparison of Clock, `plugins/glyx.clock/main.js:143-151`, and RSS, `plugins/glyx.rss/main.js:876-878`). The SDK calls `glance` after every change of data, state or `now`, even when it does not draw. `Label.text` is at most 4 characters (`sdk/glyx-sdk.d.ts:111`): a short number in `text`, the rest in `sub`, `progress`, `tooltip`.

### 4.6 Guarantees about drawing

1. **The start gate.** The SDK has a gate: `ready` → `config` (one round trip, `bridge.rs:129`; `context` does not carry the config, `src/main.js:1085`) → compute keys → `state.load` + `source.peek` in parallel → `migrate`/`legacy` → first render → the gate opens. Every `refresh` arriving before the gate opens, including the `init` the shell sends right inside the `ready` handler (`src/main.js:1235`, `src/panel.js:51`, `src/lab.js:209`), is held, merged by `WEIGHT` (`glyx-sdk.js:53`), and only runs `claim` after the first render. `onData`, `onState`, `onTick` and the handlers of `items.on`/`actions.on` never run before the gate opens (handlers arriving early are held and then run in order), so nothing sees `state.X.value` as the default while the real value has not loaded.
2. **Draw the first time as soon as possible.** Nothing in the gate waits on the network: `config`, `state.load`, `source.peek` all read from the host.
3. **Batching.** `schedule(c)` gathers changes with a microtask: all changes in the same task are merged, `changed` is their union. After gathering, the SDK **always** calls `glance`, sends `setStatus` and runs effects; only `render` waits for `requestAnimationFrame`, and only when `mode !== "headless"` and `document.visibilityState === "visible"` (rAF does not run in a `display:none` iframe or when the window is minimised). Render never runs nested. When render throws, the SDK logs it, `setStatus("error", "render: …")`, and it still runs next time.
4. **`hold()`** true makes the SDK hold changes and draw when `hold()` becomes false (checked again on `focusout`, `pointerup`, `keyup`, at most 30 s). To-do no longer does `if (!editing()) render()` itself (`plugins/glyx.todo/main.js:78, 84`).
5. **Hidden means no drawing.** A headless frame, `document.visibilityState === "hidden"`, or `context.visible === false` (a hidden member of a stack): the SDK does not call `render`, but still calls `glance`, `onData`, `onTick`. When shown again, it draws once with the accumulated `changed`.
6. **`now`** changes by `tick` (aligned to the start of the unit). `changed` contains `"now"`; render should only change the time-dependent parts (age "35m"). The SDK does not draw for `now` when there is no `tick`.

### 4.7 Declaration in the manifest

The host and Settings need to know the state **without running the plugin**: to show labels and counts, back up the right kind, clean up the right places. So state is declared in `manifest.json`; the code only adds functions (`default` as a function, `key`, `migrate`).

```json
{
  "id": "glyx.rss",
  "apiVersion": 2,
  "permissions": { "net": ["*"], "storage": true },
  "state": {
    "saved":  { "scope": "plugin", "kind": "user",  "shape": "map", "label": { "en": "Saved stories", "vi": "Tin đã lưu" }, "count": { "en": "{n} saved", "vi": "{n} tin đã lưu" } },
    "later":  { "scope": "plugin", "kind": "user",  "shape": "list", "label": { "en": "Read later", "vi": "Đọc sau" }, "count": { "en": "{n} to read", "vi": "{n} tin chờ đọc" } },
    "hidden": { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "max": 400, "label": { "en": "Hidden stories", "vi": "Tin đã ẩn" } },
    "opened": { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "max": 400, "label": { "en": "Opened stories", "vi": "Tin đã mở" } },
    "seen":   { "scope": "widget", "kind": "state", "key": "seen2", "version": 2 },
    "page":   { "scope": "widget", "kind": "state" }
  },
  "obsolete": ["layout:*", "seen:*", "@w/*/seen"],
  "formerly": []
}
```

`seen` changes shape (from `{feeds, keys}` with full URLs to `{feeds, keys}` hashed, 7.1), so it is stored under the new key `@w/<id>/seen2` and reads the old `@w/<id>/seen` once through `legacy` (5.3.3).

Vocab, with keys from parameters. `pack.id` is `config.language` itself (`packages/cleon.vocab/main.js:92`), and the level is `${language}/${system}-${level}` (`levelKey`, `main.js:87`), for example `en/cefr-b1`:

```json
"state": {
  "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "version": 1,
             "label": { "en": "Known words", "vi": "Từ đã thuộc" }, "count": { "en": "{n} words known", "vi": "{n} từ đã thuộc" } },
  "learning": { "scope": "plugin", "kind": "user", "shape": "set", "key": "learning:*",
             "label": { "en": "Learning", "vi": "Đang học" }, "count": { "en": "{n} learning", "vi": "{n} từ đang học" } },
  "daily": { "scope": "plugin", "kind": "state", "key": "daily:*" },
  "voiceHint": { "scope": "plugin", "kind": "state", "key": "voiceHint:*" },
  "at":   { "scope": "widget", "kind": "state", "key": "at:*" },
  "seed": { "scope": "widget", "kind": "state" }
}
```

Real keys: `known:<language>` and `learning:<language>` (shared by every level of a language, `main.js:184, 193`), `daily:<language>/<system>-<level>` (`main.js:242`), `@w/<id>/at:<language>/<system>-<level>` (`main.js:169`). `"key": "known:*"` is a **pattern** for Settings; the real value is returned by `key(config)` in the code. Settings lists each key matching the pattern as one row ("Known words · English · 63"). `daily` is `state`, not `cache`: it keeps `past` (7 words of the previous days, `main.js:255`) and tomorrow's word is picked next from today's word (`main.js:248`), so deleting it loses the history and changes the word of the day midway.

`"obsolete"`: patterns of old keys the plugin no longer uses; the daily sweep deletes them (9.3). A pattern without a prefix only matches shared keys (plugin scope); per-widget keys must be written out as `@w/*/<pattern>`. A key matching the `legacy` pattern of a declared state is only swept when every widget on the dashboard that has that state (widget scope) has a stored value for it (the host records this in `@meta.migrated` each time `legacy` is read and the state written), or after 90 days. A shared map (plugin scope) where each old key is one of its entries (`history:*` becomes `history`, the entry is the part matched by `*`) keeps the old key until the map has **that entry**, not until the map has a value, because each widget brings over its own entries (12.5). The host never deletes on its own a key that is neither declared nor in `obsolete`.

`"formerly": ["glyx.x-old"]`: the plugin's old ids (section 5.4, V9). The first time the plugin is seen, for each old id that still has `data/<old>.json`: the host **copies** the new plugin's declared keys from the old file to the new file, only the keys the new file does not have yet; it drops the old id's `@cache/` and `@w/` (instance ids changed with the short name, `state.rs:251`). Several plugins may declare the same old id (one plugin split in two); the old file is only deleted when every plugin that declared it has copied it, or is left for Settings › Data to clean. `formerly` is only valid for built-in plugins, or for ids with the same namespace prefix (`acme.*` for `acme.x`); a third-party plugin also needs the user to confirm the first time. For `glyx.ai-usage` (split into Claude and ChatGPT, `src-tauri/src/config.rs:456-490`), both plugins declare `"formerly": ["glyx.ai-usage"]` and both receive `alerts`.

The data widget (`kind: "data"`) keeps `manifest.source` as today (`plugins.rs:67-69`); the host treats it as a `SourceDef` with `key` = the URL and headers with options filled in, `keep: "1d"`. No new field in the manifest of a plugin with a page has the same name `source`.

### 4.8 Manifest checks (`plugins.rs`)

Add `pub state: Map<String, Value>`, `pub obsolete: Vec<String>` and `pub formerly: Vec<String>` to `Manifest` (`plugins.rs:15-80`), all `#[serde(default)]`. `state` is a `Map<String, Value>` and is checked by hand in `check_extras`, because `read_manifest` fails the whole plugin when serde fails (`plugins.rs:531-536`). Like the other issues of `check_extras`, an error here is a **warning** and does not block the plugin (`plugins.rs:521-523`; only id, namespace and apiVersion block, `plugins.rs:512-519`): a wrong state is dropped from the declaration, calls to it fail with `UNDECLARED`, and Diagnostics shows the warning. The test `builtin_manifests_are_clean` (`plugins.rs:553-560`) therefore also checks the `state` block of built-in plugins.

| Rule | Error |
|---|---|
| State name: `^[a-z][A-Za-z0-9_]{0,31}$`, no more than 32 states | `state "X": name must be …` |
| `scope` ∈ `widget`, `plugin`; `kind` ∈ `user`, `state`, `cache` (both required) | `state "X": scope/kind is required` |
| `shape` ∈ `value`, `map`, `set`, `list` | |
| `key`: 1–96 characters, not starting with `@`, at most one `*`; two states **of the same scope** must not have overlapping patterns (`a:*` and `a:b`, or a name equal to the other's pattern): the one declared later is dropped. Different scopes do not collide (`@w/<id>/` separates widget keys) | `state "X" and "Y" overlap` |
| `maxAge`: a duration ≥ `1m`; `max`: 1–10000; only with `map`/`set`/`list` | |
| `kind: "user"` must not have `maxAge` (the host does not delete valuable data on its own) | `state "X": user data cannot expire` |
| `kind` `user` or `state` needs `permissions.storage: true`; `kind: "cache"` with `scope: "plugin"` needs it too (it is a store shared between instances). Only per-widget `cache` and source cache do not (like `host.cache` today, per instance only, `bridge.rs:170-176`) | `state "X" needs the "storage" permission` |
| `version`: integer ≥ 1 | |
| `label`, `count`: a string or `{en, …}` ≤ 80 characters; `count` must have `{n}` | |
| `formerly`: valid ids, not equal to an installed plugin; a third-party plugin only declares ids with the same namespace prefix (4.7) | |

There is no declaration in code. Every state must be in `manifest.state`; `host.widget({state})` and `host.state(name)` only give `default` and the functions. A name not declared (or dropped because it was declared wrongly) is refused by the host with `UNDECLARED` on every `state.*` call (`bridge.rs`, `target`/`declared`). The draft once planned a `state.declare` call so code could declare state itself; it was not built, so the host and Settings always know all the state without running the plugin.

### 4.9 Error codes

| Code | When | |
|---|---|---|
| `QUOTA_EXCEEDED` | a `user`/`state` write goes over 16 MB, after the host has trimmed by `maxAge`/`max` | **[exists]** with a wider meaning |
| `TOO_LARGE` | a declared state value > 1 MB, a cache entry > 512 KB | **[exists]** with a wider meaning |
| `CONFLICT` | `cas` with an old `rev` (the SDK retries by itself in `update`); `widget_restore` when the id is already taken; `config.patch` when `$expect` does not match (6.2) | **[exists]** with a wider meaning |
| `NOT_SAVED` | `config.patch` was not saved because the user pressed *Cancel* (the dialog about losing comments) or the shell has already reported an error; retrying asks again, so the plugin does not retry | **[exists]** |
| `UNDECLARED` | `state.*` with an undeclared name (or one dropped for a wrong declaration, 4.8) | **[exists]** |
| `READ_ONLY` | the data folder is being moved, or the default folder is in use in place of the chosen folder (section 5.4); or the state was written by a newer version of the plugin (downgraded plugin, 9.5) | **[exists]** |
| `MIGRATE_FAILED` | `migrate` threw; the state keeps the old copy, the widget reports an error, nothing is overwritten | **[exists]** |
| `STALE_CODE` | a write carries a `v` lower than the key's `@meta.v` and lower than the `version` of the installed plugin (a frame running old code, 4.4.1); the shell reloads the frame once per version | **[exists]** |
| `STALE_LEASE` | `source.put`/`source.fail` with a lease that has run out or been replaced (5.2.5); nothing stored, nothing broadcast | **[exists]** |
| `OFFLINE` | no network; `claim` returns `skip` with this code, the host does not burn backoff (5.2.3) | **[exists]** |
| `ABORTED` | `ctx.fetch` called after the load's `signal` was aborted | **[exists]** |
| `PARTIAL` | `status.error` of an `each` source when some part failed but there is still data (4.2), or a source returned `host.partial(data, message)`; green dot, no error strip. Not a thrown error | **[exists]** |
| `FAULT` | `status.error` when `SourceDef.fault(data)` returns a sentence: the data is still drawn, the sentence goes in the card's error line | **[exists]** |
| `REJECTED` | `status.error` when `load` returns `host.reject(message)`: the new data is not used, the old data is kept, counted as an error | **[exists]** |
| `OCCUPIED` | does not reach plugins: Settings' `storage_move` command (moving the config or data folder) when the target folder already has Glyx files; the shell asks whether to use those files (`settings/data.rs`, `src/app-settings.js`) | **[exists]** |

`ErrorCode` in `sdk/glyx-sdk.d.ts` has every code above, plus the general codes (`PERMISSION_DENIED`, `NET_BLOCKED`, `RATE_LIMITED`, `BUSY`, `NO_GESTURE`, ...); the host may add codes later, so a plugin compares against the codes it handles and treats any other code as an error. `RefreshReason` adds `"resume" | "retry" | "route"` (5.2.2).

The shell stops some calls before they reach the host (`src/frame-calls.js`, `src/ask-limits.js`, `src/screen-calls.js`):

- `toast`, `confirm`, and `openUrl`/`commands.run` without a user gesture: each page has only one question at a time (`BUSY`), and the number of questions per minute is limited (`RATE_LIMITED`). This applies in every frame, including a mini app's own window.
- `openPanel` only opens from a card someone can see, after a click or key press in that card; the SDK sends `gesture` as with `openUrl`.
- Preview cards (Add widget, the size tiles in widget settings, Widget lab) return `UNSUPPORTED` for `openUrl`, `commands.run` and `card.add`: the user has not added that widget yet.
- The answer to a call goes only to the page that made it; a reloaded page (variant change, *Reload*, `STALE_CODE`) does not receive answers meant for the previous page, because call numbers count again from 1 on each load.

The context sent to a card has `pet` (true while the pet is drawn on the dashboard); the SDK only sends the pointer position then.

### 4.10 Feature probing, and a few APIs outside `host.widget`

`host.supports(name)` returns true when the running SDK has that feature (`FEATURES` at the top of `sdk/glyx-sdk.js`). A plugin probes before using a feature an older Glyx does not have:

| Group | Names |
|---|---|
| Data and state | `widget`, `source`, `source.each`, `source.shared`, `sources`, `source.host`, `revive`, `state`, `state.ops`, `state.cas`, `state.collection`, `state.atOf`, `storage.widget`, `cache`, `hash`, `alarm`, `packs` |
| Drawing, size, rhythm | `card`, `size`, `parts`, `measure`, `tick`, `locale`, `glance`, `presence`, `animate` (`host.animateChanges`), `headless`, `visibility` (`host.visible`, `host.onVisibility`), `refreshed` (the page reports the result of ↻, widget-architecture.md §13.26) |
| Header, menu, dialogs | `actions`, `actions.choose` (`host.actions.choose`: picks the value of a choice/toggle as the user would), `panel`, `items`, `toast`, `confirm`, `clipboard`, `drop`, `config.patch`, `config.patch.list` |
| Packs, mini apps, pet | `app` (`host.openApp`), `pet`, `emit`, `share`, `commands`, `commands.run`, `video`, `celebrate` (`host.celebrate`: a burst of the skin's symbols flies over the card) |
| Other | `strings` (`host.strings(table)`: returns `T(key, vars)`, the page's text by key with `{name}` replaced by `vars.name`); `el` (`host.el(tag, className, ...children)`: a new element, children are elements or text, `null` and `""` dropped); `disposers`: every `on…` of the host returns a function to stop listening; `ambient`: `host.ambient`, internal for Weather (weather for the skin to draw), not in the d.ts |

**`host.media`** (the `media` permission, `svc/media.rs`, through Windows' media controls): `host.media({ have })` returns the `MediaSnapshot` of what is playing in any app (app, track name, artist, album, state, position, cover art; `have` is the `coverKey` the page already holds, so the host does not send the cover again), or null when no app has a media session. `host.media.command(action)`, where `action` is `"play" | "pause" | "toggle" | "next" | "previous"`, controls that session (`bridge.rs` `media.command`); it returns `false` when there is no session or the app does nothing, `BAD_ARGS` for another action, `PERMISSION_DENIED` without the permission.

---

## 5. Life cycle

### 5.1 One widget instance

#### 5.1.1 Opening a page, in order

| # | Step | Who | Today |
|---|---|---|---|
| 1 | `layout_get` → `renderPage` builds the cards of the open page | shell | **[exists]** `src/main.js:72-83, 324-378` |
| 2 | Create an iframe `sandbox="allow-scripts"` | shell | **[exists]** `main.js:660-693` |
| 3 | The SDK loads, the plugin page calls `host.widget(def)` synchronously at the top of the script | plugin | **[exists]** |
| 4 | `DOMContentLoaded` → the SDK sends `ready` with `{ widget: true, sources: [...], state: [...] }` | SDK | `ready` **[exists]**; the declaration part **not built**: the SDK sends a plain `ready`, declarations go with each call (`state.load`, `source.peek`) |
| 5 | The shell sends `context`, `theme`, then **at once** `refresh "init"`, in the same handler. The SDK holds `init`: the start gate is not open yet (4.6) | shell | **[exists]** `main.js:1229-1235`; panel `panel.js:49-51`; lab `lab.js:207-209` |
| 6 | The SDK calls `config` (one round trip, `bridge.rs:129`), computes the keys of every source and parameterised state | SDK → host | `config` **[exists]** |
| 7 | The SDK calls `state.load` (all state, once) and `source.peek` (the cache of the current key) **in parallel** | SDK → host | **[exists]** |
| 8 | `migrate` the states whose `@meta.v` < `version`; read `legacy` for state that is still empty | SDK | **[exists]** |
| 9 | `render({ first: true, changed: ["init"] })` with cached data (status `from: "cache"`, `stale` by age) or `data: null`; `glance`. The gate opens | SDK | replaces the hand-written `cache.get` |
| 10 | The `init` received in step 5 is released here (with every refresh that arrived while waiting, merged by `WEIGHT`). The SDK asks the host `source.claim(key, "init")` | SDK → host | **[exists]** |
| 11 | The host returns `run` (this frame runs `load`, with a `lease`), `wait` (another frame holds the key), or `skip` (the cache is newer than half a period, do not run) | host | **[exists]** |
| 12 | `run`: `load` → `source.put` (carrying the `lease`) → the host stores the cache, broadcasts `source` to every frame with the same key | SDK → host | |
| 13 | Every frame receives `source` → `onData` → `render({ changed: ["data", "status"] })` → `glance` | SDK | |

Step 11's `skip` is a significant change: opening the app a second time after 1 minute does not reload HN's 30 stories if the period is 15 minutes. The ↻ button (`fresh: true`) never gets `skip`.

#### 5.1.2 Diagram of a first open with a cache

```
shell              SDK (card rss-1)                 host (Rust)                    network
  │ iframe src ──►    │                                 │                              │
  │ ◄── ready ────────│                                 │                              │
  │ context, theme,   │                                 │                              │
  │ refresh "init" ──►│ (init held: gate closed)        │                              │
  │                   │── config ──────────────────────►│                              │
  │                   │◄── {feeds…} ────────────────────│ computes keys                │
  │                   │── state.load([hidden,opened,…])►│                              │
  │                   │── source.peek(stories, k1) ────►│                              │
  │                   │◄── {hidden:{…}, rev…} ──────────│                              │
  │                   │◄── {data, at: 08:10} ───────────│                              │
  │                   │ render(first, from:"cache", stale:true); gate open; init out   │
  │                   │── source.claim(stories,k1,init)►│ (nobody holds k1)            │
  │                   │◄── run, lease L1 ───────────────│ holds k1 for frame f7, 90 s  │
  │                   │ load({fetch}) ──────────────────┼── fetch × 5 feeds ──────────►│
  │                   │                                 │◄─────────────────────────────│
  │                   │── source.put(k1, L1, data) ────►│ stores cache, frees hold     │
  │ ◄─────────────────┼─── event source(k1) ────────────│ sends to rss-1, rss-3 (k1)   │
  │                   │ onData → render(changed:[data,status])                         │
```

#### 5.1.3 Closing and opening again

- Page change: the card is removed, the iframe is gone (`main.js:366-370`). The shell calls `frame_closed {frame}` (8.4) so the host releases that frame's holds. Nothing has to be saved: the state is already on the host, writes that left the iframe sit in the shell's queue (4.4.1), the view belongs to the session.
- Opening the page again: as 5.1.1 from step 2. Plugin state changed meanwhile (written by another instance) is read in step 7.
- `reuse()` keeps the iframe when `src` and the variant do not change (`main.js:381-397`). Config changes: the shell sends `refresh "config"` as today (`main.js:394`). `config` does **not** go through the `runRefresh` queue (`glyx-sdk.js:57-61`, a running refresh can hold the queue for up to 90 s): the SDK calls `config` at once, recomputes keys, `abort()`s loads whose key changed, `peek`s the new key, draws (cache or `data: null`, never the old key's data), then `claim`s. A running load whose key did not change keeps running. A state whose `key(config)` changed (To-do changes `list`): read the new key, draw with `changed: ["config", "state.items"]`.

#### 5.1.4 Frames not shown

| Case | Today | Proposed |
|---|---|---|
| Widget on another page, with a label route (tray, pill) | no iframe, ticks dropped (`main.js:1098-1100`), the label stands still | the shell builds a **headless frame** (an iframe in a `display:none` area, `mode: "headless"`): no drawing, but still `load`, `onData`, `glance` |
| Widget on another page, no route | does not run | does not run. Its `shared` source may still be refreshed by another instance with the same key. Opening the page draws the cache at once |
| Hidden member of a stack | still runs (`main.js:1151-1153`); `context` only has `stacked` (`main.js:1085`) | still runs, but `tellContext` also sends `visible` (sent again when `showStack` changes the shown member), the SDK sees `context.visible: false` and does not draw |
| Window hidden/minimised | only widgets with a route run (`scheduler.rs:31-33`); the SDK tick stops (`glyx-sdk.js:134`) | as before for sources; a widget with a route and a `tick` gets ticks from the host (`glyx:clock`, section 8.4) so `glance` does not freeze. `glance` does not wait for rAF (4.6), so it is still sent |
| Host sources (`system`, `keys`, `aiUsage`) | – | run in Rust on a schedule, no frame needed. Their `glance` function still needs a headless frame (it is JS) |

Headless frames are built only for widgets with a label route. At most 8 headless frames; beyond that, a warning in Diagnostics.

### 5.2 Sources

#### 5.2.1 States of a source key on the host

```
            peek: no cache                             peek: cache within keep
   ┌──────────┐                                     ┌──────────────┐
   │  EMPTY   │                                     │ CACHED       │ (from:"cache")
   └────┬─────┘                                     └──────┬───────┘
        │ claim → run                                      │ claim → run
        ▼                                                  ▼
   ┌──────────┐   put full/partial   ┌──────────┐   error / reject  ┌──────────────┐
   │ LOADING  │ ───────────────────► │   OK     │ ◄────────────────►│ STALE+ERROR  │
   └────┬─────┘                      └────┬─────┘   put succeeds    └──────┬───────┘
        │ error, no data                  │ past staleAfter               │ past keep
        ▼                                 ▼                               ▼
   ┌──────────┐                      ┌──────────┐                    ┌──────────┐
   │  ERROR   │                      │  STALE   │                    │  ERROR   │ (data: null)
   └──────────┘                      └──────────┘                    └──────────┘
```

Each cache entry: `{ key: <JSON of the key, cut to 512 characters for display>, at, data, error: {code, message, at} | null, fails: n, users: [id…], used: ms }`.

#### 5.2.2 Schedule

| Reason | Origin | The host does with the key | `fresh` |
|---|---|---|---|
"Period" below is the source's real period: the instance's `refresh:` in glyx.yml, if absent then `every`, if absent then `manifest.refresh.default` (4.3).

| Reason | Origin | The host does with the key | `fresh` |
|---|---|---|---|
| `init` | frame ready (`main.js:1235`), panel ready (`panel.js:51`); the SDK releases it after the start gate (4.6) | `skip` if the age < half a period and no error, otherwise `run`. Period "0": `skip` when there is a cache within `keep` | no |
| `interval` | `glyx:tick` from the source schedule (`svc/source.rs`, see below) | `run`, unless another frame ran the same key within half a period (merging several instances) | no |
| `manual` + fresh | ↻, F5, `host.refresh()`, `WidgetHandle.refresh()` | always `run` | yes |
| `manual` not fresh | `host.refresh({fresh:false})` (`glyx-sdk.js:678-683`) | as `init` (`skip` if fresh) | no |
| `config` | `reuse()` sees `configRev` changed (`main.js:394`) | new key: as `init`; unchanged key: does not run, only redraws | no |
| `route` **[new]** | the panel changes route (`panel.js:69-75`, sends `manual` today; changed to `route`) | as `config`: only keys that use `route` and changed are `peek`ed/`claim`ed | no |
| `resume` **[new]** | the computer wakes up, the network comes back, the window is shown again after > a period | `run` the keys older than a period, spread over 0–5 s | no |
| `retry` **[new]** | backoff after an error, reaching `retryAt` | `run` | no |

Today the schedule is per instance and only reads `inst.refresh` (`scheduler.rs:29-47`). Proposed: a **source** schedule in Rust (`svc/source.rs`) keyed by `(plugin, source, keyHash, part?)`, one period per key (the shortest period among the instances using that key), sending `glyx:tick` `{instance, source, reason: "interval" | "retry"}` to one frame using the key, including when `retryAt` is reached. `scheduler.rs` keeps its old role for plugins that do not use `host.widget`. The SDK asks `claim` instead of running straight away, so five RSS instances with the same feed set fetch only once per period. `RefreshReason` adds `"resume" | "retry" | "route"`; old plugins only see the four old reasons (the SDK turns `resume`, `retry` into `interval` and `route` into `manual` when calling `onRefresh`).

#### 5.2.3 Errors, backoff, offline

- `load` throws or returns `reject`: the host keeps the old `data`, records `error`, `fails += 1`. If `now - at` > `keep`, it drops `data` (render receives `null` + the error).
- Retry: 30 s, 1 min, 2 min, 5 min, then by period (never more than the period). `source.fail` returns `{retryAt}`; the source schedule in Rust sends `glyx:tick` `reason: "retry"` at that time (5.2.2). Today a failed widget has to wait out the whole period.
- A `RATE_LIMITED` error (Releases, `plugins/glyx.releases/main.js:135-173`): retry no sooner than `Retry-After` or 15 minutes.
- Offline: the shell listens to `window`'s `online`/`offline` **[new]** and tells Rust with `net_state {online}` (8.4) on each change. Offline, the host returns `skip` for `claim` with `status.error = {code:"OFFLINE"}` and does not burn backoff. `online` → reason `resume`.
- Dot and error strip by the table in 4.2. No plugin writes "Showing the data of" itself any more.

#### 5.2.4 Sleep and wake

Today the scheduler uses tokio's `Instant` (`scheduler.rs:20-47`); after waking, overdue widgets run in the next 1 s round if the clock counts sleep time (not checked on Windows), and the first fetch may hit a connection error (`net.rs:107-108`). Nothing listens for resume, suspend or online.

Proposed:

1. `window.rs` listens for `WM_POWERBROADCAST` (`PBT_APMRESUMEAUTOMATIC`) and sends `glyx:resume`. The scheduler also compares `SystemTime` to know how long it slept.
2. The shell receives `glyx:resume` → waits 3 s (network up) → sends `refresh "resume"` to every running frame.
3. The first error after `resume` is retried after 10 s and does not count toward backoff.
4. The SDK tick already catches up on `visibilitychange` (`glyx-sdk.js:140-145`); add a catch-up on `glyx:resume`.

#### 5.2.5 Several instances, one key

```
rss-1 (feeds A,B)   rss-3 (feeds A,B)   rss-2 (feeds C)          host
   │ claim(kAB, interval) ───────────────────────────────────►    │ holds kAB for frame f1 (lease L1)
   │                  │ claim(kAB, interval) ─────────────────►   │ already held → wait
   │                  │                  │ claim(kC) ──────────►  │ holds kC for frame f2 (lease L2)
   │ put(kAB, L1) ────────────────────────────────────────────►   │ stores; sends source(kAB)
   │◄── source(kAB) ───────────────────────────────────────────── │
   │                  │◄── source(kAB) ────────────────────────── │
```

- Holds are per **frame** (`frame`, 8.4), not per instance: the card and the panel of the same instance are two different holders.
- `source.claim` returns `{decision, lease, startedAt}`; `source.put` and `source.fail` carry the `lease`. The host only accepts a `put` while the `lease` is valid, or when that lease's `startedAt` is newer than the cache entry's `at`. Otherwise it returns `STALE_LEASE`, stores nothing, broadcasts nothing: a late `put` from an old holder (the SDK only stops **waiting** after 90 s, the promise keeps running, `glyx-sdk.js:56-79`) cannot overwrite newer data.
- A hold expires after 90 s (like `REFRESH_LIMIT`, `glyx-sdk.js:56`), or when the holding frame closes (`frame_closed`, 8.4). Then the host sends `glyx:source {key, claimable: true}`; frames that are `wait`ing call `claim` again.
- `onData` runs in both frames, `runner` is true only in `rss-1`.
- The network cache of `net.rs` still merges requests to the same URL (`net.rs:136-147`); the source layer merges at a higher level (the whole `load`, parsing included).

#### 5.2.6 Changing keys

| Situation | Host | Render receives |
|---|---|---|
| Switching HN tabs `top` → `new`, `new` still in the cache (there is no `remember`, 4.3) | `peek(new)`; age < `every` so it does not run | the `data` of `new` at once, `changed: ["config","data"]` |
| Switching to a key never seen before | `peek` empty → `claim` | `data: null`, `loading: true` (skeleton), **never** the old key's data |
| Adding a Markets symbol (`each`) | only the new part `run`s; the old parts are kept | `data` has all the old parts, the new part has `parts[k].loading` |
| An old `load` running when the key changes | `signal.abort()`; the SDK drops the result. If it still `put`s (the load does not check `signal`), the host stores it for the old key only while the lease is valid (5.2.5) | not drawn |

#### 5.2.7 Fresh and the ↻ button

↻, F5 and `host.refresh()` are `manual` with `fresh: true` as today (`glyx-sdk.js:21-25`, `net.rs:20-22`). With a `shared` source, ↻ in one instance refreshes that key for every instance with the same key. With `each`, ↻ refreshes every part. `host.refresh({fresh:false})` (`glyx-sdk.js:678-683`) is `manual` without fresh: `claim` as `init`; if the cache is still fresh, it only redraws.

### 5.3 State

#### 5.3.1 From birth to loss

```
declared ──► nothing yet ──(legacy?)──► read old key, migrate ───┐
                 │ no                                             │
                 ▼                                                ▼
           default (function: run, store)              value + @meta.v = version
                                                                  │
                         set / patch / ops / update (atomic) ◄────┤
                                                                  │
                trim by maxAge/max (on write, and on read at open)┤
                                                                  │
   widget removed (widget scope) ─► trash 7 days ─► deleted        │
   Reset widget / Clear cache / Clear plugin (Settings) ──────────┘
```

#### 5.3.2 Initial value

- Nothing in the file and no `legacy`: `default`. When `default` is a function (Vocab's seed, `packages/cleon.vocab/main.js:715-719`): the SDK runs it and stores it with `cas(rev, …)` using the `rev` that `state.load` just returned for the key (0 when never written, higher when the key has been deleted, because rev never decreases, 4.4.1). Two frames at once: one wins, the other gets `CONFLICT` and reads the stored value again, so every frame has the same seed.
- When `default` is a value, it is not stored: the key does not exist until the first write, as today (`storage.rs:95-97`; test `storage.rs:134-135`).

#### 5.3.3 Versions and migrate

1. The host returns `{value, v, rev}` from `state.load`; `v` comes from `@meta.v[key]`, and is 1 when `@meta.v[key]` is missing, whether or not `@meta` exists (`@meta` may have been created for another key).
2. `v < version`: the SDK calls `migrate(value, v, ctx)` and then `cas(rev, value, version)`. `CONFLICT` (another frame already migrated): read again, and do not run `migrate` again if `v` already equals `version`.
3. `migrate` throws: `MIGRATE_FAILED`, the old value stays on disk unchanged, the widget reports an error, render does not run until the plugin is fixed.
4. `v > version` (plugin downgraded): the SDK does not write that state (read only) and logs a warning. See 9.5.
5. A frame running old code writes into a migrated key: the write carries the old `v`, the host refuses with `STALE_CODE` (4.4.1), the shell reloads that frame.
6. **A shape change means a key change.** A state that raises `version` with a value of a new shape (old code would read it wrong) is stored under a new key (convention: add the version number, `seen` → `seen2`), reads the old key once through `legacy` and does **not** write or delete the old key until the `obsolete` sweep (4.7). That way a downgraded Glyx runs the old built-in plugin on the old key in its right shape (9.5), and the host never has to guess which shape a value is in. Raising `version` in place is only for a new shape old code can still read (adding an optional field).

Vocab's word id changes (`pack.renamed`, `packages/cleon.vocab/main.js:180-181`) are **not** a `version` migration: word packs change independently of the plugin, and today's packs have no version number (`packs/en/pack.js` has `format`, `id`, `renamed` but no version field). Keep today's way: apply `renamed` when reading (`renamed(id)`, `main.js:181`), never write it back. To clean old ids out of `known`, add `"version"` to the pack format (and to the pack build script), then the word pack source's `onData` calls `state.known.ops([{op:"remove", values: oldIds}, {op:"add", values: newIds}])` once per pack version (recorded in a new state `packVer:<language>` declared at that time).

#### 5.3.4 Merging

| Shape | Operation | Example | Result |
|---|---|---|---|
| `map` | `patch({c: 3, a: null})` on `{a:1, b:2}` | set c, drop a | `{b:2, c:3}`; `@at.c` = now, `@at.a` deleted |
| `map` + `keepMax:"date"` | `patch({r: {tag:"v1", date: 5}})` on `{r:{tag:"v2",date:9}}` | Releases does not go back | keeps `v2` |
| `set` | `ops([{op:"add", values:["z"]},{op:"remove", values:["x"]}])` on `["x","y"]` | mark as known | `["y","z"]` |
| `list` | `ops([{op:"update", id:"2", patch:{done:true}}])` on `[{id:"1"},{id:"2"}]` | tick a task | `[{id:"1"},{id:"2",done:true}]` |
| `list` | `ops([{op:"insert", item:{id:"3"}, at:"start"}])` | add a task | `[{id:"3"},{id:"1"},{id:"2"}]` |
| `value` | `patch({page: 2})` on `{page:1, extra:0}` | Merge Patch | `{page:2, extra:0}` |

`null` in `patch` always means delete. To store a real `null`, use `set`.

#### 5.3.5 Propagation

Replaces today's `storage` broadcast loop (`main.js:1321-1325`):

```
panel of vocab-1 (f9)    card vocab-1 (f4)    card vocab-2 (other page)   shell                    host
   │ state.ops(known, add w42) ──────────────────────────────────────────► answer(w, frame f9) ──► apply under Mutex
   │                                                                      │◄── {rev: 18, value} ──│
   │◄── reply {rev 18, value} ─────────────────────────────────────────────│                       │
   │                       │◄── event state {known, rev 18, value, instance vocab-1, frame f9} ─│  │
   │                       │ by = "panel" (same instance, other frame); render(changed:["state.known"])
   │                                              (no frame: the next open reads rev 18)           │
```

- Rust only knows the caller by `instance_id` (`bridge.rs:118-125`), and a card and its panel call with the same id (the panel goes through `env.answer(w, …)`, `src/panel.js:64` → `src/main.js:1312`; lab cards of the same size share `lab.id`, `src/lab.js:235`). So the shell gives each iframe (card, panel, headless, lab card) its own `frame` and inserts it into every `plugin_call`; the plugin cannot choose it. Rust sends `glyx:state` with the `{instance, frame}` of the write.
- Receivers: **every** running frame of the plugin: cards in `byId`, the open panel (`src/panel.js`), headless frames. The sending frame too, so every frame takes the same path. Widget lab only receives lab's own (5.4).
- `by` is computed by the **SDK**: same `frame` → `"self"`; same `instance`, different `frame` → `"panel"` (this instance's own panel, or the card when the receiving frame is the panel); another instance → `"widget"`; no `frame` (written by a sweep, import, restore, Settings) → `"host"`; no `frame` and the event carries `sync` (sync just received from another computer, `bridge.rs` `tell_sync`) → `"sync"`, with `info.device`. To the SDK, `"sync"` is taken like `"host"` (replaces `base` whatever the `rev`). An event carrying only `devices` (another computer's copy of a `"sync": "device"` state changed, `tell_copies`) does not touch the value: the page hears `onChange` with the old value and reads `state.devices`. An event carrying only `held` (`tell_held`: what another computer wrote is waiting for the page to merge, because the state declares `"merge": true` or because the data version differs) is handled like `held` when the state is opened: a page with `merge(mine, theirs)` calls it and sends the result with `state.merge` plus `set: true`, otherwise it merges by the import rules (sync.md §11.2).
- An event only replaces `base` (4.4.1): taken when `(epoch, rev)` is newer than `base`, or when `by` is `"host"`. The sending frame has already applied it optimistically and only replaces `base` with the merged value.
- The message carries `value` when ≤ 64 KB; larger, only `{name, key, rev}`, and the SDK calls `state.get`.
- State with `scope: "widget"` is only sent to the frames of the same instance (card + panel + headless).
- Old plugins using `storage.onChange`: the SDK still calls the callback with `key` for every change of a shared key, **except** when `by === "self"` (keeping the old behaviour, `main.js:1324`), but it **does** reach the card of the panel that sent it, and the open panel (fixes V3).

#### 5.3.6 Trimming by `maxAge` and `max`

- On write: after merging, the host drops entries whose `@at` < now − `maxAge`, then keeps the `max` entries with the largest `@at`. As RSS does itself today (`plugins/glyx.rss/main.js:324-339`), but in one place for every plugin.
- **Entries without `@at`.** No map, set or list has `@at` today (RSS `hidden`/`opened`, Vocab `known`, To-do tasks, Monitor history), and neither do values written by an old host after a downgrade. The first time the host loads a key, each entry without `@at` is stamped: by the declaration's `atOf(item, key)` if present and it returns a number (RSS `hidden`/`opened`: the entry's ms value; To-do: `item.at`), otherwise by position in the stored order, newest first: `now − index` ms. A key is never trimmed before it has been loaded and stamped once; the daily sweep skips unstamped keys.
- On read in `state.load`: filter by `maxAge` (without writing), so the value handed out is always right.
- One sweep a day (at app start, after 60 s) writes back the keys that have expired entries.
- With `list`, `@at` is when the entry last changed (insert, or content edit; moving does not count); `max` keeps the newest entries by it (Monitor's history of 30 checks, `plugins/glyx.monitor/main.js:2, 272-280`, does not edit entries, so it is still the insert time). See 12.4: before that it was the insert time, so editing an entry did not go into the bundle.
- `kind: "user"` has no `maxAge` (blocked in 4.8); `max` for `user` is a hard ceiling: a write over it fails with `QUOTA_EXCEEDED` rather than deleting old data.

#### 5.3.7 Quota by kind

| File | Holds | Ceiling | When full |
|---|---|---|---|
| `data/<plugin>/` (one file per key, see below) | `user`, `state`, old undeclared keys, `@meta`, `@at` | 16 MB, one declared state value at most 1 MB | trim `state` by `maxAge`/`max`; still full → `QUOTA_EXCEEDED`, the SDK puts it on the error strip, does not swallow it |
| `cache/<plugin>.json` | source cache, `kind: "cache"`, old `@cache/<id>/` | 4 MB | delete the entries with the oldest `used` until under 3 MB; never fails |
| `trash/<plugin>.json` | `scope: "widget"` state (`user` and `state`) of removed widgets, with their `@at`, `@meta.v`/`@meta.rev`, plus the time | 1 MB | delete the oldest entries without user data; `user` data not yet 7 days old is never deleted because of the ceiling (the trash goes over 1 MB and a warning is logged), because the trash holds its only copy |

Settings shows sizes by kind, by state, by widget (8.7).

**The plugin's folder** (`svc/storage/disk.rs`). A plugin's data is the folder `data/<plugin>/`. The unit on disk is the *group* of a key: the key, `@at/<key>`, `@import/<key>` together with its `rev` and `v` in `@meta`, so the value and the `rev` the page compares are always written together. `_meta.json` holds the rest of `@meta`.

- **Small keys** (group under 4 KB) live together in 32 files `s_NN.json`, chosen by the key's hash: a plugin with thousands of small keys still has only a few dozen files (few files for Defender to scan, little cluster waste).
- **Large keys** have their own file `k_<name>.json` (bytes outside `[a-z0-9.-]` are written `_xx`, so `Note` and `note` are two files on a case-insensitive drive, and no name is a device such as `con`; a name longer than 120 characters goes by hash, `h_<hash>.json`).
- **Large entries** (a map, set, list or `@at` over 64 KB, in its own file) are cut into chunks `<name>~<hash>.json`, named by content and cut where the content decides (map keys, hashes of list elements): editing, adding or removing one entry only changes the chunk holding it. Write order: new chunks, the key's file (listing the chunks), and only then deleting old chunks, so the key's file always points to chunks that exist. Chunks nothing points to (an interrupted save) are cleaned up when the whole folder is read.
- **Each group is written with `at`** (a time that only increases): a save interrupted while a key is moving between its own file and a shared file can leave two copies; the copy with the larger `at` wins and the next save cleans up the other.
- **Writing:** a write only writes the groups of the keys it touches (`edit` records which keys); a small group means rewriting its shared file. Other paths compare every group with the fingerprint of the previous read or write and only write the groups that differ. Each file is written through `.tmp`, `sync_all`, then renamed.
- **Lazy reading:** opening a plugin only reads `_meta.json` and lists the files; a key is read the first time it is needed (`File::ensure`), its shared file read whole. The unread part counts toward the quota by its size on disk. The paths that scan the whole store (Settings, the daily cleanup, the trash, backup) read everything. A plugin no one has used for 10 minutes with nothing waiting to be saved leaves memory (`unload_idle`).
- **Lock per plugin:** each plugin has its own `Mutex` (`Storage::slot`), so one plugin writing does not make another wait; within a plugin it is still one at a time, and the disk write happens inside the lock so that "a failed write of user data changes nothing" still holds. No path takes the lock of the plugin table while holding a plugin's lock; `freeze` takes the table and then every plugin in name order. `adopt` (two plugins) takes them one after the other, never at the same time.
- **One broken file** only loses what it holds (renamed `.damaged`, the next time `.damaged-<time>`, no copy overwrites the previous one): one key, or the small keys of one shared file; a missing chunk loses its key.

No SQLite or embedded DB: the data folder can be a sync folder the user chose (Settings › Folders), where DB files break or conflict easily; backup, bundles and Settings all work per key with JSON. The page still receives a state's whole value: reading part of it (`state.range`, `pick`) needs a change in how the SDK keeps state in the page, not done.

**Moving from one file.** The old file `data/<plugin>.json` is read as before, and the first save writes the whole folder to `data/<plugin>~new/` and then renames it once to `data/<plugin>/`, after which the old file is renamed `<plugin>.json.v2` (kept, Glyx does not delete it). Finding both the folder and the old file at start (a save interrupted between the two steps): the folder wins and the old file is set aside. `~` is not allowed in plugin ids, so a half-done folder is never taken for a plugin's. Going back to an older Glyx: the old version does not see the folder and starts a new file; going up again, the folder wins.

#### 5.3.8 Batched disk writes

Today each `set` rewrites the whole file at once (`storage.rs:27-39`). Monitor writes each target every minute (`plugins/glyx.monitor/main.js:272-280`), System writes its cache every 30 s (`plugins/glyx.system/main.js:134-142`).

Proposed: the in-memory copy changes at once (every read sees the new value); the disk is written after 300 ms without a new write, delayed at most 2 s. `kind: "user"` is written at once (not batched) so it is not lost when the app crashes. The timer lives in a separate flush thread, started in `AppState::new` next to where `Storage` is created (`state.rs:151`), and holds an `Arc<Storage>` (`Storage::new` today only takes a path, `storage.rs:19-21`).

The full-flush points, all of them: `RunEvent::Exit` (`main.rs:117-119`, next to `keys.save()`); before `app.restart()` of the updater (`updater.rs:170`) and of a folder move (`settings/`); before `relocate` (`locations.rs:114`, called from `storage_move`, `settings/`).

#### 5.3.9 Conflicts

| Situation | Result |
|---|---|
| Two frames `ops add` at once | both go in (Mutex) |
| Two frames `patch` the same `map` entry | the later frame wins (or `keepMax`) |
| Two frames `set` the whole value | the later frame wins; use `update` if it needs to read first |
| `update(fn)` hits `CONFLICT` 5 times | throws `CONFLICT`; the plugin shows a toast |
| The panel is editing, the card receives a change | the card redraws; the panel `hold()`s if typing |
| Importing a bundle while a widget is writing | the import runs under the same Mutex; the widget receives `by: "host"` |
| Synced data folder, the other computer writes a key that this computer has no unsaved change in | the copy on disk replaces the copy in memory (value, `rev`, `v`, `@at`); the page receives `by: "host"` |
| The other computer writes a key this computer has changed and not saved yet (a batched write waits up to 2 s, or a failed save) | neither side is dropped: a declared state merges by the import rules (9.4), `value` keeps this computer's; an undeclared key keeps this computer's; `rev` higher than both |
| The other computer deletes a key (file gone, or key gone from the shared file) | deleted here, unless the key has unsaved changes here |
| The other computer does *Delete all* on the plugin (new `epoch` in `_meta.json`) | take the other computer's `epoch` and data, every page receives the values again; unsaved changes here are kept and written under the new `epoch` |
| Two computers write the same file, the sync client leaves a *conflict copy* next to the real file | never read as the key's file; merged in as a key "changed in both places" (an undeclared key: the copy with the newer `at` wins), saved, then renamed `<name>.merged` |
| A file changed outside Glyx but cannot be read yet (the sync client still holds it, not fully downloaded, missing chunks) | what it holds is not read again and not overwritten until it can be read; other keys keep running |

**Synced folder, two computers** (`svc/storage/outside.rs`, `disk/look.rs`). The data folder may be in OneDrive, Dropbox or Syncthing with Glyx running on two computers (Settings › Folders), so files change behind the store's back:

- **Never overwrite what has not been seen.** Each file read or written (`_meta.json`, shared files, a key's own file) is remembered with its size, modification time, the file's number on the drive (file index; inode on other systems) and a fingerprint of its content. A sync client writes the other computer's file alongside and renames it over, so the new file is a different file even when it is given the same old size and time (the client keeps the other computer's time, a FAT drive only keeps 2 s). A write, before changing anything, asks the disk about the files it may replace (the key's shared file and the name of the key's own file: two `stat`s, no directory listing); a file that changed is read again and its changes are taken first, and then the write applies on top. A save never replaces or deletes a file that is no longer on disk as remembered. Reading a key already in memory does not ask the disk.
- **Seen at once, not at the next write.** A watcher (`notify`) on `data\` only marks plugins whose files changed; the flush thread (5.3.8) looks at the marked files again after 200 ms of quiet, under that plugin's lock. Every minute it looks again at the whole folder of the plugins in memory, in case the watcher missed something; if a watcher cannot be set up, every 5 s (if the `data\` folder does not exist yet, the watcher is retried every 5 s). The watcher only reports what changed since it started, so on the very round it was set up, the whole folder is looked at once. The store's own writes get marked too, but looking again only compares the remembered size, time and number: no re-read, no report to pages. A plugin that has left memory (10 minutes unused) is read again on the next use; its page may still show the old value, so the store keeps the revision and fingerprint of each key at the time it left, and when the watcher marks the plugin or the plugin is used again, it reads again and reports to pages exactly the keys that differ (`rev` never decreases, as below).
- **Pages are told** as of a change made by the host (5.3.5, `bridge::tell_host`), outside the plugin's lock, for every declared state whose value or `rev` changed.
- **`rev` never decreases within an `epoch`.** A copy from disk whose `rev` is not higher than the copy here but whose value differs gets a higher `rev` and is written back. A key deleted outside Glyx keeps `rev + 1` in memory (not written down), so the next write goes on from there.
- **A conflict copy** is a `.json` file starting like a store file whose name is not a name the store gives: OneDrive `k_note-MÁY.json`, Dropbox `k_note (MÁY's conflicted copy 2026-11-24).json`, Google Drive `k_note (1).json`, Syncthing `k_note.sync-conflict-….json`, and also an own file whose inner `key` does not match the file name. An all-lowercase computer name (`k_note-laptop.json`) is a valid key file name: such a file next to a known key file is read as soon as the watcher reports it, to learn that it is a copy, without waiting for someone to ask for the key `note-laptop`. Only after merging and saving successfully is it renamed `<name>.merged`; Glyx does not delete it. A copy that cannot be read yet waits. Two copies that cannot be merged (the result goes over the ceiling): keep this computer's copy and leave the other one beside the file, `<name>.unmerged`.
- **`_meta.json` changed outside Glyx:** take the copy on disk (including `epoch` and `format`; a newer `format` means read only from then on, 9.5), keep the keys' `rev`/`v`; the entries this computer has just written but not saved (declarations, `seen`, sweep marks) are put on top and then saved. A missing file: keep the in-memory copy and write it again on the next write.
- **Large values with chunks (5.3.7).** Chunks are named by content, so when this computer edits one part and deletes the old chunk, the other computer's file (which edited another part) may still point to that deleted chunk, and the sync client spreads the deletion. That part the other computer did not edit, and this computer did: the store remembers the chunks it deleted in the session, reads the other computer's file skipping them, and then merges it into the in-memory copy rather than taking it in its place (the same for conflict copies, which are never "newer" than the copy here). Other chunks missing for over 10 minutes (three looks) are skipped the same way. Chunks nothing points to are not cleaned up while a conflict copy is waiting to be merged.
- **Cache and trash** are one file per plugin: a file changed outside Glyx with nothing unsaved here is read again (the `rev` of a `kind: "cache"` state does not decrease), otherwise this computer's copy is written.

Deleting an entry from a set, map or list **spreads** when two computers edit at once: each key records deleted entries with a time (`@meta.gone`), and an entry's time follows the key's clock, not the computer's bare clock (docs/data-safety.md §10). Limits: a file overwritten in place (not through a rename) with exactly the same size and modification time is not noticed; two copies of a key in two places (own file and shared file) are still decided by `at` as in 5.3.7.

### 5.4 Events of a widget instance

| Event | Today | The host does (proposed) | The plugin sees |
|---|---|---|---|
| **Add widget** | writes the smallest `id` not among the **current** ids (`settings.js:369-372`), so the id of a just-removed widget is reused (`state.rs:283-285`) | a new id also skips ids still in `trash/<plugin>.json` (8.3); the id is the key of every `scope:"widget"` state | first open: default; a `shared` source may already have a cache |
| **Duplicate** | new id `<short>-<n>`, does not copy `@w`, `@cache`, secrets (`settings.js:1252-1276`); sends only an `insert` op | the `insert` op also carries `duplicateOf: <original id>` (the shell strips it before writing glyx.yml, 8.3); after saving, Rust copies `@w/<original>/` for states with `copyOnDuplicate`; a `shared` source draws at once | draws at once from the source cache; widget state from default (or the copy) |
| **Move to another page** | pins the id (`settings.js:1294-1295`; `layout-edit.js:888-891`) | as before | the old iframe is gone (`frame_closed`); opening the target page runs 5.1.1 |
| **Remove widget** (drawer, Edit layout Done) | deletes `@w`, `@cache`, secrets at once (`settings/, 209-213`) | pins ids (8.3, in `apply_to_file`); `trash_widget`: `@w/<id>/*` (`user` and `state`), `@at/@w/<id>/*`, their `@meta.v`/`@meta.rev` → `trash/<plugin>.json[id]`; widget keys in `cache/` are deleted; source cache: drop the id from `users`. Toast *Removed "RSS". Undo* 10 s | – |
| **Undo remove** | none (`main.js:1047-1055` only undoes moves and resizes) | `widget_restore` inserts the configuration again with an **explicit** `id` equal to the id in the trash, then `restore_widget` gives back everything moved. Id already taken: returns `CONFLICT` and offers to restore under a new id (prefix `@w/<old>/` → `@w/<new>/`). Secrets: kept 10 s in memory before being deleted from Credential Manager | as opening again |
| **Restore a config backup** | the widget comes back, the data does not; `settings_restore` writes the file directly, does not pin ids, does not clean up (`settings/`) | computes generated ids before and after like every path that replaces the whole file (8.3); a `(plugin,id)` pair that disappears → `trash/`. *Config and data* (8.8): `user` state with `scope:"plugin"` is **merged** by 9.4 (the copy in the backup merges into the current one); `user` state with `scope:"widget"` is given back to ids in the backup that this computer no longer has (or taken from `trash/` if still there) | as opening again, `by: "host"` |
| **Id renumbering** (removing a widget without an id, inserting before it, moving pages, hand edits reordering) | **swaps data** (V6) | `apply_to_file` pins the generated ids that would change, for every widget, on every apply (8.3). Hand edits: the watcher compares before/after; a generated id changed → a Diagnostics warning, **nothing** cleaned up | no swap |
| **Disable widget** (`hidden: true`) | no instance, data kept (`state.rs:329-331`; `settings/`) | as before | – |
| **Config change** | `refresh "config"` (`main.js:394`) | 5.1.3 | `changed: ["config", …]` |
| **Variant change** | reloads the iframe (`main.js:1342-1349, 1368`) | as before; state kept | a new open |
| **Preview in the drawer** | no separate preview frame: `settings_preview` changes the config of the real `rt.instances[id]` (`settings/`) and then `reloadWidget` reloads the card's own iframe (`settings.js:1034-1036`; `main.js:1342-1348`); the real instance writes cache and storage with unsaved options | a draft layer in **Rust**: `settings_preview` sets `Instance.store = Draft` with the draft config, and puts both back on receiving `null`. The draft layer is a per-instance overlay map in `Storage`: `state.*` writes and `source.put` from every frame of that instance go into the overlay, reads fall through to the real store, `glyx:state` events of draft writes only reach that instance's frames. During the preview, the card is `inert` (the user cannot tick or mark on it) and its panel is closed. Closing the drawer, by Save or Cancel: Rust drops the overlay, the shell always `reloadWidget`s the previewed frame so the SDK reads again from the real store; a running frame is never moved from Draft to Real | draws as real; every write during the preview (seeding `seen`, `migrate`, seeds) disappears when the drawer closes |
| **Widget lab, trying sizes in Add widget** | `lab~<plugin>~<hash>` writes real shared keys, and `@cache/lab~…/` is never cleaned up; `lab_open` adds to `rt.lab` and nothing removes it (`bridge.rs:523-571`; `state.rs:235`) | a store of its own **per instance**: an in-memory overlay over the plugin's state, no file; the source cache is read shared but lab's entries are its own, also only in memory; `lab_open` clears both when opened again (12.3). The draft planned `lab/<instance>.json` and a `lab_close` command; neither was built, because several lab cards share one instance | as real |
| **Plugin update** | installed over in place (`import/mod.rs:693-723`), the old iframe keeps running (`main.js:381-382`) while a panel opened afterwards loads the new `src` (`panel.js:18`) | `discover()` compares `manifest.version`; on a change the shell **reloads** every frame of the plugin: cards, the open panel, headless frames, lab cards; the SDK runs `migrate` (5.3.3); `@meta.plugin` = the new version. A leftover old frame that writes gets `STALE_CODE` (4.4.1) | a new open, with migrate |
| **Plugin rename** | the old id's file is orphaned (`config.rs:453-492`) | `formerly` (4.7): **copies** declared keys from `data/<old>.json` to the new file (keys not there yet), for every plugin declaring the same old id; deletes the old file once every plugin has copied; drops the old id's `@cache/`, `@w/` | old data under the new id |
| **Plugin uninstalled** (folder deleted) | the widget is blocked "Plugin … is not installed" (`state.rs:332-336`); data stays | as before; Settings reads `@meta.decl` to show labels and counts; a *Export, then delete* button for `user` | – |
| **Moving the data folder** | copies, writes `location.json`, deletes the old copy, restarts after 400 ms (`locations.rs:114-172`; `settings/`); writes in the meantime land in the old folder and `persist` creates it again (`storage.rs:97`) | flush every batched write, set the store `READ_ONLY`, then copy. Writes refused with `READ_ONLY` in the last 400 ms are lost with the page; a toast warns before the move | `READ_ONLY` |
| **The chosen data folder is gone** | uses the default, warns, two copies drift apart (`locations.rs:57-71`) | the store is `READ_ONLY` until the user chooses: *Retry*, *Use the default folder*, *Run read-only*. Sources keep running (the cache can be rebuilt) | `READ_ONLY` when writing state; the host's error strip explains |
| **Importing a config on another computer** | only replaces the config (`replace_file`, `import/mod.rs:641-651`); rekeys ids with secrets; compares `(plugin,id)` pairs and deletes the data of removed widgets (`import/mod.rs:366-401, 665-673`), so a widget without an `id` in the template gets `rss-1` and inherits the old widget's `@w/rss-1/` | a widget without an `id` in the template is given a new explicit id, not equal to an existing id or an id in `trash/` (8.3); a pair that disappears → `trash/`. The `.glyx.json` bundle (8.8) carries `user` by stable id, translated by the `rekey` table; merged by shape (9.4) | the imported data, `by: "host"` |
| **Deleting plugin data** (Settings) | deletes the whole file, reloads the widget (`settings/`; `app-settings.js:402-412`) | three separate buttons: *Clear cache*, *Reset* (state), *Delete all* (including `user`, asking with the count "Delete 63 known words?") | `by: "host"`, render with defaults |

---

## 6. Cases

### 6.1 Each built-in plugin

Today's keys → their place in the model. "–" means none.

| Plugin | Keys / data today | Source | State (scope, kind, shape, limits) | View (session) |
|---|---|---|---|---|
| **cleon.vocab** | `known:<language>` (`main.js:183-193`); `daily:<language>/<system>-<level>` (`:241-257`); `voiceHint:<language>` (`:489-492`); `@w/<id>/at:<language>/<system>-<level>` (`:169`); `@w/<id>/seed` (`:715-719`) | local word pack: `load` loads `pack.js` + the level's file (`<script>`), `key: language+system+level`, `keep:"forever"`, `every:"0"`; the panel keys by the chosen level (`view`) | `known` plugin/user/set; **new** `learning` plugin/user/set; `daily` plugin/state (key `daily:*`); `voiceHint` plugin/state; `at` widget/state (key `at:*`); `seed` widget/state, default a function | `revealed`, `reviewing`, `flipped`, `page`, the panel's search box, the level chosen in the panel (`:58-65, 575-596`) |
| **glyx.rss** | `hidden`, `opened` (`main.js:322-339`); `@w/<id>/seen` (`:1003`); `seen:<feeds>` (`:1005`); `@cache/<id>/stories` (`:1006`); old `layout:<feeds>` | `load` per feed (`each: feed URL`, `key` empty, `keep:"1d"`, `trim` 60 stories) | `hidden`, `opened` plugin/state/map 30d/400; `seen` widget/state/value `{feeds, keys}` hashed, new key `seen2`, `legacy` = `@w/<id>/seen` then `seen:<feeds>`; **new** `saved` plugin/user/map, `later` plugin/user/list; `page` widget/state | `fresh`, `marked`, `undo`, `extra`, `showHidden`, slide/ticker position (`:881-888, 518-531`) |
| **glyx.hackernews** | `@cache/<id>/stories` (`main.js:170-183`) | `load` ids + items, `key: feed`, `every:"15m"`, `keep:"1d"`; always fetches 30, cut by `limit` when drawing; `host.reject` when every item fails | **new** `read` plugin/state/map 7d/500; `saved` plugin/user/map. The manifest adds `"storage": true` (today it only has `net`, `manifest.json:9`) | – |
| **glyx.releases** | `seen` `{repo: tag}` (`main.js:197-238`); `@cache/<id>/releases` (`:351-377`) | `each: repo`, `keep:"7d"`, `every` 1h; 403/429 → `RATE_LIMITED` | `seen` plugin/state/map `keepMax:"date"`, value `{tag, date}`, new key `seen2`, `legacy` = `seen` (tag string) through `migrate`; mark-first in `onData` | – |
| **glyx.markets** | `@cache/<id>/quotes` (`main.js:173-190`) | `each: symbol`, `key: range`, `keep:"1d"`; panel: a `detail` source keyed by `route.params` | – | the chart range in the panel (`box.dataset`, `:428-468`) |
| **glyx.rates** (data) | `@cache/<id>/view` (`sdk/data-widget.js:293`) | `manifest.source` → a host source run in the page, `key` = URL + filled-in headers; caches **raw** data; `model()` moves into render | – | – |
| **glyx.weather** | `@cache/<id>/forecast` (`main.js:341-374`) | `load` geocode + forecast, `key: place+units`, `every:"30m"`, `keep:"7d"`, `valid`: the current hour is still within the forecast | – | – |
| **glyx.clock** | – | `from:"clock"` | – | – |
| **glyx.system** | `@cache/<id>/history` (`main.js:127-142`) | `from:"system"`, period by `refresh:` / manifest (5 s, minimum 2 s), `history: {window:"5m", max:60}` | – | `cpuHistory` of 12 samples becomes `history.slice(-12)` |
| **glyx.keys** | – (data in `state/keys.json`, `src-tauri/src/state.rs:153`) | `from:"keys"`, `args: since = midnight` | – | – |
| **glyx.monitor** | `history:<url>`, `history:index` (`main.js:2-7, 113-122, 272-280`) | `each: target`, `every:"1m"`, `keep:"1h"`, `shared` (every instance with the same url) | `history` plugin/state/map by url, each entry a list of 30 checks; `maxAge:"7d"` replaces `history:index`; `` legacy: (c) => c.targets.map((t) => `history:${t.url}`) `` (a function returning an array, 4.4), `migrate` builds the map from `{ [key]: list }`; `obsolete: ["history:*"]`; notify in `onData` when `runner` | – |
| **glyx.claude-usage** | `@cache/<id>/last` (`main.js:490-497`); `alerts` (`:446-469`) | `from:"aiUsage"`, `revive` rolls back windows past `resetsAt`; `tick:"minute"` for the countdown | `alerts` plugin/state/map, keyed by window+reset | sign-in: `host.refresh` every 5 s for 3 minutes (kept) |
| **glyx.chatgpt-usage** | as Claude (`main.js:360-377`) | as Claude | as Claude | – |
| **glyx.todo** | `todo:<list.trim()>` (`main.js:311-313`) | – | `items` plugin/user/list, `key: todo:${(list \|\| "default").trim()}` (the same key, declared over it), `atOf: (it) => it.at` | row being edited (`hold`) , Undo toast |
| **glyx.bookmarks** | `config.links` (`manifest.json:15-31`) | – | – (still config, 6.2) | – |
| **glyx.timer** | `@w/<id>/timer:<mode>` (`main.js:96-117`); old shared keys `timer:<mode>` and `timer:<mode>:moved` (`:100-116`) | `from:"clock"`, `tick: running ? "second" : null` | `timer` widget/state, **no** `maxAge`, key `timer:*` (widget scope, so `@w/<id>/timer:*`, not overlapping the shared key `timer:*`); `legacy` = the shared key `timer:<mode>`, with the 60 s acceptance rule of `timer:<mode>:moved` kept in `migrate`; shared keys go into `obsolete`; **new** `stats` widget/user `{day, done}` (new key; `timer` keeps `day`/`done` for old code) | – |
| **glyx.calendar** | – | `from:"clock"`, `tick:"minute"` + day boundaries | – (events are config) | `shift` |
| **third-party data widget** | `@cache/<id>/view` | as Rates | – | – |

### 6.2 Edge cases

**High-frequency sources (Keys 1 s while typing, System 5 s).** They do not go through `claim`/`put`/cache file every second. Host source: Rust pushes `source` straight into the frame, keeps the cache in memory, writes to disk every 30 s (System history) or not at all (Keys already has its own file). `status.loading` is not turned on for a push (today the SDK sets `loading` then `ok` on every run, even at 1 s, `glyx-sdk.js:65, 74`).

**Wall clock (Timer).** The `timer` state keeps absolute `endsAt`/`startedAt` as today (`plugins/glyx.timer/main.js:74-78`). Render does not ring the bell. Time-up is detected in `onTick` (and `onState` when another frame changes `timer`) with a pure function `phaseAt(timer, now)`; the bell and notify are there, after `if (runner)` (one frame). **[exists, round 6]** `host.alarm.set(id, at, {title, body})`: the host keeps the deadline in Rust and notifies on time even when the frame is throttled or absent; the plugin listens with `onAlarm`. Then Timer can drop its 200/500 ms `setInterval` (`main.js:373-377`).

**User data living in the config (Bookmarks, Calendar).** Kept in the config. Links are something the user wants to share along with the dashboard (settings.md §1 S1), backup already exists, render is already pure. What remains (**[exists, round 8]**, 12.8): `config.patch` has list operations (`{ links: { $append: {...} } }`, `{ links: { $removeAt: 3, $expect: { url } } }`) so the whole array is no longer read–modified–written (`plugins/glyx.bookmarks/main.js:96-125`), and backups do not rotate on every dropped link (backups merged within 5 minutes). Calendar's `events` needs `"quick": true` if the panel adds a countdown (`docs/widget-architecture.md:374`; blocked at `bridge.rs:263`). Open question 13.4.

**Large lists near the quota.** RSS: `seen` keeps **8-byte hashes** of `link` (base64url, 11 characters) instead of full URLs; 400 entries ≈ 6 KB instead of 14–45 KB. `stories` leaves the data file (moves to `cache/`, one entry per feed set instead of per widget). `seen:<feeds>` is only read once as `legacy` and then swept: the new version seeds `seen` from the shared source's `data` once every feed has arrived (every story present counts as seen). Estimate: `glyx.rss.json` goes from 625 KB to under 60 KB.

**Two widgets with different config, sharing plugin state.** Two To-dos `list: Việc nhà` and `list: Công việc`: `key(config)` differs, so two different keys, each broadcast on its own. Two RSS widgets with different feed sets: shared `hidden`/`opened` (as intended: hiding a story hides it everywhere), different sources. Vocab English B1 and English A2: shared `known:en` (known words per language), different `daily:en/cefr-b1` and `daily:en/cefr-a2`. Vocab English and Chinese: `known:en` and `known:zh`.

**First app start, offline, no cache.** No `data/`, no `cache/`. State: default. Source: `EMPTY` → `claim` → `skip` with `OFFLINE` (the shell has already reported `net_state`, 5.2.3) → render `{data: null, status.error.code: "OFFLINE"}`; error strip "No network. Glyx retries when the network is back." `online` → `resume` → load. Widgets without a source (Clock, To-do, Calendar, Timer) run fully.

**Changing To-do's `list`.** The old key `todo:Việc nhà` is not lost. Settings › Data lists it under "To-do · Việc nhà · 5 tasks · no widget uses it" with *Rename to Công việc* (merging `list` by id) and *Delete*. The host knows "no widget uses it" because the SDK reports the computed keys of every declared state (8.4, `state.keys`); a key nobody has reported since the upgrade shows "unknown", not "unused" (8.7). Today the old key is orphaned silently.

**Two frames, one panel: the Vocab card and its panel mark at the same time.** Both send `ops add/remove` to the host; the Mutex orders them; both receive `state` with the final `rev`. No more `pending`, `saving`, `readKnown`, `catchUp` (`packages/cleon.vocab/main.js:174-226, 768-784`).

**RSS "N new stories" across refreshes and restarts.** Keep today's meaning exactly: "new" means new **since the previous load**. Today each load writes every present key into `seen` (`plugins/glyx.rss/main.js:1001-1003`); stories not clicked keep the "new" dot within the session (`fresh`), pressing the `fresh` button only moves them to `marked`, which keeps the dot until the next load (`main.js:914-919, 996`), and after a restart nothing is new. `seen` is also re-seeded when the feed set changes (`mine.feeds === feedsKey`, `main.js:994`). New version: `seen` (widget/state/value) is `{feeds: hash(feed set), keys: [hashes…]}`; in `onData` when `complete` (every feed has arrived, 4.5), the `fresh` view adds the keys not in `seen.value` read **before** the write, then `seen.set({feeds, keys: currentKeys})`. `seen` absent, or `feeds` different from the current feed set: only seed, nothing is new. `fresh` and `marked` stay session view.

**Writing state from data (Releases marks newly seen repos).** `onData({data, state})`: for each repo not yet in `seen`, `patch` the latest tag. `keepMax:"date"` guarantees no going back. Runs in every frame but is idempotent.

**Time passes while the data stands still (age "35m", countdown).** `tick:"minute"`; render sees `changed: ["now"]` and only changes the age cell. A plugin may still change the DOM directly as today (`plugins/glyx.hackernews/main.js:187-189`).

**Render needs to measure the DOM.** HN `fitTitles`, RSS `fitPages`, Markets `roomy` measure after drawing (`plugins/glyx.hackernews/main.js:98-115`; `plugins/glyx.rss/main.js:489-511, 811-855`). Render still changes the real DOM, so it can measure. `changed` has `"size"`, `"theme"` when size/theme changes while the data does not.

**Quota fills up midway.** A `user` write fails with `QUOTA_EXCEEDED`: the SDK rolls back the local copy, error strip "To-do's storage is full (1 MB). Open Settings › Data." with a button that opens the plugin's row directly. Errors are no longer swallowed.

**The panel writes config.** Markets "Add" calls `config.patch` (`plugins/glyx.markets/main.js:384-388`). Unchanged: config is not state. The shell saves, the card receives `refresh "config"`, the `each` source only fetches the new symbol.

---

## 7. Real examples

Each example is the plugin's complete data part. Existing DOM drawing functions (`drawList`, `drawCard`…) stay as they are and are only named. "Before" line counts are on the current code.

### 7.1 RSS: saved, read later, hidden

```js
// plugins/glyx.rss/main.js (data part)
const KEY = (it) => it.link || it.title || "(untitled)";
const short = (k) => host.hash(k, 8);             // 8-byte hash, base64url: 11 characters
const SEEN_MAX = 400;
const feedsKey = (c) => resolveFeeds(c).map((f) => f.url).join(" ");
// Session view, as today (main.js:881-888): new stories not clicked yet, stories whose "new" was clicked keep the dot until the next load.
const view = { fresh: new Set(), marked: new Set(), dragging: false };

const w = host.widget({
  source: {
    // `key` left at default: with `each` it is empty, so changing mute/limit/pages/showImages does not reload (4.3.2).
    each: (cfg) => resolveFeeds(cfg).map((f) => ({ key: f.url })),
    async load({ part, fetch }) {
      const r = await fetch(part.key, { cacheTtl: "10m" });
      if (r.status >= 400) throw new Error(`HTTP ${r.status}`);
      const feed = parseFeed(r.text);                       // DOMParser: runs in the page
      // The source name is chosen when drawing (allItems), so a URL's cache does not depend on the config.
      return feed.items.map((it) => ({ ...it, date: +it.date || null, feedName: feed.name || null }));
    },
    every: "10m",
    keep: "1d",
    trim: (items) => items.slice(0, 60),
  },
  state: {
    saved:  { default: {}, atOf: (v) => v?.at ?? null },  // map: key -> {title, link, source, at}
    later:  { default: [] },                                // list: {id, title, link, read}
    hidden: { default: {}, atOf: (ms) => ms },              // map key -> ms, 30d / 400 in the manifest
    opened: { default: {}, atOf: (ms) => ms },
    // Shape change (full URL → hash), so it lives at the new key @w/<id>/seen2 (5.3.3); the old key is left alone for an old Glyx.
    // Read once: this instance's own @w/<id>/seen ({feeds, keys}), and if absent the old shared key seen:<feeds>.
    seen:   { key: () => "seen2", default: null, version: 2,
              legacy: ["@w/{id}/seen", (c) => `seen:${feedsKey(c)}`],
              migrate: (old, _from, { config }) => {
                const keys = Array.isArray(old) ? old : old?.feeds === feedsKey(config) ? old.keys : null;
                return Array.isArray(keys) ? { feeds: host.hash(feedsKey(config), 8), keys: keys.map(short) } : null;
              } },
    page:   { default: 0 },
  },
  tick: "minute",
  hold: () => view.dragging,

  // "New" means new since the previous load, as today (main.js:990-1003). Seed once every feed has arrived.
  onData({ data, config, state, complete, mode }) {
    if (!complete || mode === "panel") return;             // once per instance: the card or the headless frame
    const feeds = host.hash(feedsKey(config), 8);
    const keys = prepare(allItems(data, config), config).map((it) => short(KEY(it)));
    const before = state.seen.value?.feeds === feeds ? state.seen.value.keys : null;   // read before writing
    view.marked.clear();
    if (before) {
      const old = new Set(before);
      for (const k of keys) if (!old.has(k)) view.fresh.add(k);
    }
    const now = new Set(keys);
    state.seen.set({ feeds, keys: [...keys, ...(before || []).filter((k) => !now.has(k))].slice(0, SEEN_MAX) });
  },

  render({ data, status, config, state, size, changed, now }) {
    if (changed.length === 1 && changed[0] === "state.opened") return markOpened(state.opened.value);
    if (changed.length === 1 && changed[0] === "now") return updateAges(now);
    const items = prepare(allItems(data, config), config, state);   // sort, drop muted words, merge duplicates: pure
    drawList(items, { page: state.page.value, fresh: view.fresh, marked: view.marked, saved: state.saved.value, size, now });
    host.actions.update("fresh", { hidden: !view.fresh.size, badge: view.fresh.size || null });
    const failed = Object.values(status.parts || {}).filter((p) => p.error).length;
    showNotice(data && failed ? T("feedsFailed", { n: failed }) : null);   // "2 feeds failed" (PARTIAL, 4.2)
  },

  glance: ({ data, config }) => glanceOf(allItems(data, config), view.fresh),
});

/** Stories of every configured feed; a typed-in feed carries its own name, a catalog source carries the catalog's name (main.js:963-964). */
function allItems(data, config) {
  if (!data) return [];
  const custom = !config.source || config.source === "feeds";
  return resolveFeeds(config).flatMap((f) =>
    (data[f.url] || []).map((it) => ({ ...it, source: custom && it.feedName ? it.feedName : f.name })));
}

host.items.on("hide",   (k) => w.state.hidden.patch({ [k]: Date.now() }));
host.items.on("unhide", (k) => w.state.hidden.patch({ [k]: null }));
// items.on only receives data-item (glyx-sdk.js:470); the story is looked up again in the data being drawn.
const byKey = (k) => allItems(w.data, w.config).find((it) => KEY(it) === k);
host.items.on("save", (k) => {
  const it = byKey(k);
  if (it) w.state.saved.patch({ [k]: { title: it.title, link: it.link, source: it.source, at: Date.now() } });
});
host.items.on("unsave", (k) => w.state.saved.patch({ [k]: null }));
host.items.on("later", (k) => {
  const it = byKey(k);
  // insert does nothing when the id is already there (4.4), so pressing twice does not duplicate.
  if (it) w.state.later.ops([{ op: "insert", item: { id: short(k), title: it.title, link: it.link }, at: "start" }]);
});
host.actions.on("fresh", () => {
  for (const k of view.fresh) view.marked.add(k);
  view.fresh.clear();
  w.state.page.set(0);
});
host.actions.on("page",  (to) => w.state.page.set(Math.max(0, w.state.page.value + (to === "prev" ? -1 : 1))));
document.addEventListener("click", (e) => {
  const k = e.target.closest("[data-item]")?.dataset.item;
  if (k && e.target.closest("a")) w.state.opened.patch({ [k]: Date.now() });
});
```

The manifest adds the `state` block from 4.7 and two `itemActions`, `save` and `later`.

| Gone | Lines today |
|---|---|
| `KEEP_MS`, `KEEP_MAX`, `loadMarks`, `saveMarks`, `storage.onChange` | `main.js:322-349` (28) |
| `CACHE_MAX`, `started`, `drawCached`, reviving `Date` | `main.js:927-936` (10) |
| `allSettled`, gathering `failed`, throwing when every feed fails, `notice` | `main.js:958-972, 1008-1011` (19) |
| reading/writing `seen` in two places, `seen:<feeds>` longer than 128 bytes | `main.js:990-1006` (17) |
| `.catch(() => {})` swallowing `QUOTA_EXCEEDED` | 6 places |

About 75 lines gone, about 55 new lines, plus two features (saved, read later) that are backed up. Changing `mute` does not reload the feed. Five widgets showing the same feed set load once.

### 7.2 Vocab: known, learning, shuffle seed

```js
// packages/cleon.vocab/main.js (data part)
// Each language's level system: matches "system" in packs/<lang>/pack.js and the option name in the manifest (cefr, hsk, jlpt).
// The pack build script checks this table when a language is added, because the key must be computable from config without loading the pack.
const SYSTEM = { en: "cefr", zh: "hsk", ja: "jlpt" };
const lang = (c) => c.language || "en";
/** Exactly today's levelKey() (main.js:87): "en/cefr-b1". The level option always has a value (default in the manifest). */
const levelOf = (c, level) => `${lang(c)}/${SYSTEM[lang(c)]}-${level ?? c[SYSTEM[lang(c)]]}`;
// Session view: the level being viewed in the panel (main.js:575-596), the time the card last changed.
let panelLevel = null;
let lastMove = Date.now();

const w = host.widget({
  view: () => panelLevel,
  source: {
    key: (c, { view }) => levelOf(c, view),          // "en/cefr-b1"; the panel picking another level gives another key
    async load({ config, view }) {                   // local <script>, no fetch
      const pack = await loadPack(lang(config));     // packs/<lang>/pack.js
      const level = pack.levels.find((l) => l.id === (view ?? config[pack.system])) || pack.levels[0];
      return { pack, level, words: await loadLevel(pack, level) };   // packs/<lang>/<system>-<level>.js
    },
    every: "0",
    keep: "forever",
  },
  state: {
    known:    { key: (c) => `known:${lang(c)}`, default: [] },       // shared by every level of the language (main.js:184)
    learning: { key: (c) => `learning:${lang(c)}`, default: [] },
    daily:    { key: (c) => `daily:${levelOf(c)}`, default: null },  // plugin/state (main.js:242)
    at:       { key: (c) => `at:${levelOf(c)}`, default: null },     // widget/state: @w/<id>/at:en/cefr-b1 (main.js:169)
    seed:     { default: () => (Math.random() * 2 ** 32) >>> 0 },     // widget/state: created once (main.js:717)
  },
  tick: "minute",

  // The word of the day is ready as soon as the pack arrives. rollDaily uses update(), so several frames running at once still give one word.
  onData: ({ data, state }) => rollDaily(data, state, new Date()),

  // Work by the clock, in exactly one frame (main.js:775-784): a new day picks a new word, the card rotates by itself per `rotate`.
  async onTick({ now, data, state, config, variant, runner }) {
    if (!runner || !data) return;
    await rollDaily(data, state, now);
    const every = { "5m": 5, "15m": 15, "1h": 60 }[config.rotate];
    if (variant === "card" && every && now - lastMove >= every * 60000 - 5000) move(1);
  },

  render({ data, state, config, variant, mode }) {
    if (!data) return drawSkeleton();
    const { pack, level, words } = data;
    const renamed = (id) => pack.renamed?.[id] ?? id;             // applied when reading, as main.js:181
    const known = new Set(state.known.value.map(renamed));
    if (mode === "panel") return drawPanel(pack, level, words, known, new Set(state.learning.value.map(renamed)));
    if (variant === "daily") return drawDaily(words, state.daily.value, known);
    const ids = words.map((x) => x.id);
    const order = config.order === "shuffle" ? shuffled(ids, state.seed.value ^ hash(levelOf(config))) : ids;   // main.js:132
    drawCard(words, order, known, renamed(state.at.value));
  },

  // Grid variant, as main.js:510-512; the card shows the word being viewed as today. `text` at most 4 characters.
  glance: ({ data, state }) => {
    if (!data) return null;
    const known = new Set(state.known.value);
    const n = data.words.filter((x) => known.has(x.id)).length;
    return { emoji: "📖", text: data.level.label.replace(/\s/g, "").slice(0, 4), sub: T("known", { n }),
             progress: data.words.length ? Math.round((n / data.words.length) * 100) : 0 };
  },
});

/** Keeps today's word; on a new day picks the next word not yet known and pushes the old one into `past` (main.js:240-257). */
function rollDaily({ words }, state, now) {
  return state.daily.update((d) => (d?.day === today(now) && words.some((x) => x.id === d.id) ? d : nextDaily(d, words, state.known.value, now)));
}
function toggleKnown(id, on) {
  w.state.known.ops([{ op: on ? "add" : "remove", values: [id] }]);
  if (on) w.state.learning.ops([{ op: "remove", values: [id] }]);
}
const toggleLearning = (id, on) => w.state.learning.ops([{ op: on ? "add" : "remove", values: [id] }]);
function move(dir) {
  lastMove = Date.now();
  w.state.at.set(nextId(dir));
}
/** Level picker in the panel: the source changes key by view, the card is not affected. */
function pickLevel(id) {
  panelLevel = id;
  w.invalidate("view");
}
```

Manifest: Vocab's `state` block in 4.7.

**The real code (round 8, 12.8)** differs from the sketch above: the word pack is not a source but loaded with `<script>` when the options change (`loadFor`, then `invalidate("pack")`); there is no `learning`; there is `voiceHint` (round 2); the word of the day rolls and is saved in `glance` (which runs in headless frames too) and in the runner's `onTick`; the panel changing level loads that level itself, not through `view`.

| Gone | Lines today |
|---|---|
| `pending`, `saving`, `flushKnown`, `readKnown`, `storedKnown` | `main.js:174-200, 219-226` (35) |
| re-checking on `pointerenter`, `onPanelResult`, tick, a 10-minute refresh to catch the panel's writes | `main.js:731, 768-784` (~20); `manifest.json:10` (`refresh`) can go |
| `storage.onChange` re-rolling `daily` | `main.js:755` |
| hand-written `QUOTA_EXCEEDED` toast | `main.js:195-196` (the SDK reports it) |

Settings › Data shows "Vocabulary · Known words · English · 63 words known" thanks to `count`. The keys `known:en`, `daily:en/cefr-b1`, `@w/<id>/at:en/cefr-b1`, `@w/<id>/seed` are exactly today's keys, so no data is copied. The number is the size of the stored set (it may include ids dropped from the pack); to count exactly by the pack, the plugin returns `count` through glance or a later `host.widget({ summary })` API (question 13.6).

### 7.3 Weather: a simple source

```js
// plugins/glyx.weather/main.js (data part)
let drawnKey = null;                                             // kept: the hour key of the previous draw (view)

host.widget({
  source: {
    key: (c) => [c.location || null, c.latitude ?? null, c.longitude ?? null, c.units || "celsius"],
    async load({ config, fetchJson }) {
      const place = await locate(config, fetchJson);             // geocode, cacheTtl 7d; takes the ctx's fetchJson (4.3)
      const imperial = config.units === "fahrenheit";
      const w = await fetchJson(`https://api.open-meteo.com/v1/forecast?${query(place, imperial)}`, { cacheTtl: "15m" });
      return { place, imperial, w };
    },
    every: "30m",
    keep: "7d",
    valid: ({ w }, { now }) => { const n = nowIn(w, now); return n.hour >= 0 && n.hour < w.hourly.time.length - 1; },
  },
  tick: "minute",
  render({ data, status, now, changed }) {
    if (!data) return drawSkeleton(status);
    const key = nowIn(data.w, now).key;
    if (changed.length === 1 && changed[0] === "now" && key === drawnKey) return;
    drawnKey = key;
    draw(data, now);                                             // the existing draw(), taking now instead of Date.now()
  },
  glance: ({ data, now }) => data && glanceOf(data, now),       // split out of draw (main.js:450-455)
});
```

| Gone | Lines today |
|---|---|
| `last`, reading `cache` on `init`, `cache.set`, `try/catch` assembling "Showing the data of" | `main.js:338-374` (37 → 20) |
| a separate `onTick("minute")` | `main.js:378-380` |
| `draw()` refusing an expired forecast | `main.js:385-387` becomes `valid` |

Small changes in the remaining code: `nowIn(w)` (`main.js:158-160`, reads `Date.now()`) also takes `now`; `draw()` takes `now`; `locate()`/`geocode()` (`main.js:117-121`, calling the global `host.fetchJson`) take `fetchJson` as a parameter to carry the run's `fresh` and `signal`. `drawnKey` stays a page variable (view), no longer data.

Change the city in Settings and change it back: the old forecast draws at once, because the old key's entry stays in the cache until past `keep` (no `remember` needed, 4.3).

### 7.4 To-do: state only, no source

```js
// plugins/glyx.todo/main.js (data part)
let drawnDay = null;                                // view: the day of the previous draw, for "N today" (main.js:267-271, 290-293)

const w = host.widget({
  state: {
    // Exactly today's key, trim included (main.js:312). list, user; manifest: "key": "todo:*".
    items: { key: (c) => `todo:${(c.list || "default").trim()}`, default: [], atOf: (it) => it.at ?? null },
  },
  tick: "minute",                                   // "5m" at the end of the row
  hold: () => document.activeElement?.isContentEditable,
  render({ state, config, changed, now }) {
    if (changed.length === 1 && changed[0] === "now" && dayOf(now) === drawnDay) return updateAges(now);
    drawnDay = dayOf(now);                          // a new day: redraw the whole list
    drawList(state.items.value, config, now);
  },
  glance: ({ state }) => ({ text: String(state.items.value.filter((i) => !i.done).length), emoji: "✅" }),
});

const items = () => w.state.items;
// New tasks go to the end of the list as today (main.js:173).
const add = (text) => items().ops([{ op: "insert", item: { id: uid(), text, done: false, at: Date.now() }, at: "end" }]);
const toggle = (id, done) => items().ops([{ op: "update", id, patch: { done, doneAt: done ? Date.now() : null } }]);
const edit = (id, text) => items().ops([{ op: "update", id, patch: { text } }]);
async function remove(ids) {
  const before = items().value;
  await items().ops([{ op: "remove", ids }]);
  if (await host.toast(T("removed", { n: ids.length }), { action: T("undo") })) {
    // Undo: insert back in the old place, after the id that stood before it.
    const ops = before.flatMap((it, i) => (ids.includes(it.id) ? [{ op: "insert", item: it, at: i === 0 ? "start" : { after: before[i - 1].id } }] : []));
    items().ops(ops);
  }
}
```

| Gone | Lines today |
|---|---|
| `queue`, `change(fn)`, `reload`, `if (!editing())` | `main.js:65-87` (23) |
| `storage.onChange` + `pointerenter` to keep up with other widgets | `main.js:297-302` |
| Undo by position (`index`), which drifts easily when another instance has just added | `main.js:141-154` becomes insertion by `after` |

**The real code (round 8, 12.8)** is as above, except: `glance` also has `sub` (the next task) and `progress`; `hold` is `editing`; `render` only updates ages when there is only `"now"` (a new day redraws everything), and only re-splits columns when there is only `size`; Undo by `after` has existed since round 2; refused writes are reported by the SDK on the error strip, To-do does not `setStatus` itself.

`toggle` sends `doneAt: null`: in `update`, `patch` is a shallow Merge Patch, so `null` deletes the `doneAt` field (4.4).

Two To-dos on the same `list` ticking at the same time lose no update. To-do's tasks are in the backup and the exported bundle.

**Round 2, before `host.widget`.** To-do moves to `host.state` while keeping its drawing and `onRefresh`:

```js
// plugins/glyx.todo/main.js, round 2 (section 12): host.state only
let items = null;
async function open(cfg) {
  items?.close();                                   // the key changed (list changed): a new handle for the new key
  items = await host.state("items", { key: `todo:${(cfg.list || "default").trim()}` });   // already loaded
  items.onChange(() => { if (!editing()) render(); });   // every frame, including the panel and its card
  render();
}
host.onRefresh(async (reason) => { if (reason === "init" || reason === "config") await open(await host.config()); });
const add = (text) => items.ops([{ op: "insert", item: { id: uid(), text, done: false, at: Date.now() } }]);
```

`queue` and `change(fn)` go away in round 2 already; `hold`, `changed` and tick come in round 3.

### 7.5 System: a source supplied by the host

```js
// plugins/glyx.system/main.js (data part)
host.widget({
  // No `every`: the period follows the instance's `refresh:` (2 s, 10 s…) or the manifest (5 s, minimum 2 s).
  source: { from: "system", args: () => ({ history: { window: "5m", max: 60 } }) },
  icons: { cpu: CPU_SVG, ram: RAM_SVG },                 // the SDK loads host.label.svg once (main.js:155-156)
  // CPU/RAM/disk warnings run from the data, even when the widget is on another page (render is skipped when headless).
  // Once per instance (card or headless), as presence() runs on each refresh today (main.js:255).
  onData({ data, mode }) {
    if (mode !== "panel") host.setPresence(...presenceOf(data.history, data.now));   // pure, from history
  },
  render({ data, config, size }) {
    if (!data) return drawSkeleton();
    draw(data.now, data.history, config, size);          // the existing draw()
  },
  glance: ({ data, config, icons }) => data && labelsOf(data.now, data.history.slice(-12), config, icons),   // 3 channels, synchronous
});
```

| Gone | Lines today |
|---|---|
| `cpuHistory`, `history`, `restored`, `remember`, writing the cache every 30 s | `main.js:122-142` (21) |
| `Promise.all([host.system(), host.config(), restored])` | `main.js:208` |
| `icons.cpu ??= await host.label.svg(…)` in `updateLabels` | `main.js:155-156` becomes `def.icons` |

The host keeps one shared ring buffer: two System widgets no longer skew each other's CPU% (`src-tauri/src/svc/system.rs:27-30`). The history does not depend on whether the widget is shown. The `glance` function is computed from the data the host pushes to the headless frame when the widget is on another page.

### 7.6 A minimal third-party widget: "Quotes"

A complete plugin, with a source and one `user` state with a label and a count, writing no line of cache or error handling.

```json
{
  "id": "acme.quotes",
  "name": "Quotes",
  "version": "1.0.0",
  "apiVersion": 2,
  "entry": "index.html",
  "permissions": { "net": ["api.quotable.io"], "storage": true },
  "refresh": { "default": "1h", "min": "10m" },
  "size": { "shapes": ["6x2", "6x4", "12x4"], "default": "6x4" },
  "config": { "tag": { "type": "string", "default": "", "label": "Topic" } },
  "itemActions": { "fav": { "label": "Favourite" } },
  "state": {
    "favs": { "scope": "plugin", "kind": "user", "shape": "list", "max": 500,
              "label": { "en": "Favourite quotes", "vi": "Câu yêu thích" }, "count": { "en": "{n} favourites", "vi": "{n} câu yêu thích" } }
  }
}
```

```html
<!doctype html><meta charset="utf-8">
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-sdk.js"></script>
<blockquote data-part="hero" data-item id="q"></blockquote>
<p data-part="footer" id="by"></p>
<script>
const w = host.widget({
  source: {
    key: (c) => c.tag || "",
    load: ({ config, fetchJson }) => fetchJson(`https://api.quotable.io/random${config.tag ? `?tags=${encodeURIComponent(config.tag)}` : ""}`),
    keep: "7d",
  },
  render({ data, status, state }) {
    q.textContent = data ? data.content : status.error ? "–" : "…";
    q.dataset.item = data?._id || "";
    const fav = data && state.favs.value.some((f) => f.id === data._id);
    by.textContent = data ? `${data.author}${fav ? " ★" : ""}` : "";
  },
  glance: ({ data }) => data && { emoji: "💬", sub: data.author, tooltip: data.content },   // text is at most 4 characters: left empty
});
host.items.on("fav", () => {
  const d = w.data;   // the data being drawn
  // insert does nothing when the quote is already there (4.4): pressing twice does not duplicate.
  if (d) w.state.favs.ops([{ op: "insert", item: { id: d._id, text: d.content, by: d.author }, at: "start" }]);
});
</script>
```

No `onRefresh`, `cache.get`, `cache.set`, `storage.get`, `storage.set`, `setStatus`. Opening the app offline shows the previous quote at once, a red dot, an error strip written by the host. Favourite quotes are in the backup; Settings shows "Quotes · Favourite quotes · 12 favourites".

---

## 8. Host

### 8.1 On disk

```
<data_root>\
├── data\
│   ├── <plugin>\             user + state + old undeclared keys + @meta + @at, one file per key (16 MB, 5.3.7)
│   ├── cache\                [new]
│   │   └── <plugin>.json     source cache + kind cache + old @cache/<id>/            (4 MB, self-cleaning)
│   ├── trash\                [new]
│   │   └── <plugin>.json     { "<id>": { at, keys: {…} } } of removed widgets      (7 days)
│   └── overlay.json           (unchanged)
├── data.bak-<ts>\             [new] a copy of data\ made once before the new format (9.5)
├── plugins\, claude-status\   (unchanged)
└── state\ …                   (unchanged; prefs.json, Typing's keys.json, alarms.json, backups.json)

<config_dir>\backup\
├── glyx-<ts>.yml              (unchanged, settings/)
└── data\                      [new]
    └── <ts>.<computer>.json   one computer's snapshot of kind user, with the same stamp as the yml written at the same time (8.8)
```

The snapshot index (each key's rev at the last snapshot, to know what changed) is in `state\backups.json` of the data folder, separate for each computer (12.4).

`cache\` and `trash\` are **inside** `data\`, not next to it (`svc/storage/mod.rs`, `Doc::dir`): the data folder may be a folder the user shares (Settings › Folders), where a sibling `cache\` or `trash\` could belong to someone else, and moving the folder only copies and deletes exactly what `DATA_ITEMS` lists. There is no `lab\` folder: Widget lab's store is an in-memory overlay that never goes to disk (12.3).

When the data folder is synced between two computers (5.3.9), `data\<plugin>\` may also hold `<name>.merged` (a sync client's conflict copy, already merged into the real file) and `<name>.unmerged` (the other computer's copy when the two could not be merged). Neither ends in `.json`, so no listing takes them for store files; Glyx keeps them and never deletes them, the user cleans them up. `_meta.json`, the shared files and the keys' own files are watched (size, modification time) to see what the other computer wrote; chunks `<name>~<hash>.json` are named by content, so they need no watching.

Data snapshots are in the subfolder `backup\data\`, with names not starting with `glyx`, so `backup_files` (`settings/`, lists every `glyx*` file as a restorable config), `prune_backups` (`settings/`, keeps 10 `glyx-*` files) and `old_backups` (`settings/`) do not see them. Otherwise, Restore of a `.data.json` would pass `config::parse` (`Config` is `#[serde(default)]`, ignores unknown fields, `config.rs:17-24, 311-329`) as an empty dashboard and overwrite glyx.yml.

`DATA_ITEMS` in `locations.rs` stays `["data", "state", "claude-status", "plugins"]`: `cache` and `trash` go along because they are inside `data\`. `data.bak-*` is not in the fixed list, so it stays in the old folder; Settings lists it under *Folders* with a cleanup button.

`@meta` in `data/<plugin>.json`:

```json
"@meta": {
  "format": 2,
  "epoch": "k3v9q2",
  "plugin": "1.4.0",
  "decl": { "known": { "scope": "plugin", "kind": "user", "shape": "set", "key": "known:*", "label": {"en": "Known words", "vi": "Từ đã thuộc"}, "count": {"en": "{n} words known", "vi": "{n} từ đã thuộc"} } },
  "v":   { "known:en": 1 },
  "rev": { "known:en": 18, "hidden": 902, "daily:en/cefr-a1": 4 },
  "seen": { "known:en": { "instance": "vocab-1", "at": 1761900000000 } },
  "migrated": { "@w/*/seen2": ["rss-1", "rss-2"] }
}
```

`rev` is in the file so `cas` is right after a restart, and it **never decreases**: the rev of a deleted key stays (`daily:en/cefr-a1` above), and deleting the whole file keeps `@meta` or changes `epoch` (4.4.1). A missing `format` means a file from an old host. `seen` holds the keys the SDK reports in use (8.4, `state.keys`), `migrated` the instances that already have a value for a state with `legacy` (4.7, `obsolete`). `@meta`, `@at/…` do not count in the size shown to the user but do count toward the quota.

### 8.2 `svc/storage/`

Keep `Storage` with one `Mutex` for every plugin as today; add file kinds and write operations.

```rust
pub enum Kind { User, State, Cache }             // from manifest.state, or @meta.decl when the plugin is uninstalled
pub enum Shape { Value, Map, Set, List }

pub struct Decl { scope: Scope, kind: Kind, shape: Shape, key: Option<String>, max_age: Option<Duration>, max: Option<usize>, keep_max: Option<String>, version: u32 }

pub enum Op {                                     // state.ops
    Add(Vec<Value>), Remove(Vec<Value>),          // Set
    Insert { item: Value, at: At }, Update { id: String, patch: Value }, RemoveIds(Vec<String>), Move { id: String, to: At },  // List
}

pub struct Written { pub rev: u64, pub value: Value }

impl Storage {
    pub fn load(&self, plugin: &str, keys: &[(String, &Decl)]) -> Vec<(Value, u32 /*v*/, u64 /*rev*/)>;
    pub fn put(&self, plugin: &str, key: &str, decl: &Decl, value: Value, v: Option<u32>) -> CallResult<Written>;
    pub fn patch(&self, plugin: &str, key: &str, decl: &Decl, patch: &Value) -> CallResult<Written>;   // RFC 7386 + map/keepMax
    pub fn ops(&self, plugin: &str, key: &str, decl: &Decl, ops: &[Op]) -> CallResult<Written>;
    pub fn cas(&self, plugin: &str, key: &str, decl: &Decl, rev: u64, value: Value, v: Option<u32>) -> CallResult<Written>; // CONFLICT
    pub fn sweep(&self, plugin: &str, decls: &[(String, Decl)]) -> Vec<String>;   // trims maxAge/max, returns the keys changed
    pub fn trash_widget(&self, plugin: &str, id: &str) -> CallResult<()>;         // replaces delete_widget
    pub fn restore_widget(&self, plugin: &str, id: &str, as_id: &str) -> CallResult<bool>;   // as_id ≠ id: change the prefix
    pub fn copy_widget(&self, plugin: &str, from: &str, to: &str, names: &[String]) -> CallResult<()>;  // Duplicate
    pub fn clear(&self, plugin: &str, what: Clear) -> CallResult<()>;            // keeps @meta; rev of deleted keys +1
    pub fn usage(&self, plugin: &str) -> Usage;                                   // by kind, by key, by widget
    pub fn set_read_only(&self, on: bool);
    pub fn flush(&self);                                                          // the flush points of 5.3.8
}
```

Rules:

- Every write: take the `Mutex`, apply, trim (`maxAge`/`max`), compute `@at`, increase `rev`, check the quota of the **target file**, then mark dirty. `kind: "user"` is written to disk at once, the rest is batched (5.3.8).
- `rev` never decreases (4.4.1): `delete` and every deletion by the host write `rev + 1` into `@meta.rev` and keep it; `clear` (replacing `Storage::clear`, `storage.rs:68-74`, which deletes the whole file today) keeps `@meta`.
- `trash_widget(plugin, id)` moves `@w/<id>/*`, `@at/@w/<id>/*` and their `@meta.v`/`@meta.rev` entries into `trash/<plugin>.json[id]`, and deletes the `@w/<id>/` keys in `cache/<plugin>.json`. `restore_widget` gives everything back (rev one higher than the rev moved). `delete_widget` today only matches `@cache/<id>/` and `@w/<id>/` (`storage.rs:54-65`).
- The old `set`/`delete` go through `put` with an "undeclared" `Decl` (kind `State`, shape `Value`) if the key matches no declaration, so they still increase `rev` and still broadcast.
- A **declared** state value > 1 MB → `TOO_LARGE` (256 KB before data became one file per key, 5.3.7). Undeclared keys (the old `storage.*` API) go up to the full 16 MB quota.
- Lazy reading as before (`storage.rs:76-88`); `cache/<plugin>.json` is read lazily on its own, and dropped when broken (not renamed `.damaged`: it can be rebuilt).
- The store never overwrites a file whose content on disk is no longer what it last read or wrote (synced folder, 5.3.9): `Storage::fresh` asks the disk before each write (two `stat`s for the touched key, plus one `stat` after each file replaced; a batched write asks again at save time), `Layout::save` refuses to replace a file that changed, and `Storage::settle` on the flush thread takes the changes the watcher marked (`outside.rs`). `Storage::on_outside` takes a callback, set once in `AppState::init`, to tell pages through `bridge::tell_host`; the store holds no `AppHandle`.
- The quota is checked by encoded size as today (`storage.rs:30-31`); to avoid encoding the whole file on every write, keep an estimated size per key and only encode for real when writing to disk.

### 8.3 Stable ids and fixing V6

Two parts:

1. **Rust, in `apply_to_file`** (`settings/`), so every caller is covered: `settings_apply` (drawer, Edit layout, `config.patch`) and `add_widget` from the gallery/import (`import/mod.rs:678-690`, calling `apply_to_file` directly). Before applying `ops`, the host attaches a temporary mark (`"__k": n`) to every widget object without an `id` and records its generated id (`assign_ids`, `state.rs:243-269`). Apply the `ops`. Then for each mark whose generated id changed, set `id` to the old id; remove every mark before writing. Done on **every** apply, not only when there is a `remove`/`move`/`insert`: `assign_ids` numbers in order across all pages and skips ids already taken, so removing or moving a page (`/pages/1`), or `set …/id` on another widget (changing `taken`), renumbers too. Thanks to the marks, the host compares exactly the same widget before and after the change, not by position. Removing A does not turn B into `rss-1`.
2. **Paths that replace the whole file.** `settings_restore` (`settings/`, writes directly, not through `apply_to_file`) and template import (`replace_file`, `settings/`; `import/mod.rs:641-651`) compute generated ids before and after. A template or backup widget without an `id` is given a new explicit id, not equal to an existing id or an id in `trash/`, so it does not inherit an old widget's `@w/`. A `(plugin,id)` pair that disappears goes into `trash/` (`trash_widget`), including in `settings_restore` (which cleans up nothing today). `.glyx.json` bundles: `rekey`'s renaming table is applied to `data.*.entries[].widget` before importing (8.8); `rekey` today only returns `Vec<String>` (`import/mod.rs:366`), so it also returns the (old, new) pairs.
3. **Matching by id, not by position.** `delete_removed_storage` (`settings/`) keeps its intent but is now safe because ids do not change; it calls `trash_widget` instead of `delete_widget`.
4. **A new id does not reuse an id in the trash.** Add widget and Duplicate pick the smallest `${short}-${n}` not among the current ids (`settings.js:369-372, 1256-1259`), so the id of a just-removed widget is handed out again at once (comment `state.rs:283-285`). From now on they also skip ids still in `trash/<plugin>.json` (Settings receives that list along with `widgetIds`), and template import does too. `widget_restore` always inserts the configuration again with an explicit `id` equal to the id in the trash; if that id is taken it returns `CONFLICT`, and Settings offers to restore under a new id (`restore_widget(…, as_id)` changes the prefix `@w/<old>/` → `@w/<new>/`).
5. **Duplicate.** Duplicate's `insert` op (`settings.js:1252-1271`) also carries `duplicateOf: <original id>`; `settings_apply` strips this field before applying, and after saving calls `copy_widget(plugin, original, new, the states with copyOnDuplicate)`.

For a plugin with `scope:"widget"` state, every path that adds a widget must write an `id` (template import included). Hand edits may still leave out `id`; the watcher (`config.rs:631-664`) cleans up nothing, it only warns when the generated id of a widget with `@w/` data changes.

The V6 regression test is in 11.1.

### 8.4 `bridge.rs`: new calls

All go through `plugin_call` as today (`bridge.rs:117-293`). `instance_id` is set by the shell, the plugin does not choose it (`state.rs:231-238`). `plugin_call` gets a `frame: String` parameter, also set by the shell for each iframe (card, panel, headless, lab card; for example `"card:12"`, `"panel:13"`), because a card and its panel call with the same `instance_id` (`src/panel.js:64` → `src/main.js:1312`). Rust infers nothing from `frame` beyond holding sources and attaching it to events.

| Method | Args | Permission | Returns | Notes |
|---|---|---|---|---|
| `state.load` | `{ names: [{name, key}] }` | `storage` (except per-widget `cache`) | `[{value, v, rev, epoch}]` | the key `key(config)` is computed in the SDK; the host checks the key matches the declared pattern, stamps `@at` the first time (5.3.6) |
| `state.keys` | `{ keys: [{name, key}] }` | – | `null` | the SDK reports the computed keys of every state when passing the gate and on each config change; the host writes `@meta.seen` (8.7) |
| `state.get` | `{name, key}` | as `state.load` | `{value, v, rev, epoch}` | |
| `state.set` | `{name, key, value, v}` | as above | `{rev, value}` | `STALE_CODE` when `v` < `@meta.v` |
| `state.patch` | `{name, key, patch, v}` | as above | `{rev, value}` | as above |
| `state.ops` | `{name, key, ops, v}` | as above | `{rev, value}` | only shapes `set`/`list`; as above |
| `state.cas` | `{name, key, rev, value, v}` | as above | `{rev, value}` or `CONFLICT` | |
| `state.collection` | `{name, key, collection}` (name 1–80 characters, or `null`) | as above | `true` if changed | only for state of a plugin declaring `"collection": "label"`; puts the key into a collection (`@meta.col`), which the user can keep off a computer or put into a space (docs/sync.md §6.7). SDK: `host.state(...).collection(name)` |
| `state.delete` | `{name, key}` | as above | `{rev}` | back to default; rev still increases |
| `state.legacy` | `{key}` (≤ 4096 bytes, may be `@w/<id>/…`) | `storage` | the value or `null` | read only; `@w/` only of this instance itself |
| ~~`state.declare`~~ | – | – | – | **not built**: state is only declared in the manifest, other names fail with `UNDECLARED` (4.8) |
| `source.peek` | `{source, key, part?}` | – | `{data, at, error}` or `null` | |
| `source.claim` | `{source, key, part?, reason, fresh}` | – | `{decision: "run" \| "wait" \| "skip", lease?, startedAt?, error?}` | held per `(instance, frame)` in `AppState.sources`; offline: `skip` + `OFFLINE` |
| `source.put` | `{source, key, part?, lease, data, quality, error?}` | – (limited without `storage`, see below) | `null` or `STALE_LEASE` | release the hold, store, broadcast |
| `source.fail` | `{source, key, part?, lease, error}` | – | `{retryAt}` or `STALE_LEASE` | release the hold, backoff |

New Tauri commands, called by the shell (not through `plugin_call`):

| Command | When | Does |
|---|---|---|
| `frame_closed {frame}` | the shell removes an iframe (`renderPage`, `main.js:369`), changes `src` (`reloadWidget`, variant change, `main.js:1342-1348`), closes a panel, removes a headless frame | releases every source hold of the frame, sends `glyx:source {key, claimable: true}`, removes the frame from the `runner` candidates |
| `net_state {online}` | `window`'s `online`/`offline` changes | `claim` returns `skip` + `OFFLINE` while offline; `online` → the shell sends `resume` |
| ~~`lab_close {id}`~~ | – | **not built** (12.3): several lab cards share one instance; the lab store is only in memory, `lab_open` clears it when opened again |
| `widget_restore {plugin, id, config, at, asId?}` | Undo of a widget removal, *Restore* in the trash | inserts the configuration again with an explicit `id`; `CONFLICT` when the id is taken (8.3) |

State keys are mapped in Rust like `scoped()` today (`bridge.rs:357-366`): `scope:"widget"` → `@w/<instance>/<key>`. Checks: the name must be declared (`UNDECLARED`), the key must match that name's pattern, must not start with `@`, ≤ 128 UTF-8 bytes like `key()` today (`k.len() <= 128`, `bridge.rs:368-373`; state keys are chosen by the plugin so the limit stays; source keys are hashed so they are not limited).

A plugin without the `storage` permission can still use sources, but like `host.cache` today (per instance only, `bridge.rs:172-176`): `source.put` forces `shared: false`, only accepts entries whose `users` list includes the calling instance, and the plugin's total source cache is at most 1 MB. That way a source does not become a store shared between instances for a plugin that did not ask for storage.

After each write, Rust sends the app event `glyx:state` `{plugin, scope, instance?, frame?, name, key, rev, epoch, value?}` to the `main` window; `instance` and `frame` are those of the write, absent when the host writes by itself (sweep, import, restore, Settings). Rust does **not** compute `by`: the SDK does (5.3.5). Sources: `glyx:source` `{plugin, source, keyHash, part?, at, error, instance?, frame?, claimable?}` (no `data`; the frame calls `source.peek` if needed, or it carries `data` when ≤ 64 KB). The source schedule: `glyx:tick` `{instance, source, reason: "interval" | "retry"}` (5.2.2).

`Instance` carries `store: Real | Draft | Lab` so `state.*` goes to the right store (5.4). `Draft` is set by `settings_preview` along with the draft config (`settings/`) and dropped on receiving `null`; the draft layer is a per-instance overlay map in `Storage`, with reads falling through to the real store. `Lab` is a similar in-memory overlay, with no file (12.3).

### 8.5 `src/main.js`, `src/panel.js` and `src/lab.js`

| Task | Where | Change |
|---|---|---|
| Frame list | `byId` (`main.js:324-378`) | add `frames(plugin)`: cards in `byId` + the open panel (`panel.js` exports `openFrame()`) + headless frames; each frame has its own `frame` (8.4) |
| Calling the host | `answer` (`main.js:1307-1316`) | inserts the sending frame's `frame` into `plugin_call`; keeps a write queue per frame, passed to Rust in order of the SDK's `seq`, surviving the iframe's removal (4.4.1) |
| Removing a frame | `renderPage` (`main.js:369`), `reloadWidget` (`main.js:1342-1348`), closing the panel, removing headless | calls `frame_closed {frame}` |
| Broadcasting state | `main.js:1321-1325` | drop the `o !== w` loop; listen to `glyx:state` from Rust, send `{event:"state", data}` to `frames(plugin)` (filtered by `instance` when `scope:"widget"`). Old plugins: the SDK turns it into a `storage` event itself, dropped when `by === "self"` |
| Broadcasting sources | – | listen to `glyx:source`, send `{event:"source", data}` to the frames with that `keyHash` (the SDK reports the keys in use through `context`) |
| Headless frames | `renderPage` | after building the page, for each label route pointing to a widget not on the current page: build an iframe in `#headless` (`display:none`), `context.mode = "headless"`; remove it when the route goes away or the widget comes onto the current page |
| Stack | `tellContext` (`main.js:1085`), `showStack` | `context` adds `visible`; sent again when `showStack` changes the shown member |
| Panel changes route | `panel.js:69-75` | sends `refresh "route"` instead of `"manual"` (5.2.2) |
| Widget lab | `lab.js:207-209, 228-239` | lab answers calls itself (`invoke("plugin_call", { instanceId: lab.id, … })`), so lab.js also inserts `frame`, listens to `glyx:state`/`glyx:source` for `lab.id` and passes them to the lab cards (no `lab_close`, 8.4) |
| Dropped ticks | `main.js:1098-1100` | `refresh()` also looks for headless frames |
| Resume, online | – | listen to `glyx:resume` (Rust), `online`/`offline` (window) and call `net_state`; send `refresh "resume"` after 3 s |
| Tick while hidden | – | Rust sends `glyx:clock` at the start of each minute while the window is hidden; the shell sends `{event:"tick", unit:"minute"}` to frames with a label route and a `tick`. The SDK treats it as its own tick |
| Theme for the panel | `main.js:122` | also sends the theme to the open panel |
| Reload when the plugin changes | `reuse()` `main.js:381-397` | also compares `pluginVersion` in the layout (the bridge adds it to the card); if different, no reuse, and also reload the open panel, headless frames, lab cards of the plugin |
| Preview | `settingsEnv.reloadWidget` (`main.js:1342-1348`) | the card being previewed is `inert`, its panel closed; closing the drawer (Save or Cancel) always `reloadWidget`s (5.4) |
| Undo widget removal | `main.js:1047-1055` | Undo toast for Remove: calls `widget_restore {plugin, id, config, at}` (Rust: inserts the configuration again with an explicit `id` + `restore_widget`) |
| Status from the SDK | `main.js:1107-1126` | `setStatus` also takes `{at, stale}` so the header draws "as of" and "Updated X min ago" from the real `status.at` |

### 8.6 SDK

`sdk/glyx-sdk.js` adds `host.widget`; `.d.ts`, `.d.mts`, `.mjs` are updated at the same time.

Structure inside the SDK:

```
host.widget(def)
 ├─ store      : Map<name, {key, base, pending[], epoch, rev, v, decl}>   (value = pending applied on base, 4.4.1)
 ├─ sources    : Map<name, {keyHash, data, status, parts, lease}>
 ├─ view       : { changed: Set, scheduled: rAF id, rendering: bool }
 ├─ gate       : { open: false, held: heaviest refresh reason, waiting handlers }   (start gate, 4.6)
 ├─ on "ready"/context  → config → computeKeys() → Promise.all([state.load, source.peek…]) → migrate/legacy
 │                        → first render → gate.open → state.keys → release held refresh (claim) and waiting handlers
 ├─ on refresh "config" → NOT through the runRefresh queue: config → computeKeys → abort loads whose key changed
 │                        → peek new keys → schedule("config") → claim; loads of unchanged keys keep running
 ├─ on refresh "route"  → as "config" but only recomputes keys that use route
 ├─ onRefresh(reason)   → (init/interval/manual/resume/retry) for each source: claim → run load | wait | skip
 ├─ on event "state"    → by = computed from {instance, frame}; (epoch,rev) newer or by "host": replace base,
 │                        re-apply pending, schedule("state.<name>"), onState
 ├─ on event "source"   → peek if needed, schedule("data"), onData; claimable → claim again if waiting
 ├─ onSize/onTheme      → schedule("size"/"theme")
 ├─ tick(def.tick)      → schedule("now"), onTick      (the tick can be removed, unlike the old onTick)
 └─ schedule(c)         → changed.add(c); microtask → glance(args), setStatus, effect
                          → render waits for rAF, only when mode !== "headless", visible and !hold()
```

`render` waits for `requestAnimationFrame`; `glance`, `setStatus` and effects do not, because rAF does not run in a `display:none` iframe (headless frame) or when the window is minimised. The SDK today sends glance directly, not through rAF (`glyx-sdk.js:220-230`), and keeps doing so.

Compatibility layer (the old API runs on the new path, plugins need no change):

| Old API | Runs as |
|---|---|
| `storage.get/set/delete(key)` | a key **matching a declared state**: always goes to that state's file and path for `get`, `set` and `delete` (including `kind:"cache"` → the cache file; trimmed, broadcast; writes carry `v = 1`). An **undeclared** key: `get` through `state.legacy`, `set`/`delete` through `put` with an undeclared `Decl`, in `data/`. `state.legacy` is only for undeclared keys and for the one-time `legacy` read |
| `storage.widget.*` | as above with `scope:"widget"` |
| `storage.onChange(cb)` | listens to `state` events, calls `cb(key)` unless `by === "self"` (the SDK computes it from `frame`) |
| `cache.get(k)` | reads `cache/<plugin>.json` `@cache/<id>/<k>` (the host moves old keys to the cache file on first open) |
| `cache.set(k, v)` | writes to the cache file; errors are not swallowed but `console.warn`ed |
| `onTick(unit, cb)` | kept; adds a return value that is an unsubscribe function |
| `refresh({fresh})` | as before; with `host.widget` it goes through `claim` |
| `setStatus(...)` | as before; with `host.widget` the SDK sets it itself, a call from the plugin overrides it until the next draw |

`host.supports()` adds: `"widget"`, `"state"`, `"state.ops"`, `"state.cas"`, `"source"`, `"source.each"`, `"source.shared"`, `"source.host"`, `"headless"`, `"hash"`. `host` adds `partial(data, message)` and `reject(message)` for `load` (4.3).

Required SDK tests for this part (11.2): a `display:none` frame still sends `glance` when data changes; a `refresh "init"` arriving before the gate does not run `claim` before the first render; `refresh "config"` does not wait for a running load. Add to `FEATURES` (`glyx-sdk.js:17`) exactly when the matching part of the host is done.

### 8.7 *Settings › Data & backups*

Replace the *Clean up* block (`src/app-settings.js:376-400`) with a **Widget data** block; keep *Folders*, *Backups*.

```
┌─ Widget data ──────────────────────────────────────────────────────────────┐
│  Data widgets keep on this computer. Your data is backed up along with      │
│  glyx.yml; the cache reloads itself when needed.                            │
│                                                    [Export…] [Import…]       │
├────────────────────────────────────────────────────────────────────────────┤
│ ▾ Vocabulary                                     58 KB · 2 widgets          │
│     Yours                                                                   │
│       Known words · English            63 words known     4 KB   [⋯]        │
│       Known words · 中文               12 words known     1 KB   [⋯]        │
│       Learning · English               9 learning         1 KB   [⋯]        │
│     Per widget                                                              │
│       Vocabulary (vocab-1, Page 1)     card position, seed    1 KB [Reset]  │
│       Daily word (vocab-2, Page 2)     card position          1 KB [Reset]  │
│     Marks and positions                daily word, voice hint  1 KB [Reset] │
│     Cache                              word packs            52 KB [Clear]  │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ RSS                                            96 KB · 4 widgets          │
│     Saved 14 · Read later 6 · Hidden 212 · Cache 71 KB                      │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ To-do                                          3 KB · 1 widget            │
│     Việc nhà 5 tasks · Công việc 12 tasks · ⚠ "Cũ" 3 tasks, no widget       │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ Typing                                         22 KB (host service)       │
│     Typing history, 90 days                              [Export] [Delete]  │
├────────────────────────────────────────────────────────────────────────────┤
│ ▸ AI usage (glyx.ai-usage) · Not on the dashboard 2 KB [Export, then delete]│
├────────────────────────────────────────────────────────────────────────────┤
│ Trash: 2 widgets removed in the last 7 days          [View]  [Empty now]    │
│ Cache of every widget                        1.8 MB            [Clear all]  │
└────────────────────────────────────────────────────────────────────────────┘
```

The `⋯` menu of a *Yours* row: *Export this row*, *Rename/merge into…* (an orphaned parameter key, for example To-do "Cũ" → "Việc nhà"), *Delete…* (asking with the number: "Delete 63 known words? This cannot be undone, except by restoring a backup.").

Order within a plugin: *Yours* (`user`), *Per widget* (`scope:"widget"`, one row per widget, the name from `title` + page), *Marks and positions* (plugin-scope `state`, merged into one row, a *Reset* button), *Cache* (one row, a *Clear* button), *Other data* (undeclared keys, only a size and *Delete*).

Counts: the declaration's `count` with `n` = the number of elements (`set`, `list`), the number of entries (`map`), or hidden (`value`). Labels follow the shell's `host.locale`. An uninstalled plugin: taken from `@meta.decl`.

**"In use" for a parameter key.** The host cannot work out by itself which keys are in use: `key(config)` is a JS function in the plugin (4.4), the manifest only has the pattern `todo:*`, and `used` today is only per plugin (`settings/`). So the SDK reports the computed keys of every declared state with `state.keys` (8.4), when passing the start gate and on each config change; the host writes `@meta.seen[key] = {instance, at}`. A key is "in use" when an instance currently on the dashboard has reported it. A key nobody has reported since the upgrade is "unknown" (no ⚠, no *Rename/merge*) until every widget of the plugin has run at least once. An installed plugin with an app that has a `screen` (`contributes.apps[].screen`) never gets "unused" for its plugin-scope keys, with or without a card on the dashboard: its screen shows keys without reporting them (the panel's `state.keys` is not recorded), for example every `note:<id>` of Notes. Those rows are "unknown": no ⚠, no *Rename/merge*.

`storage_info` (`settings/`) also returns for each plugin:

```json
{ "id": "plugin:cleon.vocab", "kind": "widget", "plugin": "cleon.vocab", "name": "Vocabulary", "used": true, "installed": true,
  "size": 59392, "byKind": { "user": 6144, "state": 1024, "cache": 52224, "other": 0 },
  "entries": [
    { "name": "known", "key": "known:en", "kind": "user", "scope": "plugin", "label": "Known words", "count": 63, "size": 4096, "used": "yes" },
    { "name": "at", "key": "@w/vocab-1/at:en/cefr-b1", "kind": "state", "scope": "widget", "widget": "vocab-1", "size": 120, "used": "yes" }
  ] }
```

An entry's `used` is `"yes"`, `"no"` or `"unknown"` (see above). The plugin row has its own id `plugin:<id>`: today `widget:<plugin>` means deleting the whole file (`settings/`), so that prefix is not reused with another meaning.

`storage_clean` takes new ids, one meaning per prefix: `cache:<plugin>` (cache), `state:<plugin>` (marks and positions, plugin scope), `reset:<plugin>:<instance>` (reset one widget), `entry:<plugin>:<key>` (one key), `all:<plugin>` (like today's *Clear*, including `user`), `trash`. A bare `widget:<plugin>` (the old frontend's id) is refused with "unknown item", not guessed. Every deletion keeps `@meta` and increases rev (4.4.1). Returns the instances to notify; with `host.widget` no iframe reload is needed: the host sends `glyx:state` `by:"host"` and the widget redraws with defaults.

### 8.8 Backups and export bundles

**Backup along with the config.** `write_with_backup` is a free function without `Storage` (`settings/`), called from `apply_to_file`, `replace_file`, `upgrade_file` and `settings_restore` (`settings/, 400, 388, 318`). It becomes `write_with_backup(path, dir, old, new, data: Option<&Storage>)`; only `apply_to_file` and `replace_file` pass `Some`; `upgrade_file` (columns to grid) and `settings_restore` take no data snapshot.

- Where: `backup/data/<stamp>.<computer>.json`, with the same stamp as the `glyx-<stamp>.yml` written at the same time; `<computer>` is the random id of the computer taking the snapshot (`state/backups.json` `id`), because the config folder may be shared by several computers, each with its own data (12.4). The name does not start with `glyx` and is in a subfolder, so `backup_files`, `prune_backups`, `old_backups` do not see it (8.1).
- When: when at least one `user` key has a `rev` different from the previous snapshot. The revs of **this computer's** previous snapshot are in `state/backups.json` of the data folder (`{plugin: {key: rev}}`), not next to the snapshot: the config folder may be synced by several computers (12.4).
- Content: the `user` part of every plugin, by stable id. Ceiling 5 MB; over it, only the changed plugins are written, and the file records `base: <stamp>` of the snapshot before it; restoring applies the chain from the full snapshot to this one.
- Pairing with yml: each `glyx-<stamp>.yml` uses the newest snapshot **of this computer** with a stamp **≤** its own (most yml files have no snapshot with the same stamp, since snapshots are only taken when something changed). When this computer has no such snapshot (the data folder was lost or recreated, so the id is lost too; or a new computer joined the shared folder) and the yml is not within one of its switched-off spans, *Restore* offers the newest snapshot ≤ the stamp of **another computer**, and says clearly that it is the data of another install or another computer (`backup::restorable`, 12.4).
- Cleanup: separate from yml. A snapshot is only deleted when no kept yml uses it (for the computer that took it), directly or through `base`. Turning the switch off makes *Settings* ask whether to delete the snapshots this computer left in the config folder; *Clean up* also has a row to delete them. The newest snapshot of each other computer is always kept (it is unknown whether that computer is still in use); *Clean up* has a row *Data backups from other installs or computers* to delete them.
- *Restore* asks: "Also restore your data as it was then?" with two buttons, *Config and data*, *Config only*. *Config and data* means: `user` state with `scope:"plugin"` (known words, To-do tasks) in the snapshot is **merged** into the current copy by 9.4, not replaced, so nothing done after the snapshot is lost (things deleted after the snapshot come back, as in 9.4); `user` state with `scope:"widget"` is given back to ids in the backup that this computer no longer has. The dialog counts exactly what will change ("adds 12 known words, 3 tasks").

The config folder may be in OneDrive (settings.md §2.1); `user` data therefore leaves the computer. This is intended (M4), but there is a switch *Settings › Data › Back up your data with the config* (on by default) for people who do not want it.

**The `.glyx.json` export bundle.**

```json
{
  "format": "glyx-bundle",
  "version": 1,
  "exported": "2026-11-01T09:12:00Z",
  "app": "1.0.0",
  "config": "<content of glyx.yml, verbatim>",
  "data": {
    "cleon.vocab": {
      "plugin": "1.4.0",
      "entries": [
        { "name": "known", "scope": "plugin", "key": "known:en", "shape": "set", "v": 1, "value": ["w1", "w9"], "at": { "w1": 1761900000000 } }
      ]
    },
    "glyx.todo": {
      "entries": [ { "name": "items", "scope": "plugin", "key": "todo:Việc nhà", "shape": "list", "value": [ { "id": "t1", "text": "…", "done": false } ] } ]
    },
    "glyx.rss": {
      "entries": [ { "name": "saved", "scope": "plugin", "key": "saved", "shape": "map", "value": { "https://…": { "title": "…" } } },
                   { "name": "page", "scope": "widget", "widget": "rss-2", "key": "page", "value": 3, "optional": true } ]
    }
  }
}
```

- By default only `kind: "user"`. The box *Include positions and seen marks* adds `state` (marked `optional`). Never `cache`, secrets, `state/`.
- Dropping a bundle on the window shares the **entry point** of today's import (`main.js:1681-1706`; `import_file`, `import/mod.rs:610-620`) but takes its own branch. Today `from_bytes` treats every JSON object without `plugin` as a template (`import/mod.rs:94-97`), a template replaces the whole glyx.yml through `replace_file` (`import/mod.rs:647`), a bundle would parse into an empty `Config` because unknown fields are ignored (`config.rs:17-24, 311-318`), and then `delete_removed_storage` would run for every widget (`import/mod.rs:665-670`): the dashboard wiped clean. So `from_bytes` recognises `"format": "glyx-bundle"` **before** the template branch, as `Kind::Bundle` with `Pending::Bundle` and its own preview screen listing the data to import by plugin, with counts.
- Config in the bundle: the preview screen offers *Data only* (default: the current config stays as it is, `scope:"widget"` entries are only taken for widgets with the same id) or *Config and data* (the bundle's config is applied like a template: `replace_file` + `rekey`, 8.3). After `rekey`, `scope:"widget"` entries change `widget` by the (old, new) pairs that `rekey` also returns (8.3; `import/mod.rs:366-401`); entries whose widget is no longer on the dashboard are dropped.
- Size: dropped files are capped at 4 MB today (`MAX_PACKAGE`, `import/mod.rs:28, 613-615`), while `user` alone can reach 5 MB. Bundles have their own 16 MB ceiling, checked before base64 decoding.
- Plugin not installed: the data is still written to `data/<plugin>.json` (with `@meta.decl` from the bundle), used when the plugin is installed.

### 8.9 Host services

Typing (`state/keys.json`, `src-tauri/src/svc/keys.rs:235-262`) and Claude status (`claude-status/`) are not plugin storage. Settings shows them as "service" plugins with *Export* (JSON) and *Delete*. Typing history is `user` in the sense of section 3.3 but does not go into the backup with the config (behavioural data; question 13.7).

---

## 9. Compatibility and migration

### 9.1 No apiVersion change

At the time of writing, `API_VERSION` stayed 2: this model needs no new API version. Now the host says 3 (`API_VERSION` in `plugins.rs`; version 3 adds `contributes`, extension-kinds.md §2.2), and version 1 and 2 packages still run. Everything is additive: new manifest fields (`state`, `formerly`) are `#[serde(default)]`, new calls, new events. A plugin probes with `host.supports("widget")` (and the names in 8.6). An old host that does not know `state` in the manifest ignores the unknown field (serde does not refuse extra fields by default), so a new plugin should fall back to the old API:

```js
if (!host.supports?.("widget")) return startLegacy();   // keep the old path until support for old hosts is dropped
```

Built-in plugins ship with the app, so they do not need this branch.

### 9.2 Changes to old behaviour

| Behaviour | Before | After | Impact |
|---|---|---|---|
| `storage.onChange` reaches the card when its panel writes | no | yes | Vocab can drop its re-checks; other plugins only read once more |
| `storage.onChange` reaches the panel | no | yes | as above |
| `cache.set` over the quota | silently swallowed | never over (its own 4 MB file, self-cleaning) | – |
| `@cache/<id>/` inside `data/<plugin>.json` | yes | moved to `cache/<plugin>.json` when the plugin is first opened | more room for user/state quota |
| Removing a widget deletes `@w` at once | yes | to the trash for 7 days | – |
| Removing a widget changes the ids of widgets after it | yes (V6) | no | – |
| Lab writes into the real store | yes | no | Lab no longer marks stories as really read |
| Panel changes route | `refresh "manual"` (reloads every source, `panel.js:74-75`) | `refresh "route"` (only keys that use the route) | old plugins still see `manual` |
| A large `storage.set` value | up to the full 1 MB quota (`storage.rs:11, 27-39`) | as before for undeclared keys; a declared key > 256 KB → `TOO_LARGE` | only plugins that declared state |
| Writes from a frame running old code after an install over it | allowed, may write the old shape over a migrated key | `STALE_CODE`, the shell reloads the frame | – |
| The id of a just-removed widget | handed out again at once to a widget added later (`settings.js:369-372`) | not handed out while still in the trash | a new generated id may be `rss-3` instead of `rss-1` |

### 9.3 Moving each plugin

| Plugin | Round | Old key → new | Done when |
|---|---|---|---|
| todo | 2 | `todo:<list.trim()>` unchanged (declared over the key, computed exactly as `main.js:312`) | two widgets on the same list ticking 100 times interleaved lose nothing; Undo in the right place |
| vocab | 2 | `known:<language>`, `voiceHint:<language>`, `daily:<language>/<system>-<level>`, `@w/*/at:<language>/<system>-<level>`, `@w/*/seed` unchanged (`daily` stays state, 4.7) | the panel marks, the card changes at once; `refresh` removed from the manifest |
| rss | 3 | `hidden`, `opened` kept (`@at` from the ms value through `atOf`); `seen` to the new key `@w/*/seen2` (hashed), `@w/*/seen` and `seen:*` read as `legacy` and then swept by the rule in 4.7; `layout:*` deleted; `@cache/*/stories` dropped (new source) | file < 150 KB; "N new" keeps today's exact meaning across restarts |
| releases | 3 | `seen` `{repo: tag}` → new key `seen2` `{repo: {tag, date}}` (migrate takes the date from the cache if present, otherwise 0); the old `seen` left alone for the old version | no tag goes back when two widgets write together |
| hackernews, markets, weather, rates (data widget) | 4 | `@cache/*/…` dropped; HN adds `"storage": true` to the manifest along with the `state` block (`read`, `saved`) | opening the app offline draws the cache, error strip written by the host |
| monitor | 4 | `history:<url>` → state `history`, a map by url (`legacy` a function returning an array of keys, 4.4); `history:index` dropped (maxAge); `history:*` into `obsolete` | one check for every widget with the same url; notify once |
| claude, chatgpt usage | 5 | `@cache/*/last` dropped; `alerts` kept; both declare `formerly: ["glyx.ai-usage"]` | host `aiUsage` source; the countdown runs by tick |
| system, keys, clock | 5 | `@cache/*/history` dropped | host source; glance stays alive on another page |
| timer | 6 | `@w/*/timer:*` kept (still keeping `day`/`done` for old code); `stats` is a new key; the shared keys `timer:<mode>`, `timer:<mode>:moved` are `legacy` (60 s acceptance rule) and then `obsolete` (round 6: no `obsolete`, 12.6) | `host.alarm` reports on time while hidden |
| bookmarks, calendar | – | unchanged (config) | – |

Keys must be computed **exactly as the current code** computes them (including `trim`, including how `levelKey` is joined); one different character is a different key, and the real data is orphaned.

Old keys no longer declared after a plugin moves are deleted by the daily sweep **only if** the manifest lists them in `obsolete` (RSS `["layout:*", "seen:*", "@w/*/seen"]`, Monitor `["history:*"]`; Timer's plugin-scope `["timer:*"]` is in the design, dropped in round 6, 12.6), and for keys still serving as a `legacy` source, only when the rule in 4.7 allows. The host does not delete unknown keys on its own.

### 9.4 Merge rules on import

| Shape | Rule | Example |
|---|---|---|
| `set` | union | the known words of two computers added together |
| `map` | per entry; an entry present on both sides keeps the one with the newer `@at` (or `keepMax`) | saved stories |
| `list` | by `id`; on the same id, the entry with the newer `@at`; entries only on the import side are inserted by relative position | To-do tasks |
| `value` | asks: *Keep this computer's* / *Take from the bundle* (default keep) | card position |

Deletions do not spread through bundles (bundles and snapshots carry no notes of deleted entries, and import does not read this computer's notes: docs/data-safety.md §10.2): a task deleted on computer A but still in a bundle from computer B comes back. This is stated in the preview screen. Question 13.3.

**Different versions.** Each entry of a bundle and of a backup snapshot carries `v`. The merge rules in the table above only apply when the imported entry's `v` equals the `@meta.v` of the same key on this computer (or the key does not exist yet). If they differ, the host does not merge, because `migrate` only runs in the SDK (5.3.3): the host stores the imported entry under a holding key `@import/<key>` with its `v`; on the next `state.load`, the SDK migrates it to the current `version`, merges it into the real key with `state.ops`/`patch` (`by: "host"`) and deletes the holding key. An entry with `v` > the installed plugin's `version` is refused and listed in the preview screen as "needs a newer plugin version".

### 9.5 Downgrades

- New host, old plugin: runs as today through the compatibility layer.
- Plugin downgraded (state `v` > `version`): the SDK only reads that state and does not run `migrate`; the host refuses writes with `READ_ONLY` and the sentence "This data was made by a newer version of the plugin." (`NEWER_PLUGIN`, like every host sentence, written in English), and the card's error strip says it. No data is lost. Distinguished from `STALE_CODE` (4.4.1): the host compares the write's `v` with the `version` of the **installed** plugin: a `v` lower than the installed version is a frame running old code (installed over), `STALE_CODE`, and the shell reloads the frame; a `v` equal to the installed version but lower than `@meta.v` is a downgraded plugin, where reloading does not help, so `READ_ONLY`.
- Glyx downgraded (an old host, **and the old built-in plugins** that come with it, reading new files): `data/<plugin>.json` is still a flat JSON KV; `@meta`, `@at/…` are `@` keys the old host does not touch (`bridge.rs:362-363` blocks plugins from them). Keys that kept their shape (`hidden`, `opened`, `known:*`, `todo:*`, `daily:*`, `@w/*/at:*`) work at once. State that changed shape lives under new keys (RSS's `@w/*/seen2`, Releases' `seen2`, Timer's `stats`, 5.3.3) that old code does not read; their old keys (`@w/*/seen`, `seen`) keep the right old shape until the `obsolete` sweep, so old code runs as before the upgrade, only missing what was done after the upgrade. After the old keys have been swept, the old plugin sees things as the first time (RSS: no story is "new" on the first load; Releases: every repo shows as new until marked). The cache in `cache/` is ignored by the old host: the widget opens empty once and then loads by itself. `trash/` is ignored. To go back exactly to before the upgrade, restore `data.bak-<ts>/`.
- The copy: the first time a new host opens a `data/*.json` without `@meta.format`, it copies the **whole** `data/` to `<data_root>/data.bak-<ts>/` once, before the first write (not deleted automatically; Settings › Data › *Folders* has a cleanup row, 8.1).
- Settings offers to restore `data.bak-<ts>/` when it sees a `@meta.format` higher than the app understands (Glyx was downgraded and then upgraded again through another version).

---

## 10. Performance, security, permissions

### 10.1 Performance

| Place | Cost today | After |
|---|---|---|
| Writing one key | encode + write the whole plugin file (`storage.rs:30, 38`), synchronously | in memory at once; disk batched over 300 ms (except `user`) |
| RSS on each refresh | writes `@w/seen` + `seen:<feeds>` + `@cache/stories` ≈ 100 KB | `seen.set` ≈ 5 KB (400 hashes), `source.put` into the cache file |
| 5 RSS widgets on the same feeds | 5 loads + parses + writes | 1 |
| Monitor 10 targets × 3 widgets | 30 checks, 30 file writes per minute | 10 checks (shared `each`), 10 `ops` merged into 1 disk write |
| Broadcasting events | key only, the receiver reads again | carries the value ≤ 64 KB, no re-read needed |
| Drawing | each plugin decides, often redrawing everything when one mark changes | batched by microtask, render by rAF; `changed` allows changing one part |
| App start | each widget `cache.get` + `config` + `storage.get` in sequence | one `config`, then one `state.load` + one `source.peek` in parallel (4.6) |

There is no longer a ceiling of 20 pending `state.*` writes per frame (dropped 2026-11-24): a write that had to wait in the iframe was lost along with the iframe when it was removed, and `update()` could overtake them. Every write now leaves the page at once, in call order; the shell's per-frame queue (`src/frames.js`) keeps the order and survives the iframe's removal. In exchange, a run of consecutive `patch`es is no longer merged before sending. The plugin's render has no time limit, but the SDK logs a warning when a draw takes over 50 ms (Widget lab shows it).

### 10.2 Security

- `user`/`state` state needs the `storage` permission like `host.storage` (`bridge.rs:158`), and per-plugin `kind:"cache"` needs it too, because it is a store shared between instances. Only per-widget cache and sources do not (like `host.cache`, per instance only, `bridge.rs:170-176`). Without `storage`, `source.put` is limited like `host.cache` (`shared:false`, only the instance's own entries, 1 MB in total, 8.4), so sources do not become a shared storage path that gets around the permission.
- No declaration at run time (`state.declare` not built, 4.8): all state passes the checks at `discover()`, other names fail with `UNDECLARED`.
- A plugin only sees its own files; `instance_id` is set by the shell (`state.rs:231-238`). `state.legacy` reads `@w/` only of the calling instance itself.
- Sources are shared only between instances **of the same plugin**. There is no cross-plugin cache.
- The source cache holds no secrets: `fetch` already strips secrets from the response (`bridge.rs:147-153`). Source keys hash the config; when the config has a secret, `key(config)` receives the stand-in (`secret::hide`, `bridge.rs:129`), so the hash does not reveal the secret.
- An imported bundle is untrusted data: only keys matching a declaration are taken (or `@meta.decl` in the bundle when the plugin is not installed), each value goes through the same size and quota checks, no `@` keys are taken. No code from the bundle runs.
- The `backup/data/` snapshots in the config folder may be synced: there is a switch to turn them off (8.8). Secrets are never there.
- Headless frames have the same permissions and sandbox as cards; no permission is added.
- Labels and count lines from the manifest are shown with `textContent`, not HTML.

### 10.3 New permissions

None. `state` reuses `storage`. Host sources reuse `system`, `keys`, `ai.usage`. A plugin without `storage` gets no shared storage place beyond today's (10.2). `formerly` for third-party plugins is limited by namespace and needs the user's confirmation (4.7), so a plugin cannot receive the data of another, uninstalled plugin.

---

## 11. Testing

### 11.1 Rust

| Test | File | Checks |
|---|---|---|
| `merge_patch_rfc7386` | `svc/storage/` | the examples of RFC 7386 §3; `null` deletes; arrays are replaced |
| `ops_on_set_and_list` | `svc/storage/` | duplicate add/remove; insert `after` a missing id goes at the end; insert of an existing id does nothing; update of a missing id is skipped; `null` in `update.patch` deletes the field |
| `rev_never_decreases` | `svc/storage/` | `delete`, `clear`, `trash_widget`/`restore_widget`, import: a key's rev always increases; deleting the whole file keeps `@meta` or changes `epoch` |
| `stale_code_rejected` | `svc/storage/` | a write with `v` < `@meta.v` → `STALE_CODE`; a missing `@meta.v` = 1 |
| `stamp_missing_at` | `svc/storage/` | entries without `@at` are stamped by `atOf`/position on the first load; the sweep skips unstamped keys |
| `lease_and_frame_closed` | `svc/source.rs` | `put` with an old lease → `STALE_LEASE`; `frame_closed` releases holds and sends `claimable` |
| `apply_pins_auto_ids` | `settings/` | inserting a widget without an id before another widget, removing a page, `set …/id` on another widget: no generated id changes |
| `trash_ids_not_reused` | `settings/` | an id still in `trash/` is not given to a new widget; `widget_restore` when the id is taken → `CONFLICT` |
| `backup_snapshots_hidden` | `settings/` | `backup/data/*.json` is not in `backup_files` and not counted by `prune_backups` |
| `bundle_not_template` | `import/` | a file with `"format":"glyx-bundle"` becomes `Kind::Bundle`, never a `replace_file` with an empty config |
| `concurrent_ops_lose_nothing` | `svc/storage/` | 8 threads × 1000 `ops add` → 8000 elements |
| `cas_conflict` | `svc/storage/` | an old `rev` → `CONFLICT`; `rev` survives re-reading the file |
| `prune_max_age_and_max` | `svc/storage/` | old `@at` dropped; `max` keeps the newest; `user` is never trimmed |
| `quota_per_kind` | `svc/storage/` | a full cache does not make a `user` write fail; full `user` → `QUOTA_EXCEEDED` |
| `keep_max_field` | `svc/storage/` | Releases does not move a tag back |
| `trash_and_restore` | `svc/storage/` | `trash_widget` then `restore_widget` gives everything back; past 7 days the sweep deletes |
| `cache_moves_out_of_data` | `svc/storage/` | old `@cache/*` moves to `cache/` on first open; an old host can still read `data/` |
| `remove_does_not_renumber` (V6) | `settings/` | two RSS widgets without ids, remove the first: the second keeps `rss-2`, `@w/rss-2/` intact |
| `reorder_by_hand_warns` | `config.rs` | swapping two widgets without ids that have `@w/`: no cleanup, a warning |
| `manifest_state_rules` | `plugins.rs` | every rule in 4.8 |
| `formerly_copies_to_each` | `plugins.rs` / `state.rs` | two plugins both declaring `glyx.ai-usage`: each receives its own declared keys, the old file is only deleted when both have copied; a third-party plugin of another namespace is refused |
| `source_claim` | `bridge.rs` (or a new `svc/source.rs`) | one `run` for several `claim`s of the same key; expires after 90 s; `skip` when fresh |
| `backoff_schedule` | `svc/source.rs` | 30 s, 1 m, 2 m, 5 m, then `every`; `RATE_LIMITED` ≥ 15 m |
| `bundle_import_merge` | `import/` | the rules of 9.4; unknown keys refused |
| `read_only_fallback` | `locations.rs` | the chosen folder is gone → the store is `READ_ONLY` |

### 11.2 SDK

`npm test` (`node --test "test/**/*.test.mjs"`) runs these tests, in CI too. They run the SDK in `node:vm` with a fake `parent` answering `postMessage` and a few fake DOM elements, with no DOM library.

| Test | Checks |
|---|---|
| first draw from the cache before the network answers | the order of 5.1.1 |
| batching changes | 5 `patch`es in one task → 1 render, `changed` complete |
| optimistic then rolled back | the host returns an error → the operation is removed from `pending`, `value` = `base`, there is a `setStatus("error")` |
| `base` + `pending` | op1, op2 pending; op1's event arrives before op2's reply: op2 does not vanish |
| old `rev` dropped | a `state` event with a lower `rev` in the same `epoch` does not overwrite; a different `epoch` or `by: "host"` replaces |
| start gate | a `refresh "init"` right after `ready` does not run `claim`, `onData` or an `items.on` handler before the first render |
| `config` does not queue | `refresh "config"` while a load runs for 60 s: the new key is `peek`ed and drawn at once |
| headless still glances | a `display:none` frame (no rAF) still sends `glance` when data changes |
| `each` does not change key for a drawing option | changing RSS's `mute`/`limit` does not call `load` again |
| `complete` with `each` | the last part's `onData` has `complete: true`, the earlier parts `false` |
| `hold()` | render waits until released |
| `migrate` once with two frames | `CONFLICT` → the later frame does not run `migrate` again |
| compatibility layer | a plugin only using `storage.*`/`cache.*` runs as before; `onChange` does not reach the sending frame |
| source key changes | never draws the old key's data |

### 11.3 Widget lab

Lab (`src/lab.js`) adds a **Data** panel: declared state with value, `rev`, size; sources with key, age, error, buttons *Act offline*, *Fail next time*, *Age by 1 day*; a button *Open a second frame* to try two instances in sync. Lab's store is separate (5.4), so experimenting is safe.

### 11.4 Manual checks

1. Two To-dos on the same list on two pages; tick on page 1, go to page 2: already ticked.
2. Vocab: open the panel, mark 5 words, close: the card has already changed its count without moving the mouse.
3. Two RSS widgets without `id` (hand-edited `glyx.yml`); remove the first in the drawer; the remaining one keeps its "new" marks and page.
4. Remove a per-widget To-do, press Undo on the toast: back in the right place, with every task.
5. Turn the network off, open the app: every widget with a source draws the previous data, red dot, the line "Showing data from HH:MM". Turn the network on: refreshes by itself within 5 s.
6. Put the computer to sleep for 20 minutes, wake it: widgets refresh within 10 s, with no lingering connection error strip.
7. Switch HN tabs `top → new → top`: the return to `top` draws at once.
8. Add a symbol to Markets: only one new request (see the `fetch` log).
9. *Settings › Data*: shows "63 words known"; *Delete* Vocab's cache: the known words are intact.
10. Export a bundle, delete the data folder, import the bundle: To-do tasks, known words, saved stories come back.
11. Restore an old config backup that has a removed widget: the widget and its `user` data come back.
12. Move the data folder while marking words continuously: no file is written again in the old folder.
13. Unplug the drive holding the data folder, open the app: the store is read only, with choices, nothing written into the default folder.
14. A System widget on page 2 placed into a pill: the pill keeps updating while page 1 is shown.
15. Update the RSS plugin (installed over): the widget reloads at once, the old `seen` moves to v2.

---

## 12. Order of work

Small and usable first. State before sources, sources before declarative render. Each round stands on its own.

| Round | Work | Files | Done when |
|---|---|---|---|
| **0. Fix existing bugs** | V6: pin ids before structural operations (8.3); broadcast `storage` to the panel's card and to the panel (fixes V3 for the old API); lab does not write the real store; `cache.set` does not swallow quota errors (warn) | `settings/`, `main.js:1321-1325`, `panel.js`, `bridge.rs:517-571`, `glyx-sdk.js:581` | the `remove_does_not_renumber` test is green; Vocab sees the panel's writes without re-checking |
| **1. State store** | `Decl`, `patch`/`ops`/`cas`, `rev`, `@meta`, `@at`, trimming, `glyx:state` sent from Rust; manifest `state` + checks in `plugins.rs`; `state.*` calls; the SDK `state` handle (without `host.widget` yet) usable on its own: `host.state(name)` | `svc/storage/`, `bridge.rs`, `plugins.rs`, `main.js`, `glyx-sdk.js/.d.ts/.d.mts/.mjs` | the storage part of the 11.1 tests is green; `host.supports("state")` |
| **2. Split files, trash, Settings** | `cache/`, `trash/`, quota by kind, batched writes, moving `@cache/*`; new `storage_info`/`storage_clean`; the *Widget data* block; Undo of widget removal; To-do and Vocab move to `host.state` | `svc/storage/`, `settings/`, `locations.rs`, `app-settings.js`, `main.js`, `plugins/glyx.todo`, `packages/cleon.vocab` | Settings shows "63 words known", clears the cache separately; manual checks 1–4, 9 |
| **3. Sources** | `source.peek/claim/put/fail` with lease, `frame` and `frame_closed`, source cache, `each`, `shared`, per-key source schedule in Rust (including several sources and `retryAt`), backoff, offline (`net_state`), resume; `host.widget` with the start gate, `source` + `state` + `render` + `glance` + `onData` + `onTick`; RSS, Releases move | `svc/source.rs` (new), `bridge.rs`, `scheduler.rs`, `window.rs`, `main.js`, `panel.js`, `lab.js`, `glyx-sdk.js`, `plugins/glyx.rss`, `plugins/glyx.releases` | manual checks 5–8, 15; `glyx.rss.json` < 150 KB |
| **4. Backup and bundles** | `backup/data/` snapshots; *Restore* asks about data and pins ids; `.glyx.json` bundle (`Kind::Bundle`) export/import with merge rules; `formerly`; `obsolete` | `settings/`, `import/`, `app-settings.js`, `plugins.rs` | manual checks 10–11 |
| **5. The rest** | HN, Markets, Weather, data widget, Monitor move; tick kept by `host.widget`; Widget lab's Data panel; frames reloaded when the plugin version changes | `plugins/*`, `sdk/data-widget.js`, `src/lab.js`, `main.js` | no built-in plugin calls `cache.*` any more |
| **6. Host sources and headless frames** | `from: "system" | "keys" | "aiUsage" | "clock"`; headless frames for widgets with a route; `glyx:clock` while hidden; `host.alarm`; Timer, System, Keys, Clock, AI usage move | `svc/system.rs`, `svc/keys.rs`, `svc/ai_usage/mod.rs`, `scheduler.rs`, `main.js`, `plugins/*` | manual check 14; the pill does not freeze when the widget is on another page |
| **7. A safe data folder** | `READ_ONLY` while moving and when the chosen folder is gone | `locations.rs`, `svc/storage/`, `app-settings.js` | manual checks 12–13 |

Round 0 can be done at once and depends on nothing. Rounds 1–2 already solve V2, V3, V4, V8 for plugins that only have state. Round 3 solves V1. Round 4 solves V5. Round 6 solves V10. Round 7 adds the missing daily `maxAge`/`max` sweep of V7, and fixes the two data-folder bugs in 5.4 (writes landing in the old folder during a move, two copies drifting apart when the chosen folder is gone).

After each round: update widget-architecture.md §7 (the State table points to this document), §13.3e (the default scope is `plugin` as in the code, `bridge.rs:362`, not `widget` as line 571 says), and settings.md §2 (the folder tree adds `cache\`, `trash\`).

### 12.1 Round 1, done

- **Declaration** (`plugins.rs`): `Manifest` has `state`, `obsolete`, `formerly`. `Manifest::states()` reads `state` into `Decl` (`svc/storage/`) and returns warnings for every rule in 4.8; a wrong state is dropped, the plugin still runs, calls to it fail with `UNDECLARED`. One warning not in 4.8 is added: an unknown field in a declaration (a mistyped `"maxage"` is not silent). Unlike 4.8: the `key` pattern is measured in **bytes** (1–96 bytes, not characters), so every key the pattern produces fits the 128-byte limit of `bridge.rs`. `formerly` only checks that ids are valid, differ from its own id, and share the namespace for a third-party plugin (built-in plugins are recognised by the `glyx.` prefix); it is not compared with the installed plugins because `check_extras` does not know that list. `obsolete` is only read (used in round 4).
- **Store** (`svc/storage/`): `state_load` and `state_write` (one `enum Write { Set, Patch, Ops, Cas, Delete }` in place of the five functions `put`/`patch`/`ops`/`cas` of 8.2), under the existing `Mutex`. `@meta` = `{format: 2, epoch, v, rev, decl}`; `rev` is kept even when the key is deleted; `Storage::clear` still deletes the whole file, so the next read has a new `epoch`. `@meta` is created in memory on the first read and goes to disk with the next write. `@meta.decl` is written per name whenever that name is written, not as a snapshot of the whole `manifest.state`. `@at/<key>` for map/set/list: entries without a time are stamped by position, newest first (5.3.6), on the first read or first write; `atOf` is a function in code, so it is not there yet (round 2, when the first plugin needs it). Trimming by `maxAge`/`max` on write, filtering by `maxAge` on read. `kind: "user"` with `max`: a write that **increases** the number of entries over `max` gets `QUOTA_EXCEEDED`, a write that decreases it still goes through, so old data already over the ceiling is not locked solid. `TOO_LARGE` > 256 KB, quota 1 MB as before; `delete` is never refused for quota. The quota only refuses a write that makes the store **larger** once it is already over 1 MB (comparing the size of the key, `@at` and `@meta` before and after; the old `storage.set` compares the value's size), so a store already over the ceiling can still shrink. The first read stamps `@at` but only saves while the store is still under 1 MB; over it, the file is left as it is (the next read stamps again in memory), so a read never pushes the store over the quota. A write whose disk save fails (disk full, file locked) puts the key, `@at`, `@meta` back as before, so an error means nothing changed. Values are normalised by shape: a set drops duplicate elements, a list drops duplicate ids (keeping the first), a wrong shape gets `BAD_ARGS`; a `patch` into a map where the key holds something else (data of old code) also gets `BAD_ARGS`, and is not replaced with `{}`. The id of a set element (for duplicates and `@at`) tells types apart: the string `"1"` and the number `1` are two elements; numbers carry a `#` prefix in `@at`, strings starting with `#` get one more `#`. `*` in a key pattern matches **at least one** character. `delete_widget` also deletes `@at/@w/<id>/`.
- **Widget lab**: still round 0's in-memory overlay (`Storage::lab`), not yet `lab/<instance>.json` (5.4). Lab's state writes run on a copy of the key, `@at` and `@meta` and then go into the overlay; the real file does not change (test `a_lab_preview_never_changes_the_users_state`). The overlay only keeps the `rev`/`v` of the lab keys it wrote; the rest of `@meta` (`epoch` included) always comes from the real store, so the `(epoch, rev)` of other keys still goes with the value it points to (test `a_lab_revision_goes_with_its_value`). A read in lab copies nothing into the overlay. Lab's events only reach lab cards.
- **Calls** (`bridge.rs`): `state.load`, `state.get`, `state.set`, `state.patch`, `state.ops`, `state.cas`, `state.delete`, `state.legacy`; `plugin_call` adds `frame`. Unlike 8.4: `state.load`/`state.get` also return `name`, `key` (the resolved key, the name when there is no pattern), `storageKey`, `shape`, `version`: the SDK needs `shape` to apply the right merge optimistically, and `version` to attach `v` to writes (`host.state` has no declaration in code). `state.patch`/`state.ops` also take `default`: the page's default value, which the host merges onto when the key is empty (for example `value` in 5.3.4 needs `extra: 0` that the host does not know). Every write returns `{rev, epoch, value}` (`delete` included). The old `storage.set`/`storage.delete` into a key matching a declaration (same scope) go the state path with `v = 1`; `storage.set(key, null)` is a `delete`. Undeclared keys keep the old path, with no `rev`. `state.keys`, `state.declare` not done yet.
- **Events**: `glyx:state` `{plugin, scope, instance, frame, name, key, rev, epoch, value?}` to the `main` window after each write; `value` is absent when > 64 KB (the SDK calls `state.get`).
- **Shell**: `src/frames.js` hands out frame ids (`card:n`, renewed on `reloadWidget`; `panel:n`; `lab:n`) and keeps a per-frame queue of state writes. The queue waits for the previous write's reply before sending the next, in place of the SDK's `seq` numbers: a frame's `postMessage`s already reach the shell in the order sent. `context` also sends `instance` and `frame` so the SDK can compute `by`. `main.js` passes `glyx:state` to every card of the plugin and the open panel (`tellPanel` filters by `instance` for `scope: "widget"`); `lab.js` passes those of `lab.id`. The old `storage` broadcast loop (`main.js`) is kept, so `storage.onChange` runs as before; the SDK does **not** turn `state` events into `storage` (if it did, the callback would run twice). `frame_closed` not done yet (round 3).
- **SDK**: `host.state(name, {key, default, legacy, migrate})` with `base` + `pending` (4.4.1), comparing `(epoch, rev)`, `by: "host"` always replaces `base`, `update` tries up to 5 times, a function `default` runs once per page, the first time it is needed: when opening with nothing stored, it is saved with `cas`; when opening with a value already there, it only runs after a `delete` (by this page or another), and that value is only shown and sent along with `patch`/`ops` as `default`, never saved by itself. `legacy` is a string or an array of strings (`{id}` = the instance id; the function form by config is left to `host.widget`), `migrate` may be async (it is `await`ed), and a synchronous or async error both become `MIGRATE_FAILED`. A failed write is removed from `pending` and rejected; no `setStatus("error")` is sent yet (so `host.widget` in round 3 can set the status itself). `by: "other"` is in the type but not used yet. `supports`: `"state"`, `"state.ops"`, `"state.cas"`. `.d.ts` adds `StateDecl`, `StateHandle`, `StateOp`, `StateOptions`, `LocalText`, `Duration` and the codes of 4.9; `.d.mts`/`.mjs` unchanged (`export type *`).
- **Tests**: Rust `merge_patch_rfc7386`, `ops_on_set_and_list`, `keep_max_field`, `rev_never_decreases`, `stale_code_rejected`, `cas_conflict`, `stamp_missing_at`, `prune_max_age_and_max`, `size_limits`, `concurrent_ops_lose_nothing` (8 threads × 100, not × 1000: each write rewrites the whole file until batched writes arrive in round 2), `a_lab_preview_never_changes_the_users_state`, `a_lab_revision_goes_with_its_value`, `a_read_never_fills_the_store`, `a_store_past_its_quota_can_still_shrink`, `a_write_that_cannot_be_saved_changes_nothing`, `a_map_never_replaces_other_data`, `set_elements_keep_their_type`, `manifest_state_rules`, `state_needs_storage_permission`, `formerly_ids`, `state_targets`, `old_storage_keys_of_a_state`. SDK: `node --test test/sdk/state.test.mjs` runs `glyx-sdk.js` in `node:vm` with a fake shell, no `linkedom` needed.
- No plugin declares `state` yet (round 2 moves To-do and Vocab).

### 12.2 Round 2, done

- **Three files by kind** (`svc/storage/`): `Storage::new` takes the root data folder; each plugin has `data\<plugin>.json` (`user`, `state`, undeclared keys, `@meta`, `@at`; 1 MB as before), `data\cache\<plugin>.json` (`host.cache` `@cache/<id>/…` and `kind: "cache"` state, 4 MB) and `data\trash\<plugin>.json`. A plugin's data file and cache file are always read together, and at that point the `@cache/*` keys in the data file move to the cache file (once; the data file can still be read by an old host), so the start-up `cache.get` of a widget that has not touched `storage.*` yet still sees the old cache. The old `get`/`set` go to the cache file by themselves for `@cache/` keys; `storage.get` of a key declared `kind: "cache"` reads through `state_load`. Unlike 8.1: the cache file has its own `@meta` (epoch, the `rev` and `v` of `kind: "cache"` state, and `used`: each key's write time), not written into the data file's `@meta`, so a write touches only one file. A broken cache is dropped, not renamed `.damaged`. Unlike 8.1: `cache\` and `trash\` are **inside** `data\`, not next to it: the data folder may be a folder the user shares (Settings › Folders, for example `D:\Sync`), where `cache\`, `trash\` may belong to someone else, and moving the data folder copies and then deletes every name in `DATA_ITEMS` in the old folder (and deletes the copy in the new folder on error). `DATA_ITEMS` keeps its four names; `data\` carries both along.
- **Quota by kind** (5.3.7): the data file keeps round 1's rules exactly. The cache file never refuses because it is full: over 4 MB it deletes the oldest keys until under 3 MB, except the key just written. Unlike 5.3.7: "oldest" means **written** longest ago (`at` of a `host.cache` entry, `@meta.used` of state), not used longest ago, because marking on read would turn every read into a write. A cache entry > 512 KB gets `TOO_LARGE` (4.9). The trash is 1 MB, deleting the oldest entries. Sizes are estimated per key (`Sizes`): a write only encodes the keys it touches, not the whole file (8.2); writes other than `edit`/`cache.set` (Settings, trash) re-measure the whole file at the next write.
- **Batched writes** (5.3.8): memory changes at once; the disk is written after 300 ms without a new write, at most 2 s late, by the `glyx-storage` thread (`Storage::start`, called in `AppState::init`; `AppState.storage` becomes `Arc<Storage>`). `kind: "user"` is written at once, and a failed save changes nothing as in round 1. Unlike 5.3.8: **undeclared** keys (the old `storage.set`/`storage.delete`) are written at once too, because the host does not know whether they are user data or marks; so Monitor still writes every minute as before until it declares state (round 5). A batched write whose save fails is kept in memory, retried after 2 s, logged once per new error, and Settings › Data & backups shows the row "Cannot save widget data" (`storage_info.failed`). Flush points: `RunEvent::Exit`, before the updater's `app.restart()`, before `storage_move`'s `relocate` (data folder), and at the start of `storage_info`. Trash and restore write at once.
- **Trash** (8.2, 8.3 items 3–4): `trash_widget(plugin, id, widget, page)` replaces `delete_widget`: it moves `@w/<id>/…`, `@at/@w/<id>/…` and their `@meta.rev`/`@meta.v` into `trash\<plugin>.json` under `{ "<id>": { at, page, widget, keys, rev, v } }`, drops the id from `@meta.seen`, deletes the widget's keys in the cache file. The trash file is written before the data file; on error, things are put back as they were. Unlike 8.1: a trash entry also keeps `widget` (the widget's object in glyx.yml) and `page`, so *Restore* in Settings can rebuild the widget without the shell remembering it; and a widget that stored nothing gets an entry too (so its id is not handed out again for 7 days). Entries past 7 days are deleted at app start (the save thread reads every trash file at start-up), each time a plugin's trash is written, and each time it is listed (`trash()`: Settings, `settings_get.trashed`) or restored from (`restore_widget`), so a Glyx running in the tray for weeks no longer shows, restores or holds the id of a widget past 7 days. `settings::trash_removed` replaces `delete_removed_storage` in `settings_apply` (drawer, Edit layout) and template import. Not done: `settings_restore` (restoring a config backup) still cleans up nothing (8.3 item 2 says a pair that disappears must go to the trash; left for round 4 together with *Restore* asking about data).
- **`widget_restore`** (Tauri command): `{plugin, id, config?, at?: {page, index}, asId?}`; when `config`/`at` are absent they are taken from the trash. Inserts again with an explicit `id` (`apply_to_file`, rev check), then `restore_widget` gives back every key, `@at`, `v`, each `rev` one higher than when it left; `asId` changes the prefix `@w/<id>/` → `@w/<asId>/`. Unlike 8.4: an id currently on the dashboard → `ID_TAKEN`, not `CONFLICT`, because `apply_to_file` already returns `CONFLICT` when glyx.yml changed on disk; only `ID_TAKEN` makes Settings ask and then restore under the smallest free new id, `CONFLICT` only reports an error. With comments in glyx.yml it returns `COMMENTS_WOULD_BE_LOST` like `settings_apply` (unless *Always save* was chosen), and takes `dropComments` like it; the shell asks and retries (`settings.js` `restoreWidget`, used for both Undo and *Restore*). A removed widget's secrets are now deleted after 10 s (a queue in `settings/`, finished off when the app quits), and `widget_restore` keeps them if in time.
- **New ids skip the trash**: `settings_get` returns `trashed` (the ids in every trash); Add widget, Duplicate (`settings.js` `takenIds`) and Add widget in Edit layout (`layout-edit.js`) skip them. Edit layout also skips every id it had when it opened: a widget removed during the session only goes to the trash on *Done*, so if its id were handed out again before that, `trash_removed` would see the `(plugin, id)` pair both before and after and the new widget would get the old widget's data and secrets. Template import: every widget of the template without an `id` is given an explicit id not equal to an id on the dashboard, in the template or in the trash (`settings::pin_new_ids`), and the template's `label` routes follow the new id. Importing a single widget (gallery, `glyx://`) without an `id` also gets an id as with Add widget. This is also the fix for a finding of the round 0 review: a new widget no longer inherits the storage or secrets of a just-removed widget.
- **`state.keys`** (8.4, 8.7): the SDK sends `{keys: [{name, key}]}` after each `host.state` finishes opening, unless the frame is a panel (the Vocab panel views other levels); the host ignores lab and `panel:` frames. Unlike 8.1: `@meta.seen[key]` is `{ "<instance>": ms }` (every widget that reported the key), not a single `{instance, at}`, because two To-dos on the same list report the same key; an instance reporting another key for the same state is dropped from the old key. It is only written when something changed or the previous report is over 1 hour old, and the write is batched. Only `scope: "plugin"` state is recorded (per-widget keys go with the widget).
- **`storage_info`/`storage_clean`** (8.7): each plugin with a data or cache file is a row `{id: "plugin:<p>", kind: "widget", plugin, name, installed, used, size, byKind: {user, state, cache, other}, widgets: [{id, title, page}], entries}`. `entries`: each key of the data file `{key, storageKey, kind, scope, widget?, name?, pattern?, label?, count?, n?, size, used}` (the size includes its `@at`), undeclared keys are `kind: "other"`; the cache is merged into one entry per widget and one shared entry. `count` returns the LocalText as is, Settings fills in `{n}` and picks the language. `used` of a pattern key: `"yes"` when a widget on the dashboard has reported it, `"no"` when nobody reported it and every widget on the dashboard has reported its own keys, otherwise `"unknown"`; a key without a pattern is `"yes"` when the plugin is on the dashboard. An installed plugin with an app `screen` never has `"no"` for plugin-scope keys (`key_used`, see 8.7). An uninstalled plugin: the declaration is read from `@meta.decl`. Two entries are added: `trash` (`widgets: [{plugin, id, at, title, page, size}]`) and `caches` (total cache). `storage_clean` takes `cache:<p>`, `state:<p>`, `reset:<p>:<id>` (per-widget `kind: "state"` state, plus cache; per-widget `user` and undeclared keys are kept, because the host cannot tell an undeclared plugin's `host.storage.widget` keys from user data; *Reset* is disabled when the widget has nothing to reset), `entry:<p>:<storage key>`, `all:<p>` (deletes the data and cache files, a new epoch as the old `Storage::clear`), `trash`, `caches` and the three old items; `widget:<p>` is refused with "unknown item". Every key deletion keeps `@meta` and increases the `rev` of declared keys (`Storage::clean`), then sends `glyx:state` without `frame` (the SDK takes it as `by: "host"`, `bridge::tell_host`). It still returns the list of instances for the shell to reload (except for cache and trash), for old plugins that keep values in variables. Unlike 8.7: the id name `caches` for *Clear all* of every widget's cache (8.7 did not name it).
- **Settings** (`app-settings.js`): a new *Widget data* block between *Folders* and *Clean up*; *Clean up* only keeps old backups, Claude Code status files, the WebView2 cache. One row per plugin (size, number of widgets, a summary "Known words · en 63 · cache 52 KB"), *Show* opens the parts: *Your data* (one row per `user` key, the count line, a coloured warning when no widget shows it, *Delete…* asking with the number), *Per widget* (*Reset*; a widget no longer on the dashboard gets *Delete*), *Marks and places* (*Reset*), *Cache* (*Clear*), *Other data* (*Delete*), *Everything* (*Delete all…*). Then *Trash* (*Show* lists each widget with *Restore*, *Empty*) and *Cache of every widget* (*Clear all*). Not there yet: the `⋯` menu with *Export this row*, *Rename/merge into…*, the *Export…/Import…* buttons (round 4). English text like the rest of Settings; state labels in the system language (`form.js` `text`).
- **Undo of widget removal** (8.5): removing a widget in the drawer (`settings.js` `confirmRemove`) shows the toast *Removed "…". Undo* (`main.js` `settingsEnv.undoRemove`, a `dialog.js` toast), and Undo calls `widget_restore` with the old position. No toast yet for widgets removed in Edit layout (restored in Settings › Data & backups › Trash).
- **To-do** (7.4, 9.3): `manifest.state.items` (`plugin`, `user`, `list`, `key: "todo:*"`), the code uses `host.state("items", {key: "todo:" + (list || "default").trim()})`; drops `queue`, `change(fn)`, `reload`, `storage.onChange`, `pointerenter`. Add/edit/tick/delete are `ops`; Undo inserts again by `{after: id}` instead of by position. While a task is being edited, incoming changes only update `items` and draw when the field is left, whatever that edit does (editing or deleting a task another widget already deleted changes nothing, so it does not draw by itself). `key` only changes once `host.state` has finished opening (`wanted` for a pending open); a failed open closes the old handle and leaves the list empty, so the old list is not drawn or written under the new name. A list whose name is only whitespace gives a `todo:` key that does not match `todo:*` (`*` needs at least one character, 12.1), and the widget reports an error instead of reading that key.
- **Vocab** (7.2, 9.3): `manifest.state` declares `known` (`set`, `user`, `known:*`), `daily` (`daily:*`), `voiceHint` (`voiceHint:*`), `at` (`widget`, `at:*`), `seed` (`widget`); no `learning` yet (the feature does not exist yet). The code opens five handles after loading the pack (`openStates`, the same keys as before, no data copied); drops `pending`, `saving`, `flushKnown`, `storedKnown`, `storage.onChange`. The manifest's `refresh` (10 minutes) stays until there is a clock while the window is hidden (8.5, round 3): without it, the scheduler skips the widget and `onTick` stops while the window is hidden, so the word of the day in the tray and pill does not change overnight. `toggleKnown` is `ops add/remove`; unmarking also deletes old ids that point to that word through `pack.renamed` (the old code rewrote the whole renamed set, so it did this implicitly). `rollDaily` uses `update()` on the stored value, so two widgets crossing midnight together give one word; on error the chosen word is still shown, unsaved. `seed` is a function `default`. The "storage full" toast stays (the SDK does not report write errors by itself yet).
- **Tests**: Rust `cache_moves_out_of_data`, `quota_per_kind`, `batched_writes_reach_the_disk`, `trash_and_restore` (including `asId` and past 7 days), `a_trash_that_cannot_be_saved_keeps_the_data`, `trashes_what_one_widget_left` (replacing `deletes_what_one_widget_left`), `state_keys_say_what_is_used`, `clean_keeps_revisions`, `trash_ids_not_reused` (`fresh_id`, `pin_new_ids`, `ID_TAKEN` of `restore_patch`), `storage_info_rows`, `a_shared_folders_own_cache_and_trash_are_left_alone` (`locations.rs`); `cache_moves_out_of_data` reads the cache key first, `trash_and_restore` also checks expiry while the trash file is still open; old tests read files in `data\` and flush before reading the disk. `concurrent_ops_lose_nothing` runs 8 × 250 `kind: "state"` writes (not 8 × 1000: each write still copies and measures the whole set, and the debug build took up to 150 s). SDK: "a card says which key it uses, a panel does not".

### 12.3 Round 3, done

- **Sources on the host** (`svc/source.rs`, new): `Sources` in `AppState.sources`, one `Mutex`. The key is `(plugin, source, keyHash, part)`, plus `owner` when the entry belongs to one instance. Cache entries live in round 2's cache file (`data\cache\<plugin>.json`) under the key `@src/<source>/<keyHash>[~<owner>][/<part>]`, value `{data, at, error, errAt, fails, until, users, used, keep}`; written through `Storage::source_set` (like `cache.set`: never refused for being full, an entry > 512 KB is `TOO_LARGE`; `evict` orders source entries by `used`). The part living in memory: each key has the frames using it (`frame` → `{instance, every}`), the lease, the waiting frames, `next`, `retryAt`. The calls `source.peek`, `source.claim`, `source.put`, `source.fail` go through `plugin_call` (`bridge.rs`), no permission needed; the Tauri commands `frame_closed {frame}` and `net_state {online}` (registered in `main.rs`).
  - **A frame's period**: the instance's `refresh:` in glyx.yml (`Instance.own_refresh`, new) > the source's `every` > `manifest.refresh.default`; the key's period is the shortest period among the frames using it. The first scheduled run is one period (±10 %, as in `scheduler.rs`) after the `at` of the data present, or after registration when there is none. After each `put`, `next` = that time + the period (±10 %).
  - **`claim`**: offline → `skip` + `OFFLINE` (no backoff burned, nothing written); another frame holds a valid lease → `wait` (the frame is put on the waiting list); otherwise by the table in 5.2.2 (`init`/`config`/`route`/`manual` not fresh: `skip` when the data has no error and is younger than half a period, with period 0 when it is within `keep`; `interval`: `skip` when another frame ran within half a period; `resume`: `skip` when younger than one period; `retry` and ↻ always `run`). While rate limited (the entry's `until` is still in the future), every reason except `retry` and ↻ (`manual` + `fresh`) gets `skip` with the stored error and `retryAt`; `until` is in the entry on disk, so it survives the card being rebuilt (page change and back), and a rebuilt key takes it as its `retryAt`. A frame that sent `frame_closed` in the last 60 s is refused `claim` (`FRAME_CLOSED`): `frame_closed` runs synchronously while `plugin_call` is async, so a claim the old page sent just before could arrive afterwards and make the dead frame a user, lease holder and tick receiver of the key forever. `run` returns `{lease, startedAt, every, next}`; a lease expires after 90 s. When the same frame calls `claim` again, its old lease is replaced. Every answer carries `every` (the real period) and `next`, so the SDK can compute `stale` and `status.next`.
  - **`put`/`fail`** only accept a live lease, or a lease that has ended (expired — including just expired before the 1 s round has released it —, frame closed, replaced; remembered for 10 minutes) whose `startedAt` is newer than the entry's `at`; otherwise `STALE_LEASE`, nothing stored, nothing broadcast. `put` clears the error, `fails`, `retryAt`, resets `next`, adds the instance to `users` (at most 16). `quality: "partial"` stores a `PARTIAL` error next to the new data. `fail` increases `fails`, sets `retryAt` by the backoff 30 s, 1 minute, 2 minutes, 5 minutes, then the period (never more than the period; with period 0, every 5 minutes), `RATE_LIMITED` at least 15 minutes, `error.retryAfter` (seconds, from `Retry-After`) if longer; data past `keep` is dropped. `RATE_LIMITED`, or a `retryAfter`, writes `until` = `retryAt` (see `claim`); `put` clears it. A key's first error within 60 s after waking or the network coming back is retried after 10 s and not counted — unless it is a rate limit, which says by itself how long to wait.
  - **The schedule** runs in `scheduler.rs`'s 1 s round (`Sources::due`): an expired lease → `glyx:source {claimable: true}`; a due key → `glyx:tick` as an object `{plugin, instance, frame, source, keyHash, owner, parts, reason: "interval" | "retry"}` to **one** frame (cards before panels, never a lab card); other parts of the same key that are almost due (within 10 % of the period) go along, so a widget loads its parts together. While waiting for `retryAt`, the schedule does not run that key earlier. Window hidden: the frame receiving the tick is chosen among the frames of widgets with a label route (tray, pill), as in `scheduler.rs`; a key with no such frame does not run. (Picking the first frame and only then looking at routes would leave a tray widget sharing a feed with an ordinary card frozen while the window is hidden.) Offline: nothing is due. `scheduler.rs` skips instances that already have source keys (`Sources::instances`), so `onRefresh` plugins still get the old tick (an array of ids) while widgets declaring sources are not loaded twice.
  - **Sharing and permissions** (8.4): `shared: true` by default. An entry belongs to one instance (`owner`) when the source declares `shared: false`, when the plugin has no `storage` (whatever the page asks for), and for lab instances. A plugin without `storage`: all its `@src/` entries total at most 1 MB, the entry written longest ago goes first (`source_set(…, room)`).
  - **`keep`** (default 1 day, `"forever"`): `peek` does not return data past `keep`; `fail` drops it from the entry. Every hour, `@src/` entries of open cache files that no frame uses and that are past `keep` (counted from the last write) are deleted. Removing a widget (`trash_widget`) or deleting its data (`Clean::Widget`) also deletes its own entries (`@src/<source>/<keyHash>~<id>[/<part>]`), together with `@cache/<id>/`, so dead entries do not take up the 1 MB of a plugin without `storage` and a reused id does not inherit old data.
  - **Event** `glyx:source {plugin, source, keyHash, part, owner, kind: "put" | "fail" | "release", at, error, instance, frame, claimable?, data?}`; `data` is present when ≤ 64 KB.
- **SDK** (`sdk/glyx-sdk.js`): `host.widget(def)` with `source` (`load`, `key`, `each`, `every`, `keep`, `staleAfter`, `trim`, `valid`, `shared`), `state`, `tick`, `view`, `render`, `glance`, `icons`, `onData`, `onState`, `onTick`, `hold`; returns a `WidgetHandle` (`state`, `config`, `data`, `status`, `refresh`, `invalidate`). The start gate exactly as 4.6: `config` → keys → `state.load` (one call for every state) + `source.peek` + icons in parallel → `migrate`/`legacy` → first `render` (synchronous, when the frame is shown) → the gate opens → `claim` with the heaviest held reason (`config`/`route` arriving before `config` is asked become `init`; arriving after it was asked, at the gate it first redoes the work as `refresh "config"`/`"route"`, then claims the remaining parts with the held reason, so new options or a new route are not lost) → the `items.on`/`actions.on`/`onPanelResult` handlers and `source` events that arrived early run in order. `refresh "config"`/`"route"` does not queue: read the config (route: no), recompute keys, parts whose key changed are `abort`ed and `source.leave`d, `peek` the new keys, draw (cache or `null`, never the old key's data), `claim` the new parts with that reason; a state whose `key(config)` changed opens the new key. Batched by microtask; each batch always sends `glance` and `setStatus` (only when different from the last), `render` by rAF, only when `visibilityState` is not `hidden` and `context.visible !== false`, never nested, and a throw becomes `setStatus("error", "render: …")`. `hold()` holds at most 30 s, rechecked on `focusout`/`pointerup`/`keyup`. `status` as 4.2 (merging `parts` for `each`, `PARTIAL` when some part still has data), mapped to the dot by the table in 4.2 and sent with `{at, stale}`. `onData` runs after the data is in and before render, `runner` true in the frame that `put`, `complete` per claim. The frame running `load` also keeps the data after `trim` like every other frame of the key (a 100-story feed is no longer 100 in this frame and 60 in that one). `source` events and `claim` answers travel two different paths: if another frame's `put`/`fail` arrives before the `wait` answer, the part counts as done (no longer `loading`, the claim counts as finished); if `claimable` arrives first, claim again. Data dropped for being past `keep` adds `"data"` to `changed`. At most 6 `load`s in parallel, `ctx.fetch` carries that run's `fresh` and throws `ABORTED` after being aborted, aborted after 90 s (`TIMEOUT`). `host.hash` (SHA-256 in plain JS, base64url, remembering 1000 results), `host.partial`, `host.reject`; `host.setStatus(status, message, {at, stale})`; `supports`: `"widget"`, `"source"`, `"source.each"`, `"source.shared"`, `"hash"`. Old plugins change nothing: `onRefresh` receives `resume`/`retry` as `interval`, `route` as `manual`. `.d.ts` adds `WidgetDef`, `SourceDef`, `LoadCtx`, `LoadResult`, `RenderArgs`, `SourceStatus`, `Changed`, `DataEffectArgs`, `WidgetHandle`; `RefreshReason` adds `route`, `resume`, `retry`.
- **Shell**: `frames.js` has `frameClosed(frame)`. `main.js` calls it for cards leaving the page or starting over (`renderPage`) and before `reloadWidget` changes the frame; `panel.js` when the panel closes; `lab.js` in `previewCard`'s `destroy`. `glyx:source` goes to every frame of the plugin (cards, panel; an entry with `owner` only to that instance's frames; lab's only to its lab cards), and the SDK filters by `keyHash`/`part`. `glyx:tick` in object form goes only to the right frame (card or panel) with `{event:"refresh", data: reason, source: {source, keyHash, parts}}`; the array form as before. `online`/`offline` → `net_state`, also sent at app start; `online` and `glyx:resume` → after 3 s every card and panel receives `refresh "resume"`. A panel changing route sends `refresh "route"`. `setStatus(w, status, message, {at, stale})`: the error strip writes "… Showing the data of HH:MM" (another day adds the date), a faded dot and the tooltip "As of HH:MM" when `stale`, "Updated X min ago" from the latest `at`. The theme is also sent to the open panel. `context.visible` for stack members (sent again when the shown card changes). Cards carry `pluginVersion`; `reuse()` does not keep the frame when the version changes and closes that plugin's panel (manual check 15).
- **RSS** (`plugins/glyx.rss`, 0.4.0): `host.widget` with an `each` source per feed URL (`key` empty, `keep: "1d"`, `trim` 60 stories per feed), `hidden`/`opened` (plugin/state/map, 30d/400, the same old keys) and `seen` (widget/state, new key `seen2`, `version: 2`, value `{feeds: hash(feed set), keys: [hash(story key)]}`, `legacy` only `@w/{id}/seen`), `tick: "minute"`, `glance`. "N new" keeps its old meaning: `onData` when `complete` compares with `seen` read before the write, seeding when absent or when the feed set changed. All drawing, mute, paging, More, hide/unhide/Undo, viewing hidden stories, greying opened stories, images, "+N" grouping, the five variants and the ticker stay as they were; only "N feeds failed" is read from `status.parts`. Changing `mute`, `limit`, `pages`, `showImages` or the variant does not reload. A change of only `status` (and `now`) only updates the "N feeds failed" line and does not redraw the stories, so slides and the ticker do not start over on every claim. `glance` works out the labelling (outlet/site) from the stories itself, because the SDK sends it before drawing. No feeds: `render` reports an error on every draw, with the broken URL's error when there is one, instead of a generic "No news source".
- **Releases** (`plugins/glyx.releases`, 0.2.0): an `each` source per repo, `key: {prereleases}`, `keep: "7d"`, the manifest's period (1 hour); 403/429 → `RATE_LIMITED` with `Retry-After`. `load` only returns every release of the repo (dates in ms), `top`, `more`, `burst`; the "earlier" part by `limit` is computed when drawing (`listOf`), so changing `limit` does not reload. `seen` → the new key `seen2` (plugin/state/map, `keepMax: "date"`, `version: 2`, `{repo: {tag, date}}`), reading the old `seen` through `legacy` with `date: 0`; drops `inTurn`, `readSeen`, `markSeen`, `storage.onChange`, `host.cache`. Newly seen repos are marked in `onData` (idempotent, `keepMax` prevents going back). With no repos left the list is empty and the glance line says "No releases", as before.
- **Tests**: Rust `source_claim`, `lease_and_frame_closed`, `offline_skips_without_backoff`, `backoff_schedule`, `schedule_by_key`, `keep_expiry`, `shared_dedupe`, `permission_limits`, `hidden_window_ticks_a_routed_user`, `rate_limit_holds_every_claim`, `a_closed_page_claims_no_more`, `a_lease_that_just_ran_out_still_puts`, `lab_starts_from_the_users_data` (`svc/source.rs`); `trash_and_restore` adds per-instance source entries (`svc/storage/`). SDK `test/sdk/widget.test.mjs` (`node:test` + `node:vm`): `host.hash` against `node:crypto`, the start gate, batching, status mapping, `each`/`complete`/`runner`, waiting then `claimable`, key changes, hidden frames still glance, `hold`, `legacy` by config, old reasons for `onRefresh`, a status the plugin set itself kept across ticks, new options during start-up, events arriving before the `wait` answer.

Differences from the design, and why:

- **The SDK hashes source keys**, not the host (4.3, 4.3.2): `keyHash` = the first 16 hex digits of SHA-256 over normalised JSON (object keys sorted), computed in the SDK (which already has SHA-256 for `host.hash`). The SDK needs the hash to match events against its keys; the host only checks the shape (1–64 characters `[A-Za-z0-9_-]`) and never sees the key's value. So the cache entry has no `key` field (the key's JSON for display) as in 5.2.1.
- **An added call `source.leave {source, key, part?}`**: a frame says it no longer uses a key (config change, `invalidate("view")`), so its lease is released at once and the schedule does not send ticks for a key it dropped. 8.4 only has `frame_closed` for a whole frame.
- **`glyx:source` goes to every frame of the plugin**, and the SDK filters (8.5 says "the frames with that `keyHash`", with the SDK reporting keys through `context`): simpler, and the shell need not keep a key table; `owner` entries still go only to that instance. The event adds `kind` and `owner`; `glyx:tick` adds `frame`, `keyHash`, `parts`, `owner` to reach the right frame and the right parts.
- **Waking up** is measured with the wall clock in the 1 s round (a jump > 60 s) and sends `glyx:resume`, rather than listening for `WM_POWERBROADCAST` (5.2.4): no need to hook into the window's message loop, and it also catches the computer hanging for a long time. `window.rs` is unchanged.
- **A `put` over 512 KB** returns `{at: null, error: {code: "TOO_LARGE"}}` instead of an error, so the host still sends `claimable` to waiting frames (the lease has been used); the SDK still draws that data within the session and logs it.
- **Lab**: the source entries of a lab instance are its own and live only in the memory of `Sources` (never on disk); `peek` falls through to the shared entry when lab has none. `lab_open` clears those entries at the same time as lab's storage (`Sources::lab_clear`), so reopening lab starts from the user's data; at most 64 entries for all lab instances (previewing many presets), the entry used longest ago goes first. No `lab/<instance>.json`, no `lab_close` (5.4, 8.4): several lab cards share one instance, so removing the instance in one card's `destroy` would break the others; left for the round with lab's Data panel. Lab cards never receive schedule ticks (as `scheduler.rs`, only dashboard widgets).
- **Not done** (later rounds by §12, or outside this round's scope): several sources `sources` and `remember` (round 5), `revive` and host sources `from` (round 6), headless frames, `glyx:clock`, lab's Data panel; the `Draft` layer for previews in the drawer (5.4, 8.5 row "Preview"): a preview still reloads the real card, so one RSS preview can seed `seen` with the draft feed set.
- **RSS** does not set `every` (§7.1's example `10m`): it keeps the manifest's 15-minute period as today. `page` did not become state (it stays session view as today; saving the page is a new feature). `saved`, `later` not done (a later step). `atOf` does not exist yet (12.1), so the first read stamps the `@at` of the old `hidden`/`opened` by position: the old RSS stored them newest first, so `max: 400` keeps exactly the newest entries; the 30-day `maxAge` of old marks counts from the upgrade. `manifest.obsolete` declares `layout:*`, `seen:*`, `@w/*/seen` but nothing sweeps yet (round 4); the old `@cache/<id>/stories` stays in the cache file until pushed out or the widget is removed. No more throwing when every feed fails: the source's merged error (the error of the most recent broken feed) goes on the error strip; "No news source" is a `setStatus("error")` from render.
- **Releases**: `migrate` cannot read `date` from the old `@cache/<id>/releases` (`state.legacy` does not read `@cache/` keys), so the moved marks have `date: 0`; `isNew` then behaves as before (a repo's newest release is new until it is the marked one), and the next click records the real date.
- **`complete` when the last part fails**: `onData` only runs for arriving data; if the last part of a claim fails (or is `skip`ped) while some other part brought data, the SDK calls `onData` once more with `complete: true` and no `part`, so work that needs every part (seeding `seen`) still runs.
- **`now`** changes on every draw, not only by `tick`; `changed` only contains `"now"` when a tick arrives. `hour`/`day` ticks align to the page's clock (the same system time zone as `host.timeZone` today).
- **Stack**: `context.visible` stops drawing of a hidden card; when shown again the SDK draws once with every accumulated change.
- **A `setStatus` the plugin calls itself** is kept until the source's status changes (the SDK only sends the source status when its JSON differs from the last one sent), not only until the next batch: otherwise RSS's minute tick with no feeds would replace the "No news source" error with "ok". A `render: …` error goes away at the first draw that does not throw (the SDK sends the source status again before that draw).
- **RSS `seen`** only reads `@w/{id}/seen` through `legacy`, not `seen:<feeds>` (§7.1): since the upgrade nothing writes that shared key any more, so a new widget (added, duplicated, preset) reading it would see every story since the upgrade as "new". A widget without its own key starts empty, and its first load counts nothing as new. An old widget with only `seen:<feeds>` (a very old version) loses "new" once.

### 12.4 Round 4, done

- **Snapshots with the config backup** (`backup.rs`, new): `write_with_backup(path, dir, old, new, data: Option<&Storage>)`; `apply_to_file` and `replace_file` also take `data` and every real caller passes `Some` (`settings_apply`, `widget_restore`, `add_widget` and template import in `import/`), `upgrade_file` and `settings_restore` pass `None`, tests pass `None`. After writing `glyx-<stamp>.<ext>`, `backup::snapshot` flushes the store (`Storage::flush`), takes every `kind: "user"` key of every plugin (`Storage::export`) and compares `{plugin: {key: rev, "@epoch": epoch}}` with `backup\data\index.json`; if different, it writes `backup\data\<stamp>.json` with **exactly** the yml's stamp (including `-2` when there are two in one second). Over 5 MB, the file only has the changed plugins and `base: <previous stamp>`; `backup::load` applies the chain from the full snapshot (at most 64 levels, a loop means broken). Pairing: `backup/glyx-<stamp>.yml` uses the newest snapshot with a stamp ≤ (compared by second, then the `-n` number). `backup::prune` runs in `prune_backups` and after *Clean up › Old config backups*: keeps the snapshots a kept yml uses, their `base`s, and the newest. The switch *Back up your data with the config* (Settings › Data & backups › *Config backups*, on by default, `state\prefs.json` `backupData`, command `data_backup`). A snapshot that cannot be written is logged and does not block the save.
- **Plugin declarations in the store**: `write_with_backup` only has `&Storage`, so `Storage::declare` takes the declarations of installed plugins at each plugin scan (`AppState::reload`); uninstalled plugins are read from `@meta.decl` (`plugins::decls_from_raw`, shared with `settings::decls_of`).
- **Restore** (`settings_restore {name, mode}`, `settings_restore_preview {name}`): reads the paired snapshot *before* writing (the cleanup may delete it). Backup widgets without an `id` are written with the `id` they had in the backup (`pin_ids`), except in a YAML file with the user's comments (kept verbatim, the numbering is the same anyway). Widgets that disappear go to the trash (`trash_removed`), their secrets deleted after 10 s as in Settings; a widget the backup brings back that is in the trash gets all its data back through `restore_widget` (even with *Config only*). `mode: "data"`: `backup::merge` merges `user` state with `scope:"plugin"` by 9.4; `user` state with `scope:"widget"` only for widgets on the dashboard after the restore (that is, the backup's), and only keys this computer does not have. The preview returns `changes` (by plugin and state: `added`, `updated`), `widgets`, `untrash`; Settings asks *Restore your data from then too?* with *Config and data* / *Config only* / *Cancel* when there is something to give back, otherwise it asks as before.
- **Merge rules** (`svc/storage/`: `merge_entry`, `merge_in`, `merge_value`, under the `Mutex` through `edit_with`, `edit` with extra keys): a key this computer does not have yet takes the whole value, at its `v`, with the bundle's `@at` (stamped by position when missing); with the same `v`, sets take the union, maps go per entry (newer `@at`, or `keepMax`), lists by id (newer `@at`; a new entry is inserted after the entry before it in the bundle that this computer has, otherwise before the entry after it, otherwise at the end), values keep this computer's unless taking the bundle's is chosen; then trim by `maxAge`/`max`, check 256 KB and the quota, `rev + 1`, `@meta.decl[name]`. A different `v` goes into `@import/<key>` = `{v, value, at, take}`; `v` > the installed plugin's `version` is `TooNew`, not written. A dry run (`dry`) for the preview. `trash_widget`/`restore_widget` carry `@import/@w/<id>/…` along.
- **SDK** (`glyx-sdk.js`): `state.load` also returns `held` (the value in `@import/<key>`); once `openState` has opened, `mergeHeld`: `migrate` from `held.v` to `version`, then call `state.merge {name, key, value, v}`; the host merges by 9.4, deletes the holding key in the same write and sends `glyx:state` without `frame` (`by: "host"`). `state.legacy` also sends `name` (see `obsolete`). Tests: "a value a bundle brought at an older version is migrated, then merged on the host", "a held value a newer version wrote, or one that fails to merge, waits; the state opens".
- **The `.glyx.json` bundle** (`backup::bundle`, `data_export {state?, only?}`): `{format: "glyx-bundle", version: 1, exported, app, config, data: {<plugin>: {plugin: <version>, decl: {name: declaration}, entries: [{name, scope, key, widget?, shape, v, value, at?, optional?}]}}}`; by default only `user`, `state: true` adds `kind: "state"` (marked `optional`); never cache, undeclared keys, secrets, `state\`. The save dialog is `tauri-plugin-dialog` on the Rust side (`blocking_save_file`, like `storage_pick_folder`), and Rust writes the file. `only: [{plugin, key}]` is a row's *Export…*: without glyx.yml.
- **Importing a bundle** (`import/`): `kind_of` recognises `"format": "glyx-bundle"` **before** the template branch → `Kind::Bundle`, `Pending::Bundle((Bundle, rev))`. A 16 MB ceiling for every non-`.zip` file (dropped on the window, command line, *Import…*), checked on the base64 length before decoding (`decode_file`); `.zip` stays 4 MB, templates and widgets stay 512 KB in `prepare`. The preview screen (`bundle_summary`): per plugin, how much will be added (the shell's `describeChanges`), the number of widgets getting their own data back, plugins not installed, entries needing a newer plugin version, entries waiting for the widget to move version, the number of differing values, and the bundle's glyx.yml as a template (`prepare(Kind::Template)`). `import_apply {nonce, page, mode, values, optional}`: `mode: "config"` applies the bundle's glyx.yml as a template (`use_template`: `pin_new_ids` + `replace_file` with a snapshot), `scope:"widget"` entries change `widget` by the pairs from `rekey` (which now returns `(old, new)` too, kept in `Pending::Template`) and from `pin_new_ids`; entries of widgets not on the dashboard are dropped. Returns a `Report` for the shell to show in a toast. Plugin not installed: the data still goes into `data\<plugin>.json` with the bundle's `@meta.decl`. *Import…* in Settings (`data_import_pick`) picks a file and goes through `import::open_file` like a file dropped on the window.
- **`formerly`**: `Manifest::formerly_ids()` (valid, different from its own id, any id for built-in plugins, the same namespace for third parties). `Storage::adopt` copies the `scope:"plugin"` keys that the new plugin declares (no `kind: "cache"`, no `@cache/`, `@w/`, `@…`) and that the new file does not have yet, with `@at`, `@meta.v`, `rev` = max(old, new) + 1; the old file records `@meta.copied`, and is deleted along with its cache file once every plugin that declared that id (and is allowed) has copied. Built-in plugins copy at each plugin scan (`backup::adopt_formerly`, `AppState::reload`), third-party plugins wait: Diagnostics lists them (`settings_get.adopt`) with *Allow* (`data_adopt`). Claude usage and ChatGPT usage do **not** declare `formerly` yet: their manifests declare no `state` (`alerts` is still an undeclared key), so there is nothing to copy; left for round 5, when they declare `alerts`.
- **`obsolete`** (`Manifest::obsolete_patterns`, `Storage::sweep_obsolete`, `backup::sweep`): patterns without `@` (shared keys), `@w/*/<key>`, and also `@cache/*/<key>` (old `host.cache` entries in the cache file); at most one `*`, must have a character other than `*`, a pattern overlapping a declared state's keys is dropped with a warning (`check_extras`). The sweep runs 60 s after app start and then every 24 h (the `glyx-sweep` thread), only for plugins that already have a file. RSS also declares `@cache/*/stories`, Releases declares `obsolete: ["@cache/*/releases"]` (12.3: these two keys were left behind). Tests: `obsolete_sweep`, `obsolete_patterns`.
- **Settings › Data & backups** (`app-settings.js`): a *Move your data* row (*Export…* asks whether to include places and marks; *Import…*); each *Your data* row has *Export…*, *Merge…* (pattern keys: merge into another row of the same state or give a new name, `storage_merge_key`), *Delete…*; the backup switch; Restore asks about data. The bundle import dialog in `main.js` (`bundleBody`): *Data only* / *Config and data* (shows the list of glyx.yml changes when chosen), *Keep this computer's* / *Take the file's* when values differ, the box *Also places and marks*, the line "Deleting does not travel". Choices are `f-seg` (background fill), no coloured bar on the left.
- **Tests**: Rust `snapshot_only_on_rev_change`, `delta_chain_and_pairing`, `pruning_keeps_used_bases`, `restore_merge_counts`, `bundle_round_trip` (`backup.rs`); `merge_rules_per_shape`, `version_mismatch_waits_for_its_page` (holding key, `merge_held`, `TooNew`, trash), `formerly_copies_to_each`, `obsolete_sweep` (`svc/storage/`); `bundle_not_template`, `bundle_size_cap` (`import/`); `backup_snapshots_hidden`, `restore_pins_ids` (`settings/`); `obsolete_patterns`, and `formerly_ids` adds `formerly_ids()` (`plugins.rs`).

Differences from the design, and why:

- **The SDK merges holding keys with one `state.merge` call**, not with `ops`/`patch` (9.4): the rule "the entry with the newer `@at` wins" needs the bundle's `@at`, which only the host has; one call also deletes the holding key in the same write, so two frames do not merge twice. A key this computer **does not have yet** takes the value at the bundle's `v`, without a holding key: on the next `state.load` the SDK migrates it like any old value, and an open page migrates it when told (`glyx:state` carries `v`, see the fixes after the second review). `migrate` failing while merging a holding key, or `held.v` > `version`: the holding key stays, the SDK logs a warning, the state still opens (no `MIGRATE_FAILED`: imported data must not break the widget). Lab frames never merge. A widget open during the import does not reload by itself: keys written directly are reported with the host's `glyx:state`, holding keys are merged the next time the widget opens.
- **Knowing which old keys are a `legacy` source**: `legacy` lives in code; the host does not know in advance. The SDK sends `name` along with `state.legacy`; a key matching an `obsolete` pattern makes the host record `@meta.legacy[<pattern>] = <name>` (`@w/<id>/` becomes `@w/*/`). `@meta.migrated[<name>]` takes the widget's id (or `"*"` for shared state) on **every** write of that state, not only right after a `legacy` read; and the sweep counts a widget as having a value when it is in `migrated` **or** has a stored value, so widgets moved in round 3 (before `migrated` existed) need not wait 90 days. Old keys nobody has read through `legacy` yet (the host does not know whether they are a source): a key of a widget on the dashboard is kept until that widget has written some declared state (has run the new code), a shared key until the plugin has written some declared state; `@w/<id>/` keys of an id no longer on the dashboard are swept once that id has been absent for a week across sweeps (`@meta.absent`, see the fixes below). The 90 days count from the first sweep that saw the pattern (`@meta.obsolete[<pattern>]`). The daily `maxAge` sweep of 5.3.6 is still missing.
- **`formerly`**: "the first time the plugin is seen" is each plugin scan where the plugin's name is not yet in the old file's `@meta.copied` (recorded in the old file, not the new one, so several plugins can receive one file). "Not equal to an installed plugin" is checked at copy time (an old id still installed is skipped), not in `check_extras`, because `check_extras` does not know the plugin list. Third-party plugins only have *Allow*, no *Decline*; the old data still shows in *Widget data* to be deleted.
- **Restore**: `value` state with `scope:"plugin"` always keeps this computer's (no question, unlike bundles). A widget's own data is given back **per key** this computer does not have, not per whole widget. `settings_restore` now also deletes the secrets of widgets that disappear (after 10 s, as in Settings). The preview's count is `added + updated`.
- **Format**: a snapshot `{format: "glyx-data", version: 1, stamp, base?, data}` uses exactly the bundle's entry shape; `index.json` also has `last`; a snapshot on top of an earlier one records a plugin that has run out of data as empty, so it is not taken back from `base`. `glyx.yml.bak` pairs with the newest snapshot; a manual backup (no stamp) has no data. The bundle adds `decl` and `plugin` per plugin (so a computer without the plugin still keeps the declaration), `config: null` when exporting one row.
- **Bundle**: one choice *Keep this computer's* / *Take the file's* for all differing values, not per entry. The preview screen counts with *Also places and marks* on. The 16 MB ceiling applies to every non-`.zip` file at the entry point, because it is only known to be a bundle after reading.
- **Settings**: the `⋯` menu of 8.7 is three buttons (*Export…*, *Merge…*, *Delete…*); *Merge…* only exists for state with a key pattern, and refuses two rows with different `v` (`CONFLICT`). *Import…* closes Settings (the preview screen opens over the dashboard). `storage_info` does not list `@import/` keys in `entries` (they count toward the plugin's size); they are listed separately in `held` (fixed after the second review).
- **Not done**: tombstones (13.3); `data.bak-<ts>` and the offer to restore it (9.5); exporting Typing / Claude status (8.9); the answer to 13.5 is provisionally on by default, with a switch.

Fixes after the round 4 review:

- **The `obsolete` sweep does not run while the dashboard is unknown** (`backup::dashboard_known`): a broken glyx.yml (`rt.error`), an unreadable one, or exactly the template Glyx just wrote because it found no file (a synced folder not yet arrived) skips the whole sweep; otherwise every widget would look uninstalled and their old keys would be deleted before `legacy`/`migrated`/90 days could take effect. Furthermore, `@w/<id>/` keys of an absent id are only swept once the id has been absent for **7 days** across sweeps: `@meta.absent[<id>] = <first time seen absent>`; an id returning to the dashboard is struck off, and an id with no keys left is dropped from the list.
- **Short snapshot chains** (`DELTAS = 16`): `index.json` records `depth` (the number of `base`s under the last snapshot); the 16th consecutive snapshot on top of the previous one is written in full again, so `load` never reaches the 64-level ceiling and `prune` can drop old chains no yml uses any more. An `index.json` without `depth` (old version) makes the next snapshot a full one.
- **Turning off the backup switch** (`index.json` `gaps: [[from, to?]]`): while off, the first config backup whose data differs from the last snapshot opens a gap; turning it on again with a snapshot closes it. `paired` returns `None` for a yml whose stamp is in a gap (and for `glyx.yml.bak` while a gap is open), so Restore does not bring out older data as "the data of that time". Closed gaps before the oldest kept yml are dropped by `prune`. The *Widget data* caption only says "backed up with glyx.yml" when the switch is on.
- **Restore is not blocked by a broken snapshot**: `settings_restore_preview` returns `{data: false, untrash, dataError}` when `backup::load` fails; `settings_restore` with `mode: "data"` still restores the config and returns `dataError`. Shell: a preview returning `dataError` asks as for *Config only* (with a line saying the data of that time cannot be restored), and a `dataError` after the restore is reported. A preview call that **fails** (the backup was rotated away: "no such backup"; not a valid config: `INVALID`) is an error of the config backup itself: report it and rebuild the list, without asking to restore.
- **Holding keys are not overwritten**: a second import/restore with the same `v` merges into the waiting value with `merge_value` (both `@at`s); a different `v` waits side by side: `@import/<key>` is an object when there is one, a list `[{v, value, at, take}, …]` (ordered by `v`) when there are several. `state.load` returns `held` exactly as stored; the SDK merges each one (`state.merge {…, v, from}`), and the host only deletes the one with `v == from`.
- **`merge_held` checks versions**: it takes the page's `v` (the bridge reads `v`, `from` from the args). A value here with a `v` higher than the page's (plugin downgraded, 9.5) → `STALE_CODE`; lower (the page has not brought it up yet) → `CONFLICT`; a waiting value with a `v` higher than the page's → `STALE_CODE`; in all those cases the holding key stays. The SDK does not call `mergeHeld` when `got.v > version`.
- **Deleting takes holding keys along**: `Clean::Key`, `Clean::Widget`, `Clean::Marks` also delete the `@import/<key>` of each key they pick (even when the real key is already gone), so deleted data does not come back the next time the widget opens. *Merge…* refuses while either row still has a waiting value.
- **Merge… does not lose a row** (`settings::merge_row`, test `merge_row_never_loses_a_row`): a dry run first, refusing (`CONFLICT`) on a different `v` **or** differing values (`conflicts > 0`: only one value could stay); the source row is only deleted when the real merge is a `Merged` without conflicts. Renaming to a row that does not exist yet still works for every shape. The *Merge…* button only shows when `used` is not `"unknown"` (8.7). `storage_info` adds `shape` to each entry.
- **Bundles through links and files with an unknown `format`**: `glyx://import?c=` / `?url=` go through `link_kind`: content that is a bundle becomes `Kind::Bundle` (the bundle preview screen, *Data only* by default), not a template. `prepare` (templates and widgets) refuses every document with a `format` key: `glyx-data` (a snapshot in `backup\data\`) points to Restore, `glyx-bundle` points to *Import…*, anything else is "an unknown Glyx format". A bundle through a link is still under the 512 KB ceiling of link downloads.
- **The bundle preview screen**: `Report.held`/`newer` have one line per plugin and state, `rows` counts the keys; the shell shows "(N of them)" and counts the waiting part by `rows`. A bundle with only a glyx.yml (no data) defaults to *Config and data*, shows no choice, says clearly "It holds no widget data, only a glyx.yml" and drops the line about merging/deleting. The toast after an import is built from `changes`, `held`, `newer` and whether glyx.yml was replaced ("Replaced glyx.yml; …", "Nothing imported: N parts need a newer version…"); "was here already" only when nothing happened.
- **More tests**: `chains_stay_short`, `no_snapshot_while_off`, `no_sweep_without_the_users_config`, `one_line_per_state_held_or_too_new` (`backup.rs`); `version_mismatch_waits_for_its_page` extended (merging into a holding key, two versions waiting side by side, `STALE_CODE` on downgrade, `Clean::Key` deleting the holding key), `obsolete_sweep` by the 7-day rule (`svc/storage/`); `bundle_not_template` extended (links, `glyx-data`, unknown `format`) (`import/`); `merge_row_never_loses_a_row` (`settings/`); SDK "values held at several versions merge one by one; none into what a newer version stored".

Fixes after the second review:

- **Old values do not reach a page unmigrated** (`Written.v`, `bridge::tell_host`/`tell_state` add `v`; SDK `stateChanged`, `rec.upgrade`): merging into a key this computer does not have yet (bundle import, Restore, *Merge…* into a new row) keeps the value at its `v`, as before, but the host's `glyx:state` event now carries `v`. An open page with `migrate` that sees `v` < its `version` migrates and then `state.cas`es (with the event's rev) before showing it; on `CONFLICT` (another page saved the migrated copy) it reads again with `state.get`. Without `migrate` it takes the value as is, as before. Previously the page took it as is with `force`, showed the old shape, and the next write (sending `v` = `version`, with `write_in` only refusing a lower `v`) stamped the old shape as the new version, so `migrate` never ran on it. This approach was chosen over pushing into a holding key because *Merge…* into a new row needs it too, and a row no widget shows has no page to merge a holding key. Tests: Rust `written_says_its_data_version`; SDK "a value the host wrote at an older version is migrated and saved before it shows".
- **Editing a list item travels in a bundle** (`write_in`): a list entry's `@at` (like a map entry's) is reset when the entry's content changes (`Op::Update`, a `set` changing the entry); set elements keep their add time; moving (`Op::Move`) does not change the time. The list rule of 9.4 ("the newer `@at` wins") therefore sees a To-do task just marked done as newer than the old copy on the other computer; before, `@at` was the insert time, so edits never travelled in a bundle and the toast said everything was already there. A list's `max`/`maxAge` trims by last change (5.3.6). Test `an_edited_list_item_travels`.
- **Holding keys keep to the value limits** (`merge_in`, the different-`v` branch): the waiting value (also when merging into a value already waiting at the same `v`) is normalised, gets full `@at` (`times`), goes through `prune` (`max` of `user`: over it is `QUOTA_EXCEEDED`, `state` is trimmed) and the 256 KB ceiling (`TOO_LARGE`); the whole `@import/<key>` key (all versions) is also at most 256 KB. On error nothing is kept, and a warning goes into `Report.warnings`. Previously a value over the ceiling waited forever (`merge_held` was always refused by `prune`), went along with every `state.load` and took up quota. Settings lists waiting values separately (`storage_info` `held: [{key, storageKey, scope, widget?, name?, pattern?, label?, size}]`) under the row *Imported, waiting* with *Drop…* (`storage_clean` `held:<plugin>:<storage key>`, `Clean::Held`: only deletes `@import/<key>`, the real key stays, no page reloads). Test `a_held_value_keeps_to_the_limits`.
- **The preview checks the quota** (`Storage::merge_dry`, `backup::merge` with `dry`): the dry run measures the size of the key, `@at`, `@meta`, holding key before and after like `edit_with`, plus what earlier entries of the same plugin in that merge will add, and returns `QUOTA_EXCEEDED` as the real import would; the error goes into the preview's `warnings` (the shell shows it like other warnings). `merge_entry` with `dry` calls it. Test `a_preview_counts_the_quota`.
- **The shell says what was refused** (`import-ui.js` `importedMessage`, `app-settings.js` `restore`): with `warnings`, a dialog (not a 200-character toast) shows after the import with the summary plus each warning, and the summary counts "N parts could not be imported", never "was here already". Restore: the preview's warnings go into the *Config and data* question, and `settings_restore`'s `data.warnings` are reported after the restore.
- **A bundle with nothing to import** (`import-ui.js` `showImport`, `bundleBody`): a bundle with no data whose glyx.yml is unusable (`config.error`) or the same as this computer's (`config.unchanged`) gets the title *Nothing to import* and only *Close*. A bundle with data whose glyx.yml is identical has no *Config and data* choice (it only says "Its glyx.yml is the same as yours."), because importing it would only rewrite glyx.yml through `config::to_yaml` and lose comments. Also, `replace_file` writes nothing (no backup, no snapshot) when the new text equals the text on disk. The cancel button is *Close* whenever the dialog has no action button.
- **A widget's own data follows its place in the bundle's glyx.yml** (`import_apply`, `exported_ids`): with *Config and data*, the id each widget had on the exporting computer is numbered on the bundle's glyx.yml **before** `rekey` (renaming an explicit id frees that id, which a widget without an `id` would take on renumbering), then matched in order with that widget's final id after `rekey` and `pin_new_ids` (`use_template` returns the id list, `settings::instance_ids`); a table `(plugin, id on the exporting computer) → id here`. Data of an id not in the table is dropped (it no longer lands on another widget with the same id). *Data only* still goes by id as before. `Pending::Template` drops the renaming list, and `rekey` only returns warnings. Test `bundle_data_follows_its_widgets_by_place`.

Fixes after the third review:

- **`formerly` merges rather than skips** (`Storage::adopt` → `Adopted {copied, left}`): a key that the new plugin's file also has (the page seeded a default, or the user wrote before pressing *Allow*) is merged by 9.4 (`merge_in`, the old value coming in like a bundle's, with its `@at` and `v`; `newest` is the state's `version`). A different `v` waits in the new plugin's `@import/<key>` like a bundle's (counted as copied). Differing values (`conflicts`), values of a newer version (`TooNew`) or values that do not fit (errors) stay in the old file: that file records `@meta.kept` and is only deleted when every receiving plugin has copied **and** `kept` is empty. `data_adopt` returns `{copied, left, reload}`, Diagnostics shows a toast with the number of parts copied and what was left; a built-in plugin leaving something behind gets a warning. Test `formerly_copies_to_each` extended.
- **Entries without a time count as old when merging** (`merge_in`): no `stamp` before comparing; `merge_value` compares with `@at` as stored (missing means 0), so the bundle's entry wins over a copy no page has read since `@at` existed. Entries still without a time after the merge are stamped by position (`times`) only so that `maxAge`/`max` can trim, as on a read. Test `an_item_without_a_time_counts_as_old`.
- **Matching the bundle's widgets on the `migrate`d glyx.yml** (`import::runtime_widgets`): `exported_ids` and the ids `use_template` returns are both numbered on the config after `config::from_value` (with `migrate`), as the dashboard numbers after a reload, so one `glyx.ai-usage` widget is two on both sides; matching in order only keeps pairs of the same plugin. Test `bundle_data_follows_its_widgets_by_place` extended.
- **`pin_ids` numbers like the dashboard** (`config::runtime_ids`): the ids written into the restored backup come from the config after `migrate` and then `assign_ids`; widgets of a replaced plugin (`glyx.ai-usage`) are not pinned, so the two widgets it becomes stay `claude-usage-n`/`chatgpt-usage-n` as before the restore, and the preview and the real merge use the same set of ids. A file still in columns is moved to the grid before pinning. Test `restore_pins_ids` extended.
- **Bundles with a BOM** (`import::without_bom`, `parse_value`): a UTF-8 BOM at the start of the file is dropped before `serde_json` (and in `parse_value`), so a bundle saved by Notepad as "UTF-8 with BOM" or by PowerShell 5 still imports.
- **Restore counts what waits** (`app-settings.js` `restore`): the preview's `held` and `newer` are counted by `rows` as in the bundle import dialog; with only `held` it still asks *Config and data* (with "N parts merge the next time their widgets open"), `newer` states what is dropped, and after the restore a toast appears if `data.held` has waiting parts.
- **Merge… into itself**: the dialog says at once (a `d-note warn` line) when the new name gives exactly the key being merged, or a key over 128 bytes; `storage_merge_key` returns a clear sentence ("That is the row itself…", "That name is too long…") instead of "unknown item".
- **Waiting values do not get stuck without `migrate`** (SDK `openState`): when the stored `v` is lower than the page's `version`, there is no `migrate`, and there is a mergeable waiting value (`held.v` ≤ `version`), the page saves the value as it is at its own `version` before `mergeHeld`, because `merge_held` only merges into a value at the page's version (5.3: raising `version` in place when old code can read the new shape). With nothing waiting, it stays at the old `v` until the next write.
- **Migrate does not change entry times** (`Write::Upgrade`, `state.cas {…, upgrade: true}`): the SDK sends `upgrade` when saving a value brought up to the page's version (at open and in `rec.upgrade`); when that write raises `v`, `write_in` lets each remaining entry keep its old `@at` even though its content changed, so the time travels in bundles (the "newer wins" rule) and `maxAge` is not reset to the migration time. At the same `v` it is like `cas`. Test `an_upgrade_keeps_item_times` (Rust) and two SDK tests.

Fixes after the fourth review:

- **A widget back from the trash does not take the snapshot's data** (`backup::restored_widget`, shared by `settings_restore_preview` and `settings_restore`): `settings_restore` reads the trash **before** writing (as the preview saw it), and the *Config and data* merge drops the own data of every widget the trash held; such a widget only gets back what it took into the trash. Before, keys the user had deleted before removing the widget (a dropped `pinned`) came back from the snapshot without the question ever mentioning them. Test `restore_leaves_widgets_from_the_trash_as_they_were`.
- **Cleanup does not delete what it cannot read** (`backup::prune`): a kept snapshot that cannot be read (a synced file not fully arrived, held by a virus scan) may sit on top of any earlier one, so every earlier one stays that time; a `base` with no file left is skipped. Before, its `base` was deleted and the whole chain after it broke for good. Test `pruning_keeps_used_bases` extended.
- **The snapshot index belongs to each computer** (`backup::INDEX`, `index_path`): `rev`, `last`, `depth`, `gaps` move from `backup\data\index.json` (in the config folder, which may be synced) to `state\backups.json` of the data folder, next to `backupData`. Two computers sharing the config folder: a computer that turns the switch off no longer opens a gap that makes the other's `paired` return `None`, and the other's revs no longer make this computer take needless snapshots. `paired(backup_dir, data_root, name)` only considers this computer's gaps. A `last` whose file is gone (cleaned up by another computer, config folder changed) makes the next snapshot a full one even if no rev changed. Closed gaps before the oldest yml are dropped at the next index write (no longer in `prune`, which does not know the data folder). An old `index.json` (only in round 4 test builds) is ignored. Test `computers_sharing_the_config_folder`; `no_snapshot_while_off` adjusted.
- **`formerly` brings holding keys along** (`Storage::adopt`): the `@import/<key>` of keys the new plugin declares follow after the real keys, each version through `merge_in` as an import here would (the same `v` as the key merges directly, a different one waits beside the existing holding key, `take` unchanged); what cannot go in (`TooNew`, errors) stays in the old file (`left`/`kept`), so the old file is not deleted while values still wait. Before, every `@…` key was skipped and the old file deleted. Test `formerly_brings_what_waits_to_merge`.
- **A broken bundle is still a bundle** (`import::kind_of`, `says_bundle`, `decode_text`, `read_bundle`): a file that cannot be read as JSON but whose first 4 KB have `"format": "glyx-bundle"`, or whose name ends in `.glyx.json`, goes to `Kind::Bundle`, so the user sees the `serde_json` error with line and column ("This Glyx data file is damaged (…)"), not "larger than 512 KB". UTF-16 files with a BOM (PowerShell 5 `>` / `Out-File`) are decoded, for bundles and templates alike. Test `bundle_not_template` extended.
- **One warning per reason** (`backup::merge`): dropped entries or entries the host refused are grouped by plugin and sentence, with the number of rows ("To-do: "tags" is not something it keeps; left out (60 rows)."); `Report.refused` (JSON `refused`) counts all entries. The bundle preview dialog shows several warnings in one box with a list (`.imp-warn`); the sentence after the import counts "N parts could not be imported" by `refused`. Test `one_warning_per_reason`.
- **A bundle with only glyx.yml**: `importedMessage(r, replaced, hadData)` says "Replaced glyx.yml." when the bundle has no data, no longer "your data was here already".

Fixes after the fifth review:

- **Snapshots carry the name of the computer that took them** (`backup::computer_of`, `new_computer`, `by`): each computer has a random id (16 hex characters, `RandomState` mixed with the time and pid) in `state\backups.json` `id`, created at the first snapshot. A snapshot is `backup\data\<stamp>.<id>.json`, and the document also has `by`; the name `<stamp>.<id>` is what `last`, `base`, `paired` and `load` use. `paired` (including the `glyx.yml.bak` branch) only picks among this computer's snapshots, and returns `None` when there is none; before, computer A restoring a backup saved while A's data had not changed was paired with the snapshot B had just written into the synced folder, and *Config and data* merged B's lists into A (a merge takes nothing out, so it cannot be undone). `base` is always of the same computer (another computer's `last` is not used). Snapshots without an id in the name (only in round 4 test builds) are ignored.
- **Cleanup per computer** (`backup::prune(dir, here)`): each yml keeps the newest snapshot ≤ it **of each computer** (as `paired` on that computer), plus the newest of each computer; an unreadable one only keeps the earlier ones of the same computer. Before, A's snapshot was deleted when its yml rotated away, because later ymls paired with B's newer one. `here` is this computer's data folder when known (`write_with_backup` when taking a snapshot, *Clean up › Old config backups*): a yml within one of this computer's off gaps keeps none of its snapshots, and while a gap is open its newest snapshot is not kept separately, so after turning the switch off and the data changing, this computer's snapshots go away gradually as the ymls from before the switch-off rotate out. `prune_backups(dir, here)`.
- **Turning the switch off asks about deleting existing snapshots** (`backup::mine`, `backup::drop_mine`; `storage_info` adds an entry `{id: "data-backups", kind: "data-backups", count, size}`, `storage_clean` `data-backups`): *Clean up* has a row *Data backups from this computer* with *Delete*; unticking *Back up your data with the config* while this computer still has snapshots asks "Also delete the N data backups this computer already made…? They stay in the config folder … until you delete them" (*Delete* / *Keep*). Only this computer's are deleted; the index keeps only `id`, so the next snapshot is a full one and earlier ymls pair with nothing. The switch's hint mentions this question. Before, turning it off only stopped new snapshots, and every snapshot already taken stayed in the synced folder for ever (the newest was always kept).
- **Tests**: `each_computer_restores_its_own_data`, `data_backups_turned_off_can_go` (`backup.rs`); the old snapshot tests read names through `snap`/`stamps`/`pair`; `backup_snapshots_hidden` (`settings/`) looks for files `<stamp>.*`.

Fixes after the sixth review:

- **A lost data folder leaves snapshots usable** (`backup::restorable`; `paired` becomes private): `settings_restore_preview` and `settings_restore` (`mode: "data"`) call `restorable`, which returns `(snapshot name, this computer's?)`. With a snapshot of this computer, it is like `paired`; without one (the index is lost, or every snapshot of this computer is after that yml), and when the yml is not within one of this computer's off gaps (for `glyx.yml.bak`: no gap open), it takes the newest snapshot ≤ the stamp of another computer (`glyx.yml.bak`: the newest of another computer). The preview adds `own`; with `own: false` the Restore question becomes "Restore the data backed up with it too? … This computer kept no data backup from then; the one offered was made on <time> by another install of Glyx: an earlier one on this computer, or another computer sharing the config folder." (`madeAt` reads the UTC time in the name). A merge takes nothing out, so the user chooses knowing this. Before, reinstalling Windows, replacing a drive, or deleting the data folder (manual check 10) made `paired` return `None` in `computer_of`, and every snapshot OneDrive brought back could never be restored, contrary to M4; dropping a snapshot file onto the window said to choose *Config and data*, which Restore never offered. Consequence: a new computer B joining the shared folder and restoring a yml from before B's first snapshot is offered A's, stated clearly (test `each_computer_restores_its_own_data` adds an assertion).
- **Other computers' snapshots can be deleted** (`backup::others`, `backup::drop_others`; `storage_info` adds `{id: "other-data-backups", kind: "other-data-backups", count, size}`, `storage_clean` `other-data-backups`): *Clean up* has a row *Data backups from other installs or computers* (only when there are some) with *Delete*, asking clearly, since if another computer still uses the shared folder, Restore there will only have glyx.yml. Without an index, every snapshot belongs to another computer. `prune` is unchanged: it cannot tell a computer still in use (no data change means no snapshot) from a lost install, so the newest of each computer is still kept, and only goes when the user deletes it. No machine fingerprint (MachineGuid) is used: reinstalling Windows or replacing the computer changes it, so it would not save the main case.
- Wording: the question when turning the switch off and the delete button of *Data backups from this computer* say Restore "cannot bring back this computer's data" / "brings back none of this computer's data" instead of "glyx.yml only", because another computer's snapshot may now be offered.
- **Tests**: `a_lost_data_folder_leaves_its_snapshots_usable` (`backup.rs`): without an index the old snapshot is offered with `own: false` (`glyx.yml.bak` too), the first snapshot of a new id does not hide it for an earlier yml, the merge brings old tasks back next to new ones, an off gap blocks offering another computer's snapshot, `others`/`drop_others` only delete snapshots not of this computer.

### 12.5 Round 5, done

- **Several named sources** (4.3.3, `sdk/glyx-sdk.js`): `host.widget({ sources: { <name>: SourceDef } })`, not used together with `source` (throws). Each source has its own keys, parts, schedule, errors; the name is the source name in the host's cache (`@src/<name>/…`, 1–32 characters `[A-Za-z0-9_.-]`). `render` receives `sources[<name>] = { data, status }`; `data`/`status` are the first source's; new data adds both `"data"` and `"data.<name>"` to `changed`; `onData` carries its `source`, and `complete` is per claim of each source. A `null` key keeps a source from running. The card's dot and error strip merge the sources in use (key not `null`): yellow while a source is loading, red when a source failed with nothing to show (or a source with data failed), the oldest `at`. `WidgetHandle.refresh({ source })` loads one source. Host: `source.*` calls of sources after the first carry `first: false`, and their period is their own `every`, otherwise `manifest.refresh` (with `min`), never the instance's `refresh:` (`Caller::period(every, first)`, `Caller.manifest`, `bridge::manifest_refresh`). `supports("sources")`; `.d.ts` adds `SourceDefs`, `WidgetDef.sources`, `refresh({ source })`.
- **Function `legacy`** (4.4): `host.widget` has accepted it since round 3 (`stateSpec`: a function returning an array reads every key at once, `migrate` receives `{ [key]: value }` of the keys with a value, from `0`); this round `host.state` takes it too (when the state is empty and `legacy` is a function or an array with functions, the SDK reads `config` once and computes the keys; `legacyFrom` is shared), the `.d.ts` of `StateOptions.legacy` adds those two forms, and both paths have tests. **A map whose `legacy` is a function returning an array** (each widget with its own set of old keys, like Monitor's `history:<url>`) carries over cumulatively: a widget losing the race (`CONFLICT`) and a widget opening after the map already has a value both read their own old keys, run `migrate`, then add (CAS, retrying on `CONFLICT`) the map entries not there yet; existing entries are not overwritten. The first value (carried over or a function `default`) is CASed against the `rev` read at open, not `rec.rev` (another page's event heard while reading the old keys had pushed it up, so previously the later page could overwrite the value the other had just saved).
- **Hacker News** (0.3.0): the source `load` = ids, then 30 stories (`FETCH`, always 30, cut by `limit` when drawing, so changing `limit` does not reload), `key` = the feed (normalised as before, an unknown feed is `top`), `keep: "1d"`; every story failing to read (ids but no story could be read) → `host.reject`, the old stories stay, error strip "No story of this feed could be read. Showing the data of …". Glance (tray/pill) is `def.glance`; the page's `.gl` part is drawn in `render`. The age "6h" runs by `tick: "minute"` (only changing `[data-t]`), `fitTitles` by `changed` `size`/`theme` (and the window's `resize`). `obsolete: ["@cache/*/stories"]`.
- **Markets** (0.2.0): two sources. `quotes` for the card: `each` by symbol (`<source>:<symbol>`), `key` = `range` (outside the panel; `null` in the panel), `keep: "1d"`, closes rounded to 6 digits like the old cache; adding a symbol only loads that symbol (manual check 8). `detail` for the panel: `key` = `{ symbol, source, range }` when the route is `detail` (otherwise `null`), `range` is view (the panel's 1D…1Y range, remembered per symbol: another symbol starts at the widget's `range`); clicking a range is `invalidate("view")`, a range already viewed draws at once from the host's cache. The search page still calls `host.fetchJson` directly (not data to keep). The network code of `yahoo`/`vn`/`vnBars` takes the load's `{ fetch, fetchJson }`. The footer "Today · as of" runs by `tick: "minute"`. The glance of each channel (`""` and each symbol) is an array from `def.glance`, only for symbols loaded in the session (`status.parts[k].from === "load"`), as before. `obsolete: ["@cache/*/quotes"]`.
- **Weather** (0.3.0): as 7.3: `key` = `[location, latitude, longitude, units]`, `load` = geocode + forecast (the load's `fetchJson` passed down to `locate`/`geocode`), `keep: "7d"`, `valid` = the place's current hour is within the forecast, before the last hour (`covers`, exactly the condition under which the old `draw()` refused); `tick: "minute"` redraws when the place's hour changes (`drawnKey`). `nowIn(w, now)`, `draw(data, now)`; the part shared by the card and glance is split into `today()`, glance into `glanceOf()`. Drops `last`, `when()`, the line "Showing the forecast of": the host writes it. `obsolete: ["@cache/*/forecast"]`.
- **Declarative widgets** (`sdk/data-widget.js`, Exchange rates 0.2.0): `manifest.source` becomes a `host.widget` source running in the page: `key` = `{ url, headers }` with the URL's options filled in and the **value** of each header hashed (`host.hash(v, 16)`), `load` returns the **raw** JSON response, `keep: "1d"`, the period still `source.every` (turned into `manifest.refresh` in `fill_data`, as before). `model()` runs at draw time, remembered by `(data, config)` so `render`, `glance` and `onData` (the `setPresence` warning even when the card does not draw) share it. The http/not-JSON error lines stay; "Showing the data of" is written by the host. Third-party data plugins need no change; `Manifest::fill_data` adds `"@cache/*/view"` to the `obsolete` of every declarative widget itself (test `data_widgets`). A request with a secret's stand-in (`__glyx_secret_…__` in the URL or a header) makes the source the widget's own (`shared` is a function of config; `SourceDef.shared` takes a function), because the stand-in is the same for every token: two widgets using the tokens of two accounts never share an entry. Changing a secret reloads, see *Secret changes* below.
- **Secret changes** (`sdk/glyx-sdk.js`, `svc::secret::fingerprint`, `bridge.rs`): the page only sees the stand-in, so no key can follow a new token. A new call `config.secrets` returns fingerprints of the widget's set secrets (SipHash with a random key each time Glyx runs, `""` when none; the page cannot test values, and can only compare within one run). The SDK asks for it at open (without waiting) and on each `refresh` `"config"` (the shell sends it when `configRev` changes, and `configRev` is computed on the config with secrets filled in); when a fingerprint changes, every part of every source is claimed again with `fresh: true`. An old host does not know that call: an error, ignored.
- **Monitor** (0.4.0): an `each` source by url (`key` = method, `keep: "1h"`, shared by every instance with the same url and method; the manifest's 1-minute period); a check never throws (a target being down is a result, as before), except `ABORTED`. State `history` (plugin/state/map by url, `maxAge: "7d"` replacing `history:index`, each entry the last 30 checks), `` legacy: (c) => listOf(c).map((t) => `history:${t.url}`) `` with `migrate` building the map; `obsolete: ["history:*"]` (`history:index` included). A part's `runner` frame writes the check into `history` in `onData` (skipped if within 10 s of the previous one, two methods on the same url; `withCheck`). **Every** card with that url (running or not), or its headless frame when the widget has a pill on another page (round 6; not the panel), decides down/back up by **its own** `notify` and `failAfter`, on the history plus the check (a frame that did not run may hear the check before or after it is written, and sees the same result), and gathers them; a card with `notify`, when the claim is `complete` (waiting 1 s to gather parts heard separately), writes into a new state `alerted` (plugin/state/map by url, `{ up, t }` is the last thing reported, `maxAge: "7d"`) with `update` (CAS) whatever nobody has reported yet, then sends one "down" notification and one "back up" for them. So all widgets with the same url give one notification, and a widget with `notify` off (or a larger `failAfter`) does not make another widget on the same url lose its notification, whichever frame ran the check. `setPresence` in `render` and in `onData` when `complete`. The strip's age "4 min ago" by `tick: "minute"`. A target never checked yet: the last check in the history stands in, otherwise "…".
- **Widget lab, Data** (11.3, `src/lab.js`, `src/gallery.css`): *Show: Sizes / Data*. *Data* puts the widget at the *standard* size (*Open a second frame*: a second frame of the same instance, to see two pages move together), next to a **States** table (each state the lab frames have `state.load`ed, plus declared states without a key pattern; value collapsible, `rev`, size; read with `state.get` through the lab instance's `plugin_call`, that is through lab's overlay) and a **Sources** table (source, hashed key, part, age, size, error with count, next retry; every second). Buttons: *Act offline* (toggle, flat background fill when on), *Fail next load*, *Make 1 day old*. Rust: `Sources::lab_info`, `Sources::lab_act`, the command `lab_sources {id, offline?, age?}` (only `lab~` ids present in `rt.lab`; `age` at most 30 days); `lab_clear` (reopening lab) also drops the offline flag. `lab_plugins` also returns `version`: a `glyx:config` where the open plugin's version changed makes lab reopen it (a new frame).
- **Reloading when the plugin version changes**: that plugin's open panel reloads the page at the old route with a new frame id (`reloadPanelOf`, replacing 12.3's `closePanelOf`); `panelEnv` finds the widget by id (`byId`), because its card has been rebuilt. Lab cards: as above.
- **Tests**: Rust `sources_after_the_first`, `lab_data_tab` (`svc/source.rs`), `data_widgets` adds `obsolete`. SDK: "a legacy function reads the config, and with a list every key of it" (`state.test.mjs`); "a legacy function giving a list reads every key once; migrate gets them by key", "named sources: each keyed on its own; a null key leaves one out; only the first follows the widget's refresh", "each" adds the case where every part fails (`widget.test.mjs`); a new `test/sdk/data-widget.test.mjs` (a declarative widget's page in `node:vm` with a few fake elements): key by URL and hashed headers, the raw response kept, drawing from the cache first, an http error keeps the data, a non-JSON response, a request with a secret is the widget's own and a changed secret reloads. Fixes after review: Rust `obsolete_sweep` adds shared maps by entry, `a_new_secret_shows_as_a_new_fingerprint` (`svc/secret.rs`); SDK "a shared map's old keys follow each widget: every widget adds the entries it carries over" (`state.test.mjs`: two widgets opening at once, one opening later, an event heard while reading the old keys); "Markets: a symbol that failed shows why, not its older quote; no quote, no "as of"" (`widget.test.mjs`: the Markets card drawing into a few fake elements).

Differences from the design, and why:

- **Hacker News does not set `every: "15m"`** (6.1): it keeps the manifest's 10 minutes as today, like RSS in 12.3 (stories are read with `net.rs`'s `cacheTtl: "15m"`, so between two loads only the id list changes). Weather (`30m`) and Monitor (`1m`) do not set `every` either: the manifest already has that period.
- **Hacker News has no `"storage": true`, `read`, `saved` yet** (6.1, 9.3): those are new features, to be done with RSS's *saved*/*later*. The move does not need that permission: without `storage`, source entries are the instance's own (`owner`), at most 1 MB in total for the plugin (12.3), exactly like the old `host.cache` (one copy per widget); two HN widgets on the same feed do not share one load yet. Markets, Weather and every declarative widget have no `storage` either, so the same applies. Monitor has `storage`, so it shares by url (as in 6.1).
- **`remember: 3` not built** (4.3): the host already keeps an old key's entry in the cache file until no frame uses it **and** it is past `keep` (12.3), so going back to a recently used key draws at once from `peek`, and does not reload while it is newer than half a period (manual check 7: HN top → new → top, no request on the way back). `remember` would only add keeping a schedule for old keys, not needed yet.
- **Markets**: `detail`'s `load` reads `host.route` (LoadCtx carries no route; a route change changes the key and the old load is dropped, 5.2.6). Card: a symbol loading for the first time shows its name with "…" (before: nothing drawn until every symbol arrived, because they loaded in one batch); every symbol failed: the host's error strip plus the error on each row (before: threw the first symbol's error, kept the old rows). A symbol failing while others loaded (`PARTIAL`) shows its error on its row as before, not the old price in the cache (up to 1 day) as if current; the footer "as of" only takes the times of rows with a price. Every symbol failed but old prices remain (offline): the old prices are kept, because the card's error strip already says "Showing the data of"; no symbol with a price: the footer is empty (before the fix: `Math.max(0)` gave 1 January 1970). The footer has a new `tick` (before there was none, and "Today" only changed at the first refresh after midnight).
- **Weather `valid`** uses exactly the old `draw()` condition (current hour < the forecast's last hour); it is no stricter than the 7.3 example: the same expression.
- **Keys of declarative widgets**: the page's config only has the secret's stand-in (`secret::hide`), so changing a token does not change the key; instead the `config.secrets` fingerprint changes and every part reloads at once (`fresh`), and the old token's data shows until that load finishes (on error, the host's error strip as for any failed load). The fingerprint is not put into the key: a key random on each run would lose the cache after every start of Glyx. Header values are hashed so that no value, not even the stand-in, sits verbatim in what is hashed into the key; the host only sees the key's hash (12.3). The cache keeps the raw response (6.1), which may be larger than the selected part the old `host.cache` kept: over 512 KB it is `TOO_LARGE`, drawn only within the session (4.3.1). The `obsolete` `@cache/*/view` is added by the host, because third-party plugins do not change their manifests.
- **Monitor**: each widget carries the history of its urls over into `history` (the cumulative carry-over above), even when another widget carried over first; the sweep keeps `history:<url>` until `history` has the entry `<url>` (4.7), including keys no page has read (a widget on a dashboard page not yet opened), for at most 90 days. Notifications: an added state `alerted` (not in 6.1) so each widget decides by its own options while there is still only one notification per url; a "back up" for a url never reported "down" (just upgraded while it was down, or the entry is past 7 days) is still reported. `alerted[url]` is the `{up, t}` of the last report; a "down" (or "back up") only counts as reported when the last report is in the same direction and `t` is not earlier than the first failed check of that down spell, so a run where nobody reports (`notify` off at the time, or `failAfter` raised mid-spell) does not lose the "down" of the next spell (test `Monitor: …` in `test/sdk/widget.test.mjs`). Really offline (the host returns `skip` + `OFFLINE`): there is no check, no history written and no "down" notification (before: every target went down and was reported); a connection error while the network is up is still a down check as before. `host.storage` is no longer called.
- **SDK, `each` with every part failed** (4.2 merge table): the error of the most recent failed part (red dot, "… Showing the data of HH:MM"), no longer `PARTIAL`, even when the parts still have data; `PARTIAL` only when some part succeeded. Before, Markets, RSS, Monitor without network stayed green, contrary to manual check 5.
- **SDK, glance is not sent from the panel**: a `mode: "panel"` frame does not call `def.glance`; the panel's glance (Markets in the panel has no card data, glance `null`) would clear or overwrite the card's tray/pill label.
- **Lab**: still the in-memory overlay of rounds 0/3, no `lab/<instance>.json` or `lab_close` (5.4). *Fail next load* is done in the shell: the next `claim` of a lab frame that gets `run` makes every outside call (`fetch`, `system`, `keys`, `aiUsage`) of that frame fail with `NET_ERROR` until it `put`s or `fail`s (for Monitor the result is a down target, because the check does not throw), and the first frame reloads at once. *Make 1 day old* moves back the `at` of the lab instance's source entries (shared entries are copied into lab's own in-memory entries, the user's entries do not change) and rebuilds the frame; with `keep: "1d"` that data is no longer drawn (correct), so to see "old data", turn on *Act offline* first. *Act offline* only makes the lab instance's `claim`s get `skip` + `OFFLINE`, without reporting `net_state`. The lab card's ↻ button sends `fresh: true` like the dashboard, and the time in "Showing the data of" now has the date when it is not today, as in `main.js`. Lab only redraws when coming back to the app from another app (editing the plugin in another app and coming back), not when focus returns from one of lab's own frames (clicking in a card and then on a button), because redrawing then would rebuild the frame right under the click. Coming back is detected by `frames.js` `onAppReturn` through `document.hasFocus()` (correct even when focus is inside a child frame), checked on the window's `focus`/`blur` and every 500 ms: leaving the app while focus is inside a card means the window does not `blur` any more, and coming back returns focus to the card rather than the window, so listening only to `focus` would never reload an edited file. Test `test/shell/frames.test.mjs`. A refresh requested before a frame's first `claim` is answered (the SDK merges it into `init`, the host does not treat `init` as fresh, or drops it while the claim is running) is sent again if the host did not `run` that claim, so *Fail next load* right after *Make 1 day old* still fails the next load. Switching *Sizes*/*Data* removes the other view's frames entirely instead of only hiding them.
- **`host.cache` is still used**: Claude usage, ChatGPT usage, System (`plugins/glyx.claude-usage`, `glyx.chatgpt-usage`, `glyx.system`) move in round 6 together with host-supplied sources (`from`), so "no built-in plugin calls `cache.*` any more" (table 12) is not true yet after this round. Also not done: `revive`, `from`, headless frames, `glyx:clock`, `remember`, the `Draft` layer for previews. (Round 6 does `revive`, `from`, headless frames, `glyx:clock` and moves those three plugins, 12.6.)
- **Tried** in the browser with a fake host (the scratchpad's fake lab: `openLab`, `openPanel`, `previewCard` cards): HN (cache shared by two cards, switching feed and back without a request, every story failing keeps the old stories), Weather (three cards, one load, errors keep the forecast, an expired forecast dropped by `valid`), Markets (adding MSFT: one request; panel `detail`: 1Y loads once, back to 1D without a request, route changes, panel reload on version change), Exchange rates (raw response kept, one load for three cards), Monitor (old history moved, nine frames one check per url, one down and one back up notification), lab Data (offline red with "Showing the data of", Fail next load, Make 1 day old, a second frame in sync, reload on version change). After the review, `mode=multi` was added to the fake host (each card its own instance and options, sharing the plugin's state and sources): two Monitor widgets with different urls opening at once both carry their history over (30 checks per url); GitHub shared by a widget with `notify` off (the frame running the check) and one with it on: one "GitHub down" and one "GitHub back up", from the other frame; two widgets both on with `failAfter` 2 and 3: one "down" at the second failure, one "back up". Not tried in the real app (Tauri).

### 12.6 Round 6, done

- **Sources supplied by the host** (4.3.4, new `svc/provided.rs`, `Provided` in `AppState.provided`): `host.widget({ source: { from, args } })` without `load`. The page calls `source.peek`, `source.claim`, `source.leave` as for an ordinary source, adding `from` and `args`; when `bridge.rs` sees `from` it passes the call to `Provided` after checking the permission for what is read (`system`, `keys`, `ai.usage`; `clock` needs no permission). The key is the hash of `[from, args]` (the SDK hashes, as in 12.3); the entry is shared by every instance of the same plugin with the same key, except Widget lab cards (their own entry, only in memory). `peek` records the frame as a user of the key (frame → instance, the instance's period: `refresh:` in glyx.yml, otherwise `manifest.refresh` with `min`, like `Caller::period` without `every`) and returns `{data, at, error, every, next, runner}`. `claim` reads at once (`Answer::Run`: `bridge::produce` reads, `Provided::put` keeps and broadcasts) for ↻ or any `manual` (even without `fresh`), `interval`, `retry`, or when the host has nothing yet or the data is older than one period; otherwise it returns `skip` with the host's data. The answer to a read has `decision: "host"`, the data and `runner`; the other frames receive `glyx:source` `{…, kind: "put" | "fail", from, runners: {<instance>: <frame>}, data?}` with `frame` being the frame that asked. On a read error the old data stays along with `error`. `status.loading` is not turned on for a push.
  - **Runner**: one frame per **instance** (the first frame the host sees for the instance that is not a panel, otherwise the panel), moving to another frame of the instance when that frame closes (`frame_closed`, `source.leave`). SDK: `runner = runners[context.instance] === context.frame`.
  - **Schedule** in `scheduler.rs`'s 1 s round: `Provided::due(now, shown, routed, typing, woken)` returns the due keys (the shortest period among the frames using them), and `bridge::run_provided` reads each key on its own task (AI usage scans logs and may call the API, in `spawn_blocking`). When the period changes (the shortest period changes because a frame `peek`s again with a new `refresh:`, or a frame with another period arrives), the next read is one new period after the last read, at once if already past; the SDK `peek`s again the parts of host sources that keep their key after `refresh "config"` (`reconfigure`), so changing `refresh:` in glyx.yml or Settings takes effect at once as before round 6. Typing: additionally every second while typing, and at once on the first key after a pause (`KeyCounter.wake`), replacing `scheduler.rs`'s `keys` branch for moved widgets. Window hidden: only keys with an instance in the tray or a pill. A read already running (at most 90 s) is not run on top of itself. `scheduler.rs` drops these instances from the old tick (`Provided::instances`, not including `clock`).
  - **`system`**: one sample ring shared by every key (30 minutes, at most 1800 samples `{t, cpu, ram, rx, tx, bat}`: CPU and RAM rounded to 0.1, network in bytes/second, battery in %; an old cache copy lacks the last three fields); a read within 1 s of the previous one reuses that one's snapshot (CPU% is the difference between two reads, `svc/system.rs`), so two System widgets no longer skew each other. Data `{now: SystemSnapshot, history}`, `history` being the samples within `args.history.window` (default `5m`), the newest `max` (default 60). The cache file is written at most every 30 s and when the last frame leaves the key; the first use of a key puts the samples of the copy in the cache back into the ring, so a restart draws the last few minutes at once.
  - **`keys`**: `KeyCounter::snapshot(since, days)`, `since` (seconds) clamped to the 90 days kept; `daysSince` + `tzOffsetMinutes` add counts per local day (`days`, `words.days`), also from the hourly counts for the part beyond 90 days; no cache file is written (there is already `state\keys.json`).
  - **`aiUsage`**: `AiUsage::snapshot` with `args` `{tzOffsetMinutes, budget5h, budget7d}`, the providers by the plugin's `ai.usage` permission, `fresh` by ↻, plus `claudeBridge` like the old `aiUsage` call (`bridge::ai_usage` shared). The cache file is written on every read.
  - **`clock`**: reads nothing, data `null`; `args` is `{tick}` (the SDK sets it from `def.tick`), so the host knows which frames want a tick every second.
- **`glyx:clock`** (5.1.4, 8.5): while the window is hidden, at each new minute `{unit: "minute", at, frames: null}` goes to every frame of widgets with a label route (cards on the open page or headless frames); every second `{unit: "second", at, frames: [...]}` goes to frames with a label route whose `clock` source ticks every second (a running Timer, Clock with seconds). The shell sends `{event: "tick", data: {unit, at}}`; the SDK's `fireTick` reports each unit once and never goes back to an earlier unit, whether the tick comes from the page's timer or from the host (the browser throttles timers of hidden pages).
- **`host.alarm`** (6.2, new `svc/alarm.rs`, `state\alarms.json`): `host.alarm.set(name, at, { title, body })` (`at` in ms or a `Date`), `host.alarm.cancel(name)` (returns `false` when there is none), `host.alarm.on(cb)` and `WidgetDef.onAlarm({ name, at, now, data, config, state, variant, runner })`. Alarms belong to the instance, by name: setting the same name again moves it; at most 16 per instance, within one year. With `title`, the `notify` permission is needed and at ring time the host shows a notification like `notify` (prefixed with the widget's name, sharing the 5/minute limit); without `title` the page only hears it. `scheduler.rs`'s round waits for the nearest alarm if it is earlier than 1 s (off by ~10 ms). At ring time: `glyx:alarm {plugin, instance, name, at}` to the card, the headless frame and the open panel of the instance; the page hears it after the start gate (4.6), with `runner` as for `onTick`. Alarms of widgets that are gone (removed, plugin changed) are dropped at ring time. Saved to disk on every change (temporary write, then rename); a restart keeps alarms still in the future and drops those that passed while Glyx was off (late, silent, as Timer already does). Lab cards' alarms are only in memory. `supports("alarm")`.
- **Headless frames** (5.1.4, 8.5; new `src/headless.js`, `src/main.js`): `layout_get` also returns `routed` (the ids of widgets in the tray and pills, each id once, in route order; `bridge::routed_ids`). After each `renderPage`, `syncHeadless` builds an iframe in `#headless` (`hidden`, `src/index.html`) for each widget with a route that is not on the open page and is running (not disabled, not blocked), at most 8 (`headlessWanted`). The frame has its own `frame` (`headless:N`), receives `context` `{mode: "headless", visible: false, instance, frame, variant, …}`, `theme`, then `refresh "init"`; it calls the host like a card (`answer`, the per-frame write queue). Its status, size and glance text go nowhere (there is no card); `presence` starting or getting heavier makes the pill flash (`pill_alert`). A widget coming onto the open page, leaving the routes, or changing variant/version has its frame removed and `frame_closed`; changed options mean `refresh "config"`. `framesOf(plugin, instance?)` = cards in `byId` + headless frames, used for `glyx:state`, `glyx:source`, `glyx:alarm` and the old `storage` broadcast; `refresh()`/`refreshAll()` and source ticks (`onTick`) also find headless frames, so scheduler ticks for widgets on another page are no longer dropped (old `main.js` 1098-1100). Settings' tray/pill preview: `settings_preview_label` sends `glyx:routes` and the shell rebuilds headless frames from the draft. Over 8 widgets with a route, Diagnostics warns (`state.rs` `HEADLESS_MAX`).
- **SDK** (`sdk/glyx-sdk.js`, `.d.ts`): `from` sources (no `load`; `defineWidget` refuses an unknown `from`); `args` is a value or a function `({ config, now })`, recomputed at each tick and each host push: when different, the key changes (the old key `source.leave`, the new key `peek` + `claim`), as Typing does at midnight. `revive(data, { at, now, config })` runs on the data handed to `render`, `glance`, `onData` (cached data included), recomputed every minute. The new `fault(data, { config })` (see below). `mode: "headless"` in `onData`, `glance` and `host.mode`; render never runs in a headless frame (`visible()` has existed since round 3). A function `tick` also takes `state` and is recomputed when a state changes; `restartTick` does not reset the timer when the unit has not changed; a unit change re-keys the `clock` source with the new `{tick}`. `supports`: `"source.host"`, `"revive"`, `"headless"`, `"alarm"`. `.d.ts`: `HostSource`, `SystemReading`, `SourceDef.from/args/revive/fault` (`load` becomes optional), `WidgetDef.onAlarm`, `tick` with `state`, `GlyxHost.alarm`, `mode` with `"headless"`.
- **Widget lab**: with *Data: Sample* or *Error*, `lab.js` answers `source.peek`/`claim` of host sources in the host's place (a built-in `keys` sample; error `NET_ERROR`), so the host does not push real numbers into that card; a lab instance's `glyx:alarm` reaches the lab card.
- **System** (0.3.0): `source: { from: "system", args: () => ({ history: { window: "5m", max: 60 } }) }`, `icons` (CPU, RAM) replacing self-called `host.label.svg`; the three glances (`""`, `cpu`, `ram`) are an array from `def.glance`, the pill's CPU trace is the last 12 samples of `history`; the CPU warning (95% for a whole minute, broken by a gap > 90 s), RAM, disk ≥ 95% are computed in `def.glance` (card or headless frame, never the panel, so one frame per instance; also when on another page with a pill: the headless frame makes the pill flash), and `setPresence` is only sent when different from the page's previous one. Drops `cpuHistory`, `history`, `restored`, `remember`, `host.cache`. `obsolete: ["@cache/*/history"]`. Drawing unchanged.
- **Typing** (0.3.0): `from: "keys"`, `args: ({ now }) => ({ since: <midnight 13 days ago> })` (two weeks as before), `icons.tray`; glance computed from the data (`glanceOf`), including the error glance "!"; a failing key count is `fault` (the error strip as before, when it threw) and the card still draws the message.
- **Clock** (0.3.0): `from: "clock"`, `tick: variant === "analog" || config.seconds ? "second" : "minute"` replacing two `onTick`s and `follow()`; glance (time, date, week) is `def.glance`.
- **Claude usage, ChatGPT usage** (0.4.0): `from: "aiUsage"`, `args` = `{tzOffsetMinutes, budget5h, budget7d}` (ChatGPT only `tzOffsetMinutes`), `keep: "forever"` (the old cache had no expiry), `revive` = the old `drawLast` for all data (a window past `resetsAt` goes to 0, `rolledOver`; today's tokens of another day are dropped, and `draw` does not draw that row), `tick: "minute"` for the countdown and pace, `fault` = "Couldn't load quota: …" (before: threw). The pill is `def.glance` (`label()` pure, the icon from `icons.mark`); `presence` is also in `def.glance` (as System, only sent when it differs from the previous one), threshold notifications in `onData` when `runner`. State `alerts` declared (plugin/state/map, `maxAge: "30d"`, the same old key and shape: one entry `{reset, at}` per window); the notification comes after writing with `update` (CAS), so two widgets on the same quota, or two frames of one widget, only notify once. `formerly: ["glyx.ai-usage"]`, `obsolete: ["@cache/*/last"]`. Sign-in: `host.refresh({ fresh: false })` every 5 s for 3 minutes as before (the host reads again on every `manual`).
- **Timer** (0.3.0): state `timer` (widget/state, key `timer:*`, the real key `@w/<id>/timer:<variant>` as before), `default: null` (the page uses `fresh()` by variant and options); `legacy` = `[timer:<variant>, timer:<variant>:moved]`, `migrate` keeps the 60 s rule (take the shared key when nobody has moved it yet or the move is less than 60 s old, write `timer:<variant>:moved` on the first move, start fresh after that); the shared keys do **not** go into `obsolete` (see below). A new state `stats` (widget/user `{day, done}`), written when the round count changes; `timer` still keeps `day`/`done` for the old version; `stats` is read first. `source: { from: "clock" }`, `tick: running ? "second" : null`. Time-up: an `end` alarm set on each run (the notification is the old sentence: "Time's up · 0:05 timer finished", "Focus round done · Next: Short break, 5 min", never adding "— started", see below), cancelled on stop, reset, skip; besides the buttons, the alarm also follows the timer as the page sees it (`syncAlarm` in `follow()`, in the card or headless frame, not the panel; only sent when `[endsAt, title, body]` differs from the page's previous one): a round running when the page opens (upgrading from 0.2.0 mid-round, Restore, bundle import) gets an alarm, another variant (Stopwatch, or a Timer not running) cancels the old variant's `end`, changed options (`notify` off) set it again with new text; a round already past its time is left to `ended()` (no alarm set in the past, the host refuses); `onAlarm` (runner) moves to the next round with `update` and rings the bell; `onTick` (runner) only does that when the time is 1.5 s past and the alarm has not come (the page opened after time-up, or the host has no alarms: then the page notifies by itself as before). A round ending while Glyx is off is still "late": no bell, no auto-continue, no notification. Glance is `def.glance`. Drawing unchanged.
- **Calendar** (0.3.0): `from: "clock"`, `tick: "minute"`: a tick only moves the today bar, and it redraws on a new day or a new can-chi hour (as the old `tick()`); glance is `def.glance`; the arrows and *Today* call `invalidate()`. Drops `host.onTick` and its own midnight timer: while the window is hidden, a widget with a route gets the host's minute tick.
- **No built-in plugin calls `host.cache` any more** (`grep -rn "host\.cache\|cache\.get\|cache\.set" plugins/` only finds `lunar.js`'s `Map`), nor `host.system()`, `host.keys()`, `host.aiUsage()`: round 5's "done" condition now holds.
- **Tests**: Rust `one_system_ring_for_every_widget`, `keys_since_midnight_and_typing`, `ai_usage_push`, `clock_ticks_the_pages_of_a_hidden_window`, `a_new_refresh_is_heard_on_the_next_peek` (`svc/provided.rs`); `fires_once_at_its_time`, `survives_a_restart_if_still_to_come`, `cancel_and_replace_by_name` (`svc/alarm.rs`); `routed_widgets_and_the_headless_cap` (`state.rs`). SDK (`test/sdk/widget.test.mjs`): host sources (no `load`, answering `claim` and pushes, `runner` per instance, no yellow on a push, ↻ reads again `fresh`), `revive` and `fault`, headless frames (no drawing, glance and `onData` on each push), host and page ticks reported once, `tick` by state re-keying `clock`, `args` by time re-keying, `host.alarm` (set, cancel, `onAlarm` on the runner, arriving before the gate), Timer's 60 s rule (the Timer page in `node:vm` with a fake host recording `def`); after the review: Timer's alarm following the page (a round running at open, `notify` off, another variant cancels, a round past its time and the panel send nothing), Monitor reporting down from a headless frame and not from the panel; after the second review: Claude/ChatGPT usage asking for attention from the data held right at the first glance (not waiting for `onData`) and only sending on change, `refresh "config"` `peek`ing host sources again on the same key without a `claim`. A new `test/shell/headless.test.mjs`: which widgets run headless, at most 8, when a frame is kept.
- **Tried** in the browser with a fake host (the scratchpad's `lab/w6-tauri.js`: host sources read on schedule and pushed with `runners`, the shared sample ring, `glyx:clock` while "hidden", alarms): the seven moved plugins in lab cards (System warning on a 97% disk, Claude/ChatGPT warning at 86% and one notification "Claude 5h quota at 86%", the 5h window past `resetsAt` back to 0% thanks to `revive` without a new read, the pill back to 41%; Calendar into a new month; Typing by week; Timer setting and cancelling alarms, the "Time's up" alarm ringing on time and the card switching to "Time's up" even when the frame does not draw). The real shell (`src/index.html` + `main.js`): manual check 14, System on page 2 with a pill while viewing page 1 runs in a `display: none` headless frame (drawing nothing), the pill changes on each push, the runner is the headless frame, the pill flashes for a full disk; going to page 2 closes the headless frame, the card becomes runner, and Timer (page 1, with a pill) becomes headless; an 8 s Timer running in the card, then changing page and "hiding" the window: the pill counts 8s → 0s from the headless frame, the per-second `glyx:clock` only reaches that frame and stops at time-up, the alarm rings on time, the state goes to "Time's up". Not tried in the real app (Tauri).

Differences from the design, and why:

- **`runner` per instance, not per key** (4.3.4 says "the first frame the host saw for the key"): `setPresence` belongs to each card, so two System widgets on the same key must both get the red border and flash their own pill; per key, only one widget would. Work that must be done only once for all widgets (AI usage's threshold notification) uses `update` (CAS) on shared state.
- **A new `SourceDef.fault`**: the data arrives but says its origin failed (AI usage's quota API, key counting not running). Before, the plugin threw in `onRefresh`; `render` must not throw (it becomes "render: …"), and the plugin's `host.setStatus` was overwritten by the source status on each push (`at` changes). `status.error = {code: "FAULT"}`, the data is still drawn; the error strip does not add "Showing the data of" because the data is current.
- **A function `tick` takes `state`** (4.1 only has `config`, `variant`): Timer ticks every second only while running (6.1), and "running" is state.
- **Typing's `args` is midnight 13 days ago**, not midnight today (the 4.3.4 table): the widget draws two weeks (7 days and the 7 before them) as today. The host does not work out midnight itself: the page sends `since` in its time zone, and the SDK recomputes `args` at each tick and each push, so at midnight the key changes on the first push.
- **The host reads again on every `manual`**, even without `fresh` (5.2.2 gives a non-fresh `manual` `skip` if fresh): host reads are cheap and the services cache themselves (`svc/ai_usage/`: 10 s scans, 5-minute API), while the Claude sign-in wait loop (`host.refresh({ fresh: false })` every 5 s) needs a real read each time.
- **`system`**: one sample ring taken at the shortest period among all keys; a key's `history` is the samples within its window, so a 5 s widget next to a 2 s widget sees 2 s samples (two widgets not skewing each other is the goal). Disk writes every 30 s (6.2), not on every push; Typing writes nothing; AI usage writes on every read (1 minute).
- **The per-second `glyx:clock` only goes to frames whose `clock` source ticks every second**; a widget with `tick: "second"` that does not declare `from: "clock"` only gets the minute tick while the window is hidden (8.5 only mentions the minute tick). Every built-in plugin ticking every second (Clock, Timer) declares `clock`.
- **`host.alarm`**: the API is `set(name, at, { title, body })`, `cancel(name)`, `on(cb)` + `WidgetDef.onAlarm` (6.2 sketched `set(id, at, {title, body})` + `onAlarm`). Alarms already past at start-up are dropped, not rung late: Timer treats a round that ended while Glyx was off as "late" and silent, and a notification hours old popping up when the computer starts would mislead. Alarms without `title` need no permission.
- **Timer**: the time-up notification belongs to the alarm (the host), not the page; the page only notifies by itself when the host has no alarms. The countdown face changes every second by the wall clock (before: sampled twice per second), so the digits may change up to 1 s late relative to the round's second boundaries, and the ring/bar steps every second (still with the CSS `transition` of 0.25 s); the bell and notification are on time (alarm). Stopwatch keeps a 200 ms drawing loop while running and the page is shown: its ring sweeps once a minute, and a per-second tick would make it jump 6° per step; that loop only draws, does not see time-up, writes nothing. `migrate` writes `timer:<variant>:moved` with `host.storage.set` (an undeclared old key), because the 60 s rule needs to know when the first move happened. The alarm's notification does not say "— started" (0.2.0: "Next: Short break, 5 min — started" with `autoStart`): the host does not know at ring time whether some page is running to start the next round, and a page opening afterwards sees the round as "late" and does not auto-run; only when the host has no alarms (the page notifies by itself, right when it starts the next round) is "— started" still there.
- **Timer has no `obsolete`** (the 6.1 and 9.3 tables put the shared keys `timer:*` there): the key `timer:<variant>` is only read by that variant's page (`legacy`), and a page not yet opened (a widget on a page not viewed since the upgrade) records nothing, so the sweep would count the key as "read by nobody" and delete it as soon as any Timer widget had run the new code: a Stopwatch or timer on page 2 would lose figures that are only in the shared key. The shared keys are only a few hundred bytes; kept. At the same time, `ran()` of `Storage::sweep_obsolete` now only counts keys with `@meta.rev` (a declared state has been written) and `migrated`, not an old key sitting exactly where a state is now declared (like 0.2.0's `@w/<id>/timer:pomodoro`): before, that key alone was enough to count as "the new code has run" (test in `obsolete_sweep`).
- **Monitor in a headless frame**: down/back up are decided in every frame that is not a panel (`mode !== "panel"`, before: only `"card"`), because the headless frame of a widget with a pill on another page is the runner writing checks into `history`; without deciding there, that down spell would never be reported, even after opening the page later (the check is already in the history). The CAS on `alerted` still keeps it to one notification. Detecting time-up through `onTick` only after 1.5 s, so the alarm (on time) rings first: if the page moved to the next round first, the auto-run round would reset the `end` alarm and the notification of the round just ended would be lost.
- **AI usage `alerts`** keeps the old key and shape (one entry `{reset, at}` per window), not changed to keys by window+reset: the old shape already carries the reset in the value, and a new key would need `legacy`. The entries `claude:5h`/`codex:7d` that `formerly` brings from `glyx.ai-usage` do not match the new names; they sit until the 30-day `maxAge` drops them (one repeated notification right after upgrading from a very old version is possible).
- **Calendar has moved** (6.1 has `from: "clock"`, the 9.3 table says "unchanged"): cheap and safe, because the old `render` was already pure in `cfg`, `shift`, `host.size` and glance used no DOM; it gains the host's minute tick while the window is hidden (replacing its own midnight timer).
- **Headless frames**: the 8 are picked in route order (tray first, then pills); Diagnostics' warning counts widgets with a route, not the open page (Rust does not know which page is open), so it may warn when no page actually has more than 8. A headless widget's panel cannot be opened (there is no card to click). `scheduler.rs` ticks for old `onRefresh` plugins on another page now also reach their headless frames.
- **`presence` of System, Claude usage, ChatGPT usage is computed in `glance`, not `onData`**: `onData` only runs on a new read, not for data already there when the page opens, while the shell resets `presence` to normal each time the page reloads (`ready`); the host then usually returns `skip` (the data is still within its period), so the warning border, reason and pill flash would be gone for up to one period (1 minute for AI usage). `glance` runs on every change in cards and headless frames (not panels), with the data held and after each minute tick (`revive`), so the warning comes back at once and also goes off when the window passes `resetsAt`. Threshold notifications stay in `onData` (once per read, CAS). Monitor (round 5) still sets `presence` in `onData`.
- **Lab**: host sources are not in the *Data* table (`Sources::lab_info` only lists sources with `load`); *Act offline* and *Fail next load* do not touch host sources (the computer's own data, not over the network), only *Data: Error* makes them fail.
- **Not done**: `remember` (12.5), the `Draft` layer for previews (12.3), `lab/<instance>.json` and `lab_close` (12.3), a `READ_ONLY` data folder (round 7).

### 12.7 Round 7, done

- **Read-only data folder** (`locations.rs`): a static list of data folders that are read only, each with a reason (`RwLock`, per folder, so tests with their own folders do not collide). Only the items of `DATA_ITEMS` (`data`, `state`, `claude-status`, `plugins`) are blocked, not the whole folder: the config folder may be the same folder and stays writable. `writing(path)` returns a guard (read lock) held for the whole write, or `READ_ONLY` with the reason; `set_read_only(root, why)` takes the write lock, so it waits for running writes to finish: when it returns, nothing is writing into that folder any more. `read_only(path)` gives the reason.
- **Every place writing into the data folder asks `writing`**: `Storage::save_now` (every file in `data\`, `cache\`, `trash\`); `Alarms::save`, and `Alarms::set` refuses with `READ_ONLY` (except lab cards, memory only); `KeyCounter::save` (keeps `dirty`, saves when the folder accepts writes again); `save_api_usage` and `prune_claude_status` (`claude-status\`); `save_prefs` of `overlay/mod.rs`; `settings::write_prefs`; `backup::save_index`; plugin install (`import/mod.rs` `install`); creating `plugins\` in `AppState::reload`; *Clean up* `claude-status` and `old-data:`. `data_backup` (the data backup switch) and `widget_restore` (Undo of a widget removal) return `READ_ONLY` before doing anything.
- **Store** (`svc/storage/`): `read_only()`; `freeze(why)` flushes every batched write and then sets read only under the store's same `Mutex`, so no write slips in between; if the flush fails, read only is not set and the move stops. `set_read_only(why)` sets or clears it, then wakes the flush thread. While read only: `state.*` of `kind: "user"`/`"state"` is refused before anything changes (`edit_with`), as are the old `set`/`delete`, `trash_widget`, `restore_widget`, `empty_trash`, `clean`, `clear`, `merge_entry`/`merge_held`, `adopt`. The cache (`host.cache`, `source.put`, `kind: "cache"` state) still changes in memory and is marked dirty; the flush thread waits without a timer, `flush` saves nothing; it is saved when the folder accepts writes again, otherwise lost at shutdown. Reads still stamp `@at` in memory. `sweep_obsolete`, `expire`, backup snapshots (`snapshot_within` returns `false`, the index is not written) and `adopt_formerly` skip a read-only folder; broken files are not renamed `.damaged`.
- **Moving the data folder** (`settings/` `storage_move`): `storage.freeze(MOVING)` instead of `flush`, then `relocate`; on error (`OCCUPIED`, copy error) the previous state is put back (`before`, which may be read only because the folder is missing). On success, restart after 400 ms (`restart_soon`). Settings shows the toast "Moving the data folder…" after the user confirms, before the call. Writes refused with `READ_ONLY` in the meantime are lost with the page (5.4).
- **Removing a widget and Undo while read only** (`settings/` `widget_restore`, `restorable`): `glyx.yml` in the config folder still accepts writes, so removing a widget still works, but `trash_widget` is refused and `@w/<id>/*` stays where it was. Undo then puts the widget's object back into `glyx.yml`, with the same id, keeping secrets, and does not call `restore_widget` (nothing is in the trash). `READ_ONLY` only when the widget has an entry in the trash (removed before read only) or when restoring under another id (the data would have to follow).
- **The chosen data folder is gone** (`locations.rs` `resolve_in`): no more silently using the default folder with a warning. `Locations.missing_data` (and `Paths.missing_data`) keep the chosen folder, `data` is the default folder (which is read), and `hold_missing` sets read only right at the start of `AppState::init`, before anything reads or writes, with `missing_message`. `layout_get` and `storage_info` return `dataFolder` `{readOnly, missing, defaultDir}` (`settings::data_folder_state`). A new command `data_folder {action}`: no `action` returns the state; `"retry"`: if the folder is back, restart, otherwise `READ_ONLY` "… is still not available."; `"default"`: removes the `data` key from `location.json` (`forget_data`), clears read only (the in-memory cache is saved), `config::reload` (creates `plugins\`, runs `adopt_formerly`, sends `glyx:config`). Shell (`src/main.js`, `#dataBar` in `src/index.html`): a strip under the title bar with *Retry*, *Use the default folder* (asking first) and *Run read-only* (hides the strip for this run); after *default* every card reloads. Settings › Folders: a row *Data folder not available: read-only* with the reason, *Retry*, *Use default folder* (`env.dataFolder`). `glyx --claude-statusline` writes nothing when the chosen data folder is gone (`glyx_data_dir`). A missing **config** folder behaves as before (default and warning).
- **SDK** (`sdk/glyx-sdk.js`, `.d.ts`): `READ_ONLY` was already in `ErrorCode`; `.d.ts` adds a note on `StateHandle.set`. A state write refused with `READ_ONLY` (`refusedReadOnly`): the optimistic operation is dropped as for any error and the call rejects with the host's sentence; `console.warn` once per page; with `host.widget`, the host's sentence goes on the card's error strip (`W.readOnly`; `sendStatus` gives `status: "error"` when the source has no other error) until the next successful state write (`stateSaved`). `update` does not retry `READ_ONLY` (only `CONFLICT`). At open: an initial value (function default, `migrate`, `legacy`, `addMissing`) that the host refuses is shown by the page without being saved (`rec.base`), and the widget still opens. To-do (using `host.state` directly, setting `setStatus` itself on a write error) clears that error strip when the next write succeeds.
- **`data.bak-<ts>`** (9.5, `Storage::keep_old_data`): before the store's first disk write in the session (`save_now`, `clear`, when `adopt` deletes an old file), once per data folder (`state\data-bak.json` records `{checked, copy}`): if any `data\*.json` (except `overlay.json`) has no `@meta.format`, every file of `data\` (not `cache\`, `trash\`) is copied to `<data_root>\data.bak-<UTC stamp>\`. If the copy fails, the partial copy is deleted and no mark is written (retried at the next start). Not done while read only (waiting for the first write to go through). A `@meta.format` greater than 2 on read → `Storage::newer_format()`. `storage_info` returns `oldData` (`[{name, size, files}]`) and `newerFormat`. Settings › Folders: a row *Data from before the upgrade* for each copy (*Delete* → `storage_clean` `old-data:<name>`); with `newerFormat`, also a warning *Data from a later version of Glyx* and a button *Put back…* (`data_restore_old`: `freeze`, copy the copy's files over `data\`, restart).
- **Daily `maxAge`/`max` sweep** (5.3.6, `Storage::expire`, `backup::expire`): in the `glyx-sweep` thread, right after `sweep` (60 s after start, then every 24 h), for every installed plugin: keys of non-`user` state with `maxAge` or `max`, a shape with entries, already stamped with `@at` (unstamped keys skipped), in the file of the right kind (`cache` in the cache file), `@w/<id>/` keys included. Trimmed with `prune` as on write, rev +1, batched write; pages showing them are told through `bridge::tell_host` as when Settings deletes. Not done while read only.
- **CSS**: `.update-bar .spacer{min-width:0}`, `.update-bar .btn{flex:none}`: long sentences wrap instead of pushing buttons out (800 px window).
- **Tests**: Rust `read_only_fallback`, `a_move_saves_first_then_takes_no_writes` (`locations.rs`); `every_writer_respects_read_only` (`user`/`state`/`cache` state, `set`/`delete`, trash, `clean`, `clear`, `merge_entry`, source cache, `sweep_obsolete`, snapshots, alarms, prefs), `old_data_is_copied_once`, `expire_cuts_daily` (`svc/storage/`); `undo_a_remove_while_read_only` (`settings/`). SDK: "READ_ONLY: a refused write goes from the value, says the host's words, and is not tried again" (`state.test.mjs`), "READ_ONLY: the card's error line says why a write was refused, until one goes through" (`widget.test.mjs`).
- **Tried** in the browser with a fake host (scratchpad): `lab/w7-tauri.js` (data folder missing): the three-button strip at 800 px and 1280 px; *Retry* while the folder is not back (toast "D:\Glyx is still not available.") and once it is back (restart toast); *Run read-only* hides the strip; Settings › Folders: the read-only row, the warning about data from a later version, *Put back…* (asks, calls `data_restore_old`), *Delete* of a copy (asks, `storage_clean` `old-data:…`, the row disappears), *Use default folder* (asks, the read-only row and the strip disappear); moving the data folder: a toast before `storage_move`. `lab/w8-tauri.js` (the w6 host with state writes refused with `READ_ONLY`): To-do adding a task is refused, the task does not show, red dot, the host's sentence on the error strip (a tooltip at small sizes); once writes work again the task shows and the error strip goes away; Timer (`host.widget`): a refused *Start* makes the card's error strip say why, a *Start* once writes work runs and the error strip goes away.

Differences from the design, and why:

- **Read only by path, in `locations.rs`** (8.2 sketched `Storage::set_read_only`): besides the store, alarms, key counts, pill position, prefs, the backup index, `claude-status\` and `plugins\` also write into the data folder; a list by folder covers them all without passing a flag through each service. `Storage::set_read_only` and `freeze` still exist, built on that list.
- **Data folder missing: read the default folder.** Glyx needs somewhere to read to run; the default folder (usually empty, or the copy from before a move) is read, not written. Additionally installed plugins live in the chosen folder, so they are not seen (the widget is blocked "not installed") until the folder comes back.
- **Retry restarts** (5.4 does not say): every path (store, plugins, watcher, alarms, key counts) is set at start-up, and the store has already read the default folder into memory; switching in place could write the in-memory copy over the real folder. *Use the default folder* does not need it: the folder in use already is the default folder.
- **The cache stays in memory while read only** (5.4 "sources keep running"), including `kind: "cache"` state, and is saved when the folder accepts writes again. `Alarms::cancel` and alarms ringing while read only only change the in-memory list.
- **The reason for `READ_ONLY` is a sentence for the user** (`MOVING`, `missing_message`), shared by the page, the error strip and Settings.
- **`data.bak` does not include `cache\` and `trash\`**: 9.5 says "the whole `data\`" when 8.1 put them next to `data\`; here they are inside `data\` (12.2) and the old host does not have them. The "checked" mark (`state\data-bak.json`) makes it "once" per folder: deleting the copy in Settings does not make Glyx copy again, even when files without `format` remain (a plugin only using the old `storage.*` never writes `@meta`). The copy is made before the session's first write; the first session of the new Glyx has written nothing before it, so it is exactly the files the old host left.
- **Put back…** only shows with `newerFormat` (9.5); it copies the copy's files over `data\`, keeping files the copy does not have; the cache stays as it is (it can be rebuilt). Writing into a file with a newer `format` is not blocked (9.5 does not say).
- **The daily sweep only covers installed plugins**, not the `@meta.decl` of uninstalled ones: there is no page to tell, and uninstalling a plugin leaves its data alone (5.4).
- **To-do** gets a small fix outside the scope (the error strip clears by itself); `version` unchanged.
- **Not done**: `remember` (12.5), the `Draft` layer (12.3), `lab/<instance>.json` and `lab_close` (12.3), tombstones (13.3); manual checks 12–13 in the real app (only tried with Rust tests and the fake host). `data.bak` and the daily `maxAge` sweep, listed as not done in 12.4, now exist.

### 12.8 Round 8, done

This round closes the gaps found by the review after round 7; it adds no user features.

- **Refused writes reach the user** (4.4.1, 5.3.7, 6.2; `sdk/glyx-sdk.js` `refused`): `QUOTA_EXCEEDED`, `TOO_LARGE`, `STALE_CODE` and `READ_ONLY` (round 7) of every `state.*` write (`set`, `patch`, `ops`, `delete`, `update`, saves at open) all drop the optimistic operation from the page as for any error, `console.warn` once per code, and keep `{code, message}` until the next successful write. With `host.widget` it goes along with the source status (`sendStatus`, when the source has no other error) and carries `code`; a page not using `host.widget` (`host.state` directly) sends `setStatus("error")` with `code` itself, then `"ok"` once writes work again. Shell (`main.js`'s `setStatus`): `QUOTA_EXCEEDED` writes "The storage of <widget> is full (<the host's sentence>). What you change now is not kept.", `TOO_LARGE` writes "Too large to save (…)", both with a button *Open Settings › Data* opening Settings › Data & backups at the plugin's row (expanded, scrolled to, the background flashing once, `openAppSettings(env, { page, plugin })`). Lab cards say "Storage full: …" without a button. Vocab drops its "Storage is full" toast. Writes from a panel too: the panel has its own error strip under the title bar (`panel.js` `showError`, text written by the shell through `panelEnv.errorText`), and the *Open Settings › Data* button closes the panel and then opens Settings (fixed after the review; before, the panel only changed its dot colour). Test `test/shell/panel.test.mjs`.
- **`STALE_CODE` reloads the frame** (4.4.1, 5.3.3 #5, 5.4, 9.2): the SDK sends `{type: "stale"}` once per page; the shell reloads that card, headless frame, open panel, lab card, each frame **once per plugin version** (`w.staleFor`, the panel's `state.staleFor`, the lab card's `staled`). If refused again, the error strip says the host's sentence, with no more reloads.
- **Downgraded plugins** (9.5, `svc/storage/` `write_in`): `v < @meta.v` of the key with `v` lower than the `version` of the **installed** plugin is `STALE_CODE` as before (an old frame, a reload helps); `v` equal to the installed version means a downgraded plugin: `READ_ONLY` with `NEWER_PLUGIN` = "This data was made by a newer version of the plugin.". Reading still works. 9.5 and 4.9 updated accordingly. Test `stale_code_rejected` (adds the downgrade part).
- **Hand edits renumbering ids** (5.4, 8.3, `state.rs`): `AppState::reload` keeps the previous config and ids; `renumbered` compares widgets without an `id` that are alike (plugin, title, options; exactly one on each side) whose generated id differs; `Storage::has_widget_data` keeps those that have `@w/<old id>/`; `renumber_warning` adds a Diagnostics warning naming them with `old → new`, advising to write the old `id:` into glyx.yml. Nothing is moved. Saving from Settings causes no warning (ids are pinned beforehand, `keep_auto_ids`). Test `reorder_by_hand_warns`.
- **Resume spread over 0–5 s** (5.2.2, `main.js` `resume`): each frame (card, headless) and panel receives `refresh "resume"` at a random moment within `RESUME_MS` = 5 s, instead of every frame at once after 3 s; a new resume spreads again.
- **To-do (0.2.0) and Vocab (0.3.0) move to `host.widget`** (7.2, 7.4):
  - To-do: state `items` (key `todo:<list>.trim()` as before, `atOf: it.at`), `tick: "minute"`, `hold: editing` (holds the draw while a row is being edited; drops `held`), `glance` is `glanceOf` (count, next task, progress; the DOM's `.gl` part is still drawn in `render`). `render` only updates ages when there is only `"now"`, only `layout()`s when there is only `size`/`theme`, otherwise draws everything. Drops `open`, `store`, `refused`, `host.onTick`, `onRefresh`, `onSize`. Ages ("5m") keep going while the window is hidden thanks to `glyx:clock` (widgets with a route).
  - Vocab: state keys computed from options without the pack (`SYSTEM = {en: "cefr", zh: "hsk", ja: "jlpt"}`, `levelOf`), exactly the old keys. The pack and level are loaded with `<script>` when options change (`loadFor`, `take`, then `invalidate("pack")`); `render` and `glance` draw nothing of the old level with new options. `glance` runs in headless frames too (Vocab in the tray/a pill on another page) and is where the word of the day rolls over to a new day and is saved (`saveDaily`, `update` as before); the page shows the rolled word at once (`readDaily`) so yesterday's word is not seen. `onTick` (runner): a new day rolls the word of the day, `rotate` rotates the card. Options changing reset `atId`, `revealed`, `reviewing`, the grid page as before; the panel does not redraw for `now`, `daily`, `at`, `seed`. Drops `refresh` from the manifest (9.3's done condition), `openStates`, `rollDaily`, `onRefresh`, `host.onTick`, `onSize`, the quota toast.
  - The old-style `host.onTick` listens to `glyx:clock` (once per unit, never back, `fire(t, at)`) and returns an unsubscribe function (`.d.ts`: `onTick(...): () => void`).
- **Bookmarks (0.1.1) and `config.patch` with list operations** (6.2): `{ links: { $append: item } }`, `{ links: { $removeAt: i, $expect: { url } } }`. `bridge.rs` `list_op` applies it to the list in glyx.yml (the option's default when absent) to check the schema, and returns the op with `$default`; the shell (`patchConfig`) applies it again onto glyx.yml at save time, so links added from Settings or by another drop in the meantime remain; a mismatched `$expect` is `CONFLICT` (Bookmarks retries once on the new list). Not saving because the user pressed *Cancel* in the dialog "Saving from Settings removes the comments", or `settings_apply` failing with an error the shell already reported, is `NOT_SAVED` (not `CONFLICT`), so Bookmarks does not ask again but shows a "failed" toast once (fixed after the review; SDK test "Bookmarks: a remove tries once more on CONFLICT only"). Test `config_list_ops`.
- **Config backups merged within 5 minutes** (6.2, `settings/` `write_backed_up`, `COALESCE`): the widget's own writes (`config.patch` → `saveWidget(..., quick)` → `settings_apply { quick }` → `apply_to_file_as`) create no new `glyx-*.yml` while the newest one is under 5 minutes old (by file write time): that one already holds the text from before the run of edits, so a run of dropped links does not push the 10 old copies (`KEEP_BACKUPS`) out. `glyx.yml.bak` is still the text before that write; the data snapshot is still taken when data changes, stamped now (`free_stamp`: adds `-2`, `-3` when that second already has a backup or snapshot, so a later snapshot sorts after a backup of the same second). Thanks to that, by round 4's pairing rule (`paired`: this computer's newest at or before the stamp), a backup pairs with the snapshot from when it was created, `.bak` with the newest snapshot, and `prune` keeps both. Saving from Settings, importing, restoring do not merge. A write of the widget's own shares the run's backup only while the file still is the text the last such write left (`RUN_LEFT`, by path, in memory): after a save from Settings, a restore, an edit by hand or a start of Glyx, the first one takes a backup of its own, or the text it replaces would be in none once the second had written over `glyx.yml.bak`. Test `quick_edits_share_a_backup`.
- **"Use the default folder" reloads every frame** (`main.js` `reloadEveryFrame`): cards, headless frames (`reloadHeadless`), the open panel (`reloadPanelOf(null)`), Widget lab cards (`reloadLab`).
- **Uninstalled plugin: *Export, then delete…*** (5.4, 8.7, `app-settings.js` `exportThenDelete`): the *Everything* row of a plugin no longer installed that has `user` data gets this button next to *Delete*: it asks, `data_export`s its `user` rows, and only once the file has been written (not cancelled, no error) does `storage_clean all:<plugin>`.
- **Undo when removing widgets in Edit layout** (`layout-edit.js` `removed`): after *Done*, a toast "Removed "A" and "B". Undo" as in the drawer; Undo puts each widget back on its old page and place (`widget_restore`, in page and list order). `settingsEnv.undoRemove` takes one or several. A page is recognised by `__pi` (its index in glyx.yml when the editor opened, dropped on save like `__id`), not by the page object itself: the editor's Undo/Redo and Esc while dragging replace pages with copies from history, so looking up by object would lose every removed widget (fixed after review; `removedWidgets`, test `test/shell/layout-edit.test.mjs`).
- **Draft layer for previews** (5.4, minimal): when `settings_preview` has a draft config that differs from the saved config and can be applied, the instance is marked as draft (`AppState.drafts`; the drawer previews as soon as it opens, and a config identical to the saved one is not a draft); that instance's `plugin_call` uses an in-memory overlay `draft~<id>` like lab cards (`state.*`, the old `storage.*`, `host.cache`): reads fall through to the real store, writes go to the overlay. `glyx:state` of draft writes carries `draft: true` and the shell only delivers it to that instance's frames. The drawer closing for any reason (Save, Cancel, Remove, disable) sends `settings_preview(null)` after the last preview call, and so does a draft going back to exactly the saved config: the overlay is dropped and the shell reloads the frame. Safety net: `AppState::reload` (after every save of glyx.yml or hand edit) deletes every draft and its overlay.
- **`copyOnDuplicate`** (4.4, 5.4, 8.3 #5): *Duplicate* in the drawer sends an `insert` op with `duplicateOf: <original id>` (`Patch::Insert.duplicate_of`, not written into glyx.yml); `settings_apply` calls `copy_duplicated` before `config::reload`: `Storage::copy_widget` copies `@w/<original>/<key>` of the `scope: "widget"` states with `copyOnDuplicate: true` (including `@at`, `@meta.v`; a new rev), not overwriting what the new instance already has, `user` saved at once. `.d.ts` `StateDecl.copyOnDuplicate`. Test `copy_on_duplicate`.
- **`changed` has `data.<part>`** with `each` (4.2): `dataChanged(W, S, p)`.
- (Dropped 2026-11-24, see 10.1.) **The 10.1 limit**: at most 20 `state.*` writes in flight per page (`MAX_SENT`); over it, writes wait, and a `patch` of the same state as the last waiting write is merged (map: shallow merge; otherwise composable Merge Patches, `composed`; when they cannot compose, it waits on its own). A `render` over 50 ms: `console.warn` and `{type: "slow"}` to the shell, at most once a minute; lab cards show "render N ms" in the title.
- **Runner of `onTick`/`onAlarm`** (4.5): the shell says it in `context.runner`: a card is always runner, a headless frame too (it only exists when the card is not on the open page), a panel only when the instance has no card or headless frame (`panelEnv.runner`; the panel is told its context again after each `renderPage`); lab cards: the first card of the shelf, *Frame 1* of Data. An old shell that does not say it: as before (`mode !== "panel"`).
- **`atOf`** (4.4): `state.load` returns `stamped` (the ids of the entries the host just stamped because they had no time, `stamp_ids`); the SDK calls `atOf(item, id)` for those entries, and for every entry of a value carried over from `legacy` at open, then `state.dates {at}`; the host (`Storage::state_dates`) sets the `@at` of entries present in the value (future times become now), without increasing rev; lab keeps nothing. RSS 0.4.1: `hidden`/`opened` `atOf` = the mark's value (ms); To-do: `it.at`. Test `dates_from_the_page`.
- **`@meta.plugin`** (5.4, 8.1): each state write records the installed plugin's version (`Decl.plugin`, empty for declarations read back from `@meta.decl`).
- **The missing SDK tests of 11.2** (`test/sdk/state.test.mjs`): the compatibility layer (a plugin with only `storage.*`/`cache.*`: writes do not come back to itself, another page's writes reach `onChange`, a full `cache.set` only logs once, the SDK sends no status), migrate once with two frames (`CONFLICT`, the later frame reads again and does not migrate again), a refused operation sends `setStatus("error")` with the code and then `"ok"`, `atOf` when carried over from `legacy`; (`test/sdk/widget.test.mjs`): a full store and `STALE_CODE` (error strip with the code, `stale` once), `data.<part>` and slow renders, 20 writes and patch merging, the runner from the shell and `host.onTick` listening to the host clock and then stopping, `atOf` by `stamped`, `refresh "config"` in the middle of a long load (the old part `source.leave`s, the new key loads, the old load's data is never drawn).
- **Documentation**: the title no longer says "Draft v0.1"; the **[proposed]** marks of 4.9 and 5.1.1 became **[exists]** (except the declaration part in `ready`); 4.4.1, 4.9, 9.5 follow the new `STALE_CODE`/`READ_ONLY` rules; 4.8 states that the pattern overlap rule only applies within the same scope; round 8 notes after examples 7.2 and 7.4; `docs/widget-architecture.md` adds notes for rounds 7–8.
- **Tried** in the browser with a fake host (the scratchpad's `lab/w9-tauri.js`: the w8 host plus its own glyx.yml, `settings_get`/`settings_apply`/`settings_preview`/`widget_restore`/`storage_info`/`data_export`/`storage_clean`, `window.__quota`, `window.__stale`; compared with HEAD running on the same fake host on another port): To-do (add, mark done, columns, ages; identical to HEAD), full store (the added task dropped, red error strip with a button, the button opens Settings › Data at the To-do row), `STALE_CODE` (the card reloads once, the next time the error strip), Vocab (marking known through the action, full store: error strip and no toast; *daily* on another page with a pill runs headless, the word of the day rolls and is saved, the pill "B1" is not cleared at first; a new day rolls again with `past`), the minute `glyx:clock` keeping To-do's ages going, Bookmarks (dropping a link `$append`, *Remove* `$removeAt`/`$expect`, a mismatch gives `CONFLICT` and then retries the right link; `quick: true`), Edit layout removing Bookmarks → Undo toast → back in place, *Duplicate* Vocab (`duplicateOf`, `seed` and `at` copied to the new instance), a drawer preview with a draft level (writes to `known`, `at` go into the overlay, the real store unchanged; Cancel drops the overlay), *Use the default folder* (4 cards and the headless frame reload), *Export, then delete…* (asks, exports, deletes, the row disappears). Not tried in the real app (Tauri).

Differences from the design, and why:

- **`READ_ONLY` for a downgraded plugin only when `v` equals the installed version** (9.5 says "state `v` > `version`"): the host does not know which page runs which version beyond the write's `v`, so it compares with the installed declaration; a page older than the installed version still gets `STALE_CODE` so the shell reloads it.
- **The host's sentence is in English** ("This data was made by a newer version of the plugin."): every other host sentence (`READ_ONLY` while moving the folder, quota) is too; the old 9.5 was written in Vietnamese.
- **The full-store error strip is written by the shell**, from `code` and the host's sentence, not by the SDK: the shell knows the widget's name and can open Settings; the page cannot. Lab cards have no button (Settings covers lab).
- **Vocab does not declare the word pack as a source** (7.2 sketched `source.load` loading the pack): a host source keeps a data cache, while the pack (a few hundred KB per level) is already inside the plugin; loading it with `<script>` by options and `invalidate("pack")` is simpler. No `learning` state (7.2): Vocab has no "learning" yet (a later step). `voiceHint` kept as in round 2. For when word packs become separately downloaded packs: [packs.md](packs.en.md).
- **The word of the day rolls in `glance`** (7.2: `onData`): Vocab has no source, so no `onData`; `glance` runs in cards and headless frames after every change, not in panels, exactly where the roll is needed. `update` (CAS) still keeps one word for every frame.
- **Backups merge by the time of the newest backup file**, not by an in-memory counter: it survives restarts, and a backup Settings just created counts too (a link dropped right after adds no further copy). Saving from Settings never merges.
- **The draft layer only covers state and the old storage**: a draft frame's `source.put` still goes into the real source cache (the cache can be rebuilt; 5.4 wanted it in the overlay too). The card is not `inert` and the panel is not closed during the preview (5.4): every write goes into the overlay, so it is only lost when the drawer closes.
- **Edit layout's Undo does not include widgets of a removed page**: there is no page to return them to; they are in the trash, restored from Settings › Data & backups.
- **`state.dates` is a separate call**, not a parameter of `state.cas`: the entries needing a real time are those the host just stamped on read (with the same key as the old code), which go through no write.
- (Dropped 2026-11-24, see 10.1.) **Merging patches beyond 20 writes** only merges with the last waiting write of the same state, and only when the Merge Patches compose; `set`/`ops` writes wait on their own, in order.
- **The slow-render warning** goes through `console.warn` and the `slow` message (shown by lab cards), not the host's log: a slow plugin would write to the log every minute.

Still open: RSS saved/read later, HN read/saved, Vocab "learning", reshuffling (a later step); tombstones (13.3); `remember` (12.5); `lab/<instance>.json` and `lab_close` (12.3); exporting Typing/Claude status; `state.declare` for state declared in code (4.8); declarations in `ready` (5.1.1 #4); a draft frame's `source.put` into the overlay; Settings counting words by pack (13.6); manual checks 12–13 in the real app.

### 12.9 The original features

The features the data model was made for (7.1, 7.2, 6.1): RSS's saved stories and read later, Hacker News's read and saved stories, Vocab's words being learned, and a stable shuffle order for all three. No Rust change, no SDK change: everything is `manifest.state` plus plugin code.

- **RSS** (0.5.0, 7.1):
  - New state: `saved` (plugin/user/map, keyed by the story key `link || title`, value `{title, link, source, site, image?, date?, at}`), `later` (plugin/user/list, entries `{id: 8-byte hash of the key, key, title, link, source, site, image?, date?, at, done?}`, newest first), `seed` (widget/state, a function default). Enough is stored to draw the story after it has left the feed; `summary`, points, comments are not stored. The `atOf` of `saved`/`later` is `at`. Settings › Data: "Saved stories · 12 saved", "Read later · 3 in Read later".
  - On each story (list, grid, headline, the story column next to the grid): an `.acts` button group at the right edge, shown on hover or Tab (`:focus-within`): a clock (*Read later* / *Remove from Read later*), a bookmark (*Save* / *Remove from saved*), × (*Hide*, only in the feed). In the list the group sits on a `--surface` background so the text underneath does not show through. A button that is on is filled with the accent colour (a solid bookmark), no coloured bar on the left. A story's state shows as small marks before the source label (`.flags`: bookmark, clock, or ✓ when read in Read later), on the line under the title and on the leading label of the title when the card is short. A `short` height or a shrunk list (`tighter`) only keeps ×; Save and Read later are in the story's menu (right click, the Menu key). Slides and the ticker have no new buttons, only the menu (`data-item-actions` updated in place when state changes, without redrawing the slide).
  - New `itemActions`: `save`, `unsave`, `later`, `unlater` (before `hide`, `unhide`).
  - Views: `view.mode` = `feed` | `hidden` | `saved` | `later` replaces `showHidden`. The title bar has `later` ("3 to read", or "Read later" when every story has been read) and `saved` ("12 saved"), each button shown when there are stories; the open button reads "Back to stories" and the other view buttons are hidden. Saved: newest saved first; Read later: in list order, read stories moved to the end and faded. These two lists page like hidden stories (every story, by page), with no *More* and no "new" dots. The *Slides* variant draws an ordinary list when Saved or Read later is open; one line (ticker) is always the feed and hides the view buttons. A fixed card does not stretch these lists' stories to the full height (`.list.view`).
  - Opening a story (from the feed or from Read later) that is in Read later marks it `done` (`update`); the story stays in the list with a ✓ until the user removes it, or until 7 days after reading: `onData` (when `complete`) sends `remove` for `done` entries over 7 days old. The host never deletes `user` by itself, so this cleanup is in the plugin.
  - One shared Undo stack: hiding a story, unsaving (gives back the saved value), removing from Read later (inserted back in its old place). The Undo button shows in the feed, Saved and Read later.
  - `order: newest | shuffle` (default `newest`, as before). Shuffling is by rank `rank(seed, story key)` (FNV-1a mixed with the seed, then avalanche), not by permutation: the same seed gives the same order across loads and restarts, new stories slot in anywhere while old stories keep their order relative to each other. Merging stories with the same title still runs on the newest-first order, before shuffling. The `reshuffle` button (⇄, *Reshuffle* / *Xáo lại*) only shows with `order: shuffle` in the feed; it does `seed.set(a new number)` and goes back to the first page. Glance (tray, pill) takes the first story in the same order.
- **Hacker News** (0.4.0, 6.1):
  - The manifest adds `"storage": true` (so two widgets on the same feed share one load, the last note of 12.5) and `state`: `read` (plugin/state/map, `maxAge: "7d"`, `max: 500`, story id → ms), `saved` (plugin/user/map, id → `{id, type, title, url, score, descendants, by, time, at}`), `seed` (widget/state).
  - Opening a title or comments (a click; a middle click opens nothing in a sandboxed frame, so it records nothing), in the list or in the one-line glance, records `read`; read stories have their title in `--dim` in every HN widget. A change of only `state.read` only changes classes, without redrawing.
  - A bookmark button at the end of the meta line: shown on hover/Tab, always shown (solid, accent colour) when saved. The narrow *Compact* variant has no meta line, so only the story's menu (`save`/`unsave` added to `itemActions`, before `hn`).
  - A `saved` button ("2 saved" / "Back to stories") in the title bar; the Saved view replaces the list with saved stories (newest saved first) and hides the feed tabs; changing feed or options goes back to the feed. A fixed card does not stretch saved stories to the full height.
  - `order: feed | shuffle` (default `feed`). The 30 loaded stories are shuffled by `rank(seed, id)` before cutting by `limit`, so `shuffle` picks at random among the first 30 rather than only reordering `limit` stories; the numbers are positions in the shuffled list. `reshuffle` as in RSS.
- **Vocab** (0.4.0, 7.2):
  - `learning` (plugin/user/set, key `learning:<language>` like `known`). A word is in `known`, in `learning`, or in neither ("new"): `setWord(id, "known" | "learning" | "new")` removes the word from the other set (with its old ids through `pack.renamed`) and adds it to the new set, both with `ops`.
  - Card: a `learning` action (toggle ◐, *Learning* / *Đang học*) next to `known` ✓, hidden in the grid variant; the `L` key on the card (like `K`); a word being learned has an accent-coloured ◐ after the word (like the ✓ of a known word). Grid: the tile of a word being learned has ◐ in the left corner. The word's menu: *Mark as learning* / *Mark as not learning* added. Card footer: "12 known · 3 learning" (the second part only when there are some).
  - Panel: the filter *All · Learning · New · Known* (replacing *All · To learn · Known*: the old "To learn" included both learning and new); each row has a ◐ button before ✓ (on: `--accent-soft` background), rows are reachable with Tab and Enter opens the detail; the detail page adds a *Mark as learning* / *Learning ◐* button.
  - Word of the day: the old rule is kept, the next word **not yet known** in the level's order, so learning and new words already come before known ones; words being learned are not pushed forward on their own (the word of the day is shared by every widget, and pushing them forward would repeat a few learning words every few days).
  - `order: list | shuffle` and `seed` already exist; `reshuffle` (⇄) is added, shown in the card variant with `order: shuffle`: `seed.set(a new number)`, and the page where the button was pressed brings the card back to the first word of the new order (`at` is state, so the other pages follow).
- **Tests**: `test/sdk/plugins.test.mjs` (11): RSS's shuffle order (default as before, the same seed the same order even when the input is reversed, new stories slotting in do not change the order of old ones, another seed another order); Save/Read later keep the right parts of the story, pressing twice adds nothing, opening a story marks it `done`, Undo gives back an unsaved story and a story removed from Read later in the right place; Saved/Read later draw after the story has left the feed, read stories go to the end, the story's menu; cleaning up `done` over 7 days; the manifest declarations of RSS, HN, Vocab; HN `arrange` (cut by `limit`, shuffle within 30), Save keeps the right fields, unsaving after the story left the feed, `read`; Vocab moving known ↔ learning ↔ new (renamed ids included), Reshuffle. Rust unchanged; `builtin_manifests_are_clean` checks the new `state` blocks.
- **Tried** in the browser with a fake host (the scratchpad's `lab/w9-tauri.js`, adding in-page sources `fetch`/`source.claim`/`source.put`, `patch` deleting `null` entries, `insert` by `at`, map-style `actions` as in `bridge.rs`): RSS save, read later, buttons and marks on rows, "2 to read" / "2 saved", the Read later view, opening a story moves it to the end with ✓; HN save (solid bookmark), opened stories fade, "2 saved", the Saved view; Vocab ◐ on the card, footer "0 known · 1 learning", Reshuffle changes the word and *Up next*, the panel filtering Learning / Known; RSS grid with `order: shuffle` and ⇄ (the order changes), buttons on grid tiles; RSS Slides: saving from the menu (`data-item-actions` changing in place), "1 saved" opens a list instead of slides. Not tried in the real app (Tauri).
- **Differences from 7.1 / 6.1 / 7.2**:
  - The `count` of `later` is "{n} in Read later" / "{n} tin trong Đọc sau", not "{n} to read": Settings counts every entry of the list, including read stories still kept (the title bar counts unread stories separately).
  - Stories read in Read later are not dropped at once but carry `done` (7.1 sketched `read`), and leave the list by themselves after 7 days.
  - RSS's `page` is still session view (12.3). No Save/Read later buttons on slides and the ticker (menu only).
  - HN's Saved view does not page: a fixed card's `data-fit` list cuts what does not fit; a non-fixed card grows longer.
  - The shuffle order uses a rank by key instead of Vocab's `shuffled(ids, seed)`, so later stories do not scramble the existing ones; Vocab keeps its old way (a level's word list does not change).

---

## 13. Open questions

1. **Should `load` be able to run without a frame?** A headless frame costs one WebView frame per widget with a route. The alternative: plugins declare sources as data (like the data widget) for Rust to run itself. That only suits simple sources; RSS needs `DOMParser`. Provisionally: headless frames, limited to 8.
2. **Source cache shared per plugin or per instance?** Per plugin is chosen (`shared: true` by default) so duplicates and several instances with the same key are lighter. Risk: a plugin whose `load` depends on something outside `key` (for example a `limit` someone forgot to put into `key`) will share data wrongly. Should third-party plugins default to `shared: false`?
3. **Do deletions spread through imported bundles?** Without tombstones, a task deleted on computer A comes back when importing a bundle from computer B. Add a 30-day tombstone `@del/<key>` for `user` `list`/`map`? It takes space, but it is more correct.
4. **Bookmarks and Calendar events: config or `user` state?** Proposed: keep them as config (shareable, already backed up). If users want "my list of links" shared between several instances, a `scope:"plugin"` state is needed. Waiting for a real need.
5. **Backing up `user` data into a synced config folder.** Some people do not want their To-do tasks on OneDrive. On or off by default?
6. **Counts for Settings when the count needs the word pack.** "63 words known" is the size of the stored set and may include old ids. An exact count needs the pack. Add a `summary(state, data)` returned by the plugin, which the host stores in `@meta.summary` on each change? Simple and correct, but Settings would show the number from the last run.
7. **Is typing history "your data" to back up?** It is detailed behavioural data in 15-minute steps. Proposed: no backup with the config, manual export only.
8. **Is the 1 MB limit for `user` + `state` enough?** No, for Notes (all notes sharing 1 MB) and long histories (Claude usage keeping past weeks). Changed: one file per key (5.3.7), a 16 MB quota per plugin, 1 MB per state value.
9. **Should `render` receive `prev` (the previous args)?** It helps change one part without keeping global variables. Cheap to add; waiting until a second plugin needs it.
10. **Which time zone does `tick: "day"` follow?** `host.timeZone` (Settings), as Vocab and To-do compute the day today (`packages/cleon.vocab/main.js:231-234`; `plugins/glyx.todo/main.js:63`). When the user changes time zone mid-day, send `now` at once.
11. **Third-party plugins declaring state without `storage`.** Per-widget `kind: "cache"` is allowed without the permission (like `host.cache`; per-plugin cache needs it, 4.8); should `state` of kind `state` need the permission when it is only UI position? Proposed: still needed, so the permission says truthfully "this widget stores data on the computer".
