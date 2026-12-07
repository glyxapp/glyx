# Mạng (glyx.network thành mini app)

> Trạng thái: **Đợt 1–3 đã làm, đợt 4 làm một phần** (2026-11-29): ba tab Internet, Mạng nội bộ, Máy này; thẻ `internet`, `lan`, `ports`; lệnh `port`; QR mở trên điện thoại; kết nối và sóng Wi-Fi, "vì sao chậm", đo tốc độ khi bấm, chi phí chạy nền đo thật, tên tool và project cạnh cổng, tên thiết bị (§6). · Code: `src-tauri/src/svc/netwatch/` (`mod.rs` ghi mất mạng và chi phí, `track.rs` logic thuần, `probe.rs` ICMP/TCP/đường ra, `lan.rs` cổng/dòng lệnh/ARP/tên DNS/dừng tiến trình, `link.rs` Wi-Fi hay dây, `speed.rs` đo tốc độ, `tests.rs`), `src-tauri/src/bridge/netinfo.rs`, `plugins/glyx.network/` (`net.js` thẻ và màn hình, `qr.js` bộ mã QR).
>
> Đã xem trong app thật (bản debug chạy ngoài màn hình, 2026-11-29): ba tab có số liệu thật của máy, mã QR trên màn hình được zxing giải ra đúng link. · Liên quan: [extension-kinds.md](extension-kinds.md) §3 (mini app), [widget-data.md](widget-data.md) §4.3.4 (nguồn do host cung cấp), [DESIGN.md](DESIGN.md) §4 (quyền), §14 (ngân sách hiệu năng).

Gộp hai ý tưởng gần nhau thành một mini app: **"mạng nhà mình có ổn không"** (Internet, LAN) và **"máy mình đang chạy server gì"** (cổng đang mở). Cả hai đọc bảng mạng của Windows; tách ra thì mỗi app thiếu một nửa thông tin của nhau (cổng nghe trên `0.0.0.0` là chỗ hai bên gặp nhau).

Yêu cầu xuyên suốt: **chạy nền gần như không tốn gì**. Chỉ một phần chạy nền (ghi mất mạng, §3); mọi thứ khác chạy khi người dùng nhìn hoặc gõ lệnh.

## 1. Ba mặt của app

| Tab | Trả lời | Chạy nền | Nhóm người dùng |
|---|---|---|---|
| **Internet** | Có mất mạng không, khi nào; chậm ở trong nước hay quốc tế; giờ nào nghẽn | Có, rất nhẹ (§3) | C, H, I |
| **Mạng nội bộ** | Thiết bị nào đang ở trong LAN, có thiết bị lạ không | Không | H |
| **Máy này** | Cổng nào đang mở, tiến trình nào giữ, mở trên điện thoại được không | Không | A |

### 1.1 Thẻ

Gói có một widget (`extension-kinds.md` §3.6: một gói nhiều nhất một widget), chọn mặt bằng option `view`:

| `view` | Nội dung | Preset trong Gallery |
|---|---|---|
| `speed` (mặc định) | Tốc độ lên/xuống hiện tại và vài phút qua, như widget hôm nay | Network speed |
| `internet` | Ping trong nước, quốc tế; trạng thái; số lần mất mạng tuần này | Internet |
| `lan` | Số thiết bị, vài thiết bị đầu, nhãn "Mới" | Local network |
| `ports` | Các cổng đang nghe, nút QR ở cổng mở ra LAN | Open ports |

`speed` là mặc định để thẻ đang có của người dùng không đổi gì sau khi cập nhật. Option `unit`, `window` giữ nguyên, chỉ dùng cho `speed`.

### 1.2 Màn hình

Ba tab như bảng trên. Mockup đã duyệt trong buổi thiết kế 2026-11-29; các điểm chốt:

- **Internet**: ba ô ping (trong nước, quốc tế, router) với nhãn Tốt/Chậm/Mất; dải 7 ngày × 24 giờ, mỗi lần mất mạng là một vạch đỏ, dòng tóm tắt "3 lần, tổng 14 phút, lâu nhất 9 phút, thứ năm 21:40"; biểu đồ ping theo giờ (trung bình 7 ngày, hai đường); một dòng giải thích khi quốc tế chậm mà trong nước bình thường ("Có thể do tuyến cáp quốc tế, không phải mạng nhà bạn"). Nút **Đo tốc độ** chạy speedtest khi bấm (§5.3).
- **Mạng nội bộ** (tới 2026-12-07 tên là *Mạng nhà*: ở công ty nó liệt kê thiết bị của công ty): bảng thiết bị (tên, IP, hãng, thấy lúc), nhãn "Mới", nút Quét lại; đặt tên cho thiết bị.
- **Máy này**: bảng cổng (cổng, tiến trình, nghe trên), nút mở trong trình duyệt, nút dừng tiến trình (hỏi trước), nút QR (§4.2); lọc "Chỉ dev server".

