# Vocabulary word packs

The Vocabulary widget (`packages/cleon.vocab`) draws any language that has a pack. The plugin has
each language's first level; the rest download as packs once a widget's options name the
language (docs/packs.md). Both are built from the lists here:

```
packs.json   per language: how it is written (script), read (reading) and spoken (voice),
             its level system and levels, the dictionary link and the credits
en.tsv       word pos level emoji ipa vi en example example_vi
zh.tsv       simplified traditional pinyin pos hsk mw emoji hanviet vi en example
             example_trad example_pinyin example_vi example_en
ja.tsv       word reading furigana pos class jlpt emoji hanviet vi en example
             example_furigana example_vi example_en romaji
base/        the full lists, same columns, made by import.mjs from open sources (committed)
vi-extra/    <lang>.tsv: key, vi, by: Vietnamese meanings the dictionaries lack
ids.lock.json  every word id ever published (written by the build)
renames.json   { "<pack>": { "<old id>": "<new id>" } }, when a published word changes id
fetch.mjs    downloads the sources into sources/ (not committed), each at a pinned version
             checked by SHA-256; the vi.wiktionary extract is kaikki.org's latest, not pinned
import.mjs   sources/ + vi-extra/ -> base/
build.mjs    checks every row and writes packages/cleon.vocab/packs/ (the first levels),
             dist/packs/*.zip (every level, and the pictures) and src-tauri/packs.lock.json
test-app.mjs tries the packs in a dev Glyx
```

A hand-written row takes the place of the base row of the same word (English `word/pos`,
Chinese `simplified|pinyin`, Japanese `word|reading`) and comes first in its level, so the
lists here are the curated part and `base/` the rest.

Run the build after editing a list:

    node tools/vocab/build.mjs          # check and write the starter, the packs and the lock
    node tools/vocab/build.mjs --check  # check only (CI)

Nothing is written when a hand-written row has a problem; the build lists them all. A base row
that fails a check, or has no meaning yet, is left out and counted in the summary.

The lock is built into the app: after a build that changed a pack, build the app again
(`cargo build`). A dev build reads packs from `dist/packs` (or `GLYX_PACKS_DIR`) instead of the
release, so `tauri dev` after a build just works. To try them on a clean config:

    node tools/vocab/test-app.mjs

The release workflow fetches the pictures (`fetch.mjs --art --no-words`), builds, and uploads
`dist/packs/*.zip` to the release, the address the app downloads them from.

## Making the base lists again

    node tools/vocab/fetch.mjs --art   # the sources: ~60 MB, and ~150 MB of pictures
    node tools/vocab/import.mjs        # writes base/*.tsv
    node tools/vocab/build.mjs

`import.mjs` says how many words have a Vietnamese meaning. A meaning the dictionaries lack goes
in `vi-extra/<lang>.tsv` (`key`, `vi`, `by`: who wrote it, e.g. `hand` or the model), keyed as
above; it wins over the dictionaries' on the next import.

## Writing rows

- Cells are tab-separated, one row per word; an empty cell means none. Meanings are short
  learner's glosses, senses separated by `; `.
- `pos`: `n v adj adv pron num mw prep conj det part intj aux phr`.
- Chinese `pinyin`: tone marks, one syllable per character (`xué sheng`, `péng you`), the
  neutral tone unmarked. The tone digits are taken from the marks.
- Japanese `furigana`: Anki notation, a reading in brackets after its run of kanji:
  `食[た]べる`, `今日[きょう]`, `学[がく]生[せい]`. The bases must join to `word` and the
  readings to `reading`; the same notation for `example_furigana`. Romaji is made by the build
  from the reading; `romaji` overrides it where the kana is not read as written (こんにちは:
  `konnichiwa`).
- `hanviet`: one token per Han character, lower case. A token ending in `?` is not reviewed
  yet and stops the build.
- A word's id is `word/pos` for English and the word for Chinese and Japanese (with its reading
  when two are written alike). Known words are stored by id, so an id that disappears fails the
  build until `renames.json` maps it to its new one.

## Adding a level or a language

- A level: add its rows, then add its id to the level option's `values` in the manifest
  (`cefr`, `hsk` or `jlpt`) and to the tabs action's `options`; the build fails until the
  manifest offers exactly the levels that have words.
- A language: add it to `packs.json` (its `script` is `Latn`, `Hani` or `Jpan`; another script
  needs a renderer in `packages/cleon.vocab/writing.js`), write `<lang>.tsv` with a row builder in
  `build.mjs`, and add it to the manifest's `language` values with its level option.
