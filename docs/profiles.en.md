# Profiles: what shows, on which computer

*[Tiếng Việt](profiles.md)*

> Status: **phase 1 done** (2026-12-20), **phases 2 and 3 done** (2026-12-21: data by §6.4; one widget on several pages, §6.3; the dashboard always synced, §6.5; spaces in place of switches, §6.6; §7). Code: `src-tauri/src/svc/sync/board.rs` (`claim`, `first_rest`), `engine/board.rs` (`claim_board`), `src/widget-again.js` (a widget of another page shown again, Add widget's list of them), `src/config.js` (`ownerOf`, `removeWidget`, `removePage`), `src/profiles.js` (a page's profile, the list of profiles, a name with its computer), `src/profile-menu.js` (the profile button in the title bar and its menu), `src/tabs.js` (the tabs are only the pages of the profile shown), `src/moments.js` (a moment opens a profile), `src-tauri/src/config.rs` (`Profile`, `Page.profile`, `Moment.profile`, checks), `src-tauri/src/svc/sync/board.rs` (moments stay on each computer). Builds on [sync.en.md](sync.en.md) §6 and [moments.en.md](moments.en.md).

## 1. The problem

A person has a computer at home and one at the office. They are one person, but each place needs to show something else: at the office Jira, GitHub, Sentry; at home Media, TV, Home Assistant. Before, *Settings › Sync* answered "what is on which computer" in seven overlapping ways: the Dashboard switch (all of the dashboard or none), *Only on this computer* of each page, of each option, a switch per plugin, per collection, a plugin's space, a collection's space. The user had to understand all seven to know what the other computer would show.

This document splits that question into three things with different sync rules: **widgets**, **profiles**, **data** (§3), and splits Moments from profiles (§5).

## 2. A computer at home, one at the office: what the user wants

| Group | Examples | Why |
|---|---|---|
| **The same** on both | notes, to-dos, habits, spending, portfolio, saved and read-later news, what has been read; the widgets added and their options; the plugins installed | the person's, not the place's: news read at the office is no longer new at home |
| **Different** | what shows (pages, widgets), when what shows; the window, tray, pills, System's drive, the wallpaper, the devices on the LAN | the place's: screen, network and hours differ from place to place |
| **Both seen, kept apart by computer** | Claude and ChatGPT tokens per day, key presses, Focus minutes, typing practice results | two computers adding to one number lose counts; each computer has its own keyboard |
| **Never leave** (by default) | tokens and API keys, Authenticator, cache | the office's Jira key should not be on the home computer; one-time codes on one computer are safer |

The "different" row is **profiles** (§4) and **Moments** (§5). The other three rows are **data** (§6.4).

## 3. Three things to sync

- **Widgets**: each with an id, its options and its data; a page can show a widget of another page again (§6.3).
- **Profiles**: a set of pages, each placing widgets. Each profile records the computer that made it; on another computer it shows with that computer's name (§4.3), so two computers do not write over each other's profiles.
- **Data**: what widgets keep (notes, numbers). The three classes of [sync.en.md](sync.en.md) §6.1: shared, per computer, this computer only (§6.4).

## 4. Profiles

### 4.1 Config

```yaml
profiles:
  - id: p-k3f9x          # required, letters, digits, - and _; kept when it is renamed
    name: Office
    device: OFFICE-PC    # the computer that made it (Windows name); none: every computer's
  - id: p-7hq2m
    name: Home
    device: HOME-PC
pages:
  - name: Work
    profile: p-k3f9x     # none: the first profile
    widgets: [...]
  - name: Media
    profile: p-7hq2m
    widgets: [...]
```

- Without `profiles`, Glyx works as before: every page is one profile, named *Main*.
- A profile is a **group of pages**: widgets stay in pages as before, so everything that reads `pages` (Edit layout, Add widget, import, sync by page) is unchanged. A widget in two profiles: the second page shows it again with `use` (§6.3).
- Two equal `id`s, an `id` with something other than letters, digits, `-`, `_`, or an empty `name`: a config error like any other (the old layout kept, a banner).
- A page whose `profile` is not in `profiles`: a warning only (yellow banner), the page shows in the first profile. It happens when two computers make a profile at the same time and one list wins (§6.1).

