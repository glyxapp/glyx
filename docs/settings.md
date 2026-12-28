# Glyx — Thiết kế Config & Settings

> Trạng thái: **Draft v0.1** · 2026-10-28 · Bổ sung cho DESIGN.md §4.2 (manifest), §5 (`glyx.yml`), §6 (vị trí dữ liệu), §9 (configurator).

Tài liệu này chốt: dữ liệu cấu hình nằm ở đâu, schema của app và widget, màn Settings trong app, và luồng ghi từ UI xuống file mà không phá file user tự viết.

---

## 1. Nguyên tắc

| # | Nguyên tắc | Hệ quả |
|---|---|---|
| S1 | **`glyx.yml` là nguồn sự thật duy nhất cho thứ chia sẻ được.** UI chỉ là một cách khác để sửa file đó. | Không có "setting ẩn" trong UI mà file không biểu diễn được. Export/share link = đúng file đó. |
| S2 | **Thứ gắn với máy thì không nằm trong file.** Vị trí cửa sổ, vị trí pill, autostart, quyền đã cấp, secret. | Gửi config cho người khác không kéo theo vị trí màn hình, token hay quyền của mình. |
| S3 | **Lỗi được khoanh vùng.** Sai cú pháp YAML hay sai field của app thì giữ config cũ (như hiện tại). Sai config của *một widget* thì chỉ widget đó báo lỗi. | Gõ nhầm `limit: abc` ở RSS không làm cả dashboard đứng lại. |
| S4 | **Một form renderer, sinh từ schema.** Cùng một module dùng cho Settings trong app và web configurator. | Plugin bên thứ ba có form settings miễn phí, không phải viết UI. |
| S5 | **Không tốn thêm WebView.** Settings là panel trong cửa sổ `main`, không mở cửa sổ mới (G1). | |

---

## 2. Bốn tầng lưu trữ

```
%APPDATA%\Glyx\
├── glyx.yml                 (1) Config chia sẻ được: theme, window, label, general, pages/widgets
├── glyx.yml.bak             bản trước lần ghi gần nhất từ UI / import
├── backup\glyx-<ts>.yml     10 bản gần nhất (xoay vòng)
├── backup\data\<ts>.<máy>.json   bản chụp dữ liệu của bạn (kind user) của từng máy, cùng stamp với yml ghi lúc đó, chỉ khi có đổi
├── state\                   (2) Trạng thái máy, do app ghi, user không cần sửa
│   ├── window.json          vị trí/kích thước/màn hình của cửa sổ chính theo từng mode
│   ├── overlay.json         vị trí từng pill, click-through, overlay ẩn  (chuyển từ data\overlay.json)
│   ├── grants.json          (dự kiến, chưa có: quyền được kiểm theo manifest đã cài, người dùng đồng ý lúc cài)
│   ├── prefs.json           autostart, cảnh báo đã tắt, trang đang mở, lần mở Settings cuối, catalog gallery thêm vào, Developer mode
│   ├── backups.json         bản chụp dữ liệu của máy này: `id` của máy, rev từng khoá lúc chụp lần cuối, `last`, `depth`, `gaps` (widget-data.md §8.8)
│   └── data-bak.json        đã xem thư mục data này tìm file của Glyx cũ chưa, và bản chép làm lúc đó (widget-data.md §9.5)
├── data\
│   ├── <plugin>\           (3) Storage KV của plugin, mỗi khoá một file: dữ liệu người dùng, dấu, vị trí (16 MB; bản cũ một file <plugin>.json, được giữ lại thành <plugin>.json.v2)
│   ├── cache\<plugin>.json  (3) Bộ nhớ đệm của plugin, dựng lại được (4 MB, tự dọn cũ nhất)
│   └── trash\<plugin>.json  (3) Dữ liệu riêng của widget đã bỏ, giữ 7 ngày để Undo / Restore
└── data.bak-<ts>\           bản chép các file của data\ (không gồm cache\, trash\) một lần, trước lần ghi đầu của Glyx mới lên thư mục mà Glyx cũ đã dùng; Glyx không tự xoá
Windows Credential Manager   (4) Secret: target "Glyx/<plugin>/<widget id>/<field>"
```

Quy tắc phân loại một setting mới:

1. Người khác dùng config của tôi có muốn nhận giá trị này không? Có → (1). Không → (2).
2. Lộ ra thì có hại không (token, mật khẩu, cookie)? Có → (4), bất kể câu 1.
3. Plugin tự sinh ra trong lúc chạy (cache, đã đọc, lịch sử)? → (3).

Ví dụ: `theme.accent` → (1). Autostart → (2), vì import config của người khác không được bật autostart trên máy mình. `shortcut` → (1), là sở thích, chia sẻ cũng không sao. `ai.usage.exact` → (2) `grants.json`, vì là đồng ý về quyền.

### 2.1 Thư mục config và thư mục data

(1) và các bản backup là **thư mục config**; (2), (3), `claude-status\` và `plugins\` (plugin cài thêm) là **thư mục data**. Mặc định cả hai là `%APPDATA%\Glyx`. Mỗi thư mục chuyển được riêng ở *Settings › Widget data*, từ ô *glyx.yml* và *Widget data* của sơ đồ (`locations.rs`):

- Thư mục config hợp để trong OneDrive/Dropbox cho nhiều máy dùng chung; thư mục data là của một máy, nên để lại trên máy.
- Chuyển = chép file sang thư mục mới, ghi `%APPDATA%\Glyx\location.json` (`{ "config": ..., "data": ... }`, file duy nhất không bao giờ chuyển), xoá bản cũ, rồi khởi động lại Glyx. Chọn lại mặc định thì bỏ khoá đó; không còn khoá nào thì xoá file.
- Thư mục mới đã có `glyx.yml` (hoặc `data\`/`state\`) thì Glyx không ghi đè mà hỏi có dùng file sẵn có không ("adopt"); khi đó file hiện tại giữ nguyên chỗ cũ. Thư mục có bất cứ thứ gì khác trùng tên với thứ được chuyển (một `backup\` của riêng người dùng ở gốc thư mục đám mây) cũng tính là đã có: không gì của Glyx bị trộn vào đó. Bản chép được ghi hẳn xuống đĩa trước khi bản cũ bị xoá.
- Chuyển thư mục data: Glyx hiện toast trước khi chuyển, ghi xuống đĩa mọi ghi đang gộp, rồi đặt thư mục data **chỉ đọc** (widget-data.md §5.4): từ đó tới lúc khởi động lại, mọi lời ghi (state, `storage.*`, thùng rác, alarm, `prefs.json`, bản chụp backup, `keys.json`, `overlay.json`, `claude-status\`, cài plugin) bị từ chối `READ_ONLY` hoặc bỏ qua, cache chỉ đổi trong bộ nhớ; nên không gì được ghi (hay tạo lại thư mục) ở chỗ cũ sau khi đã chép. Lời ghi bị từ chối trong khoảnh khắc trước khi khởi động lại thì mất. Chuyển lỗi thì thư mục nhận ghi lại như trước.
- Thư mục config đã chọn không còn (ổ rút ra, ổ mạng hay ổ gắn sau khi đăng nhập) thì Glyx hiện thư mục mặc định cho lần chạy đó và báo ở Diagnostics, nhưng không ghi gì vào đó: không tạo `glyx.yml` mẫu, Settings không lưu được (`READ_ONLY`, *your config folder … is not available*), và giá trị riêng của máy này (`device-config.json`) không bị dọn vì những widget thư mục mặc định không có. Khởi động lại Glyx khi thư mục đã về.
- Thư mục **data** đã chọn không còn thì Glyx **không** lặng lẽ ghi vào thư mục mặc định (hai bản sẽ lệch nhau): nó đọc thư mục mặc định nhưng chạy chỉ đọc (nguồn vẫn chạy, cache chỉ trong bộ nhớ; trang ghi state nhận `READ_ONLY`, dải lỗi của widget nói lý do), và một dải dưới thanh tiêu đề hỏi: *Retry* (thư mục đã về thì khởi động lại để dùng nó, chưa về thì báo vẫn chưa có), *Use the default folder* (hỏi lại, rồi bỏ khoá `data` khỏi `location.json`, thư mục mặc định nhận ghi ngay không cần khởi động lại, các widget tải lại), *Run read-only* (ẩn dải cho lần chạy này). *Folders* hiện dòng *Data folder not available: read-only* với *Retry* / *Use default folder* (`data_folder`).
- `glyx --claude-statusline` cũng đọc `location.json` để ghi vào đúng `claude-status\`; khi thư mục data đã chọn không còn, nó không ghi gì.
- `data.bak-<ts>\` (widget-data.md §9.5): *Folders* có dòng *Data from before the upgrade* cho mỗi bản, với *Delete* (`storage_clean` `old-data:<tên>`). Khi một file dữ liệu có `@meta.format` mới hơn bản app hiểu (Glyx đã hạ cấp rồi nâng lại qua bản khác), *Folders* báo *Data from a later version of Glyx* và dòng đó có thêm *Put back…* (`data_restore_old`: chép các file của bản đó đè lên `data\`, rồi khởi động lại).

*Widget data* ở cùng trang liệt kê dữ liệu của từng plugin theo loại (của bạn, theo widget, dấu và vị trí, bộ nhớ đệm, khoá khác), mỗi phần xoá hay reset riêng, cùng thùng rác (khôi phục widget đã bỏ trong 7 ngày) và nút xoá bộ nhớ đệm của mọi widget (docs/widget-data.md §8.7). Dòng *Move your data* có *Export…* (gói `.glyx.json`: dữ liệu của bạn, tuỳ chọn kèm vị trí và dấu, cùng glyx.yml nguyên văn; không bao giờ cache, secret, `state\`) và *Import…* (chọn file, đi cùng đường với file thả lên cửa sổ). Mỗi dòng *Your data* có *Export…* (gói chỉ dòng đó, không kèm glyx.yml), *Merge…* (khoá theo mẫu như list To-do: gộp vào dòng khác cùng state hoặc đổi tên) và *Delete…*.

Backup config kèm dữ liệu: mỗi lần Settings hay import ghi glyx.yml, nếu có khoá `kind: "user"` đổi rev kể từ lần chụp trước thì Glyx chụp dữ liệu của bạn vào `backup\data\<ts>.<máy>.json` (id ngẫu nhiên của máy này: Restore chỉ ghép backup config với bản chụp của chính máy đang khôi phục, không bao giờ của máy khác dùng chung thư mục config) (quá 5 MB thì chỉ ghi plugin đổi, trỏ `base` về bản trước; tối đa 16 bản nối nhau, rồi lại một bản đầy đủ). Công tắc *Back up your data with the config* (nhóm *Config backups*, mặc định bật, lưu ở `state\prefs.json` `backupData`) tắt việc này vì thư mục config có thể được đồng bộ; bỏ chọn thì hỏi có xoá các bản chụp máy này đã để ở đó không (*Clean up › Data backups from this computer* cũng xoá được, chỉ bản của máy này); backup config làm trong lúc tắt mà dữ liệu đã đổi thì không đi với bản chụp nào (`state\backups.json` `gaps`, của riêng máy này), và chú thích *Widget data* chỉ nói dữ liệu được backup khi công tắc bật. *Restore* hỏi *Restore your data from then too?* (*Config and data* / *Config only*) kèm số đếm khi bản chụp đi cùng có gì để trả lại: dữ liệu chung được gộp, không thay; dữ liệu riêng của widget chỉ trả cho widget của backup mà máy này không còn. Bản chụp thiếu hay hỏng không chặn việc khôi phục config: Restore hỏi như *Config only* và nói dữ liệu lúc đó không khôi phục được. Widget mà backup không có vào thùng rác; widget của backup đang nằm trong thùng rác quay lại cùng dữ liệu của nó (chỉ những gì nó mang vào thùng rác, không lấy thêm từ bản chụp).

Import: gói `.glyx.json` được nhận ra theo nội dung (`"format": "glyx-bundle"`), cả khi đến qua `glyx://import` link, và không bao giờ bị đọc như một mẫu. Tệp có `format` khác (ví dụ bản chụp `backup\data\<ts>.json`, `glyx-data`) bị từ chối kèm lời chỉ sang Restore. *Merge…* chỉ có ở dòng mà widget đã báo đang dùng hay không dùng, và từ chối khi hai dòng giữ hai value khác nhau (chỉ một được ở lại) hay khi một dòng còn dữ liệu nhập đang chờ widget.

*Clean up* cho xoá: backup config cũ (giữ bản mới nhất; bản backup settings của Claude Code thì giữ), file trạng thái của phiên Claude Code đã nghỉ quá một ngày, và cache WebView2 (`clear_all_browsing_data`, không plugin nào dùng `localStorage`).

> Sửa mâu thuẫn trong DESIGN.md §5: ví dụ ở đó có `window.position` / `window.size` trong `glyx.yml`, trong khi §6 để ở `state/window.json`. Chốt theo §6: bỏ hai field này khỏi file.

---

## 3. Schema `glyx.yml`

### 3.1 Phần app

Các khoá host đọc (`config.rs` `Config`):

