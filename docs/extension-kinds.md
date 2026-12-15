# Phân loại sản phẩm và vai trò của Glyx

> Trạng thái: **Đã chốt hướng, phần lớn đã làm** (2026-11-10 → 11-12, chi tiết ở §8): `contributes` trong manifest (`apiVersion` 3), Mini App (màn hình ở `page` và `window`, launcher, `apps:` trong `glyx.yml`), Pet trong dashboard (Beagle ở Gallery), Assistant (built-in), Plugin (bảng lệnh, `commands`, `services`, `events`, `host.commands.run`), theme của gói, Gallery theo loại. **Chưa làm:** `accounts`. · Liên quan: [DESIGN.md](DESIGN.md) §1 (mục tiêu), §4 (mô hình plugin), §13.1 (tray, pill), [widget-architecture.md](widget-architecture.md) §6 (chế độ hiển thị), [themes.md](themes.md), [packs.md](packs.md), [catalogs.md](catalogs.md).

## 1. Vấn đề

Hôm nay Glyx có một câu: *"Mọi widget đều là plugin"* (DESIGN.md, đầu file). Hai từ đó đang chỉ cùng một thứ, nên cả app lẫn tài liệu lẫn lộn:

- Gallery gọi gói code là **"Widget sources"**, Add widget gọi nó là widget, Rust gọi nó là plugin.
- Thứ không phải thẻ (Beagle, một chú chó để chơi) vẫn phải làm thành widget, chiếm một ô, nằm giữa Weather và Jira.
- Thứ cần màn hình lớn (học từ vựng, xem TV, ghi chú dài) bị nhét vào `panel`, một lớp phủ cỡ 12 × 14 ô bên trong dashboard.
- Thứ không có giao diện (một tài khoản Jira dùng chung, một lệnh, một tác vụ chạy nền) không có chỗ nào để thuộc về.

Cần một bộ **loại** mà người dùng hiểu được: mình đang lấy về *cái gì*, nó *ở đâu*, và nó *làm gì cho mình*. Từ đó vai trò của Glyx cũng phải nói lại.

## 2. Các loại

Một **gói** (package: `.zip` có `manifest.json`, cài bằng `glyx://install`, nằm trong catalog) là đơn vị kỹ thuật. Người dùng không nhìn thấy gói. Họ thấy những **thứ** mà gói mang tới, và mỗi thứ thuộc đúng một loại:

| Loại | Là gì | Ở đâu | Chạy khi nào | Ví dụ |
|---|---|---|---|---|
| **Widget** | Một thẻ nhỏ để *nhìn lướt*, đặt trong trang | Ô trên lưới; pill và tray khi phát nhãn | Khi trang của nó đang mở, hoặc khi nó đang phát pill | Weather, Markets, CI status, Clock |
| **Mini App** | **Widget + màn hình riêng**: thẻ để nhìn lướt, bấm vào thì mở ra để *dùng* | Thẻ trên lưới; màn hình ở cả trang hoặc cửa sổ riêng | Thẻ chạy như widget; màn hình chạy khi người dùng mở, đóng là dừng | Vocab (thẻ từ hôm nay, mở ra ôn tập), TV, Notes |
| **Pet** | Một *nhân vật* để chơi cùng, bên ngoài lưới; không phải thẻ, không phải app | Trong dashboard (trên các thẻ, chuột xuyên qua trừ chỗ có hình) | Khi bật; mỗi lúc một pet | Beagle |
| **Assistant** | Trợ lý AI nhắc việc, tóm tắt, trả lời | Ngăn bên phải dashboard | Khi mở; mỗi lúc một assistant, cạnh pet | Assistant của Glyx, với key của chính người dùng |
| **Plugin** | Một khả năng mới cho Glyx, *không có giao diện của riêng nó* | Settings, bảng lệnh, nền | Theo việc nó cung cấp | Tài khoản Jira dùng chung, lệnh "Thêm todo", cảnh báo giá vàng chạy nền |
| **Template** | Một dashboard dựng sẵn: các trang, widget, theme | Gallery › Templates | Một lần, lúc dùng | "Developer desk", "Nhà đầu tư" |
| **Theme** | Diện mạo: màu, font, trang trí, nền động | Settings › Appearance | Luôn luôn | Paper, Neon, Tết |

Hai thứ **không phải là loại**, vì người dùng không chọn chúng riêng:

- **Setup** (preset): một widget đã chỉnh sẵn ("Thời tiết Hà Nội"). Đây là một cách thêm widget, không phải loại mới.
- **Pack**: dữ liệu tải thêm cho một thứ đã có (gói từ vựng tiếng Nhật, sprite của Beagle). Nó hiện ở trong chính thứ đó, như hôm nay (`packs.md`).

### 2.1 Phép thử để xếp loại

1. Nó là một *nhân vật* để chơi cùng, sống bên ngoài lưới? → **Pet**. Một trợ lý để hỏi, trong một ngăn? → **Assistant**.
2. Đặt lên lưới và nhìn lướt là đủ? → **Widget**.
3. Có thẻ để nhìn lướt, nhưng còn cần một màn hình lớn để *làm một việc* trong vài phút trở lên? → **Mini App**.
4. Không có giao diện riêng, chỉ làm cho Glyx (hay các thứ khác) làm được thêm việc? → **Plugin**.
5. Không chạy gì, chỉ sắp xếp những thứ đã có? → **Template**. Chỉ đổi diện mạo? → **Theme**.

### 2.2 Một gói, nhiều thứ

Một gói khai báo những gì nó **mang tới** (`contributes`), thay cho một `kind` duy nhất:

```json
{
  "id": "glyx.notes",
  "apiVersion": 3,
  "contributes": {
    "apps": [{
      "id": "notes",
      "widget": {},
      "screen": { "entry": "index.html", "route": "notes", "surfaces": ["page", "window"] }
    }],
    "commands": [{
      "id": "capture",
      "label": { "en": "Add to Notes inbox", "vi": "Thêm vào Ghi nhanh" },
      "prefix": ["note", "ghi"],
      "input": { "placeholder": { "en": "What to note down", "vi": "Nội dung cần ghi" } }
    }]
  }
}
```

`widget` của app là `{}`: trang, cỡ và option của thẻ là của chính manifest (`entry`, mặc định `index.html`, `size`, `config` ở gốc), nên một gói có nhiều nhất một widget, ở `widgets` hoặc trong một app (`plugins.rs` `Contributes`, `check_contributes`). Màn hình là `screen.entry` (có thể là chính trang của thẻ) mở ở route `screen.route`.

Mọi thứ của cùng một gói dùng chung `storage`, config và quyền. Gói cũ không có `contributes` vẫn là một widget, như hôm nay. Không phải sửa plugin nào.

## 3. Mini App

### 3.1 Widget + màn hình riêng

Một mini app có **hai mặt** của cùng một thứ:

- **Widget**: mặt nhìn lướt. Đặt trên lưới như mọi widget, có đủ cỡ, pill, setup. Ví dụ thẻ Vocab hiện từ của hôm nay.
- **Màn hình** (`screen`): mặt làm việc. Mở khi bấm vào thẻ hoặc từ launcher. Ví dụ màn hình ôn tập của Vocab.

**Widget là mặc định và được ưu tiên.** Add widget, Gallery và hướng dẫn viết plugin đều coi mini app có widget là bình thường. Một mini app *được phép* chỉ có màn hình (bỏ trống `widget`), ví dụ một công cụ chỉ dùng khi cần. Khi đó:

- Nó chỉ mở được từ launcher, bảng lệnh và menu tray.
- Bộ kiểm catalog (`tools/build.py` của website) nhắc "no widget". Không chặn, chỉ nhắc.

Màn hình thay cho `panel` hôm nay (widget-architecture.md §6) khi nội dung cần lớn hơn lớp phủ 12 × 14 ô. Widget không có màn hình vẫn dùng `panel` như cũ.

### 3.2 Bề mặt (surface) của màn hình

| Surface | Là gì | Ghi chú |
|---|---|---|
| `page` | Chiếm cả một trang của dashboard, như một tab | Không thêm WebView |
| `window` | Cửa sổ riêng, có nút trên taskbar, đổi cỡ được | Thêm một WebView, chỉ khi đang mở |

### 3.3 Mở từ đâu

