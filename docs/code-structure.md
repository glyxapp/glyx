# Tổ chức code và quy ước đặt tên

Kết quả review cách tổ chức code, cấu trúc thư mục và naming ngày 2026-11-05, cùng quy ước rút ra từ đó. Phần 1 là quy ước để giữ về sau; phần 2 là các việc tìm thấy, đánh `[x]` khi xong.

## 1. Quy ước

### 1.1 Thư mục

| Thư mục | Chứa gì | Đóng gói vào app |
|---|---|---|
| `src/` | shell: ES module thuần, không build (`frontendDist`) | có, cả thư mục |
| `src/themes/` | skin, trang trí, hiệu ứng quanh thẻ (`effects.js`), thời tiết, màu của wallpaper | có |
| `src-tauri/src/` | host Rust | có (biên dịch) |
| `src-tauri/crates/beagle/` | pet Beage native (thử nghiệm), crate riêng của workspace (`glyx-beagle`): `src/` (`brain/`, `render/`, `window/`, `wasm/`), `examples/`; dữ liệu test ở `crates/testdata/` | có (biên dịch) |
| `src-tauri/src/svc/` | dịch vụ host cấp cho plugin qua `plugin_call` (net, storage, source, system, media, AI usage…) | |
| `plugins/glyx.<name>/` | widget có sẵn: `manifest.json`, `index.html`, `main.js` và module riêng của nó | có (resources) |
| `sdk/` | SDK cho plugin: `glyx-sdk.js` (script), `glyx-sdk.mjs` (ES module), `.d.ts`/`.d.mts`, CSS, font | có (resources) |
| `sdk/ai-usage.js`, `sdk/data-widget.*` | code dùng chung của widget có sẵn, phục vụ ở `/_sdk/`, không thuộc API `host`: thẻ chung của Claude usage và ChatGPT usage (global `GlyxAiUsage`, nạp giữa `glyx-sdk.js` và `main.js`), trang của widget khai báo | có (resources) |
| `test/shell/`, `test/sdk/` | test JS (`node:test`) của shell, SDK và widget có sẵn; `test/support/dom.mjs` là DOM giả dùng chung cho test mới, `test/support/host-helpers.mjs` cho host giả của test widget `host.strings` và `host.el` lấy từ chính `glyx-sdk.js` | **không** |
| `tools/smoke/` | `app-smoke.mjs`: thử dashboard trên app thật (bản debug, thư mục config riêng, điều khiển qua DevTools), cho những gì test JS không thấy | không |
| `tools/` | script dựng dữ liệu (`vocab/`, `lunar/`, `patterns/`), logo (`brand/`, Python: docs/brand/README.md) và cảnh thời tiết (`weather/`, Python: docs/weather-scene/gpt-brief.md) | không |
| `examples/`, `site/`, `docs/` | ví dụ import, trang glyx.org, tài liệu (thiết kế bằng tiếng Việt, bản dịch tiếng Anh nếu có là `<tên>.en.md` cạnh nó và đi cùng commit với mọi lần sửa bản gốc; `docs/guides/` là hướng dẫn cho người dùng, mỗi bài hai bản: tiếng Anh `<tên>.md` và tiếng Việt `<tên>.vi.md`, trỏ sang nhau ở dòng đầu) | không |

Không đặt file test, fixture hay script phát triển trong `src/`, `sdk/` hay `plugins/`: ba thư mục đó được đóng gói nguyên vẹn vào bản cài.

Shell, theo việc:

- `main.js`: dashboard (vẽ trang, thẻ, stack) và cầu postMessage giữa iframe và Rust. Ba khối tự đứng được của nó là module riêng: `focus.js` (chế độ focus), `card-drag.js` (kéo để chuyển và đổi cỡ thẻ, `savePlaces`, Undo), `tabs.js` (tab, thêm, đổi tên, skin của trang). Chúng không nhận `env`: state chung của dashboard ở `dash-state.js` (một object `dash`, và `board`: các hàm của `main.js` mà ba module đó gọi lại), còn `invoke`, `listen`, `notify`, `LOCALE`, `TIME_ZONE` ở `host.js`.
- `unsaved.js`: thanh dưới thanh tiêu đề báo dữ liệu widget chưa ghi được xuống đĩa (`glyx:unsaved` của host), hiện suốt lúc đó và tự mất khi lưu được; `banner.js` bắt đầu nghe ở lần vẽ đầu.
- `sync-strip.js`: dải dưới thanh tiêu đề báo việc đồng bộ cần tới người dùng (máy bị gỡ khỏi nhóm, thiếu khoá, máy chủ đầy, thay đổi bị giữ, mất kết nối lâu), hỏi `sync_status` mỗi 30 giây và khi cửa sổ quay lại; `banner.js` bắt đầu nó ở lần vẽ đầu.
- `error-report.js`: lỗi không ai bắt của cửa sổ chính (`error`, `unhandledrejection`) đi vào `glyx.log` qua `screen_log`, tối đa 20 dòng mỗi phiên; lỗi thật thì báo người dùng một lần kèm nút Reload, còn lời từ chối của host mà không ai nhận thì chỉ ghi log.
- `config.js` đọc và ghi glyx.yml: `read` (`settings_get`, đủ mọi thứ) và `readHead` (`settings_head`: file, rev, id của widget, không đọc secret và manifest) cho các lần ghi nhỏ; `commit` gửi patch làm sẵn (draft của drawer); `edit(env, build)` cho thay đổi dựng được từ file như nó đang có: đọc, gọi `build(snapshot)`, ghi, và khi file đổi giữa chừng (CONFLICT) thì đọc lại rồi dựng lại, nên không còn chỗ nào tự viết vòng đó. `text.js` có `text`, `allText`, `equal` (trước ở `form.js`, kéo cả 30 KB form vào lần vẽ đầu); `status-text.js` có `errorText`, `timeOf` dùng chung cho thẻ và lab. `dialog.js` có `modal`, `ask`, `toast`; `dom.js` có `h`, `icon`, `menuKeys` (phím của menu) và `trapFocus` (Tab ở trong dialog). Module nào cần thì import từ đây, không chép lại.
- Mỗi màn hình một module: `settings.js` (drawer của widget, Add widget), `app-settings.js`, `layout-edit.js`, `gallery.js`, `lab.js`, `panel.js`, `import-ui.js`, `add-size.js`, `tab-menu.js` (menu chuột phải của tab), `banner.js` (dải lỗi config, cảnh báo, tray/pill mất widget), `parked.js` (thẻ của trang vừa rời, giữ chạy), `import-drop.js` (file thả vào cửa sổ; tách khỏi `import-ui.js` để lần vẽ đầu không nạp các dialog phía sau), `theme-vars.js` (biến CSS của theme gửi cho trang plugin, tính một lần cho mọi frame).
- Frame của plugin: `frame-session.js` giữ vòng đời chung của một frame, loại nào cũng dùng (thẻ, frame ẩn, panel, màn hình mini app, companion, thẻ của lab): id của frame, cờ ready và phần bắt tay khi trang báo sẵn sàng (watchdog → theme → context → refresh "init"), nạp lại, gỡ, context gốc (`baseContext`) mà mỗi loại chỉ thêm phần riêng, và việc không đưa trả lời của trang cũ cho trang vừa nạp lại. Nó cũng giữ đường ra của trang: trang sắp đi (frame đóng, hay nạp lại tại chỗ) được báo `visible: false` trước, lời gọi của nó còn được trả lời thêm `LEAVE_MS` (150 ms) dưới id frame cũ, rồi frame mới bị gỡ hay nạp lại, nên thứ trang còn giữ (mấy phím cuối của Notes, chưa tới lúc lưu) kịp tới host. Loại frame chỉ ẩn khung của mình ngay khi đóng và gỡ nó khỏi document trong callback của `close(after)`, vì frame ngoài document không còn trang để trả lời; trong lúc đó chỉ lời gọi của trang được nhận (`takes(m)`, `leaving`). Trước khi Glyx tự thoát, `hostSettle` → `settleFrames` báo mọi frame của cửa sổ chính (thẻ, thẻ parked, frame ẩn, panel, màn hình, companion, thẻ của lab) như vậy, chờ hàng đợi ghi lắng xuống (tối đa `SETTLE_MS`) rồi trả lời host (`settle.rs`). `frame-registry.js` là danh sách duy nhất mọi frame (thẻ, frame ẩn, panel, màn hình mini app, companion) với loại, cách gửi và trạng thái thấy/không thấy; `frames.js` cấp id cho frame, giữ thứ tự các lần ghi của một frame (`inOrder`: `state.*`, `storage.set`, `storage.delete`, `cache.set` cùng một hàng đợi theo frame; `inTurn`: hàng đợi theo khoá bất kỳ, dùng cho `config.patch` theo widget), và hỏi trước `config` của widget ngay khi tạo frame (`bootFrame`) để lời gọi đầu tiên của trang có sẵn câu trả lời; `frame-calls.js` quyết định khi nào hỏi người dùng (`openUrl`, `commands.run`, `confirm`, `toast`); `watchdog.js` phát hiện trang không khởi động hay ngừng trả lời, theo nhóm renderer (DESIGN §12); `lazy()` (nạp module khi cần, thử lại khi lỗi) ở `dialog.js`. Màn hình chỉ dùng khi mở (settings, app-settings, layout-edit, lab, gallery, import-ui, tab-menu, palette, launcher) nạp bằng `import()`, không import tĩnh từ `main.js`.
- `form.js` giữ bản `h` của riêng nó: web configurator nạp file đó cùng `text.js`, không cần gì khác của shell. Vì thế chữ của form là nhãn `{ en, vi }` qua `text()`, như manifest. Mọi module khác nói theo ngôn ngữ của Windows qua `t()` của `i18n.js`: chữ tiếng Anh viết trong code, bản tiếng Việt ở `src/locales/vi/<module>.js` (khoá là chữ tiếng Anh), chỉ nạp khi Windows nói tiếng Việt; chữ tĩnh của `index.html` mang `data-t`. `test/shell/i18n.test.mjs` bắt chữ thiếu bản dịch, placeholder lệch, bản dịch thừa. Menu khay hệ thống (Rust) theo cùng ngôn ngữ qua `lang.rs`. Thông báo do host (Rust) viết vẫn là tiếng Anh, và log giữ nguyên như vậy; `hostText()` của `i18n.js` dịch câu nào người dùng thấy, theo đúng câu hoặc theo mẫu có `{name}` (`src/locales/vi/host.js`), và `invoke` của `host.js` làm việc đó cho mọi lỗi nó trả về. Lỗi chỉ người viết plugin đọc và lỗi đọc glyx.yml (trích nguyên văn trình đọc YAML) giữ tiếng Anh. `test/shell/i18n-host.test.mjs` bắt câu đã dịch mà Rust không còn viết.
- Lưới và bố cục: `grid.js` (lưới 24 ô, dùng chung cho dashboard, Edit layout và Smart layout), `smart-layout.js` (xếp chỗ và cỡ theo nội dung).
- Header và menu của thẻ: `actions.js` (hành động khai báo trong manifest, tràn vào ⋯), `refresh-ui.js` (↻ quay và báo kết quả), `context-menu.js` (menu chuột phải của cửa sổ chính), `assistant.js` (ngăn trợ lý bên phải, ✦ và Ctrl+J; docs/assistant.md), `item-menu.js` (menu của một mục; mọi menu nổi của cửa sổ dựng bằng `popMenu` trong `context-menu.js`: đặt chỗ, phím mũi tên, Esc, trả focus), `video.js` (player của `host.video`, frame của shell đè lên thẻ).
- Frame không có thẻ: `headless.js` (frame ẩn cho widget ở tray hay pill khi nó ở trang khác).
- Settings, mỗi trang một module của `app-settings.js`: `companion-settings.js` (Companion và Assistant), `plugins-settings.js`, `moments-settings.js`, `data-backups.js` (nhóm *Data health* và *Data backups*: khôi phục riêng dữ liệu, bản sao thứ hai), `data-seals.js` (nhóm *Sealed data*: khoá khôi phục, backup tài khoản Authenticator, hộp thoại hỏi mật khẩu), `sync-settings.js` (trang *Sync*: chọn một cách rồi bật, vào nhóm, máy và mã mời, máy mới vào, máy thay máy cũ, chọn theo plugin, phiên bản trước, dashboard, thay đổi bị giữ, so với máy chủ; mã hiện một lần và gõ lại 4 ký tự cuối ở `sync-codes.js`, giá trị cũ đọc được ở `sync-look.js`); `place-suggest.js` (gợi ý nơi chốn cho option `"suggest": "place"`).
- Các loại gói ngoài widget (docs/extension-kinds.md): `extensions.js` (điểm vào, giữ chúng ngoài `main.js`), `apps.js` (instance nào mở màn hình mini app), `launcher.js`, `app-icons.js`, `jump-list.js` (jump list của nút taskbar), `screen.js` (màn hình mini app trên trang), `screen.html` + `screen-window.js` + `screen-calls.js` (màn hình trong cửa sổ riêng), `add-card.js` (`host.addCard`), `companion.js`, `share.js` (những gì widget chia sẻ cho assistant, chỉ trong bộ nhớ), `palette.js` (bảng lệnh), `commands.js` (lệnh có `prefix`), `run-command.js` (chạy lệnh của gói trong widget của nó).
- Moments: `moments.js` (khoảnh khắc nào đang chạy và theme của nó, không DOM).
- `themes/`: `index.js` (danh sách skin), `skins.css`, `deco.js`, `effects.js`, `weather.js`, `wallpaper.js`, `patterns/`.

