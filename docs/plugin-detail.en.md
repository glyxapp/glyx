# A plugin's detail page

> Status: **built** (2026-12-15). · Code: `src/plugin-detail.js` (the page), `src/locales/vi/plugin-detail.js`, its styles in `src/gallery.css` (`.pd-*`); `screenshots` in `src-tauri/src/plugins.rs`, an installed plugin's permissions in words in `gallery_installed` (`import/mod.rs` `describe_permissions`). · Related: [settings.en.md](settings.en.md) §7.4–7.5 (Add widget), [catalogs.en.md](catalogs.en.md) (Gallery), [DESIGN.en.md](DESIGN.en.md) §4.2 (manifest), [widget-architecture.en.md](widget-architecture.en.md) §13.25 (text by language).

A card in Add widget and the Gallery shows one line now (`summary`). The detail page is where to see all of a plugin before adding or installing it, and after.

## 1. Where it opens from

- **Add widget:** a click on the plugin's name on its card. The page's *Add*, and each ready-made setup's, add it as the card does (through the size step); one not installed has *Install*, as the card does.
- **Gallery:** a click on the name in the Widgets, Mini apps, Pets, Services & commands and Skins tabs (a template's card says it all). One not installed has *Install*.
- **A widget's About** (its drawer): the plugin's name on the *Plugin* row.
- **Mini apps:** an app's ⋯ › *Details*; the page has a button to open the app.

## 2. What the page has

In this order, leaving out what is not there:

1. **The head:** its name (the box's title), `summary`, tags (its kinds: Widget, Mini app, Pet, Service or command, Skin; its version; *Comes with Glyx* / *Installed* / *Not installed*; how many cards of it are on the pages; the download size when not installed), then its buttons (*Add*, *Install*, *Open {app}*, *Permissions…*).
2. **Pictures:** one row that scrolls sideways, 16:10 tiles. An installed plugin with a widget: itself running in each display (variant), at that display's standard size (`layouts.standard`, else `size.default`), with a Widget lab instance as Add widget's cards have. Then the package's `screenshots`, then the catalog's pictures (the package's preview, those of the ◆ ready-made widgets). A picture clicked fills the box; another click or Esc closes it.
3. **About it:** the whole `description`.
4. **Ways to show it:** its variants with their labels and descriptions (when it has two or more).
5. **Ready-made setups:** the plugin's presets (each with *Add* when opened from Add widget) and glyx.org's ◆ widgets, with *Add* too: from Add widget it adds one as the card's chip does (`settings.js` `addSetup`, through the size step; with the plugin not installed the button is *Install…*); from elsewhere through the import summary as the Gallery does (`gallery_open`), once the plugin is installed.
6. **Page templates with it:** the catalog's page templates that have this plugin, with *Add template*.
7. **Mini app:** the app's name and where it opens (in Glyx, in a window of its own).
8. **Commands and services:** the commands' labels, their quick prefixes (`note:`), the services that run in the background.
9. **What it may do:** in the install dialog's words (installed: `describe_permissions` through `hostText`; not installed: the catalog's `permissions`).
10. The plugin's id, in small type.

## 3. Data

- **Installed:** its manifest as the shell gets it (`plugin_manifests`, `Manifest::for_shell`: name, `summary`, `description` by language, the `screenshots` that can be shown) and `gallery_installed` (built in or not, how many cards use it, its `permissions` in words).
- **Not installed:** the catalog's `sources` entry (gallery.js `loadCatalog`, after `localize`).
- **`screenshots` in a manifest:** `[{ "src": "shots/month.webp", "caption"?: text or { en, vi } }]`, files in the package (webp, png, jpg), at most 8. An absolute path, one with `..` or `:`, another extension or a caption that is not text is not shown and is said to the author; so is a missing file. Pictures come from `http://plugin.localhost/<id>/<src>`, as a pet's preview does.
- **What the catalog needs** (repository glyxapp/website, `tools/build.py`, not done): `summary` and `screenshots` (paths as `preview` is) for each of `sources`, and `plugins` (the plugins' ids) for each of `templates`, so the page has pictures of a package not installed and its *Page templates with it*. Without them those parts stay out.

## 4. Not done

- Pictures running live when opened from the Gallery: the Gallery has no Widget lab environment, so it shows still pictures only.
- A changelog, the author (a manifest has `author`, but the host does not keep it).
