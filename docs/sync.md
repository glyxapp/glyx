# Đồng bộ giữa các máy

*[English](sync.en.md)*

> Trạng thái: **Bản tối thiểu đã làm** (2026-11-30, §16 ghi cái đã làm, chỗ làm khác thiết kế và cái còn lại); phần trước §16 là thiết kế đích, bản 3. Bản 2: tài khoản là đường chính; thêm máy không đòi hai máy cùng mở (§4.4); quản lý thiết bị (§5); dữ liệu chung, riêng theo máy (§6). Bản 3, sau khi rà lại bản 2: sửa sáu chỗ hở (lệnh xoá từ web §5.3 và §5.5, bộ sưu tập §6.7, comment của `glyx.yml` §6.4, thứ tự của danh sách §7.9, ghi nhiều khoá một lần §7.10, hạn của ghi chú xoá §7.6); thêm nhận dạng máy (§5.6, §5.7), làm chắc bảo mật (§4.7), băng thông (§7.11), độ tin cậy (§7.12); và chốt một **bản tối thiểu** (§14.1). §15 là các câu hỏi cần chốt. · Dựa trên [widget-data.md](widget-data.md) §5.3.9 (hai máy trên một thư mục), §9.4 (luật gộp) và [data-safety.md](data-safety.md) §4 (niêm phong), §10 (mục đã xoá, đồng hồ của khoá).

Hôm nay hai máy dùng chung dữ liệu bằng cách đặt thư mục của Glyx vào OneDrive, Dropbox hay Syncthing. Kho đã biết nhận file đổi từ ngoài và gộp theo từng mục, kể cả phép xoá. Tài liệu này thiết kế một **dịch vụ đồng bộ của chính Glyx**: host tự đẩy và kéo từng khoá, mã hoá đầu cuối, có tài khoản và danh sách thiết bị, qua một máy chủ nhỏ ai cũng tự dựng được.

## 1. Vì sao cần, khi đã có thư mục đồng bộ

| Đặt thư mục vào OneDrive | Hậu quả |
|---|---|
| Cả thư mục data đi theo, kể cả file riêng của từng máy trong `state\` (số phím, vị trí pill, hình nền, bản ghi sự cố mạng, chỉ mục backup) | hai máy ghi đè nhau ở những file không được gộp |
| Không có khái niệm "dữ liệu này chỉ của máy này": hoặc chung hết, hoặc không | tài chính cá nhân nằm trên máy công ty; số token của hai máy đè lên nhau |
| Trình đồng bộ không biết gì về `rev`: hai máy cùng ghi một file thì nó để lại *bản xung đột* | Glyx phải nhận ra tên file của từng trình đồng bộ để gộp lại (`disk/look.rs`) |
| Dữ liệu nằm rõ trên máy chủ của bên thứ ba, trừ state khai `sealed` | người dùng phải tin nhà cung cấp |
| Không có danh sách máy; mất một máy thì không cắt được nó ra | không kiểm soát được |
| Cần cài và đăng nhập một trình đồng bộ trên cả hai máy | không dùng được trên máy công ty cấm OneDrive cá nhân |

## 2. Mục tiêu và không mục tiêu

**Mục tiêu**

1. **Tài khoản là đường chính**, và đem lại nhiều hơn việc giữ hộ một mã (§4.2). **Không tài khoản vẫn dùng được** (§4.3), với cùng động cơ và cùng máy chủ.
2. **Thêm máy không cần hai máy cùng mở.** Ban ngày ở công ty, tối ở nhà: đăng nhập, hoặc một *mã mời* sống nhiều ngày (§4.4).
3. **Quản lý thiết bị thật**: mỗi máy có danh tính và khoá riêng, thấy được, đổi tên được, **gỡ được** (cắt quyền ngay và đổi khoá), kể cả từ trình duyệt khi không còn máy nào trong tay (§5).
4. **Dữ liệu chung và dữ liệu riêng** là một phần của mô hình chứ không phải ngoại lệ: chung cho mọi máy, riêng theo từng máy nhưng máy khác xem được, hay chỉ ở máy này; người dùng chọn theo từng máy máy nào nhận cái gì (§6).
5. **Mã hoá đầu cuối.** Máy chủ chỉ thấy khối đã mã hoá và tên đã băm; một máy không được mời vào một *không gian* thì về mặt mật mã không đọc được không gian đó, dù cùng tài khoản.
6. **Tự dựng máy chủ được**, bằng một file chạy hay một image Docker, đủ mọi tính năng kể cả tài khoản.
7. **Gần thời gian thực**, chịu được mất mạng, dùng lại luật gộp đã có; plugin không phải làm gì để dữ liệu của nó đi theo.

**Không mục tiêu (đợt đầu)**

- Chia sẻ một không gian với **người khác** (gia đình chung một danh sách việc). Mô hình khoá ở §4.5 không cản việc đó; chưa thiết kế giao diện và quyền.
- Sửa cộng tác cùng lúc từng ký tự. Notes vẫn gộp ba chiều theo dòng như hôm nay.
- Ứng dụng điện thoại. Bảng điều khiển web của tài khoản (§5.5) chỉ quản lý thiết bị, không đọc dữ liệu.

## 3. Tổng quan

Phần lõi là **dịch vụ của host** (`svc/sync/`), không phải mini app: plugin chỉ thấy dữ liệu của chính nó; việc gộp phải chạy dưới khoá của từng plugin với `rev`, `@at`, `@meta.gone`; đồng bộ phải sống qua lúc cửa sổ ẩn, lúc Quit, lúc tắt máy; và khoá phải ở Credential Manager.

```
 trang plugin ──state.*──► svc/storage ──nhóm của khoá đã lưu──► svc/sync ──mã hoá bằng khoá của không gian──┐
                              ▲                                     ▲                                        ▼
        glyx:state by:"sync" ─┤ áp nhóm từ xa (luật outside.rs)     │ lớp dữ liệu, máy nào nhận gì (§6)   Transport
                              └──────────────── kéo ◄───────────────┴──────────────────────────────────────┤
                                                                                                           ▼
   tài khoản · thiết bị · mã mời · vòng khoá · lịch sử phiên bản ◄──────────────── máy chủ glyx-sync (tự dựng được)
                                                                              (hoặc: thư mục, WebDAV; không tài khoản)
```

| Phần | Ở đâu |
|---|---|
| Động cơ: hàng đợi đẩy, vòng kéo, chỉ mục, gộp, cầu chì | `src-tauri/src/svc/sync/` |
| Danh tính: tài khoản, thiết bị, không gian, khoá | `svc/sync/identity.rs`, `keys.rs`; khoá riêng ở Credential Manager |
| Vận chuyển | `svc/sync/transport/` sau một trait (§8) |
| Máy chủ và bảng điều khiển web | `src-tauri/crates/sync-server/` (cùng workspace, cùng giấy phép) |
| Giao diện | *Settings › Sync* (`src/sync-settings.js`), *Devices*, lựa chọn theo máy |
| Phần cho plugin | manifest `sync`, SDK `devices`, `merge`, `by: "sync"` (§11) |

## 4. Tài khoản, thiết bị, không gian

### 4.1 Ba khái niệm

- **Tài khoản**: một người. Email và mật khẩu, hoặc tên đăng nhập trên máy chủ tự dựng.
- **Thiết bị**: một bản cài Glyx. Có id, tên, cặp khoá riêng không bao giờ rời máy, và một thẻ truy cập máy chủ thu hồi được.
- **Không gian** (space): một tập dữ liệu đi cùng nhau, với **khoá riêng**. Mỗi thiết bị là thành viên của một số không gian. Mặc định chỉ có một, *Everything*, mọi máy đều ở trong. Thêm *Personal* với chỉ máy ở nhà là thành viên thì máy công ty không tải, và không giải mã nổi, những gì thuộc về nó (§6.3).

### 4.2 Tài khoản đem lại gì

| | Vì sao cần tài khoản |
|---|---|
| **Thêm máy bằng đăng nhập**, không phải mang gì theo | khoá gốc được giữ hộ, đã bọc bằng mật khẩu (§4.5) |
| **Quản lý thiết bị từ trình duyệt**: thấy danh sách, gỡ một máy đã mất khi không còn máy nào trong tay | cần một danh tính ngoài các máy |
| **Báo qua email** khi một máy mới vào, khi một máy bị gỡ | |
| **Lịch sử phiên bản**: máy chủ giữ các bản trước của từng khối (30 ngày), lấy lại ghi chú của hôm qua từ bất kỳ máy nào | hạn mức theo người |
| **Sao lưu ngoài máy**: bản chụp dữ liệu hằng ngày (data-safety.md §2) được đẩy lên, giữ theo 7 ngày, 4 tuần, 6 tháng | hạn mức theo người |
| **Nhiều không gian**, và sau này mời người khác vào một không gian | cần biết ai là ai |
| **Đổi máy chủ, đổi gói** mà các máy không phải ghép lại | |

Máy chủ không bao giờ có mật khẩu, khoá hay dữ liệu rõ. Thứ nó biết: email, danh sách thiết bị (tên máy được mã hoá), cỡ và giờ của các khối, IP.

### 4.3 Không tài khoản

Một **nhóm ẩn danh**: cùng mô hình thiết bị và không gian, không email. Gốc của nó là *khoá khôi phục* (§4.5) hiện ra một lần lúc tạo. Mất: bảng điều khiển web, email báo, và đường "quên hết vẫn vào lại bằng mật khẩu". Còn đủ: đồng bộ, danh sách thiết bị trong app, gỡ máy, mã mời, lịch sử phiên bản nếu máy chủ bật. Một nhóm ẩn danh **nâng lên tài khoản** được về sau mà không phải đồng bộ lại.

Vận chuyển không có máy chủ (thư mục, WebDAV) chỉ chạy ở chế độ này (§8).

### 4.4 Thêm một máy

Ba cách, không cách nào đòi máy kia đang mở:

| Cách | Mang theo | Sống bao lâu | Khi nào dùng |
|---|---|---|---|
| **Đăng nhập** | email, mật khẩu, và mã 6 số gửi về email | luôn | có tài khoản |
| **Mã mời** | 14 ký tự, ví dụ `K7QF-M9XW-3HT8-4C` | **7 ngày** (chọn 1, 7 hay 30 ngày), dùng một lần | không tài khoản; hoặc không muốn gõ mật khẩu trên máy lạ |
| **Khoá khôi phục** | 26 ký tự hoặc file đã lưu | mãi mãi | mất hết máy, quên mật khẩu |

**Kịch bản "sáng ở công ty, tối ở nhà".** Ở công ty: *Settings › Sync › Devices › Add a computer* → chọn các không gian máy mới được vào → Glyx hiện mã mời và hạn của nó. Tối về: *Join* → gõ mã → xem trước những gì sẽ gộp (§7.6) → xong. Máy công ty đã tắt cũng không sao: mã mời là một khối nằm trên máy chủ, không phải một phiên giữa hai máy.

Mã mời hoạt động thế nào: máy tạo sinh mã `c` ngẫu nhiên (64 bit). Từ `c` ra một *tên* (để máy chủ tìm) và, qua PBKDF2 600.000 vòng, một *khoá bọc*. Nó đẩy lên một khối: khoá của các không gian đã chọn và một vé ghi danh, tất cả bọc bằng khoá đó, kèm hạn và số lần dùng. Máy mới gõ `c`, tải khối theo tên, mở, tự ghi danh. Máy chủ xoá khối sau lần dùng, và hạn chế số lần hỏi sai theo IP. Kẻ có được cả kho của máy chủ vẫn phải dò 2^64 mã, mỗi mã 600.000 vòng.

Mã mời còn hạn hiện trong danh sách thiết bị như một dòng *Waiting*, và huỷ được.

### 4.5 Khoá

```
mật khẩu ──Argon2id─► khoá đăng nhập (máy chủ giữ băm)
                └──► khoá bọc ──mở──► KHOÁ TÀI KHOẢN (AK) ──mở──► khoá của từng không gian (SK_s, theo đời e)
khoá khôi phục ─────────────────mở──► AK                              │
mã mời ──────────────────────────────────────────mở───────────────────┤ (chỉ các không gian được chọn)
khoá riêng của thiết bị ─────────────────────────mở───────────────────┘ (chỉ các không gian nó là thành viên)
                                                                       ▼
                                             SK_s ──HKDF──► khoá mã hoá khối, khoá băm tên khối
```

- **Khoá của thiết bị**: sinh trên máy lúc ghi danh, khoá riêng ở Credential Manager (`Glyx/@host/@sync/device`), khoá công khai trên máy chủ. Hai cặp: X25519 để nhận khoá không gian được bọc cho nó, Ed25519 để **ký mọi lời gọi** tới máy chủ (§5.6). Đây là danh tính của máy; không có fingerprint phần cứng nào trong đó.
- **Khoá không gian** `SK_s`: 256 bit ngẫu nhiên, có *đời* (tăng mỗi lần một thành viên bị gỡ, §5.3). *Vòng khoá* của không gian, một khối trên máy chủ, giữ `SK_s` của từng đời còn cần, bọc riêng cho khoá công khai của **từng thiết bị thành viên**.
- **Khoá tài khoản** `AK`: mở được mọi không gian. Nó nằm trên máy chủ dưới hai lớp bọc (mật khẩu, khoá khôi phục) và **không thiết bị nào giữ nó**: lúc đăng nhập, `AK` được mở trong bộ nhớ, dùng để bọc các `SK` đã chọn cho khoá của máy này, rồi bỏ. Vì thế máy công ty, dù cùng tài khoản, không có đường nào tới không gian *Personal* nếu lúc ghi danh nó không được chọn.
- **Khoá khôi phục**: 128 bit ngẫu nhiên, hiện một lần lúc tạo tài khoản hay nhóm (26 ký tự, in được, lưu thành file được như `svc/seal.rs` đã làm). Với nhóm ẩn danh nó là gốc duy nhất.
- **Khoá dữ liệu của máy** (data-safety.md §4.1, cho state `sealed` trên đĩa) đi cùng không gian *Everything*: máy vào sau nhận khoá đó; máy đã có khoá riêng thì niêm phong lại file của nó một lần, có bản an toàn trước.

Nguyên thuỷ mật mã lấy từ `ring`, đã có trong cây phụ thuộc qua `rustls`: X25519, Ed25519, HKDF-SHA256, ChaCha20-Poly1305 cho khối (nhanh hơn dòng HMAC của vault với khối nhiều MB), PBKDF2 cho mã mời (64 bit ngẫu nhiên đã đủ, hàm chậm chỉ để thêm giá). **Mật khẩu tài khoản dùng Argon2id** (crate `argon2`, 64 MB bộ nhớ, tham số ghi cùng khoá đã bọc để nâng được về sau): `AK` bọc bằng mật khẩu nằm trên máy chủ, nên mật khẩu là thứ duy nhất trong hệ này bị dò ngoại tuyến được khi kho của máy chủ lộ, và PBKDF2 rẻ trên GPU hơn nhiều. Không viết mật mã mới.

### 4.6 Đổi và quên mật khẩu

- **Đổi mật khẩu** (biết mật khẩu cũ, hoặc từ một máy đang đăng nhập có khoá khôi phục): bọc lại `AK`. Không khối dữ liệu nào phải mã hoá lại.
- **Quên mật khẩu**: email đặt lại được **đăng nhập**, không đặt lại được **khoá**. Phải có khoá khôi phục để mở `AK` rồi bọc lại. Không còn cả hai thì các máy đang ở trong vẫn đồng bộ bình thường (chúng có `SK` của mình), nhưng không thêm được máy bằng đăng nhập cho tới khi một máy tạo `AK` mới và đưa các `SK` nó giữ vào. Không gian không máy nào còn giữ khoá thì mất: đó là cái giá của mã hoá đầu cuối, và màn tạo tài khoản phải nói rõ trước khi cho đi tiếp.

### 4.7 Làm chắc đăng nhập

- **Không mật khẩu.** Tài khoản đăng nhập được bằng passkey (WebAuthn), trên Windows là Windows Hello. Phần mở rộng PRF của passkey cho ra một bí mật ổn định theo từng passkey, dùng làm *khoá bọc* thứ ba cho `AK` cạnh mật khẩu và khoá khôi phục: không có gì để quên, và không trang giả nào lừa lấy được. Mật khẩu vẫn là đường mặc định ở đợt đầu; passkey là một lớp bọc thêm, không đổi mô hình.
- **Bước thứ hai.** Mã qua email là mặc định. TOTP là tuỳ chọn, với một lời nhắc: đừng để mã TOTP của chính tài khoản Glyx chỉ nằm trong Authenticator của Glyx trên một máy.
- **Duyệt máy mới, theo từng không gian.** Một không gian có thể đặt *New computers need approval*: máy đăng nhập đúng mật khẩu vẫn chưa nhận được khoá của không gian đó cho tới khi một máy thành viên duyệt. Duyệt không cần cùng lúc (máy thành viên bọc khoá cho khoá công khai của máy mới ở lần mở kế), nhưng chậm tới lần đó, nên mặc định tắt cho *Everything* và là lựa chọn cho không gian nhạy cảm. Với nó, lộ mật khẩu không còn là lộ hết.

### 4.8 Đăng nhập bằng nhà cung cấp, song song mật khẩu

Máy chủ có thể cho trang tài khoản đăng nhập bằng một nhà cung cấp: GitHub, Google, hay một nhà cung cấp OpenID Connect bất kỳ mà chủ máy chủ dựng (`GLYX_SSO_*`, README của máy chủ). Không dựng thì tắt, và nó không đổi khoá cũng không đổi Glyx:

- **Mật khẩu vẫn là khoá của tài khoản.** Nó bọc gốc của nhóm (§4.5), còn nhà cung cấp không đưa ra bí mật nào làm được việc đó. Tài khoản tạo qua nhà cung cấp trên trang cũng đặt mật khẩu ở đó; Glyx đăng nhập bằng login và mật khẩu ấy như mọi tài khoản. Nhà cung cấp không đặt lại được mật khẩu đã quên: khoá khôi phục làm việc đó, trong Glyx (§4.6).
- **Phiên của nhà cung cấp chỉ là phiên của trang.** Nó xem tài khoản, gỡ một máy (§5.5) và đăng xuất. Nó không tạo nhóm, không cho máy vào bằng login, không đổi mật khẩu, bước thứ hai hay email: những việc đó vẫn cần mật khẩu. Ai chiếm được tài khoản ở nhà cung cấp thì thấy các máy và gỡ được một máy, không đọc được gì.
- **Bước thứ hai được hỏi như với mật khẩu.** Tài khoản có authenticator vẫn bị hỏi mã sau nhà cung cấp.
- **Máy chủ giữ:** id của nhà cung cấp, issuer, `sub` của người đó ở đó và email đã xác minh nó đưa (hiện trên trang). Không giữ token nào của nhà cung cấp. Máy chủ tự đổi code lấy ID token (authorization code với PKCE, secret của nó, qua TLS) và kiểm issuer, audience, thời hạn, nonce; với GitHub, vốn không có ID token, nó hỏi API của GitHub bằng access token vừa nhận và giữ id dạng số, thứ không đổi khi đổi tên login.
- Tài khoản nối một nhà cung cấp trên trang (*Sign-in on this page › Connect*), và gỡ một nhà cung cấp, sau một lần đăng nhập **bằng mật khẩu** trong mười phút gần nhất (`PASSWORD_NEEDED` với phiên do nhà cung cấp tạo: nếu không, ai chỉ nắm tài khoản ở nhà cung cấp đó sẽ nối được một nhà cung cấp của riêng mình, và vẫn vào được sau khi cái đầu bị gỡ); một người chỉ nối với một tài khoản.
- **Một lần đăng nhập thuộc về trình duyệt đã bắt đầu nó.** Khi trình duyệt rời sang nhà cung cấp, server trao cho nó một cookie (`glyx_sso`: HttpOnly, SameSite=Lax, mười phút; Secure khi địa chỉ server là HTTPS); đường quay về, và tấm vé mà trang nhận sau đó, chỉ là của trình duyệt đó. Tấm vé bị chuyển đi trong một link (`/#sso=…`) thì ở trình duyệt khác là một lần đăng nhập đã hết hạn.

## 5. Quản lý thiết bị

### 5.1 Một thiết bị

| Trường | Ghi chú |
|---|---|
| `id` | 128 bit ngẫu nhiên, sinh lúc ghi danh; cũng là id máy của chỉ mục backup (`state\backups.json`) từ đó về sau |
| Tên | mặc định tên máy Windows, đổi được; trên máy chủ ở dạng mã hoá |
| Khoá công khai | hai khoá của §4.5; máy chủ chỉ nhận lời gọi có chữ ký của một máy chưa bị gỡ |
| Dấu của máy | băm có khoá của vài dấu hiệu phần cứng, chỉ để gợi ý (§5.6) |
| Vào bằng | đăng nhập, mã mời (do máy nào tạo), khoá khôi phục; lúc nào |
| Thành viên của | các không gian |
| Lần cuối thấy, phiên bản Glyx, còn bao nhiêu khối chưa nhận | để biết máy kia đã có bản mới chưa |
| Trạng thái | *active*, *paused* (tự dừng), *removed*, *wipe pending* |

### 5.2 Trong app: *Settings › Sync › Devices*

```
┌─ Devices ──────────────────────────────────────────────────────────────────────────┐
│ ● HOME-PC (this computer)     Everything, Personal     up to date          [Rename]│
│ ● OFFICE-LAPTOP               Everything               2 h ago · 3 behind    [⋯]   │
│ ○ Waiting: invite K7QF-····   Everything               expires in 6 days   [Cancel]│
│                                                                  [Add a computer…] │
└────────────────────────────────────────────────────────────────────────────────────┘
   ⋯ : Rename · Change what it gets… · This computer replaces it… · Remove… · Remove and erase…
```

### 5.3 Gỡ một máy

*Remove* làm ba việc, theo thứ tự:

1. **Máy chủ thôi nhận chữ ký** của máy đó ngay: nó không tải được gì nữa, kể cả chữ mã hoá.
2. **Đổi đời khoá** của mọi không gian máy đó là thành viên: máy đang thao tác sinh `SK` đời mới, bọc cho các thành viên còn lại, đẩy vòng khoá mới. Từ đó mọi khối ghi bằng khoá mới. Khối cũ được mã hoá lại dần ở nền (máy bị gỡ vốn đã có bản rõ của chúng, nên không gấp).
   **"Các thành viên còn lại" là ai** (2026-12-16): máy chủ liệt kê các máy, và có thể liệt kê một máy của chính nó. Mỗi đời trong vòng khoá đánh dấu thành viên của nó (`members`: với mỗi máy, HMAC bằng khoá của đời đó trên id và khoá công khai X25519 của máy, `crypto::member_tag`), chỉ ai giữ khoá mới làm được: máy đầu tiên tự đánh dấu khi lập nhóm, một máy vào nhóm tự đánh dấu khi vào (và ở lần nhìn đầu tiên nếu dấu đó chưa tới máy chủ), và máy đổi đời khoá đánh dấu mọi máy nó bọc đời mới cho. Đời mới chỉ được bọc cho các máy mà đời mới nhất máy đổi khoá đang giữ đã đánh dấu; một máy máy chủ liệt kê mà không ai đánh dấu thì không nhận gì, máy đã gỡ mà máy chủ liệt kê lại cũng vậy (dấu của nó ở đời trước). Vòng khoá từ trước khi có dấu được nhận như nó là một lần, bởi một máy đã là thành viên từ trước khi có dấu (file trạng thái của nó không nói gì về `marked`): máy như vậy đầu tiên nhìn thấy tự đánh dấu mình và các máy đang được liệt kê lúc đó; sau đó (`marked`, giữ cùng tư cách thành viên) một vòng khoá không có dấu chỉ bọc đời mới cho chính máy đổi khoá. Một máy mới vào chỉ tự đánh dấu mình, bất kể máy chủ đưa nó vòng khoá nào (2026-12-22, §16.8). Lời mời cũng mang khoá công khai gốc của nhóm, máy vào bằng lời mời so nó với khoá máy chủ đưa (`client.rs` `enroll`). Khi tạo hay đổi một không gian, chỉ các máy đã được đánh dấu được đưa ra để chọn (`client.rs` `marked_of`, `service/spaces.rs` `publics`).

   **Trong thư mục** (2026-12-16) ai ghi được vào thư mục cũng ghi được các file của nó, nên các file đó cũng phải qua cùng phép thử: dấu gỡ `r/<máy>.json` chỉ là lời của một thành viên khi có `tags`, mỗi đời khoá người gỡ đang giữ một dấu (`crypto::removal_tag` trên id máy, lúc gỡ, và có yêu cầu xoá không), kiểm bằng một đời mà máy đọc đang giữ (`member.rs` `removal`). Máy bị gỡ chỉ dừng, và chỉ xoá, khi có dấu như vậy (`FolderLine::still_in`, `erase_asked`). Dấu không có `tags` (như Glyx bản trước ghi) hay `removed` trong bản ghi chỉ được tính cho máy vừa không có dấu thành viên hiện tại vừa chưa từng được máy này biết là thành viên, nên gỡ dấu thành viên của một máy rồi đánh dấu gỡ nó cũng không đưa được ai ra. Khoá gốc mới trong `glyx-sync.json` (đổi mã nhóm, `new_code`) chỉ được nhận khi có `root_tag` (`crypto::root_tag` với đời khoá `root_epoch` chỉ ra); nếu không, đời khoá sau vẫn bọc cho khoá gốc máy này đang biết. Lời mời của nhóm thư mục cũng mang khoá gốc, được so với file của nhóm. Từ 2026-12-22 (§16.8), một đời mà máy đọc đang giữ là chưa đủ cho các việc đó: máy đã bị gỡ khỏi nhóm vẫn giữ các đời từ trước khi nó bị gỡ, nên dấu của một dấu gỡ và của một khoá gốc chỉ được tính dưới một đời từ bước của lần gỡ gần nhất mà máy đọc biết trở đi, và một đời mới chỉ được nhận từ một máy mà máy đọc coi là thành viên.
3. **Ghi vào nhật ký thiết bị**, và email nếu có tài khoản.

Dữ liệu đã nằm trên máy bị gỡ thì vẫn ở đó. Hai lệnh có thể đi kèm, khác hẳn nhau về quyền:

| Lệnh | Máy nhận làm gì | Ai ra được |
|---|---|---|
| **Đăng xuất** (*sign out*) | xoá khoá đồng bộ của nó và dừng; **dữ liệu ở lại** | máy chủ, theo yêu cầu từ app hay từ web. Giả mạo được thì cũng chỉ bằng việc bị gỡ |
| **Xoá** (*erase*) | xoá khoá và dữ liệu của các không gian đã đồng bộ (không đụng dữ liệu `local`, backup tại chỗ, file ngoài Glyx) | **chỉ một máy thành viên**, bằng một bằng chứng chỉ ai giữ khoá của không gian mới làm được (`crypto::removal_tag`: id của máy, lúc gỡ, và lệnh), sau khi người dùng xác nhận bằng Windows Hello (§5.6). Máy nhận kiểm nó bằng đời khoá mới nhất nó đang giữ trước khi làm; không có, hay kiểm không khớp, thì nó chỉ bị gỡ và dữ liệu ở lại (§16.8) |

Lệnh xoá không bao giờ là lời của máy chủ: nếu là vậy, ai chiếm được máy chủ hay mật khẩu tài khoản sẽ xoá được dữ liệu trên mọi máy bằng một lời gọi. Phải nói thật trong hộp thoại: một máy không bao giờ mở lại, hay đã bị rút mạng, thì không ai xoá được; lệnh xoá là cho máy thất lạc chứ không chống được kẻ có chủ ý. (Tới 2026-12-22 thì với nhóm trên máy chủ nó đã là lời của máy chủ: chỉ cần máy chủ trả `ERASE` là máy bị gỡ xoá; §16.8 ghi cách nó được kiểm bây giờ.)

Gỡ từ **bảng điều khiển web** (không có máy nào trong tay) làm được bước 1 và lệnh **đăng xuất**; bước 2 chờ máy thành viên đầu tiên mở lên, tự làm rồi báo. Web không ra được lệnh xoá: nó không có khoá nào để ký.

### 5.4 Máy mới vào

Mọi máy thành viên hiện một dải: "OFFICE-LAPTOP joined 21:04, with an invite made on HOME-PC. [OK] [Not me: remove it]". Một máy vào mà không ai mời là dấu hiệu lộ mật khẩu hay mã; nút thứ hai chạy §5.3 và mời đổi mật khẩu.

### 5.5 Bảng điều khiển web

Do `glyx-sync` phục vụ, cho tài khoản: danh sách thiết bị và mã mời còn hạn, gỡ và đăng xuất một máy, nhật ký, hạn mức, đổi email, xoá tài khoản. Nó **không** có khoá nào nên không đọc được dữ liệu, không đổi được thành viên của không gian, không tạo được mã mời, không ra được lệnh xoá dữ liệu trên một máy (§5.3).

### 5.6 Nhận dạng một máy: khoá, không phải fingerprint

"Máy này là OFFICE-LAPTOP" nghĩa là nó **ký được** bằng khoá riêng ghi danh dưới tên đó. Mỗi lời gọi tới máy chủ mang chữ ký Ed25519 trên phương thức, đường dẫn, băm của thân, thời điểm và một số dùng một lần; máy chủ giữ khoá công khai và từ chối chữ ký của máy đã gỡ. Không có thẻ nào để trộm từ log hay proxy rồi dùng lại.

Fingerprint phần cứng không làm danh tính được:

| Dấu hiệu | Vì sao không |
|---|---|
| `MachineGuid` trong registry | đổi khi cài lại Windows; máy ảo nhân bản trùng nhau; chương trình nào cũng đọc được |
| UUID của bo mạch (SMBIOS) | có hãng để trống hay trùng; đổi bo mạch là đổi |
| Serial ổ đĩa, địa chỉ MAC, tên máy | thay ổ, đổi card, MAC ngẫu nhiên của Wi-Fi, người dùng đổi tên |

Điểm chung: đó là thứ **đọc được**, nên ai biết giá trị là giả làm máy đó được; và nó không ổn định theo cách cần (cài lại thì đổi, nhân bản ổ thì trùng). Gửi nó lên máy chủ còn là để lộ một định danh theo dõi được qua mọi dịch vụ.

Nó vẫn có ích làm **gợi ý**. *Dấu của máy* = HMAC, bằng một khoá dẫn từ `AK` (nhóm ẩn danh: từ khoá khôi phục), của `MachineGuid` và UUID bo mạch. Máy chủ không đối chiếu được nó với dịch vụ nào, và hai tài khoản trên cùng một máy cho hai dấu khác nhau. Dùng cho đúng hai việc:

- **Nhận ra máy cũ sau khi cài lại** (§5.7): gợi ý, người dùng xác nhận, không tự động.
- **Phát hiện nhân bản**: hai nơi ký bằng cùng một khoá thiết bị mà dấu khác nhau (ổ bị chép, máy ảo nhân bản) thì cả hai bị dừng, các máy khác được báo, và một bên phải ghi danh lại. Số dùng một lần lặp hay lùi cũng là dấu hiệu đó.

**Khoá gắn vào phần cứng.** Muốn một khoá không thể bị chép khỏi máy thì để TPM giữ nó, không phải đọc fingerprint. Glyx đã đi đường này cho khoá của app (`KeyCredentialManager` của Windows Hello, `svc/lock/hello.rs`). Dùng nó cho mọi lời gọi thì không hợp: Windows có thể hỏi PIN hay vân tay mỗi lần, mà đồng bộ chạy nền liên tục. Nên chia hai mức:

| Việc | Ký bằng |
|---|---|
| Đẩy, kéo, báo trạng thái | khoá thiết bị trong Credential Manager, không hỏi ai |
| Gỡ một máy khác, ra lệnh xoá, thêm máy vào một không gian, đổi thành viên, tạo mã mời cho không gian đòi duyệt | thêm chữ ký của khoá Hello của máy (hoặc PIN của Glyx trên máy không có Hello), tức là có người ngồi trước máy |

Phần mềm chạy dưới tên người dùng đọc được Credential Manager và đồng bộ được như máy đó (§13), nhưng không tự gỡ máy khác hay xoá dữ liệu của chúng được.

### 5.7 Máy này thay cho máy cũ

Cài lại Windows, thay ổ, hay khôi phục từ bản sao lưu cũ đều mất khoá thiết bị: Glyx thấy một máy mới, và dữ liệu lớp *theo máy* của bản cài trước (§6.1) thành của một máy không còn ai dùng. Lúc ghi danh, nếu dấu của máy trùng với một thiết bị đã có, Glyx hỏi: "This looks like OFFICE-LAPTOP, last seen 3 days ago. Is this that computer?" Đồng ý thì máy mới **thay** máy cũ: nhận tên, thành viên không gian, lựa chọn *What this computer gets* và phần dữ liệu theo máy của nó (từ đó ghi tiếp vào đúng chỗ), còn khoá của máy cũ bị gỡ như §5.3. Không trùng dấu thì vẫn làm được bằng tay: *⋯ › This computer replaces it…*. Luôn là một câu hỏi: hai máy cùng một lô của hãng có thể trùng UUID.

## 6. Dữ liệu chung và dữ liệu riêng

### 6.1 Ba lớp

| Lớp | Nằm ở | Ai thấy | Ví dụ |
|---|---|---|---|
| **Chung** (`shared`) | mọi máy thành viên của không gian | cùng một giá trị, gộp theo luật §7.4 | ghi chú, việc, giao dịch, từ đã thuộc |
| **Theo máy** (`device`) | mỗi máy **một bản riêng**, được đồng bộ | máy này sửa bản của nó; bản của máy khác **xem được, không sửa được** | số token Claude mỗi ngày, số phím, lịch sử kiểm của Monitor, kỷ lục gõ |
| **Tại chỗ** (`local`) | chỉ máy này, không rời máy | không máy nào khác | cache, dấu "đã cảnh báo", vị trí cửa sổ, tab đang mở |

Lớp *theo máy* là phần hôm nay thiếu hẳn, và là lý do dữ liệu của hai máy đè nhau. Ví dụ: `days` của Claude usage là "token mỗi ngày" đọc từ log của **máy này**. Đồng bộ nó như dữ liệu chung thì với cùng một ngày, bản ghi sau thắng, và số của máy kia biến mất. Là dữ liệu theo máy thì không có gì để gộp, không bao giờ xung đột, và thẻ có thể hiện "Hôm nay: 1,2 M ở nhà + 3,4 M ở công ty".

Trên đĩa: bản của máy này vẫn ở khoá như hôm nay (không phải chuyển dữ liệu, trang đọc và ghi như cũ); bản của máy khác tới thành các khoá chỉ đọc `@dev/<id máy>/<khoá>`. Gỡ một máy thì bản của nó ở lại như lịch sử, cho tới khi người dùng xoá ở *Settings › Data*.

### 6.2 Ai quyết định lớp

1. **Plugin đề xuất** trong manifest (`"sync": "shared" | "device" | "local"`, §11.1). Mặc định theo `kind`: `user` là `shared`, `state` là `local`, `cache` luôn `local`.
2. **Nơi dữ liệu đến là một không gian** ([profiles.md](profiles.md) §6.6), và người dùng thấy nó dưới dạng một bảng (2026-12-22): *Settings › Sync › Manage synced data* có một cột cho mỗi máy, máy này đứng đầu, và một hàng cho mỗi plugin cùng mỗi bộ sưu tập của nó. Trang này không nhắc tới chữ không gian: mục tích đủ mọi máy thì ở *Everything*, nên máy thêm sau cũng nhận; mục chỉ tích vài máy thì ở không gian gồm đúng những máy đó, có sẵn trong nhóm hoặc được lập lúc ấy (`Spread`, `spread` trong `service/spaces.rs`, lệnh `sync_spread`). Đây là lựa chọn của cả nhóm, như nhau trên mọi máy, và là ranh giới bằng khoá.