**Bỏ có chủ ý:** biểu đồ *tốc độ* theo giờ. Muốn có nó phải speedtest định kỳ, mỗi lần hàng trăm MB. Ping theo giờ cho thấy cùng điều (giờ nào nghẽn) với chi phí gần bằng không.

## 2. Host làm, trang chỉ vẽ

Phần chạy nền là **một thread Rust trong host** (`svc/netwatch`), không phải service JS (`contributes.services` chạy trong frame WebView ẩn, tốn RAM của cả một trang). Logic thuần (phân loại, gộp theo giờ, cắt 30 ngày) ở `track.rs`, test được không cần mạng; lời gọi Windows ở `probe.rs`.

Trang **hỏi thẳng** `netinfo.status` / `netinfo.history` theo nhịp của nó (trạng thái: thẻ 30 giây, màn hình 5 giây; giờ: thẻ 10 phút, màn hình 1 phút; không hỏi khi trang bị ẩn), không qua nguồn do host cung cấp (`svc/provided.rs`): mỗi lần hỏi chỉ là đọc bộ nhớ của host, một nguồn đẩy riêng không đáng công. Ở view `internet` và trên màn hình, nguồn `system` của view `speed` được tắt bằng `args` trả `false` (SDK: `false` là không có nguồn lúc này), nên host không đọc CPU mỗi 2 giây cho một thẻ không vẽ nó.

Đọc cổng, bảng ARP, sóng Wi-Fi là lời gọi `iphlpapi` / `wlanapi` một lần, khi trang hỏi.

### 2.1 Quyền

`permissions.netinfo: true`, chỉ cho plugin đi kèm Glyx (`glyx.*` nạp từ thư mục plugin có sẵn), như `otp` ([authenticator.md](authenticator.md) §2): danh sách tiến trình, cổng và thiết bị trong LAN là thông tin nhạy cảm, không mở cho gói người dùng cài. `host.netinfo` nằm ngoài `glyx-sdk.d.ts` (INTERNAL trong `test/sdk/contract.test.mjs`). Speedtest dùng `net` như bình thường.

| Lệnh | Đối số | Trả |
|---|---|---|
| `netinfo.status` | | ping hiện tại (gateway, trong nước, quốc tế), trạng thái, adapter, IP LAN, có tính phí theo dung lượng không |
| `netinfo.history` | `{ days }` (≤ 30) | các lần mất mạng `{ from, to, level }`, ping trung bình theo giờ |
| `netinfo.ports` | `{ devOnly? }` | `{ port, proto, addr, pid, process, path }` |
| `netinfo.kill` | `{ pid }` | có dừng không; chỉ tiến trình của cùng người dùng, shell hỏi trước trong hộp thoại của chính nó |
| `netinfo.devices` | `{ scan? }` | bảng ARP; `scan: true` mới gửi gói ra LAN (§4.3) |
| `netinfo.wifi` | | SSID, băng, kênh, độ mạnh (đợt 2) |

Trang xem trước (Widget lab, tuỳ chọn nháp) đọc được, không gọi được `kill` (`READ_ONLY`).

## 3. Ghi mất mạng: phần duy nhất chạy nền

### 3.1 Nghe trước, đo sau

1. **Mỗi lần đọc, hỏi đường ra trước** (`GetBestRoute`): không có đường thì máy đang ngoài mạng (`offline`); router đổi là mạng khác, mốc được chọn lại (§3.3). Đợt 1 chưa nghe sự kiện đổi mạng của Windows (`NetworkStatusChanged`): một lần mất mạng được thấy chậm nhất sau một phút, đủ cho việc ghi lại.
2. **Ping thưa.** Mỗi 60 giây đo ba mục tiêu (§3.3): gateway và trong nước bằng một gói ICMP 64 byte qua `IcmpSendEcho2` (không cần quyền admin); quốc tế bằng thời gian bắt tay TCP tới cổng 443, đóng ngay bằng RST (`SO_LINGER` 0, không TLS, 4 gói), vì máy chủ quốc tế đã chọn không trả lời ICMP.
3. **Ping dày khi nghi ngờ.** Một mục tiêu không trả lời hai lần liền thì chuyển sang 5 giây một lần cho tới khi trả lời lại hoặc đủ 2 phút, để chốt lúc bắt đầu và kết thúc chính xác tới vài giây; xong về lại 60 giây.

