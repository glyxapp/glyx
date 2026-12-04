# Âm lịch trong widget Calendar

`sdk/lunar.js` tính âm lịch Việt Nam từ thiên văn, không dùng bảng tra và không port mã của ai. Tài liệu này ghi nguồn, các quyết định và cách kiểm lại.

## 1. Thiên văn

| Phần | Nguồn | Độ chính xác |
|---|---|---|
| Ngày Julian | Meeus, *Astronomical Algorithms* (2nd ed., 1998), ch. 7 | Chính xác |
| Thời điểm trăng mới | Meeus ch. 49, đủ 25 số hạng và 14 đối số hành tinh | Lệch DE440 tối đa khoảng 6 giây (đo ở 19 ca sát nửa đêm, §4) |
| Kinh độ Mặt Trời | VSOP87D (Bretagnon & Francou 1988, IMCCE, `ftp.imcce.fr/pub/ephem/planets/vsop87/VSOP87D.ear`), cắt còn 117 số hạng; FK5, chương động IAU 1980 (18 số hạng), tinh sai | Cắt bớt sai tối đa 0,32" trong 1800–2200 so với chuỗi đầy đủ; lệch JPL 0,05–0,22" (1–5 giây thời gian) |
| ΔT = TT − UT | Đa thức Espenak–Meeus đến 2005; giá trị đo của IERS 2005–2025; sau 2025 nối từ 69,1 s về parabol dài hạn (−20 + 32u²) vào năm 2150, như Espenak–Meeus nối các đoạn của họ | Quá khứ: khoảng 1 s. Tương lai: không ai biết. JPL Horizons giữ cố định 69,18 s; Espenak cho 440 s vào năm 2199. Một ngày sát nửa đêm cuối thế kỷ 21 trở đi có thể đổi theo ΔT thật |

## 2. Quy tắc lịch

Theo Aslaksen, *The Mathematics of the Chinese Calendar* (NUS, 2010), lịch Việt dùng cùng quy tắc, khác kinh tuyến:

1. Ngày bắt đầu lúc nửa đêm giờ địa phương.
2. Ngày có trăng mới (sóc) là mùng 1.
3. Tháng chứa Đông chí là tháng 11.
4. Nếu giữa hai tháng 11 có 13 tháng, tháng đầu tiên sau tháng 11 không chứa trung khí là tháng nhuận, mang số của tháng trước nó.

Năm âm lịch đổi vào Tết (mùng 1 tháng 1). "Tháng Tý, Sửu, Dần không nhuận" mà vài nguồn nêu chỉ là thực tế quan sát từ 1645, không phải quy tắc (Aslaksen §4.7), nên không cài.

## 3. Giờ địa phương theo thời kỳ

