# Cài đặt và gỡ cài

Glyx phát hành bộ cài NSIS `Glyx_x.y.z_x64-setup.exe`, do Tauri tạo (`bundle.targets: ["nsis"]`). Cập nhật trong app cũng chạy chính bộ cài này (docs/updates.md). Microsoft Store dùng một bản của cùng bộ cài, có mang theo WebView2 (§3).

## 1. Vì sao là bộ cài NSIS cho từng user

- `installMode: "currentUser"`: cài vào `%LOCALAPPDATA%\Glyx`, ghi registry ở HKCU, không cần quyền admin. Updater cài đè ở chế độ passive mà không hỏi UAC.
- Cần bộ cài vì: updater của Tauri trên Windows tải và chạy `setup.exe`; scheme `glyx://` được đăng ký lúc cài; `plugins/` và `sdk/` built-in nằm cạnh exe; WebView2 được tải về nếu máy chưa có; có shortcut và mục trong *Installed apps*.
- Không làm MSI: chỉ có ích khi doanh nghiệp đẩy app qua GPO/Intune, và MSI cài cho cả máy.
- Không làm bản portable: bản đó không tự cập nhật, không nhận `glyx://`, và statusline của Claude Code sẽ hỏng khi người dùng chuyển thư mục.

Dữ liệu của người dùng không nằm trong thư mục cài: `%APPDATA%\Glyx` (hoặc thư mục chọn ở Settings › Folders). Cài đè và cập nhật đều giữ nguyên dữ liệu.

## 2. Hook của bộ cài

`src-tauri/windows/hooks.nsh` (`bundle.windows.nsis.installerHooks`) chỉ quyết định lúc nào chạy; việc thật do exe làm (`src-tauri/src/installer.rs`):

| Lúc | Lệnh | Việc |
|---|---|---|
| Trước khi gỡ, trừ khi đang cập nhật | `glyx --uninstall` | Đóng Glyx nếu còn chạy. Nếu statusline của Claude Code đang chạy **chính exe này**, gỡ nó và trả lại statusline cũ (`statusline::disable`), gỡ luôn hook của widget Claude Code (`claude_hooks::disable`), rồi ghi `claude-statusline-uninstalled.json` vào `%APPDATA%\Glyx`. Statusline trỏ tới một Glyx khác (bản dev) thì để nguyên. Xoá các shortcut mini app mà Glyx đặt trên desktop (⤓ trên ô của app), vì exe không còn thì chúng không mở được gì (`app_launch::remove_shortcuts`). |
| Như trên, có tick *Delete the application data* | `glyx --uninstall --purge` | Như trên, cộng: xoá mọi secret `Glyx/*` trong Credential Manager và thư mục `%APPDATA%\Glyx`. Thư mục người dùng tự chọn không bị xoá, vì có thể đang dùng chung với máy khác. |
| Sau khi cài (cả lúc cập nhật) | `glyx --installed` | Nếu có `claude-statusline-uninstalled.json` ghi trong vòng một giờ, bật lại statusline và hook nào đã gỡ, trỏ tới exe mới. File này luôn bị xoá. |

Bước `--installed` dành cho trường hợp chạy bộ cài mới trên bản cũ và chọn "gỡ bản cũ trước": lúc đó bộ gỡ đã lấy statusline đi, nên bộ cài trả lại. Updater không chạy bộ gỡ, nên khi cập nhật không có gì thay đổi.

Bộ gỡ của Tauri tự làm phần còn lại: xoá mục autostart (`HKCU\...\Run\Glyx`), scheme `glyx://`, shortcut, và (khi có tick) `%APPDATA%\app.glyx.desktop` và `%LOCALAPPDATA%\app.glyx.desktop` (profile WebView2).

### Thử

Trong một máy ảo hoặc Windows Sandbox (bộ cài cho từng user, nên cài thử trên máy thật sẽ thay bản đang dùng):

