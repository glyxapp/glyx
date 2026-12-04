# Khoá ứng dụng (app lock)

> Trạng thái: **Đã làm** (2026-11-29) · Code: `src-tauri/src/svc/lock/` (`mod.rs`, `hello.rs`, `vault.rs`), `src-tauri/src/bridge/lock.rs`. App đầu tiên dùng: [Authenticator](authenticator.md).

Cơ chế khoá dùng chung cho các mini app của Glyx, để mỗi app không phải tự làm lại. Host giữ trạng thái khoá, page chỉ hỏi và hiển thị. Mở bằng một trong **hai cách**, tuỳ người dùng bật cách nào:

- **Windows Hello**: PIN, vân tay hoặc khuôn mặt của Windows, khi ngồi tại máy;
- **PIN của Glyx**: 6 đến 32 ký tự, cho khi không có Windows Hello (phiên Remote Desktop, máy chưa đặt PIN Windows). Shell hỏi trong hộp thoại của chính nó (`src/pin.js`), trang plugin không bao giờ thấy.

Cách nào cũng mở cùng một **vault key** (§3), nên thêm hay bỏ một cách không phải mã hoá lại dữ liệu. Có **hai khoá tách bạch**:

| | Khoá cả app | Khoá từng mục |
|---|---|---|
| Bật/tắt | `lock.setup { on }` | `lock.guard { item, on }` |
| Mở | `lock.unlock()`: cả app, trong `autoLock` phút | `lock.reveal({ item })`: chỉ mục đó, trong `passSeconds` giây |
| Mở cái này có mở cái kia không | không: app đang mở vẫn không hiện mục có khoá riêng | không: reveal không mở app |
| Dữ liệu được niêm phong | mọi thứ của app, khi đang bật | mục đó, luôn luôn, kể cả khi khoá cả app tắt |
| Ai giữ danh sách | host | host (không phải app) |

## 1. Những gì host giữ, theo từng plugin

| | Ở đâu | Ghi chú |
|---|---|---|
| Khoá app bật/tắt, `autoLock`, `passSeconds`, danh sách mục bị khoá, check blob, vault key đã bọc cho từng cách mở, số lần sai PIN | Credential Manager, `Glyx/<plugin>/@lock/config` | không có trong `glyx.yml` hay bản sao lưu |
| Khoá app đang mở tới khi nào, kèm vault key | bộ nhớ | Glyx khởi động lại là khoá |
| Mục đang được xem: tới khi nào, kèm vault key cho riêng mục đó | bộ nhớ | `lock.lock` xoá luôn |
| Khoá Windows Hello | Windows (`KeyCredentialManager`), tên `Glyx/<plugin>/@lock` | bản dev có thư mục cấu hình riêng dùng `GlyxDev/<hash>/…` |

`autoLock`: 1, 5, 15, 60 phút, hoặc 0 (chỉ khoá khi bấm Khoá hoặc Glyx thoát). `passSeconds`: 10, 30, 60, 300. Thời hạn tính từ lần Windows Hello, không gia hạn theo hoạt động: widget hỏi mã mỗi vài giây nên gia hạn theo lời gọi sẽ không bao giờ khoá.

## 2. API (`host.lock`, chỉ cho app đi kèm Glyx khai báo `permissions.lock`)

| Lệnh | Đối số | Làm gì |
|---|---|---|
| `lock.status` | | `{ available, on, unlocked, until, autoLock, passSeconds, items, revealed, ways: { hello, pin }, way, pinWait }` |
| `lock.unlock` | `{ with? }` | mở khoá cả app. Khoá app đang tắt thì không hỏi gì |
| `lock.reveal` | `{ item, with? }` | cho riêng mục đó hiện trong `passSeconds`. Mục không có khoá riêng thì từ chối |
| `lock.lock` | | đóng khoá app và mọi mục đang xem |
| `lock.guard` | `{ item, on, with? }` | khoá riêng một mục hoặc bỏ; cả hai đều hỏi (khoá: để niêm phong; bỏ: phải là người dùng) |
| `lock.setup` | `{ on?, autoLock?, passSeconds?, pin?: "set" \| "remove", hello?, with? }` | bật/tắt khoá app (niêm phong hoặc mở dữ liệu), đổi thời gian, đặt/đổi/bỏ PIN, bật/tắt Windows Hello làm cách mở |