### 3.2 Phân loại

| Gateway | Trong nước | Quốc tế | `level` | Câu cho người dùng |
|---|---|---|---|---|
| mất | | | `local` | Mất kết nối tới router (Wi-Fi, dây mạng) |
| được | mất | mất | `isp` | Router vẫn chạy, nhà mạng mất Internet |
| được | được | mất | `intl` | Mất kết nối quốc tế, trong nước bình thường |

Một lần mất mạng là **hai lần đọc hỏng liền nhau**, tính từ lần đầu; kết thúc ở lần đọc trả lời đầu tiên. Trong lúc đó mức gần máy hơn thắng (mất router rồi mới mất nhà mạng thì là `local`). Quốc tế *chậm* (không mất) không phải một lần mất mạng: màn hình tìm nó trong các giờ, một ngày quốc tế trung bình gấp đôi ngày giữa tuần và hơn 60 ms trong khi trong nước không đổi (`cableDay` trong `net.js`), và chỉ nói ra khi trên mạng này hai bên tách được (§3.3).
| adapter không có mạng | | | `offline` | Máy không nối mạng (không tính là mất mạng) |

Sleep, hibernate, đổi mạng chủ động không tính là mất mạng.

### 3.3 Mục tiêu ping

Đo thử từ một máy văn phòng ở Việt Nam, 2026-11-29 (ms, vài lần đo):

| Mục tiêu | Cách đo | Kết quả |
|---|---|---|
| DNS Viettel `203.113.131.1` | ICMP, TCP 53 | 1–3 |
| `vnexpress.net`, `tuoitre.vn` | TCP 443 | 2–12 |
| DNS VNPT `203.162.4.191` | ICMP, TCP 53 | 28–34 (khác nhà mạng) |
| `1.1.1.1` | ICMP, TCP 443 | 21–34 |
| `8.8.8.8` | ICMP, TCP 443 | 44–55 |
| AWS Singapore (`dynamodb.ap-southeast-1.amazonaws.com`, `ec2.ap-southeast-1…`) | TCP 443 | 38–51 |
| AWS Tokyo (`ec2.ap-northeast-1.amazonaws.com`) | TCP 443 | 93–127 |
| DNS do DHCP cấp | | `10.x` (DNS nội bộ của công ty) |

Rút ra: vị trí của `1.1.1.1` và `8.8.8.8` tuỳ nhà mạng định tuyến, không phải mốc trong nước cũng không phải mốc quốc tế; DNS của DHCP thường là router hay máy nội bộ; máy chủ của nhà mạng khác có thể chậm gấp mười máy chủ của nhà mạng mình. Nên **không giả định vị trí, mà đo rồi chọn**:

- **Trong nước**: danh sách ứng viên có sẵn, gồm DNS công khai của Viettel, VNPT, FPT và vài trang lớn đặt máy chủ trong nước. Khi khởi động và mỗi lần đổi mạng, đo mỗi ứng viên 3 lần, lấy **ứng viên trả lời nhanh nhất làm mốc**, ứng viên nhanh thứ hai làm dự phòng. Không ứng viên nào dưới 25 ms thì mạng này không có mốc trong nước: tab Internet chỉ hiện quốc tế và nói rõ vì sao.
- **Quốc tế**: AWS Singapore (`dynamodb.ap-southeast-1.amazonaws.com`, endpoint theo vùng, không anycast, là thứ các trang đo độ trễ tới vùng AWS hay dùng), dự phòng AWS Tokyo. Chỉ coi là mất quốc tế khi cả hai không trả lời; dự phòng chỉ được đo khi mốc chính lỗi.
- **Tự kiểm**: mốc quốc tế phải chậm hơn mốc trong nước ít nhất 15 ms (trung vị một giờ). Không thì trên mạng này không tách được hai bên (VPN, định tuyến lạ), và dòng "quốc tế chậm" không được hiện.
- Người dùng đặt được mốc của riêng mình (option nâng cao `targets`), ví dụ máy chủ công ty ở nước ngoài.

