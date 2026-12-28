# Hộp thông báo (notification inbox)

Bản phác, chưa làm. Sau 1.0.

## 1. Vấn đề

- `host.notify` hiện chỉ bắn một toast Windows (`bridge.rs`, `fn notify`). Toast tắt rồi là mất, Glyx không giữ lại gì; muốn xem lại phải mở Action Center, lẫn với thông báo của mọi app khác.
- Bấm vào toast không dẫn về đâu (widget-architecture 13.2f, ghi "chưa làm" ở 13.16): plugin notification của Tauri trên Windows không báo lại cú bấm. Monitor báo sập mà bấm vào không thấy được lịch sử dịch vụ đó.
- Không có cách giảm ồn: một widget hay báo thì chỉ có tắt hẳn quyền `notify`.

## 2. Ý tưởng

Mọi lời gọi `notify` (và alarm có tiêu đề, `fire_alarms`) đã qua được bộ giới hạn thì được ghi thêm vào một **hộp thông báo của Glyx**. Hộp này do host giữ và shell vẽ (nút chuông trên thanh tiêu đề). Toast Windows vẫn bắn như cũ, trừ khi người dùng tắt cho widget đó.

Không phải một plugin: hộp chứa thông báo của *mọi* widget, nên để plugin đọc được là phá sandbox. Không widget nào đọc được hộp, kể cả built-in.

Chỉ chứa thông báo Glyx tự phát. Không đọc thông báo của app khác (xem mục 8).

## 3. Mô hình dữ liệu

```rust
struct InboxEntry {
    id: u64,              // tăng dần
    at: u64,              // ms
    instance: String,     // widget id trong glyx.yml
    plugin: String,
    widget: String,       // tiêu đề widget lúc phát, để vẫn đọc được khi widget đã bị xoá
    title: String,        // đã cắt 80 ký tự, đã thêm tiền tố tên widget như toast
    body: String,         // đã cắt 240 ký tự
    panel: Option<(String, Value)>, // route + params, mục 4
    tag: Option<String>,  // mục 4
    count: u32,           // số lần gộp
    read: bool,
}
```

- Lưu ở `inbox.json` trong thư mục dữ liệu (cạnh storage), ghi gộp tối đa mỗi giây một lần.
- Giữ tối đa 200 mục và 7 ngày; mục cũ hơn bị bỏ khi ghi. `params` của panel tối đa 2 KB, quá thì bỏ `panel`.
- Gộp: mục mới cùng `instance` và cùng `title` trong 10 phút với mục chưa đọc gần nhất thì tăng `count`, cập nhật `at` và `body`, không tạo dòng mới.
- Xoá widget khỏi `glyx.yml` không xoá mục của nó (vẫn đọc được, chỉ không mở panel được nữa). Gỡ plugin thì xoá mục của plugin đó.
- Mục của Widget lab (id có `~`) không vào hộp.

## 4. SDK

```ts
notify(title: string, body?: string, opts?: {
  /** Bấm vào mục trong hộp (và toast, nếu làm được, mục 7) mở panel của widget ở route này. */
  panel?: string;
  params?: unknown;
  /** Mục cùng tag của widget này được thay chỗ (không gộp theo title): "down:https://…" rồi "up:https://…". */
  tag?: string;
}): Promise<void>;
```

- `host.supports("notify.panel")` cho biết host có hộp. Host cũ bỏ qua tham số thứ ba, nên plugin không cần rẽ nhánh.
- `alarm.set(name, at, { title, body, panel, params })`: cùng tuỳ chọn.
- Quyền không đổi: vẫn chỉ `notify`. Giới hạn 5 cái/phút/widget giữ nguyên và áp dụng trước khi ghi hộp.

Plugin nên dùng ngay:

| Plugin | `panel` | `tag` |
|---|---|---|
| `glyx.monitor` | `"detail"`, `{ url }` | `state:<url>`, để "up" thay "down" |
| `glyx.claude-usage`, `glyx.chatgpt-usage` | `"detail"` | `quota:<cửa sổ>` |
| `glyx.timer` | – | `timer` |
| `glyx.system` (cảnh báo CPU) | – | `cpu` |

## 5. Host (Rust)

- Module mới `svc::inbox`: `push`, `list`, `mark_read(ids | all)`, `remove(id)`, `clear()`, giữ `Mutex<Vec<InboxEntry>>` trong `AppState`.
- `bridge::notify` nhận thêm `panel`, `params`, `tag`, gọi `inbox.push` sau bộ giới hạn, rồi mới quyết định có bắn toast không (mục 6).
- Phát `glyx:inbox` tới cửa sổ `main` với `{ unread, entry }` mỗi khi có mục mới hoặc đổi trạng thái đọc.
- Lệnh Tauri cho shell (chỉ window `main`, như các lệnh khác): `inbox_list`, `inbox_mark_read`, `inbox_remove`, `inbox_clear`.

## 6. Cấu hình `glyx.yml`

```yaml
notifications:
  toast: true          # tắt: chỉ ghi vào hộp, không bắn toast Windows nào
  quietWhenBusy: true  # app full-screen, game, trình chiếu: chỉ ghi vào hộp
widgets:
  - id: glyx.monitor
    notify: inbox      # toast (mặc định) | inbox | off
```

