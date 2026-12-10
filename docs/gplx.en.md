# Driving theory test practice, GPLX (cleon.gplx)

> Status: **Done** (2026-11-29) · Code: `packages/cleon.gplx/`, `tools/gplx/build.py` · Tests: `test/sdk/cleon.gplx.test.mjs`. · Installed from the gallery since 2026-12-10 (§1.1).

A mini app for practising the Vietnamese driving licence (GPLX, *giấy phép lái xe*) theory test with the 600-question bank of the Traffic Police Department (Ministry of Public Security), used for testing since 01/6/2025. A card asks one question at a time on the dashboard; the app's screen offers practice by chapter and by question set, and mock tests like the real test of each licence class.

## 1. Data

`tools/gplx/build.py` reads the Department's PDF (the correct answer is the **underlined** option) and writes:

- `packages/cleon.gplx/data.js`: 600 questions `[question, options, correct option (from 1), [width, height] of the image]`, 6 chapters, 60 critical questions (*câu điểm liệt*, a wrong answer fails the test), the 250-question set (A1, A) and the 300-question set (B1) with their own critical questions. 222 KB.
- `packages/cleon.gplx/img/NNN.webp`: images for 318 questions, cut from the PDF by each question's image area, at most 640 px wide, WebP. 2.6 MB.

The script refuses a PDF whose SHA-256 differs from the recorded one, and checks: all questions 1–600 present, options numbered continuously from 1, exactly one underlined option per question, the sizes of the 250/300 sets, and that their critical questions are among the 60. A few places where the PDF puts two options on one line (question 301: "1. Biển 1. 3. Biển 1 và biển 3.") are split by text position. The build of 2026-11-29: all 600 answers and the questions with images match two other readings of the same PDF (on GitHub, no licence, used only for comparison). Source and hash: `tools/gplx/README.md`.

The images are in the package, not in a pack (docs/packs.en.md §3): everyone using the app needs them, and they must work offline.

### 1.1 From the gallery, not the installer

