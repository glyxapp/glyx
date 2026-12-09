# Gửi trong LAN (chat và gửi file giữa các máy cùng mạng)

> Trạng thái: **Đề xuất** (2026-12-09), chưa làm gì. · Code dự kiến: `src-tauri/src/svc/lan_drop/`, `src-tauri/src/bridge/drop.rs`, `plugins/glyx.drop/`. · Liên quan: [network-app.md](network-app.md) (mini app có sẵn cùng kiểu, QR, quét LAN), [extension-kinds.md](extension-kinds.md) §3 (mini app), §5 (`services`), [sync.md](sync.md) §4.5 (khoá thiết bị), [notification-inbox.md](notification-inbox.md), [DESIGN.md](DESIGN.md) §4 (quyền), §14 (ngân sách hiệu năng), [PRIVACY.md](../PRIVACY.md).

Một mini app đi kèm Glyx để **gửi file và nhắn tin cho máy khác trong cùng mạng**: máy bên cạnh, laptop của đồng nghiệp, điện thoại của chính mình. Không qua server, không cần tài khoản, không ra Internet.

Ba điều quyết định hình dạng của nó:

1. **Nói được với máy không có Glyx.** Phần lớn lần gửi file là tới điện thoại. Vì thế phần gửi file theo **giao thức LocalSend v2** (mã nguồn mở, có app cho Windows, macOS, Linux, Android, iOS). Glyx gửi và nhận được với mọi máy chạy LocalSend, còn máy không có app gì thì nhận qua trình duyệt (§5.3).
2. **Tắt cho tới khi người dùng bật.** Đây là lần đầu Glyx mở một cổng cho máy khác gọi vào. Mặc định không nghe gì; bật lên thì chỉ nghe trên mạng private (§7).
3. **Host làm, trang chỉ vẽ**, như app Mạng: nghe, dò máy, truyền file là một service Rust; trang chỉ hiện danh sách, khung chat và tiến độ.

**Không làm Bluetooth** (§10).

## 1. Người dùng làm gì

| Việc | Cách |
|---|---|
| Gửi file cho máy bên cạnh | Mở app, chọn máy trong danh sách *Gần đây*, kéo file vào (hoặc *Chọn file*). Bên kia bấm *Nhận*. |
| Gửi file từ điện thoại lên máy | Mở LocalSend trên điện thoại, máy Glyx hiện trong danh sách của nó. Glyx hỏi *Nhận 3 ảnh (12 MB) từ "Pixel của An"?* |
| Đưa file cho người không cài gì | *Chia sẻ bằng link*: Glyx hiện QR và link `http://192.168.1.20:53317`, người kia mở bằng trình duyệt và tải (§6). |
| Nhắn một dòng, dán một link, một đoạn code | Ô nhập dưới khung chat. Giữa hai máy Glyx là tin nhắn; tới máy LocalSend là đoạn chữ (§5.2). |
| Gửi nhanh không mở app | Lệnh `send` trong bảng lệnh, menu *Gửi tới…* trên tray với file đang chép, thả file vào pill của app. |

### 1.1 Màn hình

Bố cục hai cột như các mini app khác (`g-page`, `g-nav`):

- **Cột trái**: máy *Đã ghép đôi* (có chấm khi đang online), rồi máy *Gần đây* (thấy qua dò mạng, chưa ghép đôi), mỗi máy một dòng: tên, loại (máy tính, điện thoại, trình duyệt), địa chỉ. Trống thì `g-empty` nói vì sao: chưa bật nhận, mạng đang là Public, hay chưa thấy ai.
- **Cột phải**: cuộc trò chuyện với máy đang chọn. Tin nhắn và file xen nhau theo thời gian; file là một khối có tên, cỡ, thanh tiến độ, *Mở*, *Mở thư mục*, *Huỷ*. Ô nhập ở dưới, nút đính kèm, thả file vào bất kỳ đâu trong cột.
- **Header**: tên của máy này (người khác thấy tên này), công tắc *Cho máy khác gửi tới* (§7.1), *Chia sẻ bằng link*.

### 1.2 Thẻ

Một widget, option `view`:

| `view` | Nội dung |
|---|---|
| `nearby` (mặc định) | Số máy đang thấy, vài máy đầu, ô thả file: thả vào một máy là gửi |
| `recent` | Vài file và tin nhắn gần nhất, file nhận được mở bằng một click |