```yaml
theme:
  skin: glyx                  # glyx | paper | ocean | nasa | aurora | neon | liquid | lofi | mecha | project | hextech | mochi | nature | tet | phosphor (docs/themes.md), hay <gói>/<id>; glyx thì không ghi
  motion: full                # full | reduced | off: cảnh sau dashboard chuyển động, đứng yên, hay không có; full thì không ghi
  speed: normal               # relaxed | normal | snappy: bảng, menu và nút của Glyx chuyển động nhanh hay chậm; normal thì không ghi
  preset: dark                # dark | light | system | time (sáng từ bình minh tới hết chiều, tối từ hoàng hôn); skin chỉ có một scheme thì bỏ qua
  accent: "#7aa2f7"

window:
  mode: normal                # normal | top | widget | tray
  opacity: 1.0                # 0.2–1.0
  backdrop: auto              # auto hay none (= trong, nhìn rõ desktop) | blur | mica | acrylic: làm mờ thứ nằm sau; Mica/Acrylic thành màu đặc khi cửa sổ không focus
  frames: fade                # fade | keep: viền thẻ, mép cửa sổ và bóng thẻ mờ theo opacity, hoặc giữ như skin vẽ; fade không được ghi ra
  desktop: cards              # cards | window: ghim xuống màn hình nền (mode: widget) thì chỉ các thẻ nằm trên hình nền (cửa sổ không nền, không backdrop, không ảnh nền) hay giữ cả nền cửa sổ như các mode khác; cards thì không ghi

label:                        # DESIGN §13.1
  tray: glyx.weather
  pills:
    - glyx.system#cpu                          # chỉ nguồn
    - { source: glyx.weather, detail: minimal } # hay nguồn kèm mức chi tiết riêng của pill này
    - { source: "@smart", from: [glyx.claude-code, glyx.timer] } # pill thông minh: mỗi lúc hiện nguồn đáng xem nhất (DESIGN §13.1)
  overlay:
    corner: bottom-right      # top-left | top-right | bottom-left | bottom-right
    detail: full              # minimal | compact | full | hover (file cũ ghi `notes: show | hover | hide`, vẫn đọc được)

pages: [ ... ]                # §3.2

pet:                          # docs/extension-kinds.md §4: pet sống trên dashboard; không ghi = không có (`companion:` của file cũ được đọc thành `pet:`)
  plugin: cleon.beagle        # gói mang nó (`contributes.pets`)
  config: { ... }             # option của nó; key nằm ở Credential Manager (`@pet`)
  hidden: false               # tắt, giữ option

assistant:                    # docs/assistant.md: trợ lý trong ngăn bên phải (✦, Ctrl+J); không ghi = không có
  plugin: glyx.assistant      # gói mang `contributes.assistants`
  config: { provider: anthropic }   # key nằm ở Credential Manager (`@assistant`), không ở đây
  share: [weather-1]          # id các widget mà trợ lý được đọc tóm tắt (quyền `share`), tắt hết tới khi bật ở Settings › Assistant
  hidden: false               # tắt, giữ option

services:                     # docs/extension-kinds.md §5: plugin chạy nền, không thẻ; mỗi gói có `contributes.services` một mục
  - plugin: glyx.status
    config: { ... }
    hidden: false

apps:                         # docs/extension-kinds.md §3.6: option của mini app mở khi không có thẻ nào của nó, theo gói
  glyx.calendar: { config: { ... } }

moments:                      # docs/moments.md: mỗi moment từ giờ của nó tới moment sau
  - name: Night
    at: "21:00"               # HH:MM
    days: every               # every | weekdays | weekend | [mon, …, sun]
    page: Night               # trang mở khi moment bắt đầu; không ghi = giữ trang đang mở
    theme: { skin: lofi }     # skin, preset, accent; đè lên theme của app, dưới skin riêng của trang
```

Những gì **không** thêm vào file: autostart, vị trí cửa sổ, kích thước (→ `state/`). Font tuỳ chỉnh: để sau, chưa có nhu cầu thật.

**Dự kiến, chưa làm (host không đọc, cũng không cảnh báo):** dòng `# yaml-language-server: $schema=…` và `glyx.schema.json` (§3.5); `version: 1` để migrate theo số (hiện file cũ được nhận ra theo nội dung: `config.rs` `columns_to_grid` đổi cột sang lưới, `migrate` đổi plugin đã nghỉ); `general.shortcut` (phím tắt cứng trong `window.rs`: Ctrl+Alt+G, Ctrl+Shift+G), `general.language` (shell và widget theo ngôn ngữ hệ thống), `general.pauseWhenHidden`; `theme.density` và `theme.radius` (mật độ chỉ có ở từng widget, `style.density`, §3.6). Ý định cho `version`: vắng mặt là `1`; khi schema đổi không tương thích, host migrate `n → n+1` trong bộ nhớ và chỉ ghi lại file khi user lưu từ UI.

### 3.2 Phần widget

Mỗi widget có hai nhóm field, tách bạch:

```yaml
- plugin: glyx.rss
  # --- Nhóm host: mọi widget đều có, host hiểu và xử lý ---
  id: tech-news               # định danh ổn định (§3.3)
  title: Tech news            # mặc định: manifest.name
  refresh: 15m                # mặc định: manifest.refresh.default; luôn >= manifest.refresh.min
  x: 6                        # ô bắt đầu trên lưới 24 ô của trang (0–23; tới 35 hoặc 47 khi trang có `grid`); không ghi = chỗ đầu tiên vừa (§3.6)
  y: 0                        # hàng; không ghi = được xếp theo thứ tự danh sách vào chỗ cao nhất còn vừa
  cols: 12                    # rộng, số ô trên 24 (3–24, không hẹp hơn `size.min` của plugin); không ghi = cỡ mặc định của plugin
  rows: 8                     # cao, số hàng của lưới (2–60); không ghi = co theo nội dung (§3.6)
  fixed: true                 # cỡ do người dùng chọn: Smart layout giữ nguyên, chỉ dời chỗ; không ghi = Auto
  variant: grid               # kiểu hiển thị, một key của manifest.variants (§4.4)
  style:                      # giao diện riêng (§3.6)
    accent: "#e0af68"
  hidden: false               # tạm tắt widget mà không xoá khỏi file (không dựng iframe); More › Turn off trong drawer, Turn on trong Edit layout
  # --- Nhóm plugin: chỉ plugin hiểu, validate theo manifest.config ---
  config:
    limit: 12
    feeds: [https://hnrss.org/frontpage]
```

Host không bao giờ nhét key của mình vào `config`, và plugin không đọc được nhóm host ngoài `title` (qua `host.config()` → `{ ...config }`, như hiện tại).

### 3.3 Widget id ổn định

Hiện instance id là vị trí (`p0c1w2`). Kéo thả trong Settings sẽ làm id đổi, kéo theo: secret mất liên kết, `label.pills` trỏ sai, trạng thái riêng của widget lẫn lộn. Quy tắc mới:

- Widget có `id` → instance id = `id`.
- Không có `id` → host tự sinh `<plugin-short>-<n>` (ví dụ `rss-1`) **trong bộ nhớ**, theo thứ tự xuất hiện. Đủ ổn định cho file viết tay.
- Lần đầu UI ghi một widget (thêm mới, sửa, kéo thả), UI ghi luôn `id` vào file. Từ đó id cố định dù widget bị di chuyển.
- Secret và các tham chiếu luôn dùng id đã ghi trong file. Widget cần secret mà chưa có `id` trong file → UI ghi `id` trước khi lưu secret.

### 3.4 Biến môi trường

Chuỗi trong `config` có thể là `${env:NAME}`: host thay bằng biến môi trường lúc resolve, không ghi giá trị ra đâu. Dùng cho người tự viết file mà không muốn đưa token vào YAML. Chỉ áp dụng cho field kiểu `secret` và `string`; URL không nhận, để allowlist `$config.*` (DESIGN §4.3) không bị điều khiển gián tiếp. Chỉ người dùng đưa `${env:` vào được: `host.config.patch`, `actions.choose` và `host.addCard` của widget có `${env:` ở bất cứ đâu bị từ chối (`PERMISSION_DENIED`), và host bỏ `${env:` khỏi default, preset và giá trị gợi ý trong manifest (`Manifest::prepare`), nếu không một widget tự ghi `${env:GITHUB_TOKEN}` vào tuỳ chọn `string` của nó rồi đọc lại được.

### 3.5 JSON Schema

> **Chưa làm.** Host chưa sinh file này, `sample.glyx.yml` không có dòng modeline; phần dưới là thiết kế.

Host sinh `glyx.schema.json` từ struct Rust (`schemars`) và ghép thêm schema `config` của từng plugin đã cài (`if plugin = X then config = ...`). Ghi ra `%APPDATA%\Glyx\glyx.schema.json` mỗi khi danh sách plugin đổi, và file mẫu có dòng `# yaml-language-server: $schema=./glyx.schema.json`. Mở `glyx.yml` bằng VS Code là có autocomplete và gạch đỏ, không cần thêm gì.

### 3.6 Giao diện và bố cục của từng widget

Các field thuộc nhóm host (không nằm trong `config`), nên plugin nào cũng có, kể cả plugin bên thứ ba không viết thêm gì.

```yaml
pages:
  - name: Home
    mode: fit                 # dynamic (mặc định, cao tuỳ widget, có cuộn) | fit (đúng một màn hình)
    grid: 48                  # số cột của lưới: 24 (mặc định) | 36 | 48, cho màn hình lớn (docs/grid.md §7)
    theme: { skin: neon }     # mới: skin của trang này thay cho skin của app (chuột phải vào tab)
    widgets:                  # theo thứ tự đọc
      - plugin: glyx.clock
        variant: analog       # mặc định: variant đầu tiên của manifest
        x: 0
        y: 0
        cols: 6
        rows: 6
        fixed: true
        style:
          accent: "#e0af68"   # màu nhấn riêng; không ghi = màu của app
          background: tinted  # card (mặc định) | plain (trong suốt, không viền) | tinted (nền pha màu nhấn)
          header: false       # ẩn thanh tiêu đề; trỏ chuột vào widget mới hiện
          density: compact    # comfortable (mặc định) | compact
          fontSize: large     # small | medium (mặc định) | large
```

**Lưới tự do** ([ui/free-grid-layout.md](ui/free-grid-layout.md)).
- Mỗi trang là một lưới 24 ô ngang (hoặc 36, 48: `grid` của trang, docs/grid.md §7), hàng 29 px trở lên, giữ tỉ lệ với ô (docs/grid.md §2.3), gap 14 px; widget là `x`, `y`, `cols`, `rows` trên lưới đó. Không còn cột trang, `span` hay `alignBottoms`.
- Widget không bao giờ chồng nhau: widget ghi chỗ đè lên widget trước đó thì bị đẩy xuống, và widget trôi lên khi phía trên còn trống. Widget thiếu `y` được đặt, theo thứ tự danh sách, vào chỗ cao nhất vừa với nó (từ `x` của nó nếu có). Nhờ vậy file viết tay hay widget import không cần toạ độ.
- `x + cols` quá số cột của trang thì widget được dời sang trái, kèm cảnh báo.
- Cửa sổ hẹp tới mức widget 6 ô còn dưới 220 px thì mọi widget xếp chồng theo thứ tự đọc; trang 36 hay 48 cột thì trước đó tạm hiện theo 24 cột.
- Bấm logo Glyx trên thanh tiêu đề (`title-bar.js watchLogo`) để về trang đầu của profile đang xem, cuộn lên đầu trang. Mini app hay lưới Mini apps đang hiện lùi ra sau (app vẫn mở ở tab của nó), Gallery và Widget lab đóng lại. Không có tác dụng khi đang sửa layout. Giữ và kéo logo vẫn dời cửa sổ.
- Thanh tiêu đề ở cửa sổ hẹp (tới 360 px, bề rộng nhỏ nhất): dưới 600 px *Refresh all* (F5) và *Full screen* (F11) rời thanh, logo mất chữ; dưới 440 px logo ẩn và tên profile bị cắt ngắn; dưới 400 px *Minimize* ẩn (thanh tác vụ làm việc đó). *Close* luôn nằm trong cửa sổ. Khi đang ở một mini app, tab của nó giữ chỗ và được cuộn vào tầm nhìn; tab của các trang nhường chỗ, và dưới 440 px nút profile chỉ hiện ở dashboard.
- Trang `fit`: Smart layout tự xếp lại (không ghi file) khi mở trang, khi đổi cỡ cửa sổ và khi nội dung đổi, để trang luôn đúng một màn hình.

