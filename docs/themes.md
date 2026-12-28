# Theme

> Trạng thái: **Draft v0.1** · 2026-11-03 · Bổ sung cho DESIGN.md §3 (theme), settings.md §3 (`theme`). Bản xem thử: [`docs/ui/themes.html`](ui/themes.html).

Tài liệu này chốt cách Glyx có nhiều theme (gọi là **skin**) như trong bản xem thử: theme gồm những lớp nào, phần nào shell vẽ, phần nào chỉ tới plugin qua token, config ghi gì, và làm theo thứ tự nào.

---

## 1. Năm lớp của một skin

| Lớp | Là gì | Ví dụ trong bản xem thử | Ai vẽ |
|---|---|---|---|
| A. Token | CSS variables: màu, font, bo góc, thanh đo, bóng | `--surface`, `--display`, `--bar-fill` | shell, rồi gửi xuống plugin |
| B. Trang trí | Rule CSS của skin trên DOM của shell | góc HUD trên `.widget::before`, vạch hazard dưới `.titlebar`, scanline | shell |
| C. Deco | DOM hoặc SVG sau dashboard, sinh từ seed; hoạ tiết doodle lặp (`src/themes/patterns/`: `mochi.svg` sinh bằng `node tools/patterns/build.mjs`, các file `.webp` còn lại là ảnh tạo bằng ChatGPT, nét trắng trên nền trong suốt, 1254px vẽ ở 627px) dùng làm mask, màu mực theo scheme; danh sách skin ở `DOODLES` trong `deco.js` | sao, bánh răng, đèn lồng, lá rơi; rạn san hô của Ocean, mèo ngủ trên bậu cửa sổ của Lo-fi; doodle của Mochi, tàu vũ trụ của Mission Control, bánh chưng và hoa mai của Tết | shell |
| D. Ngữ cảnh | Token đổi theo giờ, thời tiết, hình nền, trang | Paper ban đêm thành Graphite, Phosphor có mưa ký tự | shell |
| E. Phản ứng | Hiệu ứng khi dữ liệu đổi | CPU 96% thì widget báo động, xong một việc thì bắn ♥ | shell, plugin báo |

**Hình trang trí đứng yên** (`src/themes/ornaments.css`, 2026-12-24): mỗi skin trừ Glyx, Liquid Glass (cố ý trơn) và Grove (có tranh nền) có cảnh xa và cảnh gần (`--far`, `--near`, vẽ ở `.deco::before` và `::after`), ba hình in trên thẻ (`--p1` đến `--p3`, thẻ cạnh nhau khác hình, nằm dưới nội dung thẻ), mép thanh tiêu đề và hình trên Clock. SVG `patterns/<skin>-*.svg` sinh bằng `node tools/patterns/ornaments.mjs [skin]`, mỗi skin một file ở `tools/patterns/skins/`. Không hình nào chuyển động, vì app vẽ không dùng GPU. Hình in tránh chữ số, để không đọc nhầm thành số của thẻ.

**Tranh nền** (`src/themes/scenes/`, lớp `.scene` trong `skins.css`, 2026-12-25): một bức tranh phủ cả cửa sổ, hiện chỉ Grove có, cho ngày, hoàng hôn và đêm. Tạo bằng ChatGPT, lời nhờ vẽ ở [`tools/scenes/prompts.md`](../tools/scenes/prompts.md). Tranh yên ở phần trên, nơi có thẻ, nên được giữ theo mép dưới khi cửa sổ đổi tỉ lệ. `motion: "off"` vẫn giữ tranh, chỉ bỏ phần chuyển động.

## 2. Ranh giới iframe

Thân widget là trang của plugin, trong iframe khác origin (`plugin://`). Shell không chạm được vào DOM đó, và mỗi plugin đặt tên class riêng (`.time`, `.big`, `.dial`…). Nên:

- **Lớp B, C, D, E chỉ vẽ trên phần của shell.** Đó là *bề mặt skin*, coi như API công khai: đổi tên các class này là làm hỏng skin.

  | Phần tử | Ghi chú |
  |---|---|
  | `.window`, `.titlebar`, `.brand`, `.tabs .tab`, `.tab.on` | khung cửa sổ |
  | `.widget`, `.widget[data-plugin="<id>"]`, `.widget[data-status]`, `.widget[data-bg]` | khung thẻ; `data-plugin` để đặt mascot lên đúng widget |
  | `.w-head`, `.w-head .t`, `.dot` | header thẻ |
  | `.deco` (lớp C), `.fx` (burst) | cảnh sau dashboard, hiệu ứng |
  | `.as-dialog`, `.modal`, `.drawer`, `.d-head`, `.as-nav`, `.as-link`, `.as-group>h4`, `.as-row`, `.act-menu`, `.as-skin-menu`, `.toast` | Settings, dialog, drawer của widget, menu, thông báo |
  | `.btn`, `.btn.primary`, `.f-input`, `.f-seg`, `.f-switch`, `::-webkit-scrollbar-thumb` | control của shell |

