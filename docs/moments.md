# Moments: Glyx theo nhịp trong ngày

Đã làm (bản đầu). Code: `src/moments.js` (moment đang chạy, việc cần làm khi một moment bắt đầu, lớp theme), `src/main.js` (đổi trang, theme, toast), `src/moments-settings.js` (`momentsPage`, trang Settings › Moments của `app-settings.js`), `src-tauri/src/config.rs` (`Moment`, kiểm tra), `src-tauri/src/import/diff.rs` (diff khi import).

## 1. Vấn đề

Một dashboard dùng cả ngày, nhưng thứ cần xem thì đổi theo giờ: sáng là thời tiết, lịch và tin; giờ làm là công việc; tối là thứ nhẹ nhàng, không giá cả, không tin dồn dập. Trước đây người dùng phải tự bấm sang trang khác và tự đổi skin. Glyx đã có hai mảnh rời: skin riêng cho từng trang (`pages[].theme.skin`, themes.md §6) và preset `time` (sáng/tối theo giờ), nhưng không có cách nói "21:00 thì mở trang Night, skin Lo-fi".

## 2. Ý tưởng

Một ngày là một chuỗi **moment**. Mỗi moment bắt đầu ở một giờ và kéo dài tới moment kế tiếp, nên không có khoảng trống hay chồng lấn để người dùng phải hiểu. Moment có thể:

- mở một trang khi nó bắt đầu;
- đặt skin, sáng/tối và màu nhấn trong suốt thời gian của nó;
- chỉ chạy vào ngày thường, cuối tuần, hay những ngày chọn.

Tên **Moments** (đã chốt với người dùng 2026-11-09). Không dùng "Scene": chữ đó đã là cảnh sau dashboard của skin (`theme.motion`). Không dùng "Flow" hay "Routines": nghe như tự động hoá chuỗi hành động, trong khi moment chỉ là *diện mạo của một khoảng thời gian*.

## 3. Config

```yaml
moments:
  - name: Morning          # bắt buộc; hiện trong Settings và trong thông báo khi moment bắt đầu
    at: "06:00"            # HH:MM, 24 giờ, giờ máy
    days: weekdays         # every (mặc định) | weekdays | weekend | [mon, tue, wed, thu, fri, sat, sun]
    page: Buổi sáng        # tên một trang; không ghi = giữ trang đang mở
    theme:                 # mỗi khoá đều tuỳ chọn; không ghi = của app
      skin: nature
      preset: light        # dark | light | system | time
      accent: "#4a7c48"
  - name: Work
    at: "09:00"
    days: weekdays
    page: Code
  - name: Night
    at: "21:00"
    page: Night
    theme: { skin: lofi }
```

- Không có `moments` (hoặc danh sách rỗng) thì Glyx như trước.
- `at` sai dạng, `days` lạ, skin hay preset không có, hay hai moment cùng giờ vào một ngày chung: lỗi config như mọi lỗi theme (giữ layout cũ, banner báo).
- `page` trỏ tới trang không còn: chỉ cảnh báo (banner vàng). Moment vẫn đổi theme, không đổi trang. Đổi tên trang bằng double-click/F2 thì moment đi theo tên mới (cùng một lần ghi).
- `profile: <id>` (từ 2026-12-20, [profiles.md](profiles.md) §5): moment mở profile đó, ở trang `page` của nó, không ghi `page` thì trang mở lần cuối của profile. Moments là của từng máy, không đồng bộ ([profiles.md](profiles.md) §6.2).

## 4. Moment nào đang chạy

`activeMoment(moments, now)` (`src/moments.js`):

1. Các moment chạy hôm nay (theo `days`), `at` ≤ bây giờ: lấy cái có `at` muộn nhất.
2. Chưa tới moment đầu tiên của hôm nay: lấy moment muộn nhất của ngày gần nhất trước đó có moment (tối đa lùi 7 ngày). Nên Night lúc 21:00 vẫn chạy tới 06:00 sáng hôm sau; Weekend bắt đầu thứ Bảy vẫn kéo qua tới moment đầu tiên của thứ Hai.
3. Kết quả có `key` = `<ngày bắt đầu>@<at>#<chỉ số>`: hai lần tính ra cùng `key` là cùng một lượt của moment đó.