**Chiều cao (`rows`).**
- Không ghi `rows` (hay `height`): widget lấy số hàng ít nhất chứa được nội dung (`host.resize()`), làm tròn lên theo hàng.
- Có số (2–60): widget cao đúng chừng đó hàng, iframe lấp đầy và không bao giờ cuộn. Smart layout và Fit ghi `rows` cho cả widget Auto, theo cỡ chúng chọn.
- `height` px cũ vẫn đọc được, quy ra số hàng gần nhất; lưu lại thì thành `rows`. `width` px cũ cũng vậy, quy ra `cols`.
- Trên dashboard, kéo mép dưới để đặt số hàng (bước một hàng, 43 px ở cửa sổ 1280, hút về chiều cao gần nhất mà widget có bố cục ở bề rộng đó, ví dụ 4 hoặc 8 chứ không 6; widget không khai báo cỡ thì về bậc 2, 4, 8, 16; Alt, hay giữ yên chuột 2 giây trong lúc kéo, để kéo tự do). Mép thẻ đi theo chuột từng px; khung nét đứt kèm nhãn cỡ (ví dụ "6×4 · small", hay "fits its content" khi đúng chiều cao nội dung) cho biết thả ra sẽ hút về đâu, và thả giữa chừng thì mép trượt về đó. Widget thành *Fixed*, các widget quanh nó dời ít nhất có thể (Smart layout, bậc giữ chỗ). Double-click mép dưới để về *Auto*. Khi mép đang ở cỡ khác cỡ sẽ hút về, khung hiện gợi ý; giữ yên thì một đường chạy vòng quanh khung và khép kín lúc đủ 2 giây (`hold-free.js`).
- Nút ⤢ cạnh nút thu nhỏ trên thanh tiêu đề của app, hoặc phím F11 (`title-bar.js`, lệnh `window_action` `fullscreen`): cả cửa sổ Glyx phủ toàn màn hình. F11 xoay vòng ba mức: cửa sổ thường → *full* (thanh tiêu đề vẫn hiện, bỏ nút thu nhỏ và nút đóng) → *max* (ẩn cả thanh tiêu đề) → cửa sổ thường. Ở *max*, thanh tiêu đề trượt xuống khi đưa chuột lên mép trên màn hình (hay khi bàn phím đưa focus vào nó, hay khi một menu của nó đang mở). Nút ⤡, hoặc Esc khi không có menu, hộp thoại hay mini app nào đang mở, về thẳng cửa sổ thường từ cả hai mức. Khi toàn màn hình, kéo thanh tiêu đề hay logo không dời cửa sổ: chỉ lệch vài pixel là Windows không còn coi nó là toàn màn hình và để thanh tác vụ đè lên phần đáy. Không lưu; ẩn ở chế độ tray. Ngoài toàn màn hình thanh tiêu đề luôn hiện (khi ghim lên desktop, `window.mode: widget`, là một thẻ riêng), trừ khi bật *Auto-hide the title bar* trong menu ⋯ hay bằng Shift+F11 (`window.autoHideTitle: true`, lưu trong glyx.yml): khi đó ở mọi chế độ trừ popup của khay, nó nằm đè lên trang như ở *max*, và hiện xuống khi đưa chuột lên mép trên của cửa sổ (dải 10 px, vì cửa sổ ít khi nằm sát mép màn hình). Các nút của cửa sổ (⤢, thu nhỏ, đóng) lúc đó vẫn hiện ở góc trên bên phải, nhỏ lại (30×24 px mỗi nút), trong một dải 24 px dành riêng cho chúng (`--ctl-strip`, `placeButtons`; lề trên của trang lấn 12 px vào dải, `--ctl-tuck`, nên nút nằm giữa mép cửa sổ và hàng thẻ đầu) để không che nút của thẻ hay mini app; đưa chuột lên chúng không kéo thanh tiêu đề xuống. Khi thanh hiện xuống, nó chạy hết bề ngang dưới chúng, còn chúng cao lên bằng thanh, trên nền của thanh, mỗi nút giữ nguyên cột để không nút nào trượt vào dưới con trỏ; đi từ thanh sang chúng thì thanh ở lại (`.bar-held`, `watchButtons`). Khi thanh tiêu đề ẩn, mini app, lưới Mini apps, Gallery và Widget lab cũng lấy luôn chỗ của nó (tới dải của các nút, nếu có), và nó trượt xuống đè lên chúng. Hai phím này chạy cả khi con trỏ đang ở trong một thẻ hay một mini app (host bắt phím: `webview_menu.rs`, sự kiện `glyx:bar-key`). Menu chuột phải của trang (ở chỗ trống) có chế độ cửa sổ như menu ⋯ (*Keep on top of other apps*, *Pin to desktop*, *Unpin from the desktop*), nên đổi chế độ được cả khi thanh tiêu đề đang ẩn.
- Nút ⤡ trên thanh tiêu đề của widget (`main.js toggleFocus`, *Focus*): cửa sổ thu lại vừa khít widget đó, widget giữ nguyên cỡ (px, số ô, số hàng) nên plugin giữ bố cục; thanh tiêu đề của app và các widget khác ẩn đi, kéo thanh tiêu đề của widget để dời cửa sổ. Nút ⤢ hoặc Esc trả cửa sổ về cỡ, chỗ (và trạng thái phóng to) cũ; Esc đang đóng một thứ nằm trên widget (menu, panel của nó, hộp thoại) thì chỉ đóng thứ đó. Focus không lưu vào `glyx.yml`; trong lúc đó trang không được xếp lại, và trang vẽ lại (đổi config) thì thoát Focus trước.
- *Toàn màn hình* cho một widget (`focus.js fillScreen`; menu chuột phải của mọi widget, hay hành động có `fullscreen: true` như ở glyx.scene): cửa sổ phủ màn hình như F11 và thẻ phủ kín cửa sổ, vẫn là trang đó, không tải lại (`body.focus-full`, context có `focused`). Thanh tiêu đề của thẻ hiện vài giây lúc đầu rồi ẩn, đưa chuột lên mép trên thì hiện lại. Esc (cả khi đang ở trong trang của widget, trừ lúc gõ trong ô nhập), F11 hay chính nút đó quay về; trước đó đã toàn màn hình thì cửa sổ giữ nguyên toàn màn hình. Trong popup của khay, thẻ chỉ phủ kín popup. Không lưu.
- Trên dashboard, kéo **thanh tiêu đề** để dời widget (`main.js dragToMove`). Chỉ khi chuột đi quá 6 px mới tính là kéo, và các nút trên thanh tiêu đề không bắt đầu kéo.
  - Trong lúc kéo, khung nét đứt đi theo chuột; mép trái hút vào ¼ ⅓ ½ ⅔ ¾ trang và mép các widget khác (Alt để kéo tự do). Trang xem trước ngay kết quả nếu thả ở đó: widget đang kéo (mờ) nằm ở chỗ mới, các widget khác trượt tới chỗ của chúng; widget nằm đúng chỗ khung nét đứt, thẻ đang ở đó bị đẩy xuống như ở trang thường; trang Fit screen giữ nguyên như thế nếu vẫn vừa màn hình, chỉ khi tràn mới được Smart layout xếp lại, các widget dời ít nhất có thể như khi đổi cỡ. Một widget Fixed hẹp hơn cột (thẻ 3×2 trong cột 6 ô) đứng một mình được, ô bên cạnh để trống, chứ không bị trả về chỗ cũ. Thả thì lưu đúng như đang thấy. Esc huỷ, mọi thứ trượt về chỗ cũ.
  - **Tràn màn hình trên trang Fit screen:** kéo dời hay đổi cỡ mà làm trang dài quá một màn hình thì khi thả, Glyx hỏi *Let it scroll* hay *Keep one screen* (`main.js askScroll`). *Let it scroll*: trang chuyển sang `dynamic` (bỏ `mode` khỏi trang, cùng một lần ghi với vị trí), mọi widget nằm đúng chỗ, trang cuộn được; Undo trả cả vị trí lẫn `mode: fit`. *Keep one screen*: như trước, Smart layout dồn các widget quanh nó cho vừa. Esc hay bấm ra ngoài: không đổi gì.
  - **Trang `dynamic`:** widget đặt đúng chỗ thả, các widget bị đè dời xuống, các widget khác trôi lên như trong Edit layout.
  - **Trang `fit`:** chỗ thả là thứ tự đọc mới. Thả lên chỗ của widget khác thì đứng trước widget đó nếu kéo lên, đứng sau nếu kéo xuống. Smart layout xếp lại trang và vị trí được ghi vào file.
  - Lưu ngay khi thả. Thông báo có nút *Undo* (6 giây, rê chuột vào thì giữ lại) đưa mọi widget của trang về chỗ cũ. Đổi cỡ bằng mép dưới cũng có *Undo*.
  - Không kéo được khi cửa sổ gắn lên desktop (`window.mode: widget`), hay khi trang xếp một cột (tray, cửa sổ hẹp). Gộp stack, chuyển trang hay xếp cả trang thì vẫn làm trong Edit layout.

**Auto và Fixed (`fixed`).**
- *Auto* (mặc định): ✦ Smart layout và ⇕ Fit được chọn cỡ cho widget. Cỡ chúng chọn được ghi vào `rows`/`cols` và dashboard hiện đúng cỡ đó; widget vẫn là Auto, nên lần sau Smart layout chọn lại được. Widget Auto chưa có `rows` thì cao vừa nội dung, đo bằng lệnh `measure` của SDK.
- *Fixed*: cỡ là của người dùng; kéo dời hay đổi cỡ widget khác thì widget Fixed giữ nguyên cỡ, chỉ dời chỗ. ✦ Smart layout và ⇕ Fit thì xếp lại cả trang và bỏ Fixed. Chọn một cỡ trong drawer, kéo mép thẻ trong Edit layout hay mép dưới trên dashboard đều làm widget thành Fixed.
- ⇕ *Fit* (Edit layout): trang lấp đầy đúng một màn hình, không còn khoảng trống và không cuộn. Smart layout cũ (theo nội dung) xếp mọi widget trong số hàng của màn hình (cỡ Fixed cũ không được giữ), rồi mỗi widget giãn xuống và sang phải vào chỗ trống quanh nó, trong giới hạn của plugin (plugin có `shapes` chỉ lấy một trong các shape đó). Mọi widget thành Auto ở cỡ mới. Không xếp vừa một màn hình thì báo và không đổi gì. Một lần Undo trả lại tất cả.

**Chuyển file cũ.** File viết theo cột (`pages[].columns[].widgets[]`) được chuyển một lần khi app mở (`settings::upgrade_file`, `config::columns_to_grid`), sau khi sao lưu như mọi lần ghi:
- Widget giữ thứ tự (cột trái trước, trên xuống), `x` = ô bắt đầu của cột (tính như dashboard cũ: S/M/L = 6/8/10 ô, Fill chia phần còn lại, số px cũ quy ra ô), `cols` = `cols` của nó, hoặc độ rộng cột, hoặc các cột nó `span`.
- Widget có `rows`, `height`, `cols` hay `width` do người dùng đặt thì `fixed: true`.
- Không ghi `y`: lần vẽ đầu các widget tự xếp như trên. `alignBottoms` bị bỏ.
- File import (template) viết theo cột cũng được chuyển như vậy trước khi so và áp dụng.

**Style.**
- `accent` đổi `--accent` / `--accent-soft` của card và của iframe.
- `density` đặt `html[data-density]` trong iframe. `glyx-sdk.css` có sẵn bản thu gọn cho `.list`, `.kv`, `.meter`.
- `fontSize` phóng to/thu nhỏ cả trang plugin (`zoom` 0.9 / 1 / 1.15).
- Shell gửi các giá trị này xuống iframe trong event `theme`, nên đổi style không cần nạp lại widget.

**Variant.**
- Shell gửi event `context` `{ variant, fixed }` trước refresh đầu tiên.
- SDK đặt `html[data-variant]` (để variant có thể chỉ là CSS) và `host.variant` (để plugin rẽ nhánh trong JS).
- Đổi variant thì nạp lại iframe.

Lỗi ở `variant`, `height`, `rows`, `cols`, `width` hay `style` là lỗi cấp widget (§5.1): chỉ widget đó bị chặn.

---

## 4. Schema config của plugin (manifest)

Mở rộng `manifest.config` hiện có (DESIGN §4.2). Thứ tự key trong manifest = thứ tự hiện trên form.

### 4.1 Kiểu

| `type` | Giá trị | Control trên form | Thuộc tính riêng |
|---|---|---|---|
| `string` | chuỗi | text input | `placeholder`, `maxLength`, `multiline`, `suggest`, `choices` (`pattern`: dự kiến, chưa làm, host không kiểm) |
| `number` | số | number input (slider khi có cả `min` và `max`: dự kiến, chưa làm) | `min`, `max`, `step`, `unit` |
| `boolean` | bool | switch | |
| `enum` | một giá trị | segmented (≤ 4) / dropdown | `values`, `labels` |
| `enum[]` | nhiều giá trị | checkbox group | `values`, `labels` |
| `string[]` | mảng chuỗi | danh sách thêm/xoá/kéo | `maxItems`, `suggest`, `choices` (cho từng dòng) |
| `url` / `url[]` | http(s) URL | như string / string[], kiểm tra URL | `schemes` (mặc định `["https","http"]`), `suggest`, `choices` |
| `duration` | `30s`, `5m`… | input + gợi ý | `min` |
| `color` | `#rrggbb` | color picker | |
| `timezone` | IANA tz | combobox có tìm kiếm | |
| `secret` | chuỗi | password input, không bao giờ hiện lại giá trị | §6 |
| `list` | mảng object | tối đa 3 field ngắn: mỗi mục một dòng dưới hàng tên cột; nhiều hơn: mỗi mục một dòng tóm tắt, bấm để mở form con. Kéo tay nắm ⠿ (hoặc phím mũi tên) để sắp thứ tự; phần trong ngoặc của `label` (ví dụ gợi ý) hiện dưới danh sách | **`item`**: map field → spec (bắt buộc) |

`list` hiện chưa có `item` (clock `zones`, monitor `targets`), nên form không biết dựng gì. Bắt buộc khai `item`:

```json
"targets": {
  "type": "list",
  "label": "Targets",
  "default": [],
  "item": {
    "name": { "type": "string", "label": "Name" },
    "url":  { "type": "url", "label": "URL", "required": true }
  }
}
```

### 4.2 Thuộc tính chung

| Thuộc tính | Ý nghĩa |
|---|---|
| `label` | Nhãn trên form. Có thể là object `{ "en": "...", "vi": "..." }` |
| `description` | Dòng chú thích nhỏ dưới control |
| `default` | Giá trị mặc định; không có thì field là "trống" |
| `required` | Trống thì widget ở trạng thái *needs setup* (§5.3), không gọi `onRefresh` |
| `group` | Tên nhóm; các field cùng nhóm nằm trong một khối có tiêu đề. Có thể là `{ "en", "vi" }`, nhóm theo chữ tiếng Anh nên mọi field của một nhóm phải cùng chữ `en` |
| `advanced` | Ẩn sau "Show advanced" |
| `deprecated` | `true`: không còn trên form; giá trị một file cũ có vẫn hợp lệ và giữ nguyên. Dành cho option plugin đã bỏ sau một bản phát hành |
| `retired` | (chỉ `enum`) các giá trị vẫn hợp lệ trong file nhưng không còn hiện trên form, trừ khi widget đang dùng một trong số đó. Dành cho lựa chọn plugin đã bỏ sau một bản phát hành |
| `device` | `true`: giá trị ở riêng từng máy (ổ đĩa, thành phố), nằm trong `state\device-config.json` theo id widget và phủ lên glyx.yml khi nạp config, nên dashboard chia sẻ qua sync không mang nó sang máy khác (docs/sync.md §6.4). Option nào khác cũng được người dùng chọn như vậy ở ô *Only on this computer* dưới phần option |
| `when` | Chỉ hiện khi field khác có giá trị, ví dụ `{ "units": "fahrenheit" }`. Mảng nghĩa là một trong các giá trị, ví dụ `{ "source": ["all", "topic"] }`. Chỉ hỗ trợ so bằng, không có biểu thức |

