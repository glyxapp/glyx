# Gửi trong LAN (chat và gửi file giữa các máy cùng mạng)

> Trạng thái: **Đã làm đợt 1 tới 4 và phần đợt 3 còn để lại (2026-12-10); file, tin nhắn và chia sẻ bằng link đã thử với điện thoại** (2026-12-09). Đợt 1: `svc/lan_drop/` (LocalSend v2: dò máy, nhận và gửi file, chứng chỉ, lưu file an toàn), `access.rs` (quyền đã cho và nhật ký), `host.lan.*` cho mọi plugin có `permissions.lan`, Settings › Mạng nội bộ, `plugins/glyx.drop`; file đi được cả hai chiều với LocalSend trên điện thoại (điện thoại đòi chứng chỉ của máy gửi: Glyx đưa chứng chỉ của mình). Đợt 2: `svc/lan_drop/chat.rs` (ghép đôi bằng mã 6 số, tin nhắn, hàng chờ, chữ tới và từ LocalSend), `lan.pair`, `lan.unpair`, `lan.send`, `lan.inbox` cùng sự kiện `message` và `sent`, và `glyx.drop` thành khung chat: danh sách máy bên trái, cuộc trò chuyện gồm tin nhắn và file bên phải, lưu trong state `chat:<máy>`. Đã thử: gửi chữ tới một máy LocalSend trong app; ghép đôi và nhắn tin giữa hai Glyx mới thử bằng test loopback, chưa thử trên hai máy thật. Server xin chứng chỉ của mọi máy (không bắt buộc): lời gọi tới route của Glyx được tính là từ chứng chỉ đó, không bao giờ theo nội dung body. Đợt 3: ở mức `always` vẫn nhận khi Glyx ẩn xuống khay (đã thử); tin nhắn cho app có sẵn và file nhận xong thành thông báo Windows khi không có cửa sổ Glyx nào ở trước (`Config::news`); khay có *Nhận trong mạng nội bộ* (`always` ↔ `off`, khớp với Settings); glance của thẻ (đang chuyển file, nếu không thì số tin chưa đọc) làm pill được; lệnh `send` trong bảng lệnh ("LAPTOP-HOA: đang tới") nhắn tới một máy. **Chưa làm trong đợt 3:** nút trên thông báo (plugin thông báo của Tauri không có nút trên Windows: lời hỏi vẫn là hộp thoại của host), thả file (§6.8: WebView2 không cho trang đường dẫn, và kéo thả của cửa sổ đang tắt để trang nhận link và chữ), ghép đôi trong nhóm đồng bộ (§3.4), tuỳ chọn `view` của thẻ. Đợt 4: `svc/lan_drop/share.rs`, *Chia sẻ bằng link* (`lan.share`, `lan.shareStatus`, `lan.shareStop`): cổng HTTP riêng (53318, cổng khác nếu bận) mở 15 phút, trang của host không có script, PIN 6 số nằm trong link của QR (sai 10 lần thì đóng), có cả `prepare-download` và `download` của LocalSend; QR dùng bản chép `qr.js` của app Mạng. PRIVACY.md đã nói những gì đi trong LAN (§7.5). Thêm (2026-12-10): file thả vào app (§6.8) đi bằng `lan.sendFiles` (trang chuyển byte cho host từng phần 2 MB, `lan.stage`/`stageChunk`/`sendStaged`, tối đa 2 GB một lúc, để tạm trong `state\lan-drop\staged\` tới khi chuyển xong) và Glyx hỏi bằng hộp thoại của chính nó, vì không phải hộp chọn file của Windows chọn chúng; máy cùng một nhóm sync ghép đôi không cần mã (§3.4), mỗi bên chứng minh có khoá LAN của nhóm (lấy từ thế hệ khoá mới nhất, HMAC gắn với cả hai chứng chỉ, `/api/glyx/v1/pair/group`); file đã nhận được nhớ trong `chat.json` (mở lại được sau khi khởi động lại), cùng lịch sử ghép đôi; Settings › Mạng nội bộ có danh sách máy đã ghép (Huỷ ghép đôi), máy bị chặn (Bỏ chặn), máy đang trong mạng (Chặn) và lịch sử ghép đôi; `glyx.drop` có *Tất cả tệp* của mọi máy. Vẫn chưa: nút trên thông báo, tuỳ chọn `view` của thẻ. Khác thiết kế: sự kiện tới trang bằng một lời gọi chờ dài (`lan.wait`, SDK bọc thành `lan.on`) thay vì host đẩy; ở mức `off` vẫn mở socket UDP multicast để dò máy (không có cổng TCP); lời hỏi nhận file là hộp thoại của Windows do host mở. **Chưa làm trong đợt 1:** ô chọn từng phạm vi trong hộp thoại cài plugin (§6.3; hôm nay bật hết, tắt trong Settings), chặn và bỏ chặn máy trong Settings (host đã có danh sách `blocked`), thả file (§6.8), cho phép một mạng Public cụ thể (§7.2). · Code dự kiến: `src-tauri/src/svc/lan_drop/`, `src-tauri/src/bridge/lan.rs`, `src-tauri/src/access.rs`, `plugins/glyx.drop/`. · Liên quan: [network-app.md](network-app.md) (mini app có sẵn cùng kiểu, QR, quét LAN), [extension-kinds.md](extension-kinds.md) §3 (mini app), §5 (`services`), [sync.md](sync.md) §4.5 (khoá thiết bị), [notification-inbox.md](notification-inbox.md), [DESIGN.md](DESIGN.md) §4 (quyền), §14 (ngân sách hiệu năng), [PRIVACY.md](../PRIVACY.md).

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
        │ host.lan.*  (API công khai của SDK, quyền `lan`, §6)
src-tauri/src/bridge/lan.rs ── src-tauri/src/access.rs  (quyền đã cho, nhật ký)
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

Fingerprint không phải bí mật: nó có trong mọi announce và `register` một máy gửi, và ai trong mạng cũng viết được nó vào gói của mình. Nên một lời announce không bao giờ biến một máy đã biết qua HTTPS thành máy được gọi qua HTTP thường (nơi không kiểm chứng chỉ), và một máy mà máy này tin (đã ghép đôi, hoặc có trong `textsFrom`/`filesFrom`) chỉ được gọi qua HTTPS có kiểm chứng chỉ, dù mục của nó ghi gì (node.rs `add_peer`, `to`). Một địa chỉ khác được announce cho nó chỉ làm lần kết nối sau thất bại, như khi máy thật vắng mặt: thứ đang chờ gửi cho nó vẫn chờ.

### 3.3 Ghép đôi giữa hai máy Glyx

1. Máy A bấm *Ghép đôi* trên máy B trong danh sách.
2. Cả hai màn hình hiện **cùng một mã 6 số**, tính từ hai fingerprint và hai số ngẫu nhiên đổi qua kênh TLS (kiểu so mã SAS: kẻ chen giữa không làm cho hai bên ra cùng một mã được).
3. Người dùng thấy hai mã giống nhau thì bấm *Khớp* trên cả hai máy. Mỗi bên lưu fingerprint, tên và lúc ghép của bên kia. Bên được hỏi lưu ngay khi người dùng của nó bấm *Khớp*; nếu sau đó người dùng bên hỏi huỷ, hoặc để hết hai phút, bên hỏi báo lại (`POST /api/glyx/v1/pair/undo`, theo chứng chỉ của nó) và bên được hỏi bỏ đi, nên không bên nào giữ bên kia. Glyx cũ hơn route này thì vẫn giữ cái đã lưu.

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
| `POST /api/localsend/v2/prepare-upload` | Nhận danh sách file (`id`, `fileName`, `size`, `fileType`, `sha256?`, `preview?`). Máy lạ: hỏi người dùng (thông báo có *Nhận* / *Từ chối*, và trong màn hình nếu đang mở), chờ tối đa 60 s. Đồng ý: trả `sessionId` và một `token` cho mỗi file. Từ chối: `403`. Đang có phiên khác với máy này: `409`. Quá nhiều lời hỏi: `429`. Tối đa 3 câu hỏi loại này trên màn hình cùng lúc (và 3 câu hỏi ghép đôi): một hộp thoại giữ chỗ tới khi được trả lời hay đóng, dù lượt chờ nó đã hết, và lời hỏi thêm bị từ chối. Bấm *Nhận* trên hộp thoại không còn ai chờ thì được báo rõ. |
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

- **Giữa hai máy Glyx đã ghép đôi**: một route riêng của Glyx trên cùng server, `POST /api/glyx/v1/message`, thân `{ plugin, id, data, at }`, chỉ nhận từ fingerprint đã ghép đôi (máy lạ: `403`) và chỉ trao cho plugin cùng id ở máy này nếu nó có phạm vi `messages` với máy đó (§6.3; không thì `404`). Tin của `glyx.drop` là `{ text, replyTo? }`. Thân tối đa 64 KB. Đã nhận thì trả `204`; bên gửi đánh dấu *Đã tới*. Máy kia offline thì tin nằm chờ ở bên gửi và đi khi thấy lại máy đó (tối đa 7 ngày).
- **Tới máy LocalSend**: gửi chữ như một file `text/plain` có `preview` là đoạn chữ, theo cách app LocalSend đang gửi chữ. *Cần kiểm với app LocalSend thật* trước khi chốt: spec không nói rõ, chỉ có trường `preview`.
- **Nhận chữ từ LocalSend** (một file `text/plain` nhỏ có `preview`): hiện thành tin nhắn trong khung chat thay vì một file, sau khi người dùng đã đồng ý nhận như mọi file từ máy lạ.
- **Luôn nhận từ máy này** (2026-12-15): khi máy gửi chữ trình chứng chỉ TLS đúng với fingerprint nó khai (`who` = `info.fingerprint`, node.rs), hộp thoại có thêm nút *Luôn nhận từ máy này*. Chọn nút đó thì fingerprint vào `lanDrop.textsFrom`, và từ đó chữ của máy ấy vào thẳng khung chat, không hỏi; khi không có cửa sổ Glyx nào ở trước thì thành thông báo Windows (`News::Message`). Máy không trình chứng chỉ, hay trình chứng chỉ khác với fingerprint nó khai, thì không được mời: fingerprint trong body ai cũng khai được. Tệp cũng vậy: hộp thoại nhận tệp có nút đó cho máy đã chứng minh, lưu vào `lanDrop.filesFrom`; tệp của máy ấy được nhận luôn, vẫn kiểm chỗ trống, kiểm sha256 và gắn Mark-of-the-Web, xong thì có thông báo như mọi lần nhận. Fingerprint được chuẩn hoá về chữ thường khi đọc (`Info::cleaned`): LocalSend viết bằng chữ hoa, chứng chỉ ra chữ thường. Settings › Mạng nội bộ có mục *Nhận không hỏi*, mỗi máy ghi là tin nhắn, tệp hay cả hai; nút *Hỏi lại* gỡ cả hai (`lan_ask_again`). Log ghi mỗi yêu cầu LAN, kèm *with a certificate* khi máy gửi trình chứng chỉ.

Chữ không bao giờ được hiện như HTML: trang vẽ bằng `textContent`; link chỉ là link khi người dùng bấm, và mở bằng `host.openUrl`.

### 5.3 Chia sẻ bằng link (LocalSend v2, chiều download)

Cho người không cài gì: người dùng chọn file, Glyx mở phiên download và hiện QR (dùng lại `qr.js` của app Mạng) cùng link `http://<ip>:<port>`. Trình duyệt bên kia mở trang tải nhỏ do Glyx phục vụ, gọi `POST /api/localsend/v2/prepare-download` rồi `GET /api/localsend/v2/download?sessionId=&fileId=`.

- **HTTP thường**, không TLS: trình duyệt không chấp nhận chứng chỉ tự ký. Vì thế phiên download có **PIN 6 số mặc định** (`?pin=`), hiện cạnh QR, và tự tắt sau 15 phút hay khi người dùng bấm *Dừng chia sẻ*, lúc đó lượt tải đang chạy cũng bị cắt.
- Chỉ những file đã chọn, chỉ trong phiên đó. Server HTTP này là một cổng riêng, chỉ mở trong lúc chia sẻ.

## 6. SDK: `host.lan.*`, quyền `lan`, nhật ký truy cập

Đổi từ bản đầu (2026-12-09): đây là **API công khai của SDK**, không chỉ cho app có sẵn. Gói người dùng cài cũng dùng được, với điều kiện host và shell giữ mọi phần nguy hiểm, người dùng thấy từng phạm vi quyền đã cho, rút lại được từng phạm vi, và xem được plugin đã làm gì. `glyx.drop` chỉ là plugin đầu tiên dùng API này.

### 6.1 Ai giữ gì

| Host và shell giữ (plugin không đụng được) | Plugin làm qua `host.lan.*` |
|---|---|
| Bật, tắt việc nghe; chỉ mạng private; cổng; chứng chỉ | Xem máy gần đây và máy đã ghép đôi |
| **Lời hỏi nhận file** và **mã ghép đôi**, do shell vẽ: plugin không bấm *Nhận* hay *Khớp* thay người dùng được | Xin gửi file: shell mở hộp chọn file, plugin chỉ nhận `ref`, không thấy đường dẫn |
| Thư mục lưu, làm sạch tên, Mark-of-the-Web | Gửi và nhận tin trên **kênh riêng của plugin** với máy đã ghép đôi |
| Ghép đôi, gỡ ghép đôi, chặn máy | Nghe sự kiện: máy đến, máy đi, tiến độ, tin tới, file đã nhận |
| Quyền của từng plugin, nhật ký truy cập (§6.4, §6.5) | |

Không có lời gọi nào để plugin bật nghe, đổi chỗ lưu, ghép đôi hay đồng ý nhận file. Những việc đó nằm trong Settings › Quyền › Mạng nội bộ (§6.6) và trong hộp thoại của shell. Plugin chỉ **xin** được (2026-12-15): `lan.askReceive()` từ một cú bấm mở hộp thoại của Glyx (*Khi app đang mở* / *Luôn luôn* / *Không*), và chỉ câu trả lời của người dùng bật nghe. `glyx.drop` có nút *Cho máy khác gửi tới…* cạnh dòng trạng thái, thành *Dừng nhận* khi đang nhận. Quyền đã bị tắt thì xin lại bằng `host.permissions.request` (DESIGN.md §4.3).

### 6.2 Phạm vi quyền (`permissions.lan`)

Manifest khai một danh sách phạm vi, không phải một công tắc chung:

```json
"permissions": { "lan": ["peers", "messages", "files"] }
```

| Phạm vi | Cho phép | Hộp thoại cài plugin nói |
|---|---|---|
| `peers` | Danh sách máy: tên, loại, đã ghép đôi chưa, đang online không. **Không có IP, MAC hay fingerprint**: mỗi máy là một id mờ, khác nhau theo từng plugin, để hai plugin không đối chiếu được | Xem tên các máy gần đây trong mạng nội bộ |
| `messages` | Gửi và nhận dữ liệu JSON (tối đa 64 KB một tin) với **cùng plugin đó** trên máy đã ghép đôi. Cần `peers` | Nhắn tin với chính nó trên máy đã ghép đôi |
| `files` | Xin gửi file người dùng chọn; nghe file đã nhận (tên, cỡ, từ máy nào) và mở nó. Cần `peers` | Gửi file bạn chọn tới máy khác, và thấy file bạn đã nhận |

Một phạm vi không khai trong manifest thì không bao giờ có. Phạm vi lạ thì báo cho tác giả, không cho (như `unknown` của `Permissions` hôm nay).

### 6.3 Quyền người dùng cho, tường minh

Hôm nay quyền của plugin là tất cả hoặc không: đồng ý lúc cài là có hết. Với `lan`, Glyx giữ **quyền đã cho** của từng plugin, tách khỏi manifest, ở `state\access.json` của máy này (không đi theo sync: mỗi máy tự quyết):

```json
{ "glyx.drop": { "lan": { "peers": true, "messages": true, "files": true, "devices": "paired" } },
  "acme.todo": { "lan": { "peers": true, "messages": false, "devices": ["k3f9…", "a01c…"] } } }
```

- **Lúc cài** (hay lúc cập nhật thêm phạm vi): mỗi phạm vi là một dòng có ô đánh dấu trong hộp thoại cài, mặc định đã đánh dấu. Bỏ một dòng là không cho phạm vi đó, mà vẫn cài.
- **`devices`**: `"paired"` (mọi máy đã ghép đôi, mặc định) hay một danh sách máy cụ thể. Một máy ngoài danh sách thì không có trong `peers()` của plugin đó, và tin tới từ máy đó cũng không được trao.
- **Bản cập nhật xin thêm phạm vi** thì hỏi lại, chỉ hỏi phạm vi mới. Phạm vi người dùng đã tắt thì cập nhật không bật lại.
- **Rút quyền có hiệu lực ngay**: lời gọi đang chờ bị huỷ, lời gọi sau trả `DENIED` với `reason: "revoked"`, để plugin nói đúng với người dùng thay vì báo lỗi chung.
- Gỡ plugin thì xoá quyền đã cho của nó.

Cơ chế này viết chung (`src-tauri/src/access.rs`), không riêng cho `lan`: đợt này chỉ `lan` dùng nó. Đưa các quyền nhạy cảm khác vào sau (`net.lan`, `clipboard`, `media`, `keys`, `commands`) là việc riêng, ghi ở §11.

### 6.4 Nhật ký truy cập

Mỗi việc một plugin làm qua `lan` được ghi lại, để người dùng xem được plugin nào đã làm gì, với máy nào, lúc nào:

| Ghi | Ví dụ |
|---|---|
| Xem danh sách máy | `acme.todo` xem danh sách máy, 14:02 (gộp: 37 lần từ 13:10) |
| Gửi tin, nhận tin | `acme.todo` gửi 3 tin tới *Laptop của An* (cỡ, không có nội dung) |
| Xin gửi file, kết quả | `glyx.drop` xin gửi *báo cáo.pdf* (2,1 MB) tới *Pixel của An*: người dùng chọn, đã tới |
| Bị từ chối | `acme.todo` gửi tin tới một máy không được phép: từ chối |
| Quyền đổi | Người dùng tắt `messages` của `acme.todo` |

- **Không ghi nội dung**: không có chữ của tin, không có nội dung file; chỉ loại việc, máy, cỡ, kết quả.
- **Gộp**: cùng plugin, cùng việc, cùng máy, cùng kết quả trong 10 phút là một dòng có đếm, để việc hỏi danh sách máy mỗi vài giây không làm đầy nhật ký.
- **Giữ 30 ngày**, tối đa 5000 dòng, ở `state\access-log.jsonl` của máy này. Có nút *Xoá nhật ký*. File được ghi lại trọn sau mỗi 10.000 dòng thêm vào, nên một plugin gọi lặp không làm nó phình ra; những gì một lệnh gọi nêu tên được giữ ngắn (tên 64 ký tự, chữ 200), và lệnh gọi một thứ manifest chưa từng khai báo thì không ghi.
- Host ghi, không phải plugin: plugin không đọc, không sửa, không tắt được nhật ký.

### 6.5 Màn hình quyền và nhật ký

Settings có một nhóm **Quyền** riêng trong danh sách bên trái (`src/access-settings.js`), cùng dữ liệu (`access_cmd.rs`):

- **Mạng nội bộ** (§6.6), thêm phần *Thiết bị trong mạng* (trước 2026-12-15 là *Thiết bị theo địa chỉ*): công tắc `net.lan` của từng plugin.
- **Bàn phím** (`keys`), **Nội dung đang phát** (`media`), **Bộ nhớ tạm** (`clipboard`), **Lệnh** (`commands`, từng lệnh một công tắc): mỗi trang liệt kê plugin xin quyền đó, công tắc của từng plugin, và hoạt động của loại quyền đó.
- **Theo plugin**: chọn một plugin, thấy mọi quyền của nó: những quyền tắt được (công tắc), những quyền đi kèm plugin (chỉ gỡ plugin mới bỏ được: `storage`, các host trong `net`, `notify`…), và hoạt động riêng của nó, có *Xoá nhật ký*. Trang cài đặt của widget có nút *Tắt bớt…* mở thẳng tới đây.

Tắt một quyền thì lời gọi sau trả `REVOKED` và được ghi vào nhật ký; tắt `keys` của plugin cuối cùng còn đếm phím thì Glyx thôi nghe bàn phím. *Máy được phép* nằm trong chi tiết plugin của bảng Tổng quan, với plugin xin `lan`: *Mọi máy*, hay *Chỉ các máy được chọn* (bắt đầu với các máy đã ghép đôi). Máy không được phép thì không có trong `peers()`, không gửi hay nhắn tới được, lượt truyền và tệp nhận từ nó không hiện, và tin từ nó bị bỏ, có ghi nhật ký. Huỷ ghép đôi hay chặn một máy thì nó rời mọi danh sách.

### 6.6 Settings › Quyền › Mạng nội bộ

Một tab của Settings › Quyền từ 2026-12-15 (docs/settings.md §7.2), trước đó là một trang riêng.

Phần của shell, plugin không vẽ được:

- *Cho máy khác gửi tới*: `off` / `open` / `always` (§7.1); tên máy này; thư mục lưu.
- Máy đã ghép đôi (gỡ), máy đã chặn (bỏ chặn), nút *Ghép đôi với máy khác* (§3.3).
- Plugin có quyền `lan` (mở trang quyền §6.5), và *Hoạt động* (§6.4).

### 6.7 Các lời gọi

Kiểu đầy đủ ở `glyx-sdk.d.ts`; `supports("lan")`. Mọi lời gọi kiểm phạm vi đã cho (§6.3) trước khi làm, và ghi nhật ký (§6.4).

| Lời gọi | Phạm vi | Làm gì |
|---|---|---|
| `lan.status()` | bất kỳ | `{ receiving, network: "private" \| "public" \| "none", name }`; không có IP |
| `lan.peers()` | `peers` | `[{ id, name, kind, paired, online }]`, chỉ các máy được phép |
| `lan.pickAndSend(peer, { multiple? })` | `files` | Shell mở hộp chọn file, rồi gửi. Cần cú click của người dùng (`NO_GESTURE` nếu không). Trả `transferId` |
| `lan.pair(peer)` | `messages` | Ghép đôi với một máy Glyx đang thấy; hai người so mã trong hộp thoại của chính Glyx. Cần một cú bấm. `{ paired }` |
| `lan.unpair(peer)` | `messages` | Máy này quên máy kia; máy kia sau đó từ chối tin nhắn của nó. Cần một cú bấm |
| `lan.send(peer, data)` | `messages` | Gửi JSON tới cùng plugin trên một máy Glyx đã ghép đôi, hoặc `{ text }` tới máy LocalSend; trả khi máy kia nhận (`delivered`) hay xếp chờ (`queued`, rồi có sự kiện `sent`) |
| `lan.inbox()` | `messages` | Các tin nhắn đã tới cho plugin này, lấy ra luôn: trang tự giữ (không được trao lần hai) |
| `lan.askReceive()` | bất kỳ | Xin cho máy khác gửi tới: Glyx hỏi bằng hộp thoại của nó (`open`, `always` hay không); trả `{ receive }`. Đang nhận thì không hỏi. Cần cú bấm; mạng Public: `OFFLINE` |
| `lan.stopReceiving()` | bất kỳ | Thôi nhận (`off`), vẫn gửi đi được; không hỏi. Cần cú bấm |
| `lan.cancel(transferId)` | `files` | |
| `lan.open(fileId, { reveal? })` | `files` | Mở file đã nhận, hay hiện trong Explorer; cần cú click. File Windows sẽ chạy (`.exe`, `.msi`, `.bat`, `.ps1`, `.js`, `.lnk`, `.iso`…, bridge/lan.rs `RUNS`) luôn chỉ được hiện trong Explorer, để người dùng tự mở |
| `lan.preview(fileId)` | `files` | Ảnh đã nhận (JPEG, PNG, GIF, WebP, BMP theo byte đầu, tối đa 8 MB): `{ type, data }` base64 để làm địa chỉ `data:`; tệp khác thì `null`. Không có đường dẫn. `glyx.drop` hiện tối đa 4 ảnh trong khối tệp, bấm vào là mở |
| `lan.on(event, cb)` | theo sự kiện | `peers`, `transfer` (tiến độ, xong, lỗi), `message` (`{ from, data, at }`), `received` (file) |

Host **đẩy** sự kiện tới trang đang mở. Plugin không mở thì tin tới chờ ở host tối đa 7 ngày, 200 tin mỗi plugin, và trao khi trang mở lại.

### 6.8 Thả file

`onDrop` hôm nay chỉ nhận `url` và `text`. Thêm kind `file` cho plugin có phạm vi `files`: shell nghe sự kiện kéo thả của Tauri, đổi mỗi đường dẫn thành một `ref` ở host, và trao cho trang `{ kind: "file", files: [{ ref, name, size }], target }`. `lan.sendRefs(peer, refs)` gửi chúng. Trang vẫn không thấy đường dẫn.

### 6.9 Dữ liệu của `glyx.drop`

| Bảng | Trường | `sync` |
|---|---|---|
| `messages` | `peer`, `dir` (in/out), `text`, `at`, `state` (chờ, đã tới, lỗi) | `local` |
| `transfers` | `peer`, `dir`, `name`, `size`, `fileId`, `at`, `state` | `local` |

`local`: lịch sử của máy nào ở máy đó. File nhận được không nằm trong dữ liệu của Glyx, chỉ có tên và chỗ của nó.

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
- Giới hạn thân request của mọi route JSON (64 KB), số file mỗi phiên (1000), số kết nối đồng thời (32; quá thì chờ).
- (2026-12-16) Máy người dùng cho vào không cần hỏi (*Always from this device*) có hạn mức riêng, 60 mỗi phút, không dùng hạn mức của lời hỏi. Lời hỏi mà người gửi bỏ đi trước khi người dùng trả lời thì thả địa chỉ máy đó ra, và chuyến của nó kết thúc ở trạng thái huỷ (`Asking`, node.rs). Chuyến hỏng (sai SHA-256, đứt, dài quá) kết thúc phiên ngay, file không gửi gì trong một phút hay phiên không có gì chạy trong năm phút cũng vậy: máy đó gửi lại được. Ghép đôi: tối đa 3 lần bắt đầu mỗi phút cho mọi máy, và mỗi lúc chỉ một câu hỏi trên màn hình. Bảng thiết bị giữ tối đa 256 máy, quên máy không thấy trong 30 phút trừ máy đã ghép đôi; một announce được trả lời bằng `register` tối đa một lần mỗi 10 giây cho mỗi máy và địa chỉ. Với *Always*, mỗi nửa phút node xem lại mạng (địa chỉ, có phải Public không). Dừng node thì đóng cả các kết nối nó đang phục vụ, không chỉ cổng nghe. Khi biết subnet của máy này thì chỉ máy trong subnet đó tới được server, không phải mọi địa chỉ riêng của một mạng có định tuyến.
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
| 1 | Server HTTPS, dò máy, nhận và gửi file theo LocalSend; mức `off` và `open`; lưu file an toàn (§5.1); `host.lan.*` với phạm vi `peers` và `files`, quyền đã cho và nhật ký (`access.rs`, §6.3, §6.4), lời hỏi nhận file do shell vẽ, Settings › Mạng nội bộ và trang quyền (§6.5, §6.6); `glyx.drop` với danh sách máy và hàng truyền | Gửi qua lại được với app LocalSend trên điện thoại; tắt `files` của `glyx.drop` thì nó bị từ chối, và nhật ký ghi lại |
| 2 | Ghép đôi bằng mã, phạm vi `messages`, tin nhắn Glyx ↔ Glyx, chữ ↔ LocalSend; khung chat; lưu cuộc trò chuyện theo từng máy (`chat:<máy>`). **Đã làm**; `devices` (máy plugin được chọn) làm sau | Hai máy Glyx chat và gửi file trong một khung |
| 3 | Mức `always`, thông báo có nút, tray, pill, thẻ, thả file (§6.2), lệnh `send`; ghép tự động máy cùng nhóm sync (§3.4). **Đã làm**: `always` khi ở khay, thông báo (không nút), công tắc trên khay, glance, `send`; chưa làm: thả file, ghép qua sync | Nhận được khi app ẩn ở tray |
| 4 | Chia sẻ bằng link và QR (§5.3). **Đã làm** | Điện thoại không cài gì tải được file |
| Xong (2026-12-14) | Đưa `net.lan`, `clipboard`, `media`, `keys`, `commands` vào cùng cơ chế quyền đã cho và nhật ký (§6.3, §6.5) | Mọi quyền nhạy cảm rút lại được từng cái và có nhật ký |

## 12. Câu hỏi để chốt

1. Tên app: *Gửi nhanh*, *LAN Drop*, hay gộp vào app Mạng thành một tab? (Đề xuất: app riêng; Mạng là để xem mạng, đây là để dùng mạng.)
2. Mặc định `off` hay `open`? `open` thì người dùng mở app là nhận được ngay, nhưng mở app cũng là mở cổng mà không ai bấm gì.
3. Port: dùng đúng 53317 của LocalSend (cần để điện thoại thấy và gọi tới) hay chỉ để nó làm mặc định và cho đổi?
4. Lịch sử chat có cần đi theo sync giữa các máy của mình không? (Đề xuất: không.)
5. ~~Mở cho mọi plugin hay chỉ app này?~~ Đã chốt 2026-12-09: mở SDK ngay, kèm quyền đã cho và nhật ký truy cập (§6).
