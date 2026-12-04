# Facet: ngôn ngữ thiết kế của Glyx

> Trạng thái: **bản 2, đã áp dụng** · 2026-11-27. Bổ sung cho [README.md](README.md) (mark, màu brand) và [DESIGN.md](../DESIGN.md). Code: [src/facet.js](../../src/facet.js). Mẫu đã duyệt: [concepts/theme-samples.html](concepts/theme-samples.html) (sinh bằng `node docs/brand/concepts/theme-samples.build.mjs`); các hướng đã thử: [concepts/facet-samples.html](concepts/facet-samples.html).

Tên **Facet** lấy từ mark: một khối 20 mặt, mỗi mặt là một ô lục giác bo góc, cùng một dải màu chạy qua. Ngôn ngữ thiết kế giữ đúng tinh thần đó: **nhiều mảnh nhỏ, mỗi mảnh một việc, ghép lại thành một khối gọn**. Dashboard là các ô; icon là các mặt; màu là dải gradient chia cho từng nhóm.

Lý do có tài liệu này: giao diện đang trộn ba thứ không cùng họ (icon nét của shell, emoji trong màn chào mừng và glance, ảnh chụp trong Gallery), nên trông rẻ ở những chỗ người mới nhìn thấy đầu tiên.

---

## 1. Nguyên tắc

1. **Nhẹ, vì nó luôn mở.** Dashboard nằm cạnh công việc cả ngày. Màu đậm và chuyển động chỉ dành cho thứ cần chú ý (lỗi, cảnh báo, việc đến hạn). Phần còn lại trầm.
2. **Rõ ở 16 px.** Khay hệ thống, pill, thanh tab đều nhỏ. Mọi hình phải đọc được ở 16–24 px trước, đẹp ở cỡ lớn sau.
3. **Một họ hình.** Mọi icon, minh hoạ, ô màu dùng chung một bộ quy tắc hình học (mục 4). Không trộn emoji, icon 3D bóng bẩy, clipart hay ảnh stock.
4. **Màu có nghĩa.** Màu brand chỉ xuất hiện ở điểm nhấn. Mỗi nhóm việc có một màu cố định lấy từ dải gradient (mục 3), nên người dùng nhận ra nhóm trước khi đọc chữ.
5. **Việt Nam tự nhiên.** Nội dung Việt (âm lịch, vàng, tỷ giá) dùng cùng ngôn ngữ hình, không thêm hoa văn trống đồng hay chữ thư pháp. Tết có skin riêng; giao diện gốc thì không.

## 2. Lưới, khoảng cách, bo góc

| Thứ | Giá trị |
|---|---|
| Đơn vị | 4 px. Khoảng cách dùng 4, 8, 12, 16, 24, 32 |
| Lưới dashboard | 24 cột, hàng theo cỡ thẻ (đã có: [grid.md](../grid.md)) |
| Bo góc control (nút, ô nhập, tab) | 7 px (`--ui-r`) |
| Bo góc thẻ widget | 10 px (`--r`) |
| Bo góc panel, dialog | 12 px (`--panel-r`) |
| Bo góc ô icon (Facet tile, mục 5.2) | 28% cạnh ô |
| Viền | 1 px `--border`; không đổ bóng thẻ, chỉ dialog có bóng |

Skin được phép đổi các biến này; mọi thành phần mới phải đọc biến, không viết cứng số.

## 3. Màu

Giữ bảng màu brand trong [README.md](README.md). Thêm một tầng: **màu nhóm**, cắt dải gradient brand thành sáu điểm, dùng cho icon, ô danh mục, tag Gallery và chấm màu của widget.

| Nhóm (`category` của manifest) | Màu nhóm | Từ dải brand |
|---|---|---|
| `time` (đồng hồ, lịch, đếm ngược) | `#00D4FF` | cyan |
| `data` (thị trường, vàng, tỷ giá, số liệu) | `#2563FF` | xanh |
| `productivity` (việc, ghi chú, dev) | `#8B3DFF` | tím |
| `fun` (TV, game, bóng đá, ảnh) | `#FF2D9A` | hồng |
| `system` (máy, mạng, AI quota) | `#FF7A00` | cam |
| `news` (RSS, Hacker News) | `#FFC400` | vàng |

Cách dùng màu nhóm, giống nhau ở mọi chỗ:
- **Nền ô icon:** màu nhóm 16% trên nền thẻ (tối) hoặc 12% (sáng).
- **Nét/hình chính của icon:** màu nhóm trộn 85% với màu chữ, để đọc được trên cả nền sáng và tối.
- **Điểm nhấn thứ hai** (mục 5.2): màu kế bên trên dải gradient, chỉ một mảng nhỏ.
- Màu ngữ nghĩa (success, warning, error, info) **không** dùng làm màu nhóm, để cảnh báo không bị nhầm với danh mục.

