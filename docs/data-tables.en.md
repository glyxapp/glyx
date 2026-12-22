# Data tables (table): state with a schema

> Status: **Done** (2026-11-28; §12 records what was done and where it differs from the design, §11 what is left for later) · Adds to [widget-data.en.md](widget-data.en.md) §4.4 (State), §4.7 (Declaring in the manifest), §8.7 (*Settings › Data & backups*), §9.4 (Merge rules on import) and [settings.en.md](settings.en.md) §4–5 (the option schema).

A plugin that keeps user data shaped as rows and columns (investment transactions, expenses, a self-made vocabulary book, a journal) has only two places today: the widget's **options** (with a schema and an editor in Settings, but kept in `glyx.yml` and with only `$append`/`$removeAt`), or **state** (safe writes, backups, merging when several computers share it, but free-form JSON: the host checks nothing, Settings cannot view or edit it, and every query has to read the whole value). This document adds a third kind: the **table**, a state where each item is a row with typed, declared fields, the host checks every write, answers queries, and Settings opens it like a spreadsheet.

## 1. The problem

Writing Portfolio (the investment mini app) showed:

- **User data has to live in the config.** Transactions sit in the `holdings` option because that is the only place with types and an editor. Editing one transaction means overwriting the whole list (`config.patch` has no operation to edit one item), and personal data gets mixed into the configuration file that the user edits by hand and syncs.
- **State has no schema.** A buggy page that writes `qty: "100"` instead of `100`, or forgets `symbol`, corrupts the data and nobody reports it. Each plugin checks for itself, in its own way.
- **No queries.** Getting this month's transactions, or one symbol's, means reading the whole map and filtering in JS. Settings does not know what is inside, it only counts items.
- **No viewing, editing or exporting.** The user cannot see their data outside the plugin's screen; there is no CSV for a spreadsheet.

## 2. Goals and non-goals

**Goals**

1. Declare a row's fields in the manifest: type, required, limits, label, in exactly the option schema syntax (settings.md §4), plus a `date` type.
2. The host checks **every** write to a table; a bad write is rejected entirely (`BAD_ARGS`, naming the row and field), never written in part.
3. A row-based write API (`insert`, `update`, `put`, `remove`) and query-based reads (`where`, `orderBy`, `limit`, `offset`), in the host and in the SDK (same semantics).
4. *Settings › Data & backups* opens a table to view, edit, add and delete rows, and export and import CSV, following the schema.
5. Keep everything state already has: revisions, events to every frame, `kind: "user"` backups, export packages, merging when two computers share a folder, `version`/`migrate`, the declaration kept in `@meta.decl` after the plugin is removed.
6. A table may be larger than a state's 1 MB ceiling.

**Non-goals (this time)**

- Relations between tables, joins, unique constraints other than `id`, multi-table transactions.
- SQL or a database engine; real indexes (the host scans sequentially, fast enough up to a few tens of thousands of rows). §11.
- Per-widget tables (`scope: "widget"`), `kind: "cache"` tables: a table is the plugin's shared data.
- One plugin's tables readable by another plugin.

## 3. The model

A table **is a state** (widget-data.md §3): declared in `manifest.state` with `"shape": "table"` and `fields`. On disk it is an ordinary `map` state: `{ "<id>": { ...row } }` in `data/<plugin>.json`, with each item's time in `@at/<key>`. So:

| What state already has | For a table |
|---|---|
| Written under the plugin's key, `rev`, `epoch`, `v` | as before |
| The `glyx:state` event to every frame | as before; a value larger than 64 KB is not attached, the page reads it again |
| Backup with `glyx.yml`, export package, Reset, Delete | as a `kind: "user"`/`"state"` state |
| Merging on import and when two computers write (§9.4) | per item of the map: the newer row (by `@at`) wins; a row deleted on one side follows the map rule |
| `version` and `migrate` | as before; a migrated value is checked again row by row when saved |
| Declaration kept in `@meta.decl` | as before; Settings can read the schema after the plugin is removed |

What a table adds: a row schema, the `db.*` calls, its own ceiling, an editor in Settings, CSV.

## 4. Declaring

