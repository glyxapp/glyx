# Luyện gõ (cleon.typing)

> Trạng thái: **Đã làm** (2026-12-15), chưa lên Gallery · Code: `packages/cleon.typing/` · Test: `test/sdk/cleon.typing.test.mjs` · English: [typing.en.md](typing.en.md)

Mini app luyện gõ phím: bài gõ tính giờ bằng tiếng Việt hoặc tiếng Anh, chấm số từ mỗi phút (WPM) và độ chính xác, giữ kỷ lục, chuỗi ngày luyện và những chữ hay gõ sai. Một thẻ trên dashboard hiện kỷ lục và các bài gần đây; màn hình của app là nơi gõ. Không cần quyền nào ngoài `storage` và `label`, không dùng mạng.

Khác với widget *Gõ phím* (`glyx.keys`): widget đó đếm số phím bạn nhấn ở mọi ứng dụng; app này là bài tập, chỉ biết những gì gõ trong chính nó.

## 1. Bài gõ

| Chọn | Giá trị | Ghi chú |
|---|---|---|
| Ngôn ngữ | Tiếng Việt, Tiếng Anh | Mặc định theo ngôn ngữ của Glyx |
| Nội dung | Từ, Tục ngữ | *Từ*: 331 âm tiết tiếng Việt, 432 từ tiếng Anh thông dụng, chữ thường, rút ngẫu nhiên, không lặp hai lần liền. *Tục ngữ*: 40 câu tiếng Anh, 50 câu tiếng Việt, gõ đúng chữ hoa và dấu câu; hết cả lượt mới lặp lại |
| Độ dài | 15, 30, 60, 120 giây | Mặc định 60 |
| Chữ hay sai | bật/tắt | Chỉ cho bài *Từ*: sáu trong mười từ được rút từ những từ có chữ đang yếu (§3) |

Đồng hồ chạy từ phím đầu tiên. Dấu cách kết thúc một từ; từ đã qua không sửa lại được. `Esc` bỏ bài đang gõ và ra bài mới bất cứ lúc nào; hết giờ thì `Enter` (hoặc `Esc`) ra bài mới. Chuyển sang trang khác của Glyx giữa chừng thì bài bị bỏ, không tính.

Danh sách từ và tục ngữ nằm trong gói (`words.js`, 10 KB; cả gói 67 KB): tục ngữ, ca dao là của dân gian. Chưa dùng pack.

### 1.1 Gõ tiếng Việt

Phím đi vào một ô `<input>` trong suốt phủ lên vùng chữ, chỉ chứa từ đang gõ. App không ghép từ từ từng phím: mỗi lần ô đổi, nó đọc lại cả ô. Nhờ vậy bộ gõ nào cũng dùng được (Unikey xoá rồi gõ lại ký tự, Telex của Windows soạn trong ô), và trong lúc bộ gõ đang soạn (`isComposing`) thì không từ nào bị kết thúc.

- **Chữ chưa đủ dấu không bị tô đỏ.** Gõ `tie` cho "tiếng" thì `e` là chữ đang trên đường tới `ế`: cùng chữ cái, các dấu đang có là một phần của dấu cần có (`onTheWay`). Chỉ khi kết thúc từ mà vẫn thiếu dấu mới tính sai. Dấu thừa (`á` cho "anh") tính sai ngay.
- **Dấu thanh đặt ở nguyên âm nào cũng được.** "hoà" và "hòa", "thuỷ" và "thủy" là một từ (`toneKey`: bỏ dấu thanh khỏi nguyên âm rồi so).
- Mọi so sánh trên dạng NFC, nên bộ gõ cho ra chữ tổ hợp (NFD) vẫn đúng.

## 2. Chấm điểm

`core.js` `result(words, tail, ms)`:

| Số | Cách tính |
|---|---|
| **WPM** | Ký tự của các từ **đúng** và dấu cách sau chúng, chia 5, trên số phút. Từ sai không được tính chút nào. Từ đang gõ dở lúc hết giờ được tính phần đã gõ nếu phần đó đúng hết |
| **Tốc độ thô** | Như trên nhưng tính mọi thứ đã gõ, đúng hay sai |
| **Chính xác** | Số chữ đúng trên tổng số chữ (đúng + sai + thiếu + thừa), một chữ số thập phân |

Tiếng Việt tính theo chữ hiện ra, không theo số phím: "được" là 4 ký tự dù Telex cần 6 phím. Vì thế WPM tiếng Việt và tiếng Anh không so được với nhau, và kỷ lục giữ riêng theo từng kiểu bài.