`suggest` (chỉ `string`) cho ô gợi ý khi gõ. Hiện có một loại, `"place"`: từ chữ thứ hai, app hỏi geocoding của Open-Meteo và hiện tối đa 8 nơi khớp dưới ô (tên, tỉnh, nước, theo ngôn ngữ của máy). Chọn một nơi (chuột, hoặc ↑↓ rồi Enter) thì điền tên nơi đó vào ô và toạ độ vào hai option `latitude`, `longitude` của widget nếu có. Gõ tay một tên mới thì hai option ấy được xoá, vì chúng thuộc về nơi chọn trước. Yêu cầu đi bằng `plugin_call` `fetch` dưới danh nghĩa widget đang được chỉnh (`src/place-suggest.js`), nên chỉ widget có `geocoding-api.open-meteo.com` trong `net` mới có gợi ý; còn lại ô là chữ thường. `form.js` không tự gọi mạng: app đưa hàm gợi ý vào `renderForm` (tham số `suggest`). Weather, Weather scene và Air quality dùng nó cho `location`.

Loại thứ hai, `"feed"`, cho ô địa chỉ feed (`url`, `url[]`): gõ địa chỉ một trang (`theverge.com`, `https://vnexpress.net`) thì sau khi ngừng gõ một chút, app đọc trang đó và gợi ý các feed nó liên kết bằng `<link rel="alternate" type="application/rss+xml">` (cả Atom, RDF, JSON Feed); địa chỉ gõ vào đã là feed thì không gợi ý gì; trang không link feed nào thì thử các chỗ quen thuộc (`/feed`, `/rss`, `/feed.xml`, `/rss.xml`, `/atom.xml`, `/index.xml`). Trong lúc tìm, dưới ô hiện *Đang tìm feed trên …*; không thấy hoặc không mở được trang thì cũng nói vậy. Trang do app đọc (lệnh `feed_find`, `src-tauri/src/feed_find.rs`), không phải widget: widget chỉ được gọi tới host của các URL trong option của nó, và feed được chọn trở thành một URL như thế. Như khi nhập một import, app chỉ đọc trang HTTPS công khai, không đọc địa chỉ trong mạng LAN. RSS dùng nó cho `feeds`.

Loại thứ ba, `"status"`, cho ô địa chỉ trang trạng thái (`url`, `url[]`): gõ tên hay trang web của một công ty (`Zoom`, `zoom.us`) thì sau khi ngừng gõ, app hỏi cùng lúc những chỗ các trang này thường nằm (`status.<trang>`, `<tên>status.com`, `www.<tên>status.com`, `status.<tên>.com`, `.io`, `.ai`, `<tên>.statuspage.io`) xem có bản tóm tắt Atlassian Statuspage hay incident.io (`/api/v2/summary.json`) không, rồi gợi ý mỗi trang tìm được một lần, đặt tên theo tên trang tự đặt, bỏ chữ "Status" quanh nó, ở địa chỉ cuối cùng trang trả lời (status.zoom.us chuyển sang www.zoomstatus.com: gợi ý địa chỉ sau, để widget gọi tới không qua chuyển hướng). Trong lúc tìm, dưới ô hiện *Đang tìm trang trạng thái của …*; không thấy thì cũng nói vậy. App hỏi (lệnh `status_find`, `src-tauri/src/status_find.rs`), chỉ HTTPS công khai, như `"feed"`. Service status dùng nó cho `custom`.

Loại thứ tư, `"server"`, cho ô địa chỉ máy chủ (`url`, kể cả field trong item của một `list`): ô trống vừa được bấm vào là app gợi ý các máy chủ web trên máy này (các cổng máy đang nghe có trả lời HTTP, đặt tên theo thư mục dự án hoặc chương trình, `http://localhost:5173`) và trong mạng (các thiết bị đã có trong bảng ARP của Windows, cùng /24 với máy này, có cổng 80, 443, 8080, 8443, 5000, 8006, 3000 hoặc 9000 nhận kết nối, đặt tên theo DNS của mạng, không có thì *Router* hoặc hãng sản xuất; không đọc gì từ thiết bị, không quét cả mạng). Mỗi phút app tìm nhiều nhất một lần (lệnh `server_find`, `src-tauri/src/server_find.rs`); gõ thì lọc trong những gì đã thấy. Địa chỉ gõ không có scheme thì được gợi ý viết đủ: `http://` cho địa chỉ IP, `localhost` hay tên trong mạng nội bộ (`nas.local`), `https://` cho một trang web. Monitor dùng nó cho `url` của các target; chọn xong thì tên target cũng được điền (dưới đây).

`choices` (`string`, `url`, `string[]`, `url[]`) là danh sách giá trị có sẵn, mỗi mục `{ "value", "label", "detail"? }` (`label`, `detail` có thể là `{ "en", "vi" }`). Bấm vào ô trống thì hiện tất cả dưới ô, kèm `detail` và tên trang của giá trị; gõ thì lọc theo tên, `detail` (cả hai ngôn ngữ) và giá trị, không phân biệt dấu và hoa thường. Chọn một mục thì điền `value` vào ô; trong danh sách, mục đã có ở dòng khác không hiện lại. Gợi ý của `suggest` hiện trước các mục khớp của `choices`. Khác `suggest`, `choices` nằm trong manifest nên form tự hiện, cả ở trang cấu hình trên web. Field trong item của một `list` cũng có thể có; khi đó `set` của mục (`{ "name": "GitHub" }`) điền các field khác của item còn trống, nên tên đã gõ tay vẫn giữ. RSS dùng nó cho `feeds`: các feed của danh mục, theo chủ đề. Service status cho `custom`: khoảng 85 trang trạng thái nữa, theo chủ đề (AI, công việc, công cụ lập trình, đám mây, website, thanh toán, game), widget biết tên từng trang. Monitor cho `url` của các target: các dịch vụ quen thuộc và trang Việt Nam, mỗi mục đặt luôn tên target.

### 4.3 Kênh nhãn

Để Settings của widget hiện được "Hiện ở tray / pill" theo từng kênh, manifest khai báo kênh thay vì để trong `description`:

```json
"permissions": { "label": true },
"labels": { "": "CPU + RAM", "cpu": "CPU", "ram": "RAM" }
```

Kênh cũng có thể sinh từ config: khoá `$config.<list>[].<field>` nghĩa là mỗi dòng của list `<list>` (trong config của widget, hoặc default của manifest) là một kênh, tên kênh là giá trị `<field>` của dòng đó. `glyx.markets` dùng `"$config.symbols[].symbol": "Symbol"`, nên mỗi mã có một nhãn riêng: `label.pills: [markets#FPT, markets#VNINDEX]`.

### 4.4 Kiểu hiển thị và mẫu dựng sẵn

```json
"variants": {
  "list":      { "label": "List", "description": "Headlines with a thumbnail" },
  "grid":      { "label": "Grid", "description": "Cards with large images" },
  "headlines": { "label": "Headlines", "description": "Titles only" }
},
"presets": [
  { "name": "Tin Việt Nam", "description": "VnExpress and Tuổi Trẻ", "title": "Tin mới", "variant": "grid",
    "config": { "feeds": ["https://vnexpress.net/rss/tin-moi-nhat.rss", "https://tuoitre.vn/rss/tin-moi-nhat.rss"] } }
]
```

- **`variants`**: thứ tự key là thứ tự hiện trong Settings, và key đầu tiên là mặc định. Mỗi variant cần `label`.
- **`presets`**: mỗi preset là một bộ `title` / `variant` / `style` / `config` đặt sẵn. Có hai chỗ dùng:
  - Mục *Templates* trong drawer: thay `config`, `variant`, `style` và `title` nháp, lưu khi đóng drawer.
  - Hộp *Add widget* (§7.4): thêm widget mới từ preset.
- Host kiểm tra preset lúc nạp plugin: variant phải tồn tại, `config` phải hợp schema. Sai thì hiện cảnh báo cho tác giả plugin.
- **Chữ theo ngôn ngữ:** `label` / `description` của variant, `name` / `description` / `title` của preset, tên kênh trong `labels`, cùng `label` / `options` của `actions` và `label` / `confirm` của `itemActions` có thể là chuỗi hoặc `{ "en": "...", "vi": "..." }`; shell chọn theo ngôn ngữ hệ thống như nhãn của `config`. `title` của preset được lưu vào `glyx.yml` bằng ngôn ngữ lúc thêm widget. Tìm kiếm trong *Add widget* khớp mọi ngôn ngữ của preset. `name` và `description` của chính plugin cũng vậy (từ 2026-12-15): Glyx tiếng Việt ghi *Ghi chú*, tìm "notes" vẫn ra (*Add widget*, Gallery, bảng lệnh).
- Option không còn dùng có thể đánh dấu `"deprecated": "<lý do>"`. Option đó vẫn được validate và plugin vẫn đọc được, nhưng form không hiện nữa. Ví dụ: `layout` của RSS, đã được thay bằng variant.

Built-in hiện có:

| Plugin | Variants | Presets |
|---|---|---|
| glyx.clock | digital, analog, compact | World clock, Asia offices, Desk clock |
| glyx.timer | pomodoro, timer, stopwatch | Pomodoro 25/5, Deep work 50/10, Kitchen timer, Stopwatch |
| glyx.keys | today, week | Key count, Word count, Week of writing, Keys and words |
| glyx.calendar | month, week, day | Holidays (VN), Lịch âm hôm nay |
| glyx.weather | full, week, compact | Hà Nội, TP. Hồ Chí Minh, Hà Nội, 7 days, Đà Nẵng, compact |
| glyx.scene | — | Hà Nội, TP. Hồ Chí Minh |
| glyx.system | bars, graph | — |
| glyx.rss | list, grid, headlines, slides | Tech news, Tin Việt Nam, Thời sự Việt Nam, Chứng khoán, Công nghệ Việt Nam, Thể thao Việt Nam, VnExpress, Vietnam news (English), Developer blogs |
| glyx.hackernews | list, compact | Show HN, Ask HN |
| glyx.markets | list, cards | Crypto, Big tech, Chứng khoán VN, Tỷ giá & vàng |
| glyx.releases | — | Frontend, AI tools |
| glyx.bookmarks | list, grid | — |
| glyx.monitor | — | Public services, Developer services |
| glyx.gold | — | SJC bars, Gold rings |
| glyx.air | — | Hà Nội, TP. Hồ Chí Minh |
| glyx.notes | — | Scratchpad |
| glyx.status | — | AI services, Web developer, Work apps |
| glyx.bank-rates | — | US dollar, Travel in Asia |
| glyx.breaks | — | Stand up every 50 min, Eyes and legs |
| glyx.on-this-day | — | Born on this day, Ngày này năm xưa |
| glyx.picture-of-the-day | — | Astronomy picture, Wikimedia picture |
| glyx.tv | modern, space, wood, silver, mono | — |
| glyx.countdown | — | Tết and holidays (VN), Family dates (lunar), Work week, Exam day |
| glyx.free-games | — | PC games, Every store, Free loot |
| glyx.football | — | Premier League, Vietnam national team, Champions League night |
| cleon.vocab | card, daily, grid, quiz | English A1, English word of the day, English A2 grid, Chinese HSK 1, Chinese HSK 1, traditional, Japanese N5, Japanese N5 self-test, English quick quiz |

Tên preset ghi ở đây là `name` tiếng Anh (hay chuỗi duy nhất) trong manifest.

`glyx.rss` có option `source`: `feeds` (tự nhập URL, mặc định), hoặc lấy từ danh sách báo Việt Nam trong `plugins/glyx.rss/catalog.js`: `all` (tổng hợp tin mới), `category` (theo danh mục: thời sự, kinh doanh, thể thao…), `topic` (theo chủ đề: chứng khoán, bất động sản, bóng đá…), `paper` (một báo); hoặc từ các trang quốc tế (tiếng Anh) cũng trong catalog: `world` (theo chủ đề: công nghệ, tin thế giới, kinh doanh, khoa học, AI, lập trình, thể thao, trò chơi), `site` (một trang: BBC, The Guardian, The Verge…). `papers` lọc chỉ lấy từ một số báo Việt Nam. Domain trong catalog được khai báo sẵn trong `permissions.net`.

Variant *Slides* của RSS hiện từng tin một, ảnh lớn phủ kín, tiêu đề đè lên ảnh, nút ‹ › và một vạch cho mỗi tin, tự chuyển sau 8 giây (grid.md §6). Tin RSS chia trang: `limit` là số tin mỗi trang, `pages` là số trang hiện lúc đầu (mặc định 3). Bộ chuyển trang nằm cả trên và dưới danh sách; còn tin thì trang cuối có *More stories* để mở thêm một trang (số tin vẫn giới hạn bởi những gì feed trả về, thường 20–50 tin mỗi feed). Nút đổi chế độ (List/Grid, refresh, tin đã ẩn) ở thanh trên. Mỗi lần tải, tin chưa thấy ở lần trước (nhớ theo bộ feed, tối đa 400 tin) có chấm màu nhấn và được đếm ở "N new"; bấm vào thì về trang đầu và ẩn bộ đếm, chấm còn tới lần tải sau hoặc khi mở tin. Lần tải đầu của một widget không đánh dấu gì. Mọi trang cao bằng trang cao nhất, nên lật trang không làm các widget bên dưới nhảy. Nút × ở mỗi tin ẩn tin đó (có *Undo*; "N hidden" mở danh sách tin đã ẩn để hiện lại), tin bị ẩn nhường chỗ cho tin tiếp theo. `mute` ẩn tin có từ hoặc cụm từ cho trước, không phân biệt dấu và hoa thường. Tin trùng tiêu đề giữa các báo chỉ giữ bản mới nhất, kèm "+N". Tin đã ẩn và tin đã mở (hiện mờ) lưu trong storage của plugin, dùng chung cho mọi widget RSS, giữ 30 ngày.

