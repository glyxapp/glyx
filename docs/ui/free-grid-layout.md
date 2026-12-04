# Xếp trang lưới tự do: Smart layout theo nội dung

Mockup: [free-grid.html](free-grid.html) (launch `ui-mockup`, http://localhost:5180/free-grid.html).

## 1. Thứ tự ưu tiên

Smart layout xét theo đúng thứ tự dưới đây. Mỗi bậc nặng gấp 10 000 lần bậc sau, nên một bậc sau, dù nhiều tới đâu, không bao giờ thắng một bậc trước.

| Bậc | Điều gì | Xử lý |
|---|---|---|
| 1 | **Widget Fixed** giữ kích thước người dùng chọn | Xếp như mọi widget nhưng chỉ ở đúng cỡ đó. Chỉ khi không có cách nào thì mới lệch, và lệch ít nhất |
| 2 | **Nội dung đầy đủ** | Không bao giờ cắt nội dung (mặt đồng hồ, lịch tháng). Nếu buộc phải bỏ bớt, bỏ ở widget ít quan trọng nhất: mất mát × độ quan trọng `p`. Mất mát tăng nhanh hơn tuyến tính (`loss × (1 + loss)`), nên chia ra nhiều widget thay vì dồn hết vào một. Mất mát nhỏ không tính ở bậc này |
| 3 | **Không phí chỗ**, và **mất mát nhỏ** | Mỗi widget lấy ít ô nhất mà vẫn hiện đủ ("giảm được mà không mất thông tin thì giảm"). Trang ít hàng nhất: mỗi hàng trang tính bằng nửa hàng ô trống. Mất mát nhỏ cân ngang với ô trống: 20 × `p` × phần mất mát |
| 3' | Khi **đổi cỡ một widget**: các widget khác **đứng yên** | Dời một widget một ô hay một hàng tốn bằng một hàng ô trống, nên thay đổi gói trong cột của nó |
| 4 | **Ngay ngắn** | Cột rộng 6, 8, 12, 16, 18 hoặc 24 ô; số hàng chẵn; hai widget cạnh nhau chia đôi; widget ở độ rộng nó được thiết kế (manifest `size.default`) |
| 5 | **Giữ chỗ cũ** | Giữa hai bố cục ngang nhau ở mọi bậc trên, chọn bố cục gần trang hiện tại |

Các bước bạn mô tả nằm trong các bậc đó:
- **Fixed trước:** bậc 1.
- **Giảm khi không mất thông tin:** bậc 3 khi bậc 2 bằng 0.
- **Giảm mà mất thông tin thì xét sau:** bậc 2 đứng trên bậc 3.
- **Thiếu ô thì chỉnh để mất ít nhất:** bậc 2 khi trang có chiều cao cố định (Fit screen).

## 2. Vì sao không xếp từng widget một

Mình đã thử đúng trình tự từng bước: Fixed dồn trước, rồi từng widget theo thứ tự đọc, mỗi cái ở cỡ nhỏ nhất không mất thông tin tại chỗ trống cao nhất, bên trái nhất; sau đó tăng dần mức chấp nhận mất mát cho tới khi vừa, rồi trả lại chỗ thừa.

- **Dynamic:** 31 hàng, 90 ô trống, Tech news bị ép rộng 8 ô.
- **Fit screen:** phải cắt Tech news, Markets, Services còn 1 mục.

Xếp từng thẻ một thì thẻ đặt trước không biết thẻ sau cần gì, nên để lại lỗ. Vì vậy các bậc được giải **cùng lúc và chính xác**: trang cắt thành các cột (độ rộng cộng lại bằng 24); mỗi cột là một chồng hàng, mỗi hàng 1 widget hoặc 2 widget cạnh nhau; widget giữ thứ tự đọc (xuống hết cột rồi sang cột kế). Với mỗi chiều cao trang H, quy hoạch động tìm cách cắt có chi phí theo bậc thấp nhất. Mọi cột kết thúc đúng hàng H, nên không có lỗ và đáy thẳng hàng.

## 3. Nội dung của widget

Mỗi widget, ở mỗi độ rộng, cho biết:

- **full:** số hàng để hiện tất cả.
- **Danh sách** (`data-fit`): số mục và số hàng mỗi mục. Rộng hơn thì tiêu đề gọn một dòng. Luôn giữ ít nhất 1 mục.
- **Phần bỏ được** (`data-part`, `data-keep`): footer, detail, series, media, chart. Phần có `keep` thấp bỏ trước, mỗi phần giải phóng một số hàng.
- **`p`:** mức quan trọng của việc hiện đủ (3: mặt đồng hồ, lịch tháng; 1: danh sách tin).
- **minW / maxW:** hẹp nhất còn dùng được, rộng nhất nội dung còn lấp được.

Mất mát ở cỡ w×h được tính đúng theo cách SDK tự thu nhỏ trang: cắt mục danh sách trước, rồi bỏ phần theo `keep`. Mỗi mục cắt mất `1/số mục`; mỗi phần bỏ mất `0,15 × keep`. Nếu vẫn không vừa thì nội dung bị cắt, coi như không chấp nhận được.

**Mất mát nhỏ** là:
- một phần ít cần như footer (`keep` ≤ 2);
- các mục cuối của một danh sách, tới 1/5 số mục (ít nhất 1).

Nó được cân với chỗ trống (bậc 3) thay vì với nội dung (bậc 2), theo tỉ giá 20 × `p` × phần mất mát, tính ra ô trống:

| Mất mát nhỏ | Tính như |
|---|---|
| Tin thứ 13 của Tech news (`p` 1) | khoảng 2 ô trống |
| Phần Today của một widget usage (`p` 2) | 12 ô |
| Thanh tuần của Clock (`p` 3) | 18 ô |

Nên một trang ngắn hơn 3 hàng (36 ô theo giá hàng trang) đáng để ẩn những thứ đó, còn một hàng thì không.

### 3.1 Đo trong app: `measure` (đã thêm)

Shell gửi `{ event: "measure", data: { seq, widths: [px…] } }` tới trang của widget; SDK trả `{ type: "measured", seq, profile }`. Với mỗi độ rộng, SDK:

1. Đặt tạm trang về độ rộng đó và lớp cỡ tương ứng (`data-w`, `data-h`, `data-tier`). Cao tới mức không gì bị bỏ vì thiếu chiều cao, và tạm bỏ `min-height` của `body` để đo đúng chiều cao nội dung, kể cả khi các khối nằm cạnh nhau.
2. Đo:
   - `height`: chiều cao của tất cả nội dung.
   - `lists`: với mỗi danh sách `data-fit`, số mục và chiều cao trung bình một mục.
   - `parts`: các phần bỏ được, kèm `keep` và chiều cao của từng phần, xếp từ ít cần nhất.
3. Trả trang về như cũ. Plugin không được báo gì.

Phía shell, `measureWidget(id, cells)` trong `src/main.js` đổi các số đó ra hàng. Nó tính độ rộng trang của widget từ số ô, trừ viền và padding của thẻ.

Đã thử trên widget thật:
- **Claude usage:** danh sách Today 5 mục × 28 px. Hẹp thì cao 233 px; từ 560 px trở lên xếp hai cột, chỉ còn 158 px.
- **System:** danh sách 3 ổ đĩa × 39 px, footer `keep 2` cao 27 px; hẹp 272 px, rộng 210 px.
- Sau khi đo, trang trở về đúng lớp cỡ và kiểu như trước.

**Giới hạn:** chỉ đo được những gì CSS làm theo lớp cỡ. Plugin dựng lại bố cục bằng script khi `onSize` thì không được gọi trong lúc đo. `p` chưa có trong manifest: cần thêm, ví dụ `size.priority`, mặc định theo loại widget.

## 4. Kết quả trên mockup

| Trường hợp | Kết quả |
|---|---|
| Home, Dynamic | 24 hàng, đúng bố cục đã thiết kế, 0% trống; ẩn 2/13 tin và phần Today của hai widget usage, đều là mất mát nhỏ. Bấm lần hai không đổi. Khi chưa có bậc mất mát nhỏ: 27 hàng, hiện đủ |
| Home, Fit screen 24×16 | Nội dung cần nhiều ô hơn màn hình có. Không gì bị cắt; bỏ phần phụ và mục danh sách ở widget ít quan trọng trước, rồi chia ra; Clock, Calendar giữ đủ |
| Đổi cỡ Markets → 6×4 | Chỉ ChatGPT usage và Calendar đổi, trang giữ 24 hàng |
| Đổi cỡ Clock → 6×8 | Chỉ Timer và Focus đổi (bỏ thanh preset), trang giữ 24 hàng |
| Đổi cỡ Tech news → 12×8; Weather → 6×8 | Chỉ System và Services đổi, trang giữ 24 hàng |
| Thời gian | Smart layout khoảng 0,6 s ở Dynamic (thử nhiều chiều cao); đổi cỡ khoảng 0,15 s; Fit screen khoảng 10 ms |

## 5. Hệ quả của thứ tự ưu tiên tuyệt đối

- **Nội dung lớn đứng trên chiều cao trang, mất mát nhỏ thì không.** Ẩn nửa danh sách hay phần `keep` 3 trở lên không bao giờ được đổi lấy chỗ; ẩn vài mục cuối hay footer thì được, nếu trang gọn hơn đáng kể.
- **Smart layout có thể sắp lại cả trang** khi cách đó ít chỗ trống hơn, vì "giữ chỗ cũ" là bậc thấp nhất. Đổi cỡ một widget thì ngược lại: giữ chỗ đứng ngay sau nội dung.
- **Widget Fixed có cỡ lẻ** (5 hay 10 ô) buộc các cột lẻ theo, nên trang dài hơn (Mess it up: 34 hàng, 15% trống).

## 6. Còn lại

- Chạy Smart layout trong Web Worker. Ở Dynamic nó mất 0,6 s vì thử nhiều chiều cao trang; có thể chỉ thử quanh chiều cao tốt nhất.
- Widget vắt ngang nhiều cột ở giữa trang: chia trang thành các dải ngang, mỗi dải lại chia cột.
- Hàng có 3 widget cạnh nhau.
- Thêm `size.priority` vào manifest, rồi nối `measureWidget` vào Smart layout của app khi chuyển sang lưới tự do.

## 7. Trong app

Đã áp dụng (`src/smart-layout.js`, test `node --test test/shell/smart-layout.test.mjs`). Chạy trên trang Home thật thì cần thêm mấy điều mà mockup không lộ ra:

- **Đo cả bố cục thẻ thấp.** Đo ở lớp cỡ cao, Claude usage cần 9 hàng vì có khối Today; plugin tự giấu khối đó khi thẻ thấp, nên thật ra 4 hàng là đủ. Lệnh `measure` nay đo thêm `compact` (lớp `short`). Phần chênh là một phần bỏ được với `keep` 1, tức một mất mát nhỏ.
- **Dưới bố cục thấp là bố cục một dòng.** SDK chỉ dùng lớp `short` khi khung cao từ 156 px. Ở cửa sổ 1280 px, 3 hàng chỉ khoảng 115 px, nên một thẻ 3 hàng hiện bố cục một dòng (làm cho 2 hàng) và trống một hàng. Trước đây Smart layout tưởng Lịch âm 3 hàng hiện được bố cục thấp, nên cột 2 có một dải trống trong thẻ. Lệnh `measure` nay trả thêm `shortPx`, app đổi ra số hàng `short`. Thấp hơn số hàng đó, thẻ được tính là hiện bố cục một dòng: mất phần còn lại (mất mát 1, như mất cả một danh sách), và hàng trống dưới nó tính gấp đôi hàng trống ở đáy cột. Vì vậy thẻ lấy 2 hàng và cột kết thúc sớm một hàng.
- **Chỉ dùng cỡ mà widget có bố cục.** Cỡ nằm giữa hai shape (Timer 6×6, Vocabulary 3×8) hiện bố cục nhỏ hơn và chừa một mảng trống. Nay widget Auto chỉ nhận cỡ ngoài shape khi phải mất hơn 30 lần một danh sách nội dung. Widget Fixed phải nhường chỗ thì lùi về shape của nó: đổi cỡ thường tính theo số ô thay đổi, còn cỡ ngoài shape tính thêm 10 ô, và chiều cao cũng được đổi, không chỉ bề rộng. Một cỡ Fixed nằm ngoài min/max của plugin không được giữ nguyên. Trang Fit screen khi lưu ghi đúng cái đang thấy: vị trí, và cỡ của các widget Fixed (widget Auto chỉ được ghi vị trí, trừ widget vừa được đổi cỡ).
- **Trang Fit screen giữ sắp xếp của bạn khi nó vừa màn hình.** Smart layout chia trang thành cột, mỗi hàng là một widget hoặc hai widget lấp đủ cột. Vì vậy nó không biểu diễn được mọi cách đặt: một thẻ 3×2 cạnh một thẻ 6×2 dưới một hàng 12 ô bị trả về chỗ cũ. Hơn nữa, Smart layout chạy lại mỗi lần tải trang hay đổi cỡ cửa sổ. Nay sắp xếp đã lưu được dùng nguyên nếu nó vừa màn hình; Smart layout chỉ xếp lại khi trang tràn, ví dụ cửa sổ nhỏ đi hay một widget lớn lên. Kéo thả cũng vậy: widget nằm đúng chỗ thả nếu trang vẫn vừa.
- **Đổi cỡ trên trang Fit screen chỉ đụng tới cột của widget đó.** Trước đây đổi cỡ một widget thì Smart layout xếp lại cả trang. Trang Home có Tech news trải ngang hai cột, một cách đặt Smart layout không biểu diễn được, nên ChatGPT cao thêm 2 hàng làm Lịch âm sang cột khác, System tụt xuống, hai Timer đổi chỗ. Nay: các widget ngay dưới bị đẩy xuống, nếu trang vẫn vừa thì xong; tràn thì chỉ dải cột chứa widget đó (giữa hai đường dọc không widget nào vắt qua) được xếp lại, ví dụ Typing lùi về cỡ 4 hàng; chỉ khi dải đó không xếp vừa mới xếp lại cả trang. Thứ tự đọc cũng đi theo cột: trong một dải, cắt thành hàng ở chỗ không widget nào vắt qua, mỗi hàng lại cắt thành cột (trước đây đọc theo hàng nên System chen vào cột của Claude).
- **Cột được kết thúc sớm.** Khi các widget Fixed có chiều cao không cộng ra bằng nhau, bắt mọi cột chạm đáy làm widget Auto phình ra (Timer 14 hàng). Nay một cột có thể dừng sớm: hàng trống ở đáy tính như ô trống, cộng một chút cho đáy không thẳng.
- **Nội dung bị cắt là phạt rất nặng, không phải "không thể".** Nếu không, một trang toàn kích thước Fixed không có lời giải nào giữ đúng các cỡ Fixed, và thuật toán phải làm méo chúng.
- **Widget Auto rộng ít nhất 5 ô.** Ô 3–4 chỉ khi người dùng tự đặt (mini).
- **Khi đổi cỡ một widget, các widget khác so với chính chúng hiện tại:** xấu đi thì tốn, tốt lên thì không được tính, nên chúng đứng yên trừ khi phải nhường chỗ (một Timer đang bị cắt không bị "sửa luôn" khi bạn chỉ thử cỡ cho Markets). Trang được cao thêm tối đa 10 hàng để widget bên dưới dời xuống thay vì bị ép nhỏ.
- **Đo trước khi mở Edit layout:** khi editor mở, dashboard bị ẩn và iframe không đo được nữa, nên Smart layout trong editor dùng số đo lấy lúc dashboard còn hiện.

Đo trên trang Home thật, đổi cỡ Markets:
- **6×4** (cỡ hiện tại): không gì đổi.
- **6×8:** Calendar và System dời xuống 4 hàng, trang 22 → 26 hàng.
- **6×2:** hai widget đó dời lên.

Mỗi lần tính khoảng 120 ms. Smart layout cả trang trong editor khoảng 0,7 s.