## 4. Hình học chung

Mọi hình vẽ (icon, minh hoạ, ô) theo cùng bộ quy tắc, rút từ mark:

- **Góc:** bo tròn, bán kính bằng khoảng 1/8 cạnh của hình. Không có góc nhọn 90° trần, trừ đường kẻ.
- **Nét:** đầu tròn, khớp tròn. Độ dày cố định theo cỡ (mục 5).
- **Mặt cắt (facet):** hình khối được gợi bằng 2–3 mặt phẳng màu sáng/tối khác nhau, ánh sáng từ trên trái, như mark. Không gradient bóng loáng, không highlight trắng mỏng, không bóng đổ mềm.
- **Khe:** giữa các mảnh có khe hở bằng độ dày nét, như khe giữa các ô của mark. Đây là dấu hiệu nhận ra Facet.
- **Phối cảnh:** chính diện hoặc nghiêng nhẹ (isometric nông, khoảng 15–20°), không phối cảnh 3D thật.

## 5. Ba tầng icon

### 5.1 Glyph giao diện (đã có, chuẩn hoá)

Icon nét trong `src/index.html` (`<symbol>`), dùng cho nút, menu, thanh tiêu đề.
- Khung 24×24, chừa 2 px mỗi bên; nét 1,8 (`.i`), đầu và khớp tròn, không tô.
- Một màu, `currentColor`.
- Dùng ở 14–20 px. Không đặt trong ô màu.

### 5.2 Facet: icon có màu, theo skin

Icon có màu cho **lựa chọn và danh mục** (màn chào mừng; sau đó danh mục Add widget, tag Gallery, launcher). Nguyên tắc **cùng hình, khác chất liệu**:

- **Cùng hình ở mọi skin.** Mỗi icon là một vật thể đơn giản (máy tính, sao AI, cặp tài liệu, biểu đồ, sách, nhà, tay cầm, trăng…), vẽ một lần trong `GLYPHS` của `src/facet.js`: các mảnh tô khối trên lưới 48 (`body`, `body2`, `accent`, `cut`), và bản nét trên lưới 24 cho skin vẽ bằng nét. Đổi skin, người dùng vẫn nhận ra icon.
- **Khung, chất liệu và màu theo skin.** Lấy từ ngôn ngữ hình của skin (góc bo, góc vát, viền, ánh sáng), không chỉ đổi màu:

| Skin | Khung | Chất liệu của hình | Logo |
|---|---|---|---|
| Glyx | lục giác như viền mark | pha lê, dải brand mỗi icon một cặp sắc | màu brand gốc |
| Ocean | bong bóng tròn | nước trong, vệt sáng | tô cyan → xanh, toả sáng |
| Mission Control | khung ngoặc HUD | nét hổ phách phát sáng | khung dây hổ phách |
| Aurora | ô bo 14 | cực quang xanh lá → tím | tô xanh lá → tím |
| Neon 84 | ô viền neon | nét đèn hồng/cyan | tô hồng → cyan, sáng mạnh |
| Liquid Glass | ô kính bo 15 | kính màu, viền sáng, vệt phản chiếu | ô kính khúc xạ cầu vồng |
| Forge | tấm sắt vát góc, đinh tán, sọc cảnh báo | kim loại nung (vàng → cam → đỏ), quầng lửa | ô nung đỏ, tam giác trắng nóng, viền sắt |
| PROJECT | ô vát hai góc, mép cyan/đỏ phát sáng | đỏ thẫm phát sáng, bóng cyan lệch | tách kênh đỏ/cyan |
| Hextech | lục giác viền đồng thau | lõi pha lê, hình kem | pha lê viền đồng |
| Phosphor | ngoặc CRT | nét xanh phát sáng | khung dây xanh |
| Lo-fi Café | ô bo 12 màu cà phê | khối mềm màu caramel | khối mềm cam → nâu |
| Grove | ô hình lá | khối mềm lá, đất, nắng | khối mềm xanh lá |
| Tết | ô kem viền vàng kép | sơn mài đỏ | sơn mài đỏ viền vàng |
| Mochi | không khung | sticker pastel, viền trắng và mực tím, nghiêng | sticker |
| Paper | ô giấy viền mảnh | nét mực, một chấm xanh, vệt highlight | nét mực, tam giác xanh |

