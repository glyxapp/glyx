# Data packs (pack)

> Status: **v0.3** · 2026-11-04 · Available for Vocabulary. Adds to DESIGN.md §7.2 (installing plugins), §9.4 (import), [widget-data.en.md](widget-data.en.md) §4.3 (sources). Code: `src-tauri/src/packs.rs`, `host.packs` (SDK), `tools/vocab/`.

Some widgets have a data part that can be separated from the code: Vocab's words, illustrations, themes, wallpapers, fonts, Retro TV's channel list. This document settles which data ships in the installer, which data becomes a **pack** the user chooses to download, and how packs are downloaded, stored, read and configured.

Principle: **the user has on their computer only what they use.** Someone learning only Japanese does not have to download English or Chinese words, or illustrations.

Notation: **[done]** already in the code, **[proposed]** not done yet.

---

## 1. Vocab's data

**[done]** The full lists are built from open sources (`tools/vocab/import.mjs` → `tools/vocab/base/<lang>.tsv`, committed), plus hand-written lines (`tools/vocab/<lang>.tsv`, which win over the base line of the same word and go first in their level). Sources are downloaded with `tools/vocab/fetch.mjs` into `tools/vocab/sources/` (not committed), each source pinned to one version:

| Language | Words, levels, reading | Vietnamese meanings | Sino-Vietnamese |
|---|---|---|---|
| English | CEFR-J 1.5 (A1–B2), Octanove C1/C2; IPA: ipa-dict | vi.wiktionary (wiktextract), with example sentences | — |
| Chinese | complete-hsk-vocabulary (HSK 3.0, English meanings from CC-CEDICT) | CVDICT | hanviet-pinyin-wordlist, Unihan |
| Japanese | open-anki-jlpt-decks (tanos.co.uk lists, English meanings) | vi.wiktionary when available (few) | as for Chinese, through Unihan's traditional forms |

Each source's licence: THIRD_PARTY_NOTICES.md (Word lists). The English and Chinese packs carry CC BY-SA data, so they are CC BY-SA 4.0, separate from the MIT code.