Pill: số tin chưa đọc, hay tiến độ khi đang truyền.

## 2. Kiến trúc

```
plugins/glyx.drop  (trang: danh sách, chat, tiến độ)
        │ host.drop.*  (lệnh bridge, chỉ app có sẵn)
src-tauri/src/bridge/drop.rs
        │
src-tauri/src/svc/lan_drop/
  mod.rs       bật/tắt, trạng thái, sự kiện đẩy tới trang
  proto.rs     JSON của LocalSend v2 và phần mở rộng của Glyx (thuần, test được)
  discover.rs  multicast UDP 224.0.0.167:53317, /register, quét /24 khi được hỏi
  server.rs    HTTPS server: nhận file, nhận tin nhắn, chia sẻ bằng link
  send.rs      client: prepare-upload, upload theo khúc, huỷ
  store.rs     ghi file .part, kiểm sha256, đổi tên, Mark-of-the-Web
  trust.rs     chứng chỉ của máy này, máy đã ghép đôi, mã ghép đôi
  tests.rs
```

Service chỉ chạy khi người dùng đã bật nhận hoặc đang mở màn hình (§7.1). Lúc nghe mà không có ai gửi thì nó chỉ chờ trên hai socket: không timer, không gói nào gửi theo nhịp (§8).

### 2.1 Crate mới

Hiện chưa có gì để làm server. Cần thêm:

