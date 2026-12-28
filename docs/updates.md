# Cập nhật app

Glyx tự kiểm tra bản mới và cài khi người dùng bấm *Update & restart*. Phần này dùng `tauri-plugin-updater`, bản phát hành nằm trên GitHub Releases của `glyxapp/glyx`.

## 1. Cách chạy

```
Glyx (Rust, updater.rs)
  ├─ GET https://github.com/glyxapp/glyx/releases/latest/download/latest.json
  │     { version, notes, platforms: { windows-x86_64: { url, signature } } }
  ├─ version mới hơn bản đang chạy → event glyx:update { state: "available", version, notes }
  └─ Update & restart → tải bộ cài NSIS → kiểm chữ ký bằng pubkey → chạy bộ cài (passive)
        → bộ cài đóng Glyx, cài đè, mở lại
```

- Mọi request đều đi từ Rust, nên shell không cần thêm quyền IPC và CSP cũng giữ nguyên.
- Tự kiểm tra: lần đầu 30 giây sau khi mở, sau đó tối đa 6 giờ một lần. Vòng lặp thức dậy mỗi giờ và so theo giờ thật, nên máy ngủ qua đêm vẫn kiểm tra khi thức. Không bao giờ tự cài.
- Tắt tự kiểm tra: Settings > About & updates > *Check automatically*. Lưu ở `state/prefs.json` (`autoUpdateCheck`), không vào `glyx.yml`, vì đây là lựa chọn của từng máy (settings.md §2).
- Kiểm tra tay: Settings > About & updates > *Check now*, hoặc menu tray > *Check for updates*.
- Khi có bản mới, một thanh dưới thanh tiêu đề hiện *Glyx x.y.z is available* kèm nút cài. Đóng bằng ✕ thì bản đó không hiện lại trong phiên này.
- Widget và mini app người dùng cài được kiểm tra cùng nhịp và cùng công tắc, theo đồng hồ riêng (một lần *Check now* của Glyx không làm lùi lần của chúng): chỉ đọc lại các catalog của Gallery, không tải package. Xem [catalogs.md §8](catalogs.md).

### Lệnh IPC

| Lệnh | Vào | Ra |
|---|---|---|
| `update_status` | — | `Status` |
| `update_check` | — | `Status` sau khi kiểm tra xong |
| `update_install` | — | không trả về khi thành công (app thoát để cài); lỗi `BUSY` / `NO_UPDATE` / `INTERNAL` |
| `update_auto_check` | `{ enable: bool \| null }` | `bool` |

`Status` = `{ current, state, version, notes, downloaded, total, lastCheck, error, autoCheck }`, với `state` là `idle | checking | available | downloading | installing | error`. Mỗi lần đổi đều được gửi qua event `glyx:update`. Riêng lần kiểm tra từ tray gửi thêm `glyx:update-checked`, để shell báo cả khi không có gì mới.

## 2. Thiết lập một lần

1. Tạo cặp key ký bản cập nhật:

   ```bash
   npx tauri signer generate -w ~/.tauri/glyx.key
   ```

2. Dán nội dung `~/.tauri/glyx.key.pub` vào `plugins.updater.pubkey` trong `src-tauri/tauri.conf.json`, thay cho `REPLACE_WITH_UPDATER_PUBLIC_KEY`. Workflow release sẽ dừng nếu chuỗi giữ chỗ này vẫn còn.
3. Thêm vào GitHub > Settings > Secrets and variables > Actions:
   - `TAURI_SIGNING_PRIVATE_KEY`: nội dung file `~/.tauri/glyx.key`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: mật khẩu đã đặt khi tạo key

> Giữ private key cẩn thận và sao lưu nó. Mất key thì mọi bản đã cài không bao giờ nhận được cập nhật nữa, người dùng phải tải tay bản mới.

Key này cũng ký catalog của gallery trên glyx.org (`catalog/catalog.json.sig`, `src-tauri/src/catalog.rs`): app kiểm chữ ký bằng chính `plugins.updater.pubkey`, rồi so gói widget source tải về với sha256 mà catalog ghi. Ở repo website, `python tools/build.py` ký lại catalog mỗi khi nó đổi, với `TAURI_SIGNING_PRIVATE_KEY_PATH` (hoặc `TAURI_SIGNING_PRIVATE_KEY`) và `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` trong môi trường. Catalog chưa ký hoặc ký sai thì gallery vẫn chạy, nhưng mọi gói cài đều là "chưa xác minh".

Không có mật khẩu của key trong tay thì `python tools/publish.py` ở repo website làm hết trên GitHub bằng secret của repo này: build catalog, push lên một nhánh riêng, chạy *Actions › Sign catalog* (`.github/workflows/sign-catalog.yml`) trên commit đó, chỉ nhận chữ ký khi lần chạy ký đúng `catalog.json` này và khớp `plugins.updater.pubkey` (`tools/sign-from-ci.py`), rồi push catalog cùng chữ ký lên main một lần, nên glyx.org không bao giờ phục vụ cái này thiếu cái kia. Những gì catalog được build từ phải commit trước.

