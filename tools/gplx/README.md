# tools/gplx

Makes `packages/cleon.gplx/data.js` and `packages/cleon.gplx/img/` (the Driving theory app) from the
600 questions the Cục Cảnh sát giao thông (Bộ Công an) published for the driving theory test,
in use from 1 June 2025.

## Sources

| What | Where | SHA-256 |
|---|---|---|
| *600 câu hỏi dùng cho sát hạch lái xe cơ giới đường bộ*, Cục CSGT, Hà Nội 2025 (186 pages; the right choice is underlined) | as published by a driving school: `https://hoclaixehcm.vn/pdf/600-cau-hoi-thi-ly-thuyet-lai-xe_hoclaixehcm.vn.pdf` | `7a9505ac9110a316160b403bfe06c119c810724a2834794926df170524dac9bb` |
| Letter 2262/CSGT-P5 of 7 May 2025: the chapters, the tests' make-up for each licence, the 250 questions of A1 and A, the 300 of B1, the 60 critical ones | `https://cdn.thuvienphapluat.vn/phap-luat/2022-2/LVPD/nam-2025/cong-van-2262.pdf` | `dcb0b42473a23af3b006ed07cfd3a728254eb3d5263f6a26d0536c576d69e634` |
| Thông tư 12/2025/TT-BCA, Phụ lục II, III and mục A of Phụ lục IV: the minutes and the pass mark of each licence | luatvietnam.vn, the circular's text | |

The letter's lists are typed into `build.py` (`CRITICAL`, `POOL_A`, `POOL_B1` and theirs); the
minutes and pass marks into the app (`packages/cleon.gplx/core.js`, `CLASSES`).

## Make

```
py -3.13 -m pip install pymupdf pillow
py -3.13 -I -X utf8 tools/gplx/build.py <the PDF>
```

It refuses a PDF with another SHA-256. It checks that there are questions 1 to 600, each with
choices numbered from 1 and exactly one underlined; that the 250 and 300 have their sizes and
their critical ones are among the 60.

When it was made (2026-11-29) all 600 right choices and the questions with a picture matched two
other people's readings of the same PDF (on GitHub, without a licence, so used only to compare).
