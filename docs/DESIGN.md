# Glyx — Thiết kế kiến trúc

> Trạng thái: **1.0** · 2026-11-12. Bản thiết kế gốc viết 2026-10-28; các mục đã cập nhật theo code tới bản 1.0. Những gì đã làm và khi nào: CHANGELOG.md; quy ước code: code-structure.md.
> Glyx là dashboard desktop siêu nhẹ, xây trên Tauri v2. Có hai phiên bản build từ cùng một codebase: **Minimal** (cấu hình trên web, chỉ có widget built-in) và **Advanced** (cài thêm từ gallery và bên thứ ba). Mỗi widget là một **gói** (package) chạy trong sandbox. *Plugin* từ nay chỉ một loại riêng: khả năng mới cho Glyx, không có giao diện của nó; xem [extension-kinds.md](extension-kinds.md) cho các loại Widget, Mini App, Pet, Assistant, Plugin, Template, Theme.

---

## 1. Mục tiêu

| # | Mục tiêu | Chỉ số |
|---|---|---|
| G1 | Siêu nhẹ | File exe < 10 MB; RAM (cột "Memory" của Task Manager, gồm WebView2) < 130 MB; CPU khi rảnh < 0,2%. Số đo thực tế ở mục 14.1 |
| G2 | Khởi động nhanh | Hiện dashboard (dữ liệu cache) < 1 s |
| G3 | Mở rộng bằng plugin | Cài/gỡ/cập nhật plugin lúc đang chạy, không cần build lại app |
| G4 | An toàn mặc định | Plugin bị sandbox; chỉ dùng được những quyền đã khai báo và đã được user đồng ý |
| G5 | Config bằng file | Một file `glyx.yml`, sửa là app tự reload |
| G6 | Bắt đầu trong 1 phút | Chọn template và feed trên web, bấm *Open in Glyx* là có dashboard |

### Ngoài phạm vi (non-goals)

- Không có server: Glyx là app desktop một người dùng. Web configurator chỉ là trang static và không lưu gì.
- Không đồng bộ cloud và không có tài khoản người dùng.
- Không hỗ trợ plugin native nạp động (dll). Xem mục 15.
- Bản đầu chỉ nhắm **Windows 10/11**. Code giữ được tính đa nền tảng nhưng chưa test trên macOS/Linux.

### Hai phiên bản

> Bản phát hành là **Advanced**. Minimal vẫn build được (`--no-default-features --features edition-minimal`, CI kiểm nó biên dịch), nhưng chỉ khác ở chỗ không cài gói từ ngoài; web configurator dưới đây chưa làm.

Cả hai build từ cùng một codebase, phân biệt bằng Cargo feature (`edition-minimal` / `edition-advanced`). Config, SDK và plugin built-in giống hệt nhau, nên nâng cấp từ Minimal lên Advanced chỉ là thay file exe.

| | **Glyx Minimal** | **Glyx Advanced** |
|---|---|---|
| Widget | Built-in (`glyx.*`) | Built-in + plugin bên thứ ba |
| Chỉnh cấu hình | Web configurator (mục 9) hoặc sửa file | Configurator nhúng trong app (chạy offline) hoặc sửa file |
| Plugin Store, chữ ký, hộp thoại quyền | Không | Có |
| Import config qua deep link / file | Có | Có |
| Secret (token, API key) | Nhập trong app khi widget cần | Như Minimal |
| Kích thước mục tiêu | ~3–4 MB | ~5–8 MB |

Bản Minimal vẫn chạy plugin trong iframe sandbox và vẫn đi qua permission gate, chỉ là không có đường cài plugin mới. Plugin built-in được cấp sẵn quyền khai báo trong manifest, trừ những gì nhạy cảm như quota Claude chính xác: user vẫn phải tự bật (mục 11.2b).

---

## 2. Tổng quan kiến trúc

```
┌──────────────────────────────── Glyx.exe (Tauri v2) ────────────────────────────────┐
│                                                                                     │
│  Rust host (trusted)                                                                │
│  ┌──────────────┐ ┌────────────────┐ ┌───────────────┐ ┌─────────────────────────┐  │
│  │ Config       │ │ Plugin Manager │ │ Permission    │ │ Services                │  │
│  │ glyx.yml     │ │ discover/      │ │ Gate          │ │ net proxy + cache       │  │
│  │ + watcher    │ │ install/verify │ │ (authoritative│ │ storage (KV/plugin)     │  │
│  └──────┬───────┘ └───────┬────────┘ │  check)       │ │ scheduler               │  │
│         │                 │          └───────┬───────┘ │ system info, openUrl    │  │
│         │                 │                  │         └────────────┬────────────┘  │
│  ┌──────┴─────────────────┴──────────────────┴──────────────────────┴───────────┐   │
│  │ IPC commands (main window only)      Custom protocol  plugin://<id>/<path>   │   │
│  └──────────────────────────────┬───────────────────────────────────┬───────────┘   │
│                                 │ invoke()                          │ serve files   │
│  WebView2 ──────────────────────┼───────────────────────────────────┼────────────── │
│  ┌──────────────────────────────┴──────────────┐                    │               │
│  │ Shell (trusted, vanilla TS)                 │                    │               │
│  │ layout · theme · settings · plugin store    │                    │               │
│  │ Bridge: postMessage ⇄ invoke                │                    │               │
│  │  ┌───────────────┐ ┌───────────────┐  ┌─────┴─────────┐         │               │
│  │  │ iframe sandbox│ │ iframe sandbox│  │ iframe sandbox│ ◄───────┘               │
│  │  │ glyx.rss #1   │ │ glyx.weather  │  │ 3rd-party     │  (untrusted)            │
│  │  └───────────────┘ └───────────────┘  └───────────────┘                         │
│  └─────────────────────────────────────────────┘                                    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

**Nguyên tắc cốt lõi**

1. **Rust là nguồn quyết định quyền.** Shell chỉ chuyển tiếp lệnh. Việc kiểm tra quyền chạy trong Rust, dựa trên plugin id mà host tự gán cho iframe, không tin vào id do plugin tự khai.
2. **Plugin không bao giờ chạm vào Tauri IPC.** Iframe chạy với origin opaque (`sandbox="allow-scripts allow-forms"`, không có `allow-same-origin`; `allow-forms` chỉ để sự kiện `submit` tới được trang, còn CSP `form-action 'none'` chặn mọi lần gửi form đi đâu), nên không có `window.__TAURI__` và không đọc được storage của shell hay của plugin khác.
3. **Widget có sẵn cũng là plugin** (namespace `glyx.*`). Bản cơ bản chỉ gồm host cộng vài plugin đóng gói sẵn, nên API plugin được dùng thật ngay từ ngày đầu.

### 2.1 Các thao tác gốc

Plugin bị khoá kín trong iframe: không có mạng, không đọc được file, không gọi được Tauri. Mọi việc thật đều do Rust host làm thay, sau khi qua permission gate. Vì vậy toàn bộ Glyx quy về một nhóm nhỏ thao tác gốc. Mỗi widget chỉ là một cách ghép các thao tác này, nên thêm widget mới không cần đụng tới host.

| Thao tác | Làm gì | Hiện thực | Quyền |
|---|---|---|---|
| **Fetch** | Gọi HTTP thay plugin: kiểm allowlist domain, chặn IP nội bộ, timeout, cache TTL, gộp request trùng | `svc::net`, `host.fetch()` | `net`, `net.lan` |
| **Scan** | Đọc dữ liệu local mà plugin không được chạm: log Claude Code/Codex, danh sách tiến trình; đọc tăng dần theo offset rồi tổng hợp | `svc::ai_usage`, `host.aiUsage()` hay nguồn `from: "aiUsage"` (docs/widget-data.md §4.3.4) | `ai.usage` |
| **Probe** | Số liệu máy: CPU, RAM, disk, uptime, mạng (tốc độ, tổng, adapter), pin | `svc::system`, `host.system()` hay nguồn `from: "system"` | `system` |
| **Count** | Đếm số lần nhấn phím và số từ ở mọi app (Raw Input), gộp theo 15 phút trong 90 ngày, sau đó theo giờ và giữ luôn (để widget xem 1Y, All). Không lưu phím nào | `svc::keys`, `host.keys()` hay nguồn `from: "keys"` | `keys` |
| **Store** | KV riêng cho từng plugin; secret nằm trong Credential Manager | `svc::storage`, `host.storage` | `storage` |
| **Tick** | Nguồn nhịp refresh duy nhất, có jitter, dừng khi ẩn | `svc::scheduler`, `host.onRefresh()` | luôn có |
| **Render** | Dựng layout từ config, mỗi widget một iframe, phát theme xuống | Shell, `plugin://` | luôn có |
| **Gate** | Mọi lệnh gọi đều qua đây: `(plugin_id, capability, arg) → allow/deny` | `perm` | — |
| **Watch / Import** | Theo dõi `glyx.yml` để hot reload; nhận config qua deep link hoặc file, luôn hiện diff và backup | `config`, `import` | — |

Đầu ra phụ: **Notify** (notification Windows, quyền `notify`) và **OpenUrl** (chỉ http/https).

**Vòng đời chung của mọi widget**

```
Tick ──► plugin.onRefresh()
           ├─ host.fetch / aiUsage / system / storage
           │    (postMessage → Shell → invoke → Gate → Service)
           └─ vẽ DOM trong iframe ──► setStatus / notify / openUrl
```

**Widget built-in là các tổ hợp**

| Widget | Tổ hợp |
|---|---|
| `glyx.rss`, `glyx.hackernews`, `glyx.weather`, `glyx.markets` | Tick → Fetch → parse → Render |
| `glyx.releases` | Tick → Fetch → Store (bản đã xem) → Render |
| `glyx.monitor` | Tick → Fetch tới địa chỉ nội bộ (`net.lan`) → Store (lịch sử) → Render trạng thái |
| `glyx.system` | Tick → Probe → Render |
| `glyx.keys` | Tick → Count → gộp theo giờ/ngày giờ địa phương → Render |
| `glyx.claude-usage`, `glyx.chatgpt-usage` | Tick → Scan → tổng hợp → Render, cộng Notify khi quota vượt ngưỡng |
| `glyx.clock`, `glyx.calendar`, `glyx.bookmarks` | Render |
| `glyx.todo` | Store → Render |

Tóm lại, Glyx gồm một proxy có kiểm quyền (Fetch, Scan, Probe, Store), một bộ đếm nhịp (Tick) và một khung hiển thị bị sandbox (Render), dán lại bằng một file YAML. Nhờ tách như vậy mà G3 (cài plugin không cần build lại) và G4 (an toàn mặc định) đạt được cùng lúc. Khi cần năng lực mới (ví dụ WASM hay sidecar ở phase 3), cách làm là thêm một thao tác gốc kèm quyền tương ứng, không mở thêm đường cho plugin tự truy cập hệ thống.

---

## 3. Thành phần

### 3.1 Rust host (`src-tauri/`)

Bảng dưới là các khối chính; danh sách đủ từng file ở [code-structure.md](code-structure.md).

| Module | Trách nhiệm | Crate chính |
|---|---|---|
| `main.rs`, `window` | Khởi động, đăng ký lệnh IPC; window, tray, chế độ hiển thị, phím tắt toàn cục, single-instance, autostart | `tauri`, `tauri-plugin-single-instance`, `tauri-plugin-autostart`, `tauri-plugin-global-shortcut` |
| `config` | Đọc/validate `glyx.yml`, theo dõi file và phát event `glyx:config` | `serde`, `yaml_serde`, `notify` |
| `plugins` | Quét plugin built-in + user, parse và validate manifest, kiểm tra `apiVersion` (`API_VERSION`) | `serde_json` |
| `import` (`import/mod.rs`, `import/diff.rs`) | Cài gói từ zip/URL: tải, kiểm sha256 và catalog có ký (`catalog.rs`), chống zip-slip, giải nén; cùng các import khác (xem dòng cuối) | `zip`, `sha2`, `minisign-verify` |
| `installer` | Những gì trình cài/gỡ (`hooks.nsh`) nhờ Glyx làm: `glyx --uninstall`, `--installed` | — |
| `protocol` | Handler cho `plugin://` (`http://plugin.localhost/<thư mục>/<path>`): phục vụ file tĩnh và SDK (`/_sdk/`), đặt CSP + MIME, chặn path traversal | `tauri` (`register_asynchronous_uri_scheme_protocol`) |
| `perm` | Gate: `(plugin_id, capability, arg) → allow/deny`, so với manifest đã cài | — |
| `bridge` | Lệnh `plugin_call`: chuyển từng method tới service, kể cả `openUrl` (`open_url`, chỉ http/https) | `tauri-plugin-opener` |
| `svc::net` | Proxy HTTP: kiểm allowlist domain, chặn IP nội bộ, timeout, giới hạn kích thước, cache TTL | `reqwest` (rustls), `tokio` |
| `svc::storage` | KV riêng cho từng plugin, thư mục `data\<plugin>\` (`disk.rs`), ghi gom, quota | `serde_json` |
| `scheduler` | Phát tick refresh theo interval của từng widget; khi ẩn chỉ widget ở tray/pill còn tick | `tokio` |
| `svc::system` | CPU/RAM/disk/uptime | `sysinfo` |
| `svc::keys` | Đếm phím qua Raw Input (`RIDEV_INPUTSINK`, cửa sổ message-only), lưu `state/keys.json` mỗi phút. Một từ = chữ/số rồi tới Space, Enter, Tab, `, . ; /`, phím mũi tên hoặc Esc; Backspace trừ một chữ; phím bấm khi giữ Ctrl/Alt/Win là phím tắt. Phím do phần mềm gửi (UniKey, SendInput) không có thiết bị nên bị bỏ qua. Trong lúc đang gõ (phím cuối cách chưa tới 10 s), scheduler làm mới widget có quyền `keys` mỗi giây; phím đầu tiên sau lúc nghỉ đánh thức scheduler ngay. Tốc độ (`lastMinute`) là số đếm của 60 giây gần nhất | `windows` |
| `svc::ai_usage` | Tổng hợp quota, token và số phiên của Claude Code và Codex từ log local và danh sách tiến trình (mục 11) | `sysinfo`, `zstd`, `notify` |
| `import` | Nhận deep link `glyx://import` hoặc file kéo thả, so diff với config hiện tại, backup trước khi ghi | `tauri-plugin-deep-link`, `flate2` |

