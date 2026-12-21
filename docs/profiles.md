# Profile: cái gì hiện, ở máy nào

*[English](profiles.en.md)*

> Trạng thái: **giai đoạn 1 đã làm** (2026-12-20), **giai đoạn 2 và 3 đã làm** (2026-12-21: dữ liệu theo §6.4; một widget ở nhiều trang, §6.3; dashboard luôn đồng bộ, §6.5; không gian thay công tắc, §6.6; §7). Code: `src-tauri/src/svc/sync/board.rs` (`claim`, `first_rest`), `engine/board.rs` (`claim_board`), `src/widget-again.js` (widget của trang khác hiện lại, danh sách của Add widget), `src/config.js` (`ownerOf`, `removeWidget`, `removePage`), `src/profiles.js` (profile của một trang, danh sách profile, tên kèm máy), `src/profile-menu.js` (nút chọn profile ở thanh tiêu đề và menu của nó), `src/tabs.js` (tab chỉ là trang của profile đang hiện), `src/moments.js` (moment mở một profile), `src-tauri/src/config.rs` (`Profile`, `Page.profile`, `Moment.profile`, kiểm tra), `src-tauri/src/svc/sync/board.rs` (moments ở lại từng máy). Dựa trên [sync.md](sync.md) §6 và [moments.md](moments.md).

## 1. Vấn đề

Một người có một máy ở nhà và một máy ở công ty. Họ là một người, nhưng mỗi nơi cần thấy một thứ: ở công ty là Jira, GitHub, Sentry; ở nhà là Media, TV, Home Assistant. Trước đây trang *Settings › Sync* trả lời câu "cái gì có mặt ở máy nào" bằng bảy cách chồng lên nhau: công tắc Dashboard (cả dashboard hoặc không), *Chỉ ở máy này* của từng trang, của từng tuỳ chọn, công tắc từng plugin, từng bộ sưu tập, space của plugin, space của bộ sưu tập. Người dùng phải hiểu cả bảy mới biết máy kia sẽ thấy gì.

Tài liệu này tách câu hỏi đó thành ba thứ có luật đồng bộ khác nhau: **widget**, **profile**, **dữ liệu** (§3), và tách Moments khỏi profile (§5).

## 2. Một máy ở nhà, một máy ở công ty: người dùng muốn gì

| Nhóm | Ví dụ | Vì sao |
|---|---|---|
| **Giống nhau** ở hai máy | ghi chú, to-do, habits, chi tiêu, portfolio, tin đã lưu và để đọc sau, trạng thái "đã đọc"; các widget đã thêm và cài đặt của chúng; plugin đã cài | của người, không phải của nơi: đọc một tin ở công ty thì về nhà tin đó không còn là mới |
| **Khác nhau** | cái đang hiện (trang, widget), lúc nào hiện cái gì; cửa sổ, tray, pill, ổ đĩa của System, wallpaper, thiết bị trong mạng LAN | của nơi đặt máy: màn hình, mạng, giờ giấc mỗi chỗ một khác |
| **Thấy cả hai, tách theo máy** | token Claude và ChatGPT theo ngày, số phím đã gõ, phút Focus, kết quả luyện gõ | cộng hai máy vào một con số thì mất số; mỗi máy một bàn phím |
| **Không rời máy** (mặc định) | token và API key, Authenticator, cache | key Jira của công ty không nên nằm ở máy nhà; mã OTP nằm ở một máy là an toàn hơn |

Hàng "khác nhau" là **profile** (§4) và **Moments** (§5). Ba hàng còn lại là **dữ liệu** (§6.4).

## 3. Ba thứ để đồng bộ

- **Widget**: mỗi widget một id, với tuỳ chọn và dữ liệu của nó; một trang có thể hiện lại widget của trang khác (§6.3).
- **Profile**: một bộ trang, mỗi trang đặt widget ở đâu. Mỗi profile ghi máy đã tạo ra nó; ở máy khác nó hiện kèm tên máy đó (§4.3), nên hai máy không sửa đè profile của nhau.
- **Dữ liệu**: cái widget lưu (ghi chú, số liệu). Ba lớp đã có từ [sync.md](sync.md) §6.1: chung, riêng theo máy, chỉ ở máy này (§6.4).

