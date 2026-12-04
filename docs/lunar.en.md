# The lunar calendar in the Calendar widget

`sdk/lunar.js` computes the Vietnamese lunar calendar (*âm lịch*) from astronomy, with no lookup tables and without porting anyone's code. This document records the sources, the decisions and how to check it again.

## 1. Astronomy

| Part | Source | Accuracy |
|---|---|---|
| Julian day | Meeus, *Astronomical Algorithms* (2nd ed., 1998), ch. 7 | Exact |
| Time of new moon | Meeus ch. 49, all 25 terms and 14 planetary arguments | At most about 6 seconds off DE440 (measured on 19 cases close to midnight, §4) |
| Solar longitude | VSOP87D (Bretagnon & Francou 1988, IMCCE, `ftp.imcce.fr/pub/ephem/planets/vsop87/VSOP87D.ear`), cut to 117 terms; FK5, IAU 1980 nutation (18 terms), aberration | The cut costs at most 0.32" over 1800–2200 against the full series; 0.05–0.22" off JPL (1–5 seconds of time) |
| ΔT = TT − UT | Espenak–Meeus polynomials up to 2005; IERS measured values 2005–2025; after 2025 joined from 69.1 s to the long-term parabola (−20 + 32u²) by 2150, the way Espenak–Meeus join their segments | Past: about 1 s. Future: nobody knows. JPL Horizons holds it fixed at 69.18 s; Espenak gives 440 s for 2199. A day close to midnight from the end of the 21st century on may change with the real ΔT |

## 2. Calendar rules

Following Aslaksen, *The Mathematics of the Chinese Calendar* (NUS, 2010); the Vietnamese calendar uses the same rules with a different meridian:

1. A day starts at local midnight.
2. The day of the new moon (*sóc*) is day 1 (*mùng 1*).
3. The month containing the winter solstice (*Đông chí*) is month 11.
4. If there are 13 months between two month-11s, the first month after month 11 that contains no principal term (*trung khí*) is the leap month, and takes the number of the month before it.

The lunar year changes at Tết (day 1 of month 1). "The Tý, Sửu and Dần months are never leap months", which some sources state, is only what has been observed since 1645, not a rule (Aslaksen §4.7), so it is not implemented.

## 3. Local time by period