### 3.2 Shell (`src/`, ES module thuần, không build)

- Không dùng framework UI, không bundler: WebView2 nạp thẳng các module trong `src/`. Mục tiêu ban đầu "< 50 KB" không còn đúng (bản 1.0 khoảng 700 KB JS chưa nén); phần chỉ dùng khi mở (Settings, Edit layout, Gallery, Widget lab, palette, launcher, import) nạp bằng `import()` để lần vẽ đầu chỉ cần dashboard.
- **Layout engine:** dựng trang, cột và widget từ config mà Rust gửi lên; mỗi widget instance là một `<iframe>`.
- **Bridge:** nhận `message` từ iframe và tra `event.source` ra `instanceId` (map do shell tự giữ) rồi gọi `invoke("plugin_call", { instanceId, method, args })` và trả kết quả lại qua `postMessage`.
- **Theme:** phát CSS variables (màu, font, radius) xuống các iframe qua event `theme`.
- **Màn hình hệ thống:** hộp thoại import (cả hai bản). Riêng bản Advanced có thêm Settings (chính là web configurator nhúng), Plugin Store và hộp thoại xác nhận quyền. Bản Minimal thay các màn này bằng nút *Edit config*, mở web configurator kèm config hiện tại.

### 3.3 Plugin SDK (`sdk/`)

- Gồm `glyx-sdk.js` (một script, khoảng 2900 dòng: bridge, `host.widget`, đo cỡ, menu, pet) và `glyx-sdk.css` (style cơ bản theo theme); `glyx-sdk.mjs` chỉ re-export cho trang dạng module.
- Host phục vụ hai file này tại `/_sdk/` trên origin của plugin (`protocol.rs`). Plugin chỉ cần `<script src="/_sdk/glyx-sdk.js"></script>` và `<link rel="stylesheet" href="/_sdk/glyx-sdk.css">`, không phải tự đóng gói SDK.
- Có file định nghĩa kiểu `glyx-sdk.d.ts` cho người viết plugin. Đó là hợp đồng của API; luật tương thích ở [widget-architecture.md §14](widget-architecture.md).

---

## 4. Mô hình gói (package)

> Mục này viết khi mọi gói đều là widget. Trong code, gói vẫn gọi là `plugin` (`plugins.rs`, `manifest.json`, `plugins/`); với người dùng, gói là thứ nó mang tới: widget, và sau này mini app, pet, assistant, plugin ([extension-kinds.md](extension-kinds.md)).

### 4.1 Cấu trúc gói

```
hackernews-1.2.0.glyx        (thực chất là file zip)
├── manifest.json
├── index.html               (entry)
├── main.js
├── style.css
├── icon.svg
└── README.md
```

Widget khai báo (`"kind": "data"`) chỉ cần `manifest.json`: host phục vụ trang của nó (docs/widget-architecture.md §13.20).

Giới hạn kích thước: gói tải về tối đa 12 MB, sau giải nén tối đa 16 MB (nâng từ 4/8 MB cho pet kèm sprite, [extension-kinds.md](extension-kinds.md) §4) (tính theo số byte giải nén thật, không theo kích thước khai trong zip) và tối đa 300 file.

### 4.2 Manifest

```json
{
  "id": "community.hackernews",
  "name": "Hacker News",
  "version": "1.2.0",
  "apiVersion": 1,
  "description": "Top stories from Hacker News",
  "author": "someone",
  "license": "MIT",
  "entry": "index.html",
  "icon": "icon.svg",
  "permissions": {
    "net": ["hacker-news.firebaseio.com"],
    "storage": true
  },
  "refresh": { "default": "10m", "min": "1m" },
  "size": { "minHeight": 120, "defaultHeight": 320 },
  "config": {
    "limit":     { "type": "number",  "default": 15, "min": 1, "max": 50, "label": "Số bài" },
    "showScore": { "type": "boolean", "default": true }
  }
}
```

**Quy tắc**

- `id` có dạng reverse-DNS, chỉ gồm `[a-z0-9.-]`. Prefix `glyx.` được dành riêng cho plugin chính thức.
- `name` và `description` là chuỗi hoặc mỗi ngôn ngữ một chuỗi (`{ "en": "Notes", "vi": "Ghi chú" }`): Glyx hiện theo ngôn ngữ của Windows, không có thì tiếng Anh, và tìm theo mọi ngôn ngữ ([widget-architecture.md](widget-architecture.md) §13.25).
- `summary` (tuỳ chọn, cùng dạng): một câu ngắn, tối đa 90 ký tự mỗi ngôn ngữ, cho chỗ thẻ chỉ đủ một câu (Add widget, Gallery, Mini apps, Services & commands); `description` là bản đầy đủ, ở mục Giới thiệu của widget và khi trỏ vào thẻ. Không có thì thẻ hiện `description`, cắt còn 3 dòng; dài quá thì host báo tác giả.
- `screenshots` (tuỳ chọn): `[{ "src": "shots/month.webp", "caption"?: chữ }]`, tối đa 8 ảnh trong gói (webp, png, jpg), cho trang chi tiết của plugin ([plugin-detail.md](plugin-detail.md)).
- `apiVersion` phải nằm trong tập host hỗ trợ; nếu không, plugin bị đánh dấu *incompatible* và không được nạp. Host hiện nói API 3: bản 3 thêm `contributes`, những gì gói mang tới ngoài widget (mini app, pet, assistant, plugin), xem [extension-kinds.md](extension-kinds.md) §2.2 và §8.
- Kiểu dữ liệu trong `config`: `string | number | boolean | enum | string[] | url | secret`. Schema này dùng cho hai việc: validate `glyx.yml` và tự sinh form trong Settings.
- Giá trị kiểu `secret` không bao giờ được ghi vào YAML. Host lưu chúng trong **Windows Credential Manager**, YAML không giữ gì; hoặc YAML ghi `${env:NAME}` để lấy từ biến môi trường. Chi tiết ở [settings.md §6](settings.md).

### 4.3 Quyền (permissions)

| Quyền | Ý nghĩa | Mặc định |
|---|---|---|
| `net: [domains]` | `host.fetch` tới các domain trong danh sách; `*.example.com` khớp subdomain | Không có |
| `net.lan: true` | Cho gọi địa chỉ private/loopback (192.168.x, 10.x, localhost), dùng để giám sát server nội bộ | **Cảnh báo đỏ** |
| `images: [domains]` | Hiện ảnh từ các domain này, ngoài các domain trong `net` (ảnh cũng là một request, mục 12); `"*"` là mọi site https, ví dụ thumbnail của feed do user thêm | Chỉ domain cố định trong `net` |
| `storage: true` | KV riêng, quota 16 MB (mỗi khoá một file, một giá trị state tối đa 1 MB) | Không có |
| `system: true` | CPU/RAM/disk/uptime, tốc độ mạng và địa chỉ của adapter, pin | Không có |
| `media: true` | Thấy cái đang phát ở mọi app qua media controls của Windows (app, tên bài, nghệ sĩ, ảnh bìa, vị trí) và phát, dừng, chuyển bài (`svc::media`, `host.media()`) | Không có |
| `video: ["youtube"]` | Shell vẽ player của nhà cung cấp (hiện chỉ `"youtube"`) đè lên card của widget (`host.video`). Player là frame của shell, trang của widget không bao giờ tự gọi tới nhà cung cấp (`perm.rs` `check_video`) | Không có |
| `clipboard: true` | Ghi chữ vào clipboard bằng `host.clipboard.write` (`svc::clipboard`). Copy trong menu của item không cần quyền này | Không có |
| `keys: true` | Số lần nhấn phím và số từ đã gõ ở mọi app, theo từng 15 phút. Không bao giờ biết phím nào; host chỉ nghe bàn phím khi dashboard có widget mang quyền này | Không có |
| `notify: true` | Gửi notification của Windows. Tiêu đề luôn bắt đầu bằng tên widget để plugin không giả làm app khác; tối đa 5 cái mỗi phút cho mỗi widget, tiêu đề 80 ký tự, nội dung 240 ký tự | Không có |
| `label: true` | Hiện widget ở icon tray, thanh progress trên nút taskbar và pill nổi (mục 13.1). Chỉ có hiệu lực với widget có tên trong `label.tray` / `label.pills` | Không có |
| `ai.usage: ["claude", "codex"]` | Nhận số liệu đã tổng hợp từ `svc::ai_usage` (token, % quota, số phiên, tên project). Plugin không đọc file trực tiếp | Không có |
| `cursor: true` | Pet nghe vị trí con trỏ trên dashboard lúc nó hiện, và được host hỏi điểm nào là của nó ([extension-kinds.md](extension-kinds.md) §4) | Không có |
| `share: true` | Assistant đọc tóm tắt của các widget người dùng cho phép ở Settings › Assistant, và cả nội dung những gì người dùng đánh dấu trong mini app khai `share.text` (Notes: ghi chú *Assistant can read*, tối đa 10, 24000 ký tự) ([extension-kinds.md](extension-kinds.md) §4.5) | Không có; từng widget, app và ghi chú mặc định tắt |
| `commands: ["<plugin>/<lệnh>"]` | Chạy các lệnh có `input` của plugin khác bằng `host.commands.run`, tối đa 16 (`perm.rs` `check_command`, mỗi widget một lần mỗi 300 ms); không do thao tác của người dùng thì hỏi trước. Gói gọi chỉ biết lệnh có chạy được không ([extension-kinds.md](extension-kinds.md) §5) | Không có |
| *(luôn có)* | `config`, `theme`, `openUrl` (chỉ http/https; mỗi gói tối đa 3 lần liền rồi 1 lần mỗi 2 s; không có thao tác của người dùng, hay từ frame không ai thấy, thì hỏi trước), `resize`, `log` | — |

Khi cài plugin hoặc khi bản cập nhật **thêm** quyền mới, host hiện hộp thoại để user đồng ý: lúc cài, `import/mod.rs` so quyền của gói mới với gói đang cài và đưa những quyền thêm vào (`added`) lên hộp thoại. Không có file quyền đã đồng ý riêng: đồng ý là cài gói, và ở mỗi lệnh gọi Rust (`perm.rs`) so với manifest của gói đang cài.

**Xin thêm quyền** (với mọi plugin, `host.permissions`, `bridge/permissions.rs`). Plugin có thêm quyền chỉ bằng hai đường:

- **Quyền manifest không khai**: không bao giờ xin được lúc chạy (`permissions.request` trả `UNDECLARED`). Chỉ một bản mới có khai quyền đó mới có nó, và bản đó đi qua hộp thoại cài, nơi quyền mới được nêu riêng (`added`). Vì vậy bản 1 không xin quyền A thì không bao giờ có A; bản 2 xin thêm A thì người dùng thấy A trong hộp thoại cập nhật, đồng ý mới cài (test `an_update_that_asks_for_more_says_so`, `a_permission_comes_with_the_version_that_declares_it`).
- **Quyền manifest có khai mà người dùng đã tắt** trong Cài đặt › Quyền (`perm.rs` `REVOCABLE`: `lan` từng phạm vi, `commands` từng lệnh, `net.lan`, `clipboard`, `media`, `keys`): plugin xin lại được bằng `host.permissions.request(perm, scope?)`, chỉ từ một cú bấm trong trang người dùng đang thấy (`frame-calls.js`, không thì `NO_GESTURE`). Glyx hỏi bằng hộp thoại của chính nó (*Cho phép* / *Không cho*); đồng ý thì bật như Cài đặt bật, có ghi nhật ký truy cập. Người dùng nói không thì cùng lời xin đó được trả *không* ngay, không hỏi, trong 10 phút. Quyền đang có thì trả `{ granted: true }` không hỏi. `host.permissions.list()` cho biết quyền nào đang bật.

