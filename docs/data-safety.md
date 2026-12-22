# An toàn dữ liệu: sao lưu theo lịch, kiểm tra, niêm phong và định dạng lưu

> Trạng thái: **Đã làm** (2026-11-29; §10 là đợt thêm cùng ngày; §9 ghi cái chưa làm và vì sao) · Bổ sung cho [widget-data.md](widget-data.md) §5.3.7 (thư mục của plugin), §5.3.8 (ghi gộp), §8.7 (*Settings › Widget data*), §8.8 (backup và gói xuất).

Phần lõi ghi xuống đĩa đã chắc từ trước: mỗi file ghi qua `.tmp`, `sync_all`, đổi tên; dữ liệu `kind: "user"` ghi ngay; file đổi từ ngoài được nhận chứ không bị ghi đè; lỗi lưu được báo. Tài liệu này là phần còn hở sau đợt rà 2026-11-29: dữ liệu mất mà không có bản nào để quay lại, dữ liệu nằm ngoài mọi backup, và chưa có cách nào để một state chọn *hình* của nó trên đĩa.

## 1. Vấn đề

| # | Trước | Hậu quả |
|---|---|---|
| 1 | Bản chụp dữ liệu chỉ được ghi khi `glyx.yml` được lưu (`settings/backups.rs`). | Ghi Notes, To-do, giao dịch nhiều tuần mà không mở Settings thì không có bản nào. |
| 2 | *Xoá*, *Xoá hết*, gộp hai dòng, nhập gói, Restore không chụp trước. | Bấm nhầm là mất; câu hỏi nói "trừ khi khôi phục backup" mà có thể không có backup nào. |
| 3 | Bản chụp không được kiểm sau khi ghi; chuỗi delta phụ thuộc nhau. | Một bản hỏng chỉ lộ ra lúc cần khôi phục. |
| 4 | Backup nằm cạnh `glyx.yml`, cùng ổ với dữ liệu (trừ khi thư mục config ở chỗ khác). | Hỏng ổ là mất cả hai. |
| 5 | Tài khoản Authenticator chỉ ở Credential Manager, không có đường ra. | Cài lại Windows là mất mọi mã 2FA. |
| 6 | Mọi state lưu một kiểu: JSON một dòng, không mã hoá. | Dữ liệu nhạy cảm nằm rõ trong OneDrive; lịch sử lớn chiếm chỗ; không file nào đọc được bằng mắt. |
| 7 | Windows tắt máy hay đăng xuất thì trang không kịp gửi phần đang giữ, host không kịp xả. | Mất tới 2 giây chữ đang gõ và 2 giây state. |
| 8 | Settings không nói lần lưu cuối, backup cuối, hay file nào đã bị đặt sang bên. | Người dùng không biết dữ liệu của mình có ổn không. |

## 2. Bản chụp dữ liệu

Định dạng bản chụp, luật gộp khi khôi phục và việc ghép với `glyx-<stamp>.yml` vẫn như widget-data.md §8.8. Thêm:

### 2.1 Theo lịch (`backup.rs` `scheduled`, `take`)

Luồng quét hằng ngày (`backup::start`, một phút sau khi mở rồi mỗi 24 giờ) giờ nhìn lại **mỗi giờ**: bản chụp mới nhất của máy này đã quá 20 giờ và dữ liệu `user` có `rev` đổi thì chụp một bản, không cần lần lưu config nào. Không đổi gì thì không ghi gì (như cũ: so `rev`, và khi thư mục dữ liệu không đổi thì không đọc gì). Công tắc *Back up your data with the config* tắt thì không chụp.

### 2.2 Giữ theo ngày, tuần, tháng (`kept_by_time`, `prune`)