### 3.4 Lưu

- Không lưu từng lần ping. Lưu **sự kiện** (`{ from, to, level }`) và **trung bình theo giờ** của mỗi mục tiêu (min, trung bình, số lần mất gói).
- Gộp trong bộ nhớ, **nối thêm một dòng** vào `<data>\state\netwatch.jsonl`: giờ đang chạy mỗi 15 phút, một lần mất mạng lúc bắt đầu và lúc kết thúc. Đọc lại thì dòng sau của cùng giờ, cùng lần mất mạng thắng; một lần mất mạng còn mở (Glyx dừng giữa chừng) được đóng ở giờ cuối có số đo. File được viết lại cả (30 ngày, phần cũ hơn bị bỏ) một lần khi watch khởi động.
- Bật/tắt nằm trong prefs của máy (`state\prefs.json`, `netwatch.record`). Chưa có thì lần đầu app hỏi sẽ bật; Glyx khởi động lại thì chạy tiếp nếu đã bật (`resume` trong `main.rs`). Thư mục dữ liệu chỉ đọc thì giữ trong bộ nhớ và ghi log một lần.
- Không vào `glyx.yml`, không vào bundle sao lưu (lịch sử của một máy, một mạng).

### 3.5 Tiết kiệm thêm

- Mạng tính theo dung lượng (`ConnectionCost.NetworkCostType` khác `Unrestricted`, ví dụ hotspot 4G): ping 5 phút một lần, không ping dày.
- Chế độ tiết kiệm pin của Windows: như trên.
- Tắt hẳn ở Settings của app (*Ghi lại khi mất mạng*). Tắt thì tab Internet chỉ có số hiện tại.

### 3.6 Ngân sách

Ước tính từ thiết kế, **chưa đo trên một ngày chạy thật**. Màn hình của app ghi nhịp đo hiện tại ở cuối trang ("đo mỗi phút, khoảng 30 KB mỗi giờ", hoặc mỗi 5 phút khi tiết kiệm). Một lần đọc thật trên máy văn phòng, 2026-11-29: router 0 ms, Viettel được chọn làm mốc trong nước (2 ms), AWS Singapore 39 ms, cả lần đọc (kể cả chọn mốc) chưa tới 3 giây.

| | Ước tính | Từ đâu |
|---|---|---|
| Mạng | ~30 KB/giờ (~0,7 MB/ngày); ~6 KB/giờ khi mạng tính theo dung lượng | mỗi phút: 2 lượt ICMP (~150 byte mỗi lượt) và một lần bắt tay TCP (4 gói, ~240 byte), cộng phần ping dày hiếm khi; đo chọn mốc khi đổi mạng vài KB |
| CPU | ~0 % | một timer mỗi 60 giây, mỗi lần vài lời gọi hệ thống |
| Ổ đĩa | ~10 KB/ngày, cộng một lần viết lại file (~60 KB) khi Glyx khởi động | 4 dòng mỗi giờ (~100 byte mỗi dòng), thêm 2 dòng mỗi lần mất mạng; file 30 ngày ~60 KB |
| RAM | vài trăm KB | 30 ngày trung bình theo giờ, không giữ mẫu thô |

## 4. Không chạy nền

### 4.1 Lệnh `port` trong bảng lệnh

- `contributes.commands`, prefix `port`: `port 3000` trả tiến trình đang giữ cổng (tên, PID, đường dẫn, chạy từ lúc nào). Enter mở `http://localhost:3000`, Ctrl+Delete dừng (hỏi trước), một dòng *Mở trên điện thoại* (§4.2). `port` không số thì liệt kê mọi cổng đang nghe.
- Mỗi lần gõ là một lần `GetExtendedTcpTable` (dưới 1 ms), không có gì chạy giữa các lần gõ.
- Tên project cạnh tiến trình ("vite · Glyx"): lấy từ command line của tiến trình (`NtQueryInformationProcess`, cùng người dùng). Thư mục làm việc của tiến trình khác khó đọc hơn nhiều; làm nếu command line không đủ, bỏ nếu tốn công.
- Thẻ `ports` chỉ đọc lại khi đang hiện (Glyx đã tạm dừng widget không ai nhìn), mỗi 5 giây.