The app is for Vietnamese learner drivers only, yet at 3.4 MB it was the heaviest of the built-in plugins. Since 2026-12-10 it is a package in the gallery (*Gallery › Mini apps*, glyx.org's `sources/cleon.gplx`), installed like any other, with the install dialog's permissions (storage, label). Glyx 1.0 had it built in as `glyx.gplx`; `glyx.*` stays reserved for what the installer ships, so the package is `cleon.gplx`, and `plugins::MOVED_OUT` keeps what 1.0 users had:

- `glyx.yml`: a widget, the tray or a pill naming `glyx.gplx` means `cleon.gplx` (`config::migrate`; the file changes when Glyx next writes it). So does a `glyx://app?plugin=glyx.gplx` shortcut (`app_launch::open`).
- Data: the package declares `formerly: ["glyx.gplx"]` and takes over `data/glyx.gplx.json` (answers, marks, mock tests) the first time it loads, without asking, as a built-in plugin would (`backup::adopt_formerly`). Another package cannot name `glyx.gplx`: only the one in `MOVED_OUT`.
- Until it is installed, its card says it is not installed and is in the gallery, with its download size and an *Install* button (`missing` in the layout, `gallery.js` `offerMissing`).
- A first run's welcome lists the mini apps the catalogs have that are not installed, each with its size and *Add* (`welcome.js` `appsSection`).

The wording is kept exactly as in the Department's version, including a few spelling mistakes it already has ("xuât", question 269). Only one place where the PDF splits a syllable in two ("đường b ộ", question 3) is joined again (`FIXES`).

## 2. Classes and tests

Following official letter 2262/CSGT-P5 (07/5/2025) and Circular 12/2025/TT-BCA (Appendices II, III, section A of Appendix IV), `core.js` `CLASSES`:

| Class | Question set | Test | Time | Pass | Questions by chapter I · II · III · IV · V · VI |
|---|---|---|---|---|---|
| A1 | 250 (20 critical) | 25 | 19 minutes | 21 | 8 · 1 · (III or IV) 1 · 8 · 6 |
| A | 250 (20) | 25 | 19 | 23 | as A1 |
| B1 | 300 (30) | 25 | 19 | 23 | as A1 |
| B | 600 (60) | 30 | 20 | 27 | 8 · 1 · 1 · 1 · 9 · 9 |
| C1 | 600 | 35 | 22 | 32 | 10 · 1 · 2 · 1 · 10 · 10 |
| C | 600 | 40 | 24 | 36 | 10 · 1 · 2 · 1 · 14 · 11 |
| D1, D2, D | 600 | 45 | 26 | 41 | 10 · 1 · 2 · 1 · 16 · 14 |
| BE, C1E, CE, D1E, D2E, DE | 600 | 45 | 26 | 41 | as D |

Plus **one critical question** per test; getting it wrong fails the test even with enough points. Critical questions depend on the class: for A1 and A only the 20 questions of Appendix I are critical, and the other questions among the 60 that the 250 set contains (34, 35, 66…) are ordinary; B1 has the 30 questions of Appendix II.

`makeTest`: one question from the class's critical questions, then the right number of questions per chapter from the rest of the set (no critical questions), sorted by question number. An unanswered question counts as wrong.

The trailer classes (E): letter 2262 gives them the same test structure as D; time and pass mark are taken as for D because the original text of Appendices V and VI of Circular 12 could not be read.

Circular 12/2025 ceases to be in force from 01/7/2026, except that its articles on the theory test still apply until the end of 28/02/2027 (Circular 108/2026/TT-BCA). When new rules on the test take effect, update `CLASSES` (and the question set if the Department issues a new one).

## 3. State

| State | Scope, kind, shape | Value |
|---|---|---|
| `answers` | plugin, user, map | `{ [question number]: { ok, c, w } }`: whether the last answer was right, the count of right and wrong answers. Practice, the card, and the answered questions of a mock test on submission all write here |
| `marked` | plugin, user, set | the numbers of marked questions |
| `exams` | plugin, state, list, max 50 | submitted mock tests, newest first: `{ id, at, cls, qs, picks, right, total, pass, criticalOk, secs, auto }` |
| `exam` | plugin, state, value | the test in progress `{ cls, qs, picks, start, ends }` or `null`. Closing the screen and opening it again continues, with the clock still running; when time is up it submits itself |
| `prefs` | plugin, state, value | `{ cls, reveal }`: the class, and *Hiện đáp án* (Show answers) during practice. No `cls` means no class chosen yet: the screen asks (the card uses class B meanwhile) |
| `card` | widget, state, value | `{ n, pick }`: the question on the card and the option picked |

A question is "learned" (*đã thuộc*) when its last answer was right; "wrong" (*đang sai*) when its last answer was wrong.

## 4. Screens

- **Licence class**: on first open, the screen asks "Bạn đang ôn thi bằng hạng nào?" (Which licence class are you studying for?) with large tiles split into Mô tô (motorcycles: A1, A, B1) and Ô tô (cars: B, C1, C, D, E): a vehicle picture, the class, the vehicles it covers, the test structure, and the % learned **of that class itself**. After that only the class being studied shows, as a button at the right of the title (vehicle picture, "Hạng A1", a short description, *Đổi hạng* (Change class)); clicking it shows the tiles again to change. Answered questions are shared between classes (the same 600-question bank), so when studying several classes each class's progress is counted over its own question set. During a mock test the button is locked until submission.
- **Ôn tập** (Practice), from top to bottom:
  - An overview block: a ring of % learned (right in green, wrong in red), the class's test, four figures (learned, wrong, not done, critical questions learned), *Ôn tiếp* (Continue: the questions not yet learned, with their count) and *Thi thử* (Mock test).
  - *Cần ôn trước* (Study first): two highlighted cards, **critical questions** (how many learned, why they matter, *Ôn ngay* (Study now)) and **wrong questions** (*Làm lại* (Redo)).
  - *Theo chương* (By chapter): one card per chapter, a right/wrong bar, "Thuộc x/y" (Learned x/y), the count of wrong questions, %.
  - *Bộ câu khác* (Other sets): a row of buttons with counts: marked, not done, all, shuffled.
  - The question search box sits on the tab bar (a question number or keywords, typing without diacritics works too; Esc clears); with text in it, the page shows a list of results, and questions with images carry an image mark.
- **A practice session**: one question at a time, right or wrong shown as soon as an option is picked, a grid of question numbers beside it (green right, red wrong, a red dot for a critical question, unless the whole set is critical questions). *Hiện đáp án* (Show answers) for skimming: the right answer shows at once and the question does not count as done. Keys: 1–4, ← →, Enter, M.
- **Thi thử** (Mock test), from top to bottom:
  - A test block: vehicle picture, "Thi thử hạng A1" (Mock test, class A1), the test's rules, four figures (questions, minutes, right answers to pass, critical questions), *Bắt đầu thi* (Start test); below it the **Đề gồm** (Test contents) bar: one segment per chapter, as long as its number of questions, the red segment for the critical question, chapter names in a legend below.
  - *Kết quả của bạn* (Your results) (once this class has been tested): readiness from the last 5 attempts (all passed and at least 3 attempts: *Sẵn sàng đi thi* (Ready for the test); at least half passed: *Gần sẵn sàng* (Almost ready); otherwise *Cần ôn thêm* (Needs more study)), four figures (attempts, pass rate, average score, best), and a bar chart of the last 20 attempts (green pass, red fail, a dashed line at the pass mark).
  - *Các lần thi thử* (Mock test attempts): pick *Hạng A1* (Class A1) or *Mọi hạng* (All classes); each line has a pass/fail mark, score, date, time taken, and the reason for failing (*Sai điểm liệt* (Critical question wrong), *Thiếu điểm* (Not enough points), *Hết giờ* (Time up)).
  - During a test: a countdown (red in the last minute), a progress bar of answered questions, the question grid, answers can be changed until submission, no question is shown as critical (as in the real test); the class button is locked.
  - After submission: Đạt / Không đạt (Pass / Fail) with the reason (not enough points or a wrong critical question, and which number), chips for right / wrong / blank / critical question, time; review each question, *Chỉ xem câu sai* (Wrong answers only), *Ôn các câu sai* (Study the wrong answers), *Làm đề khác* (Another test).
- **Card**: the bottom line shows the class and the number of learned questions; one question from the class (a question answered wrong half the time, otherwise one not done), picking an option marks it, *Câu khác* (Another question); the image shows only when the card is tall enough, and is the first part dropped when a fixed-height card has no room. Glance: % learned.

## 5. Trying it

```
node tools/plugin-dev/server.mjs plugins/glyx.gplx 5174
node --test test/sdk/glyx.gplx.test.mjs
```