| Crate | Để làm gì | Ghi chú |
|---|---|---|
| `hyper` 1 (chỉ `server`, `http1`) + `hyper-util` | Server HTTP | Không dùng `axum`: chỉ ~8 route, viết tay cho nhẹ |
| `tokio-rustls` | TLS cho server | `rustls` đã có (feature `ring`) |
| `rcgen` | Tạo chứng chỉ tự ký cho máy này | Một lần, giữ trong `state\` |
| `tokio` thêm feature `io-util`, `fs`, `macros` | Đọc ghi file theo khúc | |

`socket2` (multicast), `ring` (sha256), `tauri-plugin-dialog` (chọn file, chọn thư mục), `tauri-plugin-notification` đã có. Cần đo binary trước và sau (DESIGN.md §14), mục tiêu thêm dưới 1 MB.

### 2.2 Giao thức LocalSend: nguồn và giới hạn

- **Đặc tả**: [github.com/localsend/protocol](https://github.com/localsend/protocol) (bản v2; ví dụ trong đó ghi `version: "2.0"`). Repo này không có license (kiểm 2026-12-09), nên Glyx chỉ làm theo giao thức (route, trường JSON, cổng, địa chỉ multicast) chứ **không chép câu chữ hay ví dụ** của nó vào docs, comment hay test. Tài liệu này tóm tắt bằng lời của mình.
- **Code**: app LocalSend ([github.com/localsend/localsend](https://github.com/localsend/localsend)) dùng Apache-2.0. Glyx viết phần của mình từ đầu, bằng Rust, **không chép code** của app. Lỡ cần chép một đoạn nào thì phải thêm license và NOTICE của nó vào `THIRD_PARTY_NOTICES.md` trong cùng commit.
- **Tên**: được viết *"gửi được với LocalSend"*, *"tương thích LocalSend"* trong app, README và site. Không dùng logo của LocalSend, không đặt tên app giống nó, không viết như thể được LocalSend chứng nhận hay hợp tác.
- **Ghi nhận**: khi phát hành đợt 1, thêm vào `THIRD_PARTY_NOTICES.md` một dòng ghi rằng Glyx làm theo giao thức LocalSend, kèm link đặc tả, dù không chép gì.

## 3. Danh tính và tin cậy

### 3.1 Máy này

- **Tên**: mặc định là tên máy Windows, đổi được trong header. Đây là `alias` của LocalSend.
- **Chứng chỉ**: một cặp khoá và chứng chỉ tự ký (rcgen), tạo lần đầu bật, giữ trong `state\lan-drop\`. `fingerprint` = SHA-256 của chứng chỉ, đúng như LocalSend quy định ở chế độ HTTPS.
- Không gửi theo gì để nhận diện người dùng: không tên tài khoản, không id của sync.

### 3.2 Ba mức tin cậy

| Mức | Là ai | Được làm gì |
|---|---|---|
| **Lạ** | Mọi máy thấy được trong LAN | Gửi file tới: Glyx **luôn hỏi** người dùng. Tin nhắn từ máy lạ không nhận (§5.2). |
| **Đã ghép đôi** | Máy người dùng đã xác nhận bằng mã (§3.3) | Nhắn tin hai chiều. Gửi file thì vẫn hỏi, trừ khi bật *Tự nhận từ máy này*. |
| **Máy của mình** | Máy cùng nhóm sync (sync.md §4) | Như đã ghép đôi, ghép tự động (§3.4). |

Tin cậy bám vào **fingerprint của chứng chỉ**, không bám vào IP hay tên: IP đổi theo DHCP, tên ai cũng đặt được. Một máy đã ghép đôi mà đổi chứng chỉ thì hiện thành máy lạ, kèm cảnh báo *"Pixel của An" có khoá mới*.

### 3.3 Ghép đôi giữa hai máy Glyx

1. Máy A bấm *Ghép đôi* trên máy B trong danh sách.
2. Cả hai màn hình hiện **cùng một mã 6 số**, tính từ hai fingerprint và hai số ngẫu nhiên đổi qua kênh TLS (kiểu so mã SAS: kẻ chen giữa không làm cho hai bên ra cùng một mã được).
3. Người dùng thấy hai mã giống nhau thì bấm *Khớp* trên cả hai máy. Mỗi bên lưu fingerprint, tên và lúc ghép của bên kia.

Gỡ ghép đôi ở một bên là đủ: bên kia sẽ gặp lời từ chối và hiện lại thành máy lạ.

### 3.4 Máy cùng nhóm sync

Hai máy cùng nhóm sync đã tin nhau qua khoá Ed25519 của thiết bị (`svc/sync/crypto.rs`). Mỗi máy ký fingerprint chứng chỉ LAN của nó bằng khoá đó và đặt chữ ký vào một block của sync (lớp `device`, sync.md §6.1). Thấy một máy trong LAN có fingerprint khớp với chữ ký hợp lệ của một thành viên trong nhóm, Glyx ghép đôi tự động, không cần mã. Đợt 3 (§11); thiếu nó thì vẫn ghép đôi bằng mã.

## 4. Dò máy

Theo LocalSend v2, để điện thoại chạy LocalSend thấy được Glyx và ngược lại:

- **Khi bật, và khi mạng đổi** (adapter khác, IP khác, theo sự kiện của `svc/netwatch`): gửi một gói announce tới `224.0.0.167:53317` với `alias`, `version: "2.0"`, `deviceModel`, `deviceType: "desktop"`, `fingerprint`, `port`, `protocol: "https"`, `download`, `announce: true`.
- **Nghe nhóm multicast**: gặp announce của máy khác thì trả lời bằng `POST /api/localsend/v2/register` tới máy đó (dự phòng: trả bằng UDP với `announce: false`). Gói có fingerprint của chính mình thì bỏ qua.
- **Khi người dùng bấm *Tìm lại*** (và multicast không thấy ai sau vài giây): gửi `/register` tới từng địa chỉ của /24, như LocalSend làm khi multicast bị chặn. Đây là quét LAN, nên chỉ làm khi người dùng bấm, giống nút Quét lại của app Mạng (network-app.md §4.3).

Máy thấy được giữ trong bộ nhớ, không ghi xuống đĩa trừ máy đã ghép đôi. Không gói nào gửi theo nhịp: máy mới vào mạng tự announce, Glyx trả lời nó.

## 5. Truyền

### 5.1 File (LocalSend v2, chiều upload)

**Nhận** (Glyx là server):

| Route | Làm gì |
|---|---|
| `POST /api/localsend/v2/prepare-upload` | Nhận danh sách file (`id`, `fileName`, `size`, `fileType`, `sha256?`, `preview?`). Máy lạ: hỏi người dùng (thông báo có *Nhận* / *Từ chối*, và trong màn hình nếu đang mở), chờ tối đa 60 s. Đồng ý: trả `sessionId` và một `token` cho mỗi file. Từ chối: `403`. Đang có phiên khác với máy này: `409`. Quá nhiều lời hỏi: `429`. |
| `POST /api/localsend/v2/upload?sessionId=&fileId=&token=` | Thân là nội dung file. Ghi thẳng vào file `.part` theo khúc, không giữ trong RAM. Sai token hay sai IP của phiên: `403`. Có `sha256` mà không khớp: `422`, xoá `.part`. |
| `POST /api/localsend/v2/cancel?sessionId=` | Dừng, xoá các `.part` của phiên. |

**Gửi** (Glyx là client): `prepare-upload` tới máy kia, rồi `upload` từng file (tối đa 3 file song song), đọc file theo khúc từ đĩa. Tiến độ đẩy tới trang. Glyx luôn gửi `sha256` để bên nhận kiểm được.

**Lưu file nhận** (`store.rs`):

- Thư mục mặc định `Downloads\Glyx`, đổi được trong option của app.
- **Tên file không tin được**: bỏ mọi phần đường dẫn (`..`, `\`, `/`, ổ đĩa), ký tự Windows cấm, tên thiết bị (`CON`, `NUL`…), khoảng trắng và dấu chấm ở cuối; dài quá thì cắt. Trùng tên thì thêm ` (2)`, không bao giờ ghi đè.
- Kiểm chỗ trống của ổ trước khi đồng ý; không đủ thì báo người dùng thay vì nhận dở.
- Xong thì đổi `.part` thành tên thật và gắn **Mark-of-the-Web** (`Zone.Identifier`, `ZoneId=3`), để Windows và SmartScreen xử file tải từ máy khác như file tải từ Internet.
- Glyx không tự mở file nhận được. *Mở* là một cú click của người dùng.

### 5.2 Tin nhắn

LocalSend v2 không có tin nhắn trong spec. Vì vậy:

- **Giữa hai máy Glyx đã ghép đôi**: một route riêng của Glyx trên cùng server, `POST /api/glyx/v1/message`, thân `{ id, text, at, replyTo? }`, chỉ nhận từ fingerprint đã ghép đôi (máy lạ: `403`). Thân tối đa 64 KB. Đã nhận thì trả `204`; bên gửi đánh dấu *Đã tới*. Máy kia offline thì tin nằm chờ ở bên gửi và đi khi thấy lại máy đó (tối đa 7 ngày).
- **Tới máy LocalSend**: gửi chữ như một file `text/plain` có `preview` là đoạn chữ, theo cách app LocalSend đang gửi chữ. *Cần kiểm với app LocalSend thật* trước khi chốt: spec không nói rõ, chỉ có trường `preview`.
- **Nhận chữ từ LocalSend** (một file `text/plain` nhỏ có `preview`): hiện thành tin nhắn trong khung chat thay vì một file, sau khi người dùng đã đồng ý nhận như mọi file từ máy lạ.

Chữ không bao giờ được hiện như HTML: trang vẽ bằng `textContent`; link chỉ là link khi người dùng bấm, và mở bằng `host.openUrl`.

### 5.3 Chia sẻ bằng link (LocalSend v2, chiều download)

Cho người không cài gì: người dùng chọn file, Glyx mở phiên download và hiện QR (dùng lại `qr.js` của app Mạng) cùng link `http://<ip>:<port>`. Trình duyệt bên kia mở trang tải nhỏ do Glyx phục vụ, gọi `POST /api/localsend/v2/prepare-download` rồi `GET /api/localsend/v2/download?sessionId=&fileId=`.