Quyền đã tắt thì bản cập nhật không bật lại: chỉ người dùng bật lại, trong Cài đặt hay khi plugin xin.

### 4.4 SDK API (apiVersion 1)

Quota Claude chính xác không còn là quyền riêng (`ai.usage.exact` trong bản nháp): nó đến từ đăng nhập Claude Code hoặc statusline (mục 11.2b), và chỉ widget có sẵn gọi được các lệnh bật nó.

Đây là bề mặt của apiVersion 1. Bề mặt đầy đủ hiện tại (apiVersion 3; bản 2 thêm `actions`, panel, `glance`, `cache`, `onTick`, `items`, ..., bản 3 thêm `contributes`) nằm trong `sdk/glyx-sdk.d.ts`, nguồn duy nhất của API; docs/widget-data.md §4 giải thích từng phần.

```ts
interface GlyxHost {
  // Data
  config<T = Record<string, unknown>>(): Promise<T>;
  fetch(url: string, init?: { method?: "GET" | "POST"; headers?: Record<string,string>;
        body?: string; cacheTtl?: string }): Promise<{ status: number; headers: Record<string,string>; text: string }>;
  fetchJson<T>(url: string, init?: ...): Promise<T>;
  storage: { get<T>(k: string): Promise<T | null>; set(k: string, v: unknown): Promise<void>; delete(k: string): Promise<void> };
  system(): Promise<{ cpu: number; memUsed: number; memTotal: number; disks: {...}[]; uptime: number }>;
  aiUsage(): Promise<AiUsageSnapshot>;   // cần quyền ai.usage, xem mục 11.4

  // Lifecycle
  onRefresh(cb: (reason: "init" | "interval" | "manual" | "config") => void | Promise<void>): void;
  // Làm mới ngay. Như refresh của shell (nút trên thẻ, *Refresh all* trong menu ⋯, F5/Ctrl+R): trong lượt này
  // fetch và aiUsage gửi `fresh: true`, host bỏ cache (fetch chỉ dùng lại kết quả < 5 s,
  // aiUsage gọi lại API quota, tối đa mỗi 15 s). `{ fresh: false }` thì chỉ vẽ lại từ cache.
  refresh(opts?: { fresh?: boolean }): void;
  onTheme(cb: (vars: Record<string,string>) => void): void;   // SDK tự áp CSS vars, cb là tuỳ chọn

  // UI
  openUrl(url: string): Promise<void>;
  resize(height?: number): void;          // không truyền tham số thì SDK tự đo bằng ResizeObserver
  setStatus(s: "ok" | "loading" | "error", message?: string): void;  // shell vẽ badge trên header widget
  label: {                                // cần quyền label và có tên trong label.tray/pills, xem mục 13.1
    set(l: { channel?: string; icon?: string; text?: string; sub?: string; tooltip?: string;
             progress?: number; level?: "ok" | "warn" | "error";
             rows?: { name: string; value: string; progress?: number; level?: string; note?: string;
                      spark?: number[] }[] }): Promise<void>;
    clear(channel?: string): Promise<void>;
    emoji(ch: string, size?: number): string;            // icon PNG từ emoji màu
    svg(markup: string, size?: number): Promise<string>;  // icon PNG từ SVG
  };
  notify(title: string, body?: string): Promise<void>;
  log(level: "debug"|"info"|"warn"|"error", ...args: unknown[]): void;
}
declare const host: GlyxHost;
```

**Giao thức bridge** (postMessage, có version):

```
iframe → shell : { glyx: 1, id: <reqId>, method: "fetch", args: [...] }
shell  → iframe: { glyx: 1, id: <reqId>, ok: true, result: ... } | { ..., ok: false, error: { code, message } }
shell  → iframe: { glyx: 1, event: "refresh" | "theme" | "config", data: ... }
shell  → iframe: { glyx: 1, event: "measure", data: { seq, widths: [px, ...] } }
iframe → shell : { glyx: 1, type: "measured", seq, profile: [{ width, height, compact, lists: [{ items, height }], parts: [{ part, keep, height }] }] }
```

`measure` (cho Smart layout, docs/ui/free-grid-layout.md §3.1): SDK đặt tạm trang về từng độ rộng với lớp cỡ tương ứng, đo chiều cao của tất cả nội dung (`height`, lớp cỡ cao) và của bố cục thẻ thấp (`compact`, lớp `short`: phần CSS tự giấu khi thấp), các danh sách `data-fit` (số mục, chiều cao một mục) và các phần bỏ được (`data-part` / `data-keep`), rồi trả trang về như cũ mà không báo plugin. Shell (`main.js measureWidget`) đổi px ra hàng.

Mã lỗi chuẩn (`ErrorCode` trong `sdk/glyx-sdk.d.ts`): `PERMISSION_DENIED`, `NET_BLOCKED`, `NET_ERROR`, `TIMEOUT`, `TOO_LARGE`, `QUOTA_EXCEEDED`, `RATE_LIMITED`, `BAD_ARGS`, `HTTP_ERROR`, `CONFLICT`, `INTERNAL`, cùng các mã của lời gọi người dùng trả lời (`CANCELLED`, `BUSY`, `NO_GESTURE`, `NOT_SAVED`), của lệnh và gói (`NOT_FOUND`, `UNSUPPORTED`, `NOT_INSTALLED`, `FRAME_CLOSED`, `NO_CARD`, `BLOCKED`, `NOT_RUN`, `FAILED`) và của state (`READ_ONLY`, `PARTIAL`…). Danh sách đầy đủ ở `.d.ts`; nó để ngỏ, widget phải chịu được mã lạ (widget-architecture.md §14).

---

## 5. Cấu hình `glyx.yml`

```yaml
theme:
  preset: dark            # dark | light | system
  accent: "#7aa2f7"

window:
  mode: widget            # normal | top | widget | tray
  position: { x: 40, y: 40 }
  size: { width: 1200, height: 800 }
  opacity: 1.0

label:                    # xem mục 13.1
  tray: glyx.weather
  pills: [glyx.system#cpu, glyx.claude-usage]

pages:
  - name: Home
    columns:
      - size: small
        widgets:
          - plugin: glyx.weather
            config: { location: "Hanoi" }
          - plugin: glyx.system
      - size: full
        widgets:
          - plugin: glyx.rss
            title: Tech news
            refresh: 15m
            config:
              feeds:
                - https://hnrss.org/frontpage
                - https://www.theverge.com/rss/index.xml
          - plugin: community.hackernews
            config: { limit: 20 }
```

- **Lưới:** ví dụ trên viết theo dạng `columns` của bản nháp. Từ 1.0 mỗi trang là lưới 24 ô (`x`, `y`, `cols`, `rows` của từng widget, [grid.md](grid.md), `src-tauri/sample.glyx.yml`); host vẫn đọc dạng cũ và chuyển nó lúc khởi động.
- **Vị trí:** `%APPDATA%\Glyx\glyx.yml`. Lần chạy đầu, host tạo file mẫu.
- **Định dạng:** app đọc được cả `glyx.yml` lẫn `glyx.json` (cùng một schema, công bố dưới dạng JSON Schema). Web configurator xuất JSON. Khi import, app ghi lại thành YAML và lưu bản cũ vào `glyx.yml.bak`.
- **Reload:** host theo dõi file với debounce 300 ms rồi validate. Nếu file hợp lệ thì gửi diff tới shell, và shell chỉ dựng lại các widget có thay đổi. Nếu lỗi thì giữ config cũ và hiện banner lỗi kèm số dòng.
- **Settings UI** sửa thẳng file này (round-trip YAML). Comment có thể bị mất khi app ghi lại file; đây là hạn chế đã biết, xem câu hỏi mở Q3.
- **Thiết kế chi tiết** của config và Settings (tầng lưu trữ, schema widget, secret, màn Settings, luồng ghi): [settings.md](settings.md). Theo đó `window.position` / `window.size` ở ví dụ trên chuyển sang `state/window.json` (mục 6).

---

## 6. Vị trí dữ liệu

```
<install dir>\resources\plugins\glyx.*\     plugin built-in (read-only, cập nhật cùng app)
%APPDATA%\Glyx\                           (đổi được ở Settings › Data; state\location.json)
├── glyx.yml, glyx.yml.bak, backup\        config và các bản sao (backups.rs)
├── plugins\<id>\                         gói user cài (ghi đè được built-in cùng id)
├── state\                                prefs.json, keys.json, overlay, alarm, vị trí cửa sổ
├── data\<plugin>\                        storage của từng plugin, một thư mục (widget-data.md §5.3.7)
├── packs\                                pack tải về (packs.md)
├── claude-status\                        quota từ statusline của Claude Code, dọn sau 8 ngày
└── jump-icons\                           icon của jump list trên taskbar
%LOCALAPPDATA%\app.glyx.desktop\          logs\glyx.log (tối đa 1 MB), dữ liệu WebView2
```

---

## 7. Luồng chính

### 7.1 Khởi động

1. Kiểm tra single-instance; nếu đã có instance chạy thì focus cửa sổ cũ rồi thoát.
2. Đọc `glyx.yml`, quét plugin, kiểm tra manifest và `apiVersion`.
3. Tạo cửa sổ theo `window.mode`; shell nhận `{ layout, plugins, theme }`.
4. Shell tạo iframe `src="plugin://<id>/<entry>?i=<instanceId>"`.
5. Plugin bắt tay qua SDK (`ready`), rồi host gửi `theme`, `config` và `refresh("init")`.
6. Request đầu tiên trả cache cũ ngay (stale-while-revalidate) để đạt mục tiêu G2.

### 7.2 Cài plugin

```
Store/zip ──► tải về temp ──► sha256 khớp registry? ──► chữ ký hợp lệ?
          ──► giải nén vào temp (chặn ../, symlink, giới hạn size) ──► validate manifest
          ──► hộp thoại quyền ──(đồng ý)──► rename nguyên tử vào plugins\<id>\
          ──► lưu grants ──► phát event plugins-changed (không cần restart)
```

- Đã hiện thực cho gallery (`catalog.rs`): không ký từng gói, mà ký `catalog.json` của glyx.org (`catalog.json.sig`, `tauri signer sign` với key phát hành, kiểm bằng `plugins.updater.pubkey` qua `minisign-verify`); mỗi source trong catalog ghi `sha256` của zip. Gói trùng sha256, id và version với catalog đã ký là "From the Glyx gallery"; gói tải từ đúng địa chỉ gallery mà khác sha256 thì bị từ chối; còn lại (gói riêng, catalog không đọc được hay chữ ký không khớp) cài được, kèm cảnh báo "chưa xác minh" và lý do. Catalog người dùng thêm có public key cũng được kiểm như vậy; catalog không key không bảo lãnh gói nào ([catalogs.md](catalogs.md) §6).
- Zip **không có chữ ký**, cài từ file local: được phép, nhưng hiện cảnh báo "chưa xác minh".
- Gỡ plugin: xoá thư mục và grants. Dữ liệu `data\<id>.json` được giữ lại trừ khi user tick "xoá dữ liệu".

### 7.3 Refresh và tiết kiệm tài nguyên

- **Scheduler ở Rust là nguồn nhịp duy nhất.** Plugin không nên tự `setInterval`; SDK cảnh báo một lần trong log khi trang dùng nó.
- Cửa sổ chính cố ý luôn "visible" với WebView2 (frame ẩn phải chạy tiếp), nên shell tự báo: khi cửa sổ ẩn, mọi thẻ, panel, màn hình và pet nhận `visible: false`; `host.visible` / `host.onVisibility(cb)` cho trang biết, `onTick` dừng (trừ frame ẩn chạy cho tray, pill), nhịp 1 s của `host.widget` thành 1 phút.
- Khi cửa sổ bị minimize, ẩn xuống tray, hoặc màn hình khoá: dừng tick. Khi hiện lại: refresh các widget đã quá hạn.
- Ngoại lệ: các widget có tên trong `label.tray` / `label.pills` (mục 13.1) vẫn tick khi cửa sổ ẩn, để icon tray và pill không bị đứng. Iframe của nó vẫn chạy trong WebView2 ở chế độ low-memory.
- Thêm jitter ±10% để tránh nhiều widget gọi mạng cùng lúc.
- Cache net được chia sẻ theo key (URL + header). Hai widget dùng chung một feed chỉ tốn một request.

---

## 8. Registry và phân phối

> Bản thiết kế gốc dưới đây (`index.json` nhiều phiên bản, chữ ký từng gói, tự cập nhật gói) chưa làm. Thứ đã làm là gallery: `catalog.json` của glyx.org được ký một lần, mỗi gói ghi `sha256` (mục 7.2, [catalogs.md](catalogs.md)); gói không tự cập nhật, người dùng bấm *Update* trong Gallery.

**`index.json`** (host trên GitHub Pages hoặc một URL tuỳ chỉnh):

```json
{
  "schema": 1,
  "generated": "2026-10-28T00:00:00Z",
  "plugins": [
    {
      "id": "community.hackernews",
      "name": "Hacker News",
      "description": "Top stories from Hacker News",
      "latest": "1.2.0",
      "versions": [
        { "version": "1.2.0", "apiVersion": 1,
          "url": "https://.../community.hackernews-1.2.0.glyx",
          "sha256": "…", "signature": "…minisign…", "permissions": { "net": ["hacker-news.firebaseio.com"] } }
      ]
    }
  ]
}
```