Ngoài các bản một `glyx-*.yml` còn dùng và bản mới nhất của mỗi máy, `prune` giữ cho **mỗi máy**: bản mới nhất của 7 ngày gần nhất có bản chụp, của 4 tuần (thứ Hai đến Chủ nhật, UTC) và của 6 tháng. Ngày không có bản chụp không tính: máy nghỉ một năm quay lại vẫn còn tuần làm việc cuối. Bản nền (`base`) của một bản được giữ thì được giữ.

### 2.3 Trước khi xoá hay gộp (`safety`)

Trước mỗi việc dưới đây host chụp dữ liệu như nó đang có, và **giữ bản đó 30 ngày** dù sau nó có bao nhiêu bản khác trong cùng ngày (`hold` trong `state\backups.json`: `{ tên bản: hạn, ms }`):

- *Settings › Data*: xoá một dòng (`entry:`), reset một widget (`reset:`), xoá hết của một plugin (`all:`), gộp hai dòng (`storage_merge_key`), xoá hàng của một bảng (`table_write` có `remove`).
- Nhập một gói (`import`), Restore một config backup kèm dữ liệu, Restore một bản chụp dữ liệu.

Dữ liệu không đổi từ bản mới nhất thì bản mới nhất là bản được giữ, không ghi thêm. Không chụp được thì ghi log và việc vẫn chạy: bản an toàn không bao giờ chặn người dùng.

Hạn giữ nằm trong chỉ mục của thư mục data, nên một lần dọn không có thư mục data trong tay (config backup do Restore, do dashboard từ sync, do nâng cấp glyx.yml ghi: `prune_backups(dir, None)`) không xoá bản chụp nào; lần dọn kế có biết thư mục sẽ làm. Chỉ mục có đó mà hỏng hay lúc này không đọc được thì không chụp (lưu vẫn được, có ghi log), chứ không chụp dưới một id máy mới mà quên hạn giữ và khoảng trống; lúc đó cũng không dọn gì. Hạn giữ của máy khác nằm trong chỉ mục của chính máy đó, máy này không thấy: lần dọn ở đây để lại mọi bản của máy khác còn chưa quá 30 ngày (thời gian một hạn giữ kéo dài), và dọn các bản cũ hơn của nó theo quy tắc ở §2.2. Một config backup lấy dấu thời gian mà chưa config backup hay bản chụp dữ liệu nào của giây đó dùng (`free_stamp`), nên bản chụp đi kèm nó không bao giờ ghi đè lên một bản được chụp trong cùng giây.

### 2.4 Khôi phục riêng dữ liệu (`data_backups`, `data_restore_preview`, `data_restore`)

*Settings › Backup › Restore › Data* liệt kê mọi bản chụp (mới nhất trước; của máy khác có ghi chú; bản đang được giữ ghi tới ngày nào; bản hỏng ghi *damaged*). **Restore** gộp bản đó vào dữ liệu đang có, `glyx.yml` giữ nguyên: không lấy gì ra (§9.4 của widget-data.md), hỏi trước kèm số sẽ thêm; giá trị đơn khác nhau thì giữ bản hiện tại, hoặc nút *Restore, and take its values* lấy của bản chụp. Dữ liệu của một widget chỉ về widget cùng id đang có trên dashboard. Trước khi gộp, dữ liệu hiện tại được chụp (§2.3), nên một lần khôi phục cũng khôi phục lại được. **Back up now** chụp ngay.

### 2.5 Tổng kiểm (`sum`) và đọc lại

Mỗi bản chụp mang `sum`: SHA-256 của `data` như được ghi. Sau khi ghi, file được đọc lại và so từng byte; khác thì xoá và báo lỗi, và chỉ mục **không** ghi nhận là đã chụp. `load` từ chối một bản có `sum` không khớp ("damaged"), kể cả khi nó là `base` của bản đang khôi phục. Bản từ trước khi có `sum` vẫn đọc như cũ.

### 2.6 Bản sao thứ hai (`mirror.rs`)

