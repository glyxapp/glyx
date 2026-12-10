"""The 600 questions of the driving theory test (Cục CSGT, 2025) for packages/cleon.gplx.

Reads the PDF the Cục Cảnh sát giao thông published (600 câu hỏi dùng cho sát hạch lái xe cơ giới
đường bộ, in use from 1 June 2025 by its letter 2262/CSGT-P5 of 7 May 2025), and writes:

  packages/cleon.gplx/data.js       the questions, their choices and the right one, the chapters,
                                  the 60 critical questions and the 250 (A1, A) and 300 (B1)
  packages/cleon.gplx/img/NNN.webp  the picture of question NNN, for the 318 that have one

How the PDF is laid out (it was exported from Word): "Câu N." in bold, the question in bold, the
choices "1. ...", "2. ..." plain, sometimes two to a row ("1. Biển 1.   3. Biển 1 và biển 3.");
the right choice is underlined, a filled black rectangle at most 2.5 pt high just under its
line; a question's picture sits between the question and its choices. Every question is checked
to have one right choice and choices numbered 1..k.

  py -3.13 -I -X utf8 tools/gplx/build.py <the PDF>

Needs PyMuPDF and Pillow (pip install pymupdf pillow). The PDF: tools/gplx/README.md.
"""
import hashlib
import io
import json
import re
import sys
import unicodedata
from pathlib import Path

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "packages" / "cleon.gplx"
PDF_SHA256 = "7a9505ac9110a316160b403bfe06c119c810724a2834794926df170524dac9bb"

# Its foreword and letter 2262/CSGT-P5 §I.1.
CHAPTERS = [
    ("Quy định chung và quy tắc giao thông đường bộ", 1, 180),
    ("Văn hóa giao thông, đạo đức người lái xe, kỹ năng phòng cháy, chữa cháy và cứu hộ, cứu nạn", 181, 205),
    ("Kỹ thuật lái xe", 206, 263),
    ("Cấu tạo và sửa chữa", 264, 300),
    ("Báo hiệu đường bộ", 301, 485),
    ("Giải thế sa hình và kỹ năng xử lý tình huống giao thông", 486, 600),
]
# Letter 2262/CSGT-P5, Phụ lục III: the 60 questions on a situation of serious danger, one in
# every test; a wrong answer to it fails the test whatever the score ("điểm liệt").
CRITICAL = [19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 30, 32, 34, 35, 47, 48, 52, 53, 55, 58, 63, 64, 65, 66,
            67, 68, 70, 71, 72, 73, 74, 85, 86, 87, 88, 89, 90, 91, 92, 93, 97, 98, 102, 117, 163, 165, 167,
            197, 198, 206, 215, 226, 234, 245, 246, 252, 253, 254, 255, 260]
# Phụ lục I: the 250 for motorcycles, A1 and A (20 of them critical).
POOL_A = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 19, 20, 21, 22, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
          36, 37, 38, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 56, 57, 59, 63, 64, 65, 66, 67, 68,
          69, 70, 71, 72, 73, 74, 75, 76, 77, 80, 81, 87, 88, 90, 91, 92, 93, 94, 96, 97, 98, 99, 100, 102, 103,
          107, 109, 110, 111, 119, 123, 124, 125, 126, 137, 138, 140, 141, 142, 145, 146, 151, 155, 163, 167,
          178, 182, 185, 187, 189, 191, 192, 193, 194, 195, 200, 206, 215, 219, 232, 233, 240, 241, 242, 254,
          255, 257, 258, 259, 260, 261, 303, 304, 305, 306, 307, 313, 314, 315, 317, 318, 322, 323, 324, 325,
          326, 329, 330, 335, 345, 346, 347, 348, 349, 350, 351, 354, 360, 362, 364, 366, 367, 368, 369, 370,
          371, 372, 373, 374, 375, 376, 377, 380, 381, 382, 386, 387, 389, 390, 391, 393, 394, 395, 397, 398,
          400, 401, 411, 412, 413, 415, 419, 422, 427, 430, 431, 432, 433, 434, 435, 437, 438, 439, 440, 441,
          442, 445, 450, 451, 452, 454, 455, 457, 458, 459, 460, 461, 474, 475, 476, 478, 486, 487, 490, 492,
          495, 499, 500, 503, 504, 505, 507, 508, 509, 517, 520, 525, 527, 528, 529, 538, 539, 540, 543, 548,
          553, 556, 559, 560, 562, 565, 567, 568, 583, 592, 600]
