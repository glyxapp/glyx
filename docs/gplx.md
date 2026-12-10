# Ôn thi GPLX (cleon.gplx)

> Trạng thái: **Đã làm** (2026-11-29) · Code: `packages/cleon.gplx/`, `tools/gplx/build.py` · Test: `test/sdk/cleon.gplx.test.mjs`. · Cài từ Gallery từ 2026-12-10 (§1.1).

Mini app ôn thi lý thuyết lái xe bằng bộ 600 câu hỏi của Cục Cảnh sát giao thông (Bộ Công an), dùng để sát hạch từ 01/6/2025. Một thẻ hỏi từng câu trên dashboard; màn hình của app cho ôn theo chương và theo bộ câu, và thi thử như đề thật của từng hạng.

## 1. Dữ liệu

`tools/gplx/build.py` đọc PDF của Cục (đáp án đúng là ý **gạch chân**) và ghi:

- `packages/cleon.gplx/data.js`: 600 câu `[câu hỏi, các ý, ý đúng (từ 1), [rộng, cao] của hình]`, 6 chương, 60 câu điểm liệt, bộ 250 câu (A1, A) và 300 câu (B1) kèm câu điểm liệt riêng của chúng. 222 KB.
- `packages/cleon.gplx/img/NNN.webp`: hình của 318 câu, cắt từ PDF theo vùng hình của câu, rộng tối đa 640 px, WebP. 2,6 MB.

Script từ chối PDF khác SHA-256 đã ghi, và kiểm: đủ câu 1–600, ý đánh số liên tục từ 1, đúng một ý gạch chân mỗi câu, cỡ các bộ 250/300 và câu điểm liệt của chúng nằm trong 60 câu. Vài chỗ PDF xếp hai ý một dòng (câu 301: "1. Biển 1. 3. Biển 1 và biển 3.") được tách theo vị trí chữ. Lần dựng ngày 2026-11-29: cả 600 đáp án và các câu có hình khớp với hai bản đọc khác của cùng PDF (trên GitHub, không giấy phép, chỉ dùng để so). Nguồn và hash: `tools/gplx/README.md`.

Hình nằm trong package chứ không thành pack (docs/packs.md §3): ai dùng app cũng cần, và phải dùng được khi không có mạng.

### 1.1 Cài từ Gallery, không đi kèm installer

App chỉ dành cho người Việt ôn thi bằng lái, nhưng nặng 3,4 MB, nhất trong các plugin dựng sẵn. Từ 2026-12-10 app là một package trong Gallery (*Gallery › Mini app*, `sources/cleon.gplx` của glyx.org), cài như mọi package khác, qua hộp thoại cài với các quyền (storage, label). Glyx 1.0 có sẵn app với tên `glyx.gplx`; `glyx.*` vẫn chỉ dành cho những gì installer mang theo, nên package tên là `cleon.gplx`, và `plugins::MOVED_OUT` giữ lại những gì người dùng 1.0 đã có:

- `glyx.yml`: widget, tray hay pill ghi `glyx.gplx` được hiểu là `cleon.gplx` (`config::migrate`; file chỉ đổi khi Glyx ghi lại). Shortcut `glyx://app?plugin=glyx.gplx` cũng vậy (`app_launch::open`).
- Dữ liệu: package khai `formerly: ["glyx.gplx"]` và nhận `data/glyx.gplx.json` (câu đã làm, đánh dấu, bài thi thử) ở lần nạp đầu, không hỏi, như plugin dựng sẵn (`backup::adopt_formerly`). Package khác không nhận được `glyx.gplx`: chỉ package có trong `MOVED_OUT`.
- Khi chưa cài, thẻ của app báo chưa được cài và có trong Gallery, kèm dung lượng tải và nút *Cài* (`missing` trong layout, `gallery.js` `offerMissing`).
- Màn chào mừng lần chạy đầu liệt kê các mini app có trong catalog mà chưa cài, mỗi app kèm dung lượng và nút *Thêm* (`welcome.js` `appsSection`).

Câu chữ giữ nguyên như bản của Cục, kể cả vài lỗi chính tả có sẵn ("xuât", câu 269). Chỉ một chỗ PDF tách đôi âm tiết ("đường b ộ", câu 3) được nối lại (`FIXES`).