## 4. Profile

### 4.1 Config

```yaml
profiles:
  - id: p-k3f9x          # bắt buộc, chữ, số, - và _; không đổi khi đổi tên
    name: Công ty
    device: OFFICE-PC    # máy đã tạo ra nó (tên Windows); không có: của mọi máy
  - id: p-7hq2m
    name: Nhà
    device: HOME-PC
pages:
  - name: Work
    profile: p-k3f9x     # không có: profile đầu tiên
    widgets: [...]
  - name: Media
    profile: p-7hq2m
    widgets: [...]
```

- Không có `profiles`, Glyx chạy như trước: mọi trang là một profile, tên *Chính*.
- Profile là một **nhóm trang**: widget vẫn nằm trong trang như trước, nên mọi chỗ đọc `pages` (Edit layout, Add widget, import, sync theo trang) không đổi. Một widget ở hai profile: trang thứ hai hiện lại nó bằng `use` (§6.3).
- `id` trùng nhau, `id` có ký tự khác chữ, số, `-`, `_`, hoặc `name` rỗng: lỗi config như mọi lỗi khác (giữ bố cục cũ, có banner).
- Trang có `profile` không có trong `profiles`: chỉ là cảnh báo (banner vàng), trang hiện trong profile đầu tiên. Xảy ra khi hai máy cùng tạo profile trong cùng một lúc và một danh sách thắng (§6.1).

### 4.2 Profile đang hiện, và nút chọn ở thanh tiêu đề

- **Profile đang hiện là profile của trang đang mở.** Không có trạng thái nào khác phải nhớ: mọi chỗ đang dùng "trang đang mở" (Edit layout, Add widget, Moments) vẫn đúng.
- Thanh tiêu đề có nút chọn profile trước các tab: tên profile và `▾`. Các tab chỉ là trang của profile đó; `+` thêm trang vào profile đó.
- Menu của nút: mỗi profile một dòng (chọn thì mở trang mở lần cuối của nó trong phiên này, không thì trang đầu tiên), rồi *Profile mới…* (tạo profile kèm một trang trống và mở nó), *Đổi tên profile…*, *Xoá profile…* (chỉ khi còn profile khác: trang của nó chuyển sang profile đầu tiên còn lại, không mất widget nào).
- Lần đầu tạo profile mới, Glyx ghi cả profile *Chính* cho các trang đang có, để máy khác nhận về không trộn trang của hai máy (§6.1).
- Menu chuột phải của tab có *Chuyển sang profile* với từng profile khác.

### 4.3 Profile của máy khác

- `device` là tên Windows của máy tạo ra profile (`COMPUTERNAME`), có cả khi chưa bật sync và không đổi khi máy rời nhóm rồi vào lại.
- Ở máy khác, nút chọn và menu hiện `OFFICE-PC · Công ty`; profile của chính máy này hiện tên trơn. Đổi tên máy trong *Settings › Sync* không đổi tên kèm này.
- Ở nhà muốn xem profile công ty: chọn nó ở thanh tiêu đề. Sửa nó vẫn được; hai máy cùng sửa một trang thì dùng cơ chế giữ bản bị thay đã có ([sync.md](sync.md) §16.2).

## 5. Moments: khi nào dùng profile nào, trông thế nào

- Một moment giờ mở **một profile** (`profile:`), một trang của nó (`page:`, không có thì trang mở lần cuối của profile đó, rồi trang đầu tiên), và đặt skin, sáng/tối, màu nhấn như trước ([moments.md](moments.md) §3).
- `page` không có `profile`: như trước, mở trang theo tên ở bất cứ profile nào.
- Moment có `profile` không có trong `profiles`: cảnh báo, moment vẫn đổi theme.
- *Settings › Moments*: mỗi moment có thêm ô *Profile* (khi có từ hai profile); ô *Trang* chỉ liệt kê trang của profile đã chọn.
- **Moments là của từng máy, không đồng bộ** (§6.2): giờ giấc phụ thuộc chỗ đặt máy, và máy công ty để chạy qua đêm không nên tự chuyển sang profile *Nhà*.

## 6. Đồng bộ

### 6.1 Profile