CRITICAL_A = [19, 20, 21, 22, 24, 26, 27, 28, 30, 47, 48, 52, 53, 63, 64, 65, 68, 70, 71, 72]
# Phụ lục II: the 300 for B1 (30 of them critical).
POOL_B1 = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 19, 20, 21, 22, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35,
           36, 37, 38, 39, 40, 41, 43, 44, 45, 46, 47, 48, 49, 51, 52, 53, 54, 55, 56, 57, 59, 63, 64, 65, 66, 67,
           68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 80, 81, 82, 87, 88, 89, 90, 91, 92, 93, 94, 96, 97, 98, 99,
           100, 102, 103, 107, 108, 109, 110, 111, 119, 123, 124, 125, 126, 137, 138, 139, 140, 141, 142, 145,
           146, 151, 155, 157, 162, 163, 165, 166, 167, 178, 182, 185, 187, 189, 191, 192, 193, 194, 195, 200,
           206, 215, 219, 232, 233, 240, 241, 242, 254, 255, 257, 258, 259, 260, 261, 266, 285, 303, 304, 305,
           306, 307, 313, 314, 315, 317, 318, 322, 323, 324, 325, 326, 329, 330, 332, 333, 334, 335, 344, 345,
           346, 347, 348, 349, 350, 351, 354, 355, 360, 361, 362, 364, 366, 367, 368, 369, 370, 371, 372, 373,
           374, 375, 376, 377, 380, 381, 382, 383, 384, 385, 386, 387, 388, 389, 390, 391, 392, 393, 394, 395,
           396, 397, 398, 400, 401, 402, 405, 406, 407, 408, 409, 410, 411, 412, 413, 415, 416, 418, 419, 420,
           421, 422, 423, 424, 425, 426, 427, 430, 431, 432, 433, 434, 435, 436, 437, 438, 439, 440, 441, 442,
           443, 445, 446, 450, 451, 452, 454, 455, 456, 457, 458, 459, 460, 461, 474, 475, 476, 477, 478, 479,
           480, 481, 482, 483, 485, 486, 487, 490, 492, 495, 499, 500, 503, 504, 505, 507, 508, 509, 517, 520,
           525, 527, 528, 529, 538, 539, 540, 543, 548, 553, 556, 559, 560, 562, 565, 567, 568, 583, 592, 600]
CRITICAL_B1 = [19, 20, 21, 22, 24, 26, 27, 28, 30, 47, 48, 52, 53, 63, 64, 65, 68, 70, 71, 72, 73, 74, 87, 89,
               90, 91, 92, 215, 254, 255]

RE_Q = re.compile(r"^Câu\s+(\d+)\s*[.:]\s*(.*)$")  # question 507 is "Câu 507:"
RE_OPT = re.compile(r"^([1-4])\s*\.\s*(.*)$")
RE_OPT_WORD = re.compile(r"^[1-4]\.$")
# A syllable the PDF splits before its vowel, joined again; found by looking for a run of
# consonants alone followed by a vowel, each checked by hand ("hạng B" and the like are not).
FIXES = {"b ộ": "bộ"}
# Pictures: drawn from the PDF at 2.5x, then at most 640 px wide and twice their width on the
# page, as WebP: some 2.6 MB for the 318.
ZOOM, MAX_W, QUALITY = 2.5, 640, 62


def nfc(s):
    return unicodedata.normalize("NFC", s)


def fix(s):
    s = re.sub(r"\s+", " ", s).strip()
    for a, b in FIXES.items():
        s = s.replace(f" {a} ", f" {b} ")
    return s