```
┌─ Manage synced data ────────────────────────────────────────────────────────────────┐
│ ○ Sync everything      ● Customize what syncs                                       │
│                             OFFICE        LAPTOP       HOME                         │
│ Dashboard                    [x]           [x]          [x]       (always)          │
│ Notes                        [x]           [x]          [x]                         │
│   ▸ Notebook "Work"          [x]           [x]          [ ]                         │
│ Portfolio                    [x]           [ ]          [ ]                         │
│ Claude usage                 [x]           [x]          [x]       (its own numbers) │
│ HOME no longer gets Notes › Work, and asks whether to keep…    [Discard] [Apply]    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Các dấu tích chờ tới *Apply*: thanh này nói bằng lời điều sắp xảy ra rồi gửi tất cả một lần, Windows Hello chỉ hỏi một lần, và không có gì đi qua một không gian không ai chọn. Ô của máy này luôn được tích, vì dữ liệu chỉ chuyển được từ máy đang có nó. Một không gian không bao giờ được thêm bớt thành viên vì một dấu tích, do có thể còn dữ liệu khác trong đó. Khi chưa bật đồng bộ (*Customize…* lúc thiết lập) hoặc khi nhóm chỉ có một máy, một cột đại diện cho các máy thêm sau này; mục bỏ tích ở đó trước khi bật được đặt vào không gian riêng của máy này trước vòng đồng bộ đầu tiên (`start_keeping`, tham số `here` của `sync_start`), nên không bao giờ được gửi cho mọi máy.

Các dòng con ("Notebook Work") là *bộ sưu tập* do plugin khai (§6.7); plugin không khai thì chỉ chọn được theo cả plugin. Dữ liệu riêng của từng máy (`device`, Claude usage) ở *Everything* và không có lựa chọn (§16.7, 10).

Trước đây mỗi máy tự tắt một plugin hay một bộ sưu tập (*Don't bring here*, *Keep here only*): lựa chọn của máy khách, không phải ranh giới, máy vào nhóm sau không biết. Công tắc đang tắt vẫn giữ hiệu lực ở máy đó (`off`, `offCollections` trong file trạng thái của nó), và hàng của nó nói vậy: ô của máy này để trống, tích vào thì nó đồng bộ lại ở đây.

Chuyển vào không gian mà một máy không ở (ô của máy đó bị bỏ tích trong bảng) thì dữ liệu thôi đồng bộ ở máy đó, và máy đó hỏi giữ hay xoá bản của nó (§16.7, 8).

### 6.3 Không gian: tách công việc và cá nhân bằng khoá

Một không gian có khoá riêng, và mỗi dòng dữ liệu thuộc đúng một không gian (mặc định *Everything*). Chuyển Portfolio và sổ "Home" của Notes sang *Personal*, mà máy công ty không là thành viên: máy đó không có khoá, nên không tải được, không mở được, và nếu quản trị của công ty chép cả ổ cũng không thấy gì.

- Tạo, đổi tên, đổi thành viên của không gian: từ một máy thành viên. Thêm một máy vào không gian nó chưa ở: một máy thành viên bọc khoá cho nó (không cần cùng mở: bọc cho khoá công khai của nó, lần tới nó mở lên là nhận), hoặc chính máy đó sau khi gõ mật khẩu.
- Chuyển một dòng dữ liệu giữa hai không gian là mã hoá lại bằng khoá khác và xoá khối cũ; máy không còn là thành viên xoá bản tại chỗ của nó.
- Đợt đầu chỉ có *Everything*; mô hình khoá sẵn cho nhiều không gian từ ngày đầu để về sau không phải đổi định dạng.

### 6.4 Dashboard

`glyx.yml` không phải một khối duy nhất: nó gồm những phần có lớp khác nhau.

| Phần của `glyx.yml` | Mặc định | Vì sao |
|---|---|---|
| Các trang và widget trên đó | chung, **từng trang** tắt được | máy công ty thường có thêm trang "Work"; nhà có trang "Home" |
| `theme`, `profiles` | chung, luôn luôn | `moments` là của từng máy ([profiles.md](profiles.md) §6.2) |
| `window` (chế độ cửa sổ, luôn trên cùng), `label` (tray, pill) | theo máy này | phụ thuộc màn hình và thói quen ở từng nơi |
| `services`, `apps`, `pet`, `assistant` | chung | |

- **Từng trang.** Trang có `sync: false` trong `glyx.yml` chỉ ở máy này: không được gửi đi, và dữ liệu `@w/<id>` của các widget trên đó cũng tại chỗ. Trang chung là **một khối cho mỗi trang**, nên hai máy sửa hai trang khác nhau không đụng nhau (tốt hơn hẳn cả-file-thắng-thua). Thứ tự các trang chung là một danh sách gộp theo id; trang riêng của máy chen vào đúng chỗ nó đang đứng ở máy đó.
- **Lần đầu** một máy chia sẻ dashboard (nó vào nhóm, hoặc cập nhật từ bản Glyx có công tắc *Dashboard* đang tắt; giờ không còn công tắc), trang của nó thành một profile riêng, có id, và phần cài đặt chung nó gặp giữ profile của nó sau profile của máy kia: hai dashboard nằm cạnh nhau ([profiles.md](profiles.md) §6.5).
- Cần cho việc này: trang có `id` ổn định (ghi vào file như id của widget, `pin_ids`), và id widget tạo trên hai máy không trùng nhau (hậu tố ngẫu nhiên thay cho số đếm, widget-data.md §8.3).
- **`glyx.yml` trên mỗi máy vẫn là gốc, và là file của người dùng.** Đồng bộ không dựng lại file từ các khối: một trang đổi ở máy kia được áp vào file ở đây bằng chính bộ sửa của Settings (`settings/patch.rs`), chỉ chạm vào trang đó, qua `write_with_backup`. Khối của một trang là nội dung của nó, không có comment: **comment là của file trên từng máy, không đi theo**, và comment ở những phần không bị chạm được giữ nguyên. Thay đổi tới mà không áp được nếu không bỏ comment của chính trang đó thì theo đúng luật Settings đang dùng (`dropComments` trong prefs của máy): đã chọn *Always save* thì áp; chưa thì dashboard của máy này tạm dừng nhận, với một dải "A change from HOME-PC would drop the comments in this page. [Apply] [Keep mine]". Sửa tay file ở đây thì watcher của config thấy như hôm nay, và trang nào đổi thì khối của trang đó được đẩy.
- Hai máy sửa **cùng một trang**: bản sau thắng, bản thua thành một backup có ngày ở máy thua, kèm dải "This page was changed on OFFICE-LAPTOP. [Keep theirs] [Put mine back]".
- **Option riêng theo máy.** Một option của widget có thể chỉ đúng ở một máy: ổ đĩa của System, thành phố của Weather, màn hình của Wallpaper. Manifest đánh dấu `"device": true` trên option; người dùng cũng bật được "Only on this computer" cho bất kỳ option nào trong ngăn Settings của widget. Giá trị đó nằm ở `state\device-config.json` của máy và phủ lên giá trị chung lúc nạp config; `glyx.yml` chung không đổi. Option giữ ở máy này rồi bị xoá trống thì ở đây vẫn trống (chữ là `""`, danh sách là `[]`) dù `glyx.yml` có giá trị; số hay lựa chọn không có giá trị trống, xoá trống thì quay về giá trị chung. Option manifest đánh dấu, đang ở mặc định và chưa lưu ở đâu, không phải là thay đổi cần lưu.

### 6.5 Bảng mặc định cho những gì đang có

| Thứ | Lớp mặc định |
|---|---|
| State `kind: "user"`, `scope: "plugin"` | chung |
| State `kind: "state"`, `scope: "plugin"` | tại chỗ; plugin nâng lên bằng `sync` |
| State `scope: "widget"` (`@w/<id>/…`) | theo trang chứa widget |
| Token, API key của widget | tại chỗ; *Sync* là một lựa chọn riêng, luôn mã hoá |
| Tài khoản Authenticator | tại chỗ (§15) |
| Danh sách plugin cài thêm (id, phiên bản, nguồn, SHA-256) | chung; máy kia được mời cài, hộp thoại tin cậy vẫn hỏi trên từng máy |
| Số phím (`state\keys.json`), bản ghi mạng, AI usage của host | theo máy, khi các dịch vụ đó được nối vào (sau) |
| `state\prefs.json`, vị trí pill, hình nền, chỉ mục backup, backup, thùng rác, cache, `@import/…`, khoá chưa khai báo | tại chỗ, không đổi được |

### 6.6 Plugin dựng sẵn phải rà lại

Trước khi bật đồng bộ, mỗi state `user` của plugin dựng sẵn phải được hỏi: *giá trị này là của người, hay của máy?* Đã thấy: `weeks`, `days` của Claude usage và ChatGPT usage, `history` của Monitor, `devs` và `lastTest` của Network là **theo máy**. Khai sai thành chung thì đồng bộ làm mất số liệu thay vì giữ nó. Một test của repo nên đòi mọi state `user` của plugin dựng sẵn khai `sync` tường minh.

### 6.7 Bộ sưu tập: chọn dưới mức plugin

Host chỉ thấy khoá (`note:k3f9`), không biết ghi chú đó thuộc sổ nào, nên tự nó chỉ cho chọn theo cả plugin hay theo từng khoá. Để chọn "sổ Work về máy công ty, sổ Home thì không", plugin gắn mỗi khoá vào một **bộ sưu tập** (collection):

- Plugin khai trong manifest state nào giữ danh sách bộ sưu tập (`"collections": "notebooks"`: một map `{ id: { name } }`, bản thân nó là dữ liệu chung), và khi mở một state có khoá theo tham số thì nói khoá đó thuộc bộ nào (§11.1). Host ghi nhãn cạnh `rev` của khoá (`@meta.col[<khoá>]`), nên nó đi cùng nhóm của khoá.
- *What this computer gets* và việc gán **không gian** (§6.3) đều theo bộ sưu tập: một bộ thuộc đúng một không gian; chuyển một ghi chú sang sổ khác là đổi nhãn, và nếu sổ kia ở không gian khác thì khối được mã hoá lại bằng khoá của không gian đó.
- Khoá không có nhãn thuộc bộ mặc định của plugin. Plugin có thể dùng ngay To-do (`todo:<danh sách>`: mỗi danh sách một bộ) và Notes (theo sổ).

### 6.8 Hai máy khác phiên bản plugin

Dữ liệu ở phiên bản dữ liệu `v` khác chờ ở `@import/<khoá>` cho tới khi plugin ở máy này được cập nhật (§7.4). Chờ im lặng là mất dữ liệu trong mắt người dùng, nên: dòng của plugin đó ở *Settings › Sync* nói "Waiting for Notes 1.5 on this computer (HOME-PC has it)" kèm nút cập nhật, và danh sách plugin cài thêm đi cùng đồng bộ (§6.5) để hai máy lên cùng phiên bản.

## 7. Động cơ

### 7.1 Đơn vị: nhóm của một khoá

Thứ được đẩy đi là đúng thứ kho ghi xuống đĩa cho một khoá (`disk.rs` `build`): giá trị, `@at/<khoá>`, `rev`, `v`, `gone`, cộng `plugin`, `key`, `epoch` của plugin và id máy ghi. Một khối cho mỗi khoá:

```
tên   = HMAC(khoá tên của không gian, lớp ‖ [id máy] ‖ plugin ‖ khoá)     (máy chủ không biết khoá nào của plugin nào)
thân  = ChaCha20-Poly1305(SK đời e, zstd(JSON của nhóm)), kèm số đời và số định dạng
```

Khối `device` mang id máy trong tên, nên mỗi máy ghi khối của riêng nó và không bao giờ có hai người ghi một khối. Nhóm lớn hơn 256 KB được cắt mảnh (§7.11). Thêm cho mỗi plugin một khối `@meta` (epoch, khai báo `decl`, phiên bản), và các khối của dashboard (§6.4).

### 7.2 Chỉ mục (`state\sync.json`, riêng từng máy)

Cho mỗi khối: phiên bản trên máy chủ lần cuối máy này thấy (`seq`), và dấu của bản tại chỗ lúc đó (`epoch`, `rev`, dấu nội dung). Từ đó ra: *ở đây đã đổi chưa*, *ở kia đã đổi chưa*, và con trỏ cho lần kéo sau. Chỉ mục mất thì dựng lại bằng một lần đồng bộ đầy đủ, không mất dữ liệu.

### 7.3 Đẩy

Kho báo cho động cơ mỗi khi nhóm của một khoá được lưu (một callback như `on_outside`; kho không biết gì về mạng). Động cơ hỏi lớp và lựa chọn của máy (§6.2), gom 1 giây (`user`) hoặc 5 giây (còn lại), rồi: dựng nhóm dưới khoá của plugin, mã hoá, `put(tên, thân, nếu-phiên-bản = seq đã thấy)`. Bị từ chối vì máy kia đã ghi trước: kéo, gộp, đẩy lại.

Đẩy không bao giờ chặn lời ghi của trang. Mất mạng thì khối ở lại hàng bẩn (suy ra từ chỉ mục, nên sống qua lần khởi động lại) và được thử lại với nhịp giãn dần.

### 7.4 Kéo và gộp

Với mỗi khối `shared` đổi ở xa, áp **đúng bảng quyết định của widget-data.md §5.3.9**, hôm nay nằm trong `outside.rs`:

| Ở đây, từ lần đồng bộ trước | Kết quả |
|---|---|
| không đổi | bản từ xa thay bản ở đây |
| đã đổi | gộp theo §9.4 với ghi chú mục đã xoá của bản từ xa: set hợp, map và list theo mục, mục mới hơn (theo đồng hồ của khoá) thắng, mục bên kia đã xoá sau lần sửa cuối ở đây thì mất; `rev` cao hơn cả hai; kết quả được đẩy lại |
| khoá bị xoá ở xa | xoá ở đây, trừ khi ở đây đã đổi |
| `epoch` của plugin khác (bên kia đã *Xoá hết*) | nhận epoch và dữ liệu bên kia; thay đổi chưa đẩy ở đây được giữ |
| phiên bản dữ liệu `v` khác | chờ ở `@import/<khoá>` cho trang của plugin đưa lên phiên bản của nó |
| plugin chưa cài ở đây | ghi kèm `decl`, dùng khi plugin được cài |

Khối `device` của máy khác: ghi thẳng vào `@dev/<id>/<khoá>`, không gộp gì.

Việc phải làm trong code: tách phần "một nhóm từ ngoài tới" của `outside.rs` khỏi phần "một file đổi trên đĩa", để cả hai nguồn gọi chung một hàm. Trang được báo với `by: "sync"` và máy đã ghi (§11.3).

**Giá trị đơn (`shape: "value"`) đổi ở cả hai máy.** Hôm nay: giữ bản ở đây, nên hai máy sẽ đẩy đè nhau mãi. Luật mới: mỗi khoá có thời điểm sửa cuối theo đồng hồ của khoá; **bản muộn hơn thắng** (bằng nhau thì id máy lớn hơn), bản thua được giữ 30 ngày ở `@lost/<khoá>`, thấy và lấy lại được ở *Settings › Data*. Plugin gộp được thì khai `merge` (§11.2).

### 7.5 Lịch sử phiên bản

Máy chủ có bật thì giữ các bản trước của từng khối (mặc định 30 ngày, 20 bản mỗi khối). *Settings › Data* có thêm *Earlier versions…* cho một dòng dữ liệu: tải bản cũ, mở, xem trước, rồi khôi phục **như một lần nhập** (gộp, không lấy gì ra), với bản an toàn trước. Đây là "hoàn tác qua mọi máy", thứ mà bản chụp tại chỗ không cho.

### 7.6 Lần đầu, và máy vắng lâu

**Vào khi cả hai bên đã có dữ liệu** là một lần *nhập*, không phải một lần gộp hai máy: không gì bị lấy ra, set hợp, mục mới hơn thắng. Trước đó: một bản an toàn, và màn xem trước nói rõ sẽ thêm gì, dùng `merge_dry` sẵn có.

**Ghi chú mục đã xoá sống tới khi mọi máy đã thấy nó.** Hôm nay nó sống đúng 90 ngày (`GONE_MS`), vì kho không biết có những máy nào. Có danh sách thiết bị thì biết: mỗi máy báo lên thời điểm (theo đồng hồ của khoá) mà nó đã nhận hết mọi thay đổi trước đó; máy chủ trả về mốc nhỏ nhất trong các máy *đang hoạt động* của không gian. Một ghi chú xoá chỉ được dọn khi nó cũ hơn mốc đó, và không sớm hơn 30 ngày. Máy vắng một tháng rưỡi quay lại vẫn được báo đủ những gì đã xoá.

**Máy vắng quá 180 ngày** bị đánh dấu *stale*: nó ra khỏi phép tính mốc (để một máy bỏ quên không giữ ghi chú xoá mãi mãi), vẫn ở trong danh sách, và lần tới mở lên phải làm lại như lần đầu, sau khi được nói rằng thứ đã xoá trong lúc vắng có thể quay lại. Vận chuyển không có máy chủ không có mốc chung: ở đó giữ 90 ngày như hôm nay.

### 7.7 Cầu chì

Một lần kéo sắp lấy ra hơn 30% số mục của một khoá `user`, hoặc sắp xoá hơn 5 khoá `user`: động cơ **dừng**, chụp bản an toàn, và hỏi, kèm tên máy đã gây ra. Đồng bộ là cách nhanh nhất để nhân một sai lầm ra mọi máy.

### 7.8 Nhịp

| | Máy chủ Glyx | Thư mục, WebDAV |
|---|---|---|
| Đẩy | 1 đến 5 giây sau khi lưu | như trái |
| Kéo | giữ một kết nối chờ, nên vài giây | hỏi lại mỗi 30 đến 60 giây |
| Cửa sổ ẩn, pin tiết kiệm | mỗi 5 phút | mỗi 15 phút |
| Quit, tắt máy | đẩy nốt hàng bẩn trong hạn 1,5 giây của `settle.rs` và `shutdown.rs`; không kịp thì lần mở sau | như trái |

### 7.9 Thứ tự của một danh sách

Hôm nay đổi chỗ một mục không được ghi thời điểm (`@at` chỉ đổi khi chèn hay sửa nội dung), và khi cả hai máy cùng sửa một `list` thì thứ tự của máy đang gộp ở lại: việc sắp xếp lại ở máy kia mất, không ai được báo. Với To-do đó là lỗi nhìn thấy được.

Thứ tự phải là dữ liệu của từng mục: mỗi mục có một **vị trí** (chỉ số phân số, một chuỗi so được, luôn chèn được vào giữa hai chuỗi khác) và thời điểm đổi vị trí lần cuối, giữ cạnh `rev` của khoá (`@meta.pos[<khoá>] = { id: [vị trí, thời điểm] }`). Danh sách là các mục xếp theo vị trí, bằng nhau thì theo id. Khi gộp, mỗi mục lấy vị trí có thời điểm muộn hơn: A kéo việc x lên đầu, B thêm việc y, kết quả có cả hai. `move`, `insert at` của SDK không đổi; host đổi vị trí của đúng mục bị chạm. Dữ liệu cũ nhận vị trí theo thứ tự đang có ở lần ghi đầu. Việc này nằm trong kho, làm ở đợt 0, và có ích cả cho đồng bộ qua thư mục hôm nay.

### 7.10 Nhiều khoá, một lần

Notes giữ thân ghi chú ở `note:<id>` và mục lục ở `notes`. Áp từng khối một thì máy kia có lúc thấy mục lục trỏ tới ghi chú chưa tới, và nếu bị cắt giữa chừng thì lệch cho tới lần sau. Ba tầng:

1. **Plugin**: một lời ghi nhiều khoá của cùng plugin, được cả hoặc không được gì, dưới một lần giữ khoá và một lần lưu (`host.states.write([...])`, việc còn nợ ở data-safety.md §9).
2. **Đẩy**: các khối bẩn từ cùng một lần lưu đi trong **một lô**; máy chủ nhận cả lô hoặc từ chối cả lô (mỗi khối vẫn kèm phiên bản mong đợi), và ghi chung một số lô.
3. **Kéo**: `changes` trả số lô; máy nhận tải đủ các khối của một lô rồi mới áp, dưới một lần giữ khoá của plugin, và trang được báo một lần.

### 7.11 Băng thông

- **Cắt mảnh theo nội dung.** Đẩy cả khối mỗi lần đổi là đẩy lại cả một bảng 8 MB khi sửa một hàng. Nhóm lớn hơn 256 KB được cắt như `disk.rs` `split` đã cắt trên đĩa (ranh giới do nội dung quyết định, nên sửa một mục chỉ đổi mảnh chứa nó). Mỗi mảnh là một khối đặt tên theo băm có khoá của nội dung; khối của khoá chỉ liệt kê các mảnh. Chỉ mảnh máy chủ chưa có mới được gửi; mảnh không còn khối nào nhắc tới được dọn sau hạn của lịch sử phiên bản.
- **Văn bản đang gõ.** Giá trị `user` lớn hơn 4 KB đổi liên tục (một ghi chú đang viết) chờ 10 giây yên, tối đa 30 giây, thay vì 1 giây: trên đĩa nó vẫn được lưu ngay như hôm nay, chỉ việc gửi đi là thưa hơn. Máy chủ gộp các phiên bản của một khối trong vòng 5 phút thành một bản trong lịch sử, để lịch sử là các bản đáng quay lại chứ không phải từng nhịp gõ.
- **Mạng tính tiền, pin tiết kiệm**: chỉ dữ liệu `user`, các lớp khác chờ; nhịp như §7.8.
- **Che cỡ**: thân khối được độn lên bậc cỡ gần nhất (bội của 1 KB, rồi 16 KB), để máy chủ không đoán được ghi chú nào vừa dài thêm một dòng.

### 7.12 Tin được vào việc "đã đồng bộ"

- **Kiểm chéo hội tụ.** Sau khi áp phiên bản `seq` của một khối, mỗi máy tính băm có khoá của nội dung đã giải mã (JSON chuẩn hoá: khoá xếp thứ tự) và báo `(tên, seq, băm)` lên theo lô. Hai máy cùng `seq` mà khác băm nghĩa là luật gộp, hay chính Glyx, có lỗi mà không ai thấy. Máy chủ so (nó không cần hiểu băm), báo cả hai; mỗi máy kéo lại khối đó, chụp bản an toàn nếu nội dung sẽ đổi, và ghi vào nhật ký đồng bộ. Không có việc này thì "Up to date" chỉ là "không còn gì để gửi", không phải "hai máy giống nhau".
- **Chạy thử.** Một chế độ chỉ so, không ghi: máy đẩy và kéo như thật vào một bản sao trong bộ nhớ, và báo những gì nó *sẽ* đổi. Bật mặc định trong những tuần đầu của mỗi đợt, và có trong *Diagnostics* cho người muốn xem trước khi tin.
- **Giờ của máy chủ.** Mỗi trả lời mang giờ của máy chủ. Máy lệch quá 2 phút thấy cảnh báo ở *Data health*; và thời điểm đóng cho một thay đổi dùng đồng hồ đã chỉnh theo độ lệch đo lần cuối, nên hai máy lệch đồng hồ so được với nhau cả khi chưa thấy bản của nhau (giới hạn còn lại ở data-safety.md §10.3).
- **Nhật ký đồng bộ**: mỗi lần gộp ghi cái gì thắng, cái gì vào `@lost/`, máy nào ghi; xuất được cho một báo lỗi mà không kèm dữ liệu.

## 8. Vận chuyển

```rust
trait Transport {
    fn changes(&self, since: Cursor, wait: Duration) -> Result<(Vec<Change>, Cursor)>;
    fn get(&self, name: &Name) -> Result<Option<(Vec<u8>, Version)>>;
    /// Ghi nếu phiên bản trên kia còn là `expect` (None: chưa có). Khác thì `Conflict`.
    fn put(&self, name: &Name, body: &[u8], expect: Option<Version>) -> Result<Version, PutError>;
    fn delete(&self, name: &Name, expect: Version) -> Result<(), PutError>;
}
```

| Vận chuyển | Tài khoản | Thiết bị | Thời gian thực | Đợt |
|---|---|---|---|---|
| **Máy chủ glyx-sync** (của Glyx hay tự dựng) | có | đủ: gỡ có hiệu lực ngay, lệnh đăng xuất và xoá, nhật ký, email, kiểm chéo | có | 2 |
| **Thư mục** (ổ mạng, hay một thư mục trong OneDrive chỉ chứa khối đã mã hoá) | không | danh sách và vòng khoá là khối trong thư mục; gỡ = đổi đời khoá, **không** cắt được quyền đọc chữ mã hoá | hỏi lại | 1 |
| **WebDAV**, **S3** | không | như thư mục | hỏi lại | 4 |
| **Git** | không | như thư mục | hỏi lại | sau, thử nghiệm (§12) |

Mã mời trên vận chuyển không có máy chủ là một khối có hạn ghi trong thân; máy đọc tự bỏ qua khối quá hạn. Không ai ép được việc dùng một lần, nên ở đó hạn mặc định là 1 ngày.

## 9. Máy chủ

Một kho khối có phiên bản, cộng sổ tài khoản và thiết bị. Nó không giải mã, không gộp, không biết plugin là gì.

```
Tài khoản   POST /v1/accounts · /v1/sessions (mật khẩu đã dẫn xuất + mã email) · PUT /v1/account/keys (AK đã bọc)
Nhóm        POST /v1/groups (ẩn danh) · POST /v1/groups/{id}/claim (nâng lên tài khoản)
Thiết bị    GET/POST /v1/g/{id}/devices · PATCH (tên) · DELETE (gỡ) · POST .../signout · POST .../erase (lệnh đã ký bởi một thành viên)
            POST .../replace (máy này thay máy kia, §5.7) · PUT .../ack (mốc đã nhận, băm kiểm chéo §7.12)
Mã mời      PUT /v1/invites/{tên} (thân, hạn, số lần) · GET (một lần, đếm lần sai theo IP) · DELETE
Vòng khoá   GET/PUT /v1/g/{id}/spaces/{s}/keyring        If-Match
Khối        GET /v1/g/{id}/changes?since=&wait= · GET/PUT/DELETE /v1/g/{id}/o/{tên}    If-Match | If-None-Match
            POST /v1/g/{id}/batch (nhiều khối, được cả hoặc không được gì, §7.10) · HEAD/PUT /v1/g/{id}/p/{băm} (mảnh, §7.11)
Lịch sử     GET /v1/g/{id}/o/{tên}/versions · GET .../versions/{seq}
Bản chụp    PUT/GET /v1/g/{id}/snapshots/{stamp}
Nhật ký     GET /v1/g/{id}/log      (máy vào, máy bị gỡ, đổi khoá, lệnh xoá; ai, lúc nào, từ IP nào)
```

- Mỗi lời gọi mang **chữ ký của thiết bị** (§5.6), không phải một bí mật chung hay một thẻ dùng lại được: gỡ một máy không đụng máy khác, và lời gọi bắt được trên đường không phát lại được.
- Mỗi trả lời mang giờ của máy chủ (§7.12).
- **Chống lạm dụng.** Một nhóm ẩn danh là chỗ lưu dữ liệu mã hoá miễn phí cho bất kỳ ai, nên máy chủ mở ra Internet cần: hạn mức nhỏ cho nhóm ẩn danh (mặc định 50 MB), xoá nhóm ẩn danh không ai dùng 90 ngày, giới hạn số nhóm tạo theo IP, và một bài toán tốn công nhỏ lúc tạo. `--anonymous off` tắt hẳn chế độ này.
- `seq` tăng dần trong một nhóm; `changes` là một lần đọc theo `seq`.
- Hạn mức: một khối 16 MB; nhóm, lịch sử và bản chụp theo cấu hình hay theo gói.
- Lưu: SQLite, thân khối trong đó hoặc trên đĩa. Sao lưu máy chủ là chép một thư mục.

**Tự dựng.** `glyx-sync` là một crate trong workspace, một file chạy tĩnh và một image Docker, **cùng mã nguồn và đủ tính năng** như máy chủ Glyx vận hành:

```
glyx-sync --listen 0.0.0.0:8443 --data /var/lib/glyx-sync \
          --signup open|invite|closed --anonymous on|off \
          --quota 1GB --history 30d --mail smtp://…
```

`--signup invite`: chỉ ai có token mời của quản trị mới tạo được tài khoản (máy chủ gia đình mở ra Internet). Không có `--mail` thì bỏ bước mã email, và báo máy mới chỉ hiện trong app. TLS do reverse proxy lo, hoặc `--tls-cert/--tls-key`. Máy khách từ chối địa chỉ không phải `https`, trừ `localhost` và mạng nội bộ khi người dùng xác nhận.

Đổi máy chủ là *Change where it syncs*: đẩy lại mọi khối và vòng khoá sang chỗ mới; các máy khác được báo địa chỉ mới qua một khối chuyển hướng ở chỗ cũ.

## 10. Giao diện

*Settings › Sync*, một trang của Settings, không phải mini app. Sync và Backup là hai trang (2026-12-22): Sync giữ nhiều máy giống nhau, nên xoá ở một máy là xoá ở mọi máy; Backup cất bản cũ, và một máy cũng dùng được. Cuối mỗi trang có một dòng dẫn sang trang kia.

```
┌─ Sync (Preview) ────────────────────────────────────────────────────────────────────┐
│ ○ Off                                                                               │
│ 1. Choose the way it works                                                          │
│ ┌ ☁ Glyx's server ● ┐ ┌ ▤ Your own server ○ ┐ ┌ ▢ Your folder ○ ┐                   │
│ │ kept in · account │ │  the same four      │ │  the same four  │                   │
│ │ speed · adding    │ │  facts              │ │  facts          │                   │
│ └───────────────────┘ └─────────────────────┘ └─────────────────┘                   │
│ 2. This computer                               [Start a new group | Join a group]   │
│    What syncs: everything                                          [Customize…]     │
│    A recovery key is shown next                                 [Start syncing]     │
└─────────────────────────────────────────────────────────────────────────────────────┘
        ▼
┌─ Sync ──────────────────────────────────────────────────────────────────────────────┐
│ ● Up to date · last round 12 s ago                       [Sync now] [Pause]         │
│ Waiting for you          (only when something does)                                 │
│ The way it works         ☁ Glyx's server · signed in as you@…       [Change it…]    │
│ Computers                                                        [Add a computer…]  │
│ Data                     Manage synced data                                      ›  │
│ More                     Account · Earlier versions · Activity · Leave the group    │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

- **Ba chế độ** (`src/sync-setup.js` `WAYS`) được phân biệt bằng cùng bốn điều để so được với nhau: dữ liệu giữ ở đâu, có cần tài khoản không, nhanh chậm thế nào, thêm máy bằng gì. Máy chủ của Glyx và lập nhóm mới được chọn sẵn, nên bắt đầu chỉ cần một lần bấm.
- **Waiting for you** gom những gì cần câu trả lời: máy vừa vào nhóm, thay đổi bị giữ lại, thay đổi của dashboard đang chờ hay đã bị thay, dữ liệu thôi về máy này.
- *Manage synced data*, *Account* và *Activity* mở thành trang con, có nút quay lại.
- **Đổi chế độ** là rời nhóm rồi thiết lập lại; *Change it…* nói vậy trước. Nhóm không được mang từ thư mục sang máy chủ.
- Trạng thái cũng hiện ở *Data health*: số khối chờ đẩy, lỗi cuối, cầu chì đang giữ.
- Lỗi được nói ra như lỗi lưu (mục K3 của checklist): mất mạng lâu, hết hạn mức, máy này đã bị gỡ, khoá đã đổi đời mà chưa nhận được, hiện thành một dải dưới thanh tiêu đề.
- Tạo tài khoản không cho đi tiếp trước khi khoá khôi phục đã được lưu hay in (và xác nhận bằng cách gõ lại 4 ký tự cuối).
- Dữ liệu đang chờ một phiên bản plugin mới hơn được nói ra ở dòng của plugin đó (§6.8), không nằm im.
- Thao tác đổi quyền của máy khác (gỡ, xoá, thêm vào không gian) hỏi Windows Hello hay PIN của Glyx trước khi ký (§5.6).