`with` là `"hello"` hoặc `"pin"`; bỏ trống thì theo `way`: Windows Hello nếu nó là một cách mở và máy có, không thì PIN. Với `"pin"`, shell hỏi PIN trong hộp thoại của nó rồi thêm `pinCode` (và `newPinCode` khi đặt PIN, gõ hai lần) vào lời gọi; mọi `pinCode`/`newPinCode` do trang tự đặt đều bị bỏ trước (`src/pin.js` `clean`, ở `frame-calls.js`, `screen-window.js`, `lab.js`). Đặt PIN đầu tiên không cần cách mở nào; đổi PIN cần mở bằng cách đang có. Không bỏ được cách mở cuối cùng khi còn dữ liệu bị niêm phong.

`perm::check_lock`: chỉ plugin `glyx.*` nạp từ thư mục có sẵn. Gói người dùng cài không được, vì nó có thể bật hộp thoại Windows Hello liên tục dưới tên Glyx. Mở cho plugin ngoài là việc sau, kèm giới hạn tần suất.

**Khoá chỉ nói khi nào; việc giữ lại cái gì là phần của host cho từng app.** Host hỏi khoá bằng `app_on`, `app_key`, `locked_item`, `pass_key`; app không bao giờ được trả dữ liệu khi khoá đóng (Authenticator: `otp.codes` trả `code: null`). Khi khoá đổi, dịch vụ khoá gọi phần niêm phong của app với một `Change { key, app, items }`: niêm phong mọi thứ nếu `app`, còn không thì chỉ các mục trong `items`. Một mục bị xoá khỏi app thì bỏ khoá của nó (`drop_item`), không cần Windows Hello. Việc tiếp theo cho app khác: state niêm phong dùng chung (`kind: "sealed"`), để app không cần phần niêm phong riêng.

## 3. Mã hoá (vault)

- **Một vault key ngẫu nhiên** (32 byte, `getrandom`) cho cả hai khoá, tạo lần đầu cần tới: bật khoá app, khoá mục đầu tiên, hoặc đặt PIN đầu tiên. Kèm một check blob; mỗi lần mở, khoá phải mở được check blob.
- Vault key được **bọc** (niêm phong) một lần cho mỗi cách mở:
  - Windows Hello: bọc bằng SHA-256(challenge ‖ chữ ký của khoá Windows Hello trên một challenge cố định). Lúc bật, Windows Hello tạo khoá RSA của người dùng và **ký hai lần**; chữ ký PKCS#1 v1.5 là tất định, hai chữ ký khác nhau thì từ chối, để không bao giờ bọc bằng một khoá không lấy lại được.
  - PIN của Glyx: bọc bằng PBKDF2-HMAC-SHA256(PIN, muối 16 byte ngẫu nhiên, 600 000 vòng), chạy bằng CNG của Windows (`BCryptDeriveKeyPBKDF2`): khoảng 0,3 giây một lần thử ở mọi bản build (bản Rust dự phòng, cho cùng kết quả, mất vài giây ở bản debug).
- Sai PIN: 5 lần đầu không phải chờ; sau đó mỗi lần phải chờ 30 giây, gấp đôi mỗi lần, tối đa 1 giờ. Số lần sai lưu cùng cấu hình, nên khởi động lại Glyx không xoá được. Đúng PIN thì đếm lại từ đầu.
- Bản ghi v2 (trước khi có PIN, vault key chính là khoá Windows Hello) vẫn đọc được: Windows Hello mở thẳng.
- Niêm phong: encrypt-then-MAC chỉ dùng HMAC-SHA256: keystream `HMAC(k_enc, nonce ‖ n)`, tag `HMAC(k_mac, version ‖ nonce ‖ ciphertext)`, nonce 16 byte ngẫu nhiên (`getrandom`). Blob: `1 ‖ nonce ‖ ciphertext ‖ tag`, base64.
- Dữ liệu đã niêm phong chỉ được mở để dùng ngay (Authenticator: để tính mã), không giữ lại trong bộ nhớ.
- Khi không còn khoá nào (khoá app tắt, không mục nào bị khoá) và không có PIN, mọi thứ đã được mở về dạng thường; vault, check blob và khoá Windows Hello bị xoá. PIN người dùng đã đặt thì giữ lại cho lần khoá sau.
- Lỗi giữa chừng (huỷ, chữ ký khác, ghi thất bại): không có gì đổi; dữ liệu chỉ được ghi lại sau khi mọi khoá đã mở được.