def rows_of(page):
    """Lines sharing a baseline joined into one row (a letter with its mark is sometimes a line of its own)."""
    lines = []
    for b in page.get_text("dict")["blocks"]:
        for l in b.get("lines", []):
            spans = [s for s in l["spans"] if s["text"].strip()]
            if not spans:
                continue
            lines.append({
                "x0": l["bbox"][0], "y0": l["bbox"][1], "x1": l["bbox"][2], "y1": l["bbox"][3],
                "base": spans[0]["origin"][1],
                "spans": [(nfc(s["text"]), s["bbox"][0], s["bbox"][2], bool(s["flags"] & 16)) for s in spans],
            })
    lines.sort(key=lambda r: (round(r["base"]), r["x0"]))
    rows = []
    for ln in lines:
        if rows and abs(rows[-1]["base"] - ln["base"]) < 3:
            r = rows[-1]
            r["spans"] += ln["spans"]
            r["x0"], r["x1"] = min(r["x0"], ln["x0"]), max(r["x1"], ln["x1"])
            r["y0"], r["y1"] = min(r["y0"], ln["y0"]), max(r["y1"], ln["y1"])
        else:
            rows.append(dict(ln))
    for r in rows:
        r["spans"].sort(key=lambda s: s[1])
        text, last = "", None
        for t, x0, x1, _ in r["spans"]:
            if last is not None and x0 - last > 1.5 and not text.endswith(" ") and not t.startswith(" "):
                text += " "
            text += t
            last = x1
        r["text"] = re.sub(r"\s+", " ", text).strip()
        r["bold"] = r["spans"][0][3]
        r["rect"] = pymupdf.Rect(r["x0"], r["y0"], r["x1"], r["y1"])
    return rows


def rules_of(page):
    out = []
    for d in page.get_drawings():
        r, fill = d["rect"], d.get("fill")
        if fill is not None and max(fill) < 0.2 and r.height <= 2.5 and r.width > 3:
            out.append(r)
    return out


def underlined(rect, rules):
    return any(rect.y1 - 4 <= u.y0 <= rect.y1 + 4 and min(u.x1, rect.x1) - max(u.x0, rect.x0) > 3 for u in rules)


def split_choices(page, row):
    """A row holding several choices -> [(n, text, rect)], cut where a word "N." starts after a gap."""
    cy = (row["y0"] + row["y1"]) / 2
    words = sorted((w for w in page.get_text("words") if abs((w[1] + w[3]) / 2 - cy) < 4), key=lambda w: w[0])
    starts = [i for i, w in enumerate(words) if RE_OPT_WORD.match(nfc(w[4])) and (i == 0 or w[0] - words[i - 1][2] > 12)]
    out = []
    for k, i in enumerate(starts):
        j = starts[k + 1] if k + 1 < len(starts) else len(words)
        seg = words[i:j]
        x1 = words[j][0] - 1 if j < len(words) else row["x1"]
        out.append((int(nfc(seg[0][4])[0]), " ".join(nfc(w[4]) for w in seg[1:]), pymupdf.Rect(seg[0][0], row["y0"], x1, row["y1"])))
    return out


def read(doc):
    qs, cur = [], None
    for pno, page in enumerate(doc):
        h = page.rect.height
        rules = rules_of(page)
        pics = [pymupdf.Rect(i["bbox"]) for i in page.get_image_info()]
        items = [(r["y0"], "row", r) for r in rows_of(page)] + [(p.y0, "pic", p) for p in pics if p.width > 15 and p.height > 15]
        for _, kind, it in sorted(items, key=lambda x: x[0]):
            if kind == "pic":
                if cur is not None:
                    cur["pics"].append((pno, it))
                continue
            t = it["text"]
            if (it["y1"] < 60 or it["y0"] > h - 50) and re.fullmatch(r"\d+", t):
                continue  # the page's number
            if t.startswith("CHƯƠNG"):
                continue
            m = RE_Q.match(t)
            if m and it["bold"]:
                cur = {"n": int(m.group(1)), "q": m.group(2), "choices": {}, "right": [], "pics": [], "last": 0}
                qs.append(cur)
                continue
            if cur is None:
                continue  # the cover, the authors, the foreword
            m = RE_OPT.match(t)
            if m and not it["bold"] and int(m.group(1)) not in cur["choices"] and (cur["choices"] or m.group(1) == "1"):
                parts = split_choices(page, it)
                if len(parts) <= 1:
                    parts = [(int(m.group(1)), m.group(2), it["rect"])]
                for n, text, rect in parts:
                    cur["choices"][n] = text
                    cur["last"] = n
                    if underlined(rect, rules):
                        cur["right"].append(n)
            elif cur["choices"]:
                n = cur["last"]
                cur["choices"][n] += " " + t
                if underlined(it["rect"], rules) and n not in cur["right"]:
                    cur["right"].append(n)
            else:
                cur["q"] += " " + t
    return qs