## 11. Phần cho plugin

Dữ liệu của mini app được đồng bộ **mà không cần gọi SDK nào**: đồng bộ đứng dưới kho, nơi mọi lời ghi đi qua. Thứ plugin cần làm là **nói dữ liệu của nó thuộc lớp nào**, và SDK mở thêm ba thứ:

### 11.1 Manifest: `sync`

```json
"state": {
  "notes":  { "scope": "plugin", "kind": "user", "shape": "map" },
  "days":   { "scope": "plugin", "kind": "user", "shape": "map", "sync": "device" },
  "read":   { "scope": "plugin", "kind": "state", "shape": "map", "maxAge": "30d", "sync": "shared" },
  "alerted":{ "scope": "plugin", "kind": "state", "shape": "map" }
}
```

`"shared" | "device" | "local"`; mặc định theo §6.2. `plugins.rs` kiểm: `cache` chỉ được `local`. Option trong `config` có thêm `"device": true` (§6.4).

Bộ sưu tập (§6.7): manifest có `"collections": "notebooks"` (tên một state `map` chung, `{ id: { name } }`), và trang nói khoá thuộc bộ nào khi mở nó:

```js
const note = await host.state("note", { key: `note:${id}`, collection: notebookId });
await note.setCollection(otherNotebookId);      // chuyển sổ; khác không gian thì host mã hoá lại
```

### 11.2 SDK: bản của các máy khác, và `merge`

```js
const days = await host.state("days");           // khai "sync": "device"
days.value;                                      // bản của máy này, đọc và ghi như mọi state
days.devices;                                    // [{ id, name, me, value, at }]: mọi máy, kể cả máy này; chỉ đọc
days.onChange((value, info) => …);               // info.device có khi bản của máy khác đổi

host.widget({
  state: {
    note: {
      default: { text: "" },
      // "shared", giá trị đơn, cả hai máy đã sửa. base: bản chung cuối nếu host còn giữ.
      merge: (mine, theirs, base) => ({ ...mine, text: mergeLines(base?.text, mine.text, theirs.text) }),
    },
  },
});
```

`devices` là thứ làm lớp *theo máy* có ích: thẻ cộng, so sánh hay tách theo máy tuỳ nó. Không có `merge` thì bản muộn hơn thắng (§7.4); có thì bản từ xa chờ ở `@import/<khoá>` và trang gộp, dùng cơ chế `merge_held` sẵn có.

### 11.3 Biết thay đổi đến từ đâu

`info.by === "sync"` và `info.device = { id, name }` (hôm nay thay đổi từ ngoài là `"host"`), để plugin không phát lại một thông báo máy kia đã phát, hay không giật con trỏ khi đang gõ. `host.device` cho id và tên máy này. `host.sync.status()` (chỉ đọc: `off | syncing | synced | offline | error`) cho mini app muốn hiện "đã đồng bộ"; không lộ tài khoản, mã hay địa chỉ.

### 11.4 Đồng bộ có nên là một mini app?

Không cho phần lõi (§3). Phần **vận chuyển** thì mở được cho bên thứ ba một cách an toàn, vì khối đã mã hoá trước khi rời host: một plugin vận chuyển chỉ cầm chữ mã hoá và tên đã băm.

```js
// contributes.syncProviders: [{ id: "webdav", entry: "provider.html" }]   (để sau)
host.syncProvider({ changes, get, put, delete });   // body: ArrayBuffer đã mã hoá; put ném { code: "CONFLICT" }
```

Để sau các vận chuyển dựng sẵn: plugin chạy trong một frame của webview (bị gỡ khi shell nghỉ, không chạy lúc tắt máy) và mọi khối đi qua cầu nối hai lần. Host luôn coi nó là không đáng tin về **độ sẵn sàng** (hàng bẩn và thử lại ở host), dù không cần tin nó về **bí mật**. Plugin vận chuyển không có tài khoản hay thu hồi thiết bị (§8).

## 12. Git

| | |
|---|---|
| **Được** | Ai cũng có sẵn chỗ để; tự dựng dễ; đẩy không tua nhanh được bị từ chối, đúng là "ghi có điều kiện" |
| **Mất khi mã hoá đầu cuối** | Khối mã hoá không nén delta được: mỗi lần sửa là một blob mới, kho phình mãi. Diff và lịch sử, lý do chính để chọn git, không đọc được |
| **Mất về thời gian thực** | Không có kênh báo; ghi vài giây một lần là trái với cách các dịch vụ git muốn được dùng |
| **Mất về quản lý** | Không tài khoản Glyx, không thu hồi thiết bị, không lệnh xoá; quyền là quyền của kho git |
| **Gộp** | Không được để git gộp JSON theo dòng: phải `fetch`, đọc từng file phía kia như một khối từ xa, gộp bằng luật của Glyx, commit, đẩy; bị từ chối thì làm lại |

Kết luận: git không hợp làm đường đồng bộ chính. Nó hợp với một việc khác: **lịch sử đọc được cho người làm kỹ thuật**. Đề xuất một tính năng backup riêng, không phải đồng bộ: `glyx.yml` và các state khai `"store": "readable"` được chép ra một thư mục là kho git của người dùng, mỗi lần đổi một commit, một chiều (gần với "bản sao thứ hai", `mirror.rs`). *Vận chuyển git* có mã hoá thì để sau cùng, thử nghiệm. Làm git thành một mini app không đáng: trang plugin không chạy được `git`.

## 13. Bảo mật, tóm tắt

| Kẻ tấn công | Thấy và làm được | Không làm được |
|---|---|---|
| Máy chủ, hay ai lấy được kho của nó | email, tên nhóm, số khối, cỡ theo bậc (§7.11), giờ, IP; từ chối phục vụ, trả bản cũ, bảo một máy đăng xuất | đọc dữ liệu, tên plugin hay khoá; sửa một khối mà không bị phát hiện (AEAD; tên nằm trong thân; `rev` không giảm nên bản cũ bị nhận ra); bắt một máy xoá cái nó đã đồng bộ, hay được bọc cho một khoá bằng cách liệt kê một máy của chính nó (§5.3, §16.8) |
| Người có mật khẩu tài khoản | ghi danh một máy mới (nếu qua được mã email), rồi đọc mọi không gian không đòi duyệt (§4.7); từ web: gỡ và đăng xuất các máy | làm vậy mà các máy khác không thấy (§5.4); vào không gian đòi duyệt; xoá dữ liệu trên một máy (§5.3) |
| Người lấy được kho của máy chủ và muốn dò mật khẩu | thử ngoại tuyến trên `AK` đã bọc, mỗi lần một Argon2id 64 MB | dò nhanh; đụng tới tài khoản dùng passkey |
| Người bắt được một lời gọi trên đường | thấy nó | phát lại, hay dùng nó làm việc khác (chữ ký trên từng lời gọi, số dùng một lần) |
| Người nhặt được mã mời còn hạn | vào đúng các không gian mã đó mở, một lần | dùng lại; vào không gian khác |
| Máy đã bị gỡ | giữ dữ liệu nó đã có; trong một thư mục nó còn ghi được: xoá file, làm chậm một lần đổi khoá | tải gì thêm; đọc khối ghi sau khi đổi đời khoá; trong thư mục, bằng các đời khoá nó còn giữ: bắt một thành viên xoá cái nó đã đồng bộ, đưa một thành viên ra, đưa cho nhóm một khoá hay một khoá gốc của chính nó (§16.8) |
| Máy thành viên bị chiếm (phần mềm chạy dưới tên người dùng) | đọc và ghi mọi thứ của các không gian nó ở trong | không gian nó không ở trong; gỡ hay xoá máy khác, đổi thành viên (cần Hello hay PIN, §5.6) |
| Bản sao của một máy (ổ bị chép, máy ảo nhân bản) | đồng bộ như máy đó cho tới khi cả hai cùng lên mạng | tiếp tục sau đó: dấu của máy khác nhau, cả hai bị dừng (§5.6) |
| Plugin vận chuyển của bên thứ ba | chữ mã hoá, tên đã băm, cỡ, giờ | dữ liệu rõ |

Không chống được: phần mềm độc hại chạy dưới tên người dùng trên một máy thành viên (nó đọc được Credential Manager), máy đã bị gỡ mà không bao giờ nghe lệnh xoá, và một máy vắng mặt lúc một máy khác bị gỡ, quay lại một thư mục mà máy bị gỡ đã xoá các file của lần gỡ đó (§16.8).

## 14. Thứ tự làm và kiểm thử

### 14.1 Bản tối thiểu

Tài liệu này lớn hơn một lần làm. Bản tối thiểu là đúng kịch bản đã nêu, và không gì hơn: **hai máy của một người, có tài khoản, thêm máy bằng đăng nhập hoặc mã mời, một không gian, hai lớp dữ liệu (chung và tại chỗ)**. Tức là đợt 0 đến 3 dưới đây, trừ những gì ghi "sau".

| Trong bản tối thiểu | Để sau |
|---|---|
| Tài khoản, khoá khôi phục, mã mời, đăng nhập bằng mật khẩu và mã email | passkey, TOTP, duyệt máy mới |
| Thiết bị: khoá riêng, chữ ký từng lời gọi, danh sách, gỡ và đổi đời khoá, đăng xuất từ web, báo máy mới | lệnh xoá, máy thay máy cũ, phát hiện nhân bản |
| Không gian *Everything* (mô hình khoá đã sẵn cho nhiều) | giao diện nhiều không gian |
| Lớp `shared` và `local`; chọn theo plugin trên từng máy | lớp `device` và `devices` của SDK; bộ sưu tập |
| Dashboard: cả `glyx.yml` chung, hoặc riêng theo máy | theo từng trang, option theo máy |
| Gộp theo luật đã có, cộng thứ tự danh sách và "muộn hơn thắng" cho giá trị đơn | `merge` của SDK, ghi nhiều khoá một lần |
| Cầu chì, kiểm chéo hội tụ, chạy thử, nhật ký | cắt mảnh, che cỡ |
| Máy chủ tự dựng, vận chuyển thư mục | WebDAV, S3, plugin vận chuyển, git; lịch sử phiên bản, bản chụp lên máy chủ |

Với hai lớp, state nào là "của máy" (§6.6) được khai `local` ở bản tối thiểu (không đồng bộ, không sai), rồi thành `device` khi lớp đó có.

Đo để biết đã xong: thay đổi tới máy kia trong 5 giây ở 95% lần khi cả hai đang mở; không lần kiểm chéo nào lệch trong hai tuần chạy thử trên máy thật; vòng kill không làm mất lời ghi nào đã được trả lời.

### 14.2 Các đợt

| Đợt | Việc | Xong khi |
|---|---|---|
| 0 | Tách "một nhóm từ ngoài tới" khỏi `outside.rs`; thời điểm sửa cuối của khoá và luật "muộn hơn thắng" cho giá trị đơn, `@lost/`; **vị trí của mục trong danh sách (§7.9)**; `on_saved` của kho; `sync` trong manifest và rà plugin dựng sẵn (§6.6); id thiết bị | test hai máy hiện có vẫn qua; test mới: giá trị đơn hội tụ, sắp xếp lại ở máy này và thêm mục ở máy kia đều còn |
| 1 | `svc/sync`: khoá thiết bị, không gian *Everything*, vòng khoá, chỉ mục, đẩy, kéo, cầu chì, **chế độ chạy thử, nhật ký**; lớp `shared` và `local`; vận chuyển **thư mục**; nhóm ẩn danh, khoá khôi phục, mã mời; *Settings › Sync* với Devices và *What this computer gets* theo plugin | hai Glyx trên một máy, hai thư mục dữ liệu, một thư mục chung: gõ bên này hiện bên kia; gỡ một máy thì nó không đọc được khối mới; `tools/smoke/sync.mjs` |
| 2 | `crates/sync-server`: khối, thiết bị và chữ ký từng lời gọi, mã mời, vòng khoá, kênh chờ, nhật ký, **mốc đã nhận (§7.6), kiểm chéo (§7.12), giờ máy chủ, chống lạm dụng**; vận chuyển HTTP; image Docker | cùng kịch bản qua máy chủ chạy tại chỗ; mã mời tạo lúc máy kia tắt vẫn dùng được hôm sau |
| 3 | **Tài khoản**: đăng ký, đăng nhập, mã email, `AK` bọc bằng mật khẩu (Argon2id), nâng nhóm ẩn danh lên; bảng điều khiển web (gỡ, đăng xuất). **Hết bản tối thiểu.** | đăng nhập trên máy mới khi mọi máy khác tắt; gỡ máy từ trình duyệt; các số đo của §14.1 |
| 4 | Lớp `device` và `devices` của SDK, máy thay máy cũ; ghi nhiều khoá một lần và lô (§7.10); `merge` của SDK; lịch sử phiên bản, bản chụp lên máy chủ; cắt mảnh, che cỡ (§7.11); lệnh xoá có Hello (§5.3, §5.6); danh sách plugin | |
| 5 | Bộ sưu tập và nhiều không gian, duyệt máy mới; dashboard theo trang và option theo máy; passkey, TOTP; đồng bộ token (tuỳ chọn); WebDAV, S3 | |
| 6 | Plugin vận chuyển; xuất ra kho git | |

Kiểm thử, ngoài test từng phần:

- **Mô phỏng tất định**: động cơ không tự đọc đồng hồ, không tự mở luồng hay mạng: thời gian, lịch chạy và vận chuyển đều đưa vào từ ngoài, nên một hạt giống dựng lại đúng một lần chạy, kể cả thứ tự xen kẽ của các máy. Đây là thứ đáng đầu tư nhất cho một động cơ đồng bộ: lỗi của nó nằm ở thứ tự hiếm gặp, không phải ở từng hàm.
- **Hội tụ**: N bản sao, mỗi bản một chuỗi thao tác ngẫu nhiên (thêm, sửa, xoá, **đổi chỗ**, xoá cả khoá, *Xoá hết*), vận chuyển trong bộ nhớ làm rơi, lặp và đảo thứ tự tin; khi mọi tin đã tới, mọi bản sao phải bằng nhau, và băm kiểm chéo của chúng phải khớp. Hạt giống cố định, ghi lại khi trượt.
- **Không mất**: mục một máy thêm và không máy nào xoá phải có ở mọi máy khi hội tụ.
- **Lớp và thành viên**: khối `device` không bao giờ bị máy khác ghi; dữ liệu `local` không bao giờ rời máy (kiểm ở vận chuyển giả: không tên nào ứng với nó); máy không là thành viên của một không gian không mở được khối nào của nó; máy đã gỡ không mở được khối ghi sau khi đổi đời khoá.
- **Cắt ngang**: kill giữa lúc đẩy, giữa lúc áp một lần kéo, giữa lúc đổi đời khoá; mở lại phải đi tiếp.
- **Máy chủ thù địch**: trả khối cũ, khối của tên khác, khối bị sửa một byte, vòng khoá thiếu một thành viên.
- **Cầu chì**: một máy gửi một map rỗng cho khoá có 500 mục: máy kia dừng và hỏi.
- **Mã mời**: hết hạn, dùng lần hai, dò sai nhiều lần.
- **Lệnh và chữ ký**: lệnh xoá không có chữ ký của một thành viên bị bỏ qua, kể cả khi đến từ máy chủ; lời gọi phát lại bị từ chối; hai nơi dùng một khoá thiết bị thì cả hai dừng.
- **Ghi chú xoá**: máy vắng 45 ngày vẫn nhận đủ các phép xoá; máy *stale* không giữ ghi chú của cả nhóm lại.
- **Comment của `glyx.yml`**: một trang đổi ở máy kia được áp mà comment ở các trang khác còn nguyên.

## 15. Câu hỏi cần chốt

1. **Máy chủ chung do Glyx vận hành**: có không, miễn phí tới đâu (dung lượng, lịch sử, số thiết bị)? Tài khoản là đường chính thì câu này quyết định màn hình đầu tiên của *Settings › Sync*: "Sign in" trỏ tới đâu khi người dùng chưa có máy chủ.
2. **Authenticator có vào đồng bộ không?** Tiện, nhưng khi đó mật khẩu tài khoản là chìa khoá của mọi tài khoản khác. Đề xuất: không ở đợt đầu; sau này là một không gian riêng, đòi khoá của app đang bật và chỉ cho máy được chọn.
3. **Không gian có giao diện từ đợt nào?** Đề xuất: mô hình khoá có từ đợt 1, giao diện tạo không gian thứ hai ở đợt 4. Nếu tách công việc và cá nhân là nhu cầu chính thì kéo lên đợt 2.
4. **Lệnh xoá từ xa xoá những gì?** Đề xuất: khoá đồng bộ và dữ liệu của các không gian đã đồng bộ; không đụng dữ liệu `local`, backup tại chỗ và file ngoài Glyx.
5. **Tài khoản trên máy chủ tự dựng có bắt buộc email không?** Đề xuất: không; tên đăng nhập là đủ, email chỉ để báo và đặt lại đăng nhập.
6. **Mặc định của `kind: "state"`** là tại chỗ (đề xuất) hay chung?
7. **Giữ bản thua của giá trị đơn** (`@lost/`) bao lâu, và có tính vào hạn mức của plugin không. Đề xuất 30 ngày, không tính.
8. **Hai máy khác phiên bản Glyx**: bản cũ gặp khối của bản mới thì dừng riêng khoá đó và mời cập nhật (đề xuất, như `NEWER_FORMAT`), hay dừng cả việc đồng bộ?
9. **Đồng bộ kiểu cũ** (thư mục data nằm trong OneDrive): giữ song song, hay có lối chuyển sang kiểu mới rồi khuyên bỏ?
10. **Bản tối thiểu ở §14.1** có đúng là thứ cần có trước không, hay một mục ở cột "để sau" (lớp *theo máy*, dashboard theo trang, lịch sử phiên bản) phải lên trước?
11. **Thêm crate `argon2`** cho mật khẩu tài khoản (§4.5), hay giữ PBKDF2 qua CNG như `svc/seal.rs` để không thêm phụ thuộc? Đề xuất thêm: đây là chỗ duy nhất bị dò ngoại tuyến được.
12. **Việc nào đòi Windows Hello hay PIN** (§5.6)? Đề xuất: gỡ máy khác, lệnh xoá, đổi thành viên không gian. Đòi cả lúc tạo mã mời thì an toàn hơn nhưng phiền mỗi lần thêm máy.

## 16. Đã làm (2026-11-30)

Hướng dẫn cho người dùng: đồng bộ qua thư mục, [tiếng Việt](guides/sync-through-a-folder.vi.md) và [tiếng Anh](guides/sync-through-a-folder.md); máy chủ tự dựng, [README của `glyx-sync`](../src-tauri/crates/sync-server/README.md) (tiếng Anh).

Bản tối thiểu của §14.1 đã chạy: hai Glyx thật và một `glyx-sync` thật trên cùng máy đồng bộ với nhau trong khoảng 0,6 giây khi đang chạy đều (`tools/smoke/sync.mjs`, `GLYX_TIMES=5`). Mục này ghi **cái đã làm**, **chỗ làm khác thiết kế**, và các câu hỏi của §15 đã được chốt thế nào để làm tiếp được. Phần còn lại của tài liệu vẫn là thiết kế đích.

### 16.1 Cái đã có