- **HTTP thường**, không TLS: trình duyệt không chấp nhận chứng chỉ tự ký. Vì thế phiên download có **PIN 6 số mặc định** (`?pin=`), hiện cạnh QR, và tự tắt sau 15 phút hay khi người dùng bấm *Dừng chia sẻ*.
- Chỉ những file đã chọn, chỉ trong phiên đó. Server HTTP này là một cổng riêng, chỉ mở trong lúc chia sẻ.

## 6. Trang và SDK

### 6.1 `host.drop.*`

Chỉ cho app đi kèm Glyx, như `netinfo` (`perm::check_drop` theo kiểu `check_netinfo`): app này mở cổng và nhận file vào đĩa, không mở cho gói người dùng cài. Nằm ngoài `glyx-sdk.d.ts` (INTERNAL trong `test/sdk/contract.test.mjs`).

| Lệnh | Đối số | Trả / làm |
|---|---|---|
| `drop.status` | | bật hay tắt, lý do không nghe (mạng Public, cổng bận, tường lửa), tên máy, fingerprint ngắn |
| `drop.setup` | `{ receive: "off" \| "open" \| "always", name?, folder? }` | §7.1 |
| `drop.peers` | `{ rescan? }` | máy đã ghép đôi và máy gần đây; `rescan: true` mới quét /24 (§4) |
| `drop.pick` | `{ folder? }` | hộp chọn file của Windows; trả `[{ ref, name, size }]`. Trang không bao giờ thấy đường dẫn, chỉ `ref` |
| `drop.send` | `{ peer, refs }` | mở phiên gửi; trả `transferId` |
| `drop.message` | `{ peer, text }` | gửi tin (§5.2) |
| `drop.answer` | `{ transferId, accept }` | trả lời một lời hỏi nhận file |
| `drop.cancel` | `{ transferId }` | |
| `drop.pair` / `drop.confirmPair` / `drop.unpair` | | §3.3 |
| `drop.share` / `drop.stopShare` | `{ refs }` | §5.3; trả link, PIN |
| `drop.open` | `{ fileId, reveal? }` | mở file nhận được, hay hiện nó trong Explorer |

