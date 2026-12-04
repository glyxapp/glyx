# Linux và macOS

Ghi chú để làm sau (2026-11-03). Chưa build thử trên Linux/macOS; dưới đây là kết quả đọc mã nguồn. Đánh dấu `[x]` khi xong, ghi commit bên cạnh.

## Hiện trạng

Tauri 2 và mọi plugin đang dùng (tray, autostart, global-shortcut, updater, deep-link, notification, dialog, opener, single-instance) đều chạy trên cả ba hệ. Code riêng Windows (crate `windows`, `webview2-com`) nằm sau `#[cfg(windows)]` và đều có nhánh `#[cfg(not(windows))]`, nên `cargo build` về lý thuyết qua được. URL plugin đã tách theo webview (`bridge.rs` `layout_get` và `lab_open`: `plugin://localhost` ngoài Windows). Đường dẫn home đã có dự phòng `USERPROFILE` → `HOME`.

Chạy được nhưng thiếu tính năng: các nhánh `not(windows)` hiện chỉ là stub.

## A. Để build và phát hành được

- [ ] **A1. Bundle targets.** `tauri.conf.json` chỉ có `nsis`. Thêm `deb`, `appimage` (có thể `rpm`) cho Linux; `app`, `dmg` cho macOS.
- [ ] **A2. CI.** `ci.yml` và `release.yml` chỉ chạy `windows-latest`. Thêm ma trận `ubuntu-22.04` (cài `libwebkit2gtk-4.1-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`) và `macos-latest` (universal: `aarch64` + `x86_64`).
- [ ] **A3. Updater.** `latest.json` phải có thêm `linux-x86_64`, `darwin-aarch64`, `darwin-x86_64`.
- [ ] **A4. Ký macOS.** Cần Apple Developer ID, ký và notarize; không có thì Gatekeeper chặn.
- [ ] **A5. Nơi lưu dữ liệu.** `locations.rs` `default_dir` lấy `%APPDATA%`; kiểm tra nhánh dự phòng ra đúng `~/.config/Glyx` (Linux) và `~/Library/Application Support/Glyx` (macOS). Đường dẫn statusline của Claude Code cũng dựa vào đây.
- [ ] **A6. Clippy/test trên cả ba hệ**: import và biến không dùng trong nhánh `not(windows)` dễ làm `-D warnings` hỏng.

## B. Tính năng đang là stub

| | Tính năng | Windows dùng | Linux / macOS nên dùng | Công sức |
|---|---|---|---|---|
| - [ ] B1 | Lưu secret (`svc/secret.rs`, `mod store` nhánh `not(windows)`) | Credential Manager | crate `keyring` (Secret Service / Keychain) | nhỏ |
| - [ ] B2 | Clipboard (`svc/clipboard.rs` `write_text`) | Win32 clipboard | `tauri-plugin-clipboard-manager` hoặc `arboard` | nhỏ |
| - [ ] B3 | Theme sáng/tối (`label.rs` `uses_light_theme`) | registry | `Window::theme()` của Tauri; Linux theo portal `org.freedesktop.appearance` | nhỏ |
| - [ ] B4 | **Claude usage trên macOS** | `~/.claude/.credentials.json` | Claude Code trên Mac lưu token trong Keychain (mục `Claude Code-credentials`); đọc bằng `security find-generic-password` hoặc `keyring`. Gần như chắc chắn đang hỏng | nhỏ |
| - [ ] B5 | Chữ trong icon tray (`label.rs` `draw_icon`) | GDI vẽ icon | Vẽ RGBA bằng Rust thuần (vd. `tiny-skia` + font nhúng) rồi `set_icon`, dùng chung được cả ba hệ. macOS còn có `set_title` (chữ cạnh icon trên menu bar) | vừa |
| - [ ] B6 | Thanh tiến độ trên taskbar | `ProgressBarState` | Tauri có cho macOS (Dock) và Linux (Unity launcher, chỉ vài DE) | nhỏ |
| - [ ] B7 | Đếm phím (`svc/keys.rs`) | Raw Input | macOS: `CGEventTap`, cần quyền Input Monitoring. X11: XInput2/XRecord. Wayland: không có cách hợp lệ (trừ đọc `/dev/input`, cần nhóm `input`); để tắt | vừa–lớn |
| - [ ] B8 | Giảm bộ nhớ khi ẩn (`window.rs` `tune_webview`) | WebView2 MemoryUsageTargetLevel | Không có tương đương; bỏ qua | – |
| - [ ] B9 | Overlay pills (`overlay/mod.rs`) | GDI + layered window | Xem mục C | lớn |

## C. Overlay pills ngoài Windows

Làm được, trừ GNOME trên Wayland.

Một pill cần bốn thứ: cửa sổ không viền, trong suốt; luôn nằm trên app khác; tự đặt vị trí (kéo, bám cạnh màn hình, nhớ chỗ); bật/tắt click-through.

| Hệ | Được không | Cách làm |
|---|---|---|
| **macOS** | Được, đầy đủ | `NSPanel` không viền, `level = .floating` (hoặc `.statusBar`), `collectionBehavior = canJoinAllSpaces \| fullScreenAuxiliary` để hiện trên mọi Space và cạnh app toàn màn hình, `ignoresMouseEvents` cho click-through, vẽ bằng Core Graphics / `CATextLayer`. Dùng crate `objc2-app-kit`. |
| **Linux X11** | Được, đầy đủ | Cửa sổ ARGB (visual 32-bit), `_NET_WM_WINDOW_TYPE_DOCK` hoặc `_NET_WM_STATE_ABOVE` + `SKIP_TASKBAR`, tự đặt toạ độ, click-through bằng XShape input region rỗng. Dùng `x11rb`, vẽ bằng `tiny-skia`. |
| **Wayland, KDE / Sway / Hyprland / niri…** | Được | App Wayland thường không được tự đặt vị trí hay giữ trên cùng. Phải dùng giao thức `wlr-layer-shell` (layer `overlay`, neo vào cạnh + margin); click-through bằng input region rỗng. Kéo thả phải tự tính lại margin. Crate `smithay-client-toolkit`. |
| **Wayland, GNOME** | Không | Mutter không hỗ trợ layer-shell, cũng không cho app tự đặt vị trí hay always-on-top. Chỉ còn cách viết GNOME Shell extension riêng, hoặc chạy app dưới XWayland (`GDK_BACKEND=x11`) để dùng nhánh X11: được nhưng có thể lệch khi màn hình có scale. |

Hướng làm:
- Tách phần vẽ pill (chữ, màu theo `Level`, nháy) khỏi GDI sang `tiny-skia`, tạo một bitmap RGBA dùng chung cho mọi nền tảng; mỗi hệ chỉ còn phần cửa sổ.
- Không dùng cửa sổ Tauri/WebView cho pill: mỗi pill sẽ thành một WebView, trái với mục tiêu "nhẹ như icon tray" (DESIGN §13.1).
- Thứ tự: macOS → X11 → layer-shell. Trên GNOME Wayland thì ẩn tuỳ chọn pills và ghi rõ lý do trong Settings.

## Thứ tự gợi ý

1. A1–A3, A5, A6: Linux chạy được, CI xanh (khoảng một ngày).
2. B1–B4, B6: rẻ, dùng chung được nhiều.
3. B5: icon tray có chữ, dùng chung renderer với C.
4. A4 + phát hành macOS.
5. C, rồi B7.