| From | Time | Source |
|---|---|---|
| 1/1/1968 | UTC+7 | Decision 121-CP of 8/8/1967 (signed by Phạm Văn Đồng): the lunar calendar is computed in official time UTC+7. Aslaksen p.29: Tết Mậu Thân in the North on 29/1/1968, in the South on 30/1 |
| 1/1/1929 | UTC+8 | Science and technology bulletin no. 49 (VAST, 1/2019, citing Hoàng Xuân Hãn): the North followed the 8th time zone until 1967; 1946–1954 followed the Chinese Vạn niên thư (perpetual almanac) |
| before 1929 | The Beijing meridian (116°25'E, UTC+7:45:40) | According to VAST/Hoàng Xuân Hãn, the Hiệp Kỷ calendar (1813–1945) did not differ from the Chinese calendar; the Chinese calendar used the Beijing meridian before 1929 (Aslaksen, Rule 1) |

Not handled, noted for the record:

- **The South 1968–1975** still used UTC+8. Glyx follows the Northern calendar, which is the official calendar today.
- **1800–1812** Gia Long still used the Vạn Toàn calendar with the Đại Thống method (mean terms), so leap months may differ from the calendar of that time.
- **Before 1929** a source (English Wikipedia, citing Selin 2008) says the Hiệp Kỷ calendar differed from the Chinese calendar from 1841 because of longitude. The origin is Hoàng Xuân Hãn, *Lịch và lịch Việt Nam* (Calendars and the Vietnamese calendar, 1982) and Lê Thành Lân (JAHH 22:431, 2019); the full texts have not been read.

## 4. Checked

**Hong Kong Observatory (HKO), 1901–2100, under HKO's conventions** (Beijing before 1929, UTC+8 after): `node tools/lunar/hko.mjs <folder>`, with the files `https://www.hko.gov.hk/en/gts/time/calendar/text/files/T{YYYY}e.txt`.

- Lunar dates: 73,018/73,048 days match. The only difference is month 4 of 1906 (new moon at 23:52 Beijing time).
- Start days of solar terms: 7 differences. 6 of them in 1909–1913, all 6–26 minutes from Beijing midnight. HKO most likely records the calendar of that time, which was computed by the old method. The 7th is Đại hàn (Major Cold) 1979: JPL gives 23:59:55 on 20/1 (UTC+8), Glyx gives 23:59:57 on 20/1, and HKO records 21/1. HKO itself notes that cases close to midnight may be a day off.

**JPL DE440 (Horizons)**: `node tools/lunar/de440.mjs`. There are 19 moments (7 new moons, 12 solar terms) in 1800–2199 less than 60 seconds from local midnight. DE440 puts all 19 on the same day as Glyx; the largest difference is 5.5 seconds.

**Known dates**: Tết 1968, 1985, 2007, 2020, 2023, 2024, 2025, 2026, 2030 (2/2, a day earlier than China); leap months 2020 (4), 2023 (2), 2025 (6), 2028 (5), 2033 (11). According to VAST, lunar months in Vietnam started on 6/3/2019 and 14/12/2020, a day earlier than China: they match.

**Against the old code** (ported from Hồ Ngọc Đức's code, UTC+7 for every year), 1800–2199:

- Before 1968: 133 months differ, because the old code used UTC+7 for the whole period when the calendar still followed UTC+8 and Beijing time.
- From 1968: 16 months differ, within 2054–2199. 2 of them are days the old code numbered 0. The remaining months have a new moon close to midnight, so the result depends on future ΔT.
- The old code numbered a "day 0" on 13/4/1877, 16/3/1885, 7/5/2054 and 9/4/2062 (and, when run at UTC+8, also in 1939, 1947, 2009).
- Can chi (sexagenary cycle) names, auspicious hours (*giờ hoàng đạo*) and converting back from lunar to solar match on every day.

## 5. The Lịch âm (Lunar calendar) screen (mini app)

Calendar is a mini app (docs/extension-kinds.en.md §3): the card stays as it is, and there is also a screen of its own, opened from a button at the top of the card, the Mini apps grid, the command palette or a separate window.

```json
"contributes": { "apps": [{ "id": "lunar", "name": { "en": "Lunar calendar", "vi": "Lịch âm" }, "widget": {}, "screen": { "entry": "index.html", "route": "month", "surfaces": ["page", "window"] } }] }
```

- The same `index.html` page; when `host.mode === "panel"`, `main.js` switches to `screen.js` (`LunarScreen.render`), and the card's code (almanac, `invalidate()`, the title bar buttons) does not run. CSS hides the card's blocks and resets `body`, because the screen carries the same `data-variant` as the card.
- Route `month`; with no parameters it opens at today; `openPanel("month", { date: "YYYY-MM-DD" })` opens at a given day. The selected day is kept in the page, not in the route, and is not saved: opening again goes back to today.
- Always shows lunar dates, whatever the card's `lunar` option; follows `firstDay` and `weekNumbers`.
- Holidays are `HOLIDAYS` in `screen.js`, a copy of the "Holidays (VN)" preset (`manifest.presets[0]`), because the page cannot read the manifest; `test/sdk/glyx.calendar.test.mjs` keeps the two copies equal. One of your dates with the same name as a holiday on the same day (with the preset applied) shows only once.
- Day panel: lunar date, leap month, long/short month, can chi of the day/month/year, solar term (and "starts today"), auspicious hours, holidays and your dates, the next mùng 1 (day 1), rằm (day 15) and solar term.
- Date conversion: solar to lunar is the selected day; picking one side fills in the other, except the field being typed in (the solar date field while it has focus, the lunar fields while typing is unfinished). Lunar to solar uses `toSolar` and converts back to check: day 30 of a short month is reported as an error (unlike `lunarDate`, which moves a death anniversary on day 30 to day 29), a leap month can be picked only when that year has exactly that leap month, years within 1800–2199. Below that is the day that lunar date falls on in the next three years (death anniversaries, *ngày giỗ*).
- Adding your own dates (`config.events` is `"quick": true`, `$append`; deleting with `$removeAt` and `$expect`, with Undo) when the host has `config.patch.list`. In a separate window, "Đã thêm" (Added), save errors and Undo show in the screen's `#sc-msg` message line (for about 8 seconds), because `host.toast` draws in the main window; on the dashboard it is still a toast. A lunar date is saved as `L MM-DD` by the ordinary month, even when a day of a leap month is picked, the way death anniversaries are still counted.
- Cost: 43 calls to `describe()` for a month (about 1–4 ms once warm; the first open is slower because of the JIT). The six most recent months are kept in memory; picking another day in the month changes only two cells and the day panel; each minute nothing is drawn, unless a new day starts (the selected day follows today if it is today) or a new hour starts (only the auspicious hours change).
- Keys: arrows for a day/a week, PageUp/PageDown or `[` `]` for a month (Shift: a year, Shift+`[` `]` included, that is `{` `}`), T or Home back to today (arrows and Home act from the month grid only; focus does not fall back to the top of the page when the day panel redraws), F1 lists the keys; T, `[` and `]` can be switched off (option `keys`, on by default) and never act in a field. The month title opens Go to month, a picker the page draws (not `<input type="month">`, which spoke the WebView's language), within 1800–2199; Esc leaves an input and then closes the screen on the dashboard (a separate window closes with its ✕ button). Ctrl, Alt, Meta are left for the command palette.
- Limits: one screen per plugin, following the config of the first Calendar widget running on the pages. With no Calendar widget, the screen still opens, as the app's own instance (`@app:glyx.calendar`, docs/extension-kinds.en.md §3.6; `src/apps.js`, `state.rs` `build_apps`), with the manifest's defaults and what the screen has saved (glyx.yml `apps:`). The app name is `{ en, vi }`; the shell shows it in the UI's language.