### 4.2 The profile shown, and the button in the title bar

- **The profile shown is the profile of the page open.** There is no other state to remember: everything that uses "the page open" (Edit layout, Add widget, Moments) stays right.
- The title bar has a profile button before the tabs: the profile's name and `▾`. The tabs are only that profile's pages; `+` adds a page to it.
- The button's menu: one row per profile (choosing one opens its page last open in this session, else its first page), then *New profile…* (makes a profile with an empty page and opens it), *Rename profile…*, *Delete profile…* (only while another profile remains: its pages move to the first remaining profile, no widget is lost).
- The first time a new profile is made, Glyx also writes the *Main* profile for the pages already there, so another computer that gets them does not mix the pages of two computers (§6.1).
- A tab's right-click menu has *Move to profile* with each other profile.

### 4.3 Another computer's profile

- `device` is the Windows name of the computer that made the profile (`COMPUTERNAME`), there before sync is turned on, and the same after the computer leaves the group and joins again.
- On another computer, the button and the menu show `OFFICE-PC · Office`; this computer's own profiles show their plain name. Renaming the computer in *Settings › Sync* does not change this.
- At home, to see the office profile: choose it in the title bar. It can still be edited; two computers changing one page use the kept-replaced-copy that is already there ([sync.en.md](sync.en.md) §16.2).

## 5. Moments: when to use which profile, and how it looks