- Bấm vào widget của nó (route mặc định, như `panel.default` hôm nay).
- **Launcher**: một nút mới trên thanh tiêu đề, cạnh *Add widget*, mở lưới các mini app đã cài. Lưới thay chỗ trang như một tab riêng (`src/launcher.js`): bấm một ô mở màn hình của app (⧉ ở góc ô: mở trong cửa sổ riêng); bấm tab của một trang, bấm lại nút hoặc Esc thì về trang.
- Bảng lệnh (Plugin loại `commands`, mục 5), menu tray, phím tắt riêng nếu người dùng gán.
- Từ code của widget: `host.openApp()`.
- **Từ ngoài Glyx** (đã làm 2026-11-10, `src-tauri/src/app_launch.rs`): link `glyx://app?plugin=<id>&surface=window`. Glyx đang chạy nhận nó qua single-instance (không bật dashboard lên); chưa chạy thì Glyx khởi động rồi mở app khi dashboard sẵn sàng (`app_pending`). Mở app bằng thẻ của nó trên trang, không có thẻ thì bằng instance riêng của app (§3.6); app cần setup thì báo trong dashboard.
  - **Shortcut ra màn hình**: nút ⤓ trên ô app trong lưới Mini apps tạo `<tên app>.lnk` trên Desktop (thư mục Desktop thật, kể cả khi ở OneDrive), trỏ tới chính Glyx với link đó, icon của Glyx.
  - **Jump list** của nút Glyx trên taskbar (chuột phải): mục "Mini apps", một dòng cho mỗi app mở được (app có thẻ trên trang trước, rồi app mở không cần thẻ), cập nhật mỗi lần layout đổi (`app_jump_list`, tối đa 10). Mỗi app mang icon của nó trong launcher (`src/app-icons.js`): `src/jump-list.js` vẽ ra PNG 16-48 px, `app_launch.rs` gói thành `.ico` trong `%APPDATA%\Glyx\jump-icons\` (tên theo hash nội dung, icon đổi là file mới, file thừa bị dọn). Mục **Tasks**: *Search and commands* (`glyx://palette`), một dòng cho mỗi prefix của gói (tối đa 4, của Glyx trước: *Add to Notes inbox* mở bảng lệnh có sẵn `note: `, *Today's note* có sẵn `today: `), *Add a widget* (`glyx://add-widget`), *Settings* (`glyx://settings`). Link chỉ mở một view (`open_view`, chờ shell nếu Glyx mới khởi động: `view_pending`); chữ `?text=` chỉ được gõ sẵn (tối đa 200 ký tự), người dùng vẫn phải Enter.
  - Icon riêng cho từng app (thay icon Glyx) để sau: cần file `.ico` trong gói.

### 3.4 Nhiều app cùng lúc (đã làm 2026-11-10)

- **Mỗi app một bản** (`src/screen.js`, theo plugin): mở lại từ widget khác của cùng app, từ launcher hay bảng lệnh thì đưa bản đang mở ra trước.
- **App dạng `page` thành tab** sau các tab trang (`#appTabs`): bấm tab trang thì về dashboard, app vẫn giữ nguyên ở sau; bấm tab của app để quay lại; ✕ hay Esc chỉ đóng app đang hiện.
- **Tạm dừng khi không ai nhìn:** app dạng trang đang ở sau, hay cửa sổ bị thu nhỏ (`screen.rs` gọi `window::set_webview_seen` báo WebView2 là không hiển thị, nên `screen-window.js` chỉ cần nghe `visibilitychange`), nhận `context.visible: false`; SDK ngừng vẽ, và khi hiện lại nhận `refresh: "resume"`.
- **Tối đa 3 cửa sổ riêng** (`MAX_WINDOWS`): cái thứ tư thì Glyx hỏi đóng cái nào, hay mở trong Glyx.
- **Nhớ cỡ và vị trí** của cửa sổ từng app, và mở lại các cửa sổ đang mở khi Glyx thoát (`screen.rs`, `state/prefs.json` `screens`; tắt ở Settings › General › *Reopen mini app windows*). Đóng bằng ✕ thì quên; Glyx thoát thì nhớ. Vị trí đã lưu nằm ngoài mọi màn hình thì bỏ.
- **Launcher** hiện "Running in a window / in Glyx" và bấm thì tới bản đang chạy.

**Đọc ghi đồng thời.** Nhiều app (và nhiều frame của một app: thẻ, màn hình, panel, frame ẩn) cùng ghi vẫn đúng: mọi lần ghi state được áp dưới khoá của store, có `rev` không giảm, `ops`/`patch` nguyên tử và `cas` báo `CONFLICT` cho `update()` thử lại (widget-data.md §4.4.1); mỗi lần ghi phát sự kiện tới mọi frame của gói, kể cả màn hình ở cửa sổ riêng. Giới hạn còn lại, để sau:
- `storage.set` cũ (không phải state) là ai ghi sau thắng: app nên dùng state khi ghi từ nhiều frame.
- Lời gọi của cửa sổ riêng đi qua JS của cửa sổ chính: cửa sổ chính bận hay đang ẩn thì cửa sổ app chậm theo. Hướng sửa: cho `screen.html` gọi `plugin_call` thẳng (cần bridge riêng, cùng kiểm quyền).
- Một khoá cho mọi gói, ghi đĩa gộp 300 ms tới 2 s: đủ cho nhịp người, chưa cho ghi dày (kéo thả 60 lần mỗi giây).

### 3.5 SDK

Widget của mini app là một widget bình thường. Màn hình dùng cùng SDK (`host.*`, iframe sandbox, quyền trong manifest), thêm `host.surface` (`page` | `window`) và `host.close()`.

### 3.6 Mở không cần thẻ (2026-11-11)

Trước đây mọi đường vào một mini app (ô trong Mini apps, "Open …" trong bảng lệnh, shortcut, jump list, cửa sổ mở lại khi Glyx khởi động) đều cần một thẻ của app đang chạy trên trang: không có thẻ Notes thì ô Notes mờ, "Its widget is not on a page", và không mở được. Giờ thì:

- **Mỗi mini app có widget có một instance riêng**, `@app:<plugin>` (`config.rs` `app_id`, `state.rs` `build_apps`), dựng ở mỗi lần reload như service (`package_instance`), có thẻ hay không. Nó là widget của app với **option mặc định** của manifest; secret tìm theo id đó nên không có. App có option bắt buộc không có mặc định thì instance bị chặn (`setup`): ô trong Mini apps ghi "Needs setup", bảng lệnh hiện mờ; Diagnostics không cảnh báo (`Runtime::issues_blocked`), vì trang không có gì sai.
- **Option của nó lưu ở `glyx.yml` mục `apps:`** (`config.rs` `AppCfg`), theo gói: `apps: { glyx.calendar: { config: { events: [...] } } }`, chỉ có khi màn hình đã lưu gì đó. `config.patch` từ nó kiểm như của thẻ (option `quick`, schema, list op) trên `apps.<plugin>.config` (`bridge.rs` `saved_options`); shell lưu bằng `saveWidget` như của thẻ, `settings.js` tìm chỗ qua `apps.js` `appAt` (`/apps/<plugin>`, tạo mục khi ghi lần đầu, không ghi `id`). Nhờ vậy Lịch âm không thẻ thêm/bỏ được ngày của bạn, Vocab không thẻ sang level sau và đổi Learn/Review. `build_apps` dựng instance từ đó đè lên mặc định; option schema từ chối thì instance bị chặn (`invalid`) và Diagnostics báo "apps.<plugin> in glyx.yml". Đổi option thì `configRev` của nó đổi, và màn hình đang mở nhận `refresh: "config"` (`screen.js` `closeScreensOf`, `apps.js` `screenFate`; màn hình của thẻ cũng vậy). Không có ngăn Settings cho nó: chỉnh từ màn hình, hay thêm thẻ. Gỡ cài để lại mục `apps:` như để lại thẻ trên trang, cài lại thì dùng tiếp.
- **Id không trùng widget nào**: có `@` và `:`, `valid_widget_id` từ chối cả hai. Nó đi qua mọi chỗ một widget id đi qua: `plugin_call` (`state.resolve`), sự kiện `glyx:state` (`tellScreens` theo `s.w.id`), cửa sổ riêng (`screen.rs` gắn plugin + id đó, `may_call` so đúng chuỗi), `layout_get` mục `"apps"` (chạy: như config của thẻ, có `app`; bị chặn: `status`, `error`, không có `app`).
- **Storage widget riêng**: `@w/@app:<plugin>/<k>`, `@cache/@app:<plugin>/<k>`. Vocab mở không thẻ bắt đầu tiến độ mới; Notes dùng chung mọi ghi chú (ghi chú ở scope plugin). Settings › Data liệt kê nó là "<tên>, opened from Mini apps (@app:<plugin>)", coi là đang dùng khi app còn cài, có Reset (`reset_target_ok`); lượt dọn khoá `obsolete` hằng ngày cũng vậy (`backup.rs` `sweep_on`): khoá cũ của nó chờ migration như của thẻ, không bị xoá sau một tuần vắng.
- **Chọn instance** (`src/apps.js`, thuần, có test): thẻ đầu tiên đang chạy trên trang nếu có (như trước), không thì `@app:<plugin>`. Launcher, bảng lệnh (`appCommands`), link `glyx://app` (`openAppOf`), jump list (`jumpApps`) và cửa sổ mở lại (`reopenTarget`) dùng chung; cửa sổ nhớ là `@app:` mở lại trên thẻ khi giờ đã có thẻ (option người dùng đặt ở thẻ); `app_launch.rs` (`app_surfaces`, `reopened`) chọn giống thế để biết link có rơi vào cửa sổ riêng không. Ô của app không thẻ vẫn có *Add its widget…*.
- **Thêm hay bỏ thẻ khi màn hình không thẻ đang mở**: màn hình đó giữ nguyên (instance riêng vẫn còn), vẫn là bản duy nhất của app cho tới khi đóng; lần mở sau mới theo thẻ.
- **Lệnh của gói chạy trong frame ẩn của chính app** khi không có thẻ (2026-11-11): `layout_get` cho mục `"apps"` đang chạy thêm `src` (trang widget của gói, `bridge.rs` `app_cards`), `headless.js` nhận `@app:` như thẻ, và bảng lệnh tìm chỗ chạy bằng `apps.js` `commandTarget` (widget đầu tiên đang chạy trên trang, kể cả widget thường như To-do; không thì `@app:`; bị chặn thì lệnh mờ, "needs setup first").
- **Gỡ cài**: instance mất ở lần reload, `layout.apps` không còn nó, `closeScreensOf` đóng màn hình; dữ liệu plugin ở lại như cũ ("not installed" trong Settings › Data); cửa sổ đã nhớ và dòng jump list của nó bị bỏ qua, không báo.
- **Không tính**: gói pack (`packs::wanted` bỏ qua, nên Vocab không thẻ không tự tải pack; Settings có thể gọi pack đó là chưa dùng), đếm phím (`counts_keys` bỏ qua), tray và pill (`find_widget` không gọi được `@app:`), xuất/nhập dữ liệu theo widget (`backup.rs` lọc `valid_widget_id`, nên hàng `@app:` không đi theo; Notes không mất gì vì dữ liệu ở scope plugin). Scheduler có thể tick `@app:` có `refresh` khi không có màn hình; vô hại, chưa app có sẵn nào có `refresh`.