Mỗi tin RSS còn có nút đồng hồ (*Read later*) và bookmark (*Save*) cạnh nút ×, hiện khi trỏ chuột hoặc Tab tới, và trong menu chuột phải của tin (ở slide và ticker chỉ có menu). "N saved" và "N to read" ở thanh trên mở danh sách tin đã lưu và tin đọc sau, kể cả tin đã rời feed; mở một tin trong Đọc sau thì nó được đánh dấu đã đọc (✓, xuống cuối) và tự rời danh sách sau 7 ngày. Hai danh sách này là dữ liệu của người dùng: được sao lưu cùng `glyx.yml`, không bao giờ tự hết hạn (widget-data.md §7.1, §12.9). `order: newest | shuffle` (mặc định `newest`): `shuffle` xáo tin theo một hạt giống của widget, giữ nguyên thứ tự qua các lần tải và khởi động lại; nút ⇄ *Reshuffle* ở thanh trên đổi thứ tự mới.

`glyx.hackernews`: bài đã mở hiện mờ ở mọi widget HN (giữ 7 ngày); bookmark ở cuối dòng meta lưu bài, "N saved" ở thanh trên mở danh sách bài đã lưu. `order: feed | shuffle` (mặc định `feed`): `shuffle` chọn ngẫu nhiên trong 30 bài đầu của chuyên mục theo hạt giống của widget, ⇄ *Reshuffle* đổi thứ tự.

`cleon.vocab`: mỗi từ là *đã thuộc* (✓), *đang học* (◐) hoặc *mới*. Thẻ có hai nút ✓ và ◐ ở thanh trên (phím `K`, `L`), menu chuột phải của từ có cả hai; panel *All words* lọc *All · Learning · New · Known*. Từ của ngày chọn từ chưa thuộc (đang học hoặc mới). Với `order: shuffle`, nút ⇄ *Reshuffle* trên thẻ xáo lại và về từ đầu của thứ tự mới.

---

## 5. Validation và báo lỗi

### 5.1 Ba mức

| Mức | Ví dụ | Xử lý |
|---|---|---|
| **File** | YAML hỏng, `window.opacity: 5`, id trùng, skin lạ của một trang (`pages[].theme.skin`) | Giữ config cũ, banner đỏ trên dashboard có dòng/cột, nút *Open glyx.yml*, *Restore last backup* (bản mới nhất đọc được, `settings_backups` `valid`) và *Remove the broken part* khi Glyx tìm được một phần nhỏ nhất mà bỏ đi thì phần còn lại đọc được (`settings/repair.rs` `config_repair_plan`; không đề nghị bỏ cả `pages`, một trang có widget hay cả danh sách widget). Bỏ phần lỗi là một `settings_apply` `remove` như mọi lần lưu: sao lưu trước, kiểm tra revision, hỏi trước khi mất comment |
| **Widget** | `limit: "abc"`, `limit: 500` (max 50), URL sai, plugin không tồn tại | Chỉ widget đó hiện thẻ lỗi: `config.limit: must be ≤ 50`, nút *Fix in settings*. Widget khác chạy bình thường |
| **Cảnh báo** | key lạ trong `config`, `refresh` nhỏ hơn `min` (đã bị nâng lên), `label` trỏ widget không có; giá trị mà bản Glyx này không biết ở `theme.preset`, `theme.skin`, `theme.motion`, `window.mode`, `window.backdrop`, `label.overlay.corner`, `detail` (ví dụ `theme.preset: blue`, hay skin của bản mới hơn): dùng mặc định cho lần chạy này, file giữ nguyên (`config.rs` `defaults_for_unknown`) | Không chặn gì. Hiện trong Settings → Diagnostics và đếm trên icon Settings. Cảnh báo giá trị lạ có nút *Use default* (`issues.fixes`, `Config::warning_paths`): hỏi trước rồi bỏ giá trị đó khỏi file, vì bản Glyx mới hơn trên máy dùng chung file có thể đã ghi nó |

Key lạ trong `config` chỉ là cảnh báo, không xoá: plugin bản mới có thể đã đổi tên field, và xoá âm thầm thì mất dữ liệu của user.

### 5.2 Thứ tự resolve config của một widget

```
manifest default  →  giá trị trong glyx.yml  →  ${env:…}  →  secret từ Credential Manager
        └──────────────── validate theo schema ────────────────┘  →  host.config()
```

Validate ở Rust (một chỗ). Form trong UI validate lại phía client chỉ để báo lỗi tức thì, kết quả từ Rust mới là cuối cùng.

### 5.3 Trạng thái widget

`ok` · `loading` · `error` (plugin tự báo qua `setStatus`) · **`invalid`** (config sai, §5.1) · **`setup`** (thiếu field `required` hoặc thiếu secret). Hai trạng thái mới do host đặt, plugin không dựng iframe cho tới khi hết `invalid`/`setup`, nên không tốn tài nguyên và plugin không phải tự kiểm tra.

---

## 6. Secret

- Field `type: "secret"` không bao giờ đọc hay ghi từ `glyx.yml`. Nếu file có giá trị thô ở đó, host **không dùng nó**, báo lỗi widget "secret phải nhập trong Settings hoặc dùng `${env:…}`", để không ai lỡ chia sẻ token qua share link.
- Lưu trong Credential Manager, target `Glyx/<plugin>/<widget id>/<field>`, gọi thẳng `CredWriteW` / `CredReadW` / `CredDeleteW` qua crate `windows` có sẵn (không thêm `keyring`). Giá trị lưu dạng UTF-8, tối đa 2560 byte.
- Field ở cấp đầu của `config`, hoặc field của một dòng trong `list` cấp đầu (§6.2), được là `secret`; sâu hơn thì manifest bị báo lỗi. Chỉ widget có `id` trong file mới có secret: drawer ghi `id` trước khi lưu, `secret_set` từ chối widget chưa có `id`. Nhờ vậy widget mới tình cờ nhận lại id của widget đã xoá không thừa hưởng token.
- Xoá widget từ UI (mọi `settings_apply` làm mất widget) thì xoá luôn secret của nó; secret mồ côi (widget bị xoá bằng tay trong file) sẽ được liệt kê ở Diagnostics để dọn (chưa làm).
- Form chỉ hiện `••••••  [Change] [Remove]`, không bao giờ trả giá trị về shell. IPC `secret_set` chỉ đi một chiều vào Rust.
- Export / share link / *Edit config* trên web: secret không có trong file nên tự nhiên không bị lộ. Bên nhận thấy widget ở trạng thái `setup`.
- Trong cả hai bản (Minimal và Advanced) đều nhập được secret ở widget settings (DESIGN §2 đã ghi "Nhập trong app khi widget cần").

### 6.1 Secret trong trang plugin

Trang plugin không bao giờ cầm secret, để một plugin (hay thư viện nó nhúng) không gửi được token tới đâu khác ngoài các domain user đã đồng ý.

- `host.config()` trả mỗi secret đã đặt dưới dạng stand-in `__glyx_secret_<field>__` (`svc::secret::hide`). Secret chưa đặt thì vắng mặt như trước, nên `if (cfg.token)` vẫn đúng nghĩa.
- `host.fetch` thay stand-in bằng secret trong URL (mã hoá như `encodeURIComponent`), header và body (`svc::secret::reveal`), ngay trước khi gửi. Request vẫn qua allowlist ở mọi hop, nên secret chỉ tới domain trong `net`; sau redirect sang host khác, chỉ `Accept`, `Accept-Language`, `Content-Type` còn được gửi.
- Phản hồi (text, URL cuối, header) và thông báo lỗi được thay ngược secret thành stand-in (`svc::secret::redact`), phòng API lặp lại request (lỗi kèm URL, endpoint debug). Secret dưới 6 ký tự không được thay ngược, vì dễ trùng chữ thường.
- Widget data (`kind: "data"`) ghép `{token}` vào `source.headers` trong trang, nên nó cũng chỉ ghép stand-in; host thay khi gửi.
- Stand-in giống nhau với mọi giá trị, nên trang không biết secret đã đổi. `config.secrets` trả dấu vân tay của các secret đã đặt (`svc::secret::fingerprint`: SipHash có khoá ngẫu nhiên mỗi lần Glyx chạy, không thử ngược được; `""` khi không có); SDK so nó ở mỗi refresh `"config"` và tải lại mọi nguồn khi nó đổi ([widget-data.md](widget-data.md) §12.5).
- Giới hạn: stand-in phải nằm nguyên trong chuỗi gửi đi. Plugin tự biến đổi secret (Basic auth bằng `btoa(user + ":" + token)`, ký HMAC) chỉ biến đổi được stand-in, nên không dùng được.
- Basic auth vì vậy do host làm: `host.fetch(url, { auth: { basic: [user, token] } })` (mỗi phần có thể là stand-in). Bridge thay stand-in rồi mới mã hoá (`net::basic_auth`, RFC 7617) thành header `Authorization`, chỉ gửi tới host của request (sau redirect sang host khác thì bị bỏ như mọi header không an toàn), và chuỗi base64 cũng được thay ngược nếu phản hồi lặp lại nó. Có cả `auth.basic` lẫn header `Authorization` thì `BAD_ARGS`. Jira Cloud dùng cách này (email + API token). Ký HMAC chưa có.


### 6.2 Secret trong dòng của list

Một list có thể có field `secret` trong `item` (link lịch riêng của Agenda: mỗi lịch một link, link đó là mật khẩu). Giá trị không nằm trong file, cũng không theo vị trí dòng, mà theo một tham chiếu đi cùng dòng:

- File ghi `url: ${secret:<id>}`, `<id>` 6–32 chữ thường và số, do form tạo (12 ký tự ngẫu nhiên, `crypto.getRandomValues`) khi giá trị được nhập lần đầu. Credential Manager giữ giá trị ở `Glyx/<plugin>/<widget id>/<list>/<id>`. Kéo đổi thứ tự hay xoá dòng khác không làm một dòng nhận secret của dòng khác.
- `secret_set` nhận khoá `<list>/<id>` (`svc::secret::is_row_key`: list có field secret, id đúng dạng) cùng các field cấp đầu. Form gửi `null` cho secret đã lưu của dòng bị xoá (hay nút *Remove* của dòng), và bỏ khỏi bản nháp secret mới nhập của dòng bị xoá trước khi lưu. Dòng bị xoá bằng tay trong file để lại secret mồ côi, như §6.
- `fill` (`svc::secret::fill`): `${secret:<id>}` đọc từ Credential Manager; không có trên máy này (file từ máy khác) thì field vắng mặt, nên field `required` đưa widget về `setup`. `${env:NAME}` dùng được như ở cấp đầu. Giá trị thô trong file bị từ chối như §6.
- `settings_get` báo các khoá `<list>/<id>` đã lưu trong `secrets`; xoá widget xoá cả chúng (`secret_fields`, `delete_removed_secrets`). Import coi plugin có secret trong dòng là plugin có secret (đổi id khi cần, như §6).
- Trang nhận stand-in theo vị trí dòng, `__glyx_secret_<list>_<i>_<field>__` (`row_stand_in`), giống nhau giữa các lần chạy nên nguồn khoá theo nó giữ được bộ nhớ đệm; giá trị đổi thì dấu vân tay đổi và nguồn tải lại (§6.1). Option list có field secret bị khoá với `config.patch` và action (`locked_option`), để trang không ghi được một dòng mang giá trị vào file.
- Stand-in là **cả URL**: khi URL của `host.fetch` bắt đầu bằng một stand-in, giá trị được đặt vào nguyên vẹn (không percent-encode), và `webcal://` / `webcals://` đọc thành `https://`. Ở chỗ khác trong URL nó vẫn được mã hoá như §6.1. Quyền `net` `$config.<list>.<field>` kiểm theo giá trị thật.
- Form trên web (configurator, không có `secrets`) chỉ ghi chú "nhập trong app"; Settings hiện `••••••••  [Change] [Remove]` như §6, và dòng tóm tắt của list không bao giờ hiện secret hay tham chiếu của nó.
---

## 7. Giao diện Settings

### 7.1 Hai lối vào

| Lối vào | Mở ra |
|---|---|
| Nút ⚙ trên thanh tiêu đề, *Open Settings* trong bảng lệnh, *Settings* trong Tasks của Glyx trên taskbar (link `glyx://settings`, `app_launch.rs` `open_view`, `src/jump-list.js`) | **App settings**: panel phủ toàn cửa sổ, trái là mục, phải là nội dung |
| Nút ⋯ trên header widget → *Settings*, hoặc click thẻ lỗi/setup | **Widget settings**: drawer bên phải, dashboard vẫn thấy được để xem trước |

### 7.2 App settings

```
┌──────────────┬──────────────────────────────────────────────────────┐
│ General      │ Appearance                                           │
│ Appearance  ◀│                                                      │
│ Dashboard    │ Theme        ( Dark | Light | System )               │
│ Tray & pills │ Accent       [■ #7aa2f7]  ● ● ● ● ●  (5 màu gợi ý)   │
│ Plugins   ᴬ  │ Density      ( Comfortable | Compact )               │
│ Privacy      │ Corner radius ──●────── 10 px                        │
│ Data         │ Window opacity ─────────● 100%                       │
│ Diagnostics 2│                                                      │
│ About        │                                         [Open YAML]  │
└──────────────┴──────────────────────────────────────────────────────┘
```

Thiết kế ban đầu (phác thảo trên và bảng dưới); những gì đã làm thật ở bảng *Đã làm* tiếp theo.

