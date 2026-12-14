# Catalogs other than glyx.org

> Status: **Done (v1).** 2026-11-10 · Related: [catalog.rs](../src-tauri/src/catalog.rs), [import/mod.rs](../src-tauri/src/import/mod.rs) (`gallery_catalog`, `stage_now`), [gallery.js](../src/gallery.js), [app-settings.js](../src/app-settings.js) (the Gallery page), [DESIGN.en.md](DESIGN.en.md) §7.2, §9.4.

Glyx's Gallery today reads only one catalog: `https://glyx.org/catalog/catalog.json`. Anyone who wants to publish their own templates or widgets (a company for its staff, a community, an author with several plugins) can only send single `glyx://` links or files. Users cannot browse them, do not see updates, and every package gets the same "unverified" warning.

This feature lets users **add other catalogs** to the Gallery. An added catalog has the same format as the glyx.org catalog. Its templates and widgets show alongside the others in the Gallery and in Add widget, with their source stated.

## 1. Terms

- **Package**: a `.zip` with a `manifest.json` that brings one or more kinds of widget. In a catalog it sits in the `sources` list; the UI used to call it a "widget source" and now names it by what it brings ([extension-kinds.en.md](extension-kinds.en.md)).
- **Catalog**: a `catalog.json` file listing templates, widgets (ready-made setups) and packages (`sources`), each with a `glyx://` link to use it. glyx.org is the **official** catalog; catalogs the user adds are **external** catalogs.

## 2. Principles

1. **Only the user can add a catalog, on that computer itself.** The list is in `state/prefs.json`, not in `glyx.yml`. A shared template, bundle or `glyx://` link cannot add a catalog by itself: a catalog decides which packages count as "verified", so it must not travel with someone else's file.
2. **A catalog does not replace the install dialog.** Everything in an external catalog still goes through a `glyx://` link and the import confirmation dialog (`import-ui.js`), with all the checks of today.
3. **An unsigned catalog vouches for no package.** A package from an unsigned external catalog can still be installed, but with a warning like a single package. Only a catalog whose signature matches the public key the user entered when adding it can vouch.
4. **glyx.org always comes first and cannot be removed.** A broken or offline external catalog does not break the Gallery.
5. **The same network rules as import**: HTTPS only, public hosts only (`download`, `PublicOnly`).

## 3. Storage

`<data>\state\prefs.json`:

```json
{
  "catalogs": [
    { "url": "https://plugins.example.com/catalog.json", "name": "Example Co", "pubkey": "RWQ…base64…" }
  ]
}
```

- `url`: the address of `catalog.json`, HTTPS, a public host. No duplicates, and not the glyx.org address.
- `name`: taken from the catalog's `name` field when it is added (at most 40 characters), or the host name if there is none.
- `pubkey` (optional): a minisign public key, in base64 as `tauri signer generate` prints it (like `plugins.updater.pubkey`). With a key, the catalog must have a matching `catalog.json.sig`, both when added and at every read.
- At most 8 external catalogs.

## 4. Catalog format

The same as the glyx.org catalog (repo `glyxapp/website`, `tools/build.py`), with one optional field added:

```json
{
  "version": 1,
  "name": "Example Co",
  "templates": [ { "name": "…", "link": "glyx://import?url=…", "preview": "previews/a.png", "count": 4, "widgets": ["…"] } ],
  "widgets":   [ { "name": "…", "plugin": "example.tickets", "link": "glyx://add?url=…" } ],
  "sources":   [ { "id": "example.tickets", "version": "1.2.0", "sha256": "…", "link": "glyx://install?url=https://plugins.example.com/example.tickets.zip", "permissions": ["…"] } ]
}
```

- Must be an object with at least one of the three arrays `templates`, `widgets`, `sources`. At most 2 MB, each array at most 500 entries; extra entries are dropped.
- Relative `preview` and `file` values are resolved against the catalog's address. A preview that is not HTTPS is dropped.
- An entry whose `link` is not `glyx://` is dropped.

## 5. Reading catalogs

`catalog::read_all` reads glyx.org and every external catalog in parallel. Each catalog has its own 10-minute cache, as today. The result for each catalog: the document, the signature state, or an error.

- glyx.org: signed with the release key, as before.
- An external catalog with a `pubkey`: the `.sig` is checked with that key. With no `.sig` or a bad signature, the catalog still shows but counts as unsigned, and Settings reports the error.
- An external catalog without a `pubkey`: unsigned; no `.sig` is fetched.

`gallery_catalog` returns one merged catalog:

- `templates`, `widgets`, `sources`: glyx.org first, then each external catalog in the order in prefs. Each entry gets `catalog: { url, name, official }`.
- `catalogs`: `[{ url, name, official, signed: { ok, why }, error }]`, one line per catalog.
- `signed`: the signature state of glyx.org, kept for compatibility.

It is an error only when **every** catalog fails to read.

## 6. Verification at install

