# Import examples

One example of each thing Glyx imports (`src-tauri/src/import.rs`, DESIGN.md §9.4), and a script
that tries them all in a real Glyx:

```
template.yml          a template: two pages. Adding it puts them beside yours
not-a-template.yml    a config without pages: refused, since it would remove every page
widget.json           one configured widget (a 50-minute focus timer)
sources/example.hello@1.0.0/   a widget source: keeps its own data
sources/example.hello@1.1.0/   its update: may also reach api.github.com and notify
build.mjs             packs the sources into out/*.zip and writes out/catalog.json
test-app.mjs          runs a dev Glyx on that catalog and checks every case below
```

## Build and test

```
cd src-tauri && cargo build && cd ..
node examples/imports/build.mjs
node examples/imports/test-app.mjs [glyx.exe] [folder for screenshots]
```

The test runs `src-tauri/target/debug/glyx.exe` with its own config folder and WebView2 profile
(`GLYX_CONFIG_DIR`), so your dashboard is never touched, and with `GLYX_CATALOG_FILE` set to
`out/catalog.json`. It drives the window over the DevTools protocol: it clicks the Gallery's
buttons and imports files as *Import a file…* does, then checks each dialog and what applying it
changed.

| Case | Expected |
| --- | --- |
| The template from the Gallery | "Add this template?" lists the pages it adds, not yours; applying it puts them after yours |
| The config without pages, from the Gallery or as a file | "Can't import this": it has no pages; the dashboard stays |
| A widget behind a `glyx://import` link | Added as a widget ("Add this widget?"), never used as a template |
| The widget setup on its own plugin's card / another plugin's | Read as a preset / refused |
| Hello 1.0.0, first install | "Install Hello?", unverified-source warning, nothing marked new; the Gallery then offers *Update from 1.0.0* |
| Hello 1.1.0 | "Update Hello?"; *api.github.com* and *notifications* marked **New**; the Gallery then shows *Installed* |
| Hello 1.0.0 again | "Go back to Hello 1.0.0?", an older-version warning, *Install older version* |
| Pomodoro from glyx.org, with the link's `sha256` | Downloads and asks |
| The same with a wrong / malformed `sha256` | Refused; nothing installed |

The Pomodoro cases download from glyx.org; `build.mjs` records the SHA-256 of what it serves, and
they are skipped when glyx.org could not be reached then.

## Trying them by hand

Run a dev Glyx with `GLYX_CATALOG_FILE` pointing at `out/catalog.json` and open *Settings ›
Gallery*. The Hello source is not hosted anywhere (its gallery link leads nowhere): install it with
*Import a file…* from `out/`, and watch its card change from *Install* to *Update from 1.0.0* to
*Installed*.

Links carry a template or a widget inline as `base64url(deflate-raw(text))`:

```js
import zlib from "node:zlib";
const c = zlib.deflateRawSync(fs.readFileSync("template.yml")).toString("base64url");
// glyx://import?c=<c>        a template
// glyx://add?w=<w>           a widget
// glyx://install?url=<https .zip>&sha256=<hex>   a widget source; refused unless it hashes to <hex>
```