## 2. Hạng và đề thi

Theo công văn 2262/CSGT-P5 (07/5/2025) và Thông tư 12/2025/TT-BCA (Phụ lục II, III, mục A Phụ lục IV), `core.js` `CLASSES`:

| Hạng | Bộ câu | Đề | Thời gian | Đạt | Số câu theo chương I · II · III · IV · V · VI |
|---|---|---|---|---|---|
| A1 | 250 (20 điểm liệt) | 25 | 19 phút | 21 | 8 · 1 · (III hoặc IV) 1 · 8 · 6 |
| A | 250 (20) | 25 | 19 | 23 | như A1 |
| B1 | 300 (30) | 25 | 19 | 23 | như A1 |
| B | 600 (60) | 30 | 20 | 27 | 8 · 1 · 1 · 1 · 9 · 9 |
| C1 | 600 | 35 | 22 | 32 | 10 · 1 · 2 · 1 · 10 · 10 |
| C | 600 | 40 | 24 | 36 | 10 · 1 · 2 · 1 · 14 · 11 |
| D1, D2, D | 600 | 45 | 26 | 41 | 10 · 1 · 2 · 1 · 16 · 14 |
| BE, C1E, CE, D1E, D2E, DE | 600 | 45 | 26 | 41 | như D |

Cộng thêm **một câu điểm liệt** mỗi đề; sai câu đó là trượt dù đủ điểm. Câu điểm liệt tính theo hạng: với A1, A chỉ 20 câu của Phụ lục I là điểm liệt, các câu khác trong 60 câu mà bộ 250 có (34, 35, 66…) là câu thường; B1 có 30 câu của Phụ lục II.

`makeTest`: một câu trong các câu điểm liệt của hạng, rồi đủ số câu mỗi chương từ các câu còn lại của bộ (không lấy câu điểm liệt), xếp theo số câu. Câu không trả lời tính là sai.

Phần của các hạng kéo rơ moóc (E): công văn 2262 cho cùng cấu trúc đề với D; thời gian và điểm đạt lấy như D vì Phụ lục V, VI của Thông tư 12 chưa đọc được nguyên văn.

Thông tư 12/2025 hết hiệu lực từ 01/7/2026, riêng các điều về sát hạch lý thuyết còn áp dụng tới hết 28/02/2027 (Thông tư 108/2026/TT-BCA). Khi quy định mới về đề thi có hiệu lực thì sửa `CLASSES` (và bộ câu nếu Cục ban hành bộ mới).

## 3. State

| State | Scope, kind, shape | Giá trị |
|---|---|---|
| `answers` | plugin, user, map | `{ [số câu]: { ok, c, w } }`: lần trả lời cuối đúng không, số lần đúng, sai. Ôn tập, thẻ, và các câu đã trả lời của một bài thi thử khi nộp đều ghi vào đây |
| `marked` | plugin, user, set | số các câu đánh dấu |
| `exams` | plugin, state, list, max 50 | bài thi thử đã nộp, mới nhất trước: `{ id, at, cls, qs, picks, right, total, pass, criticalOk, secs, auto }` |
| `exam` | plugin, state, value | bài đang thi `{ cls, qs, picks, start, ends }` hay `null`. Đóng màn hình rồi mở lại thì làm tiếp, đồng hồ vẫn chạy; hết giờ thì tự nộp |
| `prefs` | plugin, state, value | `{ cls, reveal }`: hạng, và *Hiện đáp án* khi ôn. Chưa có `cls` là chưa chọn hạng: màn hình hỏi (thẻ dùng hạng B trong lúc đó) |
| `card` | widget, state, value | `{ n, pick }`: câu trên thẻ và ý đã chọn |

"Đã thuộc" một câu là lần trả lời cuối đúng; "đang sai" là lần cuối sai.

## 4. Màn hình