Host:

- `main.rs` chỉ khởi động: plugin Tauri, danh sách command, vòng đời. Danh sách command chỉ có ở đây (`generate_handler!`): `build.rs` đọc nó ra để cấp quyền ACL, còn `capabilities/main.json` thì viết tay và có test giữ khớp.
- `settle.rs`: lối thoát. Mọi lần Glyx tự thoát (Quit ở tray và `window_action` "quit", cài bản cập nhật, khởi động lại sau khi chuyển hay khôi phục thư mục) đi qua đây trước: host hỏi mọi cửa sổ đang chạy trang plugin (cửa sổ chính bằng `glyx:settle`; mỗi cửa sổ mini app bằng đúng tin "closing" của lúc đóng cửa sổ, nhưng không đóng nó), mỗi cửa sổ báo các trang của mình là không còn ai thấy, chờ các lần ghi của chúng tới host rồi trả lời "drained" kèm token riêng trên `glyx:screen`. Cả thảy có 1,5 s (`DEADLINE`): quá hạn thì vẫn thoát và ghi một dòng log, không bao giờ treo vì một trang. Sau đó phần của host mới được lưu như trước (`RunEvent::Exit` trong `main.rs`, hoặc `save_before_exit` của updater trước khi chạy trình cài). Windows tắt máy hay đăng xuất thì vào thẳng `RunEvent::Exit`: không kịp hỏi trang nào.
- `settings/`: `mod.rs` (đọc, xem trước, lưu, secret, khôi phục widget), `patch.rs` (patch JSON Pointer vào glyx.yml), `backups.rs` (bản sao của glyx.yml), `data.rs` (Settings › Data & backups).
- `bridge.rs`: command của shell và `plugin_call` (cầu shell ↔ plugin). Lời gọi của một trang đi qua `bridge/call.rs`: `methods!` là danh sách duy nhất các method theo tên (enum `Method`; thêm method là thêm ở đó trước, `dispatch` không biên dịch tới khi có hàm trả lời), `Call` là ai gọi (plugin, instance, frame, overlay của lab hay bản xem trước), và mỗi method hay nhóm method một hàm: `bridge/data.rs` (`storage.*`, `state.*`, `cache.*`), `bridge/db.rs` (`db.*`: bảng, docs/data-tables.md), `bridge/feeds.rs` (`source.*`, system, media, keys, AI usage), `bridge/acts.rs` (options, `fetch`, alarm, label, packs, và những gì shell làm tiếp sau khi host kiểm: link, lệnh của gói khác, thêm thẻ, clipboard, `config.patch`). `perm.rs` (kiểm quyền theo manifest đã cài); `limit.rs` (`Limiter`, mọi giới hạn tần suất của lời gọi từ trang, trong `AppState`: `take` cho "vài lần liền rồi mỗi lúc một lần", `within` cho "tối đa N lần trong một khoảng"); `protocol.rs` (`plugin://`: file của plugin, SDK, CSP).
- Config và plugin: `config.rs` (đọc, kiểm, theo dõi glyx.yml), `schema.rs` (kiểm `config` của widget theo manifest), `plugins.rs` (tìm plugin, manifest), `state.rs` (state chung của app: đường dẫn, config, plugin, instance), `locations.rs` (thư mục config và data, chuyển thư mục, chỉ đọc).
- Cài và nhập: `import/` (`mod.rs`: link `glyx://`, file, gói widget; `diff.rs`: tóm tắt cho hộp thoại và rekey; `tests.rs`), `catalog.rs` (catalog của gallery và chữ ký), `packs.rs` (gói dữ liệu như từ vựng), `backup.rs` (bản chụp và bundle dữ liệu; chụp theo lịch và trước khi xoá, giữ theo ngày, tuần, tháng, tổng kiểm, khôi phục riêng dữ liệu: docs/data-safety.md §2), `mirror.rs` (bản sao thứ hai của `backup\` ở thư mục người dùng chọn), `health.rs` (lệnh `data_health` của *Settings › Data health*), `sealed.rs` (file niêm phong bằng mật khẩu: khoá khôi phục, backup tài khoản Authenticator), `shutdown.rs` (lưu khi Windows tắt máy, đăng xuất hay ngủ), `updater.rs` (cập nhật app), `installer.rs` (việc trình cài/gỡ nhờ Glyx làm).
- Cửa sổ và hiển thị: `window.rs` (chế độ cửa sổ, tray, phím tắt toàn cục), `label.rs` (nhãn ở tray và taskbar), `scheduler.rs` (nhịp refresh chung), `wallpaper.rs`, `webview_menu.rs` (menu chuột phải và phím của WebView2), `skin_css.rs` (kiểm CSS skin của gói).
- Mini app và companion: `screen.rs` (cửa sổ riêng của màn hình mini app), `app_launch.rs` (link `glyx://app`, shortcut trên desktop, jump list); `pet_host.rs` (chạy và dừng pet Beage native, thử nghiệm; bản thân pet là crate `glyx-beagle` ở `src-tauri/crates/beagle`, không dùng gì của host).
- `svc/`: `net.rs` (proxy HTTP có kiểm), `source.rs` (nguồn của widget: cache, lịch, lease), `provided.rs` (nguồn host tự đọc: system, keys, aiUsage, clock), `system.rs`, `keys.rs`, `media.rs`, `alarm.rs`, `clipboard.rs`, `secret.rs` (Credential Manager).
- `svc/seal.rs`: niêm phong bằng khoá dữ liệu của máy (Credential Manager) và bằng mật khẩu (docs/data-safety.md §4).
- `svc/sync/` (docs/sync.md): `crypto.rs` (khoá không gian, khoá thiết bị, bọc khoá, mã mời và khoá khôi phục, mật khẩu), `transport.rs` (thứ động cơ đòi ở nơi giữ khối; bản trong bộ nhớ cho test), `folder.rs` (khối là file trong một thư mục, cho nhóm không có máy chủ) và `folder/member.rs` (thành viên của nhóm đó: vòng khoá, danh sách máy và mã mời là file trong thư mục; gỡ máy), `who.rs` (máy này trong nhóm của nó, của máy chủ hay của thư mục, như dịch vụ hỏi), `engine.rs` (chỉ mục, đẩy, kéo và gộp, vectơ phiên bản của khối, cầu chì, dashboard, kiểm chéo; không tự đọc đồng hồ), `client.rs` (lời gọi có chữ ký tới máy chủ, tư cách thành viên của máy này), `service.rs` (dịch vụ app chạy: khoá ở Credential Manager, `state\sync.json`, một luồng làm các vòng và một luồng chờ thay đổi ở máy chủ, nhật ký `state\sync-log.jsonl`, màn xem trước lúc vào nhóm). `sync_cmd.rs` là các lệnh của *Settings › Sync*.
- `crates/sync-server` (`glyx-sync`): máy chủ đồng bộ, một crate riêng trong workspace, app không dùng gì của nó ngoài test (`store.rs`: dữ liệu trong một thư mục, lịch sử của khối; `api.rs`: các lời gọi và trang tài khoản; `lib.rs` `serve`; `main.rs`; `web/`: trang tài khoản dựng sẵn vào chương trình, `kdf.js` và `argon2id.js` tạo khoá đăng nhập trong trình duyệt, test ở `test/sync-web/`).
- `svc/storage/`: `mod.rs` (store, file, quota, trash), `pack.rs` (dạng file của một khoá theo khai báo `store` và `sealed`: readable, compact, sealed; `Storage::repack`), `order.rs` (thứ tự của danh sách là vị trí của từng mục), `remote.rs` (thứ dịch vụ đồng bộ đòi ở kho: nhóm của một khoá đi ra, đi vào, báo khi đã lưu), `disk.rs` (bố cục trên đĩa: thư mục `data\<plugin>\`, file chung `s_NN.json`, file riêng của khoá lớn và các mảnh), `disk/look.rs` (nhìn lại các file đã đọc: cỡ, thời gian sửa và dấu nội dung của từng file, và bản sao của trình đồng bộ), `outside.rs` (file đổi từ ngoài: watcher đánh dấu, luồng xả xem lại, gộp với phần chưa lưu ở đây, báo cho trang; không file nào bị thay khi còn khác với lần đọc cuối), `decl.rs` (khai báo state), `write.rs` (áp một lời ghi), `merge.rs` (gộp từ bundle hay snapshot). `svc/table.rs`: bảng (state `shape: "table"`), thuần: kiểm một lô hàng theo `fields` và dựng patch của map, truy vấn (`where`, `orderBy`, `limit`); `schema.rs` kiểm `fields` và từng hàng (`check_fields`, `check_row`). Settings mở bảng: `settings/table.rs` (`table_read`, `table_write`, CSV qua hộp thoại), `src/table-editor.js` (hộp thoại), `src/table-csv.js` (CSV ra vào, thuần). Đồ nghề cho người viết plugin (docs/sdk-kit.md): `sdk/glyx-charts.js` (biểu đồ, script riêng), `tools/plugin-dev/` (`server.mjs` và `harness.js`: plugin chạy trong trình duyệt với SDK thật; `host-core.mjs`: host trả lời như Glyx, dùng luật lấy từ `glyx-sdk.js`; `mock-host.mjs`: plugin chạy trong Node cho test).
- `svc/ai_usage/`: `mod.rs`, `claude_account.rs`, `codex_account.rs`, `statusline.rs` (`glyx --claude-statusline`).
- `overlay/`: `mod.rs` (cửa sổ pill, vẽ GDI), `paint.rs` (tính màu và hình, không cần GDI).
- Tiện ích dùng chung: `prefs.rs` (prefs của máy này), `files.rs` (ghi nguyên tử; `write_replace_unsynced` cho file dựng lại được như cache; `json_len` đo cỡ JSON mà không tạo bản sao), `stamp.rs` (mốc giờ UTC), `error.rs`.
- HTTP client nào của host cũng bắt đầu từ `svc::net::client_builder()` (đặt crypto của rustls một lần); chứng chỉ kiểm theo kho của Windows.

### 1.2 Tên

- **File JS/CSS/MD:** `kebab-case` (`smart-layout.js`, `app-settings.js`, `widget-data.md`). Test: `<module>.test.mjs`.
- **File Rust:** `snake_case`, một module một trách nhiệm. Module quá ~1500 dòng code (không tính test) thì tách thành thư mục `<module>/mod.rs` + module con, test vào `<module>/tests.rs`.
- **JS:** hàm và biến `camelCase`, hằng số cấu hình `UPPER_SNAKE` (`CELLS`, `GAP`), class CSS `kebab-case`.
- **Manifest, config, payload IPC:** khoá `camelCase` (`apiVersion`, `defaultHeight`).
- **Plugin id:** `glyx.<kebab>` cho widget có sẵn, `<publisher>.<kebab>` cho widget bên ngoài.
- **Tauri command:** `<domain>_<verb>` (`layout_get`, `config_open`, `storage_clean`, `update_check`), và nằm trong module Rust của domain đó.
- **Thuật ngữ:** *plugin* là gói (thư mục, manifest), *widget* là một bản đặt trên dashboard với config của nó (DESIGN.md §4).

### 1.3 Lỗi và log

- `CallResult<T>` (`error.rs`) cho mọi thứ trả về qua IPC hoặc `plugin_call`, với mã chuẩn của DESIGN.md §4.4. Mã là enum `Code` (`codes!` trong `error.rs`: danh sách duy nhất, mỗi mã kèm chuỗi trang nhận được), không viết chuỗi ở chỗ trả lỗi; test hợp đồng đọc enum đó so với `ErrorCode` của `glyx-sdk.d.ts`. Bên trong host, `Result<T, String>` cho lỗi chỉ để hiện cho người dùng. Ở biên, lỗi chỉ cần câu giải thích dùng `.or_internal()` (`error::OrInternal`), thay cho `.map_err(|e| CallError::internal(e.to_string()))`. Lỗi cần mã khác (`BAD_ARGS`, `CONFLICT`…) thì vẫn dựng `CallError` tường minh.
- Log qua crate `log` (`log::info!`, `log::warn!`, `log::error!`), ghi bởi `tauri-plugin-log` (`main.rs` `log_plugin`) ra `%LOCALAPPDATA%\app.glyx.desktop\logs\glyx.log`, tối đa 1 MB, và ra console khi chạy dev. Mức: `info` cho host, `warn` cho các crate khác.
- Những gì liên quan tới nội dung của plugin (`host.log`, lỗi nguồn, lỗi báo thức) ghi với `target: "plugin"` ở mức `debug`: chỉ hiện trên console của bản dev, không bao giờ vào file. Không log secret, token, nội dung storage hay URL có query.
- Không `print!`, `println!`, `eprint!`, `eprintln!`, `dbg!` trong host: `Cargo.toml` `[lints.clippy]` từ chối chúng (`print_stdout`, `print_stderr`, `dbg_macro`), test thì được in (`clippy.toml`). Statusline của Claude Code ghi stdout bằng `write_all`, vì đó là câu trả lời của nó chứ không phải log.
- Mọi khối `unsafe` có chú thích `// SAFETY:` ngay trên nó, nói vì sao việc nó làm là đúng (clippy `undocumented_unsafe_blocks`, mức deny).
- Thread tạo bằng `std::thread::Builder` và có tên (`glyx-…`): hook panic ghi tên thread vào `glyx.log`.
- Command của Tauri chạy ngoài main thread (`#[tauri::command(async)]` hoặc `async fn`) là mặc định: command đồng bộ chạy trên main thread và làm đứng mọi cửa sổ trong lúc nó làm việc. Command nào được đồng bộ thì có tên trong danh sách `SYNC` của `structure.test.mjs`, kèm lý do.
- Hàm cần hơn 6 tham số thì gom thành struct (`settings::Backup`, `storage::StateKey`, `source::Ask`, `provided::Want`) thay vì `#[allow(clippy::too_many_arguments)]`. Ngoại lệ: Tauri command, vì tham số của nó là các trường của payload IPC.

### 1.4 Test và CI

Những quy ước trên mà máy kiểm được thì có test, để không phải nhớ:

| Quy ước | Kiểm bằng |
|---|---|
| Không test, tooling trong `src/`, `sdk/`, `plugins/` | `test/repo/structure.test.mjs` |
| Tên file `kebab-case` (ngoại lệ: `DESIGN.md`, giấy phép font `OFL-*.txt`) | như trên |
| `h`, `icon` chỉ ở `dom.js` (và `h` ở `form.js`); `modal`, `ask`, `toast` chỉ ở `dialog.js` | như trên |
| Widget có sẵn không chép `T` và `el`: `const T = host.strings(STR)`, `const el = host.el` (SDK) | `test/sdk/strings-el.test.mjs` |
| Mọi import của shell trỏ tới một export có thật và được dùng | như trên |
| Tauri command `<domain>_<verb>`; mọi `invoke("…")` của shell là command đã đăng ký | như trên |
| Command chạy ngoài main thread, trừ những cái có tên trong `SYNC` | như trên |
| `build.rs` lấy danh sách command từ `main.rs`; `capabilities/main.json` cấp đúng các command đó | như trên |
| Mọi khối `unsafe` có `// SAFETY:` | clippy (`[workspace.lints.clippy]`) |
| `allow(clippy::too_many_arguments)` chỉ trên Tauri command | như trên |
| `.or_internal()` thay cho `map_err(… CallError::internal(e.to_string()))` | như trên |
| `static` chỉ cho thứ mà process chỉ có một (cửa sổ, hook, updater, khoá ghi của một file); cái nào cũng có tên trong `STATICS` kèm lý do. Thứ phụ thuộc config đang chạy hay một thư mục data là field của `AppState`/`Runtime` | như trên |
| Mã lỗi là `Code` của `error.rs`, method của `plugin_call` là `Method` của `bridge/call.rs`: không chuỗi nào viết tay ở chỗ dùng | `test/sdk/contract.test.mjs` |
| File Rust tối đa 1500 dòng code, JS 1500 dòng; file đang vượt có trần riêng (`CEILING`) để không lớn thêm | như trên |
| Dòng của shell dài tối đa 200 ký tự (file cũ còn vượt có tên trong allowlist kèm độ dài hiện tại): trần theo số dòng không còn đẩy code dài ra theo chiều ngang | như trên |
| `index.html` có `<link rel="modulepreload">` cho đúng các module `main.js` import tĩnh | như trên |
| Không in ra stdout/stderr trong host | clippy (`[lints.clippy]`) |
| Hàm không quá 7 tham số | clippy (`too_many_arguments`, `-D warnings`) |

Một quy ước mới mà kiểm được thì thêm test vào `structure.test.mjs`; phá quy ước có chủ đích thì thêm vào allowlist của test đó kèm lý do, không lặng lẽ bỏ qua.

- `npm test` chạy mọi test JS (`node --test "test/**/*.test.mjs"`); `cargo test --workspace` (trong `src-tauri`) chạy test Rust của app và của crate pet (inline `#[cfg(test)] mod tests`, hoặc `tests.rs` cạnh `mod.rs` khi module đã là thư mục). `AppState::with_paths` dựng state trên thư mục tạm cho test, không cần cửa sổ.
- Compiler: `src-tauri/rust-toolchain.toml` ghim một phiên bản cho mọi lệnh (`tauri dev`, `cargo test`, clippy), cùng phiên bản CI dùng; nâng thì sửa ở đó và ở hai workflow.
- Thử trên app thật: `cargo build` trong `src-tauri`, rồi `node tools/smoke/app-smoke.mjs` (thẻ khởi động, tab và thẻ parked, kéo thẻ, Settings, Edit layout, nạp lại config, menu của item, Widget lab, mini app ở cửa sổ riêng, companion, không lỗi JS nào).
- Build cache: một `src-tauri/target` cho mọi lệnh, kể cả clippy (cùng toolchain, theo `rust-toolchain.toml`), không đặt `CARGO_TARGET_DIR` riêng: mỗi thư mục target là một bản build đầy đủ 1–4 GB, và cargo không bao giờ xoá bản cũ. Profile dev chỉ giữ số dòng (`debug = "line-tables-only"`), dependency không có debug info. Đầy thì `cargo clean`.
- CI (`.github/workflows/ci.yml`) chạy: kiểm cú pháp mọi script đóng gói (`src/**/*.js`, `sdk/*.js`, `plugins/**/*.js`), `npm test`, kiểm word list Vocabulary, `cargo test --workspace`, `cargo clippy --workspace -D warnings` với toolchain ghim, và bản Minimal biên dịch. `release.yml` gọi lại chính job này (`workflow_call`) trước khi dựng bản cài. `audit.yml` tìm lỗ hổng đã biết trong `Cargo.lock` (RustSec) mỗi tuần và khi file đó đổi; `dependabot.yml` mở PR hàng tuần cho action, crate và npm.

## 2. Các việc tìm thấy

### 2.1 Sửa nhanh

- [x] **Test JS không chạy trong CI.** 114 test (`node:test`) pass trên máy nhưng CI chỉ `node --check`, `package.json` không có `test`. Thêm `npm test` và bước CI.
- [x] **File test bị đóng gói.** `frontendDist: ../src` và resources `../sdk/` mang theo `*.test.mjs`; test SDK còn đọc được qua `plugin://_sdk/`. Chuyển sang `test/shell/`, `test/sdk/`.
- [x] **CI kiểm cú pháp sót file.** Thiếu `src/themes/*.js` và `plugins/*/**/*.js` ở thư mục con (`packages/cleon.vocab/packs/`). Giờ dùng `globstar`.
- [x] **Tên file không thống nhất.** `smartlayout.js` → `smart-layout.js`, `addsize.js` → `add-size.js`, `items.js` → `item-menu.js` (toast sang `dialog.js`), `cleon.vocab/script.js` → `writing.js` (global `VocabScript` → `VocabWriting`).
- [x] **Docs lỗi thời.** `widget-data.md` còn ghi "Chưa có bộ chạy test JS"; README ghi Node 18+ trong khi `node --test` với glob cần Node 21+ (CI dùng 22).

### 2.2 Ranh giới module và tên

- [x] **Module AI usage nằm rải ở top-level.** `claude_account.rs`, `codex_account.rs`, `claude_bridge.rs` → `svc/ai_usage/{mod, claude_account, codex_account, statusline}.rs`.
- [x] **"bridge" hai nghĩa.** `bridge.rs` là cầu IPC shell ↔ plugin (giữ tên), `claude_bridge.rs` → `statusline.rs`, `setup_claude_bridge` → `setup_statusline`. Khoá `claudeBridge` trong snapshot gửi shell giữ nguyên: là dữ liệu shell đọc, đổi thì phải đổi cả hai phía mà không được gì.
- [x] **Tauri command lẫn hai kiểu tên.** `get_layout` → `layout_get`, `open_config` → `config_open`, `open_config_folder` → `config_folder_open`.
- [x] **Command nằm sai module.** `storage_*`, `data_folder`, `data_restore_old` sang `settings/data.rs`; `settings_backups`, `settings_restore*` sang `settings/backups.rs`. `secret_set`, `app_autostart` là lệnh của Settings, ở lại `settings/mod.rs`. `data_export`, `data_backup`, `data_import_pick`, `data_adopt` ở lại `backup.rs`: module đó là bundle và snapshot của dữ liệu, đúng domain `data`.
- [x] **Shell: `settings.js` làm thư viện chung.** `read`, `commit`, `restoreWidget`, `takenIds` → `config.js`; `modal`, `ask` (từ `settings.js`) và `toast` (từ `items.js`) → `dialog.js`.
- [x] **`h()` chép ở 12 file** (thêm khi làm). Ba bản khác nhau một chút (`layout-edit.js` bỏ con null, `video.js` không gắn `on*`). Giờ một bản ở `dom.js` (bỏ con null), cùng `icon` (trước chép ở `main.js` và `settings.js` với tên `svgIcon`). `form.js` giữ bản riêng (1.1).
- [x] **`T` và `el` chép ở các widget có sẵn** (2026-11-24): dòng `T(key, vars)` ở 50 file (kể cả `sdk/data-widget.js`, `PT` của TV và `tr` của màn hình Calendar), hàm `el(tag, className, ...children)` ở 25 file (kể cả `node` của TV), và bản `el(tag, cls, text)` ở Calendar, RSS, To-do và ba module màn hình của Notes. Giờ là `host.strings(table)` và `host.el` trong `glyx-sdk.js` (`supports("strings")`, `supports("el")`); glance mặc định của SDK dùng cùng `el` đó. Giữ bản riêng vì làm khác: `VocabWriting.el` (bỏ con `false`, giữ `""`), `GlyxAiUsage.el` (tham số thứ hai là thuộc tính), `el` trong `NotesMd.render` (tạo trong `doc` được đưa vào, không có con).
- [x] **DESIGN.md §16 tả một repo khác** (thêm khi làm): TypeScript, vite, `lib.rs`, `config/`, `web/`, `catalog/`. Viết lại theo cấu trúc thật.

### 2.3 File quá lớn

- [x] **`settings.rs` (2364 dòng)** → `settings/{mod (562), patch (391), backups (296), data (570), tests (496)}.rs`; prefs, ghi nguyên tử và mốc giờ (dùng ở nhiều module khác) → `prefs.rs`, `files.rs`, `stamp.rs`.
- [x] **`svc/storage.rs` (4031 dòng)** → `svc/storage/{mod (1315), decl (239), write (429), merge (723), tests (1343)}.rs`.
- [x] **`main.js` (3026 dòng)** → 2582 dòng: UI import sang `import-ui.js`, hiệu ứng của skin (trang trí, thời tiết, burst, wallpaper, Liquid Glass) sang `themes/effects.js`, helper sang `dom.js`/`dialog.js`/`config.js`. Cầu postMessage (`message` → `answer`) ở lại: nó chỉ gọi các hàm của dashboard (`setStatus`, `refresh`, `applyLook`…) trên state của dashboard (`byWindow`, `byId`, `layout`), tách ra chỉ đẩy state đó qua một `env` lớn mà không bớt phụ thuộc nào. (2026-11-24: 1788 dòng, sau khi focus, kéo thẻ và tab sang `focus.js`, `card-drag.js`, `tabs.js` trên `dash-state.js`; vòng đời frame sang `frame-session.js`.)
- [x] **Tên gần nghĩa, nhiều tham số.** `apply_to_file_as` (không ai gọi ngoài `apply_to_file`) bỏ; `write_backed_up` gộp vào `write_with_backup`; thư mục backup, dữ liệu và `coalesce` thành `settings::Backup`. Sáu `allow(clippy::too_many_arguments)` bỏ bằng `Backup`, `StateKey`, `Ask`, `Want`; hai cái còn lại là Tauri command (1.3).
- [ ] **`overlay.rs` (1734 dòng code)** vượt ngưỡng 1500 (bỏ sót trong lần review đầu): tách phần vẽ GDI khỏi cửa sổ pill. Test giữ trần 1750 tới khi tách. (Bước đầu: `overlay.rs` thành `overlay/mod.rs`, phần tính màu và hình không cần GDI sang `overlay/paint.rs`, cùng lúc `render()` có thêm bộ nhớ của lần vẽ trước.)
- [x] **Chuỗi xuống dòng thật trong `upgrade_file`** (thêm khi làm): `"` + xuống dòng + `"` thay cho `"\n"`; với `core.autocrlf` bản checkout trên Windows biên dịch thành `"\r\n"`. Giờ là `"\n"`.

### 2.4 Lỗi và log

- [x] **Log mất ở bản release.** 20 chỗ `eprintln!`; bản release chạy `windows_subsystem = "windows"` nên stderr bị bỏ → `log` + `tauri-plugin-log` ra file (1.3), ghi trong PRIVACY.md.
- [x] **Kiểu lỗi lẫn lộn** → quy ước 1.3; 47 chỗ `.map_err(|e| CallError::internal(e.to_string()))` / `.map_err(CallError::internal)` thành `.or_internal()`. Không thêm `From<String> for CallError`: `?` sẽ lặng lẽ biến lỗi cần `BAD_ARGS` thành `INTERNAL`.

### 2.5 Để lại, có lý do

- **Gom `src/` thành thư mục con** (dashboard, settings, widget host): ~25 file vẫn dễ tìm, và tên file đã nói việc của nó (1.1). Xem lại khi `src/` quá ~30 file. (2026-11-20: `src/` đã có khoảng 55 file, nên đã tới lúc xem lại; 1.1 nhóm chúng theo việc.)
- **Docs tiếng Việt, README và comment tiếng Anh.** Là lựa chọn của người viết; người đóng góp ngoài cần bản tiếng Anh của ít nhất DESIGN.md và widget-architecture.md. Quyết định của chủ repo.
- **`widget-data.md` trộn spec với nhật ký sửa** (các dòng "Test", "Sửa sau review", số dòng của code cũ): tách nhật ký ra khỏi spec cần đọc kỹ từng đợt; làm cùng lần viết lại tài liệu tiếp theo. Tham chiếu tới `settings.rs` và `svc/storage.rs` trong đó giờ trỏ tới thư mục, bỏ số dòng đã sai.
- **`rustfmt`**: repo không theo `rustfmt` mặc định (dòng dài tới ~200 ký tự, kể cả file không ai đụng). Nếu muốn thì thêm `rustfmt.toml` (`max_width`) rồi format một lần trong commit riêng, và thêm `cargo fmt --check` vào CI.