### 3.7 Một thẻ của chính gói (`host.addCard`, 2026-11-11)

Widget hay màn hình của một gói có widget đặt được **một thẻ của chính gói đó** lên trang, người dùng chọn trang và cỡ: Notes › ⋯ › *Put on dashboard* / "Đưa lên dashboard" đặt ghi chú đang mở thành thẻ riêng (option `name` = id ghi chú, tiêu đề = tên ghi chú). Không cần quyền trong manifest, vì nó chỉ chạy từ thao tác của người dùng và mọi bước đều là hộp thoại của host; giao diện không gọi là "pin" hay "sticky" (Notes đã có Pin).

- **SDK**: `host.addCard({ config, title })` → call `card.add` `{ config, title, gesture }` (`gesture` như của `openUrl`), không giới hạn thời gian; `supports("card")`. Trả `{ added: true, id }`, `{ added: false, existing }` (đã có thẻ như thế và người dùng không thêm nữa) hay `{ added: false }` (người dùng quay lại).
- **Rust kiểm trước** (`perm.rs` `card_args`): gói của chính widget gọi, nên chỉ gói có widget; không từ pet, assistant, service hay Widget lab (`PERMISSION_DENIED`). Mỗi option phải có trong `config` của manifest (`BAD_ARGS`), không là secret hay option tạo host được gọi (`locked_option`, chỉ Settings đặt; `PERMISSION_DENIED`), cả bộ tối đa 4 KB, và qua schema cùng mặc định của phần còn lại, không thiếu option bắt buộc (`BAD_ARGS`: thẻ như thế chỉ ghi "Needs setup"). Tiêu đề cắt khoảng trắng, bỏ ký tự điều khiển, tối đa 80 ký tự. Trả `{ plugin, config, title }` cho shell.
- **Shell** (`main.js` answer() → `extensions.js` `afterCall` → `add-card.js`): không có gesture thì `NO_GESTURE`, đang hỏi cho một thẻ khác thì `BUSY`. Cửa sổ chính lên trước (`window_action "show"`), nên gọi từ cửa sổ riêng của Notes thì hỏi ở cửa sổ chính, nơi thẻ sẽ hiện. Đã có thẻ của gói với các option đó trên trang (`apps.js` `findCard`, không tính thẻ đang tắt): "“{title}” is on {page} already." với *Show it*, *Add another*, *Cancel*. Nhiều trang thì hỏi trang (`choosePage`, trang đang xem được chọn sẵn), rồi cỡ (`add-size.js` `chooseSize`, như Add widget, xem trước bằng instance lab với option đó). Thẻ vào cuối trang: `{ plugin, id, title, config, cols, rows? }`, id mới là `<phần cuối id gói>-<n>` chưa dùng, kể cả id trong thùng rác (`apps.js` `freeId`, `config.js` `takenIds`). `glyx.yml` đổi trong lúc đó thì lưu lại trên bản mới nếu trang vẫn còn với tên ấy (id lấy lại cho còn trống), không thì báo và không lưu. Xong thì toast "“{title}” is on {page} now" với *Show* (sang trang đó, cuộn tới thẻ, viền sáng một lần).
- Cửa sổ riêng của mini app không gọi `plugin_call` cho `card.add` (`screen.rs` `shell_only`); nó lên cửa sổ chính như `config.patch`.
- **Chưa có**: thẻ giữ tên ghi chú lúc thêm, không theo khi đổi tên; xoá ghi chú thì thẻ trống (gõ vào thì tạo lại id đó), như trước.

## 4. Pet

### 4.1 Là gì

Một nhân vật có tính cách, sống **bên cạnh** dashboard, để chơi cùng: đi lại, ngủ, phản ứng với chuột và với sự kiện. Beagle; sau này mèo, cây cảnh lớn dần theo số task đã xong. Nó không chiếm ô trên lưới, không hiện trong Add widget, và không nằm trong danh sách widget hay plugin của Gallery.

**Assistant** (§4.5, [assistant.md](assistant.md)) là một loại riêng, không phải pet: trợ lý AI nhắc việc, tóm tắt, trả lời, trong ngăn bên phải. Pet và assistant sống cạnh nhau, mỗi lúc mỗi thứ một cái.

Manifest:

```json
"contributes": { "pets": [{ "id": "beagle", "name": "Beagle", "entry": "index.html", "preview": "preview.webp" }] }
```

- `entry` (bắt buộc): trang của pet. `name` (tuỳ chọn): không có thì lấy tên gói.
- `preview` (tuỳ chọn): một ảnh trong gói (`webp`, `png`, `jpg`, `gif`, `svg`; `plugins.rs` từ chối thứ khác), hiện trên thẻ của pet ở Settings › Pet; không có thì dùng icon của gói.
- Assistant khai cùng cách, không có `preview`: `"contributes": { "assistants": [{ "id": "assistant", "name": "Assistant", "entry": "index.html" }] }`.

Pet hay assistant **không kèm widget** (đã chốt 2026-11-10). Một gói mang một pet hoặc một assistant, không cả hai, và không có `widgets` hay `apps`; ngoài nó chỉ có những gì nó cần để chạy (pack dữ liệu, `actions`, `config`). Muốn biết pet đang làm gì thì nhìn chính nó, không có thẻ nào trên lưới.

### 4.2 Ở đâu

Pet sống **trên desktop**, mặc định: một cửa sổ riêng trong suốt phủ vùng làm việc của màn hình chính (trừ taskbar), không viền, luôn nằm trên, không lên taskbar, không lấy focus (`pet_window.rs`). Cửa sổ nạp `pet.html` của shell, trong đó trang của pet chạy trong iframe sandbox như trên dashboard (`src/pet-window.js`). Mọi lời gọi của trang đi lên cửa sổ chính qua event (`glyx:pet` lên, `glyx:pet-host` xuống) và được trả lời như của pet (`src/pet.js`, `src/pet-desktop.js`); cửa sổ pet chỉ được nghe, gửi event tới một cửa sổ và gọi `pet_through` (`capabilities/pet.json`).

Cửa sổ cho chuột xuyên qua xuống desktop (`set_ignore_cursor_events`) ở mọi chỗ, trừ chỗ pet vẽ. Cửa sổ đang cho xuyên thì không nghe được chuột, nên một luồng của host đọc vị trí con trỏ khoảng 30 lần một giây (`glyx:pet-cursor`, px logic của cửa sổ). Trang thử điểm đó với vùng `host.pet.hit`, hoặc hỏi trang có quyền `cursor` ("probe"), rồi nhận chuột khi con trỏ nằm trên pet. Menu chuột phải được vẽ ngay trong cửa sổ pet; *Pet settings…* đưa cửa sổ Glyx ra trước.

`pet.frameOnly: true` giữ pet **trong cửa sổ Glyx**: một iframe phủ vùng `.dash`, trên các thẻ, dưới panel và hộp thoại, chỉ nhận chuột ở chỗ có hình. Ở đó nó lánh đi khi Settings, Gallery, Widget lab hay một hộp thoại đang mở. Mỗi lúc chỉ một pet hiện, ở chỗ nào cũng vậy.

### 4.3 Trong app