- **Bên trong widget chỉ đổi qua token** (lớp A). SDK gửi token vào iframe qua event `theme`; `glyx-sdk.css` và các plugin built-in dùng token thay vì giá trị cứng.
- Plugin có thể biết skin (`html[data-skin]`, `html[data-scheme]` do SDK đặt), nhưng nên dùng token trước. Plugin viết riêng cho một skin sẽ lệch khi người dùng đổi skin.
- Không đặt `color-scheme` trong trang plugin. Shell để `color-scheme:normal` trên iframe; nếu hai bên khác nhau Chromium vẽ nền iframe đặc.

## 3. Token

### 3.1 Hợp đồng với plugin

Gửi xuống iframe trong event `theme` (`THEME_VARS` ở `src/theme-vars.js`), có giá trị dự phòng trong `glyx-sdk.css`, ghi trong `glyx-sdk.d.ts`. Thêm token là được; đổi nghĩa hay bỏ token là thay đổi phá vỡ.

| Nhóm | Token | Mặc định (skin Glyx) |
|---|---|---|
| Chữ | `--font`, `--mono` | Segoe UI Variable, Cascadia Code |
| Số lớn | `--display` | `var(--font)` |
| | `--display-weight` | `300` |
| | `--display-track` | `-.02em` |
| | `--hero-color` | *không đặt*, đọc bằng `var(--hero-color,currentColor)` |
| | `--glow` | *không đặt*, đọc bằng `var(--glow,var(--text-shadow,none))` |
| Mặt | `--surface`, `--surface-2`, `--hover`, `--border` | |
| Chữ | `--text`, `--dim`, `--faint`, `--text-shadow` | |
| Nhấn | `--accent`, `--accent-soft`, `--on-accent` | |
| Trạng thái | `--ok`, `--warn`, `--err`, `--err-soft` | |
| Biểu đồ | `--series-1..6`, `--up`, `--down`, `--grid-line` | |
| Hình | `--r` | `10px` |
| Thanh đo | `--bar-h` | `6px` |
| | `--bar-r` | `99px` |
| | `--bar-fill` | *không đặt*, đọc bằng `var(--bar-fill,var(--accent))` |
| | `--bar-fill-warn` | *không đặt*, đọc bằng `var(--bar-fill-warn,var(--warn))` |
| | `--check-r` | `4px` (ô đánh dấu) |

Cùng event còn có `density`, `glass`, `scale` (đã có) và `scheme` (`dark` | `light`), `skin` (P1).

Bốn token *không đặt* chỉ có khi skin muốn. Nếu shell đặt sẵn `--bar-fill:var(--accent)` thì giá trị tính ở `<html>` là accent của app, nên widget có accent riêng sẽ có thanh đo sai màu. Khi skin không đặt, shell gửi chuỗi rỗng, SDK xoá biến đó trong iframe, và giá trị dự phòng lấy theo accent và chữ của chính widget. `--glow` dự phòng về `--text-shadow`, nên số lớn vẫn có viền dễ đọc khi cửa sổ trong suốt.

### 3.2 Chỉ shell dùng

| Token | Mặc định | Dùng cho |
|---|---|---|
| `--bg-solid` | màu nền cửa sổ | `--bg` = màu này với độ trong `window.opacity` |
| `--card` | `var(--surface)` | nền thẻ |
| `--card-shadow` | `none` | bóng thẻ |
| `--head-font`, `--head-size`, `--head-weight`, `--head-track`, `--head-case` | `var(--font)`, `11.5px`, `600`, `.07em`, `uppercase` | tiêu đề thẻ |
| `--head-color` | *không đặt*, dự phòng `--dim` | màu tiêu đề thẻ |
| `--glass-card`, `--glass-raise`, `--glass-hover`, `--glass-line`, `--glass-dim`, `--glass-faint` | theo scheme | màu khi cửa sổ trong suốt (§3.3) |
| `--ui-r`, `--field-r`, `--panel-r`, `--menu-r` | `7px`, `7px`, `12px`, `9px` | bo góc nút, tab và nút icon; ô nhập và khối có khung nhiều dòng (bảng, danh sách); Settings và dialog; menu |
| `--title-font` | `var(--font)` | tiêu đề của Settings, dialog, drawer |
| `--wx-*` | | màu thời tiết (§6) |
| `--gap` | | để sau, cùng `grid.js` |

`--gap` chưa làm ở P0: `grid.js` tính ô với khoảng cách 14 px cố định, phải đổi cùng lúc.

### 3.3 Cửa sổ trong suốt

Trước P0, `:root[data-glass]` ghi màu cứng của theme mặc định, nên skin nào bật trong suốt cũng mất màu. Từ P0, công thức nằm theo **scheme** (sáng, tối: độ trong và màu viền chữ khác nhau), còn màu lấy từ token của skin:

```css
:root[data-glass]{
  --bg:   color-mix(in srgb, var(--bg-solid)   calc(var(--win-alpha) * 55%), transparent);
  --card: color-mix(in srgb, var(--glass-card) calc(var(--win-alpha) * 100%), transparent);
  …
}
```

`color-mix(in srgb, X p%, transparent)` cho đúng màu X với alpha p, nên skin Glyx trông y như trước (đã so từng biến ở 2 scheme × đặc / trong suốt × 4 mức opacity). Mỗi skin phải đặt sáu màu `--glass-*` cho từng scheme. Không lấy mặc định từ `--dim`, `--hover`… được, vì chính các biến đó bị glass ghi đè, sẽ thành vòng lặp.

Biến gửi xuống plugin khi trong suốt là chuỗi `color-mix(…)` chưa tính (trước đây là `rgb(… / calc(…))`). Dùng trong CSS thì không sao; plugin nào đọc màu bằng JS để vẽ canvas thì phải cho trình duyệt tính trước (gán vào `style.color` rồi đọc `getComputedStyle`).

## 4. Skin và scheme

`theme.preset` (dark | light | system) hiện vừa là theme vừa là sáng/tối, và Rust dùng nó (`label.rs` chọn màu pill, `window.rs` chọn backdrop). Tách làm hai:

- **Skin**: bộ token và trang trí (`glyx`, `paper`, `nasa`…).
- **Scheme**: sáng hay tối, là `data-theme` trên `<html>` như hiện nay. Mỗi skin khai báo scheme nó có. `preset` chọn scheme; skin chỉ có một scheme thì bỏ qua `preset`.

| Skin | Scheme |
|---|---|
| Glyx | dark, light |
| Paper | light, dark (Graphite) |
| Grove, Mochi | light, dark (bản đêm) |
| Liquid Glass | dark (nền đen), light (nền trắng nhẹ) |
| Ocean | dark (có bản đêm theo giờ, §6) |
| Tết | light (có bản đêm theo giờ, §6, vẫn là scheme sáng) |
| Mission Control, Forge, PROJECT, Hextech, Aurora, Lo-fi, Neon 84, Phosphor | dark |

Rust cũng giữ danh sách skin và scheme (`config::SKINS`, cùng nội dung với `src/themes/index.js`): nó kiểm `theme.skin`, và `Theme::scheme()` cho `window.rs` (backdrop khi đổi chế độ cửa sổ) và `label.rs` (màu pill) scheme mà skin cho phép. Thêm skin thì sửa cả hai nơi.

### 4.1 Thứ tự cascade

```
L0 base        shell.css :root                         skin Glyx
L1 skin        [data-skin=x], [data-skin=x][data-theme=dark]
L2 ngữ cảnh    [data-tod], [data-glass], skin của trang
L3 người dùng  theme.accent, accent lấy từ hình nền     inline style trên <html>
L4 widget      style.accent / density / fontSize         widgetVars()
     → getComputedStyle → event "theme" → iframe
```

## 5. Gói skin

Ban đầu chỉ có skin built-in, nằm trong repo:

```
src/themes/paper/
  theme.json   id, name, description (en, vi), schemes, swatches, fonts, flavor, supports
  theme.css    token và trang trí; mọi selector nằm trong [data-skin="paper"]
  deco.js      (tuỳ chọn) export function deco(seed): Node[]
```