- Skin của package (bên thứ ba) chưa có chất liệu riêng thì dùng của Glyx (`hasLook`).
- **Logo cũng thuộc skin**: `paintLogo` vẽ lại symbol `#logo` (logo trên thanh tiêu đề) mỗi khi đổi skin; Glyx và skin không có chất liệu riêng giữ mark gốc. Hình khối 20 mặt không đổi, chỉ màu và chất liệu đổi. Icon app và icon khay (file `.ico`) vẫn là mark gốc.
- SVG tự vẽ, không ảnh raster; mỗi lần vẽ có id riêng (`fx…`) cho gradient và filter. Class của icon là `facet` (đừng dùng `.fx`: đó là lớp hiệu ứng của shell, `position:fixed`).
- 25 hình trong `GLYPHS` (thêm đồng hồ, lịch, đồng hồ cát, báo, tick, lưới, đồng xu, thẻ, ghi chú, nhạc, TV, khoá, bọ lỗi, pin, bóng, ảnh, chip).
- Cỡ dùng: 52 px (chào mừng), 24 px (danh mục Add widget), 16 px (tag Gallery), 32 px (khay, taskbar), 48 px (icon pill). Ở 20 px vẫn đọc được ở mọi skin (đã xem trên trang mẫu).

### 5.3 Minh hoạ điểm (spot illustration)

Hình lớn hơn cho **trạng thái trống, màn chào mừng, trang Gallery, website**.
- Cùng ngôn ngữ facet: khối mặt phẳng, khe, ánh sáng trên trái, tối đa 3 màu nhóm cộng màu nền tối `#0B1026`.
- Cảnh nhỏ, một ý: "bàn làm việc gọn với vài ô widget nổi", "hộp thư trống", "đường kết nối bị đứt".
- Không người thật, không bàn tay, không chữ trong hình.
- Cỡ 160–320 px; xuất SVG hoặc PNG 2×, nền trong suốt.

## 6. Emoji

- **Không** dùng emoji trong giao diện shell (nút, dialog, menu, danh mục). Thay bằng glyph (5.1) hoặc facet tile (5.2).
- Trong widget, emoji chỉ còn ở **glance** (khay, pill) vì ở 16 px nó là cách rẻ nhất có màu. Khi bộ facet tile có bản 16–20 px, glance chuyển sang `icon` dạng PNG sinh từ SVG (`host.label.svg`).
- Nội dung người dùng gõ (ghi chú, tên việc) giữ emoji của họ.

## 7. Chữ

- Giao diện: Segoe UI Variable (`--font`). Số hiển thị lớn (`hero-num`) dùng `font-variant-numeric: tabular-nums`.
- Tiêu đề marketing, wordmark: Outfit Bold như brand.
- Nhãn mục và tiêu đề thẻ: chữ hoa nhỏ 10,5–12 px, giãn chữ 0,04–0,06 em, màu `--dim` hoặc `--faint` (đã có trong widget).

## 8. Chuyển động

- 150–200 ms, ease-out, cho mở và đóng. Không nảy.
- Chỉ trạng thái cần chú ý mới động lâu (chấm "đang đá", nhịp CI đang chạy). Tôn trọng `prefers-reduced-motion`.
- Mark xoay chỉ dùng cho loading (đã có).

## 9. Áp dụng

| Bước | Việc | Trạng thái |
|---|---|---|
| 1 | Bỏ emoji khỏi màn chào mừng | **Đã làm** |
| 2 | Chốt phong cách: ba hướng (Hex jewel, Soft 3D, Sticker), rồi theo từng skin với khung và chất liệu riêng | **Đã chốt** (2026-11-27, trên `concepts/theme-samples.html`) |
| 3 | `src/facet.js`: 8 hình × 15 skin, logo theo skin | **Đã làm**; màn chào mừng và logo thanh tiêu đề dùng nó |
| 4 | Facet ở danh mục Add widget, tag Gallery (`TAG_GLYPH`), launcher mini app (skin Glyx giữ icon riêng đã vẽ của Lịch âm, Notes, Vocab; skin khác dùng Facet) | **Đã làm** |
| 5 | Minh hoạ điểm cho trạng thái trống và trang Gallery | Chưa (brief GPT lượt 3 vẫn dùng được: [concepts/gpt-brief-icons.md](concepts/gpt-brief-icons.md)) |
| 6 | Glance: SDK gửi kèm emoji, shell (`frame-calls.js` → `glanceArgs`) vẽ emoji có hình (`EMOJI_GLYPH`, 47 emoji) thành PNG theo skin cho pill; emoji không có hình giữ nguyên. Ô khay vẫn vẽ chữ của glance như trước | **Đã làm** |
| 7 | Icon khay (khi không widget nào hiện trên khay) và icon cửa sổ/taskbar theo skin: shell vẽ mark 32 px thành RGBA, host nhận qua `window_action` `brand-icon:` (`label.rs` `set_brand_icon`). File `.ico` của bộ cài và lối tắt vẫn là mark gốc | **Đã làm** |
