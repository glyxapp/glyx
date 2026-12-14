# Authenticator (glyx.authenticator)

> Trạng thái: **Đã làm** (2026-11-29) · Code: `src-tauri/src/svc/otp.rs`, `src-tauri/src/bridge/otp.rs`, `plugins/glyx.authenticator/`.

Mã đăng nhập hai bước (TOTP, RFC 6238) như app xác thực trên điện thoại: GitHub, Google, Microsoft, AWS, ngân hàng, bất cứ trang nào cho quét mã QR. Một widget hiện mọi tài khoản với mã và vòng đếm ngược, bấm để chép; mini app cùng tên để thêm, đổi tên, sắp xếp, xoá.

## 1. Secret không bao giờ tới trang

Quy tắc chung của Glyx ([DESIGN.md](DESIGN.md) §12: trang plugin không cầm secret) giữ nguyên ở đây, nên mã do host tính:

- Mỗi tài khoản là **một bản ghi trong Windows Credential Manager**, `Glyx/glyx.authenticator/@otp/<id>`, gồm cả secret lẫn tên (JSON: `issuer`, `label`, `secret` base32, `algo`, `digits`, `period`, `order`, `added`). Không có gì trong `glyx.yml`, trong storage của plugin, hay trong bundle sao lưu. `svc/secret.rs` `record_*`; gỡ cài kèm "Delete the application data" xoá chúng cùng mọi secret khác (`delete_all`).
- Host đọc các bản ghi một lần rồi giữ trong bộ nhớ (`otp::book()`), cập nhật theo mỗi thay đổi.
- `otp.codes` trả mỗi tài khoản: `id`, `issuer`, `label`, `digits`, `period`, `algo`, `code`, `next` (mã kế tiếp) và `until` (giây epoch khi mã hết hạn), cùng `now` của host. Không bao giờ có secret.
- Mã QR được đọc **ở host** (`rqrr`): từ màn hình (`otp.scan { from: "screen" }`, GDI chụp từng màn hình, các cửa sổ của chính Glyx được loại khỏi ảnh chụp bằng `WDA_EXCLUDEFROMCAPTURE` nên Glyx không tự che mã QR; Windows cũ hơn 10 2004 thì ẩn chúng một thoáng), từ ảnh trong clipboard (`{ from: "clipboard" }`, Ctrl+V hay nút Dán ảnh: host đọc CF_DIB) hoặc từ điểm ảnh xám trang gửi (`{ from: "image", w, h, grey }`, ảnh thả hay chọn). Host thêm luôn các tài khoản trong mã và chỉ trả tên của chúng, nên link `otpauth://` trong QR không đi qua trang. Secret gõ tay hay link dán vào thì trang có thấy, vì người dùng gõ nó ở đó.

## 2. Quyền

`permissions.otp: true`, và chỉ cho plugin đi kèm Glyx (id `glyx.*`, nạp từ thư mục plugin có sẵn): `perm::check_otp`. Gói người dùng cài khai báo `otp` cũng bị từ chối. `host.otp` nằm trong SDK nhưng ngoài `glyx-sdk.d.ts` (INTERNAL trong `test/sdk/contract.test.mjs`), như `aiUsage.*`. Trang xem trước (Widget lab, tuỳ chọn nháp) đọc được mã nhưng không ghi (`READ_ONLY`).

| Lệnh | Đối số | Trả |
|---|---|---|
| `otp.codes` | | `{ now, accounts }` |
| `otp.add` | `{ link }` hoặc `{ secret, issuer, label, algo?, digits?, period? }` | `{ added, duplicates }` |
| `otp.scan` | `{ from: "screen" }` hoặc `{ from: "image", w, h, grey }` | như `otp.add`, thêm `found`, `skipped`, `reason` |
| `otp.rename` | `{ id, issuer, label }` | |
| `otp.remove` | `{ id }` | có xoá không |
| `otp.reorder` | `{ ids }` | |

## 3. Đầu vào được nhận