| Phần | Ở đâu | Ghi chú |
|---|---|---|
| Kho mở cho đồng bộ | `svc/storage/remote.rs` | `group_out`, `group_in` (thay, gộp, nhập), `group_loss` cho cầu chì, `on_saved`; chạy dưới khoá của plugin, dùng `merge_in` sẵn có |
| Thời điểm sửa cuối của khoá | `@meta.t[<khoá>]`, `write.rs` | giá trị đơn cả hai máy cùng sửa: bản muộn hơn thắng, hoà thì theo id máy; bản thua nằm ở `@lost/<khoá>` |
| Thứ tự danh sách (§7.9) | `svc/storage/order.rs`, `@meta.pos[<khoá>]` | vị trí và thời điểm đặt của từng mục; có ích cả cho hai máy trên một thư mục |
| Lớp dữ liệu | manifest `"sync"`, `svc/sync/engine.rs` `class_of` | `shared` được đồng bộ và gộp; `device` mỗi máy một bản, các máy khác đọc được; `local` ở lại máy |
| Lớp theo máy (§6.1, §11.2) | `engine.rs` `push_copy`, `take_copy`; `storage/remote.rs` `copies_of`, `copy_in`; `bridge.rs` `copies`, `tell_copies`; SDK `devices` | mỗi máy gửi bản của nó dưới một tên khối chỉ nó ghi (`@dev/<id máy>/<khoá>`), nên không có gì để gộp; bản của máy khác nằm ở `@dev/<khoá>` cạnh giá trị của máy này; trang đọc `state.devices` |
| Khoá | `svc/sync/crypto.rs` | X25519 (`x25519-dalek`), Ed25519, HKDF, ChaCha20-Poly1305, PBKDF2 (`ring`), Argon2id (`argon2`); mã mời và khoá khôi phục dạng base32 Crockford có ký tự kiểm |
| Động cơ | `svc/sync/engine.rs` | chỉ mục, đẩy, kéo, gộp, cầu chì (30% của khoá từ 10 mục), dashboard, kiểm chéo; không tự đọc đồng hồ hay mở luồng |
| Vận chuyển | `svc/sync/transport.rs`, `client.rs` `HttpTransport` | trait bốn việc cộng `ack`; bản trong bộ nhớ cho test |
| Thành viên | `svc/sync/client.rs` `Member` | tạo nhóm, vào bằng mã mời, khoá khôi phục, tài khoản; mời; gỡ máy và đổi đời khoá; gắn tài khoản vào nhóm ẩn danh |
| Dịch vụ trong app | `svc/sync/service.rs`, `sync_cmd.rs` | khoá ở Credential Manager (`Glyx/@host/@sync/member-N`), còn lại ở `state\sync.json`; một luồng làm các vòng (khi kho vừa lưu, khi máy chủ báo có máy khác ghi, và 15 giây một lần làm lưới đỡ; mất máy chủ thì 10 giây một lần trong hai phút đầu rồi 30 giây), một luồng `watch` giữ một lời gọi chờ 25 giây ở máy chủ và đánh thức luồng kia; `status` không bao giờ chờ một vòng. **Nhịp** (§7.8): cửa sổ ẩn hay pin tiết kiệm thì một vòng mỗi 5 phút (15 phút với thư mục) và lời gọi chờ ở máy chủ nghỉ, lần lưu ở đây vẫn đi ngay, cửa sổ hiện lại thì kéo ngay; mạng tính tiền hay pin tiết kiệm thì chỉ gửi dữ liệu `user`, phần còn lại chờ (`Pace`, `Engine::thrifty`); trạng thái nói vì sao chậm (`slow`) |
| Máy chủ | `src-tauri/crates/sync-server` (`glyx-sync`) | axum; dữ liệu là file trong một thư mục (khối của một nhóm: mỗi lần ghi một dòng thêm vào `blocks.log`, gộp vào `blocks.json` khi nhật ký dài; `meta.json` chỉ còn máy, vòng khoá, mã mời); chữ ký từng lời gọi, chống phát lại, đếm lần đoán sai theo IP; quá 30 lần sai trong 10 phút cho một tên đăng nhập thì mỗi lần thử sau phải chờ, 1 giây rồi gấp đôi, tối đa 60 giây (429 kèm `Retry-After`), thay vì chặn hẳn; `/kdf` trả cho tên không có tài khoản các tham số như của tài khoản thật, muối lấy từ một bí mật của máy chủ (`secret.key`), nên không lộ tên nào có; tài khoản; hạn mức theo nhóm; README và Dockerfile Đợt tám: xoá một khối (`DELETE …/o/{tên}?expect=`), một lô ghi cả hoặc không gì (`POST …/batch`, một dòng nhật ký), `HEAD` một khối; chờ sau mật khẩu sai tính theo tên đăng nhập *và* địa chỉ (người đoán ở một địa chỉ không giành lượt của chủ ở địa chỉ khác), hơn 200 lần sai từ mọi nơi trong 10 phút thì mọi lần thử chờ 60 giây. |
| Giao diện | `src/sync-settings.js`, `src/sync-setup.js`, `src/sync-data.js`, dòng *Sync* ở *Data health* | bật, vào nhóm, xem trước, máy và mã mời, chọn theo plugin (chung, mỗi máy một bản, ở lại máy), dashboard, thay đổi bị giữ, nhật ký, rời nhóm. Khi tắt thì ba chế độ đứng cạnh nhau (§10), rồi tới các ô của chế độ đang chọn; khoá khôi phục và mã của nhóm, hiện một lần, phải gõ lại 4 ký tự cuối mới đóng được. Một dải dưới thanh tiêu đề (`src/sync-strip.js`, cùng kiểu với dải báo lưu hỏng) khi máy bị gỡ, thiếu khoá, máy chủ đầy, có thay đổi bị giữ hay hơn 15 phút không tới được nơi đồng bộ; trạng thái mang lý do (`reason`) và lần đồng bộ được cuối cùng qua các lần khởi động (`lastOk`) |
| Dashboard (§6.4) | `svc/sync/board.rs`; `engine/board.rs`; `sync_cmd.rs` `AppDashboard`; `settings/backups.rs` `board_parts`, `board_apply`, `board_claim` | theo trang: mỗi trang chung một khối (`page:<id>`, không có `id` thì theo tên), một khối thứ tự các trang chung, một khối phần mọi máy có như nhau (theme, profiles, pet, assistant, services, apps; moments là của từng máy, [profiles.md](profiles.md) §6.2); `window`, `label` và trang `sync: false` (menu chuột phải của tab: *Only on this computer*) là của từng máy, cùng những gì widget trên trang đó giữ. Phần đến được ghi vào glyx.yml bằng cùng cách ghi của Settings, có backup trước; file có comment thì chờ người dùng (*Apply* / *Keep mine* ở *Settings › Sync*, dải dưới thanh tiêu đề), trừ khi họ đã chọn *Always save*. Bật theo từng máy |
| Đổi và quên mật khẩu (§4.6) | `client.rs` `change_password`, `reset_password`; máy chủ `PUT /v1/account/password`, `PUT /v1/g/{g}/account/password`; *Settings › Sync › More › Account › Password* | đổi bằng mật khẩu đang có, hoặc quên thì bằng khoá khôi phục từ một máy của nhóm (máy chủ so id của khoá khôi phục); gốc của nhóm được bọc lại, không khối nào mã hoá lại; mọi phiên đăng nhập cũ hết hiệu lực Đổi mật khẩu cần cả mật khẩu đang có (`old`), không chỉ phiên đăng nhập; đổi mật khẩu, bước thứ hai hay email, và gỡ một máy từ trang web, cần phiên mới đăng nhập trong 10 phút (`fresh_bearer`, `FRESH_MS`); mã kết thúc một thay đổi đã bắt đầu như vậy (`totp_on`, `email_verify`) đi với phiên bất kỳ, vì chính mã là bằng chứng và chỉ có hạn 10 phút. |
| Biết thay đổi từ đâu (§11.3) | `bridge.rs` `tell_sync`, SDK `stateChanged` | trang nhận `info.by === "sync"` và `info.device = { id, name }`; tên máy đi trong khối (đã mã hoá) |
| Ghi chú xoá theo mốc (§7.6) | máy chủ `ack` trả `floor`, `engine.rs` `audit`, `storage/remote.rs` `gone_trim` | khi mọi máy còn dùng đã đọc tới lần ghi mà khoá đang ở, ghi chú xoá cũ hơn 30 ngày được dọn; không thì giữ 180 ngày |
| Xem trước lần đầu vào nhóm (§7.6) | `engine.rs` `preview`, `service.rs` `keep` | cả hai bên có dữ liệu: máy vào ở trạng thái tạm dừng, *Settings › Sync* nói sẽ nhận, gộp, gửi bao nhiêu theo từng plugin; chưa gộp gì cho tới khi bấm *Start syncing* |
| Nhật ký (§7.12) | `engine.rs` `Event`, `service.rs` `say_log`, `state\sync-log.jsonl` | đã gửi, đã nhận, đã gộp, bị giữ, không mở được, tải lại, mất mạng, vào và rời nhóm; tên plugin và khoá, không có dữ liệu; 400 dòng cuối trong *Settings › Sync › More › Activity*, file cắt lại ở 512 KB |
| Kiểm chéo (§7.12) | `engine.rs` `cross_check`, máy chủ `PUT /v1/g/{g}/ack` | băm có khoá của giá trị; lệch ở cùng lần ghi thì tải lại, mỗi khối một lần; 12 khối mỗi vòng đi hết chỉ mục |
| Lịch sử phiên bản (§7.5) | máy chủ `store.rs` `put_block`, `History`; `GET …/o/{tên}/versions[/{seq}]`; `engine.rs` `versions`, `restore`; *Settings › Sync › Earlier versions…* | máy chủ giữ lần ghi trước của mỗi khối (`--history`, mặc định 30 ngày, 20 bản mỗi khối, các lần ghi cách nhau dưới 5 phút là một bản, tổng không quá hạn mức của nhóm). Đưa lại: set, map, list, bảng nhận lại mục như một lần nhập (không mất gì đang có); giá trị đơn thế chỗ bản hiện tại, bản bị thế nằm ở `@lost/`. Có bản an toàn trước |
| Bảng điều khiển web (§5.5) | `crates/sync-server/web/` (`index.html`, `console.js`, `kdf.js`, `argon2id.js`), phục vụ ở `/` | đăng nhập bằng khoá dẫn từ mật khẩu **ngay trong trang** (Argon2id 64 MB viết bằng JavaScript thuần, khoảng 1 giây; SHA-256 và HKDF tự viết để chạy cả trên `http` trong mạng nhà); danh sách máy, mã mời đang chờ, nhật ký, dung lượng; gỡ một máy. Không tải gì từ nơi khác (CSP `default-src 'none'`), phiên chỉ ở trong bộ nhớ của tab |
| Gỡ từ web, máy thành viên đổi khoá (§5.3) | máy chủ `rotate_due`, `members`; `client.rs` `news`; `service.rs` `look` | máy chủ từ chối máy bị gỡ ngay; lời `changes` báo "khoá cần đổi", máy thành viên đầu tiên thấy thì tự đổi và máy chủ ghi nhận xong |
| Máy mới vào (§5.4) | `service.rs` `look`, `joined` trong trạng thái; nhóm *New in your group* | máy chủ đếm mỗi lần danh sách máy đổi; lời gọi chờ kết thúc ngay khi số đó đổi, nên các máy khác nói "HOME joined" trong vài giây, tới khi người dùng bấm *OK* hoặc *Not me: remove it* |
| Máy thay máy cũ (§5.7), bản của máy đã gỡ (§6.1) | `engine.rs` `forget`, `copies`; `storage/remote.rs` `copies_all`; nút *This computer replaces it…* và *Forget it everywhere…* | máy mới nhận phần dữ liệu theo máy của máy cũ (gộp vào bản của nó như một lần nhập), ghi "hết" vào khối của máy cũ để mọi máy bỏ bản đó, rồi gỡ máy cũ. *Forget* làm phần sau mà không nhận gì. Bằng tay, không có dấu của máy để tự gợi ý |
| So với máy chủ (§7.12) | `engine.rs` `preview` (thêm `same`), lệnh `sync_check`, nút *Check* | đọc mọi khối của nhóm, không ghi gì: bao nhiêu mục sẽ nhận, khác nhau, sẽ gửi, và bao nhiêu **giống hệt** ở hai phía |
| Che cỡ (§7.11) | `engine.rs` `pack`, `padded` | thân khối được độn lên bội của 1 KB (tới 16 KB) rồi bội của 16 KB, bằng một khung zstd bị bỏ qua khi giải nén |
| `merge` của plugin (§11.2) | manifest `"merge": true`; `storage/remote.rs` `group_in`, `merge.rs` `merge_held(set)`; `bridge.rs` `tell_held`; SDK `merge` của state | giá trị đơn cả hai máy cùng sửa: bản của máy kia chờ ở `@import/<khoá>`, trang của plugin nhận cả hai và ghi kết quả; trong lúc chờ máy này không gửi bản của nó đè lên |
| Vectơ phiên bản trong khối | `engine.rs` `Vector`, `includes`, `join`; trường `seen` của khối, `vector` của mục chỉ mục | mỗi khối nói nó gồm lần ghi nào của từng máy (số phiên bản của khoá ở máy đó lúc gửi). Một khối chỉ được **thế chỗ** bản ở đây khi ở đây không đổi gì từ lần thống nhất **và** vectơ của khối không thiếu gì so với vectơ máy này đang giữ; thiếu thì gộp và gửi lại. Đuổi kịp qua nhiều lần ghi chưa thấy vẫn là thế chỗ. Nhờ nó, một nơi nhận lần ghi "mù" hay đưa lại một khối cũ không làm mất thay đổi của ai |
| Vận chuyển qua thư mục (§8) | `svc/sync/folder.rs` `FolderTransport` | khối là file `<thư mục>/o/<tên>`; mỗi máy tự đánh số những lần nó thấy file đổi (cỡ, giờ, rồi băm), trong một file của riêng nó (`state\sync-folder.json`); ghi qua file tạm mang tên máy rồi đổi tên; bỏ qua mọi thứ không phải khối (file dở, "conflicted copy") |
| Nhóm trong thư mục, không máy chủ (§4.3, §8) | `svc/sync/folder/member.rs` `FolderMember`, `FolderLine`; `who.rs` `Who`; *Settings › Sync › Where: A folder* | cạnh `o/`: `glyx-sync.json` (nhóm, gốc bọc bằng mã của nhóm), `k/<đời>.json` (mỗi đời khoá một file, cùng dạng với một đời trong vòng khoá trên máy chủ; `keyring.json` của các nhóm đầu tiên vẫn được đọc), `d/<máy>.json` (khoá công khai, tên đã niêm, và một dấu chỉ người giữ một đời khoá từ lần gỡ máy gần nhất tạo được), `r/<máy>.json` (máy đã bị gỡ: một file riêng, không ai ghi đè), `i/<id>.json` (mã mời, hạn nằm trong phần đã niêm). Vào bằng **mã của nhóm** (26 ký tự, hiện một lần) hoặc mã mời tối đa 7 ngày (Settings tạo loại 1 ngày). Dịch vụ hỏi cùng một thứ ở cả hai kiểu thành viên (`Who`); thứ chỉ máy chủ có (tài khoản, mật khẩu) trả lời "nhóm trong thư mục không có". Mỗi máy nhớ những máy nó đã thấy có dấu hợp lệ (`known`) và coi chúng là thành viên tới khi có dấu gỡ: chương trình đồng bộ mang đời khoá mới tới trước các bản ghi được gắn dấu lại thì lần đổi khoá sau không bỏ sót chúng; một bản ghi gắn dấu bằng đời khoá chưa tới máy này (thư mục còn đang mang thay đổi của máy khác) thì máy này chưa đổi khoá, để lần sau Một bản ghi gắn dấu bằng đời khoá chưa tới thì việc đổi khoá chờ tối đa một ngày, và *Computers* nói ra trong lúc chờ. |
| Gỡ máy khi không có máy chủ | `member.rs` `remove`, `rotate`; `engine.rs` `reseal`, `outdated`, `floor_epoch`; `crypto.rs` `cut`, `member_tag` | đánh dấu bản ghi của máy bị gỡ, đổi đời khoá cho các máy còn lại và gắn lại dấu cho chúng, rồi **niêm lại mọi khối bằng khoá mới**. Từ đó khối dưới khoá cũ không được nhận: máy thấy nó gửi bản của mình đè lên. Máy bị gỡ thấy dấu gỡ của nó thì dừng như khi máy chủ từ chối; nó tự ghi lại bản ghi cũng không thành thành viên, vì dấu gỡ nằm ở file riêng và nó không tạo được dấu dưới khoá mới. **Hai máy gỡ hai máy khác cùng lúc** (trước khi chương trình đồng bộ kịp mang file): số đời khoá mới của mỗi máy khác nhau ở 16 bit thấp (`next_epoch`), nên cả hai đời được giữ, số cao hơn là đời mới nhất; đời mới nhất mà vẫn bọc cho một máy đã bị gỡ thì máy nào thấy trước sẽ đổi khoá thêm lần nữa (`stale_ring`) |
| `host.device()`, `host.sync.status()` (§11.3) | `bridge/call.rs` `device`, `sync.status`; `service.rs` `status_for_pages` | id và tên máy này; `off, syncing, synced, offline, paused, error`, lần cuối, có thay đổi đang chờ người dùng không. Không lộ máy chủ hay tài khoản |
| Nhiều khoá, một lần (§7.10) | `storage` `state_write_many`; `bridge/data.rs` `state.write`; SDK `host.states.write`; `engine/batch.rs` | trang ghi nhiều state của plugin trong một lời gọi, được cả hoặc không được gì, một lần giữ khoá và một lần lưu (Notes dùng nó ở mỗi lần lưu: thân ghi chú bằng compare-and-set, `cas` kèm `rev`, cùng mục lục). Các khoá được lưu cùng một lần đi trong một lô: mỗi khối mang `batch: { id, of }`, `of` là số phiên bản của từng khoá ở máy ghi; máy nhận chờ tới khi mọi khối khác của lô ở nơi đồng bộ với số đó hay mới hơn, rồi áp cả lô và báo trang một lần. Khối đã bị một lần ghi sau đè lên thì được áp riêng; khối không tới trong 2 phút thì thôi chờ Máy chủ nhận cả lô hay từ chối cả lô (`put_many`, `POST /batch`); lần lưu bị nơi đồng bộ từ chối vẫn đi cùng nhau ở lần đẩy sau (các khoá của nó không đi lẻ trong lúc đó, các khoá khác vẫn đi), tới lần từ chối thứ ba thì các khoá đi lẻ; lần lưu quá 64 khoá đi lẻ từ đầu, vì máy chủ không nhận hơn thế trong một lời gọi; thư mục, WebDAV, S3 ghi từng khối, và máy nhận vẫn chờ đủ như trước. Một lần đẩy không tới được nơi đồng bộ thì các lần lưu chưa gửi vẫn đi chung lô ở lần đẩy sau, không đi lẻ từng khoá. |
| Cắt mảnh (§7.11) | `engine/parts.rs`; `crypto.rs` `part_name` | nhóm lớn hơn 256 KB (JSON) được cắt theo nội dung (băm cuộn trên từng byte, mảnh 64 KB đến 1 MB, trung bình khoảng 128 KB), mỗi mảnh một khối tên `p` + băm có khoá của nội dung; khối của khoá chỉ liệt kê mảnh. Mảnh máy này biết là có (trong một ngày) không gửi lại: sửa một mục của bảng 600 KB gửi 2 đến 3 khối. Mảnh máy này nhận hay gửi được giữ ở `state\sync-parts` (tên theo nội dung nên không bao giờ cũ, kiểm lại khi đọc), nên lần đổi sau chỉ tải mảnh mới; mảnh 30 ngày không dùng thì bỏ, rời nhóm thì xoá cả thư mục. Lần kéo bỏ qua mảnh; khối thiếu mảnh chờ tối đa 10 phút. Mảnh không còn khối nào nhắc tới quá 30 ngày được ghi đè bằng một khối rỗng (mỗi ngày một lần, bằng một động cơ riêng) Đợt tám: gỡ máy không niêm lại mảnh (danh sách bản chụp thì có); máy hỏi `HEAD` trước khi gửi một mảnh nó không biết là có; lần nhìn thư mục thường xuyên bỏ qua mảnh; mảnh không khối nào nhắc tới được **xoá** ở lần dọn thứ hai, cách lần đầu một ngày; mảnh giữ ở máy tối đa 256 MB. Một khối cỡ nhỏ nhất ở máy chủ có thể là mảnh đã bị ghi đè rỗng (máy chủ không xoá được khối): `HEAD` coi nó là không có, nên mảnh được gửi lại (`EMPTIED_MOST`). Một mảnh cũ tìm thấy ở nơi đồng bộ và được dùng lại không gửi lại được xem lại sau khi khối liệt kê nó đã đi (`recheck_reused`; nơi đồng bộ không trả lời thì để lần đẩy sau), và gửi lại nếu máy khác vừa xoá; `collect_parts` cũng đọc các khối ghi trong lúc nó đang đọc, trước khi xoá. |
| Văn bản đang gõ (§7.11) | `engine.rs` `typed`, `Round::later` | giá trị `user` lớn hơn 4 KB: lần sửa đầu sau một lúc yên đi ngay; sửa tiếp trong 30 giây thì chờ 10 giây yên, tối đa 30 giây từ lần sửa đầu chưa gửi; vòng đồng bộ nói khi nào cần quay lại. Lúc Quit thì gửi hết Chỉ giá trị đơn: một danh sách hay map lớn đổi theo từng cú bấm, và mỗi lần đi ngay. |
| Đổi mã của nhóm thư mục | `member.rs` `new_code`; `service.rs` `new_code`; *Settings › Sync › Computers › Group's code* | gốc mới cho nhóm, mã mới mở gốc đó; khoá đổi đời, bọc cho gốc mới và các thành viên, kèm dấu `first` của gốc mới, rồi mọi khối được niêm lại (như một lần gỡ máy). Ai giữ mã cũ hay một bản `glyx-sync.json` cũ chỉ mở được thứ đã ghi trước đó; các máy trong nhóm đi tiếp không cần gõ gì; mã mời cũ mất hiệu lực |
| Bản chụp ở nơi đồng bộ (§4.2) | `engine/snapshots.rs`; `service.rs` `snapshot_up`; `backup.rs` `newest_whole`, `restore_from`; *Backup › Restore › Data* | mỗi ngày một lần, bản sao lưu dữ liệu mới nhất của máy này (cả chuỗi) được niêm và gửi thành mảnh như giá trị lớn, kèm một khối danh sách tên bắt đầu bằng `s` (lần kéo bỏ qua). Giữ 7 ngày, 4 tuần, 6 tháng của mỗi máy; mảnh không danh sách nào nhắc tới thì được dọn. *Data backups* liệt kê bản của mọi máy trong nhóm ở mục *At the sync place* và khôi phục như một bản tại chỗ (gộp, bản an toàn trước). Cả máy chủ lẫn thư mục |
| Windows Hello trước việc đổi quyền (§5.6) | `sync_cmd.rs` `here_in_person`; `svc/lock/hello.rs` | gỡ máy, đổi mã nhóm, bỏ hay nhận dữ liệu của máy khác, thay chỗ máy khác: Windows Hello ký một chữ bằng khoá riêng `@sync` trước. Máy không bật Hello thì chỉ còn hộp thoại xác nhận của Settings. Bản debug do test chạy bỏ qua (`GLYX_SYNC_NO_HELLO`) |
| Dấu của máy (§5.7) | `svc/sync/mark.rs`; `crypto.rs` `machine_mark`; máy chủ `PATCH …/devices/{máy}` `mark`; bản ghi `d/<máy>.json` `mark` | băm có khoá (khoá tên của nhóm) của mã phần cứng Windows ghi (`HardwareConfig\LastConfig`, không có thì `MachineGuid`). Máy vào nhóm mà một máy khác cùng dấu: Settings hỏi "This computer looks like OFFICE" và cho *Take its place* (nhận dữ liệu riêng của máy đó, rồi gỡ nó) |
| Lệnh xoá từ xa (§5.3) | máy chủ `DELETE …/devices/{máy}?erase=1&proof=…`, mã `ERASE` kèm `proof`; `client.rs` `erase_proof`, `erase_asked`; dấu gỡ `r/<máy>.json` `erase`; `engine/copies.rs` `erase_synced` | gỡ máy kèm *erase it there*: ở lần gọi kế (hay lần nhìn thư mục kế), máy đó quên khoá và xoá state nó đồng bộ, bản của các máy khác nó giữ, các bản sao lưu dữ liệu của nó và mảnh nó giữ. Máy không bao giờ quay lại thì không bao giờ xoá. Chỉ theo lời của một thành viên (§16.8): qua máy chủ, là bằng chứng máy gỡ làm bằng khoá của không gian, kiểm bằng đời mới nhất máy bị gỡ đang giữ; trong thư mục, là dấu của dấu gỡ dưới một đời từ bước của sàn trở đi, sau khi đã đọc vòng khoá |
| Bước thứ hai và email (§4.4, §4.7) | máy chủ `second.rs`, `mail.rs`, `api/account.rs`; `client/account.rs`; `service/account.rs`; `src/sync-account.js` | TOTP (RFC 6238, 30 giây, 6 chữ số) bật được cho một tài khoản, có 10 mã dự phòng; khi đã bật, mọi lần đăng nhập bằng mật khẩu cần mã, mã không dùng lại được, mã sai tính như mật khẩu sai. Với `--mail` (SMTP qua `lettre`, rustls), thêm được email đã xác nhận: chủ tài khoản nhận thư khi có máy vào nhóm, và khi TOTP tắt thì máy mới đăng nhập phải gõ mã gửi qua email |
| Nhóm qua WebDAV và S3 (§8) | `folder/place.rs` `Place`, `Local`; `place/webdav.rs`, `place/s3.rs`; *Settings › Sync › Where: A folder › Kept in* | mọi chỗ chạm nơi chung của nhóm thư mục đi qua trait `Place`; ba nơi: thư mục trên đĩa (như trước), WebDAV (PROPFIND, GET, PUT, DELETE, MKCOL; Basic qua https), S3 (kiểu path nên MinIO, R2, B2 cũng được; chữ ký V4 tự làm bằng `ring`). Nhóm vẫn là nhóm ấy: cùng `glyx-sync.json`, `k/`, `d/`, `r/`, `i/`, `o/`. Địa chỉ ở trạng thái, mật khẩu hay khoá ở Credential Manager. Hỏi lại mỗi 10 giây (đĩa: 3) |
| Không gian và bộ sưu tập (§6.3, §6.7) | `engine/spaces.rs`; `service/spaces.rs`; `crypto.rs` `seal_as`, `open_as`, `space_of`; `src/sync-data.js`; manifest `"collection": "key"` | như §16.7: không gian có khoá riêng, khối dạng 2, danh sách và vòng khoá là khối của *Everything*, máy ngoài không gian không đặt tên, không mở, không nhận; chuyển plugin hay bộ sưu tập sang không gian khác thì gửi lại dưới khoá mới và xoá khối cũ, máy ngoài không gian mới xoá bản của nó; vào không gian thì đọc lại từ đầu, bị đưa ra thì bỏ khoá. Trang hiện không gian dưới dạng bảng các máy (§6.2, `sync_spread`); các lệnh lập, đổi tên, đổi người, thôi dùng một không gian theo tên vẫn còn (`sync_space_*`, `sync_assign`), cho smoke. Hỏi Windows Hello trước mỗi việc |
| Cắt đời khoá khi đưa máy ra (§16.7) | `engine/spaces.rs` `space_cut`, `reseal_space`; `engine.rs` `outdated` | đời khoá bỏ một máy ra là "đời cắt" của không gian; khối của không gian dưới đời trước đó không được nhận, máy giữ bản của mình gửi đè lên; máy làm việc cắt niêm lại các khối của không gian bằng đời mới |
| Dữ liệu của không gian máy không ở (§6.3) | `engine/spaces.rs` `outside_data`, `drop_outside`; `service/spaces.rs` `outside`, `outside_drop`, `outside_keep`; `sync-settings.js` `outsideRow` | thứ chuyển sang không gian máy này không ở (hay máy bị đưa ra) thôi đồng bộ, nhưng bản tại chỗ chỉ bị xoá khi người dùng bảo: *Settings › Sync* hỏi ở mục *Waiting for you* (*Keep here* / *Delete here…*), trạng thái có `outside`, dải dưới thanh tiêu đề nhắc; *Keep here* được nhớ (`keptOutside` trong `state\sync.json`) |
| Option theo máy (§6.4) | `device_options.rs`; `src/device-options.js`; `bridge/acts.rs` `config_patch` | option khai `"device": true` trong manifest, hay được người dùng chọn ở ô *Only on this computer* dưới phần option của widget, nằm trong `state\device-config.json` theo id widget và phủ lên giá trị của glyx.yml khi nạp config; glyx.yml giữ giá trị chung. `host.config.patch` của widget cũng ghi option đó vào đây. Nơi chốn của Weather, Weather scene và Air quality (`location`, `latitude`, `longitude`) là của từng máy; nhân bản widget thì bản sao mang theo, widget không còn trong config thì giá trị được bỏ khi Glyx khởi động |
| Nhãn bộ sưu tập do trang đặt (§6.7) | `storage/remote.rs` `col`, `set_col`, `take_col`; `bridge/data.rs` `state_collection`; SDK `host.state(...).collection(name)`; `engine/spaces.rs` `collection_in`, `leave_moved`, `take_moved` | state khai `"collection": "label"`: trang đặt bộ sưu tập cho từng khoá (`@meta.col`, đi cùng khoá như `rev`, `t`); đổi nhãn sang bộ của không gian khác thì khối đi theo, và chỗ cũ có một khối `moved` (không có giá trị, chỉ có nhãn mới) để máy ngoài không gian mới biết mà hỏi người dùng; máy trong không gian mới nhận tiếp như thay đổi kế tiếp (thoả thuận cũ chuyển theo tên mới) |