### 4.2 Mở trên điện thoại bằng QR

- Nút QR chỉ sáng với cổng nghe trên `0.0.0.0` hoặc IP LAN. Cổng chỉ nghe `127.0.0.1` thì hiện gợi ý: điện thoại không vào được, chạy dev server với `--host` (Vite), `0.0.0.0` (đa số server khác).
- URL dùng IP LAN của adapter đang có default route; máy có nhiều adapter (VPN, Hyper-V, WSL) thì cho chọn.
- Mã QR tạo trong trang khi bấm. Cần một bộ mã QR thật trong plugin (bộ mã trong test của Authenticator chỉ đủ cho test); dùng chung được với ý tưởng VietQR sau này.
- Firewall của Windows có thể chặn cổng dù server nghe `0.0.0.0`: ghi một dòng "Không mở được? Kiểm tra Windows Firewall" dưới mã, không tự sửa firewall.

### 4.3 Mạng nội bộ

- Mặc định chỉ đọc **bảng ARP** của Windows (`GetIpNetTable2`): không gửi gói nào, thấy được thiết bị máy đã nói chuyện gần đây.
- **Quét lại** (bấm, hoặc khi mở tab lần đầu trong ngày): ping cả dải /24 của adapter, tối đa 254 gói nhỏ, rồi đọc lại ARP. Không quét theo lịch.
- Thiết bị "Mới": MAC chưa thấy bao giờ; danh sách MAC đã thấy và tên người dùng đặt lưu ở storage của plugin. Điện thoại dùng MAC ngẫu nhiên cho mỗi mạng nên có thể hiện "Mới" một lần khi đổi.
- Hãng theo OUI của MAC: danh sách đầy đủ hơn 1 MB, quá to cho một plugin. Mang danh sách rút gọn vài trăm hãng phổ biến (router, điện thoại, TV, NAS), còn lại để trống.

### 4.4 Công cụ kết nối (2026-12-07)

Ở Internet, phần **Kết nối** dưới các con số: đường truyền một dòng (Wi-Fi hay dây, sóng, tốc độ liên kết), rồi địa chỉ IP/prefix, router, máy chủ DNS, MAC và IP công cộng, mỗi cái có nút sao chép; router có nút mở (`http://<router>/`). Host chỉ đọc khi tab mở (`netinfo.tool { do: "adapter" }`, 30 giây một lần: `GetAdaptersAddresses` của giao diện đi ra mặc định; `svc/netwatch/tools.rs`). **IP công cộng** chỉ hỏi khi bấm (`do: "public"`, một request tới `speed.cloudflare.com/meta`, giữ 2 phút). **Xoá cache DNS** (`do: "flushdns"`) gọi `DnsFlushResolverCache` trong dnsapi.dll: trên Windows mới `ipconfig /flushdns` đòi quyền quản trị, lời gọi này thì không; không bao giờ từ bản xem trước. **Sao chép tất cả** chép thông tin kết nối dạng văn bản để gửi kỹ thuật. Tab vừa cửa sổ 1280 × 800 không cần cuộn: mất mạng và ping theo giờ đặt cạnh nhau từ 1060 px, mỗi lần mất mạng một dòng (lý do ở tooltip, tối đa 4), chi phí chạy nền một dòng ở cuối.

### 4.5 Dịch vụ của thiết bị, và tab Công cụ (2026-12-07)

**Mạng nội bộ**: bấm một thiết bị (nút là địa chỉ IP) thì cột bên cạnh hiện nó: IP và MAC để sao chép, ping (4 gói) và các dịch vụ thông dụng nó có (`netinfo.tool { do: "services", ip }`: bắt tay TCP tới 80, 443, 8080, 8443, 5000, 8006, 22, 3389, 445, 9100, 631, 554, mỗi cổng 0,8 giây, cùng lúc). Chỉ thử thiết bị trong dải riêng hoặc cùng /24 với máy (có mạng đánh số trong dải công cộng, 182.20.1.x), không bao giờ thử địa chỉ ngoài Internet. Dịch vụ web mở trong trình duyệt; cái khác sao chép cách vào (`ssh 192.168.1.20`, `mstsc /v:…`, `\192.168.1.20`, `rtsp://…`). Không thử gì khi chưa chọn thiết bị, và tối đa một lần một phút.