- `flavor`: câu chữ của skin (`sync`, `alarm`, ký tự burst), đủ en và vi. Ticker trong bản xem thử chỉ để minh hoạ, không đưa vào app.
- `supports`: `{ tod, weather, mascot }`, cho Settings biết bật được gì.
- **Skin của gói** (đã làm 2026-11-10, [extension-kinds.md](extension-kinds.md) §8 bước 6): gói khai `contributes.themes: [{ id, name, description?, schemes, swatches?, icon?, css }]`; skin có id `<gói>/<id>` (ví dụ `cleon.dusk/dusk`), viết được vào `theme.skin` hay skin của trang. CSS chạy trong cửa sổ chính nên được kiểm (`src-tauri/src/skin_css.rs`) lúc cài, lúc nạp (cảnh báo ở Diagnostics) và mỗi lần shell lấy nó (`theme_css`):
  - mọi rule bắt đầu bằng `[data-skin="<gói>/<id>"]` (có thể có `html` hay `:root` trước), nên nó không làm gì khi skin khác đang bật;
  - chỉ `@media`, `@supports`, `@container`, `@keyframes`; tên keyframes bắt đầu bằng id gói, dấu chấm thành `_`, rồi `__` (`cleon_dusk__…`), để không trùng animation của shell; không `@import`, `@font-face` (font của gói để sau), `image-set()`, `expression()`; không dấu `\` (escape), chuỗi không xuống dòng, không rule lồng nhau hay `&` trong khối của một rule, `url(` chỉ trong khối, `url(` không có nháy chỉ gồm chữ, số và `-_./`;
  - `url()` chỉ trỏ tới ảnh của chính gói (svg, png, webp, jpg, gif) bằng đường dẫn tương đối, được viết lại thành địa chỉ tuyệt đối dưới `plugin.localhost`; CSP `img-src` của cửa sổ chính có thêm `http://plugin.localhost plugin:`.
  - Shell đặt skin vào danh sách sau các skin built-in (`themes/index.js` `addUserSkins`), nạp CSS bằng một `<style>` khi skin được dùng (`ensureSkinCss`); skin của gói chưa cài thì hiện skin mặc định. Rust biết scheme của nó (`config::USER_SKINS`) cho backdrop và pill. `deco.js` (code) vẫn chỉ dành cho skin built-in.
  - Gói mẫu: `packages/cleon.dusk`.

### 5.1 Font

CSP cửa sổ chính là `default-src 'self'`, không tải được Google Fonts. Font đóng gói kèm app (woff2, giấy phép OFL, ghi vào `THIRD_PARTY_NOTICES.md`):

- Đặt ở `sdk/fonts/`, phục vụ qua `_sdk` (CSP plugin đã cho `font-src plugin:`).
- Cửa sổ chính thêm `font-src 'self' http://plugin.localhost plugin:` để dùng chung một bản.
- SDK chèn `<link href="/_sdk/fonts/<skin>.css">` khi skin đổi; chỉ tải font của skin đang dùng.
- Orbitron, Audiowide, Saira Stencil, VT323, Share Tech Mono nhiều khả năng không có dấu tiếng Việt: chỉ dùng cho `--display` và tiêu đề, `--font` luôn là font có dấu. Phải kiểm từng font trước khi chọn.

## 6. Ngữ cảnh và phản ứng

| Tính năng | Cách làm trong app | Cần thêm |
|---|---|---|
| Theo giờ | `todOf()` (src/themes/index.js): bình minh 5:00–7:30, ngày đến 17:00, hoàng hôn đến 19:30, rồi đêm. `applyTheme` đặt `html[data-tod]`, kiểm lại mỗi phút. Lớp `.todl` trong deco nhuộm nền (trừ Glyx, Paper); Ocean, Liquid, Tết có bản đêm, Grove có hoàng hôn. Preset `time`: sáng từ bình minh tới hết chiều, tối từ hoàng hôn | Host không có đồng hồ: shell báo `window_action scheme:dark|light` (`config::set_time_scheme`), pill đổi theo ngay |
| Theo trang | `pages[].theme.skin` (Rust `PageTheme`) thay skin của app khi trang hiện, trừ lúc Settings đang xem trước. Chuột phải vào tab: *Skin of this page*. Accent của app chỉ đi với skin của app | Pill và backdrop sau khi đổi chế độ cửa sổ theo skin của app; shell gửi lại backdrop của trang |
| Hình nền | Một ảnh PNG, JPEG hoặc WebP, tối đa 8 MB, chép vào `<data>/state/wallpaper.<ext>` (`wallpaper.rs`), ghi trong `prefs.json`, không vào `glyx.yml` (S2). Shell nhận ảnh qua plugin protocol, `http://plugin.localhost/_wallpaper/wallpaper.<ext>?v=<thời gian của file>` trên Windows (`protocol.rs` chỉ phục vụ nó cho cửa sổ chính), thay vì một `data:` URL base64 qua IPC. Hiện khi cửa sổ đặc, thay cảnh của skin, dưới một lớp màu nền 38%. Settings đưa tối đa 5 màu của ảnh (bỏ màu xám) làm accent | — |
| Thời tiết | `host.ambient({ weather: { kind, intensity, day } })` từ `glyx.weather` (mã WMO → `clear`, `clouds`, `fog`, `drizzle`, `rain`, `snow`, `storm`). Shell chỉ nghe widget weather đầu tiên của layout, giữ báo cáo 3 giờ trong `localStorage`, chạy widget đó trong hidden frame khi nó ở trang khác. Vẽ trên canvas trong deco (`themes/weather.js`), khoảng 30 khung hình/giây, màu `--wx-*` của skin; Phosphor mưa ký tự. Không có với Glyx, motion khác `full`, cửa sổ ẩn | — |
| Báo động | Dùng lại `host.setPresence("alert", { level: "error" })`. Ngoài Glyx: viền đỏ đập, nhãn câu của skin (`flavorOf(id).alarm`, en và vi) ở góc trên bên phải thẻ, Clock thì ở header | — |
| Burst | `host.celebrate(element | { x, y })`, gửi vị trí theo phần của trang; shell vẽ ký tự của skin (`flavorOf(id).burst`) trên lớp `.fx`. Chỉ với thẻ đang hiện, motion `full`. To-do gọi khi đánh dấu xong | — |
| Chữ của skin | `syncWordOf(id)` thay "Updated" trong thanh tiêu đề ("LINK OK · just now", "synced ♡ · 5 min ago"). `clockLineOf(id)` là một dòng dưới ngày của Clock: Mochi động viên (đêm thì nhắc đi ngủ), Lo-fi, Tết đếm ngày tới Tết (ngày Tết 2026–2045 tính bằng `sdk/lunar.js`). Gửi trong event `theme` là `line`, theo ngôn ngữ; shell gửi lại khi sang ngày mới | — |

## 7. Ràng buộc của bản desktop

- **Lớp deco** nằm trong `.window`, sau `.dash`. Tắt ở chế độ widget, tray, và khi `window.opacity < 1`.
- **Chuyển động**: `theme.motion: full | reduced | off` (Settings › Appearance › Motion), tôn trọng `prefers-reduced-motion`, dừng khi cửa sổ ẩn. `prefers-reduced-motion` theo Animation effects của Windows trong lúc Glyx chạy: WebView2 chỉ đọc nó một lần lúc khởi động, nên Glyx mở qua Remote Desktop (nơi Windows tắt hoạt ảnh) vẫn đứng yên khi về lại máy. `motion.rs` đọc lại cài đặt khi Windows báo một cài đặt đổi hay phiên chuyển sang hoặc rời Remote Desktop (cửa sổ của `shutdown.rs` nghe cả hai) và, khi nó đã đổi, báo cho mọi webview qua DevTools protocol (`Emulation.setEmulatedMedia`), và cho từng khung widget chạy ở tiến trình riêng, nơi lệnh của trang không tới (`Target.setAutoAttach`, mỗi khung một session). `backdrop-filter` trên mọi thẻ khi nền đang chuyển động tốn GPU.
- **Tốc độ**: `theme.speed: relaxed | normal | snappy` (Settings › Appearance › Speed). Chuyển động ngắn của shell và SDK lấy thời gian từ ba token: `--mo-fast` (.12s, thứ đáp lại chuột), `--mo-base` (.15s, nút đổi trạng thái), `--mo-slow` (.2s, bảng hay khối hiện ra), đều nhân với `--mo` (1.4 / 1 / .65); thứ hiện ra đi theo `--ease-in-view`, không nảy. `--mo` được gửi xuống widget, nên widget dùng các token này cũng theo. Cảnh nền và hoạt ảnh lặp không đổi theo tốc độ. Giảm chuyển động thì vẫn không có gì chạy.
- **Cảnh nghỉ**: Glyx vẽ không dùng GPU, nên một cảnh chuyển động liên tục tốn từ một phần tư nhân CPU trở lên suốt thời gian cửa sổ hiện (đo 2026-11-17 với 13 widget: Aurora ~108%, Lo-fi Café ~270%, Nature và Ocean ~50% của một nhân; skin Glyx 1–3%). Sau 30 giây không ai chạm vào cửa sổ (`REST_MS`, `themes/effects.js`), deco, hình trang trí trên Clock và thời tiết đứng yên như đang vẽ (`data-rest`, `skins.css`), còn 0,3–2% của một nhân; chuột, phím hay cuộn, trong cửa sổ hoặc trong một thẻ, cho chúng chạy tiếp. Thẻ đang báo động, chấm đang tải và video không phải cảnh: không nghỉ.
- **`clip-path` trên `.widget`** (Forge, PROJECT) cắt nút hiện khi hover, tay kéo đổi cỡ và viền của layout editor. Vẽ góc vát bằng `::before` hoặc mask, hoặc tắt khi đang sửa layout.
- **Độ tương phản**: mỗi skin kiểm `--text` và `--dim` trên `--card` ≥ 4.5:1, cả khi trong suốt.

## 8. Config

```yaml
theme:
  skin: paper              # mặc định glyx
  preset: system           # dark | light | system | time: chọn scheme của skin
  accent: "#7aa2f7"
  motion: full             # full | reduced | off
  speed: normal            # relaxed | normal | snappy
pages:
  - name: Markets
    theme: { skin: project }
```

Chọn skin khác trong Settings thì `theme.accent` bị bỏ, vì mỗi skin có accent riêng (accent của người dùng sẽ đè lên, Paper mất màu đen, Mission Control mất màu hổ phách). Muốn accent riêng thì chọn lại sau. Sửa tay `glyx.yml` thì giữ nguyên cả hai.

Rust: kiểm `skin` thuộc danh sách built-in (`config.rs`), thêm "Skin" vào diff của `import/diff.rs`. `theme.skin` không biết (của bản Glyx mới hơn, hay gõ sai) chỉ là cảnh báo như `theme.preset: blue`: chạy bằng skin mặc định, file giữ nguyên (`config.rs` `defaults_for_unknown`, settings.md §5.1). Skin lạ của một trang (`pages[].theme.skin`) vẫn là lỗi file.

## 9. Độ khó từng skin

| Mức | Skin | Cần |
|---|---|---|
| Chỉ token | Paper, Ocean, Aurora | P0, P1 |
| Token và trang trí shell | Mission Control, Neon 84, Liquid, Lo-fi | P2 (deco) |
| Góc vát | Forge, PROJECT, Hextech | P2, cùng sửa layout editor |
| Mascot trên widget | Mochi, Grove, Tết, Lo-fi | `data-plugin` (P0) và overlay (P2) |
| Ngữ cảnh | Phosphor (mưa ký tự), Tết (đếm ngược âm lịch, [lunar.md](lunar.md)) | P3, P4 |

## 10. Lộ trình

- [x] **P0. Token, giao diện không đổi.** Tách token trong `shell.css`; glass lấy màu từ token (§3.3); token mới ở §3.1 vào `THEME_VARS`, `glyx-sdk.css`, `glyx-sdk.d.ts`; số lớn của plugin built-in dùng `--display*`; thanh đo của SDK dùng `--bar-*`; tiêu đề thẻ dùng `--head-*`; `.widget` có `data-plugin`.
- [x] **P1. Hạ tầng skin.** `theme.skin` trong config và Rust; `data-skin`, scheme theo skin; font và CSP; chọn skin trong Settings (dùng lại `previewTheme`) và Widget lab. Ba skin đầu: Paper (cả Graphite), Ocean, Mission Control.
  - Skin nằm trong `src/themes/index.js` (danh sách) và `src/themes/skins.css` (token và trang trí), chưa tách mỗi skin một thư mục như §5: để khi có deco (P2) mới tách.
  - Font ở `sdk/fonts/<skin>.css`, chép từ Fontsource (Latin, Latin Extended, Vietnamese). Mission Control dùng Chakra Petch cho chữ thường vì có dấu tiếng Việt; Orbitron chỉ cho số lớn, Share Tech Mono cho chữ mono.
  - Nền của Ocean và Mission Control (nước, lưới tọa độ) là nền của `.window` khi cửa sổ đặc; trong suốt thì nhìn thấy desktop.
  - `--card` là màu đặc, không phải gradient: `data-bg="tinted"` trộn `--card` bằng `color-mix`, gradient sẽ làm hỏng nó.
  - `--gap` vẫn để sau, cùng `grid.js`.
- [x] **P2. Trang trí.** Lớp deco, mascot, `theme.motion`, skin có góc vát. 13 skin ngoài Glyx: Paper, Ocean, Mission Control, Aurora, Neon 84, Liquid Glass, Lo-fi Café, Forge, PROJECT, Hextech, Mochi, Grove, Tết. Còn Phosphor (cần thời tiết, P4).
  - Deco (`src/themes/deco.js`) là `#deco` đầu tiên trong `.window`, `z-index:-1` trong stacking context của `.window` (`isolation:isolate`), nên nằm dưới mọi thứ mà không phải đổi `position` của phần nào. Ẩn khi cửa sổ trong suốt, ở chế độ tray, khi ghim xuống màn hình nền chỉ với các thẻ (`window.desktop: cards`), và khi `motion: off`. Đứng yên khi `motion: reduced`, khi `prefers-reduced-motion`, và khi cửa sổ ẩn (`html[data-hidden]`): ở tray hay thu nhỏ, `window.rs` báo qua sự kiện `glyx:seen` (effects.js), không qua `document.hidden`, vì WebView2 của cửa sổ chính được cố ý để `IsVisible` true cho các khung ẩn (tray, pill, dịch vụ) không bị chạy chậm lại; thời tiết vẽ trên canvas cũng dừng theo.
  - Ít phần tử hơn bản xem thử (sao, bong bóng, lá rơi…), vì cửa sổ chạy `--disable-gpu`.
  - Liquid Glass: kính không có màu riêng, chỉ cho thấy thứ phía sau — nền đen ở chế độ tối, trắng nhẹ ở chế độ sáng (`--lw`), hoặc desktop khi cửa sổ trong suốt. Kính nằm ở mép, mịn, không có đường cứng: nét sáng mảnh (`conic-gradient` qua mask 1px) sáng ở hai góc hướng về nguồn sáng; quầng sáng mềm lan vào trong; vệt bóng lưỡi liềm ở góc trên trái và dưới phải; ở chế độ sáng thêm viền tối rất mảnh bên ngoài và bóng xám nhẹ để kính trắng vẫn nổi trên nền trắng. Đã thử và bỏ: nền nhiều màu loang, dải khúc xạ 9px (nhìn thô như khung). Kính cần có thứ ở phía sau (ngôn ngữ thiết kế Liquid Glass: chất liệu trong nổi trên nội dung, khúc xạ và phản chiếu nó): skin khai báo `window: { opacity: .85, backdrop: "mica" }`, nên chọn Liquid trong Settings làm cửa sổ đang đặc thành trong suốt 85% trên Mica của Windows 11 (Blur giật khi kéo cửa sổ; 60% thì khó đọc); chọn skin khác thì cửa sổ quay về như trước, trừ khi người dùng đã đổi. Khi trong suốt, thẻ đặc 55% + 35% × độ đặc cửa sổ theo màu kính của scheme. Sau một vòng góp ý, kính được tiết chế: bỏ vệt bóng lưỡi liềm, quầng sáng trong và lớp viền mask; chỉ còn một nét sáng mảnh ở mép trên, viền mờ và bóng mềm (ít lớp vẽ hơn: kéo một thẻ vẫn 61 khung hình/giây).
  - Liquid Glass sáng (vòng sau: "nhàm chán, không có chất riêng"): kính cần thứ để bẻ cong, nên mặt phẳng phía sau là lưới chấm 20px (`--lw-dots`, một tông xám lạnh) trên nền ngọc trai (`--lw-tone`), hoặc trên Mica khi cửa sổ trong suốt. Mỗi thẻ là thấu kính: chấm nhìn qua mặt kính to hơn 12% và mờ hơn (lớp trắng 60%), dồn nhỏ lại (86%) ở viền dày dưới mask tuyến tính, nên kính có khúc xạ mà không cần `backdrop-filter`. Viền là vòng 1px riêng (`::after`, conic qua mask) để mặt kính trong không lộ vệt sáng xoay; thêm sáng hai phía (trên trái mạnh, dưới phải nhẹ) bằng inset shadow. Thanh tiêu đề là kính thật duy nhất: viên thuốc với thấu kính `#pill-lens` (`feDisplacementMap`, bản đồ `pillLensMap` theo kích thước). Màu chỉ ở nút chính (`--tint`). Kéo thẻ vẫn 61 khung hình/giây.
  - Nền gradient của thẻ đặt bằng `:root[data-skin=x]:not([data-glass]) .widget[data-bg="card"]`, nên `tinted` và `plain` vẫn chạy; `--card` vẫn là màu đặc.
  - Mascot là `::after` của `.widget[data-plugin="glyx.clock"]` (ảnh SVG trong CSS), ở góc dưới bên phải: chỗ ít chữ nhất ở mọi chiều cao của thẻ Clock. Ẩn khi sửa layout.
  - Góc vát (Forge, PROJECT) chỉ khi `body:not(.editing)`.
  - Mochi và Grove có bản tối (đêm sao; đồng cỏ dưới trăng có đom đóm) là scheme `dark`; Tết chỉ có sáng.
  - Font: chữ thường của mọi skin có dấu tiếng Việt. Audiowide, Oxanium, Cinzel, Fredoka, Outfit, Orbitron không có, nên chỉ dùng cho `--display` (số lớn) và logo; tiêu đề thẻ dùng font chữ thường. Caveat (Lo-fi) và DM Sans (Grove) không có dấu nên đổi sang Space Mono, Nunito. Tổng khoảng 1,3 MB woff2.
- [x] **P3. Ngữ cảnh rẻ.** Theo giờ (preset `time`, `data-tod`), theo trang (`pages[].theme.skin`, menu chuột phải của tab), hình nền và accent từ hình nền (§6).
- [x] **Skin vào sâu giao diện**: token `--ui-r`, `--field-r`, `--panel-r`, `--menu-r`, `--title-font` (mặc định như cũ) và luật riêng của skin cho Settings, dialog, drawer, menu, toast, nút, ô nhập, công tắc, thanh cuộn. Mochi: viên kẹo bo tròn, bóng sticker, dải chấm bi, băng keo washi trên thẻ, chấm trạng thái hình tim, viền ren dưới thanh tiêu đề, thẻ nhấc lên khi rê chuột. Tết: khung vàng, hoa văn mây ở góc thẻ, dải mây đỏ ở đầu Settings và drawer, nút kiểu lì xì, toast như phong bao đỏ. Các skin khác cũng vậy: Paper tối giản, mực đen; Ocean viên sỏi, sóng dưới dải tiêu đề; Mission Control vuông, chữ mono viết hoa, khung góc HUD trên Settings; Aurora dải cực quang; Neon 84 phát sáng, dải hoàng hôn; Liquid kính mờ; Lo-fi ấm, hạt nhiễu, tiêu đề đánh máy; Forge góc vát, đinh tán, vạch hazard; PROJECT góc cắt chéo, viền mạch, nút nghiêng; Hextech khung Art Nouveau đồng thau, nút pha lê; Grove nút hình lá, tiêu đề serif nghiêng; Phosphor terminal, ngoặc vuông, scanline. Glyx giữ nguyên.
- [x] **Chọn skin**: dropdown trong Settings › Appearance, mỗi skin một icon (ký tự `icon` màu accent trên nền của skin), lưới 3 cột, phím mũi tên, Enter, Escape.
- [x] **Pill theo skin**: pill vẽ bằng GDI (`src-tauri/src/overlay/mod.rs`), không phải webview, nên trước chỉ nhận sáng/tối. Giờ `overlay::look(skin, dark, accent)` trả `Look`: màu nền, chữ, chữ mờ, viền, accent (thanh và sparkline ở mức `ok`), hình (`Capsule`, `Round(r)`, `Cut(k, chéo)`), độ dày viền, font cài sẵn gần nhất (Consolas cho Mission Control và Phosphor; GDI không dùng được woff2. Tết từng dùng Georgia, nhưng chữ 12 px có chân trên nền đỏ bị ClearType làm nhòe: giờ Segoe UI trên đỏ đậm hơn `#9a0e16`, chữ mờ `#ffe7b5`, tương phản 7.6 và 7.1:1), `glass` (nền cho desktop xuyên qua, chữ và viền vẫn đặc) và `rim` (viền sáng dần về mép trên). Accent người dùng chọn tô thanh, trừ Tết (phong bao đỏ viền vàng). Đổi skin, scheme hay giờ `time` thì `sync_overlay` vẽ lại.
  - Vòng 2 ("chưa đủ mạnh dạn"): `Look.deco` (`Deco`) thêm gradient nền, bóng đổ (`Shadow`, mờ hoặc cứng như sticker), quầng sáng (`Glow`), viền gradient, viền đôi, hoa văn (`Pattern`: scanline, chấm bi, sóng, cực quang, bóng kính, thép xước, đèn ấm + hạt phim), tab bên trái (`Tab`: sọc hazard, khối nghiêng), dấu (`Marks`: ngoặc HUD, đinh tán, hình thoi), quầng chữ (`ink_glow`), viền ma lệch (`ghost`), chữ in hoa, hình lá (`Shape::Leaf`). Bộ ghép trong `render` vẽ từ sau ra trước theo từng pixel, premultiplied: bóng, quầng, viền ma; nền của skin với hoa văn, chữ (độ phủ mực so với nền tô lại lên nền mới) và viền; dấu ở trên. Phần vẽ ra ngoài pill (bóng, quầng, viền ma, dấu, dây leo) nằm ở một cửa sổ "halo" riêng, lớn hơn pill 12px mỗi phía, `WS_EX_TRANSPARENT` và do pill sở hữu (luôn nằm trên nó): chuột chỉ trúng chính pill, kể cả hover, kéo và bám mép; kéo pill thì halo đi theo. Bóng và viền ma không vẽ dưới thân pill (kính trong của Liquid không bị tối). Icon, thanh và biểu đồ giữ màu và đặc (không bị tô lại theo nền). ClearType chỉ dùng khi nền dưới chữ phẳng; còn lại khử răng cưa xám để chữ không viền màu cũ. Grove có dây thường xuân (`Marks::Vine`) vẽ từ 2 sprite PNG nền trong (`src-tauri/assets/pill/ivy-corner.png` 256×256, `ivy-top.png` 256×64, tạo bằng công cụ vẽ ảnh của Codex CLI, nhúng bằng `include_bytes!`): góc trên trái, cùng sprite lật ngang cho góc phải, dải giữa lặp ngang; WIC co theo chiều cao pill (treo xuống dưới 10px) nên sắc nét ở mọi DPI. Thân dây của góc ra mép phải ở 22,5/256, của dải ở 31,5/64, nên hai bên nối liền. Pill xếp chồng chừa thêm 10px cho dây treo. Font: Bahnschrift cho Mission Control, Bahnschrift SemiCondensed cho Forge và PROJECT, Consolas cho Phosphor.
- [x] **P4. Ngữ cảnh cần SDK.** Thời tiết (`host.ambient`), báo động (dùng lại `setPresence`), burst (`host.celebrate`); skin Phosphor (mưa ký tự). 14 skin ngoài Glyx.
  - Review độc lập (5 người đọc, mỗi phát hiện 2 người kiểm) tìm ra 17 lỗi thật, đã sửa: vòng vẽ thời tiết bị bỏ quên khi đổi skin; probe của Widget lab thừa hưởng skin của cửa sổ (token gốc giờ có cả trên `[data-skin]`); glass thua bản tối của skin (`:root[data-glass][data-theme]`); nhãn báo động đọc `attr()` sai phần tử; hoạt ảnh của `::before`/`::after` không dừng; accent riêng của widget không tới `--hero-color`, `--head-color`; nhiều widget weather tranh nhau; thời tiết còn sau khi bỏ widget; backdrop sau nút ghim; ảnh nền bị quên khi file đang bị khoá; đọc ảnh trên main thread; màu xám thành accent đỏ.