### 16.2 Chỗ làm khác thiết kế

- **Mã mời dài 14 ký tự** (`XXXX-XXXX-XXXX-XX`: 64 bit và một ký tự kiểm), không phải 12.
- **Tên máy không được mã hoá với máy chủ.** Để bảng điều khiển web, và email về sau, hiện được tên; máy chủ vốn đã biết IP và giờ của từng máy.
- **Bản thua của một giá trị đơn nằm ở máy đã gộp**, không phải luôn ở máy thua: máy đó là nơi duy nhất cầm cả hai bản. *Settings › Sync › Replaced by a later change* liệt kê chúng, *Put it back* đưa bản đó thành giá trị (ghi như một thay đổi mới, nên sang mọi máy) và giữ bản vừa bị thay vào chỗ nó, để đổi lại được; quá 30 ngày thì tự dọn (`storage/remote.rs` `lost_list`, `lost_put`, `lost_restore`; `service.rs` `sweep_lost`).
- **Hai máy cùng sửa một trang của dashboard**: bản tới nơi đồng bộ trước thắng (không so đồng hồ); glyx.yml của máy kia được backup trước khi thay (*Backup › Restore › Config*), và máy đó nhớ bản của mình: *Settings › Sync* và dải dưới thanh tiêu đề hỏi *Keep theirs* / *Put mine back* (`engine/board.rs` `put_board_back`; nhớ cùng chỉ mục, nên còn sau khi Glyx đóng; máy kia sửa phần đó lần nữa thì bản đã nhớ vẫn còn cho tới khi người dùng chọn, và nói đúng bên kia giờ đã xoá hay đã sửa). Trang máy này đã xoá mà máy kia sửa, hay máy này sửa mà máy kia xoá, được nói đúng như vậy; máy này sửa lại trang đó thì bản cũ không còn để lấy lại (nó sẽ đè lên bản mới hơn). Một phần của máy kia không đưa vào glyx.yml ở đây được (file sẽ không hợp lệ, hay không ghi được): không thử lại cho tới khi có bản mới hơn, glyx.yml ở đây đổi (hay đọc lại được sau khi không đọc được), hoặc Glyx khởi động lại (phần đó được nhớ cùng chỉ mục), và bản của máy này cho phần đó tạm chờ, để không bên nào đè lên bên kia. Phần tới trong lúc glyx.yml không đọc được cũng chờ như vậy, không so cũng không áp (trang bên kia xoá không bị coi là ở đây cũng đã xoá). Sau khi áp, máy này ghi nhận cái nó đang giữ là cái đã thống nhất: thứ tự trang có nhắc tới trang nó không có (hay trang trùng khoá với trang "chỉ máy này") không bị gửi ngược lại, để hai máy không gửi qua lại mãi. Trang tới sau khối thứ tự nhắc tới nó (trang sửa sau lần ghi thứ tự cuối; máy mới chia sẻ dashboard; phần được thử lại) được áp kèm thứ tự của nhóm (`board_order`, nhớ cùng chỉ mục), để nó vào đúng chỗ chứ không nằm cuối rồi bị gửi đè lên thứ tự của nhóm. glyx.yml không có hay rỗng được coi là không đọc được, không phải một dashboard không có trang nào (kẻo các máy khác được báo là mọi trang đã bị xoá); widget không có `id` trên trang "chỉ máy này" là của riêng máy này theo mã mà dashboard đánh số cho nó (`board_parts_of`). Thứ tự các trang được gửi sau cùng, sau các trang nó nhắc tới. Hai máy sửa hai trang khác nhau thì cả hai thay đổi đều ở lại. Khối cả-file của bản trước (`dashboard`) không còn được đọc: các máy trong nhóm cần cùng bản này để chia sẻ dashboard. Bản 1.0 ghi Đồng bộ là *Preview* (nhãn cạnh tên trang, một dòng đầu trang). Trang "chỉ máy này" được biết trước khi nhận về (`read_board_own`), nên widget trên đó không nhận dữ liệu của widget trùng mã ở máy khác; khi glyx.yml không đọc được như một config thì các trang đọc lần trước vẫn giữ nguyên, và nếu Glyx khởi động với file như vậy thì dữ liệu riêng của widget không gửi cũng không nhận cho tới khi đọc được (`board_read`); tắt chia sẻ dashboard thì bỏ những gì đang chờ của nó.
- **State theo widget (`@w/<id>/…`) đi cùng dashboard**: đồng bộ trên những máy chia sẻ dashboard (ở đó widget là cùng một widget, cùng id), theo lớp của nó như state của plugin, trừ `"device"` (coi như `"local"`); máy giữ dashboard riêng không gửi và không nhận. Bật chia sẻ sau thì máy đó hỏi lại các khối của widget nó đã thấy đi qua (`engine.rs` `share_dashboard`, `widget_class`).
- **Chờ thay đổi bằng một lời gọi dài** (`changes?wait=25`), không phải WebSocket hay SSE: đi qua mọi reverse proxy, và mất kết nối chỉ là một lời gọi lỗi. Vòng 15 giây vẫn chạy làm lưới đỡ. Nếu một vòng không đưa được con trỏ đi tiếp (khối cần khoá máy này chưa có), luồng chờ nghỉ 30 giây thay vì gọi lại ngay.
- **Gỡ máy = máy chủ từ chối chữ ký của nó + đổi đời khoá.** Không có lệnh đăng xuất hay lệnh xoá riêng: máy bị gỡ nhận lời từ chối `REMOVED` ở lần gọi kế, tự dừng và quên khoá; dữ liệu của nó ở lại. Khối cũ không được mã hoá lại.
- **Tên khối băm bằng khoá tên của đời đầu**, cố định, như thiết kế; `epoch` của plugin (*Xoá hết*) không đi theo: mỗi máy có `epoch` riêng, và *Xoá hết* lan sang như từng phép xoá khoá (cầu chì sẽ giữ lại và hỏi).
- **Bản của các máy khác nằm ở một mục `@dev/<khoá>`** (`{ <id máy>: { name, at, v, value } }`), không phải mỗi máy một khoá `@dev/<id máy>/<khoá>`: đọc một lần ra hết, và không phải dò xem có những máy nào. Tên khối trên máy chủ thì vẫn theo từng máy. Gỡ một máy không xoá bản của nó ở các máy còn lại; *Forget it everywhere…* ở *Settings › Sync › Computers* xoá nó trên mọi máy (§16.1), và *Xoá hết* của plugin cũng xoá.
- **`weeks`, `days` của Claude usage và ChatGPT usage là `"device"`.** Biểu đồ token của thẻ nói thêm các máy khác đã đếm bao nhiêu trong cùng 7 ngày ("+ 4K on HOME", rê chuột thì ra từng máy; `sdk/ai-usage.js` `tokenDays`); các cột vẫn là của máy này. Tuần quota (`weeks`) chưa được hiện theo máy. `devs` của Network vẫn là `"local"`: danh sách thiết bị trong mạng ở nhà không có lý do sang máy ở công ty.
- **Ghi chú xoá sống 180 ngày** (`GONE_MS`, trước là 90) cho cả đồng bộ qua thư mục, bằng đúng ngưỡng máy *stale* của §7.6; có máy chủ thì được dọn sớm theo mốc. Máy chủ bỏ máy vắng quá 180 ngày ra khỏi phép tính mốc.
- **Máy vắng quá 180 ngày quay lại không làm lại như lần đầu** (khác §7.6). Làm lại từ đầu nghĩa là nhập mọi khoá, kể cả những khoá nó không hề sửa, và như thế mọi thứ các máy kia đã xoá trong nửa năm quay lại hết. Đi tiếp theo chỉ mục thì khoá nó không sửa nhận nguyên bản của các máy kia (xoá cũng theo); chỉ ở khoá cả hai bên cùng sửa, mục đã xoá ở máy kia mới có thể quay lại, vì ghi chú xoá không còn. Nên Glyx làm đúng hai việc: một bản an toàn trước khi bắt kịp, và một dòng trong nhật ký nói rõ điều đó (`service.rs` `STALE_MS`, thời điểm vòng cuối đi qua nằm trong `state\sync.json`).
- **Thay đổi bị cầu chì giữ không bị quên khi Glyx khởi động lại**: con trỏ dừng trước khối bị giữ, nên vòng kế hỏi lại nó (danh sách bị giữ không được lưu, chỉ mục thì có). Trước đó một lần khởi động lại làm mất câu hỏi, và lần ghi kế của máy này sẽ gộp đè lên thay đổi kia mà không nói gì.
- **Bảng điều khiển web làm ít hơn §5.5**: không đổi email, không xoá tài khoản, không huỷ mã mời (chỉ đếm và nói hạn); *Sign out* làm hết hiệu lực mọi phiên web của tài khoản. Nó không đổi được mật khẩu: việc đó cần mở gốc của nhóm, tức là cần ChaCha20-Poly1305 trong trình duyệt.
- **Lịch sử là "lần ghi trước", không phải mọi lần ghi.** Gõ liên tục trong 5 phút để lại đúng một bản (bản trước lần ghi cuối của đợt đó). Máy chủ không biết khối nào là của plugin nào, nên *Earlier versions…* đi từ plugin tới khoá rồi mới tới các bản. Chỉ khoá `shared`; bản theo máy không có lịch sử trong giao diện. *Look* hiện giá trị cũ cho người đọc (một giá trị đơn là chữ, danh sách hay map là từng dòng theo trường nói nhiều nhất của mục, tối đa 50 dòng, *Show raw* cho nguyên văn), chưa phải cách plugin vẽ nó.
- **Máy thay máy cũ**: dấu của máy (§16.1) nhận ra cùng một PC (mã phần cứng; `MachineGuid` khi không có). Thay ổ hay thay máy mới thì vẫn là việc bằng tay (*This computer replaces it…*), và máy mới giữ tên của nó.
- **Khối "hết" của một máy do máy khác ghi.** Luật "mỗi máy chỉ ghi bản của nó" có đúng một ngoại lệ: một khối không mang giá trị và nói ai đã chuyển (`moved`). Một khối mang giá trị dưới tên máy khác vẫn bị từ chối. Mọi thành viên đều giữ khoá của không gian, nên đây là chống nhầm, không phải chống một thành viên cố ý.
- **Nhóm trong thư mục thiếu những gì máy chủ làm**: không tài khoản, không trang web, không lịch sử phiên bản, không kiểm chéo, không mốc dọn ghi chú xoá (giữ đủ 180 ngày), không biết máy nào thấy lần cuối khi nào. Thay đổi tới sau vài giây trên một thư mục chung (thư mục được nhìn lại mỗi 3 giây), còn qua OneDrive thì lâu bằng thời gian nó mang file. Mã mời không ép được dùng một lần; file của nó bị xoá khi dùng, và mọi mã mời bị xoá khi khoá đổi.
- **Mã của nhóm là khoá khôi phục**, và là đường vào chính: ai có mã và đọc được thư mục thì vào được. Lộ mã thì đổi được (*New code…*, §16.1): mã cũ hết dùng, ai giữ nó chỉ còn mở được thứ đã ghi trước đó.
- **Gỡ máy trong thư mục không lấy lại được thứ đã ghi trước đó**: ai còn đọc được thư mục vẫn đọc được chữ mã hoá cũ nếu đã chép nó, và ai còn ghi được vào thư mục vẫn xoá được hết. Việc niêm lại chỉ bảo đảm thứ máy bị gỡ **ghi từ sau đó** không được nhận. Giữa lúc đổi khoá và lúc niêm lại xong (cùng một thao tác, vài giây) một lần ghi của nó vẫn lọt.
- **Một thành viên chưa kịp biết khoá mới mà ghi bằng khoá cũ** thì lần ghi đó cũng không được nhận, vì không phân biệt được với máy bị gỡ; nó không mất: khi đọc được khoá mới, chính máy đó thấy khối thiếu lần ghi của mình (vectơ), gộp và gửi lại.
- **`merge` chạy ở trang, không ở host**, và không có `base` (host không giữ bản chung cuối): `merge(mine, theirs)`. `host.device` là một lời gọi, `host.device()`, như mọi thứ trang hỏi host. Plugin khai `"merge": true` mà trang không có hàm `merge` thì bản của máy kia được nhận theo luật nhập (bản ở đây giữ nguyên).
- **Chế độ chạy thử (§7.12) là một lần so theo yêu cầu** (*Check*), không phải một chế độ bật sẵn "chạy mà không ghi" trong nhiều tuần.
- **Lời gọi có chữ ký: thời điểm không được đi trước máy chủ quá 2 giây**, và máy chủ không nhận lời gọi có chữ ký trong 2 giây đầu sau khi khởi động (máy khách đọc lại giờ của máy chủ, chờ rồi gọi lại). Nhờ đó số dùng một lần giữ trong bộ nhớ là đủ: lời gọi bắt được trước một lần khởi động lại không phát lại được sau nó. `expect` của một lần ghi nằm trong địa chỉ (`?expect=`), tức là trong chữ ký.
- **Mã mời nói đời khoá mới nhất nó mang** (`epoch`): máy chủ từ chối mã mời thiếu đời mới nhất và huỷ các mã cũ khi khoá đổi; máy tạo mã đọc lại vòng khoá trước. Một máy vào nhóm làm vòng khoá "đổi phiên bản", nên máy đang đổi khoá cùng lúc bị từ chối, đọc lại danh sách máy và bọc khoá mới cho cả máy vừa vào.
- **Thời hạn theo từng lời gọi**: 20 giây im lặng là coi như đường truyền chết; lời gọi chờ và khối lớn có thời hạn riêng (chờ + 20 giây, cộng 1 giây cho mỗi 16 KB gửi đi). Trước đó là 60 giây cho mọi lời gọi, và một kết nối treo giữ khoá của dịch vụ suốt thời gian đó.
- **Xem trước không lưu qua lần khởi động**: Glyx tắt giữa chừng thì lần sau máy ở trạng thái *Paused*, bấm *Resume* là gộp. Bản an toàn trước khi vào nhóm vẫn có.
- **Lô**: máy chủ nhận cả lô hay từ chối cả lô; một thư mục (đĩa, WebDAV, S3) thì không, nên mỗi khối của lô vẫn mang dấu lô và máy nhận tự chờ đủ, tối đa 2 phút, trên mọi nơi. Notes ghi thân ghi chú và mục lục trong một lần ở mọi lần lưu.
- **Cắt mảnh theo byte của JSON**, không theo mục như `disk.rs` `split`. Tên mảnh bắt đầu bằng `p` (danh sách bản chụp: `s`), nên nơi đồng bộ biết khối nào là mảnh. Mảnh được dọn bằng cách xoá; một máy chủ từ trước khi xoá được thì không dọn.
- **Văn bản đang gõ**: lần sửa đầu sau một lúc yên đi ngay (khác §7.11, vốn chờ cả lần đầu).
- **Nhịp khi cửa sổ ẩn**: lời gọi chờ ở máy chủ cũng nghỉ, không chỉ kéo thưa hơn; host báo dải dưới thanh tiêu đề khi trạng thái đổi theo cách người dùng thấy (`glyx:sync-status`), không phải mỗi vòng; dải vẫn hỏi mỗi 2 phút và khi cửa sổ quay lại, để nói ra lúc mất kết nối lâu.

### 16.3 Các câu hỏi của §15, đã chốt để làm

| # | Chốt |
|---|---|
| 1 | Không có máy chủ chung mặc định. Ô địa chỉ máy chủ trong *Settings › Sync* để trống; người dùng tự dựng `glyx-sync` hoặc dùng một máy chủ họ tin |
| 2 | Authenticator không vào đồng bộ |
| 3 | Nhiều không gian, như §16.7; mặc định một (*Everything*) |
| 4 | Lệnh xoá từ xa đi cùng việc gỡ máy, sau Windows Hello (§16.1) |
| 5 | Tài khoản trên máy chủ tự dựng là một tên đăng nhập; email chỉ khi máy chủ có `--mail` |
| 6 | `kind: "state"` mặc định tại chỗ |
| 7 | Bản thua giữ ở `@lost/` 30 ngày, tính vào hạn mức của plugin như mọi khoá |
| 8 | Khác phiên bản dữ liệu thì khoá đó chờ ở `@import/`, các khoá khác đi tiếp |
| 9 | Đồng bộ qua thư mục kiểu cũ giữ nguyên, song song |
| 10 | Bản tối thiểu như §14.1, cộng dashboard cả file, thứ tự danh sách và kiểm chéo |
| 11 | Thêm `argon2` cho mật khẩu tài khoản |
| 12 | Gỡ máy, đổi mã nhóm, bỏ hay nhận dữ liệu của máy khác, thay chỗ máy khác hỏi Windows Hello trước, nếu máy có |

### 16.4 Kiểm thử