- **Settings › Pet** (nhóm *Preferences*; giao diện tiếng Việt là "Thú cưng"): chọn pet trong một album, một hàng thẻ cuộn ngang: *None* đứng đầu, rồi mỗi pet đã cài với ảnh xem trước (hoặc icon của nó), và *More in the Gallery* mở Gallery › Pets. Hàng thẻ là một nhóm radio: phím mũi tên để đi, thẻ đang chọn được nhấn. *None* ẩn pet đang có và giữ option của nó (`hidden`). Khi đã chọn một pet: công tắc *Only inside Glyx's window* (`frameOnly`), rồi option của pet. Lưu bằng nút Save của Settings (`src/pet-settings.js` `petPage`).
- **Gallery › Pets**: tab riêng, tách khỏi widget và plugin. Catalog không có danh sách riêng: tab lấy từ `sources`, lọc theo `kinds` của từng mục (`pet`, §8 bước 7).
- Chuột phải lên pet: các `actions` của nó (Ném bóng, Đi ngủ…), *Hide the pet*, *Pet settings…* (`src/pet.js`). `button` được gửi tới trang (`host.actions.on`); `toggle` gắn với một tùy chọn (`config`) có dấu ✓ theo tùy chọn đó và lưu vào đó như của widget, rồi trang vẽ lại theo nó (*Tự chơi khi rảnh*, *Âm thanh* của Beagle). Trang tự giữ chuột phải thì không có menu này, nên hãy để host làm.
- `glyx.yml` có `pet: { plugin, config?, share?, hidden?, frameOnly? }` (`config.rs` `SlotCfg`, cùng kiểu với `assistant:`; `plugin` là gói mang pet). Glyx đọc `companion:` của file cũ thành `pet:` và bỏ `where:` của nó (`config.rs` `legacy_pet`); file được ghi như thế ở lần Save sau. Template không mang pet (import chỉ dùng trang và giao diện của nó, `import/mod.rs` `prepare_pages`); gói `.glyx.json` mang cả glyx.yml thì có.

### 4.4 SDK

Pet dùng cùng `host.*` với widget (`host.mode` là `"pet"`), thêm `host.pet` (`sdk/glyx-sdk.d.ts`, `supports("pet")`):

- `host.pet.stage` → `{ width, height, floor }`: cỡ sân khấu tính bằng px (vùng làm việc của màn hình trên desktop, vùng dashboard khi `frameOnly`), `floor` là mép dưới.
- `host.pet.hit(rects)`: các vùng `[{ x, y, w, h }]` nhận chuột; ngoài các vùng đó, chuột xuyên qua. Vùng dời khỏi chỗ con trỏ đang đứng yên thì chuột xuyên qua ngay. `null`: chỗ nào có hình thì nhận (cần quyền `cursor`, host hỏi trang từng điểm). Phần tử phủ kín trang là sân khấu, không phải pet: ở đó chỉ pixel không trong suốt của canvas mới nhận chuột, còn canvas trang không đọc được thì không nhận. Hình vẽ lên canvas làm nó không đọc được, kể cả hình của chính package (origin của frame là opaque), nên pet vẽ hình lên một canvas phủ cả sân khấu phải tự khai vùng, như Beagle.
- `host.pet.onCursor(cb)`: vị trí con trỏ `{ x, y }` trên sân khấu. Chỉ có khi được quyền `cursor`, và chỉ lúc pet đang hiện. Hộp thoại cài ghi rõ quyền này.
- `host.pet.onEvent(cb)`: sự kiện chung `{ name, from }` do widget phát (`host.emit`, mục 5, `events`) hay host phát (`alert` khi một thẻ chuyển sang lỗi). Ví dụ `timer.done` thì Beagle sủa. Sự kiện không kèm dữ liệu, nên pet không biết nội dung widget.
- `host.pet.save(patch)`: lưu option của chính pet, như `config.patch` của widget.

Trang của assistant (`host.mode` `"assistant"`) thì có `host.assistant`: `host.assistant.shared()`, tóm tắt mà các widget người dùng đã cho phép chia sẻ (quyền `share`, mục 4.5), và `host.assistant.save(patch)`.

### 4.5 Assistant

Một loại riêng (§2), tả ở đây vì nó được làm cùng đợt với Pet (đã chốt 2026-11-10). Chỗ của nó, một ngăn cạnh pet: [assistant.md](assistant.md) (đã làm, 2026-12-03).

**Làm được gì**

- Nhắc việc theo giờ hay theo sự kiện ("nghỉ mắt sau 50 phút", "họp lúc 14:00"), không cần AI.
- Trả lời và trò chuyện bằng một mô hình AI, **chỉ khi người dùng đã nhập key của chính họ**.
- Tóm tắt những gì đang có trên dashboard ("hôm nay có gì đáng chú ý?") từ dữ liệu mà các widget *chủ động chia sẻ* (bên dưới), không đọc vào iframe của widget.

**Key và mạng**

- Key là một `secret` trong config của assistant, nằm ở Credential Manager (DESIGN §4.2, settings.md §6). Không bao giờ ghi vào `glyx.yml`, không đi theo template.
- Request đi thẳng từ máy người dùng tới nhà cung cấp, qua `host.fetch` với quyền `net` khai trong manifest (`api.anthropic.com`, `api.openai.com`…). Không có server của Glyx ở giữa (DESIGN §1), không telemetry.
- Không có key thì Assistant vẫn chạy, chỉ có phần nhắc việc. Settings › Assistant ghi rõ phần nào cần key.

**Nhà cung cấp** (đã chốt 2026-11-10: cả hai ngay từ đầu)

| | Anthropic | OpenAI |
|---|---|---|
| Host gọi | `api.anthropic.com` (Messages API) | `api.openai.com` (Responses API) |
| Key | API key của người dùng, mỗi nhà cung cấp một secret riêng | như bên trái |
| Mô hình | Chọn trong danh sách mô hình nhà cung cấp trả về (`GET /v1/models`); mặc định Claude Opus 5.5 (`claude-opus-5-5`, effort `medium`, `fallbacks: "default"` khi bị từ chối) | Chọn trong danh sách nhà cung cấp trả về; mặc định do người dùng chọn lần đầu |

- Người dùng chọn một nhà cung cấp đang dùng trong Settings › Assistant. Có key của cả hai thì đổi qua lại được, cuộc trò chuyện vẫn giữ.
- Hai nhà cung cấp đi qua một lớp chung trong code của Assistant (`chat(messages, { stream })`). Các phần khác, như nhắc việc, `share`, giới hạn request, không biết đang dùng nhà cung cấp nào.
- Danh sách mô hình đọc từ API, không viết cứng, nên mô hình mới hiện ra mà không cần cập nhật Glyx.
- Đăng nhập Claude Code mà Glyx dùng để đọc quota (DESIGN §11.3) **không** được dùng cho Assistant. Token đó chỉ dành để đọc quota; trò chuyện luôn dùng API key người dùng tự nhập.

**Dữ liệu Assistant thấy**

- Mặc định Assistant chỉ thấy những gì người dùng gõ cho nó, cộng với sự kiện chung (`events`, không kèm dữ liệu).
- Muốn tóm tắt dashboard thì phải có quyền mới `share` (đã chốt 2026-11-10: làm ngay đợt đầu). Quyền này đi kèm một hợp đồng phía widget:
  - Manifest của widget khai `"share": { "summary": { "en": "Overdue and due-today tasks", "vi": "Việc quá hạn và đến hạn hôm nay" } }`: nó chia sẻ *loại* thông tin gì, bằng chữ cho người đọc.
  - Lúc chạy, widget gọi `host.share([{ text: "3 việc quá hạn" }, ...])`. Tối đa 5 dòng, mỗi dòng 160 ký tự, chỉ chữ. Gọi lại thì thay toàn bộ. Widget không khai `share` thì lệnh gọi bị từ chối.
  - Host giữ bản mới nhất của mỗi widget trong bộ nhớ, không ghi đĩa. Assistant đọc bằng `host.assistant.shared()` → `[{ widget, name, page, lines, at }]`, chỉ của những widget người dùng cho phép.
  - Settings › Assistant › *What the assistant can see*: danh sách widget có khai `share`, mỗi cái một công tắc, mặc định **tắt**. Widget không khai thì không hiện ở đây, và Assistant không thấy gì của nó.
  - Secret, token, nội dung iframe không bao giờ đi qua `share`: chỉ có những dòng widget tự viết ra.
  - **Cả nội dung (`share.text`, 2026-11-11).** Một mini app có widget khai thêm `"text": { "en": …, "vi": … }` trong `share` (`plugins.rs` báo lỗi nếu gói không phải mini app có widget): ngoài các dòng, instance riêng `@app:<plugin>` của nó gửi được `host.share(lines, { texts: [{ title, text }] })`, cả nội dung những gì người dùng đánh dấu trong app. Shell giữ tối đa 10 văn bản, mỗi cái 8000 ký tự, tổng 24000, cắt theo thứ tự (`src/share.js`), chỉ trong bộ nhớ. Thẻ của gói như thế trên trang không chia sẻ gì (`layout_get` cho thẻ `share: false`, `bridge.rs` `card_shares`) và không hiện trong Settings; `layout.apps` cho instance riêng `share` và `shareText`. Frame ẩn gửi `share` được (`main.js` `headlessMessage` → `share.js` `fromFrame`), màn hình thì không. Instance riêng của app chỉ có `summary` (Lịch âm, không gọi `host.share`) chia sẻ glance của nó, vì nó không có thẻ để gửi glance; app có `share.text` thì không (glance của Notes nêu tên một ghi chú có thể chưa được đánh dấu). Frame ẩn của `@app:` đóng lại (tắt dòng trong Settings, hết chỗ, đổi phiên bản) thì shell bỏ những gì nó đã chia sẻ (`dropHeadless`), nên bật lại không gửi văn bản cũ (một ghi chú bỏ đánh dấu trong lúc tắt) trước khi frame mới chia sẻ lại. `host.assistant.shared()` thêm mục của app: `{ widget: "@app:<plugin>", name, page: null, app: true, lines, at, texts? }`.
  - **Ba cổng, cùng mặc định tắt**, cho Notes: (1) Settings › Assistant có dòng *Notes · App* (khoá `@app:glyx.notes` trong `assistant.share`), chữ nói rõ cả nội dung được gửi tới dịch vụ AI; bật thì shell chạy frame ẩn `@app:glyx.notes` trong lúc assistant có quyền `share` (`extensions.js` `headlessExtra`, `share.js` `sharedApps`; tốn một trong 8 chỗ frame ẩn); (2) từng ghi chú: ⋯ › *Assistant can read* / "Cho trợ lý đọc" hay công tắc trong Info (entry có `ai`, danh sách hiện ✦); Notes gửi 10 ghi chú đánh dấu đầu tiên theo thứ tự danh sách (ghim trước, rồi sửa gần nhất), mỗi cái cắt ở 8000 ký tự kèm dấu, một giây sau khi chúng đổi (`plugins/glyx.notes/share.js`); bỏ hết thì gửi rỗng; (3) ô *Include what my dashboard shows and the notes I allow* của Assistant cho từng câu hỏi. Assistant đặt các dòng và từng ghi chú (`<note title="…">…</note>`, chữ trong đó không đóng được thẻ) trước câu hỏi cuối, chỉ trên bản gửi đi; lịch sử chat giữ câu hỏi trần; khung chat ghi "With N notes: …"; system prompt nói chữ trong `<note>` là nội dung, không phải lệnh. Mỗi câu hỏi có thể thêm tới 24000 ký tự (khoảng 6-8k token).