- `index.json` có chữ ký riêng (`index.json.minisig`). Public key của registry chính thức được nhúng sẵn trong binary.
- User có thể thêm registry khác, ví dụ registry nội bộ công ty, kèm public key của nó. Hai registry khác nhau không được dùng trùng `id`.
- Cập nhật: host kiểm tra mỗi ngày một lần hoặc khi user bấm. Plugin tự cập nhật nếu **không thêm quyền mới**; nếu có quyền mới thì phải hỏi user.
- Bản thân app cập nhật qua `tauri-plugin-updater` (ở phase 3).

---

## 9. Web configurator

Trang static (GitHub Pages, ví dụ `glyx.app/configure`), không backend, không tài khoản. Mọi xử lý đều chạy trong trình duyệt.

### 9.1 Luồng

1. **Template:** chọn mẫu dựng sẵn (Dev, Tin tức VN, Server ops, AI dev...) hoặc bắt đầu từ trang trống.
2. **Layout:** trang, cột, kéo thả widget.
3. **Widgets:** form cấu hình tự sinh từ schema `config` trong manifest của từng plugin built-in.
4. **Feeds:** chọn từ catalog, nhập URL, kết nối aggregator self-host hoặc import OPML (mục 10).
5. **Export**, một trong ba cách:
   - **Open in Glyx:** deep link `glyx://import?c=<base64url(deflate(json))>`. Config lớn hơn ~32 KB thì chuyển sang tải file.
   - **Download `glyx.json`:** kéo thả vào cửa sổ Glyx, hoặc chọn *Import config…* trong menu tray.
   - **Copy share link:** config nằm trong fragment `#c=...` nên không bao giờ gửi lên server. Người nhận mở link là thấy đúng dashboard đó và chỉnh tiếp được.

Chiều ngược lại: nút *Edit config* trong app mở configurator, kèm config hiện tại trong fragment (đã bỏ mọi tham chiếu tới secret).

### 9.2 Xem trước trực tiếp

Configurator chạy **chính code của plugin built-in** trong iframe, với một host giả (`mock-host.js`) trả dữ liệu mẫu thay vì gọi mạng. Nhờ vậy preview trên web giống hệt app mà không phải viết lại UI. Feed trong catalog dùng snapshot mẫu do CI tạo (mục 10.1). Feed tự nhập dùng dữ liệu giả, vì trình duyệt bị CORS chặn.

### 9.3 Nguyên tắc

- Web không có ô nhập secret. Field kiểu `secret` chỉ hiện ghi chú "nhập trong app".
- Không analytics, không cookie.
- Bản Advanced nhúng chính bản build này vào app (chạy offline, ghi thẳng vào config), nên chỉ có **một** editor để bảo trì.
- Mọi lần import đều đi qua hộp thoại diff trong app (mục 12).

---

### 9.4 Import trong app (đã hiện thực, `src-tauri/src/import/mod.rs`)

- **Ba loại:**
  - **Template:** một hay nhiều trang, viết như một `glyx.yml`. Dùng template là **thêm** các trang của nó cạnh trang của bạn, không bao giờ thay cả dashboard (việc đó thuộc về Settings › Backups và config của bundle). Link `glyx://import?c=<base64url(deflate-raw(json))>` hoặc `glyx://import?url=<https>`.
  - **Widget:** một widget đã cấu hình. Link `glyx://add?w=...` hoặc `glyx://add?url=...`.
  - **Source:** gói plugin `.zip` (chỉ bản Full). Link `glyx://install?url=...`, có thể kèm `&sha256=<hex>`: gói tải về phải có đúng SHA-256 đó, nếu không thì bị từ chối và không cài gì. Gallery tự thêm `sha256` khi catalog có trường này.
  - **Pack** [đề xuất]: gói chỉ có dữ liệu cho một plugin (gói ngôn ngữ của Vocab, hình minh hoạ), người dùng chọn tải trong app. Xem [packs.md](packs.md).
  - **Bundle** (`"format": "glyx-bundle"`, xuất từ Settings › Data): chỉ mở từ Settings › Widget data › Import hay file kéo thả; sau một link `glyx://` thì bị từ chối (`BUNDLE_BY_LINK`). Mặc định chỉ gộp dữ liệu; thay `glyx.yml` bằng config của bundle cần tick riêng *Replace my dashboard with its glyx.yml*. Tóm tắt liệt kê cả pet, assistant, services, mini app, tray, pill, cửa sổ; import không bao giờ bật `pet.share` hay `assistant.share`, và secret của pet, assistant hay service bị bundle đổi config thì bị xoá.
- **Đường vào:**
  - Link `glyx://`. Scheme được đăng ký mỗi lần app khởi động (HKCU). Nếu Glyx đang chạy, link được chuyển sang instance đó qua single-instance.
  - Kéo thả file vào cửa sổ (HTML5 drop, gửi qua `import_file`).
  - Truyền đường dẫn file khi chạy `glyx.exe`.
- **Nhận diện file:**
  - `.zip` là source.
  - Tài liệu có `plugin` mà không có `pages` là widget.
  - Còn lại là template. Template phải có `pages` (dạng danh sách) và ít nhất một trang, nếu không sẽ bị từ chối. (glyx.yml của bundle vẫn đọc như một config thay cả file: ở đó `pages: []` được nhận, và bản tóm tắt liệt kê mọi trang bị xoá.)
  - Link `glyx://import` mà nội dung là widget thì được thêm như widget. Chiều ngược lại không áp dụng: template sau link `add` không bao giờ được dùng làm template.
- **Tải theo `url`:**
  - Chỉ HTTPS tới host public. Kiểm tra cả sau mỗi redirect, tối đa 5 lần.
  - Template và widget tối đa 512 KB; gói tối đa 12 MB.
- **Gói source:**
  - Tối đa 300 file và 8 MB sau giải nén.
  - Từ chối path thoát ra ngoài thư mục.
  - `manifest.json` nằm ở gốc hoặc trong đúng một thư mục con.
  - Id hợp lệ, không thuộc `glyx.*`, đúng `apiVersion`, có file entry, schema hợp lệ.
  - Cài vào `plugins/<id>`: ghi ra thư mục tạm rồi đổi tên. Bản cũ (nếu có) bị thay, hộp thoại ghi rõ là bản cập nhật.
- **Không bao giờ tự áp dụng.** Shell hiện hộp thoại riêng cho từng loại:
  - **Template** (`prepare_pages`): danh sách trang sẽ thêm và số widget. Trang trùng tên với trang của bạn (không phân biệt hoa thường) được thêm thành "News 2". Widget của template mất `id` của nó và nhận id mới khi áp dụng (`fresh_id`, tránh cả id trong thùng rác), nên bắt đầu trống.
    - **Look** của template (`theme`, và `moments` khi bạn chưa có moment nào, trỏ theo tên trang mới) là một ô tick riêng *Also use its look*, mặc định tắt, kèm diff của chính nó. Bạn đã có moments thì moments của template bị bỏ, có cảnh báo.
    - Không bao giờ dùng: chế độ cửa sổ, `label` (tray, pills), pet, assistant, services, apps của template.
  - **Widget:** chọn trang. Widget được thêm vào cột ít widget nhất.
  - **Source:** liệt kê quyền bằng lời, kèm tuỳ chọn thêm luôn một widget. Khi cập nhật, quyền mà bản đang cài không có được đánh dấu **New**. Bản cũ hơn bản đang cài hiện là "Go back to …" kèm cảnh báo (so phiên bản theo semver, `cmp_version`).
- **Cảnh báo:**
  - Source chưa cài.
  - URL trỏ vào mạng nội bộ.
- **Apply:**
  - Template và widget dùng `apply_to_file` (`Insert /pages/-`, và `Set /theme`, `/moments` khi chọn look), nên id tự đánh của widget của bạn được giữ. Chỉ glyx.yml của bundle (`use_template`) ghi đè file. `import_apply` nhận thêm `look`.
  - Cả hai đều backup như khi lưu từ Settings (`glyx.yml.bak` và thư mục `backup/`).
- **Nếu shell chưa sẵn sàng** (ví dụ link vừa khởi động app), shell gọi `import_pending` sau lần tải đầu để lấy lại hộp thoại.
- **Gallery:** catalog trên glyx.org (repo `glyxapp/website`).
  - `tools/build.py` đóng gói `sources/<id>` thành zip, kiểm tra template và widget, rồi sinh `catalog/catalog.json`.
  - Trang `/templates/` và `/widgets/` đọc file đó.
  - `tools/capture-previews.mjs` chụp ảnh preview (`catalog/previews/`) từ một bản Glyx dev thật, chạy cô lập. Lúc chụp, ảnh tin RSS và danh sách session AI được tắt để ảnh đăng công khai không chứa ảnh báo chí hay thư mục trên máy.
- **Gallery trong app** (`src/gallery.js`, mục *Settings › Gallery* và link trong khung "Add widget"):
  - Đọc catalog qua `gallery_catalog`. Có tab Templates / Widgets, ô tìm kiếm, lọc theo tag và ảnh preview phóng to được.
  - Widget của gallery nằm trong *Add widget* (settings.md §7.4), cạnh widget đã cài: mỗi widget là một chip trên thẻ plugin của nó. Bấm chip thì `gallery_widget` đọc link `glyx://add`, kiểm tra như một import, rồi widget được thêm như một preset.
  - Nút trên mỗi thẻ mở đúng link `glyx://` mà website dùng, nên đi qua cùng luồng kiểm tra và xác nhận.
  - Nhãn nút source theo trạng thái cài đặt (`gallery_installed`): Install / Update from x (chỉ khi bản trong catalog mới hơn) / Installed; source cài từ ngoài (không builtin) có thêm Uninstall (`plugin_uninstall`, cũng có trên thẻ Add widget), widget của nó ở lại trang và data giữ đến khi Widget data xoá.
  - Chip widget gửi kèm plugin của thẻ cho `gallery_widget`; setup của plugin khác bị từ chối.
  - Có nút "Import a file…".
- **Chạy bản dev cô lập** (chỉ bản debug):
  - `GLYX_CONFIG_DIR` dùng thư mục config riêng và bỏ single-instance. Kèm `WEBVIEW2_USER_DATA_FOLDER` riêng.
  - `GLYX_CATALOG_FILE` đọc catalog local thay vì glyx.org.
  - Catalog ngoài glyx.org: người dùng thêm ở Settings › Gallery › Catalogs (lưu `state/prefs.json`, không vào glyx.yml); mục của chúng hiện chung, ghi "from <tên>", có bộ lọc *From*; chỉ catalog có public key do người dùng nhập mới bảo lãnh gói. Xem [catalogs.md](catalogs.md).
- **Ví dụ và test trong app thật:** `examples/imports/` có một ví dụ cho mỗi loại import và `test-app.mjs` chạy chúng trên một bản dev cô lập (xem README trong đó).

## 10. Nguồn feed

Widget `glyx.rss` nhận feed từ bốn nguồn, và trộn được nhiều nguồn trong cùng một widget.

### 10.1 Catalog có sẵn

- File `catalog/feeds.json` trong repo registry. Ai cũng gửi PR thêm feed được.
- Mỗi mục gồm: `id`, `name`, `url`, `site`, `lang`, `category`, `icon`, `sample` (snapshot 5 bài gần nhất).
- CI chạy hằng tuần: tải từng feed, cập nhật `sample`, và đánh dấu `dead` nếu lỗi 3 lần liên tiếp (feed đó bị ẩn khỏi configurator).
- App không phụ thuộc catalog lúc chạy: config chỉ lưu URL feed, catalog chỉ phục vụ việc chọn.

### 10.2 URL tự nhập

Nhận bất kỳ RSS, Atom hoặc JSON Feed nào, kể cả feed nội bộ. Feed ở địa chỉ private cần quyền `net.lan`, và hộp thoại import sẽ cảnh báo riêng.

### 10.3 Aggregator self-host

| Loại | Kết nối | Lợi ích |
|---|---|---|
| Miniflux | REST API + API key | Đồng bộ trạng thái đã đọc với điện thoại |
| FreshRSS | Google Reader API | Như trên |
| RSSHub | Chỉ là URL feed | Tạo feed cho trang không có RSS |

API key nhập trong app và lưu trong Credential Manager.

### 10.4 OPML

Import/export OPML để chuyển qua lại với Feedly, Inoreader, NetNewsWire... Có ở cả web configurator lẫn app. File OPML được parse ngay trong trình duyệt, không upload đi đâu.

---

## 11. AI usage (Claude Code, Codex)

Hai widget built-in `glyx.claude-usage` và `glyx.chatgpt-usage` (tách từ `glyx.ai-usage` cũ, vì không phải ai cũng dùng cả hai) hiện quota và token. Phần danh sách phiên đã bỏ. Toàn bộ dữ liệu lấy **local**. Mặc định widget không gọi mạng và không đọc credentials.