- A moment now opens **a profile** (`profile:`), a page of it (`page:`; none: that profile's page last open, then its first page), and sets the skin, light/dark and accent as before ([moments.en.md](moments.en.md) §3).
- `page` without `profile`: as before, opens the page by name in whatever profile.
- A moment whose `profile` is not in `profiles`: a warning, the moment still changes the theme.
- *Settings › Moments*: each moment has a *Profile* field (with two profiles or more); the *Page* field lists only the pages of the profile chosen.
- **Moments are each computer's own, not synced** (§6.2): the hours depend on where the computer is, and an office computer left running overnight should not switch to the *Home* profile by itself.

## 6. Sync

### 6.1 Profiles

- `profiles` goes with the dashboard's shared settings (the `rest` part, [sync.en.md](sync.en.md) §6.4); each page goes in its own part, carrying its `profile`. Nothing changes in the engine.
- Two computers making a profile in the same round: one list wins, the losing list is kept in *Settings › Sync* for *Put mine back* as any part of the dashboard. Meanwhile a page with an unknown profile shows in the first profile with a warning (§4.1); no page is lost.
- The dashboard always syncs (2026-12-21): there is no Dashboard switch any more (§6.5).

### 6.2 Moments

- `moments` no longer goes in the `rest` part: this computer neither sends its moments nor takes another computer's.
- A computer still on an older version still sends its moments; a new one passes over them. The other way round, an old computer that gets a `rest` part without moments deletes its own (the old version replaces the whole shared part). `glyx.yml` is backed up before each replacement (*Data & backups › Config backups*), but Glyx should be updated on every computer at once.

### 6.3 One widget on several pages (phase 2)

A page shows a widget of another page again with `use: <its id>` and a place of its own (`x`, `y`, `cols`, `rows`, `fixed`, `hidden`; no `plugin`, `id` or options). The same id is the same card, options and data: the Notes of *Office* on *Home* too. *Add widget › On other pages* writes it ([settings.en.md](settings.en.md) §7.4).

- **Not a widget list of its own:** everything that writes a widget (the drawer, Edit layout, a drag, an import) writes `/pages/i/widgets/j`, and keeps doing so; what syncs by page is unchanged. Its data goes as the widget's own page says: shown again on a page with `sync: false`, it does not become this computer's own.
- **The widget removed** (from its drawer, Edit layout, or with its page) moves to the first place it is shown again, with its options and id: what it stored, its secrets and its pills stay. *Remove* on a card placed again takes it off that page only.
- **Twice on one page**, or a widget not there: a card that says so, and a warning.
- Still open: both computers' default Clock and Weather after a first join stay two widgets; a widget computer A removes while computer B changes it goes as its page's part goes now (§6.1).
- Options per computer (Weather's city) have the `device-config.json` overlay ([sync.en.md](sync.en.md) §6.4); a plugin missing on a computer is offered there.

### 6.4 Data

The engine already has the three classes `shared`, `device`, `local`. "A computer's label" comes in two kinds, for two kinds of data:

- **(a) the `device` class**: each computer has its own copy, the others can read it. For **counters per day**: two computers adding to one number, the later write overwrites the earlier.
- **(b) a shared list, each item noting the computer that made it**: for **logs of events** (typing tests, Focus sessions): merging loses nothing, and it can still be filtered by computer.

| Data | Before | Now (phase 3, 2026-12-21) |
|---|---|---|
| Notes, To-do, Habits, Spending, Portfolio, RSS and HN saved, read later | shared | kept |
| Claude and ChatGPT tokens per day and week | device | kept |
| Key presses (`state\keys.json`) | not synced | (a): Typing keeps each day's keys and words in `days` (`device`); its card's *Other computers* row |
| Typing practice: `results` | shared | (b): each test notes its computer (`by`) |
| Typing practice: `bests` | shared | the best overall, noting its computer; each computer's best in `mine` (`device`) |
| Typing practice: `days` (the streak) | shared | kept: the streak is the person's |
| Timer: `stats` (Focus rounds) | shared, per widget | (a) within the widget: a map by computer id, "+2 on OFFICE" |
| RSS `hidden`, `opened`; HN `read`; Releases `seen` | local | shared |
| Monitor `history`, `alerted`; Status `told` | local | kept: each computer's own matter |
| Network `devs`, LAN drop `chat` | local | kept: tied to the network |
| Tokens and API keys, Authenticator | local | kept; syncing each one turned on by choice, encrypted |

### 6.5 Sharing for the first time

Before a computer first meets the others' dashboard (it has agreed on no part of it yet: it joins a group, or it comes from a Glyx whose Dashboard switch was off), it claims its own (`claim_board`; until then no part goes or comes):

- With no `profiles`, its pages become one profile, named as the computer is in the group, with `device` its Windows name; a page in no profile, or in one not there, goes in the first; each page without an `id` gets one (`pg-…`). Written as a change from sync is, glyx.yml backed up first; a file with comments waits for the user's word, as a change that comes would.
- So two pages of one name (both computers have *Home*) are two pages, and no part of one computer's dashboard takes the place of the other's.
- A widget id on pages of both (both have their To-do as `todo-1`) is one widget: it stays on one page, the same on every computer (a shared page before a computer's own, then by page key), and the others show it again with `use` (§6.3, board.rs `one_widget_per_id`). One of another plugin under that id gets an id of its own (`<id>-2`); what it stored under the old one stays there.
- The shared settings (`rest`) met the first time keep this computer's profiles after the others' (`first_rest`); after that a part that comes replaces this computer's as any does.

### 6.6 Where a widget's data goes: spaces, not switches

Each plugin, and each of its collections, is in one space ([sync.en.md](sync.en.md) §6.2, §6.3): *Every computer*, a space of some computers, or *Only this computer* (a space of this one alone, made when first picked). The switch per plugin and per collection, each computer's own, is gone from *Settings › Sync*: it was no boundary, and a computer joining later knew nothing of it. One left off still holds there, its row offering *Sync it here again*; picking a space for it moves the data first, then turns it on (`sync-spaces.js`).

With profiles: the *Office* profile says which widgets show, a space *Office* where their data goes.

## 7. Phases

1. **Done (2026-12-20).** Profiles as groups of pages (§4.1), the button in the title bar (§4.2), names with their computer (§4.3), a moment opening a profile (§5), moments staying on each computer (§6.2).
2. **Done (2026-12-21): one widget on several pages** (§6.3), with the same data in two profiles; the dashboard always synced, the Dashboard switch gone, two dashboards met the first time sitting side by side (§6.5); spaces in place of the per-plugin switches (§6.6).
3. **Done (2026-12-21).** Data by the table of §6.4: what has been read becomes shared, key presses and Focus rounds per computer, typing tests noting their computer, each computer's best.

## 8. To settle

- **Settled (2026-12-21):** each page keeps its own skin, over the skin a moment sets.
- Editing another computer's profile: allowed (as in phase 1), or only *Copy as this computer's*.