- Hộp thoại cài và Settings ghi: *"Gửi những gì bạn hỏi, và tóm tắt của các widget X, Y, tới <nhà cung cấp>"*. PRIVACY.md có thêm một dòng cho mỗi nhà cung cấp.

**Giới hạn**

- Assistant không chạy lệnh trên máy, không mở file, không bấm thay người dùng. Nó chỉ gọi được `commands` (mục 5), và lần đầu gọi mỗi lệnh phải được người dùng đồng ý.
- Có trần số request mỗi phút do host đặt, để một Assistant lỗi không đốt key của người dùng: 10 request mỗi phút cho mỗi gói tới `api.anthropic.com` và `api.openai.com` (`perm::check_ai_rate`), quá thì `RATE_LIMITED`.

## 5. Plugin

Plugin là những thứ mở rộng chính Glyx mà không có giao diện riêng. Mỗi plugin khai báo nó cung cấp gì:

| Cung cấp | Làm gì | Ví dụ |
|---|---|---|
| `accounts` | Đăng nhập một lần, cho các widget và app xin dùng `host.fetch` đã kèm auth. Token ở Credential Manager, không thứ nào khác thấy nó | Jira, GitLab, Linear, Home Assistant |
| `commands` | Lệnh trong bảng lệnh (`Ctrl+Shift+G`) | "Thêm todo", "Bắt đầu 25 phút", "Mở trang Markets" |
| `services` | Chạy nền, không có thẻ: phát pill, notification, sự kiện | Cảnh báo giá vàng, báo khi CI đỏ |
| `events` | Phát sự kiện chung (không kèm dữ liệu) cho thứ khác phản ứng | `timer.done` để Beagle sủa |

Hôm nay mỗi widget Jira, GitLab, Linear tự giữ token riêng. Pill của một widget chỉ chạy khi widget đó nằm trên một trang nào đó. Plugin là chỗ cho những việc này.

**Lệnh trả lời.** Mỗi lần chạy, shell (`src/run-command.js`) gửi `{ event: "command", data: { id, text, seq } }` tới đúng một frame (thẻ, hay frame ẩn, kể cả `@app:`) và chờ một câu trả lời `{ type: "commandDone", seq, ok, say, open }` từ chính frame đó (`e.source` phải là frame đã nhận lệnh; frame khác trả lời thay bị bỏ qua). SDK trả lời thay handler: `host.commands.on(id, cb)`, `cb({ text })` (có thể async) trả `false` hay `{ ok: false, say }` là hỏng, ném lỗi là hỏng với lời của lỗi, `{ say }` nói đã làm gì, `{ open: true }` mở app của gói; trả `undefined` (handler cũ) là được; không có handler nào là hỏng. `say` tối đa 160 ký tự. Không trả lời trong 8 s thì kết quả là "did not answer in time; it may still have done it" (có thể đã làm, nên làm lại có thể thêm hai lần); frame không lên trong 10 s thì "did not start". Bảng lệnh giữ nguyên trong lúc chờ ("Sending to <gói>…"); hỏng thì ở lại với chữ đã gõ ("Not done: <say>", Enter chạy lại, Esc đóng); được thì đóng, mở app khi `open`, không thì báo `say` nếu có. Esc trong lúc chờ đóng bảng; hỏng muộn vẫn được báo.

**Ghi nhanh (`prefix`).** Một lệnh có `input` có thể khai `prefix`: 1-3 từ `^[a-z][a-z0-9]{1,11}$` (`plugins.rs` kiểm, chỉ khi có `input`). Gõ `note: gọi lại Nam` hay `note gọi lại Nam` trong bảng lệnh thì dòng đầu là lệnh đó với chữ sau từ đầu, Enter chạy luôn, không hỏi chữ (`src/commands.js` `prefixMatches`: từ đầu khớp đúng một prefix, không phân biệt hoa thường; chữ giữ dấu; thiếu chữ chỉ được khi `input.optional`; hai gói chung một prefix thì hai dòng, gói của Glyx trước rồi theo id, dòng nào cũng ghi tên gói; dòng prefix đứng đầu chỉ khi có dấu `:` sau từ đầu hay không dòng nào khác khớp, nên gõ "ghi chú hôm nay" vẫn ra *Ghi chú hôm nay* trước). Ô gõ gợi ý prefix đầu tiên có ("Type a command, or note: …"). To-do có `todo`, `viec` (vẫn cần thẻ To-do).

**Từ app khác, quay lại app đó.** Ctrl+Shift+G khi Glyx ẩn, thu nhỏ hay nằm sau app khác (`window.rs` `return_kind`): trước khi hiện cửa sổ, Rust nhớ cửa sổ đang có focus và Glyx đang thế nào, rồi gửi `glyx:palette` `{ quick: true }`. Bảng lệnh nhanh xong một lệnh của gói, hay Esc / bấm ra ngoài, thì gọi `window_action "palette-back"`: Glyx trở lại như cũ (ẩn, thu nhỏ, hay để yên phía sau) và cửa sổ trước đó nhận lại focus (`SetForegroundWindow`; Windows có thể từ chối, ví dụ app chạy quyền admin, khi đó focus về cửa sổ kế tiếp). Mở một mini app (dòng "Open …" hay lệnh trả `open`) thì mở trong cửa sổ riêng nếu app có, rồi `"palette-hide"` (chỉ trả Glyx về như cũ, focus ở cửa sổ app vừa mở). `openScreen` trả về nơi app đã mở: `"window"` chỉ sau khi `screen_window` trả lời (cửa sổ đã dựng), lúc đó mới `"palette-hide"`; `"page"` (hộp thoại giới hạn cửa sổ chọn "Open it in Glyx instead") thì Glyx ở lại; `null` (Cancel, cửa sổ không mở được) thì `"palette-back"`. Dòng của Glyx (trang, Settings…) ở lại trong Glyx. Bảng nhanh để đó khi người dùng sang app khác (cửa sổ chính mất focus, không đang chạy lệnh) thành bảng của Glyx: Esc hay bấm ra ngoài sau đó chỉ đóng bảng; Glyx được hiện bằng Ctrl+Alt+G hay khay thì Rust bỏ bản ghi quay lại (`toggle`). Esc khi lệnh đang chạy đóng bảng nhưng giữ việc quay lại tới khi có trả lời: xong thì `"palette-back"` (hay `"palette-hide"` nếu người dùng đã sang app khác); hỏng thì `"palette-stay"` (hiện Glyx, bỏ bản ghi) và báo kèm chữ đã gõ. Lệnh không trả lời kịp (`late`) thì dòng báo "No answer from <gói>: it may have done it" và Enter không gửi lại (sửa chữ rồi mới chạy lại), để không thêm hai lần. Ctrl+Shift+G lần nữa khi bảng đang mở thì vẫn một bảng, và bảng thành nhanh nếu lần này là từ app khác. Cả dashboard vẫn hiện thoáng qua; một cửa sổ riêng cho bảng lệnh là việc lớn hơn, chưa làm.

