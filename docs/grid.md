# Lưới ô cho dashboard

> **Cập nhật:** trang không còn cột. Mỗi trang là một lưới 24 ô tự do (36 hoặc 48 nếu trang chọn, §7), widget có `x`, `y`, `cols`, `rows` và Auto/Fixed; ✦ Smart layout xếp theo nội dung. Xem [ui/free-grid-layout.md](ui/free-grid-layout.md) và docs/settings.md §3.6. Phần dưới (số cột, chiều cao hàng, cỡ cửa sổ, quy tắc không cuộn) vẫn đúng; phần nói về cột trang, `span`, masonry và *Even bottoms* là lịch sử.

Mockup: [docs/ui/grid.html](ui/grid.html), mở bằng launch `ui-mockup` (http://localhost:5180/grid.html), có công tắc 8/12/16/24 cột, hàng 72/29 px, và hai bố cục để so; bấm *Hiện lưới* để thấy ô. Phép tính ở 2.1–2.2: `node docs/ui/grid-calc.mjs`.

## 1. Vì sao trang hiện tại so le

Đo trên trang Home, cửa sổ 1282 × 820 px (ảnh chụp ở 125 %):

| Vấn đề | Số đo |
|---|---|
| Ba cột 300 + 650 + 350 px, cộng gap và lề, rộng 1356 px | lớn hơn cửa sổ 74 px: cột phải bị cắt (giá Markets, dòng *Today* của Claude usage) |
| Chiều cao do nội dung quyết định | Clock 245, Focus 185, Timer 214, Claude 162, ChatGPT 132, Markets 293: không có bội số chung, nên mép dưới không bao giờ thẳng hàng |
| *Even bottoms* kéo thẻ cuối mỗi cột | đáy bằng nhau, nhưng phần kéo thêm là nền trống |
| Danh sách có số dòng cố định (`limit`) | RSS 12 tin dạng grid cao gấp đôi màn hình; độ cao widget không liên quan gì tới chỗ nó chiếm |
| Hai widget cùng loại khác cấu trúc | Claude có dòng *Today*, ChatGPT không, nên đặt cạnh nhau là lệch |

Gốc của cả năm điểm: độ rộng tính bằng px cố định, độ cao tính theo nội dung, còn nội dung không biết nó được bao nhiêu chỗ. Kéo giãn sau khi xếp (shelf fill, *Even bottoms*) chỉ che triệu chứng.

## 2. Lưới

**Đề xuất: 24 cột co giãn, hàng 29 px, gap và lề 14 px.** Widget chiếm `w × h` ô; mặc định và các mẫu dùng bội của 2 (tức lưới 12 × 72 px), còn bước lẻ để khi cần.

### 2.1 So số cột

Ở cửa sổ 1282 px (trang Home), gap 14:

| | 8 | 12 | 16 | 24 |
|---|---|---|---|---|
| Ô / bước kéo | 145 / 159 px | 92 / 106 | 65 / 79 | 39 / 53 |
| Độ rộng dùng được (240 px tới nửa trang) | 303, 462, 620 | 303, 409, 514, 620 | 303, 382, 462, 541, 620 | 250, 303, 356, 409, 462, 514, 567, 620 |
| S 300 / M 400 / L 520 (cột hiện nay) | +3 / +62 / −59 | +3 / +9 / −6 | +3 / −18 / +21 | +3 / +9 / −6 |
| Chia đều trang | ½ ¼ | ½ ⅓ ¼ ⅙ | ½ ¼ ⅛ | ½ ⅓ ¼ ⅙ ⅛ |
| Bố cục ¼ ½ ¼ | đúng | đúng | đúng | đúng |
| Bố cục 3 · 5 · 4 phần 12, System + Services mỗi cái nửa cột giữa | lệch 8/12 widget | lệch 2 (nửa của 5 cột) | lệch 8/12 | đúng |

Đọc bảng:

- **8 thô** đúng như cảm giác: giữa 303 và 462 không có gì, M 400 và L 520 lệch 60 px, không chia được ba.
- **16 bị loại:** không có ⅓, nên bố cục ba cột đều hay 3 · 5 · 4 đều không đặt được; thêm cột mà không thêm phân số hữu ích nào.
- **12** khớp S/M/L trong ±9 px, có ½ ⅓ ¼ ⅙. Chỗ hụt duy nhất là chia đôi một vùng lẻ (nửa của 5 cột), và bước kéo 106 px.
- **24** chứa trọn 12 (mọi bố cục 12 cột là bố cục 24 cột với số nhân đôi), thêm các nửa bước (356, 462, 567) và chia đôi được mọi vùng. Bước kéo 53 px.

Lưới mịn không tốn chỗ: gap chỉ xuất hiện giữa hai widget, không giữa hai ô của cùng một widget. Widget 6/24 rộng đúng bằng 3/12 (303 px ở 1282) ở mọi cỡ cửa sổ. Cái giá của 24 chỉ là ô 1–4 quá hẹp để dùng (39–198 px), nên độ rộng tối thiểu là 5 ô (250 px ở 1282; ở 1100 là 216 px, vẫn trên mức 120 px của SDK) và trình sửa không cho kéo hẹp hơn.

### 2.2 So chiều cao hàng

Gap 14 giữ nguyên; bước = hàng + 14. Sai lệch so với chiều cao nội dung đo được (Clock 245, Focus 185, Timer 214, Claude 162, ChatGPT 132, Markets 293, System 150, Services 120):

| Hàng | Bước | Sai lệch trung bình | Ghi chú |
|---|---|---|---|
| 72 | 86 | 21 px | Focus −27, Timer +30, Markets +37, Services +38 |
| 36 | 50 | 12 px | không khớp với 72: hai hàng 36 là 86, không phải 72 |
| 29 | 43 | 9 px | **hai hàng 29 + gap = đúng một hàng 72**, nên vẫn giữ nhịp 86 px khi dùng số chẵn |
| 22 | 36 | 11 px | mịn hơn mà không khớp hơn |

Hàng 29 là nửa hàng 72, cùng quan hệ như 24 cột với 12: lưới thô vẫn nằm trong nó.

| h | 4 | 5 | 6 | 8 | 10 | 12 | 16 |
|---|---|---|---|---|---|---|---|
| px | 158 | 201 | 244 | 330 | 416 | 502 | 674 |

### 2.3 Cỡ cửa sổ

- Ô co giãn: `ô = (W − 28 − 23 × 14) / 24`. 1282 → 39 px, 1600 → 52, 1920 → 65. Widget 6 ô: 303, 382, 463 px.
- **Hàng giữ tỉ lệ với ô** (`grid.js fitRow`). Trước đây hàng luôn 29 px. Khi cửa sổ rộng ra thì ô dẹt lại: ở 2560 px, một widget 3×2 rộng 304 px, bằng một widget 6×2 ở 1282. Nay bước hàng bằng bước ô × 43/53, tức tỉ lệ ở 1282 px, nên 3×2, 3×4, 6×4 giữ đúng hình. Hai giới hạn:
  - 16 hàng không bao giờ cao quá vùng dashboard.
  - Hàng không bao giờ thấp hơn 29 px.
  - Cửa sổ chỉ cao hơn tỉ lệ đó một chút (tối đa 20%, `STRETCH`): hàng giãn cho 16 hàng chạm đáy, thay vì chừa một dải trống dưới grid. Ví dụ cửa sổ 1280 × 791: hàng 31,75 px thay vì 29 px (cao hơn 7%). Trước đây giới hạn là 15%, nên cửa sổ mặc định 1282 × 822 (dashboard khoảng 777 px, cao hơn 16%) giữ hàng 29 px và chừa một dải trống cao chừng một hàng rưỡi. Cửa sổ cao hơn nhiều thì hàng vẫn theo tỉ lệ, để các hình không bị kéo dãn.

  Ở chế độ một cột (tray, cửa sổ hẹp), hàng vẫn 29 px. Chiều cao `height` (px) cũ vẫn đổi ra hàng theo 29 px, để số hàng của widget không đổi theo cỡ cửa sổ.

  | Cửa sổ (px logic, đã trừ thanh tác vụ) | Ô | Hàng | Bước hàng / bước ô | 6×4 | Số hàng vừa màn hình |
  |---|---|---|---|---|---|
  | 1280 × 820, mặc định | 39 | 29 | 0,82 | 303 × 158 | 17 |
  | FHD 100 %, phóng to (1920 × 1032) | 65 | 46 | 0,76 | 463 × 226 | 16 |
  | FHD 125 %, phóng to (1536 × 824) | 49 | 33 | 0,74 | 367 × 174 | 16 |
  | FHD 150 %, phóng to (1280 × 688) | 39 | 29 | 0,82 | 303 × 158 | **14** |
  | QHD 100 % hay 4K 150 %, phóng to (2560 × 1392) | 92 | 69 | 0,78 | 623 × 318 | 16 |
  | Ultrawide 3440 × 1392, phóng to | 129 | 69 | **0,58** | 843 × 318 | 16 |

  Ở mọi màn hình 16:9, ở mọi tỉ lệ phóng (scaling), tỉ lệ giữ trong khoảng 0,74–0,82, và khi phóng to thì 16 hàng vừa đúng màn hình. Còn hai trường hợp lệch: màn hình thấp (FHD 150 %: chỉ 14 hàng, vì hàng không xuống dưới 29 px) và ultrawide (hàng chạm trần màn hình nên ô vẫn dẹt). Nội dung widget không phóng to theo ô, nên ô lớn hơn thì widget thoáng hơn.
- Màn hình 820 px chứa đúng 16 hàng (674 px). Trang Home đề xuất (5) kết thúc mọi cột ở hàng 16.
- Cửa sổ hẹp tới mức một cột trang còn dưới 220 px: mọi widget xếp chồng thành một cột, theo thứ tự cột. (Bản đầu chia đôi số ô ở 12 cột, nhưng ô rộng gấp đôi nên cột vẫn hẹp như cũ; thử ở 700 px thì Calendar bị cắt 78 px, nên bỏ.)

### 2.4 Thử lại

Bảng 2.1 và 2.2 là output của `node docs/ui/grid-calc.mjs` (rộng `k·ô + (k−1)·14`, cao `h·hàng + (h−1)·14`). Mockup đếm widget bị lệch và đo tràn nội dung ở mọi tổ hợp 8/12/16/24 × 72/29: không widget nào tràn; chỉ số widget lệch khác nhau như bảng.

## 3. Quy tắc cho nội dung widget

Mỗi widget nhận kích thước ô từ host (`html[data-size="6x6"]`, biến `--cols`, `--rows`, `host.onSize`) và có bố cục riêng cho từng kích thước nó hỗ trợ. Widget không đặt `rows` vẫn co theo nội dung, làm tròn lên số hàng vừa nó.

1. **Thân luôn đầy ô.** Header cao 30 px cố định; thân là `flex:1`. Các khối trong thân dùng `justify-content:space-between` hoặc một vùng co giãn (ảnh, biểu đồ, vòng đếm), không bao giờ dồn lên trên rồi để trống phía dưới.
2. **Danh sách tự tính số dòng.** RSS, Markets, Monitor, Todo, Releases, Hacker News, Bookmarks: số dòng mỗi trang = `floor(chiều cao thân / cao một dòng)`. `limit` thành giới hạn trên, không phải số dòng hiển thị. Thừa dưới một dòng thì chia đều vào khoảng cách các dòng.
3. **Phần tử chính co theo ô.** Giờ, vòng đếm, nhiệt độ, ngày âm lịch dùng `clamp()` theo `--rows`: 6×4 nhỏ, 6×6 vừa, 12×6 lớn. Ô rộng hơn thì thêm cột thông tin (múi giờ sang phải, dự báo 7 ngày), không kéo giãn cái đang có.
4. **Cùng loại thì cùng cấu trúc.** Claude và ChatGPT usage có cùng các dòng (gói, 5h, 7d, Today), để hai widget đặt cạnh nhau thẳng từng dòng.
5. **Kiểu chữ chỉ có bốn cỡ:** hiển thị (giờ, nhiệt độ: 24–64 px, weight 300), tiêu đề 15/600, thân 13.5, phụ 12 (`--faint`). Lề trong 14 px hai bên, 12 px dưới.

## 4. Kích thước cho từng widget

Đơn vị: ô của lưới 24 × 29 px. Ở 1282 px: rộng 5 = 250, 6 = 303, 8 = 409, 12 = 620; cao 2 = 72, 3 = 115, 4 = 158, 6 = 244, 8 = 330, 12 = 502.

### 4.1 Không bao giờ cuộn

Widget không có thanh cuộn ở bất kỳ kích thước nào (`glyx-sdk.css`: `html{overflow:hidden}`). Để nội dung không bị cắt, mỗi plugin khai báo trong manifest:

```json
"size": { "defaultHeight": 360, "min": "5x4", "max": "24x40", "adaptive": true },
"variants": { "grid": { "label": "Grid", "size": { "min": "8x8", "max": "24x40" } } }
```

- `min` / `max`: `"<ô>x<hàng>"`, kích thước nhỏ nhất và lớn nhất mà plugin còn bày được nội dung đủ ý. Variant có thể đặt riêng (`variants.<tên>.size`). Không khai báo thì là 5×2 tới 24×60. Rust kiểm tra định dạng và `min ≤ max` khi tìm thấy plugin (`plugins.rs check_extras`).
- `adaptive`: plugin tự thu nội dung lại khi thấp hơn nội dung (bớt dòng, chia trang). Không có cờ này, host **không bao giờ** cho widget thấp hơn nội dung của nó, dù người dùng kéo hay ghi `rows` nhỏ hơn: không có gì bị cắt.
- `default`: kích thước khi mới thêm, và với widget `adaptive` chưa đặt `rows`, là chiều cao tối đa: phần còn lại sang trang. Nhờ vậy một nguồn tin dài không kéo cả trang dài ra (RSS 12×10, Hacker News 8×10, Markets 6×10, Releases / Todo / Bookmarks / Monitor 6×8).

Trang của plugin cao đúng bằng khung (`body{min-height:100vh}`), các khối xếp từ trên. Phần thừa do làm tròn lên theo hàng (tối đa 42 px) nằm dưới cùng, trừ khi plugin gắn `data-bottom` cho một dòng kiểu footer (tổng, "checked …"): dòng đó xuống sát đáy thẻ, phần thừa nằm phía trên nó, và footer của các widget cạnh nhau thẳng hàng. Đã thử dàn đều mọi khối (`space-between`) nhưng tạo khe lạ giữa các khối (Clock), nên bỏ. Chiều cao báo cho host là tổng các khối (không tính margin tự động của `data-bottom`, nếu tính thì widget cao lên mãi), và SDK theo dõi từng khối chứ không phải `body`, để báo cả khi nội dung thấp đi.

> Lịch sử: *Even bottoms* đã bỏ cùng các cột trang, và `masonry.js` không còn (widget-sizes.md §4.7). Trang giờ là lưới tự do: thẻ không chồng nhau, thẻ cản đường dời xuống, chỗ trống được lấp bằng ✦ Smart layout. Đoạn dưới mô tả bản cũ.

*Even bottoms* (`masonry.js growToLine`, rồi `alignBottoms`): cột nào kết thúc sớm thì số hàng còn thiếu được dồn cho một widget trong cột **còn nội dung chưa hiện hết** (danh sách bị bớt dòng, tin đang chia trang) và không bị người dùng cố định chiều cao, ở bất kỳ vị trí nào trong cột; các widget bên dưới dịch xuống. Widget đó được báo `fixed` và lấp phần thêm bằng nội dung (RSS hiện thêm hàng tin). Cột không có widget như vậy thì thẻ cuối được kéo dài, phần thêm nằm trên footer `data-bottom` của nó. Thử trên trang Home: Tech news từ 10 lên 17 hàng (thêm hai hàng tin), cột phải kéo Calendar thêm 1 hàng, cả bốn cột kết thúc ở hàng 27; trình sửa bố cục cho cùng kết quả. Lần đầu chỉ kéo thẻ cuối thì cột giữa (System + Weather) dôi ra khoảng 300 px nền trống; lần hai dồn cho widget `adaptive` bất kỳ thì Claude usage (không có gì để hiện thêm) nhận hàng thừa, nên giờ chỉ chọn widget còn nội dung.

Host áp giới hạn ở mọi nơi đổi kích thước: kéo mép dưới trên dashboard, kéo trong Edit layout (cả độ rộng, không hẹp hơn `min`), ô *Height* trong Settings (min/max của input là giới hạn của widget). Số hàng một widget nhận (`grid.js effectiveRows`): `rows` đã đặt hoặc số hàng vừa nội dung, kẹp vào `[min, max]`; với plugin không `adaptive`, không ít hơn số hàng vừa nội dung.

Widget `adaptive` thấp hơn nội dung được báo `fixed` (SDK `host.size.fixed`, `html[data-fixed]`) và tự xếp vào khung:

- **Danh sách:** gắn `data-fit` lên phần tử chứa (`<ul data-fit>`). Khi `fixed`, SDK ẩn dần các mục cuối (`data-cut`) tới khi cả trang vừa khung, kể cả phần footer sau danh sách; mỗi danh sách giữ ít nhất một mục, danh sách cuối trang nhường trước. Chạy lại khi khung đổi cỡ và khi plugin vẽ lại danh sách; `host.fit()` để gọi tay.
- **RSS:** chia trang theo số tin vừa khung, không theo `limit`; mọi tin đều tới được bằng bộ chuyển trang ở trên, thanh dưới ẩn đi. List và Headlines thêm tin tới khi đầy (`fitPages`). Grid tính trước số hàng thẻ vừa khung (thẻ ít nhất 150 px), rồi các hàng chia đều chiều cao và ảnh co giãn (`object-fit: cover`) để lấp: cách "thêm tới khi đầy" để lại nửa khung trống khi tin kế tiếp có ảnh (thẻ có ảnh cao 280 px).
- Trong lúc widget bị thu nhỏ, host chỉ nhận chiều cao nội dung khi nó **tăng**, nếu không widget sẽ nở ra, tràn, rồi co lại thành vòng lặp.

### 4.2 Giới hạn từng widget

> Mục 4.2 và 4.3 sẽ được thay bằng các bậc cỡ trong [widget-sizes.md](widget-sizes.md) (tiny → gigantic, chiều cao 2/4/8/16 để các cột tự khớp với dải 24 × 16).

Chọn theo chiều cao nội dung đo được (mục 1) và phần cốt lõi phải còn ở kích thước nhỏ nhất. Bề ngang tối đa thường là cả lưới, vì nội dung co giãn ngang được; bề cao tối đa là mức mà nội dung còn lấp được, quá nữa chỉ còn khoảng trống.

| Widget | Min | Max | Adaptive | Ở kích thước nhỏ nhất | Ghi chú |
|---|---|---|---|---|---|
| Clock (digital) | 5×4 | 12×10 | có (múi giờ) | giờ, ngày, tuần; múi giờ bị bớt từ dưới lên | compact 5×2–12×4 (một dòng); analog 5×4–12×10 |
| Timer | 5×4 | 12×8 | không | vòng đếm + nút | stopwatch tới 12×14 (danh sách lap) |
| Claude / ChatGPT usage | 5×3 | 12×8 | có (dòng Today) | gói, thanh 5h và 7d | |
| Markets | 5×3 | 24×24 | có | 1 mã (tên, sparkline, giá) | cards từ 8×4 |
| RSS list | 5×4 | 24×40 | có (chia trang) | 2 tin + thanh trên | grid từ 8×8, headlines từ 5×3 |
| Hacker News | 5×4 | 24×40 | có | tab + 2 tin | |
| Releases | 5×3 | 24×30 | có | 1 bản phát hành | |
| Todo | 5×3 | 12×30 | có | ô nhập + 1 việc | |
| Bookmarks | 5×2 | 24×20 | có (theo nhóm) | 1 nhóm | |
| Monitor | 5×3 | 12×20 | có | 1 dịch vụ + tóm tắt | |
| System | 5×4 | 12×10 | không | CPU, RAM, ổ đĩa | |
| Keys | 5×4 | 24×10 | không | số phím hôm nay | week từ 8×4 |
| Calendar | 5×4 | 24×14 | không | | month 6×7–12×14 (6 tuần + tên tháng), week 8×4–24×8, day 5×4–8×10 |
| Weather | 5×2 | 24×12 | không | | full 6×6–24×12, week 8×4–24×8, compact 5×2–12×4 |

Widget không `adaptive` ở trên giữ đúng nội dung của nó (host không cho thấp hơn); phần bố cục riêng cho từng cỡ trong bảng 4.3 là bước tiếp theo, làm cho từng plugin.

### 4.3 Bố cục theo kích thước (đề xuất cho từng plugin)

| Widget | Kích thước (w×h) | Nội dung theo kích thước |
|---|---|---|
| Clock | 6×2, 6×4, **6×6**, 12×6 | 6×2: giờ + ngày một dòng. 6×4: giờ, ngày, 1 múi giờ. 6×6: tới 3 múi. 12×6: giờ 64 px bên trái, múi giờ thành cột bên phải |
| Timer (cả 3 kiểu) | 6×2, 6×4, **6×5** | 6×2: số + Start. 6×4: vòng 100 px + tên, vòng, nút (Reset thành icon). 6×5: vòng 116 px, thêm preset 3×2 (ô "…" để nhập phút) |
| Claude / ChatGPT usage | 6×2, **6×4**, 8×4 | 6×2: tên + thanh 5h + hai con số. 6×4: gói, 5h, 7d, Today chia đều. 8×4: thêm thời điểm reset bên phải mỗi thanh |
| Markets | 6×6, **6×8**, 8×8, 12×8 (cards) | Số mã = số dòng vừa ô (6×8: 4 mã). Dòng: tên/mã, sparkline, giá + %; 8 ô thì sparkline dài hơn |
| RSS list | 6×8, **8×12**, 12×12 | Số tin mỗi trang tự tính (8×12 có ảnh: khoảng 7) |
| RSS grid | **12×12**, 18×12 | 12×12: tin chính + 2 tin nhỏ; 18×12: tin chính + 4 tin nhỏ |
| RSS headlines | 6×6, **6×8**, 6×12 | Mỗi dòng 30 px; 6×8 khoảng 9 tin |
| System | **6×4**, 6×6 (graph), 12×4 | 6×4: CPU, Memory, Disk; 6×6: thêm đồ thị 60 giây; 12×4: ba đồng hồ nằm ngang |
| Monitor | **6×4**, 6×8 | Số dịch vụ = số dòng vừa ô, dòng cuối là "2 / 2 up" |
| Calendar month | 6×7, **6×8**, 12×8 | 6×7: chỉ ngày; 6×8: thêm ngày âm; 12×8: thêm danh sách sự kiện bên phải |
| Calendar day (Lịch âm) | 6×4, **6×8** | 6×4: ngày dương + ngày âm; 6×8: thêm can chi và sự kiện sắp tới có đếm ngược |
| Weather | 6×2, 6×6, **12×8** | 6×2: icon, nhiệt độ, nơi. 6×6: hiện tại + 5 giờ + 4 ngày. 12×8: hiện tại + 8 giờ + 7 ngày |
| Todo, Bookmarks, Releases, Hacker News | 6×6, **6×8**, 12×8 | Danh sách theo rule 2 |
| Keys | **6×4**, 12×6 | 6×4: hôm nay + so với hôm qua; 12×6: biểu đồ theo giờ |

## 5. Trang Home theo lưới

Hai bố cục trong mockup, cùng 16 hàng cho màn hình đầu và 8 hàng bên dưới:

| Cột | ¼ ½ ¼ (6 · 12 · 6) | 3 · 5 · 4 phần 12 (6 · 10 · 8) |
|---|---|---|
| A | Clock 6×6, Focus 6×5, Timer 6×5; Lịch âm 6×8 | như bên trái |
| B | Tech news 12×12, System 6×4 + Services 6×4; Weather 12×8 | Tech news 10×12, System 5×4 + Services 5×4; Weather 10×8 |
| C | Claude 6×4, ChatGPT 6×4, Markets 6×8; Calendar 6×8 | cùng widget, rộng 8 (409 px): Markets đủ chỗ cho giá đầy đủ |

## 6. Đã làm

- **Config** (`config.rs`, `state.rs`): cột trang có `size` là số ô 1–24, hoặc `small` / `medium` / `large` (6 / 8 / 10), `full`; số px cũ (160–1600) được đọc như số ô nó chiếm ở cửa sổ 1282 px. Widget có `rows` (2–60) thay cho `height` và `cols` (5–24) thay cho `width`; `height` / `width` px cũ vẫn đọc được (`grid.js pxToRows`, `pxToCells`), và mọi chỗ ghi (kéo, Edit layout, Settings) ghi `rows` / `cols` rồi bỏ field cũ.
- **Xếp** (`main.js relayout`): CSS grid 24 cột, hàng 29 px. Mỗi widget đặt ở `x`, `y` của nó trong `glyx.yml` (không có thì vào chỗ đầu tiên vừa), rộng `cols`, cao `rows` hay theo nội dung, dời xuống thay vì chồng lên nhau (`ownPlaces`, `src/smart-layout.js` `placeAll`); trang *Fit screen* dùng chỗ của Smart layout. Mọi mép nằm trên đường lưới. Widget 6 ô hẹp hơn 220 px (`page-grid.js MIN_COLUMN_PX`) thì cả trang xếp chồng theo thứ tự đọc. (Bản trước: `pack()` của `masonry.js` theo cột trang, *Even bottoms*, hàng widget hẹp; đã bỏ.)
- **SDK:** `host.size` (`{ cols, rows, fixed }`), `host.onSize`, `html[data-size]`, `--cols`, `--rows`; `data-fit` và `host.fit()` (4.1).
- **Manifest:** `size.min`, `size.max`, `size.adaptive`, `size.default`, `variants.<tên>.size` (4.1, 4.2).
- **Plugin:** RSS chia trang theo khung; danh sách của Markets, Hacker News, Releases, Todo, Bookmarks, Monitor, múi giờ của Clock, dòng Today của Claude/ChatGPT usage dùng `data-fit`.

- **Header chung hàng:** `host.setHeader({ inline: true })` đặt trang của plugin dưới hàng tiêu đề, để thanh công cụ của plugin nằm cùng hàng với tên widget thay vì chiếm một hàng riêng; host báo chỗ tiêu đề kết thúc và chỗ các nút header bắt đầu (`--head-left`, `--head-right`, `html[data-inline]`). RSS dùng cho List, Grid, Headlines.
- **RSS Slides:** variant mới, từng tin một với ảnh lớn phủ kín, nguồn · thời gian và tiêu đề đè lên ảnh, nút ‹ › và một vạch cho mỗi tin; tự chuyển sau 8 giây, dừng khi trỏ chuột vào, phím ← →. Tin có ảnh trước, tin không ảnh trên nền màu nhấn. 8×6 tới 24×16; lấp khung khi cố định, 16:9 khi tự động.
- **WebView2:** iframe trong suốt hoàn toàn giữ lại điểm ảnh cũ khi nội dung co lại (thấy như vệt thẻ cũ dưới thẻ mới); `glyx-sdk.css` cho `html` một nền gần như trong suốt.

### 6.1 Đã thử trên app thật

App release, WebView2 mở cổng DevTools (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=…`), đo DOM của dashboard và của từng iframe, chụp màn hình qua DevTools, đổi kích thước cửa sổ thật 1294, 1500, 1000, 700, 520 px rồi về lại. Ở mọi cỡ: không widget nào tràn hay bị cắt, không thanh cuộn; 700 và 520 px xếp chồng. Slides: ‹ ›, bấm vạch, tự chuyển sau 8 giây đều đúng.

Còn lại: bố cục riêng theo kích thước (4.3) cho từng plugin. Widget đặt cạnh nhau trên một hàng (System + Services) cao bằng nhau, nên widget ngắn hơn có khoảng trống giữa danh sách và footer.

## 7. Lưới 36 và 48 cột

Trên màn hình lớn, 24 cột làm thẻ to ra chứ không thêm chỗ: ở QHD một thẻ 6×4 rộng 623 px, gấp đôi cỡ nó được vẽ cho. Mỗi trang vì vậy chọn được số cột của mình (`grid: 36` hoặc `48` trong `glyx.yml`, không ghi là 24): nút *Lưới* trong Edit layout, cạnh Dynamic / Fit screen. Mockup: [ui/grid-density.html](ui/grid-density.html).

Cỡ một thẻ 6×4 và số hàng vừa màn hình, cửa sổ phóng to ở 100 %:

| Màn hình | 24 cột | 36 cột | 48 cột |
|---|---|---|---|
| FHD (1920) | 463 × 229, 16 hàng | **304 × 158**, 22 hàng | 224 × 158, 22 hàng, khá chật |
| QHD (2560) | 623 × 319, 16 hàng | 410 × 208, 24 hàng | **304 × 158**, 31 hàng |
| 4K (3840) | 943 × 499, 16 hàng | 624 × 328, 24 hàng | 464 × 242, 32 hàng |

- **Thẻ nhỏ lại, chỗ giữ nguyên.** Đổi sang nhiều cột hơn thì mọi widget giữ `x`, `y`, `cols`, `rows`; chỗ trống mở ra bên phải và bên dưới. Widget vẫn rộng tối đa 24 ô, nên plugin không phải đổi gì: cỡ của nó tính bằng px như trước (SDK chọn bố cục theo px).
- **Về ít cột hơn:** nếu có widget không còn chỗ thì trang được xếp lại theo thứ tự đọc, giữ nguyên cỡ (`page-grid.js reflow`). Một bước Undo.
- **Cả profile một lưới.** Lưới khác nhau giữa các trang thì cỡ thẻ nhảy khi đổi tab, nên menu *Lưới* nhắc điều đó và có nút đưa mọi trang của profile về lưới của trang đang sửa. Không để trong Settings: đổi lưới là sửa bố cục, và về ít cột rồi quay lại thì không ra chỗ cũ; trong Edit layout thì xem được từng trang, Undo hay Cancel. Trang của profile khác không bị đụng: có thể là của máy khác, màn hình khác. Trang *Fit screen* không còn vừa thì dashboard xếp lại lúc hiện nó. Trang mới lấy lưới của trang đang mở.
- **Hàng vẫn từ 29 px.** 48 cột ở QHD vì vậy được 31 hàng chứ không phải 32. Thấp hơn nữa thì thẻ 4 hàng xuống dưới ngưỡng 156 px của SDK và chuyển sang bố cục một dòng.
- **Cửa sổ hẹp.** Khi thẻ 6 ô của lưới đó hẹp hơn 220 px (48 cột: dưới 1886 px), trang tạm hiện theo 24 cột, có một dòng báo. Không kéo dời được và không gì được ghi: chỗ trong `glyx.yml` vẫn là của lưới 48 (`grid.js COLS` là lưới của trang, `SHOWN` là số cột đang vẽ). Trang *Fit screen* lúc đó cuộn như trang Dynamic.
- **✦ Smart layout** dùng hết số cột của trang, và được để trống cột bên phải khi ít widget. Đổi cỡ một widget trên trang Dynamic 36 hay 48 cột chỉ đẩy các widget vướng nó.
- **Bản Glyx cũ** (đồng bộ, hoặc mở lại file bằng bản cũ) không biết `grid`: nó giữ nguyên field, kéo các widget quá ô 24 vào trong lúc chạy, và chỉ ghi chỗ mới khi người dùng tự kéo hay sửa trang đó.

Kiểm tra: `test/shell/page-grid.test.mjs`, và `node tools/smoke/grid.mjs` trên app thật.