### 11.1 Nguồn dữ liệu

| Thông tin | Nguồn | Độ chính xác |
|---|---|---|
| Token Claude theo phiên, ngày, model | `~/.claude/projects/**/*.jsonl`, trường `usage` (input, output, cache creation/read, thinking) | Chính xác |
| Chi phí quy đổi | Token × bảng giá API (`pricing.json` đóng gói cùng app, cập nhật theo bản phát hành) | Ước tính, ghi rõ "API-equivalent" |
| % quota Claude (5 giờ / tuần) | Mặc định: ước tính theo block 5 giờ từ log local. Tuỳ chọn: endpoint chính xác (11.3) | Ước tính, hoặc chính xác nếu bật 11.3 |
| % quota Codex (5 giờ / tuần) | `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl.zst`: các bản ghi `event_msg` có `payload.type = "token_count"` chứa `payload.rate_limits.primary` / `secondary` (`used_percent`, `window_minutes` 300 / 10080, `resets_at` dạng epoch) và `plan_type`. Token cộng dồn nằm ở `payload.info.total_token_usage`; `input_tokens` gồm cả `cached_input_tokens` và `cache_write_input_tokens`, nên Glyx tách ra như của Claude | Chính xác (server trả về). Đã xác minh ngày 2026-10-28 |
| Số phiên đang chạy | Danh sách tiến trình (11.2), kết hợp transcript được ghi trong 2 phút gần nhất | Chính xác nếu lọc đúng |
| Tên project của phiên | Trường `cwd` trong transcript | Chính xác |

### 11.2 Đếm phiên

Kết quả đo trên một máy thật (2026-10-28):

