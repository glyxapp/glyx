# Bộ đồ nghề cho plugin: định dạng, giao diện, biểu đồ, dev server

> Trạng thái: **Đã làm** (2026-11-28) · Bổ sung cho [widget-architecture.md](widget-architecture.md) (SDK), [data-tables.md](data-tables.md) (bảng), [widget-data.md](widget-data.md) (state, nguồn).

Viết Portfolio (mini app đầu tư) cho thấy một app kha khá phức tạp tốn phần lớn công vào những thứ mọi app đều cần: định dạng số tiền và ngày, tab, thẻ số liệu, bảng, ô nhập, biểu đồ, và một chỗ để chạy thử plugin mà không cần dựng Glyx. Tài liệu này là những thứ đó, đã có trong SDK.

## 1. `host.format`

Số, tiền, phần trăm và ngày theo ngôn ngữ của người dùng (`host.locale`) và múi giờ của dashboard. `supports("format")`.

| Hàm | Ví dụ (vi-VN) |
|---|---|
| `money(v, "VND")` | `1.234.567 ₫` |
| `money(v, "VND", { short: true })` | `95k`, `1,2 tr`, `1,25 tỷ` (tiếng Anh: `95K ₫`, `1.2M ₫`, `1.25B ₫`) |
| `money(v, "USD")` | `59.306,40 US$` |
| `money(v, cur, { signed: true })` | `+5.000 ₫`, `−2 tr` |
| `number(v, { digits, min, compact })` | `1.234,57` |
| `percent(p, { digits, signed })` | `+12,3%`; một số làm tròn về 0 thì không dấu (`0,0%`) |
| `date(d, { style, time })` | `28/11/2026`; `style: "long"` `28 tháng 11, 2026`; `"weekday"` `Th 7, 28/11/2026` |
| `relative(when)` | `5 phút trước`, `in 2 days` |
| `parseNumber(text)` | `"95.000"` 95000, `"1,5"` 1,5, `"1.234,5"`, `"1,234.5"`, `"95k"`, `"1,2tr"`, `"1.5 tỷ"`; `null` khi không phải số |

`parseNumber` đọc số như người Việt gõ: dấu chấm với nhóm ba chữ số là phân cách nghìn (`95.000`), trừ khi theo sau là đơn vị (`1.5tr` là 1,5 triệu); có cả hai dấu thì dấu cuối là thập phân. Test: `test/sdk/format.test.mjs`.

## 2. Giao diện dùng chung (`glyx-sdk.css`, tiền tố `g-`)

Những mảnh một màn hình mini app hay dùng, bằng token của theme nên theo mọi skin, sáng và tối:

| Class | Là gì |
|---|---|
| `.g-tabs` > `button.g-tab[aria-selected]` | Tab, gạch dưới tab đang chọn |
| `.g-seg` > `button[aria-pressed]` | Chọn một trong vài (VND/USD, 1T/3T/1N) |
| `.g-kpis` > `.g-kpi` > `span` + `b` + `small` | Thẻ số liệu; `.g-kpi.up` / `.down` tô theo tăng giảm |
| `.g-card` (> `h3`) | Khối có nền |
| `table.g-table` (`th.num`, `td.num` canh phải) | Bảng |
| `label.g-field` > `span` + `input`/`select`/`textarea` | Ô nhập có nhãn |
| `.g-up`, `.g-down` | Chữ tăng, giảm |
| `.g-chart`, `.g-tip`, `.g-legend` | Của biểu đồ (§3) |
| `header.g-apphead` > `h1` (+ `.g-grow`, `.btn.primary`) | Header của màn hình: tên app (icon + 19px/600), công cụ, một nút chính bên phải |
| `.g-page` (`.narrow`) | Chiều rộng và lề trang (`--page-max`, `--page-max-narrow`, `--page-px`) |
| `.g-answer` | Con số lớn duy nhất dưới header (`--answer-size`) |
| `nav.g-nav` > `a`/`button[aria-current]` | Thanh điều hướng bên, mục đang mở tô `--sel-bg` |
| `button.g-switch[role=switch][aria-checked]` (hoặc `input[type=checkbox].g-switch`) | Công tắc bật/tắt, 36×20 |
| `button.g-icon-btn[aria-label]` (`.sm`) | Nút chỉ có icon, 32px (nhỏ 28px); luôn có `aria-label` |
| `.g-chip` (`button.g-chip[aria-pressed]`) | Nhãn, hoặc bộ lọc |
| `.g-menu[role=menu]` > `button.g-mi[role=menuitem]` (`.danger`, `hr`) | Menu |
| `.g-empty` > `.g-empty-icon` + `h2` + `p` + `.g-empty-actions` | Trạng thái trống kèm lối vào (`.small` trong cột bên) |
| `.g-eyebrow`, `kbd` | Tiêu đề nhỏ chữ hoa; phím |
| `.g-sr` | Chữ chỉ trình đọc màn hình đọc |

