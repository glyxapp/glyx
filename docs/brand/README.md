# Nhận diện thương hiệu Glyx

Ngôn ngữ thiết kế (icon, màu nhóm, minh hoạ): [design-language.md](design-language.md).

Bảng tổng hợp có hình: [index.html](index.html) (mở qua một web server, ví dụ `npx http-server .` ở gốc repo rồi vào `/docs/brand/`).

Mark là vector, vẽ bằng code. Mọi bản khác sinh từ nó. Các script Python cần Python 3 với `numpy` và `Pillow` (`pip install numpy pillow`); `build.mjs` cần Node:

```bash
python tools/brand/mark.py
node tools/brand/build.mjs
npm run icon
```

- [tools/brand/mark.py](../../tools/brand/mark.py) vẽ mark (hình học trong [hexball.py](../../tools/brand/hexball.py), PNG vẽ bằng [svgraster.py](../../tools/brand/svgraster.py), một bộ raster nhỏ cho SVG phẳng, không cần trình duyệt) và viết:
  - `glyx-mark.svg` cùng 6 phương án màu, bản trắng, bản đen, và `glyx-mark-small.svg` cho cỡ 32 px trở xuống;
  - `glyx-mark.png` (1024 px, nền trong suốt, nguồn của bộ icon app) và `png/` (từng phương án 512 px, cỡ 256 và 128);
  - `glyx-construction.svg`, `glyx-build-*.svg` cho trang [index.html](index.html).
- [tools/brand/build.mjs](../../tools/brand/build.mjs) viết wordmark, lockup, `src-tauri/icons/app-icon.svg`, `site/favicon.svg`. Nó cũng thay symbol `#logo` (bản small, khung `0 0 512 512`) trong `src/index.html`, `src/screen.html`, `site/index.html`, `docs/ui/mockup.html` và `docs/ui/themes.html` (chỉ hai trang đó của `docs/ui/`).
- `npm run icon` tạo bộ PNG/ICO/ICNS của app từ `glyx-mark.png`. Sau khi chạy, xoá hai thư mục `android/` và `ios/` nó tạo thêm, vì Glyx không build cho hai nền đó.
- `python tools/brand/hexball.py` viết lại các phương án của mark và bản chuyển động: `concepts/hexa-*.svg`, [concepts/hexa.html](concepts/hexa.html) và [concepts/hexa-spin.html](concepts/hexa-spin.html); thêm `--gif` thì viết cả các GIF `concepts/hexa-spin-*.gif` (qua `svgraster.py`). Không cần chạy khi chỉ dựng lại mark.

## Mark

Một khối 20 mặt (icosahedron) nhìn dọc trục ba, mỗi mặt là một ô lục giác:
- **Khối:** một mặt tam giác chính diện, đỉnh chĩa lên. Viền ngoài là lục giác đỉnh nhọn; thấy 10 trong 20 mặt, các mặt ở rìa dốc nên dẹt lại.
- **Ô lục giác:** mỗi tam giác cắt ba góc, mỗi góc 0,1 cạnh. Ô thu về 0,95 quanh tâm mặt, bo góc 0,18 cạnh ngắn. Chỗ năm ô gặp nhau ở đỉnh thành khe nhỏ.
- **Màu:** gradient brand chạy chéo từ trên trái (cyan) xuống dưới phải (vàng), mỗi ô một màu theo vị trí. Ánh sáng từ trên trái, nhẹ: mặt quay khỏi nguồn sáng chỉ tối đi một chút về `#0B1026`, để nửa dưới vẫn tươi trên nền tối. Tam giác giữa (mặt hướng thẳng ra) không đổ bóng, sáng hơn một chút và lớn hơn 8%: đó là điểm nhấn của mark ở mọi cỡ.
- **Cỡ nhỏ:** từ 32 px trở xuống dùng `glyx-mark-small.svg` (ô thu về 0,88), để khe không bị lấp.

Mark cao 480 trong hộp 512. Khoảng trống quanh mark tối thiểu bằng một phần tư cạnh của nó. Kích thước nhỏ nhất: 16 px (icon), 20 px trong giao diện.