**Một gói chạy lệnh của gói khác (`host.commands.run`, 2026-11-11).** Đây là đường duy nhất từ widget này sang widget khác; không gói nào đọc dữ liệu của gói khác. Gói khai trong manifest những lệnh nó được chạy: `permissions.commands: ["glyx.todo/add", "glyx.calendar/add"]` (mỗi mục `<plugin-id>/<command-id>`, tối đa 16; `plugins.rs` báo mục sai dạng). Hộp thoại cài liệt kê chúng (`perm.rs`, "Run these commands of other packages…"), Settings › Plugins có nhóm *Commands of other packages* ("Can use: To-do › Add a task, Lịch âm › Add a date"). SDK: `host.commands.run(plugin, id, text)` → call `commands.run` `{ plugin, id, text, gesture }` (`gesture` như của `openUrl`), không giới hạn thời gian. Rust kiểm trước (`perm.rs` `check_command`): mục có trong `permissions.commands` của gói gọi (không thì `PERMISSION_DENIED`), gói đích đã cài (`NOT_INSTALLED`), gói đích khai lệnh đó với `input` (`BAD_ARGS`), chữ cắt khoảng trắng, xuống dòng thành dấu cách, bỏ ký tự điều khiển, 1-300 ký tự (`BAD_ARGS`), mỗi widget một lần mỗi 300 ms (`RATE_LIMITED`, khoá `cmd:<instance>` của `open_limiter`); trả `{ plugin, id, text, name, label }` (`name` là tên app, không thì tên gói) cho shell. Shell làm tiếp qua một móc sau `plugin_call` (`main.js` answer() → `extensions.js` `afterCall` → `run-command.js` `runFor`): không có gesture thì hỏi người dùng ("Run To-do › Add a task with "…"?", `CANCELLED` khi Cancel); tìm chỗ chạy như bảng lệnh (`apps.js` `commandTarget`: thẻ đầu tiên đang chạy, không thì `@app:`; không có thì `NO_CARD`, bị chặn thì `BLOCKED`); chạy bằng `runCommand` (chờ trả lời 15 s). Hỏng thì `FAILED` với `say` của gói đích (tối đa 200 ký tự), frame không lên thì `NOT_RUN`; được thì gói gọi chỉ nhận `{ name, title }` (tiêu đề widget đã chạy), hết giờ thì thêm `sent: true` (có thể đã làm). `say` và `open` của gói đích khi được không về gói gọi. Cửa sổ riêng của mini app không gọi `plugin_call` cho `commands.run` (`screen.rs` `shell_only`): không có gesture thì cửa sổ hỏi ngay ở đó (gọi lệnh bằng id, vì cửa sổ không biết tên gói), rồi gửi lên cửa sổ chính như đã đồng ý (`screen-calls.js` `dialog`). Cờ gesture do frame tự báo, nên chỉ là chặn nhẹ như của `openUrl`; cái chặn thật là `permissions.commands` (người dùng thấy khi cài), giới hạn tốc độ và việc lệnh đích tự kiểm chữ. Có lệnh nhận chữ: To-do *Add a task* (hỏng khi host không lưu được), Lịch âm *Add a date* (`2026-12-24 Noel`, `12-24 Noel` hằng năm, `L 01-15 Rằm`; ngày không có như 30/2 bị từ chối với lời theo ngôn ngữ; lưu bằng `config.patch` `$append` vào thẻ hay `apps.glyx.calendar`).

**Plugin không được** chạy code trong cửa sổ chính, thêm nút lên shell, hay đổi giao diện của thứ khác. Nó vẫn chạy trong iframe sandbox ẩn, như widget headless đang chạy cho pill.

## 6. Vai trò của Glyx

### 6.1 Hôm nay

*"A dashboard that lives on your desktop"* (README). Glyx **là** dashboard: một lưới thẻ, một file YAML, và plugin là cách có thêm thẻ.

### 6.2 Đề xuất

Với người dùng, Glyx vẫn là **một dashboard trên desktop** (mục 6.4). Bên trong, khi thiết kế, Glyx là **nơi chứa những ứng dụng nhỏ trên desktop**: nhẹ, an toàn, dùng được ngay. Dashboard là màn hình chính. Mini app, pet, assistant và plugin là những thứ mở ra từ nó.

| Glyx làm | Thứ người khác làm |
|---|---|
| **Runtime**: sandbox, quyền, storage, secret, mạng an toàn, SDK, ngân sách RAM và CPU | Widget, Mini App, Pet, Assistant, Plugin |
| **Shell**: dashboard, launcher, bảng lệnh, pill, tray, Settings | Template, Theme |
| **Phân phối**: gallery, catalog có ký, cài, cập nhật, gỡ | Catalog của riêng họ (`catalogs.md`) |

Cách nói ngắn: **widget để nhìn, mini app để dùng, pet để bầu bạn, assistant để hỏi, plugin để Glyx làm được thêm.**

### 6.3 Điều gì không đổi

Mục tiêu trong DESIGN.md §1 vẫn là ràng buộc cứng. Vai trò mới chỉ đúng khi không phá chúng:

- **G1, siêu nhẹ**: màn hình của mini app không chạy khi chưa mở. `window` chỉ thêm WebView trong lúc hiện. Mỗi lúc tối đa một pet và một assistant; frame của assistant chỉ nạp ở lần mở đầu. RAM khi rảnh (chỉ dashboard) giữ dưới 130 MB.
- **G4, an toàn mặc định**: một sandbox, một bộ quyền cho mọi loại. Không loại nào có quyền mà widget không có, trừ `cursor` cho pet.
- **G5, config bằng file**: `glyx.yml` có `apps:` (option của mini app mở khi không có thẻ, §3.6), `pet:` (§4.3), `assistant:` ([assistant.md](assistant.md)) và `services:` (plugin chạy nền: bật, config, §5). Template không mang các mục này (chỉ trang và giao diện, `import/mod.rs` `prepare_pages`); gói `.glyx.json` mang cả glyx.yml thì có.
- **Không server, không tài khoản.** Một tài khoản Jira trong `accounts` là tài khoản của dịch vụ đó, không phải tài khoản Glyx.

### 6.4 Rủi ro

- **Loãng định vị.** "Nơi chứa ứng dụng nhỏ" mơ hồ hơn "dashboard". **Đã chốt (2026-11-10): giữ dashboard.** Câu đầu của README và trang web vẫn là *"A dashboard that lives on your desktop"*. Mini app, pet và plugin chỉ xuất hiện từ câu thứ hai, như những thứ dashboard mở ra được. Ví dụ: *"Pin widgets to glance at, open mini apps when you need more, and add plugins that teach Glyx new tricks."* "Nơi chứa ứng dụng nhỏ" ở mục 6.2 là mô hình bên trong cho người viết code, không phải câu giới thiệu với người dùng.
- **Phình phạm vi.** Mini app và Assistant dễ thành "app gì cũng được". Ranh giới: không quyền file hệ thống, không chạy native, không server. Thứ cần nhiều hơn thì nên là app riêng.
- **Hai bản Minimal và Advanced.** Bản Minimal chỉ có thứ built-in. **Đã chốt (2026-11-10):** Minimal có widget, mini app, assistant và theme built-in, có sẵn launcher và bảng lệnh; cài từ ngoài vẫn chỉ ở Advanced. Thứ built-in phải nhẹ; Beagle không phải built-in (mục 7).

## 7. Xếp lại những gì đang có

| Hiện là widget | Đề xuất | Vì sao |
|---|---|---|
| `glyx.pet` (Beage) | **Pet**, tên **Beagle** | Không phải widget, không phải app: là nhân vật để chơi cùng. Không hiện ở Add widget, không nằm trong danh sách widget hay plugin của Gallery. Rời bản cài (7,8 MB trên tổng 9,8 MB của `plugins/`); tải ở Gallery › Pets, sprite tách thành pack |
| `cleon.vocab` | **Mini App** (widget + màn hình ôn tập) | Thẻ hiện từ của hôm nay; ôn tập cần màn hình riêng |
| `glyx.tv` | **Mini App** (widget + màn hình ở `window`) | Thẻ phát kênh; xem lớn cần cửa sổ đổi cỡ được |
| `glyx.notes` | **Mini App** (widget + màn hình soạn) | Thẻ hiện ghi chú; ghi chú dài không vừa một thẻ |
| `glyx.jira`, `glyx.gitlab`, `glyx.linear`, `glyx.github`, `glyx.home-assistant` | Widget + **Plugin** (`accounts`) | Một lần đăng nhập cho mọi widget cùng dịch vụ |
| `glyx.timer`, `glyx.todo`, `glyx.habits` | Widget + **Plugin** (`commands`, `events`) | Bắt đầu timer hay thêm todo mà không mở dashboard |
| Các widget còn lại | Widget | Như hôm nay |

Trong app:

- **Add widget** chỉ còn widget và setup. Widget của mini app vẫn thêm được ở đây, có nhãn "Mini App".
- **Launcher** (mới) cho mini app.
- **Settings › Pet** (mới) cho pet, **Settings › Assistant** cho assistant.
- **Settings › Plugins** (mới) cho plugin.
- **Gallery** có các tab Templates, Widgets, Mini Apps, Pets, Plugins, Themes (từ 2026-12-15 hiện là *Services & commands* và *Skins*, docs/settings.md §7.2). Tab "Widget sources" bị bỏ: người dùng không chọn gói, họ chọn thứ trong gói. Cài một thứ là cài cả gói của nó.

## 8. Thứ tự đề xuất

