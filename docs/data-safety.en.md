# Data safety: scheduled backups, checks, sealing and storage formats

> Status: **Done** (2026-11-29; §10 is a round added the same day; §9 records what is not done and why) · Adds to [widget-data.en.md](widget-data.en.md) §5.3.7 (a plugin's folder), §5.3.8 (batched writes), §8.7 (*Settings › Widget data*), §8.8 (backups and export packages).

The core that writes to disk was already solid: each file is written through `.tmp`, `sync_all`, rename; `kind: "user"` data is written at once; files changed from outside are picked up, not overwritten; save errors are reported. This document covers the gaps left after the review of 2026-11-29: data lost with no copy to go back to, data outside every backup, and no way yet for a state to choose its *shape* on disk.

## 1. The problem

| # | Before | Consequence |
|---|---|---|
| 1 | A data snapshot was written only when `glyx.yml` was saved (`settings/backups.rs`). | Weeks of Notes, To-do and transactions without opening Settings meant no copy at all. |
| 2 | *Delete*, *Delete all*, merging two lines, importing a package, Restore took no snapshot first. | A wrong click meant loss; the prompt said "unless you restore a backup" when there might be no backup at all. |
| 3 | Snapshots were not checked after writing; delta chains depend on each other. | A damaged copy showed up only when it was needed for a restore. |
| 4 | Backups sat next to `glyx.yml`, on the same drive as the data (unless the config folder was elsewhere). | A failed drive lost both. |
| 5 | Authenticator accounts were only in Credential Manager, with no way out. | Reinstalling Windows lost every 2FA code. |
| 6 | Every state was stored one way: single-line JSON, unencrypted. | Sensitive data sat in the clear in OneDrive; large histories took space; no file was readable by eye. |
| 7 | When Windows shut down or signed out, pages had no time to send what they held, and the host had no time to flush. | Up to 2 seconds of typed text and 2 seconds of state were lost. |
| 8 | Settings did not say when the last save or the last backup was, or which files had been set aside. | The user could not tell whether their data was all right. |

## 2. Data snapshots

The snapshot format, the merge rules on restore and the pairing with `glyx-<stamp>.yml` stay as in widget-data.md §8.8. Added:

### 2.1 On a schedule (`backup.rs` `scheduled`, `take`)

The daily scan thread (`backup::start`, one minute after opening, then every 24 hours) now looks **every hour**: if this computer's newest snapshot is over 20 hours old and the `user` data has a changed `rev`, it takes a snapshot, with no config save needed. If nothing changed, nothing is written (as before: it compares `rev`, and when the data folder has not changed it reads nothing). With the *Back up your data with the config* switch off, no snapshot is taken.

### 2.2 Kept by day, week, month (`kept_by_time`, `prune`)

Besides the copies a `glyx-*.yml` still uses and the newest copy of each computer, `prune` keeps for **each computer**: the newest copy of the last 7 days that have a snapshot, of 4 weeks (Monday to Sunday, UTC) and of 6 months. Days without a snapshot do not count: a computer that rests for a year still has its last working week when it comes back. The base (`base`) of a kept copy is kept.

### 2.3 Before deleting or merging (`safety`)

Before each of the actions below, the host takes a snapshot of the data as it is, and **keeps that copy for 30 days** however many other copies follow it on the same day (`hold` in `state\backups.json`: `{ copy name: expiry, ms }`):

- *Settings › Data*: deleting a line (`entry:`), resetting a widget (`reset:`), deleting all of a plugin's data (`all:`), merging two lines (`storage_merge_key`), deleting rows of a table (`table_write` with `remove`).
- Importing a package (`import`), restoring a config backup with its data, restoring a data snapshot.

If the data has not changed since the newest copy, the newest copy is the one kept, and nothing more is written. If the snapshot fails, it is logged and the action still runs: a safety copy never blocks the user.

The hold is in the data folder's index, so a prune with no data folder at hand (a config backup written by a restore, by a dashboard from sync, by an upgrade of glyx.yml: `prune_backups(dir, None)`) deletes no snapshot; the next one that knows the folder does. An index that is there but damaged or cannot be read now takes no snapshot (the save still goes, and it is logged), rather than one under a new computer id with the holds and gaps forgotten; nor is anything pruned then. Another computer's holds are in its own index, which this one does not see: a prune here leaves every copy of another computer younger than the 30 days a hold lasts, and prunes its older ones by the rules of §2.2. A config backup takes a stamp that neither a config backup nor a data snapshot of that second has (`free_stamp`), so the snapshot that goes with it is never written over a copy taken in the same second.

### 2.4 Restoring data alone (`data_backups`, `data_restore_preview`, `data_restore`)

*Settings › Backup › Restore › Data* lists every snapshot (newest first; another computer's are marked; a copy being held shows until what date; a damaged copy shows *damaged*). **Restore** merges that copy into the current data, leaving `glyx.yml` as it is: it takes nothing out (§9.4 of widget-data.md), and asks first with the number of items it will add; for a single value that differs, the current one is kept, or the *Restore, and take its values* button takes the snapshot's. A widget's data goes back only to a widget with the same id currently on the dashboard. Before merging, the current data is snapshotted (§2.3), so a restore can itself be undone. **Back up now** takes a snapshot at once.

### 2.5 Checksum (`sum`) and reading back

Each snapshot carries `sum`: the SHA-256 of `data` as written. After writing, the file is read back and compared byte by byte; if it differs, it is deleted and an error is reported, and the index does **not** record the snapshot as taken. `load` rejects a copy whose `sum` does not match ("damaged"), even when it is the `base` of the copy being restored. Copies from before `sum` existed are read as before.

### 2.6 Second copy (`mirror.rs`)

*Data backups › Second copy › Choose a folder…* (`backupMirror` in this computer's `state\prefs.json`): every time a backup is written or cleaned up, the folder `<chosen place>\Glyx backup\` is brought to exactly what `backup\` has (config backups, data snapshots), together with the current `glyx.yml`. Only files with names Glyx itself gives (`glyx-<stamp>.<ext>`, `<stamp>.<computer>.json`) are written there, and only the ones this computer put there are deleted (their list is `files` in `state\mirror.json`): a folder that already holds another Glyx's second copy (this computer before Windows was installed again, or another computer) keeps every backup in it, and a `glyx.yml` found there is kept beside as `glyx.yml.found-<stamp>` rather than written over. A `backup\` that cannot be listed is an error, not an empty folder. The user's files in the same folder are not touched. It runs on its own thread, so saving Settings does not wait for the other drive. A folder that cannot be written is refused right when it is chosen; a later failed copy shows in Settings.

## 3. Data health (`health.rs`, `src/data-overview.js`)

The top of *Settings › Widget data*, *Where your things are*: a map of boxes joined by arrows. glyx.yml → Config backups; Widget data → Data backups → Second copy; Sync → At the sync place. Each box has a dot: fine, needs a look, not working, or off (dashed). Under Data backups, a dot for each of the last 14 days, filled on a day this computer made one. Clicking a box opens under the map what goes with it: the folder (*Open*, *Change…*, *Use default*), the list (*Show the list* opens *Settings › Backup* at its tab), the second copy's folder, or the *Sync* page.

Over the map, what is wrong, a row each, with what mends it; when nothing is, one row: *All is well*.

- **Saving**: why the last save did not go through, or why the data folder is read-only.
- **Data files**: the store files set aside in `data\`: `.damaged` (unreadable), `.unmerged` (the other computer's copy could not be merged), with a button to open the folder. A damaged file that cannot be set aside now (a scanner or a sync client holds it) is not read as empty: it cannot be read, and nothing is written over it until it can be set aside. So too `device-config.json`.
- **Data backups**: turned off, or how many cannot be restored.
- **Sync**: the server or folder cannot be reached, a change waits, values differed. **Second copy**: the last copy failed.

*Settings › Backup*, a page of its own since 2026-12-22 (`src/data-backups.js`), says how the backups stand and where they are kept, and its *Restore* group holds the lists, a tab each: *Data*, *Config*, *Off this computer* (when sync has put any there). Each tab is a table, the newest first, a page at a time (`src/pager.js`): *Rows per page* (5, 10, 20 or 50, one choice for every list, kept on this computer) and ‹ › under it. A shorter last page keeps a full page's height, so what is under it does not move. Widget data, Downloaded packs and Trash are paged the same way.

**Check now** (on the first row over the map) reads every plugin's data (a file that can no longer be read shows up today, not on the day a widget needs it), and brings every key to the state format it declares (§5).

## 4. Sealing (`svc/seal.rs`)

One way of sealing (encrypt-then-MAC with HMAC-SHA256, the same as the vault in `svc/lock/vault.rs`), two keys:

### 4.1 The computer's data key

32 random bytes in Windows Credential Manager (`Glyx/@host/@seal/data`), created at the first sealing. It seals states declared `"sealed": true`:

- **On disk**: each key's file (§5).
- **In snapshots and export packages** (`backup.rs` `seal_sealed`): the entry keeps `name`, `key`, `scope` (so a restore can say what it is), while `value` and `at` become `sealed`. If sealing fails, the snapshot stops with an error, and the export package drops that entry: never written in the clear.

Anyone signed in to Windows with the user's account can read it, just as they can read Credential Manager. It keeps data from other eyes on **other drives** (OneDrive, a backup drive, a computer sent for repair), not from a program running as the user.

### 4.2 Recovery key

*Sealed data › Recovery key › Save…*: the data key is sealed with a password (PBKDF2-HMAC-SHA256, 600,000 rounds, Windows CNG) into a JSON file `{ format: "glyx-sealed", v, what: "recovery-key", kdf, rounds, salt, blob }`. *Use one…* on another computer (or this one after reinstalling Windows) puts that key into Credential Manager; sealed files waiting are tried again within a few seconds. A computer that already has its own key keeps it and goes on sealing with it; the key brought in is kept beside it (`seal.rs` `also`, up to 8) and only opens: what the other computer sealed opens here, and what this one sealed still does. (It used to refuse a different key, and a computer can come by a key of its own before the recovery key is brought, by *Save…* clicked where *Use one…* was meant or a plugin writing another key of its sealed state: the files waiting for the old key then stayed locked for good.) A recovery key saved here afterwards carries this computer's own key only.

A computer without the key that meets a sealed file does **not** treat it as damaged, does not set it aside, does not overwrite it. Reading gives the default value, writing is refused with a message pointing to the recovery key; the plugin's other keys still work. Restoring a snapshot with an entry sealed by another computer's key: that entry is left out and this is said clearly, and the rest comes back.

### 4.3 Authenticator accounts

Still in Credential Manager and under the app's lock as before (docs/authenticator.md). One single way out is added: *Sealed data › Authenticator accounts › Back up…* writes every account, secrets included, into a file sealed with a password (`what: "otp-accounts"`); *Restore…* adds them back (ones already there are left alone, `Book::add`). The password is asked in a shell dialog, and no plugin page sees it or the file. If any account is still locked (the app lock is closed, or its own lock not yet opened), **the whole export is refused** and the account is named: an incomplete backup would look complete.

## 5. Storage format by purpose (`svc/storage/pack.rs`)

A state says in the manifest what its data is for. Three answers, independent of each other:

```json
"state": {
  "note":    { "scope": "plugin", "kind": "user", "key": "note:*", "store": "readable" },
  "history": { "scope": "plugin", "kind": "state", "shape": "map", "store": "compact" },
  "codes":   { "scope": "plugin", "kind": "user", "sealed": true },
  "ledger":  { "scope": "plugin", "kind": "user", "shape": "table", "sealed": true, "store": "compact" }
}
```

| Declaration | The key's file | Use when |
|---|---|---|
| (none) | single-line JSON; small keys share a file `s_NN.json`, large items are split into parts | default, as before |
| `"store": "readable"` | JSON with line breaks, indented | the user wants to open, read, diff, put in git, edit by hand (a hand edit is picked up like a change from another computer, `outside.rs`) |
| `"store": "compact"` | the same JSON compressed with zstd (level 9) | histories or growing tables: down to 1/5 to 1/10, on disk and through sync clients |
| `"sealed": true` | sealed with the data key (§4.1): a `GLYX-SEALED-1` line, then a base64 blob | must not be readable from the drive, the synced folder or a backup |
| `sealed` + `compact` | compressed, then sealed | both |

Rules:

- `sealed` with `readable` is a contradiction, and `plugins.rs` rejects it (the state is dropped, Diagnostics says why). `sealed` is not allowed for `kind: "cache"` (the cache is one file for the whole plugin).
- A state with any of the three gets **one file per key**, whatever its size, not in a shared file and not split into parts: the format belongs to the file. The trade-off: a very large compressed table rewrites the whole file on each change, so a table of several MB that changes constantly should stay at the default.
- Everything above the file is unchanged: in memory the value is plain JSON; writing, merging two computers, quotas, backups and Settings see no difference. Pages read and write as before.
- A file tells its own form by its first bytes (`{`, a zstd frame, `GLYX-SEALED-1`), so a key can be read in whatever form it was last written in, and takes the new form at the next write. `Storage::repack` (run in the daily scan and by *Check now*) brings keys nobody has touched to their declared form: a state just declared `sealed` does not sit in the clear waiting for the next write.
- Compression is not for hiding: a compressed file still holds plain text.

**Compatibility.** The folder of a plugin with such a state writes `format: 3` in `_meta.json` (`PACKED`). An older Glyx (reading up to 2) would treat a compressed or sealed file as damaged and set it aside; when it sees a higher `format` it only reads that folder (`NEWER_FORMAT`). A plugin that declares none of them keeps its folder at `format: 2`. For a manifest with `store` or `sealed`, an older Glyx drops that state (unknown field), so a third-party plugin that uses them must require a Glyx version that has them.

**Applied to built-in plugins.** `compact`: `weeks`, `days` of Claude usage and ChatGPT usage; `history` of Monitor. No built-in plugin uses `readable` or `sealed` yet (§9).

## 6. Windows shutdown, sign-out, sleep (`shutdown.rs`)

A hidden window on its own thread listens for:

- `WM_QUERYENDSESSION`: tells Windows that Glyx is saving (`ShutdownBlockReasonCreate`), asks the pages as on Quit (`settle.rs`, at most 1.5 seconds; the main thread keeps running because this is another thread), saves what the host holds (keystroke counts, alarms, AI usage, batched state), then answers *yes*. Glyx never blocks a shutdown.
- `WM_ENDSESSION`: saves once more, and deletes the secrets of the widgets removed a moment ago (`delete_doomed_secrets`: their list is in memory alone, and they stayed in Credential Manager with no widget to name them); if the session does not end (another program refused), tells the pages they are seen again (`settle::back`).
- `WM_POWERBROADCAST` / `PBT_APMSUSPEND`: saves what the host holds.

Not catchable: a killed process, a power cut. Those are covered by "`user` data is written at once".

## 7. Declarations changed in built-in plugins

The rule: what cannot be rebuilt from the network and the user would regret losing is `user`.

- **Claude usage, ChatGPT usage** `weeks`, `days`: `state` → `user` (the provider gives only the current window; past weeks and days cannot be fetched again). `max` stays, now as a hard ceiling (10 years).
- **GPLX** `exams`: `state` → `user`. The host does not trim `user` data, so the page itself drops the 51st exam onward in the same write (`screen.js`).
- **Network** `devs` (devices seen and those marked as known): formerly an undeclared key written with `host.storage.set`, now declared `user`. The page's code is unchanged: an old write to a declared key follows the declaration.

So all three go into snapshots and export packages, and are written at once instead of up to 2 seconds late.

## 8. Testing

- **Rust** (`cargo test --workspace`, 478 for the app): `backup::tests` (scheduled and before deleting; kept by day, week, month; `sum`; sealed state in snapshots and packages, with and without the key), `svc::seal::tests`, `svc::storage::pack::tests` (each form reads back and has the right size; state written in the right form, readable by another Glyx, a hand-edited readable file picked up; without the key it waits, is not overwritten, no `.damaged`; `repack` both ways), `mirror::tests`, `health::tests`, `svc::otp::tests` (a sealed file moved to another computer gives the same codes; a locked account stops it), `stamp::tests`.
- **Real app** (`node tools/smoke/data-safety.mjs`, 32 checks, debug build on a temporary config folder, off screen): type tasks into To-do; **kill the process three times right after the host answers a `user` write**, and on reopening the list is complete and no file is half-written; Data health; *Back up now* (has `sum`, the second time writes nothing); the second copy; delete all of To-do in Settings and then restore from the copy held from before the delete, with the card showing again without a reload; the new Settings groups all show and the shell throws no errors.
- `npm test` 1040 pass; `tools/smoke/app-smoke.mjs` passes.

Not yet testable: a real Windows shutdown and real sleep (§6), a power cut, the save/open file dialogs of the recovery key and of Authenticator (system dialogs; sealing and opening have tests, picking the file does not), a real sync client with compressed and sealed files.

## 9. Not done

- **Export packages as zip** (one file per plugin, a hash table, no 16 MB ceiling). The current `.glyx.json` package still works; snapshots already have `sum` and the second copy. The `import/` file intake needs changes.
- **Built-in plugins using `readable` and `sealed`.** Candidate: Notes's `note:*` for `readable` (one readable file per note). Not turned on because Notes's folder would become `format: 3`, and an older Glyx running on the same data folder could then only read Notes.
- **A trash for each `user` key a plugin deletes** (the user deletes a note in Notes). Today the way back is the daily snapshot (§2.1).
- ~~**An API to write several keys at once** for plugins~~ Done (2026-11-30): `host.states.write([...])`, all or nothing, one save (widget-data.md §4.4.1, sync.md §7.10). Notes uses it at every save: the note body with compare-and-set together with the table of contents, in one write.
- **Fault-injection tests at each write step** in `files.rs` and `disk.rs` (needs a file system wrapper). For now there is the kill loop in the real app (§8).
- **Encrypting whole snapshots with a password** for states not declared `sealed`.

## 10. Deleted items and the clock of a key, when two computers edit at once

Before this round (widget-data.md §5.3.9, "Limits"): two computers sharing a data folder that edited the same key were merged item by item, and **nothing was taken out**. Computer A deletes a task while computer B adds another: the deleted task comes back, because B's copy still has it and nothing records that A deleted it. Which item is newer followed `@at` (ms by each computer's clock), so a computer with a slow clock lost every merge even when it edited later.

### 10.1 Recording deleted items (`write.rs` `gone_of`, `put_gone`)

`@meta.gone[<key>] = { item id: time }`. It is a per-key field like `rev` and `v` (`disk.rs` `BY_KEY`), so it sits in the key's group on disk, written and read with the value; `_meta.json` does not keep it.

- A write (`set`, `patch`, `ops`, `cas`) that takes an item out records that item with the write's time. An item that comes back is removed from it.
- **Not** counted as deletes: items trimmed by `maxAge` or `max`; items lost when a value is upgraded to a new data version (`Write::Upgrade`). Deleting the whole key (`delete`) leaves no notes.
- Kept for 180 days (`GONE_MS`), at most the 2000 newest items per key (`GONE_MAX`); cleaned at the key's next write. 180 days is how long a computer can be away and still find out in time. When computers sync through a server (sync.md §7.6), notes older than 30 days are cleaned earlier, as soon as every computer still in use has read up to the write that holds them (`remote.rs` `gone_trim`).
- An older Glyx that does not know this field keeps it as an unknown field of the group and writes it back intact. An old note does no harm: it only wins against an item whose time is not later than its own.

### 10.2 Merging (`merge.rs` `without_gone`)

Only the **two computers on one folder** path reads these notes (`outside.rs` `merge_group` puts the other computer's file's `gone` into `Incoming`). Before merging by the old rules, each side has removed from it the items the other side deleted **at or after** the time this side last edited that item (an item without a time counts as old). Then:

| Situation | Result |
|---|---|
| A deletes `x`, B (still with `x`) adds `a` | `x` gone on both, `a` on both |
| A deletes `x`, **then** B edits `x` | `x` stays, as in B's copy |
| B edits `x`, **then** A deletes `x` | `x` gone |
| Both delete `x` | gone; the note keeps the later time |
| A deletes `x` and then adds it back | no longer deleted; `x` stays |

The two computers' notes are united, each item at the later time; an item present after the merge is removed from them.

**Importing a package and restoring a backup do not read the notes** (`Incoming.gone` is `None`): they bring back what was deleted here, because that is what the user asked for (deleted by mistake, then restored). An item brought back is also removed from the notes, so the other computer does not take it out again. Packages and snapshots carry no notes.

### 10.3 The clock of a key (`write.rs` `clock`)

The time stamped on a change is no longer the bare computer clock: it is the computer's clock, or **one unit after the latest time the key holds** (the times of its items and deleted items) when that time is ahead. Computer B, with a clock an hour slow, edits an item after receiving A's copy: its time goes past A's instead of falling back to B's clock, so in the next merge B does not lose to A's old copy. This is a hybrid logical clock that folds the counter into the ms number itself, so:

- The format is unchanged: `@at/<key>` is still `{ id: number }`, and old data, packages, snapshots and the SDK's `atOf` read as before.
- Two writes in the same ms keep the same time (equal is not "ahead").
- A time more than 7 days ahead of the computer's clock (`AHEAD_MS`) is not followed: that is a wrong clock, not "later", and following it would make the key's `maxAge` stop trimming.

The remaining limit: two computers with skewed clocks that edit the same item **without** having seen each other's copy are still compared by their own clocks; no clock can fix that without a server.

### 10.4 Testing

`svc::storage::outside::tests`, each building two stores on one folder: `an_item_one_computer_deleted_is_not_brought_back_by_the_other` (set, map, list; both directions; both deleting), `the_later_of_a_delete_and_a_change_stands` (delete then edit, edit then delete, delete then add back; the note is on disk), `a_computer_whose_clock_is_behind_does_not_lose_its_later_changes`. `svc::storage::tests`: `a_deleted_item_is_noted_until_it_is_back_or_its_time_is_up`, `what_a_limit_or_a_new_data_version_takes_out_is_not_a_delete`, `the_clock_of_a_key_follows_a_later_one_within_reason`, `an_import_brings_back_what_was_deleted_here`. With the part that brings in the other computer's `gone` turned off, the three two-computer tests fail; with `clock` turned off, the clock-skew test and the `clock` test fail.
