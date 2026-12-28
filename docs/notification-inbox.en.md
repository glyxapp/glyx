# Notification inbox

A sketch, not built. After 1.0.

## 1. The problem

- `host.notify` today only fires a Windows toast (`bridge.rs`, `fn notify`). Once the toast is gone, it is lost; Glyx keeps nothing. To see it again you have to open Action Center, mixed in with every other app's notifications.
- Clicking a toast leads nowhere (widget-architecture 13.2f, marked "not done" in 13.16): Tauri's notification plugin on Windows does not report the click. Monitor reports an outage, and clicking it does not show that service's history.
- There is no way to reduce noise: for a chatty widget the only option is to remove its `notify` permission entirely.

## 2. The idea

Every `notify` call (and alarms with a title, `fire_alarms`) that has passed the rate limiter is also written to a **Glyx notification inbox**. The host keeps the inbox and the shell draws it (a bell button on the title bar). The Windows toast still fires as before, unless the user turns it off for that widget.

It is not a plugin: the inbox holds the notifications of *every* widget, so letting a plugin read it would break the sandbox. No widget can read the inbox, built-in ones included.

It holds only notifications Glyx itself raises. It does not read other apps' notifications (see section 8).

## 3. Data model

```rust
struct InboxEntry {
    id: u64,              // increasing
    at: u64,              // ms
    instance: String,     // widget id in glyx.yml
    plugin: String,
    widget: String,       // the widget's title when raised, so it still reads after the widget is removed
    title: String,        // cut to 80 characters, prefixed with the widget name like a toast
    body: String,         // cut to 240 characters
    panel: Option<(String, Value)>, // route + params, section 4
    tag: Option<String>,  // section 4
    count: u32,           // times merged
    read: bool,
}
```

- Stored in `inbox.json` in the data folder (next to storage), written in batches at most once a second.
- At most 200 entries and 7 days are kept; older entries are dropped on write. A panel's `params` is at most 2 KB; beyond that `panel` is dropped.
- Merging: a new entry with the same `instance` and the same `title` as the latest unread entry, within 10 minutes, increments `count` and updates `at` and `body` instead of adding a new line.
- Removing a widget from `glyx.yml` does not remove its entries (they can still be read, but no longer open a panel). Uninstalling a plugin removes that plugin's entries.
- Entries from Widget lab (an id with `~`) do not go into the inbox.

## 4. SDK

```ts
notify(title: string, body?: string, opts?: {
  /** Clicking the entry in the inbox (and the toast, if possible, section 7) opens the widget's panel at this route. */
  panel?: string;
  params?: unknown;
  /** An entry with the same tag from this widget is replaced (not merged by title): "down:https://…" then "up:https://…". */
  tag?: string;
}): Promise<void>;
```

- `host.supports("notify.panel")` tells whether the host has an inbox. Older hosts ignore the third argument, so a plugin does not need to branch.
- `alarm.set(name, at, { title, body, panel, params })`: the same options.
- Permissions do not change: still only `notify`. The limit of 5 per minute per widget stays and applies before the inbox is written.

Plugins that should use it right away:

| Plugin | `panel` | `tag` |
|---|---|---|
| `glyx.monitor` | `"detail"`, `{ url }` | `state:<url>`, so "up" replaces "down" |
| `glyx.claude-usage`, `glyx.chatgpt-usage` | `"detail"` | `quota:<window>` |
| `glyx.timer` | – | `timer` |
| `glyx.system` (CPU warning) | – | `cpu` |

## 5. Host (Rust)

- A new module `svc::inbox`: `push`, `list`, `mark_read(ids | all)`, `remove(id)`, `clear()`, holding a `Mutex<Vec<InboxEntry>>` in `AppState`.
- `bridge::notify` also takes `panel`, `params`, `tag`, calls `inbox.push` after the rate limiter, and only then decides whether to fire a toast (section 6).
- Emits `glyx:inbox` to the `main` window with `{ unread, entry }` whenever there is a new entry or a read state changes.
- Tauri commands for the shell (only the `main` window, like the other commands): `inbox_list`, `inbox_mark_read`, `inbox_remove`, `inbox_clear`.

## 6. `glyx.yml` configuration

```yaml
notifications:
  toast: true          # off: only write to the inbox, fire no Windows toast
  quietWhenBusy: true  # full-screen app, game, presentation: only write to the inbox
widgets:
  - id: glyx.monitor
    notify: inbox      # toast (default) | inbox | off
```