1. **Từ ngữ trước** (đã làm 2026-11-10): README, DESIGN.md §4 và UI thôi gọi gói là "plugin" hay "widget source" trước mặt người dùng; tab Gallery "Widget sources" thành "Widgets" (các tab loại khác thêm khi loại đó có). Chuỗi cho người viết gói (lỗi manifest, SDK, Widget lab) và tên trong code (`plugin`, `plugins/`, `sources`) giữ nguyên tới bước 2.
2. **`contributes` trong manifest** (đã làm 2026-11-10), đọc song song với manifest cũ (`plugins.rs`). Add widget lọc theo loại. Chi tiết đã làm:
   - `apiVersion` 3 là bản đầu có `contributes`. Gói khai `contributes` phải ghi `"apiVersion": 3` trở lên, để Glyx 1.0 từ chối nó ("needs plugin API 3") thay vì chạy pet như một widget.
   - Khoá lạ trong `contributes` làm hỏng manifest (`deny_unknown_fields`). `check_contributes` từ chối: id sai hay trùng; hơn một widget mỗi gói (widget là trang, cỡ và option ở gốc manifest, nằm trong `widgets` hoặc trong một app có `widget`); app thiếu `screen.entry` hay `surfaces` ngoài `page`, `window`; pet hay assistant thiếu `entry`, `preview` của pet không phải ảnh, pet đi cùng assistant, hay một trong hai đi cùng widget hoặc app; command thiếu `label`. Thiếu trang nào trong `entries()` thì cũng từ chối, lúc cài lẫn lúc nạp.
   - Manifest gửi cho shell có `kinds` (`widget`, `app`, `pet`, `assistant`, `plugin`, `theme`), tính từ `contributes`. Add widget và tab Widgets của Gallery chỉ hiện gói có `widget`; mục catalog không có `kinds` được coi là widget. Một widget trong `glyx.yml` trỏ tới gói không có widget thì bị chặn, với lời "has no widget to put on a page".
   - Chưa có: chạy màn hình của app, pet, plugin (bước 3 đến 5). Catalog của glyx.org cần `build.py` (repo website) ghi `kinds` cho từng gói khi có gói không phải widget.
3. **Mini App** (widget + màn hình ở `page` và `window`), kèm launcher. Chuyển Vocab làm ví dụ đầu. Đã làm 2026-11-10:
   - Màn hình chạy **như panel của widget** (`src/screen.js`): cùng `host.mode` "panel", có route (`screen.route`, mặc định `all`), mọi lời gọi được trả lời như của widget đó, nên dùng chung option, storage, cache và không có quyền nào widget không có. Thêm `host.surface` (`page` | `window`). Trang nào đã vẽ panel thì vẽ được màn hình.
   - `page`: phủ cả cửa sổ dưới thanh tiêu đề, không có header riêng: tab của nó trên thanh tiêu đề do host vẽ (chấm trạng thái, tên app, tên gói khi rê chuột, *Open in a window*, ✕, cùng các mục đó trong menu chuột phải), Esc đóng.
   - `window`: cửa sổ Tauri riêng (`screen.rs`, nhãn `screen-<plugin>`, capability `screen`: event và `plugin_call`, không lệnh nào khác). Cửa sổ tải `src/screen.html` + `screen-window.js`: giữ frame sandbox của app. Lời gọi không cần UI của shell thì cửa sổ tự gọi `plugin_call` (`src/screen-calls.js`), như widget của nó và với frame id cửa sổ chính gửi kèm `load`; `screen_window` gắn cửa sổ với widget đó, và `bridge.rs` từ chối mọi lời gọi từ cửa sổ này như widget khác, plugin khác hay frame không phải `panel:` (`screen::may_call`). `toast`, `confirm`, `openUrl`, `video.*`, `config.patch` và storage của plugin (không phải `scope: "widget"`) vẫn qua event `glyx:screen` / `glyx:screen-host` để cửa sổ chính trả lời; state, source, theme, context vẫn từ cửa sổ chính tới. Đóng cửa sổ thì cửa sổ chính thả frame. Lệnh của app có quyền ACL (`src-tauri/build.rs`), cửa sổ chính được cấp hết (`capabilities/main.json`).
   - Mở từ: nút ↗ trên header thẻ (`cfg.app`, từ `plugins.rs` `app_card`), `host.openApp(surface?)` (`supports("app")`), và **launcher** (nút lưới trên thanh tiêu đề, `src/launcher.js`). Widget ở trang khác vẫn mở được (theo id). App chưa có widget trên trang nào thì launcher đưa *Add its widget…* (Add widget mở sẵn tìm kiếm). App chỉ có màn hình được liệt kê nhưng chưa chạy được: màn hình luôn cần một widget để trả lời thay.
   - Vocab: `apiVersion` 3, `contributes.apps` với `screen.entry` là chính `index.html`, mở ở route `study` (phiên học thẻ từ ôn cách quãng, gõ lại từ khi đã nhớ, tiến độ ngày và chuỗi ngày, trang tổng quan với mục tiêu ngày, nhiệm vụ, XP tuần và huy hiệu; trạng thái `srs`, `days`, `studyPrefs`, `trophies`, `misses`, `best` chỉ màn hình mở, bằng `host.state`); tab Chơi ở route `play` (Tốc độ 60 giây, Ghép cặp, luyện từ hay sai, ôn từ đã thuộc; trò chơi không đổi lịch ôn, từ trả lời sai gom vào `misses` và chỉ vào lịch ôn qua phiên Luyện bình thường; kỷ lục trong `best`); danh sách từ (lọc, tìm, chi tiết, lọc Từ hay sai) ở route `all`, cách một tab; trang Tiến độ (lịch học 12 tuần, huy hiệu, thành tích) ở route `progress`; trang của một từ (`detail`) có thang độ nhớ 7 hộp, Luyện từ này, từ có chung chữ (Trung, Nhật) và ← → theo danh sách đã mở nó. Thẻ có thêm kiểu `quiz` (Đố nhanh: một từ, ba nghĩa, chuỗi câu đúng và kỷ lục; câu đố lưu trong state `quiz` của thẻ, không mở `srs`, `days` hay `studyPrefs`) (0.10.0).
   - Chưa kiểm trong app thật: cửa sổ `window` (cần chạy Tauri). Đã kiểm khung `page` và launcher trong trang thử.
4. **Pet**, trong dashboard. Beagle rời bản cài, lên Gallery › Pets. Cùng đợt có một **Assistant** built-in nhẹ: nhắc việc không cần key, trò chuyện khi có key (Anthropic và OpenAI), và quyền `share` để tóm tắt dashboard. Hợp đồng `share` phía widget (`host.share`) làm trong cùng đợt, áp trước cho các widget built-in có dữ liệu đáng tóm tắt: todo, habits, calendar, agenda, markets, gold, weather, status, CI (github, gitlab), jira, linear. Đã làm 2026-11-10:
   - `glyx.yml` có `pet: { plugin, config?, share?, hidden?, frameOnly? }` (`config.rs` `SlotCfg`). Pet chạy như một instance riêng, id `@pet` (`state.rs` `build_pet`): option được kiểm như của widget, secret lưu dưới id đó. `layout_get` trả `pet` (trang, quyền, `shareWith`); assistant là `assistant:`, `@assistant`, `build_assistant`, cùng cách.
   - Trong dashboard (`src/pet.js`): một frame phủ dashboard, trên các thẻ. Chuột xuyên qua mọi chỗ trừ chỗ có hình. Pet có quyền `cursor` thì host hỏi trang từng điểm (`probe`; SDK tự kiểm: phần tử dưới con trỏ, pixel không trong suốt trên canvas) và trang nghe được con trỏ. Pet không có quyền đó phải khai vùng nhận chuột (`host.pet.hit`), host tự kiểm, nên trang không biết con trỏ ở đâu tới khi nó nằm trên pet. Chuột phải (trang không tự xử lý) mở menu của host: `actions`, *Hide the pet*, *Pet settings…*.
   - SDK: `host.pet` (`stage`, `hit`, `onCursor`, `onEvent`, `save`), `host.assistant` (`shared`, `save`); widget có `host.emit` (`timer.done`, `todo.done`, `habit.done`, `celebrate`; host tự phát `alert` khi một thẻ chuyển sang lỗi) và `host.share`. Timer, To-do, Habits đã phát sự kiện.
   - `share`: widget khai `manifest.share.summary`; dòng chia sẻ là `host.share(...)`, không gọi thì là dòng glance của nó. Shell giữ trong bộ nhớ. Đã khai cho todo, habits, calendar, agenda, markets, gold, weather, status, github, gitlab, jira, linear.
   - **Settings › Pet** và **Settings › Assistant** (`src/pet-settings.js`): chọn pet trong album, assistant bằng công tắc (*None* hay tắt thì ẩn cái đang có và giữ option của nó, `hidden`), option và key, danh sách *What the assistant can see* của assistant (mặc định tắt); lưu bằng nút Save của Settings.
   - **Beagle**: `packages/cleon.beagle` (ngoài `plugins/`, không vào bản cài), `contributes.pets` có `preview`, quyền `cursor`. Gói tối đa nâng lên 12 MB tải, 16 MB giải nén (Beagle nén 7,0 MB).
   - **Assistant** (`plugins/glyx.assistant`): phản ứng với sự kiện (`timer.done`…); chat qua `host.fetch` (raw HTTP, vì trang sandbox không có mạng riêng nên SDK của nhà cung cấp không dùng được). Anthropic: `POST /v1/messages`, `anthropic-version: 2026-10-21`, `claude-opus-5-5` mặc định, `fallbacks: "default"` (`server-side-fallback-2026-07-01`), xử lý `stop_reason: "refusal"`. OpenAI: `POST /v1/responses`. `host.fetch` có thêm `timeout` (tối đa 110 s). Lịch sử chat chỉ trong bộ nhớ.
   - Tab Gallery › Pets: đã làm 2026-11-12, xem dưới.