Tiền tố `g-` để class của plugin không đụng chúng. Ví dụ dùng: `examples/module-widget/index.html`.

Trạng thái chọn là nền phẳng, không viền hay vạch màu: `--sel-bg` cho mục đang mở của danh sách hay nav, `--sel-bg-quiet` cho tab, segment hay ô. Viền ô nhập là `--field-border` (3:1 so với nền trang); `--border` để kẻ chia. Cỡ chữ theo thang của shell: `--fs-tag` 11, `--fs-eyebrow` 11.5, `--fs-meta` 12, `--fs-desc` 12.5, `--fs-label` 13, `--fs-text` 13.5, `--fs-title` 19. Các control dùng chung có một kiểu viền focus (2px accent), giữ nguyên cả ở skin cắt góc.

`host.ui` cho bàn phím và trình đọc màn hình: `keepFocus(root, draw)` chạy một lần vẽ lại `root` rồi trả focus về phần tử đang có nó (tìm theo `id` hoặc `data-key`), để màn hình vẽ lại theo chu kỳ hay sau mỗi câu trả lời không làm rơi focus về trang; `tabs(list, { onSelect, vertical })` biến các nút `role=tab` thành mẫu tabs của ARIA (một tab trong thứ tự Tab, phím mũi tên, Home, End); `announce(text, { assertive })` đọc một thay đổi (Đã sao chép, Đã lưu, Đúng/Sai, lỗi) qua live region.

## 3. Biểu đồ (`/_sdk/glyx-charts.js`)

Một script riêng, nạp khi cần: `<script src="/_sdk/glyx-charts.js"></script>` sau SDK, rồi dùng `GlyxCharts` (kiểu ở `glyx-sdk.d.ts`). SVG, màu theo theme, có đường dọc và bảng số khi rê chuột, vẽ lại khi khung đổi rộng.

```js
const chart = GlyxCharts.line(el, {
  x: days,
  series: [{ name: "Giá trị", values }, { name: "Vốn", values: costs, dash: true }],
  band: [0, 1],                        // vùng giữa hai đường: --up khi đường đầu ở trên, --down khi ở dưới
  format: (v) => host.format.money(v, "VND", { short: true }),
  xFormat: (d) => host.format.date(d),
});
chart.update({ series });              // vẽ lại với dữ liệu mới
GlyxCharts.bars(el, { labels, values, format });   // cột từ 0: trên 0 màu --up, dưới 0 màu --down; hay một màu (`color`)
```

Chỉ một trục (không bao giờ hai thang đo trên một biểu đồ); vạch trục tròn (1, 2, 2,5, 5 × 10ⁿ, `GlyxCharts.ticks`); màu các đường theo thứ tự `--accent`, `--series-4`, `--series-3`… cố định theo đường, không theo thứ hạng. Biểu đồ của Portfolio là nguồn của nó. Test: `test/sdk/plugin-dev.test.mjs` (vạch trục).

## 4. Chạy thử plugin không cần Glyx

### 4.1 Dev server

```
node tools/plugin-dev/server.mjs packages/cleon.portfolio [port]
```

Mở `http://localhost:5170`. Trang của plugin chạy **SDK thật** trong một iframe sandbox như trong Glyx; trang bao quanh đóng vai shell (`tools/plugin-dev/harness.js`), và `host-core.mjs` trả lời lời gọi của SDK như shell và host làm: option (mặc định từ manifest, `config.patch` chỉ option `quick`), `fetch` qua server và chỉ tới host có trong `permissions.net`, storage, state (luật gộp lấy từ chính `glyx-sdk.js`), bảng (`db.*`, kiểm bằng luật của SDK), nguồn (một trang: mọi khoá trang xin đều do nó tải), toast, thông báo, alarm, clipboard (ghi vào cột bên phải).