| Từ | Giờ | Nguồn |
|---|---|---|
| 1/1/1968 | UTC+7 | Quyết định 121-CP ngày 8/8/1967 (Phạm Văn Đồng ký): tính âm lịch theo giờ chính thức UTC+7. Aslaksen p.29: Tết Mậu Thân miền Bắc 29/1/1968, miền Nam 30/1 |
| 1/1/1929 | UTC+8 | Bản tin KHCN số 49 (VAST, 1/2019, dẫn Hoàng Xuân Hãn): miền Bắc theo múi giờ thứ 8 tới 1967; giai đoạn 1946–1954 theo Vạn niên thư Trung Quốc |
| trước 1929 | Kinh tuyến Bắc Kinh (116°25'E, UTC+7:45:40) | Theo VAST/Hoàng Xuân Hãn, lịch Hiệp Kỷ (1813–1945) không khác lịch Trung Quốc; lịch Trung Quốc dùng kinh tuyến Bắc Kinh trước 1929 (Aslaksen, Rule 1) |

Chưa xử lý, ghi để biết:

- **Miền Nam 1968–1975** vẫn dùng UTC+8. Glyx theo lịch miền Bắc, tức lịch chính thức hiện nay.
- **1800–1812** Gia Long còn dùng lịch Vạn Toàn theo phép Đại Thống (khí trung bình), nên tháng nhuận có thể khác lịch thời đó.
- **Trước 1929** có nguồn (Wikipedia tiếng Anh, dẫn Selin 2008) nói lịch Hiệp Kỷ khác lịch Trung Quốc từ 1841 vì kinh độ. Nguồn gốc là Hoàng Xuân Hãn, *Lịch và lịch Việt Nam* (1982) và Lê Thành Lân (JAHH 22:431, 2019); chưa đọc được bản đầy đủ.

## 4. Đã kiểm

**Đài Thiên văn Hồng Kông (HKO), 1901–2100, theo quy ước của HKO** (Bắc Kinh trước 1929, UTC+8 sau): `node tools/lunar/hko.mjs <thư mục>`, với các file `https://www.hko.gov.hk/en/gts/time/calendar/text/files/T{YYYY}e.txt`.

- Ngày âm: khớp 73.018/73.048 ngày. Khác duy nhất tháng 4/1906 (trăng mới 23:52 giờ Bắc Kinh).
- Ngày bắt đầu tiết khí: khác 7 lần. 6 lần trong 1909–1913, đều cách nửa đêm Bắc Kinh 6–26 phút. HKO nhiều khả năng ghi lại lịch thời đó, vốn tính bằng phương pháp cũ. Lần thứ 7 là Đại hàn 1979: JPL cho 23:59:55 ngày 20/1 (UTC+8), Glyx cho 23:59:57 ngày 20/1, còn HKO ghi 21/1. HKO tự ghi chú các ca sát nửa đêm có thể sai một ngày.

**JPL DE440 (Horizons)**: `node tools/lunar/de440.mjs`. Có 19 thời điểm (7 lần trăng mới, 12 tiết khí) trong 1800–2199 cách nửa đêm địa phương dưới 60 giây. DE440 đặt cả 19 vào cùng ngày với Glyx; lệch lớn nhất 5,5 giây.

**Các mốc đã biết**: Tết 1968, 1985, 2007, 2020, 2023, 2024, 2025, 2026, 2030 (2/2, sớm hơn Trung Quốc một ngày); tháng nhuận 2020 (4), 2023 (2), 2025 (6), 2028 (5), 2033 (11). Theo VAST, tháng âm ở Việt Nam bắt đầu 6/3/2019 và 14/12/2020, sớm hơn Trung Quốc một ngày: khớp.

**So với mã cũ** (port từ mã của Hồ Ngọc Đức, UTC+7 cho mọi năm), 1800–2199:

- Trước 1968: 133 tháng khác, vì mã cũ dùng UTC+7 cho cả thời kỳ lịch còn theo UTC+8 và giờ Bắc Kinh.
- Từ 1968: 16 tháng khác, trong 2054–2199. 2 tháng là ngày mã cũ đánh số 0. Các tháng còn lại có trăng mới sát nửa đêm, nên kết quả phụ thuộc ΔT tương lai.
- Mã cũ đánh số "ngày 0" ở 13/4/1877, 16/3/1885, 7/5/2054 và 9/4/2062 (khi chạy ở UTC+8 thêm 1939, 1947, 2009).
- Tên can chi, giờ hoàng đạo và đổi ngược âm sang dương khớp ở mọi ngày.

## 5. Màn hình Lịch âm (mini app)

Calendar là một mini app (docs/extension-kinds.md §3): thẻ giữ nguyên, và có thêm một màn hình riêng, mở từ nút trên đầu thẻ, lưới Mini apps, bảng lệnh hay cửa sổ riêng.

```json
"contributes": { "apps": [{ "id": "lunar", "name": { "en": "Lunar calendar", "vi": "Lịch âm" }, "widget": {}, "screen": { "entry": "index.html", "route": "month", "surfaces": ["page", "window"] } }] }
```

- Cùng trang `index.html`; `host.mode === "panel"` thì `main.js` chuyển sang `screen.js` (`LunarScreen.render`), mã của thẻ (almanac, `invalidate()`, các nút trên thanh tiêu đề) không chạy. CSS ẩn khối của thẻ và đặt lại `body`, vì màn hình mang cùng `data-variant` với thẻ.
- Route `month`, không tham số thì mở ở hôm nay; `openPanel("month", { date: "YYYY-MM-DD" })` mở ở một ngày. Ngày đang chọn giữ trong trang, không qua route, và không lưu: mở lại là về hôm nay.
- Luôn hiện ngày âm, bất kể tùy chọn `lunar` của thẻ; theo `firstDay` và `weekNumbers`.
- Ngày lễ là `HOLIDAYS` trong `screen.js`, bản sao của preset "Holidays (VN)" (`manifest.presets[0]`), vì trang không đọc được manifest; `test/sdk/glyx.calendar.test.mjs` giữ hai bản bằng nhau. Một ngày của bạn trùng tên ngày lễ cùng ngày (đã áp preset) chỉ hiện một lần.
- Khung ngày: ngày âm, tháng nhuận, tháng đủ/thiếu, can chi ngày/tháng/năm, tiết khí (và "bắt đầu hôm nay"), giờ hoàng đạo, ngày lễ và ngày của bạn, mùng 1, rằm và tiết kế tiếp.
- Đổi ngày: dương sang âm là ngày được chọn; chọn một bên thì bên kia điền theo, trừ ô đang gõ (ô ngày dương khi đang có focus, các ô âm lịch khi đang gõ dở). Âm sang dương dùng `toSolar` rồi đổi ngược lại để kiểm: ngày 30 của tháng thiếu bị báo lỗi (khác `lunarDate`, vốn dời ngày giỗ 30 về 29), tháng nhuận chỉ chọn được khi năm đó nhuận đúng tháng ấy, năm trong 1800–2199. Dưới đó là ngày âm ấy rơi vào ba năm tới (ngày giỗ).
- Thêm ngày của bạn (`config.events` là `"quick": true`, `$append`; xoá bằng `$removeAt` với `$expect`, có Hoàn tác) khi host có `config.patch.list`. Trong cửa sổ riêng, "Đã thêm", lỗi lưu và Hoàn tác hiện ở dòng thông báo `#sc-msg` của màn hình (khoảng 8 giây), vì `host.toast` vẽ trong cửa sổ chính; trên dashboard vẫn là toast. Ngày âm lưu dạng `L MM-DD` theo tháng thường, kể cả khi chọn một ngày tháng nhuận, như ngày giỗ vẫn tính.
- Tốn kém: 43 lần `describe()` cho một tháng (khoảng 1–4 ms khi đã chạy nóng; lần mở đầu tiên chậm hơn vì JIT). Sáu tháng gần nhất giữ trong bộ nhớ; chọn ngày khác trong tháng chỉ đổi hai ô và khung ngày; mỗi phút không vẽ gì, trừ khi sang ngày mới (ngày chọn theo hôm nay nếu đang là hôm nay) hay sang giờ mới (chỉ đổi giờ hoàng đạo).
- Phím: mũi tên một ngày/một tuần, PageUp/PageDown hay `[` `]` một tháng (Shift: một năm, kể cả Shift+`[` `]`, tức `{` `}`), T hay Home về hôm nay (mũi tên và Home chỉ có tác dụng trong lưới tháng; focus không rơi về đầu trang khi khung ngày vẽ lại), F1 liệt kê các phím; T, `[` và `]` tắt được (tuỳ chọn `keys`, mặc định bật) và không bao giờ chạy trong ô nhập. Bấm tiêu đề tháng để mở "Đến tháng", bảng chọn do trang tự vẽ (không còn `<input type="month">`, vốn hiện theo ngôn ngữ của WebView), trong 1800–2199; Esc rời ô nhập rồi đóng màn hình trên dashboard (cửa sổ riêng đóng bằng nút ✕ của nó). Ctrl, Alt, Meta để nguyên cho bảng lệnh.
- Giới hạn: mỗi plugin một màn hình, theo cấu hình của widget Calendar đầu tiên đang chạy trên các trang. Không có widget Calendar nào thì màn hình vẫn mở, như instance riêng của app (`@app:glyx.calendar`, docs/extension-kinds.md §3.6; `src/apps.js`, `state.rs` `build_apps`), với mặc định của manifest và những gì màn hình đã lưu (glyx.yml `apps:`). Tên app là `{ en, vi }`; shell hiện theo ngôn ngữ giao diện.