## 4. Mô hình đe doạ

| Ai | Không khoá | Khoá app bật, hoặc mục có khoá riêng |
|---|---|---|
| Người khác dùng máy khi bạn đã đăng nhập | thấy mã | cần PIN/vân tay của bạn |
| Chương trình khác chạy dưới cùng user Windows | đọc được Credential Manager (DPAPI chỉ chống user khác) | chỉ thấy blob niêm phong; vault key chỉ nằm trong bộ nhớ Glyx khi đang mở hoặc đang xem |
| User Windows khác, hoặc lấy ổ đĩa ra máy khác | không đọc được (DPAPI) | không đọc được |
| Phần mềm độc hại đọc bộ nhớ Glyx khi đang mở | đọc được | đọc được |

| Người đoán PIN của Glyx | | 5 lần thử miễn phí, sau đó chờ tăng dần; ai đọc được Credential Manager có thể dò offline, mỗi lần thử tốn 600 000 vòng PBKDF2, nên PIN dài và có chữ thì an toàn hơn |

Rủi ro đánh đổi: **mất hết cách mở** (quên PIN và Windows Hello bị thiết lập lại) thì dữ liệu niêm phong không mở được nữa. Màn hình khoá nói rõ điều này và khuyên bật cả hai cách; người dùng cần giữ mã khôi phục của từng trang.

Không có Windows Hello (phiên Remote Desktop, máy chưa đặt PIN Windows) thì dùng PIN của Glyx. Không có cách nào thì không bật được khoá, vì khoá lúc đó sẽ không mở lại được.

## 5. Kiểm thử

- `cargo test lock`: Windows Hello giả (đếm số lần hỏi, mô phỏng huỷ, chữ ký đổi, khoá bị thiết lập lại, không có Hello). Hai khoá tách bạch: reveal không mở app, app mở không hiện mục có khoá riêng, `lock` đóng cả hai; một vault key cho cả hai. PIN: không có Windows Hello vẫn đặt và mở được cả hai khoá; PIN và Windows Hello mở cùng vault, bỏ được một cách khi còn cách kia, không bỏ được cách cuối; sai PIN chờ tăng dần, lưu qua lần chạy sau; Windows Hello bị thiết lập lại thì PIN vẫn mở được.
- `cargo test vault`: PBKDF2 theo vector chuẩn, vault key bọc cho hai cách mở được từ cách nào cũng được, niêm phong và mở, đổi một byte bất kỳ là không mở. `cargo test pin_try_time -- --ignored --nocapture`: một lần thử PIN mất bao lâu.
- `node --test test/shell/pin.test.mjs`: PIN của trang bị bỏ ở mọi lời gọi; lời gọi nào cần hỏi PIN; cửa sổ mini app tự hỏi rồi gọi tiếp.
- `cargo test otp`: Authenticator với khoá app: chỉ lưu blob niêm phong, khoá đóng thì không có mã và không thêm được tài khoản, chạy lại thì mở bằng Windows Hello, tắt thì về như cũ. Mã có khoá riêng: được niêm phong một mình khi khoá app tắt, chỉ hiện trong reveal của nó, kể cả khi app đang mở hay đang đóng.
- `cargo test hello_here -- --ignored --nocapture`: máy này có Windows Hello không.
- Dev host (`tools/plugin-dev`): `lock.*` giả, Windows Hello luôn đồng ý và ghi vào log.