- `profiles` đi cùng phần cài đặt chung của dashboard (khối `rest`, [sync.md](sync.md) §6.4); mỗi trang đi trong khối của nó, mang theo `profile`. Không đổi gì ở engine.
- Hai máy cùng tạo profile trong cùng một vòng: một danh sách thắng, danh sách thua được giữ ở *Settings › Sync* để *Đặt lại của tôi* như mọi phần dashboard. Trong lúc đó trang có profile lạ hiện ở profile đầu tiên kèm cảnh báo (§4.1), không mất trang nào.
- Dashboard luôn đồng bộ (2026-12-21): không còn công tắc Dashboard (§6.5).

### 6.2 Moments

- `moments` không còn đi trong khối `rest`: máy này không gửi moments của mình và không nhận moments của máy khác.
- Một máy còn chạy bản cũ vẫn gửi moments; máy mới bỏ qua. Ngược lại, máy cũ nhận khối `rest` không có moments thì xoá moments của nó (bản cũ thay cả phần chung). `glyx.yml` được sao lưu trước mỗi lần thay (*Data & backups › Config backups*), nhưng nên cập nhật Glyx trên mọi máy cùng lúc.

### 6.3 Một widget ở nhiều trang (giai đoạn 2)

Một trang hiện lại widget của trang khác bằng `use: <id của nó>` và chỗ của riêng nó (`x`, `y`, `cols`, `rows`, `fixed`, `hidden`; không `plugin`, `id` hay tuỳ chọn). Cùng id là cùng thẻ, cùng tuỳ chọn và dữ liệu: Notes của *Công ty* có cả ở *Nhà*. *Add widget › Ở trang khác* ghi nó ([settings.md](settings.md) §7.4).

- **Không phải một danh sách widget riêng:** mọi chỗ ghi widget (drawer, Edit layout, kéo thả, import) ghi `/pages/i/widgets/j`, và vẫn thế; đồng bộ theo trang không đổi. Dữ liệu của nó theo trang của widget gốc: hiện lại trên trang có `sync: false` thì không thành của riêng máy này.
- **Gỡ widget** (từ drawer, Edit layout, hay cùng trang của nó) thì nó chuyển sang chỗ đầu tiên hiện lại nó, giữ tuỳ chọn và id: dữ liệu, secret và pill vẫn còn. *Gỡ* ở thẻ hiện lại chỉ bỏ nó khỏi trang đó.
- **Hai lần trên một trang**, hoặc widget không có: một thẻ báo như vậy, và một cảnh báo.
- Còn mở: Clock và Weather mặc định của hai máy sau lần đầu vào nhóm vẫn là hai widget; widget máy A gỡ trong khi máy B sửa thì theo khối trang của nó như hiện nay (§6.1).
- Tuỳ chọn theo máy (thành phố của Weather) có lớp phủ `device-config.json` ([sync.md](sync.md) §6.4); plugin thiếu ở một máy thì máy đó được mời cài.

### 6.4 Dữ liệu

Engine đã có ba lớp `shared`, `device`, `local`. "Nhãn máy" có hai cách, hợp với hai loại dữ liệu:

- **(a) lớp `device`**: mỗi máy một bản của nó, máy kia đọc được. Cho **bộ đếm theo ngày**: hai máy cùng cộng vào một con số thì bản sau ghi đè bản trước.
- **(b) danh sách chung, mỗi mục ghi máy tạo ra nó**: cho **nhật ký sự kiện** (bài gõ, phiên Focus): gộp không mất gì, vẫn lọc được theo máy.

| Dữ liệu | Trước | Giờ (giai đoạn 3, 2026-12-21) |
|---|---|---|
| Notes, To-do, Habits, Spending, Portfolio, RSS và HN đã lưu, để đọc sau | shared | giữ |
| Token theo ngày và tuần của Claude, ChatGPT | device | giữ |
| Đếm phím (`state\keys.json`) | chưa đồng bộ | (a): Gõ phím giữ số phím và từ mỗi ngày ở `days` (`device`); dòng *Máy khác* trên thẻ |
| Luyện gõ: `results` | shared | (b): mỗi bài ghi máy (`by`) |
| Luyện gõ: `bests` | shared | kỷ lục chung, ghi máy; kỷ lục từng máy ở `mine` (`device`) |
| Luyện gõ: `days` (chuỗi ngày) | shared | giữ: chuỗi ngày là của người |
| Timer: `stats` (lượt Focus) | shared, theo widget | (a) trong widget: map theo id máy, "+2 trên OFFICE" |
| RSS `hidden`, `opened`; HN `read`; Releases `seen` | local | shared |
| Monitor `history`, `alerted`; Status `told` | local | giữ: chuyện của từng máy |
| Network `devs`, LAN drop `chat` | local | giữ: gắn với mạng |
| Token và API key, Authenticator | local | giữ; bật đồng bộ từng cái, có mã hoá |

