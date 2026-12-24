# Cỡ widget

> **Cập nhật:** trang không còn cột (docs/ui/free-grid-layout.md): "nửa cột / cả cột" ở dưới nay là ô trên lưới 24 ô của trang, và *Even bottoms* đã bỏ. Manifest có thêm `size.priority` (1–3, mặc định 2): mức quan trọng của việc hiện đủ nội dung, để Smart layout bỏ bớt ở widget thấp nhất trước (3: clock, calendar, timer; 1: rss, hackernews, markets, releases, monitor, todo, bookmarks, keys).

Tài liệu thiết kế cho kích thước widget trên lưới 24 cột (docs/grid.md), mockup ở [ui/sizes.html](ui/sizes.html): các bậc cỡ, mỗi widget hỗ trợ cỡ nào, ở mỗi cỡ hiện nội dung gì, và quy trình khi thêm widget mới. Thay cho mục 4.2–4.3 của grid.md (min/max và bố cục theo kích thước); mục 4.1 (không cuộn, `adaptive`, `data-fit`, `data-bottom`) vẫn giữ.

## 1. Vấn đề

Lưới đã đúng (24 cột, hàng 29 px, gap 14), nhưng chiều cao widget vẫn do nội dung quyết định: Clock 6, Timer 5, Calendar 10, Markets 7, System 9 hàng... Các số này không có quan hệ gì với nhau, nên tổng của một cột gần như không bao giờ trùng tổng của cột bên cạnh. *Even bottoms* (`masonry.js growToLine`, `alignBottoms`) phải kéo dài widget để bù, và càng phải bù nhiều thì càng lộ: danh sách bị kéo thêm vài dòng không ai cần, thẻ cuối có khoảng trống.

Cách sửa không phải là căn đáy giỏi hơn, mà là chọn các cỡ sao cho chúng **tự khớp**: xếp gần như tuỳ ý vẫn ra cột bằng nhau, phần còn lệch nhỏ tới mức một danh sách hiện thêm một dòng là đủ.

## 2. Màn hình là 24 × 16

Ở cửa sổ mặc định 1282 × 820, vùng dashboard chứa đúng **24 cột × 16 hàng** (1254 × 674 px). Gọi khối 24 × 16 này là một **dải**. Trang là một hoặc nhiều dải xếp chồng: dải đầu là màn hình đầu tiên, dải hai bắt đầu ở hàng 17. Cửa sổ cao hơn thì thấy thêm một phần dải sau, cửa sổ rộng hơn thì ô rộng ra; số ô và số hàng của mỗi widget không đổi.

Px theo số ô / số hàng (rộng `k·ô + (k−1)·14`, cao `29h + 14(h−1)`):

| Ô (rộng) | 6 | 8 | 10 | 12 | 16 | 24 |
|---|---|---|---|---|---|---|
| ở 1282 px | 303 | 409 | 514 | 620 | 831 | 1254 |
| ở 1920 px | 462 | 635 | 808 | 953 | 1302 | 1892 |

| Hàng (cao) | 2 | 4 | 6 | 8 | 12 | 16 |
|---|---|---|---|---|---|---|
| px | 72 | 158 | 244 | 330 | 502 | 674 |
| thân (trừ header 30 + lề dưới 12) | 30 | 116 | 202 | 288 | 460 | 632 |
| thân khi ẩn header (`no-head`, lề 12 trên dưới) | 48 | 134 | | | | |

## 3. Các bậc cỡ

### 3.1 Ô gốc và quy tắc nhân đôi

Ô gốc là **6 × 4** (¼ bề ngang, ¼ dải; 303 × 158 px). Mỗi bậc lớn gấp đôi bậc trước, giống khổ giấy A: hai widget cùng bậc đặt cạnh nhau hoặc chồng lên nhau thì đúng bằng một widget bậc trên.

| Bậc | Diện tích (ô gốc) | Các dạng (rộng × cao) | ở 1282 px |
|---|---|---|---|
| **mini** | ¼ | 3×2 | 145 × 72 |
| **tiny** | ½ | 6×2 · 3×4 | 303 × 72 · 145 × 158 |
| **small** | 1 | 6×4 · 12×2 | 303 × 158 · 620 × 72 |
| **medium** | 2 | 6×8 · 12×4 · 24×2 | 303 × 330 · 620 × 158 · 1254 × 72 |
| **large** | 4 | 12×8 · 6×16 · 24×4 | 620 × 330 · 303 × 674 · 1254 × 158 |
| **huge** | 8 | 12×16 · 24×8 | 620 × 674 · 1254 × 330 |
| **gigantic** | 16 | 24×16, chỉ cho trang một widget (3.4) | 1254 × 674 |

Viết theo hai trục thì các bậc là các đường chéo:

| | rộng 3 (nửa cột) | rộng 6 (¼) | rộng 12 (½) | rộng 24 (cả trang) |
|---|---|---|---|---|
| **cao 2** (một dòng) | mini | tiny | small · dải | medium · băng |
| **cao 4** (khối thấp) | tiny · ô vuông | small | medium · ngang | large · dải |
| **cao 8** (nửa màn hình) | – | medium · đứng | large | huge · ngang |
| **cao 16** (cả màn hình) | – | large · cột | huge · đứng | gigantic |

Bề rộng chỉ có bốn mức 3, 6, 12, 24 và chiều cao bốn mức 2, 4, 8, 16, đều là lũy thừa của 2 nhân với một hằng số. Đó là toàn bộ bí quyết:

- **Chiều cao:** trong một cột, các widget có chiều cao thuộc {2, 4, 8, 16}. Tổng các số này khớp 16 rất thường xuyên (4+4+8, 8+8, 2+2+4+8, 4+4+4+4...), và khi không khớp thì phần thiếu luôn là bội của 2 và chính là một bậc nhỏ hơn. Ví dụ cột 4+8 = 12 còn trống đúng một *small*.
- **Bề rộng:** 3 + 3 = 6, 6 + 6 = 12, 12 + 12 = 24: hai widget hẹp cạnh nhau (một *shelf* của bộ xếp theo cột cũ, `masonry.js` nay đã bỏ) đúng bằng một widget bậc rộng trên, và có cùng chiều cao nên đáy shelf thẳng.
- Người dùng không phải tính gì: chọn cỡ từ danh sách bậc, xếp tuỳ ý, các cột "vô tình" kết thúc cùng hàng.

Mockup [docs/ui/sizes.html](ui/sizes.html) (launch `ui-mockup`, http://localhost:5180/sizes.html) vẽ bảng bậc theo tỉ lệ và sáu bố cục ở mục 6, có công tắc 1282 / 1920 px, lưới và màu bậc; dưới mỗi bố cục là kiểm tra số ô trống / chồng.

### 3.2 Rộng 3: nửa cột

Rộng 3 chỉ có ở cao 2 và 4: hẹp hơn nữa mà cao hơn thì không có nội dung nào hợp (một cột 145 px cao 330 px). Đây là chỗ cho **một con số**: "28° ☁", "CPU 13%", "5h 42%", mặt đồng hồ nhỏ, tờ lịch.

- Không có header: ở 3×2 thân chỉ còn 48 px, ở 3×4 header ăn mất 20 % chiều cao. Tên widget hiện khi trỏ chuột (`no-head`).
- Luôn đi theo cặp: hai mini cạnh nhau là một tiny, bốn mini (2 × 2) là một small. Bộ chọn cỡ chỉ cho chọn 3 ô khi widget nằm trong shelf hoặc khi cột còn trống đúng nửa.
- Về px: 3 ô là 145 px ở 1282, 184 ở 1600, 238 ở 1920. Ở cửa sổ 1100 px chỉ còn 122 px, sát mức 120 px của SDK, nên `MIN_COLS` hạ từ 5 xuống 3 **chỉ cho** widget khai báo dạng 3×…; widget khác giữ tối thiểu 5.
- Không thêm 4 làm bậc riêng: 4 thuộc họ chia ba (4 → 8 → 24), đặt vào cột 6 sẽ dư 2 ô không dùng được. Quy tắc chung là **widget hẹp = nửa cột**: 3 trong cột 6, 4 trong cột 8, 5 trong cột 10. Nhờ vậy cột ⅓ vẫn có widget nửa cột mà không phải thêm bậc.

### 3.3 Cột 8 và 10

Bố cục ⅓ (8 · 8 · 8) và 3·5·4 (6 · 10 · 8) vẫn dùng được. Widget lấy bề rộng cột (hoặc nửa cột), chiều cao vẫn theo bậc. Nội dung không chọn theo số ô chính xác mà theo **lớp bề rộng**:

| Lớp rộng | Số ô | ở 1282 px | Thiết kế như |
|---|---|---|---|
| `mini` | 3–5 | 145–250 | rộng 3 |
| `narrow` | 6–9 | 303–462 | rộng 6 |
| `half` | 10–17 | 514–883 | rộng 12 |
| `full` | 18–24 | 937–1254 | rộng 24 |

| Lớp cao | Số hàng | Thiết kế như |
|---|---|---|
| `line` | 2–3 | cao 2: một dòng |
| `short` | 4–7 | cao 4 |
| `tall` | 8–15 | cao 8 |
| `screen` | 16+ | cao 16 |

Widget chỉ cần thiết kế cho các ô của bảng 3.1 mà nó hỗ trợ. Kích thước lệch bậc (6×6, 8×10, kéo tay) rơi vào lớp gần nhất bên dưới, phần dư được lấp bằng cách thân `flex:1`, danh sách hiện thêm dòng (`data-fit`), phần tử chính co theo `--rows` (grid.md mục 3). Không có kích thước nào hiển thị sai, chỉ có kích thước "đẹp" và "vẫn ổn".

### 3.4 Gigantic chỉ cho trang riêng

24×16 là cả màn hình: lúc đó widget là trang, không còn là một ô trên dashboard. Nên:

- Trên trang có nhiều widget, bậc lớn nhất là **huge** (12×16, 24×8). Bộ chọn cỡ chỉ hiện gigantic khi widget là widget duy nhất của trang.
- Ở gigantic, nội dung **chia cột**, không kéo giãn: khối chữ tối đa khoảng 70 ký tự một dòng; ở 1920 px (rộng 1892) thì thêm cột chứ không làm dòng dài ra.
- Hiện chỉ RSS hỗ trợ (trang *Tin tức*). Không đổi gigantic thành 16 hay 18 ô: hai số đó nằm ngoài chuỗi nhân đôi, phần 8 hoặc 6 ô còn lại không có gì lấp vừa.

### 3.5 Nửa bậc

Chiều cao 6 và 12 (1½ và 3 ô gốc) không phải bậc. Chúng vẫn kéo tới được, nhưng mặc định, preset và trang mẫu không dùng, vì một số 6 đứng một mình trong cột sẽ để lệch 2 hàng. Nếu thật sự cần (một danh sách dài hơn chút), dùng chúng theo cặp: 6 + 6 + 4, 12 + 4.

Một widget có bố cục riêng cho cao 6 thì khai được 6×6 và 12×6 trong `shapes` (Weather). Cả hai vẫn thuộc lớp `short`; trang phân biệt chúng với 6×4, 12×4 bằng `@container page (min-height: …)`.

### 3.6 Ba bố cục chính

Trong các dạng của mình, mỗi widget chọn ba bố cục chính, khai báo trong `size.layouts`:

- **standard**: hiện đủ thông tin, gọn nhất. Thường là 6×8; widget nằm ngang (RSS, Calendar *week*, Markets *cards*) là 12×8 hoặc 12×4.
- **medium**: vừa đủ, thường là 6×4.
- **minimal**: tối thiểu, để lấp ô trống: 3×2, hoặc 6×2 cho danh sách (một dòng cần chỗ cho tiêu đề).

```json
"size": {
  "shapes": ["3x2", "6x2", "6x4", "6x8", "12x4"],
  "layouts": { "standard": "6x8", "medium": "6x4", "minimal": "3x2" }
}
```

Variant có dạng riêng thì khai báo bộ riêng trong `variants.<tên>.size.layouts`. Một variant chỉ dành cho khổ lớn (Weather *week*) có thể chỉ có `standard` và `medium`. Rust báo lỗi manifest khi tên không phải ba tên trên, hoặc dạng không nằm trong `shapes` của variant (`plugins.rs check_extras`).

Host dùng chúng ở:

- Tab *Layout* của settings widget: ba dạng này đứng đầu, ghi *Standard* / *Medium* / *Minimal*; các dạng khác gom trong *More sizes*.
- Bước chọn cỡ của *Add widget*: ba dạng này đứng đầu, có tên.
- Widget lab: chú thích của từng dạng ghi tên bố cục. Chế độ *Data: Sample* trả số liệu mẫu cho lời gọi mà bản lab không có số liệu thật (`keys`: bộ đếm phím chỉ chạy khi có widget Typing trên dashboard). *Show: Data* đặt widget ở dạng *standard* cạnh state và nguồn của nó (docs/widget-data.md §11.3).

## 4. Host làm gì

Phần host đã làm (mục 4.1–4.7); manifest của các plugin chưa khai báo `shapes` và chưa có bố cục theo lớp, đó là bước tiếp theo, làm cho từng plugin theo mục 5.

### 4.1 Manifest: `size.shapes`

```json
"size": {
  "shapes": ["3x2", "3x4", "6x2", "6x4", "12x2", "6x8", "12x4", "12x8"],
  "default": "6x8",
  "adaptive": true
}
```

`shapes` là các dạng trong bảng 3.1 mà plugin có bố cục riêng. Variant đặt riêng trong `variants.<tên>.size.shapes`. `min` / `max` không ghi thì là hộp bao của `shapes`; ghi thì thắng (`plugins.rs size_limits`, `grid.js sizeLimits`). Rust kiểm tra mỗi dạng là dạng của bậc (`plugins.rs tier_shape`: 3, 6, 12, 24 ô × 2, 4, 8, 16 hàng, rộng 3 chỉ cao 2 hoặc 4; thêm hai nửa bậc 6×6 và 12×6, §3.5) và báo lỗi manifest khi tìm thấy plugin. Bridge gửi `shapes` cùng `minSize` / `maxSize` cho shell.

### 4.2 SDK

Ngoài `html[data-size]`, `--cols`, `--rows`: `html[data-w="mini|narrow|half|full"]`, `html[data-h="line|short|tall|screen"]` và `html[data-tier]` (bậc theo hai lớp đó, kể cả khi kích thước lệch bậc). Lớp tính theo px thật của thẻ chia cho cỡ chữ của widget, không theo số ô; cỡ chữ lớn chỉ hạ lớp khi chỗ còn lại gần bậc dưới hơn, nên 6×8 ở Large vẫn là `narrow · tall` (widget-architecture.md §13.1a). `host.size` có thêm `w`, `h`, `tier`; `glyx-sdk.d.ts` có kiểu cho `host.size`, `host.onSize`, `host.fit`. CSS của plugin nên viết theo `data-w` × `data-h`, không theo `data-size`.

### 4.3 Bộ chọn cỡ

Settings của widget, mục *Layout*, có phần **Size** (`src/settings.js` `layoutSection`): mỗi ô là chính widget đang chạy ở cỡ đó (một instance lab với option của widget), thu nhỏ theo tỉ lệ, kèm `ô×hàng` và tên bậc. Cỡ được đưa ra là các `shapes` của plugin nằm trong `[min, max]`; plugin không khai `shapes` thì là ¼, ⅓, ½ trang theo 2 / 4 / 8 / 16 hàng (6×2, 6×4, 6×8, 8×4, 8×8, 12×4, 12×8, 12×16). Ba bố cục chính (`size.layouts`, §3.6) đứng đầu, có tên; các cỡ khác nằm dưới *More sizes*. Bấm một ô là đặt `cols`, `rows` và `fixed: true`; công tắc Fixed trả widget về Auto (Smart layout chọn cỡ). Dòng *Now* nói cỡ thẻ đang có trên dashboard. Dưới các ô là *Custom size* (`src/custom-size.js`): hai ô số, ô × hàng, nhận mọi cỡ trong `[min, max]` của plugin, như kéo cạnh thẻ khi giữ Alt. Số ngoài giới hạn được kéo về giới hạn khi rời ô. Cỡ không nằm trong `shapes` hiện bố cục của lớp cỡ bên dưới (§3.3).

**Lúc thêm widget** (`src/add-size.js` `chooseSize`, widget-architecture.md §13.4b): sau khi chọn plugin, bước *Size* hiện cùng các cỡ đó, widget chạy ở cỡ đang chọn; cỡ chọn sẵn là `size.default` của plugin, hay cỡ cao nhất còn vừa phần còn trống của màn hình 16 hàng. Ở đây cũng có *Custom size*. Chọn một cỡ thì widget vào trang với `cols`, `rows` và Fixed.

Chưa làm: gigantic chỉ hiện khi trang trống.

### 4.4 Kéo mép

Kéo mép dưới (dashboard và Edit layout) hút về chiều cao gần nhất mà widget có bố cục ở bề rộng đó (`grid.js snapRows`): các `shapes` cùng số ô, không có thì các `shapes` cùng lớp rộng (§3.3), không có nữa thì bậc 2 / 4 / 8 / 16; luôn trong `[min, max]`. Kéo mép phải trong Edit layout hút về bề rộng gần nhất trong `shapes` (`snapCols`); plugin không có `shapes` thì hút về ¼ ⅓ ½ ⅔ ¾ và cả trang (6, 8, 12, 16, 18, 24 ô) khi cách trong 1 ô (`layout-edit.js` `NEAT_W`). Giữ **Alt** để kéo tự do. Kéo mép là đặt cỡ của người dùng: widget thành Fixed.

### 4.5 Ẩn header ở cỡ nhỏ

Widget cao 2 hàng hoặc rộng 3–5 ô (lớp `mini`, tính theo ô của 24 kể cả khi trang xếp chồng) được gắn `head-hover`: header hiện khi trỏ chuột, như *Title bar: Hide* (shell.css dùng chung kiểu với `no-head`). Cao 3 hàng vẫn giữ header: thử trên app thì ChatGPT usage (3 hàng, hai thanh) mất tiêu đề mà không cần chỗ. Không có cờ manifest để giữ header; sẽ thêm nếu có plugin cần.

### 4.6 `MIN_COLS`

`cols` trong `glyx.yml` hợp lệ từ 3 tới 24 (`state.rs`). Độ hẹp thật của một widget là `min` của nó: ghi trong manifest thì dùng, không thì là hộp bao của `shapes` (có dạng rộng 3 thì là 3), không khai gì thì là 5 ô × 2 hàng (`plugins.rs` `MIN_SIZE`, `grid.js` `MIN_COLS`).

### 4.7 Lịch sử: *Even bottoms*

Hồi trang còn chia cột, *Even bottoms* (`growToLine`, `EVEN_GAP`, `alignBottoms`) kéo thẻ cho các cột kết thúc trên một hàng. Trang giờ là lưới tự do 24 ô (grid.md, `docs/ui/free-grid-layout.md`): thẻ không chồng lên nhau, thẻ cản đường thì dời xuống, chỗ trống được lấp bằng ✦ *Smart layout* (`src/smart-layout.js`: thẻ Auto được chọn cỡ theo nội dung, rồi lớn ra trong chỗ còn lại, chỉ trong lớp rộng và lớp cao của một dạng nó có) hay trang *Fit screen*. `alignBottoms` cũ trong file bị bỏ khi lưu từ Edit layout.

## 5. Từng widget

Ký hiệu: **in đậm** là cỡ mặc định. Cỡ tính bằng ô × hàng; trong cột 8 hoặc 10 ô, đọc "6" là "cả cột". Danh sách dùng `data-fit` nên số dòng là con số ở 1282 px, tự tăng giảm theo cửa sổ.

Chiều cao dòng tham khảo: kv 26 px, tin một dòng 30, tin hai dòng 46, tin có ảnh nhỏ 64, mã chứng khoán 48.

### 5.1 Tổng quan

*min → max* là hộp bao của `shapes` của variant đầu tiên (manifest không ghi `size.min` / `size.max`, `plugins.rs size_limits`), nên có thể không phải một dạng thật (Weather 24×16 bao 24×4 và 6×16). *Bậc* là bậc của dạng nhỏ nhất và lớn nhất trong `shapes`.

| Widget | Bậc | Mặc định | Adaptive | min → max (tính ra) |
|---|---|---|---|---|
| Clock | mini → large | 6×4 | có (múi giờ) | 3×2 → 12×8 |
| Timer | mini → medium | 6×4 | có (vòng co theo khung) | 3×2 → 12×8 |
| Claude / ChatGPT usage | mini → medium | 6×4 | có (Today) | 3×2 → 12×8 |
| Weather | mini → large | 6×8 | có | 3×2 → 24×16 |
| Calendar | mini → large | 6×8 (month) | có (sắp tới) | 3×2 → 12×16 |
| System | mini → large | 6×8 | có (ổ đĩa) | 3×2 → 12×8 |
| Typing (Keys) | mini → large | 6×4 | có | 3×2 → 12×8 |
| Monitor | mini → large | 6×4 | có | 3×2 → 12×16 |
| Markets | mini → huge | 6×8 | có | 3×2 → 24×16 |
| To-do | mini → large | 6×8 | có | 3×2 → 12×16 |
| Bookmarks | tiny → large | 6×8 | có | 3×2 → 24×8 |
| Releases | mini → large | 6×8 | có | 3×2 → 12×16 |
| Hacker News | tiny → huge | 6×8 | có | 6×2 → 12×16 |
| RSS | tiny → gigantic | 12×8 | có | 6×2 → 12×16; grid, slides 6×2 → 24×16 |
| Vocabulary | mini → large | 6×4 | có (grid) | 3×2 → 12×8; grid 6×4 → 24×16 |

Quy luật chung:

- **Widget "đồng hồ đo"** (Clock, Timer, usage, System, Typing): một con số chính. Có dạng mini (3×2) và ô vuông (3×4); đẹp nhất ở small, tối đa large; lớn hơn chỉ là phóng to, không có gì mới để hiện.
- **Widget "bảng"** (Weather, Calendar, Markets): có thêm chiều thời gian hoặc nhiều mã, nên lên tới large / huge bằng cách thêm cột (dự báo 7 ngày, sự kiện, thẻ biểu đồ).
- **Widget "danh sách"** (Todo, Releases, HN, RSS, Monitor, Bookmarks): `adaptive`, không có cỡ "đúng", chỉ khác số dòng. Không xuống tiny (một dòng không đủ cho một mục và thanh công cụ), trừ khi có một con số tổng hợp để hiện (Monitor: "3/3 up").
- **Chỉ RSS lên gigantic:** một trang tin là thứ duy nhất lấp được cả màn hình mà vẫn có nghĩa.

### 5.2 Clock

Variant `digital`, `analog`, `compact`. `compact` chính là cỡ tiny / small · dải của digital, có thể bỏ variant này khi có bậc.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | chỉ "10:42" 26 px |
| 3×4 tiny · vuông | mặt analog 84 px, hoặc giờ số + thứ ngày hai dòng |
| 6×2 tiny | không header: giờ 28 px, cùng dòng "T6 30/10 · W44" |
| **6×4** small | giờ 48 px, ngày + tuần, thanh tiến độ ngày. Analog: mặt 100 px bên trái, giờ số và ngày bên phải |
| 12×2 small · dải | giờ, ngày, rồi các múi giờ nối trên cùng dòng ("Tokyo 12:42 · London 04:42") tới khi hết chỗ |
| 6×8 medium · đứng | giờ 56 px, ngày, thanh ngày, tới 5 múi giờ (`data-fit`). Analog: mặt 150 px ở giữa, 2–3 múi dưới |
| 12×4 medium · ngang | giờ 56 px bên trái; múi giờ thành cột bên phải (tới 3) |
| 12×8 large | mặt analog 200 px bên trái kèm giờ số; bên phải tới 8 múi giờ, mỗi múi có chênh lệch và chấm ngày/đêm |

### 5.3 Timer

Ba variant (`pomodoro`, `timer`, `stopwatch`) chung khung; chỉ phần "phụ" khác nhau: chấm vòng pomodoro, chip phút, danh sách lap.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | số 26 px + nút ▶ / ❚❚ nhỏ |
| 3×4 tiny · vuông | vòng 84 px có số ở giữa; bấm vòng để Start / Pause |
| 6×2 tiny | không header: số 28 px, chấm màu pha (Focus/Break), nút ▶ / ❚❚ |
| **6×4** small | vòng 100 px bên trái; bên phải: pha, meta ("vòng 2/4 · 3/8 hôm nay"), nút Start + Reset dạng icon. Timer: 3 chip đầu thay meta. Stopwatch: nút Lap, lap gần nhất |
| 12×2 small · dải | thanh tiến độ ngang thay cho vòng, số và nút trên cùng dòng |
| 6×8 medium · đứng | vòng 160 px ở trên giữa; dưới: pha + meta, chấm pomodoro, 6 chip 3×2, nút. Stopwatch: danh sách lap (`data-fit`) |
| 12×4 medium · ngang | vòng 116 px; cột giữa pha, meta, nút; cột phải chip 3×2 hoặc lap |

Lớn hơn medium không hỗ trợ.

### 5.4 Claude / ChatGPT usage

Hai widget có **cùng cấu trúc** ở mọi cỡ (grid.md rule 4), để đặt cạnh nhau thì thẳng từng dòng.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | "5h 42%" + một thanh |
| 3×4 tiny · vuông | hai vòng nhỏ 5h và 7d cạnh nhau |
| 6×2 tiny | không header: tên ngắn, hai thanh mini 5h / 7d, % của thanh cao hơn |
| **6×4** small | gói; thanh 5h; thanh 7d (% bên phải, giờ reset chữ nhỏ dưới thanh). Today ẩn |
| 12×2 small · dải | 5h và 7d cạnh nhau trên một dòng |
| 6×8 medium · đứng | như small, thêm Today (token, chi phí ước tính, theo model) và các mốc cảnh báo trên thanh |
| 12×4 medium · ngang | bên trái 5h và 7d, bên phải Today |

### 5.5 Weather

Variant `full`, `week`, `compact` nên gộp thành một bố cục theo cỡ: `compact` = tiny / small · dải, `week` = các dạng ngang.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | icon + nhiệt độ |
| 3×4 tiny · vuông | icon, nhiệt độ 36 px, cao / thấp |
| 6×2 tiny | icon, nhiệt độ, nơi |
| 6×4 small | icon 48 + nhiệt 40 px + nơi, trạng thái, cao/thấp; hàng 4 giờ tới |
| 6×6 nửa bậc | như 6×4, thêm 3 ô số liệu (mưa, độ ẩm, gió) và đủ 7 cột giờ |
| 12×2 small · dải | một dòng: icon, nhiệt, nơi, cao/thấp, mưa % |
| **6×8** medium · đứng | như ảnh chụp hiện tại: hiện tại, 6 ô số liệu 2×3, 6 giờ tới, ghi công Open-Meteo |
| 12×4 medium · ngang | hiện tại bên trái, 7 ngày bên phải |
| 12×6 nửa bậc | hiện tại và 6 ô số liệu ở trên; giờ tới và 7 ngày ở dưới |
| 24×2 medium · băng | hiện tại + 12 giờ tới trên một dòng |
| 12×8 large | hiện tại + số liệu bên trái; bên phải biểu đồ nhiệt / mưa 12 giờ và 7 ngày |
| 24×4 large · dải | hiện tại, 12 giờ, 7 ngày nằm ngang thành ba khối |

Ghi công Open-Meteo phải còn ở mọi cỡ (CC BY): ở tiny / dải là `title` trên nhiệt độ và một dòng trong Settings.

### 5.6 Calendar

Variant `month`, `week`, `day` vẫn giữ (khác nhau về ý định, không chỉ về cỡ), nhưng mỗi variant có dạng theo bậc. Danh sách "sắp tới" là phần `adaptive` (`data-fit`), hiện được bao nhiêu thì hiện.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | "30" lớn + "T6 · 21/9 ÂL" |
| 3×4 tiny · vuông | tờ lịch: ngày dương lớn, thứ, ngày âm |
| 6×2 tiny (mọi variant) | "T6 30/10 · 21/9 ÂL · Tết còn 99 ngày" |
| 6×4 small · day | ngày dương lớn + thứ bên trái; ngày âm, tháng can chi, sự kiện gần nhất bên phải |
| 12×2 small · week | 7 ô ngày một hàng, hôm nay tô đậm, chấm cho ngày có sự kiện |
| **6×8** medium · month | điều hướng, 6 tuần, ngày âm nhỏ dưới mỗi ngày (nếu bật); "sắp tới" nếu còn chỗ |
| 6×8 medium · day | trang "Lịch âm" trong ảnh chụp: ngày dương, ngày âm, can chi ngày/tháng, tiết, giờ hoàng đạo, 1 sự kiện |
| 12×4 medium · week | 7 cột ngày kèm ngày âm và tên sự kiện; sắp tới ở cột phải |
| 12×8 large · month | tháng bên trái; bên phải trang ngày rút gọn + danh sách sắp tới |
| 6×16 large · cột | tháng ở trên, dưới là trang ngày và sắp tới (tới 8). Thay cho Calendar 6×10 ở cột phải trong ảnh |

### 5.7 System

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | một chỉ số (`cpu` / `ram` / ổ, chọn trong Settings, giống kênh label): "CPU 13%" + thanh |
| 3×4 tiny · vuông | vòng đo của chỉ số đó |
| 6×2 tiny | thanh mini CPU và RAM, hai con số |
| 6×4 small | CPU, Memory, ổ hệ thống; ẩn đồ thị mờ và dòng uptime |
| 12×2 small · dải | CPU · RAM · ổ C nằm ngang một dòng |
| **6×8** medium · đứng | CPU và Memory kèm đồ thị mờ, mọi ổ đĩa (`data-fit`), uptime ở đáy (`data-bottom`) |
| 12×4 medium · ngang | ba khối ngang: CPU, Memory, Disks |
| 12×8 large (graph) | đồ thị CPU và Memory 5 phút bên trái; ổ đĩa, uptime, số nhân/luồng/xung bên phải |

Đổi System thành `adaptive` (danh sách ổ đĩa `data-fit`): máy có 4 ổ như ảnh chụp mới cần 9 hàng, nên ở 6×8 ổ cuối nhường chỗ thay vì ép widget lệch bậc.

### 5.8 Typing (Keys)

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | "12,340 phím" |
| 3×4 tiny · vuông | "12.3k" lớn, 7 cột ngày nhỏ |
| 6×2 tiny | "12,340 phím · 52 wpm" |
| **6×4** small | tổng hôm nay + so với hôm qua; biểu đồ 24 giờ cao 40 px |
| 12×2 small · dải | tổng, so sánh, tiến độ mục tiêu trên một dòng |
| 6×8 medium · đứng | như small, biểu đồ cao hơn, thêm mục tiêu và kv (wpm, phím/từ, giờ nhiều nhất) |
| 12×4 medium · ngang | biểu đồ theo giờ bên trái, kv bên phải. Variant `week`: 7 cột ngày |
| 12×8 large | hôm nay theo giờ ở trên, 7 ngày ở dưới, kv bên phải |

### 5.9 Monitor

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | "● 3/3 up", màu theo dịch vụ tệ nhất |
| 3×4 tiny · vuông | lưới chấm, một chấm mỗi dịch vụ, + số up |
| 6×2 tiny | "3/3 up · 120 ms", chấm trạng thái mỗi dịch vụ |
| **6×4** small | 2 dịch vụ (tên, độ trễ, vạch lịch sử), tóm tắt ở đáy |
| 12×2 small · dải | mỗi dịch vụ một "pill" (chấm + tên + ms) nối trên một dòng |
| 6×8 medium · đứng | khoảng 6 dịch vụ + tóm tắt |
| 12×4 medium · ngang | dịch vụ chia hai cột |
| 12×8 large | như medium, vạch lịch sử dài gấp đôi, thêm biểu đồ độ trễ của dịch vụ chậm nhất |
| 6×16 large · cột | khoảng 14 dịch vụ |

### 5.10 Markets

Variant `list` và `cards`.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | mã đầu: tên + % (màu) |
| 3×4 tiny · vuông | mã đầu: tên, giá, %, sparkline |
| 6×2 tiny | mã đầu: tên, giá, % (màu) |
| 6×4 small | 2 mã; footer "as of" ẩn |
| 12×2 small · dải | ticker: các mã nối nhau, mỗi mã tên + giá + % |
| **6×8** medium · đứng | khoảng 5 mã (tên/mã, sparkline, giá + %), footer ở đáy |
| 12×4 medium · ngang | list: 2 cột mã. Cards: 3 thẻ một hàng |
| 24×2 medium · băng | ticker cả trang |
| 12×8 large | list: sparkline dài, thêm cột cao/thấp ngày. Cards: 3 × 2 thẻ |
| 6×16 large · cột | khoảng 12 mã |
| 12×16 huge · đứng / 24×8 huge · ngang | cards: 3 × 4 hoặc 6 × 2 thẻ, biểu đồ có trục |

### 5.11 To-do

| Cỡ | Nội dung |
|---|---|
| 6×4 small | ô nhập + 2 việc |
| **6×8** medium · đứng | ô nhập, khoảng 7 việc, thanh tiến độ và "Clear finished" ở đáy |
| 12×4 medium · ngang | ô nhập ở trên, việc chia hai cột |
| 12×8 large | hai cột: còn lại / đã xong |
| 6×16 large · cột | khoảng 17 việc |

### 5.12 Bookmarks

| Cỡ | Nội dung |
|---|---|
| 3×4 tiny · vuông (grid) | 2 × 2 icon đầu tiên |
| 6×2 tiny (grid) | một hàng icon, không header, nhóm đầu |
| 6×4 small | list: một nhóm. Grid: 2 hàng icon |
| 12×2 small · dải | một hàng icon của mọi nhóm, ngăn bằng vạch mảnh |
| **6×8** medium · đứng | list: các nhóm xếp chồng. Grid: icon kèm chữ, theo nhóm |
| 12×4 medium · ngang | nhóm thành cột cạnh nhau |
| 24×2 medium · băng | thanh "start page" cả trang |
| 12×8 large | nhóm thành 3–4 cột |
| 24×4 large · dải | grid icon lớn, mọi nhóm trên một dải |

### 5.13 Releases

| Cỡ | Nội dung |
|---|---|
| 6×4 small | 2 bản phát hành (repo, tag, ngày) |
| **6×8** medium · đứng | khoảng 6 bản, dấu "mới" |
| 12×4 medium · ngang | hai cột |
| 12×8 large | mỗi bản thêm dòng đầu của release notes |
| 6×16 large · cột | khoảng 13 bản |

### 5.14 Hacker News

Variant `list` (tiêu đề + meta) và `compact` (chỉ tiêu đề).

| Cỡ | Nội dung |
|---|---|
| 6×4 small | tab + 2 tin (list) hoặc 3 tin (compact) |
| **6×8** medium · đứng | tab + khoảng 6 tin (list) / 9 (compact) |
| 12×4 medium · ngang | tab + 3 tin, meta cùng dòng bên phải tiêu đề |
| 12×8 large | tab + khoảng 8 tin, meta cùng dòng |
| 6×16 large · cột | khoảng 13 tin |
| 12×16 huge · đứng | khoảng 18 tin, meta cùng dòng |

### 5.15 RSS

Variant `list`, `grid`, `headlines`, `slides`. Thanh công cụ nằm trong hàng tiêu đề (`setHeader({ inline: true })`), nên không tốn hàng ở mọi cỡ.

| Cỡ | Nội dung |
|---|---|
| 6×4 small | headlines: 3 tiêu đề. list: 2 tin, không ảnh |
| 12×2 small · dải | ticker: một tiêu đề, tự chuyển như slides |
| 6×8 medium · đứng | list: khoảng 4 tin có ảnh nhỏ. headlines: khoảng 9 |
| 12×4 medium · ngang | slides: ảnh bên trái 40 %, nguồn + tiêu đề bên phải. headlines: 2 cột, 6 tin |
| **12×8** large | grid: tin chính nửa trái, 3 tiêu đề nửa phải (hoặc 2 × 2 thẻ). list: khoảng 4 tin ảnh lớn. slides: ảnh phủ kín |
| 6×16 large · cột | list: khoảng 9 tin; headlines: khoảng 20 |
| 24×4 large · dải | grid: 4 thẻ một hàng |
| 12×16 huge · đứng | grid: tin chính + 2 × 2 thẻ + tiêu đề |
| 24×8 huge · ngang | grid: tin chính + 4 thẻ hai bên |
| 24×16 gigantic (trang riêng) | trang báo: tin chính lớn, 7 thẻ, cột tiêu đề bên phải (trang *Tin tức*) |

### 5.16 Vocabulary

Một gói ngôn ngữ (`packs/<lang>`, làm bằng `tools/vocab/build.mjs`) cho mỗi ngôn ngữ; cùng một trang vẽ mọi ngôn ngữ, theo hệ chữ của gói: Latinh (IPA ở dòng riêng), Hán (pinyin trên từng chữ, tô màu thanh điệu), Nhật (furigana trên kanji). Hai phần glance của chính widget (`#line`, `#tile`) nên SDK không vẽ glance mặc định.

| Cỡ | Nội dung |
|---|---|
| 3×2 mini | emoji + từ |
| 3×4 tiny · vuông | emoji (chữ Latinh) hoặc từ có ruby, nghĩa hai dòng |
| 6×2 tiny | từ · phiên âm · nghĩa · 🔊 trên một dòng |
| **6×4** small | emoji bên trái; từ, từ loại, 🔊, phiên âm, Hán Việt, nghĩa; chân: cấp · vị trí, số từ đã thuộc |
| 12×2 small · dải | như 6×2, thêm từ loại, câu ví dụ, cấp · vị trí |
| 6×8 medium · đứng | cột giữa: emoji lớn, từ, phiên âm, Hán Việt, nghĩa, câu ví dụ có dịch |
| 12×4 medium · ngang | thẻ bên trái, câu ví dụ bên phải |
| 12×8 large | thẻ bên trái; ví dụ và "Tiếp theo" (Word of the day: "Những ngày trước") bên phải |

Variant `grid`: các từ của cấp thành ô 96 px, từ đã thuộc mờ đi, chia trang bằng pager `page` theo số ô vừa khung. Panel `all` (tìm không dấu, không thanh: "xuesheng", "taberu", "tao") và `detail` (từng chữ với Hán Việt).

## 6. Trang Home theo bậc

Ảnh chụp hiện tại (cột 6 · 12 · 6), viết lại theo bậc trong một dải 16 hàng:

```
 6                12                             6
┌──────────┐┌──────────────────────────┐┌──────────┐
│ Clock    ││                          ││ Markets  │  4
│ 6×4      ││  Tech news (RSS grid)    ││ 6×4      │
├──────────┤│  12×8 large              │├──────────┤
│ Timer    ││                          ││ Claude   │  4
│ 6×4      ││                          ││ 6×4      │
├──────────┤├────────────┬─────────────┤├──────────┤
│          ││            │             ││          │
│ Lịch âm  ││ System     │ Weather     ││ Calendar │  8
│ 6×8      ││ 6×8        │ 6×8         ││ 6×8      │
│          ││            │             ││          │
└──────────┘└────────────┴─────────────┘└──────────┘
 4+4+8 = 16   8 + 8 = 16                  4+4+8 = 16
```

Không widget nào được kéo dài, không cột nào cần *Even bottoms*. Đổi chỗ bất kỳ hai widget cùng bậc, hay thay Clock + Timer bằng một Weather 6×8, các cột vẫn kết thúc ở hàng 16.

So với ảnh chụp: Timer bỏ chip phút ở small (còn 3); System ở 6×8 ẩn ổ thứ tư thay vì cao 9 hàng; Calendar bỏ danh sách sắp tới (chuyển sang 6×16 nếu muốn giữ); Markets còn 2 mã ở small.

### 6.1 Các bố cục mẫu

Cả sáu đều có trong mockup [sizes.html](ui/sizes.html) (`#home`, `#mini`, `#thirds`, `#banner`, `#desk`, `#news`), mỗi cái lấp đủ 384 ô của dải, không ô nào trống hay chồng.

| Bố cục | Cột | Widget (rộng × cao) | Tổng mỗi cột |
|---|---|---|---|
| Home | 6 · 12 · 6 | như sơ đồ trên | 16 · 16 · 16 |
| Có mini | 6 · 12 · 6 | trái: Clock, Weather, CPU, Claude 3×2 (2 × 2), Timer 6×4, To-do 6×8. Giữa: Weather 12×4, Markets cards 12×4, News 12×8. Phải: Calendar 6×8, Services 6×4, Typing 3×4 + Lịch 3×4 | 2+2+4+8 · 4+4+8 · 8+4+4 |
| Ba cột đều | 8 · 8 · 8 | trái: Clock 8×4, Weather 8×8, bốn mini 4×2 (CPU, Claude, Services, Typing). Giữa: News list 8×16. Phải: Calendar 8×8, To-do 8×8 | 4+8+2+2 · 16 · 8+8 |
| Băng trên cùng | 24, rồi 6 · 12 · 6 | Markets ticker 24×2; trái Clock 6×2, Timer 6×4, To-do 6×8; giữa Bookmarks 12×2, Weather 12×4, Tech news 12×8; phải CPU + Claude 3×2, ChatGPT 6×4, Calendar 6×8 | 2 + (2+4+8) ở mọi cột |
| Desk | 12 · 12 | trái: Markets cards 12×8, Releases 6×8 + To-do 6×8. Phải: Hacker News 12×16 | 8+8 · 16 |
| Tin tức | 24 | RSS grid 24×16 (gigantic, trang riêng) | 16 |

Điều các mẫu cho thấy:

- **Mini lấp chỗ lẻ:** bốn mini 3×2 bằng đúng một small 6×4, nên một góc nhiều con số nhỏ không làm lệch cột.
- **Cột 8 ô** dùng nửa cột 4×2 thay cho 3×2; nội dung giống hệt vì cùng lớp rộng `mini`.
- **Băng 24×2** lấy 2 hàng của mọi cột cùng lúc; phần còn lại 14 = 2 + 4 + 8 vẫn là các bậc có sẵn.
- **Huge đứng 12×16** là cỡ lớn nhất trên trang nhiều widget; gigantic chỉ xuất hiện ở trang *Tin tức*.

## 7. Khi thêm widget mới

1. **Xếp loại:** đồng hồ đo (một con số), bảng (nhiều chiều), hay danh sách. Loại quyết định bậc lớn nhất (5.1).
2. **Viết nội dung cốt lõi** (thứ phải còn ở cỡ nhỏ nhất) và **nội dung thêm** theo thứ tự ưu tiên. Mỗi bậc lên là lấy thêm phần tiếp theo trong thứ tự đó, không phóng to cái đã có.
3. **Chọn dạng** trong bảng 3.1. Tối thiểu: một dạng hẹp (6×4 hoặc 6×8) để đặt được vào cột ¼. Dạng mini / vuông (3×2, 3×4) khi widget có một con số đứng một mình được. Dạng ngang (12×2, 12×4) chỉ khi nội dung có thể xếp theo hàng, không phải chỉ dàn rộng ra. Gigantic chỉ khi widget đủ sức làm một trang (3.4).
4. **Viết CSS theo `data-w` × `data-h`**, không theo `data-size`, để kích thước lệch bậc vẫn rơi vào bố cục gần nhất. Cao 2 và rộng 3 thì thiết kế không header (thân 48 px ở cao 2).
5. **Danh sách là `adaptive`**, gắn `data-fit`; footer gắn `data-bottom`. Widget không `adaptive` phải đo chắc rằng nội dung vừa thân của từng dạng (bảng mục 2) ở 1282 px, vì host sẽ không cho nó thấp hơn nội dung và nó sẽ lệch bậc.
6. **Mặc định:** bậc nhỏ nhất mà widget trông "đủ", thường là small (đồng hồ đo) hoặc medium · đứng (bảng, danh sách). Không mặc định ở nửa bậc (6, 12 hàng).
7. **Thử** trong mockup (`docs/ui/sizes.html`: thêm một hàm vẽ vào `S` và đặt widget vào một bố cục) mỗi dạng đã khai báo ở 1282 và 1920 px: không tràn, không khoảng trống lớn hơn một dòng nội dung.