Mark chuyển động chỉ dùng làm loading. Cửa sổ mini app (`src/screen.html`) dựng mark thành khối 3D thật ([src/loader-mark.js](../../src/loader-mark.js), cùng hình học với `hexball.py` và thông số của `mark.py`) và trộn ngẫu nhiên hai kiểu của [concepts/hexa-spin.html](concepts/hexa-spin.html): lăn qua cạnh sang mặt kề bên một đến ba lần (kiểu 1), hoặc xoay như bánh xe quanh trục nhìn một đến ba phần ba vòng (kiểu 2), không xoay hai lần liền nhau. Xoay bánh xe giữ nguyên viền lục giác của mark suốt vòng quay; xoay ngang (kiểu 4) đã thử và bỏ, vì nhìn nghiêng viền không còn là lục giác. Màu gắn theo từng mặt, ánh sáng đứng yên; mỗi lần dừng là một mặt nhìn thẳng ra, đỉnh chĩa lên, nên lúc nghỉ nó chính là mark (test so với symbol `#logo`). Khi hệ thống yêu cầu giảm chuyển động, khối chỉ xoay bánh xe chậm (12 giây một vòng). Đổi `CUT`, `GAP`, `CORNER`, `LIGHT` hay `FOCUS` trong `mark.py` thì đổi theo trong `loader-mark.js`.

## Wordmark và lockup

"Glyx" là Outfit Bold (wght 700, giấy phép OFL, `sdk/fonts/OFL-outfit.txt`), tracking −0,02 em, đã chuyển thành path nên không cần cài font. Lockup ngang: chiều cao chữ hoa = 0,6 chiều cao mark, khoảng cách mark–chữ ≈ ⅕ mark. Slogan: **Desktop widgets for everywhere**.

## Màu

| Vai trò | Màu |
|---|---|
| Brand gradient | `#00D4FF` → `#2563FF` → `#8B3DFF` → `#FF2D9A` → `#FF7A00` → `#FFC400` |
| Hỗ trợ | `#0B1026` `#1E2A65` `#4B3CA6` `#7C3AED` `#A78BFA` `#E0E7FF` |
| Ngữ nghĩa | Success `#22C55E`, Info `#3B82F6`, Warning `#F59E0B`, Error `#EF4444`, Neutral `#64748B` |

Các ô phía trên trái mang nửa lạnh của gradient (cyan → tím), phía dưới phải nửa ấm (hồng → vàng). `#0B1026` là màu chữ và nền tối chuẩn.

## Phương án phối màu

| File | Dùng khi |
|---|---|
| `glyx-mark.svg` / `-vibrant` | Chủ đạo: app, website, store |
| `glyx-mark-blue.svg` | Modern Blue: tài liệu, doanh nghiệp |
| `glyx-mark-violet.svg` | Tech Violet |
| `glyx-mark-green.svg` | Fresh Green |
| `glyx-mark-sunset.svg` | Sunset |
| `glyx-mark-mono.svg` | Monochrome có chiều sâu |
| `glyx-mark-black.svg`, `glyx-mark-white.svg` | Một màu: in ấn, khắc, nền ảnh |

Lockup: `glyx-lockup.svg` (nền sáng), `glyx-lockup-on-dark.svg` (nền tối), `glyx-lockup-mono.svg`, `glyx-lockup-mono-white.svg`. Wordmark riêng: `glyx-wordmark.svg`, `glyx-wordmark-white.svg`.

## Không nên

- Kéo giãn, xoay nghiêng, tô lại từng ô hay lấp các khe.
- Đặt bản Vibrant lên nền nhiều màu; dùng bản trắng hoặc đen.
- Thêm viền, bóng đổ ngoài, hay đặt mark trong ô vuông màu khác (icon app để nền trong suốt).
- Giảm bão hoà dưới 80% trừ khi bối cảnh cần trang nghiêm (ngân hàng, cơ quan): khi đó dùng Modern Blue hoặc Monochrome.