**Công cụ**, tab thứ tư, để Internet vẫn không phải cuộn (cả ở cửa sổ 945 × 720: mất mạng và ping theo giờ cạnh nhau từ 880 px, các địa chỉ xuống dòng chứ không bị cắt): *Kiểm tra một địa chỉ* (gõ tên miền hoặc địa chỉ, URL được cắt còn host): **Ping** (4 gói), **Dò đường đi** (ICMP với TTL từ 1 tới 30, mỗi chặng 1 giây, dừng khi tới nơi hoặc sau 5 chặng im lặng, kèm tên DNS của từng router), **Tra DNS** (qua bộ phân giải của Windows, kèm thời gian), **Kiểm tra cổng** (một lần bắt tay TCP, 3 giây). *Máy chủ DNS nào nhanh nhất* là nút **So sánh DNS** của phần Kết nối ở tab Internet, một khung nổi trên tab (đóng bằng ×, Escape, bấm ra ngoài): DNS của máy, của nhà mạng (mốc trong nước của §3.3) và Cloudflare, Google, Quad9, mỗi cái được hỏi google.com, facebook.com, youtube.com, vnexpress.net hai lượt (lượt đầu để chúng nhớ đệm), lấy thời gian giữa của lượt sau; chỉ khuyên đổi khi nhanh hơn 10 ms và một phần ba, và chỉ chỗ đổi trong Windows (Glyx không tự đổi: việc đó cần quyền quản trị).

## 5. Đợt sau

1. **Sóng Wi-Fi** (`WlanQueryInterface`): SSID, băng 2.4/5 GHz, kênh, độ mạnh; gợi ý đổi băng khi yếu.
2. **"Vì sao mạng chậm?"**: một nút đi lần lượt Wi-Fi → router → DNS → trong nước → quốc tế, dùng chính dữ liệu §3, chỉ ra khâu chậm.
3. **Speedtest khi bấm**, đo tới Cloudflare (`speed.cloudflare.com`, các đường tải lên/xuống mà trang đo tốc độ của chính Cloudflare dùng) qua `host.fetch`, quyền `net` với domain đó. Tăng dần cỡ tải tới khi đo đủ ổn định, trần 25 MB xuống và 10 MB lên; mạng tính theo dung lượng thì hỏi trước, ghi rõ số MB. Kết quả ghi "tới Cloudflare": đó là tốc độ gói cước tới một điểm gần, không phải tới mọi nơi. Không bao giờ chạy theo lịch. Các đường này không có tài liệu chính thức: Cloudflare đổi hay chặn thì nút báo không đo được, không đổi sang nguồn khác một cách lặng lẽ.
4. **Thông báo**: mất mạng và có lại (sau 1 phút, để không báo chập chờn), thiết bị lạ, cổng mới mở ra LAN. Mặc định chỉ bật cái đầu.
5. **Assistant** đọc `netinfo.history` khi người dùng cho phép, trả lời "hôm qua mạng chậm lúc nào".
6. Tên thiết bị qua mDNS/SSDP, Wake-on-LAN, chia sẻ Wi-Fi bằng QR (mật khẩu đọc từ hồ sơ Wi-Fi của Windows, phải mở bằng [app lock](app-lock.md)), cổng của container Docker.

## 6. Thứ tự làm