- `cargo test --workspace`: `svc::sync::crypto` (5), `svc::sync::engine` (14: mỗi máy một bản của state theo máy, ghi chú xoá được dọn khi mọi máy đã đọc, xem trước và nhật ký, thay đổi bị giữ sống qua lần khởi động lại, tới nơi và về, sửa xa nhau rồi gặp, giá trị đơn, hai máy cùng có dữ liệu, cầu chì, plugin tắt, máy chủ thù địch, **ba máy thao tác ngẫu nhiên theo hạt giống rồi phải bằng nhau**, dashboard, thứ tự danh sách, kiểm chéo), `svc::sync::client` (4, **với `glyx-sync` thật chạy trong test**: sáng ở công ty tối ở nhà, gỡ máy và đổi khoá, luật của máy chủ, chữ ký và phát lại), `svc::storage::order` (3), và test hai máy trên một thư mục cho thứ tự danh sách; crate máy chủ (1).
- `tools/smoke/sync.mjs`, trên app thật: một `glyx-sync`, hai Glyx. Tạo tài khoản, mã mời gõ chữ thường, dữ liệu hiện ở máy kia không cần tải lại (0,6 giây khi đang chạy đều; 1,6 đến 3 giây ở lần đầu sau khi vào nhóm), xoá lan sang và không quay lại, *Settings › Sync*, gỡ máy, đăng nhập lại, dashboard chia sẻ; màn xem trước ở cả hai lần vào nhóm; nhật ký trong Settings và trong file; lệnh của bản thua; **máy chủ bị tắt ngang (kill) rồi bật lại**: mỗi máy giữ thứ nó viết trong lúc đó, cả hai báo *offline*, và 7 giây sau khi máy chủ trở lại thì mỗi máy có thứ máy kia đã viết. 51 kiểm tra. `GLYX_TIMES=<n>` đo thêm n lượt mỗi chiều; `GLYX_SYNC_URL=<địa chỉ>` dùng một `glyx-sync` đang chạy sẵn.
- Image Docker: build từ `Dockerfile` của crate (Docker 29.9, 2026-11-30), chạy bằng user `glyx` với dữ liệu ở `/data`, và `tools/smoke/sync.mjs` với `GLYX_SYNC_URL` trỏ vào container qua 45 kiểm tra (trừ các bước cần thư mục và tiến trình của máy chủ). `GLYX_SHOT=<tiền tố>` lưu ảnh trang *Settings › Sync*.
- `svc::sync::client` có thêm đổi mật khẩu và đặt lại bằng khoá khôi phục (5 test); smoke làm cả hai trên app thật rồi cho máy ở nhà đăng nhập bằng mật khẩu vừa đặt lại (52 kiểm tra khi chạy mặc định).
- `GLYX_SMOKE_USAGE=1 node tools/smoke/sync.mjs` thêm một thẻ Claude usage vào hai máy và thử lớp theo máy trên app thật (mỗi máy đếm token của mình và thấy số của máy kia, dòng chú thích của biểu đồ; 55 kiểm tra). **Tắt theo mặc định**: thẻ đó đọc đăng nhập Claude thật của máy này và gọi API usage của nhà cung cấp, vài lượt chạy liền nhau là bị trả 429.
- Sau lượt rà mã (§16.6): máy bị gỡ không vào lại được bằng mã mời và khoá bịa không được nhận (`client`), máy chủ được đặt lại từ bản chép cũ (`engine`).
- `svc::sync::service` (1, với `glyx-sync` thật trong test): máy đã có dữ liệu vào nhóm thì được xem trước và chưa gộp gì cho tới khi nói đi; nhật ký của cả hai máy; máy vắng quá 180 ngày; rời nhóm.
- `node --test test/sdk/state.test.mjs`: `by: "sync"` kèm máy đã sửa, và `devices` của một state theo máy.

- Đợt hai (2026-11-30): `svc::sync::engine` 19 test (thêm: giá trị đơn do plugin gộp; phiên bản trước được đưa lại và sang máy kia; máy đã mất được bỏ ở mọi nơi hoặc được máy thay nó nhận, và một giá trị ghi dưới tên máy khác bị từ chối; cỡ khối theo bậc), `svc::sync::client` 11 (thêm: lời gọi bắt trước khi máy chủ khởi động lại không phát lại được và `expect` nằm trong chữ ký; đoán sai tính theo địa chỉ sau proxy và theo tên đăng nhập, trang web được phục vụ hay không; máy vào nhóm đúng lúc khoá đổi vẫn nhận khoá mới; máy chủ im lặng thì bỏ sau 5 giây trong test), `svc::sync::service` 2 (thêm: máy mới vào được nói một lần; *Check*; phiên bản trước qua máy chủ thật; gỡ từ web rồi máy còn lại tự đổi khoá, đúng một lần), crate máy chủ 3 (thêm: lịch sử theo số bản, theo khoảng cách, theo dung lượng; địa chỉ người gọi sau một và hai proxy).
- `node --test "test/sync-web/*.test.mjs"`: Argon2id của trang web khớp crate `argon2` ở 13 bộ tham số (trong đó 64 MB, 3 vòng: 0,9 giây trong Node 24); SHA-256, HMAC, HKDF khớp của Node; **khoá đăng nhập do trang tạo bằng đúng khoá `password_keys` của Glyx** (cùng một hằng số ở test Rust và test JS).
- `tools/smoke/sync.mjs` (79 kiểm tra khi chạy mặc định): thêm tin "HOME joined" ở máy kia và trong Settings; *Check* thấy hai phía giống nhau; **phiên bản trước**: một task bị xoá nhầm được xem lại và đưa về trên cả hai máy; **đường truyền treo** (script đứng giữa làm relay TCP, ngừng chuyển byte mà không đóng gì): Glyx báo *offline* sau 20 giây, Settings vẫn trả lời, mở lại thì hai máy gặp nhau; **web**: trang được phục vụ với CSP, khoá do mã của chính trang tạo (chạy trong Node) đăng nhập được vào tài khoản Glyx đã lập, gỡ HOME từ web, HOME dừng, OFFICE tự đổi khoá, HOME đăng nhập lại và đọc được thứ ghi bằng khoá mới; **Quit lúc đường truyền treo**: Glyx thoát trong 0,3 giây.
- **Sau reverse proxy có TLS** (Caddy 2 trong Docker, chứng chỉ của CA riêng của nó; `GLYX_SYNC_URL=https://localhost:18443`, `GLYX_SYNC_CA` cho bản debug của Glyx tin CA đó): 67 kiểm tra qua, thay đổi sang máy kia trong 0,9 đến 1,6 giây. Không có `--proxy`, máy chủ thấy mọi người gọi là `127.0.0.1`; có `--proxy 127.0.0.1` nó thấy `172.17.0.1` (địa chỉ Caddy báo), và 21 lần đoán sai qua proxy chặn đúng địa chỉ đó trong khi lời gọi thẳng vào máy chủ vẫn được trả lời.
- Trang web trong một trình duyệt thật (Chromium): đăng nhập 1,5 giây kể cả Argon2id, danh sách máy và nhật ký đúng, không lỗi nào ở console, *Sign out* đưa về màn đăng nhập.
- Đồng hồ lệch trên app thật: `GLYX_SERVER_CLOCK=600000` cho `glyx-sync` bản debug chạy nhanh hơn máy này 10 phút (`--clock`, không có ở bản release): 80 kiểm tra qua, mỗi máy biết mình lệch bao nhiêu và *Settings › Sync* nói ra khi lệch từ 2 phút.
- Image Docker build lại với trang web bên trong, và smoke chạy qua container (67 kiểm tra).

- Đợt ba (2026-11-30): `svc::sync::engine` 20 test (thêm: nơi nhận lần ghi mù theo cả hai chiều, có xoá; hai giá trị đơn ghi vượt nhau; nơi đưa lại một lần ghi cũ như mới; đuổi kịp không sinh bản "thua"; chỉ mục cũ không có vectơ. Bỏ luật vectơ đi thì test này hỏng đúng chỗ: máy A mất ghi chú của nó), `svc::sync::folder` 3 (thư mục đánh số và từ chối thế nào, rác bị bỏ qua, chờ thay đổi; hai máy trên một thư mục chung; **hai máy mỗi máy một bản của thư mục, một "chương trình đồng bộ" chép file qua lại trễ và đè lên nhau**: không ai mất gì, kể cả khi một máy mất file đánh số của nó). Smoke trên app thật vẫn 79 kiểm tra qua với khối có vectơ.

- Đợt bốn (2026-11-30), nhóm trong thư mục: `svc::sync::folder::member` 3 test (lập nhóm, vào bằng mã của nhóm và bằng mã mời, mã mời hết hạn, mã sai, thư mục không trống, tên máy không lộ trong thư mục, khoá bịa trong vòng khoá không được nhận; **gỡ máy**: máy bị gỡ dừng, không mở được khối mới, khối nó ghi lén bằng khoá cũ và bản ghi nó tự viết lại đều không được nhận, lần đổi khoá sau không bọc cho nó; **thành viên chưa biết khoá mới ghi bằng khoá cũ**, hai bản thư mục do một "chương trình đồng bộ" mang: không mất gì), `svc::sync::service` thêm 1 (hai dịch vụ qua một thư mục: vào bằng mã, tin máy mới vào, *Check*, mã mời, mật khẩu trả lời "không có tài khoản", dịch vụ dựng lại vẫn là thành viên đó, gỡ máy rồi niêm lại, rời nhóm). `GLYX_SYNC_FOLDER=1 node tools/smoke/sync.mjs` trên app thật: 26 kiểm tra qua (hai Glyx qua một thư mục tạm: thư mục không chứa gì đọc được kể cả tên máy, vào bằng mã gõ chữ thường, xem trước, thay đổi sang máy kia trong 1,5 đến 1,9 giây, Settings, mã mời, gỡ máy, mã mời cũ vô hiệu, vào lại bằng mã và đọc được thứ ghi bằng khoá mới). Smoke qua máy chủ vẫn 79.

- Đợt năm (2026-11-30): `svc::sync::folder::member` thêm 1 test (hai máy gỡ hai máy khác cùng lúc trên hai bản thư mục do "chương trình đồng bộ" mang: cả hai đời khoá được giữ, dấu gỡ không bị ghi đè, đời mới nhất còn bọc cho máy đã gỡ thì khoá đổi thêm một lần, rồi hai máy vẫn đồng bộ; thư mục có `keyring.json` kiểu cũ vẫn vào được), `svc::sync::engine` thêm 1 (state theo widget đi cùng dashboard và chỉ ở nơi dashboard được chia sẻ), crate máy chủ 10 test (thêm: mỗi lần ghi là một dòng nhật ký và `meta.json` không lớn lên; gộp vào snapshot; dòng cuối bị cắt dở; máy chết giữa snapshot và lúc xoá nhật ký; thư mục dữ liệu kiểu cũ). Smoke qua máy chủ 81 kiểm tra, qua thư mục 26. Một lần trong bốn lượt smoke qua máy chủ, task OFFICE gõ sau khi gỡ HOME không có trên cả hai máy; ba lượt sau qua hết. Smoke giờ kiểm OFFICE có task của chính nó ngay sau khi gõ, để lần sau phân biệt được gõ hỏng với đồng bộ làm mất.
- Đợt sáu (2026-11-30): `svc::sync::engine` 24 test (thêm: giá trị lớn đang gõ đi khi yên và mạng tính tiền chỉ gửi dữ liệu `user`; các khoá lưu cùng một lần được nhận cùng nhau, chờ nhau khi nơi đồng bộ chưa mang đủ và thôi chờ sau 2 phút; giá trị lớn đi thành mảnh và sửa một mục chỉ gửi mảnh chứa nó, mảnh cũ được ghi đè sau 30 ngày; và sửa một lỗi có sẵn: hai test dùng chung một thư mục tạm, đôi khi hỏng khi chạy song song), `svc::sync::folder::member` 6 (thêm: đổi mã của nhóm; **ba máy trên ba bản thư mục, chương trình đồng bộ mang file trễ và từng phần, khoá đổi giữa chừng**, rồi cả ba bằng nhau; test này tìm ra một lỗi thật: đời khoá mới tới trước bản ghi được gắn dấu lại làm lần đổi khoá sau bỏ sót một thành viên, nay sửa bằng `known`), `svc::sync::client` 12 (chờ khi đoán sai), crate máy chủ 13. Image Docker của `glyx-sync` được build, khởi động và hỏi trong CI (job `sync-server`, Linux). Smoke trên app thật: qua máy chủ 90 kiểm tra (thêm: chọn một cách trước, gõ lại 4 ký tự cuối, dải báo dưới thanh tiêu đề, *Look*), 4 lượt liền đều qua; qua thư mục 35 (thêm: đổi mã của nhóm, mã cũ không vào được, mã mới vào và đọc được hết). Lần hỏng của đợt năm (task gõ xong không thấy trên máy nào) không lặp lại trong các lượt đó; bước tự kiểm sau khi gõ vẫn giữ.
- Đợt bảy (2026-11-30): `svc::sync::engine` (máy nhận chỉ tải mảnh mới, mảnh giữ ở máy mà bị đổi thì không được tin và được tải lại), `svc::sync::service` (dải báo nghe trạng thái một lần cho mỗi thay đổi, không mỗi vòng), test của Notes qua host giả có `host.states.write` (mọi lần lưu là một lần ghi, gặp trang khác ghi trước thì đọc lại và ghi lại; mục lục bị từ chối thì thân ghi chú cũng không được giữ), dải báo nghe sự kiện. Test ngẫu nhiên của thư mục tìm ra lỗi thứ hai: một máy đổi khoá trong lúc bản ghi của máy khác gắn dấu bằng đời khoá chưa tới, và bỏ sót máy đó; giờ nó chờ. Sau khi sửa, test này qua 50 lượt liền. Smoke trên app thật: qua máy chủ 90 kiểm tra, 2 lượt qua; qua thư mục 35, 2 lượt qua.
- Đợt tám (2026-11-30): thêm test cho mọi phần mới: luật văn bản đang gõ chỉ cho giá trị đơn; thư mục bỏ qua mảnh khi nhìn thường xuyên, xoá và `has`; mảnh giữ ở máy có trần; đổi khoá chờ bản ghi chưa tới tối đa một ngày; lô một lần gọi ở nơi nhận cả hoặc không gì; mảnh được xoá sau hai lần dọn; bản chụp gửi, liệt kê, đọc lại đủ và bỏ theo 7/4/6; dấu của máy và *Take its place*; lệnh xoá qua máy chủ thật và qua thư mục, và máy bị gỡ xoá đúng những gì nó đồng bộ; máy chủ 32 test (xoá, lô, `HEAD`, chờ theo địa chỉ, TOTP, email qua một SMTP giả); client 13; mọi test thư mục và nhóm chạy trên đĩa lẫn một nơi trong bộ nhớ, và `tools/test-places.mjs` chạy chúng trên WebDAV thật (rclone 1.68.2) và MinIO thật trong Docker (7 test). CI có thêm job `sync-smoke` chạy smoke đồng bộ trên Windows của GitHub (chưa chạy lần nào: chưa push). Smoke trên app thật: qua máy chủ 90 kiểm tra, qua thư mục 35, cả hai qua.
- Đợt chín (2026-11-30), không gian và bộ sưu tập: `svc::sync::engine` thêm 2 test (ba máy, một không gian của hai máy: máy ngoài không gian không đặt tên, không mở, không nhận, giữ bản riêng của nó; chuyển một danh sách vào không gian thì máy ngoài xoá bản của nó; máy được thêm vào đọc được thứ ghi trước mà không ai niêm lại; máy bị đưa ra bỏ khoá và không nhận thứ ghi sau; **và một test ngẫu nhiên**: ba máy làm đủ thứ trong lúc danh sách Work bị chuyển qua lại giữa hai không gian, rồi hai máy trong không gian giống nhau, máy ngoài không thấy gì của không gian, ba máy giống nhau ở *Everything*), `spaces::tests` 1 (gộp hai danh sách), `svc::sync::folder::member` 1 (cả plugin trong một không gian, qua thư mục trên đĩa lẫn nơi trong bộ nhớ), `svc::sync::service` 1 (qua dịch vụ: lập, chuyển, liệt kê, thêm máy), JS 2 (lời hỏi trước khi chuyển). Smoke trên app thật qua máy chủ 98 kiểm tra (thêm: lập không gian của riêng OFFICE, chuyển To-do vào, HOME bỏ bản của nó và không nhận thứ ghi sau, Settings liệt kê không gian, HOME được thêm vào và nhận lại), qua thư mục 35.
- Đợt mười (2026-11-30), phần còn lại: `svc::sync::engine` thêm 2 test và sửa 2 (máy bị đưa ra ghi vào không gian bằng khoá cũ trước khi biết: không được nhận, và không tới máy được thêm vào sau; máy ngoài không gian giữ bản của nó tới khi được bảo xoá, những gì nó ghi vào đó ở lại trên nó; một ghi chú chuyển sổ sang không gian khác rồi về lại: máy trong không gian nhận như thay đổi kế tiếp, không gửi gì ngược, máy ngoài biết nhãn mới qua khối `moved` mà không nhận nội dung; dashboard theo trang: phần chung, thứ tự, trang mới, hai máy sửa hai trang, cùng sửa một trang, xoá trang, trang riêng và dữ liệu widget trên đó ở lại, file có comment chờ *Apply* rồi *Keep mine*, máy bật sau nhận trang của nhóm và đưa trang của nó), `svc::sync::board` 1, `device_options` 1, `svc::sync::service` 1 sửa (giữ, rồi xoá ở đây qua dịch vụ), JS 3 (tách option chung / riêng máy; dòng của dữ liệu ngoài không gian; dải dưới thanh tiêu đề). Smoke test trên app thật qua máy chủ 105 kiểm tra (mới: nhà thêm một trang thì văn phòng có, trang riêng của nhà thì không, Home của văn phòng giữ thẻ Notes; nhà không ở không gian Work thì thôi nhận, liệt kê không gian, xoá bản của nó khi được bảo), qua thư mục 35; app-smoke qua.
- Đợt mười một (2026-12-22), ba chỗ hở của §16.8: `svc::sync::client` thêm 3 test (lệnh xoá không có bằng chứng, có bằng chứng bịa, có bằng chứng làm cho máy khác, và có bằng chứng do một máy bị gỡ từ trước làm đều không được nghe, lệnh của thành viên thì được; một đời bảo chứng bằng khoá từ trước một lần gỡ không được nhận, và khoá vẫn đổi tiếp qua nó; máy vào bằng lời mời hay khoá khôi phục chỉ tự đánh dấu mình dưới một vòng khoá được đưa mà không có dấu, và `marked: false` đã lưu không phải thành viên từ trước khi có dấu), `svc::sync::folder::member` 1 (máy bị gỡ còn thư mục, khoá thiết bị và đời cũ: dấu gỡ kèm lệnh xoá, một đời ở ba dạng, khoá gốc trong file của nhóm, dấu gỡ của chính nó bị lấy đi và bản ghi của nó được ghi lại, dấu gỡ cho một máy vắng mặt; một đời ở dạng của bản trước và lệnh của chính thành viên vẫn được nhận; trên đĩa và trong bộ nhớ, và trong các lượt WebDAV và S3), `svc::sync::service` 1 (máy vắng mặt quay lại bỏ qua một dấu gỡ giả, nói ra một lần, đồng bộ tiếp, và nghe lệnh của thành viên), `svc::sync::crypto` 1, crate máy chủ 1 (bằng chứng được giữ và trả lại nguyên như lúc tới, qua một lần khởi động lại; thứ không phải bằng chứng bị từ chối). Mỗi test mới đều trượt khi bỏ phần sửa tương ứng. Trong lúc làm, test ngẫu nhiên ba máy tìm ra rằng một máy chưa từng gặp máy tạo ra một đời thì không bắt kịp được nữa sau khi hai thành viên đổi khoá cùng lúc: vì vậy có `members`, nói kèm một đời (sau đó 60 hạt giống, trên đĩa và trong bộ nhớ, đều qua). Smoke trên app thật, bản debug của lần sửa này: qua máy chủ 108 kiểm tra, hai lượt; qua thư mục 35, hai lượt, trên commit gần nhất cộng các file của lần sửa này. Trong checkout như nó đang có hôm đó, với các thay đổi khác chưa commit, lượt qua thư mục dừng ở lần nhìn đầu tiên vào thẻ To-do sau khi HOME vào: frame của thẻ được tạo lại khi dashboard tới, và script chờ mãi frame đã mất (không phải do lần sửa này: commit gần nhất cộng các file của lần sửa này không bị); khi script tìm lại frame thì 35 kiểm tra ở đó cũng qua.
Chưa thử: WebDAV và S3 thật ngoài Docker (Nextcloud, Amazon S3, R2); Windows Hello khi gỡ máy trên máy thật (smoke bỏ qua nó); email qua một máy chủ SMTP thật; pin tiết kiệm và mạng tính tiền thật (test giả lập chúng); nhóm trong thư mục trên OneDrive, Dropbox, Syncthing hay ổ mạng thật (test và smoke dùng thư mục tạm trên một máy, và một hàm chép file đóng vai chương trình đồng bộ); **hai máy thật qua Internet** (chỉ có một máy; hai Glyx và máy chủ, kể cả lần qua TLS, đều ở trên nó); nginx (README có nhắc, chỉ thử Caddy); trang web trên Firefox và Safari; một nhóm lớn (hàng nghìn khối) qua *Check*, vốn đọc mọi khối.

### 16.5 Chưa làm, theo thứ tự nên làm

Đã làm ở đợt hai và ra khỏi danh sách này: máy thay máy cũ và chỗ bỏ bản của máy đã gỡ, *Check*, `merge` của SDK, `host.device`, `host.sync.status()`, che cỡ, bảng điều khiển web, lịch sử phiên bản.

1. **git** (§8, thử nghiệm). WebDAV và S3 đã có (§16.1).
2. **Passkey, duyệt máy mới theo không gian, thư khi một máy bị gỡ** (§4.4, §4.7); TOTP và email đã có (§16.1).
3. **Bản chụp cả cấu hình** (`glyx.yml` và các backup của nó) ở nơi đồng bộ; bản chụp dữ liệu đã có (§16.1).
4. **Máy nhận tin lô của máy chủ**: máy chủ đã nhận cả lô hay từ chối cả lô, nhưng máy nhận vẫn kiểm từng khối của lô như trên một thư mục; bỏ được bước đó khi biết nơi đồng bộ là máy chủ.
5. *Only on this computer* cho `theme` (§6.4; moments đã là của từng máy). Dashboard theo trang, "Keep theirs / Put mine back", option theo máy, nhãn bộ sưu tập do trang đặt đã có (§16.1, §16.2).
6. **Phát hiện nhân bản** (§5.6: hai máy dùng cùng khoá thiết bị). Lệnh xoá từ xa, Windows Hello và dấu của máy đã có (§16.1).
7. Tuần quota của Claude usage và ChatGPT usage theo từng máy: hai máy cùng một tài khoản nhà cung cấp đọc cùng một con số, nên phần đáng làm là lấp tuần máy này vắng bằng bản của máy kia; chưa làm.
8. Web: đổi mật khẩu, huỷ mã mời, xoá tài khoản; nginx và các trình duyệt khác chưa thử.

### 16.6 Rà lại mã (2026-11-30)

Một lượt đọc độc lập phần mã đồng bộ (máy chủ, động cơ, dịch vụ, máy khách) tìm ra mười điểm; chín điểm đã sửa, có test:

| Lỗi | Sửa |
|---|---|
| Hai máy ở hai phiên bản dữ liệu của một state ghi đè khối của nhau mãi (máy cũ từ chối khối mới rồi gửi bản của nó lên, máy mới gửi lại) | khối do phiên bản plugin mới hơn ghi: không nhận, **không ghi nhận số của nó** và không gửi gì đè lên (`Taken.newer`); nó được ghi nhớ cùng chỉ mục (`Index::too_new`) và được hỏi lại khi plugin ở đây sang phiên bản khác, nên vẫn gặp được nó dù không bên nào ghi lại khoá đó; bản cũ hơn đang chờ trang gộp (`@import/`) thì không gửi lại ngay |
| Một lời ghi của trang rơi vào giữa lúc động cơ đọc số phiên bản và lúc nhận khối có thể bị thay nguyên, hoặc bị coi là đã gửi | `group_in` nhận số phiên bản đã thống nhất và, dưới khoá của plugin, đổi *thay* thành *gộp* khi nó đã khác; số ghi vào chỉ mục lấy từ chính bản vừa so |
| Máy bị gỡ quay lại được bằng mã mời nó tạo trước đó | gỡ một máy thì máy chủ huỷ mọi mã mời của nhóm (mã mời mang khoá của lúc nó được tạo) |
| Máy chủ có thể đưa cho một máy một đời khoá do chính nó bịa ra | một đời khoá mới chỉ được nhận từ vòng khoá khi máy tạo ra nó chứng tỏ đang giữ đời trước (`crypto::vouch`, trường `proof`) |
| Khối không lưu được vì lý do của máy này (kho đầy, thư mục không ghi được) bị bỏ qua hẳn | con trỏ dừng trước nó như với khối bị giữ; trạng thái nói đúng lý do |
| Máy vào bằng mã mời cũ sau khi khoá đã đổi thì kẹt mà vẫn báo "ok" | cùng với việc huỷ mã mời khi gỡ máy; nếu vẫn thiếu khoá sau khi đọc lại vòng khoá thì trạng thái là lỗi, nói cách xử lý |
| Máy chủ tự chọn độ mạnh băm mật khẩu | không nhận chi phí Argon2 thấp hơn mức Glyx tự đặt (64 MB, 3 vòng) |
| Máy chủ được khôi phục từ một bản chép cũ (số thứ tự lùi lại) làm khoá kẹt ở cả hai chiều | số mới nhất của máy chủ thấp hơn số máy này đã thấy, hoặc một khối ở số thấp hơn: máy này quên chỉ mục và gặp lại máy chủ như một máy đã có dữ liệu; máy chủ không cấp số khi chưa ghi được xuống đĩa |
| Id của mã mời và khoá khôi phục là băm nhanh của bí mật | id và khoá cùng lấy từ kết quả PBKDF2 |
| Máy mới vào bằng tài khoản hay khoá khôi phục tin mọi đời khoá trong vòng khoá máy chủ đưa | đời đầu phải được gốc của nhóm bảo chứng (`crypto::vouch_first`, ghi lúc tạo nhóm), mỗi đời sau bởi một máy giữ đời trước; `root_pub` máy chủ đưa phải khớp gốc vừa mở. Mã mời thì tự mang khoá, không qua vòng khoá |

Cùng lượt đó: `seen` của một máy chỉ được ghi sau khi chữ ký hợp lệ; lần vào nhóm cũng bị đếm vào giới hạn đoán.

**Năm điểm "biết mà chưa sửa" của lượt đó, đã sửa ở đợt hai:**

| Điểm | Sửa |
|---|---|
| Vào nhóm đúng lúc khoá đang đổi thì thiếu đời mới | một máy vào làm vòng khoá đổi phiên bản, nên lần ghi vòng khoá của máy đang đổi khoá bị từ chối và nó bọc lại cho cả máy mới; mã mời mang số đời, máy chủ từ chối và huỷ mã thiếu đời mới nhất |
| Giới hạn đoán tính theo địa chỉ kết nối | `--proxy <địa chỉ>`: lời gọi tới từ proxy được tính cho địa chỉ cuối trong `X-Forwarded-For`; thêm một bộ đếm theo tên đăng nhập (30 lần sai trong 10 phút, từ bất kỳ địa chỉ nào) |
| Nonce trong bộ nhớ, phát lại được sau khi máy chủ khởi động lại | thời điểm của lời gọi không được đi trước máy chủ quá 2 giây, và 2 giây đầu sau khi khởi động máy chủ không nhận lời gọi có chữ ký |
| `x-glyx-expect` ngoài chữ ký | chuyển vào địa chỉ (`?expect=`), vốn được ký |
| `flush` lúc thoát không tôn trọng giới hạn thời gian | vòng cuối chạy ở một luồng riêng; Quit chờ tối đa 1,5 giây rồi đi (0,3 giây trên app thật khi đường truyền đang treo) |

**Còn lại, biết mà chưa sửa:**

- ~~**Bộ đếm theo tên đăng nhập là một cách khoá người dùng khỏi đăng nhập trên máy mới**~~ Đã sửa ở đợt sáu: quá hạn thì chờ tăng dần, tối đa 60 giây, không chặn (§16.1). Trước đó:: ai đoán sai liên tục vào tên của bạn thì bạn không đăng nhập được ở máy mới chừng nào họ còn làm thế. Các máy đang đồng bộ không bị ảnh hưởng. README của máy chủ có ghi.
- ~~Một máy chủ thù địch nhận lần ghi mù hoặc đưa lại một khối cũ~~ Đã sửa ở đợt ba bằng vectơ phiên bản trong khối (§16.1): khối như thế được gộp chứ không thế chỗ, và kết quả được gửi lại. Còn một kẽ: khối do bản Glyx trước đợt ba ghi không mang vectơ và được nhận theo số của nơi giữ như cũ (chưa có bản nào như thế ngoài máy phát triển).
- Máy chủ lùi số rồi lại vượt qua mọi số máy này từng thấy trước khi máy này hỏi thì không nhận ra được; khi đó các khối vẫn được nhận theo luật thường.
- ~~`GET /v1/accounts/{login}/kdf` nói~~ Đã sửa ở đợt sáu (tham số giả từ `secret.key`, §16.1); trước đó `GET /v1/accounts/{login}/kdf` nói một tên đăng nhập có tồn tại hay không (trả 404 khi không). Bị giới hạn theo địa chỉ như các lần đoán khác.
- *Check* đã đọc bằng một động cơ riêng và không giữ khoá của dịch vụ (đợt sáu, `service.rs` `side_engine`). Màn xem trước lúc vào nhóm cũng vậy (đợt bảy, `service.rs` `keep`): nó vẫn chậm với nhóm rất lớn, nhưng Settings và trạng thái trả lời trong lúc đó.

### 16.7 Không gian và bộ sưu tập: cách làm (đợt chín)

Thiết kế của §6.3 và §6.7, chốt để làm, trước khi đổi dạng khối:

1. **Khoá.** Mỗi không gian ngoài *Everything* có khoá riêng như của nhóm: các đời, và khoá tên lấy từ đời đầu. Khoá của nhóm (vòng khoá trên máy chủ, `k/` trong thư mục) vẫn là khoá của *Everything*; không gì của nó đổi.
2. **Khối.** Dạng 1 (byte đầu `1`, đời, thân) vẫn là của *Everything*. Dạng 2: byte `2`, id của không gian (8 byte), đời (4 byte), thân. Tên khối của một khoá thuộc không gian S băm bằng khoá tên của S: máy không ở S không tính được tên, không mở được khối, không biết khối nào của plugin nào. Nhóm có từ trước không phải chuyển gì.
3. **Danh sách không gian và việc gán** là một khối của *Everything* (`@spaces`, `list`): `{ spaces: { id: { name, first, at, by } }, plugins: { plugin: { space, at } }, collections: { plugin: { bộ: { space, at } } } }`. Hai máy sửa cùng lúc thì gộp theo từng mục, mục có `at` muộn hơn thắng; một không gian không bị xoá khỏi danh sách, chỉ bị đánh dấu `gone`.
4. **Vòng khoá của không gian** là các khối của *Everything* (`@spaces`, `<id>/<đời>`), mỗi đời một khối, chỉ thêm, không sửa: khoá của đời đó bọc cho khoá công khai (X25519) của từng máy thành viên lúc đó; `proof` = `vouch(đời trước, đời này)`, như vòng khoá của nhóm, còn đời đầu thì băm có khoá của nó nằm ở `first` trong danh sách; `past` là các đời trước niêm bằng khoá của đời này, nên máy mới vào đọc được dữ liệu cũ mà không ai phải niêm lại. Số đời như nhóm thư mục: bước ở 16 bit cao, máy ở 16 bit thấp, để hai máy đổi cùng lúc không đè nhau.
5. **Thành viên.** Lập không gian: máy lập là thành viên đầu, và chọn thêm máy nào trong nhóm. Thêm hay bớt máy: một đời mới, bọc cho các thành viên sau thay đổi. Máy bị bớt vẫn đọc được thứ đã ghi trước đó (như gỡ máy khỏi nhóm thư mục); thứ ghi sau dùng đời mới. Gỡ máy khỏi nhóm thì nó cũng bị đưa ra khỏi mọi không gian nó từng ở (từ 2026-12-22, `service/spaces.rs` `shed`): máy bấm gỡ lập ngay một đời mới cho các không gian chính nó ở, các máy khác làm việc đó cho không gian của mình ở lần kế nhìn lại nhóm có ai. Không gian mà máy bấm gỡ không ở thì máy đầu tiên trong đó đồng bộ sẽ đổi khoá; trước lúc ấy máy bị gỡ còn đọc được thứ ghi vào đó, nếu nó vẫn tới được thư mục. Mỗi lần khởi động cũng xem lại một lần, nên nhóm đã gỡ máy từ trước thay đổi này cũng được sửa. Máy còn ở phiên bản trước không làm việc này. Khi bản ghi của một thành viên chưa về tới thư mục thì chờ, chứ không bỏ máy đó ra.
6. **Không cần gì của máy chủ hay thư mục:** mọi thứ của không gian là khối. Chạy như nhau qua máy chủ, thư mục, WebDAV và S3.
7. **Máy không ở không gian S:** khối dạng 2 của S bị bỏ qua (không phải lỗi, không hỏi lại vòng khoá); plugin hay bộ sưu tập gán cho S không được gửi, không được nhận.
8. **Chuyển** một plugin, hay một bộ sưu tập, từ A sang B: máy làm việc đó phải ở B (và ở A, để có dữ liệu). Nó gửi mọi khoá dưới tên và khoá của B, rồi xoá khối cũ ở A. Máy khác thấy việc gán đổi: ở B thì quên mục chỉ mục cũ và nhận khối mới như hai máy cùng có dữ liệu (không mất gì); không ở B thì thôi đồng bộ những khoá đó, và bản tại chỗ chờ người dùng nói giữ hay xoá (*Settings › Sync*, đợt mười).
9. **Bộ sưu tập:** một state có khoá theo tham số khai `"collection": "key"`, và phần `*` của khoá là bộ sưu tập (To-do: mỗi danh sách là một bộ). *Manage synced data* có một hàng cho từng bộ, và mỗi bộ gán được cho một không gian. Nhãn do trang đặt (`"collection": "label"`, `host.state(...).collection(name)`, `@meta.col`) có từ đợt mười; Notes chưa dùng vì chưa có sổ.
10. **Những gì không theo không gian:** dashboard, state theo widget và bản của từng máy (`"device"`) ở *Everything*. Bản chụp gửi lên nơi đồng bộ (§16.1) bỏ ra dữ liệu thuộc các không gian khác *Everything*, vì nó được niêm bằng khoá của *Everything*. Mảnh của một giá trị lớn trong S được niêm bằng khoá của S.
11. **Giới hạn đã biết:** máy bị đưa ra mà chưa đọc lại vòng khoá vẫn ghi được vào không gian bằng đời cũ; từ đợt mười những khối đó không được nhận (đời cắt, như gỡ máy khỏi nhóm thư mục), nhưng giữa lúc cắt và lúc niêm lại xong (một lần, vài giây) một khối của nó còn có thể lọt. Ai có khoá của *Everything* ghi được khối danh sách: một máy trong nhóm mà bị chiếm thì đổi được việc gán, nhưng không lấy được khoá của không gian mình không ở, vì đời mới phải được một đời trước bảo chứng: máy đang ở trong không gian chỉ nhận lời bảo chứng từ một đời chính nó đang giữ, không bao giờ từ đời được trao kèm đời mới (`past`), và từ bất kỳ đời trước nào nó giữ, nên hai máy cùng lúc đổi thành viên, mỗi máy dựa trên đời trước đó, cuối cùng đều có đủ mọi khoá (`refresh_spaces`).

### 16.8 Ba chỗ tin quá tay, đã vá (2026-12-22)

Một lượt rà đọc ra ba chỗ mã tin nhiều hơn điều §5.3 và §13 hứa. Chưa thấy chỗ nào bị dùng. Mã bây giờ làm thế này:

| Chỗ hở | Bây giờ |
|---|---|
| **Nhóm trên máy chủ: lệnh xoá chỉ là lời suông của máy chủ.** Lời gọi nào được trả `403 ERASE` cũng khiến máy bị gỡ xoá cái nó đã đồng bộ, các bản sao lưu dữ liệu và mảnh nó giữ; máy chủ bật cờ đó cho `DELETE …?erase=1` của bất kỳ thành viên nào, và một máy chủ bị chiếm nói được câu đó với mọi máy | Máy gỡ làm một bằng chứng của lệnh bằng khoá của không gian, thứ máy chủ không có: `crypto::removal_tag` (id của máy bị gỡ, lúc gỡ, và việc nó phải xoá) dưới từng đời trong 32 đời mới nhất nó giữ, gửi trong địa chỉ của lời gỡ (`&proof=`, được ký cùng lời gọi), máy chủ giữ và trả lại kèm `ERASE` (`client.rs` `erase_proof`; máy chủ `Device.erase_proof`). Máy bị gỡ chỉ xoá khi bằng chứng khớp với **đời mới nhất nó đang giữ** (`Member::erase_asked`); không có, hay không khớp, thì nó chỉ bị gỡ: quên khoá, dữ liệu ở lại. Phải là đời mới nhất, để một máy bị gỡ từ trước, vẫn giữ các đời cũ, không ra được lệnh qua máy chủ cho một máy đã đọc đời sau. Nếu trong lúc đổi khoá máy gỡ biết thêm một đời nó còn thiếu, nó nói lại bằng chứng |
| **Nhóm trong thư mục: máy đã bị gỡ mà còn ghi được vào thư mục thì giả được một lần gỡ, một khoá và một khoá gốc.** Dấu gỡ được nhận với dấu dưới *bất kỳ* đời nào máy đọc giữ, đời mới được nhận theo lời của người giữ *bất kỳ* đời trước nào, khoá gốc mới cũng vậy. Máy bị gỡ còn giữ các đời cũ: nó đánh dấu gỡ được một thành viên kèm lệnh xoá, đưa ra được một đời nó biết khoá và bọc cho mọi máy, hay đặt được khoá gốc của chính nó vào file của nhóm | Một đời từ trước bước của lần gỡ gần nhất mà máy đọc biết (sàn của nó, `floor`) không nói lên điều gì (`folder/member.rs`). **Dấu của một dấu gỡ và của một khoá gốc** chỉ được tính dưới một đời từ bước đó trở đi (`removal`, `take_root`). **Một đời mới** chỉ được nhận (a) từ một máy mà máy đọc coi là thành viên, máy đó nói vậy trong mục của đời bằng một khoá chỉ hai máy làm ra được (`by`, `made`: `crypto::made_tag` dưới X25519 của khoá thiết bị máy tạo và của máy đọc, `AgreeKey::pair`), hoặc (b) theo lời (`proof`) của người giữ một đời từ bước của sàn trở đi. Riêng sàn thì không đủ: hai thành viên đổi khoá cùng lúc đều bảo chứng bằng đời trước, y như một máy bị gỡ sẽ làm; hai đời đó được phân biệt nhờ (a). **Kèm một đời, máy tạo ra nó nói**, dưới cùng lời đó, ai đã ra khỏi nhóm, ai đang ở trong và khoá gốc nào là của nhóm (`gone`, `members`, `root_pub` cùng `root_at`; `said_with`, `heed`): máy nhận khoá trước dấu gỡ, hay nhận sau khi sàn lại dời, vẫn biết, và biết luôn (`gone`, giữ cùng tư cách thành viên); máy bị gỡ tự lấy dấu gỡ của mình khỏi thư mục rồi ghi lại bản ghi của nó thì vẫn ở ngoài. **Máy vắng mặt lúc gỡ:** nó đọc vòng khoá trước khi dừng vì một dấu gỡ của chính nó (`still_removed`, `service.rs`), và trong một lần nhìn sàn dời theo từng đời được nhận, nên cái máy bị gỡ ghi sau đó được xét bằng sàn sau lần gỡ, không phải sàn nó mang theo. Lời mời ghi sàn và đời mà khoá gốc đi kèm, nên máy vào bằng lời mời không dựa vào vòng khoá trong thư mục cho hai thứ đó. Một đời được bọc cho một máy mà máy đó không nhận thì không cản gì: khoá vẫn đổi tiếp, vượt qua số của nó (`refused`) |
| **Nhóm trên máy chủ: máy mới đánh dấu mọi máy mà máy chủ liệt kê.** Máy mới vào, được đưa một vòng khoá mà đời mới nhất không có `members`, đi theo lối dành cho nhóm từ trước khi có dấu và đánh dấu mọi máy được liệt kê là thành viên; máy chủ liệt kê được một máy của chính nó, đưa một vòng khoá như vậy, rồi bảo đổi khoá và được bọc cho khoá mới | Máy mới vào chỉ tự đánh dấu mình, bất kể được đưa vòng khoá nào, và không bọc đời mới cho máy nào chưa ai đánh dấu (`client.rs` `mark`, `rotate`, `marked_of`). Chỉ một tư cách thành viên đọc từ file trạng thái không nói gì về `marked` (thành viên từ trước khi có dấu, `from_before_marks`) mới nhận danh sách, một lần |

Cùng lần sửa, với nhóm trên máy chủ: một đời mới chỉ được nhận từ vòng khoá khi được người giữ đời **mới nhất** mà máy đang giữ bảo chứng, không phải người giữ một đời trước bất kỳ (`client.rs` `refresh_keys`). Máy bị gỡ còn giữ các đời trước, và cùng với máy chủ có thể đưa cho nhóm một khoá do nó tự làm; máy chủ chỉ để một máy đổi khoá mỗi lần, nên lời của máy đổi khoá luôn đi với đời mới nhất. Và một khoá đã bọc mà đọc không ra không còn chặn việc đọc các đời khác (`unwrap_all`).

**Một máy còn ở bản trước** (nhóm vẫn chạy khi có máy chưa cập nhật; trên các máy đó ba chỗ hở còn nguyên cho tới khi cập nhật):

- *Máy chủ, lệnh xoá.* Nó vẫn xoá theo `ERASE` suông của máy chủ. Lệnh nó ra không kèm bằng chứng: một máy đã cập nhật bị nó gỡ "kèm xoá" thì bị gỡ và giữ nguyên dữ liệu. Lệnh của một máy đã cập nhật thì cả hai loại máy đều nghe. Máy chủ chưa cập nhật không giữ bằng chứng, nên qua nó không gì bị xoá trên một máy đã cập nhật: cập nhật máy chủ cùng với Glyx.
- *Máy chủ, khoá và dấu.* Đời nó tạo được bảo chứng bằng đời mới nhất của nó, như trước, và được nhận. Nó vẫn nhận một đời được bảo chứng bằng bất kỳ đời trước nào, và lúc vào vẫn đánh dấu các máy được liệt kê.
- *Thư mục.* Nó nhận cái các máy đã cập nhật ghi (dấu gỡ của chúng mang cùng loại dấu; phần mới trong mục của một đời thì nó bỏ qua), và vẫn nhận đồ giả của một máy bị gỡ. Cái nó ghi: đời nó tạo không nêu máy tạo và được nhận theo lời của người giữ một đời từ bước của sàn trở đi, nên lần đổi khoá của nó được nhận như trước; nhưng khi hai máy như vậy đổi khoá cùng lúc, một máy đã cập nhật có thể chỉ nhận đời thứ nhất (nó không phân biệt được đời thứ hai với đời của một máy bị gỡ) và khi đó thiếu khoá mới nhất của nhóm cho tới khi rời rồi vào lại. Lần gỡ của nó không ghi ai đã ra khỏi nhóm trong đời nó tạo: một máy đã cập nhật biết lần gỡ đó qua dấu gỡ, đọc bằng sàn nó có trước đời đó; máy nhận đời đó ở một lần nhìn và dấu gỡ ở lần nhìn sau vẫn tính máy bị gỡ là thành viên, cho tới khi một đời do máy đã cập nhật tạo nói khác. Lần đổi mã nhóm của nó được nhận từ file của nhóm khi sàn còn là đời của lần đổi đó.

**Đã biết, chưa vá:**

- Máy chưa biết về một lần gỡ thì vẫn coi máy bị gỡ là thành viên. Trong thư mục, máy bị gỡ giữ được tình trạng đó bằng cách xoá đời mà lần gỡ tạo ra (và dấu gỡ của nó) trước khi máy vắng mặt đọc được: khi đó một dấu gỡ, một đời, một lệnh xoá từ nó được máy kia tính như của thành viên. Hãy cắt quyền truy cập thư mục của máy bị gỡ; các luật trên là cho trường hợp nó vẫn giữ được một bản sao, hay quyền truy cập, dù đã cắt.
- Máy vào bằng mã của nhóm (trên máy chủ: bằng tài khoản hay khoá khôi phục) nhận vòng khoá như nó thấy, như một chuỗi từ gốc: máy bị gỡ (cùng với máy chủ, nếu là nhóm trên máy chủ) thêm được một đời bảo chứng bằng đời nó giữ, và cái máy mới ghi sẽ được niêm bằng đời đó. Các thành viên từ chối đời đó, và báo thiếu khoá mới nhất của nhóm ngay khi máy mới ghi. Lời mời, vốn mang sẵn khoá, không có chỗ hở này.
- Một đời không được bọc cho một máy vẫn chặn máy đó đổi khoá ("lacks the group's newest key"): nó không phân biệt được đời nó bị bỏ sót với đời bịa ra. Ai ghi được vào thư mục thì làm chậm được một lần đổi khoá theo cách đó, như trước.
- Giữa dấu gỡ và đời mà lần gỡ tạo ra (một thao tác), và trong lúc hai đời cùng bước đứng cạnh nhau sau hai lần gỡ cùng lúc, máy bị gỡ có thể đang giữ một đời thuộc bước của sàn: lời nó còn được tính cho tới đời kế tiếp (`stale_ring` cho tạo đời đó).