Host **đẩy** sự kiện (`drop.onEvent`): máy xuất hiện hay mất, lời hỏi nhận file, tiến độ (tối đa 4 lần mỗi giây mỗi phiên), xong, lỗi, tin nhắn tới.

### 6.2 Thả file

`onDrop` hôm nay chỉ nhận `url` và `text`. Thêm kind `file`: shell nghe sự kiện kéo thả của Tauri trên cửa sổ, đổi mỗi đường dẫn thành một `ref` ở host (như `drop.pick`), và trao cho trang `{ kind: "file", files: [{ ref, name, size }], target }`. Trang của plugin vẫn không thấy đường dẫn. Mở cho mọi plugin thì cần quyết riêng; đợt đầu chỉ app này dùng được.

### 6.3 Dữ liệu của trang

| Bảng | Trường | `sync` |
|---|---|---|
| `messages` | `peer` (fingerprint), `dir` (in/out), `text`, `at`, `state` (chờ, đã tới, lỗi) | `local` |
| `transfers` | `peer`, `dir`, `name`, `size`, `fileId` (của host), `at`, `state` | `local` |

`local`: lịch sử của máy nào ở máy đó, không đi qua sync. File nhận được không nằm trong dữ liệu của Glyx, chỉ có tên và chỗ của nó.

## 7. An toàn và riêng tư

### 7.1 Khi nào nghe

Công tắc *Cho máy khác gửi tới* có ba mức:

| Mức | Nghe khi | Mặc định |
|---|---|---|
| `off` | Không bao giờ. Vẫn gửi đi được: dò máy chỉ trong lúc màn hình mở, không mở cổng | ✓ |
| `open` | Trong lúc màn hình của app đang mở | |
| `always` | Suốt lúc Glyx chạy, cả khi ẩn xuống tray; lời hỏi nhận file thành thông báo của Windows | |

Tray có mục *Nhận file: bật/tắt* để tắt nhanh.

### 7.2 Chỉ mạng private

- Nghe trên địa chỉ của adapter có route mặc định, **không** `0.0.0.0` hay mọi adapter (VPN, Hyper-V, WSL không được mở theo).
- Mạng mà Windows xếp là **Public** (Wi-Fi quán cà phê, sân bay) thì không nghe, và màn hình nói vì sao, kèm link mở cài đặt mạng của Windows. Người dùng có thể cho phép một mạng cụ thể (nhớ theo tên Wi-Fi hay gateway MAC), không cho phép mọi mạng Public một lần.
- Server từ chối kết nối từ địa chỉ không thuộc subnet của adapter đó.

### 7.3 Tường lửa

Lần đầu mở cổng, Windows Defender Firewall sẽ hỏi. Glyx nói trước trong màn hình (*Windows sẽ hỏi cho phép Glyx nhận kết nối trên mạng riêng*), và chỉ nên tick *Private networks*. Bộ cài không tự thêm luật tường lửa: người dùng chưa bật thì không có cổng nào mở.

### 7.4 Chống lạm dụng

