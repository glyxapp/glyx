# Kiến trúc widget

Tài liệu này mô tả một widget gồm những phần nào, mỗi phần cư xử ra sao khi widget đổi cỡ, hành động (nút, toolbar, ô tìm kiếm) đặt ở đâu, trạng thái nằm ở đâu, và đâu là hợp đồng giữa host, SDK và plugin. Mục tiêu là một mô hình đủ chung để người ngoài viết widget bằng SDK vẫn xử lý được các trường hợp của họ, không chỉ 14 widget có sẵn.

Đọc kèm: [widget-sizes.md](widget-sizes.md) (bậc cỡ, lưới 24 × 16, phần host đã làm), [grid.md](grid.md) (lưới, `data-fit`, `data-bottom`), [DESIGN.md](DESIGN.md) §4 (manifest, quyền, SDK; host hiện nói apiVersion 3, bề mặt đầy đủ ở `sdk/glyx-sdk.d.ts`). Dữ liệu tách khỏi plugin (gói ngôn ngữ, hình, theme tải về): [packs.md](packs.md).

Mockup: [ui/anatomy.html](ui/anatomy.html) (launch `ui-mockup`, http://localhost:5180/anatomy.html): Weather, Markets, Tech news ở mọi dạng khai báo, đúng px ở 1282, tô viền từng phần theo vai trò, header xếp hành động theo chỗ và tràn vào ⋯ (nút *Mở ⋯*), panel tìm mã của Markets.

Mục 13 là vòng phản biện: các lỗ hổng tìm thấy, điều chỉnh và thứ tự làm mới.

Ký hiệu trạng thái: **[có]** đã có trong code, **[đề xuất]** chưa làm.

## 1. Ba lớp

| Lớp | Ở đâu | Sở hữu |
|---|---|---|
| **Host** (shell) | `src/` | khung thẻ, header, nút hệ thống, cỡ trên lưới, panel mở rộng, menu ⋯, ghi `glyx.yml`, quyền |
| **SDK** | `sdk/glyx-sdk.js`, `.css`, `.d.ts` | hợp đồng: sự kiện cỡ, thuộc tính `data-*`, các cơ chế thích nghi, API gọi host, kiểu chữ và token màu |
| **Plugin** | `plugins/<id>/` | dữ liệu, các phần nội dung, quy tắc phần nào hiện ở cỡ nào, xử lý hành động |

Nguyên tắc chia việc: **cái gì giống nhau ở mọi widget thì host hoặc SDK làm**, plugin chỉ khai báo. Một plugin không phải tự vẽ nút refresh, tự đo xem còn chỗ cho toolbar không, hay tự viết logic "ẩn dần các dòng cuối". Nó nói "đây là toolbar, đây là danh sách, phần này quan trọng hơn phần kia", và phần còn lại tự chạy.

Plugin chạy trong iframe sandbox (`allow-scripts allow-forms`, origin đục; form chỉ trang nghe được, CSP `form-action 'none'` không cho gửi đi). Mọi thứ nằm ngoài khung iframe (header, menu ⋯, panel mở rộng) phải do host vẽ; plugin chỉ điều khiển chúng qua SDK. Đây là lý do header và hành động phải là API khai báo, không phải HTML tự do.

## 2. Giải phẫu một widget

```
┌─ Khung (host) ────────────────────────────────────────────────┐
│ ● TIÊU ĐỀ          [toolbar của plugin]     ⤢  ↻  ⚙  ⋯       │ ← Header (host)
├───────────────────────────────────────────────────────────────┤
│  Thân (plugin, iframe)                                        │
│  ┌ hero ──────────────┐ ┌ detail ─────────────────────────┐   │
│  │  ☁ 28°             │ │ Hà Nội · Overcast · H30 L25     │   │
│  └────────────────────┘ └─────────────────────────────────┘   │
│  ┌ series ───────────────────────────────────────────────┐    │
│  │ Now 12h 14h 16h 18h ...                               │    │
│  └───────────────────────────────────────────────────────┘    │
│  ┌ collection ───────────────────────────────────────────┐    │
│  │ T7 ☁ 31°  CN ☁ 30°  T2 ☀ 29° ...                       │    │
│  └───────────────────────────────────────────────────────┘    │
│  footer: Weather data by Open-Meteo.com          (data-bottom) │
└───────────────────────────────────────────────────────────────┘
       ╰ grip kéo cỡ (host)        ╰ chấm trạng thái + dải lỗi (host)
```

### 2.1 Khung, host vẽ

- **Thẻ:** nền (`card` / `plain` / `tinted`), viền, bo góc, accent riêng, mật độ, cỡ chữ (Settings › Appearance). **[có]**
- **Grip kéo cỡ** ở mép dưới, nam châm về bậc. **[có]**
- **Chấm trạng thái** trong header: xanh ok, vàng đang tải, đỏ lỗi. **[có]**
- **Dải lỗi** (`.w-err`) dưới header khi `setStatus("error")`, khối "Needs setup" khi thiếu cấu hình bắt buộc. **[có]**

### 2.2 Header, host vẽ

Từ trái sang:

1. **Chấm trạng thái** + **tiêu đề** (cắt `…` khi hẹp). **[có]**
2. **Toolbar của plugin** (mục 5): các hành động plugin khai báo, host vẽ **[có]** (`src/actions.js`). RSS vẫn tự vẽ toolbar trong iframe với `setHeader({ inline: true })` cho tới khi được chuyển (đợt 3).
3. **Nút hệ thống:** ↻ refresh **[có]**, ⚙ settings **[có]**, ⋯ menu tràn **[có]**. Panel (mục 6) **[có]**, mở bằng hành động `panel` của plugin hay `host.openPanel`; một nút ⤢ mở rộng riêng của host **[đề xuất]**. Ẩn khi không trỏ chuột, như hiện nay.

Header cao 30 px. Ở cao 2 hàng hoặc rộng mini, header chỉ hiện khi trỏ chuột (`head-hover`, widget-sizes.md §4.5) **[có]**; lúc đó toolbar của plugin cũng chỉ hiện khi trỏ, hoặc dồn hết vào ⋯.

### 2.3 Thân, plugin vẽ

Thân là trang của plugin, cao đúng bằng khung, không bao giờ cuộn trên dashboard (grid.md §4.1). Nó được ghép từ các **phần** (part). Mỗi phần có **một vai trò**; vai trò quyết định cách phần đó thích nghi với cỡ (mục 3).

### 2.4 Lớp nổi, host vẽ

- **Menu ⋯:** hành động không còn chỗ trong header, cộng Refresh và Widget settings. **[có]**
- **Panel mở rộng:** widget mở to ra trong một lớp phủ trên dashboard, được phép cuộn, dành cho tìm kiếm, chi tiết một mục, xem tất cả (mục 6). **[có]**
- **Hộp thoại xác nhận gốc** của hệ điều hành (đã có cho Claude sign-in, AI usage setup). **[có]**

Popover nhỏ bên trong iframe (tooltip, dropdown ngắn) vẫn được, nhưng chỉ khi vừa trong khung. Mọi thứ cần nhiều chỗ hơn khung thì dùng panel.

## 3. Phần và vai trò

Mỗi phần trong thân được gắn một vai trò bằng `data-part="<vai trò>"` **[có]** (đã có trong SDK, xem cuối mục). SDK dựa vào vai trò để áp các cơ chế thích nghi mặc định; plugin vẫn có thể ghi đè bằng CSS.

| Vai trò | Là gì | Ví dụ | Thích nghi mặc định |
|---|---|---|---|
| `glance` | Một con số hoặc một dòng tóm tắt, đủ ý khi đứng một mình | 28°, 10:42, CPU 13 %, 5h 42 % | luôn hiện; co chữ theo `--rows` (24–64 px); là thứ duy nhất ở mini |
| `hero` | Phần chính, to, nhìn là thấy | giờ + ngày, nhiệt độ + icon + nơi, vòng đếm Timer, tờ lịch | co theo `--rows`; đứng trên ở cột hẹp, sang trái ở bề ngang |
| `detail` | Thông tin phụ, dạng nhãn–giá trị hoặc dòng nhỏ | H/L, độ ẩm, gió; gói Ultra; múi giờ | ẩn khi không đủ chỗ (ưu tiên thấp) |
| `series` | Một chuỗi theo thời gian hay danh mục, số ô co giãn theo bề ngang | giờ tới, 7 ngày, biểu đồ cột theo giờ, sparkline | số ô = `floor(rộng / cỡ ô tối thiểu)`; ẩn ở cao `line` |
| `collection` | Danh sách hoặc lưới mục, số mục theo chỗ | tin, mã chứng khoán, việc, dịch vụ, bookmark | `data-fit`: bớt mục từ cuối; bề ngang `half` trở lên thì chia 2 cột |
| `chart` | Hình vẽ lấp chỗ còn lại | đồ thị CPU, biểu đồ giá, mặt đồng hồ | `flex:1`, vẽ lại theo kích thước thật (`onSize`) |
| `controls` | Điều khiển nằm trong thân (không phải toolbar) | Start/Skip của Timer, ô "Add a task", chip phút | luôn hiện nếu widget là công cụ; thu thành icon ở hẹp |
| `footer` | Dòng nguồn, thời điểm cập nhật, tổng | "as of 10:10", ghi công Open-Meteo, "3 left" | `data-bottom`: dính đáy; ẩn ở cao `line`, chuyển thành `title` |
| `media` | Ảnh, video, slide lấp khung (thêm sau phản biện, 13.1d) | ảnh tin RSS, slides, ảnh camera | `object-fit: cover`, tỉ lệ theo khung; ẩn trước tiên khi thiếu chỗ ở `narrow` × `short` |
| `notice` | Việc người dùng cần làm (thêm sau phản biện, 13.1d) | "Sign in with Claude", "1 feed lỗi", "Cần API key" | luôn hiện, đè lên phần ưu tiên thấp; ở cỡ nhỏ thu thành ⚠ trên glance |

Hai vai trò bắt buộc cho **mọi** widget: `glance` (để có cỡ mini, pill và icon tray) và ít nhất một phần nội dung chính (`hero` hoặc `collection`). Các vai trò còn lại tuỳ.

Đã có trong SDK **[có]**: `data-part` với mặc định theo vai trò (mục 4.3), `.glance` / `.hero-num`, `media` lấp khung bằng `object-fit: cover`, `chart` lấp chỗ còn lại, `footer` tự dính đáy như `data-bottom`, `notice` màu cảnh báo. Token màu biểu đồ `--series-1..6`, `--up`, `--down`, `--grid-line` đổi theo theme.

Vai trò không phải là thẻ HTML cố định: một phần có thể là `<div>`, `<ul>`, `<svg>`. SDK chỉ đọc thuộc tính.

## 4. Kích thước và thang nội dung

### 4.1 Bốn con số trong manifest

```json
"size": {
  "shapes": ["3x2", "6x2", "6x4", "12x2", "6x8", "12x4", "12x8", "24x4"],
  "default": "6x8",
  "adaptive": false
}
```

- `shapes`: các dạng của bậc mà widget có bố cục riêng. **[có]**
- **min / max**: không cần ghi, là hộp bao của `shapes`. **[có]**
- `default`: cỡ khi mới thêm. Chọn cỡ nhỏ nhất mà widget trông "đủ" (widget-sizes.md §7). **[có]**
- `adaptive`: widget có phần `collection` hay chia trang được, nên có thể thấp hơn nội dung của nó. **[có]**

### 4.2 Thang nội dung

Mỗi widget có một **thang nội dung**: danh sách các phần theo thứ tự ưu tiên, và với mỗi lớp cỡ thì phần nào hiện, ở dạng nào. Đây là bảng plugin phải nghĩ ra trước khi viết code (mục 9 có thang của 14 widget).

Ví dụ Weather:

| Phần | mini 3×2 | tiny 6×2 | small 6×4 | medium 6×8 | medium · ngang 12×4 | large 12×8 | large · dải 24×4 |
|---|---|---|---|---|---|---|---|
| glance (nhiệt độ) | **28°** + icon | 28° + icon | trong hero | trong hero | trong hero | trong hero | trong hero |
| hero | | + nơi | icon 48, 40 px, nơi, trạng thái | như small | bên trái | trên trái | khối 1 |
| detail | | | H/L | H/L + 6 ô số liệu | H/L | 6 ô số liệu | H/L, mưa % |
| series: giờ tới | | | 4 giờ | 6 giờ | | biểu đồ 12 giờ | khối 2: 12 giờ |
| collection: 7 ngày | | | | | 7 ngày bên phải | 7 ngày dưới biểu đồ | khối 3: 7 ngày |
| footer (Open-Meteo) | `title` | `title` | dòng nhỏ | dòng nhỏ | dòng nhỏ | dòng nhỏ | dòng nhỏ |

Đọc theo cột: **mini chỉ có nhiệt độ, medium có thời tiết hôm nay theo giờ, large có cả tuần**. Đọc theo hàng: mỗi phần **xuất hiện ở một lớp** rồi **lớn dần** (4 giờ → 6 giờ → biểu đồ 12 giờ), không có phần nào tự nhiên biến mất khi widget to lên.

Ba quy tắc cho mọi thang:

1. **Thêm, không phóng to.** Lên một bậc là hiện thêm phần tiếp theo trong thang. Chỉ `glance` và `hero` được phóng to theo `--rows`, và có trần (64 px).
2. **Đổi hướng theo bề ngang, đổi lượng theo chiều cao.** Rộng `half` / `full` thì xếp phần thành cột cạnh nhau (hero trái, collection phải); cao hơn thì thêm mục vào `series` / `collection`.
3. **Cỡ lệch bậc rơi về bậc dưới.** 6×6 dùng thang của 6×4 cộng phần dư cho `collection` / `chart` (widget-sizes.md §3.3).

### 4.3 Năm cơ chế thích nghi

Theo thứ tự SDK áp dụng. Plugin bình thường chỉ cần cơ chế 1 và đánh dấu cho 3, 4.

| # | Cơ chế | Plugin làm gì | Trạng thái |
|---|---|---|---|
| 1 | **Hiện/ẩn theo lớp cỡ** | `data-min-w="half"`, `data-min-h="short"`, `data-max-h="line"` trên một phần; SDK đặt `data-off`. Mặc định theo vai trò: `footer`, `detail`, `series` cần cao `short` | **[có]** |
| 2 | **Đổi bố cục theo bề ngang** | CSS theo `html[data-w]`: `narrow` xếp chồng, `half` / `full` chia cột | **[có]** (thuộc tính); plugin tự viết CSS |
| 3 | **Lấp danh sách** | `data-fit` trên phần `collection`; SDK bớt mục từ cuối tới khi vừa | **[có]** |
| 4 | **Bỏ theo ưu tiên** | `data-keep="1..9"` trên các phần; còn tràn sau bước 3 thì SDK ẩn (`data-dropped`) phần có số nhỏ nhất trước, cùng số thì phần ở dưới trước, và trả lại mục cho danh sách sau mỗi lần bỏ. Mặc định theo vai trò: `footer` 2, `media` 3, `detail` 4, `series` 5, `chart` 6; `glance`, `hero`, `collection`, `controls`, `notice` không bao giờ bị bỏ, trừ khi có `data-keep` riêng. Trước bước này SDK ép gọn (`html[data-squeeze]`), sau cùng tự kiểm phần còn tràn (`data-overflow`, docs/responsive.md §2) | **[có]** (chỉ khi widget cố định chiều cao) |
| 5 | **Co phần tử chính** | class `.glance` / `.hero-num`, hoặc `var(--glance-size)` / `var(--hero-size)`: SDK tính từ px của thẻ (glance 20–64 px, 40 % chiều cao / 24 % bề rộng; hero 24–64 px, 30 % / 16 %) | **[có]** |

Cơ chế 4 là lưới an toàn cho plugin bên ngoài: viết một bố cục duy nhất, đánh số ưu tiên, và widget vẫn không bao giờ tràn ở cỡ nhỏ. Bố cục đẹp ở từng cỡ thì dùng 1 và 2.

Không bao giờ: cuộn trong thẻ, chữ nhỏ hơn 11.5 px, cắt ngang một dòng của danh sách, hay để nửa khung trống ở cỡ lớn (thà không khai báo cỡ đó trong `shapes`).

### 4.4 Cao 2 hàng và pill là một

Ở cao `line` (72 px, không header) widget chỉ còn chỗ cho **một dòng tóm tắt**. Dòng đó chính là thứ widget đưa lên icon tray và pill nổi (DESIGN.md §13.1), nên cả hai dùng chung một nguồn **[có]**:

```js
host.glance({ emoji: "☁", text: "28°", sub: "Hà Nội · Overcast
H 30° · L 25°", trend: "up" });
host.glance({ text: "42%", rows: [{ name: "5h", value: "42%", progress: 42, level: "warn" }, { name: "7d", value: "18%", progress: 18 }] }, "claude");
host.glance(null);            // xoá
```

- Kiểu là `Label` của pill (`text`, `sub`, `icon`, `rows`, `progress`, `level`, `tooltip`, `channel`) cộng hai trường: `emoji` (SDK vẽ thành `icon`) và `trend` (`up` / `down`). Dùng lại `Label` chứ không đặt kiểu mới (`value` / `unit` như bản đầu của 13.1e): pill đã có đủ trường có cấu trúc, và 7 plugin đã điền chúng.
- Gửi tới tray / pill như `label.set`. Widget không được `glyx.yml` đặt lên tray hay pill thì phần đó bị bỏ qua lặng lẽ, phần còn lại vẫn chạy.
- `host.label.set` cũ cũng ghi vào cùng chỗ, nên mọi plugin đã đặt label (Weather, Markets, System, Typing, Timer, Claude / ChatGPT usage) có ngay bố cục mini và `line` mà không sửa dòng nào.
- **Bố cục glance mặc định:** khi widget cao `line` hoặc rộng `mini`, có glance (kênh `""`, không có thì kênh đầu tiên), và trang **không** có phần `data-part="glance"` đang hiện, SDK thay cả trang bằng bố cục của nó: một hàng (icon, chữ lớn, mũi tên, dòng phụ hoặc các `rows` thành thanh nhỏ, thanh `progress`) khi cao `line`; một chồng căn giữa khi rộng `mini` mà cao hơn. Màu chữ theo `level`. Plugin muốn tự vẽ cỡ nhỏ thì đặt một phần `glance` hiện ở cỡ đó.
- Host dùng glance làm `aria-label` của thẻ (tên widget + chữ + dòng phụ), cho trình đọc màn hình.
- Chưa làm: chọn kênh cho widget mini trong Settings (13.1f); hiện luôn là kênh `""` hoặc kênh đầu.

## 5. Hành động

### 5.1 Bốn loại

| Loại | Ví dụ | Ai vẽ | Ở đâu |
|---|---|---|---|
| **Hệ thống** | refresh, settings, mở rộng, xoá | host | header, menu ⋯ |
| **Của widget** | List / Grid, khoảng 1D / 5D / 1M, tab Top / New, trang ‹ ›, "12 tin mới", tìm mã | host vẽ, plugin khai báo **[có]** (5.2) | header (toolbar), tràn vào ⋯ |
| **Trên mục** | mở tin, ẩn tin, tick việc, mở dịch vụ | plugin | trong thân, hiện khi trỏ chuột vào mục |
| **Nhập liệu** | tìm kiếm, thêm việc, thêm mã, đổi số phút | plugin | trong thân nếu đủ chỗ, không thì trong panel |

### 5.2 Khai báo hành động của widget

Khai báo tĩnh trong manifest (để host vẽ được ngay cả trước khi plugin tải xong, và để menu ⋯, phím tắt, Settings đều biết), cập nhật động qua SDK **[có]**, trừ `key` (phím tắt) và `confirm` còn ở dạng đề xuất (13.7):

```json
"actions": {
  "search": { "kind": "button", "icon": "search", "label": "Find a symbol", "panel": "search" },
  "range":  { "kind": "choice", "label": "Chart range", "config": "range",
              "options": { "1d": "1D", "5d": "5D", "1mo": "1M", "1y": "1Y" } },
  "layout": { "kind": "choice", "label": "Layout", "variant": true, "icons": { "list": "list", "cards": "grid" } },
  "fresh":  { "kind": "button", "label": "New stories", "badge": true, "hidden": true }
}
```

```js
host.actions.on("fresh", () => goNewest());
host.actions.update("fresh", { hidden: false, badge: 12 });   // "12 mới"
host.actions.update("page", { text: "2 / 42", disabled: false });
```

Các loại:

| `kind` | Vẽ thành | Giá trị |
|---|---|---|
| `button` | nút icon hoặc chữ, có thể có badge | sự kiện bấm |
| `toggle` | nút bật/tắt | `true` / `false` |
| `choice` | nút phân đoạn (≤ 4 lựa chọn) hoặc menu chọn | một khoá trong `options` |
| `pager` | ‹ `2 / 42` › | trang hiện tại, tổng |
| `tabs` | dãy tab dưới header (HN Top / New / Best…) | một khoá |

Liên kết giá trị:

- `config: "<khoá>"`: lựa chọn ghi thẳng vào `config.<khoá>` của widget trong `glyx.yml` (cùng kiểm tra schema như Settings). Toolbar và Settings luôn khớp nhau.
- `variant: true`: lựa chọn là variant của widget (List / Grid của RSS, List / Cards của Markets).
- `panel: "<route>"`: bấm thì mở panel ở route đó (mục 6).
- `fullscreen: true`: bấm thì widget phủ toàn màn hình, bấm lần nữa thì về (settings.md, *Toàn màn hình*).
- `menu: true`: luôn nằm trong menu ⋯, không vẽ trên thanh tiêu đề, cho một lựa chọn mà trang cũng có nút riêng trong thân (Typing: khoảng thời gian và Keys/Words/Both có nút trên biểu đồ; menu ⋯ là chỗ của chúng khi thẻ quá thấp để có các nút đó).
- Không có cái nào: **trạng thái phiên** (mục 7), plugin tự giữ.

### 5.3 Hành động đặt ở đâu theo cỡ

Host xếp hành động theo **ưu tiên** (thứ tự khai báo) vào chỗ còn lại của header sau tiêu đề; cái không vừa vào ⋯. Không plugin nào phải đo chỗ.

| Lớp rộng | Header | Thân |
|---|---|---|
| `full` / `half` | mọi hành động, `choice` thành nút phân đoạn có chữ | nhập liệu ngay trong thân (ô tìm kiếm, ô thêm việc) |
| `narrow` | 2–3 hành động đầu, dạng icon; phần còn lại trong ⋯ | nhập liệu thu thành một dòng, hoặc một nút mở panel |
| `mini` / cao `line` | chỉ ⋯ (hiện khi trỏ chuột) | không có; bấm vào thân thì mở panel |

`tabs` chỉ hiện từ cao `short`; ở thấp hơn, tab đang chọn là một mục `choice` trong ⋯.

## 6. Chế độ hiển thị và panel

Cùng một trang plugin có thể chạy ở vài **chế độ** **[có]**, đọc qua `host.mode` (`"card" | "panel" | "headless" | "pet" | "assistant"`, `sdk/glyx-sdk.d.ts`) và `html[data-mode]`:

| Chế độ | Khung | Cuộn | Dùng cho |
|---|---|---|---|
| `card` | ô trên lưới | không | mặc định |
| `panel` | lớp phủ cỡ ~ 12 × 14 ô ở giữa cửa sổ (tối thiểu 560 × 520 px), có header riêng và nút đóng | **có** | tìm kiếm, chi tiết một mục, xem tất cả, chỉnh nhanh |
| `headless` | iframe ẩn, không ai thấy; render không chạy, chỉ glance, `onData`, `onTick` (widget-data.md §5.1.4) | không | widget ở tray hay pill khi nó ở trang khác |
| `pet` | trang của một pet trên dashboard ([extension-kinds.md](extension-kinds.md) §4), @experimental | không | pet |
| `assistant` | trang của assistant trong ngăn kéo bên phải ([assistant.md](assistant.md) §4) | không | assistant |

Glance (`host.glance()`) không phải một chế độ: không có DOM, host vẽ nó vào pill, icon tray, cỡ `line` mặc định, từ thẻ hay khung headless.

Panel là bản thứ hai của trang plugin (iframe mới, cùng `storage`, cùng config), mở ở một **route**:

```js
host.openPanel("search");                 // từ hành động { panel: "search" } hoặc tự gọi
host.openPanel("detail", { id: "FPT" });  // bấm một mã
// trong panel:
host.route;  // { name: "detail", params: { id: "FPT" } }
host.closePanel({ added: "FPT" });        // trả kết quả về thẻ: host.onPanelResult(cb)
```

Ba route nên thành quen thuộc giữa các widget:

- `search`: tìm và chọn (mã chứng khoán, thành phố, repo GitHub, múi giờ).
- `detail`: một mục to ra (một mã với biểu đồ đầy đủ, một tin với ảnh lớn và mô tả, một dịch vụ với lịch sử độ trễ).
- `all`: toàn bộ danh sách không giới hạn bởi khung, cuộn được (mọi tin, mọi việc, mọi bookmark).

Bấm vào thân ở cỡ `mini` / `line` mở route mặc định (`manifest.panel.default`, thường là `all` hoặc `detail`). Như vậy cỡ nhỏ không bao giờ là ngõ cụt: luôn có đường tới đủ nội dung.

## 7. Trạng thái

| Loại | Nằm ở | Đổi bằng | Ví dụ |
|---|---|---|---|
| **Cấu hình** | `glyx.yml` (`config`, `variant`, `rows`, `cols`…) | Settings; hành động `config:` / `variant:` | danh sách mã, thành phố, feed, khoảng biểu đồ |
| **Dữ liệu người dùng** | state khai báo (`host.state`, docs/widget-data.md §4.4), hay `host.storage` cũ (theo widget hoặc theo khoá chung) | thao tác trong thân | việc trong To-do, tin đã ẩn, tin đã đọc, lap |
| **Phiên** | bộ nhớ của trang | toolbar không liên kết | trang RSS đang xem, tab HN đang mở, slide đang chiếu |
| **Bộ nhớ đệm** | nguồn của `host.widget` (`@src/…`), `host.cache` cũ / state `kind: "cache"`, file `data\cache\<plugin>.json` riêng | refresh | lần đọc cuối, để hiện ngay khi mở app |

Quy tắc:

- Thứ người dùng mong **còn nguyên sau khi mở lại app** thì là cấu hình hoặc dữ liệu, không phải phiên. Hiện có hai chỗ lệch: tab HN chỉ sống trong phiên (`main.js`: "for this session only"), và nút List / Grid của RSS đổi bố cục nhưng không ghi variant. Với `actions` khai báo, cả hai thành `config:` / `variant:`.
- Thẻ và panel dùng chung cấu hình và dữ liệu; trạng thái phiên không chia sẻ, trừ khi plugin truyền qua `openPanel(params)` / `closePanel(result)`.
- Plugin không tự ghi `glyx.yml` ngoài các khoá đã khai báo trong `actions`. Thêm một mã từ panel tìm kiếm là `host.config.patch({ symbols: [...] })`, chỉ được với khoá có `"quick": true` trong schema **[có]**, và host kiểm tra như khi lưu Settings.

## 8. Dữ liệu, refresh và cỡ

- **Lấy một lần, vẽ theo cỡ.** `onRefresh` (hay `load` của nguồn `host.widget`) lấy dữ liệu; `onSize` (hay `render` với `changed: ["size"]`) chỉ vẽ lại từ dữ liệu đã có. Đổi cỡ không gọi mạng.
- **Ngoại lệ khi cỡ cần thêm dữ liệu:** widget to lên mà cần nhiều hơn những gì đã lấy (Markets từ 2 lên 12 mã, mỗi mã một request biểu đồ) thì lấy phần thiếu, không lấy lại tất cả. Thu nhỏ thì không bỏ dữ liệu đã có.
- **Đừng lấy cho phần không bao giờ hiện:** widget có `shapes` lớn nhất là 6×4 không cần dự báo 7 ngày. Quyết định theo `shapes`, không theo cỡ hiện tại, để phóng to không phải chờ.
- **Chu kỳ refresh** không phụ thuộc cỡ (`manifest.refresh`, `refresh:` trong `glyx.yml`). **[có]**
- **Nguồn khai báo (`host.widget`).** Widget khai `source` (`load`, `key`, `each`, `every`, `keep`) thay cho `onRefresh` + `host.cache`: host giữ dữ liệu cuối của mỗi khoá trong `data\cache\<plugin>.json` (dùng chung giữa các bản cùng khoá), nói khung nào chạy `load` (`source.claim`, có lease), giữ lịch theo khoá (`svc/source.rs`, chu kỳ: `refresh:` của bản > `every` > `manifest.refresh`), lùi lại khi lỗi (30 s, 1 phút, 2 phút, 5 phút, rồi chu kỳ), đứng yên khi offline, và giữ dữ liệu cũ tới `keep` khi lỗi. Đổi option chỉ dùng khi vẽ (không vào `key`) không tải lại; mở trang vẽ ngay từ cache, không tải lại khi cache còn mới hơn nửa chu kỳ. Dấu và câu "Showing the data of HH:MM" do host viết từ trạng thái của nguồn. Nhiều nguồn có tên (`sources`): Markets có `quotes` cho thẻ (mỗi mã một phần, thêm một mã chỉ tải mã đó) và `detail` cho panel, khoá theo route và khoảng đang chọn; chỉ nguồn đầu theo `refresh:` của bản. Tuổi ("3 phút trước", hôm nay hay hôm qua) chạy theo `tick` của `host.widget`, không theo `setInterval` riêng. Chi tiết: [widget-data.md](widget-data.md) §4.3, §5.2, §12.3, §12.5. **[có, đợt 3: RSS, Releases; đợt 5: Hacker News, Markets, Weather, Exchange rates và mọi widget khai báo, Monitor; đợt 6: System, Typing, Clock, Claude usage, ChatGPT usage, Timer, Calendar; đợt 8: To-do, Vocab (state, không nguồn)]**; plugin dùng `onRefresh` chạy như cũ. Không plugin dựng sẵn nào còn gọi `host.cache`.
- **Nguồn do host cung cấp.** `source: { from: "system" | "keys" | "aiUsage" | "clock", args }` không có `load`: host tự đọc theo chu kỳ của widget (`svc/provided.rs`) và đẩy tới mọi khung của khoá, cả khi widget ở trang khác; hai widget System dùng chung một vòng mẫu nên không lệch nhau, Typing được đẩy mỗi giây khi đang gõ, AI usage giữ lần đọc cuối để mở app vẽ ngay. `onData` chạy ở mỗi lần đẩy, `runner` true ở đúng một khung của mỗi widget: thông báo ngưỡng của AI usage chạy ở đó; viền cảnh báo (`setPresence`) của System và AI usage tính trong `glance` (thẻ hay khung ẩn, không panel), để trang tải lại thấy ngay từ dữ liệu đang giữ. Đổi `refresh:` thì SDK `peek` lại, host đọc theo chu kỳ mới ngay. `clock` không đọc gì, chỉ cho host biết nhịp `tick` của trang. Chi tiết: [widget-data.md](widget-data.md) §4.3.4, §12.6. **[có, đợt 6]**
- **Widget ở trang khác có route nhãn (tray, pill).** Shell chạy nó trong một khung ẩn (`mode: "headless"`, tối đa 8, `src/headless.js`): không vẽ, nhưng nhận dữ liệu, tick, `onData`, và gửi glance, nên nhãn không đứng yên. Khi cửa sổ ẩn, host phát `glyx:clock` (đầu mỗi phút; mỗi giây cho khung có `clock` tick giây) tới các khung có route nhãn, vì hẹn giờ của trang ẩn bị trình duyệt nén. **[có, đợt 6]**
- **Báo thức.** `host.alarm.set(name, at, { title, body })`: host giữ giờ và hiện thông báo đúng lúc, cả khi cửa sổ ẩn hay trang không chạy, sống qua khởi động lại nếu còn ở tương lai; trang nghe `onAlarm`. Timer dùng cho chuông hết giờ. **[có, đợt 6]**
- **Thư mục data chỉ đọc.** Khi thư mục data đang chuyển, hay thư mục đã chọn không còn, mọi chỗ ghi vào đó (kho, báo thức, đếm phím, prefs, cài plugin) bị từ chối `READ_ONLY` trước khi đổi gì; cache vẫn đổi trong bộ nhớ. Một dải dưới thanh tiêu đề cho *Retry*, *Use the default folder*, *Run read-only*; lời ghi của widget bị từ chối thì dải lỗi của thẻ nói lý do. Lần đầu bản mới mở data cũ thì chép `data\` sang `data.bak-<ts>` một lần; `maxAge`/`max` cắt hằng ngày. Chi tiết: [widget-data.md](widget-data.md) §5.4, §12.7. **[có, đợt 7]**
- **Lời ghi bị từ chối, plugin cũ và mới.** Store đầy (`QUOTA_EXCEEDED`), giá trị quá lớn (`TOO_LARGE`): phép bị bỏ khỏi trang và dải lỗi của thẻ nói vậy, kèm nút mở *Settings › Widget data* ở dòng của plugin. Trang chạy code cũ hơn dữ liệu (`STALE_CODE`, cài đè): shell tải lại khung đó một lần mỗi version. Plugin bị đưa về bản cũ hơn dữ liệu: đọc được, ghi bị `READ_ONLY` "This data was made by a newer version of the plugin.". To-do và Vocab chạy trên `host.widget` (tick của host khi cửa sổ ẩn); Bookmarks thêm/bớt link bằng phép danh sách của `config.patch`, và backup config của những lần sửa nhỏ đó gộp trong 5 phút; *Duplicate* chép state khai `copyOnDuplicate`; xem trước trong drawer ghi state vào lớp nháp trong bộ nhớ; bỏ widget ở Edit layout có Undo. Chi tiết: [widget-data.md](widget-data.md) §12.8. **[có, đợt 8]**

## 9. Trạng thái tải, rỗng, lỗi theo cỡ

| Trạng thái | mini / `line` | small | medium trở lên |
|---|---|---|---|
| Đang tải lần đầu | glance là "–" mờ | khung xương của hero | khung xương của mọi phần đang hiện ở cỡ đó |
| Có dữ liệu cũ, đang làm mới | như bình thường, chấm vàng | như bình thường | như bình thường |
| Lỗi, có dữ liệu cũ | dữ liệu cũ, chấm đỏ, `title` là lỗi | dữ liệu cũ + dải lỗi một dòng | dữ liệu cũ + dải lỗi |
| Lỗi, không có dữ liệu | "!" đỏ, bấm mở Settings | thông báo một dòng + Retry | thông báo, nguyên nhân, Retry, Open settings |
| Rỗng (không có mục) | glance "0" hoặc "–" | một dòng "Không có …" | dòng đó + hành động tạo (Add a task, Add a symbol) |
| Cần cấu hình | "⚙" | "Set up" | khối "Needs setup" của host **[có]** |

Host đã có dải lỗi và khối "Needs setup". **[đề xuất]** SDK có `host.setStatus("empty", { action })` và vẽ khung xương mặc định từ vai trò các phần (hero: một khối, collection: các vạch).

## 10. Áp vào từng widget

Mỗi widget: các phần (theo vai trò), hành động, nhập liệu, trạng thái, panel, và thang nội dung tóm tắt từ bé tới lớn. Cỡ chi tiết từng dạng ở widget-sizes.md §5; ở đây là kiến trúc.

### 10.1 Weather

- **Phần:** glance (nhiệt độ + icon) · hero (icon, nhiệt, nơi, trạng thái) · detail (H/L, mưa, độ ẩm, gió, UV, mọc/lặn) · series (giờ tới) · collection (7 ngày) · footer (Open-Meteo, bắt buộc theo CC BY).
- **Hành động:** đổi đơn vị °C / °F (`choice`, `config: units`, trong ⋯). Đổi thành phố: `button`, `panel: "search"`.
- **Panel:** `search` (tìm thành phố, ghi `config.location`); `detail` **[xong, 0.4]** (`plugins/glyx.weather/detail.js`): 10 ngày để chọn; ngày đang chọn có biểu đồ theo giờ (nhiệt độ, mưa, gió, UV) và 8 ô số liệu. Mở bằng nút *Chi tiết* hoặc bấm vào thẻ; bấm một ngày trên thẻ thì mở đúng ngày đó. Số liệu thêm chỉ tải khi panel mở (nguồn `detail`).
- **Thang:** nhiệt độ → + nơi → + H/L và 4 giờ → + số liệu, 6 giờ → + 7 ngày → biểu đồ 12 giờ + 7 ngày.
- **Gộp variant:** `compact`, `full`, `week` thành một bố cục theo cỡ; giữ tên variant cũ để đọc `glyx.yml` cũ (map sang `shapes` gần nhất).

### 10.2 Markets

- **Phần:** glance (mã đầu: giá + %) · collection (các mã: tên, sparkline, giá, %; ở Cards là thẻ có biểu đồ) · footer ("Today · as of 10:10").
- **Hành động:** tìm mã (`button`, `panel: "search"`) · khoảng biểu đồ 1D / 5D / 1M / 6M / 1Y (`choice`, `config: range`) · List / Cards (`choice`, `variant`).
- **Nhập liệu:** ô tìm mã. Rộng `half` trở lên và cao `tall`: ô tìm nằm ngay trên danh sách, kết quả thay tạm danh sách. Hẹp hơn: icon 🔍 trên header mở panel.
- **Panel:** `search` (tìm theo mã / tên ở Yahoo và DNSE; chọn → xem `detail`, hoặc "Add to list" ghi `config.symbols` qua `config.patch`) · `detail` (một mã: biểu đồ lớn có trục, cao/thấp, khối lượng, đổi khoảng) · bấm một dòng trên thẻ cũng mở `detail`.
- **Thang:** mã đầu → 1 mã + sparkline → 2 mã → 5 mã → 2 cột / 3 × 2 thẻ → 6 × 2 thẻ có trục.
- **Dữ liệu:** chỉ lấy biểu đồ cho số mã đang hiện (mục 8).

### 10.3 RSS

- **Phần:** glance (số tin mới, tiêu đề mới nhất) · collection (tin: list, grid, headlines, slides) · footer ("More stories", trang dưới).
- **Hành động:** "N tin mới" (`button`, badge, chỉ hiện khi có) · tin đã ẩn / Undo (`button`, chỉ hiện khi có) · trang ‹ 2 / 42 › (`pager`) · refresh (hệ thống) · List / Grid (`choice`, `variant`). Ở `narrow`: còn "N mới" và pager, List / Grid vào ⋯.
- **Trên mục:** mở tin (trình duyệt), ẩn tin (×), đánh dấu đã đọc.
- **Panel:** `all` (mọi tin, cuộn, lọc theo báo) · `detail` (ảnh lớn, mô tả, nguồn, nút mở).
- **Thang:** 1 tiêu đề chạy (dải) → 3 tiêu đề → 4 tin có ảnh → lưới 2 × 2 → tin chính + thẻ → trang báo (gigantic, trang riêng).
- **Hiện tại:** toolbar tự vẽ trong iframe với `setHeader({ inline: true })`; chuyển sang `actions` thì bỏ được phần đo `--head-left` / `--head-right`.

### 10.4 Hacker News

- **Phần:** glance (tin top: điểm) · collection (tin: tiêu đề, site, điểm, tác giả, bình luận).
- **Hành động:** feed Top / New / Best / Ask / Show / Job (`tabs`, `config: feed`; hiện chỉ sống trong phiên).
- **Trên mục:** mở tin, mở bình luận.
- **Panel:** `all`; `detail` (bình luận đầu, mở trên HN).
- **Thang:** dải 1 tin → 2 tin → 6 tin → meta cùng dòng → 18 tin.

### 10.5 Clock

- **Phần:** glance (giờ) · hero (giờ lớn, ngày, tuần) · detail (thanh tiến độ ngày) · collection (múi giờ) · chart (mặt analog).
- **Hành động:** 12 / 24 giờ (`toggle`, `config: hour24`, trong ⋯), hiện giây (`toggle`, `config: seconds`).
- **Panel:** `search` (thêm múi giờ) · `all` (mọi múi giờ với thanh ngày/đêm, so lịch họp).
- **Thang:** giờ → giờ + ngày → + thanh ngày → + múi giờ (cột bên phải ở bề ngang) → mặt analog + 8 múi.

### 10.6 Timer

- **Phần:** glance (thời gian còn lại, pha) · hero (vòng đếm) · detail (pha, vòng 2/4, số vòng hôm nay) · controls (Start / Pause, Skip, Reset, Lap; chip phút) · collection (lap của stopwatch).
- **Hành động:** đổi kiểu Pomodoro / Timer / Stopwatch (`choice`, `variant`, trong ⋯).
- **Nhập liệu:** số phút tuỳ ý (chip "…"): trong thân từ small; ở mini mở panel.
- **Thang:** số + ▶ → vòng nhỏ → vòng + nút → vòng lớn + chip + chấm pomodoro → vòng + chip + lap cạnh nhau.
- **Đặc biệt:** controls là phần chính, nên ngay cả mini vẫn có nút ▶ / ❚❚ (bấm vào glance).
- **Hết giờ:** báo thức của host (`host.alarm`), nên thông báo đúng giờ cả khi Glyx ở tray; pill đếm từng giây nhờ tick của host khi cửa sổ ẩn ([widget-data.md](widget-data.md) §12.6).

### 10.7 Claude usage, ChatGPT usage

- **Phần:** glance (5h %) · hero (gói) · series (thanh 5h, 7d) · collection (Today: token, chi phí, theo model) · footer (exact / estimate · now).
- **Hành động:** Sign in, Renew, Remove status line của Claude là hành động hệ thống của plugin, hiện trong thân khi cần (một trạng thái, không phải toolbar).
- **Panel:** `detail` (lịch sử 7 ngày theo giờ, theo model).
- **Thang:** 5h % → 5h + 7d mini → gói + hai thanh → + Today → hai cột.
- **Ràng buộc:** hai widget cùng cấu trúc phần ở mọi cỡ (grid.md quy tắc 4).

### 10.8 System

- **Phần:** glance (CPU %) · series (CPU, RAM: thanh + vệt 5 phút) · collection (ổ đĩa) · chart (đồ thị CPU / RAM của variant Graph) · footer (uptime, nhân, luồng).
- **Hành động:** Bars / Graph (`choice`, `variant`).
- **Cấu hình mới:** chỉ số cho glance ở mini (`cpu` / `ram` / `disk`), dùng chung với kênh label.
- **Panel:** `detail` (tiến trình tốn CPU / RAM nhất, nếu sau này có quyền).
- **Thang:** CPU % → vòng CPU → CPU, RAM, ổ hệ thống → + vệt, mọi ổ, uptime → ba khối ngang → đồ thị lớn.

### 10.9 Typing (Keys)

- **Phần:** glance (phím hôm nay) · hero (tổng + so hôm qua) · series (theo giờ / 7 ngày) · detail (wpm, mục tiêu, giờ nhiều nhất).
- **Hành động:** phím / từ (`choice`, `config: metric`) · Today / Week (`choice`, `variant`).
- **Thang:** số → số + 7 cột → tổng + biểu đồ 24 giờ → + mục tiêu, kv → hôm nay + tuần.

### 10.10 Calendar

- **Phần:** glance (ngày + ngày âm) · hero (tờ lịch: ngày dương lớn, ngày âm) · chart (lưới tháng / tuần) · detail (can chi, tiết, giờ hoàng đạo) · collection (sự kiện sắp tới, đếm ngược).
- **Hành động:** ‹ Today › (`pager` của tháng; phiên) · Month / Week / Day (`choice`, `variant`).
- **Panel:** `detail` (một ngày: âm lịch đầy đủ, sự kiện) · `search`/thêm ngày đếm ngược (`config.patch events`).
- **Thang:** "30 · 21/9 ÂL" → tờ lịch nhỏ → tờ lịch + sự kiện gần nhất → tháng (hoặc tờ lịch đầy đủ) → tháng + sắp tới → tháng + tờ lịch + sắp tới.

### 10.11 Monitor

- **Phần:** glance ("3/3 up", màu theo dịch vụ tệ nhất) · collection (dịch vụ: chấm, tên, vạch lịch sử, ms) · chart (độ trễ) · footer ("2 / 2 up · checked 10:41").
- **Hành động:** kiểm tra ngay (refresh hệ thống).
- **Panel:** `detail` (một dịch vụ: lịch sử 24 giờ, lần sập gần nhất) · thêm dịch vụ (`config.patch targets`).
- **Thang:** "3/3 up" → lưới chấm → 2 dịch vụ → 6 → hai cột → + biểu đồ.

### 10.12 To-do

- **Phần:** glance ("3 việc còn lại") · controls (ô "Add a task") · collection (việc) · footer (tiến độ, "Clear finished").
- **Hành động:** Clear finished (`button`, chỉ hiện khi có việc xong, trong ⋯ khi hẹp).
- **Trên mục:** tick, sửa (double-click), xoá, kéo đổi thứ tự.
- **Nhập liệu:** ô thêm việc luôn ở đầu thân từ small; ở mini không có, bấm mở panel `all`.
- **Thang:** số việc còn lại → ô nhập + 2 việc → 7 việc + footer → hai cột (còn / xong).

### 10.13 Bookmarks

- **Phần:** collection (nhóm → liên kết; dạng list hoặc lưới icon). Glance: không có số để tóm tắt, nên mini là 3×4 với 4 icon đầu (không có 3×2).
- **Hành động:** List / Grid (`choice`, `variant`) · nhóm (`tabs` khi có ≥ 2 nhóm và hẹp).
- **Panel:** `all` (mọi nhóm) · thêm liên kết (`config.patch links`).
- **Thang:** hàng icon → 1 nhóm → nhóm xếp chồng → nhóm thành cột → băng start page.

### 10.14 Releases

- **Phần:** glance (số bản mới chưa xem) · collection (repo, tag, ngày, dấu "mới") · detail (dòng đầu release notes, ở bề ngang).
- **Hành động:** đánh dấu đã xem hết (`button`, chỉ hiện khi có bản mới).
- **Panel:** `detail` (release notes đầy đủ) · thêm repo (`search` trên GitHub, `config.patch repos`).
- **Thang:** 2 bản → 6 bản → hai cột → + release notes.

### 10.15 Tổng hợp

| Widget | Toolbar (actions) | Tìm / nhập | Panel | Trạng thái phiên cần chuyển thành cấu hình |
|---|---|---|---|---|
| Weather | đơn vị, đổi thành phố | thành phố | search, detail | |
| Markets | tìm mã, khoảng, List / Cards | mã | search, detail | |
| RSS | N mới, đã ẩn, pager, List / Grid | | all, detail | List / Grid → variant |
| Hacker News | tabs feed | | all, detail | tab → `config.feed` |
| Clock | 12 / 24, giây | múi giờ | search, all | |
| Timer | kiểu | số phút | | |
| Claude / ChatGPT | | | detail | |
| System | Bars / Graph | | detail | |
| Typing | phím / từ, Today / Week | | | |
| Calendar | ‹ Today ›, Month / Week / Day | ngày đếm ngược | detail | |
| Monitor | | dịch vụ | detail | |
| To-do | Clear finished | việc | all | |
| Bookmarks | List / Grid, nhóm | liên kết | all | |
| Releases | đã xem hết | repo | detail | |

Bảng này cho thấy API cần gì: **`choice` gắn với config/variant** (9 widget), **panel `search`** (6), **panel `detail`** (9), **`config.patch`** (7), **badge** (RSS, Releases). Không widget nào cần popover tự do ngoài khung, nên panel là đủ.

## 11. Hợp đồng SDK cho người viết widget

### 11.1 Một widget tối thiểu chạy được ở mọi cỡ

```html
<!doctype html>
<link rel="stylesheet" href="/_sdk/glyx-sdk.css">
<script src="/_sdk/glyx-sdk.js"></script>

<div data-part="hero">
  <b class="glance" id="temp">–</b>
  <span data-min-w="narrow" id="place"></span>
</div>
<ul data-part="collection" data-fit data-min-h="short" id="days"></ul>
<div data-part="footer" data-bottom data-min-h="short" class="faint small">Data: example.com</div>

<script>
  let data = null;
  host.onRefresh(async () => {
    data = await host.fetchJson("https://example.com/now");
    host.glance({ text: `${data.temp}°`, sub: data.place });
    draw();
  });
  host.onSize(draw);
  function draw() {
    if (!data) return;
    temp.textContent = `${data.temp}°`;
    place.textContent = data.place;
    days.replaceChildren(...data.days.map((d) => Object.assign(document.createElement("li"), { textContent: `${d.name} ${d.max}°` })));
  }
</script>
```

```json
"size": { "shapes": ["3x2", "6x2", "6x4", "6x8", "12x4"], "default": "6x4", "adaptive": true }
```

Không một dòng CSS theo cỡ nào, widget vẫn: chỉ có nhiệt độ ở 3×2 (`place` cần `narrow`), có nơi ở 6×2, có danh sách ngày từ cao `short`, danh sách tự bớt dòng, footer dính đáy, pill / tray có nhiệt độ.

### 11.2 Bề mặt API

Danh sách đầy đủ, có kiểu và chú thích, là **`sdk/glyx-sdk.d.ts`** (apiVersion 3): đó là hợp đồng, và là nơi duy nhất liệt kê mọi thành viên của `host`; `test/sdk/contract.test.mjs` giữ nó khớp với `glyx-sdk.js`. Bảng dưới chỉ là bản đồ theo nhóm để biết tìm ở đâu; tên nào có ở đây mà không có trong d.ts thì d.ts đúng. Luật tương thích ở §14.

| Nhóm | Có (xem d.ts) |
|---|---|
| Mô hình dữ liệu | `host.widget(def)` (nguồn, state, `render`, `glance`, `onData`/`onState`/`onTick`/`onAlarm`), `host.state`, `host.partial`, `host.reject`, `host.hash`: [widget-data.md](widget-data.md) §4 |
| Cỡ | `host.size` (`cols`, `rows`, `px`, `fixed`, `w`, `h`, `tier`), `host.onSize`, `html[data-size/w/h/tier]`, `--cols`, `--rows`, `--glance-size`, `--hero-size`, `@container`; `host.visible`, `host.onVisibility`, `host.animateChanges` |
| Thích nghi | `data-fit`, `data-bottom`, `host.fit()`, `data-part`, `data-min-w/h`, `data-max-w/h`, `data-keep` |
| Header, hành động | `manifest.actions`, `host.actions.on/update/choose`, `host.setHeader({ refresh, inline, focus })`, `host.focused`, `manifest.itemActions` + `host.items.on`, `host.setPresence`, `host.celebrate` |
| Panel, mini app | `host.openPanel(route, params)`, `host.route`, `host.closePanel(result)`, `host.onPanelResult`, `host.mode` (`card`, `panel`, `headless`, `pet`, `assistant`), `host.surface`, `host.openApp`, `host.addCard` |
| Trạng thái | `host.setStatus(status, message, { at, stale })` (`host.widget` tự gửi) |
| Tóm tắt | `host.glance(glance, channel)`, `host.label.set/clear/emoji/svg` |
| Cấu hình | `host.config()`, `host.config.patch()` (khoá `quick`, phép trên danh sách) |
| Dữ liệu và máy | `fetch`, `fetchJson`, `storage` (cả `storage.widget`), `cache` (cũ), `system`, `media` + `media.command`, `keys`, `aiUsage`, `packs`, `alarm`, `notify`, `openUrl`, `clipboard.write`, `onDrop` |
| Hộp thoại | `host.toast`, `host.confirm` |
| Giữa các gói | `host.video`, `host.commands.on/run`, `host.emit`, `host.share`, `host.pet`, `host.assistant` (một số @experimental) |
| Chung | `host.apiVersion`, `host.pluginApiVersion`, `host.supports` (tên tính năng: widget-data.md §4.10), `host.locale`, `host.timeZone`, `host.t`, `host.strings(table)` (trả `T(key, vars)`: chữ của trang theo khoá, `{name}` thay bằng `vars.name`), `host.el(tag, className, ...children)` (phần tử mới; con là phần tử hay chữ, bỏ `null` và `""`), `host.onTheme`, `host.onTick`, `host.refresh`, `host.onRefresh`, `host.resize`, `host.log` |

Còn **[đề xuất]**: trạng thái `"empty"` kèm hành động và khung xương mặc định; chọn kênh glance cho widget mini trong Settings (13.1f); nút ⤢ mở rộng của host (2.2).

### 11.3 Danh sách kiểm cho một widget mới

1. Viết **thang nội dung** (bảng 4.2) trước khi viết code: các phần, vai trò, phần nào xuất hiện ở lớp nào.
2. Có `glance`. Nếu thật sự không có gì để tóm tắt (Bookmarks), bỏ 3×2 khỏi `shapes`.
3. Mọi phần có `data-part`; phần nào không cốt lõi có `data-min-*` hoặc `data-keep`.
4. Danh sách là `collection` với `data-fit`; footer có `data-bottom`.
5. Hành động khai báo trong `manifest.actions`, không tự vẽ toolbar. Lựa chọn nào người dùng mong còn sau khi mở lại thì gắn `config:` / `variant:`.
6. Thứ cần nhiều chỗ hơn khung (tìm, chi tiết, xem tất cả) đi vào panel. Cỡ nhỏ nhất bấm vào thì mở panel.
7. Vẽ từ dữ liệu đã có trong `onSize`; chỉ gọi mạng trong `onRefresh`.
8. Thử ở mọi dạng trong `shapes`, ở 1282 và 1920 px, với dữ liệu rỗng, lỗi, và dài (tên rất dài, 0 mục, 100 mục): **Widget lab** (bật *Developer mode* ở Settings › About & updates, rồi *Widget lab* ở đó hay *Open in Widget lab* trong menu của widget; mục 13.13) làm việc này.

## 12. Thứ tự làm (bản đầu; bản sau phản biện ở 13.9)

Phần host trước, vì 14 widget và mọi widget bên ngoài sẽ dựa vào nó; sau đó chuyển từng widget theo ba đợt đã định (widget-sizes.md, trả lời trước).

1. **SDK thích nghi:** `data-part`, `data-min-*`, `data-keep`, `--glance-size` / `--hero-size`. Thuần SDK, không đụng host.
2. **`host.glance()`** và bố cục `line` mặc định, nối vào label / pill.
3. **`manifest.actions`** + host vẽ toolbar, tràn vào ⋯, liên kết `config:` / `variant:`. Chuyển RSS khỏi `setHeader({ inline })`.
4. **Panel** (`openPanel`, route, kết quả) và `host.config.patch`.
5. **Trạng thái rỗng, khung xương.**
6. Chuyển widget: đợt 1 (Clock, Timer, usage, System, Typing), đợt 2 (Weather, Calendar, Markets), đợt 3 (danh sách). Mỗi widget: `shapes`, thang nội dung, `actions`, panel nếu có.

Bước 1, 2 đủ để làm đợt 1. Markets tìm mã và Weather đổi thành phố cần bước 3, 4.

## 13. Phản biện

Vòng soi lại mô hình ở mục 1–12 từ ba phía: người dùng cuối (người xếp dashboard), người viết widget (dùng SDK), và chính host (hiệu năng, bảo mật, bảo trì). Mỗi mục: **vấn đề**, **điều chỉnh**, và mức ưu tiên:

- **P0**: thiếu thì mô hình sai hoặc widget hỏng ở trường hợp thường gặp; làm cùng bước 1–4.
- **P1**: thiếu thì người dùng hay người viết widget bị chặn ở một nhu cầu thật; làm ngay sau khi chuyển 14 widget.
- **P2**: đáng làm, không gấp.

### 13.1 Mô hình cỡ và phần

**a. Lớp cỡ tính theo ô, nhưng nội dung cần px. P0.**
Hàng cố định 29 px, còn ô co giãn: 6×4 là 303 × 158 ở 1282 nhưng 462 × 158 ở 1920. Cùng lớp `narrow` mà rộng gấp rưỡi. Ba trường hợp làm lớp theo ô sai hẳn:
- **Cỡ chữ riêng của widget** (Settings › Text size, `zoom` 0.9–1.15): ở Large, 6×4 chỉ còn chỗ như 5×3.5, nội dung tràn mà lớp vẫn báo `narrow · short`.
- **Trang xếp chồng** khi cửa sổ hẹp: widget nhận 24 ô (`full`) nhưng thật ra chỉ 500 px.
- **Cửa sổ rất rộng** (2560): 6 ô đã là 650 px, đủ cho bố cục `half`.

Điều chỉnh **[có]**: host gửi px của thẻ (`context.px`), SDK tính lớp từ **px hiệu dụng** (px chia cho `zoom` của cỡ chữ), với ngưỡng đặt giữa các cỡ ô ở cửa sổ 1282 nên ở đó ra đúng như bảng theo ô: `mini` < 276 (5 ô = 250, 6 ô = 303), `narrow` < 488 (9 ô = 462, 10 ô = 514), `half` < 910 (17 ô = 884, 18 ô = 937), `full`; `line` < 156 (3 hàng = 115, 4 hàng = 158), `short` < 328 (7 hàng = 287, 8 hàng = 330), `tall` < 672 (15 hàng = 631, 16 hàng = 674), `screen`. Ngưỡng chiều cao bằng đúng cỡ bậc, chỉ trừ 2 px cho làm tròn, không thấp hơn như ngưỡng ngang. Lý do: hàng giãn theo cửa sổ (docs/grid.md §2.3), nên ở 1530 px một thẻ 3 hàng cao 139 px. Với ngưỡng cũ 136, thẻ đó nhận bố cục `short`, vốn làm cho 158 px, và bị cắt phần dưới. Cỡ chữ lớn hơn (zoom > 1) chỉ hạ lớp khi chỗ còn lại gần bậc dưới hơn: ngưỡng hạ nằm giữa các cỡ bậc (trung bình nhân của 145 | 303 | 620 | 1254 px ngang và 72 | 158 | 330 | 674 px dọc: rộng 210, 433, 882; cao 107, 228, 472), và không bao giờ lên lớp so với cỡ chữ thường. Các ngưỡng trên nằm ngay dưới cỡ bậc, nên nếu dùng chúng thì ở Large mọi dạng bậc đều tụt một lớp (6×8 thành 263 × 287, `mini · short`) và nhận bố cục làm cho nửa chỗ của nó. Cỡ chữ nhỏ hơn vẫn tính theo px hiệu dụng như trên. Ở cửa sổ hẹp hơn 1282 px, thẻ hẹp hơn cỡ bậc của số ô của nó. Khi đó thẻ giữ lớp theo số ô cho tới khi chỗ còn lại gần lớp dưới hơn (cũng theo ngưỡng giữa 210, 433, 882). Ví dụ: ở cửa sổ 1084 px, thẻ 6 ô rộng 249 px vẫn là `narrow`. Trước đây thẻ đó nhận bố cục `mini` (làm cho 145 px): Timer mất nút điều khiển, Weather bị cắt phần dưới. `host.size` có `px: { width, height }`. Bộ chọn cỡ và `shapes` vẫn tính theo ô (đó là chuyện xếp lưới); chỉ bố cục bên trong đọc theo px. `body` có `container-type: inline-size` (chỉ bề ngang, để chiều cao trang vẫn theo nội dung) nên `@container` của CSS dùng được.

**b. "Fit content" không ăn khớp với bậc. P0.**
Widget không `adaptive` để Height = *Fit content* sẽ cao đúng bằng nội dung: 5, 7, 9 hàng, đúng thứ bậc cỡ muốn tránh. Điều chỉnh: khi plugin có `shapes`, *Fit content* nghĩa là **dạng nhỏ nhất trong `shapes` (cùng lớp rộng) chứa vừa nội dung**, không phải số hàng tuỳ ý. Plugin không có `shapes` giữ cách cũ.

**c. Đổi variant làm cỡ hiện tại không còn hợp lệ. P0.**
Mỗi variant có `shapes` riêng (Calendar Month 6×8 chuyển sang Day). Điều chỉnh: đổi variant thì host đưa widget về dạng gần nhất trong `shapes` của variant mới (cùng bề rộng, chiều cao gần nhất), và báo trong Settings trước khi lưu.

**d. Thiếu hai vai trò. P0.**
`media` (ảnh, slide, camera) và `notice` (cần đăng nhập, thiếu API key, một nguồn lỗi). Hiện chúng bị nhét vào `hero` / `detail` nên quy tắc ẩn sai: một lời nhắc đăng nhập bị ẩn vì "ưu tiên thấp". Đã thêm vào bảng mục 3.

**e. `glance` chỉ là chữ. P0.**
Pill hiện đã có `progress`, `level` (DESIGN.md §13.1). Để host tự vẽ cỡ mini cho widget không viết bố cục mini (vòng tiến độ, mũi tên tăng/giảm, màu cảnh báo), `glance` cần trường có cấu trúc: `value`, `unit`, `label`, `progress`, `trend`, `level`, `icon`. Đã sửa ví dụ ở 4.4.

**f. Một widget, nhiều glance. P1.**
System có CPU, RAM, ổ; Markets có nhiều mã. Hiện label có kênh (`glyx.system#cpu`). Điều chỉnh: `host.glance(channel, data)`; widget mini chọn kênh trong Settings (cùng danh sách với pill).

### 13.2 Tương tác

**a. Header chỉ hiện khi trỏ chuột: chết trên màn hình cảm ứng. P0.**
Windows có máy tính bảng và màn cảm ứng; `head-hover` và các nút trên mục "hiện khi trỏ" đều không chạm được. Điều chỉnh: chạm một lần lên widget có header ẩn thì hiện header 3 giây; nhấn giữ thì mở ⋯. Hành động trên mục có bản thay thế trong menu chuột phải / nhấn giữ (13.2b).

**b. Không có menu chuột phải. P1.**
Chuột phải trong iframe ra menu của WebView2. Người dùng Windows quen chuột phải để "Copy", "Mở trong trình duyệt", "Ẩn tin". Điều chỉnh: mục có `data-item="<id>"` và plugin khai báo `itemActions` (mở, copy, ẩn, xoá…); host vẽ menu chuột phải và nút hover thống nhất, gửi `host.onItemAction(cb)`. Bàn phím: Shift+F10 / phím Menu.

Cả cửa sổ không còn chỗ nào ra menu trình duyệt (Back, Reload, Save as, Print, Inspect), `src/context-menu.js`:
- **Trong widget, ngoài mục**: SDK gửi `{ type: "cardMenu", x, y, copy }` (chỉ ở chế độ `card`, và chỉ khi trang chưa tự `preventDefault`); host mở menu của widget ngay chỗ bấm: *Copy* (chữ đang chọn trong trang) nếu có, mọi `actions`, Refresh, *Focus on this widget* (hoặc *Back to the dashboard*), Widget settings. Đó là menu ⋯ / nhấn giữ (`actions.js openMenu(true, at)`). Chuột phải lên header thẻ cũng ra menu này; thẻ không chạy được (cấu hình sai, thiếu tuỳ chọn) chỉ có Widget settings.
- **Chỗ trống của dashboard, thanh tiêu đề**: menu trang: Add widget…, Edit layout, Refresh all, Settings (không có trong lúc Edit layout). Nút ⋯ cuối thanh tiêu đề (`watchMoreButton`) có Edit layout, chế độ cửa sổ (nằm trên, ghim xuống màn hình nền, bỏ ghim), sáng/tối, rồi Settings ở cuối sau một đường kẻ như menu trang; trong lúc Edit layout chỉ còn sáng/tối, ở khay hệ thống không có chế độ cửa sổ.
- **Nút, hộp thoại, menu**: không gì cả. Tab, ô launcher, mục `data-item` giữ menu riêng.
- **Ô nhập chữ, chữ đang chọn**: menu của WebView2, nhưng `src-tauri/src/webview_menu.rs` chỉ để lại Cut, Copy, Paste, Select all, Undo, Redo, sửa chính tả; ngoài đó nó không hiện gì. Áp cho mọi webview của app (cửa sổ chính, cửa sổ mini app, overlay), nên cả màn hình mini app, pet và assistant cũng vậy. Bản release tắt luôn phím trình duyệt (F5 / Ctrl+R tải lại app, Alt+← quay lại, Ctrl+P in, Ctrl+Shift+I DevTools); bản debug giữ phím và *Inspect*.

**c. Bàn phím và trình đọc màn hình. P1.**
Chưa có thứ tự Tab giữa các widget, chưa có phím tắt, chưa có nhãn cho trình đọc màn hình. Điều chỉnh: host cho Tab giữa các thẻ, Enter vào trong iframe, Esc ra; `actions` có `key` (phím tắt khi widget đang focus); `glance` làm `aria-label` của thẻ; tôn trọng `prefers-reduced-motion` (RSS slides tự chuyển, kim giây).

**d. Hành động phá huỷ và hoàn tác. P1.**
Clear finished, xoá việc, ẩn tin cần xác nhận hoặc hoàn tác; hiện mỗi plugin tự làm (RSS có Undo riêng). Điều chỉnh: `host.toast(text, { action: "Undo" })` vẽ thống nhất ở góc dashboard; `host.confirm(text)` dùng hộp thoại của host (iframe không mở được `confirm()` đúng cách).

**e. Kéo thả và clipboard. P2.**
Thả một URL vào Bookmarks, thả văn bản vào To-do, copy giá một mã, copy giờ ở múi khác. Điều chỉnh: quyền `clipboard.write`; `data-drop="url,text"` trên phần nhận, host chuyển dữ liệu thả vào `host.onDrop`.

**f. Bấm thông báo không dẫn về đâu. P2.**
`host.notify` của Monitor, usage: bấm vào toast Windows chỉ mở app. Điều chỉnh: `notify(title, body, { panel: "detail", params })` để mở thẳng panel đúng chỗ.

**g. Bấm làm mới không thấy gì. P1.**
Claude / ChatGPT usage trả lời trong chưa tới một giây, và trong 15 s sau lần gọi API trước thì trả lại đúng số cũ: chấm xanh nháy không kịp thấy, "exact · now" vẫn thế. Điều chỉnh: nút ↻ quay trong lúc làm mới và cho biết kết quả; trang báo shell bằng `{ type: "refreshed" }` (13.26).

### 13.3 Dữ liệu và trạng thái

**a. Màn hình trống lúc mở app. P0.**
Mỗi widget tự lấy dữ liệu khi khởi động; trong lúc chờ là khung trống hoặc "–". Một dashboard nhìn lướt mà mở ra trống 1–3 giây là hỏng mục đích. Điều chỉnh: SDK có `host.cache.get/set` (hoặc tự lưu kết quả `onRefresh` cuối khi plugin bật `cache: true`), vẽ ngay dữ liệu cũ với chấm vàng, rồi thay khi có mới. Footer "as of" lấy từ thời điểm của bộ nhớ đệm.

**b. Thời gian trôi mà không có refresh. P1.**
"35m" trong RSS, đếm ngược Calendar, "checked 10:41", kim đồng hồ: cần cập nhật theo phút mà không gọi mạng. Plugin hiện tự `setInterval` (DESIGN.md §7.3 nói không nên). Điều chỉnh: `host.onTick("minute" | "second", cb)`, căn đầu phút, do scheduler phát, dừng khi cửa sổ ẩn như refresh.

**c. Ngôn ngữ và định dạng. P1.**
Manifest đã có nhãn `{ en, vi }`, nhưng trang plugin không biết ngôn ngữ, múi giờ, định dạng số của người dùng. Điều chỉnh: `host.locale` (`vi-VN`), `host.timeZone`, `html[lang]`; quy ước chuỗi trong plugin: `host.t({ en, vi })`.

**d. Theme sáng và màu biểu đồ. P1.**
Shell có theme sáng; plugin chỉ có token chữ và nền. Biểu đồ tự chọn màu nên lệch nhau và tối ở theme sáng. Điều chỉnh: thêm token `--series-1..6`, `--up`, `--down`, `--grid-line` vào SDK CSS, đổi theo theme.

**e. Nhiều bản của một widget và dữ liệu chung. P1.**
Hai To-do cùng `list` chia việc; ba Markets cùng mã; RSS ẩn tin "ở mọi bản". Hiện mỗi plugin tự đặt khoá storage. Điều chỉnh: `host.storage` có hai phạm vi rõ ràng, `widget` (mặc định) và `shared` (mọi bản của plugin), và `host.storage.onChange(key, cb)` để bản này thấy bản kia vừa đổi (tick việc ở một To-do, To-do kia cập nhật).

**f. Ẩn khi không có gì để nói. P2.**
Monitor khi mọi thứ ổn, Timer khi không chạy, Releases khi không có bản mới: chiếm chỗ mà không có tin. Điều chỉnh: `host.setPresence("quiet" | "normal" | "alert")`. `quiet` thu widget về cỡ nhỏ nhất của nó (nếu trang bật *Auto-collapse*), `alert` làm viền thẻ đổi màu `level` và có thể bung lại cỡ cũ. Không tự ẩn hẳn, để bố cục không nhảy.

### 13.4 Bố cục cho người dùng cuối

**a. Chọn cỡ mà không thấy trước. P1.**
Hàng *Size* trong Settings chỉ vẽ hình chữ nhật. Điều chỉnh: manifest có `previews: { "6x4": "previews/6x4.png", ... }` (ảnh chụp có sẵn), gallery và bộ chọn cỡ hiện ảnh. Lâu dài: tự chụp từ khung xem trước khi thêm widget.

**b. Chọn cỡ ngay khi thêm. P1.**
*+ Add widget* thêm ở `size.default`, rồi phải mở Settings để đổi. Điều chỉnh: bước cuối của *Add widget* là chọn dạng (có ảnh), mặc định là dạng vừa khít chỗ trống của cột (widget-sizes.md §4.7).

**c. Stack: nhiều widget trong một ô. P2.**
Cột hẹp mà muốn cả Weather, Calendar, Clock. Điều chỉnh: một ô *stack* chứa vài widget cùng cỡ, chuyển bằng chấm hoặc cuộn chuột, tự chuyển theo giờ hoặc tới widget đang `alert` (13.3f). Đây là cách hay nhất để giữ dashboard 16 hàng mà vẫn nhiều nội dung.

**d. Một widget, hai chỗ. P2.**
Cùng một widget (cùng dữ liệu, cùng cấu hình) muốn ở trang Home cỡ 3×2 và trang Tin tức cỡ 24×16. Hiện phải tạo hai widget với cấu hình chép tay. Điều chỉnh: "Show on another page" tạo một tham chiếu (`ref: <id>`) với cỡ riêng.

### 13.5 Người viết widget

**a. Không có chỗ thử widget ở mọi cỡ. P0.**
Hiện phải sửa `glyx.yml`, kéo cỡ, build lại. Không ai thử hết 8 dạng × 2 độ rộng cửa sổ × dữ liệu rỗng / lỗi / dài. Điều chỉnh: trang **Widget lab** trong app (Settings › Developer): chọn plugin trong thư mục, hiện nó ở mọi dạng trong `shapes` cạnh nhau (như `docs/ui/sizes.html` nhưng là iframe thật), công tắc 1282 / 1920, Text size, theme, và `host` giả phát dữ liệu rỗng / lỗi / chậm. Tự tải lại khi file trong thư mục plugin đổi.

**b. Phiên bản API. P0.**
`actions`, `panel`, `glance`, `data-part` là thêm mới; widget viết cho bản host mới chạy trên host cũ sẽ hỏng lặng lẽ. Điều chỉnh: `apiVersion: 2` cho các phần này; `host.supports("panel")` để phát hiện tính năng; host cũ gặp `apiVersion` cao hơn thì báo "cần cập nhật Glyx" thay vì chạy dở.

**c. Rào cản viết widget đơn giản. P1.**
Rất nhiều nhu cầu chỉ là "lấy một số từ một URL JSON và hiện nó" (giá vàng, số subscriber, nhiệt độ phòng từ Home Assistant, số đơn hàng hôm nay). Viết HTML + JS + manifest là quá nhiều. Điều chỉnh: **widget khai báo**, không cần JS, host vẽ không cần iframe:
```json
{ "id": "me.gold", "name": "Giá vàng", "kind": "data",
  "source": { "url": "https://api.example.com/gold", "every": "15m" },
  "glance": { "value": "$.sjc.sell", "unit": "₫", "label": "SJC bán", "trend": "$.sjc.change" },
  "collection": { "items": "$.brands", "title": "{name}", "value": "{sell}" } }
```
Nó tự có mọi cỡ từ mini tới medium theo vai trò, vì host biết vai trò của từng trường. Đây có lẽ là tính năng mở rộng tệp người dùng nhất.

**d. Framework và kích thước gói. P2.**
Người viết sẽ dùng React / Svelte. SDK cần chạy được dưới dạng ES module (`import { host } from "/_sdk/glyx-sdk.mjs"`), có kiểu TypeScript đầy đủ (hiện `d.ts` còn thiếu nhiều chỗ), và một mẫu khởi đầu (`npm create glyx-widget`). Quy định ngân sách: trang plugin < 300 KB, không tải script từ ngoài (CSP của iframe đã chặn).

**e. Đăng nhập dịch vụ ngoài. P2.**
Releases cần token GitHub để khỏi giới hạn 60 request/giờ; Calendar muốn Google Calendar. Hiện có trường bí mật (`secret`) cho token dán tay. Điều chỉnh sau: `host.oauth(provider)` cho vài nhà cung cấp, token giữ ở host, plugin chỉ nhận request đã ký qua `host.fetch`.

### 13.6 Host: hiệu năng, bảo mật

**a. Một iframe mỗi widget, thêm panel là hai. P1.**
Mỗi iframe là một document WebView2; 20 widget đã tốn bộ nhớ (DESIGN.md §14). Panel tạo iframe thứ hai. Điều chỉnh: panel dùng chung một iframe "panel host" tái sử dụng, nạp lại trang plugin ở route; đóng panel thì giải phóng. Widget khai báo (13.5c) không có iframe. Widget ở trang không hiển thị không tải iframe cho tới khi mở trang (trừ nguồn label).

**b. Panel giả làm hộp thoại hệ thống. P1.**
Panel do plugin vẽ, có thể bắt chước hộp thoại đăng nhập của Glyx hay Windows. Điều chỉnh: khung panel do host vẽ, luôn có tên và icon plugin trên thanh tiêu đề, không cho plugin ẩn; panel không bao giờ toàn màn hình.

**c. `config.patch` và file sửa tay. P1.**
Người dùng sửa `glyx.yml` bằng tay cùng lúc với một hành động `config:` ghi file. Settings đã dùng `rev` để phát hiện xung đột; `config.patch` phải dùng cùng cơ chế, và khi xung đột thì đọc lại rồi áp lại một lần, không ghi đè.

**d. Ngân sách tài nguyên mỗi widget. P2.**
Một widget lỗi có thể chiếm CPU (vòng lặp vẽ, `requestAnimationFrame` không dừng). Điều chỉnh: host đo CPU / bộ nhớ theo iframe (WebView2 có số liệu theo frame), cảnh báo trong Settings ("widget này dùng 12 % CPU"), và tạm dừng widget vượt ngưỡng lâu.

### 13.7 Điều chỉnh vào các mục trước

Đã sửa trực tiếp:

- Mục 3: thêm vai trò `media`, `notice` (13.1d).
- Mục 4.4: `glance` có cấu trúc (13.1e).

Phải sửa khi làm (ghi ở đây để không mất):

- Mục 4.3 cơ chế 1 và mục 11.2: lớp cỡ tính theo px hiệu dụng (13.1a), `host.size.px`, `container-type`.
- Mục 4.1: *Fit content* theo `shapes` (13.1b); đổi variant đưa về dạng gần nhất (13.1c).
- Mục 5.2: `actions` có thêm `key` (phím tắt), `confirm: "<câu hỏi>"`, kiểu `menu` (danh sách con); thêm `itemActions` (13.2b).
- Mục 6: panel có thanh tiêu đề do host vẽ với tên plugin (13.6b); dùng chung một iframe (13.6a).
- Mục 7: storage có phạm vi `widget` / `shared` và `onChange` (13.3e); bộ nhớ đệm khởi động (13.3a).
- Mục 9: trạng thái `quiet` / `alert` (13.3f).
- Mục 11.3 danh sách kiểm: thêm "thử bằng Widget lab", "chạm được (không chỉ hover)", "theme sáng", "tiếng Việt và tiếng Anh".

### 13.8 Không làm, và vì sao

- **Widget tự đặt cỡ của mình** (plugin gọi `host.resize(cols, rows)`): phá quy tắc tự khớp của bậc; widget chỉ được *xin* qua `setPresence`, người dùng hoặc trang quyết định.
- **Popover tự do tràn ra ngoài thẻ**: mọi nhu cầu trong 14 widget đều vào được panel hoặc menu; cho tràn là mở cửa cho widget che widget khác và giả giao diện host.
- **Plugin vẽ HTML trong header**: giữ header thống nhất và an toàn; `setHeader({ inline })` hiện có chỉ là đường chuyển tiếp cho RSS, bỏ khi có `actions`.
- **Giao tiếp tự do giữa các widget** (event bus): khó bảo mật và khó hiểu với người dùng; `storage` dùng chung + `onChange` (13.3e) đủ cho trường hợp thật (hai To-do một danh sách).
- **Cuộn trong thẻ**: giữ nguyên quy tắc; muốn xem hết thì panel `all`.

### 13.9 Thứ tự làm, bản sau phản biện

| Bước | Nội dung | Mục |
|---|---|---|
| 1 ✓ | SDK thích nghi: `data-part` (thêm `media`, `notice`), `data-min-*`, `data-keep`, lớp theo px hiệu dụng, `host.size.px`, `container-type`, token `--series-*` | 4.3, 13.1a, 13.3d |
| 2 ✓ | `host.glance()` có cấu trúc + bố cục `line` / mini mặc định, nối vào pill; kênh glance (chọn kênh trong Settings chưa làm) | 4.4, 13.1e, 13.1f |
| 3 ✓ | Bộ nhớ đệm khởi động, `onTick`, `host.locale`; storage `shared` + `onChange` | 13.3a–c, 13.3e |
| 4 ✓ | *Fit content* theo `shapes`; đổi variant về dạng gần nhất | 13.1b, 13.1c |
| 5 ✓ | **Widget lab**; SDK dạng ES module, `d.ts` đầy đủ | 13.5a, 13.5d |
| 6 ✓ | Chuyển widget đợt 1 (Clock, Timer, usage, System, Typing) | widget-sizes.md |
| 7 ✓ | `manifest.actions` + ⋯ + chạm / nhấn giữ; `apiVersion: 2`, `host.supports` | 5, 13.2a, 13.5b |
| 8 ✓ | Panel (iframe dùng chung, khung của host) + `config.patch` có `rev`; bấm thông báo mở panel (chưa làm, 13.16) | 6, 13.6a–c, 13.2f |
| 9 ✓ | Chuyển widget đợt 2 (Weather, Calendar, Markets) và đợt 3 (danh sách) | 10 |
| 10 ✓ | `itemActions` + menu chuột phải, `toast`, `confirm`, bàn phím (một phần, 13.18); `clipboard.write` (mục *Copy*), thả URL / chữ (`data-drop`) | 13.2b–e |
| 11 ✓ | Chọn cỡ khi thêm widget, xem trước bằng chính widget đang chạy (13.19) | 13.4a–b |
| 12 ✓ | Widget khai báo (`kind: "data"`), mẫu *Exchange rates* (13.20) | 13.5c |
| 13 ✓ | `setPresence("alert")`: viền thẻ theo `level`, pill nhấp nháy một lần (13.21) | 13.3f |
| 14 ✓ | **Stack**: nhiều widget trong một ô, chấm chuyển, cuộn chuột, tự nhảy tới widget đang `alert` (13.22) | 13.4c |
| sau | `quiet` + Auto-collapse, tham chiếu một widget ở hai trang, OAuth, ngân sách tài nguyên | 13.3f, 13.4d, 13.5e, 13.6d |

**Nhặt thêm vào đợt này** (sau khi xem lại chi phí): storage dùng chung + `onChange`, SDK ES module, bấm thông báo mở panel, clipboard và kéo thả, `alert`, Stack. Lý do từng cái ở 13.10.

Hai thay đổi lớn so với bản đầu: **Widget lab lên trước khi chuyển widget** (để mỗi widget được thử ở mọi cỡ ngay khi viết, thay vì build app rồi kéo tay), và **widget khai báo** thành một mục tiêu riêng, vì nó là đường ngắn nhất để người dùng tự làm widget của họ.

### 13.10 Nhặt mục "để sau" vào đợt này

Xét lại từng mục "sau" theo **giá trị cho người dùng** và **chi phí khi đã có các bước trước** (nhiều mục rẻ đi hẳn khi panel, `itemActions`, `glance` đã có).

| Mục | Giá trị | Chi phí sau các bước trước | Quyết định |
|---|---|---|---|
| Storage `shared` + `onChange` (13.3e) | Hai To-do cùng danh sách cập nhật nhau; RSS ẩn tin ở mọi bản; Markets dùng chung danh sách mã | Nhỏ: thêm phạm vi trong `svc::storage`, host phát sự kiện tới các iframe cùng plugin | **Nhặt**, bước 3 |
| SDK ES module, `d.ts` đầy đủ (13.5d) | Người viết widget dùng React / Svelte / TS được ngay | Nhỏ: bọc lại file hiện có, viết kiểu cho API mới (đằng nào cũng phải viết) | **Nhặt**, bước 5 |
| Bấm thông báo mở panel (13.2f) | Monitor báo sập → bấm là thấy lịch sử dịch vụ đó | Rất nhỏ khi panel đã có: thêm `{ panel, params }` vào `notify` | **Nhặt**, bước 8 |
| Clipboard + kéo thả (13.2e) | Copy giá, copy giờ; thả link vào Bookmarks, thả chữ vào To-do | Nhỏ: *Copy* là một `itemAction` có sẵn của host; thả chỉ cần host nhận `drop` trên thẻ và chuyển vào iframe | **Nhặt**, bước 10 |
| `alert` (13.3f) | Nhìn dashboard là thấy ngay cái gì cần chú ý (dịch vụ sập, quota 95 %, việc quá hạn) | Nhỏ: `glance.level` đã có, chỉ thêm viền thẻ và nhấp nháy pill | **Nhặt**, bước 13 |
| **Stack** (13.4c) | Lớn nhất trong nhóm: giữ dashboard 16 hàng mà chứa gấp ba nội dung; hợp với bậc cỡ (mọi widget trong stack cùng một dạng) | Vừa: một loại "widget chứa widget" trong `glyx.yml`, iframe chỉ tải cho thẻ đang hiện (cùng cơ chế trang ẩn ở 13.6a), Edit layout kéo thẻ vào / ra stack | **Nhặt**, bước 14, sau khi `alert` có (để stack tự nhảy tới widget cần chú ý) |
| `quiet` + Auto-collapse (13.3f) | Có, nhưng | Widget tự co lại làm bố cục trang nhảy, đi ngược ý "tự khớp"; cần thử trên người dùng thật trước | **Để sau**; Stack giải quyết phần lớn nhu cầu này mà không nhảy bố cục |
| Một widget ở hai trang (13.4d) | Có | Vừa đến lớn: `glyx.yml` phải có khái niệm tham chiếu, Settings sửa một chỗ đổi hai nơi, xoá thì sao; dễ gây khó hiểu | **Để sau**; tạm thời Settings có *Duplicate to page…* (chép cấu hình) |
| OAuth (13.5e) | Có (GitHub, Google Calendar) | Lớn và nhạy cảm: luồng đăng nhập, lưu token, làm mới token, mỗi nhà cung cấp một kiểu | **Để sau**; trường bí mật dán token tay vẫn đủ cho người dùng kỹ thuật |
| Ngân sách CPU / bộ nhớ (13.6d) | Bảo vệ khi có widget bên thứ ba | Cần số liệu theo frame của WebView2, chưa rõ độ tin cậy | **Để sau**, làm khi mở registry cho plugin bên thứ ba |

Kết quả: sáu mục vào đợt này, bốn mục còn lại đều có lý do cụ thể (làm bố cục nhảy, mô hình dữ liệu khó, nhạy cảm bảo mật, hoặc chưa cần trước khi có plugin bên thứ ba), và hai trong số đó có cách tạm (*Duplicate to page…*, dán token tay).

### 13.11 Bước 3 đã làm

- **Bộ nhớ đệm khởi động** (13.3a): `host.cache.get(key)` → `{ value, at }` hoặc `null`, `host.cache.set(key, value)`. Không cần quyền: chỉ giữ thứ widget đã có, theo từng widget (`@cache/<id>/<key>`; từ đợt 2 của docs/widget-data.md nằm trong `data\cache\<plugin>.json` riêng, 4 MB, tự xoá cũ nhất, không tính vào 1 MB). Cách dùng: ở refresh `init` vẽ ngay bản cũ (chấm vàng vì refresh đang chạy), rồi lấy mới, `cache.set`, vẽ lại. Mọi widget lấy dữ liệu đều dùng (13.24).
- **Tick** (13.3b): `host.onTick("second" | "minute", cb)`, căn đầu giây / phút, dừng khi trang bị ẩn (`visibilitychange`), gọi ngay một lần khi hiện lại. Chạy trong SDK của từng iframe, không qua scheduler Rust như đề xuất ban đầu: đơn giản hơn, và vẫn đúng quy tắc DESIGN.md §7.3 (dừng khi cửa sổ ẩn). Clock dùng `onTick("minute")` và `onTick("second")` (đăng ký khi bật giây), mỗi handler tự kiểm tra cấu hình vì `onTick` không có hủy đăng ký. Timer giữ `setInterval` riêng: vòng đó là thứ thấy hết lượt và gửi thông báo khi Glyx đang ở tray, lúc `onTick` đã dừng. (Đợt 6 của [widget-data.md](widget-data.md), §12.6: `tick` của `host.widget` cùng tick của host khi cửa sổ ẩn (`glyx:clock`) thay các `onTick` này; Timer báo hết giờ bằng `host.alarm` và chỉ giữ vòng 200 ms cho vòng quét của Stopwatch khi đang chạy và đang hiện. Đợt 8, §12.8: `host.onTick` kiểu cũ cũng nghe `glyx:clock` và trả hàm thôi nghe; To-do và Vocab chuyển sang `tick` của `host.widget`.)
- **Ngôn ngữ** (13.3c): `host.locale` (ngôn ngữ hệ thống do shell gửi, cũng là `<html lang>`), `host.timeZone`, `host.t({ en, vi })` chọn theo ngôn ngữ đúng, ngôn ngữ gốc, tiếng Anh, rồi cái đầu tiên. Khi app có cài đặt ngôn ngữ riêng, shell chỉ cần gửi giá trị đó.
- **Storage hai phạm vi** (13.3e): khoá mặc định vẫn dùng chung cho mọi widget của plugin (giữ nguyên hành vi cũ, không mất dữ liệu); `host.storage.widget.*` là của riêng widget (`@w/<id>/<key>`). Khoá bắt đầu bằng `@` dành cho host. `host.storage.onChange(cb)`: khi một widget đặt hay xoá khoá dùng chung, shell báo cho các widget khác cùng plugin trên trang, cho thẻ khi panel của chính nó ghi, và cho panel đang mở khi một thẻ ghi. To-do đã dùng: tick ở một To-do, To-do kia cùng danh sách cập nhật ngay; Vocab thấy ngay từ đánh dấu trong panel *Tất cả từ*.
- **Dọn khi gỡ widget:** widget bị gỡ bằng Settings hay một template mang `@w/<id>/` của nó vào thùng rác 7 ngày và xoá cache của nó (`settings::trash_removed_later`: sau 3 s, trong lúc đó host vẫn trả lời trang của widget vừa gỡ để lời ghi cuối của nó không bị từ chối và vào thùng rác cùng phần còn lại; id quay lại thì vào ngay; secret bị xoá sau 10 s), nên chúng không dồn vào 1 MB, Undo hay *Restore* trả lại được, và widget mới không nhận id còn trong thùng rác (docs/widget-data.md §12.2). Sửa `glyx.yml` bằng tay thì không dọn, để cắt rồi dán một widget qua hai lần lưu không mất dữ liệu; phần còn lại xoá được ở *Settings › Widget data*. Widget không có `id` mà một lần lưu từ Settings sẽ đánh số lại (bỏ hay chuyển widget đứng trước nó, bỏ một trang) được ghi id cũ vào file (`settings::keep_auto_ids`), nên không đọc nhầm dữ liệu của widget khác. Thẻ xem trước của Widget lab ghi vào một lớp trong bộ nhớ đè lên storage thật (`Storage::lab_*`): nó thấy dữ liệu của người dùng nhưng không đổi được, và mỗi lần mở lab bắt đầu lại từ dữ liệu thật.

### 13.12 Bước 4 đã làm

- ***Fit content* theo `shapes`** (13.1b, `grid.js shapeRows`): plugin có `shapes` mà widget để chiều cao tự động thì số hàng rơi vào chiều cao của các dạng cùng lớp rộng với widget (không có dạng nào cùng lớp thì xét mọi dạng):
  - widget `adaptive` lấy dạng **thấp nhất chứa vừa** nội dung, nhưng không cao hơn `size.default`; nội dung cao hơn thì lấy dạng cao nhất không quá `size.default` và tự bớt phần thừa (danh sách, `data-keep`). (Bản đầu lấy dạng cao nhất *không quá* nội dung; bước 6 cho thấy nó hạ ChatGPT usage cần 3 hàng xuống bố cục 1 dòng 2 hàng, và một bố cục lớn theo khung không bao giờ co lại, xem 13.14.)
  - widget không `adaptive` lấy dạng **thấp nhất chứa vừa** nội dung; nội dung cao hơn mọi dạng thì cao đúng bằng nội dung (lệch bậc, nhưng không bao giờ cắt).
  - Dashboard biết bề rộng thật sau khi xếp (`data-cells`) và tính lại khi bề rộng đổi; Edit layout tính từ ô của cột.
  - Chiều cao người dùng đặt (`rows`) giữ nguyên.
- **Đổi variant** (13.1c, `grid.js nearestShape`, Settings): khi variant mới không có dạng cho cỡ đang đặt, Settings đưa widget về dạng gần nhất (cùng lớp rộng nếu có, rồi bề rộng gần nhất, rồi chiều cao gần nhất, hoà thì lấy thấp hơn), và hàng *Size* ghi rõ ("Week has no layout for 6×8: moved to 6×4"). Không có dạng nào hợp cột thì nói thêm là cột rộng hơn hợp với nó. Áp cả khi chọn template có variant.
- Đã thử bằng `shapes` tạm cho Calendar (chỉ trong bản build): dạng ngày rơi đúng 8 hàng; dạng tháng cần 10 hàng nên lên dạng 16, bị chặn ở `max` hiện có 14. Đó là việc của bước chuyển Calendar (đợt 2): danh sách sắp tới thành `collection` có `data-fit`, Calendar thành `adaptive`, và tháng vừa 6×8.
- Chưa plugin nào khai báo `shapes`, nên trên dashboard hiện tại chưa có gì đổi; mỗi plugin khai báo khi được chuyển (bước 6, 9).

### 13.13 Bước 5 đã làm

**Widget lab** (`src/lab.js`, khi *Developer mode* bật (`developer.rs`, trong prefs của máy này): mở từ Settings › About & updates › *For widget makers*, từ *Open in Widget lab* trong menu ⋯ và menu chuột phải của widget, hoặc sự kiện `glyx:lab` với `{ plugin }`): lớp phủ như Gallery, hiện một plugin ở mọi dạng của variant đang chọn, cạnh nhau.

- **Dạng:** `size.shapes` của variant; plugin chưa khai báo thì mọi dạng bậc trong `min` / `max` của nó (và lab nói rõ điều đó).
- **Mỗi dạng là một iframe thật** của plugin, nhận `context` như trên dashboard: ô, hàng, px của thẻ ở cửa sổ **1282 hoặc 1920**, `fixed`, `locale`; header ẩn ở cỡ nhỏ, header chung hàng (`inline`) như dashboard.
- **Cỡ chữ** S / M / L và **theme** App / Dark / Light (cả thẻ lẫn trang plugin).
- **Dữ liệu** Live / Slow / Error: các lời gọi ra ngoài (`fetch`, `system`, `keys`, `aiUsage`) chạy thật, chậm 2,5 s, hoặc hỏng với `NETWORK`; `config`, `storage`, `cache` luôn chạy thật, nên thấy được cả trạng thái "lỗi nhưng có dữ liệu cũ".
- **Instance của lab** (`bridge.rs lab_open`, `lab~<plugin>`): không ghi vào `glyx.yml`, dùng cấu hình của widget đầu tiên của plugin trên dashboard (nên thấy đúng dữ liệu của người dùng), không có thì mặc định, rồi template đầu tiên; còn thiếu trường bắt buộc thì lab báo.
- **Tải lại** bằng nút *Reload* và mỗi khi quay lại app (sửa file plugin trong editor, quay lại là thấy), và khi một phiên bản mới của plugin được cài (`lab_plugins` mang `version`).
- **Xem Data** (*Show: Data*, docs/widget-data.md §11.3, §12.5): widget ở cỡ *standard* (và *Open a second frame*: hai trang của một widget, để thấy chúng đi cùng nhau), cạnh bảng state (giá trị, `rev`, cỡ, đọc qua lớp phủ của lab) và bảng nguồn (khoá, phần, tuổi, cỡ, lỗi, lần thử lại; lệnh `lab_sources`). *Act offline*, *Fail next load*, *Make 1 day old* chỉ tác động lên instance của lab, trong bộ nhớ của lab.
- Ở 1920 px kệ được thu nhỏ bằng `transform`, không dùng `zoom`: `zoom` làm trang trong iframe đo sai px của chính nó (RSS tưởng chỉ đủ chỗ cho 1 tin).

**SDK dạng ES module:** `import { host } from "/_sdk/glyx-sdk.mjs"` (nạp cùng SDK, trả về `window.host`), kiểu ở `glyx-sdk.d.mts`. `glyx-sdk.d.ts` thêm `setHeader({ inline })`.

**Lab đã cho thấy** (lần chạy đầu):

- Weather (variant Full) ở 12×8 và 24×8 chỉ là bố cục 6×8 kéo giãn: việc của đợt 2.
- Ở cao 2 hàng, dải báo lỗi chiếm hết chỗ của nội dung. **Đã sửa ở shell:** widget `head-hover` (cao 2 hoặc rộng mini) không hiện dải lỗi, chỉ chấm đỏ, và lỗi là tooltip của thẻ (mục 9).
- RSS List chừa khoảng trống dưới danh sách ở 6×8, 12×8, và chỉ 1 tin ở 6×4: việc của đợt 3.

### 13.14 Bước 6 đã làm: đợt 1

Năm plugin khai báo `size.shapes`, `size.default` và là `adaptive`, và có bố cục riêng theo `data-w` × `data-h` (thử từng dạng trong Widget lab, ở 1282 px):

| Plugin | Dạng | Mặc định | Ghi chú |
|---|---|---|---|
| Clock (digital) | 3×2, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×4 | 1 dòng: giờ + ngày ngắn, từ 12 ô thêm múi giờ cùng dòng; 6×4 không có múi; rộng nửa trang: múi giờ thành cột phải. Có `data-part="glance"` riêng. |
| Clock (analog) | 3×4, 6×4, 6×8, 12×8 | | 3×4 chỉ mặt đồng hồ; 6×8 mặt 150 px ở trên; 12×8 mặt 200 px + giờ lớn + múi giờ |
| Clock (compact) | 3×2, 6×2, 12×2, 12×4 | | luôn một dòng |
| Timer | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4 (+ 6×16 stopwatch) | 6×4 | 3×2 số + nút tròn ▶ / ❚❚; 3×4 chỉ vòng, bấm vòng để chạy / dừng; 1 dòng thanh ngang thay vòng; 6×4 ba chip phút; 6×8 vòng lớn, đủ chip, chấm pomodoro, lap; 12×4 chip (Timer) hoặc lap (Stopwatch) ở cột phải. Chuyển sang `adaptive`: vòng co theo khung. |
| Claude / ChatGPT usage | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4 | 6×4 | 1 dòng và 3×4: bố cục glance của SDK (từ label); 6×4 gói + hai thanh; 6×8 thêm Today và token theo loại (input, output, cache); 12×4 thanh trái, Today phải. Hai plugin dùng chung CSS. |
| System | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×8 | 1 dòng và 3×4: glance (CPU + RAM); 6×4 CPU, RAM, ổ hệ thống (ổ C luôn đứng đầu, ổ khác tự bớt); 6×8 thêm vệt, mọi ổ vừa, uptime; 12×4 ba cột; 12×8 vệt lớn trái, ổ phải. Chuyển sang `adaptive`. |
| Typing | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 12×4, 12×8 | 6×4 | 1 dòng và 3×4: glance; 6×4 tổng + biểu đồ; 6×8 thêm mục tiêu, số liệu, ghi chú; rộng: biểu đồ trái, số liệu phải. Variant Week bỏ `min` 8 ô. |

Thay đổi chung lộ ra khi làm:

- **Luật *Fit content* cho widget `adaptive`** (13.12 đã sửa): lấy dạng thấp nhất chứa vừa nội dung, trần là `size.default`. Bản đầu (dạng cao nhất không quá nội dung) có hai lỗi thấy trên dashboard: ChatGPT usage cần 3 hàng bị hạ xuống 2 (bố cục glance); và Timer (khi đó chưa `adaptive`) có vòng đếm lớn theo khung nên ở 8 hàng "cần" đúng 8 hàng và không bao giờ co lại. Quy tắc rút ra: **bố cục lớn theo khung thì widget phải là `adaptive` và có `size.default`**.
- **SDK, glance mặc định:** mini 1 dòng với label có nhiều hàng (usage, System) hiện chữ tổng (23 %) thay vì một thanh không còn chỗ cho số.
- **Trang Home** sau khi chuyển: cột trái Clock 4 + Timer 4 + Timer 4 + Lịch âm 8 = 16 hàng, khớp mà không kéo dài gì.

Giới hạn của Widget lab thấy được: Typing trong lab luôn đếm 0, vì bộ đếm phím chỉ bật khi có widget Typing trên dashboard; instance của lab không bật nó.

### 13.15 Bước 7 đã làm

- **`manifest.actions`** (`plugins.rs`): id → `{ kind, label, icon?, icons?, options?, config?, variant?, default?, hidden? }`, theo thứ tự ưu tiên. Rust kiểm tra `kind` (`button`, `toggle`, `choice`, `pager`, `tabs`), `label`, `options` của `choice` / `tabs`, `config` là một option của plugin, và mỗi option của action `variant` là một variant. Bridge gửi kèm `actionValues`: giá trị hiện tại của action gắn với option (`config` đã điền mặc định) hoặc với variant.
- **Shell** (`src/actions.js`, `src/actions.css`): vẽ hành động trong hàng tiêu đề, luôn hiện (không chỉ khi trỏ chuột, vì chúng mang trạng thái), ở cuối hàng với ⋯ sau cùng: các nút của thẻ, chỉ hiện khi trỏ chuột, đứng trước chúng, nên thẻ lúc nghỉ không có chỗ trống xen giữa hay nằm sau những gì nó hiện. Xếp **tham lam theo ưu tiên**: mục nào vừa thì giữ, không vừa vào ⋯ rồi xét mục sau (bỏ từ cuối danh sách thì một mục đầu rộng đẩy luôn mục sau vừa chỗ vào ⋯; thấy ở Markets). Widget giấu tiêu đề (cao 2, rộng mini, *Title bar: Hide*) có mọi hành động trong ⋯. Menu ⋯ có lựa chọn dạng radio, toggle dạng ✓, pager hai mục, rồi Refresh và Widget settings; đóng bằng Esc, bấm ra ngoài, hoặc khi cửa sổ mất focus. Vẽ lại khi header đổi cỡ hay thẻ đổi class.
- **Lưu:** hành động `config:` ghi `config.<key>` của widget vào `glyx.yml` qua cùng đường với Settings (`saveWidget`, có `rev`); `variant: true` ghi `variant` (widget tải lại). Các hành động khác gửi `{ event: "action", data: { id, value } }` tới plugin.
- **SDK:** `host.actions.on(id, cb)`, `host.actions.update(id, { hidden, disabled, badge, text, value, first, last })`, `host.supports(feature)`, `apiVersion: 2`. Chạm trong trang plugin báo `touch` (shell hiện header ẩn 3 giây) và nhấn giữ 550 ms báo `longpress` (mở ⋯ với mọi hành động), vì shell không thấy ngón tay trên iframe.
- **API 2:** host nhận plugin `apiVersion` 1 và 2; cao hơn thì báo "needs plugin API N; this Glyx supports up to 2" (khi tìm plugin và khi import).
- **Plugin chuyển:** Hacker News: tab feed thành `tabs` gắn `config.feed`, bỏ tab tự vẽ trong trang, nên feed chọn được giữ sau khi mở lại app (mục 7 từng ghi là lệch); `showTabs: false` ẩn hành động. Markets: khoảng biểu đồ (`choice`, `config.range`) và List / Cards (`choice`, `variant`, icon ☰ ▦).
- **Đã thử trên app:** Markets rộng 6 ô giữ List / Cards trong hàng tiêu đề, khoảng biểu đồ vào ⋯; chọn 5D ghi `glyx.yml`, dashboard tải lại, menu đánh dấu 5D; chọn lại 1D.
- **Chưa thử trên màn hình:** tab của Hacker News (không có trên dashboard thử; manifest qua kiểm tra của Rust), chạm và nhấn giữ (không giả lập được chạm qua DevTools ở đây). Widget lab chưa vẽ hành động trong thẻ của nó.
- **Còn lại cho bước sau:** RSS chuyển khỏi `setHeader({ inline })` sang `actions` (đợt 3); `key`, `confirm`, kiểu `menu`; `itemActions` (bước 10).

### 13.16 Bước 8 đã làm

- **Panel** (`src/panel.js`): `host.openPanel(route, params)` (từ thẻ hoặc từ chính panel để đổi route), hay một hành động có `panel: "<route>"`, mở trang của widget trong một lớp phủ trên dashboard (tối đa 760 × 640 px), một panel mỗi lúc, một iframe. **Khung của host**: thanh tiêu đề có tên widget, route, và luôn có id plugin (`glyx.markets`) để panel không giả được hộp thoại của Glyx hay Windows (13.6b); đóng bằng ✕, Esc, hoặc bấm ra ngoài. Trang biết mình ở panel qua `host.mode === "panel"`, `host.route` (`{ name, params }`), `html[data-mode="panel"]`; được cuộn, không bị cắt danh sách. Lời gọi của panel đi qua widget (cùng option, storage, cache). `host.closePanel(result)` đóng và trao kết quả cho thẻ (`host.onPanelResult`).
- **`host.config.patch(patch)`**: Rust kiểm tra (chỉ option có `"quick": true`, giá trị qua schema trên cấu hình đã gộp, chỉ widget có trên dashboard, không phải instance của lab), rồi shell lưu như Settings (`saveWidget`, có `rev`; đụng nhau thì báo `CONFLICT`). Widget refresh với `"config"`.
- **Markets** dùng cả hai: hành động ⌕ *Find a symbol* (`panel: "search"`): tìm theo mã hay tên ở Yahoo, kèm một dòng "mã VN" (DNSE) khi gõ một mã; *View* sang `detail`, *Add* ghi `symbols` bằng `config.patch` rồi đóng. Bấm một mã trên thẻ mở `detail` (thay vì mở trình duyệt): giá, biểu đồ 240 px, đổi khoảng ngay trong panel, thấp / cao / giá so sánh, *Add to list*, *Find another*, mở Yahoo hoặc FireAnt. `symbols` có `"quick": true`.
- **Đã thử trên app:** mở panel từ ⌕; tìm "FPT" ra 7 mã Yahoo và dòng mã VN (đã có thì hiện *In your list*); *View* sang chi tiết; *Add* `FPT.VN` ghi `glyx.yml` (thẻ thành 5 mã), rồi `config.patch` trả lại danh sách cũ; `config.patch({ range })` bị từ chối `PERMISSION_DENIED`.
- **Lưu ý:** `host.config()` trả cấu hình đã điền mặc định, nên một danh sách ghi lại qua `config.patch` có cả giá trị mặc định (`source: yahoo`). Vô hại, nhưng `glyx.yml` dài thêm; có thể bỏ giá trị mặc định khi lưu.
- **Chưa làm:** bấm thông báo mở panel (13.2f): plugin thông báo của Tauri trên Windows không báo lại khi người dùng bấm vào toast; cần một cách khác (thông báo của chính Glyx, hoặc kích hoạt app qua giao thức `glyx://`). Bấm vào widget ở cỡ mini / 1 dòng để mở panel mặc định (mục 6) cũng chưa làm: cần manifest khai báo route mặc định.

### 13.17 Bước 9 đã làm: đợt 2 và 3

Mọi plugin có sẵn giờ khai báo `size.shapes` (variant có dạng riêng), `size.default`, và là `adaptive`. Thử từng dạng trong Widget lab, đo bằng script: không khung nào tràn, không phần nào bị bỏ ở cỡ đã khai báo.

| Plugin | Dạng | Bố cục |
|---|---|---|
| Weather (Full) | 3×2, 3×4, 6×2, 12×2, 6×4, 6×6, 6×8, 6×16, 12×4, 12×6, 12×8, 24×4 | 1 dòng và mini: glance (label). 6×4 hiện tại + 4 giờ; 6×8 + số liệu, 7 giờ; 6×16 + 7 ngày; 12×4 hiện tại │ 7 ngày nằm ngang; 12×8 hiện tại, số liệu, giờ bên trái, 7 ngày + ghi công bên phải; 24×4 hiện tại │ giờ │ 7 ngày. Ghi công Open-Meteo thành tooltip ở cỡ thấp. Week, Compact giữ variant với dạng riêng. |
| Calendar | Month 3×2, 6×2, 12×2, 6×8, 6×16, 12×8; Week 6×2, 12×2, 12×4, 24×4; Day 3×2, 3×4, 6×2, 6×4, 6×8 | Calendar gọi `host.glance` (ngày, ngày âm, sự kiện gần nhất) cho cỡ 1 dòng và mini. Month 6×8 chỉ lịch tháng, 6×16 thêm tờ ngày và sắp tới, 12×8 tháng │ tờ ngày + sắp tới; Week rộng: tuần │ sắp tới; Day 6×4 tờ lịch gọn. |
| Markets | List 3×2 … 24×8; Cards 12×4, 12×8, 12×16, 24×8 | Cỡ nhỏ: glance (mã đầu). Cards thấp: biểu đồ thẻ thấp hơn; dòng "as of" là `footer`, bỏ được khi thiếu chỗ. |
| To-do, Releases | 6×4, 6×8, 6×16, 12×4, 12×8 | rộng nửa trang: hai cột |
| Hacker News | 6×4, 6×8, 6×16, 12×4, 12×8, 12×16 | bố cục theo bề ngang có sẵn |
| Monitor | 3×2, 3×4, 6×2, 12×2, 6×4, 6×8, 6×16, 12×4, 12×8 | gọi `host.glance` ("2/2", "all up · avg 120 ms", màu theo dịch vụ tệ nhất) cho cỡ nhỏ |
| Bookmarks | 3×4, 6×2, 12×2, 24×2, 6×4, 6×8, 12×4, 12×8, 24×4 | 1 dòng: mọi link thành một hàng icon; 3×4: 4 icon đầu |
| RSS | List, Headlines 6×4 … 12×16; Grid, Slides 12×8 … 24×16 | Toolbar tự vẽ (trước dùng `setHeader({ inline })`) thành `manifest.actions`: *N new*, trang ‹ › (`pager`), *N hidden* / *Back to stories*, *Undo*, List / Grid gắn **variant** (trước giữ riêng trong storage theo feed, nay lưu vào `glyx.yml` và khớp Settings). Refresh dùng nút của host. |

Sửa chung lộ ra khi làm:

- **Fit content không bao giờ chọn cỡ 1 dòng** (`grid.js shapeRows`): ChatGPT usage, đo trước khi có dữ liệu, rơi vào 2 hàng; ở đó bố cục glance lấp khung nên lần đo sau vẫn "cần" 2 hàng và nó kẹt lại. Cỡ 1 dòng giờ chỉ có khi người dùng chọn.
- **Trang Home sau đợt 2, 3:** ba cột cùng kết thúc ở hàng 20 (4+4+4+8, 12+8, 4+4+4+8) mà không kéo dài widget nào.
- Còn lại: RSS chưa có glance (ticker 12×2 trong widget-sizes.md §5.15), Hacker News, Releases, To-do chưa có `glance` nên không có cỡ 1 dòng; `config.patch` có thể mang theo giá trị mặc định (13.16).

### 13.18 Bước 10 đã làm

- **Menu của mục** (`src/item-menu.js`): phần tử có `data-item="<id>"` mở menu của host khi chuột phải, nhấn phím Menu hay Shift+F10 (mục đang focus), hoặc nhấn giữ trên màn chạm. Menu có các `manifest.itemActions` (id → `{ label, confirm? }`; Rust kiểm tra khi tìm plugin), lọc theo `data-item-actions` nếu có; rồi *Open* và *Copy link* khi mục có link (`data-url` hay một `<a href>` bên trong), *Copy* khi có `data-copy`. Hành động có `confirm` hỏi trước bằng hộp thoại của host. Plugin nghe qua `host.items.on(id, cb)`.
- **`host.toast(text, { action })`**: thông báo ngắn ở đáy dashboard, 6 giây, giữ khi trỏ chuột; trả `true` khi bấm hành động (Undo). **`host.confirm(text, { ok })`**: hộp thoại của host, câu hỏi luôn mở đầu bằng tên widget; trả `true` khi đồng ý.
- **Clipboard:** *Copy* trong menu không cần quyền (người dùng chọn); `host.clipboard.write(text)` cần quyền `clipboard`. Cả hai ghi bằng Win32 phía Rust (`svc/clipboard.rs`), không qua `navigator.clipboard`: trang chỉ được ghi khi đang có focus, và sau một cú bấm trong iframe của widget thì trang dashboard không có (thấy khi thử: "Document is not focused").
- **Kéo thả:** phần tử có `data-drop="url text"` nhận link hay chữ thả vào (tô viền khi kéo qua), gọi `host.onDrop({ kind, value, target })`. Chạy hoàn toàn trong iframe, không qua host (`dragDropEnabled: false` để WebView2 không giữ lại).
- **Đổi tên:** dấu "phần bị bỏ vì thiếu chỗ" của SDK (bước 1) trước là `data-drop`, trùng với thuộc tính kéo thả: SDK xoá luôn `data-drop` của danh sách To-do mỗi lần xếp trang. Dấu nội bộ giờ là `data-dropped`.
- **Plugin:** RSS: menu *Hide this story* / *Show this story again*, *Open*, *Copy link*, *Copy* (tiêu đề). To-do: *Done / not done*, *Edit*, *Delete*; xoá (× hay menu) và *Clear finished* hiện toast có *Undo*, việc trở lại đúng chỗ cũ; thả chữ vào danh sách thành việc mới (dòng đầu). Bookmarks: thả một link vào là thêm vào `links` (`"quick": true`, `config.patch`), menu *Remove from links* có hỏi lại.
- **Đã thử trên app:** menu của một tin RSS (chuột phải và phím Menu), *Hide this story* rồi *Undo* trên hàng tiêu đề, *Copy link* (clipboard Windows có đúng link), `host.confirm` (Cancel → `false`), toast (Undo → `true`), thả chữ vào To-do trong lab rồi xoá.
- **Chưa làm:** Tab giữa các thẻ và phím tắt của `actions` (`key`), `prefers-reduced-motion` (13.2c); Widget lab chưa trả lời `toast`, `confirm`, menu của mục (trong lab chúng không hiện); Bookmarks thả link chưa thử (không có trên dashboard thử, và lab không ghi được `glyx.yml`).

### 13.19 Bước 11 đã làm

- **Bước chọn cỡ** (`src/add-size.js`): trong *Add widget*, chọn plugin xong thì hiện hộp *Size*: các cỡ của nó vừa với cột (`sizeChoices`, cùng danh sách với hàng *Size* trong ngăn widget, giờ xếp từ nhỏ lên: nửa cột trước, cả cột sau), mỗi cỡ một ô vẽ theo tỉ lệ, và bên phải là **chính widget đang chạy** ở cỡ được chọn, không phải ảnh: một bản lab (`lab_open`), vẽ bằng `previewCard` tách ra từ Widget lab (`src/lab.js`), thu nhỏ cho vừa 360×300.
- **Cỡ chọn sẵn:** cỡ cả cột cao nhất mà không vượt số hàng còn lại trong dải 16 hàng của cột (`freeRows`, tính từ lần xếp trang cuối), bỏ qua cỡ 2 hàng; để cột widget mới thêm kết thúc đúng vạch. Không có thì là cỡ mặc định của plugin. Ghi chú dưới danh sách nói vì sao cỡ đó được chọn.
- **Lưu:** *Add widget* (hay Enter) ghi `rows` / `cols` vào widget mới; chọn đúng cỡ mặc định thì không ghi gì, để widget vẫn *Fit content*. *Back*, Esc hay bấm ra ngoài thì quay lại danh sách plugin, không thêm gì. Plugin chỉ có một cỡ hợp cột thì bỏ qua bước này.
- **Xem trước** dùng tuỳ chọn của một widget cùng plugin đã có, hoặc mặc định (như lab), nên plugin cần cấu hình (RSS chưa có feed) hiện đúng trạng thái rỗng của nó.
- **Đã thử trên app:** thêm Clock vào cột phải trang Home: hộp hiện 3×2, 6×2, 6×4, 6×8, chọn sẵn 6×8 (*Fills the 12 rows left…*); chọn 6×4 thì bản xem trước vẽ lại ở 300×158 px; *Back* đóng hộp, số widget không đổi. Widget lab vẫn vẽ mọi dạng của Clock sau khi tách `previewCard`.
- **Chưa làm:** bấm *Add widget* thật chưa thử trên app (sẽ ghi vào `glyx.yml` của người dùng); xem trước chưa đổi theo theme / cỡ chữ của trang.

### 13.20 Bước 12 đã làm

Widget khai báo: chỉ một `manifest.json`, không HTML, không JS. Ví dụ có sẵn: `plugins/glyx.rates` (tỉ giá).

```json
{ "id": "me.hn", "name": "HN front page", "version": "1.0.0", "apiVersion": 2, "kind": "data",
  "source": { "url": "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage={count}", "every": "10m" },
  "collection": { "items": "$.hits", "title": "{title}", "value": "{points}",
                  "sub": "{author} · {num_comments} comments", "url": "{url}" },
  "config": { "count": { "type": "number", "default": 20, "label": "Stories" } } }
```

- **`source`**: `url`, `every` (mặc định `15m`), `headers` (tuỳ chọn). `{key}` trong đó là tuỳ chọn của widget, được mã hoá URL; một tuỳ chọn ở **đầu** URL (`{base}/api/states`) là địa chỉ gốc, giữ nguyên. Tuỳ chọn kiểu `secret` dùng được trong `headers` (`"Authorization": "Bearer {token}"`), nên Home Assistant và các API có khoá chạy được mà khoá vẫn nằm trong Credential Manager: trang chỉ ghép stand-in của secret, host thay bằng khoá khi gửi ([settings.md §6.1](settings.md)).
- **`glance`**: `value` (đường dẫn, bắt buộc), `unit`, `prefix`, `label`, `sub`, `trend` (đường dẫn tới một số: dương ▲ xanh, âm ▼ đỏ), `trendUnit`, `decimals`, `compact` (1,2K), `emoji`.
- **`collection`**: `items` (đường dẫn tới mảng, bắt buộc), `title` (bắt buộc), `value`, `sub`, `url` (http/https thì mục là link, có *Open* / *Copy link* trong menu chuột phải), `max` (mặc định 50). `items` trỏ vào một object thì liệt kê các cặp `{key}` / `{value}`, hết hoặc chỉ những khoá trong `keys` (mảng, `"A, B"`, hay một tuỳ chọn `"{others}"`), theo thứ tự đó.
- **`credit`**: `{ "text", "url"? }`, dòng ghi công mà nguồn dữ liệu yêu cầu (`glyx.rates`: "Rates By Exchange Rate API"). Là phần `footer` ở đáy thẻ, có `url` (http/https) thì là link; thấp một dòng thì thành tooltip của widget.
- **Đường dẫn và mẫu:** `$` là cả phản hồi, `$.a.b[0]` hay `$.a.b.0` là một giá trị; `{key}` trong đường dẫn là tuỳ chọn (`"$.rates.{to}"`). Chữ có `{path}` được điền từ phản hồi (`glance`) hay từ từng mục (`collection`); tên không có ở đó thì lấy từ tuỳ chọn (`"1 {from} in {to}"`). Số được định dạng theo `host.locale`: số nguyên từ 100, hai chữ số thập phân từ 1, ba chữ số có nghĩa dưới 1. Chữ trong `glance` và `collection` (`label`, `sub`, `title`, …) có thể là `{ "en": …, "vi": … }`, chọn bằng `host.t` như nhãn trong `config`.
- **Host điền phần còn lại** (`Manifest::fill_data`, khi đọc thư mục và khi cài gói): `refresh` từ `source.every` (nhanh nhất 30 s); quyền `net` là host của `source.url`, hay `$config.<key>` khi URL bắt đầu bằng tuỳ chọn (plugin tự khai `net` thì giữ nguyên; mạng LAN vẫn cần `"net.lan": true`); `size` là `3x2 … 12x8` có list, hay `3x2 … 12x4` chỉ có glance, `adaptive`, mặc định 6×4 / 6×2. Rust kiểm tra khai báo (`check_data`): thiếu `source.url`, thiếu cả `glance` lẫn `collection`, `glance.value`, `collection.items` / `title`, `kind` lạ.
- **Trang:** khác với 13.5c ("host vẽ, không iframe"), widget khai báo vẫn chạy trong iframe như mọi plugin: `plugin://<id>/index.html` của nó là `sdk/data-widget.html` với khai báo chèn vào (`protocol.rs`; trang không tự đọc được `manifest.json` vì `connect-src 'none'`), vẽ bởi `sdk/data-widget.js` qua `host.fetch`. Vì vậy nó có sẵn mọi thứ của bước 1–11: lớp cỡ và `data-part` (`hero` + `collection` có `data-fit`), glance ở 1 dòng / mini và cho pill, cạnh nhau từ `half`, bộ nhớ đệm khởi động, trạng thái lỗi, Widget lab, quyền kiểm tra phía Rust. Từ đợt 5 của [widget-data.md](widget-data.md) (§12.5), `source` là nguồn của `host.widget`: khoá là URL và header đã điền (giá trị header được băm), host giữ phản hồi **thô** (1 ngày khi lỗi), phần chọn ra được tính khi vẽ; request mang secret thì mục cache là của riêng widget, và đổi secret thì tải lại ngay (`config.secrets`); `host.cache` "view" cũ nằm trong `obsolete` mà host tự thêm cho mọi widget khai báo. Người viết widget khai báo không phải đổi gì. Bỏ iframe để tiết kiệm bộ nhớ để sau, khi có ngân sách tài nguyên (13.6d).
- **Đã thử trên app:** Exchange rates trong Widget lab ở cả bảy dạng (số chính, đơn vị, danh sách tiền khác cắt theo chỗ, cạnh nhau ở 12×4), chế độ *Error* của lab ra lỗi ở mọi thẻ; một plugin người dùng chỉ có manifest (HN front page ở trên, cài vào thư mục plugin rồi gỡ): link, dòng phụ, cắt danh sách, glance lấy mục đầu.
- **Chưa làm:** biểu đồ (`series`), phản hồi không phải JSON (CSV, XML), POST. Ngưỡng cảnh báo (`glance.alert`) có từ bước 13 (13.21).

### 13.21 Bước 13 đã làm

- **`host.setPresence("alert" | "normal", { level, reason })`** (SDK, `supports("presence")`): `level` là `"warn"` hay `"error"` (mặc định), `reason` là tooltip của thẻ. SDK chỉ gửi khi trạng thái đổi, nên plugin gọi mỗi lần refresh là được. `"quiet"` chưa có (vẫn để sau, 13.10).
- **Thẻ** (`src/main.js` `setPresence`, `src/actions.css`): `data-alert="warn|error"`, viền và một vòng trong màu của mức, cộng một vòng ngoài mờ dần 1,6 s khi cảnh báo bắt đầu (tắt với `prefers-reduced-motion`). Lỗi của widget vẫn ưu tiên làm tooltip. Trang widget tải lại thì cảnh báo xoá, plugin tự đặt lại ở lần refresh đầu. Widget lab vẽ cảnh báo y như dashboard.
- **Pill nhấp nháy một lần** khi cảnh báo bắt đầu hay nặng lên (warn → error), không phải mỗi lần refresh: shell gọi `pill_alert` (Rust, `bridge.rs`), `LabelHost::alert` tìm các pill đang hiện widget đó (`label.pills`), `overlay::flash` tô nền pill một phần ba về màu của mức và viền đúng màu đó trong 0,9 s rồi vẽ lại bình thường (timer của cửa sổ overlay). Thanh tiến độ trong pill giữ màu. Tray chưa nhấp nháy.
- **Widget dùng:** Monitor (một đích sập: `error` kèm tên; chậm: `warn`), Claude usage và ChatGPT usage (từ 80 %: `warn`, từ 95 %: `error`, cùng ngưỡng với màu pill), và widget khai báo qua **`glance.alert`**: một quy tắc hay danh sách `{ "above": n, "below": n, "level": "warn" | "error", "reason": "USD at {rates.VND}" }`, quy tắc đầu tiên khớp thắng; số chính đổi màu theo mức và glance (pill) mang `level`.
- **Đã thử trên app:** `setPresence` qua iframe của Claude usage (error) và ChatGPT usage (warn): viền thẻ, tooltip, và pill Claude đỏ lên rồi về thường (chụp màn hình trong và sau 0,9 s); refresh thật của widget đưa thẻ về `normal`. Một widget khai báo có `glance.alert` (USD > 25 000 → `warn`) trong Widget lab: viền vàng và số vàng ở cả năm dạng.
- **Chưa làm:** chấm trên tab của trang có widget đang cảnh báo (widget ở trang không hiển thị không chạy, 13.6a; từ đợt 6 của [widget-data.md](widget-data.md), widget có route nhãn vẫn chạy trong khung headless và cảnh báo của nó làm pill nháy), tray nhấp nháy, Stack tự nhảy tới widget đang cảnh báo (bước 14).

### 13.22 Bước 14 đã làm

- **Trong `glyx.yml`:** widget có thêm khoá `stack: <tên>`. Các widget **liền nhau trong danh sách widget của trang** (trước lưới tự do: trong một cột) cùng tên dùng chung một chỗ, chỗ của widget đầu, và thay phiên hiện ở đó. Không có kiểu "widget chứa widget": mỗi widget vẫn là một mục trong cột như cũ, giữ `id`, cấu hình, bí mật, pill của nó; Edit layout không đổi (kéo một widget ra khỏi nhóm là nó thành thẻ riêng, vì không còn liền nhau). Khác với bản đề xuất ở 13.10 nhưng nhỏ hơn hẳn: Rust chỉ thêm `WidgetCfg.stack` và đưa nó vào layout.
- **Trên dashboard** (`src/main.js`: `renderPage`, `relayout`, `showStack`): nhóm từ hai widget trở lên chiếm một ô, cao bằng thẻ cao nhất trong nhóm (để thẻ nào hiện lên cũng không bị cắt), rộng theo thẻ đầu. Mọi thẻ đặt chồng vào cùng ô lưới; thẻ không hiện bị ẩn (`visibility: hidden`, `inert`) nhưng **vẫn chạy**, để nó còn báo được cảnh báo. Vì vậy stack tiết kiệm chỗ, không tiết kiệm bộ nhớ (khác với ý "chỉ tải iframe thẻ đang hiện" ở 13.10).
- **Chuyển thẻ:** một chấm cho mỗi thẻ ngay sau tiêu đề (bấm để chuyển), lăn chuột trên thanh tiêu đề hay trên trang của widget (SDK báo `wheel` cho host khi `context.stacked`, trừ khi dưới con trỏ có phần cuộn được hoặc đang ở panel), mỗi lần lăn một thẻ (400 ms). Thẻ đang hiện được nhớ theo cửa sổ (`localStorage`, mất cũng không sao).
- **Cảnh báo:** thẻ bắt đầu cảnh báo hay nặng lên (13.21) tự hiện lên; chấm của thẻ đang cảnh báo mang màu của mức, nên thấy được cả khi thẻ đó không hiện.
- **Settings:** ngăn cài đặt widget có hàng *Stack*: *Own place* / *With the one above* (chỉ khi có widget phía trên và widget rộng một cột). Bật: widget này và widget trên cùng nhận tên stack của widget trên, hay `id` của nó. Tắt: bỏ tên của widget này, và của widget kề bên nếu nó bị bỏ lại một mình với tên đó. Khi lưu gặp xung đột, các thay đổi chạm widget khác không được chuyển chỗ tự động (`retarget`).
- **Đã thử trên app:** xếp ChatGPT usage vào stack với Claude usage qua ngăn cài đặt: một ô, hai chấm, cột dưới dồn lên; bấm chấm, lăn chuột trong trang của widget (sự kiện `wheel` trong iframe), và `setPresence("alert")` trên thẻ đang ẩn: thẻ đó hiện lên, chấm vàng. Tắt stack qua ngăn cài đặt: `glyx.yml` trở lại đúng từng byte như trước.
- **Chưa làm:** tự chuyển theo giờ (để sau, chỉ có ích ở chế độ ghim desktop), tải iframe chỉ cho thẻ đang hiện. Edit layout và kéo thả vào stack: 13.23.

### 13.23 Stack trong Edit layout, và soát lại màn hình Edit layout

**Stack** (`src/layout-edit.js`):
- Một stack là **một thẻ**: tiêu đề *Stack · n*, thân liệt kê từng widget, cao bằng widget cao nhất và rộng theo widget đầu, như trên dashboard. Kéo thẻ là chuyển cả nhóm; kéo cạnh dưới đặt `rows` cho mọi widget trong nhóm; kéo cạnh phải đặt độ rộng cho cả nhóm (`sameWidth`). × hỏi rồi xoá cả nhóm.
- **Vào stack:** thả một thẻ (hay một stack) lên **giữa** một thẻ khác một cột: thẻ đích sáng viền và hiện *Stack here*; cả hai nhận tên stack của thẻ đích (hay `id` của nó), widget được thả đứng sau. Thả ở mép trên / dưới / hai bên vẫn là chuyển chỗ như trước.
- **Ra khỏi stack:** kéo một dòng trong danh sách ra chỗ khác (hay lên thẻ khác để vào stack đó), hoặc ↥ để nó có chỗ riêng ngay dưới. Stack còn một widget thì thành thẻ thường; lúc lưu, tên stack không ai bên cạnh dùng chung bị bỏ.
- Mọi chỗ thả và Alt+mũi tên đếm theo **thẻ** (`cardsOf`, `insertCard`), nên không có thao tác nào chèn một widget vào giữa một stack và vô tình tách nó.
- **Đã thử trên app:** kéo ChatGPT usage lên Claude usage (*Stack here* trong lúc kéo, rồi một thẻ *Stack · 2*); ↥ rồi Undo; kéo một dòng ra dưới Markets; Done (dashboard có stack, `glyx.yml` có `stack:` ở hai widget), rồi trả `glyx.yml` về như trước; Cancel không ghi gì.

**Soát lại màn hình** và đã sửa:
- *Even bottoms* xuống hai dòng và bị cắt; khi bật thì tô đặc như *Done*. Giờ một dòng, là nút bật/tắt có ✓ và màu nhạt.
- Dòng hướng dẫn chiếm hai dòng của thanh công cụ. Giờ một dòng ngắn (đủ câu trong tooltip), có thêm "onto a card to stack".
- Khung cột nét đứt nằm dưới thẻ: viền bị thẻ che, có chỗ thẻ lấn ra ngoài khung. Giờ cột là một dải nền rộng hơn thẻ 5 px mỗi bên, viền chỉ hiện khi đang kéo vào cột.
- Số ô của cột chỉ hiện với cột cỡ tự đặt, và là số đã ghi (13/24) chứ không phải số cột thật sự được nhận (12/24 khi các cột cộng lại quá 24). Giờ mọi cột hiện số ô thật.
- Nút thêm cột là một ô nét đứt ngắn chỉ có dấu +. Giờ cao bằng các cột, có chữ *Add column*.
- Dấu × của mọi tab trang luôn hiện (một trang trống bị xoá không hỏi). Giờ chỉ hiện khi trỏ chuột hay focus vào tab.
- Thêm: **đường hết màn hình** mỗi 16 hàng (nét đứt, nhãn *16 rows* ở làn của *Add column*), chính là vạch mà bộ cỡ được thiết kế để khớp; nhìn là thấy thẻ nào cắt ngang mép màn hình.
- Thân thẻ: cỡ và bậc (`6×4 small`) in đậm, rồi *fits content* / *fixed at n rows* và giới hạn; tên plugin chỉ hiện khi khác tiêu đề, thay vì lặp lại tiêu đề.

**Sau đó, thêm hai việc:**
- **Thả là khớp màn hình** (`fitScreen`): thẻ vừa thả (chuyển chỗ trong trang, không phải lên tab hay vào stack) mà lấn qua vạch hết màn hình một chút thì lấy cỡ nhỏ hơn kế tiếp mà nó có bố cục (mọi widget trong stack đều phải có), sao cho kết thúc đúng vạch hoặc cách vạch tối đa 2 hàng. Plugin không tự co được thì không xuống dưới chiều cao nội dung. Cùng một bước với việc chuyển, nên Undo trả cả chiều cao. Thẻ hiện *Fits the screen: 8 → 4 rows* trong 3 giây. Kéo cạnh dưới bằng tay thì không bị đổi. Đã thử: Lịch âm (6×8, bắt đầu ở hàng 12) thả cuối cột trái thành 6×4, cột kết thúc ở hàng 16.
- **Lỗi không kéo được thẻ lên chỗ trống:** thẻ được xếp theo hàng, trong hàng từ trái sang phải; một thẻ rộng nhiều cột (System, ở thẻ thứ ba của cột giữa, phủ cả cột phải) được xếp trước thẻ thứ ba của cột phải (Markets), nên Markets luôn nằm dưới System và chỗ trống cạnh Weather không bao giờ được lấp. Giờ trong mỗi hàng, thẻ một cột xếp trước thẻ nhiều cột (`masonry.js` `byRow` lúc đó, dùng chung cho dashboard và Edit layout; `masonry.js` đã bỏ khi trang thành lưới 24 ô tự do, nay là `src/grid.js`). Thử bằng chính `pack` với bố cục Home: Markets từ hàng 28 lên hàng 8 (dưới ChatGPT, cạnh Weather), System giữ chỗ cũ.
- **Xem trước khi kéo** (`previewFit`): mỗi lần chỗ thả đổi, trang được xếp thử trên một bản sao (`arrange`, phần tính bố cục tách khỏi `place()`, dùng chung cho cả hai, kể cả *Even bottoms*), rồi hỏi cùng một hàm quyết định với lúc thả (`fitRows`). Nếu thả ở đó thẻ sẽ co, vạch đánh dấu chỗ thả có nhãn *Fits the screen: 8 → 4 rows*; không thì vạch trơn như cũ. Sang cột có độ rộng khác (thẻ có thể đổi số ô) thì không hiện gì thay vì đoán. Kéo một widget ra khỏi stack cũng được xem trước.
- **Giới hạn của việc co** (thêm sau khi thử): ít nhất 4 hàng và không dưới một nửa chiều cao. Thử trên app, Calendar 6×8 thả cuối cột định co thành 6×2 (chỉ còn glance), trái với quy tắc tự khớp không bao giờ chọn cỡ một dòng; giờ nó giữ nguyên.
- **Đã thử trên app** (kéo rồi Esc, không thả, không đổi gì): Tech news *12 → 8 rows*, Weather *8 → 4 rows*, Clock, Timer, Lịch âm, Claude usage, stack, System không có nhãn, Calendar không còn bị co.

### 13.24 Các widget dựng sẵn dùng đủ SDK

Đợt soát lại 16 widget dựng sẵn so với SDK v2 (danh sách thiếu sót được kiểm chứng lại trước khi sửa; những chỗ người kiểm chứng bác bỏ thì giữ nguyên, có ghi lý do trong code).

- **`apiVersion: 2`** ở mọi manifest. Chỉ là siêu dữ liệu: host phục vụ cùng một SDK cho 1 và 2.
- **Ngôn ngữ:** mỗi trang có bảng `STR` `{ en, vi }` và `const T = host.strings(STR)`: `T(key, vars)` chọn chữ bằng `host.t` rồi thay `{name}` bằng `vars.name`, như Vocabulary. Phần tử dựng bằng `const el = host.el` (`el(tag, className, ...children)`), không dùng `innerHTML` cho dữ liệu. Hai dòng `const` này đặt ngay sau `STR`, trước mọi code chạy lúc nạp trang (khác `function`, `const` không được hoist). Ngày, giờ, số dùng `Intl` với `host.locale`, giờ theo `host.timeZone`. Chữ trong CSS `content` chuyển vào trang. Nhãn, mô tả, nhãn giá trị của `config` là `{ en, vi }` (form Settings dịch). Nhãn variant, tên preset, nhãn action (và tên lựa chọn), itemAction (và câu hỏi `confirm`), tên kênh `labels` và `group` của config cũng là `{ en, vi }` (13.25). Widget khai báo: chữ trong `glance` / `collection` có thể là `{ en, vi }` (13.20).
- **`host.glance`** thay `host.label.set/clear`, cùng kênh, trừ Claude / ChatGPT usage: pill nhiều hàng với icon SVG riêng, và `label.set` nuôi cùng trạng thái glance nên đổi cũng không khác gì. SDK nay nhận kênh ở tham số thứ hai (`glance(g, channel)`), trước đó nó bị bỏ qua khi đặt. Clock, RSS, Bookmarks có glance mới: tên thẻ cho trình đọc màn hình; Calendar, Monitor, Releases thêm quyền `label` để vào tray / pill.
- **`host.onTick`** cho "5 phút trước", đếm ngược, sang ngày: Clock, Calendar, To-do, Releases, Hacker News, RSS, Weather (Claude / ChatGPT usage refresh mỗi phút nên không cần). Giữ timer riêng: vòng đếm của Timer (13.11), nhịp chuyển slide và ticker của RSS (8 s, `onTick` chỉ có giây / phút). (Đợt 6 của [widget-data.md](widget-data.md): Clock, Calendar, Timer và Claude / ChatGPT usage dùng `tick` của `host.widget`; đếm ngược của AI usage chạy theo phút.)
- **`host.cache`** ở mọi widget lấy dữ liệu: Markets, Hacker News, Releases, RSS, Claude / ChatGPT usage (thêm vào Weather và widget khai báo đã có). Bản cũ vẽ trước lần lấy đầu, không bao giờ đè lên bản mới; dữ liệu quá cũ thì nói từ lúc nào (lỗi của widget khai báo: *… Showing the data of 14:05*). (Sau này thay bằng nguồn của `host.widget`, câu "Showing the data of" do host viết: RSS, Releases ở đợt 3, Markets, Hacker News, Weather, widget khai báo, Monitor ở đợt 5, System, Claude / ChatGPT usage ở đợt 6 của [widget-data.md](widget-data.md).)
- **Thuộc tính cỡ thay CSS ẩn hàng loạt** (`body>:not(.gl){display:none}`): các phần khác mang `data-min-w="narrow"` / `data-min-h="short"`, chỉ ở chỗ kết quả y như cũ. `shows()` là một hình chữ nhật trong lưới rộng × cao, nên điều kiện HOẶC (glance hiện ở một dòng HOẶC mini), ngưỡng px trong cùng một lớp, và luật theo `data-variant` vẫn ở CSS. Notice, danh sách, footer có `data-part` của chúng.
- **Action và menu mục thay nút trong thân:** Calendar (pager theo variant + *Today*, ẩn khi đang ở hôm nay), Releases (*Mark all as seen*, chỉ khi có bản mới), To-do (*Clear finished*), Claude usage (*Remove status line*). Menu chuột phải (`data-item`, `data-url`, `data-copy`) cho mã ở Markets, bài ở Hacker News, bản phát hành ở Releases, slide ở RSS.
- **Lỗi dữ liệu được sửa:** Timer lưu trạng thái theo widget (`storage.widget`), không còn hai widget cùng kiểu ghi đè nhau; khoá chung cũ chỉ được đọc trong 60 s đầu sau khi chuyển, để các widget có sẵn giữ được giờ đang chạy, còn widget thêm sau bắt đầu mới. Releases và RSS ghi *seen* bằng đọc–sửa–ghi nối tiếp, không đè dấu của widget khác.
- **Đã thử:** Widget lab (`src/lab.js` với host giả) ở mọi dạng của mọi variant, en-US tối so với ảnh trước khi sửa, vi-VN tối, vi-VN sáng, vi-VN chữ lớn; `cargo test`. Chưa thử trên app thật: action ở thanh tiêu đề (lab không vẽ), menu chuột phải, bộ nhớ đệm khi khởi động lại, đồng bộ giữa hai widget.
- **Chưa làm:** các panel mới (Weather đổi thành phố, ghi chú phát hành, Hacker News tất cả / chi tiết); gộp variant của Weather; lựa chọn °C/°F trong ⋯ (shell chưa có action chỉ nằm trong menu).

### 13.25 Chữ của manifest theo ngôn ngữ

- **Trường nào:** ngoài nhãn của `config` (đã có), shell giờ dịch `variants.*.label` / `description`, `actions.*.label` và tên trong `options`, `itemActions.*.label` / `confirm`, `presets[].name` / `description` / `title`, tên kênh trong `labels`, và `group` của config. Mỗi trường là chuỗi hoặc `{ "en": …, "vi": … }`, chọn bằng `text()` của `src/form.js` (ngôn ngữ đúng, ngôn ngữ gốc, tiếng Anh, rồi cái đầu tiên), cùng ngôn ngữ hệ thống mà widget nhận qua `host.locale`. Từ 2026-12-15 `name` và `description` của plugin cũng vậy: Rust đọc chúng thành `Text` (`plugins.rs`; sai dạng thì manifest bị từ chối, `name: must be text, or { "en": … }`) và đưa ra một chuỗi theo ngôn ngữ của Windows (`lang.rs`), nên mọi tiêu đề và lời host tự làm từ tên (thẻ, hộp thoại, bảng Permissions) chỉ có một ngôn ngữ; shell nhận thêm `texts: { name, description }` đủ mọi ngôn ngữ để tìm (`Manifest::for_shell`). Catalog của Gallery cũng được phép ghi tên như vậy (`gallery.js` `localize`). `summary` (một câu ngắn, tối đa 90 ký tự mỗi ngôn ngữ, `SUMMARY_MAX`) cũng là `Text`: thẻ ở Add widget, Gallery, Mini apps và Services & commands hiện nó, `description` đầy đủ nằm ở mục Giới thiệu và tooltip của thẻ.
- **Ở đâu:** tooltip và menu ⋯ của action, tên tab / phân đoạn (`src/actions.js`); menu chuột phải và câu hỏi xác nhận (`src/item-menu.js`); *Add widget*, mẫu dựng sẵn, *Display*, tray / pill trong Settings (`src/settings.js`); Widget lab (`src/lab.js`). Tìm kiếm trong *Add widget* khớp mọi ngôn ngữ của preset (`allText`), nên "Key count" vẫn ra khi đang dùng tiếng Việt.
- **`title` của preset** được lưu vào `glyx.yml` bằng ngôn ngữ lúc thêm: `WidgetCfg.title` là chuỗi, và người dùng sửa được tiêu đề như mọi widget.
- **`group`** gom theo chữ tiếng Anh (`text(group, "en")`), vì mỗi field mang một object riêng.
- **Rust** (`check_extras`, `is_text`): những trường trên nhận chuỗi khác rỗng hoặc object một chữ mỗi ngôn ngữ; sai thì cảnh báo cho tác giả plugin như trước. Test `translated_text`.
- **Chữ của chính shell** (*Refresh*, *Widget settings*, *‹ Previous* / *Next ›* của pager, *Open*, *Copy link*) vẫn là tiếng Anh như phần còn lại của app: shell chưa có bản dịch riêng.

### 13.26 Phản hồi khi làm mới

- **Nút ↻ của thẻ** (`manualRefresh`, `src/main.js`): quay trong lúc làm mới, ít nhất 600 ms, có `aria-busy`; bấm thêm khi đang quay thì không làm gì. Xong thì nút đổi thành dấu kết quả trong 1,5 s, màu nhạt như icon khác, không phải toast: ✓ (`--ok`, *Updated*) khi có dữ liệu mới, dấu "=" (`--dim`, *Up to date*) khi dữ liệu không đổi, ⚠ (`--warn`) với lý do làm tooltip khi lỗi (hết hạn đăng nhập, mất mạng…). Kết quả được đọc cho trình đọc màn hình qua vùng `aria-live` (`#live`). Mục *Refresh* trong ⋯ đi cùng đường. Trang không bao giờ trả lời (SDK cũ, trang chết): sau 20 s thì thôi quay, không có dấu.
- **Tin `refreshed`** (trang → shell): `{ type: "refreshed", result: "new" | "same" | "error", message? }`, SDK gửi sau một lần làm mới `"manual"` do shell gửi tới (không phải nhịp của host, không phải `host.refresh()` của plugin). Trang `host.widget`: khi mọi phần của lần claim đó đã xong (put, fail, skip, hoặc dữ liệu chờ đã tới), "error" nếu trạng thái thẻ có lỗi (trừ `PARTIAL`, kể cả `fault`), "new" nếu dữ liệu một phần khác trước, không thì "same"; `generatedAt` của một snapshot không tính là thay đổi. Bấm trước cổng (§4.6): báo sau lần claim ở cổng. Trang `onRefresh` cũ: "new" khi các handler xong, "error" khi một cái ném lỗi (nó không biết dữ liệu có đổi không). Shell bỏ qua tin này khi không chờ.
- **Nút ↻ trên thanh tiêu đề và F5** (`refreshAllNow`): quay đến khi mọi thẻ đã trả lời hoặc hết 20 s; thẻ không quay, không có dấu riêng; xong thì chữ *Updated just now* sáng lên một lúc.
- **Claude / ChatGPT usage:** dòng nguồn ghi "exact · checking…" trong lúc làm mới (bắt bằng `host.onRefresh("manual")`), rồi "exact · just now" trong 10 s, hoặc "exact · checked 8 s ago" với tooltip "số liệu được lấy tối đa 15 giây một lần" khi host dùng lại số của lần gọi API trước (`FRESH_API_INTERVAL`). Snapshot của `aiUsage` có thêm `claudeCheckedAt` / `codexCheckedAt` (`svc/ai_usage/mod.rs`): lúc gọi API lần cuối, khác `asOf` (lúc số liệu được viết, có thể từ status line hay log).
- **Số và thanh chuyển động khi đổi:** `host.animateChanges(root?)` (SDK, `glyx-sdk.css`): sau render dựng lại phần tử, phần tử có `data-anim="<key>"` mà giá trị khác lần trước thì thanh (`style.width`) và vòng (`stroke-dasharray`) chạy tới giá trị mới 300 ms ease-out, số (chữ) nháy màu accent 800 ms. Không bao giờ ở lần vẽ đầu; tắt với `prefers-reduced-motion`. Claude / ChatGPT usage dùng nó cho số, thanh, vòng và token hôm nay.
- **Test:** `test/sdk/widget.test.mjs` (*refreshed: …*): new / error / offline, same (skip, và `aiUsage` chỉ khác `generatedAt`), widget không có nguồn, bấm trước cổng, trang `onRefresh`.

### 13.27 Player video của host (`host.video`) và Retro TV

- **Vì sao player là của host:** trang plugin chạy trong iframe `sandbox="allow-scripts"` (origin mờ, không storage), CSP `frame-src 'none'`, và mở với `referrerpolicy="no-referrer"`. Player YouTube cần storage và một referrer (thiếu thì báo lỗi 153), nên không chạy được lồng trong trang plugin, và nới sandbox (`allow-same-origin`) thì phá cách ly giữa các plugin. Vì vậy shell vẽ một iframe `youtube-nocookie.com` của chính nó đè lên thẻ, đúng chỗ trang báo là màn hình (`src/video.js`). Trang không bao giờ chạm tới YouTube.
- **Quyền:** `permissions.video: ["youtube"]` (Rust kiểm tra tên nhà cung cấp khi tìm plugin; hộp thoại cài đặt ghi "Play YouTube videos you choose"). `video.load` qua Rust (`perm::check_video`): đúng nhà cung cấp, id đúng dạng (video 11 ký tự, playlist 12–64 ký tự `[A-Za-z0-9_-]`), nên địa chỉ player không mang gì khác. CSP của shell thêm `frame-src https://www.youtube-nocookie.com`. WebView2 chạy với luật autoplay mặc định: iframe player có `allow="autoplay"` và cửa sổ của shell đã có user activation từ lúc mở (đo trên WebView2 156, profile trống), nên player tự phát có tiếng; nếu không được, player bắt đầu tắt tiếng (`autoMuted`) và Unmute từ trang bật lại. Trang plugin nhận `Permissions-Policy: autoplay=()`: âm thanh của nó (Web Audio, `<audio>`) chỉ bắt đầu từ một cú bấm trong chính trang đó.
- **SDK:** `host.video.load({ id, kind, volume, muted })`, `screen(el, { look: "crt", mono, radius, pauseHidden })` (vị trí gửi theo tỉ lệ của trang, nên chữ to / nhỏ hay thẻ đổi cỡ vẫn khớp; gửi lại khi `el` đổi cỡ; `pauseHidden`, mặc định `true`: thẻ nằm sau một thẻ khác trong stack thì player tạm dừng và phát tiếp khi hiện lại, `false` thì vẫn phát trong nền), `play`, `pause`, `mute`, `unmute`, `volume(0–100)`, `seek`, `next`, `previous`, `osd(text)`, `hide`, `onState(cb)`. Chỉ ở thẻ (`UNSUPPORTED` trong panel và headless).
- **Hành vi:** player không nhận chuột (`pointer-events: none`): bấm và lăn chuột rơi xuống trang, điều khiển của trang lái player. Hình chỉ hiện khi đang phát hay đứng dừng, nên lúc dò kênh, lỗi hay tắt, cái trang vẽ (nhiễu, test card) lộ ra. Không phát được có tiếng sau 2,5 giây thì tắt tiếng rồi phát. Trang tải lại thì player bị bỏ; thẻ bị che (thẻ khác của stack ở trên) thì dừng. `look: "crt"`: scanline, viền tối, vệt sáng; `mono`: hình xám. `osd`: một dòng chữ xanh kiểu VCR ở góc màn hình, do host vẽ vì trang không vẽ được lên trên player.
- **Plugin `glyx.tv`:** kênh là danh sách link YouTube (video, live, shorts, playlist) trong `channels` (`"quick": true`: thả một link YouTube lên TV là thêm kênh). Núm CH / VOL (bấm, lăn chuột, phím mũi tên), ◀ ▶, nút nguồn, bấm màn hình để dừng / phát, lăn chuột trên màn hình để đổi kênh. Kênh, âm lượng, nguồn nằm trong state `tv` của widget. Nhiễu vẽ bằng canvas, tiếng nhiễu bằng WebAudio (không tải file). Ba variant: Wood, Space age, Monochrome. Cỡ 6×4 (chỉ màn hình và dải nút), 6×8 và 12×16 (bảng điều khiển dưới màn hình), 12×8 (bảng bên phải).
- **Đã thử:** trong trình duyệt với một trang giả shell (không sandbox, vì trình duyệt thử chặn iframe có `sandbox`): ba cỡ, ba variant, đổi kênh (nhiễu → hình), nguồn, OSD. **Chưa thử trên app** (WebView2 thật): referrer `http://tauri.localhost` có được YouTube nhận không, cờ autoplay, và `--disable-gpu` có làm video giật không.

#### 13.27.1 Retro TV: kiểu, tìm video, video mới, thêm bằng link

- **Đổi kiểu:** action `style` (choice, `variant: true`, trong menu ⋯) đổi giữa Wood, Space age, Silver (mới, nhựa bạc thập niên 80) và Black and white; toggle `scanlines` (gắn option `scanlines`) bật / tắt vạch quét và kính cong trên hình (`look: "plain"` cho player của host).
- **Panel** (`panel.js`, bốn route có tab): *Search* tìm video, kênh, playlist; *New videos* là video mới của các kênh YouTube trên TV (hay của một kênh, `params.id`); *Add link* dán link, xem trước tên (oEmbed) rồi *Add to the set* hay *Play now*; *Channels* là danh sách kênh, phát hay gỡ (`$removeAt` + `$expect`). Panel không có player: *Play* đóng panel, thẻ phát video đó ngoài danh sách kênh (LCD hiện ▶, ◀ ▶ trở lại kênh cũ).
- **Kênh YouTube làm kênh TV:** link `/@handle`, `/channel/UC…`, `/c/…`, `/user/…` phát playlist uploads của kênh (`UU` + phần còn lại của id), mới nhất trước. Handle đổi ra id bằng trang kênh (cache 30 ngày).
- **Video mới:** RSS của kênh (`/feeds/videos.xml`, 15 video), không cần khoá. Thẻ đếm video mới hơn mốc `seen` trong state `tv` và hiện số trên nút ★ (`actions.update("latest", { badge })`), làm mới mỗi 30 phút; mở *New videos* thì mốc tiến lên và badge mất. Lần đầu, video đang có tính là đã xem.
- **Tìm kiếm:** không có khoá thì đọc `ytInitialData` của trang kết quả youtube.com (`videoRenderer`, `channelRenderer`, `lockupViewModel` playlist); có khoá YouTube Data API (option `apiKey`, kiểu secret) thì hỏi API. Đọc trang có thể hỏng khi YouTube đổi trang, hay gặp trang đồng ý cookie ở châu Âu: panel báo và gợi ý thêm khoá.
- **Quyền thêm:** `net: www.youtube.com, www.googleapis.com`, `images: *.ytimg.com, yt3.ggpht.com, yt3.googleusercontent.com` (ảnh thu nhỏ).
- **Đã thử trong lab trình duyệt:** tìm "vaporwave 80s" (video, playlist), Play từ kết quả, Add link một kênh `@LofiGirl` (lưu bằng `config.patch`), New videos của kênh đó, Play một video mới, phát kênh 06 (playlist `UUSJ4…`), variant Silver. Chưa thử: badge ★ thật (lab không có state), menu ⋯ của host với `style` / `scanlines`, và tất cả trên app.
- **Kiểu TV có xem trước:** nút ◐ mở tab *TV style* của panel: bốn TV nhỏ (bản sao của TV trên thẻ, các kiểu viết trên `.tv[data-look]` thay vì `html[data-variant]`, nên đứng cạnh nhau được) với hình video đang phát trên màn hình, và ô bật / tắt vạch quét (`scanlines` giờ là `"quick": true`). Chọn một kiểu thì panel đóng, thẻ gọi `host.actions.choose("style", look)`: API mới của SDK, shell (`actions.js choose`) chỉ nhận một option manifest khai báo và lưu như khi người dùng chọn trên thanh tiêu đề.
- **Âm lượng:** núm VOL kéo lên / sang phải là to hơn (lăn chuột và phím mũi tên vẫn được), bấm không kéo là tắt tiếng; mười đèn dưới núm chỉ mức, nhãn đổi thành MUTE đỏ khi tắt tiếng. Lúc kéo, player và TV theo ngay, state ghi khi thả. Đã đo trong lab: player YouTube báo âm lượng 60 → 26 sau một lần kéo.
- **Kiểu Hiện đại và nút kênh:** variant `modern`: màn 16:9 (`--ar`), viền mỏng vẽ quanh màn hình, không tủ, không vạch quét (`look: "plain"`, không tiếng nhiễu), thanh điều khiển mỏng dưới màn hình bằng màu của theme. Bỏ núm CH: kênh đổi bằng cặp nút CH ▼ ▲ có dáng theo từng kiểu (ngà kiểu bakelite cho Wood, tròn cam cho Space age, cao su đen mũi tên đỏ cho Silver, xám cho Black and white, mũi tên trơn cho Modern); lăn chuột trên nút hay trên màn hình vẫn đổi kênh. Âm lượng chỉnh theo thời của từng kiểu (`.vol-ctl`, CSS chọn một): núm xoay (Wood), bánh xe lăn dọc (Space age), nút VOL − + giữ để chỉnh liên tục (Silver), cần gạt nắp kim loại (Black and white), thanh trượt mảnh (Modern); lăn chuột trên cụm nào cũng đổi âm lượng, chữ VOL là nút tắt tiếng (đổi thành MUTE đỏ). Đèn mức hiện cạnh núm, bánh xe và nút; cần gạt và thanh trượt tự tô phần đã chỉnh. Đã đo trong lab: nút + của Silver 60 → 65, bánh xe của Space age lên 83. Ô xem trước trong *TV style* cao hơn (6:5) nên thấy cả cụm điều khiển.
- **Không lộ giao diện của YouTube** (`video.js`, `shell.css`): iframe cao hơn màn hình một đoạn `--crop` (56–96 px) ở hai đầu, nên thanh tiêu đề (trên) và logo (dưới) của YouTube nằm ngoài khung; video vừa chiều ngang nên không mất hình. YouTube hiện cụm nút ⏮ ❚❚ khoảng 4 giây đầu khi phát (đo trong lab): trong lúc đó host "ấm máy", hiện ảnh thu nhỏ của video (`i.ytimg.com`, thêm vào `img-src` của CSP shell) sáng dần như bóng hình đời cũ, rồi mới hiện hình thật (`WARM_MS` 4,2 s). Tạm dừng: lớp phủ là ảnh đó tối đi với "❚❚ PAUSE" kiểu đầu băng, che màn tạm dừng của YouTube. Trang biết hình đã lên qua `shown` trong `onState`.
- **Đổi tên và kiểu (0.3.0):** widget tên là **TV** (không phải "Retro TV"): retro chỉ là vài kiểu. Kiểu mặc định là Modern. *Space age* thành **Starship** (khoá variant vẫn `space`): màn hình trên tàu vũ trụ viễn tưởng, vỏ tối có lưới, khung HUD phát sáng ở bốn góc, hình 16:9 với `look: "holo"` (vạch xanh, tia quét chạy dọc, OSD xanh; mới trong `host.video.screen`), nhiễu màu xanh lúc dò kênh, tiếng "bíp" thay tiếng nhiễu, thanh âm lượng neon núm hình thoi. Bấm vào màn hình không còn tạm dừng (chỉ bật TV đang tắt), nên màn tạm dừng của YouTube không bao giờ hiện. Tên video chỉ hiện ở Modern và Starship; các TV cổ chỉ hiện số kênh, video chọn từ panel hiện "AV". Nút kênh theo kiểu: phím đàn ngà 1–8 (Wood, phím kênh đang xem lún; ▼ ▲ chỉ khi hơn 8 kênh), dải cảm ứng phẳng (Silver), công tắc bập bênh crôm (Black and white), nút chạm viền sáng (Starship), mũi tên trơn (Modern). Âm lượng: núm (Wood), nút − + (Silver), bánh xe lăn (Black and white), thanh trượt mảnh (Modern), thanh neon (Starship).
- **Starship làm lại theo bố cục buồng lái** (không theo khuôn màn hình + hộp điều khiển của các kiểu khác): dòng HUD trên cùng (`VIEWSCREEN ▸ CH 04`, tên, vạch tín hiệu nhấp nháy); màn hình trong khung vát góc viền xanh–hồng, trên một thước đo chạy ngang thân tàu; bàn điều khiển hình thang dưới màn hình với vòng năng lượng cho âm lượng (cung sáng theo mức, số ở giữa, kéo như núm, "M" khi tắt tiếng), ô lục giác cho từng kênh (ô đang xem sáng), cột phổ âm nhảy khi đang phát; dòng telemetry chạy chữ ở đáy (liên lạc, sector, tên, stardate, âm lượng, số kênh). Thẻ hẹp bỏ cột phổ, thẻ thấp chỉ còn màn hình và nút kênh. Lớp `holo` của host nhẹ hơn (không còn ám xanh hình).
- **Starship gọn hơn:** ở thẻ rộng (tỉ lệ ≥ 5:4, cao hơn 200 px) trang là một lưới, bàn điều khiển tách thành hai cánh hai bên màn hình trên thước đo (trái: vòng âm lượng, cột phổ; phải: ô kênh, nút nguồn), chiều cao dành cho màn hình (12×8 trong lab: màn hình 414×233 thay vì khoảng 300×175). Khung mỏng hơn (viền 8 px, góc vát 14 px), lề nhỏ hơn. **Che khi tải dở:** khi player đang phát mà phải chờ dữ liệu (`buffering`), YouTube lại hiện nút của nó; host che bằng khung hình "ấm máy" như lúc bắt đầu, đến khi phát lại 4,2 s (đo trong lab: chỉ che một lần lúc đầu, không lặp).
- **Nút tạm dừng và tên video (0.3.1):** nút ❚❚ / ▶ cạnh nút nguồn ở mọi kiểu (dáng nút kênh của kiểu đó; ở Starship nằm trong cánh phải); tạm dừng thì host phủ ảnh video với "❚❚ PAUSE", không bao giờ là màn tạm dừng của YouTube; TV tắt thì nút này mờ đi. Nút nguồn khi tắt vẫn thấy rõ (Modern: vòng đỏ thay vì chấm mờ). Tên video ẩn mặc định ở mọi kiểu (LCD, HUD, dòng telemetry, OSD khi phát video chọn từ panel); option `showName` ("Show the video's name on the set", `quick`, toggle *Video names* trong menu ⋯) bật lên. Thẻ hẹp 6×8 bỏ dải đèn âm lượng để phím kênh nằm một hàng; thẻ 6×4 thu nhỏ các nút.
- **Starship viền mảnh:** bỏ tấm khung vát góc dày; màn hình là tấm kính với một đường sáng 1 px quanh nó (xanh sang hồng) và quầng sáng mờ, bo 5 px; lề quanh màn hình 3 px, lề ngoài 4–6 px. Trong lab: 12×8 màn hình 436×246, 6×8 rộng 262 px.
- **Bỏ phím số kênh:** phím đàn 1–8 (Wood) và ô lục giác (Starship) bỏ hẳn, vì một TV có thể có nhiều video; mọi kiểu đổi kênh bằng ▼ ▲ theo dáng của kiểu, lăn chuột trên màn hình, hoặc chọn thẳng trong tab *Channels* của panel. **Viền mỏng hơn** ở mọi kiểu: vỏ 6 px (trước 10), khung quanh màn hình 4 px (trước 8), bảng điều khiển hẹp hơn; Starship lề ngoài 3–4 px, quanh màn hình 2 px.
- **Sửa hai chỗ lệch với SDK:** `host.actions.choose` của một action gắn option giờ đi đúng đường của `host.config.patch` (`actionEnv.patchOption`: Rust `bridge.rs patchable` chỉ nhận option `"quick": true`, không bao giờ secret hay option nêu host), nên trang không đổi được option người dùng chưa cho phép nó tự đổi; variant vẫn đổi như một cú bấm. Widget lab và ô xem trước khi thêm widget (`lab.js`) trả `UNSUPPORTED` cho mọi `video.*` (trước, `video.load` qua được kiểm tra của Rust nên trang chờ mãi một hình không đến, các lệnh khác bị Rust từ chối); TV khi đó hiện ảnh của kênh (video: ảnh của nó; kênh YouTube: ảnh video mới nhất) thay cho nhiễu. **Test:** `perm.rs video_ids` (nhà cung cấp, dạng id, id không mang thêm gì vào địa chỉ), `plugins.rs video_providers`, `bridge.rs options_a_widget_may_change`, `test/sdk/video.test.mjs` (load, screen theo tỉ lệ và chỉ gửi khi đổi, lệnh, onState, actions.choose).
- **Focus trần (SDK):** context có `focused` (cửa sổ đang thu về widget này): `host.focused`, `html[data-focused]`. `host.setHeader({ focus: "bare" })` xin focus trần: khi focus, shell bỏ nền và viền cửa sổ (`body.focus-bare`), bỏ nền, viền, bóng của thẻ, đưa thanh tiêu đề thành lớp nổi chỉ hiện khi rê chuột (vẫn kéo được cửa sổ, vẫn có nút về dashboard và Esc), iframe chiếm hết thẻ. Widget nào cũng dùng được; TV dùng nó và bỏ lề trang khi `data-focused`, nên chỉ còn chiếc TV trên desktop. **Cỡ của TV:** bỏ 6×8 (TV 4:3 hay 16:9 trong thẻ dọc bị méo); còn 6×4, 12×8 (mặc định), 12×16. Ở 6×4 mọi kiểu là màn hình cao hết thẻ và một dải nút mảnh bên phải (số kênh, ▼ ▲, tạm dừng, nguồn), lề 3 px.
- **Focus trần trong suốt thật và luôn trên cùng:** luật focus trần dùng `!important` (cố ý đè nền cửa sổ, nền thẻ, kính, `::before/::after` và `.deco` của mọi skin); vào focus trần thì Windows cũng bỏ lớp kính mờ (`backdrop:none`). Mọi widget khi focus đều giữ cửa sổ trên các app khác (mặc định), có nút ghim trên thanh tiêu đề của thẻ đang focus để tắt / bật (nhớ trên máy, `localStorage` `glyx.focus.onTop`); thoát focus thì `window_action("reapply-mode")` đặt lại chế độ cửa sổ của người dùng (thường, trên cùng, ghim desktop) và lớp kính. Quyền `core:window:allow-set-always-on-top`. Chỉ widget xin `focus: "bare"` (TV) mới trong suốt; widget khác vẫn có thẻ khi focus. **Cỡ TV:** standard 12×8, medium 6×4, minimal 6×4 (trước standard và medium cùng 12×8).
- **Focus trần không còn viền:** thẻ, iframe và cửa sổ vuông góc khi focus trần (trước, góc bo của thẻ cắt trang plugin thành viền tròn); Windows 11 tự vẽ viền 1 px, bóng và góc bo cho cửa sổ không có thanh tiêu đề, nên vào focus trần thì `setShadow(false)`, thoát thì `setShadow(true)` (quyền `core:window:allow-set-shadow`). **Menu ⋯ và menu của mục** (`.act-menu`) không cao quá cửa sổ (`max-height: 100vh - 16px`, cuộn được): trong cửa sổ nhỏ của focus, menu dài trước bị cắt mất phần dưới.
- **Focus giữ qua lần dựng lại:** `renderPage` trước thoát focus trước khi dựng lại thẻ, nên đổi kiểu TV, bật một option, hay thêm kênh từ panel đều đưa cửa sổ về dashboard. Giờ `refocus(id)` chuyển focus sang thẻ mới (cùng cỡ, cửa sổ đứng yên); chỉ thoát khi widget không còn trên trang. **Modern như remote:** các nút là một thanh kính tối bo tròn, màu riêng (đọc được trên mọi nền và trên desktop của focus trần), chỉ hiện khi rê chuột lên TV hoặc khi một nút có focus bàn phím; chỗ của nó vẫn giữ nên TV không nhảy.
- **Nút ghim rõ trạng thái:** bật thì nền màu nhấn nhạt và biểu tượng màu nhấn, tắt thì nhạt màu và gạch chéo; `aria-pressed`; không có toast (biểu tượng đổi là đủ). Đã thử thêm cỡ 3×4 rồi bỏ: TV quá nhỏ để dùng.
- **Resize: TV thả ở 6×4 bật lại 6×8; widget phía trên bên trái bị đổi cỡ.** (1) Trang TV lấp khung (`body` cao 100%, `.tv` co giãn), nên "nội dung" SDK đo (`naturalHeight`) luôn bằng chiều cao khung: kéo về 4 hàng thì nội dung là 4 hàng, shell hiện "fits its content" và lưu `fixed: false`; khung dựng lại theo `defaultHeight` 330 px, TV báo 330 px, thành 8 hàng. Giờ `.tv` là `position:fixed` trong lề trang (SDK bỏ qua phần tử fixed khi đo) và một `.sizer` ẩn tỉ lệ 2.3:1 là nội dung: rộng 6 ô khoảng 4 hàng, 12 ô khoảng 8. (2) `smartLayout` với `changed` trên trang vừa màn hình: khi đẩy xuống không vừa, nó xếp lại dải cột chứa widget, rồi cả trang, và mọi widget không cố định (cả widget cố định qua `shapes`) đều có thể đổi cỡ, kể cả widget phía trên (test cũ còn chờ Typing, phía trên ChatGPT, co từ 8 xuống 4). Giờ widget nằm hẳn phía trên hoặc hẳn bên trái widget vừa đổi cỡ được giữ cỡ (`kept`: `hRange` chỉ cỡ của nó, `wcost` vô cùng với cỡ khác); nếu dải không xếp vừa thì giữ cách đẩy xuống (trang dài quá màn hình, shell hỏi cuộn), không xếp lại cả trang nữa. Test: `smart-layout.test.mjs` sửa test ChatGPT, thêm "never resizes the ones above it or left of it".

## 14. Tương thích của API plugin (từ 1.0)

Từ bản 1.0, người ngoài viết gói theo `sdk/glyx-sdk.d.ts`, nên mọi thay đổi theo các luật dưới đây.

- **Hợp đồng là `glyx-sdk.d.ts`.** Cái gì có trong đó (trừ mục đánh `@experimental`) được giữ suốt bản chính 1.x: không đổi tên, không đổi nghĩa, không bỏ. Cái gì không có trong đó (hàm nội bộ cho widget có sẵn, như `aiUsageSetup`) có thể đổi bất cứ lúc nào. `test/sdk/contract.test.mjs` so `.d.ts` với SDK, với bridge của shell và `bridge.rs`.
- **`@experimental`** (pet, `commands.run`, `addCard`, `share({texts})`, `video`, `packs`): dùng được, nhưng có thể đổi giữa hai bản 1.x; CHANGELOG ghi mỗi lần đổi.
- **Chỉ thêm, không sửa.** Hàm, tuỳ chọn, trường trả về, mã lỗi mới đều là thêm. `ErrorCode` để ngỏ (`| (string & {})`): widget phải chịu được mã lạ.
- **`apiVersion`** là cổng vào: host chạy gói có `apiVersion` trong tập nó hỗ trợ (hiện 1–3), từ chối gói cao hơn với lý do "cần cập nhật Glyx". Tăng `apiVersion` khi một bản host thêm thứ mà host cũ sẽ bỏ qua lặng lẽ và làm gói chạy dở: khoá manifest mới có nghĩa (như `contributes` ở 3), quyền mới, kiểu option mới. Thêm hàm SDK thì không cần tăng: widget dùng `host.supports(feature)` để biết.
- **`minGlyx`** (tuỳ chọn, semver): phiên bản Glyx cũ nhất gói chạy được, cho thứ mà `apiVersion` không đủ mịn (một hàm thêm ở 1.2). Host cũ hơn đánh dấu gói *incompatible* kèm lý do, khi cài và khi nạp.
- **Khoá lạ trong manifest** (khoá gốc, quyền, kiểu option) là cảnh báo cho tác giả (`check_extras`, Widget lab), không phải lỗi, để gói viết cho bản sau vẫn cài được trên bản trước khi không cần thứ đó. Quyền gõ sai vì thế hiện ra thay vì mất lặng lẽ.
- **SDK một bản cho mọi gói.** Trang nhận `host.pluginApiVersion` (apiVersion trong manifest của nó); nếu sau này một hành vi buộc phải khác, SDK rẽ nhánh theo số đó chứ không đổi hành vi của gói cũ.
- **Bỏ một API** (chỉ ở bản chính sau): đánh `@deprecated` trong `.d.ts` và CHANGELOG ít nhất một bản 1.x trước, giữ chạy được tới hết 1.x.