Key này không phải chứng chỉ code-signing Authenticode. Không có Authenticode thì Windows SmartScreen vẫn cảnh báo lúc cài lần đầu, nhưng updater vẫn chạy bình thường.

## 3. Phát hành một bản

Việc làm đi vào nhánh `dev` (nhánh mặc định; pull request và Dependabot cũng vào đó). `main` là bản phát hành: nó chỉ nhận `dev`, kiểu fast-forward, khi CI đã đạt trên commit đó, và một ruleset từ chối mọi thứ khác (commit CI chưa đạt, force-push, xoá nhánh).

1. Trên `dev`, tăng version ở cả ba nơi: `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `package.json`. Viết phần `## [x.y.z] - <ngày>` trong `CHANGELOG.md`: workflow lấy đúng phần đó làm release notes, và dừng nếu không có.
2. Commit và push `dev`, đợi CI đạt trên đó. Rồi đưa nó lên `main` và tag ở đó:

   ```bash
   git push origin dev:main
   git tag v0.2.0 origin/main
   git push origin v0.2.0
   ```

   Workflow release dừng nếu tag nằm trên commit mà `main` không có.

3. Workflow `.github/workflows/release.yml` build bộ cài với `--config src-tauri/tauri.release.conf.json` (bật `createUpdaterArtifacts`), ký file, rồi tạo một **Release nháp** chứa `Glyx_x.y.z_x64-setup.exe`, file `.sig` và `latest.json`, cùng bản cho Microsoft Store `Glyx_x.y.z_x64-store-setup.exe` (docs/install.md §3). Có đặt biến `GLYX_SIGN` thì các file được ký Authenticode trước (docs/install.md §4).
4. Đọc lại release nháp (release notes đã lấy từ CHANGELOG) rồi bấm *Publish*. Đường dẫn `releases/latest/download/latest.json` chỉ trỏ tới release đã publish và không phải pre-release, nên các bản đang cài chỉ nhận cập nhật từ lúc này.

`npm run build` ở máy local không bật `createUpdaterArtifacts`, nên vẫn build được khi không có private key.

## 4. Thử luồng cập nhật

1. Build và cài bản `1.0.0` bằng `npx tauri build --config src-tauri/tauri.release.conf.json`, đặt `TAURI_SIGNING_PRIVATE_KEY` trong môi trường trước khi build.
2. Phát hành `1.0.1` theo §3. Nếu chưa muốn ai nhận bản này, đổi tạm `endpoints` sang một `latest.json` của riêng bạn.
3. Mở bản `1.0.0`, chọn *Check now* rồi *Update & restart*. Kiểm tra rằng Glyx đóng, cài xong thì tự mở lại với `1.0.1`, và `glyx.yml`, `state/`, `data/` vẫn còn nguyên.

## 5. Lưu ý

- Bộ cài ghi đè thư mục cài đặt, trong đó có `plugins/` và `sdk/` built-in. Thứ gì của người dùng phải nằm trong `%APPDATA%\Glyx\` (config, `state/`, `data/`, `plugins/` của bản Advanced).
- Hai edition: hiện chỉ phát hành Advanced (feature mặc định trong `Cargo.toml`). Khi phát hành cả Minimal, mỗi edition cần một `latest.json` riêng (endpoint khác nhau, chọn theo feature lúc build). Nếu không, bản Minimal sẽ bị cập nhật thành bản Advanced, hoặc ngược lại.
- Repo phát hành phải public. Với repo private, app không tải được file release khi không có token.
- Chi phí: plugin, GitHub Releases và Actions (repo public) đều miễn phí. Thứ duy nhất có thể tốn tiền là chứng chỉ Authenticode, và nó không bắt buộc.

## 6. Quay về bản cũ

`rollback.rs` lo trường hợp bản mới cài xong mà không khởi động được.

- Ngay trước khi cài, Glyx ghi `update.json` (từ bản nào, sang bản nào) và giữ bộ cài vừa tải, đã kiểm chữ ký, trong `%LOCALAPPDATA%\app.glyx.desktop\updates\`. Chỉ giữ bộ cài của bản đang chạy và bản sắp cài.
- Bản mới đếm mỗi lần khởi động của nó. Dashboard hiện được 10 giây thì bản đó coi là chạy tốt và thôi đếm.
- Tới lần thứ ba liên tiếp mà hai lần trước không tới được đó, một hộp thoại của Windows hiện ra trước mọi thứ khác, hỏi có quay về bản trước không. Đồng ý thì chạy bộ cài đã giữ (chỉ khi SHA-256 còn khớp); không còn bộ cài thì mở trang tải của bản đó. Từ chối thì thử lại, và hỏi lại sau hai lần hỏng nữa.
- Bản đã bỏ không được kiểm tra tự động mời lại. *Check now* thì vẫn thấy.

Giới hạn:
- Lần cập nhật đầu tiên bằng cơ chế này chưa có bộ cài của bản đang chạy, nên hộp thoại chỉ mở trang tải.
- Exe mà Windows không nạp được thì không đếm được gì.
- Dữ liệu không quay lại: bản cũ đọc `glyx.yml` và `data/` như bản mới để lại.