`stage_from` waits up to 10 seconds for `read_all`, then calls `catalog::verdict_all`:

| Result | When | Dialog |
|---|---|---|
| Listed(name) | A **signed** catalog lists exactly the sha256, id and version | "✓ From the Glyx gallery…" or "✓ Listed by Example Co's signed catalog…" |
| Changed | The package was downloaded from the address a signed catalog gives for an entry with a sha256, but the sha256 differs | Refused, nothing installed |
| Unlisted | No signed catalog recognises it | The "unverified" warning as before; if an unsigned external catalog lists it, the warning also names that catalog |
| Unknown | No signed catalog could be read | A warning with the reason, as before |

glyx.org is checked first: a package glyx.org recognises reads "From the Glyx gallery". `summary.verified` is `"gallery"` for glyx.org and `{ "catalog": "<name>" }` for an external catalog.

`glyx://install` links in every catalog carry `&sha256=` when the entry has a sha256 (`sourceLink`), so a package changed in transit is still refused, even with an unsigned catalog.

## 7. Interface

**Settings › Gallery**, a new **Catalogs** group:

- First line: glyx.org, "Official · signed", no remove button.
- One line per external catalog: name, URL, state (*Signed* / *Not signed* / the last read error), a *Remove* button.
- *Add catalog…*: opens a dialog to enter the URL and a public key (optional, behind "Signed catalog"). Glyx tries it right away: a wrong URL, something that is not a catalog, or a signature that does not match is reported on the spot and nothing is saved. A successful add is written to prefs at once (without waiting for *Save*, like *Check automatically*), then the catalog cache is cleared.
- A note under the group: external catalogs are run by other people; Glyx still asks before installing, but only add catalogs from people you trust.

**Gallery**:

- Cards from an external catalog have a small line "from Example Co" (plus "· not signed" if unsigned). The search box also matches the catalog name.
- When there are external catalogs, the chip row gets a catalog filter (All / glyx.org / Example Co …).
- The CSP allows images only from glyx.org, so previews from external catalogs are fetched by Rust (`gallery_preview`: public HTTPS, at most 1 MB, only PNG/JPEG/WebP/GIF by magic bytes) and returned as a `data:` URI.
- The Gallery footer: "From glyx.org and N other catalogs."; a catalog that failed to read is named with the reason.

**Add widget** (`settings.js`): reads the merged catalog as before. A plugin found in several catalogs takes the first entry (glyx.org first).

## 8. Update checks

Widgets and mini apps the user installed (in the user plugins folder) are checked on Glyx's own schedule (`updater.rs` `start`): 30 seconds after start, then at most every 6 hours, under the **Check automatically** switch in Settings › About & updates. Plugins that come with Glyx update with the app and are not checked. A build of Glyx that cannot install packages (no `edition-advanced`) checks nothing.

- A check only reads the catalogs again (section 5, sharing the Gallery's 10-minute cache): one `catalog.json` and its `.sig` per catalog. No package is downloaded.
- `plugin_updates.rs` keeps the `sources` entries that have an `id`, a `version` and a `glyx://` link. For each installed plugin it takes the newest version a catalog lists (on a tie, the earlier catalog, glyx.org first) and reports it when it is newer than the installed one (`plugins.rs` `cmp_version`). The comparison is made again on every ask, so an update just installed is no longer reported.
- A failed read (offline, a catalog not answering) keeps the previous result and is logged, not shown as an error.
- An update installs as the Gallery's Update button does: `gallery_open` with the entry's link (with its `sha256`), through the install dialog and the verification of section 6.

**Interface:**
- Settings › About & updates has a row under Glyx's: how many updates, one line per plugin (`installed → new`, with "from <catalog>" when not glyx.org) and an Update button. **Check now** checks Glyx and the plugins. The About & updates link in the list shows the count.
- Dashboard: the update bar says "N widgets and mini apps have an update." with Show (opens About & updates) and ✕. ✕ hides it until another update comes. Glyx's own update takes the bar first.

## 9. Commands

| Command | Does |
|---|---|
| `catalog_list` | `[{ url, name, signed }]` from prefs |
| `catalog_add { url, pubkey? }` | Fetch, check, save; returns the new line |
| `catalog_remove { url }` | Remove from prefs, clear the cache |
| `gallery_catalog` | The merged catalog (section 5) |
| `gallery_preview { url }` | A preview image as a `data:` URI |
| `plugin_updates` | `{ updates: [{ id, name, have, version, link, catalog }], lastCheck, checking, canInstall }` |
| `plugin_updates_check` | Reads the catalogs again, then returns what `plugin_updates` does |

`catalog_add` and `catalog_remove` emit `glyx:catalogs` so an open Gallery reads again. Each update check emits `glyx:plugin-updates` as it starts and as it ends.

## 10. Later

- A `glyx://catalog?url=…` link so a website can invite users to add a catalog, through its own confirmation dialog.
- An "Update" badge in Add widget.
- A packaged `build.py` toolkit for other people to build their own catalogs.