Bài không có từ nào đúng (WPM 0) không được lưu.

## 3. State

| State | Scope, kind, shape | Giá trị |
|---|---|---|
| `results` | plugin, user, list, `store: compact` | Bài đã gõ, mới nhất trước: `{ id, at, wpm, raw, acc, secs, lang, kind, ok, bad, by }`, `by` là máy đã gõ (`host.device`; Tiến độ ghi ra khi có bài từ hai máy). Giữ 500 bài; bài thứ 501 đẩy bài cũ nhất ra (app tự bỏ, vì với `kind: user` host từ chối chứ không cắt) |
| `bests` | plugin, user, map, `keepMax: wpm` | Kỷ lục từng kiểu bài, khoá `vi-words-60`: `{ wpm, acc, at, by }`. Tách khỏi `results` để không mất khi bài cũ bị bỏ. Hai máy cùng sync thì bản có `wpm` lớn hơn ở lại |
| `mine` | plugin, user, map, `keepMax: wpm`, `sync: device` | Kỷ lục từng kiểu bài của máy này, như `bests`: mỗi máy giữ của nó, và Tiến độ hiện tất cả ở *Từng máy* ([profiles.md](profiles.md) §6.4) |
| `days` | plugin, user, map | Mỗi ngày đã luyện, khoá `YYYY-MM-DD` theo múi giờ của dashboard: `{ n, secs, best }`. Chuỗi ngày và tổng số bài, tổng thời gian tính từ đây |
| `keys` | plugin, user, map | Mỗi chữ cái `{ ok, bad }`. Chữ tính theo chữ thường, bỏ dấu thanh, giữ dấu của chữ (`ế` là `ê`, `Đ` là `đ`). Chữ đã gõ quá 400 lần thì chia đôi trước khi cộng, để lỗi cũ mờ dần |
| `prefs` | plugin, state, value | `{ lang, kind, secs, weak }` |

**Chữ cần luyện** (`weakKeys`): chữ đã gõ từ 20 lần, sai từ 5%, xếp theo tỷ lệ sai, tối đa 6.

**Chuỗi ngày** (`streak`): đếm lùi từ hôm nay. Hôm nay chưa gõ thì chuỗi tới hôm qua vẫn còn, tới nửa đêm mới mất.

Bài nhanh hơn kỷ lục cũ của kiểu đó thì app phát `host.emit("celebrate")`, pet trên dashboard có thể phản ứng.

## 4. Thẻ

Thẻ nói về kiểu bài của **bài gần nhất** (chưa có bài nào thì kiểu đang chọn), để luôn có số để hiện:

- Kỷ lục của kiểu đó (WPM), trung bình và độ chính xác của 10 bài gần nhất.
- Từ cao `tall` trở lên: các bài gần nhất thành cột (tối đa 24, cũ trước).
- Chân thẻ: số bài hôm nay, chuỗi ngày khi từ 2 ngày, nút *Luyện gõ* mở màn hình.
- Cao một dòng hoặc rộng `mini`: SDK vẽ glance (kỷ lục, "WPM · chuỗi N ngày").

Cỡ: `3x2`, `6x2`, `6x4` (mặc định), `12x4`, `6x8`. Dòng glance cũng là thứ assistant đọc khi người dùng cho phép (`share.summary`).

## 5. Tiến độ

Tab thứ hai của màn hình (route `progress`): bốn số của kiểu bài đang chọn (kỷ lục, trung bình 10 bài, chuỗi ngày, tổng số bài và thời gian), đường tốc độ qua 50 bài gần nhất của kiểu đó, bảng kỷ lục mọi kiểu, các chữ cần luyện kèm nút *Luyện các chữ này* (bật *Chữ hay sai* rồi về tab Luyện tập), và 12 bài gần nhất.

## 6. Chưa làm

- Chưa thử trong Glyx thật, chỉ trong dev server (`node tools/plugin-dev/server.mjs packages/cleon.typing`) và bằng test. Cần thử: Unikey và Telex của Windows trong WebView2, cửa sổ riêng, thẻ ở các cỡ thật.
- Chưa lên Gallery (`glyxapp/website`, `sources/`).
- Danh sách từ theo chủ đề hay theo cấp độ (pack), bài tập theo hàng phím cho người mới học gõ mười ngón, gõ đoạn văn dài.
