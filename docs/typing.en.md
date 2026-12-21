# Typing practice (cleon.typing)

> Status: **Done** (2026-12-15), not in the Gallery yet · Code: `packages/cleon.typing/` · Tests: `test/sdk/cleon.typing.test.mjs` · Tiếng Việt: [typing.md](typing.md)

A mini app for typing practice: timed tests in Vietnamese or English, scored in words per minute (WPM) and accuracy, with your best of each kind, the days in a row you practised and the letters you get wrong most. A card on the dashboard shows the best speed and the last tests; the app's screen is where the typing is done. It needs no permission beyond `storage` and `label`, and uses no network.

It is not the *Typing* widget (`glyx.keys`): that one counts the keys you press in every app; this one is an exercise, and knows only what is typed in it.

## 1. A test

| Choice | Values | Notes |
|---|---|---|
| Language | Vietnamese, English | By default, the language Glyx is in |
| Text | Words, Proverbs | *Words*: 331 common Vietnamese syllables, 432 common English words, lower case, drawn at random, never the same twice running. *Proverbs*: 40 in English, 50 in Vietnamese, typed with their capitals and punctuation; all of them go by before one comes again |
| Length | 15, 30, 60, 120 seconds | 60 by default |
| Weak letters | on/off | For *Words* only: six draws in ten come from the words that hold a weak letter (§3) |

The clock starts at the first key. A space ends a word; a word handed in cannot be corrected. `Esc` drops the test under way and starts another at any time; once the time is up, `Enter` (or `Esc`) starts another. Leaving for another page of Glyx mid-test drops the test, uncounted.

The words and proverbs are in the package (`words.js`, 10 KB; the whole package is 67 KB): the proverbs are folk sayings. No pack yet.

### 1.1 Typing Vietnamese

Keys go to a transparent `<input>` laid over the words, holding the word being typed and nothing else. The app never builds a word from key presses: at each change of the input it reads all of it. So any input method works (Unikey deletes and retypes characters, Windows' Telex composes in the field), and while one is composing (`isComposing`) no word is ended.

- **A letter still waiting for its marks is not marked wrong.** `tie` typed for "tiếng" has `e` on its way to `ế`: the same letter, and the marks it has are some of those it needs (`onTheWay`). Only a word ended without them counts as wrong. A mark the letter does not have (`á` for "anh") is wrong at once.
- **The tone mark may sit on either vowel.** "hoà" and "hòa", "thuỷ" and "thủy" are the same word (`toneKey`: the tone is taken off its vowel before comparing).
- Everything is compared in NFC, so an input method that gives decomposed letters (NFD) is still right.

## 2. Scoring

`core.js` `result(words, tail, ms)`:

| Number | How |
|---|---|
| **WPM** | The characters of the **right** words and the spaces after them, divided by 5, per minute. A wrong word counts for nothing. Of the word being typed when the time runs out, what is typed counts while all of it is right |
| **Raw speed** | The same over everything typed, right or wrong |
| **Accuracy** | Letters right out of all letters (right + wrong + missing + extra), to one decimal |

Vietnamese counts the letters shown, not the keys: "được" is 4 characters though Telex takes 6 keys. So Vietnamese and English speeds do not compare, and each kind of test has a best of its own.

A test with no right word (0 WPM) is not kept.

## 3. State

| State | Scope, kind, shape | Value |
|---|---|---|
| `results` | plugin, user, list, `store: compact` | Tests taken, newest first: `{ id, at, wpm, raw, acc, secs, lang, kind, ok, bad, by }`, `by` the computer it was typed on (`host.device`; Progress says it once tests come from two). 500 are kept; the 501st pushes the oldest out (the app removes it, since for `kind: user` the host refuses rather than cuts) |
| `bests` | plugin, user, map, `keepMax: wpm` | The best of each kind of test, keyed `vi-words-60`: `{ wpm, acc, at, by }`. Apart from `results`, so it outlasts the tests dropped. Between two computers that sync, the one with the larger `wpm` stays |
| `mine` | plugin, user, map, `keepMax: wpm`, `sync: device` | This computer's best of each kind, as `bests`: each computer keeps its own, and Progress shows them all in *Each computer* ([profiles.en.md](profiles.en.md) §6.4) |
| `days` | plugin, user, map | Each day practised, keyed `YYYY-MM-DD` in the dashboard's time zone: `{ n, secs, best }`. The days in a row, the total of tests and the time typed come from here |
| `keys` | plugin, user, map | `{ ok, bad }` per letter. A letter is counted lower case, its tone off, its own mark kept (`ế` as `ê`, `Đ` as `đ`). One typed more than 400 times is halved before adding, so old mistakes fade |
| `prefs` | plugin, state, value | `{ lang, kind, secs, weak }` |

**Letters to work on** (`weakKeys`): typed 20 times or more, wrong 5% of the time or more, worst first, six at most.

**Days in a row** (`streak`): counted back from today. A day not practised yet does not end it: the run that reached yesterday stands until midnight.

A test faster than the old best of its kind sends `host.emit("celebrate")`, for a pet on the dashboard to react to.

## 4. The card

The card speaks of the kind of the **last test taken** (of the kind picked when there is none), so it always has numbers to show:

- That kind's best (WPM), the mean and the accuracy of its last 10 tests.
- From `tall` up: the last tests as bars (24 at most, oldest first).
- Its foot: tests today, the days in a row from 2 days, and *Practise*, which opens the screen.
- One line tall or `mini` wide: the SDK draws the glance (the best, "WPM · N days in a row").

Sizes: `3x2`, `6x2`, `6x4` (default), `12x4`, `6x8`. The glance is also what an assistant reads when the user allows it (`share.summary`).

## 5. Progress

The screen's second tab (route `progress`): four numbers of the kind of test picked (best, mean of 10, days in a row, tests in all and time typed), the speed over that kind's last 50 tests, a table of every kind's best, the letters to work on with *Practise them* (turns *Weak letters* on and goes to Practice), and the last 12 tests.

## 6. Not done

- Not tried in Glyx itself, only in the dev server (`node tools/plugin-dev/server.mjs packages/cleon.typing`) and by tests. To try: Unikey and Windows' Telex in WebView2, the window surface, the card at its real sizes.
- Not in the Gallery yet (`glyxapp/website`, `sources/`).
- Word lists by topic or level (packs), lessons by keyboard row for learning touch typing, long passages.