- `quietWhenBusy` dùng lại phép kiểm `SHQueryUserNotificationState` của `hideFullscreen` (`overlay/mod.rs`: `QUNS_BUSY`, `QUNS_RUNNING_D3D_FULL_SCREEN`, `QUNS_PRESENTATION_MODE`).
- `notify: off` thì `host.notify` vẫn resolve (plugin không phải xử lý lỗi), nhưng không ghi gì. Khác với bỏ quyền `notify` (khi đó lời gọi bị `PERMISSION_DENIED`).
- Settings: mục *Notifications* có hai công tắc chung; menu của từng widget (`item-menu.js`) có *Notifications: Toast / Inbox only / Off*. Cả hai ghi bằng `config.patch` như các thiết lập khác.

## 7. Shell (UI)

- **Nút chuông** trên `.titlebar`, cạnh nút ghim. Có mục chưa đọc thì hiện số (tối đa "9+"). Không có mục nào thì nút mờ, không ẩn (để chỗ các nút khác không nhảy).
- **Popover** (`src/inbox.js`, `inbox.css`), rộng ~340 px, cao tối đa 60% cửa sổ:
  - Nhóm theo *Hôm nay / Hôm qua / Cũ hơn*. Mỗi dòng: icon plugin, tên widget, tiêu đề, một dòng body, giờ tương đối, `×N` nếu gộp.
  - Chưa đọc: chữ đậm và nền nhạt như `.as-link` (không dùng thanh màu bên trái).
  - Bấm dòng: có `panel` thì `openPanel(widget, route, params)` (`panel.js`); không có thì cuộn tới thẻ widget và nháy viền một lần. Widget không còn trên dashboard thì dòng không bấm được, ghi "Widget removed".
  - Mở popover là đánh dấu đã đọc những dòng đang thấy. Nút *Clear all*; `×` từng dòng khi hover; phím `Esc` đóng, mũi tên chọn dòng, `Enter` mở.
  - Trống: "Nothing yet. Widgets that notify you (Monitor, usage, Timer) show up here."
- **Chế độ `tray`**: menu tray có *Notifications (3)* mở dashboard với popover đang mở. Tooltip icon tray thêm "· 3 unread" khi có.
- **Phím tắt** `Ctrl+Alt+N` (toàn cục, đổi được): mở dashboard ở popover. Có thể bỏ nếu trùng phím của app phổ biến.

## 8. Bảo mật và riêng tư

- Nội dung chỉ nằm trong `inbox.json` trên máy; không gửi đi đâu. Backup (`backup.rs`) không cần chứa nó.
- Plugin không đọc được hộp, không biết thông báo của widget khác. Không thêm quyền mới.
- Tiêu đề vẫn mang tên widget như toast, nên trong hộp một plugin cũng không giả làm widget khác.
- Không đọc thông báo của app Windows khác: đây là lựa chọn về riêng tư, không phải giới hạn kỹ thuật. Bản trước của tài liệu này nói `UserNotificationListener` cần package identity; thử ngày 2026-12-28 từ một process không đóng gói, `GetAccessStatus()` trả về `Allowed`, và chỉ sự kiện báo thay đổi mới cần app có đóng gói (chưa thử đọc danh sách thông báo). Thông báo của app khác chứa tin nhắn, mã đăng nhập và tên người của những app không hề chọn Glyx. Nếu sau này xem lại thì cũng chỉ là tính năng của host, có công tắc riêng và mặc định tắt, không phải quyền cho plugin.
- PRIVACY.md thêm một dòng: Glyx giữ 7 ngày thông báo do chính widget của nó phát, trên máy.

## 9. Câu hỏi mở

1. **Bấm toast.** Có thể bỏ tauri-plugin-notification, tự dựng toast qua WinRT với `launch="glyx://inbox?id=…"` (giao thức `glyx` đã đăng ký, `deep-link`) để bấm toast mở đúng mục không? Cần AUMID của app NSIS (shortcut Start Menu có `System.AppUserModel.ID`) và thử Windows 10 lẫn 11. Không được thì bấm toast chỉ mở Glyx, người dùng đi tiếp từ chuông.
2. **Trạng thái Focus của Windows.** Muốn hiện "Focus on" trong popover, nhưng không có API công khai đọc Focus/Do not disturb (`SHQueryUserNotificationState` không báo nó). Bỏ, trừ khi tìm được cách có tài liệu.
3. Có cần một widget hiện vài thông báo gần nhất ngay trên dashboard không? Nếu có thì làm như nguồn host (`source.host`) mà host chỉ đẩy mục của *chính widget đó*, không phải cả hộp.

## 10. Thứ tự làm

1. `svc::inbox` + ghi từ `notify` và `fire_alarms`, kèm test Rust: gộp, `tag` thay chỗ, cắt 200 mục / 7 ngày, bỏ qua mục của lab, gỡ plugin xoá mục.
2. Chuông + popover + bấm mở panel. SDK `notify(…, opts)`, `supports("notify.panel")`, cập nhật `glyx-sdk.d.ts`.
3. `notifications.toast`, `quietWhenBusy`, `notify:` theo widget; Settings và menu widget.
4. Monitor, usage, Timer, System dùng `panel` / `tag`.
5. Mục tray, phím tắt. Thử câu hỏi mở 1.
6. DESIGN.md (mục 4.3, 4.4, 5), widget-architecture 13.2f, PRIVACY.md, CHANGELOG.