- **Hạng bằng**: lần đầu mở, màn hình hỏi "Bạn đang ôn thi bằng hạng nào?" bằng các ô lớn chia Mô tô (A1, A, B1) và Ô tô (B, C1, C, D, E): hình xe, hạng, xe được lái, cấu trúc đề, % đã thuộc **của chính hạng đó**. Sau đó chỉ hạng đang ôn hiện, thành một nút ở góc phải tiêu đề (hình xe, "Hạng A1", mô tả ngắn, *Đổi hạng*); bấm thì các ô hiện lại để đổi. Câu đã làm dùng chung giữa các hạng (cùng bộ 600 câu), nên ôn nhiều hạng thì tiến độ mỗi hạng tính trên bộ câu của nó. Đang thi thử thì nút khoá tới khi nộp bài.
- **Ôn tập**, từ trên xuống:
  - Khối tổng quan: vòng % đã thuộc (đúng xanh, đang sai đỏ), đề thi của hạng, bốn số (đã thuộc, đang sai, chưa làm, điểm liệt đã thuộc), *Ôn tiếp* (các câu chưa thuộc, kèm số câu) và *Thi thử*.
  - *Cần ôn trước*: hai thẻ nổi bật, **câu điểm liệt** (thuộc bao nhiêu, vì sao quan trọng, *Ôn ngay*) và **câu đang sai** (*Làm lại*).
  - *Theo chương*: mỗi chương một thẻ, thanh đúng/sai, "Thuộc x/y", số câu đang sai, %.
  - *Bộ câu khác*: một hàng nút có số đếm: đánh dấu, chưa làm, tất cả, trộn ngẫu nhiên.
  - Ô tìm câu nằm trên thanh tab (số câu hoặc từ khoá, gõ không dấu cũng được; Esc xoá); khi có chữ, trang hiện danh sách kết quả, câu có hình có dấu hình.
- **Một phiên ôn**: một câu mỗi lần, chọn là biết đúng sai ngay, lưới số câu bên cạnh (xanh đúng, đỏ sai, chấm đỏ là câu điểm liệt, trừ khi cả bộ là câu điểm liệt). *Hiện đáp án* để đọc lướt: đáp án đúng hiện ngay và không tính là đã làm. Phím: 1–4, ← →, Enter, M.
- **Thi thử**, từ trên xuống:
  - Khối đề thi: hình xe, "Thi thử hạng A1", luật của đề, bốn số (số câu, phút, câu đúng để đạt, câu điểm liệt), *Bắt đầu thi*; dưới là thanh **Đề gồm**: mỗi chương một đoạn dài theo số câu, đoạn đỏ là câu điểm liệt, chú thích tên chương bên dưới.
  - *Kết quả của bạn* (khi đã thi hạng này): mức sẵn sàng theo 5 lần gần nhất (đạt hết và ít nhất 3 lần: *Sẵn sàng đi thi*; đạt từ một nửa: *Gần sẵn sàng*; còn lại *Cần ôn thêm*), bốn số (lần thi, tỉ lệ đạt, điểm trung bình, cao nhất), và biểu đồ cột 20 lần gần nhất (xanh đạt, đỏ trượt, vạch đứt là điểm đạt).
  - *Các lần thi thử*: chọn *Hạng A1* hay *Mọi hạng*; mỗi dòng có dấu đạt/trượt, điểm, ngày, thời gian làm, và lý do trượt (*Sai điểm liệt*, *Thiếu điểm*, *Hết giờ*).
  - Đang thi: đồng hồ đếm ngược (đỏ ở phút cuối), thanh tiến độ câu đã làm, lưới câu, đổi ý được tới khi nộp, không hiện câu nào là điểm liệt (như đề thật); nút hạng khoá.
  - Nộp xong: Đạt / Không đạt với lý do (thiếu điểm hay sai câu điểm liệt, câu số mấy), các chip đúng / sai / bỏ trống / câu điểm liệt, thời gian; xem lại từng câu, *Chỉ xem câu sai*, *Ôn các câu sai*, *Làm đề khác*.
- **Thẻ**: dòng dưới cùng ghi hạng và số câu đã thuộc; một câu của hạng (câu đang sai một nửa số lần, không thì câu chưa làm), chọn là chấm, *Câu khác*; hình chỉ hiện khi thẻ đủ cao, và là phần bị bỏ trước khi thẻ cố định chiều cao không đủ chỗ. Glance: % đã thuộc.

## 5. Chạy thử

```
node tools/plugin-dev/server.mjs plugins/glyx.gplx 5174
node --test test/sdk/glyx.gplx.test.mjs
```
