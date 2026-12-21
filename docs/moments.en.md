# Moments: Glyx following the rhythm of the day

Done (first version). Code: `src/moments.js` (the running moment, what to do when a moment starts, the theme layer), `src/main.js` (switching page, theme, toast), `src/moments-settings.js` (`momentsPage`, the Settings › Moments page of `app-settings.js`), `src-tauri/src/config.rs` (`Moment`, checks), `src-tauri/src/import/diff.rs` (the diff on import).

## 1. The problem

A dashboard is used all day, but what needs looking at changes with the hour: in the morning, weather, calendar and news; during work hours, work; in the evening, something calm, no prices, no stream of news. Before, the user had to click to another page and change the skin by hand. Glyx already had two separate pieces: a skin per page (`pages[].theme.skin`, themes.en.md §6) and the `time` preset (light/dark by the hour), but no way to say "at 21:00 open the Night page with the Lo-fi skin".

## 2. The idea

A day is a sequence of **moments**. Each moment starts at a time and lasts until the next moment, so there are no gaps or overlaps for the user to work out. A moment can:

- open a page when it starts;
- set the skin, light/dark and accent color for as long as it lasts;
- run only on weekdays, at weekends, or on chosen days.

The name **Moments** (agreed with the user on 2026-11-09). Not "Scene": that word is already the scene behind the dashboard in a skin (`theme.motion`). Not "Flow" or "Routines": those sound like automating a chain of actions, while a moment is only *the look of a stretch of time*.

## 3. Config

```yaml
moments:
  - name: Morning          # required; shown in Settings and in the notice when the moment starts
    at: "06:00"            # HH:MM, 24-hour, computer time
    days: weekdays         # every (default) | weekdays | weekend | [mon, tue, wed, thu, fri, sat, sun]
    page: Buổi sáng        # a page name; omitted = keep the open page
    theme:                 # every key optional; omitted = the app's
      skin: nature
      preset: light        # dark | light | system | time
      accent: "#4a7c48"
  - name: Work
    at: "09:00"
    days: weekdays
    page: Code
  - name: Night
    at: "21:00"
    page: Night
    theme: { skin: lofi }
```

- Without `moments` (or with an empty list) Glyx behaves as before.
- A malformed `at`, an unknown `days`, a skin or preset that does not exist, or two moments at the same time on a shared day: a config error like any theme error (the old layout is kept, a banner reports it).
- A `page` that points to a page no longer there: a warning only (yellow banner). The moment still changes the theme, not the page. Renaming a page with double-click/F2 makes the moment follow the new name (in the same write).
- `profile: <id>` (since 2026-12-20, [profiles.en.md](profiles.en.md) §5): the moment opens that profile, at its page `page`, or without `page` at the profile's page last open. Moments are each computer's own, not synced ([profiles.en.md](profiles.en.md) §6.2).

## 4. Which moment is running

`activeMoment(moments, now)` (`src/moments.js`):

1. The moments running today (by `days`) with `at` ≤ now: take the one with the latest `at`.
2. Before today's first moment: take the latest moment of the nearest earlier day that has moments (going back at most 7 days). So Night at 21:00 still runs until 06:00 the next morning; a Weekend that starts on Saturday still lasts until Monday's first moment.
3. The result has `key` = `<start day>@<at>#<index>`: two computations giving the same `key` are the same run of that moment.

The shell recomputes every minute (on the same beat as `data-tod`) and each time the config is read again.

## 5. What a moment does

| When | Does |
|---|---|
| Glyx opens | Opens the running moment's page (instead of the first page). Reports nothing. |
| A new moment starts while Glyx is running (`key` changes) | Opens its page (if any), applies the theme, and shows a one-line toast: *Night · Night page, Lo-fi Café*, with a *Go back* button to the previous page when it changed the page (`momentStep`). |
| Throughout the moment | The moment's theme overrides the app's theme. |
| The user clicks another tab | That page stays until the next moment. The moment does not pull back. |
| The light/dark row of the title bar's ⋯ menu when the moment has a `preset` | Changes only until the end of this moment, without writing the file (written to the app, the moment would still override it, and the click would seem to do nothing). Without a `preset` on the moment, the row works as before. |
| Edit layout or Focus open | No automatic page switch (it waits for the next computation after leaving); the theme still applies. |
| Settings previewing the app's theme | The moment's theme is ignored, as the page's skin already is. |

Theme layer order (themes.en.md §4.1): app < moment < page. A page with its own skin is the most specific choice, so it wins. The accent color follows the skin, as for the app: the moment's accent applies only when the skin shown is the moment's skin (or the moment sets no skin and the skin shown is the app's).

A moment's `preset` picks the scheme of the skin shown, including a page's skin (a skin with only one scheme ignores it, as with every preset).

Pills and the window backdrop follow the app's skin as before (the host does not know the time). This is left for later if needed.

## 6. Settings

Settings › **Moments** (the Preferences group, after Appearance):

- First line: the running moment and since when, or "No moments yet".
- One line per moment: time (`<input type=time>`), name, days (Every day / Weekdays / Weekend; a custom list of days from the file shows as "Some days" and is kept as it is), page (*Keep the page* or a page), skin (*App's skin* or a skin), light/dark (*App's* / Dark / Light / Same as Windows / By time of day), a delete button. The list is always sorted by time.
- *+ Add moment*: the next round hour after the last moment, with an empty name to fill in. When there are no moments yet, an extra *Start with morning and night* button: two moments at 06:00 and 21:00, pages left empty.
- `accent` has no field of its own (there are enough columns already); if it is in the file, it is kept.
- Saved with the Settings Save button (`/moments`). No preview: a moment is a stretch of time, and a preview would be confused with Appearance.

## 7. Templates

Templates on glyx.org may carry `moments` (for example a "Ngày của tôi" (My day) template with three pages Morning / Work / Night). A Glyx version that does not know `moments` still reads that template (serde ignores unknown keys), it just changes nothing by the hour. The current templates (Morning overview, Night chill) do not use it yet, so as not to depend on the version.

Import shows the change: *Moments: Morning 06:00 · Work 09:00 · Night 21:00*.

## 8. Not done

- Moments by event instead of time: an app in the foreground (VS Code → the Code page), a Focus timer running, full-screen presenting, an external monitor plugged in.
- Times by the sun (sunrise, sunset at Weather's location), like `data-tod` but by place.
- Moments that change the window mode, hide/show pills, mute notifications.
- Pills and the backdrop following the moment's skin (the host needs to know which moment is running).