Shell tính lại mỗi phút (cùng nhịp với `data-tod`) và mỗi lần đọc lại config.

## 5. Moment làm gì

| Lúc | Làm gì |
|---|---|
| Glyx mở lên | Mở trang của moment đang chạy (thay vì trang đầu). Không báo gì. |
| Moment mới bắt đầu khi Glyx đang chạy (đổi `key`) | Mở trang của nó (nếu có), áp theme, toast một dòng: *Night · Night page, Lo-fi Café*, kèm nút *Go back* về trang trước khi nó đã đổi trang (`momentStep`). |
| Suốt moment | Theme của moment đè lên theme của app. |
| Người dùng bấm tab khác | Giữ trang đó tới moment sau. Moment không kéo về lại. |
| Mục sáng/tối trong menu ⋯ trên thanh tiêu đề khi moment có `preset` | Chỉ đổi cho tới hết moment này, không ghi file (ghi vào app thì moment vẫn đè, bấm như không ăn). Moment không có `preset` thì mục này làm như cũ. |
| Edit layout, Focus đang mở | Không tự đổi trang (chờ tới lần tính sau khi thoát); theme vẫn áp. |
| Settings đang xem trước theme của app | Bỏ qua theme của moment, như đã bỏ qua skin của trang. |

Thứ tự lớp theme (themes.md §4.1): app < moment < trang. Trang có skin riêng là lựa chọn cụ thể nhất nên thắng. Màu nhấn đi theo skin, như với app: accent của moment chỉ áp khi skin đang hiện là skin của moment (hoặc moment không đặt skin và skin đang hiện là của app).

`preset` của moment chọn scheme của skin đang hiện, kể cả skin của trang (skin chỉ có một scheme thì bỏ qua, như mọi preset).

Pill và backdrop cửa sổ theo skin của app như trước (host không biết giờ). Phần này để sau nếu cần.

## 6. Settings

Settings › **Moments** (nhóm Preferences, sau Appearance):

- Dòng đầu: moment đang chạy và từ lúc nào, hoặc "Chưa có moment nào".
- Mỗi moment một dòng: giờ (`<input type=time>`), tên, ngày (Every day / Weekdays / Weekend; danh sách ngày tuỳ chọn từ file hiện là "Some days" và được giữ nguyên), trang (*Keep the page* hoặc một trang), skin (*App's skin* hoặc một skin), sáng/tối (*App's* / Dark / Light / Same as Windows / By time of day), nút xoá. Danh sách luôn xếp theo giờ.
- *+ Add moment*: giờ tròn kế tiếp sau moment cuối, tên trống để điền. Khi chưa có moment nào, thêm nút *Start with morning and night*: hai moment 06:00 và 21:00, trang để trống.
- `accent` không có ô riêng (đã đủ nhiều cột); có trong file thì được giữ.
- Lưu cùng nút Save của Settings (`/moments`). Không xem trước: một moment là một khoảng thời gian, xem trước làm lẫn với Appearance.

## 7. Template

Template trên glyx.org có thể mang `moments` (ví dụ một template "Ngày của tôi" có ba trang Morning / Work / Night). Bản Glyx chưa biết `moments` đọc template đó vẫn được (serde bỏ khoá lạ), chỉ không đổi gì theo giờ. Các template hiện có (Morning overview, Night chill) chưa dùng, để không phụ thuộc phiên bản.

Import hiện thay đổi: *Moments: Morning 06:00 · Work 09:00 · Night 21:00*.

## 8. Chưa làm

- Moment theo sự kiện thay vì giờ: một app đang ở trước (VS Code → trang Code), timer Focus đang chạy, đang chiếu toàn màn hình, cắm màn hình ngoài.
- Giờ theo mặt trời (bình minh, hoàng hôn ở vị trí của Weather), như `data-tod` nhưng theo nơi ở.
- Moment đổi chế độ cửa sổ, ẩn/hiện pill, tắt thông báo.
- Pill và backdrop theo skin của moment (host cần biết moment nào đang chạy).
