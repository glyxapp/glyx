# Responsive: widget, mini app và shell

Glyx chạy trong cửa sổ từ 360 px (tauri.conf.json `minWidth`) tới màn hình 4K, một widget ở mọi cỡ nó khai báo (docs/widget-sizes.md), một mini app ở trang lẫn cửa sổ riêng. Tài liệu này nói nền tảng làm gì sẵn, plugin phải làm gì, và cách kiểm tra. Liên quan: [widget-sizes.md](widget-sizes.md) (bậc cỡ, lớp cỡ), [grid.md](grid.md) (lưới, xếp một cột), [widget-architecture.md](widget-architecture.md) §4.3 (fit).

## 1. Chỗ hay vỡ

Đo ngày 2026-12-10 (411 thẻ, mọi `shapes`, cửa sổ 1920, 1282, 1100, 960, 760, 420 px):

- **Cửa sổ 960–1100 px**: thẻ 6 ô chỉ còn 220–255 px, thẻ 3 ô 102–120 px, vẫn chưa xếp một cột (`MIN_COLUMN_PX` 220 ở page-grid.js). Đa số lỗi nằm ở đây, nên Widget lab có cỡ 960.
- **Lưới `repeat(auto-fill, minmax(250px, 1fr))`**: khung hẹp hơn 250 px thì cột vẫn 250 px và tràn ra phải (Status). Viết `minmax(min(250px, 100%), 1fr)`.
- **Chữ `nowrap` trong hàng flex không có `min-width:0`**: hàng không co được, chữ đẩy ra ngoài (Keys mini, khoá biểu đồ của Weather).
- **Thẻ cố định thấp hơn nội dung một chút** (quiz Vocabulary 6×4, Countdown, Air): nội dung bị cắt ở đáy vì không có phần nào được phép bỏ.
- **Thanh tiêu đề dưới 600 px**: các nút đẩy nhau ra khỏi cửa sổ, tab trang co về 0.

## 2. Nền tảng làm gì

SDK (sdk/glyx-sdk.js `fitPage`) xếp nội dung vào khung theo thứ tự, mỗi bước chỉ khi bước trước chưa đủ:

1. Phần ngoài lớp cỡ của nó tắt (`data-min-w`, `data-max-w`, `data-min-h`, `data-max-h`, mặc định theo `data-part`).
2. Danh sách `data-fit` bớt mục ở cuối, mỗi danh sách giữ ít nhất một.
3. **Ép gọn**: `html[data-squeeze="1"]` (glyx-sdk.css bớt lề trên, lề dưới), rồi `"2"` (chữ thân 12.5 px). Plugin thêm bước của mình dưới `html[data-squeeze]`: khoảng cách nhỏ hơn, bỏ ảnh, chữ một dòng.
4. Phần có `data-keep` thấp nhất (hoặc mặc định theo `data-part`) bị bỏ từng phần; danh sách được thêm lại mục sau mỗi lần.

Sau đó SDK **tự kiểm** (`auditFit`, 350 ms sau lần fit cuối): chữ hay khối nào vẫn ra ngoài mép phải, mép trái, hoặc đáy (ở thẻ; panel và màn hình thì cuộn dọc nên chỉ tính bề ngang), mà không có hộp nào trong trang cắt nó. Kết quả là `html[data-overflow="x|y|xy"]` trong trang, thông báo `overflow` cho host (thẻ có `data-overflow`, `data-overflow-at`), và một dòng `console.warn` khi trang chạy trong Widget lab.

Trang trí cố ý tràn mép (nền mờ của Media) gắn `data-bleed` hoặc `aria-hidden="true"` để không bị tính.

Shell: dưới 600 px thanh tiêu đề bỏ chữ Glyx cạnh logo và các nút có đường khác (Refresh all là F5 và palette, toàn màn hình là F11; Edit layout, Ghim, sáng/tối và Settings luôn ở trong nút ⋯); tab trang luôn giữ chỗ cho khoảng một tab, cuộn bằng bánh xe, tab đang mở luôn được cuộn vào tầm nhìn.

## 3. Plugin phải làm gì

- Viết CSS theo `html[data-w]` × `html[data-h]` (widget-sizes.md §4.2), không theo px hay `data-size`. Bên trong một lớp, dùng `@container` (SDK đặt `body{container-type:inline-size}`), ví dụ bỏ số cao/thấp khi thẻ mini dưới 96 px.
- Gắn `data-part` cho từng khối và `data-keep` cho thứ có thể bỏ (số nhỏ bỏ trước). Một danh sách có thể bỏ hẳn thì vừa `data-fit` vừa `data-keep`.
- Thêm bước ép gọn riêng dưới `html[data-squeeze]` trước khi phải bỏ thông tin.
- Không đặt bề rộng tối thiểu cứng lớn hơn khung: `minmax(min(Npx,100%),…)`, `max-width` thay `width`, `min-width:0` cho con của flex và grid.
- Tiện ích của SDK: `.g-line` (một dòng, "…"), `.g-lines` (tối đa `--lines` dòng), `.g-wrap` (hàng tự xuống dòng), `.g-scroll-x` (hàng cuộn ngang không thanh cuộn: bánh xe cuộn ngang, mục đang chọn luôn trong tầm nhìn; dùng cho hàng tab của màn hình hẹp), `.g-fill` (khối nhận phần còn lại và nhả ra trước).
- Thông báo chỉ có chữ (`data-part="notice"`) tự cắt theo chiều cao thẻ (8, 4, 2 dòng theo lớp cao), không cần CSS riêng.
- Chỉ khai báo `shapes` mà widget có bố cục; một shape không làm vừa được thì bỏ khỏi `shapes` thay vì để nó tràn.
- Màn hình mini app: cuộn dọc được, không bao giờ cuộn ngang; kiểm ở 420 px (cửa sổ riêng nhỏ nhất) và 360 px.

## 4. Kiểm tra

- **Widget lab** (Settings › About & updates › Developer mode): chọn độ rộng 960, 1282 hoặc 1920; cỡ nào tràn có viền đứt màu cảnh báo, dấu ⚠ ở chú thích, và tooltip nói tràn bao nhiêu px và ở phần tử nào.
- **tools/responsive/check.mjs**: mọi widget ở mọi shape, shell và từng màn hình mini app, ở các cửa sổ 1920 → 420 px, trên bản debug chạy ngoài màn hình với thư mục config tạm. In từng chỗ tràn, `--shots` lưu ảnh, `--json` lưu kết quả; mã thoát 0 khi không có gì tràn. Chạy trước khi phát hành và sau khi thêm hay đổi bố cục một widget.

```
cd src-tauri && cargo build
node tools/responsive/check.mjs --plugins glyx.weather,glyx.status --widths 1282,960,420
```

Chưa có: cỡ chữ Lớn và chế độ tray popup trong check.mjs; widget cần tài khoản (Jira, GitHub, Linear, Sentry, Home Assistant) chỉ được đo ở màn hình "Cần thiết lập".