*Data backups › Second copy › Choose a folder…* (`backupMirror` trong `state\prefs.json` của máy này): mỗi lần một backup được ghi hay bị dọn, thư mục `<chỗ chọn>\Glyx backup\` được đưa về đúng những gì `backup\` đang có (config backup, bản chụp dữ liệu), cùng `glyx.yml` hiện tại. Chỉ file mang tên Glyx tự đặt (`glyx-<stamp>.<ext>`, `<stamp>.<máy>.json`) mới được ghi ở đó, và chỉ những file chính máy này đã chép sang mới bị xoá (danh sách là `files` trong `state\mirror.json`): thư mục đã có sẵn bản sao thứ hai của một Glyx khác (chính máy này trước khi cài lại Windows, hay một máy khác) giữ nguyên mọi backup trong đó, và `glyx.yml` tìm thấy ở đó được để lại bên cạnh với tên `glyx.yml.found-<stamp>` chứ không bị ghi đè. `backup\` không liệt kê được là một lỗi, không phải thư mục rỗng. File của người dùng trong cùng thư mục không bị đụng. Chạy trên luồng riêng nên lưu Settings không chờ ổ kia. Thư mục không ghi được thì bị từ chối ngay lúc chọn; lần chép lỗi sau đó hiện trong Settings.

## 3. Data health (`health.rs`, `src/data-overview.js`)

Đầu trang *Settings › Widget data*, *Where your things are*: một sơ đồ các ô nối bằng mũi tên. glyx.yml → Config backups; Widget data → Data backups → Second copy; Sync → At the sync place. Mỗi ô có một chấm: ổn, cần xem lại, không hoạt động, hoặc tắt (viền nét đứt). Dưới Data backups là một chấm cho mỗi ngày trong 14 ngày qua, tô đậm ngày máy này có tạo bản sao lưu. Bấm vào một ô thì dưới sơ đồ mở ra phần đi kèm: thư mục (*Open*, *Change…*, *Use default*), danh sách (*Show the list* mở *Settings › Backup* ở đúng tab), thư mục của bản sao thứ hai, hoặc trang *Sync*.

Phía trên sơ đồ là những gì đang có vấn đề, mỗi thứ một dòng, kèm cách sửa; không có gì thì chỉ một dòng: *All is well*.

- **Saving**: vì sao lần lưu cuối chưa được, hoặc vì sao thư mục dữ liệu đang chỉ đọc.
- **Data files**: các file kho đã đặt sang bên trong `data\`: `.damaged` (không đọc được), `.unmerged` (bản của máy kia không gộp được), kèm nút mở thư mục. File hỏng mà lúc này không đặt sang bên được (trình quét virus hay ứng dụng đồng bộ đang giữ) không bị đọc thành rỗng: nó không đọc được, và không gì ghi đè lên nó cho tới khi đặt sang bên được. `device-config.json` cũng vậy.
- **Data backups**: đã tắt, hoặc bao nhiêu bản không khôi phục được.
- **Sync**: không tới được máy chủ hay thư mục, có thay đổi đang chờ, có giá trị lệch nhau. **Second copy**: lần chép gần nhất bị lỗi.

*Settings › Backup*, một trang riêng từ 2026-12-22 (`src/data-backups.js`), nói tình trạng các bản sao lưu và nơi cất chúng; nhóm *Restore* của nó chứa các danh sách, mỗi loại một tab: *Data*, *Config*, *Off this computer* (khi đồng bộ đã để bản nào ở đó). Mỗi tab là một bảng, mới nhất trước, từng trang một (`src/pager.js`): *Rows per page* (5, 10, 20 hoặc 50, một lựa chọn chung cho mọi danh sách, lưu trên máy này) và ‹ › bên dưới. Trang cuối ngắn hơn vẫn giữ chiều cao của một trang đầy, nên phần bên dưới không bị xê dịch. Widget data, Downloaded packs và Trash cũng phân trang như vậy.

**Check now** (ở dòng đầu trên sơ đồ) đọc dữ liệu của mọi plugin (file nào không còn đọc được thì lộ ra hôm nay chứ không phải hôm widget cần tới nó), và đưa mọi khoá về định dạng state của nó khai báo (§5).

## 4. Niêm phong (`svc/seal.rs`)

Một cách niêm phong (encrypt-then-MAC bằng HMAC-SHA256, chính là của vault trong `svc/lock/vault.rs`), hai khoá:

### 4.1 Khoá dữ liệu của máy

32 byte ngẫu nhiên trong Windows Credential Manager (`Glyx/@host/@seal/data`), tạo ở lần niêm phong đầu tiên. Nó niêm phong các state khai `"sealed": true`:

- **Trên đĩa**: file của từng khoá (§5).
- **Trong bản chụp và gói xuất** (`backup.rs` `seal_sealed`): entry giữ `name`, `key`, `scope` (để lần khôi phục nói được nó là gì), còn `value` và `at` thành `sealed`. Không niêm phong được thì bản chụp dừng với lỗi, gói xuất bỏ entry đó: không bao giờ ghi rõ.

Ai đăng nhập Windows bằng tài khoản người dùng thì đọc được, như đọc được Credential Manager. Nó giữ dữ liệu khỏi mắt người khác trên **ổ khác** (OneDrive, ổ backup, máy đem sửa), không khỏi một chương trình chạy dưới tên người dùng.

### 4.2 Khoá khôi phục

*Sealed data › Recovery key › Save…*: khoá dữ liệu được niêm phong bằng một mật khẩu (PBKDF2-HMAC-SHA256, 600.000 vòng, CNG của Windows) thành một file JSON `{ format: "glyx-sealed", v, what: "recovery-key", kdf, rounds, salt, blob }`. *Use one…* trên máy khác (hay máy này sau khi cài lại Windows) đưa khoá đó vào Credential Manager; file niêm phong đang chờ được thử lại trong vài giây. Máy đã có khoá riêng thì giữ khoá đó và tiếp tục niêm phong bằng nó; khoá mang vào được giữ bên cạnh (`seal.rs` `also`, tối đa 8) và chỉ để mở: thứ máy kia đã niêm phong mở được ở đây, thứ máy này niêm phong vẫn mở được. (Trước đây máy từ chối khoá khác, mà một máy có thể có khoá riêng trước khi khoá phục hồi được mang tới, do bấm *Save…* thay vì *Use one…* hay do plugin ghi một khoá khác của state niêm phong: các file chờ khoá cũ khi đó bị khoá vĩnh viễn.) Khoá phục hồi lưu ở máy này sau đó chỉ mang khoá riêng của máy này.

Máy chưa có khoá gặp một file niêm phong: **không** coi là hỏng, không đặt sang bên, không ghi đè. Đọc thì ra giá trị mặc định, ghi thì bị từ chối kèm câu chỉ tới khoá khôi phục; các khoá khác của plugin vẫn chạy. Khôi phục một bản chụp có entry niêm phong bằng khoá máy khác: entry đó bị bỏ lại và nói rõ, phần còn lại vẫn về.

### 4.3 Tài khoản Authenticator

Vẫn ở Credential Manager và dưới khoá của app như cũ (docs/authenticator.md). Thêm một đường ra duy nhất: *Sealed data › Authenticator accounts › Back up…* ghi mọi tài khoản, kèm secret, vào một file niêm phong bằng mật khẩu (`what: "otp-accounts"`); *Restore…* thêm lại (cái đã có thì để yên, `Book::add`). Mật khẩu được hỏi trong hộp thoại của shell, không trang plugin nào thấy nó hay file. Còn tài khoản nào đang khoá (khoá của app đang đóng, hay khoá riêng chưa mở) thì **từ chối cả lần xuất** và nói tên tài khoản: một backup thiếu sẽ trông như đủ.

## 5. Định dạng lưu theo mục đích (`svc/storage/pack.rs`)

Một state nói trong manifest dữ liệu của nó để làm gì. Ba câu trả lời, độc lập với nhau:

```json
"state": {
  "note":    { "scope": "plugin", "kind": "user", "key": "note:*", "store": "readable" },
  "history": { "scope": "plugin", "kind": "state", "shape": "map", "store": "compact" },
  "codes":   { "scope": "plugin", "kind": "user", "sealed": true },
  "ledger":  { "scope": "plugin", "kind": "user", "shape": "table", "sealed": true, "store": "compact" }
}
```

| Khai báo | File của khoá | Dùng khi |
|---|---|---|
| (không có) | JSON một dòng; khoá nhỏ chung file `s_NN.json`, mục lớn cắt mảnh | mặc định, như cũ |
| `"store": "readable"` | JSON xuống dòng, thụt lề | người dùng muốn mở, đọc, diff, cho vào git, sửa tay (sửa tay được nhận như thay đổi của máy kia, `outside.rs`) |
| `"store": "compact"` | cùng JSON nén zstd (mức 9) | lịch sử hay bảng lớn dần: còn 1/5 đến 1/10, trên đĩa và qua trình đồng bộ |
| `"sealed": true` | niêm phong bằng khoá dữ liệu (§4.1): dòng `GLYX-SEALED-1` rồi blob base64 | không được đọc từ ổ, thư mục đồng bộ hay backup |
| `sealed` + `compact` | nén rồi niêm phong | cả hai |

Luật:

- `sealed` với `readable` là mâu thuẫn, `plugins.rs` từ chối (state bị bỏ, Diagnostics nói vì sao). `sealed` không cho `kind: "cache"` (cache là một file cho cả plugin).
- State có một trong ba thì **mỗi khoá một file riêng**, bất kể cỡ, không nằm trong file chung và không cắt mảnh: định dạng là của file. Đánh đổi: bảng nén rất lớn ghi lại cả file mỗi lần đổi, nên bảng vài MB đổi liên tục nên để mặc định.
- Mọi thứ phía trên file không đổi: trong bộ nhớ giá trị là JSON thường; ghi, gộp hai máy, quota, backup, Settings không thấy khác. Trang đọc và ghi như cũ.
- File tự nói nó ở dạng nào bằng những byte đầu (`{`, khung zstd, `GLYX-SEALED-1`), nên một khoá đọc được ở bất kỳ dạng nào nó được ghi lần cuối, và nhận dạng mới ở lần ghi kế. `Storage::repack` (chạy trong lần quét hằng ngày và ở *Check now*) đưa các khoá chưa ai đụng về dạng đang khai báo: một state vừa được khai `sealed` không nằm rõ chờ lần ghi sau.
- Nén không phải để giấu: file nén vẫn chứa chữ rõ.

**Tương thích.** Thư mục của một plugin có state như trên ghi `format: 3` vào `_meta.json` (`PACKED`). Glyx bản cũ (đọc tới 2) sẽ coi file nén hay niêm phong là hỏng và đặt sang bên; thấy `format` cao hơn thì nó chỉ đọc thư mục đó (`NEWER_FORMAT`). Plugin không khai gì thì thư mục vẫn `format: 2`. Một manifest có `store` hay `sealed` thì Glyx bản cũ bỏ state đó (trường lạ), nên plugin bên thứ ba dùng chúng phải đòi bản Glyx có chúng.

**Đã áp cho plugin dựng sẵn.** `compact`: `weeks`, `days` của Claude usage và ChatGPT usage; `history` của Monitor. Chưa plugin dựng sẵn nào dùng `readable` hay `sealed` (§9).

## 6. Windows tắt máy, đăng xuất, ngủ (`shutdown.rs`)

Một cửa sổ ẩn trên luồng riêng nghe:

- `WM_QUERYENDSESSION`: báo Windows là Glyx đang lưu (`ShutdownBlockReasonCreate`), hỏi các trang như lúc Quit (`settle.rs`, tối đa 1,5 giây; luồng chính vẫn chạy vì đây là luồng khác), lưu những gì host đang giữ (số phím, báo thức, AI usage, state ghi gộp), rồi trả lời *được*. Glyx không bao giờ chặn tắt máy.
- `WM_ENDSESSION`: lưu thêm một lần, và xoá secret của các widget vừa bị gỡ (`delete_doomed_secrets`: danh sách của chúng chỉ nằm trong bộ nhớ, nên chúng ở lại Credential Manager mà không còn widget nào gọi tên); phiên không kết thúc (chương trình khác từ chối) thì báo các trang là chúng lại được nhìn thấy (`settle::back`).
- `WM_POWERBROADCAST` / `PBT_APMSUSPEND`: lưu những gì host đang giữ.

Không nghe được: tiến trình bị kill, mất điện. Đó là việc của "dữ liệu `user` ghi ngay".

## 7. Khai báo lại ở plugin dựng sẵn

Luật: thứ không dựng lại được từ mạng và người dùng sẽ tiếc khi mất là `user`.

- **Claude usage, ChatGPT usage** `weeks`, `days`: `state` → `user` (nhà cung cấp chỉ cho khung hiện tại; các tuần và ngày đã qua không lấy lại được). `max` giữ nguyên, giờ là trần cứng (10 năm).
- **GPLX** `exams`: `state` → `user`. Host không cắt dữ liệu `user`, nên trang tự bỏ bài thi thứ 51 trở đi trong cùng lời ghi (`screen.js`).
- **Network** `devs` (thiết bị đã thấy và những cái đã đánh dấu là quen): trước là khoá chưa khai báo ghi bằng `host.storage.set`, giờ khai `user`. Không đổi code trang: lời ghi cũ vào khoá đã khai báo đi theo khai báo.

Cả ba vì thế vào bản chụp và gói xuất, và được ghi ngay thay vì trễ tới 2 giây.

## 8. Kiểm thử

- **Rust** (`cargo test --workspace`, 478 của app): `backup::tests` (theo lịch và trước khi xoá; giữ theo ngày, tuần, tháng; `sum`; state niêm phong trong bản chụp và gói, có và không có khoá), `svc::seal::tests`, `svc::storage::pack::tests` (từng dạng đọc lại được và đúng cỡ; state ghi đúng dạng, Glyx khác đọc được, file readable sửa tay được nhận; thiếu khoá thì chờ, không bị ghi đè, không `.damaged`; `repack` hai chiều), `mirror::tests`, `health::tests`, `svc::otp::tests` (file niêm phong sang máy khác ra cùng mã; tài khoản khoá thì dừng), `stamp::tests`.
- **App thật** (`node tools/smoke/data-safety.mjs`, 32 kiểm tra, bản debug trên thư mục config tạm, ngoài màn hình): gõ việc vào To-do; **ba lần kill tiến trình ngay sau khi host trả lời một lời ghi `user`**, mở lại thì danh sách còn đủ, không file nào dở dang; Data health; *Back up now* (có `sum`, lần hai không ghi); bản sao thứ hai; xoá hết của To-do trong Settings rồi khôi phục từ bản được giữ trước lúc xoá, thẻ hiện lại không cần tải lại; các nhóm mới của Settings hiện đủ và shell không ném lỗi.
- `npm test` 1040 pass; `tools/smoke/app-smoke.mjs` qua.

Chưa thử được bằng test: Windows tắt máy thật và ngủ thật (§6), mất điện, hộp thoại lưu/mở file của khoá khôi phục và của Authenticator (hộp thoại hệ thống; phần niêm phong và mở đã có test, phần chọn file thì chưa), một trình đồng bộ thật với file nén và niêm phong.

## 9. Chưa làm

- **Gói xuất dạng zip** (mỗi plugin một file, bảng hash, không trần 16 MB). Gói `.glyx.json` hiện tại vẫn dùng được; bản chụp đã có `sum` và bản sao thứ hai. Cần sửa đường nhận file của `import/`.
- **Plugin dựng sẵn dùng `readable` và `sealed`.** Ứng viên: `note:*` của Notes cho `readable` (mỗi ghi chú một file đọc được). Chưa bật vì thư mục của Notes sẽ thành `format: 3`, mà một bản Glyx cũ hơn đang chạy trên cùng thư mục dữ liệu sẽ chỉ đọc được Notes.
- **Thùng rác cho từng khoá `user` bị plugin xoá** (người dùng xoá một ghi chú trong Notes). Hôm nay đường quay lại là bản chụp theo ngày (§2.1).
- ~~**API ghi nhiều khoá trong một lần** cho plugin~~ Đã có (2026-11-30): `host.states.write([...])`, được cả hoặc không được gì, một lần lưu (widget-data.md §4.4.1, sync.md §7.10). Notes dùng nó ở mỗi lần lưu: thân ghi chú bằng compare-and-set cùng mục lục, trong một lần ghi.
- **Test chèn lỗi ở từng bước ghi** trong `files.rs` và `disk.rs` (cần một lớp bọc hệ thống file). Hiện có vòng kill trên app thật (§8).
- **Mã hoá cả bản chụp bằng mật khẩu** cho state không khai `sealed`.

## 10. Mục đã xoá và đồng hồ của một khoá, khi hai máy cùng sửa

Trước đợt này (widget-data.md §5.3.9, "Giới hạn"): hai máy dùng chung thư mục dữ liệu cùng sửa một khoá thì gộp theo từng mục, và **không lấy gì ra**. Máy A xoá một việc trong lúc máy B thêm việc khác: việc đã xoá quay lại, vì bản của B vẫn có nó và không gì ghi lại rằng A đã xoá. Mục nào mới hơn thì theo `@at` (ms theo đồng hồ từng máy), nên máy có đồng hồ chậm thua mọi lần gộp dù nó sửa sau.

### 10.1 Ghi lại mục đã xoá (`write.rs` `gone_of`, `put_gone`)

`@meta.gone[<khoá>] = { id mục: thời điểm }`. Nó là trường theo khoá như `rev` và `v` (`disk.rs` `BY_KEY`), nên nằm trong nhóm của khoá trên đĩa, được ghi và đọc cùng giá trị; `_meta.json` không giữ nó.

- Một lời ghi (`set`, `patch`, `ops`, `cas`) lấy một mục ra thì mục đó được ghi vào với thời điểm của lời ghi. Mục có lại thì bị bỏ khỏi đó.
- **Không** tính là xoá: mục bị cắt bởi `maxAge` hay `max`; mục mất khi một giá trị được đưa lên phiên bản dữ liệu mới (`Write::Upgrade`). Xoá cả khoá (`delete`) thì không còn ghi chú nào.
- Giữ 180 ngày (`GONE_MS`), tối đa 2000 mục mới nhất mỗi khoá (`GONE_MAX`); dọn ở lần ghi kế của khoá. 180 ngày là thời gian một máy vắng mặt vẫn kịp biết. Khi máy đồng bộ qua máy chủ (sync.md §7.6), ghi chú cũ hơn 30 ngày được dọn sớm hơn, ngay khi mọi máy còn dùng đã đọc tới lần ghi có nó (`remote.rs` `gone_trim`).
- Glyx bản cũ không biết trường này giữ nó lại như một trường lạ của nhóm và ghi lại nguyên vẹn. Ghi chú cũ không gây hại: nó chỉ thắng một mục có thời điểm không muộn hơn nó.

### 10.2 Gộp (`merge.rs` `without_gone`)

Chỉ đường **hai máy trên một thư mục** đọc ghi chú này (`outside.rs` `merge_group` đưa `gone` của file máy kia vào `Incoming`). Trước khi gộp theo luật cũ, mỗi bên bị lấy ra những mục bên kia đã xoá **vào lúc hoặc sau lúc** bên này sửa mục đó lần cuối (mục chưa có thời điểm tính là cũ). Sau đó:

| Tình huống | Kết quả |
|---|---|
| A xoá `x`, B (còn `x`) thêm `a` | `x` mất ở cả hai, `a` có ở cả hai |
| A xoá `x`, **sau đó** B sửa `x` | `x` ở lại, theo bản của B |
| B sửa `x`, **sau đó** A xoá `x` | `x` mất |
| Cả hai xoá `x` | mất; ghi chú giữ thời điểm muộn hơn |
| A xoá `x` rồi thêm lại | không còn là đã xoá; `x` ở lại |

Ghi chú của hai máy được hợp lại, mỗi mục theo thời điểm muộn hơn; mục có mặt sau khi gộp bị bỏ khỏi đó.

**Nhập gói và khôi phục backup không đọc ghi chú** (`Incoming.gone` là `None`): chúng đưa lại thứ đã xoá ở đây, vì đó là điều người dùng yêu cầu (xoá nhầm rồi khôi phục). Mục được đưa lại cũng bị bỏ khỏi ghi chú, nên máy kia không lấy nó ra lần nữa. Gói và bản chụp không mang ghi chú.

### 10.3 Đồng hồ của một khoá (`write.rs` `clock`)

Thời điểm đóng cho một thay đổi không còn là đồng hồ của máy trần: nó là đồng hồ của máy, hoặc **một đơn vị sau thời điểm muộn nhất khoá đó đang giữ** (thời điểm các mục và các mục đã xoá) khi thời điểm ấy ở phía trước. Máy B có đồng hồ chậm một giờ, sau khi đã nhận bản của A, sửa một mục: thời điểm của nó vượt qua của A thay vì lùi về đồng hồ của B, nên lần gộp sau B không thua bản cũ của A. Đây là đồng hồ lai (hybrid logical clock) gộp phần đếm vào chính con số ms, nên:

- Định dạng không đổi: `@at/<khoá>` vẫn là `{ id: số }`, dữ liệu cũ, gói, bản chụp và `atOf` của SDK đọc như trước.
- Hai lời ghi trong cùng một ms giữ nguyên thời điểm (bằng nhau không phải là "phía trước").
- Thời điểm xa hơn 7 ngày so với đồng hồ của máy (`AHEAD_MS`) không được đi theo: đó là đồng hồ sai chứ không phải "muộn hơn", và đi theo nó sẽ làm `maxAge` của khoá ngừng cắt.

Giới hạn còn lại: hai máy lệch đồng hồ sửa cùng một mục mà **chưa** thấy bản của nhau thì vẫn so bằng đồng hồ riêng; không đồng hồ nào chữa được điều đó nếu không có máy chủ.

### 10.4 Kiểm thử

`svc::storage::outside::tests`, mỗi cái dựng hai kho trên một thư mục: `an_item_one_computer_deleted_is_not_brought_back_by_the_other` (set, map, list; cả hai chiều; cả hai cùng xoá), `the_later_of_a_delete_and_a_change_stands` (xoá rồi sửa, sửa rồi xoá, xoá rồi thêm lại; ghi chú có trên đĩa), `a_computer_whose_clock_is_behind_does_not_lose_its_later_changes`. `svc::storage::tests`: `a_deleted_item_is_noted_until_it_is_back_or_its_time_is_up`, `what_a_limit_or_a_new_data_version_takes_out_is_not_a_delete`, `the_clock_of_a_key_follows_a_later_one_within_reason`, `an_import_brings_back_what_was_deleted_here`. Tắt phần đưa `gone` của máy kia vào thì ba test hai máy trượt; tắt `clock` thì test lệch đồng hồ và test của `clock` trượt.