1. Cài, bật statusline Claude Code từ widget Claude usage, gỡ: `~/.claude/settings.json` trở lại như trước.
2. Cài, bật statusline, chạy bộ cài một bản khác và chọn gỡ bản cũ: statusline vẫn bật, trỏ tới exe mới.
3. Gỡ có tick *Delete the application data*: `%APPDATA%\Glyx` và các mục `Glyx/...` trong Credential Manager không còn.

Có thể thử riêng các cờ mà không cài, bằng cách trỏ `APPDATA` và `CLAUDE_CONFIG_DIR` sang thư mục tạm. Riêng `--purge` thì không: Credential Manager là của cả user.

## 3. Microsoft Store

Glyx lên Store dưới dạng **app Win32 (EXE)**: Store chỉ giữ link tới bộ cài, còn việc cài và cập nhật vẫn như bản tải từ GitHub. Không làm MSIX: Tauri không có target MSIX, và chạy dưới MSIX thì phải tắt updater, đổi autostart sang `StartupTask` và đổi cách Claude Code gọi statusline.

### Đã có trong repo

- `src-tauri/tauri.microsoftstore.conf.json`: bộ cài mang theo bộ cài WebView2 offline (`webviewInstallMode: offlineInstaller`), vì Store đòi bộ cài không tải thêm gì khi chạy. File ra khoảng 214 MB, so với 6.3 MB của bản thường. Không tạo file cho updater.
- `release.yml`, bước *Microsoft Store installer*: build bản này sau bản thường, ký như bản thường (§4), và đính vào cùng release với tên `Glyx_x.y.z_x64-store-setup.exe`. `latest.json` vẫn trỏ tới bản thường, nên bản cài từ Store tự cập nhật lên bản thường (cùng app, nhẹ hơn).
- Build thử ở máy: `npx tauri bundle --bundles nsis --config src-tauri/tauri.release.conf.json --config src-tauri/tauri.microsoftstore.conf.json` (sau một lần `npx tauri build`).
- `publisher` ("Cleon") khác `productName` ("Glyx"), như Tauri yêu cầu cho Store.

### Còn chờ

1. **Ký Authenticode (bắt buộc).** Store không ký lại bộ cài EXE; bộ cài phải được ký bằng chứng chỉ của một CA trong Microsoft Trusted Root Program, nếu không sẽ bị từ chối. Xem §4.
2. **Tài khoản Partner Center.** Đăng ký nhà phát triển cá nhân (hiện miễn phí), rồi *Apps and games › New product › EXE or MSI app* và giữ tên "Glyx".
3. **Gói (Packages).** Mỗi bản: dán link `https://github.com/glyxapp/glyx/releases/download/vX.Y.Z/Glyx_X.Y.Z_x64-store-setup.exe` (link theo version, nội dung không đổi), tham số cài im lặng `/S` (chữ hoa), kiến trúc x64, ngôn ngữ en và vi. Link phải trỏ tới release đã publish.
4. **Hồ sơ (Store listing).** Mô tả, ít nhất một ảnh chụp màn hình, icon, phân loại độ tuổi (bảng câu hỏi IARC), link chính sách quyền riêng tư công khai (PRIVACY.md trên glyx.org), trang hỗ trợ (glyx.org hoặc GitHub Issues).
5. **Ghi chú cho người duyệt** (*Notes for certification*): Glyx
   - đếm phím toàn hệ thống (widget `keys`, chỉ đếm số lần gõ, không ghi phím nào);
   - đọc token OAuth của Claude Code và Codex trên máy để hiện mức dùng, và sửa `~/.claude/settings.json` khi người dùng bật statusline (có hỏi trước, có bản sao lưu);
   - cài widget source (HTML/JS chạy trong sandbox) từ glyx.org, link `glyx://` hoặc file `.zip`, có hỏi và hiện SHA-256 trước khi cài;
   - tự cập nhật từ GitHub Releases, có kiểm chữ ký.

Điều kiện của Partner Center thay đổi theo thời gian; đọc lại *Microsoft Store Policies* trước khi nộp.

## 4. Ký Authenticode