- Lời hỏi nhận file từ một máy lạ: tối đa 1 lời hỏi đang chờ mỗi máy, 5 mỗi phút cho tất cả; quá thì `429` và không làm phiền người dùng.
- *Chặn máy này* trên một lời hỏi: nhớ fingerprint, từ đó `403` không hỏi.
- Giới hạn thân request của mọi route JSON (64 KB), số file mỗi phiên (1000), số kết nối đồng thời.
- Không có route nào liệt kê file của máy này ngoài phiên chia sẻ người dùng tự mở (§5.3).

### 7.5 PRIVACY.md

Thêm một mục: khi bật, máy này phát tên và loại máy trong LAN; gửi gì và tới đâu; file nhận được nằm ở đâu; không có gì đi ra Internet.

## 8. Ngân sách

| Lúc | Tốn |
|---|---|
| `off`, màn hình đóng | Không thread, không socket |
| Đang nghe, không ai gửi | Hai socket chờ (UDP multicast, TCP); không timer. Đo RAM và CPU bằng cách app Mạng đo chi phí nền (network-app.md §3.6) và hiện ở chân màn hình |
| Đang truyền | Đọc ghi theo khúc 256 KB; RAM không tăng theo cỡ file |

## 9. Test

- `proto.rs`: JSON vào ra khớp ví dụ của spec LocalSend; tên file độc (`..\..\x`, `CON.txt`, `a:b`, 300 ký tự); mã ghép đôi ra giống nhau ở hai bên, khác khi một fingerprint đổi.
- `tests.rs`: hai service trong cùng một process trên loopback: dò thấy nhau, ghép đôi, gửi file 0 byte, 1 byte, 200 MB (RAM phẳng), sha256 sai (`422`), huỷ giữa chừng (không còn `.part`), máy lạ nhắn tin (`403`), quá nhiều lời hỏi (`429`).
- Tay: Glyx ↔ app LocalSend trên Android và iOS, Glyx ↔ Glyx trên hai máy thật, chia sẻ bằng link với điện thoại không cài gì, mạng Public, tường lửa lần đầu.

## 10. Bluetooth: không làm

- Gửi file qua Bluetooth trên Windows là OBEX Object Push: chậm (thường dưới 200 KB/s), phải ghép đôi Bluetooth trước, iPhone không hỗ trợ.
- Bluetooth LE chỉ hợp tin nhắn ngắn, không hợp file, và cần một tầng WinRT riêng.
- Trường hợp không có chung Wi-Fi mà vẫn cần gửi thì hiếm. Nếu cần sau này, hướng đáng xem là Wi-Fi Direct hay điểm phát của Windows chứ không phải Bluetooth.

## 11. Thứ tự làm

| Đợt | Gồm | Xong khi |
|---|---|---|
| 1 | Server HTTPS, dò máy, nhận và gửi file theo LocalSend; mức `off` và `open`; màn hình danh sách và hàng truyền; lưu file an toàn (§5.1) | Gửi qua lại được với app LocalSend trên điện thoại |
| 2 | Ghép đôi bằng mã, tin nhắn Glyx ↔ Glyx, chữ ↔ LocalSend; khung chat; bảng `messages` | Hai máy Glyx chat và gửi file trong một khung |
| 3 | Mức `always`, thông báo có nút, tray, pill, thẻ, thả file (§6.2), lệnh `send`; ghép tự động máy cùng nhóm sync (§3.4) | Nhận được khi app ẩn ở tray |
| 4 | Chia sẻ bằng link và QR (§5.3) | Điện thoại không cài gì tải được file |

## 12. Câu hỏi để chốt

1. Tên app: *Gửi nhanh*, *LAN Drop*, hay gộp vào app Mạng thành một tab? (Đề xuất: app riêng; Mạng là để xem mạng, đây là để dùng mạng.)
2. Mặc định `off` hay `open`? `open` thì người dùng mở app là nhận được ngay, nhưng mở app cũng là mở cổng mà không ai bấm gì.
3. Port: dùng đúng 53317 của LocalSend (cần để điện thoại thấy và gọi tới) hay chỉ để nó làm mặc định và cho đổi?
4. Lịch sử chat có cần đi theo sync giữa các máy của mình không? (Đề xuất: không.)
5. Mở `onDrop` kind `file` cho mọi plugin, hay chỉ app này?