5. **Plugin**: `commands` và bảng lệnh trước, rồi `services`, `events`, `accounts`. Đã làm 2026-11-10 (trừ `accounts`):
   - **Bảng lệnh** (`src/palette.js`): Ctrl+K trong Glyx, Ctrl+Shift+G từ mọi app (`window.rs`, hiện cửa sổ rồi mở bảng). Lệnh của Glyx: tới trang, Add widget, Settings, Gallery, Mini apps, mở màn hình của từng mini app, sáng/tối, refresh. Lệnh của gói: `contributes.commands` `{ id, label, input?: { placeholder, optional } }`; lệnh có `input` hỏi chữ trước, lệnh có `prefix` chạy từ một dòng (`note: …`, mục 5, *Ghi nhanh*); từ app khác, xong thì quay lại app đó.
   - Lệnh của gói chạy trong một widget của gói (`src/run-command.js` `runCommand`): thẻ của nó nếu đang hiện và sẵn sàng, không thì một frame ẩn mở cho lệnh đó (giữ một phút), với mini app không thẻ là instance riêng `@app:` (mục 3.6). Gói không có widget nào để chạy: lệnh hiện mờ, "add its widget first". Mỗi lần chạy có một câu trả lời (mục 5, *Lệnh trả lời*). SDK: `host.commands.on(id, ({ text }) => ...)`.
   - Đã có: To-do *Add a task*, Timer *Start the timer* (số phút, để trống thì theo cài đặt), Lịch âm *Add a date* (0.4.1). To-do và Timer lên `apiVersion` 3 với `contributes.widgets` + `commands`. Một gói chạy được lệnh có `input` của gói khác bằng `host.commands.run` khi khai `permissions.commands` (mục 5).
   - Notes (0.4, `plugins/glyx.notes/quick.js`): *Add to Notes inbox* / *Thêm vào Ghi nhanh* (`note:`, `ghi:`) thêm một dòng vào ghi chú `inbox` ("Inbox" / "Ghi nhanh", tạo ở lần đầu; đổi tên, ghim vẫn giữ id), *Today's note* (`today:`, `homnay:`; chữ tuỳ chọn) mở ghi chú của ngày `day-YYYY-MM-DD` theo `host.timeZone` (tiêu đề là ngày dài theo `host.locale`, entry có `day`) bằng `{ open: true }` sau khi ghi `prefs.last`, hay thêm dòng vào nó. Dòng thêm: `[ ] x` thành `- [ ] x`, dòng đã có dấu danh sách giữ nguyên, còn lại `- x`, tối đa 1000 ký tự; ghi vào cuối bằng compare-and-set (`state.cas`), writer của ghi chú đó trên cùng trang lưu trước rồi nhận chữ mới như từ trang khác; quá 20000 ký tự hay bộ nhớ đầy thì `{ ok: false, say }`. Chạy được trong frame ẩn `@app:glyx.notes` (không vẽ lần nào: index lấy từ `w.state`). Ghi chú ngày cũ chưa viết gì (không ghim) bị bỏ khi chạy *Today's note*. Màn hình có nút *Today* (Alt+T).
   - Notes (0.5, `plugins/glyx.notes/send.js`) gửi một dòng sang gói khác bằng `host.commands.run`, khai `permissions.commands: ["glyx.todo/add", "glyx.calendar/add"]`: *Add to To-do* (Ctrl+Shift+T) gửi chữ của việc chưa xong (`- [ ] …`, bỏ dấu Markdown, tối đa 300 ký tự), *Add date to Lịch âm* (Ctrl+Shift+L) gửi `"<ngày> <tên>"` của dòng có ngày (`2026-12-24`; `24/12/2026` và `24/12` theo thứ tự ngày/tháng của `host.locale`, không năm là lần tới, một lần; `L 01-15` âm lịch; ngày không có thì thôi; tên là dòng bỏ ngày và dấu, tối đa 60 ký tự, không còn gì thì lấy tên ghi chú). Có trong ⋯ và phím, và trên thanh trạng thái khi con trỏ ở dòng đó ("→ To-do", "→ Lịch âm"). Chọn nhiều dòng thì gửi từng dòng, tối đa 20, cách nhau 320 ms (host nhận một lần mỗi 300 ms); quá lâu sau phím hay cú bấm thì dừng, hỏi *Send the rest* thay vì để host hỏi từng dòng. Ghi chú không đổi. Lỗi nói bằng lời của người dùng (chưa có thẻ To-do, chưa cài, cần thiết lập); `NOT_RUN` và `FAILED` có *Retry*, gửi tiếp phần chưa gửi.
   - **Service**: `contributes.services` `{ id, entry, name? }` (một mỗi gói, `entry` bắt buộc). `glyx.yml` có `services: [{ plugin, config?, hidden? }]`; mỗi service là instance `@svc:<plugin>` (`state.rs` `build_service`, chung `package_instance` với pet), option và secret như widget. Shell chạy nó trong frame ẩn (`mode: "headless"`), không tính vào trần 8 widget headless. Tray hay pill gọi nó bằng plugin id hoặc `@svc:<plugin>` (`find_widget`); Tray & pills liệt kê nó.
   - **Settings › Services & commands** (`src/plugins-settings.js`, trước 2026-12-15 là Settings › Plugins): bật/tắt từng service, option và key, *Apply*; danh sách lệnh của các gói.
   - Gói mẫu `packages/cleon.uptime`: kiểm một địa chỉ mỗi vài phút, Up/Down lên pill, thông báo khi đổi.
   - `events` đã có từ bước 4 (`host.emit`).
   - **`accounts` để sau**: hiện mỗi dịch vụ (Jira, GitLab, Linear, GitHub, Home Assistant) chỉ có một widget dùng, nên đăng nhập chung chưa tiết kiệm được gì. Làm khi một dịch vụ có từ hai widget trở lên.
   - Chưa kiểm trong app thật: phím tắt toàn cục, lệnh chạy trong frame ẩn, service. Đã kiểm bảng lệnh trong trang thử.
6. Theme của người dùng (`themes.md` §5) làm sau cùng, vì CSS lạ trong cửa sổ chính cần soát kỹ. Đã làm 2026-11-10: `contributes.themes`, kind `theme`, CSS kiểm ở `skin_css.rs` (chi tiết ở themes.md §5), skin hiện trong Settings › Appearance và menu skin của trang như skin built-in, gói mẫu `packages/cleon.dusk`. Chưa có: font trong gói, lớp deco bằng code cho skin của gói.

7. **Gallery theo loại** (đã làm 2026-11-12): tab Templates, Widgets, Mini apps, Pets, Plugins, Themes (`src/gallery.js` `TABS`, `tabItems`). Không thêm danh sách nào vào catalog: mọi tab trừ Templates lấy từ `sources`, lọc theo `kinds` của từng mục (catalog.rs đã giữ `kinds`; mục không có `kinds` là widget). Một gói vừa widget vừa app nằm ở cả hai tab; cài ở tab nào cũng là cài cả gói. Tab trống nói rõ là catalog chưa có gì loại đó. Settings › Gallery có nút Browse cho từng tab; Settings › Plugins có "Find more plugins" mở tab Plugins. Website (`glyx-website/tools/build.py`) ghi `kinds` cho mỗi gói, tính như `compute_kinds`, và kiểm trang của app, pet, assistant, service thay vì chỉ `entry`.

## 9. Câu hỏi để chốt

1. ~~Tên các loại~~: đã chốt **Widget, Mini App, Pet, Assistant, Plugin, Template, Theme**.
2. ~~Định vị~~: đã chốt, giữ "dashboard" làm câu đầu (mục 6.4).
3. ~~Mini app trong bản Minimal~~: đã chốt, có (mục 6.4).
4. ~~Beage~~: đã chốt, là một **Pet**, tên **Beagle**, rời bản cài (mục 7).
5. ~~Mini App~~: đã chốt, là widget + màn hình riêng; widget được ưu tiên, chỉ có màn hình thì vẫn được phép (mục 3.1).
6. ~~Pet kèm widget~~: đã chốt, **không**. Một gói pet hay assistant không có `widgets` hay `apps`; `plugins.rs` từ chối gói khai báo cả hai (mục 4.1).
7. ~~Nhánh Assistant~~: đã chốt, **làm cả Assistant** cùng đợt với Pet (mục 4.5, 8).
8. ~~Nhà cung cấp AI~~: đã chốt, **Anthropic và OpenAI ngay từ đầu** (mục 4.5, *Nhà cung cấp*).
9. ~~Quyền `share`~~: đã chốt, **làm ngay đợt đầu**, cùng Assistant (mục 4.5, 8).