- `quietWhenBusy` reuses the `SHQueryUserNotificationState` check of `hideFullscreen` (`overlay/mod.rs`: `QUNS_BUSY`, `QUNS_RUNNING_D3D_FULL_SCREEN`, `QUNS_PRESENTATION_MODE`).
- With `notify: off`, `host.notify` still resolves (the plugin does not have to handle an error), but nothing is written. This differs from removing the `notify` permission (then the call gets `PERMISSION_DENIED`).
- Settings: a *Notifications* section has two global switches; each widget's menu (`item-menu.js`) has *Notifications: Toast / Inbox only / Off*. Both write through `config.patch` like other settings.

## 7. Shell (UI)

- **A bell button** on `.titlebar`, next to the pin button. With unread entries it shows a count (at most "9+"). With no entries the button is dimmed, not hidden (so the other buttons do not jump).
- **A popover** (`src/inbox.js`, `inbox.css`), about 340 px wide, at most 60% of the window tall:
  - Grouped by *Today / Yesterday / Older*. Each line: plugin icon, widget name, title, one line of body, relative time, `×N` if merged.
  - Unread: bold text and a light background like `.as-link` (no colored bar on the left).
  - Clicking a line: with a `panel`, `openPanel(widget, route, params)` (`panel.js`); without one, scroll to the widget's card and flash its border once. If the widget is no longer on the dashboard, the line is not clickable and says "Widget removed".
  - Opening the popover marks the visible lines as read. A *Clear all* button; `×` on each line on hover; `Esc` closes, arrow keys pick a line, `Enter` opens.
  - Empty: "Nothing yet. Widgets that notify you (Monitor, usage, Timer) show up here."
- **`tray` mode**: the tray menu has *Notifications (3)*, which opens the dashboard with the popover open. The tray icon tooltip adds "· 3 unread" when there are some.
- **Shortcut** `Ctrl+Alt+N` (global, changeable): opens the dashboard at the popover. Can be dropped if it clashes with a common app's shortcut.

## 8. Security and privacy

- The content lives only in `inbox.json` on the computer; it is sent nowhere. Backups (`backup.rs`) do not need to include it.
- Plugins cannot read the inbox and do not learn other widgets' notifications. No new permission is added.
- Titles still carry the widget name as toasts do, so in the inbox a plugin cannot pose as another widget either.
- Other Windows apps' notifications are not read: a choice about privacy, not a technical limit. An earlier version of this document said `UserNotificationListener` needs package identity; tried on 2026-12-28 from an unpackaged process, `GetAccessStatus()` returned `Allowed`, and only the change event needs a packaged app (reading the list of notifications was not tried). Other apps' notifications hold messages, sign-in codes and names from apps that never chose Glyx. If this is looked at again, it is only as a host feature with its own switch, off by default, not a permission for plugins.
- PRIVACY.md gets one line: Glyx keeps 7 days of the notifications its own widgets raise, on the computer.

## 9. Open questions

1. **Clicking a toast.** Could tauri-plugin-notification be dropped and toasts built directly through WinRT with `launch="glyx://inbox?id=…"` (the `glyx` protocol is already registered, `deep-link`) so clicking a toast opens the right entry? It needs the NSIS app's AUMID (the Start Menu shortcut has `System.AppUserModel.ID`) and testing on both Windows 10 and 11. If not, clicking a toast only opens Glyx, and the user goes on from the bell.
2. **Windows Focus state.** It would be nice to show "Focus on" in the popover, but there is no public API to read Focus/Do not disturb (`SHQueryUserNotificationState` does not report it). Dropped, unless a documented way turns up.
3. Is a widget that shows the last few notifications right on the dashboard needed? If so, build it like a host source (`source.host`) where the host pushes only the entries of *that widget itself*, not the whole inbox.

## 10. Order of work

1. `svc::inbox` + writing from `notify` and `fire_alarms`, with Rust tests: merging, `tag` replacement, the 200-entry / 7-day cut, skipping lab entries, uninstalling a plugin removes its entries.
2. Bell + popover + click to open a panel. SDK `notify(…, opts)`, `supports("notify.panel")`, update `glyx-sdk.d.ts`.
3. `notifications.toast`, `quietWhenBusy`, per-widget `notify:`; Settings and the widget menu.
4. Monitor, usage, Timer, System use `panel` / `tag`.
5. Tray entry, shortcut. Try open question 1.
6. DESIGN.md (sections 4.3, 4.4, 5), widget-architecture 13.2f, PRIVACY.md, CHANGELOG.