- 16 `claude.exe` thuộc app desktop (`WindowsApps\Claude_*`).
- 16 `claude.exe` thuộc Claude Code (`%APPDATA%\Claude\claude-code\<version>\`).
- 2 `codex.exe`.

Nếu đếm theo tên file thì sẽ ra 32 "phiên Claude", sai hoàn toàn. Khảo sát cây tiến trình cho thấy app desktop khởi động một `claude-code\<version>\claude.exe` cho mỗi phiên đang mở (gồm cả phiên đang rảnh). Hai `codex.exe` là backend của app ChatGPT, không phải phiên. Quy tắc đếm:

1. **Đang mở (open):** tiến trình gốc có đường dẫn chứa `\claude-code\` hoặc `\.local\bin\claude.exe`. Với Codex là `codex.exe` nằm ngoài `\OpenAI\Codex\`, tức chỉ tính CLI.
2. **Đang hoạt động (active):** transcript hoặc rollout được ghi trong 2 phút gần nhất. Danh sách phiên hiển thị các phiên có hoạt động trong 30 phút gần nhất, lấy tên project từ `cwd`.

### 11.2b Cập nhật v0.1.1 (2026-10-28)

Sau khi user phản hồi rằng số liệu Claude sai, có ba thay đổi:

- **Quota Claude chính xác lấy qua statusline bridge.** Claude Code truyền `rate_limits` (5h và 7d: `used_percentage`, `resets_at`) cho lệnh statusline. Chính `glyx.exe --claude-statusline` đóng vai lệnh này: lưu số liệu vào `%APPDATA%\Glyx\claude-status\` rồi thoát ngay, không mở cửa sổ. Không cần đụng tới credentials, cũng không cần Node.
- **Bật bằng một cú bấm.** Widget có nút "Show exact quota". Glyx hiện hộp thoại native (plugin không vẽ hay bấm hộ được), backup `settings.json`, lưu lại statusline cũ để khôi phục, và giữ nguyên thứ tự key (`serde_json` bật `preserve_order`). Nút "Turn off" khôi phục cấu hình cũ. Chi tiết ở `docs/ai-usage.md`.
- **Giới hạn đã xác minh:** tab Code của app desktop không chạy statusline (đã bật thiết lập, mở phiên mới, gửi tin, nhưng không có bản ghi nào; log của app desktop cũng không chứa quota). Vì vậy số chính xác chỉ có với phiên `claude` chạy trong terminal.
- **Nguồn chính: nút "Sign in with Claude".** Glyx mở `claude auth login --claudeai` (trình đăng nhập chính thức của Anthropic, không giả danh client OAuth), rồi đọc access token trong `.credentials.json` (chỉ Rust đọc) để gọi `/api/oauth/usage` tối đa mỗi 5 phút. Glyx không bao giờ tự refresh: khi token sắp hết hạn, Glyx chạy `claude auth status` để CLI tự làm mới. Đã xác minh khớp với panel usage của Claude: 5h 5% (reset 19:40), tuần 6% (reset thứ Ba 23:00). Statusline bridge chỉ còn là phương án phụ cho phiên terminal.
- **Bỏ % ước tính.** Cách so với block cao nhất trong 8 ngày cho ra 22% trong khi giá trị thật là 4%. Khi chưa có số thật thì không hiện % nữa, chỉ hiện lượng token.
- **Tên gói** (ví dụ "Ultra", "Max"; tier cũ `max_20x` hiện là Ultra, `max_5x` là Max) lấy từ `oauthAccount.organizationRateLimitTier` trong `~/.claude.json`.
- **Đếm phiên theo hoạt động log, bỏ đếm theo tiến trình.** App desktop giữ một tiến trình cho mọi phiên đã mở kể từ khi khởi động, kể cả phiên đang rảnh. Các mức mới: *working* (ghi trong 60 giây), *recent* (trong 30 phút), *today*.
- **Token hôm nay tách cache read ra riêng.** Trên máy test, 509M trong tổng 516M token là cache read.

### 11.3 Quota Claude chính xác (opt-in)

> **Cập nhật:** đã thử trên máy thật. Token trong `.credentials.json` có `expiresAt = 0` và API trả 401, vì app desktop không dùng file này. Cách dưới đây không dùng được với user đăng nhập qua app desktop, nên đã được thay bằng statusline bridge (mục 11.2b).

Lệnh `/usage` của Claude Code lấy % quota qua một endpoint **không có tài liệu chính thức**, dùng OAuth token trong `~/.claude/.credentials.json`. Glyx chỉ dùng endpoint này khi user bật `ai.usage.exact` trong Settings:

- Token chỉ được đọc trong Rust, không bao giờ tới plugin hay ghi vào log. Plugin chỉ nhận con số %.
- Gọi tối đa 1 lần mỗi 5 phút, và chỉ khi cửa sổ đang hiện.
- Nếu endpoint lỗi hoặc đổi định dạng, Glyx tự quay về chế độ ước tính và hiện badge "est.".

### 11.4 Hiện thực `svc::ai_usage`

- Lần đầu quét toàn bộ transcript một lần (máy thật có khoảng 1.300 file), rồi lưu `(file, offset, mtime)` vào `cache/ai_usage.idx`.
- Sau đó chỉ theo dõi các file thay đổi trong 7 ngày gần nhất bằng `notify`, đọc tiếp từ offset đã lưu. File `.zst` được giải nén theo stream.
- Quét tiến trình mỗi 10 giây khi cửa sổ hiện, dừng khi ẩn.
- Cảnh báo (notification và đổi màu icon tray) khi quota vượt ngưỡng cấu hình, mặc định 80% và 95%. Mỗi ngưỡng chỉ báo một lần trong mỗi cửa sổ quota.

Kiểu dữ liệu `AiUsageSnapshot` nằm trong `sdk/glyx-sdk.d.ts`.

### 11.5 Cách ước tính quota Claude (v0.1)

Log của Claude Code không có thông tin quota, nên Glyx ước tính như sau:

- **Weighted tokens:** quy mọi loại token về token input theo tỉ lệ giá của Anthropic: `input + output×5 + cache_write×1,25 + cache_read×0,1`. Nhờ vậy phiên dùng nhiều cache không bị phóng đại. Mỗi response chỉ đếm một lần, theo khoá `message.id` + `requestId`.
- **Cửa sổ 5 giờ:** theo cách của ccusage, một block bắt đầu ở đầu giờ của request đầu tiên sau khi block trước kết thúc.
- **Phần trăm:**
  - Nếu widget có cấu hình `budget5h` / `budget7d` thì tính theo ngân sách đó.
  - Nếu không, cửa sổ 5 giờ so với block cao nhất của user trong 8 ngày, ghi rõ "estimate vs your 8-day peak". Cửa sổ 7 ngày chỉ hiện số weighted tokens.
- **Codex:** nếu `resets_at` đã qua thì hiển thị 0% kèm nhãn "reset", vì log chỉ là ảnh chụp tại thời điểm ghi.

**Số đo trên máy test:** đọc 46 transcript Claude thay đổi trong 8 ngày gần nhất (tổng toàn bộ là 689 file, 1,9 GB) cùng log Codex.

- Một lần quét tăng dần mất 58 ms.
- `glyx.exe` tăng khoảng 5 MB.
- Quét lại tối đa mỗi 10 giây.

**Cảnh báo:** notification khi vượt ngưỡng `alertAt` (mặc định 80% và 95%), mỗi ngưỡng một lần trong mỗi cửa sổ quota; ngưỡng đã báo lưu trong storage của widget cùng thời điểm reset.

**Chưa làm:** chi phí quy đổi sang USD (cần bảng giá theo model).

---

## 12. Mô hình bảo mật

| Mối đe doạ | Biện pháp |
|---|---|
| Plugin gọi Tauri IPC / đọc file hệ thống | Iframe có origin opaque, capability Tauri chỉ cấp cho window `main` có origin của shell, CSP của shell. Lệnh của app có quyền ACL (`build.rs`): window `main` có hết; cửa sổ màn hình mini app (`screen-*`) chỉ có event và `plugin_call`, gắn với widget của nó (`screen.rs`) |
| Plugin giả làm plugin khác | Shell xác định plugin qua `event.source`, không tin vào id do plugin gửi; Rust tra `instanceId → pluginId` |
| Plugin gửi dữ liệu ra domain lạ | Mọi mạng đi qua `host.fetch`. CSP của iframe đặt `connect-src 'none'`, chặn `fetch`/`XHR`/`WebSocket` trực tiếp; `img-src` chỉ gồm domain cố định trong `net` và `images` |
| SSRF vào mạng nội bộ | Proxy resolve DNS rồi chặn IP private/loopback/link-local trừ khi có `net.lan`; kiểm tra lại sau mỗi redirect |
| Exfil qua ảnh | `img-src` của mỗi plugin chỉ gồm domain cố định trong `net` và `images` (`perm::image_sources`). Plugin cần thumbnail từ mọi nơi khai báo `images: ["*"]`, hiện rõ trong hộp thoại cài ("Show images from any website"); với plugin đó, dữ liệu nó đọc được vẫn có thể đi ra qua ảnh, nhưng secret thì không (dòng dưới) |
| Exfil qua WebRTC | CSP không quản `RTCPeerConnection` (máy chủ STUN/TURN do trang tự đặt). Mọi khung của mọi cửa sổ Glyx chạy `NO_WEBRTC` (`window.rs`) trước script của trang, xoá `RTCPeerConnection` và các `RTC*`; Glyx không dùng WebRTC. Cờ `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` chặn thêm UDP. Trang plugin gửi `x-dns-prefetch-control: off` |
| Exfil qua gợi ý tài nguyên | CSP không quản `<link rel="preconnect">` và `<link rel="prerender">`. Đo ngày 2026-12-22 trên bản debug (WebView2 159), từ khung của một plugin không khai báo host nào: `preconnect` khiến trình duyệt tra tên host và mở một kết nối tới nó (một cái tên mang được vài chục byte tới name server của domain đó); `prerender` khiến trình duyệt tải địa chỉ đó trong một trang ẩn của riêng nó (NoStatePrefetch), tức một `GET` trọn vẹn với đường dẫn và query do trang chọn, tới bất kỳ host nào. `fetch`, ảnh, `dns-prefetch`, `prefetch`, `preload`, `modulepreload`: 0 kết nối. (Lần đo đầu, tới một listener trên máy này, cũng chỉ thấy `prerender` mở một kết nối trống: trình duyệt cắt request tới địa chỉ cục bộ sau khi đã kết nối. Khi bảo nó rằng listener là một site trên internet, `--ip-address-space-overrides`, thì request tới nơi.) Hai biện pháp (`egress.rs`). **Proxy:** WebView chỉ ra mạng qua một proxy do host chạy trên `127.0.0.1` (`--proxy-server`, kèm `--proxy-bypass-list=<-loopback>` để các địa chỉ của máy này và của mạng cục bộ cũng đi qua nó; mọi cửa sổ cùng một bộ đối số, `window.rs browser_args`). Nó chỉ làm đường hầm (`CONNECT`), không đọc gì đi qua, và chỉ mở đường hầm tới host và cổng mà một request https vừa được gửi tới trong 5 phút gần nhất. WebView2 báo cho host mọi request mà một trang của Glyx gửi, sau khi CSP của trang đã cho qua (`WebResourceRequested`, đăng ký cho mọi khung và worker; đã thấy với shell, khung của plugin, khung YouTube và từng chặng của một redirect), nên thứ một trang được phép tải vẫn tải như trước, từ mọi website với plugin có `images: ["*"]`; một kết nối không ai yêu cầu bị từ chối trước khi tên của nó được tra, và khi có proxy thì WebView cũng không tự tra tên nào. **Không prerender:** WebView2 không báo request mà một prerender gửi, nên chỉ riêng proxy sẽ để nó đi tới một host mà trang nào đó vừa yêu cầu trong mấy phút ấy (đã đo: request tới nơi). Đối số trình duyệt `--enable-features=NoStatePrefetchHoldback` (`tauri.conf.json`) tắt hẳn prerender. `tools/smoke/egress.mjs` thử trên app thật, với các site https của chính nó trên máy này: cả hai gợi ý mở 0 kết nối tới host không ai yêu cầu, prerender không gửi request nào tới host đã được yêu cầu, ảnh tải được, kể cả sau một redirect sang host khác, và với `--online` một video YouTube phát được; bỏ một trong hai biện pháp thì kiểm tra fail (`--without proxy`, `--without holdback`). **Proxy của chính mạng:** WebView chỉ được báo về proxy này và không còn đọc cài đặt proxy của Windows, nên proxy đọc chúng (`egress/upstream.rs`, bằng bộ đọc của chính Windows, WinHTTP: một proxy đặt tay kèm danh sách host đi thẳng, một script cấu hình, hay script tìm thấy trên mạng; đọc lại mỗi phút, câu trả lời của script giữ 5 phút cho mỗi host, mạng không có script thì 10 phút sau mới hỏi lại) và mở đường hầm đã được cho qua bằng proxy mà chúng nêu (`tunnel_through`): `CONNECT` của WebView tới đó nguyên như lúc đến và câu trả lời quay về nguyên như lúc đến. Proxy hỏi danh tính (407) thì chính WebView trả lời trên cùng kết nối, và mỗi request tiếp theo trên kết nối ấy được đọc trước, chỉ đi tiếp khi là `CONNECT` tới cùng host, nên đường qua cổng không bao giờ dẫn sang host khác. Chỉ hỏi cho host mà một trang đã yêu cầu (script cấu hình có thể tra tên host để chọn). `tools/smoke/egress.mjs --upstream` thử trên app thật qua một proxy dựng tại chỗ: ảnh đi qua nó, và nó không bao giờ bị hỏi về host không trang nào yêu cầu. Chưa thử với proxy của một mạng thật: đăng nhập vào proxy (WebView thấy proxy của nó là `127.0.0.1`, nên Kerberos không có tên để xin vé; NTLM và mật khẩu hỏi trực tiếp thì hẳn được), proxy tới bằng TLS hay SOCKS (bị bỏ qua: đường hầm khi đó đi thẳng). Request của chính host vẫn không dùng proxy (`svc/net.rs`); trình cập nhật thì có. Cái giá: các request nền của chính trình duyệt bị từ chối (đã thấy: `config.edge.skype.com`); qua proxy trình duyệt không dùng HTTP/3; `http://` thường bị từ chối (không trang nào của Glyx được tải nó); WebView2 không báo WebSocket, nên WebSocket chỉ mở được tới host và cổng đã có một request https (không trang nào của Glyx dùng; chưa thử). Cổng của proxy được giữ từ lần chạy này sang lần sau (`%LOCALAPPDATA%\app.glyx.desktop\webview-proxy-port`), vì trình duyệt của một Glyx vừa đóng có thể vẫn còn đó khi Glyx kế tiếp khởi động, và WebView2 từ chối đối số khác trên cùng thư mục dữ liệu. Còn lại: các host đã được yêu cầu không giữ riêng theo khung, nên một khung mở được một kết nối trống tới host mà khung khác vừa tải (không phải tên do nó chọn, không có request); `NoStatePrefetchHoldback` là tên riêng của trình duyệt và có thể mất theo một bản cập nhật WebView2 (kiểm tra smoke sẽ báo), khi đó prerender tới được các host mà các trang vừa yêu cầu trong mấy phút gần nhất, không tới host nào khác. Đã thử và không dùng: luật resolver (`--host-resolver-rules`; chặn được cả hai gợi ý, nhưng cố định từ lúc trình duyệt khởi động nên không theo được `images: ["*"]`); tuỳ chọn hồ sơ `net.network_prediction_options: 2` (chặn `preconnect`, không chặn `prerender`); `--disable-preconnect`, `--dns-prefetch-disable`, tắt các feature `NoStatePrefetch`, `Prerender2`, `PrerenderFallbackToPreconnect` và feature Blink `LinkPrerender`, cùng `Page.setPrerenderingAllowed` của giao thức DevTools (không cái nào chặn được request của prerender) |
| Zip độc (zip-slip, bomb) | Chuẩn hoá path, cấm `..` và symlink, giới hạn số file và tổng kích thước |
| Gói bị sửa trên đường truyền | sha256 + chữ ký minisign; chỉ dùng HTTPS |
| Plugin treo hoặc tốn CPU | Iframe dùng chung renderer nên không kill riêng được. `watchdog.js`: trang chưa `ready` sau 15 s là "did not start" (`ready` muộn thì tự hết báo). Mỗi 30 s shell `ping` mọi frame đã sẵn sàng (cả thẻ parked, thẻ khuất trong stack, frame ẩn), chia theo renderer (cửa sổ chính; mỗi cửa sổ mini app một nhóm). Trong một nhóm: không frame nào `pong` là renderer bị giữ (một trang lặp vô hạn giữ cả renderer chung, không biết trang nào): không gỡ ai, shell báo một lần "một widget đang bận"; còn frame im lặng trong khi frame khác cùng nhóm trả lời, hai vòng liền, thì bị gỡ (`about:blank`, thẻ parked thì bỏ khỏi parked) và báo "stopped responding" kèm Reload; frame ẩn bị gỡ tự nạp lại sau 1 phút, rồi gấp đôi tới 15 phút. Đã thử trên app: Clock treo 50 s, 13 thẻ đều giữ nguyên. SDK chuyển lỗi chưa bắt về log của host |
| Plugin quấy người dùng | Quyết định hỏi ở `frame-calls.js`: frame không ai thấy (ẩn, parked, màn hình thu nhỏ, pet) coi như không có thao tác, nên `openUrl` và `commands.run` luôn hỏi; mỗi widget một câu hỏi đang chờ (`BUSY`), tối đa 5 `confirm` và 5 `toast` mỗi phút; `confirm` từ frame ẩn bị từ chối. Rust giới hạn `openUrl` (3 lần liền, rồi 1 lần mỗi 2 s) và `commands.run` theo gói |
| Skin của gói giả giao diện | CSS của skin gói chỉ áp vào skin của nó (`skin_css.rs`), và bị tắt trong lúc hộp thoại tin cậy (import, quyền, xác nhận) đang mở, để không ẩn được cảnh báo hay đổi nhãn nút |
| Lộ secret | Secret lưu trong Credential Manager. Trang plugin không bao giờ cầm secret: `config()` trả một stand-in (`__glyx_secret_<field>__`), `host.fetch` thay nó bằng secret khi gửi tới domain trong allowlist (kiểm ở mọi hop) và thay secret trong phản hồi trở lại thành stand-in ([settings.md §6.1](settings.md)). Secret không ghi ra log |
| Link import độc (deep link, share link, file) | Không bao giờ tự áp dụng. Luôn hiện diff, cảnh báo riêng URL nội bộ, và backup config trước khi ghi |
| Lộ dữ liệu sử dụng AI (tên project, token) | Chỉ plugin có quyền `ai.usage` mới nhận được; dữ liệu không rời máy; quota Claude chính xác tắt mặc định và chỉ bật khi user tự đăng nhập Claude hoặc đồng ý cài statusline trong hộp thoại native (mục 4.4, 11.2b), không phải một quyền plugin khai được |

**CSP cho tài liệu plugin** (handler protocol đặt qua header, `protocol.rs` `plugin_csp`). `<own>` là thư mục của chính plugin và thư mục SDK, không phải cả origin: mọi plugin chung một origin, nên trang chỉ nạp được script, style, ảnh, pack của gói mình và SDK, không bao giờ của gói khác:

```
<own> = http://plugin.localhost/<thư mục plugin>/ http://plugin.localhost/_sdk/
        plugin://localhost/<thư mục plugin>/ plugin://localhost/_sdk/

default-src 'none'; script-src <own>; style-src <own> 'unsafe-inline';
img-src <own> data: <https://domain của net và images, hoặc https: khi images có "*">;
font-src <own> data:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'
```

> Ghi chú WebView2: trên Windows, Tauri phục vụ custom protocol dưới dạng `http://plugin.localhost/...`, nên CSP ghi cả hai dạng. Script dạng module trong iframe origin `null` cần header `Access-Control-Allow-Origin: *`, nên handler thêm header này (cùng `permissions-policy: autoplay=()` và `X-Content-Type-Options: nosniff`).

---

## 13. Chế độ cửa sổ

| Mode | Hành vi |
|---|---|
| `normal` | Cửa sổ thường, có viền và hiện trên taskbar |
| `top` | Như `normal` nhưng luôn nằm trên các ứng dụng khác (`always_on_top`), kể cả khi mất focus. Game fullscreen exclusive, Start menu và màn hình UAC vẫn che được nó |
| `widget` | Không viền, ẩn khỏi taskbar, luôn nằm dưới các cửa sổ khác (`always_on_bottom`), có độ trong suốt, kéo được bằng header |
| `tray` | Chỉ có icon tray. Click thì popup dashboard tại góc màn hình, mất focus thì tự ẩn |

Mục ghim trong menu ⋯ trên thanh tiêu đề xoay vòng `normal` → `top` → `widget` → `normal`; tên mục nói bước kế tiếp (*Keep on top of other apps*, *Pin to the desktop*, *Unpin from the desktop*). Ở `tray` không có mục này.

Phím tắt toàn cục mặc định là `Ctrl+Alt+G` để bật/tắt dashboard (`tauri-plugin-global-shortcut`). Menu tray gồm Hiện / ẩn, *Pill ›* (Hiện pill, Cho chuột xuyên qua), *glyx.yml ›* (Nạp lại, Sửa, Mở thư mục), Khởi động cùng Windows, Thoát.

### 13.1 Nhãn ngoài dashboard: icon tray và pill nổi

Mục tiêu: xem nhanh vài con số (nhiệt độ, CPU, RAM, % quota AI) mà không cần mở dashboard. Ô thời tiết bên trái taskbar là nút Widgets Board do MSN cấp nội dung; app bên thứ ba không chèn được vào đó. Phương án đặt cửa sổ đè lên taskbar (kiểu TrafficMonitor) đã bị loại, vì phải tranh chỗ với explorer và dễ vỡ sau mỗi bản cập nhật Windows. Glyx hiện ở hai chỗ:

- **Icon tray** (`label.tray`, một nguồn, `label.rs`):
  - Host vẽ tối đa 4 ký tự (ví dụ `29°`) bằng GDI vào icon 32×32, màu chữ theo theme taskbar (`SystemUsesLightTheme`). Có `progress` thì vẽ thêm một thanh màu ở đáy icon (xanh / vàng khi `warn` / đỏ khi `error`).
  - Tooltip: tối đa 120 ký tự, mặc định lấy `sub`.
  - Progress trên nút taskbar (`ITaskbarList3` qua `set_progress_bar`): chỉ thấy ở mode `normal`.
- **Pill nổi** (`label.pills`, bao nhiêu cũng được, `overlay/`): mỗi pill là một cửa sổ Win32 layered, tất cả chạy trên một thread riêng. Pill được vẽ bằng GDI rồi `UpdateLayeredWindow` với alpha từng pixel, nên mỗi pill chỉ tốn cỡ một icon, không phải một WebView nữa. Một cửa sổ "host" message-only giữ timer và đồng bộ danh sách pill.
  - Style `WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST | WS_EX_NOACTIVATE`: không có nút taskbar, không cướp focus.
  - Nội dung có hai kiểu, cả hai đều có icon PNG ở bên trái. Màu theo `theme.preset` (`system` thì đọc `AppsUseLightTheme`).
    - **Số lớn:** `text` cỡ lớn, `sub` (tối đa 2 dòng × 40 ký tự), và thanh progress ở đáy nếu có. Hợp với một con số, ví dụ nhiệt độ.
    - **Theo dòng** (`rows`, tối đa 3 dòng): mỗi dòng gồm tên, thanh riêng (hoặc biểu đồ nhỏ nếu có `spark`), giá trị đậm và ghi chú mờ, các cột được căn thẳng hàng. Hợp với nhiều số cùng loại, ví dụ Claude `5h ▰▱▱ 9% 19:40` / `7d ▰▱▱ 7% Tue 23:00`. Kiểu này ra đời vì kiểu số lớn của Claude ("8%" kèm dòng nhỏ "5h 8% · 7d 7%") khó đọc. Bản mockup các phương án nằm ở `docs/ui/pills.html`.
  - Mức chi tiết (`detail`, đặt chung ở `overlay.detail` hoặc riêng cho từng pill):
    - `minimal`: chỉ icon và `text` lớn (pill theo dòng cũng vậy nếu có `text`; không có thì như `compact`).
    - `compact`: các dòng không có ghi chú mờ; kiểu số lớn chỉ giữ dòng `sub` đầu.
    - `full` (mặc định): hiện hết.
    - `hover`: như `compact`, rê chuột lên thì thành `full`; pill nở ra về phía giữa màn hình. Windows có gửi `WM_MOUSELEAVE` giả khi pill đổi kích thước ngay dưới con trỏ đang đứng yên, nên host kiểm tra lại vị trí con trỏ trước khi thu pill lại, và timer 1,5 s bắt những lần rời chuột bị bỏ qua.
    - File cũ dùng `notes` (`show` / `hide` / `hover`) vẫn đọc được, tương ứng `full` / `compact` / `hover`; Settings ghi lại thành `detail` khi lưu.
  - Settings áp thay đổi tray và pill lên màn hình ngay khi chỉnh (`settings_preview_label`), chưa ghi file; Cancel trả lại như cũ.
  - Icon tray: Windows vẽ ở 16-24 px, nên chữ dùng Bahnschrift SemiBold Condensed (cao gấp ~1,5 lần Segoe UI ở cùng bề ngang) và bỏ `%` khi giá trị có từ 3 ký tự; tooltip vẫn đủ đơn vị.
  - Xếp chồng: pill chưa được kéo đi sẽ xếp từ `overlay.corner` theo thứ tự trong `pills`, cách nhau 8 px, tính theo chiều cao thật của từng pill.
  - Chuột: click để bật/tắt dashboard; kéo để di chuyển, thả gần mép (24 px) thì hít vào mép, thả lên taskbar thì nằm lại trên đó (`overlay/bar.rs`: giữa thanh, taskbar là cửa sổ chủ của nó nên nó luôn ở trước); chuột phải mở menu (Hiện / ẩn Glyx, Cho chuột xuyên qua, Ẩn pill, và một dòng mờ chỉ chỗ bật lại). Theo dõi kéo bằng `GetMessagePos`, vì `GetCursorPos` có thể trễ so với WM_MOUSEMOVE đang xử lý.
  - Vị trí của từng pill (theo tên nguồn), click-through và pill nào đang ẩn lưu ở `data/overlay.json`. Pill neo theo mép gần nhất, nên khi text dài ra nó nở về phía giữa màn hình.
  - Góc mặc định là dưới phải. Góc trên phải bị loại vì che nút đóng/thu nhỏ của cửa sổ đang maximize.
  - `hideFullscreen` (mặc định bật): ẩn khi có app full-screen, game hoặc trình chiếu (`SHQueryUserNotificationState`, kiểm tra mỗi 1,5 s).
  - `hideFromCapture`: `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` để pill không lọt vào ảnh chụp màn hình hay chia sẻ màn hình.
  - Cho chuột xuyên qua và "Ẩn pill" áp dụng cho mọi pill và làm chúng không bấm được nữa, nên menu tray có *Pill › Hiện pill* để bỏ cả hai.
  - Không giành lại z-order với các cửa sổ topmost khác (Task Manager…): Windows tự xếp, cửa sổ nào đặt sau thì nằm trên.

**Nguồn và kênh.** Một nguồn có dạng `<widget>#<kênh>`:
- `<widget>` là `id` của widget (trường mới, tuỳ chọn, phải duy nhất), hoặc plugin id (khi đó lấy widget đầu tiên của plugin đó).
- `#<kênh>` là tuỳ chọn. Một widget có thể phát nhiều nhãn, mỗi nhãn một kênh (`host.label.set({ channel: "claude", ... })`); không ghi kênh thì là kênh mặc định `""`. Ví dụ `glyx.system` cho ra pill CPU và RAM riêng. Kênh không ai hiển thị thì host nhận rồi bỏ qua.

```yaml
label:
  tray: glyx.weather
  pills:
    - glyx.weather
    - glyx.system             # glyx.system: kênh "" (CPU + RAM, hai dòng), cpu, ram
    - glyx.claude-usage
    - glyx.chatgpt-usage
  overlay:
    corner: bottom-right      # điểm bắt đầu xếp chồng; pill đã kéo thì giữ vị trí đã lưu
    opacity: 0.92
    hideFullscreen: true
    hideFromCapture: false
    detail: full              # minimal | compact | full | hover; một pill ghi đè được: { source: ..., detail: minimal }
```

Tuỳ chọn nội dung nằm trong `config` của widget, khai báo ở manifest nên configurator hiện thành dropdown:

| Widget | Tuỳ chọn | Giá trị |
|---|---|---|
| `glyx.claude-usage`, `glyx.chatgpt-usage` | `resetFormat` | `both` → `Tue 23:00 · in 6d 4h` (mặc định; pill, vòng và dải chỉ hiện giờ) · `clock` → `19:40`, `Tue 23:00` · `countdown` → `in 57m`, `in 6d 4h`. Cũng ở menu ⋯, cạnh `show` (Đã dùng / Còn lại) |
| `glyx.system` | `cpuDetail` | `threads` → `12 threads` (mặc định) · `clock` → `2.5 GHz` · `none` |
| `glyx.system` | `cpuGraph` | `bar` (mặc định) · `spark` → biểu đồ 12 lần đo gần nhất (khoảng 1 phút) |

`host.system()` trả thêm `cpuThreads`, `cpuCores` và `cpuMhz`. Xung nhịp là con số Windows báo, gần với xung cơ bản chứ không phải xung boost đang chạy.

**Cách tính % CPU.** `sysinfo` đọc bộ đếm PDH `\Processor(_Total)\% Idle Time` và lấy 100 − idle, trung bình giữa hai lần gọi (khoảng 5 s theo nhịp refresh của `glyx.system`). Xung nhịp chỉ đọc một lần lúc khởi động: gọi `refresh_cpu_frequency()` ở mỗi lần đo làm hỏng số đo usage. Khi đó Glyx báo 100% trong lúc bộ đếm của Windows chỉ khoảng 5% (đo đối chiếu bằng `Get-Counter` ngày 2026-10-28). Con số này tương ứng `% Processor Time`. Task Manager trên Windows 10/11 dùng `% Processor Utility`, có tính cả xung boost, nên khi máy tải nặng Task Manager thường hiện cao hơn và cập nhật mỗi giây. Glyx thì là trung bình 5 s, nên đều hơn.

**Pill thông minh.** Nguồn đặc biệt `@smart` là một pill hiện từng lúc một nguồn trong danh sách `from` của nó:

```yaml
    - { source: "@smart", from: [glyx.claude-code, glyx.timer, glyx.media] }
```

Nhãn nào cũng có thể kèm `stage`: `alert` (đang chờ người dùng), `now` (đang diễn ra), `soon` (sắp tới hay vừa xong), `idle` (lúc nào cũng có, không gấp), `none` (không có gì để hiện: chưa thiết lập, không phát nhạc). Không ghi thì suy từ `level`: `error` là `alert`, `warn` là `soon`, còn lại là `idle`. Pill hiện nhãn có `stage` cao nhất; hai nhãn ngang nhau thì nguồn đứng trước trong `from` thắng. Khi một widget trong `from` bị xoá, chỉ tên nó rời danh sách. `label.rs` (`foremost`) chọn.

**Icon.** Plugin gửi `icon` dạng `data:image/png;base64,...`. Host kiểm tra chữ ký PNG và giới hạn 16 KB, rồi giải mã bằng WIC (có sẵn trong Windows, không thêm thư viện), scale về 22 px theo DPI và cache. Plugin không cần tự làm PNG: SDK có `host.label.emoji("⛅")` và `host.label.svg(markup)`, vẽ lên canvas ngay trong iframe rồi trả về PNG. Vì việc vẽ do Chromium làm, emoji màu vẫn hiện được dù phần vẽ của host là GDI. Built-in: weather dùng emoji theo mã WMO, system dùng icon chip/thanh RAM bằng SVG, claude-usage và chatgpt-usage dùng dấu hiệu chung (không phải logo hãng).

**Quyền.** Plugin phải khai quyền `label`, và chỉ widget có tên trong `label.tray` / `label.pills` mới gọi được `host.label.set/clear`; widget khác nhận `PERMISSION_DENIED`. Host bỏ qua cập nhật trùng và giới hạn 2 lần/giây cho mỗi (widget, kênh). Khi config đổi, nhãn của widget không còn được dùng sẽ bị xoá và các pill thừa bị đóng.

Hạn chế đã biết:
- Windows 11 mặc định gom icon tray mới vào menu tràn (^). User phải bật Glyx trong *Settings → Personalization → Taskbar → Other system tray icons*.
- Ở 100% DPI, icon tray chỉ có 16×16 px, nên 2 ký tự đọc rõ nhất.
- Widget nguồn phải nằm trên trang (tab) đang hiển thị, vì shell chỉ dựng iframe của trang hiện tại. Nếu không, nhãn giữ giá trị cuối cùng.
- Đổi theme Windows thì màu được tính lại ở lần cập nhật kế tiếp.
- Chữ trong pill vẽ bằng GDI nên không có emoji màu; emoji chỉ dùng được làm `icon`.
- GDI có thể đọc buffer chuỗi kể cả khi độ dài là 0, mà con trỏ của `Vec` rỗng là dangling. Vì vậy mọi lời gọi đo hay vẽ chữ đều bỏ qua chuỗi rỗng; lỗi này từng làm app segfault khi một dòng không có `note`.

---

## 14. Ngân sách hiệu năng

| Hạng mục | Cách làm |
|---|---|
| Binary | `[profile.release] opt-level="s", lto=true, codegen-units=1, strip=true, panic="abort"`; tắt các feature Tauri không dùng; `reqwest` chỉ bật rustls |
| Shell JS | JS thuần (ES module), không framework, không bundler; khoảng 700 KB chưa nén, phần chỉ dùng khi mở nạp bằng `import()` (mục 3.2) |
| Iframe | Lazy load widget nằm ngoài viewport (`loading="lazy"`); thẻ của trang vừa rời được giữ chạy (`parked.js`), tối đa 24 thẻ trong 15 phút, rồi mới hạ, để quay lại không phải tải lại. Khi cửa sổ ẩn, thẻ nhận `visible: false` và `onTick` dừng |
| Mạng | Cache theo TTL, stale-while-revalidate, request trùng nhau chỉ gọi một lần |
| Idle | Không tick khi ẩn; không có animation chạy nền |
| Đo đạc | Lệnh `glyx --bench` đo cold start và RAM sau 60 s, đưa vào CI ở phase 2 |
| GPU | WebView2 chạy với `--disable-gpu` (khai báo trong `tauri.conf.json`). Dashboard gần như tĩnh nên render bằng CPU là đủ |
| SmartScreen | Cũng trong `additionalBrowserArgs`: `--disable-features=msSmartScreenProtection`, cố ý. SmartScreen của WebView2 gửi địa chỉ các trang được mở cho Microsoft để kiểm, nhưng WebView của Glyx không bao giờ mở trang ngoài: shell là file của app, iframe chỉ là `plugin.localhost` (CSP `frame-src`), link mở bằng trình duyệt mặc định (`host.openUrl`, opener), và bộ cài cập nhật do Rust tải rồi kiểm chữ ký. Tắt nó là bớt một kết nối tới Microsoft mà không mất lớp bảo vệ nào. `msWebOOUI` và `msPdfOOUI` là phần UI chạy ngoài tiến trình của Edge (trình xem PDF, popup), app không dùng |
| Khi ẩn | Đặt `MemoryUsageTargetLevel = Low` cho WebView2, trả về `Normal` khi hiện lại |

### 14.1 Số đo thực tế (v0.1, 2026-10-28)

Máy Windows 11, 12 luồng CPU, bản release, 6 widget built-in, đo sau khi app đã ổn định khoảng 25 giây.

| Cấu hình | Private bytes | Task Manager "Memory" | Ghi chú |
|---|---|---|---|
| Mặc định | 278 MB | — | Riêng GPU process đã chiếm 121 MB |
| `--disable-gpu` (đang dùng) | 180 MB | ~122 MB | GPU process còn 26 MB |
| + `--in-process-gpu` thay cho `--disable-gpu` | 237 MB | — | Không có lợi |
| + gộp renderer (`--renderer-process-limit=1`, tắt `site-per-process`) | 189 MB | — | WebView2 vẫn giữ 2 renderer, không có tác dụng |
| + V8 `--lite-mode` | 186 MB | — | Không có tác dụng |
| Ẩn xuống tray 25 s | 176 MB | ~125 MB | Working set của renderer giảm từ 156 xuống 55 MB, nhưng private không giảm |

- **File exe release:** 5,0 MB.
- **CPU khi rảnh:** 0,04% lúc hiện, 0,1–0,17% lúc ẩn.
- **Phân bổ ở cấu hình đang dùng (private):** WebView2 browser 43 MB, renderer của shell 40 MB, renderer của plugin 32 MB (các iframe plugin dùng chung một renderer), GPU 26 MB, glyx.exe 16 MB, network 13 MB, storage 8 MB.
- **Mức sàn:** chỉ riêng runtime WebView2 (browser, GPU, network, storage, crashpad) đã tốn khoảng 90 MB private. Mục tiêu 80 MB ban đầu vì thế không đạt được với WebView2. Muốn xuống thấp hơn nữa thì phải bỏ WebView2, chẳng hạn chuyển sang UI native, và chấp nhận bỏ luôn mô hình plugin HTML.

#### Đo theo widget, thẻ parked và pet (1.5.0, 2026-12-21)

Bản debug (`glyx.exe` lớn hơn bản release vài MB, phần WebView2 thì như nhau), mỗi lần đo là một Glyx riêng với `GLYX_CONFIG_DIR` và profile WebView2 riêng, chạy ngoài màn hình (`GLYX_OFFSCREEN`), cổng DevTools mở. Thẻ cỡ 12×8, đo private bytes của `glyx.exe` cộng mọi tiến trình WebView2 con sau khoảng 20 giây. Các con số lệch nhau khoảng ±5–10 MB giữa các lần chạy. Widget lấy dữ liệu từ mạng tải dữ liệu thật; widget usage (claude-usage, chatgpt-usage, ai-cost, claude-mode) không đo vì chúng gọi API của nhà cung cấp bằng tài khoản thật.

**Mức nền:** trang trống 135 MB, trong đó renderer của shell 41 MB.

**Một widget, một mình trên trang (MB thêm so với trang trống):**

| Widget | +MB | Ghi chú |
|---|---|---|
| tv | 168 | Thêm một renderer thứ ba (khoảng 105 MB), có lẽ do trình phát nhúng ở origin khác |
| scene | 142 | Renderer của plugin khoảng 120 MB |
| releases, hackernews, weather, status | 53–55 | |
| rss, air, on-this-day, free-games, markets, calendar | 44–49 | |
| khoảng 25 widget còn lại | 28–43 | todo, clock, git, battery thấp nhất (28–31) |
| github, gitlab, jira, linear, sentry, home-assistant, monitor, datalink, assistant | 1–5 | Chưa cấu hình nên dừng ở màn hình setup, chưa có frame |

Phần lớn khoảng 30–40 MB ấy là chi phí cố định của renderer plugin (khoảng 25–30 MB), chỉ phải trả cho widget đầu tiên. JS heap của một widget chỉ khoảng 1,5 MB.

**Nhiều widget chung một trang:** 14 thẻ (weather ×2, keys ×2, calendar ×2, todo, system, scene, rss, releases, markets, countdown, bookmarks) tốn 327 MB (renderer 108 + 91), tức thêm 192 MB so với trang trống, trung bình khoảng 10 MB mỗi thẻ, trong khi cộng các số đo riêng lẻ thì gần 700 MB. Bỏ scene thì còn 303 MB: đi cùng các widget khác, scene chỉ thêm khoảng 24 MB.

**Thẻ parked (`parked.js`):** bốn trang (7, 6, 1 và 0 thẻ).

| Bước | Thẻ hiện | Thẻ parked | Tổng |
|---|---|---|---|
| Mở ở trang 1 | 7 | 0 | 249 MB |
| → trang 2 | 6 | 7 | 270 MB |
| → trang 3 | 1 | 13 | 266 MB |
| → trang 4 (trống) | 0 | 14 | 253 MB |
| → trang 1 | 7 | 7 | 257 MB |

Một thẻ parked tốn khoảng 3 MB, ít hơn thẻ đang hiện vì không phải vẽ. Giảm giới hạn 24 thẻ / 15 phút chỉ tiết kiệm được vài chục MB, mà quay lại trang cũ thì phải tải lại.

**Pet (cleon.beagle, trang trống):** không có pet 138 MB; pet hiện 212 MB (+74: cửa sổ `pet.html` có renderer riêng khoảng 41 MB, frame của pet một renderer khoảng 24 MB); pet `hidden: true` 135 MB (+0, không có cửa sổ cũng không có frame). Một pet đang hiện tốn ngang khoảng 7 widget thường.

**Kết luận:** sau mức sàn của WebView2 và hai renderer, mỗi widget hay mỗi thẻ parked chỉ thêm vài MB. Những thứ tốn nhiều là những thứ tạo thêm renderer hay cửa sổ: pet đang hiện, tv, và ở mức thấp hơn là scene.

---

## 15. Các quyết định và phương án đã loại

| Quyết định | Lý do | Đã loại |
|---|---|---|
| Tauri v2 + WebView2 | HTML/CSS linh hoạt, binary nhỏ | Electron (quá nặng), egui (khó làm đẹp, khó viết plugin UI) |
| Plugin = web bundle trong iframe sandbox | An toàn, viết được bằng HTML/JS, không cần build | Web Components cùng origin (không cô lập), dll Rust (ABI không ổn định, crash kéo chết app) |
| Proxy mạng ở Rust | Kiểm soát quyền, cache chung, không dính CORS | Cho plugin `fetch` trực tiếp (không kiểm soát được, gặp lỗi CORS) |
| YAML config | Dễ đọc, dễ chia sẻ | Chỉ có UI (khó backup và khó diff) |
| Plugin WASM / sidecar | Để sau (phase 3), chỉ khi có nhu cầu thật | — |
| Nhãn ngoài dashboard qua icon tray và pill nổi native (mục 13.1) | API chính thức; pill vẽ bằng GDI nên gần như không tốn RAM | Widgets Board (cần MSIX, không hiện trên taskbar), DeskBand (đã bị bỏ trên Windows 11), cửa sổ đè lên taskbar (tranh chỗ với explorer, dễ vỡ khi Windows cập nhật), inject DLL vào explorer (antivirus chặn, trái nguyên tắc không dùng dll), pill bằng WebView thứ hai (tốn RAM, phá G1) |

---

## 16. Cấu trúc repo

Quy ước đặt tên và chỗ đặt file: `docs/code-structure.md`.

```
Glyx/
├── src/                     shell (ES module thuần, không build): main.js dashboard và cầu postMessage,
│                            settings.js / app-settings.js / layout-edit.js, config.js (đọc, ghi glyx.yml),
│                            dialog.js, dom.js, import-ui.js, grid.js, smart-layout.js, panel.js, lab.js…,
│                            themes/ (skin, hiệu ứng, thời tiết, wallpaper)
├── src-tauri/
│   ├── tauri.conf.json, capabilities/ (main.json, screen.json), windows/ (hook NSIS, ký)
│   ├── Cargo.toml, rust-toolchain.toml   workspace: app và crates/sync-server; compiler ghim cho mọi lệnh build
│   ├── crates/sync-server/  máy chủ đồng bộ (glyx-sync), crate riêng (docs/sync.md)
│   └── src/
│       ├── main.rs          khởi động, plugin Tauri, danh sách command (build.rs đọc danh sách từ đây)
│       ├── bridge.rs        command của shell và plugin_call (cầu shell ↔ plugin)
│       ├── bridge/          call.rs (các method theo tên, ai gọi, dispatch), data.rs, feeds.rs, acts.rs
│       ├── config.rs, schema.rs, state.rs, locations.rs, plugins.rs, perm.rs, limit.rs, protocol.rs
│       ├── settings/        patch.rs (sửa glyx.yml), backups.rs, data.rs (Settings › Data)
│       ├── import/          mod.rs (link, file, gói), diff.rs (tóm tắt và rekey)
│       ├── catalog.rs, backup.rs, packs.rs, updater.rs, installer.rs
│       ├── window.rs, label.rs, scheduler.rs, wallpaper.rs, webview_menu.rs, egress.rs
│       ├── settle.rs        trước khi thoát: các trang gửi nốt phần đang giữ
│       ├── overlay/         pill nổi (mod.rs, paint.rs)
│       ├── screen.rs, app_launch.rs   cửa sổ mini app, link glyx://app, shortcut và jump list
│       ├── skin_css.rs      kiểm CSS skin của gói
│       ├── prefs.rs, files.rs, stamp.rs, error.rs
│       └── svc/             dịch vụ cho plugin: net, storage/, source, provided, system, keys, media,
│                            alarm, clipboard, secret, ai_usage/ (cả statusline của Claude Code)
├── sdk/                     glyx-sdk.js, glyx-sdk.mjs, .d.ts / .d.mts, glyx-sdk.css, fonts/, data-widget.*,
│                            ai-usage.js (thẻ chung của Claude/ChatGPT usage, không thuộc API host)
├── plugins/glyx.<name>/     widget có sẵn: manifest.json, index.html, main.js
├── test/shell/, test/sdk/   test JS (`npm test`), không đóng gói
├── tools/                   dựng dữ liệu: vocab/, lunar/, patterns/; brand/ (logo), weather/ (cảnh thời tiết)
├── examples/imports/        ví dụ template và gói widget
├── packages/                gói không có sẵn, đăng lên gallery của glyx.org (cleon.beagle, cleon.dusk, cleon.uptime)
├── site/                    trang glyx.org
└── docs/
```

---

## 17. Lộ trình

> Lộ trình của bản thiết kế gốc, giữ để biết ý định ban đầu. Phần lớn Phase 1 và 2 đã có trong 1.0 (trừ web configurator, aggregator self-host, `glyx-pack`); tự cập nhật app cũng đã có. Trạng thái thật: CHANGELOG.md.

### Phase 1: Glyx Minimal + web configurator

- [ ] Khung Tauri v2, ba chế độ cửa sổ, tray, single-instance, autostart
- [ ] Config `glyx.yml` / `glyx.json`: load, validate, hot reload, tạo file mẫu
- [ ] Protocol `plugin://`, iframe sandbox, bridge, permission gate
- [ ] Services: net proxy và cache, storage, scheduler, system, openUrl, ai_usage
- [ ] SDK v1 (js/css/d.ts) và `mock-host.js`
- [ ] Plugin built-in: `glyx.rss`, `glyx.weather` (Open-Meteo), `glyx.system`, `glyx.hackernews`, `glyx.clock`, `glyx.monitor`, `glyx.claude-usage`, `glyx.chatgpt-usage`
- [x] Import: deep link `glyx://import` / `add` / `install`, kéo thả file, hộp thoại xác nhận, backup (mục 9.4)
- [ ] Web configurator: 5 bước, preview bằng mock host, 3 cách export; catalog khởi đầu khoảng 50 feed; OPML

**Tiêu chí hoàn thành:**
- Từ lúc mở trang configurator tới khi dashboard chạy mất dưới 1 phút.
- RAM idle < 80 MB, file cài < 4 MB.
- Plugin gọi `fetch` trực tiếp hoặc gọi domain ngoài allowlist đều bị chặn.
- Số phiên Claude Code / Codex khớp với thực tế trên máy test.
- Sửa config thì dashboard cập nhật trong vòng 1 s.

### Phase 2: Glyx Advanced

- Build feature `edition-advanced`: Plugin Store, registry, ký minisign, tự cập nhật plugin
- Configurator nhúng trong app; secret lưu trong Credential Manager
- Plugin bên thứ ba, công cụ `glyx-pack`, tài liệu `PLUGIN_API.md`, template plugin
- Quota Claude chính xác (`ai.usage.exact`, opt-in)
- Aggregator self-host (Miniflux, FreshRSS) có đồng bộ trạng thái đã đọc
- Nhiều trang (tab), kéo thả sắp xếp widget ngay trong app

### Phase 3: Nâng cao

- Plugin WASM (Extism) cho xử lý nền
- Plugin sidecar (stdio JSON-RPC) có cảnh báo tin cậy, ví dụ widget theo dõi một cơ sở dữ liệu nội bộ
- Tự cập nhật app (`tauri-plugin-updater`), bản build macOS/Linux

---

## 18. Câu hỏi mở

| # | Câu hỏi | Đề xuất mặc định |
|---|---|---|
| Q1 | Registry chính thức đặt ở đâu? | Một repo GitHub `glyx-plugins` + GitHub Pages |
| Q2 | Có chặn `img-src https:` để chống exfil không? | Đã chặn: `img-src` theo `net` và quyền `images` (mục 4.3, 12). Proxy ảnh qua host, để vẫn hiện thumbnail mà không cần `images: ["*"]`: để sau |
| Q3 | Settings UI ghi YAML có cần giữ comment không? | v1 chấp nhận mất comment, hỏi lại trước lần ghi đầu và backup; xem [settings.md](settings.md) §8.2 |
| Q4 | Plugin có được chiếm toàn trang (full-page app) không? | Để sau; v1 chỉ có widget |
| Q5 | Giấy phép mã nguồn? | MIT |
| Q6 | Domain cho web configurator? | Dùng GitHub Pages trước, mua domain sau |
| Q7 | Có dùng endpoint quota Claude chính xác không, khi nó không có tài liệu? | Có, nhưng opt-in, và tự quay về ước tính khi lỗi (mục 11.3) |
| Q8 | ~~Codex lưu log phiên ở đâu và định dạng thế nào?~~ | **Đã giải quyết:** xem mục 11.1. Log là `sessions/**/rollout-*.jsonl.zst`; lần đầu tưởng thư mục rỗng chỉ vì tìm theo đuôi `.jsonl` |