`tauri.release.conf.json` đặt `bundle.windows.signCommand` thành `src-tauri/windows/sign.ps1`. Tauri gọi script này cho từng file: `glyx.exe`, các DLL plugin của NSIS, bộ gỡ cài và `setup.exe`, trước khi tạo chữ ký updater (nên `.sig` khớp với file đã ký). Script chọn cách ký theo biến `GLYX_SIGN`:

| `GLYX_SIGN` | Việc |
|---|---|
| không đặt | Để nguyên, không ký (build ở máy, hoặc release khi chưa có chứng chỉ) |
| `signtool` | `signtool sign /sha1 $GLYX_SIGN_THUMBPRINT /fd sha256 /tr $GLYX_SIGN_TIMESTAMP`: chứng chỉ phải có trong `Cert:\CurrentUser\My` (token USB, hay khoá cloud như Certum SimplySign khi đã đăng nhập) |
| `log` | Chỉ in tên file sẽ ký, để kiểm hook |

Trong `release.yml` ba biến này lấy từ *Settings › Secrets and variables › Actions › Variables* của repo.

Từ 2023, khoá ký phải nằm trong phần cứng (token, HSM hay dịch vụ cloud), không xuất ra file `.pfx` được nữa. Vì vậy máy chạy GitHub Actions không tự ký được nếu nhà cung cấp không có cách ký từ xa.

### Chọn nhà cung cấp (đã tra ngày 2026-11-04, cần kiểm lại trước khi đăng ký)

| | Chi phí | Tên hiện khi cài | Ký trong CI | Ghi chú |
|---|---|---|---|---|
| **SignPath Foundation** | Miễn phí cho dự án mã nguồn mở (giấy phép OSI, repo public, MFA cho mọi thành viên) | "SignPath Foundation" | Có, qua GitHub Action của SignPath | Ký theo kiểu gửi cả artifact lên SignPath, không gọi từng file. Phải đổi luồng: `tauri build --no-bundle`, ký `glyx.exe`, `tauri bundle`, ký `setup.exe`, rồi tạo lại `.sig` (`tauri signer sign`) và `latest.json`. Bộ gỡ cài nằm trong setup.exe thì không ký được. Phải ghi công SignPath trên trang tải. |
| **Certum Open Source (SimplySign)** | Khoảng €49–69 năm đầu | "Open Source Developer, <tên thật>" | Khó: SimplySign cần app desktop và mã OTP | Hợp nhất với `GLYX_SIGN=signtool` khi build release ở máy mình. Thời hạn chứng chỉ bị rút ngắn từ 03/2026. |
| Chứng chỉ OV có ký cloud (vd. SSL.com eSigner) | Khoảng $150–300/năm | Tên thật (cá nhân) hoặc tên công ty | Có, ký từng file bằng công cụ dòng lệnh | Cần thêm một nhánh trong `sign.ps1`. |
| Azure Artifact Signing | Rẻ | | | Cá nhân chỉ ở Mỹ và Canada, tổ chức ở Mỹ, Canada, EU, Anh: không dùng được. |

SmartScreen vẫn có thể cảnh báo với chứng chỉ OV mới cho đến khi bản ký có đủ lượt tải; chứng chỉ chỉ cắt được câu "Unknown publisher" ngay.

## 5. Kiểm một file tải về

Từ bản kế tiếp sau 1.9.6, mỗi bản phát hành có thêm `SHA256SUMS`, và GitHub ký một chứng thực (build provenance) nói rằng các file đó do workflow `release.yml` tạo ra từ đúng commit của tag. Với [GitHub CLI](https://cli.github.com):

```powershell
gh attestation verify Glyx_x.y.z_x64-setup.exe --repo glyxapp/glyx
```

Chứng thực không thay chữ ký Authenticode: SmartScreen không đọc nó. Job `provenance` tách khỏi job build, vì job build chạy mã của bên thứ ba và không được có quyền ký; nó tải các file từ bản nháp về, đối chiếu với tổng kiểm job build đã tính, rồi mới ký.