def picture(doc, q):
    """The union of the question's picture rectangles on the page holding most of them, as WebP."""
    pno = max({p for p, _ in q["pics"]}, key=lambda p: sum(r.get_area() for pp, r in q["pics"] if pp == p))
    box = pymupdf.Rect()
    for pp, r in q["pics"]:
        if pp == pno:
            box |= r
    pix = doc[pno].get_pixmap(matrix=pymupdf.Matrix(ZOOM, ZOOM), clip=box, alpha=False)
    im = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
    w = min(MAX_W, round(box.width * 2))
    if im.width > w:
        im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=QUALITY, method=6)
    return out.getvalue(), im.size


def check(qs):
    assert [q["n"] for q in qs] == list(range(1, 601)), "questions 1 to 600, in order"
    for q in qs:
        keys = sorted(q["choices"])
        assert keys == list(range(1, len(keys) + 1)) and len(keys) >= 2, f"question {q['n']}: choices {keys}"
        assert len(q["right"]) == 1, f"question {q['n']}: right choices {q['right']}"
    for name, pool, crit, size, ncrit in [("A1, A", POOL_A, CRITICAL_A, 250, 20), ("B1", POOL_B1, CRITICAL_B1, 300, 30)]:
        assert len(set(pool)) == size and len(set(crit)) == ncrit, name
        # The pool's own critical ones: the others of the 60 it holds are plain questions there.
        assert set(crit) <= set(pool) and set(crit) <= set(CRITICAL), name
    assert len(set(CRITICAL)) == 60
    assert [b - a + 1 for _, a, b in CHAPTERS] == [180, 25, 58, 37, 185, 115]


def main(pdf):
    data = Path(pdf).read_bytes()
    if hashlib.sha256(data).hexdigest() != PDF_SHA256:
        sys.exit(f"{pdf} is not the PDF this was made from (SHA-256 {PDF_SHA256}); see tools/gplx/README.md")
    doc = pymupdf.open(stream=data, filetype="pdf")
    qs = read(doc)
    check(qs)
    img = OUT / "img"
    img.mkdir(parents=True, exist_ok=True)
    for old in img.glob("*.webp"):
        old.unlink()
    rows, total = [], 0
    for q in qs:
        row = [fix(q["q"]), [fix(q["choices"][k]) for k in sorted(q["choices"])], q["right"][0]]
        if q["pics"]:
            webp, (w, h) = picture(doc, q)
            (img / f"{q['n']:03d}.webp").write_bytes(webp)
            total += len(webp)
            row.append([w, h])
        rows.append(row)
    js = (
        "// The 600 questions of the driving theory test (Cục Cảnh sát giao thông, 2025), made by\n"
        "// tools/gplx/build.py from the Cục's PDF; do not edit by hand. A question is\n"
        "// [text, choices, the right choice (1-based), [width, height] of img/NNN.webp when it has one];\n"
        "// question n is q[n - 1]. pools: the questions of a smaller test, and its own critical ones.\n"
        "const GPLX_DATA = " + json.dumps({
            "chapters": [[t, a, b] for t, a, b in CHAPTERS],
            "critical": CRITICAL,
            "pools": {"A": [POOL_A, CRITICAL_A], "B1": [POOL_B1, CRITICAL_B1]},
            "q": rows,
        }, ensure_ascii=False, separators=(",", ":")).replace('],["', '],\n["') + ";\n"
    )
    (OUT / "data.js").write_text(js, encoding="utf-8")
    print(f"{len(rows)} questions, {sum(1 for r in rows if len(r) > 3)} pictures ({total / 1e6:.2f} MB), data.js {len(js.encode()) / 1e3:.0f} KB")


if __name__ == "__main__":
    main(sys.argv[1])