### 6.5 Lần đầu chia sẻ

Trước khi một máy lần đầu gặp dashboard của các máy khác (nó chưa thống nhất phần nào: nó vào nhóm, hoặc nó đến từ bản Glyx có công tắc Dashboard đang tắt), nó nhận phần của mình (`claim_board`; trong lúc đó không phần nào đi hay đến):

- Chưa có `profiles` thì trang của nó thành một profile, tên là tên máy trong nhóm, `device` là tên Windows; trang không thuộc profile nào, hoặc thuộc profile không có, vào profile đầu tiên; trang chưa có `id` được cấp một id (`pg-…`). Ghi như một thay đổi từ sync, glyx.yml được sao lưu trước; file có chú thích thì chờ người dùng đồng ý, như một thay đổi từ máy khác.
- Nhờ vậy hai trang cùng tên (cả hai máy đều có *Home*) là hai trang, và không phần nào của dashboard máy này thay chỗ của máy kia.
- Một id widget có ở trang của cả hai máy (cả hai có To-do là `todo-1`) là một widget: nó ở lại một trang, như nhau trên mọi máy (trang chung trước trang riêng của máy, rồi theo key của trang), các trang kia hiện lại nó bằng `use` (§6.3, board.rs `one_widget_per_id`). Widget của plugin khác mang id đó được cấp id riêng (`<id>-2`); dữ liệu dưới id cũ vẫn ở đó.
- Phần cài đặt chung (`rest`) gặp lần đầu giữ profile của máy này sau profile của máy kia (`first_rest`); sau đó phần nào đến thì thay phần của máy này như mọi phần khác.

### 6.6 Dữ liệu của widget đến đâu: không gian, không phải công tắc

Mỗi plugin, và mỗi bộ sưu tập của nó, thuộc một không gian ([sync.md](sync.md) §6.2, §6.3): *Every computer*, không gian của một số máy, hoặc *Only this computer* (không gian chỉ có máy này, lập ở lần đầu chọn). Công tắc từng plugin và từng bộ sưu tập, của riêng mỗi máy, không còn ở *Settings › Sync*: nó không phải ranh giới, và máy vào nhóm sau không biết gì về nó. Công tắc đang tắt vẫn giữ hiệu lực ở máy đó, dòng của nó có *Sync it here again*; chọn không gian cho nó thì dữ liệu được chuyển trước rồi mới bật lại (`sync-spaces.js`).

Với profile: profile *Công ty* quyết widget nào hiện, không gian *Công ty* quyết dữ liệu của chúng ở đâu.

## 7. Các giai đoạn

1. **Đã làm (2026-12-20).** Profile là nhóm trang (§4.1), nút chọn ở thanh tiêu đề (§4.2), tên kèm máy (§4.3), moment mở profile (§5), moments ở lại từng máy (§6.2).
2. **Đã làm (2026-12-21): một widget ở nhiều trang** (§6.3), cùng dữ liệu ở hai profile; dashboard luôn đồng bộ, bỏ công tắc Dashboard, hai dashboard gặp lần đầu thì nằm cạnh nhau (§6.5); không gian thay công tắc từng plugin (§6.6).
3. **Đã làm (2026-12-21).** Dữ liệu theo bảng §6.4: trạng thái "đã đọc" thành shared, đếm phím và lượt Focus theo máy, bài gõ ghi máy, kỷ lục từng máy.

## 8. Còn phải chốt

- **Đã chốt (2026-12-21):** mỗi trang giữ skin riêng, đè lên skin moment đặt.
- Sửa profile của máy khác: được sửa (như giai đoạn 1), hay chỉ *Sao chép thành của máy này*.