- `otpauth://totp/Issuer:account?secret=…&issuer=…&algorithm=…&digits=…&period=…`. Tham số `issuer` thắng tiền tố của nhãn. SHA1, SHA256, SHA512; 6 đến 8 chữ số; chu kỳ 1 đến 300 giây.
- `otpauth-migration://offline?data=…`: mã xuất của Google Authenticator (protobuf `MigrationPayload`, đọc tay trong `parse_migration`), nhiều tài khoản một lần. Tài khoản HOTP trong đó bị bỏ qua.
- `otpauth://hotp/…` bị từ chối với lời giải thích: chỉ mã theo thời gian.
- Secret base32 gõ tay chấp nhận chữ thường, khoảng trắng, gạch ngang, `=`. Lưu ở dạng chuẩn hoá, nên cùng một secret viết hai cách là trùng (`duplicates`).
- Tối đa 200 tài khoản.

## 4. Giao diện

- **Widget**: huy hiệu (chữ cái đầu của issuer, màu riêng theo tên), issuer và tài khoản, mã chia hai nửa (`123 456`), vòng giây còn lại. Mấy giây cuối mã chuyển màu hổ phách và hiện mã kế tiếp (tuỳ chọn `next`). Bấm để chép. Tuỳ chọn `hide` làm mờ mã cho tới khi rê chuột. Từ nửa bề ngang chia 2 cột; cỡ mini chỉ còn huy hiệu nhỏ và mã. Trên 5 tài khoản, khi đủ cao, có ô lọc.
- **Mini app**: danh sách lớn, đổi tên, lên xuống, xoá (hỏi trước, vì mất secret là phải dùng mã khôi phục); khay *Thêm tài khoản* với ba cách dạng tab: mã QR (trên màn hình, hoặc ảnh dán, thả, chọn; cả mã xuất của Google Authenticator), khoá bí mật, liên kết. Khi chưa có tài khoản nào, trang hiện ba cách đó thành ba thẻ. Ctrl+V ở bất cứ đâu: ảnh thì đọc QR, `otpauth…` thì thêm.
- Trang hỏi `otp.codes` lại khi một mã hết hạn, và mỗi 5 giây (3 giây trong app) để thấy tài khoản thêm ở trang kia.

## 5. Khoá

Authenticator dùng hai khoá chung, tách bạch ([app-lock.md](app-lock.md)):

- **Khoá cả app** (`lock.setup { on }`, mở bằng `lock.unlock()`): mã chỉ hiện sau khi mở khoá bằng Windows Hello hoặc PIN của Glyx, trong vài phút; các khoá TOTP được niêm phong, nên bản ghi trong Credential Manager chỉ còn `sealed`. Khi đóng, `otp.codes` trả tên mà không có mã, và thêm tài khoản (`otp.add`, `otp.scan`) bị từ chối: trang mở khoá trước rồi mới thêm.
- **Khoá từng mã** (`lock.guard { item: id }`, xem bằng `lock.reveal({ item: id })`): mã đó luôn được niêm phong, kể cả khi khoá cả app tắt, và chỉ hiện trong `passSeconds` sau khi được mở riêng. Xem mã đó không mở cả app; app đang mở cũng không làm mã đó hiện. Xoá tài khoản thì khoá của nó đi theo.
- Trên trang: mã bị khoá hiện `🔒 ••• •••`; bấm vào thì mở khoá theo cách mặc định (Windows Hello, hoặc hộp thoại PIN của Glyx) rồi chép: mã có khoá riêng thì chỉ mở mã đó, mã khác thì mở cả app. Mục Khoá có phần "Cách mở khoá" để bật Windows Hello, đặt/đổi/bỏ PIN.

## 6. Kiểm thử

- `cargo test otp`: vector của RFC 6238 (SHA1/256/512), base32, link, export Google (protobuf dựng tay), sổ tài khoản trên store giả, và một mã QR phiên bản 3 vẽ bằng bộ mã hoá nhỏ trong test, đọc ngược ra tài khoản.
- `cargo test reads_the_screens -- --ignored --nocapture`: chụp các màn hình thật, in số mã QR tìm thấy (để một mã QR trên màn hình trước khi chạy).
- Dev host (`tools/plugin-dev`): `otp.*` giả lập trong bộ nhớ, mã tính bằng WebCrypto; không đọc QR.