```json
"permissions": { "storage": true },
"state": {
  "txns": {
    "scope": "plugin",
    "kind": "user",
    "shape": "table",
    "label": { "en": "Transactions", "vi": "Giao dịch" },
    "count": { "en": "{n} transactions", "vi": "{n} giao dịch" },
    "fields": {
      "date":   { "type": "date", "label": { "en": "Date", "vi": "Ngày" } },
      "side":   { "type": "enum", "values": ["buy", "sell"], "default": "buy", "label": { "en": "Type", "vi": "Loại" } },
      "symbol": { "type": "string", "required": true, "maxLength": 40, "label": { "en": "Symbol", "vi": "Mã" } },
      "qty":    { "type": "number", "required": true, "min": 0, "label": { "en": "Quantity", "vi": "Số lượng" } },
      "note":   { "type": "string", "maxLength": 500, "label": { "en": "Note", "vi": "Ghi chú" } }
    }
  }
}
```

**Table**: `scope` must be `"plugin"`; `kind` is `"user"` or `"state"`; `key` (a key pattern) is allowed as for other states, so a plugin can have one table per book (`"key": "book:*"`). `max` (maximum rows, the newest are kept) is allowed; `maxAge` follows the old rule (not allowed for `kind: "user"`). `keepMax` is allowed (by field). `fields` is required, 1–64 fields.

**Field**: name `a–z`, then letters, digits, `_`, at most 32 characters; may not be `id`. Allowed types:

| Type | Value | Extra checks |
|---|---|---|
| `string` | string | `maxLength` (default 4000) |
| `number` | number | `min`, `max` |
| `boolean` | true/false | |
| `enum` | one of `values` | |
| `enum[]`, `string[]` | array | as for options |
| `date` | `"YYYY-MM-DD"`, a real date | `min`, `max` (date strings) |
| `url`, `color`, `duration` | as for options | |

`secret` and `list` are not allowed (no tables inside tables; secrets belong in Settings). Each field can have `required`, `default`, `label`, `labels` (labels of enum values), `description`, `placeholder`, as for options. The `date` type can also be used for options.

`plugins.rs` checks the declaration as for other states: if it is wrong the state is dropped (calls to it fail with `UNDECLARED`), Diagnostics says why, and the plugin still runs.

## 5. Rows

- A row is an object: `id` (a string of 1–64 characters `A–Z a–z 0–9 _ - . :`) and the declared fields. An undeclared field is rejected (not silently dropped: no data is lost).
- A missing or `null` field has no value. A `required` field must have a non-empty value. A field's `default` is filled in when **adding** a row without that field (not when editing).
- `id` is not part of the row's value on disk: it is the map's key. The API returns rows with `id`.
- A row is at most 32 KB (JSON); a table is at most 8 MB (instead of the 1 MB of other states), within the plugin's 16 MB quota. Beyond that, `TOO_LARGE`.
- The default order is insertion order (the map keeps order); `put` on an existing row keeps its place.

## 6. Writing: the host checks each row

New calls (bridge.rs, `bridge/db.rs`), needing the `storage` permission; the name must be a table (otherwise `BAD_ARGS`: "state X is not a table"):

| Call | Parameters | What it does |
|---|---|---|
| `db.put` | `{ name, key?, rows: [...], mode: "insert" \| "update" \| "upsert" \| "replace", v }` | `insert`: new rows (an existing id is `CONFLICT`); `update`: a shallow Merge Patch onto an existing row (`null` removes a field; a missing id is `CONFLICT`); `upsert`: update if present, insert if not; `replace`: replace the whole row. At most 1000 rows at a time. |
| `db.remove` | `{ name, key?, ids: [...], v }` | Removes the rows; a missing id is skipped. |
| `db.get` | `{ name, key?, id }` | One row (with `id`) or `null`. |
| `db.query` | `{ name, key?, where?, orderBy?, limit?, offset? }` | `{ rows, total, rev, epoch }` (§7). |

Each `db.put` reads the existing rows, builds the resulting rows, and **checks the whole batch**; if one row is wrong, no row is written, and the error says `rows[i].<field>: <why>`. A valid batch is written with **one** `state.patch` of the map (`{ id: full row, with null for removed fields }`), so the revision goes up once, the event fires once, and the per-item time rule (§4.4.1 of widget-data.md) is as before: an unchanged row keeps its `@at`.

Old state calls on a table:

- `state.set`, `state.cas` (`upgrade` included) check **every** row of the new value (a map `{ id: row }`), by the same rules. So `migrate` and the initial value (`default`) still run, and are checked.
- `state.patch`, `state.ops` are rejected (`BAD_ARGS`: "a table is written with db.put and db.remove"): they write part of a value, and the host cannot build the rows to check.
- `state.delete` (deleting the whole table) as before.
- Importing a package and merging two computers (§9.4) do not go through here: they merge data already checked on the other computer. A row that does not fit the schema (an old package, a hand edit) can still be read; the next edit of that row has to make it right.

Checking and writing are not under the same lock: two pages that `update` the same row at the same time can interleave, and the final row is the later patch applied onto the earlier row. Each of its fields has still been checked (the later patch is checked against the row it read). A plugin that needs a strict read–modify–write uses the state's `update(fn)` (CAS), which is also checked.

## 7. Queries

```js
{
  where: { symbol: "FPT", date: { gte: "2026-01-01", lt: "2026-02-01" }, side: { in: ["buy", "bonus"] } },
  orderBy: ["-date", "symbol"],   // "-" is descending; a single string works too
  limit: 50, offset: 0,
}
```

- `where`: every condition must hold (AND). A plain value means equal. Operators: `eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `in` (array), `prefix` (string), `contains` (substring, case-insensitive; for arrays: has the element). `null` matches a field with no value. `id` can be used as a field.
- Comparison: numbers as numbers, strings (`date` included) in string order, `boolean` false < true; two different types do not satisfy `gt`/`lt`.
- `orderBy`: a field name, with a leading `-` for descending; missing values sort last in both directions; ties follow insertion order.
- `limit` 1–10000 (no limit by default in the SDK, 1000 in the host), `offset` ≥ 0. `total` is the number of matching rows before `limit`.
- An undeclared field in `where`/`orderBy` is `BAD_ARGS`.

The host (`db.query`) and the SDK (`table.query`, running on the value already in the page) use the same semantics; the SDK's and Rust's tests share one set of cases (`test/sdk/fixtures/table-queries.json`).

### 7.1 Totals by group

```js
txns.query({ where: { side: "buy" }, group: { by: "symbol", sum: ["qty", "cost"], min: "date", max: "date", avg: "cost" } })
// { groups: [{ key: { symbol: "FPT" }, count: 3, sum: { qty: 300, cost: … }, min: { date: … }, max: { date: … }, avg: { cost: … } }, …], total }
```

- `by`: one or more fields (empty: one group for all matching rows). Each group has `key` (the values of the `by` fields, `null` when absent), `count`, and the totals asked for: `sum` and `avg` only for number fields (rows without the value are skipped), `min` and `max` for any comparable field.
- Groups are sorted by `key` ascending (missing values last); `limit`, `offset` apply to groups; `total` is the number of groups. Integer totals come back as integers (`150`, not `150.0`), as JavaScript writes them.

### 7.2 Indexes

A field declared `"index": true` gets an index kept by the host: the values in order, each with the ids of the rows that have it. `db.query` uses it for the first condition it can answer (equality, `in`, a `gt`/`gte`/`lt`/`lte` range within one kind of value), then checks the other conditions on those rows; the result is exactly the same as scanning every row (a test runs every case through the index of every field and compares). The index is rebuilt when the table has a new revision, and kept for at most 32 tables (`AppState.tables`). Arrays, objects and `null` do not go into the index: conditions on them scan every row. SDK queries run on the value already in the page and need no index.

## 8. SDK

A table opens like any state, and its handle has the table part added:

```js
const txns = await host.db("txns");            // = host.state("txns") with the table part added
txns.rows;                                     // [{ id, ...row }] in insertion order, synchronous
txns.get("t1");                                // the row or null
txns.query({ where: { symbol: "FPT" }, orderBy: "-date" });  // { rows, total }
await txns.insert({ symbol: "FPT", qty: 100 }); // returns the id (the SDK creates one if missing)
await txns.insert([{ ... }, { ... }]);          // returns an array of ids
await txns.update("t1", { qty: 150, note: null });
await txns.put({ id: "t1", symbol: "FPT", qty: 150 });   // replaces the whole row (or adds it)
await txns.remove(["t1", "t2"]);
txns.fields;                                   // the schema, as the manifest declares it
txns.onChange((value, info) => ...);           // as for state
```

- In `host.widget`, declare `state: { txns: { default: {} } }` as for other states; `state.txns` in `render` is the handle with the table part, and on the next write `changed` has `"state.txns"`.
- Writes are optimistic as for state (§4.4.1 of widget-data.md): the page sees the change at once, and when the host answers, `base` is replaced; if the host rejects it, the change is dropped and the promise rejects, and the card's error strip says so as for every rejected write.
- The SDK **checks first** against `fields` (the same rules as the host) so the page can report an error at the input field at once without waiting for the host; the host still checks again.
- `supports("db")`.

## 9. Settings › Data & backups

Each table in *Your data* gets an **Open…** button (next to *Export…*, *Delete…*). It opens a large dialog:

- A table of rows: one column per field (the field's label), the `id` column hidden; sorted by a column when its header is clicked; a search box filters across all text fields.
- Editing in place: clicking a row opens that row's form (built from `fields` with `form.js`, as for options); *Add row*; deleting the selected rows (asks first); with two or more rows selected, *Change N…* opens an empty form, and the fields filled in are set on every selected row, while fields left empty stay as each row has them. Each save is one host `table_write`, checked like `db.put`; if wrong, the form says which field.
- **Export CSV…**: a save-file dialog; the `id` column, then the fields in declaration order; commas and double quotes per RFC 4180, UTF-8 with BOM (Excel reads Vietnamese correctly); `string[]`/`enum[]` joined with `;`. A text a spreadsheet would run as a formula (it starts with `=`, `+`, `-` or `@`) is written with a `'` before it, which Import takes off again; a number is written as it is.
- **Import CSV…**: pick a file; column headers match field names (or their labels, case-insensitive); numbers with a decimal point or in Vietnamese style (`1.234,5`; a lone `95.000` is ninety-five thousand; in a file with `;` between cells, which Excel writes where the comma is the decimal mark, a lone comma is that mark however many digits follow: `1,125` is 1.125), except in a file of the form Export writes (cells between commas, `id` first), where a number is read as Export writes it (`1.125` stays 1.125, `1e-7` is a number) so that an exported table imports as it was; a row with an existing `id` is an edit of only the columns the file has (a field it has no column for stays as it is; an empty cell empties the field, refused for a required one), a row without `id` is an addition (an empty cell there is no value, and the field's default applies). Before writing, the dialog says "N rows to add, M to change", and lists the bad rows (line, field, why); if any row is bad, nothing is written.
- A removed plugin: the table still opens and can be viewed and exported to CSV (schema from `@meta.decl`), not edited.

Host commands: `table_read { plugin, key }` → `{ fields, rows, label, rev, editable }`; `table_write { plugin, key, put, remove, merge? }` (writes each row of `put` whole, like `db.put` with mode `replace`, as a form saves it; with `merge` like mode `upsert`, as an import does, null emptying a field; then `db.remove`, and sends an event with `by: "host"` to every frame of the plugin); `table_csv_save { name, csv }`; `table_csv_pick` → the file's content (at most 8 MB).

## 10. Moving from options to a table (Portfolio)

Portfolio 0.4 moves transactions from the `holdings` option to the `txns` table:

- `holdings` stays in the manifest with `deprecated: true` (Settings does not show it, the value in `glyx.yml` stays as it is) and `default: []` (no more sample list).
- The first time a page of the plugin opens the table and finds rows in `config.holdings`: add them to the table (ids built from the content, `m<hash>`, so two widgets with the same list, or two runs, do not duplicate them), then `config.patch({ holdings: [] })`. If it fails halfway, it runs again next time; the ids are fixed, so nothing is duplicated.
- All Portfolio widgets share one table (plugin scope). If two widgets have different lists, the table is the union of the two.

## 11. Left for later

- **Storing row by row on disk.** Today a table is one key in the plugin's JSON file; on each write the file is rewritten (writes batched over 300 ms – 2 s like every state). Enough for a few tens of thousands of rows. When more is needed: one SQLite file per plugin that has tables, the same API (§6–8 unchanged), the same merge rules.
- **Tables readable by other plugins** (a new, read-only permission), for an assistant.

## 12. Done (2026-11-28)

- **Manifest** (`plugins.rs` `parse_state`): `"shape": "table"` needs `fields` (an object), `scope: "plugin"`, `kind` user or state; `fields` without `shape: "table"` is an error. `Decl.fields: Option<Map>`, `is_table()`; its `shape` is `Map` (stored, trimmed, merged like a map), the raw declaration keeps `"table"`, so `decls_from_raw` rebuilds the table from `@meta.decl`. Test `manifest_tables`.
- **Schema** (`schema.rs`): the `date` type (for options too, `form.js` has a date field); `check_fields` (the declaration: names, allowed types, `values`, date `min`/`max`, `default`), `check_row` (one row: unknown fields, types, required, default `maxLength` 4000), `with_defaults`. Tests `dates`, `table_fields_and_rows`.
- **Store** (`svc/storage`): an 8 MB ceiling for tables (`TABLE_BYTES`, `value_bytes(decl)`), also when merging and for values waiting to be merged; the error message names the right ceiling. Test `size_limits` (a 1.8 MB table can be written, 9 MB is rejected).
- **Table, pure** (`svc/table.rs`): `put` (insert, update, upsert, replace; one bad row fails the whole batch; a patch has `null` for removed fields), `check_value` (the whole value), `Query` (`where` with `eq ne gt gte lt lte in prefix contains`, `orderBy`, `limit`, `offset`). Tests `queries`, `a_batch_is_checked_whole`, `whole_values`, and `queries_as_the_sdk_runs_them` reading `test/sdk/fixtures/table-queries.json`, the set of cases the SDK also runs.
- **Calls** (`bridge/db.rs`): `db.put`, `db.remove`, `db.get`, `db.query`; `state.set`/`state.cas` on a table check each row, `state.patch`/`state.ops` are rejected (`db::check_state_write` in `bridge/data.rs`). `state.load` also returns `fields`. Tried in the real app (a batch with one bad row: `BAD_ARGS`, no row written; patch rejected; queries).
- **SDK** (`glyx-sdk.js`, `.d.ts`): `host.db(name, opts)`; the handle of a state that is a table has `fields`, `rows`, `get`, `query`, `check` (why a row would be rejected, for forms), `insert` (creates an id when missing), `update`, `put`, `remove`; writes are optimistic as for state, checked first against `fields`, and errors are rejected promises (not thrown); a table's `patch`/`ops` reject. `supports("db")`. Types `TableField`, `TableQuery`, `TableHandle`. Test `test/sdk/db.test.mjs`. The line ceiling of `glyx-sdk.js` was raised with a reason (`test/repo/structure.test.mjs`).
- **Settings** (`settings/table.rs`, `src/table-editor.js`, `src/table-csv.js`): an *Open…* button on the table's line in *Your data*; the dialog has search, sorting by column, selecting and deleting several rows, editing one row in a form built from `fields`, adding rows, *Export CSV…*, *Import CSV…* (reports the number of rows to add and change first; on errors it says which line and writes nothing). `table_write` checks in chunks of 1000 rows, then writes one patch. The new commands have permissions in `capabilities/main.json`. Test `test/shell/table-csv.test.mjs`; tried in the real app (open, sort, open a row; a bad write rejected, a good write updates the card at once).
- **Portfolio 0.4**: the `txns` table; the `holdings` option becomes `deprecated` with `default: []`; `migrateHoldings` moves the old items (id `m` + 16 characters of the SHA-256 of position and content, keeping order) and then empties the option; the price source follows `view()` (the symbols the table holds), and a table change calls `invalidate("view")`; the screen and the `dt:` command write to the table. Tests in `test/sdk/cleon.portfolio.test.mjs`; tried in the real app (the old list became 4 rows, option empty; add, edit, delete from the screen; `dt:` from the command palette).

**Round 2 (2026-11-28, the same day):**

- **Compact answers**: `db.put` and `db.remove` return `value` only when the table is smaller than 64 KB (as the `glyx:state` event does); when larger, only `rev`, `epoch`, and the SDK reads it again (`stateWrite`). Test `db: a large table's write answers without its value`.
- **Totals by group** (§7.1) in the host (`Query::groups`) and the SDK (`tableGroups`), with the same set of cases; **indexes** (§7.2, `Built`, `Indexes` in `AppState.tables`), a test comparing every case through the index with a full scan; `index` is checked in `check_fields`.
- **Editing several rows** in Settings (§9, *Change N…*): only the fields set are written, merged into each row as it is now.
- **Tables of a removed plugin**: test `a_table_of_a_plugin_gone_still_opens` (declaration rebuilt from `@meta.decl`, rows readable).
- **CSV in the real app**: the debug build has `GLYX_TEST_DIALOG_FILE` in place of the save and open file dialogs (like `GLYX_CONFIG_DIR`, debug build only), so the real-app test exports CSV to a file and imports it back.