| Đợt | Việc |
|---|---|
| 1 ✓ | `svc/netwatch` (§3) và `netinfo.status/history/setup`; manifest lên `apiVersion` 3 với app và màn hình; option `view` với `speed` + `internet` (preset Internet); màn hình chỉ có phần Internet, chưa chia tab. Còn lại của đợt này: option `targets` (§3.3), nghe sự kiện đổi mạng (§3.1) |
| 2 ✓ | `netinfo.ports/kill`, lệnh `port`, view `ports`, tab Máy này, QR. Tên project cạnh tiến trình chưa làm: chỉ có tên tiến trình, PID và lúc chạy |
| 3 ✓ | `netinfo.devices`, view `lan`, tab Mạng nội bộ; thiết bị "Mới" theo MAC đã thấy (`storage` `seenMacs`; lần đầu thì mọi thiết bị coi là đã biết). Đặt tên thiết bị chưa làm |
| thêm ✓ | Tab Internet có dữ liệu ngay khi mở: tốc độ hiện tại (`host.system()`), đường ping vài phút gần nhất (host giữ 30 phút trong bộ nhớ, không ghi ổ). **Khi màn hình mở, host đo mỗi 10 giây** (`netinfo.status { live: true }`), đóng 15 giây là về lại mỗi phút |
| 4 (một phần) ✓ | **Kết nối** (`link.rs`: `GetBestInterface` + `GetIfEntry2`, Wi-Fi qua `WlanQueryInterface`: tên mạng, sóng %, băng, tốc độ liên kết; Windows 11 giấu tên mạng với app không có quyền vị trí thì chỉ hiện "Wi-Fi") trong `status.link`. **Vì sao chậm** không cần nút: một dòng dưới ba ô, từ chính ba mốc (router chậm hay mất → Wi-Fi/router; router nhanh, trong nước chậm → nhà mạng; chỉ quốc tế chậm → cáp quốc tế; sóng Wi-Fi < 40 %), im trong 45 giây quanh một lần đo tốc độ. **Đo tốc độ** do host làm (`speed.rs`, `netinfo.speedtest`), không qua `host.fetch`: 8 lần ping, rồi tải xuống 4 kết nối trong 8 giây, tải lên 3 kết nối trong 6 giây, trần 250 MB và 100 MB (trần 25/10 MB của §5.3 chỉ đủ 2 giây ở 100 Mbps, số ra thấp hơn thật); mạng tính phí thì hỏi trước; lần đo cuối giữ trong `storage` `lastTest`. **Chi phí chạy nền** đo thật (`status.cost`): byte mỗi lần đo × số lần đo ở nhịp nền, CPU của luồng đo, byte ghi ổ mỗi ngày. **Tên cạnh cổng**: host đọc dòng lệnh và thư mục làm việc của tiến trình (PEB, `ReadProcessMemory`), trang suy ra tool (gói trong `node_modules`, `python -m`, `-jar`, chương trình quen) và project (thư mục trên `node_modules`, hoặc thư mục chạy), và cách mở ra mạng (`vite --host`…). **Tên thiết bị**: tên trong DNS của router (`GetNameInfoW`, giữ 10 phút), hoặc tên người dùng đặt (`storage` `devs`, thay `seenMacs`); thiết bị lạ giữ nhãn "Mới" tới khi đánh dấu đã biết hoặc đặt tên. Còn lại: thông báo, Assistant, mDNS/Wake-on-LAN |

Kiểm thử: máy trạng thái §3.2 với chuỗi ping giả (mất gateway, mất nhà mạng, quốc tế chậm, sleep giữa chừng) trong `svc/netwatch/tests.rs`; gộp theo giờ và cắt 30 ngày; plugin dev host (`tools/plugin-dev/host-core.mjs`) trả `netinfo.*` giả để chạy màn hình không cần mạng thật; đo ngân sách §3.6 trên một bản debug chạy một ngày.

## 7. Đã chốt (2026-11-29)

1. **Mốc ping**: đo rồi chọn, không giả định (§3.3). Trong nước là ứng viên nhanh nhất trong danh sách Viettel/VNPT/FPT và vài trang trong nước; quốc tế là AWS Singapore, dự phòng AWS Tokyo, đo bằng bắt tay TCP 443; tự kiểm chênh lệch ≥ 15 ms; người dùng đặt được mốc riêng. Một lần bắt tay TCP mỗi phút tới endpoint công khai của AWS là lưu lượng không đáng kể với họ.
2. **Speedtest**: Cloudflare, chỉ khi bấm (§5.3). Đã loại: Ookla (điều khoản không cho app khác gọi máy chủ của họ), M-Lab NDT (công bố kết quả kèm IP của người đo thành dữ liệu mở, trái với việc Glyx không để lộ gì của người dùng), fast.com (API không công khai, cần token lấy từ trang).
3. **`netinfo` chỉ cho plugin đi kèm Glyx.** Chưa ai ngoài Glyx cần nó, và mở ra rồi thì không thu lại được. Xem lại khi có gói thật sự cần, và khi đó chỉ mở `status`, `history` (không có tiến trình, cổng, thiết bị).
4. **Tên giữ *Network***, tiếng Việt *Mạng* nếu `name` của gói nhận `{ en, vi }` như tên của preset; chưa nhận thì giữ *Network*. Mô tả của gói đổi để nói đủ ba mặt (Internet, mạng nhà, cổng đang mở) cho launcher và Gallery.