Word counts (today's build):

| | Total | With a Vietnamese meaning | Waiting for a meaning | Dropped by checks |
|---|---|---|---|---|
| English A1–C2 | 9 777 | 9 777 | 0 | 0 |
| Chinese HSK 1–9 | 10 973 | 10 973 | 0 | 0 |
| Japanese N5–N1 | 7 694 | 7 694 | 0 | 0 |

Meanings missing from the dictionaries are in `tools/vocab/vi-extra/<lang>.tsv` (`key`, `vi`, `by`), and win over the dictionaries at the next `import.mjs`. Today there are 8 190 meanings there, `by` = `claude-opus-5-5`, written by the model from the headword, reading, Sino-Vietnamese and the source's English meaning: 7 113 Japanese (nearly all the Japanese, because there is no open Japanese–Vietnamese dictionary), 865 English (Wiktionary lacks that part of speech), 212 Chinese. Editing a meaning by hand changes `by` to `hand`. A word with no meaning at all waits; a word with only an English meaning still goes into the pack.

Pictures: only hand-written words have emoji (148 emoji, 146 of them in Fluent Emoji; the flags 🇨🇳 🇯🇵 are missing, and the widget shows the emoji instead).

## 2. Vocab: a small installer, packs chosen for download

### 2.1 Sizes [done]

| Where | Content | Size |
|---|---|---|
| In the plugin (installer) | the first level of each language: A1 1 164 words, HSK 1 513, N5 676 | ~430 KB |
| `cleon.vocab-en` | A1–C2 | 439 KB zip |
| `cleon.vocab-zh` | HSK 1–9 | 688 KB zip |
| `cleon.vocab-ja` | N5–N1 | 402 KB zip |
| `cleon.vocab-art-flat` | flat Fluent Emoji pictures of every emoji in the lists | 168 KB zip |
| `cleon.vocab-art-color` | the same pictures, colour version | 470 KB zip |

Pictures are shared by all languages (the file name is the emoji code: `flat/1f34e.svg`), so they are a separate pack.

### 2.2 Where to choose

| When | Where | How |
|---|---|---|
| **[done]** Choosing *Ngôn ngữ muốn học* (Language to learn) | the widget's options | a value without its pack shows *· 0.3 MB download*; saving the options makes the host download the pack. While downloading, the widget uses the built-in first level; a level not yet there shows "Downloading the word list…", and an error "Couldn't download…, Glyx will try again when online" |
| **[done]** Choosing *Kiểu hình* (Picture style) (`art: emoji \| flat \| color`, when *Hiện hình* (Show pictures) is on) | the widget's options | `flat`/`color` downloads the matching picture pack; until it is there, the widget shows emoji |
| **[done]** Any time | Settings › Data & backups › *Downloaded packs* | each pack: size, state, *Download* / *Try again* / *Remove* (only packs no widget uses) |
| **[proposed]** Adding a Vocab widget for the first time | the add widget dialog | choices of language and pictures with their download sizes |

### 2.3 Why not choose in the installer

An NSIS *Components* page was considered (☐ English ☐ 中文 ☐ 日本語 ☐ Pictures):

- The installer would still have to contain every pack, so the user **still downloads everything**; it only saves disk space.
- The updater (`tauri-plugin-updater`) runs the installer again in silent mode and replaces `plugins/`; the choices would have to be remembered in the registry and read every time, or an update would reinstall everything or delete packs.
- Adding a language after installing would still need a download path in the app.

So the choice is made in the app: nothing extra downloaded, app updates do not touch packs (packs live in the data folder), and only one path to maintain.

## 3. When data becomes a pack

Any one of:

1. **The user needs only part of it:** each language of Vocab, illustrations.
2. **Heavy:** colour pictures, pronunciation audio, wallpapers, video.
3. **Contributed by others:** Korean (TOPIK), French (DELF), meanings in languages other than Vietnamese; community themes or channel sets.
4. **Changes faster than the app's release rhythm.**

Small data that everyone using the widget needs (Vocab's first level, Weather's city list…) stays in the plugin.

## 4. Pack design

### 4.1 What a pack is [done]

A `.zip` with `manifest.json` at its root:

```json
{
  "id": "cleon.vocab-ja",
  "kind": "pack",
  "for": "cleon.vocab",
  "version": "5eda342b4c26",
  "name": { "en": "Japanese", "vi": "Tiếng Nhật" },
  "provides": { "language": ["ja"] },
  "credit": [{ "text": "…", "url": "…" }]
}
```

- **Data only**: `json`, `svg`, `png`, `webp`, `woff2`. Any other file, a path escaping outside, more than 5 000 files or more than 64 MB unpacked, and the whole pack is rejected (`packs.rs`, `unpack`). Reason: the starter pack in the plugin is `.js` run with `<script>`; a pack in that form would be code running with all of the plugin's permissions.
- `version`: the first 12 hex digits of the SHA-256 over the content (each file's name and bytes), not over the zip: recompressing does not make anyone download again.
- `provides`: the option values the pack serves (§4.5).
- The zip is built deterministically (names sorted, fixed dates) by `tools/vocab/build.mjs`.

### 4.2 Official packs [done]

- `build.mjs` writes `src-tauri/packs.lock.json`: `id`, `for`, `version`, `file`, `size`, `sha256`, `name`, `provides`. This file is embedded in the app at build time (`include_str!`).
- Release workflow: `fetch.mjs --art --no-words`, `build.mjs` (the lock and the zips in one build), build the app, then `gh release upload` the zips to the release. The app downloads from `https://github.com/glyxapp/glyx/releases/download/v<app version>/<file>`, through `import::download` (HTTPS only, to public hosts, checked also after redirects, at most 32 MB), and rejects the file if its SHA-256 differs from the lock.
- Dev build: reads the files in the repo's `dist/packs` (or `GLYX_PACKS_DIR` if set) instead of downloading.
- Every Glyx edition can download official packs (Advanced not needed): no code, no permissions, URLs and hashes fixed in the app.
- **[proposed]** Outside packs (`glyx://install?url=…` with a `kind: "pack"` zip, a Packs tab in the gallery).

### 4.3 When to download [done]

`packs::ensure` runs at startup, after each reload of glyx.yml (`config::reload`) and when the network comes back (`net_state`). It works out the packs the widgets' options need (`wanted`: each widget, except a mini app's own `@app:` instance, because that runs for every installed app whether or not it has a card; each option with `"packs": true`, its written or default value, the plugin's official pack that `provides` that value) and downloads packs that are missing or have a different `version`. Nothing else triggers a download, except the *Download* button in Settings.

- A download in progress is not started twice. After an error, the next reload retries only after 30 seconds; the network coming back or a click on *Try again* retries at once; besides that, the host retries by itself after 30 seconds, 60 seconds and 120 seconds (the network not ready at sign-in), then stops.
- At every start, finish or error, the host emits `glyx:packs` `{ plugin }`; the shell forwards `{ event: "packs" }` to every page of that plugin (cards, panels) and tells the Settings window.

### 4.4 Storage [done]

```
<data folder>\packs\<plugin>\<pack>\manifest.json, …
```

- Outside the app's install folder, so updating or reinstalling the app does not delete packs. Written to a temporary folder and then renamed (`import::install_dir`); the old version is removed only once the new one is in place.
- The old version can be read until the new one finishes downloading (state `update`).
- Removing a pack (Settings): only when no widget needs it; deletes the folder. It does **not** delete state: Vocab keeps `known:<lang>`, `learning:<lang>` per language, so downloading again brings everything back intact. Word ids are stable thanks to `ids.lock.json` and `renamed`, also between the starter pack and the pack.
- With a read-only data folder, installing or removing is refused with `READ_ONLY`.

### 4.5 Reading [done]

```ts
host.packs.list(): Promise<PackList>   // installed: [...]; offered: [{ id, name, version, size, provides, state, error, used }]
host.packs.read(pack, path): Promise<unknown>   // one JSON file of the pack (≤ 8 MB); NOT_FOUND, TOO_LARGE
host.packs.url(pack, path): string     // "_packs/<pack>/<path>", for <img>, @font-face
host.packs.onChange(cb): () => void    // download started, finished, failed; pack removed
```

- `state`: `installed`, `update`, `missing`, `downloading`, `failed`. `used`: some widget needs it.
- Pictures and fonts: `protocol.rs` serves `plugin://<plugin>/_packs/<pack>/<path>` (extensions from the list in §4.1) with its own CSP `default-src 'none'`, so even opening an SVG directly runs nothing. A plugin can read only packs whose `for` is itself.
- JSON goes through the bridge (`packs.list`, `packs.read`), because plugin pages have `connect-src 'none'`.
- Vocab: reads the pack's `pack.json` and `<system>-<level>.json` if present, otherwise the starter pack (`packs/<lang>/pack.js`, first level; `pack.js` lists every level, and levels not in the plugin have `here: false`). Pictures: `<img>` from the picture pack when `art` is `flat`/`color` and the pack is there; if a picture fails to load, back to emoji.

### 4.6 Config [done]

```json
"language": { "type": "enum", "values": ["en", "zh", "ja"], "packs": true },
"art":      { "type": "enum", "values": ["emoji", "flat", "color"], "default": "emoji", "packs": true }
```

- `"packs": true`: the host looks for the official pack that `provides` the value (§4.3). The options form (`form.js`, parameter `packs`) adds to the label of a value without its pack: *· 0.3 MB download* or *· downloading…*, reading `packs_list` when the drawer opens.
- The levels (`cefr`, `hsk`, `jlpt`) are all listed in the manifest; `build.mjs` checks that `values` and `actions.<system>.options` match exactly the levels that have words.
- **[proposed]** Values that an outside pack opens up (a new language) are added to the end of the list.

### 4.7 Shell commands [done]

`packs_list` (every plugin), `packs_get(plugin, id)` (download now), `packs_remove(plugin, id)` (refused when a widget needs it).

## 5. Shared with other widgets

| Data | Today | When made into packs |
|---|---|---|
| Vocab words, illustrations | packs (§2) | new languages, meanings in other languages, audio |
| Themes, skins (`src/themes`, docs/themes.md) | in the shell | community skins: `for: "shell"`, only tokens and declarative CSS |
| Wallpaper (`wallpaper.rs`) | the user's file | downloadable wallpaper sets |
| Fonts (`sdk/fonts`) | in the SDK | extra fonts for skins |
| Retro TV channels (`plugins/glyx.tv`) | in the plugin | channel sets by region |

Other plugins can reuse this right away: declare `"packs": true` on the option, add the pack to the lock (a build script like `tools/vocab/build.mjs`), read with `host.packs`. Skins have CSS, so they need extra rules of their own (no `url()` going outside, no `@import`).

## 6. Testing [done]

- `cargo test`: `packs::tests` (unpacks only data files, rejects other packs or code, safe paths, the lock can be read).
- `node tools/vocab/test-app.mjs`: runs an isolated dev Glyx with `GLYX_PACKS_DIR`; checks that a needed pack is downloaded, and only that pack, at the lock's version; a Japanese widget shows words from N4 (only the pack has them); an English widget draws flat pictures from the pack; a pack in use cannot be removed; *Download* and *Remove* in Settings.

## 7. Open questions

- The model-written meanings (`vi-extra/`, 8 190 words) have not been reviewed by anyone; the CEFR source has a few words with the wrong part of speech (`exaggerate/n`, `porten/n`) and JLPT a few English meanings that do not match the reading (`目下|めした`); the model translated by word and reading.
- Assigning emoji to base words (today only hand-written words have pictures).
- Outside packs: installable in editions other than Advanced? Is minisign signing or a SHA-256 in the link enough?
- One pack for several plugins (`for` as a list)? Proposal: not yet.