| Mục | Nội dung | Ghi vào |
|---|---|---|
| General | Window mode, phím tắt (ô bắt phím), ngôn ngữ, khởi động cùng Windows, dừng khi ẩn | file; autostart → `state/prefs.json` + registry Run |
| Appearance | Theme, accent, density, radius, opacity | file |
| Dashboard | Danh sách trang: thêm/đổi tên/xoá/sắp xếp; mỗi trang: số cột và kiểu cột, danh sách widget kéo thả giữa các cột, nút *Add widget* (chọn từ plugin đã cài, xem mô tả + quyền) | file |
| Tray & pills | Nguồn của icon tray (dropdown widget#kênh), danh sách pill kéo sắp thứ tự, góc, opacity, hideFullscreen, hideFromCapture, nút *Reset pill positions* | file; reset → `state/overlay.json` |
| Plugins ᴬ | Chỉ bản Advanced: Plugin Store, cập nhật, gỡ | — |
| Privacy | Quyền từng plugin đã cấp (thu hồi được), `ai.usage.exact`, `net.lan`, danh sách domain mỗi plugin gọi được | `state/grants.json` |
| Data | Open config folder, Import…, Export `glyx.json`, Copy share link, danh sách backup với *Restore* | — |
| Diagnostics | Lỗi và cảnh báo §5.1, secret mồ côi, plugin incompatible | — |
| About | Phiên bản, edition, đường dẫn file, license | — |

**Đã làm (v0.1, `src/app-settings.js`).** Nút ⚙ trên thanh tiêu đề mở panel phủ cả cửa sổ. Mỗi mục là một trang riêng (thanh trái chọn trang, mục đang mở được tô); trong trang, các dòng xếp theo nhóm dạng card: tên + mô tả bên trái, control bên phải. Lựa chọn dạng segmented có mô tả đổi theo lựa chọn đang chọn.

| Mục | Nội dung | Ghi vào |
|---|---|---|
| General | Window mode (Window / Always on top / Desktop widget / Tray popup); Start with Windows; Reopen mini app windows | `/window`; autostart qua `app_autostart`, áp ngay, không vào file |
| Appearance | Colors: skin ([themes.md](themes.md)), *Light or dark* (`theme.preset`: Dark / Light / Same as Windows / By time of day), motion (Full / Still / Off), speed (Relaxed / Normal / Snappy), accent (mặc định theo theme, 6 màu gợi ý, màu tuỳ chọn), wallpaper (của máy này, không vào file) và accent lấy từ wallpaper. Transparency: background effect (Clear / Blur / Mica / Acrylic), window opacity | `/theme`, `/window` |
| Moments | Các moment trong ngày, mỗi moment một thẻ: giờ, tên, ngày, profile và trang mở ([profiles.md](profiles.md) §5), theme mang theo ([moments.md](moments.md) §6, `src/moments-settings.js`); lưu bằng *Save* của panel | `/moments` |
| Tray & pills | Một trang hai phần (`src/tray-settings.js` `labelPage`), mỗi phần một tên: *Tray icon* rồi *Pills*. Link tới trang cũ `pills` mở trang này ở phần Pills (`app-settings.js` `MOVED`). **Tray icon:** trên cùng là đoạn cuối taskbar phóng to: icon Glyx như Windows nhận (chữ, bỏ `%` khi quá 2 ký tự, thanh theo màu level) và tooltip của nó, lấy giá trị thật từ `label_shown`; *None* thì là icon Glyx thường. Dưới đó là *Value in the tray*. Đổi là hiện ngay trên tray thật, chưa ghi file. **Pills:** trên cùng là màn hình thu nhỏ: pill xếp từ góc bắt đầu, mỗi cái với giá trị thật nó đang hiện (`label_shown`: chữ lớn và dòng phụ, hoặc các hàng tên/thanh/giá trị/ghi chú) theo mức chi tiết và opacity, hình khối khi chưa có giá trị; bấm một góc để đổi góc bắt đầu. Danh sách pill (số thứ tự, nguồn + mức chi tiết, lên/xuống, xoá; *+ Add a pill…* chọn luôn nguồn); *Style* (mức chi tiết mặc định, góc bắt đầu, opacity, hideFullscreen, hideFromCapture) chỉ hiện khi có pill. Hình được hỏi lại mỗi 2 giây khi trang đang mở | `/label` |
| Pet | Pet nào sống trên dashboard, chọn trong một album thẻ (*None*, mỗi pet đã cài với ảnh xem trước, *More in the Gallery*), và option của nó ([extension-kinds.md](extension-kinds.md) §4, `src/pet-settings.js` `petPage`). Lưu bằng Save | `/pet` |
| Assistant | Trợ lý: bật/tắt, AI, key, các widget nó được đọc ([assistant.md](assistant.md), `src/pet-settings.js` `assistantPage`). Lưu bằng Save | `/assistant` |
| Services & commands | Service của các plugin (bật, cấu hình, tắt), danh sách lệnh và cách gọi; plugin nào được chạy lệnh của plugin khác thì chỉ có một dòng dẫn sang *Permissions › Commands*, không liệt kê lần hai ([extension-kinds.md](extension-kinds.md) §5, `src/plugins-settings.js`); lưu bằng nút *Apply* riêng, ngay | `/services` |
| Permissions | Một trang có tab (`src/access-settings.js` `permissionsPage`): *Overview* (bảng mỗi plugin một hàng, mỗi loại quyền một cột; tên cột mở tab của nó; dưới bảng là plugin đang chọn), *Local network* (Gửi trong LAN của máy này, thiết bị, quyền `lan` và `net.lan`), *Keyboard*, *What is playing*, *Clipboard*, *Commands*. Tab đang mở được giữ khi trang vẽ lại; link tới trang cũ (`lan`, `keys`…) mở đúng tab. Công tắc ghi ngay ([lan-drop.md](lan-drop.md) §6.3 tới §6.5) | `state/` (`access_cmd.rs`) |
| Gallery | Templates / Widgets, mỗi dòng có *Browse*: đóng Settings (như *Cancel*) rồi mở gallery ở đúng tab ([DESIGN.md](DESIGN.md) §9) | — |
| Diagnostics | Lỗi file (kèm *Remove the broken part*, *Restore last backup*, *Open glyx.yml*, §5.1), widget bị chặn (kèm *Open settings* và *Remove*, có Undo với widget trên trang), cảnh báo (kèm *Use default* khi là giá trị lạ), plugin bên thứ ba xin nhận dữ liệu của id cũ (`formerly`, *Allow* → `data_adopt`); số vấn đề hiện ở thanh trái | — |
| Widget data | *Where your things are* (`src/data-overview.js`): sơ đồ có các ô mở file config (*Open file*), thư mục config và data, *Change…* / *Use default* (§2.1, `storage_move`, khởi động lại), thư mục data chỉ đọc (*Retry* / *Use default folder*, `data_folder`), `data.bak-<ts>` (*Put back…* / *Delete*, `data_restore_old`); *Widget data* (*Export…* / *Import…*: `data_export`, `data_import_pick`; *Merge…*: `storage_merge_key`) và *Clean up* (`storage_info` / `storage_clean`, `widget_restore`) | — |
| Backup | Tình trạng bản sao lưu (bản mới nhất, *Automatic*: `data_backup`, *Back up now*), nơi cất (máy này, ổ khác, ngoài máy qua đồng bộ) và *Restore* có tab: *Data*, *Config* (`settings_backups`, `settings_restore_preview`, `settings_restore` với `mode` `data` / `config`), *Off this computer*; *Sealed data*, gập lại (`src/data-backups.js`, `src/data-seals.js`) | khôi phục glyx.yml: backup file hiện tại rồi ghi đè, gộp dữ liệu nếu chọn |
| Sync | [sync.md](sync.md) §10 (`src/sync-settings.js`, `src/sync-setup.js`, `src/sync-data.js`) | `state/sync.json` |
| Gallery › Catalogs | glyx.org (cố định) và các catalog thêm trên máy này: tên, URL, *Signed* / *Not signed* / lỗi đọc, *Remove*; *Add catalog…* (URL, public key nếu là catalog có ký). Ghi ngay, không đợi *Save* ([catalogs.md](catalogs.md)) | `state/prefs.json` (`catalogs`) |
| About & updates | Phiên bản, *Check now*, *Update & restart* có thanh tiến trình, *Check automatically* ([updates.md](updates.md)); bản cập nhật của widget và mini app đã cài ([catalogs.md §8](catalogs.md)); *Feedback* ([feedback.md](feedback.md)); *For widget makers*: công tắc *Developer mode* (Widget lab ở đây và trong menu của widget, DevTools ở mọi cửa sổ: `developer.rs`), và *Widget lab* khi công tắc bật | `state/prefs.json` (`autoUpdateCheck`, `developer`) |

- Theme và opacity hiện ngay khi chọn; *Cancel* trả về như cũ. Mọi thứ khác của các trang nhóm *Preferences* chỉ ghi khi bấm *Save*; *Save* chỉ bật khi có thay đổi, chân panel báo *Unsaved changes*. Chỉ phần nào thật sự đổi mới được ghi, nên giá trị mặc định không bị ghi thừa vào file.
- Thứ ghi ngay, không đợi *Save* (thường là của riêng máy này: Start with Windows, Reopen mini app windows, wallpaper, Check automatically, Developer mode, *Automatic* của Backup, các công tắc quyền và LAN) mang nhãn *Applies now*. Ở các trang không có gì đợi *Save* (Gallery, Permissions, Sync, Backup, Widget data, Diagnostics, About & updates; Services & commands có nút *Apply* riêng của service), chân panel nói vậy thay cho câu về *Save* (`app-settings.js` `AT_ONCE`).
- Nguồn nhãn lấy từ `manifest.labels` (§4.3) của các widget có quyền `label`. Nguồn viết theo plugin id (`glyx.weather`) vẫn được hiểu và giữ nguyên chữ nếu không đổi. Chọn một widget chưa có `id` trong file thì `id` của nó được ghi kèm.
- Thứ tự trang ở thanh trái (`src/app-settings.js` `sections`), 14 trang trong 4 nhóm cách nhau bằng một đường kẻ mảnh, để cả danh sách vừa một cửa sổ cao 700 px: General, Appearance, Moments, Tray & pills, Pet, Assistant (thứ của riêng bạn); Gallery, Services & commands, Permissions (thứ cài thêm và những gì chúng được làm); Sync, Backup, Widget data (dữ liệu của bạn); Diagnostics, About & updates. Ô tìm kiếm ở giữa thanh trên cùng. Trước 2026-12-15 là 19 trang: Tray icon và Pills riêng, Plugins, sáu trang Permissions, Gallery trong nhóm *Get more*.
- **Từ ngữ** (thống nhất 2026-12-15, cả hai ngôn ngữ; mỗi từ một nghĩa):
  - **Skin** là cả bộ giao diện (Glyx, Paper, Neon…), cả tab *Skins* của Gallery; **Light or dark** (*Sáng hoặc tối*) là chế độ màu của nó (`theme.preset`). Không còn chữ *Theme* (*Chủ đề*) cho cả hai.
  - **Plugin** là mọi thứ cài được: widget, mini app, pet, service. **Services & commands** (*Dịch vụ & lệnh*) là thứ chạy không có thẻ: trang Settings và tab Gallery mang tên này. Tiếng Việt dùng *gói* chỉ cho gói dữ liệu (`Downloaded packs`), không cho plugin, kể cả trong lời của host (`locales/vi/host.js`).
  - *Tuỳ chọn* chỉ là tab *Options* của widget. Nút ⋯ (thanh tiêu đề, thẻ, mini app) là *More* / *Xem thêm*, menu của một mini app *Thao tác cho {name}*; chân drawer là *Actions* / *Thao tác*.
  - Tiếng Việt gọi desktop là *màn hình nền*; *dashboard* giữ nguyên.
  - Bảng *Permissions › Overview*: cột `net.lan` là *Devices on the network* (*Thiết bị trong mạng*, cũng là tên phần đó ở tab Local network), cột `lan` là *Send and receive on LAN* (*Gửi và nhận trong LAN*), không phải tên plugin Send on LAN; cột cuối và dòng dưới bảng là *Built in* (*Quyền cố định*): quyền đi kèm plugin, chỉ gỡ plugin mới bỏ được.
  - Tên nhóm trong drawer và nhóm option của plugin viết hoa chữ đầu như App settings, không viết HOA; mọi chỗ gấp/mở (`<details>`: Only on this computer, More sizes) dùng mũi tên của nhóm gấp (`.as-chev`), không dùng tam giác của trình duyệt.
  - Tên plugin theo ngôn ngữ: `name` (và `description`) trong manifest nhận `{ en, vi }` như tên preset, nên plugin có sẵn có tên tiếng Việt: *Nghỉ giải lao*, *Ghi chú*, *Gửi trong LAN*, *Lịch âm* (trùng tên mini app của nó). Tên riêng giữ nguyên (GitHub, Jira, RSS, TV, Authenticator). Mô tả của plugin có sẵn cũng có bản tiếng Việt, và một câu ngắn (`summary`) cho thẻ, bản đầy đủ ở mục Giới thiệu.
- Chưa làm: phím tắt, ngôn ngữ, density/radius toàn app, Privacy. Import/Export hiện chỉ cho dữ liệu widget (gói `.glyx.json`); xuất riêng glyx.yml và *Copy share link* chưa có.

### 7.3 Widget settings

```
                               ┌─ [◎] Tech news ─────────────────── ✕ ┐
                               │      RSS · glyx.rss                 │
                               │ [Options] Appearance Layout Tray & pills About │
                               ├─────────────────────────────────────┤
                               │ ┌ ▤ Start from a template      ▾ ┐ │
                               │ └ 9 ready-made setups           ┘ │
                               │ Title                               │
                               │  [Tech news                      ]  │
                               │ Feed URLs                           │
                               │  [https://hnrss.org/frontpage ] ↑ ✕ │
                               │  [https://www.theverge.com/...] ↑ ✕ │
                               │  + Add URL                          │
                               │ Show images                    [●]  │
                               │ Refresh every            [15m    ]  │
                               ├─────────────────────────────────────┤
                               │ [Actions ▾]           [Cancel][Save]│
                               └─────────────────────────────────────┘

  Appearance: DISPLAY (thẻ variant) · CARD: Accent (màu app, 6 màu, tuỳ chọn),
              Background (Card|Plain|Tinted), Title bar (Always|On hover),
              Density, Text size: nhãn bên trái, nút bên phải
  Layout:     SIZE: hai công tắc trước, cao cố định dù widget nào: Fixed size (tắt = Auto, vừa nội
              dung; kèm giới hạn cỡ), Stack with <widget đứng trước trong glyx.yml> (chung một ô,
              rộng theo widget đó). Rồi dòng "Now 6×4 small, fixed. Shows 5 of 7 items." (chỗ thật
              trên dashboard và phần nội dung hiện được), rồi các ô cỡ, cao theo bố cục của widget.
  Tray & pills: chỉ khi plugin có quyền label: mỗi kênh một dòng, công tắc Tray | Pill
  About:      mô tả, plugin + phiên bản, plugin id, widget id, nguồn dữ liệu (credit), mọi quyền bằng lời (domain đi theo config nháp)
  Actions ▾:  Duplicate · Move to page › <các trang khác> · Turn off / Turn on · Remove
```

- **Size:** ba bố cục chính của plugin (*Standard*, *Medium*, *Minimal*; manifest `size.layouts`, [widget-sizes.md](widget-sizes.md) §3.6) đứng đầu, các cỡ khác gom trong *More sizes*, dưới cùng là *Custom size* để gõ cỡ bất kỳ (ô × hàng) trong giới hạn của plugin. Mỗi cỡ là một ô có widget chạy thật ở cỡ đó, thu nhỏ vừa khít ô; các cỡ cùng chiều cao nằm chung một hàng và cùng tỉ lệ thu nhỏ, nên bề ngang so được với nhau. Chọn một cỡ là widget thành *Fixed*, và dashboard hiện ngay chỗ mới: các widget khác dời ít nhất có thể theo Smart layout, so với lúc mở drawer (chỉ đổi khi phải nhường chỗ). Chỗ mới được ghi khi bấm *Save*; *Cancel* trả về như cũ.
- **Tab:** các tab chia đều bề ngang, thay cho một trang cuộn dài; tab đang mở được nhớ (localStorage) cho lần mở sau. Option của plugin có lỗi thì tab *Options* có chấm đỏ. Template gấp gọn trong một hộp ở đầu *Options*, áp dụng xong hộp ghi tên template cho tới khi đóng drawer.
- **Xem trước trực tiếp:** mỗi thay đổi hợp lệ trên form gửi `settings_preview` (§8). Widget dựng lại với config nháp ngay, chưa ghi file. Lỗi của một option hiện dưới nó, nhưng không hiện khi ô đó đang được gõ: `zoom.us` chưa phải URL, và gợi ý có thể còn đang tới. Lỗi mới ở đó chờ tới khi user rời ô; lỗi đã hiện thì đi theo việc gõ và mất khi sửa xong (form.js `setErrors`).
- **Cancel / Save:** mọi thay đổi hiện ngay trên dashboard (xem trước, chưa ghi). Chân drawer có *Cancel* và *Save*, giống App settings.

  | Tình huống | Save | ✕ / Esc | Bấm ra ngoài |
  |---|---|---|---|
  | Vừa mở, chưa đổi gì | mờ | đóng | đóng |
  | Đã đổi | sáng: ghi rồi đóng (Ctrl+S) | như *Cancel*: bỏ thay đổi, đóng | không đóng, nút *Save* rung nhẹ để nhắc |

  Còn option phải sửa (khoảng refresh sai) thì *Save* không đóng drawer mà chỉ ra chỗ sai. Mở settings của widget khác khi đang có thay đổi thì thay đổi được lưu trước. Trước đây chân drawer là *Revert* / *Done* và mọi cách đóng đều lưu: vừa mở chưa làm gì đã có *Revert*, còn ✕ lại lưu, ngược với App settings và Edit layout.
- **Tray & pills (Show outside the dashboard):** từ `manifest.labels` (kể cả kênh sinh từ config, đi theo config nháp), mỗi kênh một dòng với công tắc *Tray* và *Pill*. Bật/tắt hiện ngay qua `settings_preview_label`, *Cancel* trả lại; *Save* thì ghi `label.tray` / `label.pills`, đồng thời ghi `id` cho widget nếu chưa có. Tray chỉ giữ một giá trị nên bật ở đây thì thay nguồn cũ (tab ghi rõ đang là gì). Thứ tự, mức chi tiết và kiểu pill vẫn ở App settings › Tray & pills.
- **Permissions:** chỉ đọc. Với `net: ["$config.feeds"]` thì liệt kê domain tính từ config nháp, để user thấy thêm feed mới là cho widget gọi thêm domain đó.
- **Actions:** menu mở lên trên nút, gom các việc với cả widget. Mỗi việc lưu luôn thay đổi đang có trong drawer rồi đóng drawer. *Remove* là nút riêng cạnh nó, không nằm trong menu.
  - *Duplicate:* chèn bản sao (có thay đổi nháp, `id` mới `<plugin>-<n>`, bỏ `stack`/`hidden`/`y`) ngay sau widget trong danh sách, sau các widget cùng stack; bản sao vào chỗ đầu tiên vừa, rồi settings của nó mở ra. Secret không chép được (Settings không đọc lại được), nên báo user nhập lại.
  - *Move to page:* chuyển widget xuống cuối danh sách của trang kia bằng patch `move`, bỏ `y` để nó vào chỗ đầu tiên vừa. Ghi `id` nếu chưa có để tray, pills và secret vẫn tìm thấy nó; rời stack (stack còn một widget thì bỏ tên).
  - *Turn off / Turn on:* ghi hoặc xoá `hidden: true` (§3.2). Widget tắt không dựng iframe, không refresh, không tính vào quyền `keys`; dashboard bỏ qua nó. Edit layout vẫn vẽ nó, mờ, viền đứt, nhãn *Off* và nút *Turn on*.
- **Remove** (cạnh *Actions*): hỏi xác nhận ngay ở chân drawer, nói thêm nếu widget có secret.

### 7.4 Thêm widget

Nút **+** trên thanh tiêu đề (cạnh nút Mini apps; trước đây là hàng *+ Add widget* cuối trang, chiếm một hàng của trang) mở một màn hình chung cho mọi widget, đã cài hay từ gallery trên glyx.org (`pickWidget` trong `src/settings.js`; mockup `docs/ui/add-widget.html`).
- Bên trái là danh mục, có số plugin trong mỗi mục; mục chọn lần trước được nhớ trong `localStorage`. Dưới cùng (*More in the Gallery*) là *Page templates* và *More widgets*, mở Gallery ở tab đó.
- Bên phải là thẻ, mỗi plugin một thẻ, cùng kiểu thẻ với Gallery:
  - Trên cùng là preview: plugin chạy thật (một lab instance, `previewCard` của `src/lab.js`) ở cỡ gần khung 16:10 nhất trong các cỡ của nó, thu nhỏ, không bấm được. Thẻ chỉ dựng preview khi cuộn tới.
  - Tên, danh mục, mô tả, và một dòng nguồn: *Installed*, *Installed · N setups from glyx.org*, hoặc *Not installed · … is on glyx.org*.
  - Setup làm sẵn dạng chip: preset của plugin (§4.4) và widget của gallery cho plugin đó (có dấu ◆). Trỏ vào chip thì preview đổi theo: preset chạy thật với option của nó (`lab_open` với `config`), widget của gallery dùng ảnh chụp. Bấm chip là thêm setup đó; *Add* thêm với option mặc định.
  - Widget của gallery được đọc qua `gallery_widget` và thêm như một preset (qua bước chọn cỡ, vào đúng trang). Nó được kiểm tra như một import: đọc biến môi trường thì bị từ chối; trỏ vào mạng nội bộ thì mở hộp xác nhận import để cảnh báo.
  - Plugin chưa cài (chỉ có trên gallery) có nút *Install…*, mở hộp xác nhận cài gói như Gallery. Bản không có Advanced ghi *Needs Glyx Advanced*.
- *Ở trang khác* (trong danh sách bên trái, khi có) liệt kê widget của các trang khác, theo trang, có từ hai profile thì kèm profile trước; *Hiện cả ở đây* đặt widget đó lên cả trang này, ghi `use: <id của nó>`, cùng thẻ, cùng tuỳ chọn và dữ liệu (docs/profiles.md §6.3, `src/widget-again.js`). Drawer của nó ghi *Cũng có ở …*; cỡ và chỗ là của riêng nó, và *Gỡ* chỉ bỏ nó khỏi trang này.
- Bộ lọc *All / Installed / From glyx.org* cạnh ô tìm kiếm. Ô tìm kiếm (phím `/`) lọc theo tên, mô tả và tên setup.
- Catalog đọc một lần mỗi lần chạy app (`loadCatalog` trong `src/gallery.js`). Không tới được glyx.org thì vẫn hiện các widget đã cài.
- Manifest khai báo hai trường tuỳ chọn:
  - `icon`: tên một icon có sẵn (`clock`, `calendar`, `hourglass`, `rss`, `flame`, `tag`, `news`, `chart`, `cloud-sun`, `cpu`, `pulse`, `keyboard`, `sparkle`, `chat`, `bookmark`, `checklist`; là các symbol `w-<tên>` trong `src/index.html`), hoặc một emoji. Không có thì dùng chữ cái đầu của tên.
  - `category`: `time`, `news`, `data` (markets và thời tiết), `system` (hệ thống và AI) hoặc `productivity`. Giá trị khác hoặc bỏ trống thì vào *Other*.
- Bước tiếp chọn cỡ (`src/add-size.js`): các cỡ của plugin trên lưới 24 ô, widget chạy thử ở cỡ đang chọn; mặc định là cỡ `size.default` của plugin. Chọn cỡ khác thì widget là *Fixed*.
- Chọn xong thì widget được chèn vào cuối danh sách của trang với `id` mới (`<plugin-short>-<n>`), không `y` nên vào chỗ đầu tiên vừa, và thế là xong: title là tên plugin (hoặc tên của setup), option là mặc định, không hỏi gì thêm.
- Chỉ widget còn ở trạng thái *setup* (field `required` trống, ví dụ monitor cần target, hoặc thiếu secret) mới mở drawer settings ngay sau khi dashboard nạp lại, ở tab *Options* và đúng field đó, để điền luôn; đóng drawer khi chưa điền vẫn giữ widget ở trạng thái *setup*.

### 7.5 Edit layout

Nút *Edit layout* trên thanh tiêu đề bật chế độ sắp xếp ngay trên dashboard (`src/layout-edit.js`). Không cần mở App settings để sắp xếp.

- **Widget** hiện dạng thẻ nhẹ, không có iframe, đặt trên lưới 24 ô (hiện mờ phía sau) đúng như trên dashboard. Nhờ vậy kéo thả mượt và không plugin nào phải nạp lại trước khi lưu.
- **Kéo thả bằng pointer events**, không dùng HTML5 drag and drop: WebView2 chuyển HTML5 drag cho trình xử lý thả file của Tauri, nên các sự kiện đó không tới trang. `dragDropEnabled` cũng đã tắt trong `tauri.conf.json`.
  - Kéo thẻ tới chỗ bất kỳ: mép trái hút vào mép các thẻ khác và vào ¼ ⅓ ½ ⅔ ¾ trang (vạch dọc màu nhấn), Alt để kéo tự do. Khung nét đứt chỉ chỗ sẽ thả; thẻ bị đè dời xuống, mọi thẻ trôi lên, ngay trong lúc kéo. Kéo sát mép trên/dưới thì trang tự cuộn.
  - Thả vào giữa một thẻ khác để stack (§13.22 của widget-architecture.md); thả lên một tab để chuyển widget sang trang đó (vào chỗ đầu tiên vừa).
  - Kéo **cạnh phải** hay **cạnh dưới** thẻ để đặt `cols` / `rows` (trong `min`–`max` của widget; độ rộng và chiều cao hút về cỡ gần nhất mà widget có bố cục; widget không khai báo cỡ thì độ rộng về 6, 8, 12, 16, 18, 24 ô, chiều cao về bậc 2, 4, 8, 16; Alt, hay giữ yên chuột 2 giây trong lúc kéo, để kéo tự do): thẻ thành *Fixed*. Mép đi theo chuột, khung nét đứt kèm nhãn cỡ chỉ chỗ thả ra sẽ hút về. Double-click mép để về *Auto*.
  - Nhãn *Auto* / *Fixed* trên mỗi thẻ: bấm để đổi.
  - Esc huỷ thao tác kéo đang dở. Bàn phím: Alt+mũi tên dời thẻ một ô hoặc một hàng.
- **Lưới** đặt số cột của trang đang sửa (`grid`: 24, 36 hoặc 48); menu ghi thẻ 6×4 rộng bao nhiêu px ở mỗi lưới, lưới mà cửa sổ này quá hẹp thì mờ. Nhiều cột hơn: thẻ nhỏ lại, không thẻ nào đổi chỗ. Ít cột hơn mà không còn chỗ: trang được xếp lại, giữ cỡ thẻ (docs/grid.md §7). Khi các trang cùng profile khác lưới nhau, menu nhắc cỡ thẻ sẽ khác khi đổi tab và có *Dùng {n} cột cho mọi trang*: ghi trước bao nhiêu trang đổi, bao nhiêu trang phải xếp lại, một bước Undo cho tất cả, chỉ ghi file khi bấm *Done*. Trang mới lấy lưới của trang đang mở. *Lưới…* trong menu chuột phải của tab mở Edit layout ở trang đó với menu này mở sẵn.
- **Dynamic / Fit screen** đặt `mode` của trang đang sửa. Fit screen có vạch "end of screen" và chạy Smart layout ngay.
- **✦ Smart layout** xếp cả trang cho kín màn hình bằng các bậc cỡ ([widget-sizes.md](widget-sizes.md) §3.1; `smart-layout.js tierLayout`), mọi widget, kể cả Fixed (cỡ Fixed cũ không được giữ). Widget được medium (6×8, 12×4 hoặc 24×2) càng nhiều càng tốt, widget quan trọng hơn được trước (`size.priority`: clock, calendar, timer là 3; mặc định 2; tin, markets, todo… là 1; bằng nhau thì theo thứ tự đọc); còn lại là small (6×4, 12×2). Widget không có shape medium nào nhưng có shape lớn hơn (TV: 6×4, 12×8, 12×16) thì lấy shape nhỏ nhất trong số đó thay cho medium (TV 12×8), nếu trang còn chỗ. Small hết mà vẫn không vừa thì widget ít quan trọng nhất xuống tiny rồi mini, mỗi lần một bậc, widget lớn nhất trước; trang Dynamic thì không xuống dưới small mà dài thêm một màn hình (tối đa bốn). Widget chỉ lấy các shape mà plugin có bố cục. Sau đó các widget giãn vào chỗ còn trống như ⇕ Fit: trước hết lên một shape lớn hơn mà plugin có, rồi giãn tiếp nhưng chỉ trong lớp rộng × lớp cao của một shape plugin có (widget-sizes.md §3.3; widget không khai báo shapes thì giãn tự do); phần không lấp được để trống, chứ không kéo TV 6×4 thành một cột 6×16. Sau đó mọi widget là Auto. Chuyển trang sang Fit screen cũng chạy Smart layout như vậy. Xong thì báo số hàng, widget nào bị cắt nội dung, số mục ẩn và phần trăm chỗ trống. Undo được như mọi thay đổi.
- **Undo / Redo** (Ctrl+Z, Ctrl+Y) cho mọi thay đổi trong phiên sửa.
- **Trang:** click để mở, double-click để đổi tên, kéo tab để đổi thứ tự, × để xoá (hỏi lại nếu trang còn widget), *+ Page* để thêm. Ngoài Edit layout, header luôn hiện tab trang kèm nút `+`: bấm là thêm ngay một trang trống (`widgets: []`) vào cuối, mở nó và cho đặt tên; double-click tab để đổi tên. Hai việc này lưu thẳng vào `glyx.yml` (`insert /pages/-`, `set /pages/<i>/name`).
- **Thêm / xoá widget:** *+ Add widget* (blank hoặc từ preset) và × trên thẻ. Thay đổi chỉ nằm trong bản nháp cho tới khi bấm *Done*.
- **Lưu:** *Done* gửi đúng một op `set /pages`, mọi widget kèm `x`, `y`, `cols` (và `rows`, `fixed` khi có). *Cancel* hỏi lại nếu đã có thay đổi, rồi bỏ hết.
- **Id ổn định (§3.3):** trước khi ghi, editor tính lại id tự sinh. Widget nào sẽ bị đổi id do thứ tự thay đổi (ví dụ `rss-2` thành `rss-1`) thì được ghi `id` cũ vào file, để pill, secret và storage không trỏ nhầm widget.

### 7.6 Bản Minimal

Đề xuất đổi so với DESIGN §2: **cả hai bản có App settings và Widget settings trong app**. Lý do: form sinh từ schema là cùng một module với web configurator (S4), thêm vào shell tốn ít (ước tính < 15 KB JS), và bắt user mở trình duyệt chỉ để đổi thành phố thời tiết là quá nặng. Khác biệt giữa hai bản chỉ còn Plugin Store / plugin bên thứ ba. Web configurator vẫn là đường chính cho lần đầu (template, catalog feed).

---

## 8. Luồng ghi và IPC

### 8.1 Lệnh

| Lệnh | Vào | Ra |
|---|---|---|
| `settings_get` | — | `{ rev, path, format: "yaml" \| "json", config, parseError, widgetIds, trashed, adopt, secrets: { <widgetId>: [field đã lưu] }, plugins: { <id> → manifest }, issues: { error, warnings, blocked }, commentsWillBeLost }`. `config` là file như đang ghi (đã đổi cột sang lưới, plugin đã nghỉ sang plugin mới), không phải config đang chạy; secret chỉ có tên field, không bao giờ có giá trị |
| `settings_head` | — | `settings_get` không có `secrets`, `plugins`, `adopt`, `issues`: file, `rev` và id của widget, cho các lần ghi nhỏ (kéo thẻ, nút theme), không đọc Credential Manager hay manifest |
| `plugin_manifests` | — | `{ <id> → manifest }` của mọi plugin đã cài, theo config đang chạy, không đọc file nào: cho launcher, palette và jump list |
| `settings_preview` | `{ widgetId, config }`, `config: null` để về config đã lưu | `{ applied, errors, missing, warnings, hosts }`. Config nháp chỉ được dùng (cho đúng một instance, trong bộ nhớ) khi không có lỗi và không thiếu gì; state widget ghi trong lúc xem trước nằm ở lớp nháp, bỏ đi khi hết xem trước |
| `settings_preview_label` | `{ label }` (một `label:` nháp), `null` để về cái đã lưu | Danh sách instance mới phải chạy để có nhãn; tray và pill đổi ngay, không ghi file (trang *Tray & pills*) |
| `label_shown` | — | `{ tray, pills: { <source> → label } }`: cái tray và từng pill đang hiện, theo route đang chạy (cả bản nháp của `settings_preview_label`); `null` khi widget chưa gửi nhãn. Settings › Tray & pills vẽ hình từ đây |
| `settings_apply` | `{ rev, ops: Patch[], dropComments?, quick? }` | `{ rev, issues }`, hoặc lỗi `CONFLICT` (file đã đổi trên đĩa), `COMMENTS_WOULD_BE_LOST` (ghi sẽ mất comment, `dropComments` để đồng ý, `"always"` để nhớ), `INVALID` (file hỏng, hay kết quả không hợp lệ) |
| `secret_set` | `{ widgetId, values: { <field>: string \| null } }`, `null` là xoá; `widgetId` cũng có thể là `@pet`, `@assistant` hay `@svc:<plugin>` | `null`; reload config |
| `app_autostart` | `{ enable? }`; không có `enable` thì chỉ đọc | `bool`, đang bật hay không (registry Run qua `tauri-plugin-autostart`, không vào file) |

`Patch` theo JSON Patch rút gọn (`settings/patch.rs`): `{ op: "set" | "insert" | "remove" | "move", path: "/pages/0/widgets/2/config/limit", value?, from? }`; `move` cần `from`, `insert` nhận thêm `duplicateOf` (widget là bản sao của widget kia, widget-data.md §5.4). UI không bao giờ gửi cả file; nó gửi các thay đổi.

### 8.2 Ghi file

```
settings_apply(rev, ops)
  ├─ đọc lại file từ đĩa → hash ≠ rev ?  → CONFLICT (user vừa sửa file bằng editor)
  ├─ áp ops lên bản Value trong bộ nhớ → validate (§5)  → lỗi mức file? → INVALID, không ghi
  ├─ ghi:  file → glyx.yml.bak + backup\glyx-<ts>.yml ; ghi glyx.tmp ; rename đè (nguyên tử)
  ├─ đánh dấu "lần ghi này do app" để watcher bỏ qua event của chính nó
  └─ reload → gửi diff cho shell
```

- **CONFLICT**: UI tải lại `settings_get`, áp lại các thay đổi đang dở lên bản mới nếu không đụng cùng path, còn đụng thì hỏi user.
- **Comment trong YAML (Q3).** `yaml_serde` (trước là `serde_yaml_ng`) không giữ comment. Cách xử lý trong v1:
  1. Lần ghi đầu tiên từ UI vào một file có comment do user viết (khác header mẫu): hộp thoại *"Lưu từ Settings sẽ bỏ các comment trong glyx.yml. Bản hiện tại được lưu ở glyx.yml.bak."* với *Save anyway* / *Open file instead* / tick *Đừng hỏi lại* (→ `state/prefs.json`).
  2. Ghi lại theo thứ tự key cố định (thứ tự trong struct, `config` theo thứ tự manifest) để diff giữa các lần ghi gọn.
  3. Interface `ops` cho phép thay bằng bộ ghi giữ format về sau (sửa đúng đoạn văn bản của path) mà UI không đổi gì.

### 8.3 Reload theo diff

Hiện tại reload dựng lại cả trang. Đổi thành: host so instance cũ/mới theo instance id (§3.3):

| Thay đổi | Shell làm gì |
|---|---|
| Chỉ `config` / `refresh` | Gửi event `config` vào iframe đang chạy, SDK gọi `onRefresh("config")`. Không dựng lại iframe |
| `title`, `height`, `collapsed` | Sửa DOM header / chiều cao |
| Thêm, xoá, di chuyển, đổi `plugin` | Dựng/gỡ đúng phần tử đó; widget di chuyển giữ iframe (move node) nếu WebView cho phép, không thì dựng lại |
| `theme` | Event `theme` như hiện tại |
| `window`, `label` | Như hiện tại (`apply_mode`, `label.reconfigure`) |

Mục tiêu: lưu một field trong Settings → widget cập nhật trong < 200 ms, không nháy cả dashboard.

---

## 9. Plugin tự sửa config của mình (để sau, Phase 2)

Một số widget muốn có thao tác nhanh ngay trên widget (clock thêm múi giờ, RSS đổi List/Grid). Đề xuất `host.config.update(partial)`:

- Chỉ sửa `config` của chính instance đó, chỉ các key có `"inline": true` trong manifest.
- Đi qua đúng `settings_apply` (validate, backup, conflict), giới hạn 1 lần/2 s.
- Không cần quyền mới, vì không vượt ra ngoài instance; nhưng không cho sửa field `url`/`url[]` dùng trong `$config.*`, vì như thế là plugin tự nới allowlist mạng.

Chưa làm trong Phase 1: chưa có widget nào cần, và mọi thứ đã làm được qua drawer settings.

---

## 10. Thay đổi so với code hiện tại

> Kế hoạch lúc viết bản nháp, giữ lại làm lịch sử. Phần lớn đã làm; `version`, `general`, `theme.density/radius`, modeline `$schema` và JSON Schema (bước 7) vẫn chưa (§3.1, §3.5).

| Chỗ | Việc |
|---|---|
| `config.rs` | Thêm `version`, `general`, `theme.density/radius`, `WidgetCfg.collapsed/hidden`, `height: "auto"`. Tách validate thành mức file / widget / cảnh báo. Ghi nguyên tử + xoay vòng backup. Cờ bỏ qua event watcher do chính app ghi |
| `state.rs` | Instance id theo `id` hoặc `<plugin>-<n>` thay vì `p{}c{}w{}`. Validate `config` theo schema, sinh trạng thái `invalid`/`setup`. Diff instance khi reload |
| `plugins.rs` | Parse schema `config` có kiểu (`item`, `when`, `group`…) thay vì `Map<String, Value>` thô; `labels` |
| mới `settings/` | `settings_get/preview/preview_label/apply`, `secret_set`, `app_autostart`, áp `Patch` |
| mới `svc/secret.rs` | Credential Manager qua crate `windows`, target `Glyx/<plugin>/<id>/<field>`; `fill()` điền secret và `${env:NAME}` trước khi kiểm schema |
| `label.rs`, `overlay.rs` | Đọc/ghi `state/overlay.json` thay `data/overlay.json` (migrate một lần) |
| `src/` shell | Panel App settings, drawer Widget settings, Edit layout, form renderer dùng chung (`src/form.js`, web configurator import cùng file) |
| manifest built-in | `list` thêm `item` (clock `zones`, monitor `targets`), thêm `labels` cho system/ai-usage/weather, `label` song ngữ |
| `sample.glyx.yml` | Thêm `version: 1`, modeline `$schema`, bỏ comment thừa |
| DESIGN.md | §2 bảng edition (§7.6 ở đây), §5 bỏ `window.position/size`, §6 thêm `state/prefs.json`, `state/overlay.json`, `backup/`; Q3 trỏ về §8.2 |

### Thứ tự làm đề xuất

1. Widget id ổn định + validate theo schema + trạng thái `invalid`/`setup` (nền cho mọi thứ sau).
2. `settings_get/apply` + ghi nguyên tử/backup/conflict.
3. Widget settings drawer + form renderer + preview.
4. ~~App settings~~ (đã làm phần chính, §7.2).
5. Secret (Credential Manager) + `${env:}`.
6. Reload theo diff. ~~Edit layout kéo thả~~ (đã làm, §7.5).
7. JSON Schema + modeline.

---

## 11. Câu hỏi mở

| # | Câu hỏi | Đề xuất mặc định |
|---|---|---|
| C1 | Bản Minimal có Settings trong app không (§7.6)? | Có |
| C2 | Có cần bộ ghi YAML giữ comment ngay v1 không? | Không; hộp thoại cảnh báo + backup, interface `ops` để thay sau |
| C3 | Storage KV (`data/<plugin>.json`) có tách theo instance không? Hai widget RSS đang dùng chung | Có, khi đã có id ổn định: key `<plugin>/<widget id>`; plugin vẫn gọi `storage.get(k)` như cũ |
| C4 | `language` có dịch cả `label` trong manifest của plugin bên thứ ba? | Có nếu plugin cung cấp object đa ngữ, không thì dùng chuỗi gốc |
| C5 | Cho phép nhiều file config (profile: work/home)? | Để sau. Có thể làm bằng `include:` hoặc chọn file từ menu tray |