Thanh trên: thẻ hay màn hình mini app, cỡ, sáng tối, tiếng Việt hay Anh, *Refresh*, *Reset data*, và chạy một lệnh của gói (`contributes.commands`) với chữ gõ vào, như bảng lệnh. Option và state giữ trong `localStorage` của trình duyệt, theo plugin. `?trace=1` ghi mọi lời gọi (cả nguồn và state). `?sandbox=0` bỏ sandbox cho trình duyệt nhúng không nạp iframe sandbox (browser pane của Claude chặn chúng); trang khi đó cùng origin với trang ngoài, điều Glyx không bao giờ cho.

Nguồn do Glyx cung cấp trả về số liệu bịa (`tools/plugin-dev/samples.mjs`): `keys` và `aiUsage`, cần đúng quyền của chúng, cùng một giờ thì cùng số, nên xem được Typing và các widget mức dùng AI ở đây, cả thẻ lẫn panel. Không có ở đây: nguồn `system`, pack, video, secret, label thật, pet, assistant; gọi tới chúng là `UNSUPPORTED`.

### 4.2 Mock host cho test

```js
import { mockHost } from "../../tools/plugin-dev/mock-host.mjs";
const p = await mockHost("packages/cleon.portfolio", { locale: "vi-VN" });
const done = await p.command("add", "mua 100 FPT 95k");   // { ok, say }
p.rows("txns");      // các hàng của bảng, kèm id
p.state("prices");   // giá trị của một state
p.said;              // [["toast", "Đã lưu"], ["notify", …]]
p.run("sums")        // hàm của trang (biến toàn cục của script)
```

SDK thật và script của plugin (theo thứ tự `<script src>` của trang) chạy trong một VM Node, với một DOM giả nhận mọi thao tác mà không dàn trang, và `host-core.mjs` trả lời. Hợp để test cái plugin giữ và làm (state, bảng, lệnh, toast), không phải trông thế nào. Chỉ chạy script thường: plugin viết bằng module test các module của nó trực tiếp (§5). Test: `test/sdk/plugin-dev.test.mjs`.

## 5. Plugin viết bằng ES module

`examples/module-widget` (Reading log): sổ sách đã đọc, là một ví dụ đủ các mảnh trên.

```html
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-charts.js"></script>
<script type="module" src="main.js"></script>
```
```js
import { host } from "/_sdk/glyx-sdk.mjs";   // cùng SDK như <script>, trả `host` của nó
import { monthsOf, parseBook } from "./book.js";
```

- Bảng `books` (`shape: "table"`, trường `done` có `index: true`), ghi bằng `insert`, đọc bằng `query`.
- Lệnh `book: Dế Mèn, 120` từ bảng lệnh.
- Số và ngày bằng `host.format`, biểu đồ cột bằng `GlyxCharts.bars`, thẻ số liệu bằng `.g-kpi`.
- Phần tính toán ở `book.js`, một module thuần, test import trực tiếp.

Chạy: `node tools/plugin-dev/server.mjs examples/module-widget`. Cài vào Glyx như mọi gói (thư mục vào `plugins\` của thư mục dữ liệu, hay zip qua Gallery).

## 6. Hai bẫy đã gỡ

- **`<form>` trong trang plugin.** Iframe của plugin trước chỉ có `allow-scripts`, nên một form không bao giờ gửi, kể cả sự kiện `submit` cũng không tới trang: nút *Lưu* của Portfolio không làm gì, không báo gì. Giờ là `sandbox="allow-scripts allow-forms"` ở mọi chỗ shell dựng khung plugin; CSP của trang plugin vẫn có `form-action 'none'`, nên form không gửi được đi đâu, chỉ trang nghe `submit` (và nên `preventDefault`). Test `every plugin frame is sandboxed alike` (`test/repo/structure.test.mjs`).
- **`host.toast` quá 5 lần một phút.** Lần thứ sáu trước reject `RATE_LIMITED`, thường không ai bắt (một trang báo "Đã lưu" sau mỗi lần ghi nhanh). Giờ nó trả `null` và không hiện (falsy, như `false` của một toast không ai bấm nút: trang đã đặt Undo trong đó phân biệt được hai trường hợp và đưa Undo ra cách khác, như Notes làm trên dòng thông báo của nó); lỗi khác vẫn reject.
